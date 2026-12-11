//! Resident state and command admission for the offline migration harness.
//! The gameplay executor is a separate responsibility.

#![forbid(unsafe_code)]

pub mod agent;
pub mod card_rules;
#[cfg(feature = "resident")]
mod deck_validation;
pub mod engine;
#[cfg(feature = "resident")]
mod event_finalization;
pub mod influence_payment;
pub mod match_host;
#[cfg(feature = "resident")]
mod match_random;
pub mod model;
#[cfg(feature = "resident")]
#[expect(clippy::allow_attributes, clippy::allow_attributes_without_reason, clippy::indexing_slicing, clippy::integer_division, clippy::wildcard_enum_match_arm, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_ability_actions;
#[cfg(feature = "resident")]
#[expect(clippy::cast_possible_wrap, clippy::collapsible_if, clippy::expect_used, clippy::indexing_slicing, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
#[cfg_attr(test, expect(clippy::items_after_test_module, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)"))]
mod resident_action_start;
#[cfg(feature = "resident")]
#[expect(clippy::cmp_owned, clippy::indexing_slicing, clippy::too_many_arguments, clippy::unnecessary_lazy_evaluations, unused_qualifications, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
#[cfg_attr(test, expect(clippy::items_after_test_module, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)"))]
mod resident_aftermath;
#[cfg(feature = "resident")]
#[expect(clippy::collapsible_if, clippy::indexing_slicing, clippy::too_many_arguments, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_attack;
#[cfg(feature = "resident")]
#[expect(clippy::allow_attributes, clippy::allow_attributes_without_reason, clippy::indexing_slicing, clippy::wildcard_enum_match_arm, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_babylon_four;
#[cfg(feature = "resident")]
#[expect(clippy::cast_possible_truncation, clippy::cast_possible_wrap, clippy::cast_sign_loss, clippy::collapsible_if, clippy::expect_used, clippy::indexing_slicing, clippy::integer_division, clippy::needless_borrow, clippy::too_many_arguments, clippy::unnecessary_lazy_evaluations, clippy::unnecessary_to_owned, clippy::wildcard_enum_match_arm, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_basic_action;
#[cfg(feature = "resident")]
#[expect(clippy::collapsible_if, clippy::expect_used, clippy::if_same_then_else, clippy::indexing_slicing, clippy::integer_division, clippy::type_complexity, clippy::unnecessary_lazy_evaluations, clippy::wildcard_enum_match_arm, unused_qualifications, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_conflict_resolution;
#[cfg(feature = "resident")]
#[expect(clippy::indexing_slicing, clippy::unnecessary_lazy_evaluations, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_credit_chip;
#[cfg(feature = "resident")]
#[expect(clippy::indexing_slicing, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_crusade;
#[cfg(feature = "resident")]
#[expect(clippy::expect_used, clippy::indexing_slicing, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_damage;
#[cfg(feature = "resident")]
#[expect(clippy::expect_used, clippy::indexing_slicing, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_decks;
#[cfg(feature = "resident")]
#[expect(clippy::collapsible_if, clippy::expect_used, clippy::indexing_slicing, clippy::unnecessary_lazy_evaluations, clippy::wildcard_enum_match_arm, unused_qualifications, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_declaration;
#[cfg(feature = "resident")]
#[expect(clippy::indexing_slicing, clippy::unnecessary_lazy_evaluations, clippy::useless_conversion, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_discard_order;
#[cfg(feature = "resident")]
#[expect(clippy::expect_used, clippy::indexing_slicing, clippy::wildcard_enum_match_arm, unused_qualifications, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_draw;
#[cfg(feature = "resident")]
#[expect(clippy::allow_attributes, clippy::allow_attributes_without_reason, clippy::indexing_slicing, clippy::wildcard_enum_match_arm, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
#[cfg_attr(test, expect(clippy::bool_comparison, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)"))]
mod resident_entry_choices;
#[cfg(feature = "resident")]
#[expect(clippy::bool_comparison, clippy::cast_possible_truncation, clippy::cast_possible_wrap, clippy::collapsible_if, clippy::double_ended_iterator_last, clippy::expect_used, clippy::if_same_then_else, clippy::indexing_slicing, clippy::integer_division, clippy::needless_borrow, clippy::question_mark, clippy::redundant_guards, clippy::single_match, clippy::some_filter, clippy::string_slice, clippy::too_many_arguments, clippy::while_let_on_iterator, clippy::wildcard_enum_match_arm, unused_qualifications, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
#[cfg_attr(test, expect(clippy::bool_assert_comparison, clippy::unnecessary_lazy_evaluations, clippy::useless_vec, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)"))]
mod resident_event;
#[cfg(feature = "resident")]
#[expect(clippy::collapsible_if, clippy::expect_used, clippy::indexing_slicing, clippy::print_stderr, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_finish;
#[cfg(feature = "resident")]
#[expect(clippy::indexing_slicing, clippy::wildcard_enum_match_arm, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_fleet_mode;
#[cfg(feature = "resident")]
#[expect(clippy::indexing_slicing, clippy::unnecessary_lazy_evaluations, clippy::wildcard_enum_match_arm, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_leadership;
#[cfg(feature = "resident")]
#[expect(clippy::collapsible_if, clippy::expect_used, clippy::indexing_slicing, clippy::wildcard_enum_match_arm, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_opening;
#[cfg(feature = "resident")]
#[expect(clippy::collapsible_if, clippy::indexing_slicing, clippy::integer_division, clippy::too_many_arguments, clippy::unnecessary_lazy_evaluations, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_participation;
#[cfg(feature = "resident")]
#[expect(clippy::indexing_slicing, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_replacement;
#[cfg(feature = "resident")]
#[expect(clippy::indexing_slicing, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_replay;
#[cfg(feature = "resident")]
#[expect(clippy::allow_attributes, clippy::allow_attributes_without_reason, clippy::indexing_slicing, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_resolution_vote;
#[cfg(feature = "resident")]
#[cfg_attr(test, expect(clippy::unnecessary_lazy_evaluations, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)"))]
mod resident_row;
#[cfg(feature = "resident")]
#[expect(clippy::indexing_slicing, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_rule_choice;
#[cfg(feature = "resident")]
#[expect(clippy::cast_possible_wrap, clippy::expect_used, clippy::indexing_slicing, clippy::op_ref, clippy::unnecessary_lazy_evaluations, clippy::wildcard_enum_match_arm, unused_qualifications, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_setup;
#[cfg(feature = "resident")]
#[expect(clippy::expect_used, clippy::indexing_slicing, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_sponsorship;
#[cfg(feature = "resident")]
#[expect(clippy::cast_possible_wrap, clippy::collapsible_if, clippy::expect_used, clippy::indexing_slicing, clippy::unnecessary_lazy_evaluations, clippy::wildcard_enum_match_arm, unused_qualifications, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_turn_one;
#[cfg(feature = "resident")]
#[expect(clippy::indexing_slicing, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_visibility;
#[cfg(feature = "resident")]
#[expect(clippy::indexing_slicing, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_vote_contingency;
#[cfg(feature = "resident")]
#[expect(clippy::expect_used, clippy::indexing_slicing, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_war_settlement;
#[cfg(feature = "resident")]
#[expect(clippy::indexing_slicing, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
#[cfg_attr(test, expect(clippy::unnecessary_lazy_evaluations, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)"))]
mod resident_world;

