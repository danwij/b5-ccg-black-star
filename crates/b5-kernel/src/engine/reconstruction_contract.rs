//! The reconstruction contract and the deck-knowledge reads over a seat's observation. Both see only
//! what the recipient may see.

use super::{Engine, error::{EngineError, EngineResult}, attack_choices::rejected, proj_deck_knowledge::{KnownCard, remaining_deck_knowledge}};
use crate::model::{DeckKnowledge, MatchState, ZoneName};
use serde_json::{Map, Value, json};

const SCHEMA: &str = "b5.seat-reconstruction.v1";
const POLICY: &str = "stop-before-unknown-transition";
const PUBLIC_REASON: &str =
    "Explicit public rule data is available; hidden transitions remain outside the reconstruction.";
const UNAVAILABLE_REASON: &str = "SeatObservation does not certify a complete reconstruction of this section.";
const EVIDENCE: [&str; 7] = [
    "instance-generations", "base-stats-and-modifiers", "action-lifetimes", "conflict-commitments",
    "turn-rules-and-relations", "usage-and-history", "pending-continuation",
];

fn list<'v>(value: &'v Value, key: &str) -> &'v [Value] {
    value.get(key).and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

fn hidden(card: &Value) -> bool {
    card.get("hidden") == Some(&Value::Bool(true))
}

/// `structuredClone` of the named fields; a missing one stays missing.
fn renamed(source: &Value, fields: &[(&str, &str)]) -> Map<String, Value> {
    fields.iter().filter_map(|(to, from)| Some(((*to).to_owned(), source.get(from)?.clone()))).collect()
}

// ts: hasPublicEvidence (reconstruction-contract.ts)
fn has_public_evidence(packet: Option<&Value>) -> bool {
    let Some(packet) = packet else { return false };
    let filled = |key: &str| packet.get(key).is_some_and(|value| value.is_object() || value.is_array());
    packet.get("schema").is_some_and(|schema| schema == "b5.public-state.v1")
        && filled("binding")
        && filled("manifest")
        && packet.get("world").is_some_and(Value::is_object)
        && ["/cards", "/factions", "/conflicts", "/history/usedUnique", "/history/everEnteredNames"]
            .iter().all(|path| packet.pointer(path).is_some_and(Value::is_array))
        && filled("aftermathEffects")
        && filled("unknown")
        && packet.get("continuation").and_then(Value::as_str)
            .is_some_and(|continuation| ["ordinary-action", "boundary", "none"].contains(&continuation))
}

// ts: captureReconstructionContract (reconstruction-contract.ts), with createPlanningContext
pub(super) fn capture_reconstruction_contract(view: &Value, public_state: Option<&Value>) -> EngineResult<Value> {
    let recipient = view.get("recipient").unwrap_or(&Value::Null);
    let version = view.get("version").unwrap_or(&Value::Null);
    let manifest = view.pointer("/manifest/manifestHash").unwrap_or(&Value::Null);
    let decision_id = view.pointer("/pending/decisionId").unwrap_or(&Value::Null);
    if let Some(packet) = public_state {
        let bound = |key: &str| packet.pointer(&format!("/binding/{key}")).unwrap_or(&Value::Null);
        if !has_public_evidence(Some(packet))
            || bound("recipient") != recipient
            || bound("version") != version
            || bound("manifestHash") != manifest
            || bound("decisionId") != decision_id
        {
            return rejected("Public reconstruction binding mismatch.");
        }
    }
    if !list(view, "factions").iter().any(|seat| seat.get("seatId") == Some(recipient)) {
        return rejected("Planning requires a seated recipient.");
    }
    let decision = view.pointer("/pending/decision").filter(|decision| {
        decision.get("chooserSeat") == Some(recipient) && decision.get("decisionId") == Some(decision_id)
    });
    let Some(decision) = decision else {
        return rejected("Planning requires a current authorized decision.");
    };
    let hand = list(view, "hand");
    if hand.iter().any(|card| card.get("ownerSeat") != Some(recipient) || hidden(card)) {
        return rejected("Invalid private hand projection.");
    }
    let mut refs: Vec<&Value> = Vec::new();
    let (mut public_cards, mut private_hand) = (Vec::new(), Vec::new());
    for card in list(view, "cards").iter().chain(hand).filter(|card| !hidden(card)) {
        let reference = card.get("viewRef").unwrap_or(&Value::Null);
        if refs.contains(&reference) {
            return rejected("Duplicate visible card reference.");
        }
        refs.push(reference);
        let known = Value::Object(renamed(card, &[
            ("ref", "viewRef"), ("definitionId", "definitionId"), ("owner", "ownerSeat"),
            ("controller", "controllerSeat"), ("zone", "zone"), ("rotated", "rotated"),
            ("neutralized", "neutralized"), ("normalDamage", "normalDamage"), ("severeDamage", "severeDamage"),
            ("abilities", "abilities"), ("marks", "marks"),
        ]));
        if hand.iter().any(|held| held.get("viewRef") == Some(reference)) {
            private_hand.push(known);
        } else {
            public_cards.push(known);
        }
    }
    let counts = |key: &str| view.get(key).cloned().unwrap_or_else(|| json!({}));
    let (hands, decks) = (counts("opponentHandCounts"), counts("deckCounts"));
    if [&hands, &decks].into_iter().filter_map(Value::as_object).flat_map(Map::values)
        .any(|count| count.as_i64().is_none_or(|count| count < 0))
    {
        return rejected("Invalid unknown-card count.");
    }
    let conflicts: Vec<Value> = list(view, "conflicts").iter().filter(|conflict| {
        conflict.get("faceDown") != Some(&Value::Bool(true))
            && conflict.get("status").is_some_and(|status| status == "initiated")
            && conflict.get("currentStrength").is_some_and(Value::is_object)
    }).map(|conflict| Value::Object(renamed(conflict, &[
        ("id", "id"), ("initiator", "initiatorSeat"), ("type", "type"), ("strength", "currentStrength"),
    ]))).collect();
    let mut fidelity = Map::new();
    for key in EVIDENCE {
        let public = public_state.is_some_and(|packet| {
            key != "pending-continuation" || packet.get("continuation").is_none_or(|kind| kind != "boundary")
        });
        fidelity.insert(key.to_owned(), if public {
            json!({"status": "public", "reason": PUBLIC_REASON})
        } else {
            json!({"status": "unavailable", "reason": UNAVAILABLE_REASON})
        });
    }
    let mut contract = json!({
        "schema": SCHEMA,
        "binding": {"recipient": recipient, "manifestHash": manifest, "version": version, "decisionId": decision_id},
        "known": {
            "publicCards": public_cards, "privateHand": private_hand, "conflicts": conflicts,
            "legalFirstActions": list(decision, "options").iter().filter_map(|option| option.get("id")).collect::<Vec<_>>(),
        },
        "unknown": {
            "hands": hands, "decks": decks,
            "concealedInPlay": list(view, "cards").iter().filter(|card| hidden(card)).count(),
        },
        "fidelity": fidelity,
        "uncertaintyPolicy": POLICY,
    });
    if let (Some(packet), Some(fields)) = (public_state, contract.as_object_mut()) {
        fields.insert("publicState".to_owned(), packet.clone());
    }
    Ok(contract)
}

