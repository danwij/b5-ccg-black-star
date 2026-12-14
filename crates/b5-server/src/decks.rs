//! The deck library (`deck-library.ts`, `deck-api.ts`): admin drafts and published revisions in the
//! same SQLite file, recipe reading, readiness validation and the `/admin/decks` routes.

use crate::gateway::{Live, Thrown, saved_opening};
use crate::tables::{ORDINARY_RACES, Tables};
use b5_kernel::engine::Engine;
use b5_kernel::model::MatchCommand;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, MutexGuard};

const DESIGNATIONS: [&str; 3] = ["home-faction", "psi-corps", "drakh"];

/// `DeckRequestError`.
#[derive(Debug)]
pub struct DeckError {
    pub status: u16,
    pub message: String,
    pub issues: Option<Vec<Value>>,
}

fn invalid<T>(message: &str) -> Result<T, DeckError> {
    Err(DeckError { status: 400, message: message.to_owned(), issues: None })
}

fn conflict<T>() -> Result<T, DeckError> {
    Err(DeckError { status: 409, message: "The saved draft changed. Reload it or save your edits as a new deck.".to_owned(), issues: None })
}

fn internal(error: impl std::fmt::Display) -> DeckError {
    DeckError { status: 500, message: error.to_string(), issues: None }
}

/// `new Date().toISOString()`.
pub fn iso_now() -> String {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    iso_time(now.as_millis())
}

fn iso_time(millis: u128) -> String {
    let seconds = millis / 1000;
    let days = i64::try_from(seconds / 86_400).unwrap_or_default();
    let rest = seconds % 86_400;
    // Days to a civil date (Howard Hinnant's algorithm).
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted.rem_euclid(146_097);
    let year_of_era = (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_index = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_index + 2) / 5 + 1;
    let month = if month_index < 10 { month_index + 3 } else { month_index - 9 };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z", rest / 3600, rest % 3600 / 60, rest % 60, millis % 1000)
}

