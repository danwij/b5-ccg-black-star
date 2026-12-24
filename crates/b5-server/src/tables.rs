//! What the table layer reads from the TypeScript packages: decks, printings, faction claims,
//! the Phase 3 manifest and the computer players (`tools/server-data/export.ts` writes them), with
//! the helpers `practice-decks.ts`, `faction-seating.ts`, `races.ts` and `computer-players.ts` build on them.

use b5_kernel::engine::content::Content;
use b5_kernel::model::js::content_hash;
use crate::replay::{Maintenance, ReplayStore};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use crate::decks::DeckLibrary;
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::Arc,
};

pub const ORDINARY_RACES: [&str; 6] = ["Human", "Minbari", "Centauri", "Narn", "Vorlon", "Non-Aligned"];
const DESIGNATIONS: [&str; 3] = ["home-faction", "psi-corps", "drakh"];

pub struct Player {
    pub definition: Value,
    pub hash: String,
    /// The version's own values; the released player's where its definition names none.
    pub settings: b5_player::agent::settings::PlayerSettings,
}

pub struct Tables {
    pub content: Arc<Content>,
    pub manifest: Value,
    race_manifest: Value,
    bundled: Vec<Value>,
    printings: Map<String, Value>,
    cards: Map<String, Value>,
    default_decks: Map<String, Value>,
    pub default_player: String,
    retired: Vec<String>,
    players: Vec<Player>,
    deck_summaries: Vec<Value>,
    pub unavailable_presets: Value,
    pub library: DeckLibrary,
    pub known_printings: HashSet<i64>,
    pub deck_options: Value,
    pub default_selection: Vec<String>,
    pub phase3_selection: Vec<String>,
    pub validation_manifests: Map<String, Value>,
    pub lab_cards: Map<String, Value>,
    pub visual_manifest: Value,
    /// `TUTORIAL_TEXT`: the tutorial's lesson texts and stage table.
    pub tutorial: Value,
    /// The game recordings archive and its cleanup job.
    pub replays: Arc<ReplayStore>,
    pub maintenance: Maintenance,
    /// `summarizeMechanic` results, reduced to the fields the lab reads.
    pub mechanics: HashMap<String, Value>,
}

/// A deck as `loadDeck` returns it.
pub struct LoadedDeck {
    pub saved: Value,
    pub deck: Value,
    pub ambassador: String,
    pub opening: Vec<String>,
    pub secondary: Option<String>,
}

/// `FactionClaim`.
pub struct Claim {
    pub faction_key: String,
    pub faction_label: String,
    pub race: String,
    pub designations: Vec<String>,
    pub ambassadors: Vec<String>,
}

/// The seat fields faction seating reads.
pub struct FactionSeat<'a> {
    pub race: &'a str,
    pub designations: &'a [String],
    pub deck_id: Option<&'a str>,
}

fn text(value: &Value, key: &str) -> String {
    value.get(key).and_then(Value::as_str).unwrap_or_default().to_owned()
}

fn printing_number(value: &Value) -> Option<i64> {
    value.as_i64()
}

fn role(designations: &[String]) -> &'static str {
    if designations.iter().any(|item| item == "psi-corps") {
        "psi-corps"
    } else if designations.iter().any(|item| item == "home-faction") {
        "home-faction"
    } else {
        "babylon-5"
    }
}