// ts: assessReconstruction (reconstruction-contract.ts)
pub(super) fn assess_reconstruction(contract: &Value, expected: &Value) -> Value {
    const BINDING: [&str; 4] = ["recipient", "manifestHash", "version", "decisionId"];
    let field = |value: &Value, key: &str| value.get(key).cloned().unwrap_or(Value::Null);
    let mut reasons: Vec<String> = Vec::new();
    if contract.get("schema").is_none_or(|schema| schema != SCHEMA) {
        reasons.push("Unsupported reconstruction schema.".to_owned());
    }
    let binding = field(contract, "binding");
    for key in BINDING {
        if field(&binding, key) != field(expected, key) {
            reasons.push(format!("Reconstruction binding mismatch: {key}."));
        }
    }
    if contract.get("uncertaintyPolicy").is_none_or(|policy| policy != POLICY) {
        reasons.push("Unsupported uncertainty policy.".to_owned());
    }
    let packet = contract.get("publicState").filter(|packet| !packet.is_null());
    let evidence = packet.filter(|packet| has_public_evidence(Some(packet)));
    if packet.is_some() && evidence.is_none() {
        reasons.push("Invalid public reconstruction evidence.".to_owned());
    }
    if let Some(packet) = evidence {
        for key in BINDING {
            if field(&field(packet, "binding"), key) != field(&binding, key) {
                reasons.push(format!("Public evidence binding mismatch: {key}."));
            }
        }
    }
    for key in EVIDENCE {
        let status = contract.get("fidelity").and_then(|all| all.get(key)?.get("status")?.as_str());
        if status == Some("public") && evidence.is_some_and(|packet| {
            key != "pending-continuation" || packet.get("continuation").is_none_or(|kind| kind != "boundary")
        }) {
            continue;
        }
        let problem = if status == Some("unavailable") { "Missing" } else { "Unrecognized" };
        reasons.push(format!("{problem} reconstruction evidence: {key}."));
    }
    if reasons.is_empty() {
        reasons.push(
            "Public state is reconstructed; execution still requires a bounded rollout policy for unknown transitions."
                .to_owned(),
        );
    }
    json!({"executable": false, "reasons": reasons})
}

/// `remainingDeckKnowledge` over plain card records; a hidden card, or one without a definition, is not known.
pub(super) fn deck_knowledge_of_records(
    seat: &str,
    submitted: Option<&Value>,
    records: &[Value],
    total_cards: i64,
    known_positions: Option<&Value>,
) -> EngineResult<DeckKnowledge> {
    fn read<T: serde::de::DeserializeOwned>(value: Option<&Value>) -> EngineResult<Option<T>> {
        value.filter(|value| !value.is_null()).map(|value| serde_json::from_value(value.clone())).transpose()
            .map_err(|error| EngineError::Unrepresentable(error.to_string()))
    }
    let text = |card: &Value, key: &str| card.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
    let mut known = Vec::new();
    for card in records.iter().filter(|card| !hidden(card)) {
        known.push(KnownCard {
            view_ref: text(card, "viewRef"),
            owner_seat: text(card, "ownerSeat"),
            zone: read::<ZoneName>(card.get("zone"))?.ok_or(EngineError::Invariant("a known card has a zone"))?,
            definition_id: text(card, "definitionId"),
        });
    }
    let submitted = read(submitted)?;
    let positions: Vec<_> = read(known_positions)?.unwrap_or_default();
    Ok(remaining_deck_knowledge(seat, submitted.as_ref(), &known, total_cards, &positions))
}

