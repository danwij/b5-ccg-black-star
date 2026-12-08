//! How translated engine methods fail. A TypeScript `throw new Error(message)` is
//! [`EngineError::Rejected`], propagated with `?`. A path the port has not translated yet is
//! [`EngineError::Unsupported`]: it fails loudly, and the harness counts it apart from
//! divergences. The control-flow classes of `apply` join this type when `apply` is translated.

use crate::model::ArrayIndexKey;
use std::{
    collections::BTreeSet,
    error::Error,
    fmt,
    sync::{Mutex, PoisonError},
};

/// `PaymentApplicationRefused`: who proposed the payment, for which Corporation card and event.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaymentRefusal {
    pub actor: String,
    pub source_id: String,
    pub event_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EngineError {
    /// The TypeScript engine throws this message; the command is rejected with it.
    Rejected(String),
    /// The TypeScript engine continues through code the port has not translated yet, named here.
    Unsupported(&'static str),
    /// Content (catalog or rule pack) that the typed model cannot read.
    InvalidContent(String),
    /// A value TypeScript would store that the typed model cannot hold: a fraction in a field the
    /// census typed `i64`, or an array-index key in a record.
    Unrepresentable(String),
    /// An index or lookup the engine established itself did not hold: a port bug, reported instead
    /// of a panic.
    Invariant(&'static str),
    /// `MonitoredCommandWarning`: the command would breach a monitored agreement. It holds the
    /// action, its assessment, the clock and the public entries; `apply` stages the warning.
    Warned(Box<serde_json::Value>),
    /// No willing player covers a Corporation payment; `apply` offers to abandon or retry it.
    Refused(Box<PaymentRefusal>),
    /// `RuleCommandPaused`: the command waits for a choice; `apply` records it as successful.
    Paused,
    /// `RuleCommandSettled`: a replayed command finished the work of the answering command.
    Settled,
}

pub type EngineResult<T> = Result<T, EngineError>;

impl EngineError {
    /// The text a monitored warning asks its player to confirm.
    pub(crate) fn warning(&self) -> Option<&str> {
        let Self::Warned(warning) = self else { return None };
        warning.pointer("/assessment/warning").and_then(serde_json::Value::as_str)
    }

    /// `Unsupported` naming what is missing, as `path: name`.
    pub(crate) fn unsupported_named(path: &str, name: &str) -> Self {
        // Names come from content and op tags, so the leaked set stays small.
        static PATHS: Mutex<BTreeSet<&'static str>> = Mutex::new(BTreeSet::new());
        let text = format!("{path}: {name}");
        let mut paths = PATHS.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(known) = paths.get(text.as_str()) {
            return Self::Unsupported(known);
        }
        let leaked: &'static str = text.leak();
        paths.insert(leaked);
        Self::Unsupported(leaked)
    }
}

/// Refuse as untranslated when a guard found something, naming it.
pub(crate) fn guard_named(found: Option<&str>, path: &str) -> EngineResult<()> {
    found.map_or(Ok(()), |name| Err(EngineError::unsupported_named(path, name)))
}

impl fmt::Display for EngineError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rejected(message) => formatter.write_str(message),
            Self::Unsupported(path) => write!(formatter, "not translated yet: {path}"),
            Self::InvalidContent(reason) => write!(formatter, "invalid content: {reason}"),
            Self::Unrepresentable(reason) => write!(formatter, "not representable: {reason}"),
            Self::Invariant(what) => write!(formatter, "engine invariant broken: {what}"),
            Self::Warned(_) => formatter.write_str(self.warning().unwrap_or_default()),
            Self::Refused(_) => {
                formatter.write_str("No willing player agreed to cover the proposed application.")
            }
            Self::Paused => formatter.write_str("the command paused for a choice"),
            Self::Settled => formatter.write_str("a replayed command settled the command"),
        }
    }
}

impl From<ArrayIndexKey> for EngineError {
    fn from(error: ArrayIndexKey) -> Self {
        Self::Unrepresentable(error.to_string())
    }
}

impl Error for EngineError {}
