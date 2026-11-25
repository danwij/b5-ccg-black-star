//! Round-trip match states through the typed model and report what does not survive.
//!
//!   model-round-trip <file>...
//!
//! Each file is a `MatchState` checkpoint; a shadow-harness case file, whose `load` or
//! `model-round-trip` snapshot and expected `snapshot` value are checked; or a shadow-harness
//! catalog (`eventCatalog`), whose definitions are checked as `CardDefinition`s. A value passes
//! when it deserializes into the typed model and serializes back to an equal value. Object key order is not
//! compared here; the shadow harness applies the full comparison rule. Exits non-zero when any
//! state fails, after printing each distinct failure with a count and one example file.

#![forbid(unsafe_code)]
#![expect(
    clippy::print_stdout,
    clippy::print_stderr,
    reason = "a command-line tool reports on standard output and error"
)]

use b5_kernel::model::{CardDefinition, MatchState};
use serde_json::Value;
use std::{collections::BTreeMap, error::Error, fs, process::ExitCode};

/// The checkpoints a file holds, with a label for each.
fn states(text: &str) -> Result<Vec<(String, Value)>, Box<dyn Error>> {
    let value: Value = serde_json::from_str(text)?;
    if let Some(catalog) = value.get("eventCatalog").and_then(Value::as_object) {
        return Ok(catalog
            .values()
            .map(|definition| ("definition".to_owned(), definition.clone()))
            .collect());
    }
    let Some(exchanges) = value.get("exchanges").and_then(Value::as_array) else {
        return Ok(vec![("state".to_owned(), value)]);
    };
    let mut found = Vec::new();
    for exchange in exchanges {
        let (label, pointer) = match exchange.pointer("/request/op").and_then(Value::as_str) {
            Some("load") => ("load", "/request/snapshot"),
            Some("model-round-trip") => ("model", "/request/snapshot"),
            Some("snapshot") => ("after", "/expected/value"),
            _ => continue,
        };
        if let Some(snapshot) = exchange.pointer(pointer) {
            found.push((label.to_owned(), snapshot.clone()));
        }
    }
    Ok(found)
}

/// The first path at which two values differ, ignoring object key order.
fn first_difference(expected: &Value, actual: &Value, path: &str) -> Option<String> {
    match (expected, actual) {
        (Value::Object(left), Value::Object(right)) => {
            for (key, value) in left {
                let at = format!("{path}.{key}");
                match right.get(key) {
                    Some(other) => {
                        if let Some(found) = first_difference(value, other, &at) {
                            return Some(found);
                        }
                    }
                    None => return Some(format!("{at} missing after the round trip")),
                }
            }
            right
                .keys()
                .find(|key| !left.contains_key(*key))
                .map(|key| format!("{path}.{key} added by the round trip"))
        }
        (Value::Array(left), Value::Array(right)) => {
            if left.len() != right.len() {
                return Some(format!("{path} length {} != {}", left.len(), right.len()));
            }
            left.iter()
                .zip(right)
                .enumerate()
                .find_map(|(index, (a, b))| first_difference(a, b, &format!("{path}[{index}]")))
        }
        (Value::Number(left), Value::Number(right)) => {
            (left.as_f64() != right.as_f64()).then(|| format!("{path}: {left} != {right}"))
        }
        _ => (expected != actual).then(|| format!("{path}: {expected} != {actual}")),
    }
}

/// Replace array indexes so failures at the same position group together.
fn pattern(message: &str) -> String {
    let mut out = String::with_capacity(message.len());
    let mut in_index = false;
    for character in message.chars() {
        match character {
            '[' => {
                in_index = true;
                out.push_str("[]");
            }
            ']' if in_index => in_index = false,
            _ if in_index => {}
            _ => out.push(character),
        }
    }
    out
}

/// serde reports no path for a load error, so find the state field that holds it: the first
/// top-level field whose removal makes the original error go away.
fn locate(value: &Value, error: &str) -> Option<String> {
    let fields = value.as_object()?;
    fields.keys().find_map(|key| {
        let mut without = fields.clone();
        without.shift_remove(key);
        let still = MatchState::from_value(Value::Object(without))
            .err()
            .is_some_and(|other| other.to_string() == error);
        (!still).then(|| key.clone())
    })
}

fn check_definition(value: Value) -> Result<(), String> {
    let definition: CardDefinition = serde_json::from_value(value.clone())
        .map_err(|error| format!("definition load: {error}"))?;
    let exported =
        serde_json::to_value(definition).map_err(|error| format!("definition export: {error}"))?;
    match first_difference(&value, &exported, "definition") {
        Some(difference) => Err(format!("definition differs: {difference}")),
        None => Ok(()),
    }
}

fn check(value: Value) -> Result<(), String> {
    let model = MatchState::from_value(value.clone()).map_err(|error| {
        let message = error.to_string();
        match locate(&value, &message) {
            Some(field) => format!("load: state.{field}: {message}"),
            None => format!("load: {message}"),
        }
    })?;
    let exported = model
        .to_value()
        .map_err(|error| format!("export: {error}"))?;
    match first_difference(&value, &exported, "state") {
        Some(difference) => Err(format!("differs: {difference}")),
        None => Ok(()),
    }
}

fn run() -> Result<bool, Box<dyn Error>> {
    let files: Vec<String> = std::env::args().skip(1).collect();
    if files.is_empty() {
        return Err("usage: model-round-trip <state or case file>...".into());
    }
    let mut checked = 0usize;
    let mut failures: BTreeMap<String, (usize, String)> = BTreeMap::new();
    for file in &files {
        let text = fs::read_to_string(file).map_err(|error| format!("{file}: {error}"))?;
        for (label, value) in states(&text).map_err(|error| format!("{file}: {error}"))? {
            checked += 1;
            let outcome = if label == "definition" {
                check_definition(value)
            } else {
                check(value)
            };
            if let Err(message) = outcome {
                let entry = failures
                    .entry(pattern(&message))
                    .or_insert_with(|| (0, format!("{file} ({label})")));
                entry.0 += 1;
            }
        }
    }
    let failed: usize = failures.values().map(|(count, _)| count).sum();
    println!(
        "{checked} states from {} files: {} passed, {failed} failed",
        files.len(),
        checked - failed
    );
    let mut ordered: Vec<_> = failures.into_iter().collect();
    ordered.sort_by(|a, b| b.1.0.cmp(&a.1.0).then_with(|| a.0.cmp(&b.0)));
    for (message, (count, example)) in ordered {
        println!("{count:>6}  {message}\n        e.g. {example}");
    }
    Ok(failed == 0)
}

fn main() -> ExitCode {
    match run() {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::from(2)
        }
    }
}
