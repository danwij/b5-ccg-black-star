//! The conflict-control cards' outcomes (`controlConflictOutcome`): Anarchy, Alien Influence,
//! Psychedelic, Weakness, Defense Treaty and Strike at the Heart.
use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal},
    sponsor_sources::AftermathFlag,
};
use crate::model::{
    CardType, ConflictBehaviorConflictControl, ConflictStateStatus, EnhancementBehaviorConflictControl,
    EnhancementOrContingencyOrAftermath, MarkName, ShadowOrVorlon, ZoneName,
};
use serde_json::json;

impl Engine {
    // ts: Engine.lateConflictRewards
    pub(super) fn late_conflict_rewards(&mut self, id: &str) -> EngineResult<()> {
        self.control_conflict_outcome(id)?;
        self.late_conflict_kind_rewards(id)
    }

    // ts: Engine.anarchyCandidates
    fn anarchy_candidates(&self, actor: &str) -> EngineResult<Vec<String>> {
        let ambassador = faction(&self.state, actor)?.ambassador_instance_id.clone();
        let mut found = Vec::new();
        for card in controlled(&self.state.instances, actor).filter(|card| card.zone == ZoneName::InnerCircle) {
            if Some(&card.id) != ambassador.as_ref()
                && self.def(card)?.primary_type == CardType::Character
                && self.species_ambassador(card)?
                && self.can_become_ambassador(actor, card)?
            {
                found.push(card.id.clone());
            }
        }
        Ok(found)
    }

    // ts: Engine.recordControlConversion
    pub(super) fn record_control_conversion(&mut self, source_id: &str, beneficiary: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        if source.converted_card_type.is_none() || !self.in_play(source) {
            return Ok(());
        }
        let benefit = json!({
            "kind": "controlConversion", "seatId": beneficiary, "amount": 1,
            "targetInstanceId": source.id, "targetEntryGeneration": source.entry_generation,
            "controlConversionController": source.controller_seat,
        });
        self.record_benefit(benefit)
    }

    fn convert_control(&mut self, actor: &str, source_id: &str, op: serde_json::Value, targets: &[String]) -> EngineResult<()> {
        let op = literal(op)?;
        self.apply_ops(actor, source_id, &[op], targets)
    }

