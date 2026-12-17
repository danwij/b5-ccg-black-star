//! Resident matches (completion plan phase 5, item 1), shared by the Node add-on and the
//! `engine-service` process: matches stay open in a process-wide handle table, share one typed
//! catalog, and can run off the caller's thread. Each match has its own lock, and a panic poisons
//! only that match.

use crate::{
    agent::{AgentInput, heuristic::HeuristicAgent},
    planner::PlanRequest,
    planner_agent::TurnPlanningAgent,
};
use b5_kernel::engine::{Engine, NativeOffers, content::Content, error::EngineError};
use b5_kernel::model::{MatchCommand, MatchState};
use serde::Deserialize;
use serde_json::{Map, Value, json, value::RawValue};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};

struct Match {
    content: Arc<Content>,
    /// `None` after a panic: the state may be half changed, so the caller reopens from its save.
    live: Option<(MatchState, NativeOffers)>,
    /// Each computer seat's planner, which keeps its turn plan between decisions.
    planners: HashMap<String, TurnPlanningAgent>,
    /// The seat views last sent as changes, as compact JSON: the next command's views are compared
    /// with these rather than projected twice. Text, as a parsed tree would take several times the memory.
    sent_views: Option<String>,
}

static CATALOGS: LazyLock<Mutex<HashMap<String, Arc<Content>>>> = LazyLock::new(Mutex::default);
static MATCHES: LazyLock<Mutex<HashMap<u32, Arc<Mutex<Match>>>>> = LazyLock::new(Mutex::default);
static NEXT: AtomicU32 = AtomicU32::new(1);

/// The tables are only ever read or replaced whole under their locks, so a poisoned lock is usable.
fn table<T>(lock: &Mutex<T>) -> MutexGuard<'_, T> {
    lock.lock().unwrap_or_else(PoisonError::into_inner)
}

fn find(handle: u32) -> Result<Arc<Mutex<Match>>, String> {
    table(&MATCHES)
        .get(&handle)
        .cloned()
        .ok_or_else(|| "unknown resident match handle".to_owned())
}

fn failed(error: &dyn std::fmt::Display) -> Value {
    json!({"ok": false, "error": error.to_string()})
}

/// Store the process's card catalog under a content key; a later call with the key reuses it.
pub fn register_catalog(key: String, catalog: Option<&str>) -> Result<bool, String> {
    let mut catalogs = table(&CATALOGS);
    if catalogs.contains_key(&key) {
        return Ok(true);
    }
    let Some(catalog) = catalog else {
        return Ok(false);
    };
    let catalog: Map<String, Value> = serde_json::from_str(catalog).map_err(|error| error.to_string())?;
    let content = Content::from_catalog(&catalog).map_err(|error| error.to_string())?;
    catalogs.insert(key, Arc::new(content));
    Ok(true)
}

pub fn open(catalog: &str, snapshot: &str) -> Result<u32, String> {
    let content = table(&CATALOGS)
        .get(catalog)
        .cloned()
        .ok_or_else(|| "unknown resident catalog".to_owned())?;
    let state = MatchState::from_json(snapshot).map_err(|error| error.to_string())?;
    let handle = NEXT.fetch_add(1, Ordering::Relaxed);
    let entry = Match { content, live: Some((state, NativeOffers::default())), planners: HashMap::new(), sent_views: None };
    table(&MATCHES).insert(handle, Arc::new(Mutex::new(entry)));
    Ok(handle)
}

pub fn close(handle: u32) -> bool {
    table(&MATCHES).remove(&handle).is_some()
}

/// Run `work` on the match's state. A panic leaves the match poisoned and answers `poisoned`.
fn guarded(
    handle: u32,
    work: impl FnOnce(&Arc<Content>, &mut (MatchState, NativeOffers), &mut Option<String>) -> Value,
) -> Value {
    let entry = match find(handle) {
        Ok(entry) => entry,
        Err(error) => return failed(&error),
    };
    let poisoned = || json!({"ok": false, "poisoned": true, "error": "the resident match failed"});
    let Ok(mut held) = entry.lock() else {
        return poisoned();
    };
    let content = held.content.clone();
    // Taken out for the call: a panic drops it, and the match stays empty.
    let Some(mut live) = held.live.take() else {
        return poisoned();
    };
    let sent_views = &mut held.sent_views;
    let ran = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
        let answer = work(&content, &mut live, sent_views);
        (live, answer)
    }));
    match ran {
        Ok((live, answer)) => {
            held.live = Some(live);
            answer
        }
        Err(_) => poisoned(),
    }
}

/// The engine's state as the caller saves it, and each seat's authorized view of it.
fn state_and_views(engine: &Engine) -> Result<(Value, Value), String> {
    let state = engine.state.to_value().map_err(|error| error.to_string())?;
    // A view the port cannot build yet is left out; the caller projects it itself.
    let views: Map<String, Value> = engine
        .state
        .factions
        .iter()
        .filter_map(|seat| Some((seat.seat_id.clone(), engine.project_with(&seat.seat_id, &state).ok()?)))
        .collect();
    Ok((state, Value::Object(views)))
}

