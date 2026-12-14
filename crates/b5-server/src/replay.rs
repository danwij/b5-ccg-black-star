//! Game recordings: the archive (`tools/import/src/game-recording.ts` `ReplayStore`), the compact
//! frame codec (`packages/protocol/src/compact-replay.ts`), the `/replays` routes (`replay-api.ts`)
//! and the background cleanup job (`replay-maintenance.ts`). The tables match Node's, so either
//! server reads the other's recordings.

use b5_kernel::engine::content::Content;
use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

type Fail = String;

fn object(value: &Value) -> Option<&Map<String, Value>> {
    value.as_object()
}

/// `JSON.stringify(a) === JSON.stringify(b)`: numbers by value, object keys in order.
pub fn js_equal(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(x, y)| js_equal(x, y)),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().zip(y).all(|((kx, vx), (ky, vy))| kx == ky && js_equal(vx, vy)),
        _ => a == b,
    }
}

fn card_defaults() -> Map<String, Value> {
    defaults(json!({"rotated": false, "neutralized": false, "normalDamage": 0, "severeDamage": 0, "hidden": false, "marks": {}, "effectiveTraits": []}))
}
fn view_defaults() -> Map<String, Value> {
    defaults(json!({"version": 0, "activeSeat": null, "initiative": [], "factions": [], "cards": [], "hand": [], "conflicts": [], "states": [], "tensions": [],
        "winners": [], "deckKnowledge": [], "politicalEffects": [], "diplomaticRules": [], "civilWarRaces": []}))
}
fn faction_defaults() -> Map<String, Value> {
    defaults(json!({"appliedInfluence": 0, "temporaryInfluence": 0, "unrest": 0, "crusadePile": 0, "ambassadorViewRef": null, "innerCircle": 0,
        "eliminated": false, "forfeitCause": null, "designations": [], "scheduledInfluence": [], "powerBreakdown": []}))
}
fn global_defaults() -> Map<String, Value> {
    defaults(json!({"babylon5Influence": 0, "shadowInfluence": 0, "vorlonInfluence": 0, "shadowWar": false, "isaExists": false, "isaFounder": null, "isaMembers": []}))
}
fn defaults(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => Map::new(),
    }
}

fn sparse(value: &Map<String, Value>, defaults: &Map<String, Value>) -> Map<String, Value> {
    value.iter().filter(|(key, entry)| !defaults.get(*key).is_some_and(|default| js_equal(entry, default))).map(|(key, entry)| (key.clone(), entry.clone())).collect()
}

/// `difference`: a patch from `before` to `after`, or none when they serialize alike.
fn difference(before: &Value, after: &Value) -> Option<Value> {
    match (before, after) {
        (Value::Object(before), Value::Object(after)) => {
            let removed: Vec<&String> = before.keys().filter(|key| !after.contains_key(*key)).collect();
            let mut fields = Map::new();
            for (key, value) in after {
                let change = match before.get(key) {
                    Some(old) => difference(old, value),
                    None => Some(json!({"value": value})),
                };
                if let Some(change) = change {
                    fields.insert(key.clone(), change);
                }
            }
            let mut patch = Map::new();
            if !fields.is_empty() {
                patch.insert("fields".to_owned(), Value::Object(fields));
            }
            if !removed.is_empty() {
                patch.insert("removed".to_owned(), json!(removed));
            }
            (!patch.is_empty()).then_some(Value::Object(patch))
        }
        (Value::Array(_), Value::Array(_)) if js_equal(before, after) => None,
        (Value::Array(_) | Value::Object(_), _) | (_, Value::Array(_) | Value::Object(_)) => Some(json!({"value": after})),
        _ if js_equal(before, after) => None,
        _ => Some(json!({"value": after})),
    }
}

fn apply_patch(before: &Value, patch: &Value) -> Result<Value, Fail> {
    if let Some(value) = patch.get("value") {
        return Ok(value.clone());
    }
    let Value::Object(before) = before else { return Err("Invalid replay delta base.".to_owned()) };
    let mut result = before.clone();
    for key in patch.get("removed").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
        result.shift_remove(key);
    }
    for (key, change) in patch.get("fields").and_then(Value::as_object).into_iter().flatten() {
        let next = apply_patch(result.get(key).unwrap_or(&Value::Null), change)?;
        result.insert(key.clone(), next);
    }
    Ok(Value::Object(result))
}

