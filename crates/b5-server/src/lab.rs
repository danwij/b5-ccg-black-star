//! The mechanic lab's card lookups (`summarizeMechanic`, `resolveLabCard`) and the visual placement
//! sandbox behind `POST /lab/placement` (`visual-placement.ts`).

use crate::tables::Tables;
use b5_kernel::engine::Engine;
use b5_kernel::engine::visual_placement::PlacementRequest;
use serde_json::{Value, json};
use std::collections::HashSet;

/// The `summarizeMechanic` fields the lab reads; an unknown id gets the empty summary's values.
pub struct Mechanic {
    pub found: bool,
    pub placeable: bool,
    pub playable: Option<String>,
    pub placeable_reason: String,
    pub name: String,
    pub behavior: Option<String>,
    pub coverage: String,
}

pub fn mechanic(tables: &Tables, id: &str) -> Mechanic {
    let Some(summary) = tables.mechanics.get(id) else {
        let note = "No catalog card matches that id.";
        return Mechanic { found: false, placeable: false, playable: None, placeable_reason: note.to_owned(), name: String::new(), behavior: None, coverage: "missing".to_owned() };
    };
    let text = |key: &str| summary.get(key).and_then(Value::as_str).map(str::to_owned);
    Mechanic {
        found: true,
        placeable: summary.get("placeable").and_then(Value::as_bool).unwrap_or(false),
        playable: text("playableDefinitionId"),
        placeable_reason: text("placeableReason").unwrap_or_default(),
        name: text("name").unwrap_or_default(),
        behavior: text("behaviorId"),
        coverage: text("coverage").unwrap_or_default(),
    }
}

/// `visualPlacement`: public catalog state only; an unreadable table is the caller's 400.
pub fn visual_placement(tables: &Tables, body: &Value) -> Result<Value, String> {
    let invalid_table = || "Invalid visual table.".to_owned();
    let source = body.get("sourceId").and_then(Value::as_str).ok_or_else(invalid_table)?;
    let entries = body.get("cards").and_then(Value::as_array).filter(|cards| cards.len() <= 64).ok_or_else(invalid_table)?;
    let mut ids = HashSet::new();
    let mut cards = Vec::new();
    for entry in entries {
        let text = |key: &str| entry.get(key).and_then(Value::as_str);
        let (Some(id), Some(definition), Some(seat), Some(zone)) = (text("id"), text("definitionId"), text("seat"), text("zone")) else {
            return Err("Invalid visual card.".to_owned());
        };
        let attached = entry.get("attachedTo");
        if !ids.insert(id) || !["player", "opponent"].contains(&seat) || !["hand", "table"].contains(&zone) || attached.is_some_and(|value| !value.is_string()) {
            return Err("Invalid visual card.".to_owned());
        }
        let resolved = tables.lab_cards.get(definition).and_then(Value::as_str).unwrap_or(definition);
        let mut card = json!({"id": id, "definitionId": resolved, "seat": seat, "zone": zone, "ambassador": entry.get("ambassador") == Some(&Value::Bool(true))});
        if let (Some(attached), Value::Object(fields)) = (attached, &mut card) {
            fields.insert("attachedTo".to_owned(), attached.clone());
        }
        cards.push(card);
    }
    let request: PlacementRequest = serde_json::from_value(json!({"sourceId": source, "cards": cards})).map_err(|error| error.to_string())?;
    // `previewVisualPlacement`: a fresh two-seat sandbox, each seat's race from its table ambassador.
    let seats: Vec<Value> = ["player", "opponent"]
        .into_iter()
        .map(|seat| {
            let ambassador = cards.iter().find(|card| card.get("seat") == Some(&json!(seat)) && card.get("zone") == Some(&json!("table")) && card.get("ambassador") == Some(&Value::Bool(true)));
            let race = ambassador
                .and_then(|card| card.get("definitionId").and_then(Value::as_str))
                .and_then(|definition| tables.card(definition))
                .and_then(|card| card.get("printedRace").and_then(Value::as_str))
                .filter(|race| !race.is_empty())
                .unwrap_or(if seat == "player" { "Human" } else { "Narn" });
            let name = if seat == "player" { "Your faction" } else { "Opponent faction" };
            json!({"seatId": seat, "factionId": seat, "displayName": name, "designations": [], "race": race})
        })
        .collect();
    let mut state = Engine::fresh_match_state("visual-placement", &tables.visual_manifest, &seats, 1.0).map_err(|error| error.to_string())?;
    state.lab = Some(true);
    Engine::new(state, tables.content.clone()).preview_visual_placement(&request).map_err(|error| error.to_string())
}
