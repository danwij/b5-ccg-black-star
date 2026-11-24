//! Module-level TypeScript helpers the engine methods call, translated where they are first needed.
//! Each names its source with a `// ts:` locator. The TypeScript read-scope caches
//! (`withProjectionStatCache`, `scopedCardBehavior`) only memoize within a read, so translations
//! compute directly.

use crate::model::{FactionState, MatchState, js};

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
