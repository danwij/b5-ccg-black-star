//! Copied events: Coincidence's copy of an event played since the actor's last action (the event
//! scope of `composeCopiedDefinition`), the copied application's payment, and the end of a stored
//! Premonition replay.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
    traits::js_whitespace,
};
use crate::model::{
    CardDefinition, CardInstanceCopiedApplication, CardInstanceCopiedApplicationFunding, CardInstanceCopiedCard,
    CardInstanceCopiedCardScope, CoincidenceOrPremonition, EventPlayRecord, JsRecord, PendingChoice, ZoneName, js,
};
use serde::Deserialize;
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

/// `\w` of a regular expression without the `u` flag.
fn word(c: Option<&char>) -> bool {
    c.is_some_and(|c| c.is_ascii_alphanumeric() || *c == '_')
}

/// The canonical character of a case-insensitive regular expression without the `u` flag.
fn fold(c: char) -> char {
    let mut upper = c.to_uppercase();
    match (upper.next(), upper.next()) {
        (Some(single), None) if c.is_ascii() || !single.is_ascii() => single,
        _ => c,
    }
}

/// `new RegExp(`\bRotate\s+${escaped}\b[^.!?]*\bto\b`, "i").test(text)` for a literal name.
fn named_rotation(text: &str, name: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    let at = |index: usize, literal: &[char]| {
        literal.iter().enumerate().all(|(offset, c)| chars.get(index + offset).is_some_and(|x| fold(*x) == *c))
    };
    let boundary = |index: usize| word(index.checked_sub(1).and_then(|before| chars.get(before))) != word(chars.get(index));
    let rotate: Vec<char> = "ROTATE".chars().collect();
    let to: Vec<char> = "TO".chars().collect();
    let name: Vec<char> = name.chars().map(fold).collect();
    for start in 0..chars.len() {
        if !boundary(start) || !at(start, &rotate) {
            continue;
        }
        let spaces = start + rotate.len();
        let mut index = spaces;
        while chars.get(index).is_some_and(|c| js_whitespace(*c)) {
            index += 1;
        }
        // shortcut: no backtracking into `\s+`, which only matters for a name that starts with whitespace.
        if index == spaces || !at(index, &name) {
            continue;
        }
        let end = index + name.len();
        if !boundary(end) {
            continue;
        }
        let mut probe = end;
        while chars.get(probe).is_some_and(|c| !matches!(c, '.' | '!' | '?')) {
            if boundary(probe) && at(probe, &to) && boundary(probe + to.len()) {
                return true;
            }
            probe += 1;
        }
    }
    false
}

// ts: ordinaryCopiedText (copied-definition.ts)
/// Bold/classification text stays with the physical character (R2:p17:e12).
fn ordinary_copied_text(text: &str, donor: &CardDefinition) -> String {
    let mut headers: Vec<String> = ["Unique.", "Limited.", "Multiple."].map(str::to_owned).to_vec();
    for name in &donor.bold_traits {
        let name = name.trim_matches(js_whitespace);
        headers.push(if name.ends_with('.') { name.to_owned() } else { format!("{name}.") });
    }
    let mut result = text.trim_matches(js_whitespace).to_owned();
    let mut changed = true;
    while changed {
        changed = false;
        for header in &headers {
            let token = header.trim_matches(js_whitespace);
            if token.is_empty() || !result.to_lowercase().starts_with(&token.to_lowercase()) {
                continue;
            }
            let length = token.chars().count();
            if result.chars().nth(length).is_none_or(|next| js_whitespace(next) || next == '.') {
                let rest: String = result.chars().skip(length).collect();
                result = rest.trim_start_matches(|c: char| c == '.' || js_whitespace(c)).to_owned();
                changed = true;
                break;
            }
        }
    }
    result
}

