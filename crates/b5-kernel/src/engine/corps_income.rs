//! The Corps sponsorship income offer (`Engine.promptCorpsSponsorIncome` and its answer): an
//! agenda that may rotate for one influence after a Corps character is sponsored.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
};
use crate::model::{CardInstance, PendingChoice, ZoneName};
use serde_json::json;

impl Engine {
    /// Whether the agenda `source` may still offer its income to `actor` (the limit it names).
    fn corps_income_limit(&self, source: &CardInstance, actor: &str) -> EngineResult<Option<f64>> {
        let Some(limit) = self
            .behavior(source)?
            .and_then(|b| b.agenda.as_ref()?.sponsor_corps_income_below)
        else {
            return Ok(None);
        };
        let rating = self.reader().effective_influence_rating(faction(&self.state, actor)?)?;
        Ok((rating < limit.0).then_some(limit.0))
    }

    // ts: Engine.promptCorpsSponsorIncome
    pub(super) fn prompt_corps_sponsor_income(&mut self) -> EngineResult<bool> {
        while let Some(entry) = self
            .state
            .corps_sponsor_income
            .as_ref()
            .and_then(|queue| queue.first().cloned())
        {
            let usable = match self.state.instances.get(&entry.source_id) {
                Some(source) => {
                    source.entry_generation == entry.generation
                        && source.controller_seat == entry.actor
                        && source.zone == ZoneName::Agenda
                        && !source.face_down
                        && !source.rotated
                        && !source.neutralized
                        && !self.host_text_blanked(source)?
                        && self.corps_income_limit(source, &entry.actor)?.is_some()
                        && self.can_rotate_card_for_cost(source)?
                        && self.payment_spendable(faction(&self.state, &entry.actor)?)?
                            >= self.host_rotate_influence_cost(source)?
                }
                None => false,
            };
            if !usable {
                if let Some(queue) = self.state.corps_sponsor_income.as_mut() {
                    queue.remove(0);
                }
                continue;
            }
            if self.state.corps_sponsor_income_resume.is_none() {
                self.state.corps_sponsor_income_resume =
                    Some(crate::model::Pending { pending: self.state.pending.clone() });
            }
            if self.pending_flow() == Some("corps-sponsor-income") {
                return Ok(true);
            }
            let source = self.instance(&entry.source_id)?;
            let (name, generation) = (self.def(source)?.name.clone(), source.entry_generation);
            let card = self.instance(&entry.card_id)?.entry_generation;
            let choice = self.choice(
                json!({
                    "chooserSeat": entry.actor, "kind": "list", "optional": true, "visibility": "public",
                    "prompt": format!("Rotate {name} to gain one influence?"),
                    "publicPrompt": format!("{} may use its agenda sponsorship benefit.", self.name(&entry.actor)),
                    "options": [
                        {"id": "use", "label": "Rotate and gain +1 influence"},
                        {"id": "decline", "label": "Decline"},
                    ],
                    "min": 1, "max": 1,
                }),
                literal(json!({
                    "flow": "corps-sponsor-income", "sourceId": entry.source_id, "generation": generation,
                    "cardId": entry.card_id, "cardGeneration": card,
                }))?,
            )?;
            self.prompt(choice);
            return Ok(true);
        }
        if let Some(resume) = self.state.corps_sponsor_income_resume.take() {
            self.state.pending = resume.pending;
        }
        Ok(false)
    }

    // ts: the corps-sponsor-income branch of resolveOptionNative
    pub(super) fn finish_corps_sponsor_income(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That sponsorship response changed.".to_owned());
        let entry = self
            .state
            .corps_sponsor_income
            .as_ref()
            .and_then(|queue| queue.first().cloned())
            .ok_or_else(changed)?;
        let source = self.state.instances.get(&entry.source_id).ok_or_else(changed)?;
        if source.controller_seat != actor
            || pending.resume.get("generation").and_then(serde_json::Value::as_i64)
                != Some(source.entry_generation)
        {
            return Err(changed());
        }
        if option == "use" {
            if source.rotated
                || source.neutralized
                || self.host_text_blanked(source)?
                || self.corps_income_limit(source, actor)?.is_none()
            {
                return Err(EngineError::Rejected("That agenda cannot rotate for income.".to_owned()));
            }
            self.rotate_for_cost(&entry.source_id, actor)?;
            let op = literal(json!({"op": "gainInfluence", "amount": 1}))?;
            self.apply_ops(actor, &entry.source_id, &[op], &[])?;
        }
        if let Some(queue) = self.state.corps_sponsor_income.as_mut() {
            queue.remove(0);
        }
        self.state.pending = self
            .state
            .corps_sponsor_income_resume
            .take()
            .and_then(|resume| resume.pending);
        Ok(())
    }
}