/// `Number.isSafeInteger` on a JSON value.
fn safe_integer(value: &Value) -> Option<i64> {
    const MAX: f64 = 9_007_199_254_740_991.0;
    let number = value.as_f64()?;
    if number.fract() != 0.0 || number.abs() > MAX {
        return None;
    }
    value.as_i64().or_else(|| format!("{number:.0}").parse().ok())
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// JavaScript's `String.prototype.trim`.
fn js_trim(text: &str) -> &str {
    text.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

fn object(value: Option<&Value>) -> Result<&Map<String, Value>, DeckError> {
    match value {
        Some(Value::Object(map)) => Ok(map),
        _ => invalid("Expected a deck object."),
    }
}

fn string(value: Option<&Value>, limit: usize) -> Result<String, DeckError> {
    match value {
        Some(Value::String(text)) if utf16_len(text) <= limit => Ok(text.clone()),
        _ => invalid("One of the text fields is invalid or too long."),
    }
}

fn list(value: Option<&Value>, max: usize) -> Result<&Vec<Value>, DeckError> {
    match value {
        Some(Value::Array(items)) if items.len() <= max => Ok(items),
        _ => invalid("A recipe list is invalid or too long."),
    }
}

fn printings_of(recipe: &Value) -> HashSet<i64> {
    let mut retained = HashSet::new();
    let numbers = |key: &str| recipe.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
    for card in numbers("cards") {
        retained.extend(card.get("printingId").and_then(Value::as_i64));
    }
    retained.extend(recipe.get("ambassador").and_then(Value::as_i64));
    retained.extend(recipe.get("secondaryAmbassador").and_then(Value::as_i64));
    retained.extend(numbers("opening").iter().filter_map(Value::as_i64).filter(|id| *id != 0));
    for rule in numbers("contextualCards") {
        retained.extend(rule.get("printingId").and_then(Value::as_i64));
        retained.extend(rule.get("fallbackPrintingId").and_then(Value::as_i64));
    }
    retained
}

/// `readDeckRecipe`: the request's recipe, checked field by field in Node's order.
pub fn read_deck_recipe(tables: &Tables, input: Option<&Value>, existing: Option<&Value>) -> Result<Value, DeckError> {
    let value = object(input)?;
    let known = &tables.known_printings;
    let retained = existing.map(printings_of).unwrap_or_default();
    let printing = |id: Option<&Value>| -> Result<i64, DeckError> {
        match id.and_then(|id| if id.is_number() { safe_integer(id) } else { None }) {
            Some(id) if known.contains(&id) || retained.contains(&id) => Ok(id),
            _ => invalid("The recipe references an unknown printing."),
        }
    };
    let mut cards = Vec::new();
    for entry in list(value.get("cards"), known.len() + retained.len())? {
        let entry = object(Some(entry))?;
        let count = entry.get("count").filter(|count| count.is_number()).and_then(safe_integer).filter(|count| (1..=10_000).contains(count));
        let Some(count) = count else { return invalid("Enter a positive whole-number quantity.") };
        cards.push(json!({"printingId": printing(entry.get("printingId"))?, "count": count}));
    }
    let distinct: HashSet<i64> = cards.iter().filter_map(|card| card.get("printingId").and_then(Value::as_i64)).collect();
    if distinct.len() != cards.len() {
        return invalid("Combine quantities for the same printing.");
    }
    let contextual = match value.get("contextualCards") {
        None => None,
        present => {
            let mut rules = Vec::new();
            for entry in list(present, 32)? {
                let rule = object(Some(entry))?;
                let printing_id = printing(rule.get("printingId"))?;
                let fallback = printing(rule.get("fallbackPrintingId"))?;
                let race = rule.get("opponentRace").and_then(Value::as_str).filter(|race| ORDINARY_RACES.contains(race));
                let Some(race) = race else { return invalid("Choose a valid opponent race.") };
                let name = |id: i64, label: Option<&Value>| match tables.card(&format!("owner:{id}")).and_then(|card| card.get("name")).and_then(Value::as_str) {
                    Some(name) => Ok(name.to_owned()),
                    None => string(label, 160),
                };
                rules.push(json!({"printingId": printing_id, "fallbackPrintingId": fallback, "opponentRace": race,
                    "name": name(printing_id, rule.get("name"))?, "fallbackName": name(fallback, rule.get("fallbackName"))?}));
            }
            let distinct: HashSet<i64> = rules.iter().filter_map(|rule| rule.get("printingId").and_then(Value::as_i64)).collect();
            if distinct.len() != rules.len() {
                return invalid("Use one substitution per printing.");
            }
            Some(rules)
        }
    };
    let mut recipe = Map::new();
    recipe.insert("title".to_owned(), json!(js_trim(&string(value.get("title"), 160)?)));
    recipe.insert("description".to_owned(), json!(string(value.get("description"), 4000)?));
    recipe.insert("race".to_owned(), json!(string(value.get("race"), 40)?));
    recipe.insert("ruleset".to_owned(), json!(string(value.get("ruleset"), 70)?));
    recipe.insert("format".to_owned(), json!(string(value.get("format"), 70)?));
    let designations = list(value.get("designations"), 3)?.iter().map(|id| string(Some(id), 50)).collect::<Result<Vec<_>, _>>()?;
    recipe.insert("designations".to_owned(), json!(designations));
    let packages = list(value.get("requiredPackages"), 8)?.iter().map(|id| string(Some(id), 70)).collect::<Result<Vec<_>, _>>()?;
    recipe.insert("requiredPackages".to_owned(), json!(packages));
    recipe.insert("cards".to_owned(), Value::Array(cards));
    let opening = list(value.get("opening"), 8)?
        .iter()
        .map(|id| if id.is_null() { Ok(Value::Null) } else { printing(Some(id)).map(Value::from) })
        .collect::<Result<Vec<_>, _>>()?;
    recipe.insert("opening".to_owned(), Value::Array(opening));
    for key in ["ambassador", "secondaryAmbassador"] {
        match value.get(key) {
            None | Some(Value::Null) => {}
            id => {
                recipe.insert(key.to_owned(), json!(printing(id)?));
            }
        }
    }
    if let Some(rules) = contextual {
        recipe.insert("contextualCards".to_owned(), Value::Array(rules));
    }
    Ok(Value::Object(recipe))
}

fn issue(field: &str, printing: Option<i64>, message: &str) -> Value {
    let mut issue = Map::new();
    issue.insert("field".to_owned(), json!(field));
    if let Some(printing) = printing {
        issue.insert("printingId".to_owned(), json!(printing));
    }
    issue.insert("message".to_owned(), json!(message));
    Value::Object(issue)
}

fn strings(recipe: &Value, key: &str) -> Vec<String> {
    recipe.get(key).and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect()
}

/// `validateDeckRecipe`: readiness issues, then a setup run on the engine for each matchup the
/// contextual cards can meet.
pub fn validate_deck_recipe(tables: &Tables, recipe: &Value) -> Vec<Value> {
    let mut issues = Vec::new();
    let text = |key: &str| recipe.get(key).and_then(Value::as_str).unwrap_or_default();
    let race = text("race");
    let designations = strings(recipe, "designations");
    let required = strings(recipe, "requiredPackages");
    let cards = recipe.get("cards").and_then(Value::as_array).cloned().unwrap_or_default();
    let opening = recipe.get("opening").and_then(Value::as_array).cloned().unwrap_or_default();
    let contextual = recipe.get("contextualCards").and_then(Value::as_array).cloned();
    if js_trim(text("title")).is_empty() {
        issues.push(issue("title", None, "Enter the deck title."));
    }
    if !ORDINARY_RACES.contains(&race) {
        issues.push(issue("race", None, "Choose a starting race."));
    }
    let default_at = |index: usize| tables.default_selection.get(index).map(String::as_str).unwrap_or_default();
    if text("ruleset") != default_at(0)
        || text("format") != default_at(1)
        || required.iter().any(|id| !tables.phase3_selection.contains(id))
        || designations.iter().any(|id| !DESIGNATIONS.contains(&id.as_str()))
    {
        issues.push(issue("packages", None, "Choose supported original constructed packages and designations."));
    }
    let has = |id: &str| designations.iter().any(|item| item == id);
    if has("psi-corps") && race != "Human" || has("home-faction") && !["Human", "Narn", "Centauri", "Minbari"].contains(&race) || designations.len() > 1 || has("drakh") {
        issues.push(issue("race", None, "Choose a supported starting designation for this race. Drakh conversion uses the module with the original starting designation."));
    }
    let count_of = |card: &Value| card.get("count").and_then(Value::as_i64).unwrap_or_default();
    let printing_of = |card: &Value| card.get("printingId").and_then(Value::as_i64).unwrap_or_default();
    let total: i64 = cards.iter().map(count_of).sum();
    if total < 45 {
        issues.push(issue("cards", None, &format!("{total} cards. Original constructed requires at least 45, including your opening.")));
    }
    let mut identities: Vec<(String, i64, i64)> = Vec::new();
    for card in &cards {
        match tables.practice_printing(printing_of(card)) {
            Ok(definition) => {
                let key = tables.card(&definition).and_then(|card| card.get("identityKey")).and_then(Value::as_str).unwrap_or(&definition).to_owned();
                match identities.iter_mut().find(|(existing, _, _)| *existing == key) {
                    Some((_, count, _)) => *count += count_of(card),
                    None => identities.push((key, count_of(card), printing_of(card))),
                }
            }
            Err(message) => issues.push(issue("cards", Some(printing_of(card)), &message)),
        }
    }
    for (_, count, printing) in &identities {
        if *count > 3 {
            issues.push(issue("cards", Some(*printing), "A deck can include at most three copies of a card identity across all printings."));
        }
    }
    let mut opening_counts: Vec<(i64, i64)> = Vec::new();
    let slots = [recipe.get("ambassador"), recipe.get("secondaryAmbassador")].into_iter().flatten().chain(opening.iter());
    for id in slots.filter_map(Value::as_i64).filter(|id| *id != 0) {
        match opening_counts.iter_mut().find(|(existing, _)| *existing == id) {
            Some((_, count)) => *count += 1,
            None => opening_counts.push((id, 1)),
        }
    }
    let copies = |cards: &[Value], printing: i64| cards.iter().find(|card| printing_of(card) == printing).map_or(0, count_of);
    for (printing, count) in &opening_counts {
        if copies(&cards, *printing) < *count {
            issues.push(issue("opening", Some(*printing), "Add the assigned opening copy to the deck or choose a replacement."));
        }
    }
    let ambassador = recipe.get("ambassador").and_then(Value::as_i64).filter(|id| *id != 0);
    let secondary = recipe.get("secondaryAmbassador").and_then(Value::as_i64).filter(|id| *id != 0);
    if ambassador.is_none() || opening.iter().any(Value::is_null) || race == "Non-Aligned" && secondary.is_none() || race != "Non-Aligned" && secondary.is_some() {
        issues.push(issue("opening", None, "Complete the ambassador and opening slots for this faction."));
    }
    for rule in contextual.iter().flatten() {
        let printing = printing_of(rule);
        if !cards.iter().any(|card| printing_of(card) == printing) {
            issues.push(issue("cards", Some(printing), "Restore the card referenced by this substitution or remove the substitution."));
        }
    }
    if !issues.is_empty() {
        return issues;
    }
    let mut field = "packages";
    if let Err(message) = setup_run(tables, recipe, &required, &designations, &opening_counts, &mut field) {
        issues.push(issue(field, None, &message));
    }
    issues
}

/// The engine half of `validateDeckRecipe`; `field` names the stage an error belongs to.
fn setup_run(tables: &Tables, recipe: &Value, required: &[String], designations: &[String], opening_counts: &[(i64, i64)], field: &mut &str) -> Result<(), String> {
    let mut packages: Vec<String> = tables.default_selection.clone();
    for id in required {
        if !packages.contains(id) {
            packages.push(id.clone());
        }
    }
    let key = packages.iter().filter(|id| !tables.default_selection.contains(id)).cloned().collect::<Vec<_>>().join(",");
    let manifest = tables.validation_manifests.get(&key).ok_or_else(|| format!("Unknown package selection {key}."))?;
    if let Some(error) = manifest.get("error").and_then(Value::as_str) {
        return Err(error.to_owned());
    }
    // `normalizeDesignations(recipe.designations, packages)`.
    let mut normalized: Vec<String> = Vec::new();
    for raw in designations {
        let id = js_trim(raw).to_lowercase();
        let module = match id.as_str() {
            "home-faction" => "module-home-factions",
            "psi-corps" => "module-psi-corps",
            "drakh" => "module-drakh",
            _ => return Err(format!("Unknown designation \"{raw}\". Allowed: {}.", DESIGNATIONS.join(", "))),
        };
        if !packages.iter().any(|package| package == module) {
            return Err(format!("Designation \"{id}\" requires package {module} in the match selection."));
        }
        if !normalized.contains(&id) {
            normalized.push(id);
        }
    }
    let contextual = recipe.get("contextualCards").and_then(Value::as_array);
    let races: Vec<&str> = ORDINARY_RACES
        .into_iter()
        .filter(|race| contextual.into_iter().flatten().any(|rule| rule.get("opponentRace").and_then(Value::as_str) == Some(race)))
        .collect();
    let mut opponent_sets: Vec<Vec<&str>> = vec![Vec::new()];
    for race in races {
        let extended: Vec<Vec<&str>> = opponent_sets.iter().map(|set| [set.as_slice(), &[race]].concat()).collect();
        opponent_sets.extend(extended);
    }
    let mut deck = recipe.clone();
    if let Value::Object(fields) = &mut deck {
        fields.insert("id".to_owned(), json!("preview"));
    }
    let race = recipe.get("race").cloned().unwrap_or(Value::Null);
    let title = recipe.get("title").cloned().unwrap_or(Value::Null);
    let setups = [json!({"seatId": "seat-1", "factionId": "deck-validation", "race": race, "designations": normalized, "displayName": title})];
    for opponents in &opponent_sets {
        *field = "cards";
        let selected = tables.load_saved(&deck, opponents)?;
        let state = Engine::fresh_match_state("deck-validation", manifest, &setups, 11.0).map_err(|error| error.to_string())?;
        let mut live = Live::new(state);
        apply(tables, &mut live, "acknowledge", json!({}))?;
        apply(tables, &mut live, "submitDeck", json!({"deck": selected.deck}))?;
        *field = "opening";
        if !opponents.is_empty() || contextual.is_some_and(|rules| !rules.is_empty()) {
            let saved = selected.saved.get("cards").and_then(Value::as_array).cloned().unwrap_or_default();
            for (printing, count) in opening_counts {
                let copies = saved.iter().find(|card| card.get("printingId").and_then(Value::as_i64) == Some(*printing)).and_then(|card| card.get("count")).and_then(Value::as_i64);
                if copies.unwrap_or_default() < *count {
                    return Err("A matchup substitution removes an assigned opening printing.".to_owned());
                }
            }
        }
        let opening = saved_opening(&live, "seat-1", &selected).map_err(|error| match error {
            Thrown::Player(message) | Thrown::Internal(message) => message,
        })?;
        apply(tables, &mut live, "selectOpening", opening)?;
        if !live.state.openings_selected.get("seat-1").copied().unwrap_or(false) {
            return Err("This opening requires a setup choice the saved deck cannot complete.".to_owned());
        }
    }
    Ok(())
}

/// `engine.apply` with the command id the validation uses (the kind itself).
fn apply(tables: &Tables, live: &mut Live, kind: &str, args: Value) -> Result<(), String> {
    let command = json!({"matchId": live.state.match_id, "commandId": kind, "expectedVersion": live.state.version, "kind": kind, "args": args});
    let parsed: MatchCommand = serde_json::from_value(command).map_err(|error| error.to_string())?;
    let mut engine = live.engine(&tables.content);
    let result = engine.apply("seat-1", &parsed).map_err(|error| error.to_string())?;
    let result = serde_json::to_value(&result).map_err(|error| error.to_string())?;
    if result.get("ok").and_then(Value::as_bool) != Some(true) {
        let message = result.pointer("/error/message").and_then(Value::as_str).unwrap_or("This setup cannot be played.");
        return Err(message.to_owned());
    }
    live.state = *engine.state;
    Ok(())
}

/// `SqliteDeckLibrary`.
pub struct DeckLibrary {
    db: Mutex<Connection>,
    availability: Mutex<HashMap<String, Option<String>>>,
}

const DRAFT_COLUMNS: &str = "id, recipe, version, published_version, revision, archived, updated_at";

fn draft_from(row: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    let recipe: String = row.get(1)?;
    let mut draft = Map::new();
    draft.insert("id".to_owned(), json!(row.get::<_, String>(0)?));
    draft.insert("recipe".to_owned(), serde_json::from_str(&recipe).unwrap_or(Value::Null));
    draft.insert("version".to_owned(), json!(row.get::<_, i64>(2)?));
    if let Some(published) = row.get::<_, Option<i64>>(3)? {
        draft.insert("publishedVersion".to_owned(), json!(published));
    }
    if let Some(revision) = row.get::<_, Option<i64>>(4)? {
        draft.insert("revision".to_owned(), json!(revision));
    }
    draft.insert("archived".to_owned(), json!(row.get::<_, i64>(5)? != 0));
    draft.insert("updatedAt".to_owned(), json!(row.get::<_, String>(6)?));
    Ok(Value::Object(draft))
}

impl DeckLibrary {
    pub fn open(path: &std::path::Path) -> Result<Self, String> {
        let memory = path.as_os_str() == ":memory:";
        if !memory && let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| format!("{}: {error}", parent.display()))?;
        }
        let db = if memory { Connection::open_in_memory() } else { Connection::open(path) }.map_err(|error| error.to_string())?;
        db.execute_batch("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;").map_err(|error| error.to_string())?;
        let version: i64 = db.query_row("PRAGMA user_version", [], |row| row.get(0)).map_err(|error| error.to_string())?;
        if version > 1 {
            return Err("This deck database requires a newer server.".to_owned());
        }
        if version == 0 {
            db.execute_batch(
                "BEGIN IMMEDIATE;
                 CREATE TABLE IF NOT EXISTS deck_drafts (
                   id TEXT PRIMARY KEY, recipe TEXT NOT NULL, version INTEGER NOT NULL,
                   revision INTEGER, published_version INTEGER, archived INTEGER NOT NULL DEFAULT 0,
                   created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL
                 ) STRICT;
                 CREATE TABLE IF NOT EXISTS deck_revisions (
                   selection_id TEXT PRIMARY KEY, deck_id TEXT NOT NULL REFERENCES deck_drafts(id),
                   revision INTEGER NOT NULL, draft_version INTEGER NOT NULL, recipe TEXT NOT NULL,
                   published_by TEXT NOT NULL, published_at TEXT NOT NULL, UNIQUE(deck_id, revision), UNIQUE(deck_id, draft_version)
                 ) STRICT;
                 PRAGMA user_version = 1;
                 COMMIT;",
            )
            .map_err(|error| error.to_string())?;
        }
        Ok(Self { db: Mutex::new(db), availability: Mutex::new(HashMap::new()) })
    }

    fn db(&self) -> Result<MutexGuard<'_, Connection>, DeckError> {
        self.db.lock().map_err(|_| internal("The deck library lock is poisoned."))
    }

    /// `drafts()`: the bundled decks as version-0 drafts, then the custom drafts.
    pub fn drafts(&self, tables: &Tables) -> Result<Value, DeckError> {
        let mut drafts: Vec<Value> = tables
            .bundled_decks()
            .iter()
            .map(|deck| {
                let mut recipe = deck.as_object().cloned().unwrap_or_default();
                let id = recipe.shift_remove("id").unwrap_or(Value::Null);
                json!({"id": id, "recipe": recipe, "version": 0, "bundled": true})
            })
            .collect();
        let db = self.db()?;
        let mut statement = db.prepare(&format!("SELECT {DRAFT_COLUMNS} FROM deck_drafts ORDER BY created_at, id")).map_err(internal)?;
        let rows = statement.query_map([], draft_from).map_err(internal)?;
        for row in rows {
            drafts.push(row.map_err(internal)?);
        }
        Ok(Value::Array(drafts))
    }

    pub fn draft(&self, id: &str) -> Result<Value, DeckError> {
        let found = self
            .db()?
            .query_row(&format!("SELECT {DRAFT_COLUMNS} FROM deck_drafts WHERE id = ?"), [id], draft_from)
            .optional()
            .map_err(internal)?;
        found.ok_or_else(|| DeckError { status: 404, message: "The custom draft was not found.".to_owned(), issues: None })
    }

    pub fn save(&self, recipe: &Value, editor: &str, id: Option<&str>, expected: Option<i64>) -> Result<Value, DeckError> {
        let now = iso_now();
        let body = recipe.to_string();
        let id = match id {
            None => {
                let id = format!("custom-{}", uuid::Uuid::new_v4());
                self.db()?
                    .execute(
                        "INSERT INTO deck_drafts (id, recipe, version, created_by, created_at, updated_by, updated_at) VALUES (?, ?, 1, ?, ?, ?, ?)",
                        params![id, body, editor, now, editor, now],
                    )
                    .map_err(internal)?;
                id
            }
            Some(id) => {
                let changed = self
                    .db()?
                    .execute(
                        "UPDATE deck_drafts SET recipe = ?, version = version + 1, updated_by = ?, updated_at = ? WHERE id = ? AND version = ? AND archived = 0",
                        params![body, editor, now, id, expected.unwrap_or(-1)],
                    )
                    .map_err(internal)?;
                if changed == 0 {
                    return conflict();
                }
                id.to_owned()
            }
        };
        self.draft(&id)
    }

    pub fn publish(&self, tables: &Tables, id: &str, expected: i64, editor: &str) -> Result<Value, DeckError> {
        let draft = self.draft(id)?;
        let number = |draft: &Value, key: &str| draft.get(key).and_then(Value::as_i64);
        if draft.get("archived").and_then(Value::as_bool) == Some(true) {
            return conflict();
        }
        if number(&draft, "publishedVersion") == Some(expected) {
            return Ok(draft);
        }
        if number(&draft, "version") != Some(expected) {
            return conflict();
        }
        let recipe = draft.get("recipe").cloned().unwrap_or(Value::Null);
        let issues = validate_deck_recipe(tables, &recipe);
        if !issues.is_empty() {
            return Err(DeckError { status: 422, message: "Fix the readiness issues before publishing.".to_owned(), issues: Some(issues) });
        }
        {
            let mut db = self.db()?;
            let transaction = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(internal)?;
            let latest = transaction.query_row(&format!("SELECT {DRAFT_COLUMNS} FROM deck_drafts WHERE id = ?"), [id], draft_from).map_err(internal)?;
            if latest.get("archived").and_then(Value::as_bool) == Some(true) || number(&latest, "version") != Some(expected) {
                return conflict();
            }
            if number(&latest, "publishedVersion") != Some(expected) {
                let revision = number(&latest, "revision").unwrap_or_default() + 1;
                transaction
                    .execute(
                        "INSERT INTO deck_revisions VALUES (?, ?, ?, ?, ?, ?, ?)",
                        params![format!("{id}-v{revision}"), id, revision, expected, recipe.to_string(), editor, iso_now()],
                    )
                    .map_err(internal)?;
                transaction.execute("UPDATE deck_drafts SET revision = ?, published_version = ? WHERE id = ?", params![revision, expected, id]).map_err(internal)?;
            }
            transaction.commit().map_err(internal)?;
        }
        self.draft(id)
    }

    pub fn archive(&self, id: &str, expected: i64, editor: &str) -> Result<Value, DeckError> {
        let changed = self
            .db()?
            .execute("UPDATE deck_drafts SET archived = 1, updated_by = ?, updated_at = ? WHERE id = ? AND version = ?", params![editor, iso_now(), id, expected])
            .map_err(internal)?;
        if changed == 0 {
            return conflict();
        }
        self.draft(id)
    }

    /// `get` for library revisions (the caller checks bundled decks first).
    pub fn get(&self, tables: &Tables, id: &str, pinned: bool) -> Option<Value> {
        let recipe: String = self
            .db()
            .ok()?
            .query_row(
                "SELECT r.recipe FROM deck_revisions r JOIN deck_drafts d ON d.id = r.deck_id
                 WHERE r.selection_id = ? AND (? OR (d.archived = 0 AND d.revision = r.revision))",
                params![id, i64::from(pinned)],
                |row| row.get(0),
            )
            .ok()?;
        let Ok(Value::Object(mut deck)) = serde_json::from_str::<Value>(&recipe) else { return None };
        deck.insert("id".to_owned(), json!(id));
        let deck = Value::Object(deck);
        (pinned || self.unavailable_reason(tables, &deck).is_none()).then_some(deck)
    }

    /// `list()` without the bundled decks: the current published revisions, oldest deck first.
    pub fn list(&self) -> Vec<Value> {
        let rows = self.db().ok().and_then(|db| {
            let mut statement = db
                .prepare(
                    "SELECT r.selection_id, r.recipe FROM deck_revisions r JOIN deck_drafts d
                     ON d.id = r.deck_id AND d.revision = r.revision WHERE d.archived = 0 ORDER BY d.created_at, d.id",
                )
                .ok()?;
            let rows = statement.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))).ok()?;
            Some(rows.filter_map(Result::ok).collect::<Vec<_>>())
        });
        let rows = rows.unwrap_or_default();
        if let Ok(mut availability) = self.availability.lock() {
            availability.retain(|id, _| rows.iter().any(|(active, _)| active == id));
        }
        rows.into_iter()
            .filter_map(|(id, recipe)| match serde_json::from_str::<Value>(&recipe) {
                Ok(Value::Object(mut deck)) => {
                    deck.insert("id".to_owned(), json!(id));
                    Some(Value::Object(deck))
                }
                _ => None,
            })
            .collect()
    }

    /// `unavailableReason`: the first readiness issue, cached per selection id.
    pub fn unavailable_reason(&self, tables: &Tables, deck: &Value) -> Option<String> {
        let id = deck.get("id").and_then(Value::as_str).unwrap_or_default().to_owned();
        if let Some(cached) = self.availability.lock().ok().and_then(|cache| cache.get(&id).cloned()) {
            return cached;
        }
        let reason = validate_deck_recipe(tables, deck).first().and_then(|issue| issue.get("message")).and_then(Value::as_str).map(str::to_owned);
        if let Ok(mut cache) = self.availability.lock() {
            cache.insert(id, reason.clone());
        }
        reason
    }
}

