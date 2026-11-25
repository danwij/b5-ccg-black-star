//! Module-level TypeScript helpers the engine methods call, translated where they are first needed.
//! Each names its source with a `// ts:` locator. The TypeScript read-scope caches
//! (`withProjectionStatCache`, `scopedCardBehavior`) only memoize within a read, so translations
//! compute directly.

use super::error::{EngineError, EngineResult};
use crate::model::{CardInstance, FactionState, JsNumber, JsRecord, MatchState, ZoneName, js};
use serde::de::DeserializeOwned;
use serde_json::Value;

/// A TypeScript object literal read as its declared type. Literals of types with many optional
/// fields are written as JSON so the result has exactly the fields the literal names.
pub(crate) fn literal<T: DeserializeOwned>(value: Value) -> EngineResult<T> {
    serde_json::from_value(value)
        .map_err(|error| EngineError::Unrepresentable(format!("object literal: {error}")))
}

/// A number stored into a census-typed `i64` field; anything else the model cannot hold.
/// `list[index]` for an index the caller took from the same list (`0..len`, `position`): an
/// out-of-range index is a broken invariant, reported instead of a panic.
pub(crate) fn at<'l, T>(list: &'l [T], index: usize, what: &'static str) -> EngineResult<&'l T> {
    list.get(index).ok_or(EngineError::Invariant(what))
}

/// `array.length` as the `i64` the typed model stores; a length beyond `i64` is a broken invariant.
pub(crate) fn length_i64(length: usize, what: &'static str) -> EngineResult<i64> {
    i64::try_from(length).map_err(|_| EngineError::Invariant(what))
}

/// [`at`] for writing.
pub(crate) fn at_mut<'l, T>(
    list: &'l mut [T],
    index: usize,
    what: &'static str,
) -> EngineResult<&'l mut T> {
    list.get_mut(index).ok_or(EngineError::Invariant(what))
}

pub(crate) fn safe_integer(value: f64, field: &str) -> EngineResult<i64> {
    JsNumber(value).to_safe_integer().ok_or_else(|| {
        EngineError::Unrepresentable(format!("{field} would hold {value}, not a safe integer"))
    })
}

// ts: Engine.inPlay, as a free function for code that holds the state mutably.
pub(crate) fn card_in_play(card: &CardInstance) -> bool {
    matches!(
        card.zone,
        ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
    )
}

// ts: faction (packages/engine-kernel/src/stats.ts)
pub(crate) fn faction<'a>(state: &'a MatchState, seat_id: &str) -> EngineResult<&'a FactionState> {
    state
        .factions
        .iter()
        .find(|entry| entry.seat_id == seat_id)
        .ok_or_else(|| EngineError::Rejected(format!("Unknown seat {seat_id}")))
}

// ts: controlled (packages/engine-kernel/src/stats.ts), without its zone filter
/// The cards a seat controls, in instance order; uncontrolled globals belong to no seat.
pub(crate) fn controlled<'a>(
    instances: &'a JsRecord<CardInstance>,
    seat_id: &str,
) -> impl Iterator<Item = &'a CardInstance> {
    instances.values().filter(move |card| {
        card.uncontrolled_global != Some(true) && card.controller_seat == seat_id
    })
}

// ts: activeFactions (packages/engine-kernel/src/model.ts)
/// Seats still in the game: not eliminated and without a forfeit cause (an empty cause is falsy).
pub(crate) fn active_factions(state: &MatchState) -> impl Iterator<Item = &FactionState> {
    state
        .factions
        .iter()
        .filter(|faction| !faction.eliminated && !js::truthy_str(faction.forfeit_cause.as_deref()))
}

// ts: actionActive (packages/engine-kernel/src/action-lifetime.ts)
/// An action with no ID is always active; otherwise it must be recorded, not canceled or stopped.
pub(crate) fn action_active(state: &MatchState, id: Option<&str>) -> bool {
    let Some(id) = id.filter(|id| !id.is_empty()) else {
        return true;
    };
    state
        .source_actions
        .iter()
        .flatten()
        .any(|action| action.id == id && !action.canceled && !action.stopped.unwrap_or(false))
}
