//! The card play negation window of an event (gameplay spine, milestone 39): the offers, the
//! prompt, a declined response and the resumed play. A negation itself is not translated.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
    payments::apply_influence,
    play_command::{PlayChoices, StrengthChoice},
};
use crate::model::{
    CardInstance, CardPlayWindow, CardPlayWindowEntry, CardPlayWindowMarkCost, CardPlayWindowKind, CardType,
    CharacterBehaviorEventNegation, CoincidenceOrPremonition, ContinuityCardPolicy,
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
struct Offer {
    id: String,
    #[serde(rename = "sourceId")]
    source_id: String,
    generation: i64,
    kind: &'static str,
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
    });
    // [3], [4], [7], [9], [10], [12] and [13] are arguments no translated play passes.
    vec![
        json!(declared.actor),
        json!(declared.card_id),
        json!(declared.target_id),
        Value::Null,
        Value::Null,
        json!(choices.mark_source_id),
        json!(choices.rotation_cost_id),
        Value::Null,
        json!(choices.variable_amount.map(JsNumber)),
        Value::Null,
        Value::Null,
        json!(strength),
        Value::Null,
        Value::Null,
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
        let targets: Vec<String> = match card.event_treatment_targets.as_ref() {
            Some(entries) => entries.iter().map(|entry| entry.id.clone()).collect(),
            None => declared
                .target_id
                .filter(|id| !id.is_empty())
                .map(str::to_owned)
                .into_iter()
                .collect(),
        };
        let args = declared_args(&declared);
        let generation = card.entry_generation;
        let mut references = JsRecord::new();
        references.insert(card_id.to_owned(), generation)?;
        for arg in &args {
            self.collect_references(arg, &mut references)?;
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
            influence: whole(declared.influence)?,
            native_application_influence: None,
            copied_rotation_application: None,
            rotations,
            declined: Vec::new(),
            used_names: Vec::new(),
            references,
            mark_cost,
            confirmed: None,
            costs_paid: None,
        };
        if self.next_negation_responder(&frame)?.is_none() {
            return Ok(false);
        }
        guard(
            event.irrevocable_while_target_drakh.is_some()
                || event.irrevocable_if_initiator_marked.is_some(),
            "offerCardPlayNegation: a conditionally irrevocable event",
        )?;
        self.state.card_play_window = Some(frame);
        let card = self.instance_mut(card_id)?;
        card.public_declaration_key = Some(card.secret_key.clone());
        let name = self.def(self.instance(card_id)?)?.name.clone();
        let seat = self.name(actor);
        self.log("public", &format!("{seat} declares {name}."), None)?;
        self.prompt_card_play_negation()?;
        Ok(true)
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
    fn declared_play_targets(&self, targets: &[String]) -> Vec<String> {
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

    // ts: Engine.roundNegationRemaining
    fn round_negation_remaining(
        &mut self,
        frame: &CardPlayWindow,
        actor: &str,
    ) -> EngineResult<f64> {
        let mut copy = faction(&self.state, actor)?.clone();
        copy.reaction_budget_quote = None;
        if frame.actor == actor && frame.costs_paid != Some(true) {
            let Some(source) = self.state.instances.get(&frame.source_id) else {
                return Ok(-1.0);
            };
            guard(
                !self.reaction_card_budget_is_zero(source)?,
                "roundNegationRemaining: a reaction budget",
            )?;
            if copy
                .continuity_application
                .as_ref()
                .and_then(|row| row.limit.map(|limit| (limit - row.applied).max(0)))
                .is_some_and(|room| frame.influence > room)
            {
                return Ok(-1.0);
            }
            if apply_influence(&mut copy, frame.influence as f64)?.is_some() {
                return Ok(-1.0);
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
            self.note_event_application(actor, 0, 0);
        }
        self.payment_spendable(&copy)
    }

    // ts: Engine.playNegationOffers, for an event
    fn play_negation_offers(
        &mut self,
        frame: &CardPlayWindow,
        actor: &str,
    ) -> EngineResult<Vec<Offer>> {
        let remaining = self.round_negation_remaining(frame, actor)?;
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
            match spec.and_then(|b| b.character.as_ref()?.event_negation) {
                Some(CharacterBehaviorEventNegation::Jadoc) if ready => push("jadoc"),
                Some(CharacterBehaviorEventNegation::Sharrukin) if ready => push("sharrukin"),
                Some(CharacterBehaviorEventNegation::Sharrukin) => {
                    return Err(EngineError::Unsupported("playNegationOffers: a rotated Sharrukin"));
                }
                Some(CharacterBehaviorEventNegation::Senator)
                    if frame.requires_shadow
                        && frame.faction_targets.iter().any(|seat| seat == actor) =>
                {
                    return Err(EngineError::Unsupported("playNegationOffers: senator"));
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
            guard(
                contingency.and_then(|c| c.continuity_policy) == Some(ContinuityCardPolicy::Zog),
                "playNegationOffers: zog",
            )?;
            // Rumors answers only an aftermath.
            if contingency.and_then(|c| c.card_play_negation)
                == Some(ContingencyBehaviorCardPlayNegation::Masters)
                && faction(&self.state, actor)?.ambassador_instance_id.as_deref()
                    == Some(host.id.as_str())
                && frame.requires_elder
            {
                push("masters");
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
        // ts: Engine.premonitionStoredEvent
        let stored = self.state.instances.values().find(|card| {
            card.premonition_stored.as_ref().is_some_and(|stored| {
                stored.generation == card.entry_generation
                    && stored.source_id == source.id
                    && stored.source_generation == source.entry_generation
            }) && card.attached_to.as_deref() == Some(source.id.as_str())
                && card.face_down
                && self.in_play(card)
        });
        let (Some(stored), Some(event)) = (stored, self.state.instances.get(&frame.source_id))
        else {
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
                format!("{source}: discard to negate")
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
        let Some(frame) = self.state.card_play_window.as_ref() else {
            return rejected("That declared play is no longer pending.");
        };
        let zone = self.state.instances.get(&frame.source_id).map(|card| card.zone);
        if !matches!(
            zone,
            Some(crate::model::ZoneName::Hand | crate::model::ZoneName::Submitted)
        ) {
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
        guard(
            pending.resume.get("stage").and_then(Value::as_str) == Some("confirm"),
            "finishCardPlayNegation: a confirmation",
        )?;
        guard(option != "decline", "finishCardPlayNegation: a negation")?;
        if let Some(frame) = self.state.card_play_window.as_mut() {
            frame.declined.push(actor.to_owned());
        }
        self.prompt_card_play_negation()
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
        guard(
            frame.entry != CardPlayWindowEntry::Event,
            "resumeDeclaredPlay: another entry",
        )?;
        let text = |index: usize| frame.args.get(index).and_then(Value::as_str);
        guard(
            [3, 4, 7, 9, 10, 12, 13]
                .iter()
                .any(|index| frame.args.get(*index).is_some_and(|value| !value.is_null())),
            "resumeDeclaredPlay: an untranslated argument",
        )?;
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
            }
        });
        let choices = PlayChoices {
            mark_source_id: text(5).map(str::to_owned),
            rotation_cost_id: text(6).map(str::to_owned),
            variable_amount: frame.args.get(8).and_then(Value::as_f64),
            strength,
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
}
