//! The effects of the ongoing cards.

use serde_json::{Value, json};

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::literal,
    random::random_shuffle,
};
use crate::model::{EffectOp, PhaseName, ZoneName, js::contains_word_ignore_ascii_case};

impl Engine {
    // ts: Engine.applyOngoingCard
    pub(super) fn apply_ongoing_card(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
    ) -> EngineResult<()> {
        let turn = self.state.turn;
        match op.get("kind").and_then(Value::as_str) {
            Some("ceo") => {
                let doomed_trace = self.doomed_search_source(source_id)?;
                let mut request = json!({"actor": actor, "sourceId": source_id, "filter": "ceo"});
                if let (Some(fields), Some(trace)) = (request.as_object_mut(), doomed_trace) {
                    fields.insert("doomedTrace".to_owned(), trace);
                }
                let request = literal(request)?;
                self.state.character_searches.get_or_insert_default().push(request);
                Ok(())
            }
            Some("regent") => {
                let amount = self
                    .state
                    .relations
                    .iter()
                    .filter(|relation| {
                        relation.kind == "free-trade" && self.reader().diplomatic_state_active(relation)
                    })
                    .count();
                let op: EffectOp = literal(json!({"op": "grantChaos", "amount": amount}))?;
                self.apply_ops(actor, source_id, &[op], &[source_id.to_owned()])
            }
            Some("gear") => {
                let counters = self.instance_mut(source_id)?.effect_counters.get_or_insert_default();
                let next = counters.get("mobilization").copied().unwrap_or(0) + 1;
                counters.insert("mobilization".to_owned(), next)?;
                Ok(())
            }
            Some("worth") => {
                let counters = self.instance_mut(source_id)?.effect_counters.get_or_insert_default();
                counters.insert("worthMaintained".to_owned(), turn)?;
                Ok(())
            }
            Some("master-all") => {
                let id = format!("master-victory-{}", self.state.next_serial);
                self.state.next_serial += 1;
                let victory = literal(json!({"id": id, "actor": actor, "turn": turn}))?;
                self.state.ongoing_major_victories.get_or_insert_default().push(victory);
                self.record_benefit(json!({
                    "kind": "majorVictory", "ruleEffectId": id, "seatId": actor,
                    "amount": 1, "effectTurn": turn,
                }))
            }
            Some("portrait") => self.apply_portrait_of_the_past(actor),
            other => Err(EngineError::unsupported_named(
                "applyOps: another reward op: ongoingCard",
                other.unwrap_or("unnamed"),
            )),
        }
    }

    // ts: Engine.applyOngoingCard, the portrait kind
    fn apply_portrait_of_the_past(&mut self, actor: &str) -> EngineResult<()> {
        let rejected = || {
            EngineError::Rejected("An empty Crusade pile and its enhancement are required.".to_owned())
        };
        let host = self
            .state
            .crusade_host_id
            .get(actor)
            .and_then(Option::as_deref)
            .and_then(|id| self.state.instances.get(id))
            .ok_or_else(rejected)?;
        let wanted = self
            .behavior(host)?
            .and_then(|behavior| behavior.crusade.as_ref().map(|c| c.pile_trait.clone()))
            .filter(|name| !name.is_empty())
            .ok_or_else(rejected)?;
        if self.state.crusade_order.get(actor).is_some_and(|pile| !pile.is_empty()) {
            return Err(rejected());
        }
        let mut selected = Vec::new();
        for id in self.checked_discard_pile(actor, &[])? {
            let traits = self.effective_bold_traits(self.instance(&id)?)?;
            if traits.iter().any(|name| contains_word_ignore_ascii_case(name, &wanted)) {
                selected.push(id);
            }
        }
        for id in &selected {
            self.move_zone(id, ZoneName::Crusade)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(id)?;
            card.face_down = true;
            card.secret_key = format!("crusade-{serial}");
        }
        let order = random_shuffle(&mut self.state, selected, "portrait-of-the-past")?;
        self.state.crusade_order.insert(actor.to_owned(), order)?;
        Ok(())
    }

    // ts: Engine.doomedSearchSource
    fn doomed_search_source(&self, source_id: &str) -> EngineResult<Option<Value>> {
        let Some(source) = self.state.instances.get(source_id) else {
            return Ok(None);
        };
        if self.state.phase != PhaseName::Action {
            return Ok(None);
        }
        let trace = json!({"sourceId": source.id, "sourceGeneration": source.entry_generation});
        let action = self.state.source_actions.iter().flatten().any(|action| {
            Some(&action.id) == self.context.current_source_action_id.as_ref()
                && action.source_id == source.id
                && action.generation == source.entry_generation
        });
        if action {
            return Ok(Some(trace));
        }
        // An event's own play paths (committed, bypassing negation, in its window) are not traced.
        if self.def(source)?.primary_type == crate::model::CardType::Event {
            return Err(EngineError::Unsupported("doomedSearchSource: an event"));
        }
        Ok(None)
    }
}
