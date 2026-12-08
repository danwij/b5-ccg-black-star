//! The steps of paying to put a card from hand into play, shared by the sponsor answer
//! (milestone 21) and meant for event plays: `mustControlHand`, `payInfluence` in any round and
//! `rotateCard` for a cost. `reactionCardPayment` is in `declare_card.rs` and uses
//! [`Engine::pay_influence`].

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, literal},
};
use super::sponsor_sources::RotationPurpose;
use crate::model::{CardInstance, CardType, PhaseName, ZoneName};
use serde_json::json;

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition {
        Err(EngineError::Unsupported(path))
    } else {
        Ok(())
    }
}

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

impl Engine {
    // ts: Engine.mustControlHand
    /// A discard-event or unexpected-declaration permission for this card is not translated.
    pub(crate) fn must_control_hand(
        &self,
        actor: &str,
        instance_id: &str,
    ) -> EngineResult<&CardInstance> {
        if let Some(card) = self.state.instances.get(instance_id)
            && self.discard_event_permission_legal(actor, card)?
        {
            return Ok(card);
        }
        guard(
            self.state
                .unexpected_declaration
                .as_ref()
                .is_some_and(|permission| permission.card_id == instance_id),
            "unexpectedHandPermission",
        )?;
        match self.state.instances.get(instance_id) {
            Some(card) if self.zone_seat(card) == actor && card.zone == ZoneName::Hand => Ok(card),
            _ => rejected("That card is not in your hand."),
        }
    }

    // ts: Engine.payInfluence
    /// The translated payment of the current round. Returns TypeScript's error message.
    pub(crate) fn pay_influence(
        &mut self,
        actor: &str,
        amount: f64,
    ) -> EngineResult<Option<String>> {
        if self.state.phase == PhaseName::Action {
            self.pay_activation_influence(actor, amount)
        } else {
            self.pay_influence_outside_actions(actor, amount)
        }
    }

    // ts: Engine.rotateCard, for a cost
    pub(crate) fn rotate_for_cost(&mut self, id: &str, actor: &str) -> EngineResult<()> {
        self.rotate_by_controller(id, actor, RotationPurpose::Cost)
    }

    // ts: Engine.rotateCard, without a conflict
    pub(crate) fn rotate_by_controller(&mut self, id: &str, actor: &str, purpose: RotationPurpose) -> EngineResult<()> {
        self.rotate_card(id, actor, |engine, card| engine.can_rotate_card(card, actor, purpose))
    }

    // ts: Engine.rotateCard, as an effect once `canRotateCard` has allowed it
    pub(crate) fn rotate_location_for_effect(
        &mut self,
        id: &str,
        actor: &str,
    ) -> EngineResult<()> {
        self.rotate_card(id, actor, |_, _| Ok(true))
    }

    // ts: Engine.rotateCard, without its fleet hazards
    /// `allowed` is `canRotateCard` for the rotation's purpose and conflict.
    pub(super) fn rotate_card(
        &mut self,
        id: &str,
        actor: &str,
        allowed: impl FnOnce(&Self, &CardInstance) -> EngineResult<bool>,
    ) -> EngineResult<()> {
        if !self.effect_application_allows(id)? {
            return Ok(());
        }
        let card = self.instance(id)?;
        if card.rotated {
            let mut prepaid = None;
            for frame in self.foreign_character_frames() {
                if frame.target_id == card.id
                    && frame.target_generation == card.entry_generation
                    && frame.action_faction == actor
                    && frame.rotation_prepaid
                    && frame.rotation_consumed != Some(true)
                    && frame.rotation_sequence == card.rotation_sequence
                    && self.foreign_character_grant_valid(frame)?
                {
                    prepaid = Some(frame.id.clone());
                    break;
                }
            }
            let Some(prepaid) = prepaid else {
                return Ok(());
            };
            if !allowed(self, card)? {
                return rejected("That prepaid rotation no longer permits this action.");
            }
            let mut frame = self.state.foreign_character_action.as_mut();
            while let Some(current) = frame {
                if current.id == prepaid {
                    current.rotation_consumed = Some(true);
                    break;
                }
                frame = current.parent.as_deref_mut();
            }
            return Ok(());
        }
        if !allowed(self, card)? {
            return rejected("That card cannot rotate for this action.");
        }
        let cost = self.host_rotate_influence_cost(card)?;
        let seat = super::helpers::faction(&self.state, actor)?;
        let before = (seat.applied_influence, seat.temporary_influence);
        if cost > 0.0
            && let Some(error) = self.pay_influence(actor, cost)?
        {
            return rejected(error);
        }
        self.mark_rotated_paid(id, Some((actor, cost, before)))
    }

    // ts: Engine.rotateCard, to attack in or join a conflict
    pub(super) fn rotate_into_conflict(
        &mut self,
        id: &str,
        actor: &str,
        conflict: Option<&crate::model::ConflictState>,
        allowed: impl FnOnce(&Self, &CardInstance) -> EngineResult<bool>,
    ) -> EngineResult<()> {
        let ready = !self.instance(id)?.rotated;
        self.rotate_card(id, actor, allowed)?;
        let card = self.instance(id)?;
        if ready
            && card.rotated
            && self.def(card)?.primary_type == CardType::Fleet
            && let Some(conflict) = conflict
        {
            return self.apply_fleet_entry_hazards(conflict, id);
        }
        Ok(())
    }

    // ts: Engine.rotateCard, once the rotation is allowed and paid
    pub(crate) fn mark_rotated_for_cost(&mut self, id: &str) -> EngineResult<()> {
        self.mark_rotated_paid(id, None)
    }