    // ts: Engine.controlConflictOutcome
    pub(super) fn control_conflict_outcome(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let kind = get_behavior(Some(&conflict.behavior_id))?
            .as_ref()
            .and_then(|behavior| behavior.conflict.as_ref())
            .and_then(|rule| rule.conflict_control);
        let transfer = conflict.alien_transfer.clone();
        let source_id = conflict.card_instance_id.clone()
            .or_else(|| transfer.as_ref().map(|transfer| transfer.source_id.clone()))
            .unwrap_or_default();
        let Some(kind) = kind else {
            return Ok(());
        };
        let Some(source) = self.state.instances.get(&source_id) else {
            return Ok(());
        };
        let Some(won) = conflict.won else {
            return Ok(());
        };
        if conflict.control_reward_done == Some(true)
            || conflict.declaration_blanked_at_reveal == Some(true)
            || conflict.status == ConflictStateStatus::Canceled
        {
            return Ok(());
        }
        let actor = conflict.initiator_seat.clone();
        let target_faction = conflict.target_faction_seat.clone().filter(|seat| !seat.is_empty());
        let margin = conflict.support - conflict.opposition;
        let elder = conflict.elder_target;
        use ConflictBehaviorConflictControl as Control;
        if matches!(kind, Control::Alien | Control::Psychedelic | Control::Weakness | Control::Treaty)
            && transfer.is_none()
            && (Some(source.entry_generation) != conflict.declaration_source_generation || !self.in_play(source))
        {
            self.conflict_mut(id)?.control_reward_done = Some(true);
            return Ok(());
        }
        if kind == Control::Anarchy && won && let Some(target) = target_faction.clone() {
            self.anarchy_outcome(id, &actor, &source_id, &target)?;
        }
        self.with_conflict_benefit(id, |engine| {
            if kind == Control::Alien && won && let Some(target) = target_faction.clone() {
                if let Some(transfer) = transfer.as_ref() {
                    let source = engine.instance(&source_id)?;
                    if source.entry_generation == transfer.generation
                        && engine.in_play(source)
                        && source.converted_card_type == Some(EnhancementOrContingencyOrAftermath::Aftermath)
                        && source.enhanced_faction_seat.as_deref() == Some(transfer.from.as_str())
                        && source.alien_transfer_stamp == transfer.stamp
                    {
                        let before = source.alien_transfer_stamp.clone();
                        let stamp = format!("alien-transfer-{}", engine.state.next_serial);
                        engine.state.next_serial += 1;
                        let source = engine.instance_mut(&source_id)?;
                        source.alien_transfer_stamp = Some(stamp.clone());
                        source.enhanced_faction_seat = Some(target.clone());
                        let generation = source.entry_generation;
                        let mut targets = json!({"before": transfer.from, "after": target, "afterStamp": stamp});
                        // An undefined beforeStamp is absent, not null.
                        if let (Some(before), Some(fields)) = (before, targets.as_object_mut()) {
                            fields.insert("beforeStamp".to_owned(), json!(before));
                        }
                        engine.record_benefit(json!({
                            "kind": "controlAlienTransfer", "seatId": target, "amount": 1,
                            "targetInstanceId": source_id, "targetEntryGeneration": generation,
                            "controlAlienTargets": targets,
                        }))?;
                    }
                } else if margin >= 10 {
                    let op = json!({"op": "convertConflict", "cardType": "aftermath", "target": "target-faction", "subtypes": []});
                    engine.convert_control(&actor, &source_id, op, &[format!("seat:{target}")])?;
                    engine.record_control_conversion(&source_id, &target)?;
                }
            }
            if kind == Control::Psychedelic && won {
                let conflict = engine.conflict(id)?;
                let target = match engine.live_conflict_card_target(conflict) {
                    Some(target) if target.controller_seat == actor
                        || !engine.host_has_aftermath_flag(target, AftermathFlag::BlocksOtherPlayersAftermaths)? =>
                    {
                        Some((target.id.clone(), target.entry_generation))
                    }
                    _ => None,
                };
                if let Some((target, generation)) = target {
                    let op = json!({"op": "convertConflict", "cardType": "aftermath", "target": "conflict-target", "subtypes": []});
                    engine.convert_control(&actor, &source_id, op, &[target])?;
                    let source = engine.instance_mut(&source_id)?;
                    source.psychedelic_host_generation = Some(generation);
                    let owner = source.owner_seat.clone();
                    engine.record_control_conversion(&source_id, &owner)?;
                }
            }
            if matches!(kind, Control::Weakness | Control::Treaty) && won {
                let op = json!({"op": "convertConflict", "cardType": "enhancement", "target": "faction", "subtypes": ["Faction"]});
                engine.convert_control(&actor, &source_id, op, &[])?;
                if kind == Control::Treaty && let Some(other) = target_faction.clone() {
                    let races = (
                        engine.political_race(faction(&engine.state, &actor)?),
                        engine.political_race(faction(&engine.state, &other)?),
                    );
                    let source = engine.instance_mut(&source_id)?;
                    source.defense_treaty = Some(Box::new(crate::model::CardInstanceDefenseTreaty {
                        generation: source.entry_generation,
                        seats: (actor.clone(), other),
                        races,
                        beneficiaries: None,
                    }));
                }
                engine.record_control_conversion(&source_id, &actor)?;
            }
            if kind == Control::Heart {
                if won && let Some(elder) = elder {
                    let destiny = engine.faction_mark_total(faction(&engine.state, &actor)?, MarkName::Destiny)?;
                    let op = match elder {
                        ShadowOrVorlon::Shadow => "loseShadowInfluence",
                        ShadowOrVorlon::Vorlon => "loseVorlonInfluence",
                    };
                    engine.convert_control(&actor, &source_id, json!({"op": op, "amount": 2.0 * destiny}), &[])?;
                    let index = engine.seat_index(&actor)?;
                    engine.state.factions.get_mut(index)
                        .ok_or(EngineError::Invariant("Strike at the Heart: the initiator"))?
                        .strike_heart_lorien = Some(true);
                } else if !won {
                    engine.strike_heart_loss(id, &actor, &source_id)?;
                }
            }
            Ok(())
        })?;
        self.conflict_mut(id)?.control_reward_done = Some(true);
        self.reconcile_defense_treaties()?;
        Ok(())
    }

