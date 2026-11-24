//! The structural port of the TypeScript `Engine` (Rust port plan, phase 1 step 6).
//!
//! Each method is translated from its method packet (`node tools/kernel-parity/method-packets.mjs`),
//! keeps the TypeScript name in snake_case, and carries a `// ts: Engine.<name>` locator. The
//! conventions are in the crate README under "Structural engine conventions". Translated read-only
//! methods are checked against TypeScript by the shadow harness's query probes (see [`probe`]).

mod blanking;
pub mod content;
mod definitions;
pub mod error;
mod helpers;
pub mod probe;
mod queries;

use crate::model::MatchState;
use content::Content;
use std::sync::Arc;

/// The engine: the typed match state, the shared read-only content and, as methods need it, the
/// command context. A what-if engine is a clone; the content is shared.
#[derive(Debug, Clone)]
pub struct Engine {
    pub state: MatchState,
    pub content: Arc<Content>,
}

impl Engine {
    pub fn new(state: MatchState, content: Arc<Content>) -> Self {
        Self { state, content }
    }
}
