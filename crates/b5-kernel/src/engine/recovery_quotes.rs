//! What removing damage would be worth, and the events whose influence payment is chosen.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{action_active, faction, literal, safe_integer},
    participation::{ability_named, role_text},
    stat_reads::led_fleet_ids,
};
use crate::model::{
    CardInstance, CardType, CommitmentRole, ConflictState, ConflictStateStatus, EffectOp, EventBehavior, JsNumber,
    SupportOrOppose, VariableInfluenceSpec, ZoneName, js,
};
use serde_json::{Value, json};

fn open(conflict: &&ConflictState) -> bool {
    !conflict.face_down && !conflict.multi_side && conflict.status == ConflictStateStatus::Initiated
}

fn per_point(spec: &VariableInfluenceSpec) -> f64 {
    match spec {
        VariableInfluenceSpec::DiscardHand(spec) => spec.per_point.0,
        VariableInfluenceSpec::Repair(spec)
        | VariableInfluenceSpec::HealNormal(spec)
        | VariableInfluenceSpec::RemoveSevere(spec) => spec.per_point.0,
        VariableInfluenceSpec::Ability(spec) => spec.per_point.0,
    }
}

// ts: Engine.variableStep
pub(super) fn variable_step(spec: &VariableInfluenceSpec) -> f64 {
    match spec {
        VariableInfluenceSpec::RemoveSevere(_) | VariableInfluenceSpec::DiscardHand(_) => 1.0,
        VariableInfluenceSpec::Repair(_) | VariableInfluenceSpec::HealNormal(_) | VariableInfluenceSpec::Ability(_) => {
            per_point(spec)
        }
    }
}

impl Engine {
    /// A fleet or character with no rules, modifiers, marks or cards of its own.
    fn plain_fighter(&self, card: &CardInstance) -> EngineResult<bool> {
        let kind = self.def(card)?.primary_type;
        let behavior = self.behavior(card)?;
        let rules = match kind {
            CardType::Fleet => behavior.as_ref().and_then(|behavior| behavior.fleet.as_ref()).map(serde_json::to_value),
            CardType::Character => {
                behavior.as_ref().and_then(|behavior| behavior.character.as_ref()).map(serde_json::to_value)
            }
            CardType::Group
            | CardType::Location
            | CardType::Enhancement
            | CardType::Agenda
            | CardType::Event
            | CardType::Contingency
            | CardType::Conflict
            | CardType::Aftermath => return Ok(false),
        }
        .transpose()
        .map_err(|error| EngineError::Unrepresentable(format!("a fighter's rules: {error}")))?;
        if rules.as_ref().and_then(Value::as_object).is_some_and(|fields| !fields.is_empty())
            || !card.continuous.is_empty()
            || card.combat_restrictions.as_ref().is_some_and(|rules| !rules.is_empty())
        {
            return Ok(false);
        }
        let marks = serde_json::to_value(&card.marks)
            .map_err(|error| EngineError::Unrepresentable(format!("a fighter's marks: {error}")))?;
        Ok(!marks.as_object().into_iter().flatten().any(|(_, amount)| amount.as_f64().is_some_and(|n| n != 0.0))
            && !self.state.instances.values().any(|other| {
                self.in_play(other)
                    && (other.attached_to.as_deref() == Some(card.id.as_str())
                        || led_fleet_ids(&self.state, other).contains(&card.id.as_str()))
            }))
    }

    // ts: Engine.recoverySurvivalThreats
    /// The attacks that would neutralize the target now and no longer would after the removal.
    pub(super) fn recovery_survival_threats(&self, target: &CardInstance, removed: f64) -> EngineResult<i64> {
        if removed <= 0.0
            || target.neutralized
            || target.ignore_normal_damage_until_eot == Some(true)
            || self.state.attack_context.is_some()
            || !self.public_development_quote_safe()
            || !self.plain_fighter(target)?
        {
            return Ok(0);
        }
        let threshold = self.neutralization_threshold(target)?.max(1.0);
        let damaged = target.normal_damage as f64;
        let mut avoided = 0;
        for conflict in self.state.conflicts.iter().filter(open) {
            for attacker in self.state.instances.values() {
                if attacker.face_down
                    || attacker.controller_seat == target.controller_seat
                    || !self.plain_fighter(attacker)?
                    || !self.attack_targets(attacker, conflict, &attacker.controller_seat)?
                        .iter().any(|card| card.id == target.id)
                {
                    continue;
                }
                let abilities = self.attack_effective_abilities(target, conflict, attacker)?;
                let [ability] = abilities.as_slice() else {
                    continue;
                };
                if !self.attack_use_sources(attacker, *ability, target)?.contains(ability) {
                    continue;
                }
                let damage = self.resist_traced(target, self.outgoing_damage(attacker, *ability)?,
                    Some((*ability).into()), false, Some(attacker), true, Some(&conflict.id), None)?;
                if damaged + damage >= threshold && js::max(0.0, damaged - removed) + damage < threshold {
                    avoided += 1;
                }
            }
        }
        Ok(avoided)
    }