impl Tables {
    pub fn load(folder: &std::path::Path, deck_db: PathBuf, players_dir: &std::path::Path, replay_db: &std::path::Path) -> Result<Self, String> {
        let read = |name: &str| -> Result<Value, String> {
            let path = folder.join(name);
            let body = std::fs::read_to_string(&path).map_err(|error| format!("{}: {error}", path.display()))?;
            serde_json::from_str(&body).map_err(|error| format!("{}: {error}", path.display()))
        };
        let Value::Object(catalog) = read("engine-catalog.json")? else {
            return Err("engine-catalog.json is not an object".to_owned());
        };
        let content = Arc::new(Content::from_catalog(&catalog).map_err(|error| error.to_string())?);
        let Value::Object(mut data) = read("tables.json")? else {
            return Err("tables.json is not an object".to_owned());
        };
        let mut take = |key: &str| data.remove(key).ok_or_else(|| format!("tables.json lacks {key}"));
        let object = |value: Value| match value {
            Value::Object(map) => map,
            _ => Map::new(),
        };
        let array = |value: Value| match value {
            Value::Array(items) => items,
            _ => Vec::new(),
        };
        let manifest = take("manifest")?;
        let race_manifest = take("raceManifest")?;
        let bundled = array(take("bundledDecks")?);
        let printings = object(take("printings")?);
        let cards = object(take("cards")?);
        let default_decks = object(take("defaultDecks")?);
        let default_player = take("defaultPlayerId")?.as_str().unwrap_or_default().to_owned();
        let retired = array(take("retiredPlayerIds")?).iter().filter_map(Value::as_str).map(str::to_owned).collect();
        let builtin = array(take("builtinPlayers")?);
        let deck_summaries = array(take("deckSummaries")?);
        let unavailable_presets = take("unavailablePresets")?;
        let known_printings = array(take("knownPrintings")?).iter().filter_map(Value::as_i64).collect();
        let deck_options = take("deckOptions")?;
        let names = |value: Value| array(value).iter().filter_map(Value::as_str).map(str::to_owned).collect::<Vec<_>>();
        let default_selection = names(take("defaultSelection")?);
        let phase3_selection = names(take("phase3Selection")?);
        let validation_manifests = object(take("validationManifests")?);
        let library = DeckLibrary::open(&deck_db)?;
        let lab_cards = object(take("labCards")?);
        let visual_manifest = take("visualManifest")?;
        let tutorial = take("tutorial")?;
        let replays = Arc::new(ReplayStore::open(replay_db, content.clone())?);
        let Value::Object(summaries) = read("mechanics.json")? else {
            return Err("mechanics.json is not an object".to_owned());
        };
        let keep = ["placeable", "playableDefinitionId", "placeableReason", "name", "behaviorId", "coverage"];
        let mechanics = summaries
            .into_iter()
            .map(|(id, summary)| (id, Value::Object(keep.iter().filter_map(|key| summary.get(*key).map(|value| ((*key).to_owned(), value.clone()))).collect())))
            .collect();
        let mut tables = Self {
            content, manifest, race_manifest, bundled, printings, cards, default_decks, default_player, retired,
            players: Vec::new(), deck_summaries, unavailable_presets, library, known_printings, deck_options,
            default_selection, phase3_selection, validation_manifests, lab_cards, visual_manifest, tutorial, replays: replays.clone(), maintenance: Maintenance::new(replays), mechanics,
        };
        for player in builtin {
            tables.add_player(player)?;
        }
        // `ComputerPlayerRegistry`: administrator-installed artifacts, in file-name order.
        if let Ok(entries) = std::fs::read_dir(players_dir) {
            let mut files: Vec<PathBuf> = entries
                .filter_map(|entry| entry.ok().map(|entry| entry.path()))
                .filter(|path| path.to_string_lossy().ends_with(".player.json"))
                .collect();
            files.sort();
            for file in files {
                let body = std::fs::read_to_string(&file).map_err(|error| format!("{}: {error}", file.display()))?;
                tables.add_player(serde_json::from_str(&body).map_err(|error| format!("{}: {error}", file.display()))?)?;
            }
        }
        Ok(tables)
    }

