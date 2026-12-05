//! The resident bridge (completion plan phase 5, item 1): matches stay open in a process-wide
//! handle table, share one typed catalog, and can run off the Node main thread. Each match has its
//! own lock, and a panic poisons only that match.

use crate::engine::{Engine, NativeOffers, content::Content, error::EngineError};
use crate::model::{MatchCommand, MatchState};
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};

struct Match {
    content: Arc<Content>,
    /// `None` after a panic: the state may be half changed, so the caller reopens from its save.
    live: Option<(MatchState, NativeOffers)>,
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

/// Store the process's card catalog under a content key; a later call with the key reuses it.
pub(super) fn register_catalog(key: String, catalog: Option<&str>) -> Result<bool, String> {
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

pub(super) fn open(catalog: &str, snapshot: &str) -> Result<u32, String> {
    let content = table(&CATALOGS)
        .get(catalog)
        .cloned()
        .ok_or_else(|| "unknown resident catalog".to_owned())?;
    let state: MatchState = serde_json::from_str(snapshot).map_err(|error| error.to_string())?;
    let handle = NEXT.fetch_add(1, Ordering::Relaxed);
    let entry = Match { content, live: Some((state, NativeOffers::default())) };
    table(&MATCHES).insert(handle, Arc::new(Mutex::new(entry)));
    Ok(handle)
}

pub(super) fn close(handle: u32) -> bool {
    table(&MATCHES).remove(&handle).is_some()
}

/// Run `work` on the match's state. A panic leaves the match poisoned and answers `poisoned`.
fn guarded(handle: u32, work: impl FnOnce(&Arc<Content>, &mut (MatchState, NativeOffers)) -> Value) -> String {
    let entry = match find(handle) {
        Ok(entry) => entry,
        Err(error) => return json!({"ok": false, "error": error}).to_string(),
    };
    let poisoned = || json!({"ok": false, "poisoned": true, "error": "the resident match failed"}).to_string();
    let Ok(mut held) = entry.lock() else {
        return poisoned();
    };
    let content = held.content.clone();
    // Taken out for the call: a panic drops it, and the match stays empty.
    let Some(mut live) = held.live.take() else {
        return poisoned();
    };
    let ran = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
        let answer = work(&content, &mut live);
        (live, answer)
    }));
    match ran {
        Ok((live, answer)) => {
            held.live = Some(live);
            answer.to_string()
        }
        Err(_) => poisoned(),
    }
}

/// One command: the result, the state it leaves (for the caller's save) and each seat's view.
pub(super) fn apply(handle: u32, actor: &str, command: &str) -> String {
    guarded(handle, |content, (state, offers)| {
        let command: MatchCommand = match serde_json::from_str(command) {
            Ok(command) => command,
            Err(error) => return json!({"ok": false, "error": error.to_string()}),
        };
        let mut engine = Engine::new(state.clone(), content.clone());
        engine.offers = offers.clone();
        match engine.apply(actor, &command) {
            Ok(result) => {
                // One serialized state serves the reply and every view.
                let (result, next) = match (serde_json::to_value(&result), serde_json::to_value(&engine.state)) {
                    (Ok(result), Ok(next)) => (result, next),
                    (Err(error), _) | (_, Err(error)) => {
                        return json!({"ok": false, "error": error.to_string()});
                    }
                };
                // A view the port cannot build yet is left out; the caller projects it itself.
                let views: Map<String, Value> = engine
                    .state
                    .factions
                    .iter()
                    .filter_map(|seat| Some((seat.seat_id.clone(), engine.project_with(&seat.seat_id, &next).ok()?)))
                    .collect();
                // Moved in by hand: `json!` would copy each value again.
                let answer = Value::Object(Map::from_iter([
                    ("ok".to_owned(), Value::Bool(true)),
                    ("result".to_owned(), result),
                    ("state".to_owned(), next),
                    ("views".to_owned(), Value::Object(views)),
                ]));
                *state = engine.state;
                *offers = engine.offers;
                answer
            }
            Err(error @ EngineError::Unsupported(_)) => {
                json!({"ok": false, "unsupported": true, "error": error.to_string()})
            }
            Err(error) => json!({"ok": false, "error": error.to_string()}),
        }
    })
}

/// Panic inside a match, for the isolation test.
#[expect(clippy::panic, reason = "the isolation test needs a real panic inside the guarded call")]
pub(super) fn injected_panic(handle: u32) -> String {
    guarded(handle, |_, _| panic!("injected resident panic"))
}