/// What a `/admin/decks` request answers: status and JSON body, and whether deck choices changed.
pub struct Answer {
    pub status: u16,
    pub body: Value,
    pub changed: bool,
}

/// `serveDeckAdmin` after the login gate (which already refused non-admins).
pub fn serve(tables: &Tables, method: &str, path: &str, content_type: Option<&str>, body: &[u8], editor: &str) -> Answer {
    match route(tables, method, path, content_type, body, editor) {
        Ok((status, body, changed)) => Answer { status, body, changed },
        Err(error) if error.status == 500 => {
            eprintln!("Deck library request failed {}", error.message);
            Answer { status: 500, body: json!({"error": "The deck library could not complete this request. Try again."}), changed: false }
        }
        Err(error) => {
            let mut body = Map::new();
            body.insert("error".to_owned(), json!(error.message));
            if let Some(issues) = error.issues {
                body.insert("issues".to_owned(), Value::Array(issues));
            }
            Answer { status: error.status, body: Value::Object(body), changed: false }
        }
    }
}

fn custom_route(path: &str) -> Option<(&str, Option<&str>)> {
    let rest = path.strip_prefix("/admin/decks/")?;
    let (id, action) = rest.split_once('/').map_or((rest, None), |(id, action)| (id, Some(action)));
    let hex = id.strip_prefix("custom-")?;
    let valid = hex.len() == 36 && hex.chars().all(|c| matches!(c, 'a'..='f' | '0'..='9' | '-'));
    match action {
        _ if !valid => None,
        None => Some((id, None)),
        Some(action @ ("publish" | "archive")) => Some((id, Some(action))),
        Some(_) => None,
    }
}