    fn add_player(&mut self, value: Value) -> Result<(), String> {
        let policy = text(&value, "policy");
        if self.retired.contains(&policy) {
            eprintln!("Computer player {} uses the removed policy {policy}; it plays as {}.", text(&value, "id"), self.default_player);
            self.retired.push(text(&value, "id"));
            return Ok(());
        }
        let id = text(&value, "id");
        let id_ok = id.len() <= 80
            && id.bytes().enumerate().all(|(index, byte)| {
                byte.is_ascii_lowercase() || byte.is_ascii_digit() || (index > 0 && matches!(byte, b'.' | b'_' | b'-'))
            })
            && !id.is_empty();
        let filled = |key: &str| value.get(key).and_then(Value::as_str).is_some_and(|text| !text.trim().is_empty());
        if text(&value, "schema") != "b5.computer-player.v1"
            || !id_ok
            || !filled("title")
            || !filled("description")
            || !["baseline", "experimental", "evaluated"].contains(&text(&value, "calibration").as_str())
        {
            return Err("Invalid computer player definition.".to_owned());
        }
        if policy != self.default_player || value.get("model").is_some() {
            return Err("Unsupported computer player policy.".to_owned());
        }
        if self.players.iter().any(|player| text(&player.definition, "id") == id) {
            return Err(format!("Duplicate computer player: {id}"));
        }
        let settings = match value.get("settings") {
            Some(settings) => b5_player::agent::settings::PlayerSettings::parse(&settings.to_string()).map_err(|error| format!("Computer player {id}: {error}"))?,
            None => b5_player::agent::settings::PlayerSettings::default(),
        };
        let hash = Sha256::digest(value.to_string().as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect();
        self.players.push(Player { definition: value, hash, settings });
        Ok(())
    }

    /// The rules a table plays by: the Phase 3 selection, or race against race with the host's two values.
    pub fn table_manifest(&self, race_teams: Option<RaceTeams>) -> Value {
        let Some(RaceTeams { power, lead }) = race_teams else { return self.manifest.clone() };
        let mut manifest = self.race_manifest.clone();
        if let Value::Object(fields) = &mut manifest {
            fields.insert("victoryPower".to_owned(), json!(power));
            fields.insert("majorMargin".to_owned(), json!(lead));
            let hash = manifest_hash(fields);
            fields.insert("manifestHash".to_owned(), json!(hash));
        }
        manifest
    }

    /// `ComputerPlayerRegistry.get`.
    pub fn player(&self, id: &str, expected_hash: Option<&str>) -> Result<&Player, String> {
        let find = |id: &str| self.players.iter().find(|player| text(&player.definition, "id") == id);
        if self.retired.iter().any(|retired| retired == id) && find(id).is_none() {
            return self.player(&self.default_player.clone(), None);
        }
        let player = find(id).ok_or_else(|| "Choose an installed computer player version.".to_owned())?;
        if expected_hash.is_some_and(|hash| hash != player.hash) {
            return Err("The saved computer player artifact has changed. Restore its original version to resume.".to_owned());
        }
        Ok(player)
    }

    /// `ComputerPlayerRegistry.list`, as the lobby view shows it.
    pub fn player_choices(&self) -> Value {
        let mut players: Vec<&Player> = self.players.iter().collect();
        players.sort_by_key(|player| text(&player.definition, "id") != self.default_player);
        players.iter().map(|player| json!({"id": text(&player.definition, "id"), "title": text(&player.definition, "title")})).collect()
    }

    /// `GET /practice/players` (`ComputerPlayerRegistry.list`): the default player first.
    pub fn practice_players(&self) -> Value {
        let mut players: Vec<&Player> = self.players.iter().collect();
        players.sort_by_key(|player| text(&player.definition, "id") != self.default_player);
        let summary = |player: &&Player| {
            let mut summary = Map::new();
            for key in ["id", "title", "description", "calibration"] {
                if let Some(value) = player.definition.get(key) {
                    summary.insert(key.to_owned(), value.clone());
                }
            }
            summary.insert("hash".to_owned(), json!(player.hash));
            Value::Object(summary)
        };
        Value::Array(players.iter().map(summary).collect())
    }

    /// `practicePrinting`: the playable definition of an owner printing, or the player-facing refusal.
    pub fn practice_printing(&self, printing: i64) -> Result<String, String> {
        match self.printings.get(&printing.to_string()) {
            Some(Value::String(id)) => Ok(id.clone()),
            Some(refused) => Err(text(refused, "error")),
            None => Err(format!("Unsupported card: owner:{printing}.")),
        }
    }

    pub fn card(&self, id: &str) -> Option<&Value> {
        self.cards.get(id)
    }

    pub fn default_deck(&self, race: &str) -> Value {
        self.default_decks.get(race).cloned().unwrap_or(Value::Null)
    }

    pub fn is_bundled(&self, id: &str) -> bool {
        self.bundled.iter().any(|deck| text(deck, "id") == id)
    }

    /// `DeckSource.get`: bundled decks first, then published library revisions.
    pub fn deck(&self, id: &str, pinned: bool) -> Option<Value> {
        if let Some(deck) = self.bundled.iter().find(|deck| text(deck, "id") == id) {
            return Some(deck.clone());
        }
        self.library.get(self, id, pinned)
    }

    pub fn bundled_decks(&self) -> &[Value] {
        &self.bundled
    }

    /// Reports a bundled deck as unavailable, with the reason, in every deck choice.
    pub fn set_unavailable(&mut self, id: &str, reason: &str) {
        for summary in self.deck_summaries.iter_mut().filter(|summary| text(summary, "id") == id) {
            if let Value::Object(fields) = summary {
                fields.insert("unavailableReason".to_owned(), json!(reason));
            }
        }
    }

    /// `practiceDeckSummaries(deckLibrary)`: the bundled summaries, then each published library deck's
    /// `summarizeDeck` with its `unavailableReason`; available decks gain `factionLabel` (`GET /practice/decks`).
    pub fn practice_decks(&self) -> Value {
        let decks = self.summaries().into_iter().map(|mut summary| {
            let available = summary.get("unavailableReason").is_none_or(Value::is_null);
            let label = available.then(|| self.deck_faction_claim(&text(&summary, "id"), false).ok()).flatten();
            if let (Value::Object(fields), Some(claim)) = (&mut summary, label) {
                fields.insert("factionLabel".to_owned(), json!(claim.faction_label));
            }
            summary
        });
        Value::Array(decks.collect())
    }

    fn summaries(&self) -> Vec<Value> {
        let mut summaries = self.deck_summaries.clone();
        for deck in self.library.list() {
            if self.is_bundled(&text(&deck, "id")) {
                continue;
            }
            let mut summary = self.summarize_deck(&deck);
            if let Value::Object(fields) = &mut summary {
                fields.insert("unavailableReason".to_owned(), json!(self.library.unavailable_reason(self, &deck)));
            }
            summaries.push(summary);
        }
        summaries
    }

    /// `summarizeDeck(deck)` without the pairing check (`unavailableReason` is set by the caller).
    fn summarize_deck(&self, deck: &Value) -> Value {
        let mut summary = Map::new();
        for key in ["id", "title", "race", "description"] {
            summary.insert(key.to_owned(), deck.get(key).cloned().unwrap_or(Value::Null));
        }
        summary.insert("ambassadorPrintingId".to_owned(), deck.get("ambassador").cloned().unwrap_or(Value::Null));
        if let Some(secondary) = deck.get("secondaryAmbassador").filter(|value| !value.is_null()) {
            summary.insert("secondaryAmbassadorPrintingId".to_owned(), secondary.clone());
        }
        summary.insert("openingPrintingIds".to_owned(), deck.get("opening").cloned().unwrap_or(json!([])));
        if let Some(rules) = deck.get("contextualCards").filter(|value| !value.is_null()) {
            summary.insert("contextualCards".to_owned(), rules.clone());
        }
        let cards = deck.get("cards").and_then(Value::as_array).cloned().unwrap_or_default();
        let total: i64 = cards.iter().filter_map(|card| card.get("count").and_then(Value::as_i64)).sum();
        let cards: Vec<Value> = cards.iter().map(|card| json!({"printingId": card.get("printingId"), "count": card.get("count")})).collect();
        summary.insert("cards".to_owned(), Value::Array(cards));
        summary.insert("cardCount".to_owned(), json!(total));
        let slots = [deck.get("ambassador"), deck.get("secondaryAmbassador")]
            .into_iter()
            .flatten()
            .filter(|value| !value.is_null())
            .chain(deck.get("opening").and_then(Value::as_array).into_iter().flatten());
        let names: Vec<String> = slots
            .map(|id| {
                let number = id.as_i64().unwrap_or_default();
                self.card(&format!("owner:{number}")).and_then(|card| card.get("name")).and_then(Value::as_str).map_or_else(|| format!("Card {number}"), str::to_owned)
            })
            .collect();
        summary.insert("opening".to_owned(), json!(names));
        Value::Object(summary)
    }

    /// `practiceDeckSummaries(decks)` without unavailable decks, reduced to what the lobby shows: id, title, race.
    pub fn deck_choices(&self) -> Vec<(String, String, String)> {
        self.summaries()
            .iter()
            .filter(|summary| summary.get("unavailableReason").is_none_or(Value::is_null))
            .map(|summary| (text(summary, "id"), text(summary, "title"), text(summary, "race")))
            .collect()
    }

    /// `loadDeck`: the deck as the opponents' races resolve its contextual cards.
    pub fn load_deck(&self, id: &str, opponent_races: &[&str], pinned: bool) -> Result<LoadedDeck, String> {
        let unavailable = || "This deck is no longer available. Refresh the deck choices and choose again.".to_owned();
        let original = self.deck(id, pinned).ok_or_else(unavailable)?;
        self.load_saved(&original, opponent_races)
    }

    /// `loadDeck` with the deck itself as the source.
    pub fn load_saved(&self, original: &Value, opponent_races: &[&str]) -> Result<LoadedDeck, String> {
        let saved = resolve_contextual_deck(original, opponent_races);
        let mut quantities: Vec<(String, i64)> = Vec::new();
        for card in saved.get("cards").and_then(Value::as_array).into_iter().flatten() {
            let definition = self.practice_printing(card.get("printingId").and_then(printing_number).unwrap_or_default())?;
            let count = card.get("count").and_then(Value::as_i64).unwrap_or_default();
            match quantities.iter_mut().find(|(existing, _)| *existing == definition) {
                Some((_, total)) => *total += count,
                None => quantities.push((definition, count)),
            }
        }
        let deck = json!({
            "factionRace": saved.get("race").cloned().unwrap_or(Value::Null),
            "cards": quantities.into_iter().map(|(definition, count)| json!({"definitionId": definition, "count": count})).collect::<Vec<_>>(),
        });
        let ambassador = self.practice_printing(saved.get("ambassador").and_then(printing_number).unwrap_or_default())?;
        let opening = saved
            .get("opening")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|printing| self.practice_printing(printing.as_i64().unwrap_or_default()))
            .collect::<Result<Vec<_>, _>>()?;
        let secondary = match saved.get("secondaryAmbassador").and_then(printing_number) {
            Some(printing) if printing != 0 => Some(self.practice_printing(printing)?),
            _ => None,
        };
        Ok(LoadedDeck { saved, deck, ambassador, opening, secondary })
    }

