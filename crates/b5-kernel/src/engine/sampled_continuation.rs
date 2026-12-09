//! Stage F: `sampled-continuation.ts`: an offline experiment input built from an observation and
//! redacted rule data, never from authority state or its random numbers.

use super::public_world::list;
use super::{Engine, error::EngineError, error::EngineResult};
use crate::model::{MatchState, ZoneName};
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::collections::HashSet;

const SHAPES: &str = include_str!("../../../../packages/engine-kernel/src/public-state-shapes.json");
const CERTIFIED: &str = "Position has unsupported or unresolved private dependencies.";

fn reject<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

fn invalid(error: serde_json::Error) -> EngineError {
    EngineError::InvalidContent(error.to_string())
}

fn wire<T: Serialize>(value: &T) -> EngineResult<Value> {
    serde_json::to_value(value).map_err(invalid)
}

fn text<'a>(value: &'a Value, pointer: &str) -> &'a str {
    value.pointer(pointer).and_then(Value::as_str).unwrap_or_default()
}

fn count(value: Option<&Value>) -> Option<i64> {
    value.and_then(Value::as_i64)
}

fn empty(value: &Value) -> bool {
    match value {
        Value::Null => true,
        Value::Array(list) => list.is_empty(),
        Value::Object(object) => object.is_empty(),
        Value::Bool(_) | Value::Number(_) | Value::String(_) => false,
    }
}

fn first_difference(a: &Value, b: &Value, path: &str) -> Option<String> {
    match (a, b) {
        (Value::Object(left), Value::Object(right)) => {
            let extra = right.keys().filter(|key| !left.contains_key(*key));
            left.keys().chain(extra).find_map(|key| {
                let missing = Value::Null;
                match (left.get(key), right.get(key)) {
                    (Some(x), Some(y)) => first_difference(x, y, &format!("{path}.{key}")),
                    (x, y) => first_difference(x.unwrap_or(&missing), y.unwrap_or(&missing), &format!("{path}.{key}")),
                }
            })
        }
        (Value::Array(left), Value::Array(right)) => (0..left.len().max(right.len())).find_map(|index| {
            let path = format!("{path}.{index}");
            match (left.get(index), right.get(index)) {
                (Some(x), Some(y)) => first_difference(x, y, &path),
                _ => Some(path),
            }
        }),
        (Value::Number(x), Value::Number(y)) => (x.as_f64() != y.as_f64()).then(|| path.to_owned()),
        _ => (a != b).then(|| path.to_owned()),
    }
}

/// The baseline does not use event memory, so logs are left out of the comparison.
fn observation(view: &Value) -> Value {
    let mut copy = view.clone();
    if let Some(fields) = copy.as_object_mut() {
        fields.remove("log");
    }
    copy
}

fn composition(deck: &Value) -> Vec<(String, i64)> {
    let mut cards: Vec<(String, i64)> = list(deck, "cards")
        .iter()
        .map(|card| (text(card, "/definitionId").to_owned(), count(card.get("count")).unwrap_or(0)))
        .collect();
    cards.sort_by(|a, b| a.0.cmp(&b.0));
    cards
}

