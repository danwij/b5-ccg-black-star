//! Reward ops that record a lasting rule or choice.

use serde_json::{Value, json};

use super::{Engine, error::EngineResult, helpers::literal};
use super::error::EngineError;
use super::helpers::active_factions;
use crate::model::{EffectOp, MarkName};

impl Engine {
    // ts: the marks kind of the scheduleEconomy op
    fn schedule_mark_economy(&mut self, source_id: &str) -> EngineResult<()> {
        let seats: Vec<String> =
            active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
        for recipient in seats {
            let id = format!("marks-allowance-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let grant = literal(json!({
                "id": id, "turn": self.state.turn + 1, "amount": 0,
                "markAtActivation": "destiny", "countsForInitiative": false,
            }))?;
            self.faction_mut(&recipient)?.scheduled_influence.get_or_insert_default().push(grant);
            self.record_benefit(json!({
                "kind": "scheduledInfluence", "seatId": recipient, "amount": 0,
                "ruleEffectId": id,
            }))?;
            let payment: EffectOp = literal(json!({
                "op": "scheduleReadyPayment", "amount": 1, "timing": "endReady",
            }))?;
            let target = format!("seat:{recipient}");
            self.apply_ops(&recipient, source_id, &[payment], &[target])?;
            self.state
                .ready_payments
                .as_mut()
                .and_then(|payments| payments.last_mut())
                .ok_or(EngineError::Invariant("a marked ready payment"))?
                .per_mark = Some(literal(json!("doom"))?);
        }
        Ok(())
    }

    // ts: the scheduleEconomy op of Engine.applyApplicableOps
    pub(super) fn apply_schedule_economy(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let kind = op.get("kind").and_then(Value::as_str);
        let rule_kind = match kind {
            Some("locations") => Some("location-sponsorship"),
            Some("second-conflict") => Some("extra-card-conflict"),
            Some("catchup-draw") => Some("catchup-draw"),
            _ => None,
        };
        if let Some(rule_kind) = rule_kind {
            let id = format!("economy-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let named: Vec<&str> = targets.iter().map(String::as_str).collect();
            let turn = self.state.turn + 1;
            let rule = literal(json!({
                "id": id, "kind": rule_kind, "sourceId": source_id, "actorSeat": actor,
                "targetSeat": self.target_seat(&named, actor), "startTurn": turn, "endTurn": turn,
                "passedSeats": [],
            }))?;
            self.state.turn_rules.get_or_insert_default().push(rule);
            self.record_benefit(json!({
                "kind": "turnRule", "seatId": actor, "amount": 1, "ruleEffectId": id,
            }))?;
        }
        if kind == Some("marks") {
            return self.schedule_mark_economy(source_id);
        }
        if kind != Some("strife-sponsors") {
            return match rule_kind {
                Some(_) => Ok(()),
                None => Err(EngineError::Unsupported("applyOps: scheduleEconomy: another kind")),
            };
        }
        let mut ranked = Vec::new();
        for seat in active_factions(&self.state) {
            ranked.push((seat.seat_id.clone(), self.faction_mark_total(seat, MarkName::Strife)?));
        }
        ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
        let Some((recipient, marks)) = ranked.first() else {
            return Ok(());
        };
        if ranked.get(1).is_some_and(|next| next.1 >= *marks) {
            return Ok(());
        }
        let id = format!("sponsor-allowance-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let grant = literal(json!({
            "id": id, "turn": self.state.turn + 1, "amount": 4, "purpose": "character-sponsor",
            "countsForInitiative": false,
        }))?;
        self.faction_mut(recipient)?.scheduled_influence.get_or_insert_default().push(grant);
        self.record_benefit(json!({
            "kind": "scheduledInfluence", "seatId": recipient, "amount": 4, "ruleEffectId": id,
        }))
    }

}