/// `compactReplayState`: identity and changing state, never printed card data or prose logs.
pub fn compact_state(frame: &Value) -> Result<Value, Fail> {
    let mut cards = Map::new();
    let mut factions = Map::new();
    fn visit(value: &Value, cards: &mut Map<String, Value>) -> Value {
        match value {
            Value::Array(items) => Value::Array(items.iter().map(|item| visit(item, cards)).collect()),
            Value::Object(fields) => {
                if let (Some(Value::String(view_ref)), Some(Value::String(_))) = (fields.get("viewRef"), fields.get("definitionId")) {
                    let mut state = fields.clone();
                    for printed in ["name", "text", "primaryType", "printedCost", "errata"] {
                        state.shift_remove(printed);
                    }
                    let data = Value::Object(sparse(&state, &card_defaults()));
                    let (mut key, mut variant) = (view_ref.clone(), 0);
                    while cards.get(&key).is_some_and(|known| !js_equal(known, &data)) {
                        variant += 1;
                        key = format!("{view_ref}~{variant}");
                    }
                    cards.insert(key.clone(), data);
                    return json!({"$card": key});
                }
                Value::Object(fields.iter().map(|(key, child)| (key.clone(), visit(child, cards))).collect())
            }
            other => other.clone(),
        }
    }
    let observation = frame.get("observation").and_then(object).ok_or("Recording frame has no observation.")?;
    let mut view: Map<String, Value> = observation.iter().filter(|(key, _)| !["manifest", "log", "legalActions", "pending"].contains(&key.as_str())).map(|(key, value)| (key.clone(), value.clone())).collect();
    if let Some(Value::Array(seats)) = view.get_mut("factions") {
        for seat in seats.iter_mut() {
            let id = seat.get("seatId").cloned().unwrap_or(Value::Null);
            factions.insert(id.as_str().unwrap_or_default().to_owned(), Value::Object(sparse(object(seat).ok_or("Recording faction is not an object.")?, &faction_defaults())));
            *seat = json!({"$seat": id});
        }
    }
    let globals = view.get("globals").and_then(object).map(|globals| sparse(globals, &global_defaults())).ok_or("Recording view has no globals.")?;
    view.insert("globals".to_owned(), Value::Object(globals));
    let view = visit(&Value::Object(sparse(&view, &view_defaults())), &mut cards);
    Ok(json!({"view": view, "cards": cards, "factions": factions}))
}

fn metadata(frame: &Value) -> Map<String, Value> {
    ["sequence", "recordedAt", "actor", "command"].iter().filter_map(|key| frame.get(*key).filter(|value| !value.is_null() || *key == "sequence").map(|value| ((*key).to_owned(), value.clone()))).collect()
}

/// `encodeReplayFrame`: a checkpoint, or the changes since the preceding frame.
pub fn encode_frame(frame: &Value, previous: Option<&Value>) -> Result<(Value, Value), Fail> {
    let state = compact_state(frame)?;
    let mut encoded = metadata(frame);
    match previous {
        None => {
            encoded.insert("state".to_owned(), state.clone());
        }
        Some(previous) => {
            encoded.insert("changes".to_owned(), difference(previous, &state).unwrap_or_else(|| json!({})));
        }
    }
    Ok((Value::Object(encoded), state))
}

