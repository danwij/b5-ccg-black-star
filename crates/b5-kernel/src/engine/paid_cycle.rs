//! Paid deck cycles (`paidDeckCycle`): drawing and returning hand cards for a chosen payment.

use super::{
    Engine,
    draw::DrawKind,
    error::{EngineError, EngineResult},
};
use crate::model::{DrawRecordKind, EffectOpObject27, EffectOpObject27Kind, PendingChoice, ZoneName};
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
            EffectOpObject27Kind::RevealAgendas => Err(EngineError::Unsupported("paidDeckCycle: reveal-agendas")),
        }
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
