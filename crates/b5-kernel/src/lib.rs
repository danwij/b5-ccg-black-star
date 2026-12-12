//! The Babylon 5 CCG rules engine. `engine-service` (src/bin) runs it as the server's child process.

#![forbid(unsafe_code)]

pub mod agent;
pub mod card_rules;
pub mod engine;
pub mod influence_payment;
pub mod match_host;
pub mod model;
pub mod service;

use serde_json::Value;

const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

/// `value[key]` without `Index`: the field, or `null` when it is missing or `value` is not an
/// object, as `serde_json` indexing reads it.
pub(crate) fn field<'v>(value: &'v Value, key: &str) -> &'v Value {
    static NULL: Value = Value::Null;
    value.get(key).unwrap_or(&NULL)
}
