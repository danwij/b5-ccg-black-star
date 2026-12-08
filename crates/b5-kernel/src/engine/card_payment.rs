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

    // ts: Engine.rotateCard and Engine.markRotated, for a cost paid by the card's controller
    pub(crate) fn rotate_for_cost(&mut self, id: &str, actor: &str) -> EngineResult<()> {
        self.rotate_by_controller(id, actor, RotationPurpose::Cost)
    }

    // ts: Engine.rotateCard and Engine.markRotated, by the card's controller
    pub(crate) fn rotate_by_controller(&mut self, id: &str, actor: &str, purpose: RotationPurpose) -> EngineResult<()> {
        let card = self
            .state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("rotateCard: the card"))?;
        guard(
            self.context.effect_application.is_some(),
            "rotateCard: during an effect",
        )?;
        guard(
            card.controller_seat != actor,
            "rotateCard: another seat's card",
        )?;
        if card.rotated {
            // A prepaid rotation needs a foreign action.
            guard(
                !self.foreign_character_frames().is_empty(),
                "rotateCard: a prepaid rotation",
            )?;
            return Ok(());
        }
        let allowed = match purpose {
            RotationPurpose::Effect => self.can_rotate_card_for_effect(card)?,
            RotationPurpose::Cost => self.can_rotate_card_for_cost(card)?,
            RotationPurpose::Repair => return Err(EngineError::Invariant("rotateCard: a repair by its own path")),
        };
        if !allowed {
            return rejected("That card cannot rotate for this action.");
        }
        let cost = self.host_rotate_influence_cost(card)?;
        if cost > 0.0
            && let Some(error) = self.pay_influence(actor, cost)?
        {
            return rejected(error);
        }
        self.mark_rotated_for_cost(id)
    }

    // ts: Engine.rotateCard and Engine.markRotated, for a First One location rotated as an
    // effect, once `canRotateCard` has allowed it
    pub(crate) fn rotate_location_for_effect(
        &mut self,
        id: &str,
        actor: &str,
    ) -> EngineResult<()> {
        guard(
            self.context.effect_application.is_some(),
            "rotateCard: during an effect",
        )?;
        let card = self
            .state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("rotateCard: the card"))?;
        let cost = self.host_rotate_influence_cost(card)?;
        if cost > 0.0
            && let Some(error) = self.pay_influence(actor, cost)?
        {
            return rejected(error);
        }
        self.mark_rotated_for_cost(id)
    }

    // ts: Engine.markRotated, with the rest of Engine.rotateCard
    pub(crate) fn mark_rotated_for_cost(&mut self, id: &str) -> EngineResult<()> {
        let card = self
            .state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("rotateCard: the card"))?;
        guard(
            self.state.monitored_fulfillment.is_some(),
            "markRotated: a monitored fulfillment",
        )?;
        guard(
            self.state.tactical_attack.is_some(),
            "rotateCard: a tactical attack",
        )?;
        let definition = self.def(card)?;
        let character = card.converted_card_type.map_or(
            definition.primary_type == CardType::Character,
            |converted| serde_json::to_value(converted).is_ok_and(|value| value == "character"),
        );
        if definition.primary_type == CardType::Character && self.is_techno_mage(card)? {
            for source in controlled(&self.state.instances, &card.controller_seat) {
                guard(
                    self.in_play(source)
                        && !self.host_text_blanked(source)?
                        && self.behavior(source)?.is_some_and(|b| {
                            b.character
                                .as_ref()
                                .is_some_and(|c| c.ready_mage_after_action == Some(true))
                        }),
                    "markRotated: a Techno-mage ready offer",
                )?;
            }
        }
        guard(
            self.behavior(card)?.is_some_and(|b| {
                b.fleet
                    .as_ref()
                    .is_some_and(|f| f.gain_influence_when_rotated.is_some())
            }),
            "rotateCard: influence for a rotation",
        )?;
        let mut stim_sources = Vec::new();
        for attached in self.state.instances.values() {
            if attached.attached_to.as_deref() != Some(id)
                || attached.neutralized || !self.in_play(attached)
            {
                continue;
            }
            if let Some(behavior) = self.behavior(attached)?
                && let Some(damage) = behavior.aftermath.as_ref().and_then(|a| a.host_damage_when_rotated)
                && damage.0 > 0.0
            {
                guard(behavior.id != "aftermath.stim-addiction" || damage.0 != 1.0,
                    "applyHostDamageWhenRotated")?;
                stim_sources.push(attached.id.clone());
            }
        }
        let stim_damage = if let [source] = stim_sources.as_slice() {
            if self.effect_source_applies(self.instance(source)?, card, None, &[])? { 1.0 } else { 0.0 }
        } else {
            super::helpers::length_i64(stim_sources.len(), "rotation damage sources")? as f64
        };
        // The ordinary non-neutralizing rotation does not need damage-source-aware followups.
        if stim_damage > 0.0 {
            self.sanctuary_guard(id)?;
            guard(!character || card.neutralized || card.medical_treatment.is_some()
                || card.normal_damage as f64 + stim_damage >= self.neutralization_threshold(card)?,
                "applyHostDamageWhenRotated: a neutralization or treatment")?;
        }
        let sequence = self.state.next_serial;
        self.state.next_serial += 1;
        let turn = self.state.turn;
        let card = self.instance_mut(id)?;
        card.rotated = true;
        card.rotation_sequence = Some(sequence);
        let generation = card.entry_generation;
        self.queue_draw_rotation_offers(id, character, sequence)?;
        if character {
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
        if stim_damage > 0.0 {
            // Damage is part of paying to rotate, so it has no event-benefit receipt.
            let mut refs = Vec::new();
            for source in &stim_sources {
                refs.push(crate::model::IdGeneration {
                    id: source.clone(), generation: self.instance(source)?.entry_generation,
                });
            }
            let single = match stim_sources.as_slice() {
                [source] => Some(source.as_str()),
                [] | [_, _, ..] => None,
            };
            let previous = self.context.damage_source_refs.replace(refs);
            let damaged = self.add_damage_from(single, id, stim_damage);
            self.context.damage_source_refs = previous;
            damaged?;
            self.check_neutralization(id)?;
        }
        self.apply_doom_rotation_damage(id)?;
        Ok(())
    }
}