// ts: copiedTextBehaviorRef (packages/card-behaviors/src/index.ts)
fn copied_text_behavior_ref(
    donor: &str, original: Option<&str>, donor_name: &str, recipient_name: &str, text: &str,
) -> EngineResult<String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Upstream {
        donor: Option<String>,
        cost_name: Option<String>,
    }
    let upstream = donor
        .strip_prefix("copied-text:")
        .map(serde_json::from_str::<Upstream>)
        .transpose()
        .map_err(|error| EngineError::InvalidContent(format!("a copied-text behavior: {error}")))?;
    let cost_name = upstream.as_ref().and_then(|spec| spec.cost_name.clone()).unwrap_or_else(|| donor_name.to_owned());
    let named = cost_name != recipient_name && named_rotation(text, &cost_name);
    let mut spec = Map::new();
    let upstream_donor = upstream.and_then(|spec| spec.donor);
    spec.insert("donor".to_owned(), json!(upstream_donor.as_deref().unwrap_or(donor)));
    if let Some(original) = original {
        spec.insert("original".to_owned(), json!(original));
    }
    spec.insert("namedRotation".to_owned(), json!(named));
    spec.insert("costName".to_owned(), json!(cost_name));
    Ok(format!("copied-text:{}", js::stringify(&Value::Object(spec))))
}

// ts: composeCopiedDefinition, for the scope "event" (and "text")
fn compose_event_copy(raw: &CardDefinition, donor: &CardDefinition) -> EngineResult<CardDefinition> {
    let mut refs = JsRecord::new();
    for (ruleset, reference) in donor.behavior_refs_by_ruleset.iter() {
        let text = donor.effective_text_by_ruleset.get(ruleset).unwrap_or(&donor.printed_text);
        let original = raw.behavior_refs_by_ruleset.get(ruleset).map(String::as_str);
        refs.insert(ruleset.clone(), copied_text_behavior_ref(reference, original, &donor.name, &raw.name, text)?)?;
    }
    let mut texts = JsRecord::new();
    for (ruleset, value) in donor.effective_text_by_ruleset.iter() {
        texts.insert(ruleset.clone(), ordinary_copied_text(value, donor))?;
    }
    Ok(CardDefinition {
        printed_text: ordinary_copied_text(&donor.printed_text, donor),
        effective_text_by_ruleset: texts,
        behavior_refs_by_ruleset: refs,
        ..raw.clone()
    })
}

impl Engine {
    /// A copy of the match for a legality trial, without this command's payment contexts.
    pub(super) fn copy_trial(&self) -> Self {
        let mut trial = self.clone();
        trial.context.executing_command = None;
        trial.context.command_checkpoint = None;
        trial.context.event_payment_source = None;
        trial.context.character_payment_context = None;
        trial.context.native_character_actor = None;
        trial
    }

    // ts: Engine.coincidenceHistory
    fn coincidence_history(&self, actor: &str) -> Vec<EventPlayRecord> {
        let since = self.state.last_chance_sequence.get(actor).copied().unwrap_or(-1);
        self.state
            .event_plays
            .iter()
            .filter(|play| play.sequence > since && play.effective_definition.is_some() && play.application_context.is_some())
            .cloned()
            .collect()
    }

