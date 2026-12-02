//! Seat projection: guarded option previews (no preview, or Unsupported).
//!
//! Each preview is translated only as far as its TypeScript early returns, which produce
//! `undefined` (`Ok(None)`). Past them the preview builds a what-if state that is not translated,
//! so the guard returns `Unsupported`.
use super::{
    Engine,
    error::{EngineError, EngineResult},
    zones::js_string,
};
use crate::model::{
    CardInstance, ConflictState, ConflictStateStatus, PendingChoice, PhaseName, js,
};
use serde_json::Value;
use std::collections::BTreeMap;

impl Engine {
    // ts: Engine.hateCrimePreviews
    /// No preview unless the source is a hate crime with a Babylon influence loss per win margin,
    /// the board is public, and any current conflict is a plain initiated one.
    pub(crate) fn hate_crime_previews(
        &self,
        _actor: &str,
        source: Option<&CardInstance>,
        current: Option<&ConflictState>,
    ) -> EngineResult<Option<Value>> {
        let Some(source) = source else {
            return Ok(None);
        };
        let behavior = self.behavior(source)?;
        let Some(behavior) = behavior.as_deref() else {
            return Ok(None);
        };
        if behavior.id != "conflict.hate-crime" {
            return Ok(None);
        }
        let loses_per_margin = behavior
            .conflict
            .as_ref()
            .and_then(|spec| spec.lose_babylon_influence_per_win_margin)
            .is_some_and(|per| js::truthy_number(per.0));
        if !loses_per_margin || !self.public_development_quote_safe() {
            return Ok(None);
        }
        if current.is_some_and(|conflict| {
            conflict.face_down
                || conflict.multi_side
                || conflict.status != ConflictStateStatus::Initiated
        }) {
            return Ok(None);
        }
        Err(EngineError::Unsupported("hateCrimePreviews"))
    }

    // ts: Engine.aftermathSetupPreviews
    /// No preview unless the action round is current, the seat holds Diplomatic Advantage, the
    /// board is public and the deck has more than two cards.
    pub(crate) fn aftermath_setup_previews(&self, actor: &str) -> EngineResult<Option<Value>> {
        if self.state.phase != PhaseName::Action {
            return Ok(None);
        }
        let mut held = false;
        for card in self.hand(actor)? {
            held |= self
                .behavior(card)?
                .is_some_and(|behavior| behavior.id == "aftermath.diplomatic-advantage");
        }
        if !held
            || !self.public_development_quote_safe()
            || self.deck(actor).len() <= 2
        {
            return Ok(None);
        }
        Err(EngineError::Unsupported("aftermathSetupPreviews"))
    }

    // ts: Engine.extraConflictChoicePreviews
    /// No preview unless the immediate declaration belongs to the chooser and its source is John
    /// Sheridan, at a faction or source choice the chooser owns.
    pub(crate) fn extra_conflict_choice_previews(
        &self,
        actor: &str,
        pending: &PendingChoice,
    ) -> EngineResult<Option<BTreeMap<String, Value>>> {
        if self.context.planning_actor.is_some() {
            return Ok(None);
        }
        let Some(frame) = self.state.immediate_declaration.as_ref() else {
            return Ok(None);
        };
        if frame.actor != actor {
            return Ok(None);
        }
        let Some(source) = self.state.instances.get(&frame.event_id) else {
            return Ok(None);
        };
        let behavior = self.behavior(source)?;
        if behavior.as_deref().map(|behavior| behavior.id.as_str()) != Some("character.john-sheridan")
        {
            return Ok(None);
        }
        let flow = js_string(pending.resume.get("flow"))?;
        if !["immediate-declaration-source", "faction-conflict-target"].contains(&flow.as_str())
            || pending.chooser_seat != actor
        {
            return Ok(None);
        }
        // extraConflictQuoteSafe is not translated; the quote decides whether previews exist.
        Err(EngineError::Unsupported(
            "extraConflictChoicePreviews: extraConflictQuoteSafe",
        ))
    }

    // ts: Engine.deckPriorityChoices
    /// No choices unless the pending option list has entries whose sources need the untranslated
    /// `priorityBehavior`; a planning what-if world never offers them.
    pub(crate) fn deck_priority_choices(
        &self,
        _actor: &str,
        pending: &PendingChoice,
    ) -> EngineResult<Option<BTreeMap<String, Value>>> {
        if self.context.planning_actor.is_some() {
            return Ok(None);
        }
        let flow = pending.resume.get("flow").and_then(Value::as_str).unwrap_or("");
        // The flows and actions that pick their source some other way are not translated; this is
        // stricter than TypeScript (they may still have no candidate).
        if matches!(flow, "dark-legacy" | "flagship-transfer" | "air-restore") {
            return Err(EngineError::Unsupported("deckPriorityChoices: source flows"));
        }
        let base_ref = pending
            .resume
            .get("instanceId")
            .filter(|value| !value.is_null())
            .or_else(|| pending.resume.get("sourceId").filter(|value| !value.is_null()))
            .and_then(Value::as_str);
        let base = base_ref.and_then(|id| self.state.instances.get(id));
        if self.priority_behavior(base)? {
            return Err(EngineError::Unsupported("deckPriorityChoices"));
        }
        for option in &pending.options {
            let mut parts = option.id.split(':');
            let action = parts.next().unwrap_or("");
            let direct = parts.next().and_then(|id| self.state.instances.get(id));
            if action == "alyt" {
                return Err(EngineError::Unsupported("deckPriorityChoices: alyt"));
            }
            if matches!(action, "sponsor" | "play" | "activate" | "aftermath" | "team-player")
                && self.priority_behavior(direct)?
            {
                return Err(EngineError::Unsupported("deckPriorityChoices"));
            }
        }
        Ok(None)
    }

    // ts: Engine.priorityBehavior
    fn priority_behavior(&self, source: Option<&CardInstance>) -> EngineResult<bool> {
        let Some(source) = source else { return Ok(false) };
        Ok(self.behavior(source)?.is_some_and(|behavior| {
            [
                "enhancement.drop-your-barriers", "enhancement.dark-legacy", "agenda.rule-by-the-masses",
                "enhancement.league-spokesbeing", "enhancement.alyt", "event.goods-and-services",
                "aftermath.now-hes-ready", "aftermath.united-we-stand", "enhancement.something-in-the-air",
                "group.power-brokers", "group.reprogramming-team", "enhancement.presidential-coup", "enhancement.team-player",
            ]
            .contains(&behavior.id.as_str())
        }))
    }
}
