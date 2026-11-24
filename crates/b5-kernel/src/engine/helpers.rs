//! Module-level TypeScript helpers the engine methods call, translated where they are first needed.
//! Each names its source with a `// ts:` locator. The TypeScript read-scope caches
//! (`withProjectionStatCache`, `scopedCardBehavior`) only memoize within a read, so translations
//! compute directly.

use super::error::{EngineError, EngineResult};
use crate::model::{CardInstance, FactionState, MatchState, js};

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
    state: &'a MatchState,
    seat_id: &'a str,
) -> impl Iterator<Item = &'a CardInstance> {
    state.instances.values().filter(move |card| {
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
