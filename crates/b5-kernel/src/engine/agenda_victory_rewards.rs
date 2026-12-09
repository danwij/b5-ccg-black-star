//! The agenda victory conflicts' rewards: People First and Onslaught conflicts, and the
//! Onslaught agenda's loyal-fleet search after a won military conflict.
use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
};
use crate::model::{
    CardInstance, CardType, ConflictStateAgendaVictoryWin, ConflictStateAgendaVictoryWinKind, ContinuityCardPolicy,
    EffectOp, ZoneName,
};
use serde_json::json;

impl Engine {
    // ts: Engine.agendaVictoryConflictSource
    /// The live generated source, or TypeScript's copy of the later entry (else the initiator's
    /// ambassador) that stands in for a source that left.
    fn agenda_victory_conflict_source(&self, id: &str) -> EngineResult<Option<CardInstance>> {
        let conflict = self.conflict(id)?;
        let Some(generated) = conflict.generated_source.as_ref() else {
            return Ok(None);
        };
        let entry = generated.entry.as_ref();
        let source = entry.and_then(|entry| self.state.instances.get(&entry.id));
        if let (Some(entry), Some(source)) = (entry, source)
            && source.entry_generation == entry.generation
        {
            return Ok(Some(source.clone()));
        }
        let base = match source {
            Some(source) => Some(source),
            None => self.ambassador_card(faction(&self.state, &conflict.initiator_seat)?),
        };
        Ok(base.cloned().map(|mut copy| {
            if let Some(entry) = entry {
                copy.id.clone_from(&entry.id);
                copy.entry_generation = entry.generation;
            }
            copy.definition_id.clone_from(&generated.definition_id);
            copy.controller_seat.clone_from(&conflict.initiator_seat);
            copy
        }))
    }

    /// `applyOps` with a source that may be a stand-in: the stand-in is in the table only while
    /// the effects apply to other cards.
    pub(super) fn apply_ops_from_copy(
        &mut self, actor: &str, source: CardInstance, ops: &[EffectOp], target: String,
    ) -> EngineResult<()> {
        let id = source.id.clone();
        let live = self.state.instances.get(&id).cloned();
        if live.as_ref() == Some(&source) || id == target {
            return self.apply_ops(actor, &id, ops, &[target]);
        }
        self.state.instances.insert(id.clone(), source)?;
        let result = self.apply_ops(actor, &id, ops, &[target]);
        match live {
            Some(live) => {
                self.state.instances.insert(id, live)?;
            }
            None => {
                self.state.instances.remove(&id);
            }
        }
        result
    }