    // ts: Engine.reconcileDefenseTreaties, with Engine.controlConverted("treaty")
    pub(crate) fn reconcile_defense_treaties(&mut self) -> EngineResult<()> {
        let mut broken = Vec::new();
        for source in self.state.instances.values() {
            let treaty = self.behavior(source)?.is_some_and(|b| {
                b.enhancement.as_ref().is_some_and(|e| e.conflict_control == Some(EnhancementBehaviorConflictControl::Treaty))
            });
            if !treaty || !self.in_play(source) || source.face_down || self.host_text_blanked(source)? {
                continue;
            }
            let enhancement = match source.converted_card_type {
                Some(kind) => kind == EnhancementOrContingencyOrAftermath::Enhancement,
                None => self.def(source)?.primary_type == CardType::Enhancement,
            };
            let Some(treaty) = source.defense_treaty.as_ref()
                .filter(|treaty| enhancement && treaty.generation == source.entry_generation)
            else {
                continue;
            };
            let (a, b) = &treaty.seats;
            let active = |seat: &str| super::helpers::active_factions(&self.state).any(|entry| entry.seat_id == seat);
            if !active(a) || !active(b) || self.tension_toward_seat(a, b)? >= 5.0 || self.tension_toward_seat(b, a)? >= 5.0 {
                broken.push(source.id.clone());
            }
        }
        for id in broken {
            self.remove_instance(&id, ZoneName::Discard)?;
        }
        Ok(())
    }

    // ts: Engine.controlConflictOutcome, Anarchy
    fn anarchy_outcome(&mut self, id: &str, actor: &str, source_id: &str, target: &str) -> EngineResult<()> {
        let candidates = self.anarchy_candidates(target)?;
        if candidates.is_empty() {
            let ambassador = faction(&self.state, target)?.ambassador_instance_id.clone();
            let mut demoted = Vec::new();
            for card in controlled(&self.state.instances, target).filter(|card| card.zone == ZoneName::InnerCircle) {
                if Some(&card.id) != ambassador.as_ref() && self.def(card)?.primary_type == CardType::Character {
                    demoted.push(card.id.clone());
                }
            }
            for card in demoted {
                let op = literal(json!({"op": "demoteReversibly"}))?;
                self.with_conflict_benefit(id, |engine| engine.apply_ops(actor, source_id, &[op], std::slice::from_ref(&card)))?;
            }
            return Ok(());
        }
        let mut options = Vec::new();
        for card in &candidates {
            let card = self.instance(card)?;
            options.push(json!({"id": format!("{}|{}", card.id, card.entry_generation), "label": self.def(card)?.name}));
        }
        let chosen = self.continuity_rule_decision(target, source_id, "anarchy-ambassador", vec![json!(id)], options, false)?;
        let mut next = None;
        for card in &candidates {
            let card = self.instance(card)?;
            if chosen.as_deref() == Some(format!("{}|{}", card.id, card.entry_generation).as_str()) {
                next = Some((card.id.clone(), card.entry_generation));
            }
        }
        let Some((next, next_generation)) = next else {
            return Err(EngineError::Rejected("Choose an eligible species ambassador.".to_owned()));
        };
        let providers: Vec<(String, i64)> = self.state.instances.values()
            .filter(|card| {
                card.provided_ambassador_marks.as_ref().and_then(|marks| marks.get(target)).is_some_and(|mark| mark.active)
            })
            .map(|card| (card.id.clone(), card.entry_generation))
            .collect();
        let prior = self.ambassador_card(faction(&self.state, target)?)
            .map(|card| (card.id.clone(), card.entry_generation))
            .ok_or_else(|| EngineError::Rejected("The target faction has no ambassador.".to_owned()))?;
        let mut attachments = Vec::new();
        for card in self.state.instances.values() {
            if card.attached_to.as_deref() != Some(prior.0.as_str()) || !self.in_play(card) {
                continue;
            }
            let behavior = self.behavior(card)?;
            let bound = behavior.as_ref().is_some_and(|behavior| {
                behavior.aftermath.as_ref().is_some_and(|rule| rule.ambassador_only_attachment == Some(true))
                    || behavior.enhancement.as_ref().is_some_and(|rule| rule.require_host_ambassador == Some(true))
                    || behavior.contingency.as_ref().is_some_and(|rule| rule.require_host_ambassador == Some(true))
            });
            if bound {
                attachments.push((card.id.clone(), card.entry_generation));
            }
        }
        let retained: Vec<String> = providers.iter().map(|(id, _)| id.clone()).collect();
        self.assign_ambassador_retaining(target, &next, &retained)?;
        for (card, _) in &attachments {
            let card = self.instance_mut(card)?;
            card.attached_to = Some(next.clone());
            if let Some(state) = card.provided_host_marks_state.as_mut().filter(|state| state.active) {
                state.host_id = next.clone();
                state.host_generation = next_generation;
            }
        }
        let entries = |cards: &[(String, i64)]| {
            cards.iter().map(|(id, generation)| json!({"id": id, "generation": generation})).collect::<Vec<_>>()
        };
        let (attachments, providers) = (entries(&attachments), entries(&providers));
        let benefit = json!({
            "kind": "controlAmbassador", "seatId": target, "amount": 1,
            "controlAmbassador": {
                "actor": target,
                "before": {"id": prior.0, "generation": prior.1},
                "after": {"id": next, "generation": next_generation},
                "attachments": attachments, "providers": providers,
            },
        });
        self.with_conflict_benefit(id, |engine| engine.record_benefit(benefit))
    }

