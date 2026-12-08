//! Recurring conflict rewards (gameplay spine, milestone 6): `recurringRewards` and
//! `recurringSchedule`.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, literal},
};
use crate::model::{CardType, ConflictStateRecurringKind, ConflictStateStatus, ZoneName};
use serde_json::json;

impl Engine {
    // ts: Engine.recurringRewards
    pub(crate) fn recurring_rewards(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let Some(kind) = conflict.recurring_kind else {
            return Ok(());
        };
        let Some(source_id) = conflict
            .card_instance_id
            .clone()
            .filter(|source| self.state.instances.contains_key(source))
        else {
            return Ok(());
        };
        let Some(won) = conflict.won else {
            return Ok(());
        };
        if conflict.recurring_reward_done == Some(true)
            || conflict.declaration_blanked_at_reveal == Some(true)
            || conflict.status == ConflictStateStatus::Canceled
        {
            return Ok(());
        }
        let initiator = conflict.initiator_seat.clone();
        match kind {
            ConflictStateRecurringKind::Cloud | ConflictStateRecurringKind::Killer => {
                if won {
                    let target = conflict
                        .target_location_id
                        .as_deref()
                        .and_then(|target| self.state.instances.get(target))
                        .filter(|target| {
                            self.in_play(target)
                                && Some(target.entry_generation)
                                    == conflict.target_location_generation
                        })
                        .map(|target| target.id.clone());
                    if let Some(target) = target {
                        self.with_conflict_benefit(id, |engine| {
                            engine.remove_instance(&target, ZoneName::Removed)
                        })?;
                    }
                    self.recurring_schedule(id)?;
                } else {
                    let (key, before) = if kind == ConflictStateRecurringKind::Cloud {
                        ("shadowInfluence", self.state.shadow_influence)
                    } else {
                        ("vorlonInfluence", self.state.vorlon_influence)
                    };
                    // `ceil(before / 4)` of the safe integer the pool holds.
                    let quarter = before.div_euclid(4) + i64::from(before.rem_euclid(4) != 0);
                    let next = (before - quarter).max(0);
                    if kind == ConflictStateRecurringKind::Cloud {
                        self.state.shadow_influence = next;
                    } else {
                        self.state.vorlon_influence = next;
                    }
                    self.with_conflict_benefit(id, |engine| {
                        engine.record_benefit(json!({
                            "kind": key,
                            "seatId": initiator,
                            "amount": next - before,
                        }))
                    })?;
                }
            }
            ConflictStateRecurringKind::Thirdspace => {
                if won {
                    let players: Vec<String> = active_factions(&self.state)
                        .map(|entry| entry.seat_id.clone())
                        .collect();
                    for seat in &players {
                        self.with_conflict_benefit(id, |engine| {
                            engine.lose_rating(seat, 1.0, 3.0).map(|_| ())
                        })?;
                    }
                    let active = super::helpers::length_i64(
                        active_factions(&self.state).count(),
                        "the active factions",
                    )?;
                    let source = self
                        .state
                        .instances
                        .get_mut(&source_id)
                        .ok_or(EngineError::Invariant("a recurring source is missing"))?;
                    let counters = source.effect_counters.get_or_insert_with(Default::default);
                    let tokens = counters
                        .get("thirdspace-tokens")
                        .map_or(0, |tokens| *tokens);
                    counters.insert("thirdspace-tokens".to_owned(), tokens + active)?;
                    self.recurring_thirdspace_eliminations()?;
                    self.recurring_schedule(id)?;
                }
            }
            ConflictStateRecurringKind::Plague => {
                let target = self.conflict(id)?.target_faction_seat.clone().filter(|seat| !seat.is_empty());
                match target {
                    Some(target) if won => {
                        if !self.nanotech_plague_victory(id, &source_id, &initiator, &target)? {
                            return Ok(());
                        }
                    }
                    _ => self.remove_instance(&source_id, ZoneName::Removed)?,
                }
            }
        }
        self.conflict_mut(id)?.recurring_reward_done = Some(true);
        Ok(())
    }