/// The open match's state and views, so a caller that keeps a copy starts from Rust's own form.
/// Later `patched` commands answer with changes to these.
pub fn snapshot(handle: u32) -> Value {
    guarded(handle, |content, (state, offers), sent_views| {
        let mut engine = Engine::new(state.clone(), content.clone());
        engine.offers = offers.clone();
        match state_and_views(&engine) {
            Ok((state, views)) => {
                *sent_views = Some(views.to_string());
                json!({"ok": true, "state": state, "views": views})
            }
            Err(error) => failed(&error),
        }
    })
}

/// One command: the result, the state it leaves (for the caller's save) and each seat's view.
/// With `patched`, state and views come as changes to the ones before the command (see `diff`),
/// for a caller that keeps the previous ones (from `snapshot` and the earlier changes).
pub fn apply(handle: u32, actor: &str, command: &str, patched: bool) -> Value {
    guarded(handle, |content, (state, offers), sent_views| {
        let command = match MatchCommand::from_json(command) {
            Ok(command) => command,
            Err(error) => return failed(&error),
        };
        let mut engine = Engine::new(state.clone(), content.clone());
        engine.offers = offers.clone();
        // The state is serialized again rather than kept: that is cheap, and an open match holds no
        // second copy. The views are kept, since projecting every seat again is not cheap.
        let before = if patched {
            let views = match sent_views.as_deref() {
                Some(text) => serde_json::from_str(text).map_err(|error| error.to_string()),
                None => state_and_views(&engine).map(|(_, views)| views),
            };
            match (engine.state.to_value(), views) {
                (Ok(state), Ok(views)) => Some((state, views)),
                (Err(error), _) => return failed(&error),
                (_, Err(error)) => return failed(&error),
            }
        } else {
            None
        };
        match engine.apply(actor, &command) {
            Ok(result) => {
                // One serialized state serves the reply and every view.
                let (result, (next, views)) = match (result.to_value(), state_and_views(&engine)) {
                    (Ok(result), Ok(after)) => (result, after),
                    (Err(error), _) => return failed(&error),
                    (_, Err(error)) => return failed(&error),
                };
                // Moved in by hand: `json!` would copy each value again.
                let answer = match before {
                    Some((old_state, old_views)) => {
                        *sent_views = Some(views.to_string());
                        [
                            ("ok", Value::Bool(true)),
                            ("result", result),
                            ("state", diff(&old_state, &next).unwrap_or(Value::Null)),
                            ("views", diff(&old_views, &views).unwrap_or(Value::Null)),
                        ]
                    }
                    None => [
                        ("ok", Value::Bool(true)),
                        ("result", result),
                        ("state", next),
                        ("views", views),
                    ],
                };
                *state = *engine.state;
                *offers = engine.offers;
                Value::Object(answer.into_iter().map(|(key, value)| (key.to_owned(), value)).collect())
            }
            Err(error @ EngineError::Unsupported(_)) => {
                json!({"ok": false, "unsupported": true, "error": error.to_string()})
            }
            Err(error) => failed(&error),
        }
    })
}

