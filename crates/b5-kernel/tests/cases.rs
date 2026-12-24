//! Rust harness for engine case files (`packages/rules-fixtures/cases`, see `VOCABULARY.md` there and
//! `docs/conformance-cases-plan.md`). Runs every case test on the structural engine. A step Rust
//! cannot run yet (an untranslated engine path, a seat view, a TypeScript-only helper) makes the test
//! `unsupported`; that is coverage, not a failure. A failed expectation or step fails the test.
//! Needs `packages/rules-fixtures/cases/generated/catalog.json` (`npm run cases:bases`). The report goes
//! to `packages/rules-fixtures/cases/generated/rust-cases.json` (`rust-cases-only.json` for a `B5_CASES_ONLY` run).
//! Options: `B5_CASES_ONLY=heuristic,politics` (files whose name contains any listed text),
//! `B5_CASES_THREADS=n` (workers; default the cores, at most 16), `B5_CASES_RESUME=1` (skip the files
//! listed in `generated/rust-cases-progress.txt`, which every run fills as files finish).
//! `B5_CASES_BASES_DIR` supplies read-only snapshots missing from the checkout's `bases/`.
//! `B5_CASES_OUT` sets the directory for the progress file and report, defaulting to `generated/`.
#![forbid(unsafe_code)]

// Owner-approved allocator trial (2026-12-09); the Node add-on keeps the default allocator.
#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

use b5_kernel::engine::content::Content;
use b5_kernel::engine::error::EngineError;
use b5_kernel::engine::{Engine, NativeOffers, probe};
use b5_kernel::model::{FactionState, MatchCommand, MatchState, ZoneName};
use b5_player::agent::{self, AgentError, AgentInput, DecisionAgent, heuristic::HeuristicAgent, settings::PlayerSettings};
use b5_player::{planner, planner_agent::TurnPlanningAgent};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::error::Error;
use std::path::{Path, PathBuf};
use std::sync::Arc;

#[path = "support/matrix_templates.rs"]
mod matrix_templates;
#[path = "support/regex.rs"]
mod regex;

type Fallible<T> = Result<T, Box<dyn Error>>;

/// Why a test stopped before its end.
enum Stop {
    Unsupported(String),
    Failed(String),
}

impl<E: Error> From<E> for Stop {
    fn from(error: E) -> Self {
        Self::Failed(error.to_string())
    }
}

type Step<T> = Result<T, Stop>;

fn failed<T>(message: impl Into<String>) -> Step<T> {
    Err(Stop::Failed(message.into()))
}

fn unsupported<T>(message: impl Into<String>) -> Step<T> {
    Err(Stop::Unsupported(message.into()))
}

/// Probe methods that answer with card IDs where the TypeScript method returns the cards, as
/// `tools/kernel-parity/shadow-probes.ts` maps them: (method, field). An empty field means the
/// list's elements are the cards; otherwise that field of each element (or of the one object) is.
const CARD_ID_RESULTS: [(&str, &str); 17] = [
    ("sponsorshipSponsors", ""),
    ("ordinaryEventTargets", ""),
    ("recurringLocationTargets", ""),
    ("contingencyHosts", ""),
    ("attackTargets", ""),
    ("outsideAttackTargets", ""),
    ("agendaRoundSources", ""),
    ("continuitySources", ""),
    ("deck", ""),
    ("hand", ""),
    ("legalSponsors", ""),
    ("targetsFor", ""),
    ("alternatePricingPlans", "card"),
    ("copiedEventPayment", "source"),
    ("omenDirectValues", "source"),
    ("settlementEntries", ""),
    ("resolutionAftermathPayers", ""),
];

/// Tests whose `spy`/`watch` only counts calls or reads, while the other expectations check the rules
/// result against fixed values: (file, end of the test name). They run without the recorder; its own
/// expectations are skipped. Not here: tests that only compare a cached answer with the uncached one, and
/// tests whose spy replaces a method.
const RECORDER_TESTS: [(&str, &str); 17] = [
    ("ability-read-cache.json", "keys card and definition identities, ability, and catalog separately"),
    ("forecast-candidate-scans.json", "shares faction-wide leading restrictions without sharing card-specific comparisons"),
    ("forecast-candidate-scans.json", "rejects a character as an Alyt fleet before reading character leadership restrictions"),
    ("heuristic-mark-negation.json", "reuses only an exactly identical canceled-world measurement within this quote"),
    ("heuristic-mark-negation.json", "keeps distinct Sharrukin payments separate while reusing identical canceled outcomes"),
    ("heuristic-sinclair-protection.json", "recognizes no current public war exposure without preparing a speculative baseline"),
    ("latency-read-path.json", "evaluates a non-Senator target's traits once, rather than once per protection source"),
    ("mark-preview-query.json", "Contact with Shadows builds one complete mark-preview set for a large target menu and replays its choice"),
    ("mark-preview-query.json", "Contact with Vorlons builds one complete mark-preview set for a large target menu and replays its choice"),
    ("participation-read-permissions.json", "does not calculate current ability for a nonexistent Futility constraint"),
    ("participation-read-permissions.json", "reuses a denied permission and empty choice list"),
    ("participation-read-permissions.json", "shares leading restrictions only within a read and refreshes after rotation and removal"),
    ("phase4-mark-payment-twenty.json", "skips faction mark totals when Temporary Aid is inactive"),
    ("phase4-reactions-twenty.json", "only counts Destiny for seats with active Subvert the Nexus and clears a stale rating bonus"),
    ("phase4-reactions-twenty.json", "looks up Nexus agendas once per pass and reads Destiny for each controller"),
    ("pump-behavior-scopes.json", "resolves each card once during the read and observes catalog replacement on the next read"),
    ("sponsorship-query.json", "reuses identical quotes but separates definition, faction, host, sponsor and assistant inputs"),
];

/// Read caches of the TypeScript engine, open only during a read. Rust has none, so they are never open.
const READ_SCOPE_FIELDS: [&str; 3] = ["participationReadScope", "ambassadorOfferPreviewScope", "readyActionPreviewScope"];

/// Properties a case hangs on the engine object that no engine code reads: they show that it is still the
/// same engine after a restore (`resolvingConflictId` belongs to the state, the case sets it on the engine).
const ENGINE_MARKERS: [&str; 7] = [
    "matrixRepeatEngineIdentity", "propertyPolicyIdentity", "matrixTimingPropertyOriginal", "matrixPaymentIdentity",
    "targetPropertyIdentity", "matrixCasePolicyIdentity", "resolvingConflictId",
];

/// Whole numbers as integers. A probe answers some numbers as `3.0`, which JavaScript writes as `3`, and the
/// typed state takes only `3` for its integer fields.
fn integers(value: &mut Value) {
    match value {
        Value::Number(number) if !number.is_i64() && !number.is_u64() => {
            if let Some(float) = number.as_f64().filter(|float| float.fract() == 0.0 && float.abs() < 9_007_199_254_740_992.0)
                && let Ok(whole) = format!("{float:.0}").parse::<i64>()
            {
                *value = json!(whole);
            }
        }
        Value::Array(items) => items.iter_mut().for_each(integers),
        Value::Object(fields) => fields.values_mut().for_each(integers),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => {}
    }
}

/// JavaScript's `Boolean(value)`.
fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(flag) => *flag,
        Value::Number(number) => number.as_f64().is_some_and(|number| number != 0.0),
        Value::String(text) => !text.is_empty(),
        Value::Array(_) => true,
        Value::Object(_) => value.get("$undefined").is_none(),
    }
}

/// Whether a step (its nested steps aside) names one of those bindings, as `$name` or `${name}`.
fn mentions(step: &Value, names: &HashSet<String>) -> bool {
    match step {
        Value::String(text) => text.split('$').skip(1).any(|rest| {
            let rest = rest.strip_prefix('{').unwrap_or(rest);
            let end = rest.find(|letter: char| !letter.is_alphanumeric() && letter != '_').unwrap_or(rest.len());
            rest.get(..end).is_some_and(|name| names.contains(name))
        }),
        Value::Array(items) => items.iter().any(|item| mentions(item, names)),
        Value::Object(fields) => fields.iter().any(|(key, item)| key != "steps" && mentions(item, names)),
        Value::Null | Value::Bool(_) | Value::Number(_) => false,
    }
}

/// The typed match state. A case can write a fragment TypeScript's loose objects accept but its
/// own types do not (an event play without `id`, an invented field); Rust cannot hold that state, so
/// the test is unsupported rather than failed.
fn typed_state(given: &Value) -> Step<MatchState> {
    let mut state = given.clone();
    // Authored attack contexts may leave out the conflict; no conflict has the empty ID.
    if let Some(context) = state.get_mut("attackContext").and_then(Value::as_object_mut) {
        context.entry("conflictId").or_insert_with(|| json!(""));
    }
    let context = state.get("attackContext").cloned();
    MatchState::from_value(state).or_else(|error| {
        let mut state = given.clone();
        if let (Some(context), Some(fields)) = (context, state.as_object_mut()) {
            fields.insert("attackContext".to_owned(), context);
        }
        // Two fields some cases write are in no TypeScript type, so no rule reads them.
        for rule in state.get_mut("turnRules").and_then(Value::as_array_mut).into_iter().flatten().filter_map(Value::as_object_mut) {
            rule.shift_remove("actor");
        }
        for attack in state.get_mut("conflicts").and_then(Value::as_array_mut).into_iter().flatten()
            .filter_map(|conflict| conflict.get_mut("attacks")?.as_array_mut()).flatten().filter_map(Value::as_object_mut)
        {
            attack.shift_remove("attackerId");
        }
        MatchState::from_value(state).or_else(|_| unsupported(format!("state outside the typed model: {error}")))
    })
}

// TypeScript's invariants.invariantProblems on a representable match state.
fn invariant_problems(state: &MatchState) -> Vec<&'static str> {
    let mut problems = Vec::new();
    for seat in state.factions.iter().filter(|seat| {
        !seat.eliminated && seat.forfeit_cause.as_deref().is_none_or(str::is_empty)
    }) {
        if seat.influence_rating < 3 {
            problems.push("faction floor");
        }
        if seat.applied_influence < 0 || seat.applied_influence > seat.influence_rating {
            problems.push("applied influence");
        }
        if !(1..=5).contains(&seat.unrest) {
            problems.push("unrest");
        }
    }
    if state.babylon5_influence < 0 || state.shadow_influence < 0 || state.vorlon_influence < 0 {
        problems.push("non-player influence");
    }
    for tension in state.tensions.values() {
        if !(1..=5).contains(tension) {
            problems.push("tension");
        }
    }
    let mut instances = HashSet::new();
    for card in state.instances.values() {
        if !instances.insert(card.id.as_str()) {
            problems.push("duplicate instance");
        }
        // A representable ZoneName is always present and truthy.
        if card.owner_seat.is_empty() {
            problems.push("zone or owner");
        }
    }
    if let Some(discard_order) = state.discard_order.as_ref() {
        let mut indexed = HashSet::new();
        let piles = [(Some(discard_order), "duplicate discard entry", "discard owner or zone"),
            (state.discard_unknown.as_ref(), "duplicate unknown discard entry", "unknown discard owner or zone")];
        for (orders, duplicate, wrong_location) in piles {
            for (owner, pile) in orders.into_iter().flat_map(|orders| orders.iter()) {
                for id in pile {
                    if !indexed.insert(id.as_str()) {
                        problems.push(duplicate);
                    }
                    if state.instances.get(id).is_none_or(|card| {
                        card.zone != ZoneName::Discard || card.owner_seat != *owner
                    }) {
                        problems.push(wrong_location);
                    }
                }
            }
        }
        let waiting = state.discard_command_continuation.as_ref()
            .and_then(|continuation| continuation.pending_ids.as_ref())
            .or_else(|| state.damage_command_continuation.as_ref()
                .and_then(|continuation| continuation.unsettled_discard_ids.as_ref()));
        for card in state.instances.values() {
            if card.zone == ZoneName::Discard
                && !indexed.contains(card.id.as_str())
                && !waiting.is_some_and(|ids| ids.contains(&card.id))
            {
                problems.push("unindexed discard");
            }
        }
    }
    problems
}

fn cases_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/rules-fixtures/cases")
}

fn object_values(fields: Map<String, Value>) -> Vec<Value> {
    let mut entries: Vec<_> = fields.into_iter().collect();
    // JS enumerates canonical array-index keys first, in numeric order.
    entries.sort_by_key(|(key, _)| {
        key.parse::<u32>().ok().filter(|index| index.to_string() == *key).unwrap_or(u32::MAX)
    });
    entries.into_iter().map(|(_, value)| value).collect()
}

#[test]
fn object_values_preserves_javascript_key_order() {
    let fields = Map::from_iter([
        ("alpha".to_owned(), json!(true)),
        ("21".to_owned(), json!("twenty-one")),
        ("02".to_owned(), Value::Null),
        ("2".to_owned(), json!("two")),
        ("4294967295".to_owned(), json!("non-index")),
    ]);
    assert_eq!(object_values(fields), vec![json!("two"), json!("twenty-one"), json!(true), Value::Null, json!("non-index")]);
}

/// `a.b[3][-1][key=value]` into segments; brackets keep their brackets.
fn segments(path: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut chars = path.chars();
    while let Some(ch) = chars.next() {
        match ch {
            // A `${x.a}` reference is one piece of a segment: its dots do not split the path.
            '$' if chars.clone().next() == Some('{') => {
                current.push(ch);
                for next in chars.by_ref() {
                    current.push(next);
                    if next == '}' {
                        break;
                    }
                }
            }
            '.' => {
                if !current.is_empty() {
                    out.push(std::mem::take(&mut current));
                }
            }
            '[' => {
                if !current.is_empty() {
                    out.push(std::mem::take(&mut current));
                }
                let mut inner = String::from("[");
                for next in chars.by_ref() {
                    inner.push(next);
                    if next == ']' {
                        break;
                    }
                }
                out.push(inner);
            }
            other => current.push(other),
        }
    }
    if !current.is_empty() {
        out.push(current);
    }
    out
}

/// An engine error as a step: an unported path stops, anything else fails the test.
/// TypeScript helpers that `call_whole_helper` runs through the probe of the same name.
const WHOLE_HELPERS: &[&str] = &[
    "assessReconstruction",
    "captureReconstructionContract",
    "card-effect-applicability.unstuckPlaceholder",
    "conflict-order.conflictResolutionOrder",
    "continuationBoundaryProblem",
    "copied-definition.composeCopiedDefinition",
    "deckKnowledgeFor",
    "discard-order.removeDiscardOrderEntry",
    "discard-recovery.validateDiscardRecovery",
    "drawPairProbabilities",
    "firstEligibleProbabilities",
    "public-state-reconstruction.reconstructPlanningState",
    "public-state-reconstruction.reconstructPublicState",
    "public-state-reconstruction.replacementPlanningState",
    "public-world-state.exportPublicWorld",
    "public-world-state.restorePublicWorld",
    "remainingDeckKnowledge",
    "sampleContinuation",
    "stats.activeAgendaPolicies",
    "stats.activeRangers",
    "stats.attachedCards",
    "stats.availableOrdinary",
    "stats.conditionalAttachedMarkTotal",
    "stats.conflictSupporterCount",
    "stats.declarationBlanks",
    "stats.hostEffectSources",
    "stats.instancesOf",
    "stats.leadersForFleet",
    "stats.tableEnhancements",
    "zathras-family.isCurrentZathrasCharacter",
    "zathras-family.isZathrasCharacter",
    "zathras-family.isZathrasFamilyCard",
];

fn engine_failure<T>(function: &str, error: EngineError) -> Step<T> {
    match error {
        EngineError::Unsupported(_) | EngineError::Unrepresentable(_) => unsupported(error.to_string()),
        EngineError::Rejected(_) | EngineError::InvalidContent(_) | EngineError::Invariant(_) | EngineError::Warned(_)
        | EngineError::Refused(_) | EngineError::Paused | EngineError::Settled => failed(format!("{function}: {error}")),
    }
}

fn as_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => other.to_string(),
    }
}

fn arithmetic_operand(value: &Value) -> Option<f64> {
    // TypeScript case expressions coerce predicates and decimal strings with Number().
    match value {
        Value::Bool(flag) => Some(f64::from(u8::from(*flag))),
        Value::Number(number) => number.as_f64(),
        Value::String(text) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                return Some(0.0);
            }
            trimmed.parse::<f64>().ok().filter(|number| number.is_finite())
        }
        Value::Null => Some(0.0),
        Value::Array(_) | Value::Object(_) => None,
    }
}

#[test]
fn arithmetic_operands_accept_coercible_scalars() {
    assert_eq!(arithmetic_operand(&json!(true)), Some(1.0));
    assert_eq!(arithmetic_operand(&json!(false)), Some(0.0));
    assert_eq!(arithmetic_operand(&json!(5)), Some(5.0));
    assert_eq!(arithmetic_operand(&json!(" 7 ")), Some(7.0));
    assert_eq!(arithmetic_operand(&json!("")), Some(0.0));
    assert_eq!(arithmetic_operand(&Value::Null), Some(0.0));
    assert_eq!(arithmetic_operand(&json!("7x")), None);
    assert_eq!(arithmetic_operand(&json!({"$undefined": true})), None);
}

/// The position a segment names in `value`: an object key or an array index.
enum Position {
    Key(String),
    Index(usize),
}

fn position(value: &Value, segment: &str) -> Option<Position> {
    // `["key.with.dots"]`: an object key written whole.
    if let Some(key) = segment.strip_prefix("[\"").and_then(|rest| rest.strip_suffix("\"]")) {
        return Some(Position::Key(key.to_owned()));
    }
    if let Some(inner) = segment.strip_prefix('[').and_then(|rest| rest.strip_suffix(']')) {
        let items = value.as_array()?;
        if let Ok(index) = inner.parse::<i64>() {
            let length = i64::try_from(items.len()).ok()?;
            let resolved = if index < 0 { length.checked_add(index)? } else { index };
            return usize::try_from(resolved).ok().map(Position::Index);
        }
        // `[k=v&k2=v2]` with nested keys; `[*…]` (all matches) is handled in `Run::value`.
        return items.iter().position(|item| filter_matches(item, inner)).map(Position::Index);
    }
    if value.is_array() && b5_kernel::model::js::is_array_index(segment) {
        return segment.parse::<usize>().ok().map(Position::Index);
    }
    Some(Position::Key(segment.to_owned()))
}

/// Every `key.path=value` condition of a filter holds for `item`.
/// Conditions `key=value` (equal as text) or `key~=text` (contains), joined by `&`; keys may be
/// nested, and `@` is the element itself.
fn filter_matches(item: &Value, conditions: &str) -> bool {
    // Either disjunct may match. "&" binds more tightly than "||".
    conditions.split("||").any(|group| filter_conjunction(item, group))
}

/// A condition's nested key (`@` is the element itself); `array.length` is the element count, as in JavaScript.
fn filter_field(item: &Value, key: &str) -> Option<Value> {
    let mut found = item;
    for part in key.split('.').filter(|_| key != "@") {
        if let (Value::Array(items), "length") = (found, part) {
            return Some(Value::from(items.len()));
        }
        found = descend(found, part)?;
    }
    Some(found.clone())
}

fn filter_conjunction(item: &Value, conditions: &str) -> bool {
    conditions.split('&').all(|condition| {
        // `key in a,b` or `key in ["a","b"]`: the key equals one of the listed values;
        // `key !in ...`: it equals none of them (a missing key counts as not listed).
        let (negated, among) = match condition.split_once(" !in ") {
            Some(found) => (true, Some(found)),
            None => (false, condition.split_once(" in ")),
        };
        if let Some((key, list)) = among {
            let listed: Vec<String> = match serde_json::from_str::<Vec<Value>>(list) {
                Ok(items) => items.iter().map(as_text).collect(),
                Err(_) => list.split(',').map(str::to_owned).collect(),
            };
            let mut found = Some(item);
            if key != "@" {
                for part in key.split('.') {
                    found = found.and_then(|value| descend(value, part));
                }
            }
            let listed_here = found.is_some_and(|value| !value.is_null() && listed.contains(&as_text(value)));
            return listed_here != negated;
        }
        // `key>n` / `key<n`: a number field compared with a number (`row.sequence > accepted`).
        if !condition.contains('=')
            && let Some(at) = condition.find(['>', '<'])
        {
                let (key, rest) = condition.split_at(at);
                let wanted = rest.get(1..).and_then(|number| number.parse::<f64>().ok());
                let found = filter_field(item, key);
                // Numeric text (option IDs such as "3") compares as its number.
                let number = found.and_then(|value| value.as_f64().or_else(|| value.as_str().and_then(|text| text.trim().parse::<f64>().ok())));
                return match (number, wanted) {
                    (Some(number), Some(wanted)) => if rest.starts_with('>') { number > wanted } else { number < wanted },
                    _ => false,
                };
        }
        let Some((key, wanted)) = condition.split_once('=') else {
            // A bare key: that field is truthy in JavaScript's sense (`find(a => a.boost)`);
            // `!key`: falsy or missing (`!p.reversed`).
            let (negated, condition) = match condition.strip_prefix('!') {
                Some(rest) => (true, rest),
                None => (false, condition),
            };
            let mut found = Some(item);
            if condition != "@" {
                for part in condition.split('.') {
                    found = found.and_then(|value| descend(value, part));
                }
            }
            let truthy = match found {
                None | Some(Value::Null) => false,
                Some(Value::Bool(flag)) => *flag,
                Some(Value::Number(number)) => number.as_f64().is_some_and(|number| number != 0.0),
                Some(Value::String(text)) => !text.is_empty(),
                Some(Value::Array(_) | Value::Object(_)) => true,
            };
            return truthy != negated;
        };
        // `~=` contains, `^=` starts with, `$=` ends with.
        let (key, mode) = match key.chars().last().filter(|mark| "~^$".contains(*mark)) {
            Some(mark) => (key.strip_suffix(mark).unwrap_or(key), Some(mark)),
            None => (key, None),
        };
        filter_field(item, key).is_some_and(|value| {
            let text = as_text(&value);
            !value.is_null() && match mode {
                Some('~') => text.contains(wanted),
                Some('^') => text.starts_with(wanted),
                Some('$') => text.ends_with(wanted),
                Some(_) | None => text == wanted,
            }
        })
    })
}

fn descend<'a>(value: &'a Value, segment: &str) -> Option<&'a Value> {
    match position(value, segment)? {
        Position::Key(key) => value.get(key),
        Position::Index(index) => value.get(index),
    }
}

fn descend_mut<'a>(value: &'a mut Value, segment: &str) -> Option<&'a mut Value> {
    match position(value, segment)? {
        Position::Key(key) => value.get_mut(key),
        Position::Index(index) => value.get_mut(index),
    }
}

#[test]
fn filters_read_array_indices() {
    let plan = json!({"followups": [{"optionId": "pay"}]});
    assert!(filter_matches(&plan, "followups.0.optionId=pay"));
    assert!(!filter_matches(&plan, "followups.0.optionId=decline"));
    assert!(!filter_matches(&plan, "followups.0.optionId !in pay,decline"));
    assert!(!filter_matches(&plan, "followups.1.optionId=pay"));
}

#[test]
fn dot_array_indices_use_javascript_property_keys() {
    let entries = json!(["shadow", "shadowInfluence"]);
    assert_eq!(descend(&entries, "0"), Some(&json!("shadow")));
    assert_eq!(descend(&entries, "1"), Some(&json!("shadowInfluence")));
    assert_eq!(descend(&entries, "01"), None);
    assert_eq!(descend(&entries, "-1"), None);
    assert_eq!(descend(&entries, "[-1]"), Some(&json!("shadowInfluence")));
    assert_eq!(descend(&json!({"1": "key"}), "1"), Some(&json!("key")));
}

/// JavaScript-style deep equality on JSON: numbers by value, object keys in any order.
fn same(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
        (Value::Array(a), Value::Array(b)) => a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same(x, y)),
        (Value::Object(a), Value::Object(b)) => {
            // The TypeScript harness drops object fields whose value is JavaScript undefined.
            let present = |item: &Value| {
                !item.is_null()
                    && !item.as_object().is_some_and(|fields| {
                        fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true))
                    })
            };
            a.values().filter(|item| present(item)).count() == b.values().filter(|item| present(item)).count()
                && a.iter().filter(|(_, item)| present(item)).all(|(key, item)| {
                    b.get(key).is_some_and(|other| present(other) && same(item, other))
                })
        }
        _ => left == right,
    }
}

#[test]
fn object_equality_omits_undefined_properties() {
    let snapshot = json!({"turn": 1});
    let no_actor = json!({"turn": 1, "actor": {"$undefined": true}});
    assert!(same(&snapshot, &no_actor));
    assert!(!same(&json!({"turn": 1, "actor": "seat-narn"}), &no_actor));
    assert!(!same(
        &snapshot,
        &json!({"turn": 1, "actor": {"$undefined": true, "value": "seat-narn"}}),
    ));
}

/// `toMatchObject`: every key of `expected` matches, recursively.
fn partial(actual: &Value, expected: &Value) -> bool {
    // Matchers inside expected values (vocabulary v0.1).
    // `{"$all": [a, b]}`: the value matches every listed expectation.
    if let Some(all) = expected.get("$all").and_then(Value::as_array) {
        return all.iter().all(|inner| partial(actual, inner));
    }
    if let Some(needle) = expected.get("$includes").and_then(Value::as_str) {
        return actual.as_str().is_some_and(|text| text.contains(needle));
    }
    if let Some(pattern) = expected.get("$matches").and_then(Value::as_str) {
        // As `new RegExp(pattern).test(actual)`; an invalid pattern throws in TypeScript, so it fails here.
        return actual.as_str().is_some_and(|text| regex::Regex::new(pattern, "").is_ok_and(|regex| regex.test(text)));
    }
    // `{"$length": n}`: an array or string of that length.
    if let Some(length) = expected.get("$length").and_then(Value::as_u64) {
        let found = actual.as_array().map(Vec::len).or_else(|| actual.as_str().map(|text| text.encode_utf16().count()));
        return found.and_then(|found| u64::try_from(found).ok()) == Some(length);
    }
    // `{"$gt": n}` / `{"$lt": n}`: a number above / below n.
    if let Some(bound) = expected.get("$gt").and_then(Value::as_f64) {
        return actual.as_f64().is_some_and(|got| got > bound);
    }
    if let Some(bound) = expected.get("$lt").and_then(Value::as_f64) {
        return actual.as_f64().is_some_and(|got| got < bound);
    }
    // `{"$absent": true}`: the field is missing.
    if expected.get("$absent") == Some(&Value::Bool(true)) {
        return actual.get("$undefined").is_some();
    }
    // `{"$absent": false}`: the field is present.
    if expected.get("$absent") == Some(&Value::Bool(false)) {
        return actual.get("$undefined").is_none();
    }
    // `{"$every": x}`: an array whose every element matches x.
    if let Some(inner) = expected.get("$every") {
        return actual.as_array().is_some_and(|items| items.iter().all(|item| partial(item, inner)));
    }
    // `{"$none": x}`: an array with no element matching x (a missing list has none either).
    if let Some(inner) = expected.get("$none") {
        return actual.get("$undefined").is_some() || actual.as_array().is_some_and(|items| !items.iter().any(|item| partial(item, inner)));
    }
    // `{"$some": x}`: an array with an element matching x.
    if let Some(inner) = expected.get("$some") {
        return actual.as_array().is_some_and(|items| items.iter().any(|item| partial(item, inner)));
    }
    match expected {
        Value::Array(items) => actual
            .as_array()
            .is_some_and(|found| found.len() == items.len() && items.iter().zip(found).all(|(want, got)| partial(got, want))),
        Value::Object(fields) => fields
            .iter()
            .all(|(key, want)| {
                // `{"$eqField": "other"}` / `{"$atLeastField": "other"}`: compared with a sibling field.
                if let Some(other) = want.get("$eqField").and_then(Value::as_str) {
                    return match (actual.get(key), actual.get(other)) {
                        (Some(left), Some(right)) => same(left, right),
                        (None, None) => true,
                        _ => false,
                    };
                }
                if let Some(other) = want.get("$atLeastField").and_then(Value::as_str) {
                    return matches!((actual.get(key).and_then(Value::as_f64), actual.get(other).and_then(Value::as_f64)), (Some(left), Some(right)) if left >= right);
                }
                // `{"$ltField": "other"}`: strictly below a sibling field.
                if let Some(other) = want.get("$ltField").and_then(Value::as_str) {
                    return matches!((actual.get(key).and_then(Value::as_f64), actual.get(other).and_then(Value::as_f64)), (Some(left), Some(right)) if left < right);
                }
                actual.get(key).is_some_and(|got| partial(got, want))
                    || (want.is_null() && actual.get(key).is_none())
                    || ((want.get("$absent") == Some(&Value::Bool(true)) || want.get("$none").is_some()) && actual.get(key).is_none())
            }),
        other @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_)) => same(actual, other),
    }
}

