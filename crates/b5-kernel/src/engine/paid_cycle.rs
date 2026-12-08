//! Paid deck cycles (`paidDeckCycle`): drawing and returning hand cards for a chosen payment.

use super::{
    Engine,
    draw::DrawKind,
    error::{EngineError, EngineResult},
};
use crate::model::{CardType, DrawRecordKind, EffectOpObject27, EffectOpObject27Kind, PendingChoice, ZoneName};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.applyApplicableOps, the paidDeckCycle op
    pub(crate) fn apply_paid_deck_cycle(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &EffectOpObject27,
    ) -> EngineResult<()> {
        let amount = op.amount.0;
        match op.kind {
            EffectOpObject27Kind::DrawReturn => {
                let mut drawn = 0.0;
                while drawn < amount {
                    let deck = self.deck(actor);
                    let context = DrawKind { kind: DrawRecordKind::CardEffect, influence_paid: None };
                    self.draw_one(actor, &deck, context)?;
                    drawn += 1.0;
                }
                self.offer_hand_return(actor, source_id, amount)
            }
            EffectOpObject27Kind::ReturnHalf => self.offer_hand_return(actor, source_id, amount / 2.0),
            EffectOpObject27Kind::RevealAgendas => self.reveal_deck_agendas(actor, amount),
        }
    }

    // ts: Engine.applyApplicableOps, the paidDeckCycle op's reveal-agendas kind
    /// Reveal the top cards (each paying the round's information fee) and take the agendas.
    fn reveal_deck_agendas(&mut self, actor: &str, amount: f64) -> EngineResult<()> {
        let top = super::helpers::safe_integer(amount.max(0.0), "a paid reveal count")?;
        let top = usize::try_from(top).map_err(|_| EngineError::Invariant("a negative paid reveal count"))?;
        let mut revealed = Vec::new();
        for id in self.deck(actor).into_iter().take(top) {
            // ts: Engine.agendaRoundInformationReveal
            let fee = self.agenda_round_fee(actor)?;
            if fee != 0.0 && !fee.is_nan() && self.pay_influence(actor, fee)?.is_some() {
                break;
            }
            revealed.push(id);
        }
        let mut names = Vec::new();
        let mut agendas = Vec::new();
        for id in &revealed {
            let definition = self.def(self.instance(id)?)?;
            names.push(definition.name.clone());
            if definition.primary_type == CardType::Agenda {
                agendas.push(id.clone());
            }
        }
        let shown = if names.is_empty() { "no cards".to_owned() } else { names.join(", ") };
        self.log("public", &format!("{} reveals: {shown}.", self.name(actor)), None)?;
        for id in &agendas {
            self.move_zone(id, ZoneName::Hand)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(id)?;
            card.face_down = true;
            card.secret_key = format!("hand-{actor}-{serial}");
        }
        let order: Vec<String> = self.state.deck_order.get(actor).into_iter().flatten()
            .filter(|id| !agendas.contains(id)).cloned().collect();
        self.set_deck_order(actor, order)?;
        self.shuffle_owned_deck(actor, "search-direction")
    }

    // ts: Engine.offerHandReturn
    fn offer_hand_return(&mut self, actor: &str, source_id: &str, count: f64) -> EngineResult<()> {
        if count == 0.0 {
            return self.shuffle_owned_deck(actor, "paid-cycle");
        }
        let mut options = Vec::new();
        let mut entries = Vec::new();
        for card in self.hand(actor)?.into_iter().filter(|card| card.id != source_id) {
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            let mut entry = Map::new();
            entry.insert("id".to_owned(), json!(card.id));
            entry.insert("key".to_owned(), json!(card.secret_key));
            entry.insert("generation".to_owned(), json!(card.entry_generation));
            entries.push(Value::Object(entry));
        }
        if (options.len() as f64) < count {
            return rejected("Not enough cards to return.");
        }
        let count = super::helpers::safe_integer(count, "a hand return count")?;
        let partial = json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "chooser", "prompt": format!("Choose {count} hand card(s) to shuffle into your deck."),
            "publicPrompt": format!("{} is choosing cards to return.", self.name(actor)),
            "options": options, "min": count, "max": count,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("cycle-hand-return")),
            ("count".to_owned(), json!(count)),
            ("entries".to_owned(), Value::Array(entries)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the cycle-hand-return answer
    pub(crate) fn answer_cycle_hand_return(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option_ids: &[String],
    ) -> EngineResult<()> {
        let entries = pending.resume.get("entries").and_then(Value::as_array);
        let unique: std::collections::BTreeSet<&String> = option_ids.iter().collect();
        let count_matches = pending.resume.get("count").and_then(Value::as_f64) == Some(unique.len() as f64);
        let stale = option_ids.iter().any(|id| {
            let Some(card) = self.state.instances.get(id) else { return true };
            self.zone_seat(card) != actor
                || card.zone != ZoneName::Hand
                || !entries.into_iter().flatten().any(|entry| {
                    entry.get("id").and_then(Value::as_str) == Some(id.as_str())
                        && entry.get("key").and_then(Value::as_str) == Some(card.secret_key.as_str())
                        && entry.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
                })
        });
        if !count_matches || stale {
            return rejected("Choose the required number of current hand cards.");
        }
        self.conceal_in_deck(actor, option_ids.to_vec())?;
        self.shuffle_owned_deck(actor, "paid-cycle")
    }
}
