//! Seat projection: the previews a projected option or conflict carries beside its own fields.
use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction},
    zones::js_string,
};
use crate::model::{
    CardInstance, ConflictState, ConflictStateStatus, JsNumber, PendingChoice, PhaseName, ZoneName, js,
};
use serde_json::{Value, json};
use std::collections::BTreeMap;

impl Engine {
    // ts: Engine.hateCrimePreviews
    /// No preview unless the source is a hate crime with a Babylon influence loss per win margin,
    /// the board is public, and any current conflict is a plain initiated one.
    pub(crate) fn hate_crime_previews(
        &self,
        actor: &str,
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
        let targets = match current {
            Some(conflict) => conflict.target_card_id.iter().cloned().collect(),
            None => self.control_conflict_target_refs(actor, source)?.unwrap_or_default(),
        };
        let mut quotes = Vec::new();
        for target in targets {
            if self.state.instances.contains_key(&target) {
                quotes.push(self.hate_crime_quote(actor, source, &target, current)?);
            }
        }
        Ok(Some(Value::Array(quotes)))
    }

    /// The strength each side could reach over one target, and what each win margin would cost.
    fn hate_crime_quote(
        &self,
        actor: &str,
        source: &CardInstance,
        target: &str,
        current: Option<&ConflictState>,
    ) -> EngineResult<Value> {
        let mut query = self.clone();
        query.state.phase = PhaseName::Action;
        let conflict = match current {
            Some(conflict) => conflict.clone(),
            None => {
                let conflict: ConflictState = super::helpers::literal(json!({
                    "id": "preview-hate-crime", "origin": "card", "initiatorSeat": actor, "type": "intrigue",
                    "behaviorId": "conflict.hate-crime", "status": "initiated", "faceDown": false,
                    "multiSide": false, "war": false, "automaticOpposition": 0, "cardInstanceId": source.id,
                    "revealedCardId": null, "resolveFirst": false, "rewardMargin": null,
                    "rewardThresholdMet": null, "contested": null, "declarationOrder": 0,
                    "immediateAftermaths": [], "selectedFilter": null, "locationsCapturedIds": [],
                    "locationsNeutralizedIds": [], "commitments": [], "suppliedStrength": [],
                    "strengthAdjustments": [], "sides": {}, "targetCardId": target, "targetFactionSeat": null,
                    "targetLocationId": null, "alternateParticipationAbilities": [],
                    "participantHalfDamageSeats": [], "support": 0, "opposition": 0, "won": null,
                }))?;
                query.state.conflicts.push(conflict.clone());
                conflict
            }
        };
        let available = |seat: &str, role: &str| -> EngineResult<f64> {
            Ok(query.participation_options(seat, &conflict)?.iter()
                .filter(|(option, _)| option.get("id").and_then(Value::as_str).is_some_and(|id| id.starts_with(role)))
                .map(|(option, _)| option.get("participationStrength").and_then(Value::as_f64).unwrap_or(0.0))
                .sum())
        };
        let (support, opposition) = match current {
            Some(_) => query.conflict_strength(&conflict)?,
            None => (0.0, 0.0),
        };
        let card = self.instance(target)?;
        let support = support + available(&conflict.initiator_seat, "support:")?;
        let opposition = opposition + if current.is_some() { 0.0 } else { available(&card.controller_seat, "oppose:")? };
        let babylon = self.state.babylon5_influence;
        let maximum = js::max(10.0, (js::max(0.0, support - opposition) / 5.0).ceil() * 5.0);
        let steps = js::max(2.0, js::min((maximum / 5.0).ceil(), js::max(2.0, babylon as f64)));
        let protected = !self.active_turn_rules(crate::model::TurnRuleKind::ProtectBabylonLoss).is_empty();
        let mut before = Vec::new();
        for seat in active_factions(&self.state) {
            before.push((seat.seat_id.clone(), self.power_of(seat)?));
        }
        let mut trial = self.clone();
        let mut outcomes = Vec::new();
        for step in 1..=super::helpers::safe_integer(steps, "hateCrimePreviews: outcomes")? {
            let loss = if protected { 0 } else { babylon.min(step) };
            trial.state.babylon5_influence = babylon - loss;
            let mut power = Vec::new();
            for (seat, held) in &before {
                let after = trial.power_of(faction(&trial.state, seat)?)?;
                power.push(json!({"seatId": seat, "before": JsNumber(*held), "after": JsNumber(after)}));
            }
            outcomes.push(json!({
                "margin": step * 5, "babylonLoss": loss,
                "discardTarget": step >= 2 && matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle),
                "power": power,
            }));
        }
        Ok(json!({
            "targetRef": target, "supportCapacity": JsNumber(support), "oppositionCapacity": JsNumber(opposition),
            "outcomes": outcomes,
        }))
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
                trial.opposition = JsNumber(opposition).to_safe_integer().ok_or(EngineError::Invariant("a conflict strength"))?;
                trial.support = JsNumber(opposition + margin.0).to_safe_integer().ok_or(EngineError::Invariant("a conflict strength"))?;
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
                        "requiredMargin": margin, "extraFreeDraw": JsNumber(gain),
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
        self.extra_conflict_choice_quotes(actor, source, pending)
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
        let unmodeled = |source: &CardInstance| {
            json!({
                "sourceRef": source.id, "modeled": false, "actionCost": 0,
                "promotionOptionsBefore": 0, "before": [], "plans": [],
            })
        };
        if !self.public_development_quote_safe() {
            return Ok(Some(candidates.into_iter().map(|(id, source)| (id.to_owned(), unmodeled(source))).collect()));
        }
        Ok(Some(self.deck_priority_walk(actor, pending, &candidates, &unmodeled)?))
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
