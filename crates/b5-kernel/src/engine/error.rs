//! How translated engine methods fail. A TypeScript `throw new Error(message)` is
//! [`EngineError::Rejected`], propagated with `?`. A path the port has not translated yet is
//! [`EngineError::Unsupported`]: it fails loudly, and the harness counts it apart from
//! divergences. The control-flow classes of `apply` join this type when `apply` is translated.

use std::{error::Error, fmt};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EngineError {
    /// The TypeScript engine throws this message; the command is rejected with it.
    Rejected(String),
    /// The TypeScript engine continues through code the port has not translated yet, named here.
    Unsupported(&'static str),
    /// Content (catalog or rule pack) that the typed model cannot read.
    InvalidContent(String),
}

pub type EngineResult<T> = Result<T, EngineError>;

impl fmt::Display for EngineError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rejected(message) => formatter.write_str(message),
            Self::Unsupported(path) => write!(formatter, "not translated yet: {path}"),
            Self::InvalidContent(reason) => write!(formatter, "invalid content: {reason}"),
        }
    }
}

impl Error for EngineError {}
