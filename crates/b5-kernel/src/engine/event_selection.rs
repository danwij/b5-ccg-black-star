//! Events whose play first collects a selection plan (`EventSelectionPlan`): the prompts,
//! their answers, the plan's validation and its application inside `finishPlay`, and the
//! public quotes of the ambassador offers. Modes not yet translated keep named stops.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal},
    participation::number,
};
use crate::model::{
    CardInstance, EventBehaviorSelection, MarkName, PendingChoice, ShadowOrVorlon, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn mode_name(mode: EventBehaviorSelection) -> String {
    serde_json::to_value(mode)
        .ok()
        .and_then(|value| value.as_str().map(str::to_owned))
        .unwrap_or_default()
}

fn mark_of(offer: ShadowOrVorlon) -> MarkName {
    match offer {
        ShadowOrVorlon::Shadow => MarkName::Shadow,
        ShadowOrVorlon::Vorlon => MarkName::Vorlon,
    }
}

fn mark_text(offer: ShadowOrVorlon) -> &'static str {
    match offer {
        ShadowOrVorlon::Shadow => "shadow",
        ShadowOrVorlon::Vorlon => "vorlon",
    }
}

fn strings(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(Value::as_str).map(str::to_owned).collect())
        .unwrap_or_default()
}

/// The plan's object, created when a prompt first needs one.
fn plan_fields(plan: &mut Value) -> EngineResult<&mut Map<String, Value>> {
    plan.as_object_mut()
        .ok_or(EngineError::Invariant("event selection: a plan object"))
}

/// `(plan.offeredSeats ??= []).push(seat)`
fn push_offered(plan: &mut Value, seat: &str) -> EngineResult<()> {
    let fields = plan_fields(plan)?;
    let offered = fields
        .entry("offeredSeats")
        .or_insert_with(|| Value::Array(Vec::new()));
    offered
        .as_array_mut()
        .ok_or(EngineError::Invariant("event selection: offeredSeats"))?
        .push(json!(seat));
    Ok(())
}

impl Engine {
    fn selection_mode(&self, source: &CardInstance) -> EngineResult<Option<EventBehaviorSelection>> {
        Ok(self
            .behavior(source)?
            .and_then(|behavior| behavior.event.as_ref().and_then(|event| event.selection)))
    }

    fn ambassador_offer_mark(&self, source: &CardInstance) -> EngineResult<ShadowOrVorlon> {
        self.behavior(source)?
            .and_then(|behavior| behavior.event.as_ref().and_then(|event| event.ambassador_mark_offer))
            .ok_or(EngineError::Invariant("ambassador offers without a mark"))
    }

    /// The seat's ambassador when it can rotate and pay for the offer.
    fn ready_offer_ambassador(&self, seat_id: &str) -> EngineResult<Option<String>> {
        let seat = faction(&self.state, seat_id)?;
        let Some(ambassador) = self.ambassador_card(seat) else {
            return Ok(None);
        };
        Ok((self.in_play(ambassador)
            && self.search_cost_character_ready(seat_id, ambassador)?
            && self.payment_spendable(seat)? >= self.host_rotate_influence_cost(ambassador)?)
            .then(|| ambassador.id.clone()))
    }