impl Engine {
    /// ts: continuationBoundaryProblem. `baseline` is a fresh state for the same factions.
    pub fn continuation_boundary_problem(
        &self,
        recipient: &str,
        baseline: &MatchState,
    ) -> EngineResult<Option<String>> {
        let state = wire(&self.state)?;
        let baseline = wire(baseline)?;
        if count(state.get("turn")).is_none_or(|turn| turn > 4)
            || text(&state, "/phase") != "action"
            || text(&state, "/pending/resume/flow") != "action"
        {
            return Ok(Some("Only early ordinary action positions are certified in this pilot.".into()));
        }
        const RECONSTRUCTED: &[&str] = &[
            "manifest", "factions", "instances", "conflicts", "pending", "events", "randomState", "randomLog",
            "usedUnique", "everEnteredNames", "receipts", "acknowledged", "decksSubmitted", "openingsSelected",
            "deckOrder", "nextSerial", "triggerSerial", "configFrozen", "currentArgs", "submittedDeckLists",
            "deckObservations", "observedMarkedPlays", "drawHistory", "drawRoundStart",
        ];
        let shapes: Value = serde_json::from_str(SHAPES).map_err(invalid)?;
        let boundary = |record: &str| -> Vec<String> {
            let fields = shapes.pointer(&format!("/classification/{record}")).and_then(Value::as_object);
            fields
                .into_iter()
                .flatten()
                .filter(|(_, kind)| *kind == "boundary")
                .map(|(key, _)| key.clone())
                .collect()
        };
        let answered = count(state.get("responseIndex")).unwrap_or(0)
            >= i64::try_from(list(&state, "responseQueue").len()).unwrap_or(i64::MAX);
        for key in boundary("MatchState") {
            let done = answered && matches!(key.as_str(), "responseQueue" | "responseIndex");
            if RECONSTRUCTED.contains(&key.as_str()) || done {
                continue;
            }
            let (current, initial) = (state.get(&key), baseline.get(&key));
            if current.is_none_or(empty) && initial.is_none_or(empty) {
                continue;
            }
            if current != initial {
                return Ok(Some(format!("Unsupported private boundary: {key}.")));
            }
        }
        let observed = state.get("deckObservations").and_then(Value::as_object);
        let foreign = observed.into_iter().flatten().any(|(observer, decks)| {
            observer != recipient
                && decks.as_object().into_iter().flatten().any(|(_, entries)| !empty(entries))
        });
        if foreign {
            return Ok(Some("Other-seat private deck observations are not reconstructed.".into()));
        }
        let view = self.project(recipient)?;
        let visible: HashSet<&str> = list(&view, "cards")
            .iter()
            .chain(list(&view, "hand"))
            .filter(|card| card.get("hidden") != Some(&Value::Bool(true)))
            .map(|card| text(card, "/viewRef"))
            .collect();
        let card_boundary = boundary("CardInstance");
        for card in state.get("instances").and_then(Value::as_object).into_iter().flatten().map(|(_, card)| card) {
            if !visible.contains(text(card, "/id")) {
                continue;
            }
            for key in card_boundary.iter().filter(|key| *key != "secretKey") {
                let value = card.get(key);
                let blank = value.is_none_or(|v| empty(v) || v == &Value::Bool(false) || v.as_f64() == Some(0.0));
                if !blank {
                    return Ok(Some(format!("Unsupported private card boundary: {key}.")));
                }
            }
            if card.get("faceDown") == Some(&Value::Bool(true)) && text(card, "/zone") == "agenda" {
                return Ok(Some("Concealed agenda history is not certified.".into()));
            }
        }
        Ok(None)
    }

