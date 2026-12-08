//! The card play negation window of an event (gameplay spine, milestone 39): the offers, the
//! prompt, a declined response and the resumed play, and (milestone 41) the negations: declared
//! costs, the settlement, the Masters confirmation and the Premonition replay offer. Playing the
//! stored copy is in `event_copy.rs`.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal},
    payments::apply_influence,
    play_command::{PlayChoices, StrengthChoice},
    post_dispatch::reconcile_restricted_influence,
};
use crate::model::js;
use crate::model::{
    CardInstance, CardPlayWindow, CardPlayWindowEntry, CardPlayWindowMarkCost, CardPlayWindowKind, CardType,
    CharacterBehaviorEventNegation, CoincidenceOrPremonition, ContinuityCardPolicy,
    MarkName, PremonitionReplays, PremonitionReplaysResumeStackType, ZoneName,
    ContingencyBehaviorCardPlayNegation, EventBehavior, EventBehaviorTarget, IdGeneration, JsNumber,
    JsRecord, PendingChoice, ResponseCardPolicy, SupportOrOppose,
};
use serde::Serialize;
use serde_json::{Value, json};

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition {
        Err(EngineError::Unsupported(path))
    } else {
        Ok(())
    }
}

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn whole(value: f64) -> EngineResult<i64> {
    JsNumber(value)
        .to_safe_integer()
        .ok_or_else(|| EngineError::Unrepresentable(format!("a declared play number {value}")))
}

#[derive(Serialize)]
pub(super) struct Offer {
    id: String,
    #[serde(rename = "sourceId")]
    source_id: String,
    generation: i64,
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    payment: Option<&'static str>,
}

/// What `finishPlay` declares of an event before anyone may answer it.
pub(crate) struct Declaration<'a> {
    pub(crate) actor: &'a str,
    pub(crate) card_id: &'a str,
    pub(crate) target_id: Option<&'a str>,
    pub(crate) choices: &'a PlayChoices,
    pub(crate) influence: f64,
    pub(crate) rotations: Vec<String>,
    pub(crate) marks: f64,
}

// ts: the `args` of Engine.offerCardPlayNegation, for the `event` entry
fn declared_args(declared: &Declaration<'_>) -> Vec<Value> {
    let choices = declared.choices;
    let strength = choices.strength.as_ref().map(|strength| {
        match (strength.role, strength.side_seat.as_deref()) {
            (SupportOrOppose::Oppose, _) => json!({ "role": "oppose" }),
            (SupportOrOppose::Support, side) => json!({ "role": "support", "sideSeat": side }),
        }
    }).map(|mut value| {
        if let (Some(fields), Some(strength)) = (value.as_object_mut(), choices.strength.as_ref()) {
            if let Some(ability) = strength.ability.as_deref() {
                fields.insert("ability".to_owned(), json!(ability));
            }
            if let Some(recycle) = strength.recycle_id.as_deref() {
                fields.insert("recycleId".to_owned(), json!(recycle));
            }
        }
        value
    });
    vec![
        json!(declared.actor),
        json!(declared.card_id),
        json!(declared.target_id),
        json!(choices.signed_amount),
        json!(choices.destination_race),
        json!(choices.mark_source_id),
        json!(choices.rotation_cost_id),
        json!(choices.participant_role),
        json!(choices.variable_amount.map(JsNumber)),
        json!(choices.conversion_to),
        json!(choices.conversion_amount.map(JsNumber)),
        json!(strength),
        json!(choices.selection),
        json!(choices.selected_conflict_id),
    ]
}

impl Engine {
    // ts: Engine.offerCardPlayNegation
    /// Whether the declared event now waits for a response.
    pub(crate) fn offer_card_play_negation(
        &mut self,
        declared: Declaration<'_>,
        event: &EventBehavior,
    ) -> EngineResult<bool> {
        let (actor, card_id) = (declared.actor, declared.card_id);
        let card = self.instance(card_id)?;
        if self
            .context
            .negation_bypass
            .as_ref()
            .is_some_and(|bypass| bypass.id == card_id && bypass.generation == card.entry_generation)
        {
            return Ok(false);
        }
        if self.def(card)?.irrevocable.unwrap_or(false) || event.irrevocable.unwrap_or(false) {
            return Ok(false);
        }
        let mut targets: Vec<String> = match card.event_treatment_targets.as_ref() {
            Some(entries) => entries.iter().map(|entry| entry.id.clone()).collect(),
            None => declared
                .target_id
                .filter(|id| !id.is_empty())
                .or_else(|| {
                    card.recovery_event_choice.as_ref()
                        .filter(|choice| choice.generation == card.entry_generation
                            && choice.plan.kind == crate::model::RecoveryEventKind::Heroic)
                        .map(|choice| choice.plan.target_id.as_str())
                })
                .map(str::to_owned)
                .into_iter()
                .collect(),
        };
        let promotion = card
            .entry_promotion_choice
            .as_ref()
            .filter(|_| event.entry_promotion_event.is_some());
        if let Some(choice) = promotion
            && !targets.contains(&choice.target_id)
        {
            targets.push(choice.target_id.clone());
        }
        let args = declared_args(&declared);
        let generation = card.entry_generation;
        let mut references = JsRecord::new();
        references.insert(card_id.to_owned(), generation)?;
        for arg in &args {
            self.collect_references(arg, &mut references)?;
        }
        if let Some(choice) = promotion {
            let ids = [Some(&choice.target_id), Some(&choice.incoming_id), choice.sponsor_id.as_ref()];
            for id in ids.into_iter().flatten() {
                self.collect_references(&json!(id), &mut references)?;
            }
        }
        let faction_targets = if event.target == EventBehaviorTarget::Faction {
            self.declared_play_targets(&targets)
        } else {
            Vec::new()
        };
        let mark_is = |mark: &str| {
            let required = event.require_faction_marks.as_ref().and_then(|need| {
                serde_json::to_value(need.mark).ok().filter(|value| value == mark)
            });
            let purged = event.purge_mark_cost.and_then(|cost| {
                serde_json::to_value(cost).ok().filter(|value| value == mark)
            });
            required.is_some() || purged.is_some()
        };
        let requires_shadow = mark_is("shadow");
        let requires_elder = requires_shadow || mark_is("vorlon");
        let purged = i64::from(event.purge_mark_cost.is_some());
        let mut rotations: Vec<IdGeneration> = Vec::new();
        for id in &declared.rotations {
            if rotations.iter().any(|entry| &entry.id == id) {
                continue;
            }
            rotations.push(IdGeneration {
                id: id.clone(),
                generation: self.instance(id)?.entry_generation,
            });
        }
        let mark_cost = match (
            event.purge_mark_cost,
            declared.choices.mark_source_id.as_deref(),
        ) {
            (Some(mark), Some(id)) => Some(CardPlayWindowMarkCost {
                id: id.to_owned(),
                generation: self.instance(id)?.entry_generation,
                mark,
            }),
            _ => None,
        };
        let copied = card.copied_application.as_ref().is_some_and(|copy| copy.generation == generation);
        let frame = CardPlayWindow {
            actor: actor.to_owned(),
            source_id: card_id.to_owned(),
            generation,
            kind: CardPlayWindowKind::Event,
            entry: CardPlayWindowEntry::Event,
            args,
            targets,
            faction_targets,
            requires_shadow,
            requires_elder,
            marks: whole(declared.marks)?.max(purged),
            influence: whole(self.copied_declared_cost(actor, card_id, declared.influence)?)?,
            native_application_influence: copied.then_some(JsNumber(declared.influence)),
            copied_rotation_application: copied.then_some(true),
            rotations,
            declined: Vec::new(),
            used_names: Vec::new(),
            references,
            mark_cost,
            confirmed: None,
            costs_paid: None,
        };
        let target_ids: Vec<&str> = frame.targets.iter().map(String::as_str).collect();
        let drakh_target = event.irrevocable_while_target_drakh.unwrap_or(false)
            && target_ids.iter().try_fold(false, |found, id| {
                Ok::<bool, EngineError>(found || faction(&self.state, &self.target_seat(&[id], actor))?.drakh)
            })?;
        if drakh_target
            || event.irrevocable_if_initiator_marked.unwrap_or(false) && self.initiator_marked(&target_ids)?
        {
            return Ok(false);
        }
        if self.next_negation_responder(&frame)?.is_none() {
            return Ok(false);
        }
        self.state.card_play_window = Some(frame);
        let card = self.instance_mut(card_id)?;
        card.public_declaration_key = Some(card.secret_key.clone());
        let name = self.def(self.instance(card_id)?)?.name.clone();
        let seat = self.name(actor);
        self.log("public", &format!("{seat} declares {name}."), None)?;
        self.prompt_card_play_negation()?;
        Ok(true)
    }