    /// `deckFactionClaim`.
    pub fn deck_faction_claim(&self, id: &str, pinned: bool) -> Result<Claim, String> {
        let selected = self
            .deck(id, pinned)
            .ok_or_else(|| "This deck is no longer available. Refresh the deck choices and choose again.".to_owned())?;
        let race = text(&selected, "race");
        let designations = normalize_designations(selected.get("designations"))?;
        let ambassador = self.practice_printing(selected.get("ambassador").and_then(printing_number).unwrap_or_default())?;
        let identity = |id: &str| self.card(id).map_or_else(|| id.to_owned(), |card| text(card, "identity"));
        let name = self.card(&ambassador).map(|card| text(card, "name")).unwrap_or_default();
        let role = role(&designations);
        let mut ambassadors = vec![identity(&ambassador)];
        if let Some(secondary) = selected.get("secondaryAmbassador").and_then(printing_number).filter(|printing| *printing != 0) {
            ambassadors.push(identity(&self.practice_printing(secondary)?));
        }
        let non_aligned = race == "Non-Aligned";
        Ok(Claim {
            faction_key: if non_aligned { format!("{race}:{}", identity(&ambassador)) } else { format!("{race}:{role}") },
            faction_label: if non_aligned {
                format!("Non-Aligned · {name}")
            } else if role == "psi-corps" {
                "Human · Psi Corps".to_owned()
            } else {
                format!("{race} · {}", if role == "home-faction" { "Home Faction" } else { "Babylon 5" })
            },
            race,
            designations,
            ambassadors,
        })
    }

