//! The structural port of the TypeScript `Engine` (Rust port plan, phase 1 step 6).
//!
//! Each method is translated from its method packet (`node tools/kernel-parity/method-packets.mjs`),
//! keeps the TypeScript name in snake_case, and carries a `// ts: Engine.<name>` locator. The
//! conventions are in the crate README under "Structural engine conventions". Translated read-only
//! methods are checked against TypeScript by the shadow harness's query probes (see [`probe`]).

mod helpers;
pub mod probe;
mod queries;

use crate::model::MatchState;

/// The engine: the typed match state and, as methods need them, the command context and the
/// shared read-only dependencies. A what-if engine is a clone.
#[derive(Debug, Clone)]
pub struct Engine {
    pub state: MatchState,
}

impl Engine {
    pub fn new(state: MatchState) -> Self {
        Self { state }
    }
}