    // ts: Engine.controlConflictOutcome, a lost Strike at the Heart
    fn strike_heart_loss(&mut self, id: &str, actor: &str, source_id: &str) -> EngineResult<()> {
        let seat = faction(&self.state, actor)?;
        let ambassador = self.ambassador_card(seat).map(|card| card.id.clone());
        let mut assistants = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if Some(&card.id) != ambassador.as_ref() && self.assistant_for(seat, card)? {
                assistants.push((card.id.clone(), self.def(card)?.name.clone()));
            }
        }
        if let Some(ambassador) = ambassador {
            self.remove_instance(&ambassador, ZoneName::Removed)?;
        }
        if assistants.is_empty() {
            return self.recurring_eliminate(actor, "Strike at the Heart");
        }
        let chosen = match assistants.as_slice() {
            [(only, _)] => Some(only.clone()),
            _ => {
                let options = assistants.iter().map(|(card, name)| json!({"id": card, "label": name})).collect();
                self.continuity_rule_decision(actor, source_id, "heart-assistant", vec![json!(id)], options, false)?
            }
        };
        let Some(next) = chosen.filter(|chosen| assistants.iter().any(|(card, _)| card == chosen)) else {
            return Err(EngineError::Rejected("Choose your ambassador's assistant.".to_owned()));
        };
        if self.instance(&next)?.zone != ZoneName::InnerCircle {
            self.move_zone(&next, ZoneName::InnerCircle)?;
        }
        self.assign_ambassador(actor, &next)
    }

    // ts: Engine.recurringEliminate
    pub(super) fn recurring_eliminate(&mut self, actor: &str, cause: &str) -> EngineResult<()> {
        let index = self.seat_index(actor)?;
        let seat = self.state.factions.get_mut(index).ok_or(EngineError::Invariant("an eliminated seat"))?;
        if seat.eliminated {
            return Ok(());
        }
        seat.eliminated = true;
        seat.forfeit_cause = Some(cause.to_owned());
        self.with_discard_batch(|engine| {
            let owned: Vec<String> = engine.state.instances.values()
                .filter(|card| card.owner_seat == actor || card.controller_seat == actor)
                .map(|card| card.id.clone())
                .collect();
            for id in owned {
                let card = engine.instance(&id)?;
                let hidden = card.face_down && matches!(card.zone, ZoneName::Hand | ZoneName::Deck);
                engine.move_zone(&id, ZoneName::Removed)?;
                if hidden {
                    engine.state.instances.remove(&id);
                } else {
                    engine.instance_mut(&id)?.face_down = false;
                }
            }
            Ok(())
        })?;
        self.state.deck_order.insert(actor.to_owned(), Vec::new())
            .map_err(|_| EngineError::Invariant("a deck order key"))?;
        let message = format!("{} is eliminated by {cause}.", self.name(actor));
        self.log("public", &message, None)
    }
}