/// `decodeReplayFrame`, with the catalog's printed details for each card.
fn decode_frame(frame: &Value, summary: &Value, previous: Option<&Value>, content: &Content) -> Result<(Value, Value), Fail> {
    let state = match (frame.get("state"), previous, frame.get("changes")) {
        (Some(state), _, _) => state.clone(),
        (None, Some(previous), Some(changes)) => apply_patch(previous, changes)?,
        _ => return Err("Recording is missing its replay checkpoint.".to_owned()),
    };
    let cards = state.get("cards").and_then(object).ok_or("Recording is missing its replay checkpoint.")?;
    let factions = state.get("factions");
    let ruleset = summary.pointer("/manifest/rulesetId").and_then(Value::as_str).unwrap_or_default();
    fn visit(value: &Value, cards: &Map<String, Value>, factions: Option<&Value>, ruleset: &str, content: &Content) -> Result<Value, Fail> {
        match value {
            Value::Array(items) => items.iter().map(|item| visit(item, cards, factions, ruleset, content)).collect::<Result<Vec<_>, _>>().map(Value::Array),
            Value::Object(fields) => {
                if let Some(Value::String(seat)) = fields.get("$seat") {
                    let faction = factions.and_then(object).and_then(|all| all.get(seat)).filter(|faction| faction.is_object()).ok_or("Recording is missing a faction reference.")?;
                    return visit(faction, cards, factions, ruleset, content);
                }
                if let Some(Value::String(key)) = fields.get("$card") {
                    let card = cards.get(key).filter(|card| card.is_object()).ok_or("Recording is missing a card reference.")?;
                    let mut full = card_defaults();
                    full.extend(card_details(content, card.get("definitionId").and_then(Value::as_str).unwrap_or_default(), ruleset)?);
                    if let Value::Object(own) = visit(card, cards, factions, ruleset, content)? {
                        full.extend(own);
                    }
                    return Ok(Value::Object(full));
                }
                fields.iter().map(|(key, child)| Ok((key.clone(), visit(child, cards, factions, ruleset, content)?))).collect::<Result<Map<_, _>, Fail>>().map(Value::Object)
            }
            other => Ok(other.clone()),
        }
    }
    let mut view = view_defaults();
    if let Value::Object(visited) = visit(state.get("view").unwrap_or(&Value::Null), cards, factions, ruleset, content)? {
        view.extend(visited);
    }
    if let Some(Value::Array(seats)) = view.get_mut("factions") {
        for seat in seats.iter_mut() {
            let mut full = faction_defaults();
            if let Value::Object(own) = seat.take() {
                full.extend(own);
            }
            *seat = Value::Object(full);
        }
    }
    let mut globals = global_defaults();
    if let Some(Value::Object(own)) = view.get("globals") {
        globals.extend(own.clone());
    }
    view.insert("globals".to_owned(), Value::Object(globals));
    view.insert("manifest".to_owned(), summary.get("manifest").cloned().unwrap_or(Value::Null));
    view.insert("log".to_owned(), json!([]));
    view.insert("legalActions".to_owned(), json!([]));
    view.insert("pending".to_owned(), Value::Null);
    let mut decoded: Map<String, Value> = frame.as_object().into_iter().flatten().filter(|(key, _)| *key != "state" && *key != "changes").map(|(key, value)| (key.clone(), value.clone())).collect();
    decoded.insert("observation".to_owned(), Value::Object(view));
    Ok((Value::Object(decoded), state))
}

/// `replayCardDetails`.
fn card_details(content: &Content, id: &str, ruleset: &str) -> Result<Map<String, Value>, Fail> {
    let definition = content.definition(id).ok_or_else(|| format!("Replay card {id} is unavailable in this catalog."))?;
    let card = serde_json::to_value(definition).map_err(|error| error.to_string())?;
    let mut details = Map::new();
    for key in ["name", "primaryType", "printedCost"] {
        if let Some(value) = card.get(key) {
            details.insert(key.to_owned(), value.clone());
        }
    }
    if let Some(text) = card.pointer("/effectiveTextByRuleset").and_then(|texts| texts.get(ruleset)) {
        details.insert("text".to_owned(), text.clone());
    }
    details.insert("errata".to_owned(), json!(id.starts_with("published.")));
    Ok(details)
}

fn pack(frame: &Value) -> Result<Vec<u8>, Fail> {
    let text = serde_json::to_string(&json!({"format": "b5-compact-frame", "frame": frame})).map_err(|error| error.to_string())?;
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(text.as_bytes()).map_err(|error| error.to_string())?;
    encoder.finish().map_err(|error| error.to_string())
}

fn unpack(bytes: &[u8]) -> Result<Value, Fail> {
    let mut text = String::new();
    GzDecoder::new(bytes).read_to_string(&mut text).map_err(|error| error.to_string())?;
    serde_json::from_str(&text).map_err(|error| error.to_string())
}

fn sql(error: rusqlite::Error) -> Fail {
    error.to_string()
}

struct Inner {
    db: Connection,
    /// The last frame read or written, so consecutive frames decode without the checkpoint.
    previous: Option<(String, i64, Value)>,
}

/// `ReplayStore`.
pub struct ReplayStore {
    inner: Mutex<Inner>,
    content: Arc<Content>,
}

