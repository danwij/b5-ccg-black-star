//! The effects of the ongoing cards.

use serde_json::{Value, json};

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
    random::random_shuffle,
};
use crate::model::{
    EffectOp, MarkName, PendingChoice, PhaseName, ZoneName, js::contains_word_ignore_ascii_case,
};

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
            Some("kosh") => self.prompt_kosh(actor, source_id),
            Some("portrait") => self.apply_portrait_of_the_past(actor),
            other => Err(EngineError::unsupported_named(
                "applyOps: another reward op: ongoingCard",
                other.unwrap_or("unnamed"),
            )),
        }
    }

    // ts: Engine.applyOngoingCard, the kosh kind
    fn prompt_kosh(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let max = self.payment_spendable(faction(&self.state, actor)?)?;
        let mut options = Vec::new();
        let mut amount = 0_u32;
        while f64::from(amount) <= max {
            options.push(json!({
                "id": amount.to_string(),
                "label": format!("Apply {amount} influence; gain {} temporary Vorlon Marks", (f64::from(amount) / 3.0).floor()),
            }));
            amount += 1;
        }
        if options.is_empty() {
            return Err(EngineError::Rejected("There is no legal choice for that ability.".to_owned()));
        }
        let source = self.instance(source_id)?;
        let name = self.def(source)?.name.clone();
        let Value::Object(mut resume) = json!({
            "flow": "ongoing-choice", "kind": "kosh", "sourceId": source_id,
            "generation": source.entry_generation, "turn": self.state.turn,
        }) else {
            return Err(EngineError::Invariant("an ongoing resume is not an object"));
        };
        if let Some(action) = &self.context.current_source_action_id {
            resume.insert("actionId".to_owned(), json!(action));
        }
        let choice = self.choice(
            json!({
                "questionSourceId": source_id, "chooserSeat": actor, "kind": "list",
                "optional": false, "visibility": "public",
                "prompt": format!("{name}: choose kosh."),
                "publicPrompt": format!("{} is resolving {name}.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.ongoingActivationLegal, the kosh kind
    pub(super) fn kosh_activation_legal(&self, actor: &str) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        let Some(ambassador) = self.ambassador_card(seat) else {
            return Ok(false);
        };
        Ok(self.mark_gain_allowed(ambassador, MarkName::Vorlon)?
            && self.mark_compatible(seat, MarkName::Vorlon)?)
    }

    // ts: Engine.finishOngoingChoice, the kosh kind
    pub(super) fn finish_kosh(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That ongoing-card source changed.".to_owned());
        let id = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let source = self.state.instances.get(id).ok_or_else(changed)?;
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
            || pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || !self.in_play(source)
            || self.host_text_blanked(source)?
        {
            return Err(changed());
        }
        let unavailable =
            || EngineError::Rejected("Kosh’s Vorlon grant is unavailable.".to_owned());
        if !self.kosh_activation_legal(actor)?
            || selected.is_empty()
            || !selected.bytes().all(|byte| byte.is_ascii_digit())
        {
            return Err(unavailable());
        }
        let amount: f64 = selected.parse().map_err(|_| unavailable())?;
        if let Some(error) = self.pay_influence(actor, amount)? {
            return Err(EngineError::Rejected(error));
        }
        let ambassador = self
            .ambassador_card(faction(&self.state, actor)?)
            .ok_or_else(unavailable)?;
        let target = ambassador.id.clone();
        let before = self.mark_total(ambassador, MarkName::Vorlon)?;
        let gain = (amount / 3.0).floor();
        let op: EffectOp = literal(json!({"op": "addMark", "mark": "vorlon", "amount": gain}))?;
        let source_id = id.to_owned();
        self.apply_ops(actor, &source_id, &[op], std::slice::from_ref(&target))?;
        let after = self.mark_total(self.instance(&target)?, MarkName::Vorlon)?;
        let grant = literal(json!({
            "actor": actor, "amount": gain.max(after - before), "turn": self.state.turn,
        }))?;
        self.state.ongoing_kosh.get_or_insert_default().push(grant);
        self.after_action(actor, true)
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