    /// `seatFactionClaim`.
    pub fn seat_faction_claim(&self, seat: &FactionSeat<'_>) -> Result<Claim, String> {
        if let Some(id) = seat.deck_id {
            return self.deck_faction_claim(id, true);
        }
        let role = role(seat.designations);
        let label = match role {
            "babylon-5" => "Babylon 5",
            "psi-corps" => "Psi Corps",
            _ => "Home Faction",
        };
        Ok(Claim {
            faction_key: format!("{}:{role}", seat.race),
            faction_label: format!("{} · {label}", seat.race),
            race: seat.race.to_owned(),
            designations: seat.designations.to_vec(),
            ambassadors: Vec::new(),
        })
    }

    /// `assertFactionSeat`: R1 pp28–31, faction positions rather than deck titles.
    pub fn assert_faction_seat(&self, candidate: &FactionSeat<'_>, others: &[FactionSeat<'_>]) -> Result<(), String> {
        let claim = self.seat_faction_claim(candidate)?;
        for other in others {
            let occupied = self.seat_faction_claim(other)?;
            if claim.faction_key == occupied.faction_key {
                return Err(format!("{} is already taken. Choose a different faction.", claim.faction_label));
            }
            if claim.race == occupied.race && (claim.ambassadors.is_empty() || occupied.ambassadors.is_empty()) {
                return Err("Choose saved faction decks for all seats sharing a race.".to_owned());
            }
            if claim.ambassadors.iter().any(|identity| occupied.ambassadors.contains(identity)) {
                return Err("A starting or secondary ambassador is already reserved by another faction.".to_owned());
            }
        }
        Ok(())
    }
}