impl ReplayStore {
    pub fn open(path: &Path, content: Arc<Content>) -> Result<Self, Fail> {
        if let Some(folder) = path.parent().filter(|folder| !folder.as_os_str().is_empty()) {
            std::fs::create_dir_all(folder).map_err(|error| error.to_string())?;
        }
        let db = Connection::open(path).map_err(sql)?;
        db.execute_batch(
            "PRAGMA busy_timeout=30000; PRAGMA journal_mode=WAL;
             CREATE TABLE IF NOT EXISTS replay_games (id TEXT PRIMARY KEY, summary TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS replay_frames (game_id TEXT NOT NULL, sequence INTEGER NOT NULL,
               frame BLOB NOT NULL, PRIMARY KEY(game_id, sequence));",
        )
        .map_err(sql)?;
        Ok(Self { inner: Mutex::new(Inner { db, previous: None }), content })
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn list(&self, offset: i64) -> Result<Vec<Value>, Fail> {
        let inner = self.lock();
        let mut statement = inner.db.prepare("SELECT summary FROM replay_games ORDER BY rowid DESC LIMIT ? OFFSET ?").map_err(sql)?;
        let rows = statement.query_map(params![30, offset], |row| row.get::<_, String>(0)).map_err(sql)?;
        rows.map(|row| row.map_err(sql).and_then(|text| serde_json::from_str(&text).map_err(|error| error.to_string()))).collect()
    }

    pub fn ids(&self) -> Result<Vec<String>, Fail> {
        let inner = self.lock();
        let mut statement = inner.db.prepare("SELECT id FROM replay_games ORDER BY rowid").map_err(sql)?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0)).map_err(sql)?;
        rows.map(|row| row.map_err(sql)).collect()
    }

    pub fn summary(&self, id: &str) -> Result<Option<Value>, Fail> {
        summary_in(&self.lock().db, id)
    }

    pub fn frames(&self, id: &str, after: i64, limit: i64) -> Result<Vec<Value>, Fail> {
        frames_in(&mut self.lock(), &self.content, id, after, limit)
    }

    /// `write`: one frame and the game's summary, in one transaction.
    pub fn write(&self, summary: &Value, frame: &Value) -> Result<(), Fail> {
        let mut inner = self.lock();
        let id = summary.get("id").and_then(Value::as_str).unwrap_or_default().to_owned();
        let sequence = frame.get("sequence").and_then(Value::as_i64).unwrap_or_default();
        let mut previous = inner.previous.as_ref().filter(|(known, at, _)| *known == id && *at == sequence - 1).map(|(_, _, state)| state.clone());
        if sequence > 0 && previous.is_none() {
            let prior = frames_in(&mut inner, &self.content, &id, sequence - 2, 1)?;
            let prior = prior.first().filter(|prior| prior.get("sequence").and_then(Value::as_i64) == Some(sequence - 1)).ok_or("Recording is missing the preceding frame.")?;
            previous = Some(compact_state(prior)?);
        }
        let checkpoint = sequence % 128 == 0;
        let (encoded, state) = encode_frame(frame, if checkpoint { None } else { previous.as_ref() })?;
        let compressed = pack(&encoded)?;
        let summary_text = serde_json::to_string(summary).map_err(|error| error.to_string())?;
        let transaction = inner.db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(sql)?;
        transaction.execute("INSERT INTO replay_frames (game_id, sequence, frame) VALUES (?, ?, ?)", params![id, sequence, compressed]).map_err(sql)?;
        transaction.execute("INSERT INTO replay_games VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET summary=excluded.summary", params![id, summary_text]).map_err(sql)?;
        transaction.commit().map_err(sql)?;
        inner.previous = Some((id, sequence, state));
        Ok(())
    }

    /// `compact`: re-encode one finished game atomically.
    pub fn compact(&self, id: &str) -> Result<Value, Fail> {
        let mut inner = self.lock();
        if summary_in(&inner.db, id)?.is_none() {
            return Err("Recording not found.".to_owned());
        }
        inner.db.execute_batch("BEGIN IMMEDIATE").map_err(sql)?;
        let result = compact_in(&mut inner, &self.content, id);
        inner.previous = None;
        match result {
            Ok(value) => {
                inner.db.execute_batch("COMMIT").map_err(sql)?;
                Ok(value)
            }
            Err(error) => {
                let _rollback = inner.db.execute_batch("ROLLBACK");
                Err(error)
            }
        }
    }