    /// `payment`: the rotating seat, the cost it paid and its (applied, temporary) influence before paying.
    fn mark_rotated_paid(&mut self, id: &str, payment: Option<(&str, f64, (i64, i64))>) -> EngineResult<()> {
        self.mark_rotated(id)?;
        let card = self.instance(id)?;
        let (generation, controller) = (card.entry_generation, card.controller_seat.clone());
        let fulfilled = self
            .state
            .monitored_fulfillment
            .as_ref()
            .and_then(|fulfillment| fulfillment.entry.as_ref())
            .is_some_and(|entry| entry.id == id && entry.generation == generation);
        if fulfilled {
            self.queue_monitored_psi(id)?;
            self.state.monitored_fulfillment = None;
        }
        let tactical = self.state.tactical_attack.as_ref()
            .filter(|attack| attack.started && attack.plan.attacker_id == id)
            .map(|attack| (attack.source_id.clone(), attack.play_id.clone()));
        if let Some((source_id, play_id)) = tactical {
            self.assembly_receipt(play_id.as_deref(), |engine| {
                let Some((actor, cost, (ordinary, temporary))) = payment.filter(|(_, cost, _)| *cost > 0.0) else {
                    return Ok(());
                };
                let cost = super::helpers::safe_integer(cost, "a tactical rotation cost")?;
                let seat = super::helpers::faction(&engine.state, actor)?;
                let record = json!({
                    "kind": "effectTextApplication", "seatId": actor, "amount": cost,
                    "ordinaryApplied": seat.applied_influence - ordinary,
                    "temporaryApplied": temporary - seat.temporary_influence,
                    "effectTurn": engine.state.turn, "sourceInstanceId": source_id,
                });
                engine.record_benefit(record)?;
                if let Some(play) = engine.state.event_plays.iter_mut().find(|play| Some(&play.id) == play_id.as_ref()) {
                    play.influence_paid += cost;
                }
                Ok(())
            })?;
        }
        let gain = self.behavior(self.instance(id)?)?
            .and_then(|behavior| behavior.fleet.as_ref().and_then(|fleet| fleet.gain_influence_when_rotated))
            .map_or(0.0, |gain| gain.0);
        if gain > 0.0 {
            self.gain_under_policies(&controller, gain, None, None)?;
            let summary = format!("{} applies {gain} influence.", self.def(self.instance(id)?)?.name);
            self.log("public", &summary, None)?;
        }
        self.apply_host_damage_when_rotated(id)
    }

    // ts: Engine.applyHostDamageWhenRotated
    pub(crate) fn apply_host_damage_when_rotated(&mut self, id: &str) -> EngineResult<()> {
        let (mut sources, mut amount) = (Vec::new(), 0.0);
        for attached in self.state.instances.values() {
            if attached.attached_to.as_deref() != Some(id) || attached.neutralized || !self.in_play(attached) {
                continue;
            }
            let damage = self.behavior(attached)?
                .and_then(|behavior| behavior.aftermath.as_ref().and_then(|a| a.host_damage_when_rotated))
                .map_or(0.0, |damage| damage.0);
            if damage > 0.0 {
                amount += damage;
                sources.push(crate::model::IdGeneration {
                    id: attached.id.clone(), generation: attached.entry_generation,
                });
            }
        }
        if amount <= 0.0 {
            return Ok(());
        }
        let single = match sources.as_slice() {
            [source] => Some(source.id.clone()),
            [] | [_, _, ..] => None,
        };
        let previous = self.context.damage_source_refs.replace(sources);
        let damaged = self.rule_damage(id, amount, single.as_deref(), false);
        self.context.damage_source_refs = previous;
        damaged
    }

    // ts: Engine.markRotated
    pub(crate) fn mark_rotated(&mut self, id: &str) -> EngineResult<()> {
        let card = self.instance(id)?;
        if card.rotated {
            return Ok(());
        }
        let definition = self.def(card)?;
        let character = definition.primary_type == CardType::Character;
        // `convertedCardType` is never "character".
        let native = character && card.converted_card_type.is_none();
        let (generation, turn) = (card.entry_generation, self.state.turn);
        let sequence = self.state.next_serial;
        self.state.next_serial += 1;
        let card = self.instance_mut(id)?;
        card.rotated = true;
        card.rotation_sequence = Some(sequence);
        if native {
            let rotation = literal(json!({
                "id": id,
                "generation": generation,
                "turn": turn,
                "sequence": sequence,
            }))?;
            let rotations = self.state.native_character_rotations.get_or_insert_default();
            rotations.retain(|rotation| rotation.turn >= turn - 1);
            rotations.push(rotation);
        }
        let card = self.instance(id)?;
        let definition = self.def(card)?;
        if character && self.has_character_trait(Some(card), &definition, "Techno-mage")? {
            let mut sources = Vec::new();
            for source in controlled(&self.state.instances, &card.controller_seat) {
                if self.mage_ready_source(source)? {
                    sources.push(json!({"id": source.id, "generation": source.entry_generation}));
                }
            }
            if !sources.is_empty() {
                let offer = literal(json!({
                    "targetId": id, "generation": generation, "rotation": sequence, "turn": turn,
                    "sources": sources,
                }))?;
                self.state.mage_ready_offers.get_or_insert_default().push(offer);
            }
        }
        self.queue_draw_rotation_offers(id, character, sequence)?;
        self.apply_doom_rotation_damage(id)
    }

    /// Blaylock, in play with its text and not used this turn.
    pub(super) fn mage_ready_source(&self, source: &CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(source)
            && !self.host_text_blanked(source)?
            && self.behavior(source)?.is_some_and(|behavior| {
                behavior.character.as_ref().is_some_and(|c| c.ready_mage_after_action == Some(true))
            })
            && source.effect_counters.as_ref().and_then(|counters| counters.get("mageReady")) != Some(&self.state.turn))
    }
}
