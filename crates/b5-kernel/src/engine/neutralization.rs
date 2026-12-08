//! What a neutralization brings with it: the conflict records and outcomes it counts for, the
//! actions it stops, the cards that leave play with it, and the rules an attacker's own
//! neutralization of a card sets off.

use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{action_active, controlled, faction, literal, safe_integer},
    stat_reads::led_fleet_ids,
};
use crate::model::{
    AbilityName, CardActionRecord, CardInstance, CardType, CharacterBehaviorRoundCharacter,
    CommitmentRole, ConflictBehaviorCosmicOutcome, ConflictBehaviorMultilateralOutcome,
    ConflictStateStatus, ContinuityCardPolicy, DamageProposal, EffectOp,
    EnhancementBehaviorConflictControl, EnhancementOrContingencyOrAftermath, IdGeneration, MarkName, ZoneName,
    js::contains_word_ignore_ascii_case,
};
use serde_json::json;

impl Engine {
    // ts: Engine.noteMultilateralNeutralization
    pub(super) fn note_multilateral_neutralization(&mut self, conflict_id: &str, id: &str) -> EngineResult<()> {
        let card = self.instance(id)?;
        let entry = IdGeneration { id: id.to_owned(), generation: card.entry_generation };
        if matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet)
            && let Some(conflict) = self.state.conflicts.iter_mut().find(|conflict| conflict.id == conflict_id)
            && get_behavior(Some(&conflict.behavior_id))?
                .and_then(|b| b.conflict.as_ref()?.multilateral_outcome)
                == Some(ConflictBehaviorMultilateralOutcome::Fight)
        {
            let list = conflict.multilateral_neutralizations.get_or_insert_default();
            if !list.contains(&entry) {
                list.push(entry);
            }
        }
        Ok(())
    }

    /// The conflict outcomes `markNeutralized` counts the card for: the attack's multilateral fight
    /// and an attack on Babylon 5.
    pub(super) fn note_conflict_neutralization(&mut self, id: &str) -> EngineResult<()> {
        let card = self.instance(id)?;
        let card_type = self.def(card)?.primary_type;
        let generation = card.entry_generation;
        let rule = |behavior: &str| -> EngineResult<_> {
            Ok(get_behavior(Some(behavior))?.and_then(|b| b.conflict.clone()))
        };
        if let Some(context) =
            self.state.attack_context.as_ref().filter(|context| context.outside_conflict != Some(true))
        {
            let conflict_id = context.conflict_id.clone();
            self.note_multilateral_neutralization(&conflict_id, id)?;
        }
        if card_type != CardType::Fleet {
            return Ok(());
        }
        let mut attacked = Vec::new();
        for conflict in &self.state.conflicts {
            if rule(&conflict.behavior_id)?.and_then(|rule| rule.cosmic_outcome)
                == Some(ConflictBehaviorCosmicOutcome::AttackBabylon)
            {
                attacked.push(conflict.id.clone());
            }
        }
        for conflict_id in attacked {
            let conflict = self.conflict(&conflict_id)?;
            let live = conflict.status == ConflictStateStatus::Initiated
                || (conflict.status == ConflictStateStatus::Resolved
                    && self.state.resolving_conflict_id.as_deref() == Some(conflict_id.as_str()));
            if conflict.declaration_blanked_at_reveal == Some(true)
                || !live
                || !conflict.commitments.iter().any(|entry| {
                    entry.instance_id == id
                        && entry.role == CommitmentRole::Oppose
                        && entry.entry_generation.is_none_or(|at| at == generation)
                })
            {
                continue;
            }
            let Some(source) = conflict
                .card_instance_id
                .clone()
                .filter(|id| self.state.instances.contains_key(id))
            else {
                continue;
            };
            let initiator = conflict.initiator_seat.clone();
            let op: EffectOp = literal(json!({ "op": "loseBabylonInfluence", "amount": 1 }))?;
            self.with_conflict_benefit(&conflict_id, |engine| {
                engine.apply_ops(&initiator, &source, &[op], &[])
            })?;
        }
        Ok(())
    }

    /// `markNeutralized`: the card's own ready locks and pacifications stop.
    pub(super) fn stop_neutralized_boosts(&mut self, id: &str) -> EngineResult<()> {
        let generation = self.instance(id)?.entry_generation;
        let mut stopped = Vec::new();
        for action in self.state.source_actions.iter_mut().flatten() {
            if action.source_id == id
                && action.generation == generation
                && let Some(boost) = &action.boost
                && (boost.spec.ready_lock == Some(true) || boost.spec.pacification.is_some())
            {
                stopped.push(boost.id.clone());
                action.stopped = Some(true);
            }
        }
        let card = self.instance_mut(id)?;
        if card.sustained_ability.as_ref().is_some_and(|ability| stopped.contains(&ability.id)) {
            card.sustained_ability = None;
        }
        Ok(())
    }

    // ts: Engine.activeWeaknessAids
    /// The actions with which characters aid this fleet through `Weakness`.
    pub(super) fn active_weakness_aids(&self, fleet: &CardInstance) -> EngineResult<Vec<&CardActionRecord>> {
        let mut aids = Vec::new();
        for action in self.state.source_actions.iter().flatten() {
            let Some(aid) = action.weakness_aid.as_ref().filter(|aid| {
                aid.fleet_id == fleet.id && aid.fleet_generation == fleet.entry_generation
            }) else {
                continue;
            };
            let (Some(character), Some(source)) = (
                self.state.instances.get(&action.source_id),
                self.state.instances.get(&aid.source_id),
            ) else {
                continue;
            };
            if self.in_play(character)
                && character.entry_generation == action.generation
                && !character.neutralized
                && (action.preserved
                    || character.rotated && character.rotation_sequence == action.rotation_sequence)
                && action_active(&self.state, Some(&action.id))
                && self.in_play(source)
                && source.entry_generation == aid.source_generation
                && source.converted_card_type.map_or(
                    self.def(source)?.primary_type == CardType::Enhancement,
                    |converted| converted == EnhancementOrContingencyOrAftermath::Enhancement,
                )
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement.as_ref().is_some_and(|e| {
                        e.conflict_control == Some(EnhancementBehaviorConflictControl::Weakness)
                    })
                })
                && self.faction_enhancement_targets(source)?.contains(&character.controller_seat)
                && !self.host_text_blanked(source)?
            {
                aids.push(action);
            }
        }
        Ok(aids)
    }

    // ts: Engine.weaknessNeutralization, with markNeutralized's leaders discarded with their fleet
    pub(super) fn neutralize_with_fleet(&mut self, id: &str) -> EngineResult<()> {
        let aids: Vec<String> = self
            .active_weakness_aids(self.instance(id)?)?
            .into_iter()
            .map(|action| action.source_id.clone())
            .collect();
        for character in aids {
            self.mark_neutralized(&character)?;
        }
        for leader_id in self.instance_ids() {
            let leader = self.instance(&leader_id)?;
            if self.in_play(leader)
                && led_fleet_ids(&self.state, leader).contains(&id)
                && !self.host_text_blanked(leader)?
                && self.behavior(leader)?.is_some_and(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.discard_when_led_fleet_neutralized == Some(true))
                })
            {
                self.remove_instance(&leader_id, ZoneName::Discard)?;
                self.instance_mut(&leader_id)?.face_down = false;
            }
        }
        Ok(())
    }

    /// `markNeutralized`: the cards that leave the game when neutralized.
    pub(super) fn remove_neutralized(&mut self, id: &str) -> EngineResult<()> {
        let card = self.instance(id)?;
        if self.def(card)?.primary_type == CardType::Character
            && faction(&self.state, &card.controller_seat)?.ambassador_instance_id.as_deref() != Some(id)
        {
            let mut removed = false;
            for source in self.state.instances.values() {
                removed |= source.attached_to.as_deref() == Some(id)
                    && self.in_play(source)
                    && source.converted_card_type == Some(EnhancementOrContingencyOrAftermath::Aftermath)
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|b| {
                        b.aftermath
                            .as_ref()
                            .is_some_and(|a| a.remove_host_when_neutralized == Some(true))
                    });
            }
            if removed {
                self.remove_instance(id, ZoneName::Removed)?;
            }
        }
        let card = self.instance(id)?;
        if self.in_play(card)
            && !self.host_text_blanked(card)?
            && self.behavior(card)?.is_some_and(|b| {
                b.location.as_ref().is_some_and(|l| l.remove_when_neutralized == Some(true))
            })
        {
            // `banIdentity`
            let identity = self.def(card)?.identity_key.clone();
            if !self.state.banned_identity_keys.contains(&identity) {
                self.state.banned_identity_keys.push(identity);
            }
            self.remove_instance(id, ZoneName::Removed)?;
        }
        Ok(())
    }

    // ts: Engine.settleMedicalTreatment
    pub(super) fn settle_medical_treatment(&mut self, id: &str) -> EngineResult<()> {
        let host = self.instance(id)?;
        let Some(treatment) = host.medical_treatment.as_deref() else {
            return Ok(());
        };
        if host.entry_generation != treatment.generation || !self.in_play(host) {
            self.instance_mut(id)?.medical_treatment = None;
            return Ok(());
        }
        let reversed = treatment.operation_id.as_deref().is_some_and(|operation| {
            self.state
                .operations
                .iter()
                .find(|entry| entry.id == operation)
                .is_some_and(|entry| entry.reversed)
        });
        let (zone, neutralized) = (host.zone, host.neutralized);
        if !reversed && neutralized {
            if zone == ZoneName::Support {
                self.move_zone(id, ZoneName::InnerCircle)?;
            }
            return Ok(());
        }
        let ambassador =
            self.state.factions.iter().any(|seat| seat.ambassador_instance_id.as_deref() == Some(id));
        let host = self.instance_mut(id)?;
        if !neutralized {
            host.face_down = false;
        }
        host.medical_treatment = None;
        if !ambassador && zone == ZoneName::InnerCircle {
            self.move_zone(id, ZoneName::Support)?;
        } else if ambassador && zone == ZoneName::Support {
            self.move_zone(id, ZoneName::InnerCircle)?;
        }
        Ok(())
    }

    /// `continueAttackDamageBatch`'s neutralization pass for one packet. `hits` are the attackers
    /// whose attack damaged the same recipient.
    pub(super) fn apply_neutralization(
        &mut self,
        proposal: &DamageProposal,
        amount: f64,
        hits: &[String],
    ) -> EngineResult<()> {
        let id = proposal.recipient_id.as_str();
        let Some(card) = self.state.instances.get(id) else {
            return Ok(());
        };
        if card.entry_generation != proposal.recipient_generation || !self.in_play(card) {
            return Ok(());
        }
        let was_neutralized = card.neutralized;
        let printed_military = self.def(card)?.printed_abilities.military.unwrap_or(0)
            + card.printed_delta.military.unwrap_or(0);
        self.check_neutralization_from(id, proposal.source_id.as_deref().filter(|_| amount > 0.0))?;
        if was_neutralized || !self.instance(id)?.neutralized {
            return Ok(());
        }
        let joint = self.joint_damage();
        if joint {
            self.credit_joint_neutralization(id, hits, printed_military)?;
        }
        let Some(source_id) = proposal
            .source_id
            .as_deref()
            .filter(|id| proposal.attack == Some(true) && self.state.instances.contains_key(*id))
        else {
            return Ok(());
        };
        let history_id =
            self.packet_history_id(Some(source_id), &proposal.original_target_id);
        let history = self
            .state
            .attack_history
            .iter()
            .flatten()
            .position(|history| Some(&history.id) == history_id.as_ref());
        if let Some(index) = history {
            self.settle_attack_neutralization(proposal, amount, source_id, index, (!joint).then_some(printed_military))?;
        }
        let (card, source) = (self.instance(id)?, self.instance(source_id)?);
        if card.neutralized
            && card.zone == ZoneName::Support
            && self.def(card)?.primary_type == CardType::Character
            && amount > 0.0
            && source.controller_seat != card.controller_seat
        {
            let entry = literal(json!({
                "victimId": card.id,
                "victimGeneration": card.entry_generation,
                "seatId": card.controller_seat,
                "attackerId": source.id,
                "attackerGeneration": source.entry_generation,
                "attackerSeat": source.controller_seat,
            }))?;
            let conflict_id =
                self.state.attack_context.as_ref().map(|context| context.conflict_id.clone());
            if let Some(conflict) = self
                .state
                .conflicts
                .iter_mut()
                .find(|conflict| Some(&conflict.id) == conflict_id.as_ref())
            {
                conflict.attack_neutralizations.get_or_insert_default().push(entry);
            }
        }
        Ok(())
    }

    /// The part of that pass for a packet that belongs to a recorded attack. A joint exchange has
    /// credited its attacks already and passes no printed Military.
    fn settle_attack_neutralization(
        &mut self,
        proposal: &DamageProposal,
        amount: f64,
        source_id: &str,
        index: usize,
        printed_military: Option<i64>,
    ) -> EngineResult<()> {
        let id = proposal.recipient_id.as_str();
        let history = self
            .state
            .attack_history
            .as_ref()
            .and_then(|all| all.get(index))
            .ok_or(EngineError::Invariant("The attack's history is missing."))?;
        if history.attacker_id != source_id {
            return Ok(());
        }
        let source = self.instance(source_id)?;
        let attacking = source.entry_generation == history.attacker_generation;
        let actor = history
            .attacker_seat
            .clone()
            .or_else(|| self.state.attack_context.as_ref().and_then(|context| context.actor.clone()))
            .unwrap_or_else(|| source.controller_seat.clone());
        if let Some(military) = printed_military.filter(|_| proposal.was_attacked) {
            let card = self.instance(id)?;
            let card_type = self.def(card)?.primary_type;
            let generation = card.entry_generation;
            let entry = literal(json!({
                "id": id, "generation": generation, "seatId": card.controller_seat, "type": card_type,
            }))?;
            if attacking
                && let Some(history) =
                    self.state.attack_history.as_mut().and_then(|all| all.get_mut(index))
            {
                history.neutralized_targets.get_or_insert_default().push(entry);
                if id == history.target_id && generation == history.target_generation {
                    history.neutralized = Some(true);
                }
            }
            if card_type == CardType::Fleet {
                self.neutralization_chaos(source_id, military)?;
            }
        }
        if !attacking || amount <= 0.0 {
            return Ok(());
        }
        // `agendaRoundNeutralization`
        let (card, source) = (self.instance(id)?, self.instance(source_id)?);
        if source.controller_seat == actor
            && source.controller_seat != card.controller_seat
            && self.def(card)?.primary_type == CardType::Character
            && self.def(source)?.primary_type == CardType::Character
            && self.in_play(source)
        {
            let (generation, attacker_generation) = (card.entry_generation, source.entry_generation);
            self.record_seizing_neutralization(id, generation, source_id, attacker_generation, &actor)?;
        }
        self.agenda_victory_neutralized(id)?;
        if proposal.was_attacked {
            self.round_forsaken_capture(source_id, id)?;
        }
        Ok(())
    }

    /// The chaos a fleet gains for a printed Military it neutralized.
    pub(super) fn neutralization_chaos(&mut self, source_id: &str, military: i64) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        if !self.in_play(source) || self.host_text_blanked(source)? {
            return Ok(());
        }
        let divisor = self
            .behavior(source)?
            .and_then(|b| b.fleet.as_ref()?.chaos_per_neutralized_printed_military)
            .map_or(0.0, |n| n.0);
        if divisor != 0.0 {
            let chaos = safe_integer(
                (military.max(0) as f64 / divisor).ceil(),
                "chaosPerNeutralizedPrintedMilitary",
            )?;
            self.instance_mut(source_id)?.chaos += chaos;
        }
        Ok(())
    }

    // ts: Engine.agendaVictoryNeutralized
    fn agenda_victory_neutralized(&mut self, id: &str) -> EngineResult<()> {
        let card = self.instance(id)?;
        if card.uncontrolled_global == Some(true) {
            return Ok(());
        }
        let turn = self.state.turn;
        let seat = card.controller_seat.clone();
        let definition = self.def(card)?;
        let military =
            self.reader().effective_printed_ability(card, &definition, AbilityName::Military)?;
        let loss = literal(json!({
            "id": id, "generation": card.entry_generation, "seat": seat, "turn": turn,
            "military": safe_integer(military, "agendaVictoryNeutralized")?,
        }))?;
        let losses = self.state.agenda_victory_losses.get_or_insert_default();
        losses.push(loss);
        let lost: i64 = losses
            .iter()
            .filter(|loss| loss.turn == turn && loss.seat == seat)
            .map(|loss| loss.military)
            .sum();
        if lost < 10 {
            return Ok(());
        }
        let key = format!("feast-awarded:{seat}");
        for source_id in self.instance_ids() {
            let source = self.instance(&source_id)?;
            if source.zone != ZoneName::Agenda
                || source.face_down
                || source.neutralized
                || source.controller_seat == seat
                || self.continuity_kind(source)? != Some(ContinuityCardPolicy::Feast)
                || self.host_text_blanked(source)?
                || source.effect_counters.as_ref().and_then(|counters| counters.get(&key)) == Some(&turn)
            {
                continue;
            }
            let source = self.instance_mut(&source_id)?;
            source.effect_counters.get_or_insert_default().insert(key.clone(), turn)?;
            source.chaos += 1;
        }
        Ok(())
    }

    // ts: Engine.roundForsakenCapture
    pub(super) fn round_forsaken_capture(&mut self, source_id: &str, target_id: &str) -> EngineResult<()> {
        let (source, target) = (self.instance(source_id)?, self.instance(target_id)?);
        if !self.in_play(source)
            || self.host_text_blanked(source)?
            || !self.behavior(source)?.is_some_and(|b| {
                b.character.as_ref().is_some_and(|c| {
                    c.round_character == Some(CharacterBehaviorRoundCharacter::Forsaken)
                })
            })
            || !self.in_play(target)
            || !target.neutralized
            || self.def(target)?.primary_type != CardType::Character
            || self
                .state
                .factions
                .iter()
                .any(|seat| seat.ambassador_instance_id.as_deref() == Some(target_id))
            || !(self.loyal_to(target, Some("Shadow"))?
                || self.loyal_to(target, Some("Neutral"))?
                    && self.mark_total(target, MarkName::Shadow)? > 0.0)
        {
            return Ok(());
        }
        let actor = source.controller_seat.clone();
        self.set_direct_neutralization(&actor, source_id, target_id, false)?;
        let target = self.instance(target_id)?;
        for mark in [MarkName::Shadow, MarkName::Vorlon] {
            if self.mark_total(target, mark)? <= 0.0 {
                continue;
            }
            if self.faction_mark_gain_blocked(&actor, mark)? {
                return Ok(());
            }
            if mark == MarkName::Shadow {
                for card in controlled(&self.state.instances, &actor) {
                    if self.in_play(card)
                        && self
                            .effective_bold_traits(card)?
                            .iter()
                            .any(|name| contains_word_ignore_ascii_case(name, "Ranger"))
                    {
                        return Ok(());
                    }
                }
            }
        }
        if !self.round_control_allowed(&actor, target)? || !self.flagship_control_allowed(target, &actor)? {
            return Ok(());
        }
        self.transfer_ordinary_character(target_id, &actor)?;
        self.move_zone(target_id, ZoneName::Support)
    }
}