/// True when some object at any depth of `value` has `key`.
fn has_key_deep(value: &Value, key: &str) -> bool {
    match value {
        Value::Object(fields) => fields.contains_key(key) || fields.values().any(|item| has_key_deep(item, key)),
        Value::Array(items) => items.iter().any(|item| has_key_deep(item, key)),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => false,
    }
}

/// `new RegExp(pattern, flags).test(text)`.
fn text_matches(pattern: &str, text: &str, flags: &str) -> Step<bool> {
    match regex::Regex::new(pattern, flags) {
        Ok(regex) => Ok(regex.test(text)),
        Err(error) => failed(format!("invalid regex /{pattern}/: {error}")),
    }
}

/// What the engine and the planner read for a seat without writing its whole packet or state as JSON must
/// equal what those hold. Rust only. The chooser's part runs on every stored state with a pending choice
/// other than the action menu, which is too common to project twice.
fn seat_reads_match(engine: &Engine) -> Step<()> {
    for seat in &engine.state.factions {
        // The engine's what-if world skips the packet's JSON; it must still hide exactly what the packet hides.
        match probe::call(engine, "seatWorldMatchesPacket", &[json!(seat.seat_id)]) {
            Ok(probe::ProbeValue::Plain(Value::Bool(true))) => {}
            _ => return failed(format!("the what-if world of {} differs from the one its public packet rebuilds", seat.seat_id)),
        }
    }
    let Some(pending) = &engine.state.pending else { return Ok(()) };
    seat_start_matches_packet(engine, &pending.chooser_seat)?;
    if pending.resume.get("flow").and_then(Value::as_str) == Some("action") {
        return Ok(());
    }
    let chooser = pending.chooser_seat.clone();
    let Ok(projected) = engine.project_planning(&chooser) else { return Ok(()) };
    // The planner values forecasts from a lighter view: what it reads there must equal the full view.
    let held = engine.project_holdings(&chooser)?;
    let list = |view: &Value, key: &str| view.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
    let in_play = |card: &Value| matches!(card.get("zone").and_then(Value::as_str), Some("support" | "innerCircle" | "agenda"));
    // Order aside: the planner adds the entries up, and the full view moves cards being inspected.
    let same = |read: Vec<Value>, full: Vec<Value>, keys: &[&str]| {
        let picked = |entries: Vec<Value>| {
            let mut texts: Vec<String> = entries.iter().map(|entry| json!(keys.iter().map(|key| entry.get(*key)).collect::<Vec<_>>()).to_string()).collect();
            texts.sort();
            texts
        };
        picked(read) == picked(full)
    };
    let cards = list(&projected, "cards").into_iter().filter(in_play).collect();
    if !same(list(&held, "factions"), list(&projected, "factions"), &["seatId", "influenceRating", "availableInfluence", "power"])
        || !same(list(&held, "cards"), cards, &["controllerSeat", "zone", "primaryType", "neutralized", "normalDamage", "severeDamage", "abilities"])
        || ["diplomaticRules", "states"].iter().any(|key| held.get(*key) != projected.get(*key))
    {
        return failed("the view the planner values forecasts from differs from the full view");
    }
    // Views read only a few parts of the state as JSON; leaving out one they need would change them.
    if engine.project(&chooser).ok() != engine.project_with(&chooser, &engine.state.to_value()?).ok() {
        return failed("a view built from the parts of the state it reads differs from one built from all of it");
    }
    let mut quiet = engine.clone();
    quiet.state.pending = None;
    let packet = quiet.project_planning(&chooser).and_then(|view| quiet.capture_public_state_from(&chooser, &view));
    let read = quiet.public_rules(&chooser, &[]);
    let same = match (&packet, &read) {
        (Ok(packet), Ok(read)) => ["world", "factions"].iter().all(|key| packet.get(*key) == read.get(*key)),
        // A packet also refuses an unreviewed field on a card, which only a fixture's hand-set state has.
        (Err(_), _) => true,
        (Ok(_), Err(_)) => false,
    };
    if !same {
        return failed(format!(
            "the rules the planner reads differ from its packet's (flow {:?}; packet {:?}; read {:?})",
            pending.resume.get("flow"), packet.err(), read.err()
        ));
    }
    kept_view_reads_match(&projected, &chooser)
}

/// The planner's start, built straight from the state, must equal what its packet rebuilds on a fresh state of
/// the same factions: state, binding, rule fields, card generations, declaration cards and unknown references.
fn seat_start_matches_packet(engine: &Engine, chooser: &str) -> Step<()> {
    let Ok(view) = engine.project(chooser) else { return Ok(()) };
    let factions: Vec<Value> = engine.state.factions.iter().map(|faction| json!({
        "seatId": faction.seat_id, "factionId": faction.faction_id, "race": faction.race,
        "displayName": faction.display_name, "designations": faction.designations,
    })).collect();
    let baseline = Engine::fresh_match_state(&engine.state.match_id, &serde_json::to_value(&engine.state.manifest)?, &factions, 1.0)?;
    let start = engine.seat_start(chooser, &view, &baseline);
    let packet = engine.capture_public_state_from(chooser, &view);
    let (start, packet) = match (start, packet) {
        (Ok(start), Ok(packet)) => (start, packet),
        // A packet also refuses an unreviewed field on a card, which only a fixture's hand-set state has.
        (_, Err(_)) => return Ok(()),
        (Err(error), Ok(_)) => return failed(format!("the planner's start for {chooser} fails where its packet does not: {error}")),
    };
    let bound = packet.get("binding").cloned().unwrap_or(Value::Null);
    let rebuilt = Engine::new(baseline, engine.content.clone()).reconstruct_public_state(&packet, &bound);
    let generations: Vec<(String, f64)> = packet.get("cards").and_then(Value::as_array).into_iter().flatten()
        .map(|card| (card.get("id").and_then(Value::as_str).unwrap_or_default().to_owned(),
            card.get("entryGeneration").and_then(Value::as_f64).unwrap_or_default()))
        .collect();
    let declaring = view.pointer("/pending/decision/kind").and_then(Value::as_str) == Some("declare");
    let differs = [
        ("state", rebuilt.as_ref().ok() != Some(&start.state)),
        ("binding", bound != start.binding),
        ("rules", ["world", "factions"].iter().any(|key| packet.get(*key) != start.rules.get(*key))),
        ("generations", generations != start.generations),
        ("cards", declaring && packet.get("cards").and_then(Value::as_array) != Some(&start.cards)),
        ("unknown references", packet.pointer("/unknown/references") != Some(&Value::Bool(start.unknown_references))),
    ];
    match differs.iter().find(|(_, differs)| *differs) {
        Some((part, _)) => failed(format!("the planner's start for {chooser} differs from its packet's in {part} ({:?})", rebuilt.err())),
        None => Ok(()),
    }
}

/// When the planner drops a state's view it keeps the view's conflicts and the chooser's standing
/// (faction entry and assets), for `record` and `score` (`planner::conflict_refs`,
/// `planner::standing`). Rust only: both must equal what the view itself shows.
fn kept_view_reads_match(view: &Value, seat: &str) -> Step<()> {
    let list = |value: &Value, key: &str| value.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
    let text = |value: &Value, key: &str| value.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
    let number = |value: &Value, key: &str| value.get(key).and_then(Value::as_f64).unwrap_or(0.0);
    let conflicts: Vec<Value> = list(view, "conflicts")
        .iter()
        .map(|conflict| {
            let mut entry = json!({"id": text(conflict, "id"), "initiator": text(conflict, "initiatorSeat"), "type": text(conflict, "type")});
            if let (Some(source), Some(fields)) = (conflict.get("cardViewRef").and_then(Value::as_str), entry.as_object_mut()) {
                fields.insert("sourceRef".to_owned(), json!(source));
            }
            entry
        })
        .collect();
    if serde_json::to_value(planner::conflict_refs(view))? != Value::Array(conflicts) {
        return failed("the planner's kept conflicts differ from the view's");
    }
    let faction = list(view, "factions").into_iter().find(|faction| text(faction, "seatId") == seat).unwrap_or(Value::Null);
    let assets: f64 = list(view, "cards")
        .iter()
        .filter(|card| text(card, "controllerSeat") == seat && matches!(text(card, "zone").as_str(), "support" | "innerCircle" | "agenda"))
        .map(|card| {
            if text(card, "primaryType") == "conflict" {
                return 0.0;
            }
            let abilities: f64 = card.get("abilities").and_then(Value::as_object).into_iter().flatten().filter_map(|(_, v)| v.as_f64()).sum();
            let base = if matches!(text(card, "primaryType").as_str(), "character" | "fleet") { 25.0 } else { 20.0 };
            base + abilities * 2.0 + if text(card, "zone") == "innerCircle" { 20.0 } else { 0.0 }
                - number(card, "normalDamage") * 5.0
                - number(card, "severeDamage") * 7.0
                - if card.get("neutralized") == Some(&Value::Bool(true)) { 40.0 } else { 0.0 }
        })
        .sum();
    let (kept, kept_assets) = planner::standing(view, seat, &PlayerSettings::default().plan);
    if kept != faction || kept_assets.to_bits() != assets.to_bits() {
        return failed(format!("the planner's kept standing for {seat} differs from the view's (assets {kept_assets} against {assets})"));
    }
    Ok(())
}

struct Slot {
    state: Value,
    catalog: Arc<Map<String, Value>>,
    content: Option<Arc<Content>>,
    offers: NativeOffers,
    retrieving_card_id: Option<String>,
    /// `engineFlag` context fields, kept on the engine as TypeScript keeps them until a restart.
    flags: Vec<(String, Value)>,
}

struct Shared {
    reference: Arc<Map<String, Value>>,
    /// Parsed bases, for the current case file only. Kept for the whole run, they and a per-base copy of
    /// the reference content grew to about 20 GB (5,000+ bases).
    bases: HashMap<String, Arc<Value>>,
    fallback_bases: Option<PathBuf>,
    /// The content built from the unpatched reference catalog, shared by every base without patches.
    reference_content: Option<Arc<Content>>,
    /// `generated/base-index.json`: "file|test|step" to the base file of a fixture base step.
    index: Arc<Map<String, Value>>,
    /// `generated/decks.json`: the starter deck per race, for `{"$deck": race}`.
    decks: Arc<Map<String, Value>>,
}

impl Shared {
    /// A base by its file, relative to `cases/bases`.
    fn base(&mut self, name: &str) -> Fallible<Arc<Value>> {
        if let Some(base) = self.bases.get(name) {
            return Ok(base.clone());
        }
        let text = std::fs::read_to_string(cases_dir().join("bases").join(name)).or_else(|error| {
            if let Some(directory) = &self.fallback_bases
                && error.kind() == std::io::ErrorKind::NotFound
            {
                return std::fs::read_to_string(directory.join(name));
            }
            Err(error)
        })?;
        let base = Arc::new(serde_json::from_str::<Value>(&text)?);
        self.bases.insert(name.to_owned(), base.clone());
        Ok(base)
    }
}

struct Run<'s> {
    shared: &'s mut Shared,
    /// "file|test|", the prefix of this test's base-index keys.
    key: String,
    slots: HashMap<String, Slot>,
    current: String,
    bindings: HashMap<String, Value>,
    /// Live addConflict results reference the creating slot's conflict by its generated ID.
    live_conflicts: HashMap<String, (String, String)>,
    /// Live beginCardAction results reference the creating slot's source-action record by ID.
    live_source_actions: HashMap<String, (String, String)>,
    /// Live resolutionParticipantEntries results write through to the conflict's commitments: (slot, conflict ID).
    live_entries: HashMap<String, (String, String)>,
    /// Live `hand` results write through to the cards of their slot; reads stay as they were bound.
    live_hands: HashMap<String, String>,
    /// Bindings of a live `getBehavior`: TypeScript shares the catalog object, a copy here cannot.
    live_behaviors: HashSet<String>,
    /// Bindings of a `spy` or `watch` in `RECORDER_TESTS`, and what was bound from them.
    recorders: HashSet<String>,
    /// Bindings of the engine itself (`engine.valueOf()`), to hang an `ENGINE_MARKERS` property on.
    engine_names: HashSet<String>,
    saved: HashMap<String, Value>,
    result: Value,
    serial: u64,
    expectations: Vec<(usize, Option<String>)>,
    /// Named computer seat controllers (`agent` `create`).
    agents: HashMap<String, Box<dyn DecisionAgent>>,
    /// Named `turn-planning` controllers: they plan from the engine, so they are kept apart.
    planners: HashMap<String, TurnPlanningAgent>,
}

