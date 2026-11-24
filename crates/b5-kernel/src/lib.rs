//! Resident state and command admission for the offline migration harness.
//! The gameplay executor is a separate responsibility.

#![forbid(unsafe_code)]

pub mod card_rules;
mod deck_validation;
pub mod engine;
mod event_finalization;
pub mod influence_payment;
mod match_random;
pub mod model;
mod resident_ability_actions;
mod resident_action_start;
mod resident_aftermath;
mod resident_attack;
mod resident_babylon_four;
mod resident_basic_action;
mod resident_conflict_resolution;
mod resident_credit_chip;
mod resident_crusade;
mod resident_damage;
mod resident_decks;
mod resident_declaration;
mod resident_discard_order;
mod resident_draw;
mod resident_entry_choices;
mod resident_event;
mod resident_finish;
mod resident_fleet_mode;
mod resident_leadership;
mod resident_opening;
mod resident_participation;
mod resident_replacement;
mod resident_replay;
mod resident_resolution_vote;
mod resident_row;
mod resident_rule_choice;
mod resident_setup;
mod resident_sponsorship;
mod resident_turn_one;
mod resident_visibility;
mod resident_vote_contingency;
mod resident_war_settlement;
mod resident_world;

pub use resident_finish::{FinishedMatchView, ResidentCommand};
pub use resident_replay::{ReplayAudience, ReplayExport};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::{collections::HashMap, error::Error, fmt};

const SNAPSHOT_SCHEMA_VERSION: u64 = 1;
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

#[cfg(feature = "node")]
mod node;

#[derive(Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum CommandDisposition {
    Execute = 0,
    Duplicate = 1,
    Stale = 2,
}

pub fn classify_command<V: PartialEq>(
    has_receipt: bool,
    version: &V,
    expected: &V,
) -> CommandDisposition {
    if has_receipt {
        CommandDisposition::Duplicate
    } else if version == expected {
        CommandDisposition::Execute
    } else {
        CommandDisposition::Stale
    }
}

#[derive(Debug)]
pub enum KernelError {
    Json(serde_json::Error),
    InvalidSnapshot(&'static str),
    InvalidCommandId,
    WrongMatch,
    ReconstructionPending,
    UnknownReconstructionRecipient,
    UnknownVisibilityRecipient,
}

impl fmt::Display for KernelError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Json(error) => error.fmt(formatter),
            Self::InvalidSnapshot(field) => {
                write!(formatter, "invalid or unsupported snapshot field: {field}")
            }
            Self::InvalidCommandId => formatter.write_str("unsupported command ID"),
            Self::WrongMatch => formatter.write_str("command names a different match"),
            Self::ReconstructionPending => {
                formatter.write_str("Reconstruction visibility requires a quiet state.")
            }
            Self::UnknownReconstructionRecipient => {
                formatter.write_str("Unknown reconstruction recipient.")
            }
            Self::UnknownVisibilityRecipient => {
                formatter.write_str("Unknown visibility recipient.")
            }
        }
    }
}

impl Error for KernelError {}
impl From<serde_json::Error> for KernelError {
    fn from(error: serde_json::Error) -> Self {
        Self::Json(error)
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandHeader {
    pub command_id: String,
    pub expected_version: u64,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DecisionStamp<'a> {
    pub version: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decision_id: Option<&'a str>,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum Admission {
    Recorded { result: Value },
    NeedsGameplay,
}

/// Holds the JSON-compatible checkpoint without normalizing fields the Rust
/// rules implementation does not own yet. This API is for trusted saves.
pub struct ResidentMatch {
    snapshot: Value,
    version: u64,
    event_catalog: Option<Map<String, Value>>,
    deck_catalog_order: Option<HashMap<String, usize>>,
    sinclair_identity_keys: Option<Vec<String>>,
    discard_execution: Option<resident_discard_order::DiscardExecution>,
}

impl ResidentMatch {
    pub fn from_json(input: &str) -> Result<Self, KernelError> {
        Self::from_value(serde_json::from_str(input)?)
    }

    pub fn from_value(snapshot: Value) -> Result<Self, KernelError> {
        if !snapshot["matchId"]
            .as_str()
            .is_some_and(|id| !id.is_empty())
        {
            return Err(KernelError::InvalidSnapshot("matchId"));
        }
        if snapshot["manifest"]["schemaVersion"].as_u64() != Some(SNAPSHOT_SCHEMA_VERSION) {
            return Err(KernelError::InvalidSnapshot("manifest.schemaVersion"));
        }
        let version = snapshot["version"]
            .as_u64()
            .filter(|version| *version <= MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("version"))?;
        if !snapshot["receipts"]
            .as_object()
            .is_some_and(|receipts| receipts.values().all(Value::is_object))
        {
            return Err(KernelError::InvalidSnapshot("receipts"));
        }
        match snapshot.get("pending") {
            Some(Value::Null) => {}
            Some(pending) if pending["decisionId"].is_string() => {}
            _ => return Err(KernelError::InvalidSnapshot("pending")),
        }
        Ok(Self {
            snapshot,
            version,
            event_catalog: None,
            deck_catalog_order: None,
            sinclair_identity_keys: None,
            discard_execution: None,
        })
    }

    pub fn decision_stamp(&self) -> DecisionStamp<'_> {
        DecisionStamp {
            version: self.version,
            decision_id: self.snapshot["pending"]["decisionId"].as_str(),
        }
    }

    pub fn snapshot(&self) -> &Value {
        &self.snapshot
    }

    /// Return a saved receipt before checking the current version. This matches
    /// the TypeScript retry contract, including retrying a recorded rejection.
    pub fn admit(&mut self, command: &CommandHeader) -> Result<Admission, KernelError> {
        let id = &command.command_id;
        // The offline harness only admits application-generated ID forms.
        if !id.contains('-') || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return Err(KernelError::InvalidCommandId);
        }
        let receipts = self.snapshot["receipts"]
            .as_object_mut()
            .expect("validated at load");
        let prior = receipts.get(id);
        match classify_command(prior.is_some(), &self.version, &command.expected_version) {
            CommandDisposition::Duplicate => {
                return Ok(Admission::Recorded {
                    result: prior.expect("duplicate has a receipt").clone(),
                });
            }
            CommandDisposition::Execute => return Ok(Admission::NeedsGameplay),
            CommandDisposition::Stale => {}
        }
        let result = json!({
            "ok": false, "commandId": id, "version": self.version,
            "error": { "code": "stale-version", "message": "The match has moved on. Refresh and try again." },
            "events": [],
        });
        receipts.insert(id.clone(), result.clone());
        Ok(Admission::Recorded { result })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unsupported_schema_and_invalid_checkpoint_are_rejected() {
        let checkpoint = json!({"manifest":{"schemaVersion":1},"matchId":"a","version":4,"receipts":{},"pending":null});
        assert!(ResidentMatch::from_value(checkpoint.clone()).is_ok());
        for (key, invalid) in [
            ("manifest", json!({"schemaVersion":2})),
            ("receipts", json!([])),
            ("version", json!(MAX_SAFE_INTEGER + 1)),
            ("pending", json!({})),
        ] {
            let mut invalid_checkpoint = checkpoint.clone();
            invalid_checkpoint[key] = invalid;
            assert!(
                ResidentMatch::from_value(invalid_checkpoint).is_err(),
                "{key}"
            );
        }
    }
}
mod resident_corporation_payment;