    /// `compactOnline`: bounded transactions over the frames that existed when it started.
    pub fn compact_online(&self, id: &str, progress: &mut dyn FnMut(i64, i64, i64), cancelled: &dyn Fn() -> bool) -> Result<(), Fail> {
        let summary = self.summary(id)?.ok_or("Recording not found.")?;
        let boundary = summary.get("lastSequence").and_then(Value::as_i64).unwrap_or(-1) + 1;
        let (mut next, mut previous): (i64, Option<Value>) = (0, None);
        while next < boundary && !cancelled() {
            let mut inner = self.lock();
            let batch = frames_in(&mut inner, &self.content, id, next - 1, (boundary - next).min(4))?;
            if batch.is_empty() {
                return Err("Recording has a gap in its frames.".to_owned());
            }
            let mut state = previous.clone();
            let mut updates = Vec::new();
            for frame in &batch {
                let sequence = frame.get("sequence").and_then(Value::as_i64).unwrap_or(-1);
                if sequence != next {
                    return Err("Recording has a gap in its frames.".to_owned());
                }
                next += 1;
                let (encoded, after) = encode_frame(frame, if sequence % 128 == 0 { None } else { state.as_ref() })?;
                state = Some(after);
                updates.push((sequence, pack(&encoded)?));
            }
            let (mut before_bytes, mut after_bytes) = (0, 0);
            let transaction = inner.db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(sql)?;
            for (sequence, bytes) in &updates {
                let original: Option<i64> = transaction
                    .query_row("SELECT length(frame) FROM replay_frames WHERE game_id=? AND sequence=?", params![id, sequence], |row| row.get(0))
                    .optional()
                    .map_err(sql)?;
                let original = original.ok_or("Recording changed during cleanup.")?;
                before_bytes += original;
                after_bytes += i64::try_from(bytes.len()).unwrap_or(i64::MAX);
                transaction.execute("UPDATE replay_frames SET frame=? WHERE game_id=? AND sequence=?", params![bytes, id, sequence]).map_err(sql)?;
            }
            transaction.commit().map_err(sql)?;
            drop(inner);
            previous = state;
            progress(i64::try_from(updates.len()).unwrap_or_default(), before_bytes, after_bytes);
        }
        Ok(())
    }
}

fn summary_in(db: &Connection, id: &str) -> Result<Option<Value>, Fail> {
    let text: Option<String> = db.query_row("SELECT summary FROM replay_games WHERE id=?", [id], |row| row.get(0)).optional().map_err(sql)?;
    text.map(|text| serde_json::from_str(&text).map_err(|error| error.to_string())).transpose()
}

fn frames_in(inner: &mut Inner, content: &Content, id: &str, after: i64, limit: i64) -> Result<Vec<Value>, Fail> {
    if limit <= 0 {
        return Ok(Vec::new());
    }
    let first: Option<i64> = inner
        .db
        .query_row("SELECT sequence FROM replay_frames WHERE game_id=? AND sequence>? ORDER BY sequence LIMIT 1", params![id, after], |row| row.get(0))
        .optional()
        .map_err(sql)?;
    let Some(first) = first else { return Ok(Vec::new()) };
    let summary = summary_in(&inner.db, id)?.ok_or("Recording has no summary.")?;
    let cached = inner.previous.as_ref().filter(|(known, at, _)| known == id && *at == first - 1).map(|(_, _, state)| state.clone());
    // Version 2 checkpoints are implicit every 128 frames; legacy full frames share that boundary.
    let checkpoint = if cached.is_some() { first } else { first.div_euclid(128) * 128 };
    let mut state = cached;
    let mut frames = Vec::new();
    let rows: Vec<(i64, Vec<u8>)> = {
        let mut statement = inner.db.prepare("SELECT sequence, frame FROM replay_frames WHERE game_id=? AND sequence>=? ORDER BY sequence LIMIT ?").map_err(sql)?;
        let rows = statement.query_map(params![id, checkpoint, first - checkpoint + limit], |row| Ok((row.get(0)?, row.get(1)?))).map_err(sql)?;
        rows.collect::<Result<_, _>>().map_err(sql)?
    };
    for (expected, (sequence, bytes)) in (checkpoint..).zip(rows) {
        if sequence != expected {
            return Err("Recording has a gap in its frames.".to_owned());
        }
        let stored = unpack(&bytes)?;
        let frame = if stored.get("format").and_then(Value::as_str) == Some("b5-compact-frame") {
            let (frame, decoded) = decode_frame(stored.get("frame").unwrap_or(&Value::Null), &summary, state.as_ref(), content)?;
            state = Some(decoded);
            frame
        } else {
            state = Some(compact_state(&stored)?);
            stored
        };
        if frame.get("sequence").and_then(Value::as_i64) != Some(sequence) {
            return Err("Recording frame sequence does not match its index.".to_owned());
        }
        if let Some(state) = &state {
            inner.previous = Some((id.to_owned(), sequence, state.clone()));
        }
        if sequence > after {
            frames.push(frame);
        }
    }
    Ok(frames)
}