impl Run<'_> {
    fn bind_value(&mut self, name: String, mut value: Value) {
        integers(&mut value);
        self.live_conflicts.remove(&name);
        self.live_source_actions.remove(&name);
        self.live_entries.remove(&name);
        self.live_hands.remove(&name);
        self.bindings.insert(name, value);
    }

    fn detach_live_conflicts(&mut self, slot_name: &str) -> Step<()> {
        self.live_entries.retain(|_, (slot, _)| slot != slot_name);
        self.live_hands.retain(|_, slot| slot != slot_name);
        let names: Vec<_> = self.live_conflicts.iter()
            .filter(|(_, (slot, _))| slot == slot_name)
            .map(|(name, _)| name.clone())
            .chain(self.live_source_actions.iter()
                .filter(|(_, (slot, _))| slot == slot_name)
                .map(|(name, _)| name.clone()))
            .collect();
        for name in names {
            match self.value(&format!("${name}")) {
                Ok(value) => self.bind_value(name, value),
                Err(Stop::Unsupported(_)) => self.bind_value(name, json!({"$undefined": true})),
                Err(error) => return Err(error),
            }
        }
        Ok(())
    }

    fn slot(&self) -> Step<&Slot> {
        match self.slots.get(&self.current) {
            Some(slot) => Ok(slot),
            None => failed("no engine yet: a test starts with `base`"),
        }
    }

    fn slot_mut(&mut self) -> Step<&mut Slot> {
        match self.slots.get_mut(&self.current) {
            Some(slot) => Ok(slot),
            None => failed("no engine yet: a test starts with `base`"),
        }
    }

    fn fill(&self, text: &str) -> Step<String> {
        let mut out = String::new();
        let mut rest = text;
        while let Some(start) = rest.find("${") {
            let (before, after) = rest.split_at(start);
            out.push_str(before);
            let Some(end) = after.find('}') else { return failed(format!("unclosed reference in {text}")) };
            let name = after.get(2..end).unwrap_or_default();
            let value = self.value(&format!("${name}"))?;
            // Nothing there is an error, so a check never passes on a missing value.
            if value.is_null() || value.get("$undefined").is_some() {
                return failed(format!("${{{name}}} holds nothing (bound to a missing value?)"));
            }
            out.push_str(&as_text(&value));
            rest = after.get(end + 1..).unwrap_or_default();
        }
        out.push_str(rest);
        Ok(out)
    }

    fn segments(&self, path: &str) -> Step<Vec<String>> {
        segments(path).iter().map(|segment| self.fill(segment)).collect()
    }

    fn value(&self, path: &str) -> Step<Value> {
        let parts = if path.starts_with('$') && !path.contains(['.', '[']) { vec![path.to_owned()] } else { self.segments(path)? };
        let Some((root, rest)) = parts.split_first() else { return failed("empty path") };
        let mut rest = rest.iter();
        let start = match root.as_str() {
            "state" => self.slot()?.state.clone(),
            "result" => self.result.clone(),
            "catalog" | "referenceCatalog" => {
                let catalog = if root == "referenceCatalog" {
                    self.shared.reference.as_ref()
                } else {
                    self.slot()?.catalog.as_ref()
                };
                match rest.as_slice().first() {
                    // A filter searches the definitions.
                    Some(segment) if segment.starts_with('[') && !segment.starts_with("[\"") => {
                        Value::Array(catalog.values().cloned().collect())
                    }
                    _ => {
                        let id = rest.next().cloned().unwrap_or_default();
                        let id = id.strip_prefix("[\"").and_then(|rest| rest.strip_suffix("\"]")).map_or(id.clone(), str::to_owned);
                        catalog.get(&id).cloned().unwrap_or(Value::Null)
                    }
                }
            },
            "engine" => match rest.as_slice() {
                [field] if READ_SCOPE_FIELDS.contains(&field.as_str()) => return Ok(json!({"$undefined": true})),
                [field] if ENGINE_MARKERS.contains(&field.as_str()) => {
                    let marker = self.slot()?.flags.iter().find(|(name, _)| name == field);
                    return Ok(marker.map_or_else(|| json!({"$undefined": true}), |(_, value)| value.clone()));
                }
                _ => return unsupported("engine fields outside the state (`engine.`)"),
            },
            "view" => {
                let seat = rest.next().cloned().unwrap_or_default();
                match self.engine_now()?.project(&seat) {
                    Ok(view) => view,
                    Err(error @ EngineError::Unsupported(_)) => return unsupported(error.to_string()),
                    Err(error) => return failed(format!("view.{seat}: {error}")),
                }
            }
            other => match other.strip_prefix('$') {
                Some(name) if self.live_conflicts.contains_key(name) => {
                    let (slot, id) = self.live_conflicts.get(name)
                        .ok_or_else(|| Stop::Failed(format!("unbound name {other}")))?;
                    let live = self.slots.get(slot).and_then(|slot| slot.state.get("conflicts"))
                        .and_then(|conflicts| conflicts.as_array())
                        .and_then(|conflicts| conflicts.iter().find(|conflict| {
                            conflict.get("id").and_then(Value::as_str) == Some(id.as_str())
                        }));
                    live.cloned().ok_or_else(|| {
                        Stop::Unsupported(format!("live addConflict binding {other} left its creating slot"))
                    })?
                }
                Some(name) if self.live_source_actions.contains_key(name) => {
                    let (slot, id) = self.live_source_actions.get(name)
                        .ok_or_else(|| Stop::Failed(format!("unbound name {other}")))?;
                    let live = self.slots.get(slot).and_then(|slot| slot.state.get("sourceActions"))
                        .and_then(Value::as_array)
                        .and_then(|actions| actions.iter().find(|action| {
                            action.get("id").and_then(Value::as_str) == Some(id.as_str())
                        }));
                    live.cloned().ok_or_else(|| {
                        Stop::Unsupported(format!("live beginCardAction binding {other} left its creating slot"))
                    })?
                }
                Some(name) => match self.bindings.get(name) {
                    Some(value) => value.clone(),
                    None => return failed(format!("unbound name {other}")),
                },
                None => return failed(format!("unknown path root {other}")),
            },
        };
        let mut current = Some(start);
        for segment in rest {
            // A filter on an object (a record such as `state.instances`) searches its values.
            if let (Some(Value::Object(fields)), Some(conditions)) = (&current, segment.strip_prefix('[').and_then(|rest| rest.strip_suffix(']')).filter(|inner| !inner.starts_with('"') && inner.parse::<i64>().is_err())) {
                let values: Vec<Value> = fields.values().cloned().collect();
                current = match conditions.strip_prefix('*') {
                    Some(all) => Some(Value::Array(values.into_iter().filter(|item| filter_matches(item, all)).collect())),
                    None => values.into_iter().find(|item| filter_matches(item, conditions)),
                };
                continue;
            }
            if let (Some(Value::Array(items)), Some(conditions)) = (&current, segment.strip_prefix("[*").and_then(|rest| rest.strip_suffix(']'))) {
                current = Some(Value::Array(items.iter().filter(|item| filter_matches(item, conditions)).cloned().collect()));
                continue;
            }
            if let Some(field) = segment.strip_prefix("$map:") {
                current = match current {
                    // `>` also separates keys (`$map:cases>0>definitionId`); arrays read `length` and indexes.
                    Some(Value::Array(items)) => Some(Value::Array(items.iter().map(|item| {
                        let mut found = Some(item.clone());
                        for key in field.split(['.', '>']) {
                            found = found.and_then(|value| match &value {
                                Value::Array(list) if key == "length" => Some(Value::from(list.len())),
                                Value::Array(list) => key.parse::<usize>().ok().and_then(|index| list.get(index).cloned()),
                                Value::Object(_) | Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => value.get(key).cloned(),
                            });
                        }
                        found.unwrap_or(Value::Null)
                    }).collect())),
                    Some(_) | None => None,
                };
                continue;
            }
            if let Some(wanted) = segment.strip_prefix("$indexOf:") {
                current = match current {
                    Some(Value::Array(items)) => {
                        let found = items.iter().position(|item| as_text(item) == wanted);
                        Some(found.map_or_else(|| json!(-1), |at| json!(at)))
                    }
                    Some(_) | None => None,
                };
                continue;
            }
            // `.length` of an array or a string, as in JavaScript (an object's `length` key otherwise).
            if segment == "length" {
                if let Some(Value::Array(items)) = &current {
                    current = Some(json!(items.len()));
                    continue;
                }
                if let Some(Value::String(text)) = &current {
                    current = Some(json!(text.encode_utf16().count()));
                    continue;
                }
            }
            // `$values`: an object's values (`Object.values(x)`).
            if segment == "$values" {
                current = current.and_then(|value| match value {
                    Value::Object(fields) => Some(Value::Array(object_values(fields))),
                    Value::Array(items) => Some(Value::Array(items)),
                    Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => None,
                });
                continue;
            }
            // `$sum`: the sum of an array's elements or an object's values, from 0 in order.
            // `$min` / `$max`: the least / greatest of an array's numbers or an object's values.
            if segment == "$min" || segment == "$max" {
                let least = segment == "$min";
                current = current.and_then(|value| {
                    let items = match value {
                        Value::Object(fields) => object_values(fields),
                        Value::Array(items) => items,
                        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => return None,
                    };
                    let start = if least { f64::INFINITY } else { f64::NEG_INFINITY };
                    let extreme = items.iter().map(|item| item.as_f64().unwrap_or(f64::NAN)).fold(start, |best, next| {
                        if best.is_nan() || next.is_nan() { f64::NAN } else if least { best.min(next) } else { best.max(next) }
                    });
                    serde_json::Number::from_f64(extreme).map(Value::Number)
                });
                continue;
            }
            if segment == "$sum" {
                current = current.and_then(|value| {
                    let items = match value {
                        Value::Object(fields) => object_values(fields),
                        Value::Array(items) => items,
                        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => return None,
                    };
                    let total = items.iter().fold(0.0, |sum, item| sum + item.as_f64().unwrap_or(f64::NAN));
                    serde_json::Number::from_f64(total).map(Value::Number)
                });
                continue;
            }
            // `$keys`: an object's keys (`Object.keys(x)`).
            if segment == "$keys" {
                current = current.and_then(|value| match value {
                    Value::Object(fields) => Some(Value::Array(fields.keys().map(|key| json!(key)).collect())),
                    Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => None,
                });
                continue;
            }
            // `$pick:a,b`: each element reduced to those fields.
            if let Some(keys) = segment.strip_prefix("$pick:") {
                let keys: Vec<String> = keys.split(',').map(str::to_owned).collect();
                current = current.and_then(|value| match value {
                    Value::Array(items) => Some(Value::Array(items.into_iter().map(|item| match item {
                        Value::Object(fields) => Value::Object(fields.into_iter().filter(|(key, _)| keys.contains(key)).collect()),
                        other @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_)) => other,
                    }).collect())),
                    Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_) => None,
                });
                continue;
            }
            // `$slice:a,b`: `x.slice(a, b)` of an array (b optional).
            if let Some(bounds) = segment.strip_prefix("$slice:") {
                let (start, end) = bounds.split_once(',').unwrap_or((bounds, ""));
                let Ok(start) = start.parse::<usize>() else { return failed(format!("bad $slice start in {segment}")); };
                let end: Option<usize> = if end.is_empty() { None } else { let Ok(end) = end.parse::<usize>() else { return failed(format!("bad $slice end in {segment}")); }; Some(end) };
                current = current.and_then(|value| match value {
                    Value::Array(items) => {
                        let stop = end.unwrap_or(items.len()).min(items.len());
                        Some(Value::Array(items.into_iter().take(stop).skip(start).collect()))
                    }
                    Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_) => None,
                });
                continue;
            }
            // `$split:<text>`: a string split on that text.
            if let Some(separator) = segment.strip_prefix("$split:") {
                let separator = separator.to_owned();
                current = current.and_then(|value| match value {
                    Value::String(text) => Some(Value::Array(text.split(separator.as_str()).map(|part| json!(part)).collect())),
                    Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => None,
                });
                continue;
            }
            // `$duplicates`: the elements that occur more than once.
            if segment == "$duplicates" {
                current = current.and_then(|value| match value {
                    Value::Array(items) => Some(Value::Array(items.iter().enumerate().filter(|(index, item)| items.iter().position(|other| same(other, item)) != Some(*index)).map(|(_, item)| item.clone()).collect())),
                    Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_) => None,
                });
                continue;
            }
            // `$reversed`: a reversed copy of an array.
            if segment == "$reversed" {
                current = current.and_then(|value| match value {
                    Value::Array(mut items) => {
                        items.reverse();
                        Some(Value::Array(items))
                    }
                    Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_) => None,
                });
                continue;
            }
            // `$sorted`: a sorted copy of an array, in JavaScript's default text order.
            if segment == "$sorted" {
                current = current.and_then(|value| match value {
                    Value::Array(mut items) => {
                        items.sort_by_key(as_text);
                        Some(Value::Array(items))
                    }
                    Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_) => None,
                });
                continue;
            }
            if segment == "$size" {
                current = current.and_then(|value| match value {
                    Value::Array(items) => Some(json!(items.len())),
                    Value::Object(fields) => Some(json!(fields.len())),
                    Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => None,
                });
                continue;
            }
            if let Some(from) = segment.strip_prefix("$from:") {
                // Match TypeScript's Array.slice for the authored integer offsets.
                let start = from.parse::<i64>().ok();
                current = match (current, start) {
                    (Some(Value::Array(items)), Some(start)) => {
                        let offset = usize::try_from(start.unsigned_abs()).unwrap_or(usize::MAX);
                        let index = if start < 0 { items.len().saturating_sub(offset) } else { offset };
                        Some(Value::Array(items.into_iter().skip(index).collect()))
                    }
                    (Some(_) | None, _) => None,
                };
                continue;
            }
            if segment == "$json" {
                current = current.map(|value| Value::String(value.to_string()));
                continue;
            }
            current = match (current, segment.strip_prefix("$sum:")) {
                // `$sum:<field>`: the sum of that numeric field over an array (missing fields count 0).
                (Some(Value::Array(items)), Some(field)) => {
                    let total: f64 = items.iter().map(|item| item.get(field).and_then(Value::as_f64).unwrap_or(0.0)).sum();
                    serde_json::Number::from_f64(total).map(Value::Number)
                }
                (Some(value), None) => descend(&value, segment).cloned(),
                (Some(_) | None, _) => None,
            };
        }
        // A missing value reads as `undefined`, written here as an absent marker.
        Ok(current.unwrap_or_else(|| json!({"$undefined": true})))
    }

    fn substitute(&self, value: &Value) -> Step<Value> {
        if value.get("$number").is_some() {
            return unsupported("non-finite numbers (`$number`)");
        }
        for (op, unit) in [("$add", 0.0_f64), ("$mul", 1.0_f64), ("$min", f64::INFINITY), ("$max", f64::NEG_INFINITY), ("$floorDiv", f64::NAN), ("$ceilDiv", f64::NAN)] {
            if let Some(terms) = value.get(op).and_then(Value::as_array).filter(|_| value.as_object().is_some_and(|fields| fields.len() == 1)) {
                let mut numbers = Vec::with_capacity(terms.len());
                for term in terms {
                    // TypeScript's Number() makes a non-numeric term NaN, and so the whole result
                    // (a branch the case may never read, such as `"illegal" + 1`).
                    let Some(number) = arithmetic_operand(&self.substitute(term)?) else { return Ok(json!({"$number": "NaN"})) };
                    numbers.push(number);
                }
                let total = match (op, numbers.as_slice()) {
                    // `Math.floor(a / b)` / `Math.ceil(a / b)`.
                    ("$floorDiv", [a, b]) => (a / b).floor(),
                    ("$ceilDiv", [a, b]) => (a / b).ceil(),
                    ("$floorDiv" | "$ceilDiv", _) => return failed(format!("{op} needs two numbers")),
                    ("$add", _) => numbers.iter().fold(unit, |total, number| total + number),
                    ("$mul", _) => numbers.iter().fold(unit, |total, number| total * number),
                    ("$min", _) => numbers.iter().fold(unit, |total, number| total.min(*number)),
                    _ => numbers.iter().fold(unit, |total, number| total.max(*number)),
                };
                // Whole results stay integers, as in JavaScript, so engine fields typed as integers accept them.
                if total.fract() == 0.0 && total.abs() < 9_007_199_254_740_992.0 {
                    return Ok(json!(format!("{total:.0}").parse::<i64>()?));
                }
                return serde_json::Number::from_f64(total).map(Value::Number).map_or_else(|| failed(format!("{op} gave a non-finite number")), Ok);
            }
        }
        // `{"$in": [value, list]}`: whether the list holds the value (compared as text).
        if let Some(terms) = value.get("$in").and_then(Value::as_array).filter(|_| value.as_object().is_some_and(|fields| fields.len() == 1)) {
            let [needle, list] = terms.as_slice() else { return failed("$in needs a value and a list") };
            let needle = as_text(&self.substitute(needle)?);
            return match self.substitute(list)? {
                Value::Array(items) => Ok(Value::Bool(items.iter().any(|item| as_text(item) == needle))),
                other @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_)) => failed(format!("$in: no list, got {other}")),
            };
        }
        if let Some(race) = value.get("$deck").filter(|_| value.as_object().is_some_and(|fields| fields.len() == 1)) {
            let race = as_text(&self.substitute(race)?);
            return match self.shared.decks.get(&race) {
                Some(deck) => Ok(deck.clone()),
                None => failed(format!("no starter deck for {race} in generated/decks.json")),
            };
        }
        Ok(match value {
            Value::String(text) => {
                if let Some(name) = text.strip_prefix("${").and_then(|rest| rest.strip_suffix('}')).filter(|name| !name.contains('}')) {
                    self.value(&format!("${name}"))?
                } else {
                    Value::String(self.fill(text)?)
                }
            }
            Value::Array(items) => Value::Array(items.iter().map(|item| self.substitute(item)).collect::<Step<_>>()?),
            Value::Object(fields) => Value::Object(
                fields.iter().map(|(key, item)| Ok((key.clone(), self.substitute(item)?))).collect::<Step<_>>()?,
            ),
            other @ (Value::Null | Value::Bool(_) | Value::Number(_)) => other.clone(),
        })
    }

    /// The live value at a writable path (`state…` or `$name…`).
    fn target(&mut self, parts: &[String]) -> Step<&mut Value> {
        let Some((root, mut rest)) = parts.split_first() else { return failed("empty path") };
        let mut current = if root == "state" {
            &mut self.slot_mut()?.state
        } else if root == "catalog" {
            let Some((id, fields)) = rest.split_first() else { return unsupported("writing the whole catalog") };
            rest = fields;
            let id = id.strip_prefix("[\"").and_then(|inner| inner.strip_suffix("\"]")).unwrap_or(id);
            let slot = self.slot_mut()?;
            slot.content = None;
            match Arc::make_mut(&mut slot.catalog).get_mut(id) {
                Some(definition) => definition,
                None => return failed(format!("no card {id} in {}", parts.join("."))),
            }
        } else if let Some(name) = root.strip_prefix('$') {
            if let Some((slot_name, id)) = self.live_conflicts.get(name) {
                let slot_name = slot_name.clone();
                let id = id.clone();
                self.slots.get_mut(&slot_name).and_then(|slot| slot.state.get_mut("conflicts"))
                    .and_then(Value::as_array_mut)
                    .and_then(|conflicts| conflicts.iter_mut().find(|conflict| {
                        conflict.get("id").and_then(Value::as_str) == Some(id.as_str())
                    }))
                    .ok_or_else(|| Stop::Unsupported(format!("live addConflict binding {root} left its creating slot")))?
            } else if let Some((slot_name, id)) = self.live_source_actions.get(name) {
                let slot_name = slot_name.clone();
                let id = id.clone();
                self.slots.get_mut(&slot_name).and_then(|slot| slot.state.get_mut("sourceActions"))
                    .and_then(Value::as_array_mut)
                    .and_then(|actions| actions.iter_mut().find(|action| {
                        action.get("id").and_then(Value::as_str) == Some(id.as_str())
                    }))
                    .ok_or_else(|| Stop::Unsupported(format!("live beginCardAction binding {root} left its creating slot")))?
            } else if let Some(slot_name) = self.live_hands.get(name) {
                let Some((segment, fields)) = rest.split_first() else {
                    return unsupported(format!("writing the live hand {root}"));
                };
                let id = self.bindings.get(name).and_then(|cards| descend(cards, segment)?.get("id")?.as_str());
                rest = fields;
                id.and_then(|id| self.slots.get_mut(slot_name)?.state.get_mut("instances")?.get_mut(id))
                    .ok_or_else(|| Stop::Failed(format!("no card at {segment} in {}", parts.join("."))))?
            } else if let Some((slot_name, id)) = self.live_entries.get(name) {
                let Some((segment, fields)) = rest.split_first() else {
                    return unsupported(format!("writing the live entry list {root}"));
                };
                let Some(entry) = self.bindings.get_mut(name).and_then(|entries| descend_mut(entries, segment)) else {
                    return failed(format!("no value at {segment} in {}", parts.join(".")));
                };
                rest = fields;
                self.slots.get_mut(slot_name).and_then(|slot| slot.state.get_mut("conflicts"))
                    .and_then(Value::as_array_mut)
                    .and_then(|conflicts| conflicts.iter_mut().find(|conflict| {
                        conflict.get("id").and_then(Value::as_str) == Some(id.as_str())
                    }))
                    .and_then(|conflict| conflict.get_mut("commitments"))
                    .and_then(Value::as_array_mut)
                    .and_then(|commitments| commitments.iter_mut().find(|commitment| {
                        ["instanceId", "entryGeneration", "seatId", "sideSeat", "role"].iter()
                            .all(|key| commitment.get(key) == entry.get(key))
                    }))
                    .ok_or_else(|| Stop::Failed(format!("{root}: the live entry left its conflict")))?
            } else {
                match self.bindings.get_mut(name) {
                    Some(value) => value,
                    None => return failed(format!("unbound name {root}")),
                }
            }
        } else {
            return unsupported(format!("writing under {root}"));
        };
        for segment in rest {
            current = match descend_mut(current, segment) {
                Some(next) => next,
                None => return failed(format!("no value at {segment} in {}", parts.join("."))),
            };
        }
        Ok(current)
    }

    fn content(&mut self) -> Step<Arc<Content>> {
        let slot = self.slot_mut()?;
        if let Some(content) = &slot.content {
            return Ok(content.clone());
        }
        let content = Arc::new(Content::from_catalog(&slot.catalog).map_err(|error| Stop::Failed(error.to_string()))?);
        slot.content = Some(content.clone());
        Ok(content)
    }

    fn engine(&mut self) -> Step<Engine> {
        let content = self.content()?;
        let slot = self.slot()?;
        let mut engine = Engine::new(typed_state(&slot.state)?, content);
        engine.offers = slot.offers.clone();
        for (name, value) in &slot.flags {
            probe::set_fixture_flag(&mut engine, name, value);
        }
        Ok(engine)
    }

    /// The engine of the current slot without caching its content (for reads under `&self`).
    fn engine_now(&self) -> Step<Engine> {
        let slot = self.slot()?;
        let content = match &slot.content {
            Some(content) => content.clone(),
            None => Arc::new(Content::from_catalog(&slot.catalog).map_err(|error| Stop::Failed(error.to_string()))?),
        };
        let mut engine = Engine::new(typed_state(&slot.state)?, content);
        engine.offers = slot.offers.clone();
        for (name, value) in &slot.flags {
            probe::set_fixture_flag(&mut engine, name, value);
        }
        Ok(engine)
    }

    /// `agent`: see VOCABULARY.md.
    fn agent(&mut self, index: usize, step: &Value) -> Step<()> {
        let text = |key: &str| step.get(key).and_then(Value::as_str).map(str::to_owned);
        if let Some(name) = text("create") {
            let agent: Box<dyn DecisionAgent> = match text("kind").as_deref() {
                Some("legal-pass") => Box::new(agent::LegalPassAgent),
                Some("legal-random") => {
                    let seed = self.substitute(&step.get("seed").cloned().unwrap_or(json!(1)))?;
                    Box::new(agent::LegalRandomAgent::new(seed.as_u64().and_then(|seed| u32::try_from(seed).ok()).unwrap_or(1)))
                }
                Some("scripted") => Box::new(agent::ScriptedController::new(serde_json::from_value(self.substitute(&step.get("steps").cloned().unwrap_or(json!([])))?)?)),
                // Before any `base` there is no catalog: an empty one (`new HeuristicAgent([])`).
                Some("heuristic") => {
                    let content = if self.slots.contains_key(&self.current) { self.content()? } else { Arc::new(Content::default()) };
                    // `settings`: values that differ from the released player, to test one rule alone.
                    let settings = match PlayerSettings::parse(&step.get("settings").cloned().unwrap_or(json!({})).to_string()) {
                        Ok(settings) => settings,
                        Err(error) => return failed(format!("agent: {error}")),
                    };
                    Box::new(HeuristicAgent::with_settings(content, settings))
                }
                Some("turn-planning") => {
                    let content = self.content()?;
                    self.planners.insert(name, TurnPlanningAgent::new(HeuristicAgent::new(content)));
                    return Ok(());
                }
                other => return failed(format!("agent: unknown kind {other:?}")),
            };
            self.agents.insert(name, agent);
            return Ok(());
        }
        // `apply`: submit a command an agent returned, unchanged.
        if step.get("apply").is_some() {
            let command: MatchCommand = serde_json::from_value(self.substitute(&step.get("apply").cloned().unwrap_or(Value::Null))?)?;
            let actor = text("actor").unwrap_or_default();
            let mut engine = self.engine()?;
            return match engine.apply(&actor, &command) {
                Ok(result) => {
                    self.result = serde_json::to_value(&result)?;
                    self.store(&engine)?;
                    if step.get("allowError") != Some(&Value::Bool(true)) && self.result.get("ok") != Some(&Value::Bool(true)) {
                        return failed(format!("agent apply failed: {}", self.result));
                    }
                    Ok(())
                }
                Err(error @ EngineError::Unsupported(_)) => unsupported(error.to_string()),
                Err(error) => failed(format!("agent apply: {error}")),
            };
        }
        // `inspect`: a planner's current plan and counters, as TypeScript's `inspectPlan()`.
        if let Some(name) = text("inspect") {
            let Some(planner) = self.planners.get(&name) else { return failed(format!("agent: no planner {name}")) };
            let value = json!({
                "plan": serde_json::to_value(planner.plan())?, "diagnostics": serde_json::to_value(&planner.diagnostics)?,
                "revisions": planner.revisions, "priorityChecks": planner.priority_checks,
            });
            self.bind_value(text("as").unwrap_or_default(), value);
            return Ok(());
        }
        let planned = |name: &Option<String>| name.as_ref().is_some_and(|name| self.planners.contains_key(name));
        let planner_seated = step.get("run").and_then(Value::as_object).is_some_and(|seats| seats.values().any(|name| planned(&Some(as_text(name)))));
        let outcome: Step<Result<Value, AgentError>> = if planned(&text("decide")) {
            let observation = self.value(&text("observation").unwrap_or_default())?;
            let engine = self.engine()?;
            Ok(self.planned(&text("decide").unwrap_or_default(), &engine, observation, step)?)
        } else if planner_seated {
            Ok(self.run_with_planners(step)?)
        } else if let Some(name) = text("decide") {
            let observation = self.value(&text("observation").unwrap_or_default())?;
            let Some(controller) = self.agents.get_mut(&name) else { return failed(format!("agent: no controller {name}")) };
            Ok(controller.decide(&AgentInput::new(observation)).map(|command| json!({"command": command})))
        } else if let Some(name) = text("rank") {
            let observation = self.value(&text("observation").unwrap_or_default())?;
            let Some(controller) = self.agents.get(&name) else { return failed(format!("agent: no controller {name}")) };
            match controller.rank_json(&AgentInput::new(observation)) {
                Ok(Some(ranked)) => Ok(Ok(ranked)),
                Ok(None) => return failed("agent rank: only a heuristic controller ranks"),
                Err(error) => Ok(Err(error)),
            }
        } else if let Some(seats) = step.get("run") {
            let seats = self.substitute(seats)?;
            let mut chosen = Vec::new();
            for (seat, name) in seats.as_object().into_iter().flatten() {
                let name = as_text(name);
                let Some(controller) = self.agents.remove(&name) else { return failed(format!("agent: no controller {name}")) };
                chosen.push((seat.clone(), name, controller));
            }
            let deadline = self.substitute(&step.get("deadlineMs").cloned().unwrap_or(json!(1000)))?.as_f64().unwrap_or(1000.0);
            let limit = self.substitute(&step.get("limit").cloned().unwrap_or(json!(400)))?.as_u64().unwrap_or(400);
            let mut engine = self.engine()?;
            let mut seated: Vec<(String, Box<dyn DecisionAgent>)> = Vec::new();
            let mut names = Vec::new();
            for (seat, name, controller) in chosen {
                names.push(name);
                seated.push((seat, controller));
            }
            let report = agent::run_seat_agents(&mut engine, &mut seated, deadline, limit);
            for (name, (_, controller)) in names.into_iter().zip(seated) {
                self.agents.insert(name, controller);
            }
            // Commands applied before an error stay applied, as on TypeScript's live engine.
            self.store(&engine)?;
            Ok(report.map(|report| report.to_json()))
        } else {
            return failed("agent: needs create, decide, rank or run");
        };
        let throws = step.get("throws").map(|pattern| self.substitute(pattern)).transpose()?;
        match (outcome?, throws) {
            (Err(AgentError::Engine(error @ EngineError::Unsupported(_))), _) => unsupported(error.to_string()),
            (Ok(value), None) => {
                if let Some(name) = step.get("as").and_then(Value::as_str) {
                    self.bind_value(name.to_owned(), value);
                }
                Ok(())
            }
            (Ok(_), Some(pattern)) => {
                self.expectations.push((index, Some(format!("expected the agent to throw /{}/, it returned", as_text(&pattern)))));
                Ok(())
            }
            (Err(error), Some(pattern)) => {
                let message = error.to_string();
                let ok = pattern == Value::Bool(true) || text_matches(&as_text(&pattern), &message, "i")?;
                self.expectations.push((index, (!ok).then(|| format!("expected /{}/, threw {message}", as_text(&pattern)))));
                Ok(())
            }
            (Err(error), None) => failed(format!("agent: {error}")),
        }
    }

    /// A `turn-planning` controller's answer, planned from `engine` as the server plans it (`gateway.rs`):
    /// from a fresh state of the same factions. Untimed unless `timed`, so only `maxSteps` stops the search.
    fn planned(&mut self, name: &str, engine: &Engine, observation: Value, step: &Value) -> Step<Result<Value, AgentError>> {
        let number = |run: &Self, key: &str, default: f64| -> Step<f64> {
            Ok(run.substitute(&step.get(key).cloned().unwrap_or(json!(default)))?.as_f64().unwrap_or(default))
        };
        let (max_steps, deadline_ms) = (number(self, "maxSteps", 192.0)?, number(self, "deadlineMs", 5000.0)?);
        let seat = observation.get("recipient").and_then(Value::as_str).unwrap_or_default().to_owned();
        let factions: Vec<Value> = engine.state.factions.iter().map(|faction| {
            json!({"seatId": faction.seat_id, "factionId": faction.faction_id, "race": faction.race,
                "displayName": faction.display_name, "designations": faction.designations})
        }).collect();
        let manifest = serde_json::to_value(&engine.state.manifest)?;
        let baseline = match Engine::fresh_match_state(&engine.state.match_id, &manifest, &factions, 1.0) {
            Ok(baseline) => baseline,
            Err(error) => return Ok(Err(AgentError::Engine(error))),
        };
        let start = match engine.seat_start(&seat, &observation, &baseline) {
            Ok(start) => start,
            Err(error) => return Ok(Err(AgentError::Engine(error))),
        };
        let input = AgentInput::new(observation);
        let Some(planner) = self.planners.get_mut(name) else { return failed(format!("agent: no planner {name}")) };
        let request = planner::PlanRequest { input: &input, start: Some(&start), max_steps, deadline_ms, untimed: step.get("timed") != Some(&Value::Bool(true)) };
        Ok(match planner.decide(&request) {
            Ok(decided) => Ok(json!({
                "command": decided.command, "path": decided.path, "plan": serde_json::to_value(planner.plan())?,
                "diagnostics": serde_json::to_value(&planner.diagnostics)?, "revisions": planner.revisions, "priorityChecks": planner.priority_checks,
            })),
            Err(error) => Err(error),
        })
    }

    /// `run` with a `turn-planning` seat: each pending chooser's controller answers in turn, until `limit`
    /// decisions, a finished match, no decision, a seat without a controller, or the `until` expectation holds.
    fn run_with_planners(&mut self, step: &Value) -> Step<Result<Value, AgentError>> {
        let seats = self.substitute(step.get("run").unwrap_or(&Value::Null))?;
        let limit = self.substitute(&step.get("limit").cloned().unwrap_or(json!(400)))?.as_u64().unwrap_or(400);
        let until = step.get("until").cloned();
        let mut engine = self.engine()?;
        let (mut decisions, mut reason) = (0_u64, "decision-limit");
        while decisions < limit {
            if serde_json::to_value(engine.state.status)? == json!("finished") {
                reason = "finished";
                break;
            }
            let Some(seat) = engine.state.pending.as_ref().map(|pending| pending.chooser_seat.clone()) else {
                reason = "no-decision";
                break;
            };
            let Some(name) = seats.get(&seat).map(as_text) else {
                reason = "unseated";
                break;
            };
            let observation = match engine.project(&seat) {
                Ok(observation) => observation,
                Err(error) => return Ok(Err(AgentError::Engine(error))),
            };
            let answer = if self.planners.contains_key(&name) {
                self.planned(&name, &engine, observation, step)?.map(|planned| planned.get("command").cloned().unwrap_or_default())
            } else {
                let Some(controller) = self.agents.get_mut(&name) else { return failed(format!("agent: no controller {name}")) };
                controller.decide(&AgentInput::new(observation))
            };
            let mut command = match answer {
                Ok(command) => command,
                Err(error) => return Ok(Err(error)),
            };
            self.serial += 1;
            if let Some(fields) = command.as_object_mut() {
                fields.insert("matchId".into(), json!(engine.state.match_id));
                fields.insert("commandId".into(), json!(format!("case-run-{}", self.serial)));
            }
            let result = match engine.apply(&seat, &MatchCommand::from_value(command)?) {
                Ok(result) => result,
                Err(error) => return Ok(Err(AgentError::Engine(error))),
            };
            if !result.ok {
                self.store(&engine)?;
                return Ok(Err(AgentError::Rejected(result.error.map(|error| error.message).unwrap_or_default())));
            }
            decisions += 1;
            self.store(&engine)?;
            if let Some(until) = &until && self.check(until)?.is_none() {
                reason = "until";
                break;
            }
        }
        self.store(&engine)?;
        Ok(Ok(json!({"reason": reason, "decisions": decisions})))
    }

    fn store(&mut self, engine: &Engine) -> Step<()> {
        seat_reads_match(engine)?;
        let state = serde_json::to_value(&engine.state)?;
        let slot = self.slot_mut()?;
        slot.state = state;
        slot.offers = engine.offers.clone();
        Ok(())
    }

    /// `id` is the step's `commandId`, for tests whose outcome depends on it.
    fn command(&mut self, actor: &str, kind: &str, args: Value, allow_error: bool, id: Option<String>) -> Step<()> {
        self.serial += 1;
        let mut engine = self.engine()?;
        let command: MatchCommand = serde_json::from_value(json!({
            "matchId": engine.state.match_id, "commandId": id.unwrap_or_else(|| format!("case-{}", self.serial)),
            "expectedVersion": engine.state.version, "kind": kind, "args": args,
        }))?;
        match engine.apply(actor, &command) {
            Ok(result) => {
                self.result = serde_json::to_value(&result)?;
                if self.result.get("ok") != Some(&Value::Bool(true)) {
                    self.detach_live_conflicts(&self.current.clone())?;
                }
                self.store(&engine)?;
                if !allow_error && self.result.get("ok") != Some(&Value::Bool(true)) {
                    return failed(format!("command {kind} failed: {}", self.result));
                }
                Ok(())
            }
            Err(error @ EngineError::Unsupported(_)) => unsupported(error.to_string()),
            Err(error) => failed(format!("command {kind}: {error}")),
        }
    }

    fn argument(&self, arg: &Value) -> Step<Value> {
        if let Some(path) = arg.get("$ref").and_then(Value::as_str) {
            // Probes take objects by ID.
            let value = self.value(path)?;
            // A bound copy under an ID the state doesn't hold is passed whole.
            let detached = path.starts_with('$') && value.get("id").and_then(Value::as_str).is_some_and(|id| {
                self.slot().is_ok_and(|slot| {
                    slot.state.get("instances").and_then(|all| all.get(id)).is_none()
                        && !slot.state.as_object().into_iter().flat_map(|fields| fields.values())
                            .filter_map(Value::as_array).flatten()
                            .any(|entry| entry.get("id").is_some_and(|found| found == id))
                })
            });
            return Ok(if detached { value } else { value.get("id").cloned().unwrap_or(value) });
        }
        if let Some(path) = arg.get("$path").and_then(Value::as_str) {
            return self.value(path);
        }
        if let Some(items) = arg.get("$set") {
            return self.substitute(items);
        }
        if arg.get("$number").is_some() {
            return unsupported("non-finite numbers (`$number`)");
        }
        if let Some(path) = arg.get("$jsonCopy").and_then(Value::as_str) {
            return self.value(path);
        }
        // Predicates over arguments.
        if let Some(term) = arg.get("$not") {
            return Ok(Value::Bool(!truthy(&self.argument(term)?)));
        }
        for (key, wanted) in [("$and", false), ("$or", true)] {
            if let Some(terms) = arg.get(key).and_then(Value::as_array) {
                for term in terms {
                    if truthy(&self.argument(term)?) == wanted {
                        return Ok(Value::Bool(wanted));
                    }
                }
                return Ok(Value::Bool(!wanted));
            }
        }
        if let Some([needle, list]) = arg.get("$in").and_then(Value::as_array).map(Vec::as_slice)
            && needle.get("$invoke").is_some()
        {
            let needle = as_text(&self.argument(needle)?);
            return match self.argument(list)? {
                Value::Array(items) => Ok(Value::Bool(items.iter().any(|item| as_text(item) == needle))),
                other @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_)) => failed(format!("$in: no list, got {other}")),
            };
        }
        // This fixture expression is intentionally limited to the pure lookups used by authored
        // cases; arbitrary mutating engine invocations remain guarded.
        if let Some(spec) = arg.get("$invoke") {
            let Some(fields) = spec.as_object() else {
                return unsupported("nested `$invoke`: expected an object");
            };
            if fields.keys().any(|key| !["method", "args", "path"].contains(&key.as_str())) {
                return unsupported("nested `$invoke`: unsupported fields");
            }
            let Some(method) = spec.get("method").and_then(Value::as_str)
                .filter(|method| [
                    "behavior", "canParticipate", "deck", "def", "effectiveBoldTraits", "hostTextBlanked", "inPlay",
                    "participationTextAllows", "sponsorshipRace",
                ].contains(method))
            else {
                return unsupported("nested `$invoke`: expected a pure lookup");
            };
            let Some(args) = spec.get("args").and_then(Value::as_array) else {
                return unsupported("nested `$invoke`: expected arguments");
            };
            let args = args.iter().map(|arg| {
                if let Some(id) = arg.get("$card") {
                    let id = as_text(&self.substitute(id)?);
                    return self.slot()?.catalog.get(&id).cloned()
                        .ok_or_else(|| Stop::Failed(format!("no catalog definition {id}")));
                }
                self.argument(arg)
            }).collect::<Step<Vec<_>>>()?;
            let mut value = Self::read_helper_probe(&self.engine_now()?, method, &args)?;
            let path = match spec.get("path") {
                Some(Value::String(path)) => Some(path.as_str()),
                Some(_) => return unsupported("nested `$invoke` path must be a string"),
                None => None,
            };
            if let Some(path) = path {
                // As TypeScript's `segments`: `${name}` parts are filled in first.
                for segment in self.segments(path)? {
                    value = descend(&value, &segment).cloned()
                        .unwrap_or_else(|| json!({"$undefined": true}));
                }
            }
            return Ok(value);
        }
        if ["$invoke", "$catalogValues", "$out", "$fn", "$newMap", "$and", "$or", "$record", "$catalogCopy", "$partial"].iter().any(|key| arg.get(key).is_some()) {
            return unsupported("`$invoke`, `$catalogValues`, `$out`, `$fn`, `$newMap`, `$and`, `$or`, `$record`, `$catalogCopy` and `$partial` arguments");
        }
        match arg {
            // An inline record or list can hold live paths.
            Value::Object(fields) if !fields.keys().any(|key| key.starts_with('$')) => Ok(Value::Object(
                fields.iter().map(|(key, item)| Ok((key.clone(), self.inline_field(item)?))).collect::<Step<_>>()?,
            )),
            Value::Array(items) => Ok(Value::Array(items.iter().map(|item| self.inline_field(item)).collect::<Step<_>>()?)),
            Value::Object(_) | Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => self.substitute(arg),
        }
    }

    fn inline_field(&self, item: &Value) -> Step<Value> {
        match item {
            Value::Object(fields) if fields.len() == 1 => {
                match fields.get("$ref").or_else(|| fields.get("$path")).and_then(Value::as_str) {
                    Some(path) => self.value(path),
                    None if fields.contains_key("$invoke") => self.argument(item),
                    None => self.substitute(item),
                }
            }
            Value::Object(fields) if !fields.keys().any(|key| key.starts_with('$')) => self.argument(item),
            Value::Array(_) => self.argument(item),
            Value::Object(_) | Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => self.substitute(item),
        }
    }

    /// Resolve a case's definition argument without reducing its printing to an instance ID.
    fn definition_argument(&mut self, definition: &Value) -> Step<Value> {
        if let Some(id) = definition.get("$card") {
            let id = as_text(&self.substitute(id)?);
            return self.slot()?.catalog.get(&id).cloned().ok_or_else(|| {
                Stop::Failed(format!("no catalog definition {id}"))
            });
        }
        if let Some(path) = definition.get("$ref").and_then(Value::as_str) {
            return self.value(path);
        }
        if let Some(nested) = definition.get("$invoke") {
            let Some([card]) = nested.get("args").and_then(Value::as_array).map(Vec::as_slice) else {
                return unsupported("unsupported definition invocation");
            };
            if nested.get("method").and_then(Value::as_str) != Some("def")
                || nested.get("path").is_some()
            {
                return unsupported("unsupported definition invocation");
            }
            let card = self.argument(card)?;
            return Self::read_helper_probe(&self.engine()?, "def", &[card]);
        }
        self.argument(definition)
    }

    fn step(&mut self, index: usize, step: &Value) -> Step<()> {
        // `each`: the step once per element of that list, with the element bound as `item`.
        if let Some(each) = step.get("each") {
            let items = match self.value(&as_text(each))? {
                Value::Array(items) => items,
                other @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_)) => return failed(format!("each: no list, got {other}")),
            };
            let mut single = step.clone();
            if let Some(fields) = single.as_object_mut() {
                fields.remove("each");
            }
            for item in items {
                self.bind_value("item".to_owned(), item);
                self.step(index, &single)?;
            }
            return Ok(());
        }
        let field = |key: &str| step.get(key).cloned().unwrap_or(Value::Null);
        let text = |key: &str| -> Step<String> {
            match step.get(key) {
                Some(value) => Ok(as_text(&self.substitute(value)?)),
                None => failed(format!("missing `{key}`")),
            }
        };
        let op = step.get("op").and_then(Value::as_str).unwrap_or_default();
        if !self.recorders.is_empty() && mentions(step, &self.recorders) {
            match op {
                "expect" | "set" | "delete" => {}
                "bind" => { self.recorders.insert(text("as")?); }
                _ => return unsupported(format!("`{op}` reading a `spy`/`watch` recorder")),
            }
            return Ok(());
        }
        match op {
            "base" => {
                let name = match step.get("base") {
                    Some(_) => format!("{}.json", text("base")?),
                    None => match self.shared.index.get(&format!("{}{index}", self.key)).and_then(Value::as_str) {
                        Some(path) => path.to_owned(),
                        None => return failed("no base-index entry for this fixture base: run `npm run cases:bases`"),
                    },
                };
                let base = self.shared.base(&name).map_err(|error| Stop::Failed(error.to_string()))?;
                let mut catalog = None;
                let patches = base.get("catalogPatches").and_then(Value::as_object);
                if patches.is_some_and(|patches| !patches.is_empty()) {
                    let mut patched = (*self.shared.reference).clone();
                    for (id, definition) in patches.into_iter().flatten() {
                        if definition.is_null() {
                            patched.shift_remove(id);
                        } else {
                            patched.insert(id.clone(), definition.clone());
                        }
                    }
                    catalog = Some(Arc::new(patched));
                }
                let patched = catalog.is_some();
                let content = if patched { None } else { self.shared.reference_content.clone() };
                let slot = Slot {
                    state: base.get("state").cloned().unwrap_or(Value::Null),
                    catalog: catalog.unwrap_or_else(|| self.shared.reference.clone()),
                    content,
                    offers: NativeOffers::default(),
                    retrieving_card_id: None,
                    flags: Vec::new(),
                };
                for (key, value) in base.get("bindings").and_then(Value::as_object).into_iter().flatten() {
                    self.bind_value(key.clone(), value.clone());
                }
                let as_name = step.get("as").and_then(Value::as_str).unwrap_or("main").to_owned();
                self.detach_live_conflicts(&as_name)?;
                self.slots.insert(as_name.clone(), slot);
                self.current = as_name;
                let content = self.content()?;
                if !patched {
                    self.shared.reference_content.get_or_insert(content);
                }
            }
            // `$name` is an engine a live `call` returned.
            "use" => self.current = text("engine")?.trim_start_matches('$').to_owned(),
            "restart" => {
                let state = match step.get("state") {
                    Some(value) => Some(self.substitute(value)?),
                    None => None,
                };
                let slot = self.slot()?;
                let copy = Slot { state: state.unwrap_or_else(|| slot.state.clone()), catalog: slot.catalog.clone(), content: slot.content.clone(), offers: NativeOffers::default(), retrieving_card_id: None, flags: Vec::new() };
                let as_name = step.get("as").and_then(Value::as_str).unwrap_or("main").to_owned();
                self.detach_live_conflicts(&as_name)?;
                self.slots.insert(as_name.clone(), copy);
                self.current = as_name;
            }
            "save" => {
                let state = self.slot()?.state.clone();
                self.saved.insert(text("name")?, state);
            }
            "restore" => {
                let name = text("name")?;
                let Some(state) = self.saved.get(&name).cloned() else { return failed(format!("nothing saved as {name}")) };
                self.detach_live_conflicts(&self.current.clone())?;
                let slot = self.slot_mut()?;
                slot.state = state;
                slot.offers = NativeOffers::default();
            }
            "command" => {
                let args = self.substitute(&step.get("args").cloned().unwrap_or_else(|| json!({})))?;
                let id = if step.get("commandId").is_some() { Some(text("commandId")?) } else { None };
                self.command(&text("actor")?, &text("kind")?, args, field("allowError") == Value::Bool(true), id)?;
            }
            "action" => {
                // The fixtures' chooseAction: a one-option Action prompt, then its answer.
                let (actor, option) = (text("actor")?, text("option")?);
                let prefix = if step.get("prefix").is_some() { text("prefix")? } else { "wave-action".to_owned() };
                let id = if step.get("commandId").is_some() { Some(text("commandId")?) } else { None };
                let phase = if step.get("phase").is_some() { Some(text("phase")?) } else { None };
                let opportunity = step.get("opportunitySeat") == Some(&Value::Bool(true));
                let slot = self.slot_mut()?;
                let serial = slot.state.get("nextSerial").and_then(Value::as_u64).unwrap_or_default();
                let decision = format!("{prefix}-{serial}");
                let Some(state) = slot.state.as_object_mut() else { return failed("state is an object") };
                state.insert("nextSerial".to_owned(), json!(serial + 1));
                if let Some(phase) = &phase {
                    state.insert("phase".to_owned(), json!(phase));
                }
                if opportunity {
                    state.insert("actionOpportunitySeat".to_owned(), json!(actor));
                }
                state.insert("pending".to_owned(), json!({
                    "decisionId": decision, "chooserSeat": actor, "kind": "action", "optional": false, "visibility": "public",
                    "prompt": "Action", "publicPrompt": "Action", "options": [{"id": option, "label": option}], "min": 1, "max": 1,
                    "resume": {"flow": "action"},
                }));
                self.command(&actor, "submitChoice", json!({"decisionId": decision, "optionIds": [option]}), field("allowError") == Value::Bool(true), id)?;
            }
            "choose" => {
                let pending = self.value("state.pending")?;
                let (Some(decision), Some(chooser)) = (pending.get("decisionId").cloned(), pending.get("chooserSeat").and_then(Value::as_str)) else {
                    return failed("choose: nothing pending");
                };
                let chooser = chooser.to_owned();
                let actor = if step.get("actor").is_some() { text("actor")? } else { chooser.clone() };
                if actor != chooser {
                    return failed(format!("choose: expected {actor} to choose, pending {chooser}"));
                }
                let options = match step.get("options") {
                    Some(options) => self.substitute(options)?,
                    None => json!([text("option")?]),
                };
                let id = if step.get("commandId").is_some() { Some(text("commandId")?) } else { None };
                self.command(&actor, "submitChoice", json!({"decisionId": decision, "optionIds": options}), field("allowError") == Value::Bool(true), id)?;
            }
            "set" | "delete" => {
                let path = step.get("path").and_then(Value::as_str).unwrap_or_default();
                let root = path.strip_prefix('$').map(|rest| rest.split(['.', '[']).next().unwrap_or(rest));
                if root.is_some_and(|name| self.live_behaviors.contains(name)) {
                    return unsupported("`set` on a live behavior");
                }
                let mut parts = self.segments(path)?;
                let Some(last) = parts.pop() else { return failed("empty path") };
                let mut value = if op == "set" { Some(self.substitute(&field("value"))?) } else { None };
                if let Some(value) = &mut value {
                    integers(value);
                }
                if root.is_some_and(|name| self.engine_names.contains(name)) {
                    if parts.len() != 1 || !ENGINE_MARKERS.contains(&last.as_str()) {
                        return unsupported(format!("`{op}` of the engine field {last}"));
                    }
                    let flags = &mut self.slot_mut()?.flags;
                    flags.retain(|(known, _)| *known != last);
                    flags.extend(value.map(|value| (last, value)));
                    return Ok(());
                }
                let parent = self.target(&parts)?;
                match (position(parent, &last), value) {
                    (Some(Position::Key(key)), Some(value)) => match parent.as_object_mut() {
                        // `{"$undefined": true}` leaves the field absent, as `x.f = undefined` does once serialized.
                        Some(object) if value.get("$undefined").is_some() => { object.shift_remove(&key); }
                        Some(object) => { object.insert(key, value); }
                        None => return failed(format!("no object at {}", parts.join("."))),
                    },
                    (Some(Position::Key(key)), None) => { parent.as_object_mut().map(|object| object.shift_remove(&key)); }
                    (Some(Position::Index(at)), Some(value)) => match parent.get_mut(at) {
                        Some(slot) => *slot = value,
                        // `items[items.length] = x` appends, as in the TypeScript harness.
                        None => match parent.as_array_mut().filter(|items| at == items.len()) {
                            Some(items) => items.push(value),
                            None => return failed(format!("no element {at}")),
                        },
                    },
                    (Some(Position::Index(at)), None) => {
                        if let Some(items) = parent.as_array_mut().filter(|items| at < items.len()) { items.remove(at); }
                    }
                    (None, _) => return failed(format!("cannot resolve {last}")),
                }
            }
            "merge" => {
                let value = self.substitute(&field("value"))?;
                let parts = self.segments(step.get("path").and_then(Value::as_str).unwrap_or_default())?;
                let target = self.target(&parts)?;
                let (Some(object), Some(fields)) = (target.as_object_mut(), value.as_object()) else { return failed("merge needs objects") };
                for (key, item) in fields {
                    object.insert(key.clone(), item.clone());
                }
            }
            "push" => {
                let value = self.substitute(&field("value"))?;
                let parts = self.segments(step.get("path").and_then(Value::as_str).unwrap_or_default())?;
                let target = self.target(&parts);
                // A missing array is created first, as the original's `x ??= []` does.
                let target = match target {
                    Ok(found) => found,
                    Err(_) => {
                        let Some((last, parent)) = parts.split_last() else { return failed("empty path") };
                        let holder = self.target(parent)?;
                        let Some(object) = holder.as_object_mut() else { return failed("push: no object to hold the array") };
                        object.entry(last.clone()).or_insert_with(|| json!([]))
                    }
                };
                let Some(items) = target.as_array_mut() else { return failed("push: not an array") };
                let values = match value {
                    Value::Array(values) => values,
                    other @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_)) => vec![other],
                };
                // `at`: insert at that index instead of appending (0 is the front, as `unshift`).
                match step.get("at").and_then(Value::as_u64).map(usize::try_from) {
                    Some(Ok(at)) if at <= items.len() => {
                        items.splice(at..at, values);
                    }
                    Some(_) => return failed("push: `at` is past the end"),
                    None => items.extend(values),
                }
            }
            "serial" => {
                let name = text("as")?;
                let slot = self.slot_mut()?;
                let current = slot.state.get("nextSerial").and_then(Value::as_u64).unwrap_or_default();
                if let Some(object) = slot.state.as_object_mut() {
                    object.insert("nextSerial".to_owned(), json!(current + 1));
                }
                self.bind_value(name, json!(current));
            }
            "defineCard" | "patchCard" => {
                let id = text("id")?;
                let set = self.substitute(&step.get("set").cloned().unwrap_or_else(|| json!({})))?;
                let merge = self.substitute(&step.get("merge").cloned().unwrap_or_else(|| json!({})))?;
                let source = if op == "defineCard" { step.get("from").map(|_| text("from")).transpose()? } else { Some(id.clone()) };
                let slot = self.slot_mut()?;
                let mut definition = match source {
                    Some(from) => match slot.catalog.get(&from) {
                        Some(found) => found.clone(),
                        None => return failed(format!("{op}: no card {from}")),
                    },
                    None => json!({}),
                };
                let Some(object) = definition.as_object_mut() else { return failed("a definition is an object") };
                for (key, value) in set.as_object().into_iter().flatten() {
                    object.insert(key.clone(), value.clone());
                }
                for (key, value) in merge.as_object().into_iter().flatten() {
                    let mut merged = object.get(key).and_then(Value::as_object).cloned().unwrap_or_default();
                    for (inner, item) in value.as_object().into_iter().flatten() {
                        merged.insert(inner.clone(), item.clone());
                    }
                    object.insert(key.clone(), Value::Object(merged));
                }
                if op == "defineCard" {
                    object.insert("id".to_owned(), json!(id));
                }
                Arc::make_mut(&mut slot.catalog).insert(id, definition);
                slot.content = None;
            }
            "inject" => self.inject(step)?,
            "find" => {
                let definition = text("definition")?;
                let seat = if step.get("seat").is_some() { Some(text("seat")?) } else { None };
                let zone = if step.get("zone").is_some() { Some(text("zone")?) } else { None };
                let skip = step.get("index").and_then(Value::as_u64).and_then(|index| usize::try_from(index).ok()).unwrap_or(0);
                let state = &self.slot()?.state;
                let found = state.get("instances").and_then(Value::as_object).into_iter().flatten().map(|(_, card)| card).filter(|card| {
                    card.get("definitionId").and_then(Value::as_str) == Some(definition.as_str())
                        && seat.as_deref().is_none_or(|seat| card.get("ownerSeat").and_then(Value::as_str) == Some(seat))
                        && zone.as_deref().is_none_or(|zone| card.get("zone").and_then(Value::as_str) == Some(zone))
                }).nth(skip).and_then(|card| card.get("id").cloned());
                let Some(id) = found else { return failed(format!("find: no {definition}")) };
                self.bind_value(text("as")?, id);
            }
            "bind" => {
                // `value` instead of `path`: a literal.
                if let Some(value) = step.get("value") {
                    let value = self.substitute(value)?;
                    self.bind_value(text("as")?, value);
                    return Ok(());
                }
                let found = self.value(step.get("path").and_then(Value::as_str).unwrap_or_default())?;
                // `where`: the elements for which that argument is truthy, each bound as `param` first.
                if let Some(condition) = step.get("where") {
                    let Value::Array(items) = found else { return failed("bind where: the path is not a list") };
                    let (param, name) = (text("param")?, text("as")?);
                    let mut kept = Vec::new();
                    for item in items {
                        self.bind_value(param.clone(), item.clone());
                        if truthy(&self.argument(condition)?) {
                            kept.push(item);
                        }
                    }
                    self.bind_value(name, Value::Array(kept));
                    return Ok(());
                }
                let value = match step.get("default") {
                    Some(default) if found.get("$undefined").is_some() => self.substitute(default)?,
                    _ => found,
                };
                self.bind_value(text("as")?, value);
            }
            "invoke" => self.invoke(index, step)?,
            "agent" => self.agent(index, step)?,
            "engineFlag" if field("name") == "retrievingCardId" => {
                let target = self.substitute(&field("value"))?;
                let Some(target) = target.as_str().filter(|target| !target.is_empty()) else {
                    return unsupported("retrievingCardId: expected a target id");
                };
                self.slot_mut()?.retrieving_card_id = Some(target.to_owned());
            }
            "engineFlag" => {
                let name = as_text(&field("name"));
                let value = self.substitute(&field("value"))?;
                // Checked on a scratch engine first: a field without a counterpart stops the test.
                let inert = ENGINE_MARKERS.contains(&name.as_str()) || READ_SCOPE_FIELDS.contains(&name.as_str());
                if !inert && !probe::set_fixture_flag(&mut self.engine()?, &name, &value) {
                    return unsupported(format!("engine flag {name}"));
                }
                let flags = &mut self.slot_mut()?.flags;
                flags.retain(|(known, _)| *known != name);
                flags.push((name, value));
            }
            "call" => self.call_helper(index, step)?,
            "scope" => self.scope(index, step)?,
            "unspy" | "unwatch" if !self.recorders.is_empty() => {}
            "spy" | "unspy" | "watch" | "unwatch" => {
                let known = RECORDER_TESTS.iter().any(|(file, name)| {
                    self.key.strip_prefix(file).is_some_and(|rest| rest.starts_with('|') && ["|", "#"].iter().any(|end| rest.contains(&format!("{name}{end}"))))
                });
                let plain = step.as_object().is_some_and(|fields| fields.keys().all(|key| {
                    ["op", "object", "module", "method", "as", "fields", "capture", "path", "field"].contains(&key.as_str())
                }));
                if !known || !plain {
                    return unsupported("`spy`/`watch`: TypeScript call and read recorders");
                }
                self.recorders.insert(text("as")?);
            }
            // Every combination of the `over` lists, in key order (the last varies fastest), each name
            // bound, then the nested `steps`.
            "for" => {
                let mut lists = Vec::new();
                for (name, list) in step.get("over").and_then(Value::as_object).into_iter().flatten() {
                    let values = match list {
                        Value::String(path) => self.value(path)?,
                        other @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => self.substitute(other)?,
                    };
                    let Value::Array(values) = values else { return failed(format!("for: {name} is not a list")) };
                    lists.push((name.clone(), values));
                }
                let steps = step.get("steps").and_then(Value::as_array).cloned().unwrap_or_default();
                let mut positions = vec![0_usize; lists.len()];
                if lists.iter().all(|(_, values)| !values.is_empty()) {
                    loop {
                        for ((name, values), &position) in lists.iter().zip(&positions) {
                            if let Some(value) = values.get(position) {
                                self.bind_value(name.clone(), value.clone());
                            }
                        }
                        for inner in &steps {
                            self.step(index, inner)?;
                        }
                        // The next combination: advance the last position, carrying leftwards.
                        let mut depth = positions.len();
                        loop {
                            if depth == 0 {
                                return Ok(());
                            }
                            depth -= 1;
                            let (Some(position), Some((_, values))) = (positions.get_mut(depth), lists.get(depth)) else {
                                return failed("`for`: a position without its list");
                            };
                            *position += 1;
                            if *position < values.len() {
                                break;
                            }
                            *position = 0;
                        }
                    }
                }
            }
            // A state outside the typed model (VOCABULARY.md): run the leading writes, expect the typed
            // model to refuse the result, then put the state back. The rest are TypeScript's own checks.
            "refused" => {
                let saved = self.slot()?.state.clone();
                for inner in step.get("steps").and_then(Value::as_array).into_iter().flatten() {
                    if !inner.get("op").and_then(Value::as_str).is_some_and(|op| ["set", "delete", "merge", "push"].contains(&op)) {
                        break;
                    }
                    self.step(index, inner)?;
                }
                let accepted = typed_state(&self.slot()?.state).is_ok();
                self.slot_mut()?.state = saved;
                self.expectations.push((index, accepted.then(|| "expected the typed model to refuse the state, it was accepted".to_owned())));
            }
            // Ends the `scope` around it, which expects this message.
            "raise" => return failed(text("message")?),
            "expect" => {
                let outcome = self.check(step)?;
                self.expectations.push((index, outcome));
            }
            other => return failed(format!("unknown op {other}")),
        }
        Ok(())
    }

    /// `scope`: the nested steps inside the engine's `withX(…, callback)`.
    fn scope(&mut self, index: usize, step: &Value) -> Step<()> {
        let name = step.get("method").or_else(|| step.get("function")).map(as_text).unwrap_or_default();
        let previous = match name.as_str() {
            // The conflict whose benefits the callback records.
            "withConflictBenefit" => {
                let conflict = step.pointer("/args/0").cloned().unwrap_or(Value::Null);
                let conflict = self.argument(&conflict)?;
                let Some(id) = conflict.as_str().or_else(|| conflict.get("id").and_then(Value::as_str)) else {
                    return failed("withConflictBenefit: no conflict");
                };
                let flag = ("conflictRewardContextId".to_owned(), json!(id));
                let flags = &mut self.slot_mut()?.flags;
                let previous = flags.clone();
                flags.retain(|(known, _)| *known != flag.0);
                flags.push(flag);
                Some((self.current.clone(), previous))
            }
            // Read caches: they change how often a value is computed, not the value.
            "stats.withProjectionStatCache" | "stats.withoutProjectionStatCache" | "withParticipationReadScope"
            | "withAmbassadorOfferPreviewScope" | "withReadyActionPreviewScope" => None,
            other => return unsupported(format!("`scope` of {other}")),
        };
        let mut outcome = Ok(());
        for inner in step.get("steps").and_then(Value::as_array).into_iter().flatten() {
            outcome = self.step(index, inner);
            if outcome.is_err() {
                break;
            }
        }
        if let Some((slot, flags)) = previous && let Some(slot) = self.slots.get_mut(&slot) {
            slot.flags = flags;
        }
        // `throws`, as on `invoke`: the scope must end with that error.
        let Some(expected) = step.get("throws") else { return outcome };
        let problem = match outcome {
            Ok(()) => Some(format!("expected {name} to throw {expected}, it returned")),
            Err(Stop::Failed(_)) if *expected == Value::Bool(true) => None,
            Err(Stop::Failed(message)) => {
                let pattern = as_text(&self.substitute(expected)?);
                (!text_matches(&pattern, &message, "i")?).then(|| format!("expected /{pattern}/, threw {message}"))
            }
            Err(stop @ Stop::Unsupported(_)) => return Err(stop),
        };
        self.expectations.push((index, problem));
        Ok(())
    }

    /// `injectCard` from `card-matrix/inject.ts`.
    fn inject(&mut self, step: &Value) -> Step<()> {
        let seat = as_text(&self.substitute(&step.get("seat").cloned().unwrap_or(Value::Null))?);
        let definition_id = as_text(&self.substitute(&step.get("definition").cloned().unwrap_or(Value::Null))?);
        let zone = step.get("zone").map(|zone| self.substitute(zone)).transpose()?.map_or_else(|| "support".to_owned(), |zone| as_text(&zone));
        let set = if zone == "discard" {
            None
        } else {
            step.get("set").map(|set| self.substitute(set)).transpose()?
        };
        let slot = self.slot()?;
        let Some(definition) = slot.catalog.get(&definition_id).cloned() else { return failed(format!("inject: no card {definition_id}")) };
        let serial = slot.state.get("nextSerial").and_then(Value::as_u64).unwrap_or_default();
        let id = format!("matrix-{}-{serial}", definition_id.replace(':', "-"));
        let hidden = zone == "hand" || zone == "deck";
        let mut card = json!({
            "id": id, "definitionId": definition_id, "ownerSeat": seat, "controllerSeat": seat, "zone": zone,
            "rotated": false, "neutralized": false, "neutralizedAtTurn": null, "normalDamage": 0, "severeDamage": 0,
            "marks": definition.get("printedMarks").cloned().unwrap_or_else(|| json!({})), "entryGeneration": 1,
            "secretKey": format!("matrix-{serial}"), "faceDown": hidden, "attachedTo": null, "linkedInstanceId": null,
            "freeReplaceWithName": null, "suppressedBoldTraits": [], "leaderOf": null, "sustainLeadership": false,
            "continuous": [], "printedDelta": {}, "zeroed": false, "resolutionDouble": false, "chaos": 0, "suppressed": false,
            "capturedFromSeat": null, "captureMethod": null, "controlUntilEotPriorSeat": null, "suppressionClearedUntilEot": false,
            "suppressedUntilTurn": null, "temporaryUntilEndOfTurn": false, "dustNeutralizeAtEot": false, "dustStartedZeroPsi": false,
            "storedInstanceIds": [], "storedOnInstanceId": null, "lastEntryMethod": if zone == "hand" { Value::Null } else { json!("putIntoPlay") },
        });
        if zone == "discard" {
            let typed_card = serde_json::from_value(card.clone()).map_err(|error| {
                Stop::Unsupported(format!("discard fixture card outside the typed model: {error}"))
            })?;
            let mut engine = self.engine()?;
            match probe::inject_discard_fixture(&mut engine, typed_card) {
                Ok(()) => {}
                Err(error @ EngineError::Unsupported(_)) => return unsupported(error.to_string()),
                Err(error) => return failed(format!("inject into discard: {error}")),
            }
            let ledgers = [
                ("discardOrder", engine.state.discard_order.as_ref().map(serde_json::to_value).transpose()?),
                ("discardUnknown", engine.state.discard_unknown.as_ref().map(serde_json::to_value).transpose()?),
            ];
            let Some(state) = self.slot_mut()?.state.as_object_mut() else { return failed("state is an object") };
            let Some(instances) = state.get_mut("instances").and_then(Value::as_object_mut) else { return failed("no instances") };
            instances.insert(id.clone(), card);
            state.insert("nextSerial".to_owned(), json!(engine.state.next_serial));
            for (field, value) in ledgers {
                if let Some(value) = value {
                    state.insert(field.to_owned(), value);
                }
            }
            // The TypeScript harness applies the raw overlay after the card is ordered.
            let set = step.get("set").map(|set| self.substitute(set)).transpose()?;
            let inserted = self.slot_mut()?.state.get_mut("instances")
                .and_then(|instances| instances.get_mut(id.as_str()))
                .and_then(Value::as_object_mut)
                .ok_or_else(|| Stop::Failed(format!("inject: no stored discard fixture {id}")))?;
            if let Some(Value::Object(fields)) = set {
                inserted.extend(fields);
            }
            let binding = inserted.get("id").cloned().ok_or_else(|| {
                Stop::Failed(format!("inject: no card ID for {id}"))
            })?;
            if let Some(name) = step.get("as").and_then(Value::as_str) {
                self.bind_value(name.to_owned(), binding);
            }
            return Ok(());
        }
        if let (Some(object), Some(fields)) = (card.as_object_mut(), set.as_ref().and_then(Value::as_object)) {
            for (key, value) in fields {
                object.insert(key.clone(), value.clone());
            }
        }
        let slot = self.slot_mut()?;
        let Some(state) = slot.state.as_object_mut() else { return failed("state is an object") };
        state.insert("nextSerial".to_owned(), json!(serial + 1));
        let Some(instances) = state.get_mut("instances").and_then(Value::as_object_mut) else { return failed("no instances") };
        instances.insert(id.clone(), card);
        if let Some(name) = step.get("as").and_then(Value::as_str) {
            self.bind_value(name.to_owned(), json!(id));
        }
        Ok(())
    }

    fn call_helper(&mut self, index: usize, step: &Value) -> Step<()> {
        let function = match step.get("function").and_then(Value::as_str).unwrap_or_default() {
            "exportPublicHealing" => "public-action-sandbox.exportPublicHealing",
            function => function,
        };
        let args = step.get("args").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
        let is_state = |arg: &Value| arg.get("$ref").and_then(Value::as_str) == Some("state");
        let is_catalog = |arg: &Value| arg.get("$catalog") == Some(&Value::Bool(true));
        let is_live_card = |card: &Value| card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                });
        if function == "stats.withProjectionStatCache" && step.get("throws").is_none()
            && let Some(body) = step.pointer("/args/0/$fn")
        {
            // A read cache around one read.
            let value = self.argument(body)?;
            if let Some(name) = step.get("as") {
                self.bind_value(as_text(name), value);
            }
            return Ok(());
        }
        let refuses = step.get("throws").is_some() && [
            "contextual-marks.addContextualMark", "discard-order.orderedDiscard", "discard-order.prepareDiscardOrder",
            "discard-recovery.prepareDiscardRecovery",
        ].contains(&function);
        if refuses || WHOLE_HELPERS.contains(&function) {
            return self.call_whole_helper(index, step, function, args);
        }
        if (step.get("live") == Some(&Value::Bool(true))
            && function != "action-lifetime.setActionDisposition"
            && function != "action-lifetime.beginCardAction"
            && function != "action-lifetime.latestCardAction"
            && function != "card-behaviors.getBehavior")
            || (step.get("throws").is_some() && ![
                "capturePublicState", "discard-order.finishDiscardOrder", "public-action-sandbox.simulatePublicHealing",
                "public-state-reconstruction.capturePublicState",
            ].contains(&function)) {
            return unsupported(format!("`call` with a live result or exception assertion: {function}"));
        }
        let result = match (function, args) {
            ("conflict-outcomes.conflictCanLowerTensions", [conflict]) => {
                let conflict = self.argument(conflict)?;
                Self::read_helper_probe(&self.engine()?, function, &[conflict])?
            }
            ("conflict-outcomes.conflictCanRewardFaction", [state, conflict, seat]) if is_state(state) => {
                let conflict = self.argument(conflict)?;
                let seat = self.argument(seat)?;
                Self::read_helper_probe(&self.engine()?, function, &[conflict, seat])?
            }
            // `hasCharacterTrait(card, definition, trait[, state, catalog])`; the probe reads a fourth argument
            // `true` as the live state and catalog.
            ("stats.hasCharacterTrait", [card, definition, trait_name, rest @ ..])
                if rest.is_empty() || matches!(rest, [state, catalog] if is_state(state) && is_catalog(catalog)) =>
            {
                let card = if card.get("$undefined") == Some(&Value::Bool(true)) {
                    Value::Null
                } else if card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    self.argument(card)?
                } else {
                    return unsupported("hasCharacterTrait: card outside current instances");
                };
                let definition = self.definition_argument(definition)?;
                let trait_name = self.argument(trait_name)?;
                let mut args = vec![card, definition, trait_name];
                if !rest.is_empty() {
                    args.push(Value::Bool(true));
                }
                Self::read_helper_probe(&self.engine()?, function, &args)?
            }
            ("conflict-outcomes.conflictCanRaiseTensions", [conflict]) => {
                let conflict = self.argument(conflict)?;
                Self::read_helper_probe(&self.engine()?, function, &[conflict])?
            }
            ("conflict-outcomes.conflictCanChangeBabylon", [conflict, direction]) => {
                let conflict = self.argument(conflict)?;
                let direction = self.argument(direction)?;
                Self::read_helper_probe(&self.engine()?, function, &[conflict, direction])?
            }
            ("stats.agendaPowerAllowed", [state, seat, definition, catalog])
                if is_state(state) && is_catalog(catalog) =>
            {
                let seat = self.argument(seat)?;
                if !seat.is_string() {
                    return unsupported("agendaPowerAllowed: expected a seat ID");
                }
                let definition = self.definition_argument(definition)?;
                Self::read_helper_probe(&self.engine()?, "stats.agendaPowerAllowed", &[seat, definition])?
            }
            ("stats.implantsPsiProtected", [state, fleet, catalog])
                if is_state(state) && is_catalog(catalog) =>
            {
                if !fleet.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported("implantsPsiProtected: fleet outside the current state");
                }
                let fleet = self.argument(fleet)?;
                Self::read_helper_probe(&self.engine()?, function, &[fleet])?
            }
            ("stats.controlled", [state, seat] | [state, seat, _]) if is_state(state) => {
                let seat = self.argument(seat)?;
                if !seat.is_string() {
                    return unsupported("controlled: expected a seat ID");
                }
                let zone = args.get(2).map(|value| self.argument(value)).transpose()?;
                Self::read_helper_probe(&self.engine()?, function, &[seat, zone.unwrap_or(Value::Null)])?
            }
            ("stats.cardIrrevocable", [state, card, catalog])
                if is_state(state) && is_catalog(catalog) =>
            {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported("cardIrrevocable: card outside the current state");
                }
                let card = self.argument(card)?;
                Self::read_helper_probe(&self.engine()?, function, &[card])?
            }
            ("stats.effectiveBabylonInfluence", [state, catalog])
                if is_state(state) && is_catalog(catalog) =>
                Self::read_helper_probe(&self.engine()?, function, &[])?,
            ("stats.tableCharacterResistance", [state, card, catalog])
                if is_state(state) && is_catalog(catalog) =>
            {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported("tableCharacterResistance: card outside current instances");
                }
                let card = self.argument(card)?;
                Self::read_helper_probe(&self.engine()?, function, &[card])?
            }
            ("action-lifetime.beginCardAction", [state, card, key]) if is_state(state) => {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported("beginCardAction: card outside the current state");
                }
                let args = [self.argument(card)?, self.argument(key)?];
                let engine = self.engine()?;
                let outcome = probe::call(&engine, function, &args);
                let (result, state) = match outcome {
                    Ok(probe::ProbeValue::Mutated { result, state }) => (result, state),
                    Ok(probe::ProbeValue::Plain(_)) => return failed("beginCardAction did not create an action"),
                    Err(error) if error.is_unsupported() => return unsupported(error.to_string()),
                    Err(error) => return failed(format!("{function}: {error}")),
                };
                let result_state: Value = serde_json::from_str(state.get())?;
                let source_actions = result_state.get("sourceActions").cloned().ok_or_else(|| {
                    Stop::Failed("beginCardAction did not return sourceActions".to_owned())
                })?;
                let next_serial = result_state.get("nextSerial").cloned().ok_or_else(|| {
                    Stop::Failed("beginCardAction did not return nextSerial".to_owned())
                })?;
                let state = self.slot_mut()?.state.as_object_mut().ok_or_else(|| {
                    Stop::Failed("beginCardAction expected a state object".to_owned())
                })?;
                state.insert("sourceActions".to_owned(), source_actions);
                state.insert("nextSerial".to_owned(), next_serial);
                result
            }
            ("action-lifetime.ledFleetIds", [state, card]) if is_state(state) => {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported("ledFleetIds: card outside the current state");
                }
                Self::read_helper_probe(&self.engine()?, function, &[self.argument(card)?])?
            }
            ("action-lifetime.latestCardAction", [state, card]) if is_state(state) => {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported("latestCardAction: card outside the current state");
                }
                Self::read_helper_probe(&self.engine()?, function, &[self.argument(card)?])?
            }
            ("card-behaviors.getBehavior", [behavior_id]) => {
                Self::read_helper_probe(&self.engine()?, function, &[self.argument(behavior_id)?])?
            }
            ("actionOpportunityPreview", [actor, card, selection]) => {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported("actionOpportunityPreview: source outside the current state");
                }
                let selection = self.substitute(selection)?;
                if !selection.as_object().is_some_and(Map::is_empty) {
                    return unsupported("actionOpportunityPreview: selected option");
                }
                let args = [self.argument(actor)?, self.argument(card)?, selection];
                Self::read_helper_probe(&self.engine()?, function, &args)?
            }
            ("discard-order.orderedDiscard", [state, owner]) if is_state(state) => {
                Self::read_helper_probe(&self.engine()?, function, &[self.argument(owner)?])?
            }
            ("discard-order.prepareDiscardOrder", [state, ids]) if is_state(state) => {
                let ids = self.substitute(ids)?;
                Self::read_helper_probe(&self.engine()?, function, &[ids])?
            }
            // `firstMatchingDiscard(state, owner, card => ...)`
            ("discard-order.firstMatchingDiscard", [state, owner, predicate])
                if is_state(state) && predicate.get("$fn").is_some() && predicate.get("param").is_some() =>
            {
                let param = as_text(&predicate["param"]);
                let pile = Self::read_helper_probe(&self.engine()?, "discard-order.orderedDiscard", &[self.argument(owner)?])?;
                let shadowed = self.bindings.get(&param).cloned();
                let mut found = json!({"$undefined": true});
                for id in pile.as_array().into_iter().flatten() {
                    // Fixture ids hold dots, so the card is read by key, not through a path.
                    let card = self.slot()?.state.get("instances").and_then(|all| all.get(as_text(id)))
                        .cloned().unwrap_or_else(|| json!({"$undefined": true}));
                    self.bindings.insert(param.clone(), card.clone());
                    if truthy(&self.argument(&predicate["$fn"])?) {
                        found = card;
                        break;
                    }
                }
                match shadowed {
                    Some(value) => self.bindings.insert(param, value),
                    None => self.bindings.remove(&param),
                };
                found
            }
            // `continuationObservation(view)`: the view without its log.
            ("continuationObservation", [view]) => {
                let mut view = self.argument(view)?;
                if let Some(fields) = view.as_object_mut() {
                    fields.shift_remove("log");
                }
                view
            }
            ("stats.loseInfluence", [faction, amount, floor]) => {
                let seat = self.live_seat(function, faction)?;
                let mut engine = self.engine()?;
                let args = [json!(seat), self.argument(amount)?, self.argument(floor)?];
                let lost = Self::changed_by_probe(&mut engine, function, &args)?;
                self.store(&engine)?;
                lost
            }
            // `transferInfluence(from, to, amount, {state, conflictId, catalog})`: the refusal, or null.
            ("stats.transferInfluence", [from, to, amount, gain])
                if gain.get("state").is_some_and(is_state) && gain.get("gain").is_none() =>
            {
                let (donor, _) = (self.live_seat(function, from)?, self.live_seat(function, to)?);
                let amount = self.argument(amount)?;
                let rating = self.value(&format!("state.factions[seatId={donor}].influenceRating"))?.as_f64().unwrap_or_default();
                if rating - amount.as_f64().unwrap_or_default() < 3.0 {
                    json!("That transfer would drop the donor below 3 influence.")
                } else {
                    let mut engine = self.engine()?;
                    Self::changed_by_probe(&mut engine, "stats.loseInfluence", &[json!(donor), amount.clone(), json!(3)])?;
                    self.store(&engine)?;
                    let mut options = gain.clone();
                    if let Some(fields) = options.as_object_mut() {
                        fields.shift_remove("state");
                    }
                    self.call_fixture_gain(to, &amount, Some(&options))?;
                    Value::Null
                }
            }
            ("discard-order.discardEdge", [state, owner, edge]) if is_state(state) => {
                let args = [self.argument(owner)?, self.argument(edge)?];
                Self::read_helper_probe(&self.engine()?, function, &args)?
            }
            ("discard-order.finishDiscardOrder", [state, batch, answers]) if is_state(state) => {
                let args = [self.substitute(batch)?, self.substitute(answers)?];
                let expected_throw = step.get("throws").map(|pattern| self.substitute(pattern)).transpose()?;
                let engine = self.engine()?;
                let (result, state) = match probe::call(&engine, function, &args) {
                    Ok(probe::ProbeValue::Mutated { result, state }) if expected_throw.is_none() => (result, state),
                    Ok(probe::ProbeValue::Mutated { .. }) => {
                        let pattern = expected_throw.as_ref().map(as_text).unwrap_or_default();
                        self.expectations.push((index, Some(format!("expected {function} to throw /{pattern}/, it returned"))));
                        return Ok(());
                    }
                    Ok(probe::ProbeValue::Plain(_)) => return failed("finishDiscardOrder did not return fixture state"),
                    Err(error) if error.is_unsupported() => return unsupported(error.to_string()),
                    Err(error) if expected_throw.is_some() => {
                        let message = error.rejection().map_or_else(|| error.to_string(), str::to_owned);
                        let pattern = expected_throw.as_ref().map(as_text).unwrap_or_default();
                        let ok = expected_throw.as_ref().is_some_and(|expected| expected == &Value::Bool(true))
                            || text_matches(&pattern, &message, "i")?;
                        self.expectations.push((index, (!ok).then(|| format!("expected /{pattern}/, threw {message}"))));
                        return Ok(());
                    }
                    Err(error) => return failed(format!("{function}: {error}")),
                };
                let result_state: Value = serde_json::from_str(state.get())?;
                let discard_order = result_state.get("discardOrder").cloned().ok_or_else(|| {
                    Stop::Failed("finishDiscardOrder did not return discardOrder".to_owned())
                })?;
                let state = self.slot_mut()?.state.as_object_mut().ok_or_else(|| {
                    Stop::Failed("finishDiscardOrder expected a state object".to_owned())
                })?;
                state.insert("discardOrder".to_owned(), discard_order);
                result
            }
            ("discard-recovery.prepareDiscardRecovery", [state, owner, query, catalog])
                if is_state(state) && is_catalog(catalog) =>
            {
                let args = [self.argument(owner)?, self.substitute(query)?];
                Self::read_helper_probe(&self.engine()?, function, &args)?
            }
            ("contextual-marks.addContextualMark", [card, grant]) => {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported("addContextualMark: recipient outside the current state");
                }
                let args = [self.argument(card)?, self.substitute(grant)?];
                let engine = self.engine()?;
                let (result, state) = match probe::call(&engine, function, &args) {
                    Ok(probe::ProbeValue::Mutated { result, state }) => (result, state),
                    Ok(probe::ProbeValue::Plain(_)) => return failed("addContextualMark did not return fixture state"),
                    Err(error) if error.is_unsupported() => return unsupported(error.to_string()),
                    Err(error) => return failed(format!("{function}: {error}")),
                };
                let result_state: Value = serde_json::from_str(state.get())?;
                let instances = result_state.get("instances").cloned().ok_or_else(|| {
                    Stop::Failed("addContextualMark did not return instances".to_owned())
                })?;
                let state = self.slot_mut()?.state.as_object_mut().ok_or_else(|| {
                    Stop::Failed("addContextualMark expected a state object".to_owned())
                })?;
                state.insert("instances".to_owned(), instances);
                result
            }
            ("invariants.invariantProblems", [state]) if is_state(state) => {
                let state = typed_state(&self.slot()?.state)?;
                json!(invariant_problems(&state))
            }
            ("action-lifetime.setActionDisposition", [state, card, preserve]) if is_state(state) => {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported("setActionDisposition: card outside the current state");
                }
                let args = [self.argument(card)?, self.argument(preserve)?];
                self.call_fixture_action_disposition(function, &args)?
            }
            ("action-lifetime.reverseActionDisposition", [state, receipt]) if is_state(state) => {
                let args = [self.argument(receipt)?];
                self.call_fixture_action_disposition(function, &args)?
            }
            ("stats.cardTextBlanked", [state, card, catalog]) if is_state(state) && is_catalog(catalog) => {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported("cardTextBlanked: card outside the current state");
                }
                let card = self.argument(card)?;
                Self::read_helper_probe(&self.engine()?, "stats.cardTextBlanked", &[card])?
            }
            ("stats.characterMarkCount", [state, card, mark, catalog]) if is_state(state) && is_catalog(catalog) =>
            {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported("characterMarkCount: card outside the current state");
                }
                let card = self.argument(card)?;
                let mark = self.argument(mark)?;
                Self::read_helper_probe(&self.engine()?, "stats.characterMarkCount", &[card, mark])?
            }
            ("stats.currentAbility" | "currentAbility" | "stats.preDamageAbility", [state, card, definition, ability, catalog])
                if is_state(state) && is_catalog(catalog) =>
            {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    // A detached copy of a live card: read it in the live card's place.
                    let copy = match card.get("$ref").and_then(Value::as_str) {
                        Some(path) => self.value(path)?,
                        None => self.argument(card)?,
                    };
                    let helper = if function == "stats.preDamageAbility" { "preDamageAbility" } else { "currentAbility" };
                    let mut engine = self.engine()?;
                    let id = copy.get("id").and_then(Value::as_str).unwrap_or_default().to_owned();
                    if !engine.state.instances.contains_key(&id) {
                        return unsupported(format!("{helper}: card outside the current state"));
                    }
                    engine.state.instances.insert(id.clone(), serde_json::from_value(copy)?)?;
                    let args = [Value::String(id), self.argument(ability)?, self.definition_argument(definition)?];
                    let result = Self::read_helper_probe(&engine, &format!("stats.{helper}"), &args)?;
                    if let Some(name) = step.get("as").and_then(Value::as_str) {
                        self.bind_value(name.to_owned(), result);
                    }
                    return Ok(());
                }
                let card = self.argument(card)?;
                let ability = self.argument(ability)?;
                let definition = self.definition_argument(definition)?;
                let method = if function == "currentAbility" { "stats.currentAbility" } else { function };
                Self::read_helper_probe(&self.engine()?, method, &[card, ability, definition])?
            }
            ("stats.activeFreeTrade", [state, relation, catalog])
                if is_state(state) && is_catalog(catalog) =>
            {
                let relation = match relation.get("$ref").and_then(Value::as_str) {
                    Some(path) => self.value(path)?,
                    None => self.argument(relation)?,
                };
                if !relation.get("id").is_some_and(Value::is_string) {
                    return unsupported("activeFreeTrade: expected a relation record");
                }
                Self::read_helper_probe(&self.engine()?, function, &[relation])?
            }
            ("stats.cardLoyalTo", [card, definition, race, state, catalog])
                if is_state(state) && is_catalog(catalog) =>
            {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported("cardLoyalTo: card outside the current state");
                }
                let card = self.argument(card)?;
                let race = self.argument(race)?;
                if !race.is_string() && !race.is_null() {
                    return unsupported("cardLoyalTo: expected a race string or null");
                }
                let definition = self.definition_argument(definition)?;
                Self::read_helper_probe(&self.engine()?, function, &[card, race, definition])?
            }
            ("stats.effectiveLoyalties", [card, definition, state, catalog])
            | ("stats.effectiveTraits", [state, card, definition, catalog])
                if is_state(state) && is_catalog(catalog) =>
            {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported(format!("{function}: card outside the current state"));
                }
                let card = self.argument(card)?;
                let definition = self.definition_argument(definition)?;
                Self::read_helper_probe(&self.engine()?, function, &[card, definition])?
            }
            ("stats.effectiveRace", [card, definition, state, catalog])
                if is_state(state) && is_catalog(catalog) =>
            {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported("effectiveRace: card outside the current state");
                }
                let card = self.argument(card)?;
                let definition = self.definition_argument(definition)?;
                Self::read_helper_probe(&self.engine()?, function, &[card, definition])?
            }
            ("stats.greatestPreDamage", [state, card, definition, catalog])
                if is_state(state) && is_catalog(catalog) =>
            {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported("greatestPreDamage: card outside the current state");
                }
                let card = self.argument(card)?;
                let definition = self.definition_argument(definition)?;
                Self::read_helper_probe(&self.engine()?, function, &[card, definition])?
            }
            ("stats.baseAbility" | "stats.effectivePrintedAbility", [card, definition, ability, state, catalog])
                if is_state(state) && is_catalog(catalog) =>
            {
                if !card.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.") || path.starts_with("state.instances[")
                }) {
                    return unsupported(format!("{function}: card outside the current state"));
                }
                let card = self.argument(card)?;
                let ability = self.argument(ability)?;
                let definition = self.definition_argument(definition)?;
                Self::read_helper_probe(&self.engine()?, function, &[card, ability, definition])?
            }
            ("stats.attackResistanceSources", [state, catalog, kind]) if is_state(state) && is_catalog(catalog) =>
                Self::read_helper_probe(&self.engine()?, "stats.attackResistanceSources", std::slice::from_ref(kind))?,
            ("stats.shadowWarThreshold", [state, catalog]) if is_state(state) && is_catalog(catalog) =>
                Self::read_helper_probe(&self.engine()?, "stats.shadowWarThreshold", &[])?,
            ("stats.factionMarkCount", [state, faction, mark, catalog]) if is_state(state) && is_catalog(catalog) =>
            {
                let Some(path) = faction.get("$ref").and_then(Value::as_str).filter(|path| path.starts_with("state.factions[")) else {
                    return unsupported("factionMarkCount: faction outside the current state");
                };
                let faction = self.value(path)?;
                let seat = faction.get("seatId").cloned().ok_or_else(|| {
                    Stop::Failed(format!("factionMarkCount: no faction at {path}"))
                })?;
                let mark = self.argument(mark)?;
                Self::read_helper_probe(&self.engine()?, "stats.factionMarkCount", &[seat, mark])?
            }
            ("stats.powerOf", [seat, state, catalog])
            | ("stats.effectiveInfluenceRating", [state, seat, catalog])
                if is_state(state) && is_catalog(catalog) =>
            {
                let stat = function.strip_prefix("stats.").unwrap_or(function);
                let Some(path) = seat.get("$ref").and_then(Value::as_str).filter(|path| path.starts_with("state.factions[")) else {
                    return unsupported(format!("{stat}: faction outside the current state"));
                };
                let faction = self.value(path)?;
                let seat = faction.get("seatId").cloned().ok_or_else(|| {
                    Stop::Failed(format!("{stat}: no faction at {path}"))
                })?;
                Self::read_helper_probe(&self.engine()?, function, &[seat])?
            }
            ("stats.gainInfluence", [state, faction, amount, opts @ ..]) if is_state(state) && opts.len() <= 1 => {
                self.call_fixture_gain(faction, amount, opts.first())?
            }
            ("stats.applyInfluence" | "stats.applyDevelopmentInfluence", [faction, amount]) => {
                self.call_fixture_payment(function, faction, amount, None)?
            }
            ("stats.applyInfluence", [faction, amount, split]) => {
                self.call_fixture_payment(function, faction, amount, Some(split))?
            }
            ("stats.developmentSpendable", [faction]) => {
                let faction = self.argument(faction)?;
                if !faction.is_object() {
                    return unsupported("developmentSpendable: expected a faction object");
                }
                Self::read_helper_probe(&self.engine()?, function, &[faction])?
            }
            ("stats.spendable", [faction]) => {
                let faction = self.argument(faction)?;
                if !faction.is_object() {
                    return unsupported("spendable: expected a faction object");
                }
                Self::read_helper_probe(&self.engine()?, "stats.spendable", &[faction])?
            }
            // `capturePublicState(engine, recipient, catalog, nativeView?)`; without a view it projects the recipient.
            ("capturePublicState" | "public-state-reconstruction.capturePublicState", [engine, recipient, catalog, view @ ..])
                if engine.get("$engine") == Some(&Value::Bool(true)) && is_catalog(catalog) && view.len() <= 1 =>
            {
                let recipient = as_text(&self.argument(recipient)?);
                let throws = step.get("throws").map(|pattern| self.substitute(pattern)).transpose()?;
                let view = view.first().map(|view| self.argument(view)).transpose()?;
                let engine = self.engine()?;
                let packet = match &view {
                    Some(view) => engine.capture_public_state_from(&recipient, view),
                    None => engine.capture_public_state(&recipient),
                };
                match (packet, throws) {
                    (Err(EngineError::Rejected(message)), Some(pattern)) => {
                        let ok = pattern == Value::Bool(true) || text_matches(&as_text(&pattern), &message, "i")?;
                        self.expectations.push((index, (!ok).then(|| format!("expected /{}/, threw {message}", as_text(&pattern)))));
                        return Ok(());
                    }
                    (Ok(_), Some(pattern)) => {
                        self.expectations.push((index, Some(format!("expected {function} to throw /{}/, it returned", as_text(&pattern)))));
                        return Ok(());
                    }
                    (packet, _) => packet.or_else(|error| engine_failure(function, error))?,
                }
            }
            // `exportPublicHealing(engine, recipient, catalog, issues?)`: the packet, or undefined when
            // refused; a refusal's reason goes to the `{"$out": name}` list.
            ("public-action-sandbox.exportPublicHealing" | "public-action-sandbox.inspectPublicReconstruction",
                [engine, recipient, catalog, out @ ..])
                if engine.get("$engine") == Some(&Value::Bool(true)) && is_catalog(catalog)
                    && match out {
                        [] => true,
                        [out] => function == "public-action-sandbox.exportPublicHealing"
                            && out.as_object().is_some_and(|fields| fields.len() == 1)
                            && out.get("$out").is_some_and(Value::is_string),
                        _ => false,
                    } =>
            {
                let recipient = as_text(&self.argument(recipient)?);
                let engine = self.engine()?;
                // TypeScript's baseline: `createMatchState(matchId, manifest, <seat setups>, 1)`.
                let wire = serde_json::to_value(&engine.state)?;
                let seats: Vec<Value> = wire.get("factions").and_then(Value::as_array).into_iter().flatten()
                    .map(|seat| ["seatId", "factionId", "race", "displayName", "designations"].into_iter()
                        .map(|key| (key.to_owned(), seat.get(key).cloned().unwrap_or(Value::Null)))
                        .collect::<Map<String, Value>>().into())
                    .collect();
                let manifest = wire.get("manifest").cloned().unwrap_or(Value::Null);
                let baseline = Engine::fresh_match_state(&engine.state.match_id, &manifest, &seats, 1.0)
                    .or_else(|error| engine_failure(function, error))?;
                let exported = engine.export_public_healing(&recipient, &baseline).or_else(|error| engine_failure(function, error))?;
                if let Some(name) = out.first().and_then(|out| out.get("$out")).and_then(Value::as_str) {
                    let issues = exported.as_ref().err().map(|reason| json!(reason)).into_iter().collect();
                    self.bind_value(name.to_owned(), Value::Array(issues));
                }
                let inspect = function == "public-action-sandbox.inspectPublicReconstruction";
                match exported {
                    exported if inspect => json!({
                        "schema": "b5.public-actions.v6", "executable": exported.is_ok(),
                        "issues": exported.as_ref().err().into_iter().collect::<Vec<_>>(),
                        "legalActions": exported.as_ref().ok().and_then(|packet| packet.get("options")).cloned().unwrap_or_else(|| json!([])),
                        "boundary": "same-turn ordinary actions",
                        "unknownTransitions": ["draw", "concealed reveal", "private continuation"],
                    }),
                    Ok(packet) => packet,
                    Err(_) => json!({"$undefined": true}),
                }
            }
            // `simulatePublicHealing(packet, option, expected, definitions, secondOption?)`
            ("public-action-sandbox.simulatePublicHealing", [packet, option, expected, definitions, second @ ..])
                if definitions.get("$catalogValues") == Some(&Value::Bool(true)) && second.len() <= 1 =>
            {
                let packet = self.argument(packet)?;
                let option = as_text(&self.argument(option)?);
                let expected = self.argument(expected)?;
                let second = second.first().map(|second| self.argument(second)).transpose()?
                    .and_then(|second| second.as_str().map(str::to_owned));
                let throws = step.get("throws").map(|pattern| self.substitute(pattern)).transpose()?;
                let mut engine = self.engine()?;
                // TypeScript's `new Engine("public-simulation", packet.manifest, packet.factions, 1)`.
                let seats = packet.get("factions").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
                let manifest = packet.get("manifest").cloned().unwrap_or(Value::Null);
                let outcome = Engine::fresh_match_state("public-simulation", &manifest, seats, 1.0).and_then(|state| {
                    *engine.state = state;
                    engine.simulate_public_healing(&packet, &option, &expected, second.as_deref())
                });
                match (outcome, throws) {
                    (Ok(value), None) => value,
                    (Ok(_), Some(pattern)) => {
                        self.expectations.push((index, Some(format!("expected {function} to throw /{}/, it returned", as_text(&pattern)))));
                        return Ok(());
                    }
                    (Err(EngineError::Rejected(message)), Some(pattern)) => {
                        let ok = pattern == Value::Bool(true) || text_matches(&as_text(&pattern), &message, "i")?;
                        self.expectations.push((index, (!ok).then(|| format!("expected /{}/, threw {message}", as_text(&pattern)))));
                        return Ok(());
                    }
                    (Err(error), _) => return engine_failure(function, error),
                }
            }
            ("copied-definition.effectiveCardDefinition", [state, card, catalog])
                if is_state(state) && is_catalog(catalog) && is_live_card(card) =>
            {
                let card = self.argument(card)?;
                Self::read_helper_probe(&self.engine()?, function, &[card])?
            }
            ("action-lifetime.ignoresNormalDamage", [state, card]) if is_state(state) && is_live_card(card) => {
                let card = self.argument(card)?;
                Self::read_helper_probe(&self.engine()?, function, &[card])?
            }
            ("contextual-marks.contextualMarkTotal", [state, card, mark, active])
                if is_state(state) && is_live_card(card)
                    && active == &json!({"$fn": {"$not": {"$invoke": {"method": "hostTextBlanked", "args": ["${card}"]}}}, "param": "card"}) =>
            {
                let args = [self.argument(card)?, self.argument(mark)?];
                Self::read_helper_probe(&self.engine()?, function, &args)?
            }
            ("contextual-marks.purgeContextualMarks", [state, card, mark, amount, active])
                if is_state(state) && is_live_card(card) && active == &json!({"$fn": true}) =>
            {
                let args = [self.argument(card)?, self.argument(mark)?, self.argument(amount)?];
                match probe::call(&self.engine()?, function, &args) {
                    Ok(probe::ProbeValue::Mutated { result, state }) => {
                        self.slot_mut()?.state = serde_json::from_str(state.get())?;
                        result
                    }
                    Ok(probe::ProbeValue::Plain(_)) => return failed(format!("{function} did not return fixture state")),
                    Err(error) if error.is_unsupported() => return unsupported(error.to_string()),
                    Err(error) => return failed(format!("{function}: {error}")),
                }
            }
            ("faction-enhancement-targets.factionEnhancementSeats", [state, card, context])
                if is_state(state) && is_live_card(card)
                    && context == &json!({
                        "textActive": {"$fn": {"$not": "${card.suppressed}"}, "param": "card"},
                        "identity": {"$fn": {"$path": "catalog.${card.definitionId}.identityKey"}, "param": "card"},
                    }) =>
            {
                let card = self.argument(card)?;
                Self::read_helper_probe(&self.engine()?, function, &[card])?
            }
            // Without state or catalog only the card itself counts: no ruler, attachment or Psi Corps seat.
            ("effectiveRace" | "stats.effectiveRace", [card, definition]) if is_live_card(card) => {
                let card = self.argument(card)?;
                let definition = self.definition_argument(definition)?;
                let mut engine = self.engine()?;
                let id = as_text(&card);
                let alone = engine.state.instances.get(&id).cloned()
                    .ok_or_else(|| Stop::Failed(format!("effectiveRace: no instance {id}")))?;
                engine.state.instances = Default::default();
                engine.state.instances.insert(id, alone)?;
                engine.state.factions.clear();
                engine.state.abandoned_sources = None;
                Self::read_helper_probe(&engine, "stats.effectiveRace", &[card, definition])?
            }
            // `powerOf(seat, state, catalog, false, rows)`, where `rows` is an out-parameter.
            ("stats.powerOf", [seat, state, catalog, Value::Bool(false), out])
                if is_state(state) && is_catalog(catalog) && out.get("$out").is_some_and(Value::is_string) =>
            {
                let Some(path) = seat.get("$ref").and_then(Value::as_str).filter(|path| path.starts_with("state.factions[")) else {
                    return unsupported("powerOf: faction outside the current state");
                };
                let seat = self.value(path)?.get("seatId").map(as_text)
                    .ok_or_else(|| Stop::Failed(format!("powerOf: no faction at {path}")))?;
                let (power, rows) = probe::power_rows(&self.engine()?, &seat).or_else(|error| engine_failure(function, error))?;
                self.bind_value(out.get("$out").map(as_text).unwrap_or_default(), Value::Array(rows));
                serde_json::to_value(b5_kernel::model::JsNumber(power))?
            }
            _ => return unsupported(format!("`call` of the TypeScript helper {function}")),
        };
        if let Some(name) = step.get("as").and_then(Value::as_str) {
            let live_action_id = if ["action-lifetime.beginCardAction", "action-lifetime.latestCardAction"].contains(&function)
                && step.get("live") == Some(&Value::Bool(true))
            {
                Some(result.get("id").and_then(Value::as_str)
                    .ok_or_else(|| Stop::Failed(format!("{function}: live result has no action ID")))?
                    .to_owned())
            } else {
                None
            };
            if function == "card-behaviors.getBehavior" && step.get("live") == Some(&Value::Bool(true)) {
                self.live_behaviors.insert(name.to_owned());
            }
            self.bind_value(name.to_owned(), result);
            if let Some(id) = live_action_id {
                self.live_source_actions.insert(name.to_owned(), (self.current.clone(), id));
            }
        }
        Ok(())
    }

    /// The seat of a faction argument that points into the current state.
    fn live_seat(&self, function: &str, faction: &Value) -> Step<String> {
        let Some(path) = faction.get("$ref").and_then(Value::as_str).filter(|path| path.starts_with("state.factions[")) else {
            return unsupported(format!("{function}: faction outside the current state"));
        };
        self.value(path)?.get("seatId").and_then(Value::as_str).map(str::to_owned)
            .ok_or_else(|| Stop::Failed(format!("{function}: no faction at {path}")))
    }

    /// A probe that changes the state: its result, with the new state in `engine`.
    fn changed_by_probe(engine: &mut Engine, function: &str, args: &[Value]) -> Step<Value> {
        match probe::call(engine, function, args) {
            Ok(probe::ProbeValue::Mutated { result, state }) => {
                *engine.state = typed_state(&serde_json::from_str(state.get())?)?;
                Ok(result)
            }
            Ok(probe::ProbeValue::Plain(_)) => failed(format!("{function} did not return a state")),
            Err(error) if error.is_unsupported() => unsupported(error.to_string()),
            Err(error) => failed(format!("{function}: {error}")),
        }
    }

    /// `stats.gainInfluence(state, faction, amount, opts?)` on the current state; it returns undefined.
    fn call_fixture_gain(&mut self, faction: &Value, amount: &Value, opts: Option<&Value>) -> Step<Value> {
        let seat = self.live_seat("gainInfluence", faction)?;
        let Some(amount) = self.argument(amount)?.as_f64() else {
            return unsupported("gainInfluence: expected a numeric amount");
        };
        let (mut conflict, mut printed, mut catalog) = (None, false, false);
        if let Some(opts) = opts {
            let Some(fields) = opts.as_object() else {
                return unsupported("gainInfluence: expected an options object");
            };
            for (key, value) in fields {
                match key.as_str() {
                    "catalog" if value.get("$catalog") == Some(&Value::Bool(true)) => catalog = true,
                    "conflictId" => match self.argument(value)? {
                        Value::String(id) => conflict = Some(id),
                        Value::Null => {}
                        value if value.get("$undefined") == Some(&Value::Bool(true)) => {}
                        Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => return unsupported("gainInfluence: expected a conflict ID"),
                    },
                    "printedReward" => printed = self.argument(value)? == Value::Bool(true),
                    _ => return unsupported(format!("gainInfluence: the option {key}")),
                }
            }
        }
        let mut engine = self.engine()?;
        probe::gain_influence_fixture(&mut engine, &seat, amount, conflict.as_deref(), printed, catalog)
            .or_else(|error| engine_failure("stats.gainInfluence", error))?;
        self.store(&engine)?;
        Ok(json!({"$undefined": true}))
    }

    fn call_fixture_action_disposition(&mut self, function: &str, args: &[Value]) -> Step<Value> {
        let engine = self.engine()?;
        let (result, state) = match probe::call(&engine, function, args) {
            Ok(probe::ProbeValue::Mutated { result, state }) => (result, state),
            Ok(probe::ProbeValue::Plain(_)) => return failed(format!("{function} did not return a fixture state")),
            Err(error) if error.is_unsupported() => return unsupported(error.to_string()),
            Err(error) => return failed(format!("{function}: {error}")),
        };
        let result_state: Value = serde_json::from_str(state.get())?;
        if let Some(actions) = result_state.get("sourceActions") {
            let state = self.slot_mut()?.state.as_object_mut().ok_or_else(|| {
                Stop::Failed(format!("{function} expected a state object"))
            })?;
            state.insert("sourceActions".to_owned(), actions.clone());
        }
        Ok(result)
    }

    fn call_fixture_payment(
        &mut self,
        function: &str,
        faction: &Value,
        amount: &Value,
        split: Option<&Value>,
    ) -> Step<Value> {
        let Some(path) = faction.get("$ref").and_then(Value::as_str)
            .filter(|_| faction.as_object().is_some_and(|fields| fields.len() == 1))
        else {
            return unsupported(format!("{function}: expected a live faction reference"));
        };
        let parts = self.segments(path)?;
        if !matches!(
            parts.as_slice(),
            [root, key, selector] if root == "state" && key == "factions"
                && selector.starts_with('[') && selector.ends_with(']')
        ) {
            return unsupported(format!("{function}: expected a live faction reference"));
        }
        let amount = self.argument(amount)?;
        let Some(amount) = amount.as_f64() else {
            return unsupported(format!("{function}: expected a numeric amount"));
        };
        let split = split.map(|value| self.argument(value)).transpose()?;
        let split = match split.as_ref() {
            None | Some(Value::Null) => None,
            Some(value) if value.get("$undefined") == Some(&Value::Bool(true)) => None,
            Some(Value::Object(fields)) => {
                let field = |key| match fields.get(key) {
                    None => Ok(None),
                    Some(Value::Null) => Ok(Some(0.0)),
                    Some(value) if value.get("$undefined") == Some(&Value::Bool(true)) => Ok(None),
                    Some(value) => value.as_f64().map(Some).ok_or_else(|| {
                        Stop::Unsupported(format!("{function}: expected a numeric payment component"))
                    }),
                };
                match (field("ordinary")?, field("temporary")?) {
                    (None, None) => None,
                    (ordinary, temporary) => Some((ordinary.unwrap_or(0.0), temporary.unwrap_or(0.0))),
                }
            }
            Some(_) => return unsupported(format!("{function}: expected a payment split")),
        };
        let value = self.target(&parts)?;
        let mut faction: FactionState = serde_json::from_value(value.clone()).or_else(|error| {
            unsupported(format!("{function}: faction outside the typed model: {error}"))
        })?;
        let result = probe::apply_fixture_payment(
            &mut faction,
            amount,
            split,
            function == "stats.applyDevelopmentInfluence",
        ).or_else(|error| engine_failure(function, error))?;
        *value = serde_json::to_value(faction)?;
        Ok(json!(result))
    }

    /// A TypeScript helper whose probe takes the same arguments, apart from the live state, engine and
    /// catalog, which every probe has.
    fn call_whole_helper(&mut self, index: usize, step: &Value, function: &str, args: &[Value]) -> Step<()> {
        let mut given = Vec::new();
        for arg in args {
            let supplied = arg.get("$ref").and_then(Value::as_str) == Some("state")
                || ["$engine", "$catalog", "$catalogValues"].iter().any(|key| arg.get(*key) == Some(&Value::Bool(true)));
            if !supplied {
                given.push(if arg.get("$card").is_some() { self.definition_argument(arg)? } else { self.argument(arg)? });
            }
        }
        let throws = step.get("throws").map(|pattern| self.substitute(pattern)).transpose()?;
        // These read only their arguments, so a case can call them before it has an engine: any state will do.
        let plain = ["deckKnowledgeFor", "drawPairProbabilities", "firstEligibleProbabilities", "remainingDeckKnowledge"];
        let engine = if self.slots.is_empty() && plain.contains(&function) {
            let base = self.shared.base("action/human-narn.json").map_err(|error| Stop::Failed(error.to_string()))?;
            let content = match &self.shared.reference_content {
                Some(content) => content.clone(),
                None => Arc::new(Content::from_catalog(&self.shared.reference).map_err(|error| Stop::Failed(error.to_string()))?),
            };
            self.shared.reference_content.get_or_insert(content.clone());
            Engine::new(typed_state(base.get("state").unwrap_or(&Value::Null))?, content)
        } else {
            self.engine()?
        };
        let outcome = probe::call(&engine, function, &given);
        let result = match (outcome, throws) {
            (Ok(_), Some(pattern)) => {
                self.expectations.push((index, Some(format!("expected {function} to throw /{}/, it returned", as_text(&pattern)))));
                return Ok(());
            }
            (Ok(probe::ProbeValue::Plain(result)), None) => result,
            (Ok(probe::ProbeValue::Mutated { result, state }), None) => {
                self.slot_mut()?.state = serde_json::from_str(state.get())?;
                result
            }
            (Err(error), _) if error.is_unsupported() => return unsupported(error.to_string()),
            (Err(error @ probe::ProbeError::Argument { .. }), _) => {
                return unsupported(format!("probe argument contract: {error}"));
            }
            (Err(error), Some(pattern)) if error.rejection().is_some() => {
                let message = error.rejection().unwrap_or_default().to_owned();
                let ok = pattern == Value::Bool(true) || text_matches(&as_text(&pattern), &message, "i")?;
                self.expectations.push((index, (!ok).then(|| format!("expected /{}/, threw {message}", as_text(&pattern)))));
                return Ok(());
            }
            (Err(error), _) => return failed(format!("{function}: {error}")),
        };
        if function == "sampleContinuation" && step.get("live") == Some(&Value::Bool(true)) {
            // The sampled engine is one of its own, which a later `use` selects.
            let name = step.get("as").map(as_text).unwrap_or_default();
            let slot = self.slot()?;
            let sampled = Slot {
                state: result.get("state").cloned().unwrap_or(Value::Null), catalog: slot.catalog.clone(),
                content: slot.content.clone(), offers: NativeOffers::default(), retrieving_card_id: None, flags: Vec::new(),
            };
            self.slots.insert(name, sampled);
        }
        if let Some(name) = step.get("as").and_then(Value::as_str) {
            self.bind_value(name.to_owned(), result);
        }
        Ok(())
    }

    fn read_helper_probe(engine: &Engine, method: &str, args: &[Value]) -> Step<Value> {
        match probe::call(engine, method, args) {
            Ok(probe::ProbeValue::Plain(value)) => Ok(value),
            Ok(probe::ProbeValue::Mutated { .. }) => failed(format!("{method}: a read helper changed state")),
            Err(error) if error.is_unsupported() => unsupported(error.to_string()),
            Err(error @ probe::ProbeError::Argument { .. }) => {
                unsupported(format!("probe argument contract: {error}"))
            }
            Err(error) => failed(format!("{method}: {error}")),
        }
    }

    /// An engine method through the probe registry, which maps TypeScript names to the translation.
    fn invoke(&mut self, index: usize, step: &Value) -> Step<()> {
        match step.get("method").and_then(Value::as_str) {
            Some("valueOf") if step.get("live") == Some(&Value::Bool(true)) => {
                let name = step.get("as").map(as_text).unwrap_or_default();
                self.engine_names.insert(name);
                return Ok(());
            }
            // `engine.hasOwnProperty(marker)`: whether this is still the engine the case marked.
            Some("hasOwnProperty") => {
                let name = step.pointer("/args/0").map(as_text).unwrap_or_default();
                if !ENGINE_MARKERS.contains(&name.as_str()) {
                    return unsupported(format!("hasOwnProperty of the engine field {name}"));
                }
                let marked = self.slot()?.flags.iter().any(|(known, _)| *known == name);
                if let Some(name) = step.get("as") {
                    self.bind_value(as_text(name), Value::Bool(marked));
                }
                return Ok(());
            }
            // `engine.withParticipationReadScope(() => argument)`: a read cache around one read.
            Some("withParticipationReadScope") if step.pointer("/args/0/$fn").is_some() && step.get("throws").is_none() => {
                let body = step.pointer("/args/0/$fn").cloned().unwrap_or(Value::Null);
                let value = self.argument(&body)?;
                if let Some(name) = step.get("as") {
                    self.bind_value(as_text(name), value);
                }
                return Ok(());
            }
            // `exportPublicHealing(this, recipient, catalog)`.
            Some("exportPlanningState") => {
                let mut call = step.clone();
                if let Some(fields) = call.as_object_mut() {
                    fields.shift_remove("method");
                    fields.insert("op".to_owned(), json!("call"));
                    fields.insert("function".to_owned(), json!("public-action-sandbox.exportPublicHealing"));
                    fields.insert("args".to_owned(), json!([{"$engine": true}, step.pointer("/args/0"), {"$catalog": true}]));
                }
                return self.call_helper(index, &call);
            }
            // `{"$out": name}`: the array the method fills, which the probe answers with.
            Some("lateConflictExtraBallots") if step.pointer("/args/0/$out").is_some() => {
                let name = step.pointer("/args/0/$out").cloned().unwrap_or(Value::Null);
                return self.invoke_now(index, &json!({"op": "invoke", "method": "lateConflictExtraBallots", "args": [], "as": name}));
            }
            _ => {}
        }
        // `flags`: engine context fields set for this call only (`Object.assign(engine, flags)`, then restored).
        let Some(flags) = step.get("flags").and_then(Value::as_object).filter(|flags| !flags.is_empty()) else {
            return self.invoke_now(index, step);
        };
        let previous = self.slot()?.flags.clone();
        for (name, value) in flags {
            let value = self.substitute(value)?;
            if !probe::set_fixture_flag(&mut self.engine()?, name, &value) {
                return unsupported(format!("`invoke` with engine flag {name}"));
            }
            let slot_flags = &mut self.slot_mut()?.flags;
            slot_flags.retain(|(known, _)| known != name);
            slot_flags.push((name.clone(), value));
        }
        let outcome = self.invoke_now(index, step);
        // A slot replaced during the call (none is today) keeps its own flags.
        if let Some(slot) = self.slots.get_mut(&self.current) {
            slot.flags = previous;
        }
        outcome
    }

    fn invoke_now(&mut self, index: usize, step: &Value) -> Step<()> {
        let method = as_text(&step.get("method").cloned().unwrap_or(Value::Null));
        let mut args = step.get("args").and_then(Value::as_array).into_iter().flatten().enumerate().map(|(index, arg)| {
            if method == "anyInPlayConflictTargets" && index == 1 {
                let mut partial = self.substitute(arg)?;
                let Some(fields) = partial.as_object_mut() else {
                    return unsupported("anyInPlayConflictTargets: expected a partial conflict");
                };
                if let Some(behavior_id) = fields.get_mut("behaviorId")
                    && let Some(path) = behavior_id.get("$path")
                {
                    let Some(path) = path.as_str() else {
                        return unsupported("anyInPlayConflictTargets: behaviorId path must be a string");
                    };
                    *behavior_id = self.value(path)?;
                }
                return Ok(partial);
            }
            if ["calculateAttackTargets", "aftermathTargets"].contains(&method.as_str()) && index == 1
                && arg.get("commitments").is_some()
            {
                let mut request = self.substitute(arg)?;
                let fields = request.as_object_mut().ok_or_else(|| {
                    Stop::Unsupported("partial conflict: expected a conflict object".to_owned())
                })?;
                if let Some(initiator) = fields.get_mut("initiatorSeat") {
                    *initiator = self.argument(initiator)?;
                }
                let Some(entries) = fields.get_mut("commitments").and_then(Value::as_array_mut) else {
                    return unsupported("partial conflict: expected commitment records");
                };
                for entry in entries {
                    let Some(entry) = entry.as_object_mut() else {
                        return unsupported("partial conflict: expected a commitment record");
                    };
                    for key in ["seatId", "sideSeat", "entryGeneration"] {
                        if let Some(value) = entry.get_mut(key) {
                            *value = self.argument(value)?;
                        }
                    }
                }
                return Ok(request);
            }
            if method == "activatedInfluenceCost" && index == 2
                && let Some(nested) = arg.get("$invoke")
            {
                let Some([source]) = nested.get("args").and_then(Value::as_array).map(Vec::as_slice)
                    .filter(|_| nested.get("method").and_then(Value::as_str) == Some("behavior")
                        && nested.get("path").and_then(Value::as_str) == Some("character.activated"))
                else {
                    return unsupported("activatedInfluenceCost: unsupported behavior invocation");
                };
                let behavior = Self::read_helper_probe(&self.engine_now()?, "behavior", &[self.argument(source)?])?;
                return behavior.pointer("/character/activated").cloned().ok_or_else(|| {
                    Stop::Unsupported("activatedInfluenceCost: no printed character activation".to_owned())
                });
            }
            if method == "conflictControlTargetLegal" && index == 2
                && let Some(path) = arg.get("$ref").and_then(Value::as_str)
            {
                return self.value(path);
            }
            if method == "eventAdditionalTargetLegal" && index == 1 {
                if let Some(nested) = arg.get("$invoke") {
                    let Some([source]) = nested.get("args").and_then(Value::as_array).map(Vec::as_slice)
                        .filter(|_| nested.get("method").and_then(Value::as_str) == Some("behavior")
                            && nested.get("path").and_then(Value::as_str) == Some("event"))
                    else {
                        return unsupported("eventAdditionalTargetLegal: unsupported behavior invocation");
                    };
                    let behavior = Self::read_helper_probe(&self.engine_now()?, "behavior", &[self.argument(source)?])?;
                    return Ok(behavior.get("event").cloned().unwrap_or_else(|| json!({"$undefined": true})));
                }
                // The spec object itself, not its ID; other shapes are values the probe parses as an event behavior.
                if let Some(path) = arg.get("$ref").and_then(Value::as_str) {
                    return self.value(path);
                }
            }
            if method == "planningCardViews" && index == 0 && let Some(cards) = arg.as_array() {
                return Ok(Value::Array(cards.iter().map(|card| self.argument(card)).collect::<Step<_>>()?));
            }
            if method == "entryMarkGainProhibited" && index == 0 {
                let Some(id) = arg.get("$card") else {
                    return unsupported("entryMarkGainProhibited: expected a catalog printing");
                };
                return self.substitute(id);
            }
            if method == "aftermathTargets" && index == 4 {
                if let Some(nested) = arg.get("$invoke") {
                    let Some([source]) = nested.get("args").and_then(Value::as_array).map(Vec::as_slice)
                        .filter(|_| nested.get("method").and_then(Value::as_str) == Some("behavior")
                            && nested.get("path").and_then(Value::as_str) == Some("aftermath"))
                    else {
                        return unsupported("aftermathTargets: unsupported behavior invocation");
                    };
                    let behavior = Self::read_helper_probe(&self.engine_now()?, "behavior", &[self.argument(source)?])?;
                    return Ok(behavior.get("aftermath").cloned().unwrap_or_else(|| json!({"$undefined": true})));
                }
                // The spec object itself (TypeScript passes it by reference), not its ID; other shapes are
                // ordinary values the probe parses as an aftermath behavior.
                if let Some(path) = arg.get("$ref").and_then(Value::as_str) {
                    return self.value(path);
                }
            }
            if method == "promptOrderedDiscardEndReady"
                && index == 0
                && let Some(entries) = arg.as_array()
            {
                let queue = entries
                    .iter()
                    .map(|entry| {
                        let mut entry = self.substitute(entry)?;
                        let Some(generation) = entry.get_mut("generation") else {
                            return unsupported("promptOrderedDiscardEndReady: a queue entry without generation");
                        };
                        *generation = self.argument(generation)?;
                        Ok(entry)
                    })
                    .collect::<Step<Vec<_>>>()?;
                return Ok(Value::Array(queue));
            }
            if method == "factionConflictTargetLegal"
                && index == 2
                && let Some(nested) = arg.get("$invoke")
                && nested.get("method").and_then(Value::as_str) == Some("behavior")
                && nested.get("path").and_then(Value::as_str) == Some("conflict.targetFaction")
                && let Some([card]) = nested.get("args").and_then(Value::as_array).map(Vec::as_slice)
            {
                let behavior = Self::read_helper_probe(&self.engine_now()?, "behavior", &[self.argument(card)?])?;
                return behavior.pointer("/conflict/targetFaction").cloned().ok_or_else(|| {
                    Stop::Unsupported("factionConflictTargetLegal: no target-faction gate".to_owned())
                });
            }
            if (method == "aidEntryFee" && index == 1)
                || (method == "playDefinitionAllowed" && index == 0 && arg.get("$card").is_some())
            {
                return self.definition_argument(arg);
            }
            if method == "psiCorpsCard" && index == 0 && let Some(id) = arg.get("$card") {
                return self.substitute(id);
            }
            if method == "bumpWarTension"
                && index == 0
                && !arg.get("$ref")
                    .and_then(Value::as_str)
                    .and_then(|path| path.strip_prefix("state.conflicts["))
                    .and_then(|path| path.strip_suffix(']'))
                    .is_some_and(|selector| !selector.is_empty() && !selector.contains('[') && !selector.contains(']'))
            {
                return unsupported("bumpWarTension: conflict outside the current state");
            }
            if method == "continuityEntry"
                && index == 0
                && !arg.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    path.starts_with("state.instances.")
                })
            {
                return unsupported("continuityEntry: card outside the current state");
            }
            if matches!(
                method.as_str(),
                "cleanupConflict" | "applyConflictCardRewards" | "discardEnhancementsOnConflictLoss"
            )
                && index == 0
                && !arg.get("$ref").and_then(Value::as_str).is_some_and(|path| {
                    (path.starts_with("state.conflicts[") && path.ends_with(']'))
                        // A bound conflict whose ID the state still holds is that conflict.
                        || (path.starts_with('$') && !path.contains(['.', '['])
                            && self.value(path).ok().and_then(|value| value.get("id").cloned()).is_some_and(|id| {
                                self.slot().is_ok_and(|slot| slot.state.get("conflicts").and_then(Value::as_array)
                                    .is_some_and(|all| all.iter().any(|conflict| conflict.get("id") == Some(&id))))
                            }))
                })
            {
                return unsupported(format!("{method}: conflict outside the current state"));
            }
            if method == "eventPlayLegal" && index == 1
                && let Some(path) = arg.get("$path").and_then(Value::as_str) {
                    if !path.starts_with("state.instances.") && !path.starts_with("state.instances[") {
                        return unsupported("eventPlayLegal: card outside current instances");
                    }
                    let value = self.value(path)?;
                    let Some(id) = value.get("id").and_then(Value::as_str) else {
                        return unsupported("eventPlayLegal: expected a current card instance");
                    };
                    return Ok(Value::from(id));
                }
            if method == "ancientTargetDiscount" && index == 0 {
                return self.definition_argument(arg);
            }
            if matches!(method.as_str(), "markRequiredPlayDiscount" | "shadowCardSurcharge") {
                if index == 1 {
                    return self.definition_argument(arg);
                }
                if index == 0 {
                    let Some(path) = arg.get("$ref").and_then(Value::as_str).filter(|path| {
                        path.starts_with("state.factions[") && path.ends_with(']')
                    }) else {
                        return unsupported(format!("{method}: faction outside the current state"));
                    };
                    let seat = self.value(path)?;
                    if !seat.get("seatId").is_some_and(Value::is_string) {
                        return unsupported(format!("{method}: expected a faction record"));
                    }
                    return Ok(seat);
                }
            }
            if method == "sponsorshipConspiracy" && index == 1 {
                return self.definition_argument(arg);
            }
            if matches!(method.as_str(), "loseRating" | "reverseGain") && index == 0 {
                let Some(path) = arg.get("$ref").and_then(Value::as_str).filter(|path| {
                    path.starts_with("state.factions[") && path.ends_with(']')
                }) else {
                    return unsupported(format!("{method}: faction outside the current state"));
                };
                let record = self.value(path)?;
                let Some(seat) = record.get("seatId").and_then(Value::as_str) else {
                    return unsupported(format!("{method}: expected a faction record"));
                };
                return Ok(json!(seat));
            }
            if (method == "identityAllows" && index == 0)
                || (matches!(
                    method.as_str(),
                    "sponsorCost" | "sponsorBaseCost" | "factionCostDelta" | "sponsorInnerCircleAllowed"
                ) && index == 1)
            {
                return self.definition_argument(arg);
            }
            // An inline record (no `$ref`) is reversed detached, as TypeScript reverses that object.
            if method == "reverseBenefit" && index == 0
                && let Some(path) = arg.get("$ref").and_then(Value::as_str)
            {
                if !arg.as_object().is_some_and(|fields| fields.len() == 1) {
                    return unsupported("reverseBenefit: operation outside the current state");
                }
                // One selector, or a filter followed by a position such as `[-1]`.
                let selector = |text: &str| text.starts_with('[') && text.ends_with(']');
                if !matches!(
                    self.segments(path)?.as_slice(),
                    [root, key, first] if root == "state" && key == "operations" && selector(first)
                ) && !matches!(
                    self.segments(path)?.as_slice(),
                    [root, key, filter, index] if root == "state" && key == "operations"
                        && filter.starts_with("[*") && selector(filter)
                        && index.strip_prefix('[').and_then(|rest| rest.strip_suffix(']'))
                            .is_some_and(|position| position.parse::<i64>().is_ok())
                ) {
                    return unsupported("reverseBenefit: operation outside the current state");
                }
            }
            if method == "commitmentContests" && index == 0 {
                let Some(path) = arg.get("$ref").and_then(Value::as_str) else {
                    return unsupported("commitmentContests: expected a state commitment");
                };
                let segments = self.segments(path)?;
                let [root, key, conflict_selector, commitments_key, commitment_selector] = segments.as_slice() else {
                    return unsupported("commitmentContests: expected a state commitment");
                };
                if root != "state" || key != "conflicts" || commitments_key != "commitments" {
                    return unsupported("commitmentContests: expected a state commitment");
                }
                let state = &self.slot()?.state;
                let conflict = descend(&state["conflicts"], conflict_selector)
                    .ok_or_else(|| Stop::Failed("commitmentContests: missing conflict".to_owned()))?;
                let Some(Position::Index(position)) = position(&conflict["commitments"], commitment_selector) else {
                    return unsupported("commitmentContests: expected a current commitment index");
                };
                return Ok(json!({"conflictId": conflict["id"], "position": position}));
            }
            if method == "contribution" && let Some(path) = arg.get("$ref").and_then(Value::as_str) {
                if index == 0
                    && let Some(conflict_path) = step.get("args")
                        .and_then(|args| args.get(1))
                        .and_then(|arg| arg.get("$ref")).and_then(Value::as_str)
                {
                    let entry_segments = self.segments(path)?;
                    let conflict_segments = self.segments(conflict_path)?;
                    if let ([root, key, entry_conflict, collection, selector],
                        [other_root, other_key, selected_conflict]) =
                        (entry_segments.as_slice(), conflict_segments.as_slice())
                        && root == "state" && key == "conflicts" && collection == "commitments"
                        && root == other_root && key == other_key
                    {
                        let conflicts = self.slot()?.state.get("conflicts").unwrap_or(&Value::Null);
                        if let (Some(entry_parent), Some(conflict)) =
                            (descend(conflicts, entry_conflict), descend(conflicts, selected_conflict))
                            && std::ptr::eq(entry_parent, conflict)
                            && let Some(Position::Index(position)) = position(&conflict["commitments"], selector)
                            && descend(&conflict["commitments"], selector).is_some()
                        {
                            return Ok(json!({"commitmentPosition": position}));
                        }
                    }
                }
                return self.value(path);
            }
            // `{"$card": id}` is the catalog definition in TypeScript.
            if arg.get("$card").is_some_and(Value::is_string) {
                return self.definition_argument(arg);
            }
            // Records the probe reads whole: a `$ref` to a named binding (possibly outside the state) passes
            // the record itself, as TypeScript does, not its ID.
            if [("participationTextAllows", 1), ("participationTextAllowsUncached", 1), ("attackPacketAmount", 0), ("damageProtectionOptions", 0),
                ("applyDamageContingency", 0), ("applyDamageContingency", 1)]
                .contains(&(method.as_str(), index))
                && let Some(path) = arg.get("$ref").and_then(Value::as_str).filter(|path| path.starts_with('$'))
            {
                return self.value(path);
            }
            let mut value = self.argument(arg)?;
            if method == "contribution" && index == 0
                && let Some(fields) = value.as_object_mut()
                && let Some(generation) = fields.get("entryGeneration").cloned()
            {
                let generation = self.argument(&generation)?;
                let undefined = generation.as_object().is_some_and(|fields| {
                    fields.len() == 1
                        && fields.get("$undefined") == Some(&Value::Bool(true))
                });
                if undefined {
                    fields.shift_remove("entryGeneration");
                } else {
                    fields.insert("entryGeneration".to_owned(), generation);
                }
            }
            if method == "psiCorpsCard" && index == 1 {
                return Ok(value.get("seatId").cloned().unwrap_or(value));
            }
            if method == "sponsorCost"
                && matches!(index, 2..=4)
                && value.as_object().is_some_and(|fields| {
                    fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true))
                })
            {
                return Ok(Value::Null);
            }
            Ok(value)
        }).collect::<Step<Vec<_>>>()?;
        if method == "tryDiscardRetrieveContingencies" {
            let Some(target) = self.slot()?.retrieving_card_id.as_ref() else {
                return unsupported("tryDiscardRetrieveContingencies: no retrievingCardId engine flag");
            };
            args.push(Value::from(target.as_str()));
        }
        let engine = self.engine()?;
        let throws = step.get("throws").map(|pattern| self.substitute(pattern)).transpose()?.map(|pattern| as_text(&pattern));
        match probe::call(&engine, &method, &args) {
            Ok(value) => {
                if method == "tryDiscardRetrieveContingencies"
                    && matches!(&value, probe::ProbeValue::Mutated { result: Value::Bool(true), .. })
                {
                    self.slot_mut()?.retrieving_card_id = None;
                }
                if let Some(pattern) = throws {
                    self.expectations.push((index, Some(format!("expected {method} to throw /{pattern}/, it returned"))));
                    return Ok(());
                }
                // A mutator answers with its result and the state it leaves, which becomes the engine's.
                let result = match value {
                    probe::ProbeValue::Mutated { result, state } => {
                        let state: Value = serde_json::from_str(state.get()).map_err(|error| Stop::Failed(format!("{method}: mutated state: {error}")))?;
                        if method == "restore" {
                            self.detach_live_conflicts(&self.current.clone())?;
                        }
                        // TypeScript scores the bound copy it is handed, so the binding shows the score too.
                        // A copy that no longer matched its conflict keeps its old value.
                        let scored = step.pointer("/args/0/$ref").and_then(Value::as_str)
                            .filter(|_| method == "scoreConflict")
                            .and_then(|path| path.strip_prefix('$'))
                            .and_then(|name| {
                                let before = self.bindings.get(name)?;
                                let find = |state: &Value| state.get("conflicts")?.as_array()?.iter()
                                    .find(|conflict| conflict.get("id") == before.get("id")).cloned();
                                let current = find(&self.slots.get(&self.current)?.state)?;
                                same(&current, before).then(|| find(&state).map(|after| (name.to_owned(), after)))?
                            });
                        if let Some((name, after)) = scored {
                            self.bindings.insert(name, after);
                        }
                        // TypeScript changes the bound damage proposal it is handed; the probe answers with it.
                        if method == "applyDamageContingency"
                            && let Some(name) = step.pointer("/args/1/$ref").and_then(Value::as_str).and_then(|path| path.strip_prefix('$'))
                        {
                            self.bindings.insert(name.to_owned(), result.clone());
                        }
                        let slot = self.slot_mut()?;
                        slot.state = state;
                        if method == "restore" {
                            slot.offers = NativeOffers::default();
                        }
                        result
                    }
                    probe::ProbeValue::Plain(value) => value,
                };
                // These return cards in TypeScript; the probe answers with their IDs (as the shadow
                // compares them), so a case reading `.id` or `some {"id": …}` gets the cards back.
                let mut result = result;
                if let Some((_, field)) = CARD_ID_RESULTS.iter().find(|(name, _)| *name == method) {
                    let instances = self.slot()?.state.get("instances").cloned().unwrap_or(Value::Null);
                    let card = |id: &mut Value| {
                        if let Some(found) = id.as_str().and_then(|id| instances.get(id)) {
                            *id = found.clone();
                        }
                    };
                    match (&mut result, *field) {
                        (Value::Array(items), "") => items.iter_mut().for_each(card),
                        (Value::Array(items), field) => items.iter_mut().filter_map(|item| item.get_mut(field)).for_each(card),
                        (item @ Value::Object(_), field) => item.get_mut(field).into_iter().for_each(card),
                        _ => {}
                    }
                }
                if let Some(name) = step.get("as").and_then(Value::as_str) {
                    let live_id = if method == "addConflict" && step.get("live") == Some(&Value::Bool(true)) {
                        Some(result.get("id").and_then(Value::as_str)
                            .ok_or_else(|| Stop::Failed("addConflict: live result has no conflict ID".to_owned()))?
                            .to_owned())
                    } else {
                        None
                    };
                    self.bind_value(name.to_owned(), result);
                    if method == "resolutionParticipantEntries" && step.get("live") == Some(&Value::Bool(true))
                        && let Some(path) = step.pointer("/args/0/$ref").and_then(Value::as_str)
                        && let Some(id) = self.value(&format!("{path}.id"))?.as_str()
                    {
                        self.live_entries.insert(name.to_owned(), (self.current.clone(), id.to_owned()));
                    }
                    if method == "hand" && step.get("live") == Some(&Value::Bool(true)) {
                        self.live_hands.insert(name.to_owned(), self.current.clone());
                    }
                    if let Some(id) = live_id {
                        self.live_conflicts.insert(name.to_owned(), (self.current.clone(), id));
                    }
                }
                Ok(())
            }
            Err(error) if error.is_unsupported() => unsupported(error.to_string()),
            Err(error @ probe::ProbeError::UnknownMethod(_)) => unsupported(error.to_string()),
            // The probe registry has its own argument conventions (IDs for objects, no `undefined`);
            // a case written against the TypeScript signature is a contract gap, not an engine failure.
            Err(error @ probe::ProbeError::Argument { .. }) => unsupported(format!("probe argument contract: {error}")),
            Err(error) => match throws {
                Some(pattern) => {
                    let message = error.rejection().map_or_else(|| error.to_string(), str::to_owned);
                    // `"throws": true` accepts any error.
                    let ok = step.get("throws") == Some(&Value::Bool(true)) || text_matches(&pattern, &message, "i")?;
                    self.expectations.push((index, (!ok).then(|| format!("expected /{pattern}/, threw {message}"))));
                    Ok(())
                }
                None => failed(format!("{method}: {error}")),
            },
        }
    }

    fn check(&self, step: &Value) -> Step<Option<String>> {
        // `anyOf`: alternatives with their own paths; passes when one does.
        if let Some(alternatives) = step.get("anyOf") {
            let Some(alternatives) = alternatives.as_array().filter(|items| items.len() >= 2) else {
                return failed("anyOf needs a list of at least two expectations");
            };
            let mut details = Vec::new();
            for inner in alternatives {
                match self.check(inner)? {
                    None => return Ok(None),
                    Some(detail) => details.push(detail),
                }
            }
            return Ok(Some(format!("no alternative passed: {}", details.join("; "))));
        }
        let found = self.value(step.get("path").and_then(Value::as_str).unwrap_or_default())?;
        let missing = found.get("$undefined").is_some();
        let actual = match step.get("default") {
            Some(default) if missing => default.clone(),
            _ => found,
        };
        let absent = actual.get("$undefined").is_some();
        let kinds = ["equals", "notEquals", "partial", "contains", "notContains", "length", "some", "none", "absent", "defined", "closeTo", "matches", "notMatches", "greaterThan", "lessThan", "atLeast", "atMost", "noKey", "every", "typeOf"];
        let present: Vec<&str> = kinds.into_iter().filter(|kind| step.get(*kind).is_some()).collect();
        let [kind] = present.as_slice() else { return failed("expect needs exactly one kind") };
        let expected = self.substitute(&step.get(*kind).cloned().unwrap_or(Value::Null))?;
        let number = |value: &Value| value.as_f64();
        let ok = match *kind {
            // As vitest's `toEqual(undefined)`: missing equals missing.
            "equals" => if expected.get("$undefined").is_some() { absent } else { !absent && same(&actual, &expected) },
            // As vitest's `not.toEqual`: a missing value is also "not equal".
            "notEquals" => absent || !same(&actual, &expected),
            "partial" => !absent && partial(&actual, &expected),
            "contains" => match &actual {
                Value::String(text) => text.contains(&as_text(&expected)),
                Value::Array(items) => items.iter().any(|item| same(item, &expected)),
                Value::Null | Value::Bool(_) | Value::Number(_) | Value::Object(_) => false,
            },
            "notContains" => match &actual {
                Value::String(text) => !text.contains(&as_text(&expected)),
                Value::Array(items) => !items.iter().any(|item| same(item, &expected)),
                Value::Null | Value::Bool(_) | Value::Number(_) | Value::Object(_) => false,
            },
            "length" => {
                let length = actual.as_array().map(Vec::len).or_else(|| actual.as_str().map(|text| text.encode_utf16().count()));
                length.and_then(|length| u64::try_from(length).ok()).map(serde_json::Number::from).is_some_and(|length| same(&Value::Number(length), &expected))
            }
            "some" => actual.as_array().is_some_and(|items| items.iter().any(|item| partial(item, &expected))),
            // As `(list?.some(...) ?? false)` being false: a missing list has no matching element.
            "none" => absent || actual.as_array().is_some_and(|items| !items.iter().any(|item| partial(item, &expected))),
            "every" => actual.as_array().is_some_and(|items| items.iter().all(|item| partial(item, &expected))),
            // JavaScript's `typeof` of a JSON value.
            "typeOf" => {
                let name = match &actual {
                    _ if absent => "undefined",
                    Value::Bool(_) => "boolean",
                    Value::Number(_) => "number",
                    Value::String(_) => "string",
                    Value::Null | Value::Array(_) | Value::Object(_) => "object",
                };
                // `"finite"`: `Number.isFinite` (a JSON number is always finite).
                expected == json!(name) || (expected == json!("finite") && actual.as_f64().is_some_and(f64::is_finite))
            }
            "absent" => absent || (expected == json!("null-or-missing") && actual.is_null()),
            "defined" => !absent && !actual.is_null(),
            "closeTo" => {
                let digits = step.get("digits").and_then(Value::as_i64).and_then(|digits| i32::try_from(digits).ok()).unwrap_or(2);
                match (number(&actual), number(&expected)) {
                    (Some(a), Some(b)) => (a - b).abs() < 10_f64.powi(-digits) / 2.0,
                    _ => false,
                }
            }
            "notMatches" => {
                let flags = step.get("flags").map(as_text).unwrap_or_default();
                actual.as_str().map(|text| text_matches(&as_text(&expected), text, &flags)).transpose()?.is_some_and(|hit| !hit)
            }
            "matches" => {
                let flags = step.get("flags").map(as_text).unwrap_or_default();
                actual.as_str().map(|text| text_matches(&as_text(&expected), text, &flags)).transpose()?.unwrap_or(false)
            }
            "noKey" => !absent && !has_key_deep(&actual, &as_text(&expected)),
            "greaterThan" => matches!((number(&actual), number(&expected)), (Some(a), Some(b)) if a > b),
            "atLeast" => matches!((number(&actual), number(&expected)), (Some(a), Some(b)) if a >= b),
            "atMost" => matches!((number(&actual), number(&expected)), (Some(a), Some(b)) if a <= b),
            "lessThan" => matches!((number(&actual), number(&expected)), (Some(a), Some(b)) if a < b),
            other => return failed(format!("unknown expectation {other}")),
        };
        let shown: String = actual.to_string().chars().take(200).collect();
        Ok((!ok).then(|| format!("{kind} {expected}: got {shown}")))
    }
}