#[cfg(feature = "resident")]
pub use resident_finish::{FinishedMatchView, ResidentCommand};
#[cfg(feature = "resident")]
pub use resident_replay::{ReplayAudience, ReplayExport};

#[cfg(feature = "resident")]
use serde::{Deserialize, Serialize};
use serde_json::Value;
#[cfg(feature = "resident")]
use serde_json::{Map, json};
#[cfg(feature = "resident")]
use std::{collections::HashMap, error::Error, fmt};

#[cfg(feature = "resident")]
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

#[cfg(feature = "resident")]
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

#[cfg(feature = "resident")]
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

#[cfg(feature = "resident")]
impl Error for KernelError {}
#[cfg(feature = "resident")]
impl From<serde_json::Error> for KernelError {
    fn from(error: serde_json::Error) -> Self {
        Self::Json(error)
    }
}

#[cfg(feature = "resident")]
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandHeader {
    pub command_id: String,
    pub expected_version: u64,
}

#[cfg(feature = "resident")]
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DecisionStamp<'a> {
    pub version: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decision_id: Option<&'a str>,
}

#[cfg(feature = "resident")]
#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum Admission {
    Recorded { result: Value },
    NeedsGameplay,
}

#[cfg(feature = "resident")]
/// Holds the JSON-compatible checkpoint without normalizing fields the Rust
/// rules implementation does not own yet. This API is for trusted saves.
pub struct ResidentMatch {
    snapshot: Value,
    version: u64,
    /// The registered catalog, shared by every match opened on it (about 3 MB as JSON).
    event_catalog: Option<std::sync::Arc<Map<String, Value>>>,
    deck_catalog_order: Option<HashMap<String, usize>>,
    sinclair_identity_keys: Option<Vec<String>>,
    discard_execution: Option<resident_discard_order::DiscardExecution>,
}

/// `value[key]` without `Index`: the field, or `null` when it is missing or `value` is not an
/// object, as `serde_json` indexing reads it.
pub(crate) fn field<'v>(value: &'v Value, key: &str) -> &'v Value {
    static NULL: Value = Value::Null;
    value.get(key).unwrap_or(&NULL)
}

#[cfg(feature = "resident")]
impl ResidentMatch {
    pub fn from_json(input: &str) -> Result<Self, KernelError> {
        Self::from_value(serde_json::from_str(input)?)
    }

    pub fn from_value(snapshot: Value) -> Result<Self, KernelError> {
        if !field(&snapshot, "matchId")
            .as_str()
            .is_some_and(|id| !id.is_empty())
        {
            return Err(KernelError::InvalidSnapshot("matchId"));
        }
        if field(field(&snapshot, "manifest"), "schemaVersion").as_u64()
            != Some(SNAPSHOT_SCHEMA_VERSION)
        {
            return Err(KernelError::InvalidSnapshot("manifest.schemaVersion"));
        }
        let version = field(&snapshot, "version")
            .as_u64()
            .filter(|version| *version <= MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("version"))?;
        if !field(&snapshot, "receipts")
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
            decision_id: field(field(&self.snapshot, "pending"), "decisionId").as_str(),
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
        let receipts = self
            .snapshot
            .get_mut("receipts")
            .and_then(Value::as_object_mut)
            .ok_or(KernelError::InvalidSnapshot("receipts"))?;
        let prior = receipts.get(id);
        match classify_command(prior.is_some(), &self.version, &command.expected_version) {
            CommandDisposition::Duplicate => {
                return Ok(Admission::Recorded {
                    result: prior
                        .ok_or(KernelError::InvalidSnapshot("receipts"))?
                        .clone(),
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

#[cfg(all(test, feature = "resident"))]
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
#[cfg(feature = "resident")]
#[expect(clippy::indexing_slicing, clippy::manual_saturating_arithmetic, clippy::too_many_arguments, clippy::unnecessary_lazy_evaluations, clippy::wildcard_enum_match_arm, unused_qualifications, reason = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)")]
mod resident_corporation_payment;