// ts: deckKnowledgeFor (deck-knowledge.ts)
pub(super) fn deck_knowledge_for(view: &Value, seat: Option<&str>) -> EngineResult<Option<Value>> {
    let recipient = view.get("recipient").and_then(Value::as_str).unwrap_or_default();
    let seat = seat.unwrap_or(recipient);
    if let Some(known) = list(view, "deckKnowledge").iter()
        .find(|known| known.get("deckSeat").is_some_and(|deck| deck == seat))
    {
        return Ok(Some(known.clone()));
    }
    let Some(submitted) = view.get("ownDeckList").filter(|list| seat == recipient && !list.is_null()) else {
        return Ok(None);
    };
    let records: Vec<Value> = list(view, "cards").iter().chain(list(view, "hand")).cloned().collect();
    let total = view.get("deckCounts").and_then(|counts| counts.get(seat)?.as_i64()).unwrap_or(0);
    let known = deck_knowledge_of_records(seat, Some(submitted), &records, total, None)?;
    serde_json::to_value(known).map(Some).map_err(|error| EngineError::Unrepresentable(error.to_string()))
}

impl Engine {
    // ts: nativePublicState (public-state-reconstruction.ts)
    /// The analysis world of a public packet, rebuilt on a fresh state of the packet's factions.
    pub(super) fn rebuild_public_state(&self, packet: &Value, expected: &Value) -> EngineResult<MatchState> {
        self.fresh_packet_engine(packet)?.reconstruct_public_state(packet, expected)
    }

    /// An engine on the fresh state TypeScript builds for a public packet's factions.
    pub(super) fn fresh_packet_engine(&self, packet: &Value) -> EngineResult<Self> {
        let manifest = packet.get("manifest").cloned().unwrap_or(Value::Null);
        let seats: Vec<Value> = list(packet, "factions").iter().map(|seat| {
            let mut setup = Map::new();
            for key in ["seatId", "factionId", "race", "displayName", "designations"] {
                setup.insert(key.to_owned(), seat.get(key).cloned().unwrap_or(Value::Null));
            }
            Value::Object(setup)
        }).collect();
        let fresh = Self::fresh_match_state("public-state-analysis", &manifest, &seats, 1.0)?;
        Ok(Self::new(fresh, self.content.clone()))
    }
}

/// One entry of `drawPairProbabilities`.
#[derive(serde::Serialize)]
pub(super) struct DrawPair {
    first: String,
    second: String,
    probability: f64,
}

// ts: drawPairProbabilities (deck-knowledge.ts)
/// Two draws without replacement, conditioned on every fixed observed position.
pub(super) fn draw_pair_probabilities(knowledge: &DeckKnowledge) -> Option<Vec<DrawPair>> {
    if !knowledge.composition_exact || knowledge.total_cards < 2 {
        return None;
    }
    let mut pool: indexmap::IndexMap<&str, i64> = knowledge.remaining.as_ref()?.iter()
        .map(|entry| (entry.definition_id.as_str(), entry.count)).collect();
    let mut fixed: std::collections::BTreeMap<i64, &str> = std::collections::BTreeMap::new();
    for known in &knowledge.known_positions {
        if fixed.contains_key(&known.position) || known.position < 0 || known.position >= knowledge.total_cards {
            return None;
        }
        let count = pool.get_mut(known.definition_id.as_str()).filter(|count| **count >= 1)?;
        *count -= 1;
        fixed.insert(known.position, &known.definition_id);
    }
    let unknown: i64 = pool.values().sum();
    if unknown + i64::try_from(fixed.len()).ok()? != knowledge.total_cards {
        return None;
    }
    let (first, second) = (fixed.get(&0).copied(), fixed.get(&1).copied());
    let choices = |known: Option<&'_ str>| -> Vec<(String, i64)> {
        match known {
            Some(id) => vec![(id.to_owned(), 1)],
            None => pool.iter().map(|(id, count)| ((*id).to_owned(), *count)).collect(),
        }
    };
    let mut out = Vec::new();
    for (a, count) in choices(first) {
        if count <= 0 {
            continue;
        }
        let chance = if first.is_some() { 1.0 } else { count as f64 / unknown as f64 };
        for (b, held) in choices(second) {
            let left = held - i64::from(first.is_none() && a == b);
            if second.is_none() && left <= 0 {
                continue;
            }
            let next = if second.is_some() {
                1.0
            } else {
                left as f64 / (unknown - i64::from(first.is_none())) as f64
            };
            out.push(DrawPair { first: a.clone(), second: b, probability: chance * next });
        }
    }
    Some(out)
}