    // ts: Engine.agendaVictoryRewards
    pub(super) fn agenda_victory_rewards(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let Some(won) = conflict.won else {
            return Ok(());
        };
        if conflict.declaration_blanked_at_reveal == Some(true) {
            return Ok(());
        }
        let kind = get_behavior(Some(&conflict.behavior_id))?
            .as_ref()
            .and_then(|behavior| behavior.conflict.as_ref())
            .and_then(|rule| rule.continuity_policy);
        let actor = conflict.initiator_seat.clone();
        if matches!(kind, Some(ContinuityCardPolicy::PeopleFirstConflict | ContinuityCardPolicy::OnslaughtConflict))
            && conflict.agenda_victory_reward_done != Some(true)
        {
            self.conflict_mut(id)?.agenda_victory_reward_done = Some(true);
            let source = self.agenda_victory_conflict_source(id)?;
            if kind == Some(ContinuityCardPolicy::PeopleFirstConflict) && won {
                let conflict = self.conflict(id)?;
                let target = match self.live_conflict_card_target(conflict) {
                    Some(target) if target.converted_card_type.is_none()
                        && matches!(self.def(target)?.primary_type, CardType::Character | CardType::Fleet) =>
                    {
                        Some(target.id.clone())
                    }
                    _ => None,
                };
                if let (Some(target), Some(source)) = (target, source) {
                    let op = literal(json!({"op": "grantTrait", "trait": "Nightwatch", "allowFleet": true}))?;
                    self.with_conflict_benefit(id, |engine| engine.apply_ops_from_copy(&actor, source, &[op], target))?;
                }
            }
            if kind == Some(ContinuityCardPolicy::OnslaughtConflict) {
                let conflict = self.conflict(id)?;
                if won && conflict.support - conflict.opposition >= 20 {
                    let turn = self.state.turn;
                    self.conflict_mut(id)?.agenda_victory_win = Some(ConflictStateAgendaVictoryWin {
                        turn,
                        actor: actor.clone(),
                        kind: ConflictStateAgendaVictoryWinKind::Standard,
                    });
                    self.with_conflict_benefit(id, |engine| engine.record_benefit(json!({
                        "kind": "agendaVictoryStandard", "seatId": actor, "amount": 1,
                        "ruleEffectId": id, "effectTurn": turn,
                    })))?;
                } else if !won {
                    let live = conflict.generated_source.as_ref().and_then(|source| source.entry.as_ref())
                        .filter(|entry| self.state.instances.get(&entry.id).is_some_and(|card| {
                            card.entry_generation == entry.generation && self.in_play(card)
                        }))
                        .map(|entry| entry.id.clone());
                    if let Some(live) = live {
                        let op = literal(json!({"op": "removeFromGame"}))?;
                        self.with_conflict_benefit(id, |engine| {
                            engine.apply_ops(&actor, &live, &[op], std::slice::from_ref(&live))
                        })?;
                    }
                }
            }
        }
        let conflict = self.conflict(id)?;
        if !won
            || conflict.r#type != "military"
            || conflict.target_faction_seat.as_deref().is_none_or(|seat| seat.is_empty() || seat == actor)
            || conflict.target_card_id.as_deref().is_some_and(|card| !card.is_empty())
            || conflict.target_location_id.as_deref().is_some_and(|card| !card.is_empty())
        {
            return Ok(());
        }
        // ts: Engine.agendaVictorySources, kind "onslaught"
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if source.zone == ZoneName::Agenda
                && !source.face_down
                && !source.neutralized
                && source.controller_seat == actor
                && !self.host_text_blanked(source)?
                && self.continuity_kind(source)? == Some(ContinuityCardPolicy::Onslaught)
            {
                sources.push(source.id.clone());
            }
        }
        let key = format!("onslaught-search:{id}");
        for source_id in sources {
            let source = self.instance(&source_id)?;
            if source.effect_counters.as_ref().and_then(|counters| counters.get(&key)).is_some_and(|count| *count != 0)
                || source.rotated
                || !self.can_rotate_card_for_cost(source)?
                || self.action_banned(source, "activate")?
            {
                continue;
            }
            let options = vec![
                json!({"id": "decline", "label": "Do not search"}),
                json!({"id": "rotate", "label": "Rotate Onslaught and search for a loyal fleet"}),
            ];
            let used = self.continuity_rule_decision(&actor, &source_id, "onslaught-search", vec![json!(id)], options, false)?;
            if used.as_deref() != Some("rotate") {
                self.instance_mut(&source_id)?.effect_counters.get_or_insert_default().insert(key.clone(), 1)?;
                continue;
            }
            self.rotate_for_cost(&source_id, &actor)?;
            let race = faction(&self.state, &actor)?.race.clone();
            let mut cards = Vec::new();
            for card_id in self.deck(&actor) {
                let card = self.instance(&card_id)?;
                if self.def(card)?.primary_type == CardType::Fleet && self.loyal_to(card, Some(&race))? {
                    cards.push((card_id.clone(), self.def(card)?.name.clone()));
                }
            }
            let answer = if cards.is_empty() {
                None
            } else {
                let options = cards.iter().map(|(card, name)| json!({"id": card, "label": name})).collect();
                self.continuity_rule_decision(&actor, &source_id, "onslaught-fleet", vec![json!(id)], options, true)?
            };
            if let Some(answer) = answer.as_deref()
                && !cards.iter().any(|(card, _)| card == answer)
            {
                return Err(EngineError::Rejected("The searched loyal fleet changed.".to_owned()));
            }
            let picked: Vec<&str> = answer.as_deref().into_iter().collect();
            self.finish_search(&actor, &picked)?;
            self.instance_mut(&source_id)?.effect_counters.get_or_insert_default().insert(key.clone(), 1)?;
            // ts: Engine.markConflictIrreversible reads the reward context, not this conflict.
            if self.context.aftermath_play_context_id.is_none()
                && let Some(context) = self.context.conflict_reward_context_id.clone()
            {
                self.mark_conflict_irreversible(&context, "Onslaught searched and shuffled a hidden deck (REV03).");
            }
        }
        Ok(())
    }
}
