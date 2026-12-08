//! Public previews of events that retrieve a card from the discard pile.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction},
    participation::number,
};
use crate::model::{
    CardInstance, CardType, ConflictStateStatus, PhaseName, TurnRuleKind, EventBehaviorTarget, FactionState, JsNumber, ZoneName, ABILITIES,
};
use serde_json::{Value, json};

impl Engine {
    /// ts: the `recruit` closure of `discardRetrievalPreviews`: the cheapest payable sponsorship
    /// price of the card as if it were in hand.
    fn retrieval_recruit_cost(&self, seat: &FactionState, card: &CardInstance) -> EngineResult<Option<f64>> {
        let mut virtual_card = card.clone();
        virtual_card.zone = ZoneName::Hand;
        if !self.can_sponsor(seat, &virtual_card, false, true)? {
            return Ok(None);
        }
        let definition = self.def(card)?;
        let mut prices: Vec<f64> = Vec::new();
        for sponsor in self.sponsorship_sponsors(seat, &virtual_card)? {
            if !self.enhancement_sponsor_legal(&virtual_card, sponsor)? {
                continue;
            }
            if let Some(cost) = self.sponsor_instance_cost(seat, card, None, Some(&sponsor.id), 0.0)?.cost() {
                prices.push(self.sponsor_payable(seat, &definition, cost)?);
            }
        }
        if let Some(cost) = self.sponsor_instance_cost(seat, card, None, Some("faction"), 0.0)?.cost()
            && self.faction_may_sponsor(seat, &virtual_card)?
        {
            prices.push(self.sponsor_payable(seat, &definition, cost)?);
        }
        Ok(prices.into_iter().reduce(crate::model::js::min))
    }