    // ts: Engine.recurringRewards, a won Nanotech Plague with a target faction
    /// False when the target's neutralization choice is still open.
    fn nanotech_plague_victory(&mut self, id: &str, source_id: &str, initiator: &str, target: &str) -> EngineResult<bool> {
        for kind in [CardType::Character, CardType::Fleet] {
            let mut options = Vec::new();
            for card in controlled(&self.state.instances, target) {
                if self.in_play(card) && self.def(card)?.primary_type == kind && !card.neutralized {
                    options.push((card.id.clone(), card.entry_generation, self.def(card)?.name.clone()));
                }
            }
            if options.is_empty() {
                continue;
            }
            let name = if kind == CardType::Character { "character" } else { "fleet" };
            let pairs: Vec<_> = options.iter().map(|(card, generation, _)| json!([card, generation])).collect();
            let labels = options.iter().map(|(card, _, label)| json!({"id": card, "label": label})).collect();
            let chosen = self.continuity_rule_decision(
                target, source_id, &format!("nanotech-neutralize-{name}"), vec![json!(id), json!(pairs)], labels, false,
            )?;
            let Some(chosen) = chosen else {
                return Ok(false);
            };
            if !options.iter().any(|(card, _, _)| *card == chosen) {
                return Err(EngineError::Rejected("The required Nanotech victim changed.".to_owned()));
            }
            let op: crate::model::EffectOp = literal(json!({"op": "neutralizeTarget"}))?;
            self.with_conflict_benefit(id, |engine| engine.apply_ops(initiator, source_id, &[op], &[chosen]))?;
        }
        self.with_conflict_benefit(id, |engine| engine.gain_from_source(source_id, initiator, 2.0))?;
        let index = self.seat_index(initiator)?;
        let seat = self.state.factions.get_mut(index).ok_or(EngineError::Invariant("a Nanotech Plague initiator"))?;
        let wins = seat.plague_wins.get_or_insert_with(Default::default);
        let count = wins.get(target).copied().unwrap_or(0) + 1;
        wins.insert(target.to_owned(), count)?;
        self.move_zone(source_id, ZoneName::Hand)?;
        let turn = self.state.turn + 1;
        let source = self.instance_mut(source_id)?;
        source.plague_return = Some(Box::new(crate::model::CardInstancePlagueReturn {
            turn, target: target.to_owned(), generation: source.entry_generation, used_conflict_id: None,
        }));
        if count >= 5 {
            self.recurring_eliminate(target, "Nanotech Plague")?;
        }
        Ok(true)
    }

    // ts: Engine.recurringSchedule
    fn recurring_schedule(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let Some(kind) = conflict.recurring_kind else {
            return Ok(());
        };
        let Some(source) = conflict
            .card_instance_id
            .as_deref()
            .and_then(|source| self.state.instances.get(source))
        else {
            return Ok(());
        };
        if !self.in_play(source) || kind == ConflictStateRecurringKind::Plague {
            return Ok(());
        }
        let serial = self.state.next_serial;
        let due = self.state.turn + 1;
        let record = literal(json!({
            "id": format!("recurring-{serial}"),
            "kind": kind,
            "dueTurn": due,
            "sourceId": source.id,
            "generation": source.entry_generation,
            "actor": conflict.initiator_seat,
            "behaviorId": conflict.behavior_id,
            "type": conflict.r#type,
            "priorConflictId": conflict.id,
        }))?;
        self.state.next_serial += 1;
        self.state
            .recurring_conflicts
            .get_or_insert_with(Vec::new)
            .push(record);
        Ok(())
    }

    // ts: Engine.withConflictBenefit
    /// Run `operation` as the conflict's reward, restoring the previous context afterwards.
    pub(super) fn with_conflict_benefit<T>(
        &mut self,
        id: &str,
        operation: impl FnOnce(&mut Self) -> EngineResult<T>,
    ) -> EngineResult<T> {
        let previous = self
            .context
            .conflict_reward_context_id
            .replace(id.to_owned());
        let result = operation(self);
        self.context.conflict_reward_context_id = previous;
        result
    }
}
