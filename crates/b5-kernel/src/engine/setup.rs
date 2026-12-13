//! Setup commands before the match starts: acknowledging the rules manifest and submitting a deck.

use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{at, at_mut, faction, literal},
    random::random_shuffle,
};
use crate::model::{CardInstance, CoverageState, DeckList, DeckListCards, JsNumber, ZoneName, js};
use serde_json::{Value, json};

/// A command rejected without changing the match (`{ code, message }` in TypeScript).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub(crate) struct CommandError {
    pub code: String,
    pub message: String,
}

impl CommandError {
    pub(crate) fn illegal(message: impl Into<String>) -> Self {
        Self {
            code: "illegal".to_owned(),
            message: message.into(),
        }
    }
}

/// `Number.isSafeInteger(value)` for a JSON value.
fn safe_integer_value(value: &Value) -> bool {
    value
        .as_f64()
        .is_some_and(|number| number.fract() == 0.0 && number.abs() <= js::MAX_SAFE_INTEGER)
}

impl Engine {
    // ts: Engine.acknowledge
    pub(crate) fn acknowledge(&mut self, actor: &str) -> EngineResult<Option<CommandError>> {
        if self.state.config_frozen {
            return Ok(Some(CommandError::illegal(
                "The rules manifest is already frozen.",
            )));
        }
        self.state.acknowledged.insert(actor.to_owned(), true)?;
        let summary = format!("{} acknowledged the rules manifest.", self.name(actor));
        self.log("public", &summary, None)?;
        Ok(None)
    }

    // ts: Engine.validateDeck
    /// Why a submitted deck is illegal for the seat, or `None`. The deck is untrusted command data,
    /// so its shape is checked as TypeScript checks it (`typeof`), before any count is used.
    pub(crate) fn validate_deck(&self, actor: &str, value: &Value) -> EngineResult<Option<String>> {
        const INVALID: &str = "Choose a valid deck.";
        let Some(deck) = value.as_object() else {
            return Ok(Some(INVALID.to_owned()));
        };
        let (Some(race), Some(cards)) = (
            deck.get("factionRace").and_then(Value::as_str),
            deck.get("cards").and_then(Value::as_array),
        ) else {
            return Ok(Some(INVALID.to_owned()));
        };
        for entry in cards {
            let valid = entry.as_object().is_some_and(|entry| {
                entry.get("definitionId").is_some_and(Value::is_string)
                    && entry.get("count").is_some_and(|count| {
                        safe_integer_value(count) && count.as_f64().is_some_and(|n| n > 0.0)
                    })
            });
            if !valid {
                return Ok(Some(
                    "Each deck entry needs a card and a positive whole-number count.".to_owned(),
                ));
            }
        }
        let seat = faction(&self.state, actor)?;
        if race != seat.race {
            return Ok(Some("The deck race does not match the seat.".to_owned()));
        }
        let ruleset = &self.state.manifest.ruleset_id;
        let mut total = 0.0;
        let mut crusade_copies = 0.0;
        let mut counts: Vec<(&str, f64)> = Vec::new();
        for entry in cards {
            // Checked above: every entry has a string ID and a positive safe-integer count.
            let id = entry["definitionId"].as_str().unwrap_or_default();
            let count = entry["count"].as_f64().unwrap_or_default();
            let Some(definition) = self.content.definition(id) else {
                return Ok(Some("The deck contains an unknown card.".to_owned()));
            };
            if definition.coverage_by_ruleset.get(ruleset) != Some(&CoverageState::Enabled) {
                return Ok(Some(format!(
                    "{} is not enabled for this ruleset.",
                    definition.name
                )));
            }
            let next_total = total + count;
            let index = counts
                .iter()
                .position(|(key, _)| *key == definition.identity_key);
            let copies = match index {
                Some(index) => at(&counts, index, "deck identity count")?.1,
                None => 0.0,
            } + count;
            let safe = |number: f64| number.fract() == 0.0 && number.abs() <= js::MAX_SAFE_INTEGER;
            if !safe(next_total) || !safe(copies) {
                return Ok(Some("The deck card count is too large.".to_owned()));
            }
            total = next_total;
            match index {
                Some(index) => at_mut(&mut counts, index, "deck identity count")?.1 = copies,
                None => counts.push((&definition.identity_key, copies)),
            }
            let reference = definition
                .behavior_refs_by_ruleset
                .get(ruleset)
                .map(String::as_str);
            if get_behavior(reference)?.is_some_and(|behavior| behavior.crusade.is_some()) {
                crusade_copies += count;
            }
        }
        let minimum = self.state.manifest.deck_minimum;
        // A safe integer converts to f64 exactly.
        if total < minimum as f64 {
            return Ok(Some(format!(
                "Original constructed requires at least {minimum} cards."
            )));
        }
        if counts.iter().any(|(_, count)| *count > 3.0) {
            return Ok(Some(
                "A deck can include at most three copies of a card identity.".to_owned(),
            ));
        }
        if crusade_copies > 1.0 {
            return Ok(Some(
                "A faction can include only one A Crusade setup enhancement.".to_owned(),
            ));
        }
        let ambassadors: f64 = cards
            .iter()
            .filter(|entry| {
                entry["definitionId"]
                    .as_str()
                    .and_then(|id| self.content.definition(id))
                    .is_some_and(|definition| definition.starting_ambassador)
            })
            .map(|entry| entry["count"].as_f64().unwrap_or_default())
            .sum();
        if seat.race == "Non-Aligned" {
            if ambassadors < 2.0 {
                return Ok(Some(
                    "Non-Aligned needs two species ambassadors.".to_owned(),
                ));
            }
        } else if ambassadors != 1.0 {
            return Ok(Some(
                "The deck needs one legal starting ambassador.".to_owned(),
            ));
        }
        Ok(None)
    }