#[test]
fn structural_reconstruction_visibility_preserves_quiet_owner_and_secret_key_boundaries() -> Fallible<()> {
    // The debug build's projection needs more than a test thread's default stack (2 MB on Windows).
    let worker = std::thread::Builder::new()
        .stack_size(256 * 1024 * 1024)
        .spawn(|| reconstruction_visibility_boundaries().map_err(|error| error.to_string()))?;
    match worker.join() {
        Ok(result) => result.map_err(Into::into),
        Err(_) => Err("the reconstruction visibility thread panicked".into()),
    }
}

fn reconstruction_visibility_boundaries() -> Fallible<()> {
    use b5_kernel::model::ZoneName;

    let base: Value = serde_json::from_str(&std::fs::read_to_string(
        cases_dir().join("bases/action/human-narn.json"),
    )?)?;
    let snapshot = base.get("state").ok_or_else(|| "action base missing state".to_owned())?;
    let before = MatchState::from_value(snapshot.clone())?;
    let owner = before.factions.first().map(|seat| seat.seat_id.clone())
        .ok_or_else(|| "action base has no owner seat".to_owned())?;
    let peer = before.factions.iter().find(|seat| seat.seat_id != owner).map(|seat| seat.seat_id.clone())
        .ok_or_else(|| "action base has no peer seat".to_owned())?;
    let pending_engine = Engine::new(before.clone(), Arc::new(Content::default()));
    let pending_error = match probe::call(&pending_engine, "projectReconstructionVisibility", &[json!(owner)]) {
        Err(error) => error,
        Ok(_) => return Err("reconstruction visibility accepted a pending action state".into()),
    };
    assert_eq!(pending_error.rejection(), Some("Reconstruction visibility requires a quiet state."));

    let source_id = before.factions.first().and_then(|seat| seat.ambassador_instance_id.as_deref())
        .ok_or_else(|| "action base missing ambassador".to_owned())?;
    let source = before.instances.get(source_id).cloned()
        .ok_or_else(|| "action base missing ambassador instance".to_owned())?;
    let mut quiet = before;
    quiet.pending = None;

    let private_id = "rust-visibility-private-hand";
    let private_secret = "secret-rust-visibility-private-hand";
    let mut private_hand = source.clone();
    private_hand.id = private_id.to_owned();
    private_hand.secret_key = private_secret.to_owned();
    private_hand.zone = ZoneName::Hand;
    private_hand.face_down = true;
    quiet.instances.insert(private_hand.id.clone(), private_hand.clone())?;

    let visible_id = "rust-visibility-hidden-support";
    let visible_secret = "secret-rust-visibility-hidden-support";
    let mut hidden_support = source.clone();
    hidden_support.id = visible_id.to_owned();
    hidden_support.secret_key = visible_secret.to_owned();
    hidden_support.zone = ZoneName::Support;
    hidden_support.face_down = true;
    quiet.instances.insert(hidden_support.id.clone(), hidden_support.clone())?;

    let engine = Engine::new(quiet, Arc::new(Content::default()));
    let view = |recipient: &str| -> Fallible<Value> {
        Ok(serde_json::to_value(probe::call(
            &engine,
            "projectReconstructionVisibility",
            &[json!(recipient)],
        )?)?)
    };
    let owner_view = view(&owner)?;
    let peer_view = view(&peer)?;
    let unknown = match probe::call(&engine, "projectReconstructionVisibility", &[json!("spectator")]) {
        Err(error) => error,
        Ok(_) => return Err("reconstruction visibility accepted a spectator recipient".into()),
    };
    assert_eq!(unknown.rejection(), Some("Unknown reconstruction recipient."));

    let contains_ref = |view: &Value, field: &str, reference: &str| {
        view.get(field).and_then(Value::as_array).is_some_and(|cards| {
            cards.iter().any(|card| card.get("viewRef").and_then(Value::as_str) == Some(reference))
        })
    };
    assert_eq!(owner_view.get("recipient").and_then(Value::as_str), Some(owner.as_str()));
    assert_eq!(peer_view.get("recipient").and_then(Value::as_str), Some(peer.as_str()));
    assert!(owner_view.get("pending").is_some_and(Value::is_null));
    assert!(peer_view.get("pending").is_some_and(Value::is_null));
    assert!(contains_ref(&owner_view, "hand", private_id));
    assert!(!contains_ref(&peer_view, "cards", private_id));
    assert!(!contains_ref(&peer_view, "hand", private_id));
    assert!(!contains_ref(&peer_view, "cards", private_secret));
    assert!(!contains_ref(&peer_view, "hand", private_secret));

    let peer_hidden = peer_view.get("cards").and_then(Value::as_array)
        .and_then(|cards| cards.iter().find(|card| card.get("viewRef").and_then(Value::as_str) == Some(visible_secret)))
        .ok_or_else(|| "peer view omitted the opaque hidden support reference".to_owned())?;
    assert_eq!(peer_hidden, &json!({"viewRef": visible_secret, "hidden": true}));
    let owner_visible = owner_view.get("cards").and_then(Value::as_array)
        .and_then(|cards| cards.iter().find(|card| card.get("viewRef").and_then(Value::as_str) == Some(visible_id)))
        .ok_or_else(|| "owner view omitted the visible support card".to_owned())?;
    assert_eq!(owner_visible, &json!({
        "viewRef": visible_id,
        "definitionId": source.definition_id,
        "hidden": false,
    }));
    Ok(())
}