    // ts: Engine.discardRetrievalPreviews
    pub(crate) fn discard_retrieval_previews(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Option<Vec<Value>>> {
        let Some(event) = self.behavior(source)?.and_then(|behavior| behavior.event.clone()) else {
            return Ok(None);
        };
        let written = serde_json::to_value(&event)
            .map_err(|error| EngineError::Unrepresentable(format!("event behavior: {error}")))?;
        let plain = written.as_object().is_some_and(|fields| {
            fields.keys().all(|key| matches!(key.as_str(), "influenceCost" | "target" | "ops"))
        });
        if source.zone != ZoneName::Hand
            || self.zone_seat(source) != actor
            || event.target != EventBehaviorTarget::DiscardCharacter
            || event.ops.len() != 1
            || event.ops.first().map(|op| op.op()) != Some("retrieveDiscardToHand")
            || !plain
            || !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        let seat = faction(&self.state, actor)?;
        let ability_of = |definition: &crate::model::CardDefinition, name: &str| -> i64 {
            serde_json::to_value(&definition.printed_abilities)
                .ok()
                .and_then(|value| value.get(name).and_then(Value::as_i64))
                .unwrap_or(0)
        };
        let mut quotes = Vec::new();
        for target in self.ordinary_event_targets(actor, source, &event)? {
            let recruit = self.retrieval_recruit_cost(seat, target)?;
            let influence = self.event_influence_cost(actor, source, Some(&target.id))?;
            let target_definition = self.def(target)?;
            let mut held = false;
            if let Some(recruit_cost) = recruit {
                for card in self.hand(actor)? {
                    let definition = self.def(card)?;
                    if card.id == source.id
                        || definition.primary_type != CardType::Character
                        || !self.can_sponsor(seat, card, false, false)?
                        || self.retrieval_recruit_cost(seat, card)?.unwrap_or(f64::INFINITY) > recruit_cost
                    {
                        continue;
                    }
                    if ABILITIES.iter().all(|ability| {
                        let name = super::participation::ability_text(*ability);
                        ability_of(&definition, name) >= ability_of(&target_definition, name)
                    }) {
                        held = true;
                        break;
                    }
                }
            }
            let mut quote = json!({
                "targetRef": target.id,
                "definitionId": target.definition_id,
                "influenceCost": JsNumber(influence),
                "requirementsMet": recruit.is_some(),
                "abilities": target_definition.printed_abilities,
                "heldAlternative": held,
            });
            if let (Some(cost), Some(fields)) = (recruit, quote.as_object_mut()) {
                fields.insert("recruitCost".to_owned(), json!(JsNumber(cost)));
            }
            quotes.push(quote);
        }
        Ok(Some(quotes))
    }

    // ts: Engine.eventRetrievalPreviews
    /// Retrieval events that fetch an event from the discard pile: each of up to sixteen distinct
    /// public definitions is quoted with the follow-up option of playing the recovered event.
    pub(crate) fn event_retrieval_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        selected: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let Some(event) = self.behavior(source)?.and_then(|behavior| behavior.event.clone()) else {
            return Ok(None);
        };
        let written = serde_json::to_value(&event)
            .map_err(|error| EngineError::Unrepresentable(format!("event behavior: {error}")))?;
        let plain = written.as_object().is_some_and(|fields| {
            fields.keys().all(|key| matches!(key.as_str(), "influenceCost" | "target" | "ops"))
        });
        if source.zone != ZoneName::Hand
            || self.zone_seat(source) != actor
            || event.target != EventBehaviorTarget::DiscardEvent
            || event.ops.len() != 1
            || event.ops.first().map(|op| op.op()) != Some("retrieveDiscardToHand")
            || !plain
            || !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        let targets = self.ordinary_event_targets(actor, source, &event)?;
        let mut definitions: Vec<&str> = Vec::new();
        for target in &targets {
            if !definitions.contains(&target.definition_id.as_str()) && definitions.len() < 16 {
                definitions.push(target.definition_id.as_str());
            }
        }
        let mut seen: Vec<&str> = Vec::new();
        let mut result = Vec::new();
        for target in targets {
            let id = target.definition_id.as_str();
            if !definitions.contains(&id) || selected.is_none() && seen.contains(&id) {
                continue;
            }
            seen.push(id);
            if selected.is_some_and(|chosen| target.id != chosen) {
                continue;
            }
            if self
                .behavior(target)?
                .and_then(|behavior| behavior.event.clone())
                .is_some_and(|inner| inner.target == EventBehaviorTarget::DiscardEvent)
            {
                continue;
            }
            let influence_cost = self.event_influence_cost(actor, source, Some(&target.id))?;
            let mut probe = self.clone();
            if probe.planned(|probe| probe.pay_influence(actor, influence_cost))?.is_some() {
                continue;
            }
            let seat = faction(&probe.state, actor)?.clone();
            {
                let played = probe.instance_mut(&source.id)?;
                played.zone = ZoneName::Discard;
                played.face_down = false;
                let recovered = probe.instance_mut(&target.id)?;
                recovered.zone = ZoneName::Hand;
                recovered.face_down = true;
            }
            probe.note_chance(actor, true)?;
            let recovered = probe.instance(&target.id)?;
            let recovered_behavior = probe.behavior(recovered)?;
            let recovered_event = recovered_behavior.as_ref().and_then(|behavior| behavior.event.clone());
            // Unreviewed future deck/hand/search continuations are rejected before legality.
            let safe = recovered_behavior.as_ref().is_some_and(|behavior| behavior.id == "event.shadow-strike")
                || match recovered_event {
                    Some(inner) => {
                        let fields = serde_json::to_value(&inner).map_err(|error| {
                            EngineError::Unrepresentable(format!("event behavior: {error}"))
                        })?;
                        let name = fields.get("target").and_then(Value::as_str).unwrap_or("");
                        fields.as_object().is_some_and(|fields| {
                            fields.keys().all(|key| {
                                matches!(
                                    key.as_str(),
                                    "influenceCost" | "target" | "ops" | "recordEffects" | "variableInfluence"
                                )
                            })
                        }) && matches!(
                            name,
                            "none" | "character" | "controlled-character" | "fleet"
                                | "character-or-fleet" | "reversible-event" | "discard-character"
                        ) && inner.ops.iter().all(|op| {
                            matches!(
                                op.op(),
                                "gainInfluence" | "powerBonus" | "drawCards" | "continuousAbility"
                                    | "removeDamage" | "removeNormalDamage" | "retrieveDiscardToHand"
                                    | "reverseEventPlay"
                            )
                        })
                    }
                    None => false,
                };
            let mut followup = if safe { probe.event_action_option(actor, recovered, false)? } else { None };
            if let Some(fields) = followup.as_mut().and_then(Value::as_object_mut)
                && let Some(preview) = probe.event_opportunity_preview(actor, recovered)?
            {
                fields.insert("eventOpportunity".to_owned(), preview);
            }
            let mut held = false;
            if safe {
                for card in self.hand(actor)? {
                    if card.id != source.id
                        && card.definition_id == target.definition_id
                        && probe.event_play_legal(actor, card)?
                    {
                        held = true;
                        break;
                    }
                }
            }
            let mut quote = json!({
                "targetRef": target.id,
                "influenceCost": JsNumber(influence_cost),
                "availableInfluence": JsNumber(self.payment_spendable(&seat)?),
                "appliedInfluence": seat.applied_influence,
                "temporaryInfluence": seat.temporary_influence,
                "heldAlternative": held,
            });
            if let (Some(option), Some(fields)) = (followup, quote.as_object_mut()) {
                fields.insert("followup".to_owned(), option);
            }
            result.push(quote);
        }
        Ok(Some(result))
    }
}

