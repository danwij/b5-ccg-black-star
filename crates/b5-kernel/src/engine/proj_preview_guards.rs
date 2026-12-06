//! Seat projection: guarded option previews (no preview, or Unsupported).
//!
//! Each preview is translated only as far as its TypeScript early returns, which produce
//! `undefined` (`Ok(None)`). Past them the preview builds a what-if state that is not translated,
//! so the guard returns `Unsupported`.
use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
    zones::js_string,
};
use crate::model::{
    CardInstance, ConflictState, ConflictStateStatus, PendingChoice, PhaseName, js,
};
use serde_json::{Value, json};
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
        let mut held = Vec::new();
        for card in self.hand(actor)? {
            if self
                .behavior(card)?
                .is_some_and(|behavior| behavior.id == "aftermath.diplomatic-advantage")
            {
                held.push(card);
            }
        }
        if held.is_empty()
            || !self.public_development_quote_safe()
            || self.deck(actor).len() <= 2
        {
            return Ok(None);
        }
        let current_draw = self.free_draw_counts(actor)?.1;
        let mut plans = Vec::new();
        for source in held {
            let Some(rule) = self.behavior(source)? else { continue };
            let Some(spec) = rule.aftermath.as_ref() else { continue };
            let gain = (spec.optional_free_draw_count.map_or(1.0, |count| count.0) - current_draw).max(0.0);
            let Some(margin) = spec.won_margin_at_least else { continue };
            if gain == 0.0 {
                continue;
            }
            for conflict in &self.state.conflicts {
                if conflict.initiator_seat != actor
                    || conflict.status != ConflictStateStatus::Initiated
                    || conflict.face_down
                    || conflict.multi_side
                {
                    continue;
                }
                let Some(strength) = self.public_conflict_strength(conflict)? else { continue };
                let opposition = strength.get("opposition").and_then(Value::as_f64).unwrap_or(0.0);
                // The conflict as if it had been won by the required margin.
                let mut trial = conflict.clone();
                trial.status = ConflictStateStatus::Resolved;
                trial.won = Some(true);
                trial.opposition = js::JsNumber(opposition).to_safe_integer().ok_or(EngineError::Invariant("a conflict strength"))?;
                trial.support = js::JsNumber(opposition + margin.0).to_safe_integer().ok_or(EngineError::Invariant("a conflict strength"))?;
                let mut world = self.clone();
                if let Some(entry) = world.state.conflicts.iter_mut().find(|entry| entry.id == conflict.id) {
                    *entry = trial.clone();
                }
                let target = match &spec.target {
                    Some(target) => match serde_json::to_value(target) {
                        Ok(Value::String(text)) => text,
                        _ => return Err(EngineError::Unrepresentable("an aftermath target".to_owned())),
                    },
                    None => "none".to_owned(),
                };
                if world.aftermath_legal(actor, &source.id, &conflict.id)?
                    && world
                        .aftermath_targets(actor, &trial, &target, spec.require_bold_trait.as_deref(), Some(spec))?
                        .iter()
                        .any(|id| self.state.instances.get(id).is_some_and(|card| card.controller_seat == actor))
                {
                    plans.push(json!({
                        "sourceRef": source.id, "conflictId": conflict.id,
                        "requiredMargin": margin, "extraFreeDraw": js::JsNumber(gain),
                    }));
                }
            }
        }
        Ok((!plans.is_empty()).then(|| Value::Array(plans)))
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
    /// The options whose source is a priority card, each with its quote. When the board is not
    /// public the quote is `unmodeled`; a public board needs the what-if walk, which is not
    /// translated (`deckPriorityChoices: modeled walk`).
    pub(crate) fn deck_priority_choices(
        &self,
        actor: &str,
        pending: &PendingChoice,
    ) -> EngineResult<Option<BTreeMap<String, Value>>> {
        if self.context.planning_actor.is_some() {
            return Ok(None);
        }
        let flow = pending.resume.get("flow").and_then(Value::as_str).unwrap_or("");
        let base_ref = pending
            .resume
            .get("instanceId")
            .filter(|value| !value.is_null())
            .or_else(|| pending.resume.get("sourceId").filter(|value| !value.is_null()))
            .and_then(Value::as_str);
        let base = base_ref.and_then(|id| self.state.instances.get(id));
        let base_priority = self.priority_behavior(base)?;
        let moves = pending.resume.get("moves").and_then(Value::as_array);
        let league = |id: Option<&str>| -> EngineResult<Option<&CardInstance>> {
            let Some(card) = id.and_then(|id| self.state.instances.get(id)) else { return Ok(None) };
            Ok(self
                .behavior(card)?
                .is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| e.league_spokesbeing == Some(true)))
                .then_some(card))
        };
        let mut candidates: Vec<(&str, &CardInstance)> = Vec::new();
        for option in &pending.options {
            let mut parts = option.id.split(':');
            let action = parts.next().unwrap_or("");
            let direct = parts.next().and_then(|id| self.state.instances.get(id));
            let mut source = if base_priority {
                base
            } else if matches!(action, "sponsor" | "play" | "activate" | "aftermath" | "team-player")
                && self.priority_behavior(direct)?
            {
                direct
            } else {
                None
            };
            if action == "alyt" {
                source = None;
                if let Some(host) = parts_ref(&option.id) {
                    for card in self.reader().attached_cards(host) {
                        if self.behavior(card)?.is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| e.alyt == Some(true))) {
                            source = Some(card);
                            break;
                        }
                    }
                }
            }
            if flow == "dark-legacy" {
                source = base;
            }
            if flow == "flagship-transfer" {
                let moves = moves.map(Vec::as_slice).unwrap_or_default();
                fn source_of(entry: &Value) -> Option<&str> {
                    entry.get("sourceId").and_then(Value::as_str)
                }
                let found = if option.id == "done" {
                    let mut hit = None;
                    for entry in moves {
                        if league(source_of(entry))?.is_some() {
                            hit = Some(entry);
                            break;
                        }
                    }
                    hit
                } else {
                    option.id.get(5..).and_then(|n| n.parse::<usize>().ok()).and_then(|n| moves.get(n))
                };
                if let Some(card) = found.and_then(|entry| league(source_of(entry)).transpose()).transpose()? {
                    source = Some(card);
                }
            }
            if flow == "air-restore" {
                let mut found = None;
                for card in controlled(&self.state.instances, actor) {
                    if self.behavior(card)?.is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| e.something_in_air == Some(true))) {
                        found = Some(card);
                        break;
                    }
                }
                source = found.or_else(|| {
                    faction(&self.state, actor)
                        .ok()
                        .and_then(|seat| seat.ambassador_instance_id.as_deref())
                        .and_then(|id| self.state.instances.get(id))
                });
            }
            if let Some(source) = source {
                candidates.push((option.id.as_str(), source));
            }
        }
        if candidates.is_empty() {
            return Ok(None);
        }
        if !self.public_development_quote_safe() {
            let quotes = candidates
                .into_iter()
                .map(|(id, source)| {
                    (id.to_owned(), json!({
                        "sourceRef": source.id, "modeled": false, "actionCost": 0,
                        "promotionOptionsBefore": 0, "before": [], "plans": [],
                    }))
                })
                .collect();
            return Ok(Some(quotes));
        }
        Err(EngineError::Unsupported("deckPriorityChoices: modeled walk"))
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

/// The second part of an option ID such as `alyt:<host>:<fleet>`.
fn parts_ref(id: &str) -> Option<&str> {
    id.split(':').nth(1)
}