    // ts: Engine.copyDefinitionRequirements
    fn copy_definition_requirements(&self, actor: &str, definition: &CardDefinition) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        if definition.race_restricted
            && definition.printed_race.as_deref().is_some_and(|race| {
                !race.is_empty() && race != "Neutral" && race != seat.race && !(race == "Drakh" && seat.drakh)
            })
        {
            return Ok(false);
        }
        Ok(self.identity_allows(definition, Some(actor))? && self.round_definition_allowed(actor, definition)?)
    }

    // ts: Engine.prepareCoincidence
    fn prepare_coincidence(&mut self, actor: &str, source_id: &str, play: &EventPlayRecord) -> EngineResult<()> {
        let (Some(donor), Some(context)) = (play.effective_definition.as_ref(), play.application_context.as_ref()) else {
            return rejected("The copied event's other play requirements are not met.");
        };
        if !self.copy_definition_requirements(actor, donor)? {
            return rejected("The copied event's other play requirements are not met.");
        }
        let source = self.instance(source_id)?;
        let previous = source.copied_application.clone();
        let raw = self
            .content
            .definition(&source.definition_id)
            .ok_or(EngineError::Invariant("a Coincidence printing"))?;
        let mut definition = compose_event_copy(raw, donor)?;
        let ruleset = self.state.manifest.ruleset_id.clone();
        let copied = donor.effective_text_by_ruleset.get(&ruleset).unwrap_or(&donor.printed_text);
        definition
            .effective_text_by_ruleset
            .insert(ruleset, format!("{}\nCopied effect: {copied}", raw.printed_text))?;
        let funding = previous.filter(|copy| copy.kind == CoincidenceOrPremonition::Premonition).map(|copy| {
            CardInstanceCopiedApplicationFunding {
                amount: crate::model::JsNumber(copy.amount as f64),
                remaining: crate::model::JsNumber(copy.remaining.unwrap_or(copy.amount) as f64),
                context: copy.context,
            }
        });
        let application = CardInstanceCopiedApplication {
            generation: source.entry_generation,
            actor: actor.to_owned(),
            kind: CoincidenceOrPremonition::Coincidence,
            original_play_id: Some(play.id.clone()),
            amount: play.influence_paid,
            context: context.clone(),
            remaining: Some(play.influence_paid),
            premium_paid: None,
            entry_keys: None,
            funding,
        };
        let copy: CardInstanceCopiedCard = literal(json!({
            "generation": source.entry_generation,
            "scope": CardInstanceCopiedCardScope::Event,
            "definition": definition,
        }))?;
        let card = self.instance_mut(source_id)?;
        card.copied_card = Some(copy.into());
        card.copied_application = Some(Box::new(application));
        card.event_mode = None;
        Ok(())
    }

    // ts: Engine.coincidenceChoices
    /// The plays Coincidence can copy: each is tried on a copy of the match.
    pub(super) fn coincidence_choices(&self, actor: &str, source_id: &str) -> EngineResult<Vec<EventPlayRecord>> {
        let mut choices = Vec::new();
        for play in self.coincidence_history(actor) {
            let Some(definition) = play.effective_definition.as_ref() else {
                continue;
            };
            if !self.copy_definition_requirements(actor, definition)? {
                continue;
            }
            let mut trial = self.copy_trial();
            let legal = (|| {
                trial.prepare_coincidence(actor, source_id, &play)?;
                let kind = trial.behavior(trial.instance(source_id)?)?.and_then(|behavior| behavior.final_event_copy_kind);
                if kind == Some(CoincidenceOrPremonition::Coincidence) {
                    return Ok(false);
                }
                trial.with_event_payment_source(actor, source_id, None, |engine| {
                    engine.event_action_legal(actor, engine.instance(source_id)?)
                })
            })();
            match legal {
                Ok(true) => choices.push(play),
                Ok(false) | Err(EngineError::Rejected(_)) => {}
                Err(other) => return Err(other),
            }
        }
        Ok(choices)
    }

    // ts: Engine.promptCoincidence
    pub(crate) fn prompt_coincidence(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let choices = self.coincidence_choices(actor, source_id)?;
        if choices.is_empty() {
            return rejected("No event since your last action can be copied legally.");
        }
        let mut options = Vec::new();
        for play in &choices {
            let name = play.effective_definition.as_ref().map_or("", |definition| definition.name.as_str());
            let label = format!("{name}: apply {} before current entry requirements", play.influence_paid + 3);
            options.push(json!({ "id": play.id, "label": label }));
        }
        let generation = self.instance(source_id)?.entry_generation;
        let partial = json!({
            "questionSourceId": source_id,
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose an event played since your last action.",
            "publicPrompt": format!("{} is choosing an event to copy.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("final-event-copy"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("generation".to_owned(), json!(generation));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the `final-event-copy` answer of Engine.finishFinalEventChoice
    pub(crate) fn finish_final_event_copy(
        &mut self, actor: &str, pending: &PendingChoice, option_ids: &[String],
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = match resume.get("sourceId") {
            Some(Value::String(id)) => id.clone(),
            other => js::stringify(other.unwrap_or(&Value::Null)),
        };
        let source = self.must_control_hand(actor, &source_id)?;
        if Some(source.entry_generation) != resume.get("generation").and_then(Value::as_i64) {
            return rejected("That Coincidence entry changed.");
        }
        let chosen = option_ids.first().map(String::as_str);
        let Some(play) = self
            .coincidence_choices(actor, &source_id)?
            .into_iter()
            .find(|play| Some(play.id.as_str()) == chosen)
        else {
            return rejected("That copied event is not currently legal.");
        };
        self.prepare_coincidence(actor, &source_id, &play)?;
        self.begin_play(actor, &source_id)
    }

    // ts: the `play` answer of the `final-premonition-replay` flow of Engine.finishFinalEventChoice
    pub(crate) fn play_premonition_copy(&mut self, actor: &str, pending: &PendingChoice, event_id: &str) -> EngineResult<()> {
        let resume = &pending.resume;
        self.move_zone(event_id, ZoneName::Hand)?;
        let card = self.instance_mut(event_id)?;
        card.face_down = true;
        card.controller_seat = actor.to_owned();
        let generation = card.entry_generation;
        self.state
            .private_zone_custody
            .get_or_insert_default()
            .insert(event_id.to_owned(), literal(json!({ "generation": generation, "seatId": actor }))?)?;
        let amount = resume.get("amount").and_then(Value::as_f64).unwrap_or(f64::NAN);
        let amount = crate::model::JsNumber(amount)
            .to_safe_integer()
            .ok_or_else(|| EngineError::Unrepresentable(format!("a stored copy amount {amount}")))?;
        let context = literal(resume.get("context").cloned().unwrap_or(Value::Null))?;
        self.instance_mut(event_id)?.copied_application = Some(Box::new(CardInstanceCopiedApplication {
            generation,
            actor: actor.to_owned(),
            kind: CoincidenceOrPremonition::Premonition,
            original_play_id: None,
            amount,
            context,
            remaining: Some(amount),
            premium_paid: None,
            entry_keys: None,
            funding: None,
        }));
        let mut saved: crate::model::PremonitionReplays =
            literal(resume.get("saved").cloned().ok_or(EngineError::Invariant("a replay without its saved frame"))?)?;
        saved.generation = generation;
        self.state.premonition_replays.get_or_insert_default().push(saved);
        self.state.pending = None;
        self.state.resume_stack.clear();
        self.begin_play(actor, event_id)
    }

    // ts: Engine.finishCopiedEventChoice
    /// Once a replayed stored event has been played or has left the hand, the saved turn resumes.
    pub(crate) fn finish_copied_event_choice(&mut self, actor: &str) -> EngineResult<bool> {
        let frame = self.state.premonition_replays.as_ref().and_then(|frames| frames.last());
        let opening = self.state.monitored_opening.as_ref().map(|opening| opening.source_id.as_str());
        if opening == frame.map(|frame| frame.event_id.as_str()) {
            return Ok(false);
        }
        let Some(frame) = frame.filter(|frame| frame.actor == actor) else {
            return Ok(false);
        };
        if self
            .foreign_character_frames()
            .iter()
            .any(|grant| grant.source_id == frame.event_id && grant.director == frame.actor)
        {
            return Ok(false);
        }
        let played = self.state.event_plays.iter().any(|play| {
            play.source_instance_id.as_deref() == Some(frame.event_id.as_str()) && play.sequence > frame.sequence
        });
        let waiting = self
            .state
            .instances
            .get(&frame.event_id)
            .is_some_and(|source| matches!(source.zone, ZoneName::Hand | ZoneName::Submitted));
        if !played && waiting {
            return Ok(false);
        }
        self.finalize_event_applications()?;
        let frame = self
            .state
            .premonition_replays
            .as_mut()
            .and_then(Vec::pop)
            .ok_or(EngineError::Invariant("a stored event replay"))?;
        self.state.pending = frame.pending;
        self.state.resume_stack = frame.resume_stack;
        self.state.phase = frame.phase;
        self.state.substep = frame.substep;
        self.state.cursor = frame.cursor;
        self.state.active_seat = frame.active_seat;
        self.state.action_opportunity_seat = frame.action_opportunity_seat;
        Ok(true)
    }

    // ts: Engine.copiedDeclaredCost
    pub(crate) fn copied_declared_cost(&self, actor: &str, card_id: &str, native: f64) -> EngineResult<f64> {
        let source = self.instance(card_id)?;
        let Some(copy) = source.copied_application.as_ref().filter(|copy| copy.generation == source.entry_generation) else {
            return Ok(native);
        };
        let premium = copied_premium(copy);
        let required = match copy.funding.as_ref() {
            Some(funding) => js::max(0.0, premium - funding.remaining.0),
            None => premium,
        };
        let target = self.context.event_payment_source.as_ref().and_then(|source| source.target_id.as_deref());
        Ok(required + self.card_entry_application(actor, source, target)?)
    }

    // ts: Engine.applyCopiedApplication
    /// The copied event pays from the original application, then its premium and entry costs.
    /// Returns TypeScript's error message.
    pub(crate) fn apply_copied_application(
        &mut self, actor: &str, amount: f64, entry_card: Option<&str>,
    ) -> EngineResult<Option<String>> {
        let Some(active) = self.copied_event_payment().filter(|active| active.copy.actor == actor) else {
            return Ok(Some("That copied event application changed.".to_owned()));
        };
        let source_id = active.source.id.clone();
        let entry = match entry_card {
            Some(id) => {
                let card = self.instance(id)?;
                let paying = self.context.event_payment_source.as_ref();
                let target = if paying.is_some_and(|paying| paying.id == id) {
                    paying.and_then(|paying| paying.target_id.as_deref())
                } else {
                    card.sponsorship_host_id.as_deref()
                };
                self.card_entry_application(actor, card, target)?
            }
            None => 0.0,
        };
        let application = js::max(0.0, amount - entry);
        let copy = self
            .instance_mut(&source_id)?
            .copied_application
            .as_mut()
            .ok_or(EngineError::Invariant("a copied application"))?;
        let remaining = copy.remaining.unwrap_or(copy.amount) as f64;
        if application > remaining {
            return Ok(Some("The copied event's required application exceeds the original applied amount.".to_owned()));
        }
        copy.remaining = Some(
            crate::model::JsNumber(remaining - application)
                .to_safe_integer()
                .ok_or_else(|| EngineError::Unrepresentable(format!("a copied remainder {}", remaining - application)))?,
        );
        let mut premium = copied_premium(copy);
        copy.premium_paid = Some(true);
        if let Some(funding) = copy.funding.as_mut() {
            if premium > funding.remaining.0 {
                return Ok(Some("The stored copy cannot meet this event's application requirement.".to_owned()));
            }
            funding.remaining.0 -= premium;
            premium = 0.0;
        }
        let previous = std::mem::replace(&mut self.context.copied_payment_bypass, true);
        let result = (|| {
            if premium != 0.0 {
                if let Some(error) = self.reaction_card_payment_native(actor, &source_id, premium, 0.0)? {
                    return Ok(Some(error));
                }
                self.note_event_application(actor, whole(premium)?, 0);
            }
            if entry != 0.0
                && let Some(id) = entry_card
            {
                if let Some(error) = self.reaction_card_payment_native(actor, id, entry, 0.0)? {
                    return Ok(Some(error));
                }
                self.note_event_application(actor, whole(entry)?, whole(entry)?);
            }
            Ok(None)
        })();
        self.context.copied_payment_bypass = previous;
        result
    }
}

/// The unpaid Coincidence premium: the original application plus 3.
fn copied_premium(copy: &CardInstanceCopiedApplication) -> f64 {
    if copy.premium_paid.unwrap_or(false) || copy.kind != CoincidenceOrPremonition::Coincidence {
        0.0
    } else {
        (copy.amount + 3) as f64
    }
}

fn whole(value: f64) -> EngineResult<i64> {
    crate::model::JsNumber(value)
        .to_safe_integer()
        .ok_or_else(|| EngineError::Unrepresentable(format!("a copied application {value}")))
}

#[cfg(test)]
mod tests {
    use super::named_rotation;

    #[test]
    fn named_rotation_matches_the_typescript_pattern() {
        assert!(named_rotation("Rotate Londo Mollari to gain 2 influence.", "Londo Mollari"));
        assert!(named_rotation("rotate  LONDO MOLLARI: add 1 to a conflict.", "Londo Mollari"));
        assert!(!named_rotation("Rotate Londo Mollari. Then go to bed.", "Londo Mollari"));
        assert!(!named_rotation("Rotate Londo Mollaris to gain 2.", "Londo Mollari"));
        assert!(!named_rotation("Rotate Londo Mollari together.", "Londo Mollari"));
        assert!(!named_rotation("Unrotate Londo Mollari to gain 2.", "Londo Mollari"));
    }
}
