//! The condition events' lasting effects: Broken Allegiance's pay-or-discard payment, the
//! Sanctity and Nightwatch-purge turn rules, and the purge at the start of Draw. Sanctity's
//! opposition permission is in action_options.rs (`sanctityActions`).

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal},
};
use crate::model::{
    CardType, ConditionPayments, ConditionRules, ConditionRulesKind, PendingChoice, ZoneName,
};
use serde_json::{Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.applyConditionEffect, the allegiance, sanctity and nightwatch-purge kinds
    pub(crate) fn apply_condition_effect(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        if kind == "allegiance" {
            let target_id = targets.first().ok_or(EngineError::Invariant("an allegiance target"))?;
            let target = self.instance(target_id)?;
            let cost = self.def(target)?.printed_cost
                .ok_or(EngineError::Invariant("an allegiance target without a printed cost"))?;
            let payment = ConditionPayments {
                source_id: source_id.to_owned(),
                actor: actor.to_owned(),
                target_id: target.id.clone(),
                generation: target.entry_generation,
                cost,
            };
            self.state.condition_payments.get_or_insert_default().push(payment);
            return Ok(());
        }
        let (rule_kind, target) = match kind {
            "sanctity" => (ConditionRulesKind::Sanctity, targets.first().cloned().unwrap_or_default()),
            "nightwatch-purge" => {
                let borrowed: Vec<&str> = targets.iter().map(String::as_str).collect();
                (ConditionRulesKind::NightwatchPurge, self.target_seat(&borrowed, actor))
            }
            // ts: the conditionEffect kinds are allegiance, schism (applied before this call), sanctity and nightwatch-purge.
            _ => return Err(EngineError::Invariant("applyConditionEffect: a kind outside the conditionEffect enum")),
        };
        let id = format!("condition-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.state.condition_rules.get_or_insert_default().push(ConditionRules {
            play_id: None,
            id: id.clone(),
            kind: rule_kind,
            source_id: source_id.to_owned(),
            actor: actor.to_owned(),
            target,
            turn: self.state.turn,
        });
        self.record_benefit(json!({"kind": "turnRule", "ruleEffectId": id, "seatId": actor, "amount": 1}))
    }

    // ts: Engine.applyNightwatchPurges
    pub(crate) fn apply_nightwatch_purges(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let seats: Vec<String> = self.state.condition_rules.iter().flatten()
            .filter(|rule| rule.kind == ConditionRulesKind::NightwatchPurge && rule.turn == turn)
            .map(|rule| rule.target.clone())
            .collect();
        for seat in seats {
            let race = faction(&self.state, &seat)?.race.clone();
            let ids: Vec<String> = controlled(&self.state.instances, &seat).map(|card| card.id.clone()).collect();
            self.with_discard_batch(|engine| {
                for id in &ids {
                    let card = engine.instance(id)?;
                    let kind = engine.def(card)?.primary_type;
                    if engine.in_play(card)
                        && matches!(kind, CardType::Character | CardType::Fleet)
                        && !engine.loyal_to(card, Some(&race))?
                    {
                        engine.remove_instance(id, ZoneName::Discard)?;
                    }
                }
                Ok(())
            })?;
        }
        if let Some(rules) = self.state.condition_rules.as_mut() {
            rules.retain(|rule| rule.kind != ConditionRulesKind::NightwatchPurge || rule.turn != turn);
        }
        Ok(())
    }

    // ts: Engine.promptConditionPayment
    /// Whether a Broken Allegiance payment now waits for its target's owner.
    pub(crate) fn prompt_condition_payment(&mut self) -> EngineResult<bool> {
        loop {
            if self.pending_flow() == Some("condition-choice") {
                return Ok(false);
            }
            let Some(payment) = self.state.condition_payments.as_ref().and_then(|queue| queue.first()).cloned() else {
                return Ok(false);
            };
            let live = self.state.instances.get(&payment.target_id)
                .filter(|target| target.entry_generation == payment.generation && self.in_play(target));
            let Some(target) = live else {
                if let Some(queue) = self.state.condition_payments.as_mut()
                    && !queue.is_empty()
                {
                    queue.remove(0);
                }
                continue;
            };
            let owner = target.owner_seat.clone();
            let name = self.def(target)?.name.clone();
            let mut options = vec![json!({"id": "discard", "label": "Discard the character"})];
            if self.payment_spendable(faction(&self.state, &owner)?)? >= payment.cost as f64 {
                options.push(json!({"id": "pay", "label": format!("Apply {} influence", payment.cost)}));
            }
            let prior = serde_json::to_value(&self.state.pending)
                .map_err(|error| EngineError::Unrepresentable(format!("a prior pending choice: {error}")))?;
            let choice = self.choice(json!({
                "questionSourceId": payment.source_id, "chooserSeat": owner, "kind": "list",
                "optional": false, "visibility": "public",
                "prompt": format!("Apply {} influence or discard {name}.", payment.cost),
                "publicPrompt": format!("{} must pay or discard a character.", self.name(&owner)),
                "options": options, "min": 1, "max": 1,
            }), literal(json!({"flow": "condition-choice", "kind": "allegiance", "priorPending": prior}))?)?;
            self.prompt(choice);
            return Ok(true);
        }
    }

    // ts: Engine.finishConditionChoice, the allegiance kind
    pub(crate) fn finish_condition_payment(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        ids: &[String],
    ) -> EngineResult<()> {
        let payment = self.state.condition_payments.as_ref().and_then(|queue| queue.first()).cloned();
        let valid = payment.as_ref().is_some_and(|payment| {
            self.state.instances.get(&payment.target_id).is_some_and(|target| {
                target.owner_seat == actor && target.entry_generation == payment.generation && self.in_play(target)
            }) && self.state.instances.contains_key(&payment.source_id)
        });
        let Some(payment) = payment.filter(|_| valid) else {
            return rejected("That payment target changed.");
        };
        match ids.first().map(String::as_str) {
            Some("pay") => {
                if let Some(error) = self.pay_influence(actor, payment.cost as f64)? {
                    return Err(EngineError::Rejected(error));
                }
            }
            Some("discard") => {
                let play = self.state.event_plays.iter().rev()
                    .find(|play| play.source_instance_id.as_deref() == Some(payment.source_id.as_str()) && !play.reversed)
                    .map(|play| play.id.clone());
                let start = self.state.operations.len();
                let prior = std::mem::replace(&mut self.context.recording_event_effects, true);
                let ops = vec![literal(json!({"op": "discardTarget"}))?];
                let result = self.apply_ops(&payment.actor, &payment.source_id, &ops, std::slice::from_ref(&payment.target_id));
                self.context.recording_event_effects = prior;
                result?;
                if let Some(play_id) = play {
                    let added: Vec<String> = self.state.operations.iter().skip(start).map(|op| op.id.clone()).collect();
                    if let Some(play) = self.state.event_plays.iter_mut().find(|play| play.id == play_id) {
                        play.operation_ids.extend(added);
                    }
                }
            }
            _ => return rejected("Choose pay or discard."),
        }
        if let Some(queue) = self.state.condition_payments.as_mut()
            && !queue.is_empty()
        {
            queue.remove(0);
        }
        let prior = pending.resume.get("priorPending").cloned().unwrap_or(Value::Null);
        self.state.pending = serde_json::from_value(prior)
            .map_err(|error| EngineError::Unrepresentable(format!("a prior pending choice: {error}")))?;
        Ok(())
    }
}
