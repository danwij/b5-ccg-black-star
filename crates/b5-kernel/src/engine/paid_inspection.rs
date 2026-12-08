//! Paid deck inspections (`chooseInfluence: "per-player-inspection"`): an influence payment per
//! player, then an offer to inspect and reorder the top of each paid deck.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction},
    play_command::PlayChoices,
};
use crate::model::{InspectionQueue, PendingChoice, SeatIdAmount};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    /// What the actor may still spend on the inspections after the event's own cost.
    fn inspection_budget(&self, actor: &str, source_id: &str) -> EngineResult<f64> {
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        Ok(spendable - self.event_influence_cost(actor, self.instance(source_id)?, None)?)
    }

    // ts: Engine.promptInspectionPayment
    pub(super) fn prompt_inspection_payment(
        &mut self,
        actor: &str,
        source_id: &str,
        allocations: Vec<SeatIdAmount>,
    ) -> EngineResult<()> {
        let seats: Vec<String> = active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
        let total: i64 = allocations.iter().map(|entry| entry.amount).sum();
        let budget = self.inspection_budget(actor, source_id)?;
        if allocations.iter().enumerate().any(|(index, entry)| {
            seats.get(index) != Some(&entry.seat_id) || entry.amount < 0 || entry.amount > 5
        }) || total as f64 > budget
        {
            return rejected("That allocation is no longer affordable or valid.");
        }
        let Some(seat) = seats.get(allocations.len()).cloned() else {
            self.instance_mut(source_id)?.inspection_allocations = Some(allocations);
            let choices = PlayChoices { variable_amount: Some(total as f64), ..PlayChoices::default() };
            return self.finish_play_with(actor, source_id, None, &choices);
        };
        let maximum = js_min_five((budget - total as f64).floor());
        let name = self.name(&seat);
        let options: Vec<Value> = (0..=maximum)
            .map(|amount| json!({"id": amount.to_string(), "label": format!("Apply {amount} influence for {name}")}))
            .collect();
        let partial = json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": format!("Choose influence to apply for {name}."),
            "publicPrompt": format!("{} is allocating inspection influence.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("inspection-payment")),
            ("sourceId".to_owned(), json!(source_id)),
            ("generation".to_owned(), json!(self.instance(source_id)?.entry_generation)),
            ("seatId".to_owned(), json!(seat)),
            ("allocations".to_owned(), serde_json::to_value(&allocations).map_err(|error| EngineError::InvalidContent(error.to_string()))?),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the inspection-payment answer
    pub(crate) fn answer_inspection_payment(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let source_id = pending.resume.get("sourceId").map(js_string).unwrap_or_default();
        let amount: f64 = option.trim().parse().unwrap_or(f64::NAN);
        let current = self.state.instances.get(&source_id)
            .is_some_and(|source| pending.resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation));
        if !current || amount.fract() != 0.0 || !(0.0..=5.0).contains(&amount) {
            return rejected("That inspection payment changed.");
        }
        let mut allocations: Vec<SeatIdAmount> = pending.resume.get("allocations").cloned()
            .map(serde_json::from_value).transpose()
            .map_err(|error| EngineError::InvalidContent(error.to_string()))?
            .unwrap_or_default();
        allocations.push(SeatIdAmount {
            seat_id: pending.resume.get("seatId").map(js_string).unwrap_or_default(),
            amount: amount as i64,
        });
        self.prompt_inspection_payment(actor, &source_id, allocations)
    }

    // ts: Engine.applyApplicableOps, the inspectPaidDecks op
    pub(crate) fn inspect_paid_decks(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.instance_mut(source_id)?;
        let Some(allocations) = source.inspection_allocations.take() else {
            return rejected("Allocate inspection payments first.");
        };
        self.state.inspection_queue = Some(InspectionQueue {
            actor: actor.to_owned(),
            source_id: source_id.to_owned(),
            allocations,
        });
        self.prompt_paid_deck_offer()
    }

    // ts: Engine.promptPaidDeckOffer
    pub(crate) fn prompt_paid_deck_offer(&mut self) -> EngineResult<()> {
        let Some(mut queue) = self.state.inspection_queue.take() else { return Ok(()) };
        while let Some(first) = queue.allocations.first() {
            if first.amount != 0 && !self.deck(&first.seat_id).is_empty() {
                break;
            }
            queue.allocations.remove(0);
        }
        let Some(first) = queue.allocations.first() else { return Ok(()) };
        let partial = json!({
            "questionSourceId": queue.source_id, "chooserSeat": queue.actor, "kind": "list", "optional": false,
            "visibility": "chooser",
            "prompt": format!("You may inspect and reorder the top {} cards of {}\u{2019}s deck.", first.amount, self.name(&first.seat_id)),
            "publicPrompt": format!("{} is resolving a paid inspection.", self.name(&queue.actor)),
            "options": [{"id": "inspect", "label": "Inspect these cards"}, {"id": "decline", "label": "Leave this deck untouched"}],
            "min": 1, "max": 1,
        });
        let resume = Map::from_iter([("flow".to_owned(), json!("inspection-paid-offer"))]);
        self.state.inspection_queue = Some(queue);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the inspection-paid-offer answer
    pub(crate) fn answer_inspection_paid_offer(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let Some(queue) = self.state.inspection_queue.as_mut().filter(|queue| queue.actor == actor) else {
            return rejected("That paid inspection changed.");
        };
        if queue.allocations.is_empty() {
            return rejected("That paid inspection changed.");
        }
        let entry = queue.allocations.remove(0);
        let source_id = queue.source_id.clone();
        if option == "inspect" {
            let amount = usize::try_from(entry.amount).map_err(|_| EngineError::Invariant("a negative paid inspection"))?;
            self.begin_deck_order_inspection(actor, &source_id, &entry.seat_id, amount)?;
        }
        Ok(())
    }
}

/// `Math.min(5, value)` for a whole number of influence.
fn js_min_five(value: f64) -> i64 {
    if value.is_nan() { 0 } else { value.min(5.0) as i64 }
}

/// `String(value)` for a resume field.
fn js_string(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}