fn route(tables: &Tables, method: &str, path: &str, content_type: Option<&str>, body: &[u8], editor: &str) -> Result<(u16, Value, bool), DeckError> {
    let library = &tables.library;
    if method == "GET" && path == "/admin/decks" {
        return Ok((200, library.drafts(tables)?, false));
    }
    if method == "GET" && path == "/admin/decks/options" {
        return Ok((200, tables.deck_options.clone(), false));
    }
    let custom = custom_route(path);
    if method == "GET"
        && let Some((id, None)) = custom
    {
        return Ok((200, library.draft(id)?, false));
    }
    if method != "POST" || custom.is_none() && !["/admin/decks", "/admin/decks/validate"].contains(&path) {
        return Err(DeckError { status: 404, message: "Unknown deck action.".to_owned(), issues: None });
    }
    if content_type.and_then(|value| value.split(';').next()).map(str::trim) != Some("application/json") {
        return Err(DeckError { status: 415, message: "Send a JSON deck request.".to_owned(), issues: None });
    }
    if body.len() > 256 * 1024 {
        return Err(DeckError { status: 413, message: "The deck request is too large.".to_owned(), issues: None });
    }
    let request: Map<String, Value> = match serde_json::from_slice(body) {
        Ok(Value::Object(request)) => request,
        _ => return invalid("Send a valid deck request."),
    };
    let id = custom.map(|(id, _)| id);
    let version = request.get("version");
    let version = match id {
        Some(_) => match version.filter(|version| version.is_number()).and_then(safe_integer).filter(|version| *version >= 1) {
            Some(version) => Some(version),
            None => return invalid("Supply the saved draft version."),
        },
        None => None,
    };
    if let (Some(id), Some((_, Some(action))), Some(version)) = (id, custom, version) {
        let draft = if action == "publish" { library.publish(tables, id, version, editor)? } else { library.archive(id, version, editor)? };
        return Ok((200, draft, true));
    }
    let validate = path.ends_with("/validate");
    let body_id = request.get("id").and_then(Value::as_str).filter(|id| validate && id.starts_with("custom-"));
    let existing = match id.or(body_id) {
        Some(existing) => library.draft(existing)?.get("recipe").cloned(),
        None => None,
    };
    let recipe = read_deck_recipe(tables, request.get("recipe"), existing.as_ref())?;
    if validate {
        return Ok((200, json!({"issues": validate_deck_recipe(tables, &recipe)}), false));
    }
    let draft = library.save(&recipe, editor, id, version)?;
    Ok((if id.is_some() { 200 } else { 201 }, draft, false))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_times_match_javascript() {
        assert_eq!(iso_time(0), "1970-01-01T00:00:00.000Z");
        // new Date(1765747200123).toISOString() and a leap day.
        assert_eq!(iso_time(1_765_747_200_123), "2025-12-14T21:20:00.123Z");
        assert_eq!(iso_time(951_782_400_000), "2000-02-29T00:00:00.000Z");
    }

    #[test]
    fn safe_integers_and_routes() {
        assert_eq!(safe_integer(&json!(3.0)), Some(3));
        assert_eq!(safe_integer(&json!(3.5)), None);
        assert_eq!(safe_integer(&json!(9_007_199_254_740_992_u64)), None);
        let id = "custom-0123abcd-0123-4567-89ab-0123456789ab";
        assert_eq!(custom_route(&format!("/admin/decks/{id}/publish")), Some((id, Some("publish"))));
        assert_eq!(custom_route(&format!("/admin/decks/{id}/other")), None);
        assert_eq!(custom_route("/admin/decks/custom-XYZ"), None);
    }
}
