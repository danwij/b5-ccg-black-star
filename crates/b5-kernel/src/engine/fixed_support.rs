//! Influential Lords: what its fixed support would do in each public conflict, and what it costs.

use super::{
    Engine,
    action_options::activation_choices,
    activation_options::supported,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal, safe_integer},
    stat_reads::conflict_can_reward_faction,
};
use crate::model::{ActivatedBehavior, CardInstance, ConflictState, JsNumber, ZoneName, js};
use serde_json::{Map, Value, json};

/// One way to bring the source into play; a source already there needs none.
struct Payment {
    cost: f64,
    sponsor: Option<String>,
    rotation: Option<String>,
}

fn margin(strength: &Value) -> f64 {
    let side = |key: &str| strength.get(key).and_then(Value::as_f64).unwrap_or(0.0);
    side("support") - side("opposition")
}

impl Engine {
    // ts: Engine.fixedSupportPreviews
    /// `None` is TypeScript's `undefined`: no preview for this card.
    pub(crate) fn fixed_support_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        choice_id: Option<&str>,
        conflict_id: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let Some(behavior) = self.behavior(source)?.filter(|b| b.id == "group.influential-lords") else {
            return Ok(None);
        };
        if !self.public_development_quote_safe() {
            return Ok(None);
        }
        let hand = source.zone == ZoneName::Hand;
        let mut placed = source.clone();
        let mut probe = self.clone();
        if hand {
            placed.zone = ZoneName::Support;
            placed.face_down = false;
            placed.rotated = false;
            placed.neutralized = false;
            *probe.instance_mut(&source.id)? = placed.clone();
        }
        let payments = if hand {
            self.fixed_support_payments(actor, source)?
        } else {
            vec![Payment { cost: 0.0, sponsor: None, rotation: None }]
        };
        let mut base: Option<Engine> = None;
        let mut visited = 0;
        let mut out = Vec::new();
        for choice in activation_choices(&behavior) {
            if choice_id.is_some_and(|id| choice.choice_id.as_deref() != Some(id))
                || !choice.fixed_reward_support.is_some_and(|amount| js::truthy_number(amount.0))
                || choice.support_strength_ability.is_none()
                || !hand && !self.shared_activation_available(actor, source, choice)?
            {
                continue;
            }
            let mut targets: Vec<Option<&ConflictState>> = Vec::new();
            if hand && conflict_id.is_none() {
                targets.push(None);
            }
            for conflict in &self.state.conflicts {
                if !conflict.face_down
                    && !conflict.multi_side
                    && conflict_id.is_none_or(|id| id == conflict.id)
                    && probe.activation_target_legal(actor, &placed, supported(choice)?, None, Some(&conflict.id))?
                {
                    targets.push(Some(conflict));
                }
            }
            for payment in &payments {
                for target in &targets {
                    visited += 1;
                    if visited > 32 {
                        break;
                    }
                    // An unsupported public continuation carries no positive quote.
                    match self.fixed_support_rows(actor, source, choice, payment, *target, &mut base, &mut out) {
                        Ok(()) | Err(EngineError::Rejected(_)) => {}
                        Err(other) => return Err(other),
                    }
                }
            }
        }
        Ok(Some(out))
    }

    /// The sponsors that could bring the source in, cheapest first.
    fn fixed_support_payments(&self, actor: &str, source: &CardInstance) -> EngineResult<Vec<Payment>> {
        let seat = faction(&self.state, actor)?;
        let definition = self.def(source)?;
        let mut payments = Vec::new();
        for sponsor in self.sponsorship_sponsors(seat, source)? {
            let price = self.sponsor_instance_cost(seat, source, None, Some(&sponsor.id), 0.0)?;
            if let Some(cost) = price.cost()
                && self.sponsor_affordable(seat, source, sponsor, Some(price))?
            {
                let rotates = !js::truthy_number(self.named_sponsor_discount(sponsor, &definition)?);
                let fee = if rotates { self.host_rotate_influence_cost(sponsor)? } else { 0.0 };
                payments.push(Payment {
                    cost: self.sponsor_payable(seat, &definition, cost)? + fee,
                    sponsor: Some(sponsor.id.clone()),
                    rotation: rotates.then(|| sponsor.id.clone()),
                });
            }
        }
        if let Some(cost) = self.sponsor_instance_cost(seat, source, None, Some("faction"), 0.0)?.cost()
            && self.faction_may_sponsor(seat, source)?
        {
            let cost = self.sponsor_payable(seat, &definition, cost)?;
            if cost <= self.payment_spendable(seat)? {
                payments.push(Payment { cost, sponsor: Some("faction".to_owned()), rotation: None });
            }
        }
        payments.sort_by(|a, b| a.cost.total_cmp(&b.cost));
        Ok(payments)
    }

    /// Plays one payment, and the support itself when there is a conflict, on a public copy.
    #[expect(clippy::too_many_arguments, reason = "the loop state of TypeScript's fixedSupportPreviews")]
    fn fixed_support_rows(
        &self,
        actor: &str,
        source: &CardInstance,
        choice: &ActivatedBehavior,
        payment: &Payment,
        target: Option<&ConflictState>,
        base: &mut Option<Engine>,
        out: &mut Vec<Value>,
    ) -> EngineResult<()> {
        let hand = source.zone == ZoneName::Hand;
        let public = match base {
            Some(public) => public,
            None => base.insert(self.planning_world(actor)?),
        };
        let mut q = public.what_if_world(actor);
        let spent = q.paid_influence(actor)?;
        let blocked = q.standard_victory_blocked(faction(&q.state, actor)?)?;
        let alive: Vec<String> = controlled(&q.state.instances, actor)
            .filter(|card| q.in_play(card) && !card.neutralized)
            .map(|card| card.id.clone())
            .collect();
        let before = match target {
            Some(conflict) => match self.public_conflict_strength(conflict)? {
                Some(strength) => margin(&strength),
                None => return Ok(()),
            },
            None => 0.0,
        };
        let amount = choice.fixed_reward_support.ok_or(EngineError::Invariant("a fixed support amount"))?;
        let played = q.planned(|q| {
            if hand {
                let fee = match &payment.rotation {
                    Some(id) => q.host_rotate_influence_cost(q.instance(id)?)?,
                    None => 0.0,
                };
                if q.pay_influence(actor, payment.cost - fee)?.is_some() {
                    return Ok(false);
                }
                if let Some(id) = &payment.rotation {
                    q.rotate_for_cost(id, actor)?;
                }
                let sponsor = payment.sponsor.as_deref().filter(|id| *id != "faction");
                q.enter_play_sponsored(&source.id, ZoneName::Support, actor, actor, sponsor)?;
            }
            if let Some(conflict) = target {
                let cost = q.activation_cost(actor, q.instance(&source.id)?, supported(choice)?)?;
                if q.pay_influence(actor, cost)?.is_some() {
                    return Ok(false);
                }
                q.rotate_for_cost(&source.id, actor)?;
                let key = format!("activate:{}", choice.choice_id.as_deref().unwrap_or("undefined"));
                let action = q.begin_card_action(&source.id, &key)?;
                q.context.current_source_action_id = Some(action);
                let op = literal(json!({
                    "op": "conflictStrength", "role": "support", "sideSeat": conflict.initiator_seat,
                    "amount": safe_integer(amount.0, "reward support")?,
                }))?;
                q.apply_ops(actor, &source.id, &[op], std::slice::from_ref(&conflict.id))?;
                q.context.current_source_action_id = None;
            }
            Ok(true)
        })?;
        if !played {
            return Ok(());
        }
        let mut beneficiaries = Vec::new();
        if let Some(conflict) = target {
            for seat in active_factions(&self.state) {
                if conflict_can_reward_faction(&self.state, conflict, &seat.seat_id)? {
                    beneficiaries.push(seat.seat_id.clone());
                }
            }
        }
        q.replacement_followup_branches(actor, 1, &mut |settled, _| {
            let mut row = Map::new();
            let mut cost = (settled.paid_influence(actor)? - spent).max(0) as f64;
            match target {
                Some(conflict) => {
                    let Some(after) = settled.public_conflict_strength(settled.conflict(&conflict.id)?)? else {
                        return Ok(());
                    };
                    row.insert("conflictId".to_owned(), json!(conflict.id));
                    row.insert("beforeMargin".to_owned(), json!(JsNumber(before)));
                    row.insert("afterMargin".to_owned(), json!(JsNumber(margin(&after))));
                }
                None => {
                    let Some(active) = settled.state.instances.get(&source.id) else { return Ok(()) };
                    if !settled.in_play(active)
                        || active.neutralized
                        || active.rotated
                        || settled.host_text_blanked(active)?
                    {
                        return Ok(());
                    }
                    cost += settled.activation_cost(actor, active, supported(choice)?)?
                        + settled.host_rotate_influence_cost(active)?;
                }
            }
            let lost = alive.iter().any(|id| {
                settled.state.instances.get(id).is_none_or(|card| !settled.in_play(card) || card.neutralized)
            });
            let risk = lost || !blocked && settled.standard_victory_blocked(faction(&settled.state, actor)?)?;
            if let Some(sponsor) = &payment.sponsor {
                row.insert("sponsorRef".to_owned(), json!(sponsor));
            }
            if let Some(rotation) = &payment.rotation {
                row.insert("rotationRef".to_owned(), json!(rotation));
            }
            row.insert("sourceRef".to_owned(), json!(source.id));
            row.insert("choiceId".to_owned(), json!(choice.choice_id));
            row.insert("ability".to_owned(), json!(choice.support_strength_ability));
            row.insert("amount".to_owned(), json!(amount));
            row.insert("recurring".to_owned(), json!(hand));
            row.insert("influenceCost".to_owned(), json!(JsNumber(cost)));
            row.insert("rotationRisk".to_owned(), json!(risk));
            row.insert("beneficiarySeats".to_owned(), json!(beneficiaries));
            out.push(Value::Object(row));
            Ok(())
        })
    }
}