    // ts: Engine.recoveryConflictGains
    /// The ability the removal would return to the target in each open conflict.
    pub(super) fn recovery_conflict_gains(
        &self,
        source: &CardInstance,
        target: &CardInstance,
        removed: f64,
        rotates_source: bool,
    ) -> EngineResult<Vec<Value>> {
        if target.neutralized || removed <= 0.0 || source.id == target.id && rotates_source
            || !self.state.conflicts.iter().any(|conflict| open(&conflict))
        {
            return Ok(Vec::new());
        }
        let left = js::max(self.normal_damage_floor(target)?, target.normal_damage as f64 - removed);
        let mut healed = self.clone();
        healed.instance_mut(&target.id)?.normal_damage = safe_integer(left, "a healed card's damage")?;
        let definition = self.def(target)?;
        let mut gains = Vec::new();
        for conflict in self.state.conflicts.iter().filter(open) {
            let Some(ability) = ability_named(&conflict.r#type) else {
                continue;
            };
            let entry = conflict.commitments.iter().find(|entry| {
                entry.instance_id == target.id
                    && matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose)
                    && entry.as_ability == ability
                    && entry.source_ability == ability
                    && entry.half_contribution != Some(true)
                    && entry.entry_generation.is_none_or(|generation| generation == target.entry_generation)
                    && action_active(&self.state, entry.card_action_id.as_deref())
            });
            let current = self.reader().current_ability(target, &definition, ability)?;
            let amount = healed.reader().current_ability(healed.instance(&target.id)?, &definition, ability)? - current;
            if amount <= 0.0 {
                continue;
            }
            for (role, committed) in [
                (SupportOrOppose::Support, CommitmentRole::Support),
                (SupportOrOppose::Oppose, CommitmentRole::Oppose),
            ] {
                let offered = match entry {
                    Some(entry) => entry.role == committed,
                    None => self.can_participate(target, conflict, role, &target.controller_seat)?,
                };
                if !offered {
                    continue;
                }
                let contribution = if rotates_source
                    && source.id != target.id
                    && self.can_participate(source, conflict, role, &source.controller_seat)?
                {
                    self.reader().current_ability(source, self.def(source)?.as_ref(), ability)?
                } else {
                    0.0
                };
                gains.push(json!({
                    "conflictId": conflict.id, "role": role_text(role), "amount": JsNumber(amount),
                    "committed": entry.is_some(), "currentAbility": JsNumber(current),
                    "sourceContribution": JsNumber(contribution),
                }));
            }
        }
        Ok(gains)
    }

    // ts: Engine.variableEventDiscount
    pub(super) fn variable_event_discount(&self, actor: &str, target: &CardInstance) -> EngineResult<f64> {
        let gathering = faction(&self.state, actor)?.gathering_discount_until_turn == Some(self.state.turn);
        let own = if target.controller_seat == actor && self.in_play(target) && !self.host_text_blanked(target)? {
            self.behavior(target)?
                .and_then(|behavior| behavior.character.as_ref()?.own_event_on_self_discount)
                .map_or(0.0, |amount| amount.0)
        } else {
            0.0
        };
        Ok(if gathering { 4.0 } else { 0.0 } + own)
    }

    // ts: Engine.variableMax
    pub(super) fn variable_max(
        &self,
        actor: &str,
        spec: &VariableInfluenceSpec,
        target: &CardInstance,
        discount: f64,
    ) -> EngineResult<f64> {
        let seat = faction(&self.state, actor)?;
        let spendable = if matches!(spec, VariableInfluenceSpec::Repair(_)) {
            self.payment_development_spendable(seat, &self.final_payment_hooks(), None)?
        } else {
            self.payment_spendable(seat)?
        };
        let maximum = spendable.floor() + discount;
        Ok(match spec {
            VariableInfluenceSpec::Repair(spec) => js::min(maximum, self.repair_maximum(target)? * spec.per_point.0),
            VariableInfluenceSpec::HealNormal(spec) => {
                js::min(maximum, target.normal_damage as f64 * spec.per_point.0)
            }
            VariableInfluenceSpec::Ability(spec) => match spec.cap {
                Some(cap) => {
                    let current = self.reader().current_ability(target, self.def(target)?.as_ref(), spec.ability)?;
                    js::min(maximum, js::max(0.0, cap.0 - current) * spec.per_point.0)
                }
                None => maximum,
            },
            VariableInfluenceSpec::RemoveSevere(_) | VariableInfluenceSpec::DiscardHand(_) => maximum,
        })
    }

    // ts: Engine.variableInfluenceOps
    pub(super) fn variable_influence_op(
        &self,
        spec: &VariableInfluenceSpec,
        target: &CardInstance,
        paid: f64,
    ) -> EngineResult<EffectOp> {
        let amount = JsNumber((paid / per_point(spec)).floor());
        literal(match spec {
            VariableInfluenceSpec::DiscardHand(spec) => {
                json!({"op": "discardHandTypeOrShow", "cardType": spec.card_type, "amount": amount})
            }
            VariableInfluenceSpec::Ability(spec) => json!({
                "op": "continuousAbility", "ability": spec.ability,
                "amount": JsNumber(self.variable_ability_op(spec, target, paid)?), "until": "endOfTurn",
            }),
            VariableInfluenceSpec::Repair(_)
            | VariableInfluenceSpec::HealNormal(_)
            | VariableInfluenceSpec::RemoveSevere(_) => json!({
                "op": "removeDamage",
                "kind": if matches!(spec, VariableInfluenceSpec::RemoveSevere(_)) { "severe" } else { "normal" },
                "amount": amount, "repair": matches!(spec, VariableInfluenceSpec::Repair(_)),
            }),
        })
    }

    // ts: Engine.eventRecoveryChoices
    pub(super) fn event_recovery_choices(
        &self,
        actor: &str,
        source: &CardInstance,
        event: &EventBehavior,
        target_id: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let Some(spec @ (VariableInfluenceSpec::Repair(_) | VariableInfluenceSpec::HealNormal(_))) =
            event.variable_influence.as_ref()
        else {
            return Ok(None);
        };
        if source.controller_seat != actor || source.zone != ZoneName::Hand || !event.ops.is_empty() {
            return Ok(None);
        }
        let written = serde_json::to_value(event)
            .map_err(|error| EngineError::Unrepresentable(format!("a recovery event: {error}")))?;
        if !written.as_object().is_some_and(|fields| fields.keys().all(|key| {
            matches!(key.as_str(), "influenceCost" | "target" | "recordEffects" | "variableInfluence" | "ops")
        })) {
            return Ok(None);
        }
        let repair = matches!(spec, VariableInfluenceSpec::Repair(_));
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        let mut quotes = Vec::new();
        for target in self.ordinary_event_targets(actor, source, event)? {
            if target.controller_seat != actor
                || target.face_down
                || target_id.is_some_and(|id| id != target.id)
                || !self.variable_target_legal(actor, spec, target)?
            {
                continue;
            }
            let discount = self.variable_event_discount(actor, target)?;
            let (maximum, step) = (self.variable_max(actor, spec, target, discount)?, variable_step(spec));
            let blocked = self.fleet_damage_removal_blocked(target)? || repair && self.fleet_repair_blocked(target)?;
            let mut removable = js::max(0.0, target.normal_damage as f64 - self.normal_damage_floor(target)?);
            if repair && let Some(cap) = self.repair_cap_remaining(target)? {
                removable = js::min(removable, cap);
            }
            let count = safe_integer((maximum / step).floor(), "a variable payment count")?;
            for index in 0..=count {
                let payment = index as f64 * step;
                let amount = if blocked { 0.0 } else { js::min((payment / per_point(spec)).floor(), removable) };
                let healing = if repair { 0.0 } else { self.healing_influence_cost(target, amount)? };
                let price = js::max(0.0, payment - discount) + healing;
                if price > spendable {
                    continue;
                }
                quotes.push(json!({
                    "sourceRef": source.id, "targetRef": target.id,
                    "rotatesSource": false, "consumesSource": true, "paymentAmount": JsNumber(payment),
                    "survivalThreatsAvoided": self.recovery_survival_threats(target, amount)?,
                    "conflictGains": self.recovery_conflict_gains(source, target, amount, false)?,
                    "normalRemoved": JsNumber(amount), "severeRemoved": 0,
                    "unneutralizes": false, "influenceCost": JsNumber(price),
                }));
            }
        }
        Ok((!quotes.is_empty()).then_some(quotes))
    }
}