    // ts: Engine.submitDeck
    /// Replace the seat's submitted cards with the validated deck and record its list.
    pub(crate) fn submit_deck(
        &mut self,
        actor: &str,
        deck: &Value,
    ) -> EngineResult<Option<CommandError>> {
        if self.state.config_frozen {
            return Ok(Some(CommandError::illegal("Decks are locked.")));
        }
        if self.state.acknowledged.get(actor) != Some(&true) {
            return Ok(Some(CommandError::illegal(
                "Acknowledge the manifest before submitting a deck.",
            )));
        }
        if let Some(problem) = self.validate_deck(actor, deck)? {
            return Ok(Some(CommandError::illegal(problem)));
        }
        // Validated above: a string race and entries with string IDs and positive safe-integer
        // counts. Other keys of the untrusted payload are ignored, as TypeScript ignores them.
        let race = deck["factionRace"].as_str().unwrap_or_default().to_owned();
        let entries: Vec<DeckListCards> = deck["cards"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|entry| DeckListCards {
                definition_id: entry["definitionId"]
                    .as_str()
                    .unwrap_or_default()
                    .to_owned(),
                count: JsNumber(entry["count"].as_f64().unwrap_or_default())
                    .to_safe_integer()
                    .unwrap_or_default(),
            })
            .collect();
        let owned: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|card| card.owner_seat == actor)
            .map(|card| card.id.clone())
            .collect();
        for id in owned {
            self.state.instances.remove(&id);
        }
        // A table with a private random key creates its cards in a private order. Otherwise an
        // instance id names a slot of the deck list, which other seats may know.
        let mut definitions = Vec::new();
        for entry in &entries {
            for _ in 0..entry.count {
                definitions.push(entry.definition_id.clone());
            }
        }
        if self.state.private_random.is_some() {
            definitions = random_shuffle(&mut self.state, definitions, &format!("instances:{actor}"))?;
        }
        for definition_id in &definitions {
            self.make_instance(actor, definition_id, ZoneName::Submitted)?;
        }
        self.state.decks_submitted.insert(actor.to_owned(), true)?;
        let mut cards = entries.clone();
        let mut unsupported = false;
        cards.sort_by(|a, b| {
            js::locale_compare(&a.definition_id, &b.definition_id).unwrap_or_else(|| {
                unsupported = true;
                std::cmp::Ordering::Equal
            })
        });
        if unsupported {
            // ICU collation beyond printable ASCII is not ported; every shipped catalog ID is printable ASCII.
            return Err(EngineError::InvalidContent(
                "a catalog ID outside printable ASCII cannot be sorted".to_owned(),
            ));
        }
        let list = DeckList {
            faction_race: race,
            cards,
        };
        self.state
            .submitted_deck_lists
            .get_or_insert_with(Default::default)
            .insert(actor.to_owned(), list)?;
        self.state
            .openings_selected
            .insert(actor.to_owned(), false)?;
        let total: i64 = entries.iter().map(|card| card.count).sum();
        let summary = format!(
            "{} submitted a deck of {} cards.",
            self.name(actor),
            js::number_to_string(total as f64)
        );
        self.log("public", &summary, None)?;
        Ok(None)
    }

    // ts: Engine.makeInstance
    /// A fresh card instance owned and controlled by `owner`, face down in the deck or hand.
    pub(crate) fn make_instance(
        &mut self,
        owner: &str,
        definition_id: &str,
        zone: ZoneName,
    ) -> EngineResult<String> {
        let id = format!("inst-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let secret = format!("secret-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let card: CardInstance = literal(json!({
            "id": id,
            "definitionId": definition_id,
            "ownerSeat": owner,
            "controllerSeat": owner,
            "zone": zone,
            "rotated": false,
            "neutralized": false,
            "neutralizedAtTurn": null,
            "normalDamage": 0,
            "severeDamage": 0,
            "marks": {},
            "entryGeneration": 1,
            "secretKey": secret,
            "faceDown": matches!(zone, ZoneName::Deck | ZoneName::Hand),
            "attachedTo": null,
            "linkedInstanceId": null,
            "freeReplaceWithName": null,
            "suppressedBoldTraits": [],
            "leaderOf": null,
            "sustainLeadership": false,
            "continuous": [],
            "printedDelta": {},
            "zeroed": false,
            "resolutionDouble": false,
            "chaos": 0,
            "suppressed": false,
            "capturedFromSeat": null,
            "captureMethod": null,
            "controlUntilEotPriorSeat": null,
            "suppressionClearedUntilEot": false,
            "suppressedUntilTurn": null,
            "temporaryUntilEndOfTurn": false,
            "dustNeutralizeAtEot": false,
            "dustStartedZeroPsi": false,
            "storedInstanceIds": [],
            "storedOnInstanceId": null,
            "lastEntryMethod": null,
        }))?;
        self.state.instances.insert(id.clone(), card)?;
        if zone == ZoneName::Discard {
            self.settle_discard_batch(std::slice::from_ref(&id))?;
        }
        Ok(id)
    }
}
