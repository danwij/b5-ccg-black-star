//! The structural port of the TypeScript `Engine` (Rust port plan, phase 1 step 6).
//!
//! Each method is translated from its method packet (`node tools/kernel-parity/method-packets.mjs`),
//! keeps the TypeScript name in snake_case, and carries a `// ts: Engine.<name>` locator. The
//! conventions are in the crate README under "Structural engine conventions". Translated read-only
//! methods are checked against TypeScript by the shadow harness's query probes (see [`probe`]).

mod abilities;
mod agenda;
mod agenda_rounds;
mod behavior;
mod blanking;
mod bookkeeping;
mod command;
pub mod content;
mod continuity;
mod continuity_reconcile;
mod definitions;
pub mod error;
mod helpers;
mod marks;
mod post_dispatch;
pub mod probe;
mod pump;
mod queries;
mod random;
mod ratings;
mod setup;
mod shadow_war;
mod stat_reads;
mod traits;
mod zones;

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
    /// ts: Engine.executingCommand: the command `apply` is running.
    pub(crate) executing_command: Option<ExecutingCommand>,
    /// ts: Engine.commandCheckpoint: the state before the command, for its rollback.
    pub(crate) command_checkpoint: Option<Box<MatchState>>,
    /// ts: Engine.effectApplication: the effect whose recipients are being checked, by source ID.
    pub(crate) effect_application: Option<String>,
    /// ts: Engine.unstuckTransition: Unstuck in Time is moving its own placeholder.
    pub(crate) unstuck_transition: bool,
    /// ts: Engine.discardBatch: discards collected to settle together.
    pub(crate) discard_batch: Option<Vec<String>>,
}

/// ts: the type of `Engine.executingCommand`, with the fields translated methods read so far
/// (`command` joins when `apply` is translated).
#[derive(Debug, Clone)]
pub(crate) struct ExecutingCommand {
    pub(crate) actor: String,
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