#[test]
fn leaving_out_previews_keeps_every_legal_option() -> Fallible<()> {
    // The debug build's menu needs more than a test thread's default stack.
    let worker = std::thread::Builder::new()
        .stack_size(256 * 1024 * 1024)
        .spawn(|| menus_with_and_without_previews().map_err(|error| error.to_string()))?;
    match worker.join() {
        Ok(result) => result.map_err(Into::into),
        Err(_) => Err("the preview menu thread panicked".into()),
    }
}

fn menus_with_and_without_previews() -> Fallible<()> {
    let base: Value = serde_json::from_str(&std::fs::read_to_string(
        cases_dir().join("bases/fixture/fleet-activation-fixtures/activationSetup/1605067701677748.json"),
    )?)?;
    let mut catalog: Map<String, Value> =
        serde_json::from_str(&std::fs::read_to_string(cases_dir().join("generated/catalog.json"))?)?;
    let patches = base.get("catalogPatches").and_then(Value::as_object).cloned()
        .ok_or_else(|| "the activation base has no catalog patches".to_owned())?;
    catalog.extend(patches);
    let state = MatchState::from_value(base.get("state").cloned().ok_or_else(|| "the activation base has no state".to_owned())?)?;
    let menu = |without_previews: bool| -> Fallible<Vec<Value>> {
        let mut content = Content::from_catalog(&catalog)?;
        content.without_previews = without_previews;
        let engine = Engine::new(state.clone(), Arc::new(content));
        let probe::ProbeValue::Mutated { result: Value::Array(options), .. } =
            probe::call(&engine, "actionOptions", &[json!("seat-narn")])?
        else {
            return Err("the menu is not a list".into());
        };
        Ok(options)
    };
    let (full, bare) = (menu(false)?, menu(true)?);
    let ids = |options: &[Value]| options.iter().map(|option| option.get("id").cloned()).collect::<Vec<_>>();
    let previews = |options: &[Value]| options.iter().filter(|option| option.get("actionOpportunity").is_some()).count();
    assert_eq!(ids(&full), ids(&bare));
    assert!(previews(&full) > 0);
    assert_eq!(previews(&bare), 0);
    Ok(())
}