impl Engine {
    // ts: Engine.nextConflictPreview
    pub(crate) fn next_conflict_preview(&self, actor: &str, source: &CardInstance) -> EngineResult<Option<Value>> {
        if self.context.planning_actor.is_some()
            || self.behavior(source)?.map(|b| b.id.clone()).as_deref() != Some("event.concentrated-effort")
            || !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        match self.measure_next_conflict(actor, source) {
            Err(EngineError::Rejected(_)) => Ok(None),
            other => other,
        }
    }

    /// ts: `future` in `nextConflictPreview`: the next turn with known effects expired.
    fn next_conflict_future(&self, actor: &str, world: &Engine) -> EngineResult<Engine> {
        let mut forecast = world.what_if_world(actor);
        forecast.planned(|forecast| forecast.expire_end_of_turn())?;
        if forecast.state.pending.is_some() {
            return Err(EngineError::Rejected("Unknown end-turn continuation".to_owned()));
        }
        let cursor = self.turn_order().iter().position(|seat| seat == actor).map_or(Ok(-1), i64::try_from).map_err(|_| EngineError::Invariant("nextConflictPreview: turn order"))?;
        let state = &mut forecast.state;
        state.turn += 1;
        state.phase = PhaseName::Conflict;
        state.pending = None;
        state.cursor = cursor;
        let seat = state
            .factions
            .iter_mut()
            .find(|seat| seat.seat_id == actor)
            .ok_or(EngineError::Invariant("nextConflictPreview: the actor's faction"))?;
        seat.applied_influence = 0;
        seat.temporary_influence = 0;
        seat.conflict_declared = false;
        seat.extra_card_conflict_used = Some(false);
        seat.extra_card_conflicts_used = Some(0);
        Ok(forecast)
    }

    /// ts: `extra` in `nextConflictPreview`: how many extra card conflicts remain, up to 8.
    fn next_conflict_extra(engine: &mut Engine, actor: &str) -> EngineResult<i64> {
        let mut n = 0;
        while n < 8 && engine.extra_card_conflict_available(actor)? {
            n += 1;
            engine.faction_mut(actor)?.extra_card_conflicts_used = Some(n);
        }
        engine.faction_mut(actor)?.extra_card_conflicts_used = Some(0);
        Ok(n)
    }

