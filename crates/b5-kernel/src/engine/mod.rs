//! The structural port of the TypeScript `Engine` (Rust port plan, phase 1 step 6).
//!
//! Each method is translated from its method packet (`node tools/kernel-parity/method-packets.mjs`),
//! keeps the TypeScript name in snake_case, and carries a `// ts: Engine.<name>` locator. The
//! conventions are in the crate README under "Structural engine conventions". Translated read-only
//! methods are checked against TypeScript by the shadow harness's query probes (see [`probe`]).

mod agenda;
mod agenda_rounds;
mod behavior;
mod blanking;
pub mod content;
mod continuity;
mod definitions;
pub mod error;
mod helpers;
pub mod probe;
mod queries;

use crate::model::MatchState;
use content::Content;
use std::sync::Arc;

/// The engine: the typed match state, the shared read-only content and the command context. A
/// what-if engine is a clone; the content is shared.
#[derive(Debug, Clone)]
pub struct Engine {
    pub state: MatchState,
    pub content: Arc<Content>,
    pub(crate) context: CommandContext,
}

/// Engine fields TypeScript sets only while a command step runs. They are not part of the match
/// state, so a snapshot never carries them, and they are empty between commands. Each field keeps
/// its TypeScript name in snake case and gains a translation with the first method that sets it.
#[derive(Debug, Clone, Default)]
pub(crate) struct CommandContext {
    /// ts: Engine.entryPromotionRumorEntering: the Rumor Mongers target while it enters play.
    pub(crate) entry_promotion_rumor_entering: Option<String>,
}

impl Engine {
    pub fn new(state: MatchState, content: Arc<Content>) -> Self {
        Self {
            state,
            content,
            context: CommandContext::default(),
        }
    }
}