#[test]
fn finish_game_records_a_single_concession_on_the_structural_engine() -> Fallible<()> {
    use b5_kernel::model::{PhaseName, Status};

    let base: Value = serde_json::from_str(&std::fs::read_to_string(
        cases_dir().join("bases/action/human-narn.json"),
    )?)?;
    let snapshot = base.get("state").ok_or_else(|| "action base missing state".to_owned())?;
    let before = MatchState::from_value(snapshot.clone())?;
    assert_eq!(before.status, Status::Playing);
    assert_eq!(before.phase, PhaseName::Action);
    assert!(before.pending.is_some());
    assert!(before.event_plays.is_empty());
    assert!(before.monitored_deals.is_none());
    assert!(before.monitored_psi.is_none());
    let mut engine = Engine::new(before.clone(), Arc::new(Content::default()));

    let command = |id: &str, version| -> Fallible<MatchCommand> {
        Ok(serde_json::from_value(json!({
            "matchId": before.match_id,
            "commandId": id,
            "expectedVersion": version,
            "kind": "finishGame",
            "args": {"actorId": "seat-narn"},
        }))?)
    };

    let denied = engine.apply("spectator", &command("standalone-finish-outsider", before.version)?)?;
    assert!(!denied.ok);
    assert_eq!(denied.version, before.version);
    assert_eq!(denied.error.as_ref().map(|error| error.code.as_str()), Some("auth"));
    assert!(denied.events.is_empty());
    let mut rejected = engine.state.clone();
    assert!(rejected.receipts.remove(&denied.command_id).is_some());
    assert_eq!(serde_json::to_value(rejected)?, serde_json::to_value(&before)?);

    let finish = command("standalone-finish", before.version)?;
    let first = engine.apply("seat-human", &finish)?;
    assert!(first.ok);
    assert_eq!(first.version, before.version + 1);
    assert_eq!(engine.state.status, Status::Finished);
    assert_eq!(engine.state.phase, PhaseName::Finished);
    assert!(engine.state.pending.is_none());
    let conceding = engine.state.factions.iter().find(|seat| seat.seat_id == "seat-human")
        .ok_or_else(|| "action base missing the conceding seat".to_owned())?;
    assert!(conceding.eliminated);
    assert_eq!(conceding.forfeit_cause.as_deref(), Some("concession"));
    assert_eq!(serde_json::to_value(&engine.state.winners)?, json!([
        {"seatId": "seat-narn", "method": "concession"}
    ]));
    assert_eq!(engine.state.events.len(), before.events.len() + 1);
    let loss = engine.state.events.last().ok_or_else(|| "missing loss event".to_owned())?;
    assert_eq!(loss.summary, "Human conceded the game. This counts as a loss.");
    assert_eq!(loss.r#type, "public");
    assert_eq!(serde_json::to_value(&loss.data)?["commandActorSeatId"], "seat-human");
    assert_eq!(serde_json::to_value(first.events.last())?, serde_json::to_value(loss)?);

    let finished = serde_json::to_value(&engine.state)?;
    let duplicate = engine.apply("seat-human", &finish)?;
    assert_eq!(serde_json::to_value(duplicate)?, serde_json::to_value(&first)?);
    assert_eq!(serde_json::to_value(&engine.state)?, finished);

    let fresh = engine.apply("seat-human", &command("standalone-finish-again", first.version)?)?;
    assert!(fresh.ok);
    assert_eq!(fresh.version, first.version + 1);
    let mut after_fresh = engine.state.clone();
    assert!(after_fresh.receipts.remove(&fresh.command_id).is_some());
    after_fresh.version = first.version;
    assert_eq!(serde_json::to_value(after_fresh)?, finished);
    Ok(())
}

#[test]
fn case_files_run_on_the_structural_engine() -> Fallible<()> {
    // The engine's recursion needs more than a test thread's default stack (2 MB on Windows).
    let worker = std::thread::Builder::new().stack_size(256 * 1024 * 1024).spawn(|| run_all().map_err(|error| error.to_string()))?;
    match worker.join() {
        Ok(result) => result.map_err(Into::into),
        Err(_) => Err("the case runner thread panicked".into()),
    }
}

/// One test's result: its outcome, the failure line (failures only) and its report entry.
type TestResult = (&'static str, Option<String>, Value);

/// Runs every test of one case file. `targets` (matrix-selected runs) lists the tests to run; the
/// names it still holds afterwards were not found.
fn run_file(shared: &mut Shared, name: &str, case: &Value, mut targets: Option<&mut HashSet<String>>) -> Vec<TestResult> {
    // Bases are shared by the tests of one file; dropping them per file bounds the runner's memory.
    shared.bases.clear();
    let mut results = Vec::new();
    // A second test with the same name is keyed "name#2" in the base index (see make-bases.test.ts).
    let mut seen: HashMap<String, u32> = HashMap::new();
    for test in case.get("tests").and_then(Value::as_array).into_iter().flatten() {
        let test_name = test.get("name").and_then(Value::as_str).unwrap_or_default();
        let count = seen.entry(test_name.to_owned()).or_insert(0);
        *count += 1;
        let key = if *count == 1 { format!("{name}|{test_name}|") } else { format!("{name}|{test_name}#{count}|") };
        if let Some(names) = targets.as_deref_mut() && !names.remove(test_name) {
            continue;
        }
        let mut run = Run {
            shared: &mut *shared, key, slots: HashMap::new(), current: String::new(), bindings: HashMap::new(), live_conflicts: HashMap::new(), live_source_actions: HashMap::new(), live_entries: HashMap::new(), live_hands: HashMap::new(), live_behaviors: HashSet::new(), recorders: HashSet::new(), engine_names: HashSet::new(),
            saved: HashMap::new(), result: Value::Null, serial: 0, expectations: Vec::new(), agents: HashMap::new(), planners: HashMap::new(),
        };
        let mut stop = None;
        for (index, step) in test.get("steps").and_then(Value::as_array).into_iter().flatten().enumerate() {
            if let Err(reason) = run.step(index, step) {
                stop = Some((index, reason));
                break;
            }
        }
        let wrong: Vec<String> = run.expectations.iter().filter_map(|(index, problem)| problem.as_ref().map(|problem| format!("step {index}: {problem}"))).collect();
        let checked = run.expectations.len();
        let (outcome, detail) = match (&stop, wrong.is_empty()) {
            (Some((index, Stop::Failed(message))), _) => ("fail", format!("step {index}: {message}")),
            (_, false) => ("fail", wrong.join("; ")),
            (Some((index, Stop::Unsupported(reason))), true) => ("unsupported", format!("step {index}: {reason}")),
            (None, true) => ("pass", String::new()),
        };
        let test_name = test.get("name").cloned().unwrap_or(Value::Null);
        let failure = (outcome == "fail").then(|| format!("{name} :: {} :: {detail}", as_text(&test_name)));
        results.push((outcome, failure, json!({"file": name, "test": test_name, "outcome": outcome, "expectationsChecked": checked, "detail": detail})));
    }
    results
}

/// The case files a run selects, in name order. `B5_CASES_ONLY=a,b` keeps the files whose name contains
/// any of the listed texts; `finished` (a resumed run) drops the files an earlier run completed.
fn select_files(mut files: Vec<(String, PathBuf)>, only: Option<&str>, finished: &HashSet<String>) -> Vec<(String, PathBuf)> {
    files.sort();
    if let Some(only) = only {
        let wanted: Vec<&str> = only.split(',').map(str::trim).filter(|text| !text.is_empty()).collect();
        files.retain(|(name, _)| wanted.iter().any(|text| name.contains(text)));
    }
    files.retain(|(name, _)| !finished.contains(name));
    files
}

fn run_all() -> Fallible<()> {
    let directory = cases_dir();
    let fallback_bases = std::env::var_os("B5_CASES_BASES_DIR").map(PathBuf::from);
    let output_directory = std::env::var_os("B5_CASES_OUT")
        .map_or_else(|| directory.join("generated"), PathBuf::from);
    let catalog_file = directory.join("generated/catalog.json");
    if !catalog_file.exists() {
        return Err("packages/rules-fixtures/cases/generated/catalog.json is missing: run `npm run cases:bases`".into());
    }
    let reference: Arc<Map<String, Value>> = Arc::new(serde_json::from_str(&std::fs::read_to_string(catalog_file)?)?);
    let read_map = |name: &str| -> Fallible<Arc<Map<String, Value>>> {
        Ok(Arc::new(serde_json::from_str(&std::fs::read_to_string(directory.join("generated").join(name))?)?))
    };
    let (index, decks) = (read_map("base-index.json")?, read_map("decks.json")?);
    let matrix_only = std::env::var("B5_CASES_MATRIX_ONLY").is_ok_and(|value| value == "1");
    let mut targets = match std::env::var_os("B5_CASES_MATRIX_TARGETS") {
        Some(path) if matrix_only => {
            let names: BTreeMap<String, HashSet<String>> = serde_json::from_str(&std::fs::read_to_string(path)?)?;
            if names.is_empty() || names.iter().any(|(file, tests)| !file.starts_with("matrix/") || tests.is_empty()) {
                return Err("a matrix target manifest must list nonempty test names keyed by matrix case path".into());
            }
            Some(names)
        }
        Some(_) => return Err("B5_CASES_MATRIX_TARGETS requires B5_CASES_MATRIX_ONLY=1".into()),
        None => None,
    };

    let mut files = Vec::new();
    let matrix = directory.join("matrix");
    let folders = if matrix_only { vec![&matrix] } else { vec![&directory, &matrix] };
    for folder in folders {
        if folder.is_dir() {
            for entry in std::fs::read_dir(folder)? {
                let entry = entry?;
                let path = entry.path();
                if entry.file_type()?.is_file() && path.extension().is_some_and(|extension| extension == "json") {
                    let name = path.strip_prefix(&directory)?.to_string_lossy().replace('\\', "/");
                    files.push((name, path));
                }
            }
        }
    }
    let only = std::env::var("B5_CASES_ONLY").ok().filter(|only| !only.is_empty());
    // The progress log lists each finished file, one per line, as the run goes.
    // `B5_CASES_RESUME=1` skips the files listed there (an interrupted run) and keeps appending.
    std::fs::create_dir_all(&output_directory)?;
    let progress_file = output_directory.join("rust-cases-progress.txt");
    let resume = std::env::var("B5_CASES_RESUME").is_ok_and(|value| value == "1");
    let finished: HashSet<String> = if resume {
        std::fs::read_to_string(&progress_file).unwrap_or_default().lines().map(|line| line.split('\t').next().unwrap_or(line).to_owned()).collect()
    } else {
        std::fs::write(&progress_file, "")?;
        HashSet::new()
    };
    let progress = std::sync::Mutex::new(std::fs::OpenOptions::new().create(true).append(true).open(&progress_file)?);
    let mut files = select_files(files, only.as_deref(), &finished);
    if let Some(selected) = targets.as_ref() {
        files.retain(|(name, _)| selected.contains_key(name));
        if let Some(missing) = selected.keys().find(|name| !files.iter().any(|(file, _)| file == *name)) {
            return Err(format!("matrix target file missing: {missing}").into());
        }
    }
    // Each file is one job: its name, path and (matrix-selected runs) the tests to run.
    let jobs: Vec<(String, PathBuf, Option<HashSet<String>>)> = files
        .into_iter()
        .map(|(name, path)| {
            let wanted = targets.as_mut().and_then(|selected| selected.remove(&name));
            (name, path, wanted)
        })
        .collect();
    // `B5_CASES_THREADS=n` workers (default: the available cores, at most 16) take files in turn.
    let threads = match std::env::var("B5_CASES_THREADS").ok().filter(|value| !value.is_empty()) {
        Some(value) => value.parse::<usize>().map_err(|_| format!("B5_CASES_THREADS: not a count: {value:?}"))?.max(1),
        None => std::thread::available_parallelism().map_or(1, usize::from).min(16),
    };
    let queue = std::sync::Mutex::new(jobs.into_iter().enumerate().collect::<std::collections::VecDeque<_>>());
    let mut done: Vec<(usize, Vec<TestResult>, usize)> = Vec::new();
    std::thread::scope(|scope| -> Fallible<()> {
        let mut workers = Vec::new();
        for _ in 0..threads {
            let (queue, progress, reference, index, decks) = (&queue, &progress, reference.clone(), index.clone(), decks.clone());
            let fallback_bases = fallback_bases.clone();
            // The engine's recursion needs more than a thread's default stack, as on the runner thread.
            let worker = std::thread::Builder::new().stack_size(256 * 1024 * 1024).spawn_scoped(scope, move || -> Result<Vec<(usize, Vec<TestResult>, usize)>, String> {
                let mut shared = Shared { reference, bases: HashMap::new(), fallback_bases, reference_content: None, index, decks };
                let mut out = Vec::new();
                loop {
                    let next = queue.lock().map_err(|_| "the case queue was poisoned".to_owned())?.pop_front();
                    let Some((position, (name, path, mut wanted))) = next else { break };
                    let started = std::time::Instant::now();
                    let text = std::fs::read_to_string(&path).map_err(|error| format!("{name}: {error}"))?;
                    let parsed = serde_json::from_str(&text).map_err(|error| format!("{name}: {error}"))?;
                    let case = matrix_templates::expand(parsed, &name).map_err(|error| format!("{name}: {error}"))?;
                    let results = run_file(&mut shared, &name, &case, wanted.as_mut());
                    out.push((position, results, wanted.map_or(0, |names| names.len())));
                    let mut log = progress.lock().map_err(|_| "the progress file lock was poisoned".to_owned())?;
                    std::io::Write::write_all(&mut *log, format!("{name}\t{}
", started.elapsed().as_millis()).as_bytes()).map_err(|error| format!("progress file: {error}"))?;
                }
                Ok(out)
            })?;
            workers.push(worker);
        }
        for worker in workers {
            done.extend(worker.join().map_err(|_| "a case worker thread panicked")??);
        }
        Ok(())
    })?;
    done.sort_by_key(|(position, _, _)| *position);

    let mut report = Vec::new();
    let mut totals: BTreeMap<&str, u64> = BTreeMap::new();
    let mut failures = Vec::new();
    let mut missing = 0;
    for (_, results, unfound) in done {
        missing += unfound;
        for (outcome, failure, entry) in results {
            *totals.entry(outcome).or_default() += 1;
            failures.extend(failure);
            report.push(entry);
        }
    }
    let out = json!({"totals": totals, "tests": report});
    if targets.is_some() && missing > 0 {
        return Err(format!("{missing} matrix targets were not found").into());
    }
    let report_name = match (targets.is_some(), only.is_some() || resume, matrix_only) {
        (true, _, _) => "rust-cases-matrix-selected.json",
        (false, true, _) => "rust-cases-only.json",
        (false, false, true) => "rust-cases-matrix.json",
        (false, false, false) => "rust-cases.json",
    };
    std::fs::write(output_directory.join(report_name), serde_json::to_string_pretty(&out)?)?;
    #[cfg(feature = "repeat-probe")]
    if let Some(path) = std::env::var_os("B5_REPEAT_PROBE_OUT") {
        b5_kernel::engine::repeat_probe::write_report(Path::new(&path))?;
    }
    if failures.is_empty() {
        Ok(())
    } else {
        Err(format!("{} case tests failed on the structural engine:\n{}", failures.len(), failures.join("\n")).into())
    }
}

#[test]
fn file_selection_takes_lists_and_resumes() {
    let files = ["c-three.json", "a-one.json", "b-two.json"].map(|name| (name.to_owned(), PathBuf::from(name))).to_vec();
    let names = |selected: Vec<(String, PathBuf)>| selected.into_iter().map(|(name, _)| name).collect::<Vec<_>>();
    let none = HashSet::new();
    assert_eq!(names(select_files(files.clone(), None, &none)), ["a-one.json", "b-two.json", "c-three.json"]);
    assert_eq!(names(select_files(files.clone(), Some("one, three"), &none)), ["a-one.json", "c-three.json"]);
    let finished = HashSet::from(["a-one.json".to_owned()]);
    assert_eq!(names(select_files(files, None, &finished)), ["b-two.json", "c-three.json"]);
}

#[test]
fn filters_match_alternatives_and_array_elements() {
    assert!(filter_matches(&json!({"zone": "support", "cost": 2}), "zone=hand||zone=support&cost>1"));
    assert!(!filter_matches(&json!({"zone": "support", "cost": 1}), "zone=hand||zone=support&cost>1"));
    assert!(filter_matches(&json!(2), "@>1||@<0"));
    assert!(filter_matches(&json!({"id": "test"}), "@"));
    assert!(!filter_matches(&json!(false), "@"));
}

/// Runs on a larger stack: the debug build's planner needs more than a test thread's default.
fn planner_choice(input: AgentInput, boards: Option<Value>) -> Fallible<(String, Value)> {
    planner_choice_with(input, boards, PlayerSettings::default())
}

fn planner_choice_with(input: AgentInput, boards: Option<Value>, settings: PlayerSettings) -> Fallible<(String, Value)> {
    planner_decision(input, boards, settings).map(|(path, chosen, _)| (path, chosen))
}

/// The path, the chosen options and the plan that is left.
fn planner_decision(input: AgentInput, boards: Option<Value>, settings: PlayerSettings) -> Fallible<(String, Value, Value)> {
    let worker = std::thread::Builder::new().stack_size(256 * 1024 * 1024).spawn(move || {
        let run = || -> Fallible<(String, Value, Value)> {
            let catalog: Map<String, Value> =
                serde_json::from_str(&std::fs::read_to_string(cases_dir().join("generated/catalog.json"))?)?;
            let content = Arc::new(Content::from_catalog(&catalog)?);
            let mut computer = TurnPlanningAgent::new(HeuristicAgent::with_settings(content.clone(), settings));
            let read = |key: &str| boards.as_ref().and_then(|b| b.get(key)).cloned().map(MatchState::from_value).transpose();
            let (state, baseline) = (read("state")?, read("baseline")?);
            let (input, start) = match &state {
                Some(state) => {
                    let engine = Engine::new(state.clone(), content);
                    let seat = engine.state.pending.as_ref().map(|p| p.chooser_seat.clone()).ok_or_else(|| "no decision".to_owned())?;
                    let view = engine.project(&seat)?;
                    let start = baseline.as_ref().map(|baseline| engine.seat_start(&seat, &view, baseline)).transpose()?;
                    (AgentInput::new(view), start)
                }
                None => (input, None),
            };
            let decided = computer
                .decide(&planner::PlanRequest {
                    input: &input,
                    start: start.as_ref(),
                    max_steps: 192.0,
                    deadline_ms: 1000.0,
                    untimed: true,
                })
                .map_err(|error| format!("{error:?}"))?;
            Ok((decided.path.to_owned(), decided.command.pointer("/args/optionIds").cloned().unwrap_or_default(), serde_json::to_value(computer.plan())?))
        };
        run().map_err(|error| error.to_string())
    })?;
    match worker.join() {
        Ok(result) => result.map_err(Into::into),
        Err(_) => Err("the planner thread panicked".into()),
    }
}

#[test]
fn the_planner_plays_a_card_its_search_passed_over() -> Fallible<()> {
    // Minbari Fleets' first action: "Pass" or "Play Contact with Vorlons".
    let boards: Value = serde_json::from_str(include_str!("support/planner-pass-board.json"))?;
    let (path, chosen) = planner_choice(AgentInput::new(json!({})), Some(boards))?;
    assert_eq!((path.as_str(), chosen), ("over-pass", json!(["play:inst-131"])));
    Ok(())
}

#[test]
fn any_faction_takes_the_influence_from_aggressive_action() -> Fallible<()> {
    // Aggressive Action (owner:47): its winner may gain 1 influence. The ambassador is not Clark.
    let view = json!({
        "recipient": "seat-1", "stateVersion": 1,
        "factions": [{"seatId": "seat-1", "ambassadorViewRef": "v1"}],
        "cards": [{"viewRef": "v1", "definitionId": "owner:332"}],
        "pending": {"decisionId": "d1", "chooserSeat": "seat-1", "decision": {
            "decisionId": "d1", "chooserSeat": "seat-1", "kind": "list", "min": 1, "max": 1,
            "sourceCard": {"definitionId": "owner:47"},
            "options": [{"id": "decline", "label": "Decline"}, {"id": "gain", "label": "Gain 1 influence"}, {"id": "lose", "label": "Target loses 1 influence"}],
        }},
    });
    let (path, chosen) = planner_choice(AgentInput::new(view), None)?;
    assert_eq!((path.as_str(), chosen), ("conflict-reward", json!(["gain"])));
    Ok(())
}

#[test]
fn the_planner_declares_conflicts_with_several_sides_and_chaos() -> Fallible<()> {
    // Real declaration choices. Every copy of the held conflict becomes the one under test.
    let boards: Value = serde_json::from_str(include_str!("support/planner-conflict-boards.json"))?;
    let board = |key: &str| boards.get(key).map(Value::to_string).ok_or_else(|| format!("no board {key}"));
    let (sides, chaos) = (board("sides")?, board("chaos")?);
    const SIDES: [&str; 3] = ["\"owner:1131\"", "\"owner:1312\"", "\"owner:1358\""];
    for (text, wanted) in SIDES.iter().map(|id| (&sides, *id)).chain([(&chaos, "\"owner:1702\"")]) {
        let text = if text == &sides { SIDES.iter().fold(text.clone(), |text, from| text.replace(from, wanted)) } else { text.clone() };
        let played: Value = serde_json::from_str(&text)?;
        let (path, chosen) = planner_choice(AgentInput::new(json!({})), Some(played.clone()))?;
        let card = chosen.pointer("/0").and_then(Value::as_str).and_then(|id| id.strip_prefix("declare:")).unwrap_or_default();
        let definition = played.pointer(&format!("/state/instances/{card}/definitionId")).map(Value::to_string);
        assert_eq!((path.as_str(), definition.as_deref()), ("plan", Some(wanted)), "{wanted}: {chosen}");
    }
    Ok(())
}

#[test]
fn the_planner_aims_a_conflict_without_a_target_rule_by_its_outcome() -> Fallible<()> {
    // Extermination (owner:484) neutralizes "a character", ours too. Whichever seat's cards are offered first,
    // the target is the rival's ambassador, its most valuable character, and never one of ours.
    // Slow Poison (owner:1368) harms its target after the turn, which the search cannot price: also the rival's.
    // Fate Calls (owner:500) gives Destiny Marks to a character of ours.
    let boards: Value = serde_json::from_str(include_str!("support/planner-conflict-boards.json"))?;
    let sides = boards.get("sides").ok_or("no board")?.to_string();
    for (card, ours) in [("\"owner:484\"", false), ("\"owner:1368\"", false), ("\"owner:500\"", true)] {
        let text = ["\"owner:1131\"", "\"owner:1312\"", "\"owner:1358\""].iter().fold(sides.clone(), |text, from| text.replace(from, card));
        for first in ["seat-1", "seat-2"] {
            let mut played: Value = serde_json::from_str(&text)?;
            for side in ["/state/instances", "/baseline/instances"] {
                let cards = played.pointer_mut(side).and_then(Value::as_object_mut).ok_or(side)?;
                let (front, back): (Vec<_>, Vec<_>) = std::mem::take(cards).into_iter().partition(|(_, c)| c.get("controllerSeat") == Some(&json!(first)));
                cards.extend(front.into_iter().chain(back));
            }
            let (path, chosen, plan) = planner_decision(AgentInput::new(json!({})), Some(played.clone()), PlayerSettings::default())?;
            assert_eq!(path, "plan", "{card}, {first} first: {chosen}");
            let step = plan.pointer("/steps/0").ok_or("no target step")?;
            assert_eq!(step.get("kind"), Some(&json!("character-conflict-target")), "{card}, {first} first");
            let target = step.pointer("/optionIds/0").and_then(Value::as_str).and_then(|id| id.strip_prefix("char-target:")).ok_or("no target")?;
            let seat = played.pointer(&format!("/state/instances/{target}/controllerSeat")).ok_or("no such card")?;
            assert_eq!(seat, if ours { "seat-2" } else { "seat-1" }, "{card}, {first} first: {target}");
            if !ours {
                assert_eq!(target, "inst-13", "{card}, {first} first");
            }
        }
    }
    Ok(())
}

#[test]
fn the_planner_saves_influence_conflicts_while_it_can_still_build() -> Fallible<()> {
    // Turn 1, influence rating 4: R1 "Rotate to Build Influence" still raises the rating each turn up to 10.
    // Euphrates Treaty (owner:462) and Aggressive Action (owner:47) only give influence, so the card is kept.
    let boards: Value = serde_json::from_str(include_str!("support/planner-opening-boards.json"))?;
    for (key, held) in [("euphrates", "owner:462"), ("aggressive", "owner:47")] {
        let board = boards.get(key).cloned().ok_or_else(|| format!("no board {key}"))?;
        let in_hand = board.pointer("/state/instances").and_then(Value::as_object).is_some_and(|cards| {
            cards.values().any(|card| card.get("definitionId") == Some(&json!(held)) && card.get("zone") == Some(&json!("hand")))
        });
        assert!(in_hand, "{key}: {held} is not in a hand");
        assert_eq!(planner_choice(AgentInput::new(json!({})), Some(board))?.1, json!(["decline"]), "{key}");
    }
    Ok(())
}

#[test]
fn a_settings_file_changes_what_the_player_does() -> Fallible<()> {
    // A won conflict counted as a heavy loss: the search declines what the released player declares.
    let boards: Value = serde_json::from_str(include_str!("support/planner-conflict-boards.json"))?;
    let board = boards.get("sides").cloned().ok_or("no board")?;
    let settings = PlayerSettings::parse(r#"{"plan": {"conflictWon": -1000}}"#)?;
    let (_, released) = planner_choice(AgentInput::new(json!({})), Some(board.clone()))?;
    let (_, changed) = planner_choice_with(AgentInput::new(json!({})), Some(board), settings)?;
    assert!(released.pointer("/0").and_then(Value::as_str).is_some_and(|id| id.starts_with("declare:")), "{released}");
    assert_eq!(changed, json!(["decline"]));
    Ok(())
}

#[test]
fn a_seat_that_was_just_attacked_denies_the_attacker_its_conflict() -> Fallible<()> {
    // Without the general denial, Ghost Ship changes no influence and our character stays ready.
    // With relations on, being its target is a grudge, and our 3 Intrigue is enough to stop its 2 support.
    let view = |target: &str| ghost_ship_view(target, 3);
    let grudges = |relations: bool| PlayerSettings::parse(&format!(r#"{{"ranking": {{"denyAny": 0}}, "relations": {{"enabled": {relations}}}}}"#));
    assert_eq!(planner_choice_with(AgentInput::new(view("Two")), None, grudges(false)?)?.1, json!(["pass"]), "no grudge");
    assert_eq!(planner_choice_with(AgentInput::new(view("Two")), None, grudges(true)?)?.1, json!(["oppose:a:c1"]), "attacked");
    assert_eq!(planner_choice_with(AgentInput::new(view("Three")), None, grudges(true)?)?.1, json!(["pass"]), "aimed at someone else");
    Ok(())
}

#[test]
fn the_released_player_denies_a_rival_conflict_it_can_stop() -> Fallible<()> {
    // A rival's conflict that fails gives it nothing; 3 Intrigue beats its 2 support, 1 does not.
    assert_eq!(planner_choice(AgentInput::new(ghost_ship_view("Three", 3)), None)?.1, json!(["oppose:a:c1"]), "can stop it");
    assert_eq!(planner_choice(AgentInput::new(ghost_ship_view("Three", 1)), None)?.1, json!(["pass"]), "cannot stop it");
    Ok(())
}

#[test]
fn the_released_player_lets_a_conflict_that_serves_everyone_pass() -> Fallible<()> {
    // Shining Beacon in Space (owner:1354): Babylon 5 and the Vorlons gain 1 influence each, the initiator a Vorlon Mark.
    let choice = |card: &str, target: &str, support: u32, babylon: u32, vorlon: u32, deck: &str| -> Fallible<Value> {
        let mut view = ghost_ship_view(target, 30);
        *view.pointer_mut("/cards/0/definitionId").ok_or("the conflict card")? = json!(card);
        *view.pointer_mut("/conflicts/0/currentStrength/support").ok_or("its support")? = json!(support);
        let fields = view.as_object_mut().ok_or("a view")?;
        fields.insert("globals".into(), json!({"babylon5Influence": babylon, "vorlonInfluence": vorlon, "shadowInfluence": 4}));
        fields.insert("ownDeckList".into(), json!({"cards": [{"definitionId": deck, "count": 1}]}));
        Ok(planner_choice(AgentInput::new(view), None)?.1)
    };
    let (beacon, pact, parliament) = ("owner:1354", "owner:1008", "owner:1068");
    let (plain, all_fronts) = ("owner:332", "owner:1036");
    let oppose = json!(["oppose:a:c1"]);
    assert_eq!(choice(beacon, "", 5, 4, 4, plain)?, json!(["pass"]), "Babylon 5's influence serves us too");
    assert_eq!(choice(beacon, "", 5, 4, 4, all_fronts)?, oppose, "our On All Fronts needs Shadow Marks");
    assert_eq!(choice(beacon, "", 5, 19, 4, plain)?, oppose, "at 20 the leader in Power wins");
    assert_eq!(choice(beacon, "", 5, 4, 19, plain)?, oppose, "at 20 the Shadow War starts");
    assert_eq!(choice(pact, "One and Three", 5, 4, 4, plain)?, json!(["pass"]), "a pact between others");
    assert_eq!(choice(pact, "One and Two", 5, 4, 4, plain)?, oppose, "a pact that binds us");
    assert_eq!(choice(parliament, "", 5, 4, 4, plain)?, json!(["pass"]), "too weak to stop attacks");
    assert_eq!(choice(parliament, "", 10, 4, 4, plain)?, oppose, "stops our attacks for a turn");
    assert_eq!(choice("owner:1586", "", 5, 4, 4, plain)?, oppose, "Undermine Trust lowers Babylon 5's influence");
    Ok(())
}

fn ghost_ship_view(target: &str, strength: u32) -> Value {
    {
        json!({
            "recipient": "seat-2", "stateVersion": 1, "turn": 5, "phase": "Action", "manifest": {"rulesetId": "published-original-v1", "victoryPower": 20},
            "factions": [{"seatId": "seat-1", "displayName": "One", "influenceRating": 10, "power": 10}, {"seatId": "seat-2", "displayName": "Two", "influenceRating": 10, "power": 10}],
            "cards": [
                {"viewRef": "ghost", "definitionId": "owner:588", "primaryType": "conflict", "controllerSeat": "seat-1", "zone": "support"},
                {"viewRef": "a", "definitionId": "owner:332", "primaryType": "character", "controllerSeat": "seat-2", "zone": "support"},
            ],
            "conflicts": [{"id": "c1", "initiatorSeat": "seat-1", "status": "initiated", "type": "intrigue", "cardViewRef": "ghost",
                "currentStrength": {"basis": "current-phase", "support": 2, "opposition": 0, "requiredMargin": 1}, "briefing": {"targetLabel": target, "participants": []}}],
            "pending": {"decisionId": "d1", "chooserSeat": "seat-2", "decision": {
                "decisionId": "d1", "chooserSeat": "seat-2", "kind": "action", "min": 1, "max": 1,
                "options": [{"id": "pass", "label": "Pass"}, {"id": "oppose:a:c1", "label": "A", "participationStrength": strength}],
            }},
        })
    }
}

#[test]
fn euphrates_treaty_targets_the_race_it_should_reward() -> Fallible<()> {
    // owner:462: "If successful, the target race gains +1 influence"; the Centauri option is listed first.
    let view = |me: &str, my_race: &str| json!({
        "recipient": me, "stateVersion": 1, "manifest": {"rulesetId": "published-original-v1"}, "cards": [],
        "factions": [
            {"seatId": "seat-1", "race": "Centauri", "factionId": "Centauri", "power": 12},
            {"seatId": "seat-2", "race": my_race, "factionId": my_race, "power": 4},
            {"seatId": "seat-3", "race": "Narn", "factionId": "Narn", "power": 2},
        ],
        "pending": {"decisionId": "d1", "chooserSeat": me, "decision": {
            "decisionId": "d1", "chooserSeat": me, "kind": "list", "min": 1, "max": 1,
            "sourceCard": {"definitionId": "owner:462"},
            "options": [{"id": "[\"Centauri\"]", "label": "Centauri"}, {"id": "[\"Narn\"]", "label": "Narn"}],
        }},
    });
    assert_eq!(planner_choice(AgentInput::new(view("seat-1", "Human")), None)?.1, json!(["[\"Centauri\"]"]), "own race, though ahead");
    assert_eq!(planner_choice(AgentInput::new(view("seat-2", "Human")), None)?.1, json!(["[\"Narn\"]"]), "race furthest behind");
    Ok(())
}

#[test]
fn the_planner_opposes_a_rival_conflict_aimed_at_it() -> Fallible<()> {
    // Race against race, first action round: seat-3's Aggressive Action targets seat-1, 4 to 0.
    // Londo (Intrigue 4) opposing ties it, and a tie fails (R1, Resolve Current Conflict).
    let boards: Value = serde_json::from_str(include_str!("support/planner-defense-board.json"))?;
    let (_, defended) = planner_choice(AgentInput::new(json!({})), Some(boards.clone()))?;
    let (_, unguarded) = planner_choice_with(AgentInput::new(json!({})), Some(boards), PlayerSettings::parse(r#"{"ranking": {"defend": 0}}"#)?)?;
    assert_eq!(defended, json!(["oppose:inst-645:conflict-709"]));
    assert_eq!(unguarded, json!(["build"]));
    Ok(())
}

#[test]
fn the_planner_supports_its_own_side() -> Fallible<()> {
    // The other seat is listed first.
    let view = json!({
        "recipient": "seat-2", "stateVersion": 1, "manifest": {"rulesetId": "published-original-v1"}, "factions": [{"seatId": "seat-2"}], "cards": [],
        "conflicts": [{"id": "c1", "initiatorSeat": "seat-2"}],
        "pending": {"decisionId": "d1", "chooserSeat": "seat-2", "decision": {
            "decisionId": "d1", "chooserSeat": "seat-2", "kind": "list", "min": 1, "max": 1,
            "options": [{"id": "seat-1", "conflictId": "c1", "label": "Support one"}, {"id": "seat-2", "conflictId": "c1", "label": "Support two"}],
        }},
    });
    assert_eq!(planner_choice(AgentInput::new(view), None)?.1, json!(["seat-2"]));
    Ok(())
}

#[test]
fn a_rival_supports_its_own_side_when_that_changes_the_result() -> Fallible<()> {
    // Prey on the Weak: the most support gains 1, the least loses 1. Show the Colors: the single most gains 2.
    // Seeds of Anarchy: all but the single most lose 2. Each is matched or beaten only within reach.
    let choose = |definition: &str, sides: Value, strengths: [i64; 2]| -> Fallible<Value> {
        let view = json!({
            "recipient": "seat-2", "stateVersion": 1, "phase": "Action", "manifest": {"rulesetId": "published-original-v1", "victoryPower": 20},
            "factions": [{"seatId": "seat-1", "influenceRating": 10, "power": 10}, {"seatId": "seat-2", "influenceRating": 10, "power": 10}],
            "cards": [
                {"viewRef": "war", "definitionId": definition, "primaryType": "conflict", "controllerSeat": "seat-1", "zone": "support"},
                {"viewRef": "a", "definitionId": "owner:332", "primaryType": "character", "controllerSeat": "seat-2", "zone": "support"},
                {"viewRef": "b", "definitionId": "owner:332", "primaryType": "character", "controllerSeat": "seat-2", "zone": "support"},
            ],
            "conflicts": [{"id": "c1", "initiatorSeat": "seat-1", "status": "initiated", "type": "intrigue", "cardViewRef": "war",
                "briefing": {"standing": {"concealed": false, "sides": sides}}}],
            "pending": {"decisionId": "d1", "chooserSeat": "seat-2", "decision": {
                "decisionId": "d1", "chooserSeat": "seat-2", "kind": "action", "min": 1, "max": 1,
                "options": [
                    {"id": "pass", "label": "Pass"},
                    {"id": "support:a:c1", "label": "A", "participationStrength": strengths[0]},
                    {"id": "support:b:c1", "label": "B", "participationStrength": strengths[1]},
                ],
            }},
        });
        Ok(planner_choice(AgentInput::new(view), None)?.1)
    };
    for definition in ["owner:1131", "owner:1312", "owner:1358"] {
        // Beating 5 takes the 6, not the 3.
        assert_eq!(choose(definition, json!({"seat-1": 5}), [3, 6])?, json!(["support:b:c1"]), "{definition}: beat");
        // Two 3s beat 5 together.
        assert_ne!(choose(definition, json!({"seat-1": 5}), [3, 3])?, json!(["pass"]), "{definition}: together");
        // A tie already changes every one of these results.
        assert_ne!(choose(definition, json!({"seat-1": 5}), [2, 3])?, json!(["pass"]), "{definition}: tie");
        assert_eq!(choose(definition, json!({"seat-1": 5}), [1, 3])?, json!(["pass"]), "{definition}: out of reach");
        assert_eq!(choose(definition, json!({"seat-1": 5, "seat-2": 6}), [3, 6])?, json!(["pass"]), "{definition}: already ahead");
        assert_eq!(choose(definition, json!({}), [3, 6])?, json!(["pass"]), "{definition}: no rival support yet");
    }
    Ok(())
}