/// Race against race (docs/same-race-team-play-plan.md): the host's power target and Major Victory lead.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RaceTeams {
    pub power: i64,
    pub lead: i64,
}

/// `resolvePackages`'s manifest hash (packages/rules-original/src/compose.ts).
fn manifest_hash(manifest: &Map<String, Value>) -> String {
    let keys = [
        "rulesetId", "rulesetVersion", "formatId", "packages", "decisionsHash", "cardSemanticsHash", "phaseGraphHash",
        "schemaVersion", "engineApi", "deckMinimum", "victoryPower", "majorMargin",
    ];
    let mut hashed: Map<String, Value> =
        keys.iter().filter_map(|key| manifest.get(*key).map(|value| ((*key).to_owned(), value.clone()))).collect();
    if let Some(owners) = manifest.get("mechanismOwners") {
        hashed.insert("owners".to_owned(), owners.clone());
    }
    content_hash(&Value::Object(hashed))
}

/// `resolveContextualDeck` (packages/protocol/src/contextual-decks.mjs).
pub fn resolve_contextual_deck(deck: &Value, opponent_races: &[&str]) -> Value {
    let mut replacements: HashMap<i64, &Value> = HashMap::new();
    for rule in deck.get("contextualCards").and_then(Value::as_array).into_iter().flatten() {
        if !opponent_races.contains(&rule.get("opponentRace").and_then(Value::as_str).unwrap_or_default())
            && let Some(printing) = rule.get("printingId").and_then(Value::as_i64)
        {
            replacements.insert(printing, rule);
        }
    }
    let mut cards: Vec<Value> = Vec::new();
    for card in deck.get("cards").and_then(Value::as_array).into_iter().flatten() {
        let mut entry = card.clone();
        if let Some(rule) = card.get("printingId").and_then(Value::as_i64).and_then(|printing| replacements.get(&printing))
            && let Value::Object(entry) = &mut entry
        {
            entry.insert("printingId".to_owned(), rule.get("fallbackPrintingId").cloned().unwrap_or(Value::Null));
            if entry.contains_key("name") {
                entry.insert("name".to_owned(), rule.get("fallbackName").cloned().unwrap_or(Value::Null));
            }
        }
        let printing = entry.get("printingId").cloned();
        match cards.iter_mut().find(|other| other.get("printingId").cloned() == printing) {
            Some(existing) => {
                let total = existing.get("count").and_then(Value::as_i64).unwrap_or_default()
                    + entry.get("count").and_then(Value::as_i64).unwrap_or_default();
                if let Value::Object(existing) = existing {
                    existing.insert("count".to_owned(), json!(total));
                }
            }
            None => cards.push(entry),
        }
    }
    cards.sort_by_key(|card| card.get("printingId").and_then(Value::as_i64).unwrap_or_default());
    let mut resolved = deck.clone();
    if let Value::Object(resolved) = &mut resolved {
        resolved.insert("cards".to_owned(), Value::Array(cards));
    }
    resolved
}