    // ts: Engine.promptEventSelection
    pub(crate) fn prompt_event_selection(
        &mut self,
        actor: &str,
        source_id: &str,
        existing: Option<Value>,
    ) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let mode = self.selection_mode(source)?;
        let Some(mode) = mode.filter(|mode| *mode == EventBehaviorSelection::AmbassadorOffers) else {
            return Err(EngineError::unsupported_named(
                "promptEventSelection",
                &mode.map(mode_name).unwrap_or_default(),
            ));
        };
        if !self.event_play_legal(actor, source)? {
            return rejected("That event is no longer legal.");
        }
        let available = (self.payment_spendable(faction(&self.state, actor)?)?
            - self.event_influence_cost(actor, source, None)?)
            .floor();
        if available < 0.0 {
            return rejected("There is not enough influence to play that event.");
        }
        let mut plan = match existing {
            Some(plan) => plan,
            None => {
                let generations: Map<String, Value> = self
                    .event_selection_cards(actor, source)?
                    .into_iter()
                    .map(|card| (card.id.clone(), json!(card.entry_generation)))
                    .collect();
                json!({"sourceGeneration": source.entry_generation, "ids": [], "generations": generations})
            }
        };
        plan_fields(&mut plan)?
            .entry("actor")
            .or_insert_with(|| json!(actor));
        let announced = mode == EventBehaviorSelection::AmbassadorOffers;
        let offered = strings(plan.get("offeredSeats"));
        let next = active_factions(&self.state)
            .find(|seat| !offered.contains(&seat.seat_id))
            .map(|seat| seat.seat_id.clone());
        let Some(next) = next else {
            return self.finish_play_with(actor, source_id, None, &super::play_command::PlayChoices {
                selection: Some(plan),
                ..Default::default()
            });
        };
        let Some(ambassador_id) = self.ready_offer_ambassador(&next)? else {
            push_offered(&mut plan, &next)?;
            return self.prompt_event_selection(actor, source_id, Some(plan));
        };
        let ambassador = self.instance(&ambassador_id)?;
        let generation = ambassador.entry_generation;
        let cost = self.host_rotate_influence_cost(ambassador)?;
        let name = self.def(ambassador)?.name.clone();
        if let Some(generations) = plan_fields(&mut plan)?
            .get_mut("generations")
            .and_then(Value::as_object_mut)
        {
            generations.insert(ambassador_id.clone(), json!(generation));
        }
        let source = self.instance(source_id)?.clone();
        let offer = mark_text(self.ambassador_offer_mark(&source)?);
        let option = |id: &str, preview: Option<Value>, label: String| {
            let mut option = Map::new();
            option.insert("id".to_owned(), json!(id));
            if let Some(preview) = preview {
                option.insert("ambassadorOffer".to_owned(), preview);
            }
            option.insert("label".to_owned(), json!(label));
            Value::Object(option)
        };
        let decline = self.ambassador_offer_previews(&next, &source, Some(&plan), Some(false))?;
        let accept = self.ambassador_offer_previews(&next, &source, Some(&plan), Some(true))?;
        let label = if cost != 0.0 {
            format!("Rotate {name} and apply {} influence", crate::model::js::number_to_string(cost))
        } else {
            format!("Rotate {name}")
        };
        let options = vec![
            option("decline", decline, "Decline".to_owned()),
            option("accept", accept, label),
        ];
        let resume = literal(json!({
            "flow": "event-selection", "instanceId": source_id, "plan": plan,
            "questionSourceAnnounced": announced,
            "stage": "ambassador-offer", "offeredSeat": next, "ambassadorId": ambassador_id,
        }))?;
        let choice = self.choice(
            json!({
                "chooserSeat": next, "kind": "list", "optional": false, "visibility": "public",
                "prompt": format!("Rotate your faction ambassador to gain a {offer} mark?"),
                "publicPrompt": format!("{} is considering an ambassador offer.", self.name(&next)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOption, the event-selection flow
    pub(crate) fn finish_event_selection(
        &mut self,
        actor: &str,
        option_ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let mut plan = resume.get("plan").cloned().unwrap_or(Value::Null);
        let event_actor = plan
            .get("actor")
            .and_then(Value::as_str)
            .unwrap_or(actor)
            .to_owned();
        let instance_id = resume
            .get("instanceId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let source = self.must_control_hand(&event_actor, &instance_id)?;
        if Some(source.entry_generation) != plan.get("sourceGeneration").and_then(Value::as_i64) {
            return rejected("That event entry changed.");
        }
        let mut unique = option_ids.to_vec();
        unique.sort();
        unique.dedup();
        if unique.len() != option_ids.len() {
            return rejected("Choose each option only once.");
        }
        match resume.get("stage").and_then(Value::as_str) {
            Some("ambassador-offer") => {
                if resume.get("offeredSeat").and_then(Value::as_str) != Some(actor) {
                    return rejected("That offer belongs to another player.");
                }
                if option_ids.first().map(String::as_str) == Some("accept") {
                    let ambassador = resume
                        .get("ambassadorId")
                        .map(|id| id.as_str().map_or_else(|| id.to_string(), str::to_owned))
                        .unwrap_or_else(|| "undefined".to_owned());
                    plan_fields(&mut plan)?
                        .get_mut("ids")
                        .and_then(Value::as_array_mut)
                        .ok_or(EngineError::Invariant("event selection: plan ids"))?
                        .push(json!(ambassador));
                }
                push_offered(&mut plan, actor)?;
                self.prompt_event_selection(&event_actor, &instance_id, Some(plan))
            }
            Some(stage) if stage != "targets" => {
                Err(EngineError::unsupported_named("event-selection answer", stage))
            }
            _ => {
                plan_fields(&mut plan)?.insert("ids".to_owned(), json!(option_ids));
                self.finish_play_with(&event_actor, &instance_id, None, &super::play_command::PlayChoices {
                    selection: Some(plan),
                    ..Default::default()
                })
            }
        }
    }

    // ts: Engine.validateEventSelection
    /// The influence the selection adds to the event's effect-text payment.
    pub(crate) fn validate_event_selection(
        &self,
        _actor: &str,
        source: &CardInstance,
        plan: &Value,
    ) -> EngineResult<f64> {
        let ids = strings(plan.get("ids"));
        let mut unique = ids.clone();
        unique.sort();
        unique.dedup();
        if Some(source.entry_generation) != plan.get("sourceGeneration").and_then(Value::as_i64)
            || unique.len() != ids.len()
        {
            return rejected("That event selection changed.");
        }
        let mode = self.selection_mode(source)?;
        if mode != Some(EventBehaviorSelection::AmbassadorOffers) {
            return Err(EngineError::unsupported_named(
                "validateEventSelection",
                &mode.map(mode_name).unwrap_or_default(),
            ));
        }
        let offered = strings(plan.get("offeredSeats"));
        if active_factions(&self.state).any(|seat| !offered.contains(&seat.seat_id)) {
            return rejected("Complete every player's offer.");
        }
        for id in &ids {
            let Some(card) = self.state.instances.get(id) else {
                return rejected("An accepted ambassador offer changed.");
            };
            let Some(seat) = self.state.factions.iter().find(|seat| seat.seat_id == card.controller_seat) else {
                return rejected("An accepted ambassador offer changed.");
            };
            let generation = plan.get("generations").and_then(|g| g.get(id)).and_then(Value::as_i64);
            if seat.eliminated
                || seat.ambassador_instance_id.as_deref() != Some(id.as_str())
                || Some(card.entry_generation) != generation
                || !self.in_play(card)
                || !self.search_cost_character_ready(&seat.seat_id, card)?
                || self.payment_spendable(seat)? < self.host_rotate_influence_cost(card)?
            {
                return rejected("An accepted ambassador offer changed.");
            }
        }
        Ok(0.0)
    }

    // ts: Engine.applyEventSelection
    pub(crate) fn apply_event_selection(
        &mut self,
        actor: &str,
        source_id: &str,
        plan: &Value,
    ) -> EngineResult<()> {
        let source = self.instance(source_id)?.clone();
        let mode = self.selection_mode(&source)?;
        if mode != Some(EventBehaviorSelection::AmbassadorOffers) {
            return Err(EngineError::unsupported_named(
                "applyEventSelection",
                &mode.map(mode_name).unwrap_or_default(),
            ));
        }
        let offer = self.ambassador_offer_mark(&source)?;
        let mark = mark_of(offer);
        for id in strings(plan.get("ids")) {
            let ambassador = self.instance(&id)?;
            let seat_id = ambassador.controller_seat.clone();
            let cost = self.host_rotate_influence_cost(ambassador)?;
            let seat = faction(&self.state, &seat_id)?;
            let (ordinary, temporary) = (seat.applied_influence, seat.temporary_influence);
            self.rotate_for_cost(&id, &seat_id)?;
            let seat = faction(&self.state, &seat_id)?;
            let (ordinary_applied, temporary_applied) =
                (seat.applied_influence - ordinary, temporary - seat.temporary_influence);
            self.record_benefit(json!({
                "kind": "effectTextApplication", "seatId": seat_id, "amount": number(cost)?,
                "ordinaryApplied": ordinary_applied, "temporaryApplied": temporary_applied,
                "effectTurn": self.state.turn,
            }))?;
            let ambassador = self.instance(&id)?;
            let (generation, sequence) = (ambassador.entry_generation, ambassador.rotation_sequence);
            self.record_benefit(json!({
                "kind": "forcedRotation", "seatId": seat_id, "amount": 1, "targetInstanceId": id,
                "targetEntryGeneration": generation, "effectSequence": sequence,
                "effectTurn": self.state.turn,
            }))?;
            let before = self.mark_total(self.instance(&id)?, mark)?;
            let add = literal(json!({"op": "addMark", "mark": mark_text(offer), "amount": 1}))?;
            self.apply_ops(actor, source_id, &[add], std::slice::from_ref(&id))?;
            let gained = self.mark_total(self.instance(&id)?, mark)? - before;
            if gained != 0.0 {
                let op = if offer == ShadowOrVorlon::Shadow { "gainShadowInfluence" } else { "gainVorlonInfluence" };
                let gain = literal(json!({"op": op, "amount": number(gained)?}))?;
                self.apply_ops(actor, source_id, &[gain], &[])?;
            }
        }
        Ok(())
    }

    // ts: Engine.planningWinners
    fn planning_winners(&self, actor: &str, world: &Engine) -> EngineResult<Vec<String>> {
        let mut probe = world.what_if_world(actor);
        if probe.offer_paid_recovery_returns()? {
            return rejected("Unsupported victory return choice");
        }
        probe.check_shadow_war_threshold()?;
        Ok(probe
            .current_victory_candidates()?
            .into_iter()
            .map(|winner| winner.seat_id)
            .collect())
    }

    // ts: Engine.ambassadorOfferPreviews
    pub(crate) fn ambassador_offer_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        existing: Option<&Value>,
        choice: Option<bool>,
    ) -> EngineResult<Option<Value>> {
        let behavior = self.behavior(source)?;
        let offer = behavior
            .as_ref()
            .and_then(|b| b.event.as_ref().and_then(|event| event.ambassador_mark_offer));
        let Some(offer) = offer else { return Ok(None) };
        if !matches!(
            behavior.as_ref().map(|b| b.id.as_str()),
            Some("event.what-do-you-want" | "event.who-are-you")
        ) || self.context.planning_actor.is_some()
            || !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        match self.measure_ambassador_offers(actor, source, existing, choice, offer) {
            Err(EngineError::Rejected(_)) => Ok(None),
            other => other,
        }
    }

    fn measure_ambassador_offers(
        &self,
        actor: &str,
        source: &CardInstance,
        existing: Option<&Value>,
        choice: Option<bool>,
        offer: ShadowOrVorlon,
    ) -> EngineResult<Option<Value>> {
        let mark = mark_of(offer);
        let event_actor = existing
            .and_then(|plan| plan.get("actor"))
            .and_then(Value::as_str)
            .unwrap_or(actor)
            .to_owned();
        // ts: Engine.ambassadorOfferContext
        let mut initial = self.planning_world(actor)?;
        let announced = if initial.state.instances.contains_key(&source.id) {
            source.id.clone()
        } else if event_actor != actor {
            // A foreign announcement discloses only the event identity and actor.
            initial.make_instance(&event_actor, &source.definition_id, ZoneName::Hand)?
        } else {
            return rejected("Unknown announced event");
        };
        let assets: Vec<(String, i64, bool)> = controlled(&initial.state.instances, actor)
            .filter(|card| initial.in_play(card))
            .map(|card| (card.id.clone(), card.normal_damage, card.neutralized))
            .collect();
        let power = initial.opportunity_power()?;
        let paid = initial.paid_influence(actor)?;
        let before_winners = self.planning_winners(actor, &initial)?;
        let announced = if event_actor == actor { source.id.clone() } else { announced };
        if !initial.state.instances.contains_key(&announced) {
            return Ok(None);
        }
        let seats: Vec<String> = active_factions(&initial.state).map(|seat| seat.seat_id.clone()).collect();
        let offered = strings(existing.and_then(|plan| plan.get("offeredSeats")));
        let existing_ids = strings(existing.and_then(|plan| plan.get("ids")));
        let mut fixed = Vec::new();
        for id in &existing_ids {
            let Some(card) = initial.state.instances.get(id) else { return Ok(None) };
            fixed.push(card.controller_seat.clone());
        }
        let mut eligible: Vec<(String, String)> = Vec::new();
        for seat in &seats {
            if offered.contains(seat) {
                continue;
            }
            if let Some(id) = initial.ready_offer_ambassador(seat)? {
                eligible.push((id, seat.clone()));
            }
        }
        if eligible.len() > 4 {
            // Every remaining subset is required; never omit an adverse response.
            return Ok(None);
        }
        let marks_before = number(initial.faction_mark_total(faction(&initial.state, actor)?, mark)?)?;
        let elder_before = initial.permanent_elder(offer);
        let previous: Vec<String> = initial.state.event_plays.iter().map(|play| play.id.clone()).collect();
        let mut cases = Vec::new();
        let mut nodes = 0;
        for mask in 0..(1_usize << eligible.len()) {
            let selected: Vec<&(String, String)> = eligible
                .iter()
                .enumerate()
                .filter(|(index, _)| mask & (1 << index) != 0)
                .map(|(_, entry)| entry)
                .collect();
            let accept = selected.iter().any(|(_, seat)| seat == actor);
            if choice.is_some_and(|choice| choice != accept) {
                continue;
            }
            let mut q = initial.what_if_world(actor);
            let Some(card) = q.state.instances.get(&announced) else { return Ok(None) };
            let card_generation = card.entry_generation;
            let ids: Vec<String> = existing_ids.iter().cloned().chain(selected.iter().map(|(id, _)| id.clone())).collect();
            let mut generations = Map::new();
            for id in &ids {
                let generation = q
                    .state
                    .instances
                    .get(id)
                    .map(|card| card.entry_generation)
                    .ok_or_else(|| EngineError::Rejected("An offered ambassador left play.".to_owned()))?;
                generations.insert(id.clone(), json!(generation));
            }
            let plan = json!({
                "actor": event_actor, "sourceGeneration": card_generation, "ids": ids,
                "offeredSeats": seats, "generations": generations,
            });
            q.finish_play_with(&event_actor, &announced, None, &super::play_command::PlayChoices {
                selection: Some(plan),
                ..Default::default()
            })?;
            let accepted: Vec<String> = fixed.iter().cloned().chain(selected.iter().map(|(_, seat)| seat.clone())).collect();
            let rotation = selected.iter().find(|(_, seat)| seat == actor).map(|(id, _)| id.clone());
            let mut measure = |query: &mut Engine| -> EngineResult<Option<Value>> {
                let mut settled: Option<Engine> = None;
                query.replacement_followup_branches(&event_actor, 1, &mut |done, steps| {
                    if steps.iter().all(|step| {
                        step.get("flow").and_then(Value::as_str) == Some("response")
                            && step.get("optionId").and_then(Value::as_str) == Some("decline")
                    }) {
                        settled = Some(done.clone());
                    }
                    Ok(())
                })?;
                let Some(done) = settled else { return Ok(None) };
                for seat in &seats {
                    if faction(&done.state, seat)?.eliminated {
                        return Ok(None);
                    }
                }
                let applied = done
                    .state
                    .event_plays
                    .iter()
                    .any(|play| !previous.contains(&play.id) && play.source_instance_id.as_deref() == Some(announced.as_str()));
                // ts: Engine.ambassadorOfferMeasures
                let seat = faction(&done.state, actor)?;
                let cost = (seat.applied_influence - seat.temporary_influence - paid).max(0);
                let mut losses = Vec::new();
                for (id, damage, neutralized) in &assets {
                    let card = done.state.instances.get(id);
                    let removed = card.is_none_or(|c| !done.in_play(c));
                    let dealt = (card.map_or(*damage, |c| c.normal_damage) - damage).max(0);
                    let newly = !neutralized && card.is_some_and(|c| c.neutralized);
                    if removed || dealt != 0 || newly {
                        losses.push(json!({"ref": id, "damage": dealt, "neutralized": newly, "removed": removed}));
                    }
                }
                let mut quote = Map::new();
                quote.insert("accept".to_owned(), json!(accept));
                quote.insert("acceptedSeats".to_owned(), json!(if applied { accepted.clone() } else { Vec::new() }));
                quote.insert("power".to_owned(), json!(done.opportunity_power_delta(&power)?));
                quote.insert("rating".to_owned(), json!(done.opportunity_rating_delta(&power)?));
                quote.insert("influenceCost".to_owned(), json!(cost));
                quote.insert("marksAfter".to_owned(), number(done.faction_mark_total(seat, mark)?)?);
                quote.insert("elderAfter".to_owned(), json!(done.permanent_elder(offer)));
                quote.insert("losses".to_owned(), Value::Array(losses));
                quote.insert("winners".to_owned(), json!(self.planning_winners(actor, &done)?));
                if applied && let Some(rotation) = &rotation {
                    quote.insert("rotationRef".to_owned(), json!(rotation));
                }
                quote.insert("marksBefore".to_owned(), marks_before.clone());
                quote.insert("elderBefore".to_owned(), json!(elder_before));
                Ok(Some(Value::Object(quote)))
            };
            let combine = |responses: Value, _: &[Value]| json!({
                "accept": accept, "acceptedSeats": [], "power": [], "rating": [], "winners": [],
                "influenceCost": 0, "marksBefore": marks_before, "marksAfter": marks_before,
                "elderBefore": elder_before, "elderAfter": elder_before, "losses": [],
                "responses": responses,
            });
            let Some(outcome) = self.public_play_response_walk(actor, q, &mut nodes, &mut measure, &combine)? else {
                return Ok(None);
            };
            cases.push(outcome);
        }
        if cases.is_empty() {
            return Ok(None);
        }
        Ok(Some(json!({
            "mark": mark_text(offer), "stage": if existing.is_some() { "response" } else { "play" },
            "beforeWinners": before_winners, "cases": cases,
        })))
    }
}