    fn next_conflict_candidate(&self, actor: &str, next: &Engine, option_id: &str) -> EngineResult<Option<Value>> {
        let mut sim = next.clone();
        sim.context.planning_actor = Some(actor.to_owned());
        let card_id = option_id.get(8..).unwrap_or_default().to_owned();
        let Some(card) = sim.state.instances.get(&card_id) else {
            return Err(EngineError::Rejected("nextConflictPreview: unknown card".to_owned()));
        };
        let behavior = sim.behavior(card)?;
        let Some(rule) = behavior.as_ref().and_then(|b| b.conflict.as_ref()) else {
            return Ok(None);
        };
        let ability = ["diplomacy", "intrigue", "psi", "military", "leadership"].contains(&rule.conflict_type.as_str());
        let on_win = rule.on_win.as_deref().unwrap_or_default();
        if !ability || on_win.is_empty() || !on_win.iter().all(|op| matches!(op.op(), "gainInfluence" | "powerBonus")) {
            return Ok(None);
        }
        let original: Vec<String> = sim.state.conflicts.iter().map(|c| c.id.clone()).collect();
        let answer = |sim: &mut Engine, id: &str| -> EngineResult<bool> {
            let Some(pending) = sim.state.pending.as_ref() else {
                return Err(EngineError::Rejected("No pending choice".to_owned()));
            };
            let mut args = crate::model::JsRecord::new();
            args.insert("decisionId".to_owned(), Value::from(pending.decision_id.as_str()))?;
            args.insert("optionIds".to_owned(), json!([id]))?;
            Ok(sim.planned(|sim| sim.submit_choice(actor, &args))?.is_some())
        };
        if answer(&mut sim, option_id)? {
            return Ok(None);
        }
        let mut steps = 0;
        while steps < 4
            && !sim.state.conflicts.iter().any(|c| !original.contains(&c.id))
            && sim.state.pending.as_ref().is_some_and(|p| p.chooser_seat == actor)
        {
            steps += 1;
            let Some(pending) = sim.state.pending.as_ref() else { break };
            let flow = pending.resume.get("flow").map(|flow| match flow {
                Value::String(text) => text.clone(),
                other @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => other.to_string(),
            }).unwrap_or_else(|| "undefined".to_owned());
            if !flow.contains("conflict-target") {
                break;
            }
            let Some(choice) = pending.options.first().map(|o| o.id.clone()) else { break };
            if answer(&mut sim, &choice)? {
                break;
            }
        }
        let Some(index) = sim.state.conflicts.iter().position(|c| !original.contains(&c.id) && c.card_instance_id.as_deref() == Some(card_id.as_str())) else {
            return Ok(None);
        };
        let entry = sim.state.conflicts.get_mut(index).ok_or(EngineError::Invariant("nextConflictPreview: the new conflict"))?;
        entry.status = ConflictStateStatus::Initiated;
        entry.face_down = false;
        let conflict = entry.clone();
        sim.instance_mut(&card_id)?.face_down = false;
        sim.state.phase = PhaseName::Action;
        let Some(strength) = sim.public_conflict_strength(&conflict)? else {
            return Ok(None);
        };
        let read = |key: &str| strength.get(key).and_then(Value::as_f64).unwrap_or(0.0);
        let role_total = |options: &[(Value, String)], prefix: &str| -> f64 {
            options
                .iter()
                .filter(|(o, _)| o.get("id").and_then(Value::as_str).is_some_and(|id| id.starts_with(prefix)))
                .map(|(o, _)| o.get("participationStrength").and_then(Value::as_f64).unwrap_or(0.0))
                .sum()
        };
        let mut rival = 0.0_f64;
        let seats: Vec<String> = active_factions(&sim.state).filter(|f| f.seat_id != actor).map(|f| f.seat_id.clone()).collect();
        for seat in &seats {
            rival = rival.max(role_total(&sim.participation_options(seat, &conflict)?, "oppose:"));
        }
        let participants: Vec<Value> = sim
            .participation_options(actor, &conflict)?
            .iter()
            .filter_map(|(o, _)| {
                let id = o.get("id").and_then(Value::as_str)?;
                id.starts_with("support:").then(|| -> EngineResult<Value> { Ok(json!({
                    "ref": id.split(':').nth(1).unwrap_or_default(),
                    "strength": number(o.get("participationStrength").and_then(Value::as_f64).unwrap_or(0.0))?,
                })) })
            })
            .collect::<EngineResult<_>>()?;
        Ok(Some(json!({
            "cardRef": card_id, "ability": conflict.r#type,
            "automaticOpposition": number(read("opposition") - read("support"))?,
            "requiredMargin": number(read("requiredMargin"))?,
            "rivalOpposition": number(rival)?,
            "influenceCost": faction(&sim.state, actor)?.applied_influence,
            "participants": participants,
        })))
    }