fn compact_in(inner: &mut Inner, content: &Content, id: &str) -> Result<Value, Fail> {
    let bytes = |db: &Connection| -> Result<i64, Fail> { db.query_row("SELECT coalesce(sum(length(frame)),0) FROM replay_frames WHERE game_id=?", [id], |row| row.get(0)).map_err(sql) };
    let before_bytes = bytes(&inner.db)?;
    let (mut previous, mut count): (Option<Value>, i64) = (None, 0);
    inner.previous = None;
    loop {
        let batch = frames_in(inner, content, id, count - 1, 16)?;
        if batch.is_empty() {
            break;
        }
        for frame in &batch {
            if frame.get("sequence").and_then(Value::as_i64) != Some(count) {
                return Err("Recording has a gap in its frames.".to_owned());
            }
            let (encoded, state) = encode_frame(frame, if count % 128 == 0 { None } else { previous.as_ref() })?;
            inner.db.execute("UPDATE replay_frames SET frame=? WHERE game_id=? AND sequence=?", params![pack(&encoded)?, id, count]).map_err(sql)?;
            previous = Some(state);
            count += 1;
        }
    }
    let after_bytes = bytes(&inner.db)?;
    Ok(json!({"frames": count, "beforeBytes": before_bytes, "afterBytes": after_bytes}))
}

/// `canExportRecording`.
fn can_export(game: &Value) -> bool {
    game.get("source").and_then(Value::as_str) != Some("match") || game.get("hasHuman") != Some(&Value::Bool(true)) || game.get("status").and_then(Value::as_str) == Some("finished")
}

/// The answer to one `/replays` request: JSON, or an export streamed in chunks.
pub enum Reply {
    Json(u16, Value),
    Export { filename: String, summary: Value },
}

/// `replayResponse`. `integer` reads a query parameter as Node's `integer` helper does.
pub fn respond(store: &ReplayStore, maintenance: &Maintenance, method: &str, path: &str, integer: &dyn Fn(&str, i64, i64) -> i64) -> Reply {
    if path == "/replays/maintenance" || path.starts_with("/replays/maintenance/") {
        return match (path, method) {
            ("/replays/maintenance", "GET") => Reply::Json(200, maintenance.status()),
            ("/replays/maintenance/compact", "POST") => Reply::Json(202, maintenance.start()),
            ("/replays/maintenance/cancel", "POST") => Reply::Json(202, maintenance.cancel()),
            _ => Reply::Json(405, json!({"error": "Method not allowed."})),
        };
    }
    let parts: Vec<&str> = path.split('/').filter(|part| !part.is_empty()).collect();
    let compact_request = method == "POST" && parts.len() == 3 && parts.get(2) == Some(&"compact");
    if method != "GET" && !compact_request {
        return Reply::Json(405, json!({"error": "Method not allowed."}));
    }
    let failure = |error: Fail| Reply::Json(500, json!({"error": error}));
    if parts.len() == 1 {
        return match store.list(integer("offset", 0, 0)) {
            Ok(games) => Reply::Json(200, Value::Array(games.into_iter().map(redact).collect())),
            Err(error) => failure(error),
        };
    }
    let id = parts.get(1).copied().unwrap_or_default();
    let summary = match store.summary(id) {
        Ok(Some(summary)) => summary,
        Ok(None) => return Reply::Json(404, json!({"error": "Recording not found."})),
        Err(error) => return failure(error),
    };
    if compact_request {
        if summary.get("status").and_then(Value::as_str) != Some("finished") {
            return Reply::Json(409, json!({"error": "Finish the match before cleaning its recording."}));
        }
        return match store.compact(summary.get("id").and_then(Value::as_str).unwrap_or_default()) {
            Ok(result) => Reply::Json(200, result),
            Err(_) => Reply::Json(500, json!({"error": "Cleanup failed; the recording was preserved."})),
        };
    }
    if !can_export(&summary) {
        return Reply::Json(409, json!({"error": "This human match is still in progress."}));
    }
    match (parts.len(), parts.get(2).copied()) {
        (2, _) => Reply::Json(200, summary),
        (3, Some("export")) => {
            let safe: String = summary.get("id").and_then(Value::as_str).unwrap_or_default().chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).collect();
            Reply::Export { filename: format!("b5-game-{safe}.json"), summary }
        }
        (3, Some("frames")) => {
            // One action is the default. A short prefix is enough to find the dealt opening.
            let id = summary.get("id").and_then(Value::as_str).unwrap_or_default();
            match store.frames(id, integer("after", -1, -1), integer("limit", 1, 1).min(16)) {
                Ok(frames) => Reply::Json(200, Value::Array(frames)),
                Err(error) => failure(error),
            }
        }
        _ => Reply::Json(404, json!({"error": "Unknown replay resource."})),
    }
}