    /// Whether a conflict among `ids` has an initiator with Doom or Shadow Marks
    /// (`irrevocableIfInitiatorMarked`).
    pub(super) fn initiator_marked(&self, ids: &[&str]) -> EngineResult<bool> {
        for conflict in &self.state.conflicts {
            if !ids.contains(&conflict.id.as_str()) {
                continue;
            }
            let seat = faction(&self.state, &conflict.initiator_seat)?;
            for mark in [MarkName::Doom, MarkName::Shadow] {
                if self.faction_mark_total(seat, mark)? > 0.0 {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    fn collect_references(
        &self,
        value: &Value,
        references: &mut JsRecord<i64>,
    ) -> EngineResult<()> {
        match value {
            Value::String(id) => {
                if let Some(card) = self.state.instances.get(id) {
                    references.insert(id.clone(), card.entry_generation)?;
                }
            }
            Value::Array(entries) => {
                for entry in entries {
                    self.collect_references(entry, references)?;
                }
            }
            Value::Object(entries) => {
                for entry in entries.values() {
                    self.collect_references(entry, references)?;
                }
            }
            Value::Null | Value::Bool(_) | Value::Number(_) => {}
        }
        Ok(())
    }

    // ts: Engine.declaredPlayTargets
    pub(super) fn declared_play_targets(&self, targets: &[String]) -> Vec<String> {
        let mut seats: Vec<String> = Vec::new();
        for id in targets {
            let seat = match id.strip_prefix("seat:") {
                Some(seat) => Some(seat.to_owned()),
                None => self.state.instances.get(id).map(|card| {
                    card.enhanced_faction_seat
                        .clone()
                        .unwrap_or_else(|| card.controller_seat.clone())
                }),
            };
            if let Some(seat) = seat.filter(|seat| !seat.is_empty())
                && !seats.contains(&seat)
            {
                seats.push(seat);
            }
        }
        seats
    }

    /// The first seat in turn order that has not declined and holds an offer or a face-down
    /// contingency, with its offers. Asking the declaring seat records a zero application, as the
    /// payment `roundNegationRemaining` tries on its copy does.
    fn next_negation_responder(
        &mut self,
        frame: &CardPlayWindow,
    ) -> EngineResult<Option<(String, Vec<Offer>)>> {
        for seat in self.turn_order() {
            if frame.declined.contains(&seat) {
                continue;
            }
            let offers = self.play_negation_offers(frame, &seat)?;
            let mut contingency = false;
            for card in controlled(&self.state.instances, &seat) {
                contingency |= self.in_play(card)
                    && card.face_down
                    && self.def(card)?.primary_type == CardType::Contingency;
            }
            if !offers.is_empty() || contingency {
                return Ok(Some((seat, offers)));
            }
        }
        Ok(None)
    }

    // ts: Engine.declaredRotationCost
    fn declared_rotation_cost(&self, frame: &CardPlayWindow) -> EngineResult<f64> {
        let mut cost = 0.0;
        if frame.copied_rotation_application != Some(true) {
            for rotation in &frame.rotations {
                cost += self.host_rotate_influence_cost(self.instance(&rotation.id)?)?;
            }
        }
        Ok(cost)
    }

    // ts: Engine.roundNegationRemaining
    /// With `lose`, what is left after the actor also loses two influence; -1 when it cannot.
    pub(super) fn round_negation_remaining(
        &mut self,
        frame: &CardPlayWindow,
        actor: &str,
        lose: bool,
    ) -> EngineResult<f64> {
        let mut applied = false;
        let remaining = self.round_negation_quote(frame, actor, lose, &mut applied)?;
        if applied {
            self.note_event_application(actor, 0, 0);
        }
        Ok(remaining)
    }

    /// `roundNegationRemaining` without noting the quote on the event being paid for; `applied`
    /// reports that its declared costs fit.
    pub(super) fn round_negation_quote(
        &self,
        frame: &CardPlayWindow,
        actor: &str,
        lose: bool,
        applied: &mut bool,
    ) -> EngineResult<f64> {
        let mut copy = faction(&self.state, actor)?.clone();
        copy.reaction_budget_quote = None;
        if frame.actor == actor && frame.costs_paid != Some(true) {
            let Some(source) = self.state.instances.get(&frame.source_id) else {
                return Ok(-1.0);
            };
            let restricted =
                js::min(frame.influence as f64, self.reaction_card_budget(actor, Some(source))?);
            if copy
                .continuity_application
                .as_ref()
                .and_then(|row| row.limit.map(|limit| (limit - row.applied).max(0)))
                .is_some_and(|room| frame.influence > room)
            {
                return Ok(-1.0);
            }
            if apply_influence(&mut copy, frame.influence as f64 - restricted)?.is_some() {
                return Ok(-1.0);
            }
            if let Some(application) = copy.continuity_application.as_mut() {
                application.applied += whole(restricted)?;
            }
            for rotation in &frame.rotations {
                let Some(card) = self
                    .state
                    .instances
                    .get(&rotation.id)
                    .filter(|card| card.entry_generation == rotation.generation)
                else {
                    return Ok(-1.0);
                };
                let cost = self.host_rotate_influence_cost(card)?;
                if apply_influence(&mut copy, cost)?.is_some() {
                    return Ok(-1.0);
                }
            }
            *applied = true;
        }
        if lose {
            if copy.influence_rating < 5 {
                return Ok(-1.0);
            }
            // ts: loseInfluence (stats.ts), of 2 with a floor of 3: at 5 or more it is always 2.
            copy.applied_influence -= copy.applied_influence.min(2);
            copy.influence_rating -= 2;
            reconcile_restricted_influence(&mut copy);
        }
        let heart = self
            .state
            .instances
            .get(&frame.source_id)
            .filter(|_| frame.actor == actor)
            .and_then(|declared| Some((declared, declared.entry_promotion_choice.as_deref()?)));
        if let Some((declared, heart)) = heart
            && self.behavior(declared)?.and_then(|b| b.event.as_ref()?.entry_promotion_event)
                == Some(crate::model::EventBehaviorEntryPromotionEvent::Heart)
        {
            let incoming = self.state.instances.get(&heart.incoming_id)
                .filter(|card| card.entry_generation == heart.incoming_generation);
            let target = self.state.instances.get(&heart.target_id)
                .filter(|card| card.entry_generation == heart.target_generation);
            let sponsor = heart.sponsor_id.as_ref().and_then(|id| self.state.instances.get(id))
                .filter(|card| Some(card.entry_generation) == heart.sponsor_generation);
            let (Some(incoming), Some(target), Some(sponsor)) = (incoming, target, sponsor) else {
                return Ok(-1.0);
            };
            let amount = self.entry_promotion_entry_price(actor, declared, target, incoming)?;
            let restricted = js::min(amount, self.reaction_card_budget(actor, Some(incoming))?);
            if copy
                .continuity_application
                .as_ref()
                .and_then(|row| row.limit.map(|limit| (limit - row.applied).max(0) as f64))
                .is_some_and(|room| amount > room)
            {
                return Ok(-1.0);
            }
            if apply_influence(&mut copy, amount - restricted)?.is_some() {
                return Ok(-1.0);
            }
            if let Some(application) = copy.continuity_application.as_mut() {
                application.applied += whole(restricted)?;
            }
            if apply_influence(&mut copy, self.host_rotate_influence_cost(sponsor)?)?.is_some() {
                return Ok(-1.0);
            }
        }
        // ts: Engine.roundSneakReserved
        let reserved = self
            .state
            .round_sneak
            .as_ref()
            .filter(|sneak| {
                sneak.actor == actor && sneak.event_id.as_ref() == Some(&frame.source_id)
            })
            .and_then(|sneak| sneak.support_cost)
            .unwrap_or(0);
        if apply_influence(&mut copy, reserved as f64)?.is_some() {
            return Ok(-1.0);
        }
        self.payment_spendable(&copy)
    }

    // ts: Engine.playNegationOffers, for an event
    pub(super) fn play_negation_offers(
        &mut self,
        frame: &CardPlayWindow,
        actor: &str,
    ) -> EngineResult<Vec<Offer>> {
        let remaining = self.round_negation_remaining(frame, actor, false)?;
        let after_loss = self.round_negation_remaining(frame, actor, true)?;
        let fee = self.agenda_round_fee(actor)?;
        let mut offers = Vec::new();
        for source in controlled(&self.state.instances, actor) {
            if !self.in_play(source)
                || self.host_text_blanked(source)?
                || !(self.recurring_free_reveal(source) || !source.face_down || remaining >= fee)
            {
                continue;
            }
            let behavior = self.behavior(source)?;
            let spec = behavior.as_deref();
            let mut push = |kind: &'static str| {
                offers.push(Offer {
                    id: format!("{}|{kind}", source.id),
                    source_id: source.id.clone(),
                    generation: source.entry_generation,
                    kind,
                    payment: kind.strip_prefix("sharrukin-"),
                });
            };
            let ready = !source.rotated
                && !source.neutralized
                && !(frame.costs_paid != Some(true)
                    && frame.actor == actor
                    && frame.rotations.iter().any(|entry| {
                        entry.id == source.id && entry.generation == source.entry_generation
                    }));
            if spec.and_then(|b| b.final_event_copy_kind)
                == Some(CoincidenceOrPremonition::Premonition)
                && self.premonition_matches(source, frame)?
            {
                push("premonition");
            }
            let event_window = frame.kind == CardPlayWindowKind::Event;
            if !event_window
                && self.continuity_kind(source)? == Some(ContinuityCardPolicy::Observers)
                && source.enhanced_faction_seat.as_ref().is_some_and(|seat| frame.faction_targets.contains(seat))
                && !frame.used_names.contains(&format!("observers|{}|{}", source.id, source.entry_generation))
            {
                push("observers");
            }
            match spec.and_then(|b| b.character.as_ref()?.event_negation).filter(|_| event_window) {
                Some(CharacterBehaviorEventNegation::Jadoc) if ready => push("jadoc"),
                Some(CharacterBehaviorEventNegation::Sharrukin) if ready => push("sharrukin"),
                Some(CharacterBehaviorEventNegation::Sharrukin) => {
                    if after_loss >= 0.0 {
                        push("sharrukin-lose");
                    }
                    if remaining >= frame.influence as f64 + self.declared_rotation_cost(frame)? {
                        push("sharrukin-apply");
                    }
                }
                Some(CharacterBehaviorEventNegation::Senator)
                    if frame.requires_shadow
                        && frame.faction_targets.iter().any(|seat| seat == actor) =>
                {
                    let required = self.required_purge(actor, 1.0)?;
                    let declared = frame.actor == actor
                        && frame.mark_cost.as_ref().is_some_and(|cost| {
                            cost.id == source.id && cost.mark == MarkName::Shadow
                        });
                    let held = self.simple_purgeable_total(source, MarkName::Shadow)?
                        - if declared { required } else { 0.0 };
                    if held >= required && !self.purge_mark_blocked(MarkName::Shadow)? {
                        push("senator");
                    }
                }
                _ => {}
            }
            let contingency = spec.and_then(|b| b.contingency.as_ref());
            let host = self.contingency_host_live(source);
            let used = format!("{actor}|{}", self.def(source)?.name);
            let unused = !frame.used_names.contains(&used);
            let Some(host) = host.filter(|_| source.face_down && unused) else {
                continue;
            };
            if contingency.and_then(|c| c.response_policy) == Some(ResponseCardPolicy::Protected)
                && frame.targets.len() == 1
                && frame.targets.first() == Some(&host.id)
            {
                push("protected");
            }
            if event_window
                && contingency.and_then(|c| c.continuity_policy) == Some(ContinuityCardPolicy::Zog)
                && self.omen_zog_ready(faction(&self.state, actor)?)?
                && remaining >= self.agenda_round_fee(actor)?
                && self.omen_zog_event_required(&frame.source_id)?
            {
                push("zog");
            }
            let ambassador = faction(&self.state, actor)?.ambassador_instance_id.as_deref()
                == Some(host.id.as_str());
            match contingency.and_then(|c| c.card_play_negation) {
                Some(ContingencyBehaviorCardPlayNegation::Masters)
                    if ambassador && event_window && frame.requires_elder => push("masters"),
                Some(ContingencyBehaviorCardPlayNegation::Rumors)
                    if ambassador && !event_window && frame.faction_targets.iter().any(|seat| seat == actor) =>
                {
                    push("rumors");
                }
                _ => {}
            }
        }
        Ok(offers)
    }

    // ts: Engine.premonitionMatches
    fn premonition_matches(
        &self,
        source: &CardInstance,
        frame: &CardPlayWindow,
    ) -> EngineResult<bool> {
        if frame.actor == source.controller_seat {
            return Ok(false);
        }
        let (Some(stored), Some(event)) = (
            self.premonition_stored_event(source),
            self.state.instances.get(&frame.source_id),
        ) else {
            return Ok(false);
        };
        let key = |definition_id: &str| {
            self.content
                .definition(definition_id)
                .map(|definition| definition.identity_key.as_str())
                .ok_or_else(|| EngineError::Rejected(format!("Missing definition {definition_id}.")))
        };
        Ok(key(&stored.definition_id)? == key(&event.definition_id)?)
    }

    // ts: Engine.promptCardPlayNegation
    fn prompt_card_play_negation(&mut self) -> EngineResult<()> {
        let Some(frame) = self.state.card_play_window.clone() else {
            return Ok(());
        };
        let Some((actor, offers)) = self.next_negation_responder(&frame)? else {
            return self.resume_declared_play();
        };
        let name = self.def(self.instance(&frame.source_id)?)?.name.clone();
        let mut options = vec![json!({ "id": "decline", "label": "Allow the declared card" })];
        for offer in &offers {
            let source = self.def(self.instance(&offer.source_id)?)?.name.clone();
            let label = if matches!(offer.kind, "masters" | "rumors" | "zog") {
                format!("Reveal {source}")
            } else {
                let cost = match (offer.payment, offer.kind) {
                    (Some("lose"), _) => "lose 2 influence and discard".to_owned(),
                    (Some("apply"), _) => format!(
                        "apply {} influence and discard",
                        frame.influence + whole(self.declared_rotation_cost(&frame)?)?
                    ),
                    (_, "senator") => "purge one Shadow Mark".to_owned(),
                    _ => "discard".to_owned(),
                };
                format!("{source}: {cost} to negate")
            };
            options.push(json!({ "id": offer.id, "label": label }));
        }
        let resume = json!({
            "flow": "card-play-negation",
            "stage": "select",
            "offers": offers,
        });
        let Value::Object(resume) = resume else {
            return Err(EngineError::Invariant("a resume record"));
        };
        let public = format!("{} may respond to the declared card.", self.name(&actor));
        let partial = json!({
            "questionSourceId": frame.source_id,
            "chooserSeat": actor,
            "kind": "list",
            "optional": true,
            "visibility": "chooser",
            "prompt": format!("Respond to {name}, or decline."),
            "publicPrompt": public,
            "options": options,
            "min": 1,
            "max": 1,
        });
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishCardPlayNegation
    pub(crate) fn finish_card_play_negation(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let Some(frame) = self.state.card_play_window.clone() else {
            return rejected("That declared play is no longer pending.");
        };
        let zone = self.state.instances.get(&frame.source_id).map(|card| card.zone);
        if !matches!(zone, Some(ZoneName::Hand | ZoneName::Submitted)) {
            return rejected("That declared card left its pending zone.");
        }
        for (id, generation) in frame.references.iter() {
            if self
                .state
                .instances
                .get(id)
                .is_none_or(|card| *generation != card.entry_generation)
            {
                return rejected("A declared play entry changed.");
            }
        }
        if pending.resume.get("stage").and_then(Value::as_str) == Some("confirm") {
            return self.finish_negation_confirmation(actor, &frame, option);
        }
        if option == "decline" {
            if let Some(frame) = self.state.card_play_window.as_mut() {
                frame.declined.push(actor.to_owned());
            }
            return self.prompt_card_play_negation();
        }
        let quoted = pending
            .resume
            .get("offers")
            .and_then(Value::as_array)
            .and_then(|offers| {
                offers
                    .iter()
                    .find(|offer| offer.get("id").and_then(Value::as_str) == Some(option))
            })
            .and_then(|offer| offer.get("generation").and_then(Value::as_i64));
        let offer = self
            .play_negation_offers(&frame, actor)?
            .into_iter()
            .find(|offer| offer.id == option)
            .filter(|offer| quoted == Some(offer.generation));
        let Some(offer) = offer else {
            return rejected("That negation source changed.");
        };
        let source = offer.source_id.as_str();
        match offer.kind {
            "premonition" => self.negate_with_premonition(actor, source),
            "observers" => {
                let order = self.turn_order();
                self.continuity_observer_pay(source, &order, 0)
            }
            "rumors" => {
                self.reveal_negation_source(actor, source)?;
                let name = self.def(self.instance(source)?)?.name.clone();
                let summary = format!("{} reveals {name}.", self.name(actor));
                self.log("public", &summary, None)?;
                let declared = self.def(self.instance(&frame.source_id)?)?.name.clone();
                let turn = JsNumber(self.state.turn as f64);
                self.state.aftermath_negation_bans.get_or_insert_default().push(crate::model::AftermathNegationBans {
                    name: declared, seat: actor.to_owned(), turn,
                });
                self.remove_instance(source, ZoneName::Discard)?;
                self.commit_declared_costs()?;
                self.settle_negated_play()
            }
            "zog" => {
                let used = format!("{actor}|{}", self.def(self.instance(source)?)?.name);
                if let Some(window) = self.state.card_play_window.as_mut() {
                    window.used_names.push(used);
                }
                self.reveal_zog(source, vec![json!(frame.source_id), json!(frame.generation)])?;
                self.commit_declared_costs()?;
                self.settle_negated_play()
            }
            "protected" => {
                self.reveal_negation_source(actor, source)?;
                self.remove_instance(source, ZoneName::Discard)?;
                self.commit_declared_costs()?;
                self.settle_negated_play()
            }
            "masters" => {
                self.reveal_negation_source(actor, source)?;
                let name = self.def(self.instance(source)?)?.name.clone();
                let summary = format!("{} reveals {name}.", self.name(actor));
                self.log("public", &summary, None)?;
                let generation = self.instance(source)?.entry_generation;
                let frame = self
                    .state
                    .card_play_window
                    .as_mut()
                    .ok_or(EngineError::Invariant("no declared play"))?;
                frame.confirmed = Some(IdGeneration {
                    id: source.to_owned(),
                    generation,
                });
                let needed = frame.marks + 2;
                let mut options = vec![json!({ "id": "decline", "label": "Do not negate" })];
                if self.conspiracy_marks(actor)? >= needed as f64 {
                    options.push(json!({
                        "id": "negate",
                        "label": format!(
                            "Negate the event ({needed} Conspiracy Marks required)"
                        ),
                    }));
                }
                let public = format!("{} may negate the event.", self.name(actor));
                let partial = json!({
                    "questionSourceId": source,
                    "chooserSeat": actor,
                    "kind": "list",
                    "optional": true,
                    "visibility": "public",
                    "prompt": "Negate the declared event?",
                    "publicPrompt": public,
                    "options": options,
                    "min": 1,
                    "max": 1,
                });
                let mut resume = serde_json::Map::new();
                resume.insert("flow".to_owned(), Value::from("card-play-negation"));
                resume.insert("stage".to_owned(), Value::from("confirm"));
                let choice = self.choice(partial, resume)?;
                self.prompt(choice);
                Ok(())
            }
            kind @ ("jadoc" | "sharrukin" | "sharrukin-lose" | "sharrukin-apply" | "senator") => {
                self.commit_declared_costs()?;
                match offer.payment {
                    Some("lose") => {
                        if faction(&self.state, actor)?.influence_rating < 5 {
                            return rejected("Cannot lose two influence below the floor.");
                        }
                        self.lose_rating(actor, 2.0, 3.0)?;
                    }
                    Some("apply") => {
                        let amount = frame.influence as f64 + self.declared_rotation_cost(&frame)?;
                        if let Some(error) = self.pay_influence(actor, amount)? {
                            return Err(EngineError::Rejected(error));
                        }
                    }
                    _ => {}
                }
                if kind == "jadoc" {
                    // ts: Engine.entryPromotionJaDocNegation
                    let event = self.instance(&frame.source_id)?;
                    guard(
                        event.entry_promotion_choice.is_some(),
                        "entryPromotionJaDocNegation",
                    )?;
                }
                if kind == "senator" {
                    let blocked = self.purge_mark_blocked(MarkName::Shadow)?;
                    let held = self.simple_purgeable_total(self.instance(source)?, MarkName::Shadow)?;
                    if blocked || held < self.required_purge(actor, 1.0)? {
                        return rejected("The Shadow Mark cannot be purged.");
                    }
                    self.pay_purge_cost(actor, source, MarkName::Shadow, &[source.to_owned()], Some(source))?;
                } else {
                    self.remove_instance(source, ZoneName::Discard)?;
                }
                self.settle_negated_play()
            }
            _ => Err(EngineError::Unsupported(
                "finishCardPlayNegation: another offer",
            )),
        }
    }

    // ts: Engine.omenZogEventRequired
    fn omen_zog_event_required(&self, source_id: &str) -> EngineResult<bool> {
        let definition = self.content.definition(&self.instance(source_id)?.definition_id);
        Ok(self.definition_played_mark(definition, MarkName::Shadow)?
            || self.definition_played_mark(definition, MarkName::Vorlon)?)
    }

    fn conspiracy_marks(&self, actor: &str) -> EngineResult<f64> {
        self.faction_mark_total(faction(&self.state, actor)?, MarkName::Conspiracy)
    }

    /// The reveal a face-down negation source makes before it answers.
    fn reveal_negation_source(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        let controller = self.instance(source)?.controller_seat.clone();
        self.agenda_round_reveal(source, &controller)?;
        self.instance_mut(source)?.face_down = false;
        let used = format!("{actor}|{}", self.def(self.instance(source)?)?.name);
        if let Some(frame) = self.state.card_play_window.as_mut() {
            frame.used_names.push(used);
        }
        Ok(())
    }

    // ts: the `confirm` stage of Engine.finishCardPlayNegation
    fn finish_negation_confirmation(
        &mut self,
        actor: &str,
        frame: &CardPlayWindow,
        option: &str,
    ) -> EngineResult<()> {
        let confirmed = frame
            .confirmed
            .as_ref()
            .ok_or(EngineError::Invariant("a confirmation without its source"))?;
        let ambassador = faction(&self.state, actor)?.ambassador_instance_id.clone();
        let valid = match self.state.instances.get(&confirmed.id) {
            Some(source) => {
                source.entry_generation == confirmed.generation
                    && source.controller_seat == actor
                    && self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && self.contingency_host_live(source).map(|host| host.id.as_str())
                        == ambassador.as_deref()
            }
            None => false,
        };
        if !valid {
            return rejected("That revealed contingency changed.");
        }
        let enough = self.conspiracy_marks(actor)? >= (frame.marks + 2) as f64;
        if option == "negate" && !enough {
            return rejected("Not enough Conspiracy Marks.");
        }
        if !matches!(option, "negate" | "decline") {
            return rejected("Choose whether to negate.");
        }
        self.remove_instance(&confirmed.id, ZoneName::Discard)?;
        let controller = self.instance(&confirmed.id)?.controller_seat.clone();
        self.agenda_round_reveal(&confirmed.id, &controller)?;
        self.instance_mut(&confirmed.id)?.face_down = false;
        if let Some(frame) = self.state.card_play_window.as_mut() {
            frame.confirmed = None;
        }
        if option == "negate" {
            self.commit_declared_costs()?;
            self.settle_negated_play()
        } else {
            self.prompt_card_play_negation()
        }
    }

    /// What the declaring player still owes for the play, which an Observers payment may not touch.
    fn observer_reserve(&self, frame: &CardPlayWindow, seat: &str) -> EngineResult<f64> {
        if frame.actor != seat || frame.costs_paid == Some(true) {
            return Ok(0.0);
        }
        Ok(frame.influence as f64 + self.declared_rotation_cost(frame)?)
    }

    // ts: Engine.continuityObserverPay
    fn continuity_observer_pay(&mut self, source_id: &str, order: &[String], index: usize) -> EngineResult<()> {
        let Some(frame) = self.state.card_play_window.clone() else {
            return rejected("That aftermath window ended.");
        };
        for (n, seat) in order.iter().enumerate().skip(index) {
            let reserve = self.observer_reserve(&frame, seat)?;
            if self.payment_spendable(faction(&self.state, seat)?)? < 5.0 + reserve {
                continue;
            }
            let options = vec![
                json!({"id": "decline", "label": "Do not override Observers"}),
                json!({"id": "pay", "label": "Apply 5 influence to ignore Observers for this aftermath"}),
            ];
            let data = literal(json!({"order": order, "index": n}))?;
            return self.continuity_prompt_with(seat, source_id, "observer-pay", options, data, false);
        }
        self.commit_declared_costs()?;
        self.settle_negated_play()
    }

    // ts: Engine.finishContinuityCard, observer-pay
    pub(super) fn answer_observer_pay(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default();
        let generation = self.state.instances.get(source_id).map(|source| source.entry_generation);
        if generation.is_none()
            || resume.get("generation").and_then(Value::as_i64) != generation
            || resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
        {
            return rejected("That effect entry expired.");
        }
        let order: Vec<String> = literal(resume.get("order").cloned().unwrap_or_default())?;
        let index = resume.get("index").and_then(Value::as_u64).and_then(|index| usize::try_from(index).ok())
            .ok_or(EngineError::Invariant("observer-pay: an index"))?;
        let Some(frame) = self.state.card_play_window.clone()
            .filter(|_| order.get(index).is_some_and(|seat| seat == actor))
        else {
            return rejected("That aftermath payment changed.");
        };
        match option {
            "pay" => {
                let amount = 5.0 + self.observer_reserve(&frame, actor)?;
                if self.payment_spendable(faction(&self.state, actor)?)? < amount {
                    return rejected("The aftermath and override costs are unaffordable.");
                }
                if let Some(error) = self.pay_influence(actor, 5.0)? {
                    return Err(EngineError::Rejected(error));
                }
                if let (Some(frame), Some(generation)) = (self.state.card_play_window.as_mut(), generation) {
                    frame.used_names.push(format!("observers|{source_id}|{generation}"));
                }
                self.prompt_card_play_negation()
            }
            "decline" => self.continuity_observer_pay(source_id, &order, index + 1),
            _ => rejected("Choose payment or decline."),
        }
    }

    // ts: Engine.commitDeclaredCosts and Engine.commitDeclaredCostsNative, for an event
    fn commit_declared_costs(&mut self) -> EngineResult<()> {
        let frame = self
            .state
            .card_play_window
            .clone()
            .ok_or(EngineError::Invariant("no declared play"))?;
        if frame.kind == CardPlayWindowKind::Aftermath {
            return self.commit_declared_costs_native(&frame);
        }
        let target = frame.targets.first().map(String::as_str);
        self.with_event_payment_source(&frame.actor, &frame.source_id, target, |engine| {
            engine.commit_declared_costs_native(&frame)
        })
    }

    fn commit_declared_costs_native(&mut self, frame: &CardPlayWindow) -> EngineResult<()> {
        if frame.costs_paid == Some(true) {
            return Ok(());
        }
        if frame.kind == CardPlayWindowKind::Aftermath
            && self.continuity_kind(self.instance(&frame.source_id)?)? == Some(ContinuityCardPolicy::Stops)
            && !self.state.continuity_stops_played.iter().flatten().any(|seat| *seat == frame.actor)
        {
            self.state.continuity_stops_played.get_or_insert_default().push(frame.actor.clone());
        }
        let behavior = self.behavior(self.instance(&frame.source_id)?)?;
        let event = behavior.as_ref().and_then(|b| b.event.as_ref());
        if event.is_some_and(|event| event.entry_economy == Some(crate::model::EventBehaviorEntryEconomy::Business)) {
            self.pay_business_discards(&frame.actor, &frame.source_id)?;
        }
        let amount = frame
            .native_application_influence
            .map_or(frame.influence as f64, |amount| amount.0);
        if let Some(error) = self.reaction_card_payment(&frame.actor, &frame.source_id, amount)? {
            return Err(EngineError::Rejected(error));
        }
        for rotation in &frame.rotations {
            let card = self.state.instances.get(&rotation.id);
            if card.is_none_or(|card| card.entry_generation != rotation.generation) {
                return rejected("A declared cost entry changed.");
            }
            if event.is_some_and(|event| event.monitored_deal.is_some()) {
                self.rotate_monitored_cost(&frame.actor, &frame.source_id, &rotation.id)?;
            } else {
                self.rotate_for_cost(&rotation.id, &frame.actor)?;
            }
        }
        if let Some(cost) = frame.mark_cost.as_ref() {
            let current = self.state.instances.get(&cost.id).is_some_and(|source| source.entry_generation == cost.generation)
                && self.mark_cost_sources(&frame.actor, cost.mark)?.contains(&cost.id);
            if !current {
                return rejected("That declared mark payment changed.");
            }
            let event = event.ok_or(EngineError::Invariant("a declared mark payment without its event"))?;
            let holders: Vec<String> =
                self.event_mark_cost_sources(&frame.actor, event)?.iter().map(|card| card.id.clone()).collect();
            self.pay_purge_cost(&frame.actor, &frame.source_id, cost.mark, &holders, Some(&cost.id))?;
        }
        self.combat_search_commit_costs(&frame.source_id)?;
        if let Some(frame) = self.state.card_play_window.as_mut() {
            frame.costs_paid = Some(true);
        }
        Ok(())
    }

    // ts: Engine.settleNegatedPlay, for an event
    fn settle_negated_play(&mut self) -> EngineResult<()> {
        let frame = self
            .state
            .card_play_window
            .clone()
            .ok_or(EngineError::Invariant("no declared play"))?;
        let id = frame.source_id.as_str();
        self.instance_mut(id)?.directed_event_plan = None;
        if self.state.monitored_opening.as_ref().is_some_and(|opening| opening.source_id == id) {
            self.state.monitored_opening = None;
        }
        if frame.kind == CardPlayWindowKind::Aftermath
            && self.def(self.instance(id)?)?.identity_class == crate::model::IdentityClass::Unique
        {
            self.consume_unique(id)?;
        }
        let source = self.instance_mut(id)?;
        source.directed_event_plan = None;
        source.entry_promotion_choice = None;
        source.combat_search_plan = None;
        source.response_selection = None;
        source.assembly_choice = None;
        source.chrysalis_choice = None;
        source.entry_event_choice = None;
        source.event_treatment_targets = None;
        source.political_event_choice = None;
        source.event_conflict_order = None;
        source.racial_event_choice = None;
        source.inspection_rotation_costs = None;
        source.casualty_selection = None;
        source.aftermath_development = None;
        if self
            .state
            .monitored_opening
            .as_ref()
            .is_some_and(|opening| opening.source_id == id)
        {
            self.state.monitored_opening = None;
        }
        self.move_zone(id, ZoneName::Discard)?;
        self.instance_mut(id)?.face_down = false;
        let name = self.def(self.instance(id)?)?.name.clone();
        self.log("public", &format!("{name} is negated."), None)?;
        self.state.card_play_window = None;
        if frame.kind == CardPlayWindowKind::Aftermath {
            self.state.aftermath_marks = Vec::new();
            return self.advance_aftermath_round();
        }
        if self.state.round_sneak.as_ref().is_some_and(|sneak| sneak.event_id.as_deref() == Some(id)) {
            return self.continue_round_sneak();
        }
        if self
            .state
            .discard_event_play
            .as_ref()
            .is_some_and(|play| play.event_id == id)
        {
            self.state.discard_event_play = None;
        }
        self.note_chance(&frame.actor, true)?;
        self.defer(&frame.actor, true, PremonitionReplaysResumeStackType::AfterAction)?;
        Ok(())
    }

    // ts: Engine.negateWithPremonition
    fn negate_with_premonition(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let frame = self
            .state
            .card_play_window
            .clone()
            .ok_or(EngineError::Invariant("no declared play"))?;
        let source = self.instance(source_id)?;
        let stored = self.premonition_stored_event(source).map(|card| card.id.clone());
        let Some(stored) = stored else {
            return rejected("The stored event no longer matches.");
        };
        if !self.premonition_matches(source, &frame)? {
            return rejected("The stored event no longer matches.");
        }
        self.commit_declared_costs()?;
        let original = self.instance(&frame.source_id)?;
        let amount = original
            .event_application_actual
            .as_ref()
            .map_or(frame.influence, |actual| actual.amount);
        let mut context = match original.event_application_draft.as_ref() {
            Some(draft) => serde_json::to_value(draft).map_err(|error| {
                EngineError::Unrepresentable(format!("an application context: {error}"))
            })?,
            None => json!({}),
        };
        let fields = context
            .as_object_mut()
            .ok_or(EngineError::Invariant("an application context"))?;
        fields.insert("amount".to_owned(), json!(amount));
        if frame.entry == CardPlayWindowEntry::Event
            && let Some(variable) = frame.args.get(8).filter(|value| value.is_number())
        {
            fields.insert("variableAmount".to_owned(), variable.clone());
        }
        let card = self.instance_mut(&stored)?;
        card.attached_to = None;
        card.premonition_stored = None;
        card.converted_card_type = None;
        card.converted_subtypes = None;
        self.move_zone(&stored, ZoneName::Submitted)?;
        self.instance_mut(&stored)?.face_down = true;
        self.remove_instance(source_id, ZoneName::Discard)?;
        self.settle_negated_play()?;
        let generation = self.instance(&stored)?.entry_generation;
        let mut saved = json!({
            "actor": actor,
            "eventId": stored,
            "generation": generation,
            "sequence": self.state.sequence,
            "pending": self.state.pending,
            "resumeStack": self.state.resume_stack,
            "phase": self.state.phase,
            "substep": self.state.substep,
            "cursor": self.state.cursor,
            "activeSeat": self.state.active_seat,
        });
        if let Some(seat) = &self.state.action_opportunity_seat
            && let Some(fields) = saved.as_object_mut()
        {
            fields.insert("actionOpportunitySeat".to_owned(), json!(seat));
        }
        let mut options = vec![json!({ "id": "discard", "label": "Discard the stored event" })];
        if self.premonition_replay_legal(actor, &stored, amount, &context)? {
            options.push(json!({ "id": "play", "label": "Play it with new legal choices" }));
        }
        let public = format!("{} may play the stored event.", self.name(actor));
        let partial = json!({
            "questionSourceId": source_id,
            "chooserSeat": actor,
            "kind": "list",
            "optional": true,
            "visibility": "chooser",
            "prompt": "Play your stored copy using the original application?",
            "publicPrompt": public,
            "options": options,
            "min": 1,
            "max": 1,
        });
        let resume = json!({
            "flow": "final-premonition-replay",
            "sourceId": source_id,
            "eventId": stored,
            "eventGeneration": generation,
            "amount": amount,
            "context": context,
            "saved": saved,
        });
        let Value::Object(resume) = resume else {
            return Err(EngineError::Invariant("a resume record"));
        };
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.premonitionReplayLegal
    /// Asked of a copy of the match.
    fn premonition_replay_legal(
        &self,
        actor: &str,
        card_id: &str,
        amount: i64,
        context: &Value,
    ) -> EngineResult<bool> {
        let mut trial = self.copy_trial();
        let legal = (|| {
            trial.move_zone(card_id, ZoneName::Hand)?;
            let card = trial.instance_mut(card_id)?;
            card.controller_seat = actor.to_owned();
            let generation = card.entry_generation;
            trial.state.private_zone_custody.get_or_insert_default().insert(
                card_id.to_owned(),
                literal(json!({ "generation": generation, "seatId": actor }))?,
            )?;
            trial.instance_mut(card_id)?.copied_application = Some(literal(json!({
                "generation": generation,
                "actor": actor,
                "kind": "premonition",
                "amount": amount,
                "remaining": amount,
                "context": context,
            }))?);
            trial.with_event_payment_source(actor, card_id, None, |engine| {
                engine.event_action_legal(actor, engine.instance(card_id)?)
            })
        })();
        match legal {
            Err(EngineError::Rejected(_)) => Ok(false),
            other => other,
        }
    }

    // ts: the `final-premonition-replay` answer of Engine.finishFinalEventChoice
    pub(crate) fn finish_premonition_replay(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let id = resume.get("eventId").and_then(Value::as_str).unwrap_or_default();
        let generation = resume.get("eventGeneration").and_then(Value::as_i64);
        let current = self.state.instances.get(id).is_some_and(|card| {
            Some(card.entry_generation) == generation && card.zone == ZoneName::Submitted
        });
        if !current {
            return rejected("The stored event entry changed.");
        }
        if option == "play" {
            return self.play_premonition_copy(actor, pending, id);
        }
        if option != "discard" {
            return rejected("Choose whether to play the stored copy.");
        }
        let saved = resume
            .get("saved")
            .cloned()
            .ok_or(EngineError::Invariant("a replay without its saved frame"))?;
        let saved: PremonitionReplays = literal(saved)?;
        self.move_zone(id, ZoneName::Discard)?;
        self.instance_mut(id)?.face_down = false;
        self.state.pending = saved.pending;
        self.state.resume_stack = saved.resume_stack;
        self.state.phase = saved.phase;
        self.state.substep = saved.substep;
        self.state.cursor = saved.cursor;
        self.state.active_seat = saved.active_seat;
        self.state.action_opportunity_seat = saved.action_opportunity_seat;
        Ok(())
    }

    // ts: Engine.premonitionStoredEvent
    fn premonition_stored_event(&self, source: &CardInstance) -> Option<&CardInstance> {
        self.state.instances.values().find(|card| {
            card.premonition_stored.as_ref().is_some_and(|stored| {
                stored.generation == card.entry_generation
                    && stored.source_id == source.id
                    && stored.source_generation == source.entry_generation
            }) && card.attached_to.as_deref() == Some(source.id.as_str())
                && card.face_down
                && self.in_play(card)
        })
    }

    // ts: Engine.resumeDeclaredPlay
    fn resume_declared_play(&mut self) -> EngineResult<()> {
        let Some(frame) = self.state.card_play_window.take() else {
            return Err(EngineError::Invariant("no declared play"));
        };
        let source = self.state.instances.get(&frame.source_id);
        if source.is_none_or(|card| card.entry_generation != frame.generation) {
            return rejected("That declared source changed.");
        }
        if frame.entry == CardPlayWindowEntry::Aftermath {
            return self.resume_declared_aftermath(&frame);
        }
        if frame.entry == CardPlayWindowEntry::ArmsRace {
            let option = frame.args.get(2).ok_or(EngineError::Invariant("a declared Arms Race without its option"))?;
            let option = super::events::ArmsRaceOption {
                id: option.get("id").and_then(Value::as_str).unwrap_or_default().to_owned(),
                race: option.get("race").and_then(Value::as_str).unwrap_or_default().to_owned(),
                political: option.get("political").and_then(Value::as_str).unwrap_or_default().to_owned(),
                fleet_id: option.get("fleetId").and_then(Value::as_str).unwrap_or_default().to_owned(),
                generation: option.get("generation").and_then(Value::as_i64).unwrap_or_default(),
                cost: option.get("cost").and_then(Value::as_f64).unwrap_or_default(),
            };
            let previous = self.context.negation_bypass.replace(IdGeneration {
                id: frame.source_id.clone(),
                generation: frame.generation,
            });
            let result = self.commit_arms_race(&frame.actor, &frame.source_id, &option);
            self.context.negation_bypass = previous;
            return result;
        }
        if frame.entry != CardPlayWindowEntry::Event {
            let previous = self.context.negation_bypass.replace(IdGeneration {
                id: frame.source_id.clone(),
                generation: frame.generation,
            });
            let result = self.resume_declared_sponsor_entry(&frame);
            self.context.negation_bypass = previous;
            return result;
        }
        let text = |index: usize| frame.args.get(index).and_then(Value::as_str);
        let strength = frame.args.get(11).filter(|value| !value.is_null()).map(|value| {
            StrengthChoice {
                role: if value.get("role").and_then(Value::as_str) == Some("oppose") {
                    SupportOrOppose::Oppose
                } else {
                    SupportOrOppose::Support
                },
                side_seat: value
                    .get("sideSeat")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                ability: value.get("ability").and_then(Value::as_str).map(str::to_owned),
                recycle_id: value.get("recycleId").and_then(Value::as_str).map(str::to_owned),
            }
        });
        let choices = PlayChoices {
            mark_source_id: text(5).map(str::to_owned),
            rotation_cost_id: text(6).map(str::to_owned),
            variable_amount: frame.args.get(8).and_then(Value::as_f64),
            strength,
            selected_conflict_id: text(13).map(str::to_owned),
            selection: frame.args.get(12).filter(|value| !value.is_null()).cloned(),
            signed_amount: frame.args.get(3).and_then(Value::as_i64),
            destination_race: text(4).map(str::to_owned),
            participant_role: match text(7) {
                Some("support") => Some(SupportOrOppose::Support),
                Some("oppose") => Some(SupportOrOppose::Oppose),
                _ => None,
            },
            conversion_to: frame.args.get(9).filter(|value| !value.is_null()).map(|value| literal(value.clone())).transpose()?,
            conversion_amount: frame.args.get(10).and_then(Value::as_f64),
        };
        let (Some(actor), Some(card_id)) = (text(0), text(1)) else {
            return Err(EngineError::Invariant("a declared play without its card"));
        };
        let previous = self.context.negation_bypass.replace(IdGeneration {
            id: frame.source_id.clone(),
            generation: frame.generation,
        });
        let result = self.finish_play_with(actor, card_id, text(2), &choices);
        self.context.negation_bypass = previous;
        result
    }

    // ts: Engine.offerCardPlayNegation, for the `arms-race`, `chaos`, `hindsight` and `sponsor-target` entries
    /// Whether the declared event now waits for a response. These have no targets, so neither
    /// conditional irrevocability applies.
    pub(crate) fn offer_entry_negation(
        &mut self,
        actor: &str,
        card_id: &str,
        entry: CardPlayWindowEntry,
        args: Vec<Value>,
        influence: f64,
        rotation_ids: &[String],
    ) -> EngineResult<bool> {
        let card = self.instance(card_id)?;
        let generation = card.entry_generation;
        if self.context.negation_bypass.as_ref()
            .is_some_and(|bypass| bypass.id == card_id && bypass.generation == generation)
        {
            return Ok(false);
        }
        let behavior = self.behavior(card)?;
        let event = behavior.as_ref().and_then(|b| b.event.as_ref());
        if self.def(card)?.irrevocable.unwrap_or(false) || event.is_some_and(|e| e.irrevocable.unwrap_or(false)) {
            return Ok(false);
        }
        let mut references = JsRecord::new();
        references.insert(card_id.to_owned(), generation)?;
        for arg in &args {
            self.collect_references(arg, &mut references)?;
        }
        let mut promotion_targets = Vec::new();
        if let Some(choice) = card.entry_promotion_choice.as_ref().filter(|_| event.is_some_and(|e| e.entry_promotion_event.is_some())) {
            promotion_targets.push(choice.target_id.clone());
            self.collect_references(&serde_json::to_value(choice).map_err(|error| {
                EngineError::Unrepresentable(format!("an entry promotion choice: {error}"))
            })?, &mut references)?;
        }
        let mark_is = |mark: MarkName| {
            event.is_some_and(|e| e.require_faction_marks.as_ref().is_some_and(|need| need.mark == mark)
                || e.purge_mark_cost == Some(mark))
        };
        let requires_shadow = mark_is(MarkName::Shadow);
        let requires_elder = requires_shadow || mark_is(MarkName::Vorlon);
        let marks = i64::from(event.is_some_and(|e| e.purge_mark_cost.is_some()));
        let faction_targets = if event.is_some_and(|e| e.target == EventBehaviorTarget::Faction) {
            self.declared_play_targets(&promotion_targets)
        } else {
            Vec::new()
        };
        let copied = card.copied_application.as_ref().is_some_and(|copy| copy.generation == generation);
        let frame = CardPlayWindow {
            actor: actor.to_owned(),
            source_id: card_id.to_owned(),
            generation,
            kind: CardPlayWindowKind::Event,
            entry,
            args,
            targets: promotion_targets,
            faction_targets,
            requires_shadow,
            requires_elder,
            marks,
            influence: whole(self.copied_declared_cost(actor, card_id, influence)?)?,
            native_application_influence: copied.then_some(JsNumber(influence)),
            copied_rotation_application: copied.then_some(true),
            rotations: rotation_ids.iter().map(|id| Ok(IdGeneration {
                id: id.clone(),
                generation: self.instance(id)?.entry_generation,
            })).collect::<EngineResult<_>>()?,
            declined: Vec::new(),
            used_names: Vec::new(),
            references,
            mark_cost: None,
            confirmed: None,
            costs_paid: None,
        };
        if self.next_negation_responder(&frame)?.is_none() {
            return Ok(false);
        }
        self.state.card_play_window = Some(frame);
        let card = self.instance_mut(card_id)?;
        card.public_declaration_key = Some(card.secret_key.clone());
        let name = self.def(self.instance(card_id)?)?.name.clone();
        let seat = self.name(actor);
        self.log("public", &format!("{seat} declares {name}."), None)?;
        self.prompt_card_play_negation()?;
        Ok(true)
    }

    /// The `chaos`, `hindsight` and `sponsor-target` branches of TS resumeDeclaredPlay.
    fn resume_declared_sponsor_entry(&mut self, frame: &CardPlayWindow) -> EngineResult<()> {
        let (actor, source) = (frame.actor.as_str(), frame.source_id.as_str());
        let text = |index: usize| frame.args.get(index).and_then(Value::as_str).unwrap_or_default().to_owned();
        match frame.entry {
            CardPlayWindowEntry::Chaos => {
                let spent = frame.args.get(2).cloned().unwrap_or(Value::Null);
                let spent: Vec<crate::model::IdGenerationAmount> = serde_json::from_value(spent)
                    .map_err(|_| EngineError::Invariant("a declared Chaos without its tokens"))?;
                let draw = frame.args.get(3).and_then(Value::as_bool).unwrap_or(false);
                self.commit_chaos(actor, source, spent, draw)
            }
            CardPlayWindowEntry::Hindsight => self.commit_hindsight(actor, source),
            CardPlayWindowEntry::SponsorTarget => {
                let (character, action) = (text(2), text(3));
                let mode = if text(4) == "seductive" {
                    crate::model::CardInstanceSponsorActionMode::Seductive
                } else {
                    crate::model::CardInstanceSponsorActionMode::AffirmAlliance
                };
                let target = self.sponsor_action_targets(actor, mode, Some(self.instance(source)?))?
                    .into_iter()
                    .find(|target| target.id == character && super::sponsor_events::action_name(target.action) == action)
                    .ok_or_else(|| EngineError::Rejected("That sponsorship target changed.".to_owned()))?;
                self.resume_sponsor_target(actor, source, &target, mode)
            }
            CardPlayWindowEntry::Event | CardPlayWindowEntry::Aftermath | CardPlayWindowEntry::ArmsRace => {
                Err(EngineError::Invariant("a declared play resumed through the wrong entry"))
            }
        }
    }

    // ts: Engine.offerCardPlayNegation, for an aftermath
    /// Whether the declared aftermath now waits for a response.
    pub(crate) fn offer_aftermath_negation(
        &mut self,
        actor: &str,
        card_id: &str,
        args: Vec<Value>,
        targets: &[String],
        influence: f64,
        rotation_ids: &[String],
    ) -> EngineResult<bool> {
        let card = self.instance(card_id)?;
        let generation = card.entry_generation;
        if self.context.negation_bypass.as_ref()
            .is_some_and(|bypass| bypass.id == card_id && bypass.generation == generation)
        {
            return Ok(false);
        }
        if self.def(card)?.irrevocable.unwrap_or(false) || self.reader().card_irrevocable(card)? {
            return Ok(false);
        }
        let mut references = JsRecord::new();
        references.insert(card_id.to_owned(), generation)?;
        for arg in &args {
            self.collect_references(arg, &mut references)?;
        }
        let faction_targets = if targets.is_empty() {
            vec![actor.to_owned()]
        } else {
            self.declared_play_targets(targets)
        };
        let mut rotations: Vec<IdGeneration> = Vec::new();
        for id in rotation_ids {
            if !rotations.iter().any(|entry| &entry.id == id) {
                rotations.push(IdGeneration { id: id.clone(), generation: self.instance(id)?.entry_generation });
            }
        }
        let frame = CardPlayWindow {
            actor: actor.to_owned(),
            source_id: card_id.to_owned(),
            generation,
            kind: CardPlayWindowKind::Aftermath,
            entry: CardPlayWindowEntry::Aftermath,
            args,
            targets: targets.to_vec(),
            faction_targets,
            requires_shadow: false,
            requires_elder: false,
            marks: 0,
            influence: whole(influence)?,
            native_application_influence: None,
            copied_rotation_application: None,
            rotations,
            declined: Vec::new(),
            used_names: Vec::new(),
            references,
            mark_cost: None,
            confirmed: None,
            costs_paid: None,
        };
        if self.next_negation_responder(&frame)?.is_none() {
            return Ok(false);
        }
        self.state.card_play_window = Some(frame);
        let card = self.instance_mut(card_id)?;
        card.public_declaration_key = Some(card.secret_key.clone());
        let name = self.def(self.instance(card_id)?)?.name.clone();
        let seat = self.name(actor);
        self.log("public", &format!("{seat} declares {name}."), None)?;
        self.prompt_card_play_negation()?;
        Ok(true)
    }

    // ts: Engine.resumeDeclaredPlay, the aftermath entry
    fn resume_declared_aftermath(&mut self, frame: &CardPlayWindow) -> EngineResult<()> {
        let args = &frame.args;
        let text = |index: usize| args.get(index).and_then(Value::as_str);
        let parsed = |index: usize| -> EngineResult<Option<Value>> {
            Ok(args.get(index).filter(|value| !value.is_null()).cloned())
        };
        let targets: Vec<String> = match parsed(3)? {
            Some(value) => serde_json::from_value(value)
                .map_err(|error| EngineError::Unrepresentable(format!("declared aftermath targets: {error}")))?,
            None => Vec::new(),
        };
        let development: Option<crate::model::AbilityName> = parsed(7)?.map(serde_json::from_value).transpose()
            .map_err(|error| EngineError::Unrepresentable(format!("a declared development ability: {error}")))?;
        let picks = super::aftermath_play::AftermathPicks {
            mark: parsed(4)?.map(serde_json::from_value).transpose()
                .map_err(|error| EngineError::Unrepresentable(format!("a declared aftermath mark: {error}")))?,
            reduce: parsed(5)?.map(serde_json::from_value).transpose()
                .map_err(|error| EngineError::Unrepresentable(format!("a declared reduced ability: {error}")))?,
            raise: parsed(6)?.map(serde_json::from_value).transpose()
                .map_err(|error| EngineError::Unrepresentable(format!("a declared raised ability: {error}")))?,
        };
        let recovery: Option<Vec<IdGeneration>> = parsed(9)?.map(serde_json::from_value).transpose()
            .map_err(|error| EngineError::Unrepresentable(format!("declared recovery entries: {error}")))?;
        let choice: super::casualty_aftermath::CasualtyChoice = parsed(10)?.map(serde_json::from_value).transpose()
            .map_err(|error| EngineError::Unrepresentable(format!("a declared settlement choice: {error}")))?
            .unwrap_or_default();
        let (Some(actor), Some(card_id), Some(conflict_id)) = (text(0), text(1), text(2)) else {
            return Err(EngineError::Invariant("a declared aftermath without its card"));
        };
        let previous = self.context.negation_bypass.replace(IdGeneration {
            id: frame.source_id.clone(),
            generation: frame.generation,
        });
        let result = self.finish_aftermath_play_with_recovery(
            actor, card_id, conflict_id, &targets, choice, recovery, text(8), development, picks,
        );
        self.context.negation_bypass = previous;
        result
    }
}