/// `assertPlayableRace`.
pub fn assert_playable_race(race: &str) -> Result<String, String> {
    if ORDINARY_RACES.contains(&race) {
        Ok(race.to_owned())
    } else {
        Err(format!("Race \"{race}\" is not an ordinary Phase-3 race. Allowed: {}.", ORDINARY_RACES.join(", ")))
    }
}

/// `normalizeDesignations(list, PHASE3_SELECTION)`: every designation's module is in that selection.
pub fn normalize_designations(list: Option<&Value>) -> Result<Vec<String>, String> {
    let mut out: Vec<String> = Vec::new();
    for raw in list.and_then(Value::as_array).into_iter().flatten() {
        let raw = raw.as_str().unwrap_or_default();
        let id = raw.trim().to_lowercase();
        if !DESIGNATIONS.contains(&id.as_str()) {
            return Err(format!("Unknown designation \"{raw}\". Allowed: {}.", DESIGNATIONS.join(", ")));
        }
        if !out.contains(&id) {
            out.push(id);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contextual_cards_fall_back_and_merge() {
        let deck = json!({"id": "d", "cards": [{"printingId": 5, "count": 2}, {"printingId": 3, "count": 1}],
            "contextualCards": [{"printingId": 5, "opponentRace": "Narn", "fallbackPrintingId": 3, "fallbackName": "x"}]});
        let alone = resolve_contextual_deck(&deck, &[]);
        assert_eq!(alone.get("cards"), Some(& json!([{"printingId": 3, "count": 3}])));
        let with_narn = resolve_contextual_deck(&deck, &["Narn"]);
        assert_eq!(with_narn.get("cards"), Some(&json!([{"printingId": 3, "count": 1}, {"printingId": 5, "count": 2}])));
    }

    #[test]
    fn designations_and_races() {
        assert_eq!(normalize_designations(Some(&json!([" Psi-Corps", "psi-corps"]))), Ok(vec!["psi-corps".to_owned()]));
        assert!(normalize_designations(Some(&json!(["isa"]))).is_err());
        assert!(assert_playable_race("Drakh").is_err());
    }
}
