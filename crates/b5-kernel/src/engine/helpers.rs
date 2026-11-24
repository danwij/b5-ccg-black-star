//! Module-level TypeScript helpers the engine methods call, translated where they are first needed.
//! Each names its source with a `// ts:` locator.

use crate::model::{FactionState, MatchState, js};

// ts: activeFactions (packages/engine-kernel/src/model.ts)
/// Seats still in the game: not eliminated and without a forfeit cause (an empty cause is falsy).
pub(crate) fn active_factions(state: &MatchState) -> impl Iterator<Item = &FactionState> {
    state
        .factions
        .iter()
        .filter(|faction| !faction.eliminated && !js::truthy_str(faction.forfeit_cause.as_deref()))
}