/// The list hides the seed, provenance and decks of a human match still in progress.
fn redact(game: Value) -> Value {
    if can_export(&game) {
        return game;
    }
    let Value::Object(mut fields) = game else { return game };
    fields.shift_remove("seed");
    if fields.contains_key("provenance") {
        fields.insert("provenance".to_owned(), json!({"cwd": "", "argv": []}));
    }
    if let Some(Value::Array(players)) = fields.get_mut("players") {
        for player in players.iter_mut().filter_map(Value::as_object_mut) {
            player.shift_remove("deck");
        }
    }
    Value::Object(fields)
}

/// `exportFrames`: the export as text chunks, decoding at most 16 frames at a time.
pub fn export_chunks(store: &ReplayStore, summary: &Value, exported_at: String, send: &mut dyn FnMut(String) -> bool) -> Result<(), Fail> {
    let frame_count = summary.get("lastSequence").and_then(Value::as_i64).unwrap_or(-1) + 1;
    let header = json!({"format": "b5-game-recording", "version": 2, "exportedAt": exported_at,
        "partial": summary.get("status").and_then(Value::as_str) != Some("finished"), "frameCount": frame_count, "summary": summary});
    let header = serde_json::to_string(&header).map_err(|error| error.to_string())?;
    let open = header.strip_suffix('}').unwrap_or(&header);
    if !send(format!("{open},\"frames\":[\n")) {
        return Ok(());
    }
    let id = summary.get("id").and_then(Value::as_str).unwrap_or_default();
    let (mut next, mut previous): (i64, Option<Value>) = (0, None);
    while next < frame_count {
        let batch = store.frames(id, next - 1, (frame_count - next).min(16))?;
        if batch.is_empty() {
            return Err("Recording is missing exported frames.".to_owned());
        }
        for frame in &batch {
            if frame.get("sequence").and_then(Value::as_i64) != Some(next) {
                return Err("Recording has a gap in exported frames.".to_owned());
            }
            let (encoded, state) = encode_frame(frame, previous.as_ref())?;
            let text = serde_json::to_string(&encoded).map_err(|error| error.to_string())?;
            if !send(format!("{}{text}", if next > 0 { ",\n" } else { "" })) {
                return Ok(());
            }
            previous = Some(state);
            next += 1;
        }
    }
    send("\n]}\n".to_owned());
    Ok(())
}

/// `ReplayMaintenance`: one server-owned cleanup job; closing the admin page does not stop it.
pub struct Maintenance {
    store: Arc<ReplayStore>,
    current: Arc<Mutex<Value>>,
    cancelled: Arc<AtomicBool>,
}

fn idle() -> Value {
    json!({"status": "idle", "totalGames": 0, "completedGames": 0, "failedGames": 0, "frames": 0, "beforeBytes": 0, "afterBytes": 0})
}