/// The change from `old` to `new`, or `None` when they are equal: `{"=": value}` replaces,
/// `{"o": {key: change}, "d": [removed keys]}` changes an object's keys, and
/// `{"a": {index: change}, "n": length}` changes an array's items and length.
pub fn diff(old: &Value, new: &Value) -> Option<Value> {
    match (old, new) {
        (Value::Object(old), Value::Object(new)) => {
            let changed: Map<String, Value> = new
                .iter()
                .filter_map(|(key, value)| {
                    let change = match old.get(key) {
                        Some(before) => diff(before, value)?,
                        None => json!({"=": value}),
                    };
                    Some((key.clone(), change))
                })
                .collect();
            let removed: Vec<&String> = old.keys().filter(|key| !new.contains_key(*key)).collect();
            (!changed.is_empty() || !removed.is_empty()).then(|| json!({"o": changed, "d": removed}))
        }
        (Value::Array(old), Value::Array(new)) => {
            let changed: Map<String, Value> = new
                .iter()
                .enumerate()
                .filter_map(|(index, value)| {
                    let change = match old.get(index) {
                        Some(before) => diff(before, value)?,
                        None => json!({"=": value}),
                    };
                    Some((index.to_string(), change))
                })
                .collect();
            (!changed.is_empty() || old.len() != new.len()).then(|| json!({"a": changed, "n": new.len()}))
        }
        _ => (old != new).then(|| json!({"=": new})),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DecisionRequest {
    /// A fresh state of this match's factions: match setup stays in TypeScript.
    baseline: Box<RawValue>,
    max_steps: f64,
    deadline_ms: f64,
    #[serde(default)]
    untimed: bool,
}

/// One computer decision: the seat's observation is built here, searched in memory and answered
/// with one command. The match state is not changed.
pub fn decide(handle: u32, seat: &str, request: &str) -> Value {
    let request: DecisionRequest = match serde_json::from_str(request) {
        Ok(request) => request,
        Err(error) => return failed(&error),
    };
    let baseline = match MatchState::from_json(request.baseline.get()) {
        Ok(baseline) => baseline,
        Err(error) => return failed(&error),
    };
    let entry = match find(handle) {
        Ok(entry) => entry,
        Err(error) => return failed(&error),
    };
    let Ok(mut held) = entry.lock() else {
        return failed(&"the resident match failed");
    };
    let held = &mut *held;
    let Some((state, offers)) = held.live.as_ref() else {
        return failed(&"the resident match failed");
    };
    let content = held.content.clone();
    let planners = &mut held.planners;
    let ran = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let mut engine = Engine::new(state.clone(), content.clone());
        engine.offers = offers.clone();
        let started = std::time::Instant::now();
        let ms = || started.elapsed().as_secs_f64() * 1000.0;
        let observation = match engine.project(seat) {
            Ok(view) => view,
            Err(error) => return failed(&error),
        };
        let project_ms = ms();
        let packet = match engine.capture_public_state_from(seat, &observation) {
            Ok(packet) => packet,
            Err(error) => return failed(&error),
        };
        let mut input = AgentInput::new(observation);
        input.remembered_events = input.observation.get("log").cloned().unwrap_or_else(|| json!([]));
        let agent = planners
            .entry(seat.to_owned())
            .or_insert_with(|| TurnPlanningAgent::new(HeuristicAgent::new(content.clone())));
        let capture_ms = ms() - project_ms;
        let decided = agent.decide(&PlanRequest {
            input: &input,
            packet: Some(&packet),
            baseline: Some(&baseline),
            max_steps: request.max_steps,
            deadline_ms: request.deadline_ms,
            untimed: request.untimed,
        });
        match decided {
            Ok(decided) => json!({
                "ok": true, "command": decided.command, "path": decided.path,
                "plan": agent.plan(), "diagnostics": agent.diagnostics,
                "outer": {"projectMs": project_ms, "captureMs": capture_ms, "decideMs": ms() - project_ms - capture_ms},
            }),
            Err(error) => failed(&error),
        }
    }));
    ran.unwrap_or_else(|_| {
        // The search works on clones, so the match state is intact; drop the planner.
        planners.remove(seat);
        failed(&"the computer player failed")
    })
}

/// Panic inside a match, for the isolation test.
#[expect(clippy::panic, reason = "the isolation test needs a real panic inside the guarded call")]
pub fn injected_panic(handle: u32) -> Value {
    guarded(handle, |_, _, _| panic!("injected resident panic"))
}

#[cfg(test)]
mod tests {
    use super::diff;
    use serde_json::{Value, json};

    /// The JavaScript client's `applyPatch`, for the round-trip check.
    fn apply(old: &Value, change: &Value) -> Value {
        if let Some(value) = change.get("=") {
            return value.clone();
        }
        if let (Some(Value::Object(changed)), Value::Object(old)) = (change.get("o"), old) {
            let mut next = old.clone();
            for key in change.get("d").and_then(Value::as_array).into_iter().flatten() {
                next.shift_remove(key.as_str().unwrap_or_default());
            }
            for (key, part) in changed {
                let value = apply(old.get(key).unwrap_or(&Value::Null), part);
                next.insert(key.clone(), value);
            }
            return Value::Object(next);
        }
        let (Some(Value::Object(changed)), Value::Array(old)) = (change.get("a"), old) else {
            return Value::Null;
        };
        let length = change.get("n").and_then(Value::as_u64).and_then(|n| usize::try_from(n).ok()).unwrap_or(0);
        let mut next: Vec<Value> = old.iter().take(length).cloned().collect();
        next.resize(length, Value::Null);
        for (index, part) in changed {
            let Ok(index) = index.parse::<usize>() else { continue };
            let value = apply(old.get(index).unwrap_or(&Value::Null), part);
            if let Some(slot) = next.get_mut(index) {
                *slot = value;
            }
        }
        Value::Array(next)
    }

    #[test]
    fn diff_round_trips_and_is_empty_for_equal_values() {
        let old = json!({"a": 1, "gone": true, "list": [1, {"x": 2}, 3], "nested": {"k": [1]}, "same": "s"});
        let new = json!({"a": 2, "list": [1, {"x": 3}], "nested": {"k": [1, 2]}, "same": "s", "added": null});
        let change = diff(&old, &new);
        assert_eq!(change.as_ref().map(|change| apply(&old, change)), Some(new.clone()));
        assert_eq!(diff(&new, &new), None);
        let longer = json!([0, 1, 2, 3]);
        let change = diff(&json!([0]), &longer);
        assert_eq!(change.map(|change| apply(&json!([0]), &change)), Some(longer));
        assert_eq!(diff(&json!(1), &json!("1")), Some(json!({"=": "1"})));
    }
}