    fn measure_next_conflict(&self, actor: &str, source: &CardInstance) -> EngineResult<Option<Value>> {
        let mut q = self.planning_world(actor)?;
        let spent = q.paid_influence(actor)?;
        let power = q.opportunity_power()?;
        let assets: Vec<(String, i64, bool)> = q
            .state
            .instances
            .values()
            .filter(|c| c.controller_seat == actor && q.in_play(c))
            .map(|c| (c.id.clone(), c.normal_damage, c.neutralized))
            .collect();
        let mut old = self.next_conflict_future(actor, &q)?;
        let before = Self::next_conflict_extra(&mut old, actor)?;
        q.planned(|q| q.finish_play(actor, &source.id, None))?;
        let mut measure = |query: &mut Engine| -> EngineResult<Option<Value>> {
            let mut settled: Option<Engine> = None;
            query.replacement_followup_branches(actor, 1, &mut |done, steps| {
                if steps.iter().all(|step| {
                    step.get("flow").and_then(Value::as_str) == Some("response")
                        && step.get("optionId").and_then(Value::as_str) == Some("decline")
                }) {
                    settled = Some(done.clone());
                }
                Ok(())
            })?;
            let Some(world) = settled else { return Ok(None) };
            let influence_cost = (world.paid_influence(actor)? - spent).max(0);
            let mut next = self.next_conflict_future(actor, &world)?;
            let after = Self::next_conflict_extra(&mut next, actor)?;
            let blocked = !next.active_turn_rules(TurnRuleKind::NoConflicts).is_empty();
            let mut candidates = Vec::new();
            if !blocked && after > before {
                next.planned(|next| next.prompt_conflict())?;
                let ids: Vec<String> = next.state.pending.iter().flat_map(|p| p.options.iter())
                    .filter(|o| o.id.starts_with("declare:"))
                    .take(6)
                    .map(|o| o.id.clone())
                    .collect();
                for id in ids {
                    match self.next_conflict_candidate(actor, &next, &id) {
                        Ok(Some(candidate)) => candidates.push(candidate),
                        Ok(None) | Err(EngineError::Rejected(_)) => {}
                        Err(other) => return Err(other),
                    }
                }
            }
            let mut losses = Vec::new();
            for (id, damage, neutralized) in &assets {
                let card = world.state.instances.get(id);
                let removed = card.is_none_or(|c| !world.in_play(c));
                let dealt = (card.map_or(*damage, |c| c.normal_damage) - damage).max(0);
                let newly = !neutralized && card.is_some_and(|c| c.neutralized);
                if removed || dealt != 0 || newly {
                    losses.push(json!({"ref": id, "damage": dealt, "neutralized": newly, "removed": removed}));
                }
            }
            Ok(Some(json!({
                "influenceCost": influence_cost, "additionalSlot": after > before, "baselineSlots": 1 + before,
                "blocked": blocked, "candidates": candidates,
                "power": world.opportunity_power_delta(&power)?, "rating": world.opportunity_rating_delta(&power)?,
                "losses": losses,
            })))
        };
        let combine = |responses: Value, _: &[Value]| json!({
            "influenceCost": 0, "additionalSlot": false, "baselineSlots": 1, "blocked": false,
            "candidates": [], "responses": responses,
        });
        let nodes = std::cell::Cell::new(0);
        self.public_play_response_walk(actor, q, &nodes, &mut measure, &combine)
    }
}