impl Maintenance {
    pub fn new(store: Arc<ReplayStore>) -> Self {
        Self { store, current: Arc::new(Mutex::new(idle())), cancelled: Arc::new(AtomicBool::new(false)) }
    }

    pub fn status(&self) -> Value {
        self.current.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }

    pub fn cancel(&self) -> Value {
        self.cancelled.store(true, Ordering::SeqCst);
        self.status()
    }

    pub fn start(&self) -> Value {
        {
            let mut current = self.current.lock().unwrap_or_else(PoisonError::into_inner);
            if current.get("status").and_then(Value::as_str) == Some("running") {
                return current.clone();
            }
            self.cancelled.store(false, Ordering::SeqCst);
            let mut fresh = idle();
            if let Some(fields) = fresh.as_object_mut() {
                fields.insert("status".to_owned(), json!("running"));
                fields.insert("startedAt".to_owned(), json!(crate::decks::iso_now()));
            }
            *current = fresh;
        }
        let (store, current, cancelled) = (self.store.clone(), self.current.clone(), self.cancelled.clone());
        // The answer (202) goes out before any archive work; no transaction spans a batch.
        std::thread::spawn(move || run_maintenance(&store, &current, &cancelled));
        self.status()
    }
}

fn run_maintenance(store: &ReplayStore, current: &Mutex<Value>, cancelled: &AtomicBool) {
    let update = |change: &dyn Fn(&mut Map<String, Value>)| {
        if let Some(fields) = current.lock().unwrap_or_else(PoisonError::into_inner).as_object_mut() {
            change(fields);
        }
    };
    let add = |fields: &mut Map<String, Value>, key: &str, amount: i64| {
        let total = fields.get(key).and_then(Value::as_i64).unwrap_or_default() + amount;
        fields.insert(key.to_owned(), json!(total));
    };
    match store.ids() {
        Ok(ids) => {
            update(&|fields| {
                fields.insert("totalGames".to_owned(), json!(ids.len()));
            });
            for id in &ids {
                if cancelled.load(Ordering::SeqCst) {
                    break;
                }
                let mut progress = |frames: i64, before: i64, after: i64| {
                    update(&|fields| {
                        add(fields, "frames", frames);
                        add(fields, "beforeBytes", before);
                        add(fields, "afterBytes", after);
                    });
                };
                match store.compact_online(id, &mut progress, &|| cancelled.load(Ordering::SeqCst)) {
                    Ok(()) if !cancelled.load(Ordering::SeqCst) => update(&|fields| add(fields, "completedGames", 1)),
                    Ok(()) => {}
                    Err(error) => update(&|fields| {
                        add(fields, "failedGames", 1);
                        fields.insert("error".to_owned(), json!(error));
                    }),
                }
            }
            update(&|fields| {
                let failed = fields.get("failedGames").and_then(Value::as_i64).unwrap_or_default() > 0;
                let status = if cancelled.load(Ordering::SeqCst) { "cancelled" } else if failed { "failed" } else { "complete" };
                fields.insert("status".to_owned(), json!(status));
            });
        }
        Err(error) => update(&|fields| {
            fields.insert("status".to_owned(), json!("failed"));
            fields.insert("error".to_owned(), json!(error));
        }),
    }
    update(&|fields| {
        fields.insert("completedAt".to_owned(), json!(crate::decks::iso_now()));
    });
}

#[cfg(test)]
mod tests {
    use super::{apply_patch, difference, js_equal};
    use serde_json::json;

    #[test]
    fn patches_round_trip() -> Result<(), String> {
        let before = json!({"a": 1, "b": {"c": [1, 2], "d": "x"}, "gone": true});
        let after = json!({"a": 1.0, "b": {"c": [1, 3], "d": "x", "e": null}, "new": 5});
        let patch = difference(&before, &after).ok_or("no patch")?;
        assert_eq!(patch, json!({"fields": {"b": {"fields": {"c": {"value": [1, 3]}, "e": {"value": null}}}, "new": {"value": 5}}, "removed": ["gone"]}));
        assert!(js_equal(&apply_patch(&before, &patch)?, &json!({"a": 1, "b": {"c": [1, 3], "d": "x", "e": null}, "new": 5})));
        assert_eq!(difference(&after, &after), None);
        Ok(())
    }
}
