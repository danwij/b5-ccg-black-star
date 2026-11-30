//! Repairing damaged fleets and locations in the action menu: `canRepair`, the free Drakh repair
//! and their recovery previews (gameplay spine, milestone 15). The repair command itself is not
//! translated.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, safe_integer},
};
use crate::model::{
    CardInstance, CardType, EnhancementBehaviorUnmarkedFleetServices, FactionState, MarkName, js,
};
use serde_json::{Value, json};

impl Engine {
    // ts: Engine.fleetDamageRemovalBlocked
    pub(super) fn fleet_damage_removal_blocked(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(card)
            && self.behavior(card)?.is_some_and(|b| {
                b.fleet.as_ref().and_then(|f| f.damage_removal_blocked) == Some(true)
            })
            && !self.host_text_blanked(card)?)
    }

    // ts: Engine.fleetRepairBlocked
    pub(crate) fn fleet_repair_blocked(&self, card: &CardInstance) -> EngineResult<bool> {
        if self.fleet_damage_removal_blocked(card)? {
            return Ok(true);
        }
        if self.def(card)?.primary_type != CardType::Fleet {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            if self.in_play(source)
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.block_fleet_repair.is_some())
                })
                && !self.host_text_blanked(source)?
                && self
                    .faction_enhancement_targets(source)?
                    .contains(&card.controller_seat)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.hostRepairMaxPerTurn
    pub(super) fn host_repair_max_per_turn(&self, card: &CardInstance) -> EngineResult<f64> {
        let mut cap = 0.0;
        for attached in self.state.instances.values() {
            if attached.attached_to.as_deref() != Some(card.id.as_str())
                || attached.neutralized
                || !self.in_play(attached)
            {
                continue;
            }
            let amount = self
                .behavior(attached)?
                .and_then(|b| b.aftermath.as_ref()?.host_repair_max_per_turn)
                .map_or(0.0, |amount| amount.0);
            if amount > 0.0 {
                cap = if cap == 0.0 {
                    amount
                } else {
                    js::min(cap, amount)
                };
            }
        }
        Ok(cap)
    }

    /// The normal damage left under the card's repair cap this turn, if it has one.
    fn repair_cap_remaining(&self, card: &CardInstance) -> EngineResult<Option<f64>> {
        let cap = self.host_repair_max_per_turn(card)?;
        let removed = card.normal_damage_removed_this_turn.unwrap_or(0) as f64;
        Ok((cap > 0.0).then(|| js::max(0.0, cap - removed)))
    }

    // ts: Engine.repairAmountOptions, the maximum
    fn repair_maximum(&self, card: &CardInstance) -> EngineResult<f64> {
        let damage = card.normal_damage as f64;
        Ok(self
            .repair_cap_remaining(card)?
            .map_or(damage, |remaining| js::min(remaining, damage)))
    }

    // ts: Engine.unmarkedFleetServices
    fn unmarked_fleet_services(
        &self,
        actor: &str,
    ) -> EngineResult<Vec<EnhancementBehaviorUnmarkedFleetServices>> {
        let seat = faction(&self.state, actor)?;
        if self.faction_mark_total(seat, MarkName::Shadow)? != 0.0
            || self.faction_mark_total(seat, MarkName::Vorlon)? != 0.0
        {
            return Ok(Vec::new());
        }
        let mut result = Vec::new();
        for source in self.state.instances.values() {
            if !self.in_play(source) || source.face_down || self.host_text_blanked(source)? {
                continue;
            }
            if let Some(spec) = self
                .behavior(source)?
                .and_then(|b| b.enhancement.as_ref()?.unmarked_fleet_services.clone())
            {
                result.push(spec);
            }
        }
        Ok(result)
    }

    // ts: Engine.repairInfluenceCost
    fn repair_influence_cost(&self, card: &CardInstance, amount: f64) -> EngineResult<f64> {
        if self
            .active_host_enhancements(card)?
            .iter()
            .any(|effect| effect.host_repairs_without_influence == Some(true))
        {
            return Ok(0.0);
        }
        let mut per_influence = 1.0;
        if self.def(card)?.primary_type == CardType::Fleet {
            for spec in self.unmarked_fleet_services(&card.controller_seat)? {
                per_influence = js::max(per_influence, spec.repair_per_influence.0);
            }
        }
        Ok((amount / per_influence).ceil())
    }

    /// The influence a repair of this card is paid from.
    fn repair_spendable(&self, seat: &FactionState, card: &CardInstance) -> EngineResult<f64> {
        if self.def(card)?.primary_type == CardType::Fleet {
            self.payment_development_spendable(seat, &self.final_payment_hooks(), None)
        } else {
            self.payment_spendable(seat)
        }
    }

    // ts: Engine.canRepair
    pub(crate) fn can_repair(
        &self,
        seat: &FactionState,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        // TypeScript asks about blocked repairs and the rotation first; both are pure, so the
        // card's own necessary conditions may be tested before them.
        let kind = self.def(card)?.primary_type;
        if (kind != CardType::Fleet && kind != CardType::Location)
            || card.neutralized
            || card.rotated
            || card.normal_damage <= 0
        {
            return Ok(false);
        }
        if self.fleet_repair_blocked(card)?
            || !self.can_rotate_card_to_repair(card, &seat.seat_id)?
        {
            return Ok(false);
        }
        Ok(self.repair_maximum(card)? > 0.0
            && self.repair_spendable(seat, card)? >= self.repair_influence_cost(card, 1.0)?)
    }

    // ts: Engine.repairRecoveryPreview
    fn repair_recovery_preview(&self, card: &CardInstance, amount: f64) -> EngineResult<Value> {
        let cost = self.repair_influence_cost(card, amount)?;
        Ok(json!({
            "sourceRef": card.id,
            "targetRef": card.id,
            "normalRemoved": safe_integer(amount, "a recovery preview")?,
            "severeRemoved": 0,
            "unneutralizes": false,
            "influenceCost": safe_integer(cost, "a recovery preview")?,
        }))
    }

    // ts: Engine.repairRecoveryChoices
    pub(crate) fn repair_recovery_choices(&self, card: &CardInstance) -> EngineResult<Vec<Value>> {
        // ts: Engine.repairAmountOptions
        let maximum = self.repair_maximum(card)?;
        let controller = faction(&self.state, &card.controller_seat)?;
        let mut affordable = Vec::new();
        for step in 1..=safe_integer(maximum, "a repair amount")? {
            let amount = step as f64;
            if self.repair_spendable(controller, card)? >= self.repair_influence_cost(card, amount)?
            {
                affordable.push(amount);
            }
        }
        // Mirror the native action's amount prompt: otherwise it executes the full repair.
        let prompted = maximum > 1.0
            && (self.repair_influence_cost(card, maximum)? == 0.0
                || !self.unmarked_fleet_services(&card.controller_seat)?.is_empty()
                || !affordable.contains(&maximum));
        let amounts = if prompted { affordable } else { vec![maximum] };
        amounts
            .into_iter()
            .map(|amount| self.repair_recovery_preview(card, amount))
            .collect()
    }

    // ts: Engine.freeRepairSources
    pub(crate) fn free_repair_sources(
        &self,
        actor: &str,
        target: &CardInstance,
    ) -> EngineResult<Vec<&CardInstance>> {
        let turn = self.state.turn;
        if target.controller_seat != actor
            || !self.in_play(target)
            || self.def(target)?.primary_type != CardType::Fleet
            || target.rotated
            || target.neutralized
            || target.neutralized_at_turn == Some(turn)
            || target.normal_damage <= 0
            || !self.loyal_to(target, Some("Drakh"))?
            || self.fleet_repair_blocked(target)?
            || !self.can_rotate_card_for_cost(target)?
        {
            return Ok(Vec::new());
        }
        if self.repair_cap_remaining(target)? == Some(0.0) {
            return Ok(Vec::new());
        }
        let definition = self.def(target)?;
        let military = definition.printed_abilities.military.unwrap_or(0)
            + target.printed_delta.military.unwrap_or(0);
        let mut sources = Vec::new();
        for source in controlled(&self.state.instances, actor) {
            let Some(maximum) = self.behavior(source)?.and_then(|b| {
                b.fleet
                    .as_ref()?
                    .free_small_drakh_repair
                    .as_ref()
                    .map(|spec| spec.printed_maximum.0)
            }) else {
                continue;
            };
            if self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && source.normal_damage == 0
                && source.severe_damage == 0
                && military as f64 <= maximum
            {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    // ts: Engine.freeRepairRecoveryPreview
    /// The repaired fleet pays the rotation opportunity, even if the provider is rotated.
    pub(crate) fn free_repair_recovery_preview(
        &self,
        target: &CardInstance,
        provider: &CardInstance,
    ) -> EngineResult<Value> {
        let amount = if self.fleet_damage_removal_blocked(target)? {
            0.0
        } else {
            let repair = self
                .behavior(provider)?
                .and_then(|b| {
                    b.fleet
                        .as_ref()?
                        .free_small_drakh_repair
                        .as_ref()
                        .map(|spec| spec.amount.0)
                })
                .ok_or(EngineError::Invariant("a free repair provider"))?;
            let above_floor = js::max(
                0.0,
                target.normal_damage as f64 - self.normal_damage_floor(target)?,
            );
            let uncapped = js::min(repair, above_floor);
            self.repair_cap_remaining(target)?
                .map_or(uncapped, |remaining| js::min(uncapped, remaining))
        };
        Ok(json!({
            "sourceRef": target.id,
            "targetRef": target.id,
            "normalRemoved": safe_integer(amount, "a recovery preview")?,
            "severeRemoved": 0,
            "unneutralizes": false,
            "influenceCost": safe_integer(
                self.host_rotate_influence_cost(target)?,
                "a recovery preview",
            )?,
        }))
    }

    /// The probe `canRepairHarmed`: the card readied and damaged on a copy, then everything the
    /// action menu asks about repairing it.
    pub(crate) fn probe_harmed_repair(&mut self, id: &str, damage: i64) -> EngineResult<Value> {
        let card = self
            .state
            .instances
            .get_mut(id)
            .ok_or(EngineError::Invariant("canRepairHarmed: a card"))?;
        card.normal_damage = damage;
        card.rotated = false;
        card.neutralized = false;
        let card = self
            .state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("canRepairHarmed: a card"))?;
        let actor = card.controller_seat.as_str();
        let seat = faction(&self.state, actor)?;
        let mut free = Vec::new();
        for source in self.free_repair_sources(actor, card)? {
            free.push(json!({
                "id": source.id,
                "preview": self.free_repair_recovery_preview(card, source)?,
            }));
        }
        let repairable = self.can_repair(seat, card)?;
        let choices = if repairable {
            self.repair_recovery_choices(card)?
        } else {
            Vec::new()
        };
        Ok(json!({ "repairable": repairable, "choices": choices, "free": free }))
    }
}
