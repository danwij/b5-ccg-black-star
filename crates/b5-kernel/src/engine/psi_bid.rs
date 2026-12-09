//! Lyta's open Psi influence bid (`openPsiInfluenceBid`): any player applies an even amount of
//! influence to raise or lower her Psi by half of it until the end of the turn.
use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
};
use crate::model::ZoneName;
use serde_json::{Value, json};

impl Engine {
    // ts: Engine.actionOptions, the Psi bids
    pub(crate) fn psi_bid_options(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut out = Vec::new();
        for lyta in self.state.instances.values() {
            if !matches!(lyta.zone, ZoneName::Support | ZoneName::InnerCircle)
                || lyta.neutralized
                || !self.behavior(lyta)?.is_some_and(|b| b.character.as_ref().is_some_and(|c| c.open_psi_influence_bid.is_some()))
            {
                continue;
            }
            let available = self.payment_spendable(faction(&self.state, actor)?)?;
            let name = self.def(lyta)?.name.clone();
            let mut amount = 2_i64;
            while amount as f64 <= available {
                out.push(json!({
                    "id": format!("psi-bid:{}:{amount}", lyta.id),
                    "label": format!("Apply {amount} influence to adjust {name}'s Psi by \u{b1}{}.", amount as f64 / 2.0),
                }));
                amount += 2;
            }
        }
        Ok(out)
    }

    // ts: Engine.beginPsiInfluenceBid
    pub(crate) fn begin_psi_influence_bid(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let mut parts = option.split(':').skip(1);
        let lyta_id = parts.next().unwrap_or("").to_owned();
        let amount = parts.next().and_then(|raw| raw.parse::<f64>().ok()).unwrap_or(f64::NAN);
        let lyta = self.state.instances.get(&lyta_id);
        let bid = match lyta {
            Some(lyta) => self.behavior(lyta)?.is_some_and(|b| b.character.as_ref().is_some_and(|c| c.open_psi_influence_bid.is_some())),
            None => false,
        };
        if !bid {
            return Err(EngineError::Rejected("That Psi bid is not available.".to_owned()));
        }
        if amount.is_nan() || amount <= 0.0 || amount % 2.0 != 0.0 {
            return Err(EngineError::Rejected("Apply an even amount of influence.".to_owned()));
        }
        if let Some(error) = self.pay_influence(actor, amount)? {
            return Err(EngineError::Rejected(error));
        }
        let name = self.def(self.instance(&lyta_id)?)?.name.clone();
        let half = amount / 2.0;
        let resume = literal(json!({"flow": "psi-bid-sign", "instanceId": lyta_id, "amount": amount}))?;
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "psi-bid-sign", "optional": false, "visibility": "public",
            "prompt": format!("Choose whether {name} gains or loses {half} Psi."),
            "publicPrompt": format!("{} is adjusting Psi.", self.name(actor)),
            "options": [
                {"id": "gain", "label": format!("Gain {half} Psi")},
                {"id": "lose", "label": format!("Lose {half} Psi")},
            ],
            "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishPsiInfluenceBid
    pub(crate) fn finish_psi_influence_bid(&mut self, actor: &str, lyta_id: &str, amount: f64, sign: &str) -> EngineResult<()> {
        if !self.state.instances.contains_key(lyta_id) {
            return Err(EngineError::Rejected("Lyta is missing.".to_owned()));
        }
        let delta = if sign == "lose" { -1.0 } else { 1.0 } * (amount / 2.0);
        // Bids are even, so the half is whole; continuous amounts are integers (JSON numbers in TS).
        let amount_value = crate::model::JsNumber(delta).to_safe_integer().map_or_else(|| json!(delta), |whole| json!(whole));
        let modifier = literal(json!({
            "ability": "psi", "amount": amount_value, "until": "endOfTurn", "sourceId": lyta_id, "createsPsi": true,
        }))?;
        self.instance_mut(lyta_id)?.continuous.push(modifier);
        let name = self.def(self.instance(lyta_id)?)?.name.clone();
        let verb = if delta >= 0.0 { "gains" } else { "loses" };
        let message = format!("{} applies {amount} influence; {name} {verb} {} Psi.", self.name(actor), delta.abs());
        self.log("public", &message, None)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }
}