    /// ts: sampleContinuation. `self.state` is the fresh state TypeScript builds for the public
    /// packet's factions. The answer is the sampled authority state.
    pub fn sample_continuation(self, position: &Value, seed: u32) -> EngineResult<MatchState> {
        let (Some(view), Some(packet), Some(decks)) =
            (position.get("observation"), position.get("publicState"), position.get("publicDecks"))
        else {
            return reject(CERTIFIED);
        };
        let recipient = text(view, "/recipient").to_owned();
        let stored = packet.pointer("/unknown/stored").and_then(Value::as_object);
        if text(position, "/schema") != "b5.continuation-position.v1"
            || count(view.get("turn")).is_none_or(|turn| turn > 4)
            || packet.pointer("/world/turn") != view.get("turn")
            || text(packet, "/continuation") != "ordinary-action"
            || text(view, "/pending/decision/kind") != "action"
            || text(packet, "/binding/recipient") != recipient
            || packet.pointer("/binding/version") != view.get("version")
            || packet.pointer("/binding/decisionId") != view.pointer("/pending/decisionId")
            || packet.pointer("/binding/manifestHash") != view.pointer("/manifest/manifestHash")
            || packet.pointer("/unknown/references") != Some(&Value::Bool(false))
            || count(packet.pointer("/unknown/concealedCards")) != Some(0)
            || stored.into_iter().flatten().any(|(_, n)| n.as_i64() != Some(0))
        {
            return reject(CERTIFIED);
        }
        if seed == 0 {
            return reject("Use a separate positive simulation seed.");
        }
        let content = self.content.clone();
        let binding = packet.get("binding").cloned().unwrap_or(Value::Null);
        let reconstructed = self.reconstruct_public_state(packet, &binding)?;
        let mut base = wire(&reconstructed)?;
        let state = base.as_object_mut().ok_or(EngineError::Invariant("a state is an object"))?;
        // No actual hidden cards, histories, draw order or random state are accepted here.
        let serial = count(view.get("version"))
            .unwrap_or(0)
            .max(count(state.get("nextSerial")).unwrap_or(0))
            + 1;
        let mut lists = decks.clone();
        if let Some(own) = view.get("ownDeckList") {
            if decks.get(&recipient).is_none_or(|public| composition(own) != composition(public)) {
                return reject("Owner deck list contradicts the disclosed prior.");
            }
            if let Some(lists) = lists.as_object_mut() {
                lists.insert(recipient.clone(), own.clone());
            }
        }
        for (key, value) in [
            ("randomState", json!(seed)),
            ("randomLog", json!([])),
            ("events", json!([])),
            ("receipts", json!({})),
            ("triggerSerial", json!(serial)),
            ("deckOrder", json!({})),
            ("deckObservations", json!({})),
            ("submittedDeckLists", lists),
            ("configFrozen", json!(true)),
        ] {
            state.insert(key.into(), value);
        }
        if let Some(offered) = view.pointer("/pending/decision/options")
            && let Some(pending) = state.get_mut("pending").and_then(Value::as_object_mut)
        {
            let prompt = view.pointer("/pending/publicPrompt").cloned().unwrap_or(Value::Null);
            pending.insert("publicPrompt".into(), prompt);
            pending.insert("options".into(), offered.clone());
        }
        let mut engine = Engine::new(MatchState::from_value(base).map_err(invalid)?, content);
        let mut random = seed;
        let mut next = move || {
            random = random.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            f64::from(random) / 4_294_967_296.0
        };
        let factions = wire(&engine.state.factions)?;
        let mut knowledge: Map<String, Value> = Map::new();
        for faction in factions.as_array().into_iter().flatten() {
            let seat = text(faction, "/seatId").to_owned();
            let drakh = list(faction, "designations").iter().any(|d| d == "drakh");
            let deck = decks.get(&seat).filter(|d| d.get("factionRace") == faction.get("race") && !drakh);
            let Some(deck) = deck else {
                return reject("This pilot requires disclosed ordinary preset decks.");
            };
            engine.state.acknowledged.insert(seat.clone(), true)?;
            engine.state.decks_submitted.insert(seat.clone(), true)?;
            engine.state.openings_selected.insert(seat.clone(), true)?;
            // Counts in deck-list order, as a JavaScript Map keeps them.
            let mut counts: Vec<(String, i64)> = Vec::new();
            for entry in list(deck, "cards") {
                let id = text(entry, "/definitionId");
                let amount = count(entry.get("count")).filter(|n| *n >= 1);
                let (Some(_), Some(amount)) = (engine.content.definition(id), amount) else {
                    return reject("Invalid public deck prior.");
                };
                match counts.iter_mut().find(|(known, _)| known == id) {
                    Some((_, total)) => *total += amount,
                    None => counts.push((id.to_owned(), amount)),
                }
            }
            let mut visible_hand = 0;
            for card in engine.state.instances.values().filter(|card| card.owner_seat == seat) {
                let left = counts.iter_mut().find(|(id, _)| *id == card.definition_id).map(|(_, n)| n);
                match left {
                    Some(n) if *n >= 1 && card.zone != ZoneName::Deck => *n -= 1,
                    _ => return reject("Visible position is incompatible with the public deck prior."),
                }
                visible_hand += i64::from(card.zone == ZoneName::Hand);
            }
            let mut hidden: Vec<String> = Vec::new();
            for (id, n) in &counts {
                for _ in 0..*n {
                    hidden.push(id.clone());
                }
            }
            let total_hand = if seat == recipient {
                i64::try_from(list(view, "hand").len()).ok()
            } else {
                count(view.get("opponentHandCounts").and_then(|c| c.get(&seat)))
            };
            let deck_count = count(view.get("deckCounts").and_then(|c| c.get(&seat)));
            let (Some(total_hand), Some(deck_count)) = (total_hand, deck_count) else {
                return reject("Unaccounted hidden zone; sampling would guess missing rule state.");
            };
            let hand_count = total_hand - visible_hand;
            if hand_count < 0 || deck_count < 0 || i64::try_from(hidden.len()).ok() != Some(hand_count + deck_count) {
                return reject("Unaccounted hidden zone; sampling would guess missing rule state.");
            }
            for i in (1..hidden.len()).rev() {
                // `Math.floor(next() * (i + 1))`: a fraction of a small count, so the cast is exact.
                #[expect(
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss,
                    reason = "a floored fraction of a deck size"
                )]
                let j = (next() * (i as f64 + 1.0)).floor() as usize;
                hidden.swap(i, j.min(i));
            }
            let size = usize::try_from(deck_count).map_err(|_| EngineError::Invariant("a deck size"))?;
            let mut order: Vec<Option<String>> = vec![None; size];
            let fixed = list(view, "deckKnowledge")
                .iter()
                .find(|k| text(k, "/deckSeat") == seat)
                .map_or(&[][..], |k| list(k, "knownPositions"));
            for entry in fixed {
                let slot = count(entry.get("position"))
                    .and_then(|p| usize::try_from(p).ok())
                    .and_then(|p| order.get_mut(p))
                    .filter(|slot| slot.is_none());
                let Some(slot) = slot else {
                    return reject("Invalid authorized deck observation.");
                };
                let id = text(entry, "/definitionId");
                let Some(index) = hidden.iter().position(|known| known == id) else {
                    return reject("Authorized deck observation contradicts the public prior.");
                };
                hidden.remove(index);
                *slot = Some(engine.make_instance(&seat, id, ZoneName::Deck)?);
            }
            let mut draw = || hidden.pop().ok_or(EngineError::Invariant("the hidden cards ran out"));
            for _ in 0..hand_count {
                let id = draw()?;
                engine.make_instance(&seat, &id, ZoneName::Hand)?;
            }
            let mut filled = Vec::with_capacity(size);
            for slot in order {
                filled.push(match slot {
                    Some(instance) => instance,
                    None => {
                        let id = draw()?;
                        engine.make_instance(&seat, &id, ZoneName::Deck)?
                    }
                });
            }
            engine.set_deck_order(&seat, filled)?;
            if !fixed.is_empty() {
                knowledge.insert(seat, Value::Array(fixed.to_vec()));
            }
        }
        if !knowledge.is_empty() {
            let mut base = wire(&engine.state)?;
            if let Some(state) = base.as_object_mut() {
                let mut observers = Map::new();
                observers.insert(recipient.clone(), Value::Object(knowledge));
                state.insert("deckObservations".into(), Value::Object(observers));
            }
            *engine.state = MatchState::from_value(base).map_err(invalid)?;
        }
        let replayed = engine.project(&recipient)?;
        if let Some(path) = first_difference(&observation(view), &observation(&replayed), "observation") {
            return reject(format!("Reconstructed view differs at {path}."));
        }
        Ok(*engine.state)
    }
}
