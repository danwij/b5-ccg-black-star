//! The table layer (`apps/server/src/gateway.ts`; behaviour listed in docs/rust-server-gateway.md):
//! sessions, lobbies, seats, match setup, commands, computer seats, chat and voice, saves.
//! Matches run on the engine in this process; computer searches run off the async threads.

use crate::presence::{self, Presence};
use crate::social::{Call, Human, Social};
use crate::socket::Hub;
use crate::store::{MatchStore, Saved};
use crate::tutorial;
use crate::tables::{FactionSeat, LoadedDeck, RaceTeams, Tables, assert_playable_race, normalize_designations};
use b5_kernel::engine::{Engine, NativeOffers, SeatStart, content::Content, error::EngineError};
use b5_kernel::model::{MatchCommand, MatchState, PrivateRandomState, PrivateRandomStateAlgorithm, Status, TutorialStage};
use b5_player::agent::{AgentInput, DecisionAgent, LegalPassAgent, heuristic::HeuristicAgent, monitored_negotiation_reply};
use b5_player::{planner::PlanRequest, planner_agent::TurnPlanningAgent};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use tokio::sync::watch;

const MAX_PLAYERS: i64 = 10;
const COMPUTER_DECISIONS: usize = 1024;

/// A failure Node raises as an exception: `Player` messages are shown (`server` code), the rest
/// are logged and shown as "Server error.".
#[derive(Debug)]
pub enum Thrown {
    Player(String),
    Internal(String),
}

impl From<String> for Thrown {
    fn from(message: String) -> Self {
        Self::Player(message)
    }
}

fn internal(error: impl std::fmt::Display) -> Thrown {
    Thrown::Internal(error.to_string())
}

pub struct Answer {
    pub direct: Vec<Value>,
    pub projections: Vec<(String, Value)>,
}

impl Answer {
    fn direct(message: Value) -> Self {
        Self { direct: vec![message], projections: Vec::new() }
    }
}

fn error(code: &str, message: &str) -> Value {
    json!({"type": "error", "code": code, "message": message})
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |time| u64::try_from(time.as_millis()).unwrap_or(u64::MAX))
}

fn uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}

fn text<'a>(message: &'a Value, key: &str) -> Option<&'a str> {
    message.get(key).and_then(Value::as_str)
}

/// A running match: its state and the engine's offers between commands. The engine itself is
/// built per operation, as `match_host` does, since it is not `Send`.
#[derive(Clone)]
pub struct Live {
    pub state: MatchState,
    offers: NativeOffers,
    /// `recordGame`: set when this match is archived; every accepted change adds a frame.
    recorder: Option<Recorder>,
    /// Each computer seat's saved `Relations`, by seat: kept with the match and shown in its replay.
    pub(crate) grudges: std::collections::BTreeMap<String, Value>,
}

/// One seat's recording details (`recordGame`'s `seats` option).
#[derive(Clone)]
pub(crate) struct RecordSeat {
    seat_id: String,
    controller: &'static str,
    deck_name: Option<String>,
    deck_selection_id: Option<String>,
    computer_player_id: Option<String>,
    computer_player_hash: Option<String>,
}

impl RecordSeat {
    fn from_seats(seats: &[Seat]) -> Vec<Self> {
        seats
            .iter()
            .map(|seat| Self {
                seat_id: seat.seat_id.clone(),
                controller: if seat.computer { "computer" } else { "human" },
                deck_name: seat.deck_name.clone(),
                deck_selection_id: seat.deck_selection_id.clone(),
                computer_player_id: seat.computer_player_id.clone(),
                computer_player_hash: seat.computer_player_hash.clone(),
            })
            .collect()
    }
}

#[derive(Clone)]
struct Recorder {
    id: String,
    source: &'static str,
    seats: Vec<RecordSeat>,
    prior_players: Vec<Value>,
    started_at: String,
    seed: Option<Value>,
    provenance: Value,
    sequence: i64,
    failed: bool,
}

/// `/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i`.
fn recordable_id(id: &str) -> bool {
    let groups: Vec<&str> = id.split('-').collect();
    let hex = |text: &str| text.chars().all(|c| c.is_ascii_hexdigit());
    groups.len() == 5
        && groups.iter().zip([8, 4, 4, 4, 12]).all(|(group, length)| group.len() == length && hex(group))
        && groups.get(2).and_then(|group| group.chars().next()).is_some_and(|c| ('1'..='8').contains(&c))
        && groups.get(3).and_then(|group| group.chars().next()).is_some_and(|c| "89abAB".contains(c))
}

/// `recordGame`: attach the archive, first completing any action the archive holds but the save does not.
pub(crate) fn record(tables: &Tables, live: &mut Live, seats: Vec<RecordSeat>) -> Result<(), Thrown> {
    let player = |text: String| Thrown::Player(text);
    let id = live.state.match_id.clone();
    if !recordable_id(&id) {
        return Err(player("A recorded game ID must be a UUID.".to_owned()));
    }
    let prior = tables.replays.summary(&id).map_err(player)?;
    if let Some(prior) = &prior {
        let last = prior.get("lastSequence").and_then(Value::as_i64).unwrap_or(-1);
        let latest = tables.replays.frames(&id, last - 1, 1).map_err(player)?;
        let latest = latest.first().ok_or_else(|| player("Archive is missing its last committed frame.".to_owned()))?;
        let missing = latest.pointer("/observation/version").and_then(Value::as_i64).unwrap_or_default() - live.state.version;
        if missing < 0 {
            return Err(player("Recovery snapshot is ahead of its recording; refusing to skip actions.".to_owned()));
        }
        // The archive commits before the recovery store. Complete that narrow crash window first.
        if missing > 0 {
            let manifest = serde_json::to_value(&live.state.manifest).map_err(internal)?;
            // By content, not key order: the Rust model writes `mechanismOwners` in its own field order.
            if prior.get("manifest") != Some(&manifest) {
                return Err(player("Recording rules do not match recovery rules.".to_owned()));
            }
            let frames = tables.replays.frames(&id, last - missing, missing).map_err(player)?;
            if i64::try_from(frames.len()).ok() != Some(missing) {
                return Err(player("Archive recovery has a missing action.".to_owned()));
            }
            for frame in &frames {
                let (actor, command) = (text(frame, "actor"), frame.get("command").filter(|command| command.is_object()));
                let current = command.and_then(|command| command.get("expectedVersion")).and_then(Value::as_i64) == Some(live.state.version);
                let (Some(actor), Some(command), true) = (actor, command, current) else {
                    return Err(player("Unable to recover the last recorded action.".to_owned()));
                };
                if !result_ok(&run_command(tables, live, actor, command)?) {
                    return Err(player("Unable to recover the last recorded action.".to_owned()));
                }
            }
        }
    }
    let field = |key: &str| prior.as_ref().and_then(|prior| prior.get(key)).filter(|value| !value.is_null()).cloned();
    let seed = field("seed").or_else(|| (live.state.version == 0).then(|| json!(live.state.random_state)));
    let cwd = std::env::current_dir().map(|path| path.display().to_string()).unwrap_or_default();
    let mut recorder = Recorder {
        id,
        source: if live.state.lab == Some(true) { "lab" } else { "match" },
        seats,
        prior_players: field("players").and_then(|players| players.as_array().cloned()).unwrap_or_default(),
        started_at: field("startedAt").and_then(|at| at.as_str().map(str::to_owned)).unwrap_or_else(crate::decks::iso_now),
        seed,
        provenance: field("provenance").unwrap_or_else(|| json!({"cwd": cwd, "argv": std::env::args().collect::<Vec<_>>()})),
        sequence: prior.as_ref().and_then(|prior| prior.get("lastSequence")).and_then(Value::as_i64).unwrap_or(-1),
        failed: false,
    };
    if prior.is_none() {
        save_frame(tables, live, &mut recorder, None, None, None).map_err(player)?;
    }
    live.recorder = Some(recorder);
    Ok(())
}

/// `recordGame`'s `save`: the replay projection, without executable decisions, and the summary.
fn save_frame(tables: &Tables, live: &Live, recorder: &mut Recorder, actor: Option<&str>, command: Option<&Value>, label: Option<String>) -> Result<(), String> {
    let mut observation = live.engine(&tables.content).project_replay().map_err(|error| error.to_string())?;
    if let Some(fields) = observation.as_object_mut() {
        fields.insert("legalActions".to_owned(), json!([]));
        fields.insert("pending".to_owned(), Value::Null);
        // What each computer seat holds against each rival, for analysis; below zero is a grudge.
        let relations: Map<String, Value> = live.grudges.iter().filter_map(|(seat, saved)| Some((seat.clone(), saved.get("standing").filter(|standing| standing.as_object().is_some_and(|all| !all.is_empty()))?.clone()))).collect();
        if !relations.is_empty() {
            fields.insert("relations".to_owned(), Value::Object(relations));
        }
    }
    let recorded_at = crate::decks::iso_now();
    let submitted = serde_json::to_value(&live.state.submitted_deck_lists).map_err(|error| error.to_string())?;
    let players: Vec<Value> = live
        .state
        .factions
        .iter()
        .map(|faction| {
            let seat = recorder.seats.iter().find(|seat| seat.seat_id == faction.seat_id);
            let prior = recorder.prior_players.iter().find(|player| text(player, "seatId") == Some(faction.seat_id.as_str()));
            let earlier = |key: &str| prior.and_then(|prior| prior.get(key)).filter(|value| !value.is_null()).cloned();
            let race = serde_json::to_value(&faction.race).unwrap_or(Value::Null);
            let mut player = Map::new();
            player.insert("seatId".to_owned(), json!(faction.seat_id));
            player.insert("name".to_owned(), json!(faction.display_name));
            player.insert("race".to_owned(), race.clone());
            let mut put = |key: &str, value: Option<Value>| {
                if let Some(value) = value {
                    player.insert(key.to_owned(), value);
                }
            };
            put("computerPlayerId", seat.and_then(|seat| seat.computer_player_id.clone()).map(Value::from).or_else(|| earlier("computerPlayerId")));
            put("computerPlayerHash", seat.and_then(|seat| seat.computer_player_hash.clone()).map(Value::from).or_else(|| earlier("computerPlayerHash")));
            put("controller", Some(json!(seat.map_or("computer", |seat| seat.controller))));
            let fallback = format!("{} deck", race.as_str().unwrap_or_default());
            put("deckName", Some(seat.and_then(|seat| seat.deck_name.clone()).map(Value::from).or_else(|| earlier("deckName")).unwrap_or_else(|| json!(fallback))));
            put("deckSelectionId", seat.and_then(|seat| seat.deck_selection_id.clone()).map(Value::from).or_else(|| earlier("deckSelectionId")));
            put("deck", submitted.get(&faction.seat_id).cloned());
            Value::Object(player)
        })
        .collect();
    recorder.sequence += 1;
    let has_human = players.iter().any(|player| text(player, "controller") == Some("human"));
    let mut summary = Map::new();
    summary.insert("schemaVersion".to_owned(), json!(1));
    summary.insert("id".to_owned(), json!(recorder.id));
    summary.insert("matchId".to_owned(), json!(live.state.match_id));
    summary.insert("source".to_owned(), json!(recorder.source));
    summary.insert("startedAt".to_owned(), json!(recorder.started_at));
    summary.insert("updatedAt".to_owned(), json!(recorded_at));
    summary.insert("status".to_owned(), serde_json::to_value(live.state.status).map_err(|error| error.to_string())?);
    summary.insert("lastSequence".to_owned(), json!(recorder.sequence));
    summary.insert("hasHuman".to_owned(), json!(has_human));
    summary.insert("players".to_owned(), Value::Array(players));
    summary.insert("manifest".to_owned(), serde_json::to_value(&live.state.manifest).map_err(|error| error.to_string())?);
    if let Some(seed) = &recorder.seed {
        summary.insert("seed".to_owned(), seed.clone());
    }
    summary.insert("provenance".to_owned(), recorder.provenance.clone());
    let mut frame = Map::new();
    frame.insert("sequence".to_owned(), json!(recorder.sequence));
    frame.insert("recordedAt".to_owned(), json!(recorded_at));
    if let Some(actor) = actor {
        frame.insert("actor".to_owned(), json!(actor));
    }
    if let Some(command) = command {
        frame.insert("command".to_owned(), command.clone());
    }
    if let Some(label) = label {
        frame.insert("actionLabel".to_owned(), json!(label));
    }
    frame.insert("observation".to_owned(), observation);
    tables.replays.write(&Value::Object(summary), &Value::Object(frame))
}

/// The recorded label: the chosen options' labels, or the command kind in words.
fn action_label(live: &Live, command: &Value) -> String {
    let kind = text(command, "kind").unwrap_or_default();
    match command.pointer("/args/optionIds").and_then(Value::as_array) {
        Some(selected) if kind == "submitChoice" => {
            let pending = serde_json::to_value(&live.state.pending).unwrap_or(Value::Null);
            let options = pending.get("options").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
            selected
                .iter()
                .map(|id| options.iter().find(|option| option.get("id") == Some(id)).and_then(|option| text(option, "label")).unwrap_or("Recorded choice"))
                .collect::<Vec<_>>()
                .join(", ")
        }
        _ => {
            let mut words = String::new();
            let mut previous: Option<char> = None;
            for c in kind.chars() {
                if c.is_ascii_uppercase() && previous.is_some_and(|p| p.is_ascii_lowercase()) {
                    words.push(' ');
                }
                words.push(c);
                previous = Some(c);
            }
            words
        }
    }
}

impl Live {
    pub(crate) fn new(state: MatchState) -> Self {
        Self { state, offers: NativeOffers::default(), recorder: None, grudges: Default::default() }
    }
    pub(crate) fn engine(&self, content: &Arc<Content>) -> Engine {
        let mut engine = Engine::new(self.state.clone(), content.clone());
        engine.offers = self.offers.clone();
        engine
    }
    pub(crate) fn project(&self, content: &Arc<Content>, seat: &str) -> Result<Value, Thrown> {
        self.engine(content).project(seat).map_err(|error| Thrown::Player(error.to_string()))
    }
}

pub struct Seat {
    pub token: String,
    pub seat_id: String,
    pub display_name: String,
    pub race: String,
    pub designations: Vec<String>,
    pub computer: bool,
    pub acknowledged: bool,
    pub deck: Option<Value>,
    pub human_deck_id: Option<String>,
    pub computer_deck_id: Option<String>,
    pub opening_recipe: Option<Value>,
    pub computer_policy: Option<String>,
    pub computer_player_id: Option<String>,
    pub computer_player_hash: Option<String>,
    pub deck_name: Option<String>,
    pub deck_selection_id: Option<String>,
}

impl Seat {
    fn faction(&self) -> FactionSeat<'_> {
        FactionSeat { race: &self.race, designations: &self.designations, deck_id: self.human_deck_id.as_deref().or(self.computer_deck_id.as_deref()) }
    }
    fn controller(&self) -> &'static str {
        if self.computer { "computer" } else { "human" }
    }
    fn number(&self) -> Option<i64> {
        self.seat_id.strip_prefix("seat-").and_then(|number| number.parse().ok())
    }
}

/// The result of a single computer run, shared with callers that arrive while it runs.
type RunResult = Option<Result<(), String>>;

pub struct Lobby {
    pub id: String,
    pub seats: Vec<Seat>,
    pub engine: Option<Live>,
    pub match_id: Option<String>,
    pub private_code: Option<String>,
    pub practice: bool,
    pub lab: bool,
    pub social: Social,
    pub capacity: Option<i64>,
    /// Race against race, with the host's values; `None` is every faction for itself.
    race_teams: Option<RaceTeams>,
    pub manual_start: bool,
    pub roster_locked: bool,
    pub last_active: Option<u64>,
    computer_run: Option<watch::Receiver<RunResult>>,
    /// Each computer seat's planner, which keeps its turn plan between decisions.
    planners: HashMap<String, TurnPlanningAgent>,
    /// A fresh state of this match's factions, the planner's reconstruction baseline.
    baseline: Option<Arc<MatchState>>,
}

impl Lobby {
    fn new(id: String, seats: Vec<Seat>) -> Self {
        Self {
            id, seats, engine: None, match_id: None, private_code: None, practice: false, lab: false,
            social: Social::default(), capacity: None, race_teams: None, manual_start: false, roster_locked: false, last_active: None,
            computer_run: None, planners: HashMap::new(), baseline: None,
        }
    }
    fn seat_index(&self, token: &str) -> Option<usize> {
        self.seats.iter().position(|seat| seat.token == token)
    }
    /// `actingSeat`: lab commands follow the viewed seat; other tables follow the token's own seat.
    fn acting_index(&self, token: &str) -> Option<usize> {
        let viewed = self.lab_view_seat().filter(|_| self.lab);
        viewed.and_then(|seat_id| self.seats.iter().position(|seat| seat.seat_id == seat_id && seat.token == token)).or_else(|| self.seat_index(token))
    }
    fn lab_view_seat(&self) -> Option<&str> {
        self.engine.as_ref().and_then(|engine| engine.state.lab_view_seat.as_ref()).and_then(Option::as_deref)
    }
    fn humans(&self) -> Vec<Human<'_>> {
        self.seats.iter().filter(|seat| !seat.computer).map(|seat| (seat.seat_id.as_str(), seat.token.as_str())).collect()
    }
    fn status(&self) -> Option<Status> {
        self.engine.as_ref().map(|engine| engine.state.status)
    }
    fn chat_eligible(&self) -> bool {
        !self.lab && self.seats.iter().filter(|seat| !seat.computer).count() >= 2 && self.status() == Some(Status::Playing)
    }
    fn others(&self, index: usize) -> Vec<FactionSeat<'_>> {
        self.seats.iter().enumerate().filter(|(other, _)| *other != index).map(|(_, seat)| seat.faction()).collect()
    }
    /// The opponents' races. In race against race the partner is not an opponent.
    fn other_races(&self, index: usize) -> Vec<&str> {
        let own = self.seats.get(index).filter(|_| self.race_teams.is_some()).map(|seat| seat.race.as_str());
        self.seats.iter().enumerate().filter(|(other, _)| *other != index).map(|(_, seat)| seat.race.as_str()).filter(|race| Some(*race) != own).collect()
    }
    /// Switch between every faction for itself (`null`) and race against race with `{power, lead}`.
    fn set_race_teams(&mut self, settings: &Value) -> Result<(), String> {
        if settings.is_null() {
            self.race_teams = None;
            return Ok(());
        }
        let chosen = |key: &str, low: i64, high: i64| settings.get(key).and_then(Value::as_i64).filter(|value| (low..=high).contains(value));
        let power = chosen("power", 30, 40).ok_or_else(|| "Choose a power target from 30 to 40.".to_owned())?;
        let lead = chosen("lead", 10, 20).ok_or_else(|| "Choose a Major Victory lead from 10 to 20.".to_owned())?;
        if let Some(seat) = self.seats.iter().find(|seat| self.seats_of(&seat.race) > 2) {
            return Err(format!("Race against race allows two factions per race, and {} has more.", seat.race));
        }
        let seats = self.capacity.unwrap_or(2).max(4);
        self.capacity = Some(seats + seats % 2);
        self.race_teams = Some(RaceTeams { power, lead });
        Ok(())
    }
    fn seats_of(&self, race: &str) -> usize {
        self.seats.iter().filter(|seat| seat.race == race).count()
    }
    /// Race against race: refuse a third faction of one race. `except` is the seat that changes its deck.
    fn assert_race_room(&self, race: &str, except: Option<usize>) -> Result<(), String> {
        let taken = self.seats.iter().enumerate().filter(|(index, seat)| Some(*index) != except && seat.race == race).count();
        if self.race_teams.is_some() && taken >= 2 {
            return Err(format!("Race against race allows two factions per race, and {race} already has two."));
        }
        Ok(())
    }
    /// Why this line-up cannot play race against race yet; open seats are reported separately.
    fn race_problem(&self) -> Option<String> {
        self.race_teams?;
        let mut single: Vec<&str> = Vec::new();
        for seat in &self.seats {
            if self.seats_of(&seat.race) != 2 && !single.contains(&seat.race.as_str()) {
                single.push(&seat.race);
            }
        }
        (!single.is_empty()).then(|| format!("Each race needs exactly two factions. Find a partner for {}.", single.join(", ")))
    }
    /// The first saved deck that fits an open seat. In race against race a race that lacks a partner comes
    /// first, then a new race with two decks that can play together. `skip` leaves one race out.
    fn free_deck(&self, tables: &Tables, skip: Option<&str>) -> Option<String> {
        let others: Vec<FactionSeat<'_>> = self.seats.iter().map(Seat::faction).collect();
        let decks = tables.deck_choices();
        let fits = |id: &str, others: &[FactionSeat<'_>]| {
            tables.deck_faction_claim(id, false).is_ok_and(|claim| {
                tables.assert_faction_seat(&FactionSeat { race: &claim.race, designations: &claim.designations, deck_id: Some(id) }, others).is_ok()
            })
        };
        let choice = |wanted: &dyn Fn(&str, &str) -> bool| {
            decks.iter().find(|(id, _, race)| skip != Some(race.as_str()) && wanted(id, race) && fits(id, &others)).map(|(id, _, _)| id.clone())
        };
        if self.race_teams.is_none() {
            return choice(&|_, _| true);
        }
        let has_pair = |id: &str, race: &str| {
            let first = [FactionSeat { race, designations: &[], deck_id: Some(id) }];
            decks.iter().any(|(other, _, other_race)| other_race == race && fits(other, &first))
        };
        // In seat order, so the host's partner is offered before anyone else's.
        self.seats
            .iter()
            .filter(|seat| self.seats_of(&seat.race) == 1)
            .find_map(|seat| choice(&|_, race| race == seat.race))
            .or_else(|| choice(&|id, race| self.seats_of(race) == 0 && has_pair(id, race)))
    }
}

pub struct Gateway {
    tables: Arc<Tables>,
    store: Arc<MatchStore>,
    ice: Value,
    sessions: HashMap<String, String>,
    /// In creation order: lookups by match id take the first, as Node's `Map` does.
    lobbies: Vec<Lobby>,
    token_lobby: HashMap<String, String>,
    code_lobby: HashMap<String, String>,
    presence: Presence,
}

pub struct Shared {
    gateway: Mutex<Gateway>,
    pub hub: Hub,
}

impl Shared {
    pub fn new(gateway: Gateway, hub: Hub) -> Self {
        Self { gateway: Mutex::new(gateway), hub }
    }
    /// The gateway's tables are only replaced whole under this lock, so a poisoned lock is usable.
    pub fn gateway(&self) -> MutexGuard<'_, Gateway> {
        self.gateway.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// What a message needs after its own branch: the common tail runs computers and sends views.
enum Step {
    Done(Answer),
    Tail { direct: Vec<Value>, first: Vec<(String, Value)>, lobby_updates: bool },
}

/// `{ ok, commandId, version, error?: {code, message} }` as JSON.
type CommandResult = Value;

fn refusal(engine: &Live, command: &Value, code: &str, message: &str) -> CommandResult {
    json!({"ok": false, "commandId": command.get("commandId").cloned().unwrap_or(Value::Null), "version": engine.state.version,
        "error": {"code": code, "message": message}, "events": []})
}

fn result_ok(result: &CommandResult) -> bool {
    result.get("ok").and_then(Value::as_bool) == Some(true)
}

fn result_error(result: &CommandResult) -> Option<String> {
    result.pointer("/error/message").and_then(Value::as_str).map(str::to_owned)
}

fn command_result(result: &CommandResult) -> Value {
    let mut message = Map::new();
    message.insert("type".to_owned(), json!("commandResult"));
    message.insert("commandId".to_owned(), result.get("commandId").cloned().unwrap_or(Value::Null));
    message.insert("ok".to_owned(), json!(result_ok(result)));
    if let Some(error) = result_error(result) {
        message.insert("error".to_owned(), json!(error));
    }
    message.insert("version".to_owned(), result.get("version").cloned().unwrap_or(Value::Null));
    Value::Object(message)
}

/// Apply one command, keeping the engine's state only when the engine answers (as the resident
/// match in `match_host::apply` does). Includes the authority's admission checks.
/// A command straight to the engine, as the tutorial's `engine.apply` calls.
pub(crate) fn engine_apply(tables: &Tables, engine: &mut Live, actor: &str, command: &Value) -> Result<CommandResult, Thrown> {
    run_command(tables, engine, actor, command)
}

fn run_command(tables: &Tables, engine: &mut Live, actor: &str, command: &Value) -> Result<CommandResult, Thrown> {
    if command.get("matchId").and_then(Value::as_str) != Some(engine.state.match_id.as_str()) {
        return Ok(refusal(engine, command, "match", "Match mismatch."));
    }
    let id = command.get("commandId").and_then(Value::as_str).unwrap_or_default();
    if !id.contains('-') || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Ok(refusal(engine, command, "illegal", "Invalid command ID."));
    }
    let parsed: MatchCommand = serde_json::from_value(command.clone()).map_err(|error| Thrown::Player(error.to_string()))?;
    if engine.recorder.as_ref().is_some_and(|recorder| recorder.failed) {
        return Err(Thrown::Player("Recording failed; restart the match server before continuing.".to_owned()));
    }
    let label = engine.recorder.as_ref().map(|_| action_label(engine, command));
    let version = engine.state.version;
    let mut trial = engine.engine(&tables.content);
    match trial.apply(actor, &parsed) {
        Ok(result) => {
            let result = serde_json::to_value(&result).map_err(internal)?;
            engine.state = *trial.state;
            engine.offers = trial.offers;
            if let Some(mut recorder) = engine.recorder.take() {
                let saved = if result_ok(&result) && engine.state.version != version { save_frame(tables, engine, &mut recorder, Some(actor), Some(command), label) } else { Ok(()) };
                recorder.failed = saved.is_err();
                engine.recorder = Some(recorder);
                saved.map_err(Thrown::Player)?;
            }
            Ok(result)
        }
        Err(failure @ EngineError::Unsupported(_)) => Ok(refusal(
            engine,
            command,
            "unsupported",
            &format!("This command is outside the Rust match engine's current coverage ({failure})."),
        )),
        Err(failure) => Err(Thrown::Player(failure.to_string())),
    }
}

fn make_command(engine: &Live, kind: &str, args: Value) -> Value {
    json!({"matchId": engine.state.match_id, "commandId": uuid(), "expectedVersion": engine.state.version, "kind": kind, "args": args})
}

/// The seat's undrawn submitted cards, in the state's key order (`Object.values(state.instances)`).
fn submitted(engine: &Live, seat: &str) -> Result<Vec<Value>, Thrown> {
    let Value::Object(instances) = serde_json::to_value(&engine.state.instances).map_err(internal)? else {
        return Ok(Vec::new());
    };
    Ok(instances
        .into_iter()
        .map(|(_, card)| card)
        .filter(|card| text(card, "ownerSeat") == Some(seat) && text(card, "zone") == Some("submitted"))
        .collect())
}

/// `savedOpening`.
pub(crate) fn saved_opening(engine: &Live, seat: &str, selected: &LoadedDeck) -> Result<Value, Thrown> {
    let cards = submitted(engine, seat)?;
    let mut used: Vec<String> = Vec::new();
    let title = selected.saved.get("title").and_then(Value::as_str).unwrap_or_default();
    let mut pick = |id: &str| -> Result<String, Thrown> {
        let card = cards
            .iter()
            .filter_map(|card| text(card, "id").filter(|instance| text(card, "definitionId") == Some(id) && !used.iter().any(|used| used == instance)))
            .next()
            .ok_or_else(|| Thrown::Player(format!("An opening card is missing from {title}.")))?;
        used.push(card.to_owned());
        Ok(card.to_owned())
    };
    let mut args = Map::new();
    args.insert("ambassadorId".to_owned(), json!(pick(&selected.ambassador)?));
    let others = selected.opening.iter().map(|id| pick(id)).collect::<Result<Vec<_>, _>>()?;
    args.insert("otherIds".to_owned(), json!(others));
    if let Some(secondary) = &selected.secondary {
        args.insert("secondaryAmbassadorId".to_owned(), json!(pick(secondary)?));
    }
    Ok(Value::Object(args))
}

/// The fresh state a table starts from (`new Engine(matchId, manifest, setups, seed)`).
fn fresh_state(manifest: &Value, match_id: &str, setups: &[Value], seed: f64) -> Result<MatchState, Thrown> {
    Engine::fresh_match_state(match_id, manifest, setups, seed).map_err(|error| Thrown::Player(error.to_string()))
}

/// `createPracticeEngine`'s result.
struct Practice {
    live: Live,
    decks: Vec<LoadedDeck>,
    setups: Vec<Value>,
}

/// `createPracticeEngine`: both saved decks set up and their openings selected. `private` gives the
/// match private entropy, after a check run without it when a deck is not bundled.
/// The tutorial deck: one Not Meant to Be makes room for a Diplomatic Advantage.
fn tutorial_deck(tables: &Tables, decks: &mut [LoadedDeck]) -> Result<(), Thrown> {
    let (spare, added) = (tables.practice_printing(1016)?, tables.practice_printing(309)?);
    let cards = decks.first_mut().and_then(|deck| deck.deck.get_mut("cards")).and_then(Value::as_array_mut).ok_or_else(|| internal("tutorial deck has no cards"))?;
    let entry = cards.iter_mut().find(|card| text(card, "definitionId") == Some(spare.as_str())).ok_or_else(|| internal("tutorial deck has no spare event"))?;
    let count = entry.get("count").and_then(Value::as_i64).unwrap_or_default();
    entry["count"] = json!(count - 1);
    cards.push(json!({"definitionId": added, "count": 1}));
    Ok(())
}

type DeckTweak = fn(&Tables, &mut [LoadedDeck]) -> Result<(), Thrown>;

/// `computer`: the computer player's id and hash for seat 2; a practice table is then recorded from its setup on.
#[expect(clippy::too_many_arguments, reason = "createPracticeEngine's own parameters plus the recorder's seat details")]
fn practice_engine(tables: &Tables, player_deck: &str, computer_deck: &str, name: &str, seed: f64, private: bool, tweak: Option<DeckTweak>, computer: Option<(String, String)>) -> Result<Practice, Thrown> {
    let race = |id: &str| tables.deck(id, false).and_then(|deck| text(&deck, "race").map(str::to_owned)).unwrap_or_default();
    let mut decks = vec![tables.load_deck(player_deck, &[&race(computer_deck)], false)?, tables.load_deck(computer_deck, &[&race(player_deck)], false)?];
    let saved_race = |deck: &LoadedDeck| text(&deck.saved, "race").unwrap_or_default().to_owned();
    if decks.first().map(saved_race) == decks.get(1).map(saved_race) {
        return Err(Thrown::Player("Players must use different factions. Choose a deck from another faction.".to_owned()));
    }
    let mut key: Vec<&str> = Vec::new();
    for deck in &decks {
        for id in deck.saved.get("requiredPackages").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
            if !tables.default_selection.iter().any(|default| default == id) && !key.contains(&id) {
                key.push(id);
            }
        }
    }
    // shortcut: only Phase 3 packages have a manifest here; a deck needing another is refused until package resolution moves to Rust.
    let manifest = tables.validation_manifests.get(&key.join(",")).ok_or_else(|| Thrown::Player("This deck needs rules packages this server cannot start yet.".to_owned()))?;
    if let Some(error) = manifest.get("error").and_then(Value::as_str) {
        return Err(Thrown::Player(error.to_owned()));
    }
    let setups: Vec<Value> = decks
        .iter()
        .enumerate()
        .map(|(index, deck)| {
            let title = text(&deck.saved, "title").unwrap_or_default();
            let display = if index == 0 { name.to_owned() } else { format!("Computer · {title}") };
            json!({"seatId": format!("seat-{}", index + 1), "factionId": format!("practice-{}", index + 1), "race": deck.saved.get("race"),
                "designations": deck.saved.get("designations"), "displayName": display})
        })
        .collect();
    let mut state = Engine::fresh_match_state(&uuid(), manifest, &setups, seed).map_err(|error| Thrown::Player(error.to_string()))?;
    if private {
        if decks.iter().any(|deck| !is_bundled(tables, &deck.saved)) {
            practice_engine(tables, player_deck, computer_deck, name, seed, false, None, None)?;
        }
        // As at a shared table: private entropy, so card ids and hidden references tell the player nothing.
        let key: [u8; 32] = rand::random();
        state.private_random = Some(PrivateRandomState {
            algorithm: PrivateRandomStateAlgorithm::HmacSha256CounterV1,
            key: key.iter().map(|byte| format!("{byte:02x}")).collect(),
            counter: 0,
        });
    }
    if let Some(tweak) = tweak {
        tweak(tables, &mut decks)?;
    }
    let mut live = Live::new(state);
    if let Some((player_id, player_hash)) = computer {
        let seats = decks
            .iter()
            .enumerate()
            .map(|(index, deck)| RecordSeat {
                seat_id: format!("seat-{}", index + 1),
                controller: if index == 0 { "human" } else { "computer" },
                deck_name: text(&deck.saved, "title").map(str::to_owned),
                deck_selection_id: text(&deck.saved, "id").map(str::to_owned),
                computer_player_id: (index == 1).then(|| player_id.clone()),
                computer_player_hash: (index == 1).then(|| player_hash.clone()),
            })
            .collect();
        record(tables, &mut live, seats)?;
    }
    let seat_of = |index: usize| format!("seat-{}", index + 1);
    let title_of = |deck: &LoadedDeck| text(&deck.saved, "title").unwrap_or_default().to_owned();
    for (index, deck) in decks.iter().enumerate() {
        let problem = live.engine(&tables.content).validate_deck(&seat_of(index), &deck.deck).map_err(|error| Thrown::Player(error.to_string()))?;
        if let Some(problem) = problem {
            return Err(Thrown::Player(format!("{}: {problem}", title_of(deck))));
        }
    }
    let mut serial = 0;
    let mut apply = |live: &mut Live, seat: &str, kind: &str, args: Value| -> Result<(), Thrown> {
        serial += 1;
        let command = json!({"matchId": live.state.match_id, "commandId": format!("practice-setup-{serial}"), "expectedVersion": live.state.version, "kind": kind, "args": args});
        let result = run_command(tables, live, seat, &command)?;
        if result_ok(&result) { Ok(()) } else { Err(Thrown::Player(result_error(&result).unwrap_or_else(|| "Could not set up this deck pairing.".to_owned()))) }
    };
    for (index, deck) in decks.iter().enumerate() {
        apply(&mut live, &seat_of(index), "acknowledge", json!({}))?;
        apply(&mut live, &seat_of(index), "submitDeck", json!({"deck": deck.deck}))?;
    }
    for (index, deck) in decks.iter().enumerate() {
        let seat = seat_of(index);
        let hand = live.project(&tables.content, &seat)?.get("hand").and_then(Value::as_array).cloned().unwrap_or_default();
        let mut used: Vec<String> = Vec::new();
        let mut select = |id: &str| -> Result<String, Thrown> {
            let card = hand.iter().find(|card| text(card, "definitionId") == Some(id) && !used.iter().any(|used| Some(used.as_str()) == text(card, "viewRef")));
            let reference = card.and_then(|card| text(card, "viewRef")).ok_or_else(|| Thrown::Player(format!("The saved opening is unavailable for {}.", title_of(deck))))?;
            used.push(reference.to_owned());
            Ok(reference.to_owned())
        };
        let mut args = Map::new();
        args.insert("ambassadorId".to_owned(), json!(select(&deck.ambassador)?));
        let others = deck.opening.iter().map(|id| select(id)).collect::<Result<Vec<_>, _>>()?;
        args.insert("otherIds".to_owned(), json!(others));
        if let Some(secondary) = &deck.secondary {
            args.insert("secondaryAmbassadorId".to_owned(), json!(select(secondary)?));
        }
        apply(&mut live, &seat, "selectOpening", Value::Object(args))?;
    }
    Ok(Practice { live, decks, setups })
}

fn setups(seats: &[Seat]) -> Vec<Value> {
    seats
        .iter()
        .map(|seat| {
            json!({"seatId": seat.seat_id, "race": seat.race, "factionId": format!("{}-{}", seat.race.to_lowercase(), seat.seat_id),
                "designations": seat.designations, "displayName": seat.display_name})
        })
        .collect()
}

/// A computer seat for this lobby's next number, on a race's starter or on a saved deck.
fn computer_seat(tables: &Tables, lobby: &Lobby, race_choice: Option<&str>, deck_choice: Option<&str>, player: Option<&str>) -> Result<Seat, String> {
    let claim = deck_choice.map(|id| tables.deck_faction_claim(id, false)).transpose()?;
    let race = match &claim {
        Some(claim) => claim.race.clone(),
        None => assert_playable_race(race_choice.unwrap_or_default())?,
    };
    let player = tables.player(player.unwrap_or(&tables.default_player), None)?;
    let number = lobby.seats.iter().filter_map(Seat::number).max().unwrap_or(0) + 1;
    let seat = Seat {
        token: format!("computer-{}", uuid()),
        seat_id: format!("seat-{number}"),
        display_name: format!("Computer · {}", claim.as_ref().map_or(race.as_str(), |claim| claim.faction_label.as_str())),
        designations: claim.as_ref().map(|claim| claim.designations.clone()).unwrap_or_default(),
        computer: true,
        acknowledged: true,
        deck: if deck_choice.is_some() { None } else { Some(tables.default_deck(&race)) },
        human_deck_id: None,
        computer_deck_id: deck_choice.map(str::to_owned),
        opening_recipe: None,
        computer_policy: Some("heuristic".to_owned()),
        computer_player_id: player.definition.get("id").and_then(Value::as_str).map(str::to_owned),
        computer_player_hash: Some(player.hash.clone()),
        deck_name: deck_choice.and_then(|id| tables.deck(id, false)).and_then(|deck| deck.get("title").and_then(Value::as_str).map(str::to_owned)),
        deck_selection_id: None,
        race,
    };
    let others: Vec<FactionSeat<'_>> = lobby.seats.iter().map(Seat::faction).collect();
    lobby.assert_race_room(&seat.race, None)?;
    tables.assert_faction_seat(&seat.faction(), &others)?;
    Ok(seat)
}

/// `shortCode`: six hex digits of a fresh UUID, upper case.
fn short_code() -> String {
    uuid::Uuid::new_v4().simple().to_string().chars().take(6).collect::<String>().to_uppercase()
}

impl Gateway {
    pub fn new(tables: Arc<Tables>, store: Arc<MatchStore>) -> Self {
        let ice = crate::social::ice_servers(std::env::var("B5_ICE_SERVERS").ok().as_deref());
        Self { tables, store, ice, sessions: HashMap::new(), lobbies: Vec::new(), token_lobby: HashMap::new(), code_lobby: HashMap::new(), presence: Presence::default() }
    }

    /// `openSession` with the account's game token.
    pub fn open_session(&mut self, display_name: &str, token: &str) {
        self.sessions.insert(token.to_owned(), display_name.to_owned());
    }

    /// `GET /practice/decks`: the deck summaries with each available deck's faction label.
    pub fn practice_decks(&self) -> Value {
        self.tables.practice_decks()
    }

    /// `refreshDeckChoices`: a fresh lobby view for each human at a table that has not started.
    pub fn refresh_deck_choices(&self) -> Vec<(String, Value)> {
        let mut messages = Vec::new();
        for (index, lobby) in self.lobbies.iter().enumerate() {
            if lobby.engine.is_some() {
                continue;
            }
            for seat in lobby.seats.iter().filter(|seat| seat.controller() == "human") {
                match self.lobby_message(index, &seat.token) {
                    Ok(message) => messages.push((seat.token.clone(), message)),
                    Err(error) => eprintln!("Deck choices could not refresh {error:?}"),
                }
            }
        }
        messages
    }

    pub fn tables(&self) -> &Arc<Tables> {
        &self.tables
    }

    pub fn ensure_session(&mut self, token: &str, display_name: &str) {
        self.sessions.entry(token.to_owned()).or_insert_with(|| display_name.to_owned());
    }

    /// The private table a join with `code` would seat a new player at: not started and not full.
    fn open_table(&self, code: &str) -> Option<&Lobby> {
        let lobby = self.code_lobby.get(code).and_then(|id| self.lobby_index(id)).and_then(|index| self.lobbies.get(index))?;
        let open = !lobby.practice
            && !lobby.lab
            && !lobby.roster_locked
            && matches!(lobby.status(), None | Some(Status::Setup))
            && i64::try_from(lobby.seats.len()).unwrap_or(i64::MAX) < lobby.capacity.unwrap_or(2);
        open.then_some(lobby)
    }

    /// A player away from the table socket is in the menu, whatever seat they keep.
    fn activity(&self, token: &str, connected: bool) -> &'static str {
        let lobby = self.lobby_for(token).and_then(|index| self.lobbies.get(index)).filter(|_| connected);
        presence::activity(lobby.map(|lobby| (lobby.status(), lobby.humans().len(), lobby.private_code.is_some())))
    }

    /// `POST /presence`: marks the caller active in the menu; answers the other active players
    /// and the invitations waiting for the caller.
    pub fn presence(&mut self, token: &str, name: &str, connected: &dyn Fn(&str) -> bool) -> Value {
        let now = now_ms();
        self.ensure_session(token, name);
        self.presence.seen(token, now);
        let mut users: Vec<(String, &'static str)> = self
            .sessions
            .iter()
            .filter(|(other, _)| other.as_str() != token)
            .filter_map(|(other, name)| {
                let at_table = connected(other);
                self.presence.active(other, at_table, now).then(|| (name.clone(), self.activity(other, at_table)))
            })
            .collect();
        users.sort();
        let mut waiting = std::mem::take(&mut self.presence);
        let invites = waiting.invites_for(token, now, &|code| self.open_table(code).is_some_and(|lobby| lobby.seat_index(token).is_none()));
        self.presence = waiting;
        let users: Vec<Value> = users.into_iter().map(|(name, activity)| json!({"name": name, "activity": activity})).collect();
        json!({"users": users, "invites": invites})
    }

    /// `POST /presence/invite`: invite a player who is in the menu to the caller's open private table.
    pub fn invite(&mut self, token: &str, to: &str, connected: &dyn Fn(&str) -> bool) -> Result<(), String> {
        let now = now_ms();
        let code = self
            .lobby_for(token)
            .and_then(|index| self.lobbies.get(index))
            .filter(|lobby| connected(token) && lobby.seat_index(token).is_some())
            .and_then(|lobby| lobby.private_code.clone())
            .filter(|code| self.open_table(code).is_some())
            .ok_or("Invite players from an open private table.")?;
        let target = self
            .sessions
            .iter()
            .find(|(other, name)| name.as_str() == to && other.as_str() != token)
            .map(|(other, _)| other.clone())
            .filter(|other| self.presence.active(other, false, now) && self.activity(other, connected(other)) == "menu")
            .ok_or("That player is no longer in the menu.")?;
        let from = self.sessions.get(token).cloned().unwrap_or_default();
        self.presence.invite(&target, &from, &code, now);
        Ok(())
    }

    fn lobby_index(&self, id: &str) -> Option<usize> {
        self.lobbies.iter().position(|lobby| lobby.id == id)
    }

    fn lobby_for(&self, token: &str) -> Option<usize> {
        self.token_lobby.get(token).and_then(|id| self.lobby_index(id))
    }

    fn by_match(&self, match_id: &str) -> Option<usize> {
        self.lobbies.iter().position(|lobby| lobby.match_id.as_deref() == Some(match_id))
    }

    /// `standardAccountCanAccess`.
    pub fn standard_account_can_access(&self, token: &str) -> bool {
        self.lobby_for(token).and_then(|index| self.lobbies.get(index)).is_none_or(|lobby| !lobby.lab && (lobby.practice || lobby.private_code.is_some()))
    }

    fn require_lobby(&self, token: &str, lobby_id: &str) -> Result<usize, Thrown> {
        self.lobby_index(lobby_id)
            .filter(|index| self.lobbies.get(*index).is_some_and(|lobby| lobby.seat_index(token).is_some()))
            .ok_or_else(|| Thrown::Player("You are not seated at this table.".to_owned()))
    }

    fn lobby(&mut self, index: usize) -> Result<&mut Lobby, Thrown> {
        self.lobbies.get_mut(index).ok_or_else(|| internal("lobby disappeared"))
    }

    /// The seat projections of a started match.
    fn projections(&self, index: usize) -> Result<Vec<(String, Value)>, Thrown> {
        let Some(lobby) = self.lobbies.get(index) else { return Ok(Vec::new()) };
        let (Some(engine), Some(match_id)) = (&lobby.engine, &lobby.match_id) else { return Ok(Vec::new()) };
        if lobby.lab {
            let seat_id = lobby.lab_view_seat().or_else(|| lobby.seats.first().map(|seat| seat.seat_id.as_str()));
            let Some((seat_id, token)) = seat_id.and_then(|seat_id| lobby.seats.iter().find(|seat| seat.seat_id == seat_id).map(|seat| (seat_id, &seat.token))) else {
                return Ok(Vec::new());
            };
            let observation = engine.project(&self.tables.content, seat_id)?;
            return Ok(vec![(token.clone(), json!({"type": "projection", "matchId": match_id, "sequence": engine.state.sequence, "observation": observation}))]);
        }
        lobby
            .seats
            .iter()
            .filter(|seat| !seat.computer)
            .map(|seat| {
                let observation = tutorial::observation(&self.tables, engine, &seat.seat_id)?;
                let mut message = json!({"type": "projection", "matchId": match_id, "sequence": engine.state.sequence, "observation": observation});
                if let (Some(view), Some(fields)) = (tutorial::view(&self.tables, engine)?, message.as_object_mut()) {
                    fields.insert("tutorial".to_owned(), view);
                }
                Ok((seat.token.clone(), message))
            })
            .collect()
    }

    fn lobby_view(&self, index: usize, token: &str) -> Result<Value, Thrown> {
        let lobby = self.lobbies.get(index).ok_or_else(|| internal("lobby disappeared"))?;
        let tables = &self.tables;
        let engine = lobby.engine.as_ref();
        let mut view = Map::new();
        view.insert("lobbyId".to_owned(), json!(lobby.id));
        if engine.is_none() {
            view.insert("computerPlayers".to_owned(), tables.player_choices());
            let decks = tables
                .deck_choices()
                .into_iter()
                .map(|(id, title, race)| {
                    let claim = tables.deck_faction_claim(&id, false)?;
                    Ok(json!({"id": id, "title": title, "race": race, "factionKey": claim.faction_key, "factionLabel": claim.faction_label}))
                })
                .collect::<Result<Vec<_>, String>>()?;
            view.insert("computerDecks".to_owned(), Value::Array(decks));
        }
        let capacity = lobby.capacity.unwrap_or(i64::try_from(lobby.seats.len()).unwrap_or(0));
        view.insert("capacity".to_owned(), json!(capacity));
        if let Some(host) = lobby.seats.first() {
            view.insert("hostSeatId".to_owned(), json!(host.seat_id));
        }
        view.insert("rosterLocked".to_owned(), json!(engine.is_some()));
        let status = match lobby.status() {
            Some(Status::Finished) => "finished",
            Some(Status::Playing) => "playing",
            Some(Status::Setup) | None => "open",
        };
        view.insert("status".to_owned(), json!(status));
        view.insert("matchId".to_owned(), json!(lobby.match_id));
        view.insert("manifestHash".to_owned(), engine.map_or(Value::Null, |engine| json!(engine.state.manifest.manifest_hash)));
        let race_title = lobby.race_teams.map(|RaceTeams { power, lead }| format!("Race against race · {power} power to win · Major Victory lead {lead}"));
        let title = if let Some(title) = &race_title {
            title.as_str()
        } else if engine.is_some_and(|engine| engine.state.tutorial.is_some()) {
            "Published original · guided tutorial"
        } else if lobby.seats.iter().any(|seat| seat.computer_policy.as_deref() == Some("heuristic")) {
            "Published original · saved deck modules"
        } else {
            "Published original + Phase 3 politics modules"
        };
        view.insert("rulesTitle".to_owned(), json!(title));
        if let Some(RaceTeams { power, lead }) = lobby.race_teams {
            view.insert("raceTeams".to_owned(), json!({"power": power, "lead": lead, "problem": lobby.race_problem()}));
        }
        view.insert("privateCode".to_owned(), json!(lobby.private_code));
        view.insert("practice".to_owned(), json!(lobby.practice));
        view.insert("lab".to_owned(), json!(lobby.lab));
        let note = engine.and_then(|engine| engine.state.lab_note.clone()).filter(|note| !note.is_empty());
        view.insert("labNote".to_owned(), if lobby.lab { json!(note.unwrap_or_else(|| "Mechanic lab".to_owned())) } else { Value::Null });
        view.insert("unavailablePresets".to_owned(), tables.unavailable_presets.clone());
        let mut seats = Vec::new();
        for seat in &lobby.seats {
            let claim = tables.seat_faction_claim(&seat.faction())?;
            let own = seat.token == token;
            let mut entry = Map::new();
            entry.insert("seatId".to_owned(), json!(seat.seat_id));
            entry.insert("displayName".to_owned(), json!(seat.display_name));
            entry.insert("race".to_owned(), json!(seat.race));
            entry.insert("factionKey".to_owned(), json!(claim.faction_key));
            entry.insert("factionLabel".to_owned(), json!(claim.faction_label));
            entry.insert("designations".to_owned(), json!(seat.designations));
            let ready = match engine {
                Some(engine) => engine.state.decks_submitted.get(seat.seat_id.as_str()).copied().unwrap_or(false),
                None => seat.deck.is_some() || seat.human_deck_id.is_some(),
            };
            entry.insert("deckReady".to_owned(), json!(ready));
            let acknowledged = engine.and_then(|engine| engine.state.acknowledged.get(seat.seat_id.as_str()).copied()).unwrap_or(false);
            entry.insert("acknowledged".to_owned(), json!(acknowledged));
            entry.insert("controller".to_owned(), json!(seat.controller()));
            if let Some(id) = &seat.computer_deck_id {
                entry.insert("computerDeckId".to_owned(), json!(id));
            }
            if let Some(name) = seat.deck_name.as_ref().filter(|_| seat.computer || own) {
                entry.insert("deckTitle".to_owned(), json!(name));
            }
            if let Some(id) = seat.human_deck_id.as_ref().filter(|_| own) {
                entry.insert("humanDeckId".to_owned(), json!(id));
            }
            if let Some(recipe) = seat.opening_recipe.as_ref().filter(|_| own) {
                entry.insert("openingRecipe".to_owned(), recipe.clone());
            }
            if let Some(id) = &seat.computer_player_id {
                entry.insert("computerPlayerId".to_owned(), json!(id));
                let player = tables.player(id, seat.computer_player_hash.as_deref())?;
                entry.insert("computerPlayerTitle".to_owned(), player.definition.get("title").cloned().unwrap_or(Value::Null));
            }
            seats.push(Value::Object(entry));
        }
        view.insert("seats".to_owned(), Value::Array(seats));
        let you = match lobby.lab_view_seat().filter(|_| lobby.lab) {
            Some(viewed) => Some(viewed),
            None => lobby.seats.iter().find(|seat| seat.token == token).map(|seat| seat.seat_id.as_str()),
        };
        view.insert("you".to_owned(), json!(you));
        view.insert("deckErrors".to_owned(), json!({}));
        Ok(Value::Object(view))
    }

    fn lobby_message(&self, index: usize, token: &str) -> Result<Value, Thrown> {
        Ok(json!({"type": "lobby", "lobby": self.lobby_view(index, token)?}))
    }

    /// Chat history and the table-call roster for a seated human at a chat-eligible table.
    fn social_restore(&self, index: usize, token: &str) -> Result<Vec<Value>, Thrown> {
        let Some(lobby) = self.lobbies.get(index) else { return Ok(Vec::new()) };
        let (Some(match_id), Some(seat)) = (&lobby.match_id, lobby.seats.iter().find(|seat| seat.token == token)) else {
            return Ok(Vec::new());
        };
        if lobby.engine.is_none() || !lobby.chat_eligible() {
            return Ok(Vec::new());
        }
        let mut out = vec![json!({"type": "chatHistory", "matchId": match_id, "messages": lobby.social.chat.history_for(&seat.seat_id)})];
        if !seat.computer {
            let peers = lobby.social.voice_peers(&lobby.humans(), match_id, &self.ice, None)?;
            out.extend(peers.into_iter().filter(|(target, _)| *target == seat.token).map(|(_, message)| message));
        }
        Ok(out)
    }

    /// `persist`: the save Node and Rust both resume from. Unstarted tables are not saved.
    fn persist(&self, index: usize) -> Result<(), Thrown> {
        let Some(lobby) = self.lobbies.get(index) else { return Ok(()) };
        let (Some(engine), Some(match_id)) = (&lobby.engine, &lobby.match_id) else { return Ok(()) };
        let seats: Vec<Value> = lobby
            .seats
            .iter()
            .map(|seat| {
                let mut entry = Map::new();
                entry.insert("token".to_owned(), json!(seat.token));
                entry.insert("seatId".to_owned(), json!(seat.seat_id));
                entry.insert("displayName".to_owned(), json!(seat.display_name));
                entry.insert("race".to_owned(), json!(seat.race));
                entry.insert("designations".to_owned(), json!(seat.designations));
                entry.insert("controller".to_owned(), json!(seat.controller()));
                let optional = [
                    ("computerPolicy", seat.computer_policy.as_ref().map(|value| json!(value))),
                    ("computerPlayerId", seat.computer_player_id.as_ref().map(|value| json!(value))),
                    ("computerPlayerHash", seat.computer_player_hash.as_ref().map(|value| json!(value))),
                    ("computerDeckId", seat.computer_deck_id.as_ref().map(|value| json!(value))),
                    ("humanDeckId", seat.human_deck_id.as_ref().map(|value| json!(value))),
                    ("openingRecipe", seat.opening_recipe.clone()),
                    ("deckSelectionId", seat.deck_selection_id.as_ref().map(|value| json!(value))),
                    ("deckName", seat.deck_name.as_ref().map(|value| json!(value))),
                    ("resolvedDeck", seat.deck_selection_id.as_ref().and(seat.deck.clone())),
                    ("relations", engine.grudges.get(&seat.seat_id).cloned()),
                ];
                for (key, value) in optional {
                    if let Some(value) = value {
                        entry.insert(key.to_owned(), value);
                    }
                }
                Value::Object(entry)
            })
            .collect();
        let saved = Saved {
            match_id: match_id.clone(),
            version: engine.state.version,
            snapshot: serde_json::to_string(&engine.state).map_err(internal)?,
            lobby_id: Some(lobby.id.clone()),
            seats: Some(Value::Array(seats).to_string()),
            private_code: lobby.private_code.clone(),
        };
        self.store.save(&saved).map_err(internal)?;
        self.store.append(match_id, engine.state.sequence, &json!({"version": engine.state.version}).to_string()).map_err(internal)
    }

    /// `resume`: whether the match is in memory at least at its saved version.
    fn resume(&mut self, match_id: &str) -> Result<bool, Thrown> {
        if let Some(lobby) = self.by_match(match_id).and_then(|index| self.lobbies.get(index))
            && let Some(engine) = &lobby.engine
        {
            let version = engine.state.version;
            return Ok(self.store.load(match_id).map_err(internal)?.is_some_and(|saved| version >= saved.version));
        }
        match self.store.load(match_id).map_err(internal)? {
            Some(saved) => self.hydrate(saved),
            None => Ok(false),
        }
    }

    fn resume_by_private_code(&mut self, code: &str) -> Result<bool, Thrown> {
        let Some(saved) = self.store.load_by_private_code(code).map_err(internal)? else { return Ok(false) };
        if self.by_match(&saved.match_id).is_some() {
            return Ok(true);
        }
        self.hydrate(saved)
    }

    /// `hydrateLobby`: the saved roster and state back in memory. Capacity and manual start are not saved.
    fn hydrate(&mut self, saved: Saved) -> Result<bool, Thrown> {
        let seats: Vec<Value> = saved.seats.as_deref().map(serde_json::from_str).transpose().map_err(internal)?.unwrap_or_default();
        let Some(lobby_id) = saved.lobby_id.clone().filter(|_| !seats.is_empty()) else { return Ok(false) };
        for seat in &seats {
            if text(seat, "computerPolicy") == Some("heuristic") {
                self.tables.player(text(seat, "computerPlayerId").unwrap_or(&self.tables.default_player), text(seat, "computerPlayerHash"))?;
            }
        }
        let state: MatchState = serde_json::from_str(&saved.snapshot).map_err(internal)?;
        let snapshot: Value = serde_json::from_str(&saved.snapshot).map_err(internal)?;
        let owned = |seat: &Value, key: &str| text(seat, key).map(str::to_owned);
        let saved_seats = seats;
        let seats: Vec<Seat> = saved_seats
            .iter()
            .map(|seat| {
                let seat_id = owned(seat, "seatId").unwrap_or_default();
                let submitted = snapshot.get("submittedDeckLists").and_then(|lists| lists.get(&seat_id)).cloned();
                Seat {
                    token: owned(seat, "token").unwrap_or_default(),
                    display_name: owned(seat, "displayName").unwrap_or_default(),
                    race: owned(seat, "race").unwrap_or_default(),
                    designations: seat.get("designations").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect(),
                    computer: text(seat, "controller") == Some("computer"),
                    acknowledged: snapshot.pointer(&format!("/acknowledged/{seat_id}")) == Some(&Value::Bool(true)),
                    deck: submitted.or_else(|| seat.get("resolvedDeck").cloned()),
                    human_deck_id: owned(seat, "humanDeckId"),
                    computer_deck_id: owned(seat, "computerDeckId"),
                    opening_recipe: seat.get("openingRecipe").cloned(),
                    computer_policy: owned(seat, "computerPolicy"),
                    computer_player_id: owned(seat, "computerPlayerId"),
                    computer_player_hash: owned(seat, "computerPlayerHash"),
                    deck_name: owned(seat, "deckName"),
                    deck_selection_id: owned(seat, "deckSelectionId"),
                    seat_id,
                }
            })
            .collect();
        let mut lobby = Lobby::new(lobby_id.clone(), seats);
        lobby.match_id = Some(saved.match_id.clone());
        lobby.private_code = saved.private_code.clone();
        lobby.practice = saved.private_code.is_none() && lobby.seats.iter().any(|seat| seat.computer);
        lobby.lab = state.lab == Some(true);
        // The saved rules decide, not today's.
        lobby.race_teams = (state.manifest.mechanism_owners.victories == "race-teams")
            .then_some(RaceTeams { power: state.manifest.victory_power, lead: state.manifest.major_margin });
        let mut live = Live::new(state);
        live.grudges = saved_seats.iter().filter_map(|seat| Some((text(seat, "seatId")?.to_owned(), seat.get("relations")?.clone()))).collect();
        record(&self.tables, &mut live, RecordSeat::from_seats(&lobby.seats))?;
        let version = live.state.version;
        lobby.engine = Some(live);
        for seat in &lobby.seats {
            self.token_lobby.insert(seat.token.clone(), lobby_id.clone());
            self.sessions.entry(seat.token.clone()).or_insert_with(|| seat.display_name.clone());
        }
        if let Some(code) = &lobby.private_code {
            self.code_lobby.insert(code.clone(), lobby_id);
        }
        self.lobbies.push(lobby);
        Ok(version >= saved.version)
    }

    fn rebind_token(&mut self, token: &str) {
        if self.sessions.contains_key(token) && self.token_lobby.contains_key(token) {
            return;
        }
        let found = self.lobbies.iter().find_map(|lobby| lobby.seats.iter().find(|seat| seat.token == token).map(|seat| (lobby.id.clone(), seat.display_name.clone())));
        if let Some((lobby_id, name)) = found {
            self.ensure_session(token, &name);
            self.token_lobby.insert(token.to_owned(), lobby_id);
        }
    }

    /// `selectFactionDeck`.
    fn select_faction_deck(&mut self, index: usize, seat_index: usize, id: &str) -> Result<(), String> {
        let tables = self.tables.clone();
        let lobby = self.lobbies.get_mut(index).ok_or("lobby disappeared")?;
        let claim = tables.deck_faction_claim(id, false)?;
        let seat = lobby.seats.get(seat_index).ok_or("seat disappeared")?;
        let computer = seat.computer;
        let selected = tables.load_deck(id, &lobby.other_races(seat_index), false)?;
        let candidate = FactionSeat {
            race: &claim.race,
            designations: &claim.designations,
            deck_id: if computer { seat.human_deck_id.as_deref().or(Some(id)) } else { Some(id) },
        };
        lobby.assert_race_room(&claim.race, Some(seat_index))?;
        tables.assert_faction_seat(&candidate, &lobby.others(seat_index))?;
        let seat = lobby.seats.get_mut(seat_index).ok_or("seat disappeared")?;
        seat.race = claim.race.clone();
        seat.designations = claim.designations.clone();
        if computer {
            seat.computer_deck_id = Some(id.to_owned());
            seat.display_name = format!("Computer · {}", claim.faction_label);
        } else {
            seat.human_deck_id = Some(id.to_owned());
        }
        seat.deck = None;
        seat.deck_name = selected.saved.get("title").and_then(Value::as_str).map(str::to_owned);
        seat.opening_recipe = None;
        seat.acknowledged = computer;
        Ok(())
    }

    /// `ensureEngine`: start the match once the roster is complete.
    fn ensure_engine(&mut self, index: usize) -> Result<(), Thrown> {
        let tables = self.tables.clone();
        let lobby = self.lobby(index)?;
        if lobby.engine.is_some() || lobby.seats.len() < 2 || (lobby.manual_start && !lobby.roster_locked) {
            return Ok(());
        }
        for seat_index in 0..lobby.seats.len() {
            if let Some(seat) = lobby.seats.get(seat_index) {
                tables.assert_faction_seat(&seat.faction(), &lobby.others(seat_index))?;
            }
        }
        if let Some(problem) = lobby.race_problem() {
            return Err(Thrown::Player(problem));
        }
        let manifest = tables.table_manifest(lobby.race_teams);
        let mut selected: Vec<(usize, LoadedDeck)> = Vec::new();
        for (seat_index, seat) in lobby.seats.iter().enumerate() {
            if let Some(id) = seat.computer_deck_id.as_ref().or(seat.human_deck_id.as_ref()) {
                selected.push((seat_index, tables.load_deck(id, &lobby.other_races(seat_index), true)?));
            }
        }
        // shortcut: one package selection (the Phase 3 selection, which holds every bundled deck's packages);
        // a library deck needing another package is refused until package resolution moves to Rust.
        let packages: Vec<&str> = manifest.get("packages").and_then(Value::as_array).into_iter().flatten().filter_map(|package| text(package, "id")).collect();
        for (_, deck) in &selected {
            let required = deck.saved.get("requiredPackages").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str);
            if required.into_iter().any(|id| !packages.contains(&id)) {
                return Err(Thrown::Player("This deck needs rules packages this server cannot start yet.".to_owned()));
            }
        }
        let setups = setups(&lobby.seats);
        let match_id = uuid();
        if selected.iter().any(|(_, deck)| !is_bundled(&tables, &deck.saved)) {
            let mut preview = Live::new(fresh_state(&manifest, &match_id, &setups, 11.0)?);
            for (seat_index, deck) in &selected {
                let seat_id = lobby.seats.get(*seat_index).map(|seat| seat.seat_id.clone()).unwrap_or_default();
                let title = deck.saved.get("title").and_then(Value::as_str).unwrap_or_default().to_owned();
                let apply = |preview: &mut Live, kind: &str, args: Value| -> Result<(), Thrown> {
                    let command = json!({"matchId": match_id, "kind": kind, "commandId": format!("{seat_id}-{kind}"), "expectedVersion": preview.state.version, "args": args});
                    let result = run_command(&tables, preview, &seat_id, &command)?;
                    if result_ok(&result) {
                        Ok(())
                    } else {
                        Err(Thrown::Player(format!("{title}: {}", result_error(&result).unwrap_or_else(|| "Invalid setup.".to_owned()))))
                    }
                };
                apply(&mut preview, "acknowledge", json!({}))?;
                apply(&mut preview, "submitDeck", json!({"deck": deck.deck}))?;
                let opening = saved_opening(&preview, &seat_id, deck)?;
                apply(&mut preview, "selectOpening", opening)?;
            }
            let unselected = selected.iter().any(|(seat_index, _)| {
                lobby.seats.get(*seat_index).is_some_and(|seat| !preview.state.openings_selected.get(seat.seat_id.as_str()).copied().unwrap_or(false))
            });
            if unselected {
                return Err(Thrown::Player("The saved decks require an additional setup choice.".to_owned()));
            }
        }
        for (seat_index, deck) in &selected {
            if let Some(seat) = lobby.seats.get_mut(*seat_index) {
                seat.deck = Some(deck.deck.clone());
                seat.deck_name = deck.saved.get("title").and_then(Value::as_str).map(str::to_owned);
                seat.deck_selection_id = deck.saved.get("id").and_then(Value::as_str).map(str::to_owned);
                let mut recipe = Map::new();
                recipe.insert("ambassadorDefinitionId".to_owned(), json!(deck.ambassador));
                recipe.insert("otherDefinitionIds".to_owned(), json!(deck.opening));
                if let Some(secondary) = &deck.secondary {
                    recipe.insert("secondaryDefinitionId".to_owned(), json!(secondary));
                }
                seat.opening_recipe = Some(Value::Object(recipe));
            }
        }
        // Production tables get private entropy; the state keeps its own random sequence afterwards.
        let seed = f64::from(rand::random::<u32>());
        let mut state = fresh_state(&manifest, &match_id, &setups, seed)?;
        let key: [u8; 32] = rand::random();
        state.private_random = Some(PrivateRandomState {
            algorithm: PrivateRandomStateAlgorithm::HmacSha256CounterV1,
            key: key.iter().map(|byte| format!("{byte:02x}")).collect(),
            counter: 0,
        });
        let mut engine = Live::new(state);
        record(&tables, &mut engine, RecordSeat::from_seats(&lobby.seats))?;
        let setup = |engine: &mut Live, seat_id: &str, kind: &str, args: Value| -> Result<(), Thrown> {
            let command = make_command(engine, kind, args);
            let result = run_command(&tables, engine, seat_id, &command)?;
            if result_ok(&result) { Ok(()) } else { Err(Thrown::Player(result_error(&result).unwrap_or_else(|| "Could not prepare the seat.".to_owned()))) }
        };
        for (seat_index, seat) in lobby.seats.iter().enumerate() {
            if seat.computer {
                let mut args = Map::new();
                args.insert("autoDeclineOptional".to_owned(), json!(true));
                let ambassador = seat.opening_recipe.as_ref().and_then(|recipe| text(recipe, "ambassadorDefinitionId"));
                if ambassador == Some("owner:1692") && seat.computer_player_id.is_some() {
                    args.insert("promptConflictInfluence".to_owned(), json!(true));
                }
                setup(&mut engine, &seat.seat_id, "setPreference", Value::Object(args))?;
            }
            if seat.acknowledged {
                setup(&mut engine, &seat.seat_id, "acknowledge", json!({}))?;
            }
            if let Some(deck) = seat.deck.as_ref().filter(|_| seat.acknowledged) {
                setup(&mut engine, &seat.seat_id, "submitDeck", json!({"deck": deck}))?;
            }
            if seat.computer && seat.deck.is_some() {
                let args = match selected.iter().find(|(index, _)| *index == seat_index) {
                    Some((_, deck)) => saved_opening(&engine, &seat.seat_id, deck)?,
                    None => choose_opening(&tables, &engine, &seat.seat_id, &seat.race)?,
                };
                let command = make_command(&engine, "selectOpening", args);
                let result = run_command(&tables, &mut engine, &seat.seat_id, &command)?;
                if !result_ok(&result) {
                    let fallback = if selected.iter().any(|(index, _)| *index == seat_index) {
                        "Invalid computer opening".to_owned()
                    } else {
                        format!("Could not select the {} opening.", seat.race)
                    };
                    return Err(Thrown::Player(result_error(&result).unwrap_or(fallback)));
                }
            }
        }
        lobby.engine = Some(engine);
        lobby.match_id = Some(match_id);
        Ok(())
    }

    /// Run a seat's command on the lobby's match.
    fn command(&mut self, index: usize, seat_id: &str, command: &Value) -> Result<CommandResult, Thrown> {
        let tables = self.tables.clone();
        let engine = self.lobby(index)?.engine.as_mut().ok_or_else(|| internal("no engine"))?;
        run_command(&tables, engine, seat_id, command)
    }

    fn handle_sync(&mut self, token: &str, message: &Value, admin: bool) -> Result<Step, Thrown> {
        let kind = text(message, "type").unwrap_or_default();
        if kind == "authenticate" {
            let claimed = text(message, "token").unwrap_or_default();
            self.rebind_token(claimed);
            if !self.sessions.contains_key(claimed) {
                return Ok(Step::Done(Answer::direct(error("auth", "Unknown session."))));
            }
            let index = self.lobby_for(claimed);
            let seat_id = index
                .and_then(|index| self.lobbies.get(index))
                .and_then(|lobby| lobby.seats.iter().find(|seat| seat.token == claimed))
                .map_or_else(|| claimed.to_owned(), |seat| seat.seat_id.clone());
            let mut answer = Answer::direct(json!({"type": "session", "token": claimed, "seatId": seat_id}));
            if let Some(index) = index.filter(|_| message.get("restoreMatch") != Some(&Value::Bool(false))) {
                answer.direct.push(self.lobby_message(index, claimed)?);
                if self.lobbies.get(index).is_some_and(|lobby| lobby.match_id.is_some() && lobby.engine.is_some()) {
                    answer.projections = self.projections(index)?;
                    answer.direct.extend(self.social_restore(index, claimed)?);
                }
            }
            return Ok(Step::Done(answer));
        }
        let used = self.lobby_for(token);
        if let Some(lobby) = used.and_then(|index| self.lobbies.get_mut(index)) {
            lobby.last_active = Some(now_ms());
        }
        let Some(session_name) = self.sessions.get(token).cloned() else {
            return Ok(Step::Done(Answer::direct(error("auth", "Authenticate before using the table."))));
        };
        let mut direct: Vec<Value> = Vec::new();
        let mut first: Vec<(String, Value)> = Vec::new();
        let lobby_error = |text: String| Ok(Step::Done(Answer::direct(error("lobby", &text))));
        match kind {
            "createLobby" => {
                let created = self.create_lobby(token, &session_name, message);
                match created {
                    Ok(index) => direct.push(self.lobby_message(index, token)?),
                    Err(Thrown::Player(text)) => return lobby_error(text),
                    Err(other) => return Err(other),
                }
            }
            "configureLobby" => {
                let index = self.require_lobby(token, text(message, "lobbyId").unwrap_or_default())?;
                let lobby = self.lobbies.get(index).ok_or_else(|| internal("lobby disappeared"))?;
                let host = lobby.seats.first().is_some_and(|seat| seat.token == token);
                if (!host && message.get("humanDeckId").is_none()) || lobby.engine.is_some() || lobby.practice || lobby.lab {
                    return lobby_error("Only the host may configure an unlocked lobby.".to_owned());
                }
                // Not released yet: only an admin may turn it on. Anyone with the join code can play.
                if !admin && message.get("raceTeams").is_some_and(|settings| !settings.is_null()) {
                    return Ok(Step::Done(Answer::direct(error("forbidden", "Admin access required."))));
                }
                match self.configure(index, token, message) {
                    Ok(()) => self.lobby(index)?.manual_start = true,
                    Err(Thrown::Player(text)) => return lobby_error(text),
                    Err(other) => return Err(other),
                }
            }
            "joinLobby" => {
                if let Some(step) = self.join(token, &session_name, message)? {
                    return Ok(step);
                }
            }
            "acknowledge" | "submitDeck" | "selectOpening" => {
                let tables = self.tables.clone();
                let index = self.require_lobby(token, text(message, "lobbyId").unwrap_or_default())?;
                self.ensure_engine(index)?;
                let lobby = self.lobby(index)?;
                let (Some(seat_index), true) = (lobby.seat_index(token), lobby.engine.is_some()) else {
                    return lobby_error("Wait for another player before preparing a deck.".to_owned());
                };
                let other_races: Vec<String> = lobby.other_races(seat_index).into_iter().map(str::to_owned).collect();
                let seat = lobby.seats.get_mut(seat_index).ok_or_else(|| internal("seat disappeared"))?;
                let previous = (seat.acknowledged, seat.deck.clone());
                if kind == "acknowledge" {
                    seat.acknowledged = true;
                }
                if kind == "submitDeck" {
                    if seat.human_deck_id.is_none() && message.get("deck").is_none() {
                        return lobby_error("Choose a faction deck before preparing your seat.".to_owned());
                    }
                    seat.deck = match (&seat.human_deck_id, &seat.deck) {
                        (Some(_), Some(deck)) => Some(deck.clone()),
                        (Some(id), None) => {
                            let races: Vec<&str> = other_races.iter().map(String::as_str).collect();
                            Some(tables.load_deck(id, &races, true)?.deck)
                        }
                        (None, _) => message.get("deck").cloned(),
                    };
                }
                let seat_id = seat.seat_id.clone();
                let deck = seat.deck.clone().or_else(|| message.get("deck").cloned()).unwrap_or(Value::Null);
                let engine = lobby.engine.as_ref().ok_or_else(|| internal("no engine"))?;
                let command = match kind {
                    "acknowledge" => make_command(engine, "acknowledge", json!({})),
                    "submitDeck" => make_command(engine, "submitDeck", json!({"deck": deck})),
                    _ => {
                        let mut args = Map::new();
                        args.insert("ambassadorId".to_owned(), message.get("ambassadorId").cloned().unwrap_or(Value::Null));
                        args.insert("otherIds".to_owned(), message.get("otherIds").cloned().unwrap_or(Value::Null));
                        if let Some(secondary) = message.get("secondaryAmbassadorId") {
                            args.insert("secondaryAmbassadorId".to_owned(), secondary.clone());
                        }
                        make_command(engine, "selectOpening", Value::Object(args))
                    }
                };
                let result = self.command(index, &seat_id, &command)?;
                if !result_ok(&result) {
                    if let Some(seat) = self.lobby(index)?.seats.get_mut(seat_index) {
                        (seat.acknowledged, seat.deck) = previous;
                    }
                    direct.push(command_result(&result));
                }
                self.persist(index)?;
                return Ok(Step::Tail { direct, first, lobby_updates: true });
            }
            "startMatch" => {
                let index = self.require_lobby(token, text(message, "lobbyId").unwrap_or_default())?;
                let lobby = self.lobby(index)?;
                if lobby.manual_start {
                    let full = i64::try_from(lobby.seats.len()).ok() == Some(lobby.capacity.unwrap_or(2));
                    if !lobby.seats.first().is_some_and(|seat| seat.token == token) || !full {
                        return lobby_error("The host can start when every seat is filled.".to_owned());
                    }
                    lobby.roster_locked = true;
                    if let Err(failure) = self.ensure_engine(index).and_then(|()| self.persist(index)) {
                        self.lobby(index)?.roster_locked = false;
                        return match failure {
                            Thrown::Player(text) => lobby_error(text),
                            Thrown::Internal(_) => lobby_error("Could not start setup.".to_owned()),
                        };
                    }
                }
            }
            "submitCommand" => {
                let Some(index) = self.lobby_for(token).filter(|index| self.lobbies.get(*index).is_some_and(|lobby| lobby.engine.is_some())) else {
                    return Ok(Step::Done(Answer::direct(error("match", "No active match."))));
                };
                let lobby = self.lobby(index)?;
                let Some(seat_index) = lobby.acting_index(token) else {
                    return Ok(Step::Done(Answer::direct(error("auth", "You are not seated."))));
                };
                let mut command = message.get("command").cloned().unwrap_or(Value::Null);
                if let Some(Value::Object(args)) = command.get_mut("args") {
                    args.shift_remove("actorId");
                }
                let humans = lobby.seats.iter().filter(|seat| !seat.computer).count();
                if text(&command, "kind") == Some("finishGame") && (text(&command, "matchId") != lobby.match_id.as_deref() || humans != 1) {
                    return Ok(Step::Done(Answer::direct(error("match", "You can only finish your own solo game early."))));
                }
                let seat_id = lobby.seats.get(seat_index).map(|seat| seat.seat_id.clone()).unwrap_or_default();
                let guided = text(&command, "kind") != Some("finishGame")
                    && lobby.engine.as_ref().and_then(|engine| engine.state.tutorial.as_ref()).is_some_and(|tutorial| tutorial.stage != TutorialStage::Complete);
                let result = if guided {
                    let tables = self.tables.clone();
                    let engine = self.lobby(index)?.engine.as_mut().ok_or_else(|| internal("no engine"))?;
                    tutorial::apply_command(&tables, engine, &seat_id, &command)?
                } else {
                    self.command(index, &seat_id, &command)?
                };
                self.persist(index)?;
                // A durable receipt must not wait for the computer seats that move next.
                first.push((token.to_owned(), command_result(&result)));
            }
            "requestSnapshot" | "spectate" => {
                let tables = self.tables.clone();
                let match_id = text(message, "matchId").unwrap_or_default();
                if self.by_match(match_id).is_none() {
                    self.resume(match_id)?;
                }
                let Some(index) = self.by_match(match_id).filter(|index| self.lobbies.get(*index).is_some_and(|lobby| lobby.engine.is_some())) else {
                    return Ok(Step::Done(Answer::direct(error("match", "Unknown match."))));
                };
                let lobby = self.lobby(index)?;
                if kind == "spectate" {
                    let engine = lobby.engine.as_ref().ok_or_else(|| internal("no engine"))?;
                    let observation = engine.project(&tables.content, "spectator")?;
                    return Ok(Step::Done(Answer::direct(
                        json!({"type": "projection", "matchId": match_id, "sequence": engine.state.sequence, "observation": observation}),
                    )));
                }
                if !lobby.seats.iter().any(|seat| seat.token == token && !seat.computer) {
                    return Ok(Step::Done(Answer::direct(error("auth", "You are not seated at this match."))));
                }
                if !admin && lobby.lab {
                    return Ok(Step::Done(Answer::direct(error("forbidden", "Admin access required."))));
                }
                let id = lobby.id.clone();
                self.token_lobby.insert(token.to_owned(), id);
                direct.extend(self.social_restore(index, token)?);
            }
            "setPreference" => {
                let found = self.lobby_for(token).and_then(|index| {
                    let lobby = self.lobbies.get(index)?;
                    let seat = lobby.seats.get(lobby.acting_index(token)?)?;
                    lobby.engine.as_ref().map(|_| (index, seat.seat_id.clone(), lobby.match_id.clone()))
                });
                let Some((index, seat_id, match_id)) = found else {
                    return Ok(Step::Done(Answer::direct(error("match", "No active match."))));
                };
                if match_id.as_deref() != text(message, "matchId") {
                    return Ok(Step::Done(Answer::direct(error("match", "Match mismatch."))));
                }
                let engine = self.lobby(index)?.engine.as_ref().ok_or_else(|| internal("no engine"))?;
                let command = make_command(engine, "setPreference", json!({"autoDeclineOptional": message.get("autoDeclineOptional")}));
                let result = self.command(index, &seat_id, &command)?;
                if !result_ok(&result) {
                    direct.push(error("match", &result_error(&result).unwrap_or_else(|| "Could not set preference.".to_owned())));
                }
                self.persist(index)?;
            }
            "sendChat" | "voiceCall" | "voiceReady" | "voiceLeave" | "voiceSignal" | "voiceSpeaking" | "voiceMute" => {
                return Ok(Step::Done(self.social(token, message)?));
            }
            "createTutorial" => match self.create_tutorial(token, &session_name, message) {
                Ok(()) => {}
                Err(Thrown::Player(text)) => return Ok(Step::Done(Answer::direct(error("tutorial", &text)))),
                Err(failure) => return Err(failure),
            },
            "advanceTutorial" => {
                let tables = self.tables.clone();
                let index = self.lobby_for(token).filter(|index| {
                    self.lobbies.get(*index).is_some_and(|lobby| {
                        lobby.engine.as_ref().is_some_and(|engine| engine.state.tutorial.is_some())
                            && lobby.match_id.as_deref() == text(message, "matchId")
                            && lobby.acting_index(token).and_then(|seat| lobby.seats.get(seat)).is_some_and(|seat| seat.seat_id == "seat-1")
                    })
                });
                let Some(index) = index else { return Ok(Step::Done(Answer::direct(error("tutorial", "No tutorial at this seat.")))) };
                let engine = self.lobby(index)?.engine.as_mut().ok_or_else(|| internal("no engine"))?;
                let checkpoint = engine.clone();
                match tutorial::advance(&tables, engine, message.get("revision")) {
                    Ok(()) => self.persist(index)?,
                    Err(Thrown::Player(text)) => {
                        *engine = checkpoint;
                        // Node sends this refusal with the direct replies, after the table's projection.
                        direct.push(error("tutorial", &text));
                    }
                    Err(failure) => return Err(failure),
                }
            }
            "createPractice" => match self.create_practice(token, &session_name, message) {
                Ok(()) => {}
                Err(Thrown::Player(text)) => return Ok(Step::Done(Answer::direct(error("practice", &text)))),
                Err(other) => return Err(other),
            },
            "createLab" => match self.create_lab(token, message) {
                Ok(index) => direct.push(self.lobby_message(index, token)?),
                Err(Thrown::Player(text)) => return Ok(Step::Done(Answer::direct(error("lab", &text)))),
                Err(other) => return Err(other),
            },
            "setLabSeat" => {
                let index = self.lobby_for(token).filter(|index| self.lobbies.get(*index).is_some_and(|lobby| lobby.lab && lobby.engine.is_some()));
                let Some(index) = index else {
                    return Ok(Step::Done(Answer::direct(error("lab", "Mechanic lab seat switch is only available in a lab."))));
                };
                let wanted = text(message, "seatId");
                let lobby = self.lobby(index)?;
                let Some(seat_id) = lobby.seats.iter().find(|seat| Some(seat.seat_id.as_str()) == wanted && seat.token == token).map(|seat| seat.seat_id.clone()) else {
                    return Ok(Step::Done(Answer::direct(error("lab", "That seat is not in this lab."))));
                };
                if let Some(engine) = &mut lobby.engine {
                    engine.state.lab_view_seat = Some(Some(seat_id));
                }
                self.persist(index)?;
            }
            _ => {}
        }
        // Everyone at an unstarted table sees its seats and rules change.
        Ok(Step::Tail { direct, first, lobby_updates: matches!(kind, "joinLobby" | "configureLobby") })
    }

    /// `createPractice`: a started two-seat table against a computer player on saved decks.
    /// `createTutorial`: the arranged practice match, advanced to the requested part.
    fn create_tutorial(&mut self, token: &str, session_name: &str, message: &Value) -> Result<(), Thrown> {
        let tables = self.tables.clone();
        let name = text(message, "displayName").filter(|name| !name.is_empty()).unwrap_or(session_name);
        // `Number(message.part) || 1`.
        let part = match message.get("part") {
            Some(Value::Number(number)) => number.as_f64(),
            Some(Value::String(text)) => text.trim().parse::<f64>().ok(),
            Some(Value::Bool(true)) => Some(1.0),
            _ => None,
        };
        let part = part.filter(|part| *part != 0.0 && !part.is_nan()).unwrap_or(1.0);
        let mut practice = practice_engine(&tables, "human-diplomacy", "narn-war", name, 11.0, false, Some(tutorial_deck), None)?;
        tutorial::create(&tables, &mut practice.live, part)?;
        let seats: Vec<Seat> = practice
            .setups
            .iter()
            .zip(&practice.decks)
            .enumerate()
            .map(|(index, (setup, deck))| {
                let computer = index != 0;
                Seat {
                    token: if computer { format!("tutorial-{}", uuid()) } else { token.to_owned() },
                    seat_id: text(setup, "seatId").unwrap_or_default().to_owned(),
                    display_name: text(setup, "displayName").unwrap_or_default().to_owned(),
                    race: text(setup, "race").unwrap_or_default().to_owned(),
                    designations: setup.get("designations").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect(),
                    computer,
                    acknowledged: true,
                    deck: Some(deck.deck.clone()),
                    human_deck_id: None,
                    computer_deck_id: None,
                    opening_recipe: None,
                    computer_policy: None,
                    computer_player_id: None,
                    computer_player_hash: None,
                    deck_name: None,
                    deck_selection_id: None,
                }
            })
            .collect();
        let mut lobby = Lobby::new(uuid(), seats);
        lobby.match_id = Some(practice.live.state.match_id.clone());
        lobby.engine = Some(practice.live);
        lobby.practice = true;
        lobby.last_active = Some(now_ms());
        for seat in &lobby.seats {
            self.token_lobby.insert(seat.token.clone(), lobby.id.clone());
        }
        self.lobbies.push(lobby);
        self.persist(self.lobbies.len() - 1)
    }

    /// Every seat on the default computer player, recorded like any table; the lobby stays, as in Node.
    fn measure_setup(&mut self, saved: Value) -> Result<String, Thrown> {
        let tables = self.tables.clone();
        let mut state: MatchState = serde_json::from_value(saved).map_err(|failure| Thrown::Player(failure.to_string()))?;
        // The recorder needs a UUID; a setup with a plain name gets a fixed one made from it.
        if !recordable_id(&state.match_id) {
            let hex: String = Sha256::digest(state.match_id.as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect();
            let part = |from: usize, to: usize| hex.get(from..to).unwrap_or_default().to_owned();
            state.match_id = format!("{}-{}-4{}-8{}-{}", part(0, 8), part(8, 12), part(13, 16), part(17, 20), part(20, 32));
        }
        let player = tables.player(&tables.default_player, None)?;
        let (player_id, player_hash) = (text(&player.definition, "id").unwrap_or_default().to_owned(), player.hash.clone());
        let seats: Vec<Seat> = state
            .factions
            .iter()
            .map(|faction| Seat {
                token: format!("computer-{}", uuid()),
                seat_id: faction.seat_id.clone(),
                display_name: faction.display_name.clone(),
                race: serde_json::to_value(&faction.race).ok().and_then(|race| race.as_str().map(str::to_owned)).unwrap_or_default(),
                designations: serde_json::to_value(&faction.designations).ok().and_then(|list| serde_json::from_value(list).ok()).unwrap_or_default(),
                computer: true,
                acknowledged: true,
                deck: None,
                human_deck_id: None,
                computer_deck_id: None,
                opening_recipe: None,
                computer_policy: Some("heuristic".to_owned()),
                computer_player_id: Some(player_id.clone()),
                computer_player_hash: Some(player_hash.clone()),
                deck_name: None,
                deck_selection_id: None,
            })
            .collect();
        let mut live = Live::new(state);
        record(&tables, &mut live, RecordSeat::from_seats(&seats))?;
        let mut lobby = Lobby::new(uuid(), seats);
        lobby.match_id = Some(live.state.match_id.clone());
        lobby.engine = Some(live);
        lobby.practice = true;
        lobby.last_active = Some(now_ms());
        for seat in &lobby.seats {
            self.token_lobby.insert(seat.token.clone(), lobby.id.clone());
        }
        let id = lobby.id.clone();
        self.lobbies.push(lobby);
        Ok(id)
    }

    fn create_practice(&mut self, token: &str, session_name: &str, message: &Value) -> Result<(), Thrown> {
        let tables = self.tables.clone();
        let player = tables.player(text(message, "computerPlayerId").unwrap_or(&tables.default_player), None)?;
        let (player_id, player_hash) = (text(&player.definition, "id").unwrap_or_default().to_owned(), player.hash.clone());
        let name = text(message, "displayName").filter(|name| !name.is_empty()).unwrap_or(session_name);
        let seed = f64::from(rand::random_range(0..0x7fff_ffff_u32));
        let (player_deck, computer_deck) = (text(message, "playerDeckId").unwrap_or_default(), text(message, "computerDeckId").unwrap_or_default());
        let practice = practice_engine(&tables, player_deck, computer_deck, name, seed, true, None, Some((player_id.clone(), player_hash.clone())))?;
        let seats: Vec<Seat> = practice
            .setups
            .iter()
            .zip(&practice.decks)
            .enumerate()
            .map(|(index, (setup, deck))| {
                let computer = index == 1;
                Seat {
                    token: if computer { format!("computer-{}", uuid()) } else { token.to_owned() },
                    seat_id: text(setup, "seatId").unwrap_or_default().to_owned(),
                    display_name: text(setup, "displayName").unwrap_or_default().to_owned(),
                    race: text(setup, "race").unwrap_or_default().to_owned(),
                    designations: setup.get("designations").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect(),
                    computer,
                    acknowledged: true,
                    deck: Some(deck.deck.clone()),
                    human_deck_id: None,
                    computer_deck_id: None,
                    opening_recipe: None,
                    computer_policy: computer.then(|| "heuristic".to_owned()),
                    computer_player_id: computer.then(|| player_id.clone()),
                    computer_player_hash: computer.then(|| player_hash.clone()),
                    deck_name: text(&deck.saved, "title").map(str::to_owned),
                    deck_selection_id: text(&deck.saved, "id").map(str::to_owned),
                }
            })
            .collect();
        let mut lobby = Lobby::new(uuid(), seats);
        lobby.match_id = Some(practice.live.state.match_id.clone());
        lobby.engine = Some(practice.live);
        lobby.practice = true;
        lobby.last_active = Some(now_ms());
        for seat in &lobby.seats {
            self.token_lobby.insert(seat.token.clone(), lobby.id.clone());
        }
        self.lobbies.push(lobby);
        self.persist(self.lobbies.len() - 1)
    }

    /// `createLab`: two human seats on one token with the requested cards installed.
    fn create_lab(&mut self, token: &str, message: &Value) -> Result<usize, Thrown> {
        if self.token_lobby.contains_key(token) {
            return Err(Thrown::Player("Leave the current table before opening a mechanic lab.".to_owned()));
        }
        let races = message.get("races").and_then(Value::as_array).filter(|races| races.len() == 2);
        let Some(races) = races else { return Err(Thrown::Player("A mechanic lab needs two seats.".to_owned())) };
        let race = |index: usize| assert_playable_race(races.get(index).and_then(Value::as_str).unwrap_or_default());
        let (race1, race2) = (race(0)?, race(1)?);
        let tables = self.tables.clone();
        let mut placements = Vec::new();
        for placement in message.get("placements").and_then(Value::as_array).into_iter().flatten() {
            let id = text(placement, "definitionId").unwrap_or_default();
            let summary = crate::lab::mechanic(&tables, id);
            let Some(playable) = summary.playable.filter(|_| summary.placeable) else {
                let reason = if summary.placeable_reason.is_empty() { format!("{id} cannot be placed.") } else { summary.placeable_reason };
                return Err(Thrown::Player(reason));
            };
            let mut resolved = Map::new();
            resolved.insert("key".to_owned(), placement.get("key").cloned().unwrap_or(Value::Null));
            resolved.insert("definitionId".to_owned(), json!(playable));
            resolved.insert("seatId".to_owned(), placement.get("seatId").cloned().unwrap_or(Value::Null));
            resolved.insert("zone".to_owned(), placement.get("zone").cloned().unwrap_or(Value::Null));
            if let Some(host) = placement.get("hostKey").filter(|host| !host.is_null()) {
                resolved.insert("hostKey".to_owned(), host.clone());
            }
            placements.push(Value::Object(resolved));
        }
        let subject = text(message, "subjectId").map(|id| crate::lab::mechanic(&tables, id)).filter(|subject| subject.found);
        let note = subject.map_or_else(
            || "Mechanic lab".to_owned(),
            |subject| {
                let behavior = subject.behavior.unwrap_or_else(|| (if subject.placeable { "vanilla" } else { "no behavior" }).to_owned());
                format!("{}: {behavior} · {}", subject.name, subject.coverage)
            },
        );
        let seat = |seat_id: &str, race: &str| Seat {
            token: token.to_owned(), seat_id: seat_id.to_owned(), display_name: race.to_owned(), race: race.to_owned(), designations: Vec::new(),
            computer: false, acknowledged: true, deck: None, human_deck_id: None, computer_deck_id: None, opening_recipe: None,
            computer_policy: None, computer_player_id: None, computer_player_hash: None, deck_name: None, deck_selection_id: None,
        };
        let seats = vec![seat("seat-1", &race1), seat("seat-2", &race2)];
        let match_id = uuid();
        let mut state = fresh_state(&tables.manifest, &match_id, &setups(&seats), 11.0)?;
        state.lab = Some(true);
        // `installLab` refuses a missing or fractional amount with its own message.
        let Some(extra) = message.get("extraInfluence").filter(|extra| extra.is_number()) else {
            return Err(Thrown::Player("Extra influence must be a whole number from 0 to 60.".to_owned()));
        };
        let install = json!({"extraInfluence": extra, "note": note, "placements": placements});
        let request: b5_kernel::engine::lab_install::LabInstallRequest = serde_json::from_value(install).map_err(|error| Thrown::Player(error.to_string()))?;
        let mut engine = Engine::new(state, tables.content.clone());
        engine.install_lab(&request).map_err(|error| Thrown::Player(error.to_string()))?;
        let mut lobby = Lobby::new(uuid(), seats);
        lobby.match_id = Some(match_id);
        let mut live = Live::new(*engine.state);
        record(&tables, &mut live, RecordSeat::from_seats(&lobby.seats))?;
        lobby.engine = Some(live);
        lobby.lab = true;
        lobby.last_active = Some(now_ms());
        self.token_lobby.insert(token.to_owned(), lobby.id.clone());
        self.lobbies.push(lobby);
        let index = self.lobbies.len() - 1;
        self.persist(index)?;
        Ok(index)
    }

    fn create_lobby(&mut self, token: &str, name: &str, message: &Value) -> Result<usize, Thrown> {
        let tables = self.tables.clone();
        let deck_id = text(message, "humanDeckId");
        let race_input = match deck_id {
            Some(id) => tables.load_deck(id, &[], false)?.deck.get("factionRace").and_then(Value::as_str).unwrap_or_default().to_owned(),
            None => text(message, "race").unwrap_or_default().to_owned(),
        };
        let capacity = message.get("capacity").and_then(Value::as_i64);
        if message.get("capacity").is_some() && !capacity.is_some_and(|capacity| (2..=MAX_PLAYERS).contains(&capacity)) {
            return Err(Thrown::Player(format!("Choose 2–{MAX_PLAYERS} players.")));
        }
        let claim = deck_id.map(|id| tables.deck_faction_claim(id, false)).transpose()?;
        let race = assert_playable_race(claim.as_ref().map_or(race_input.as_str(), |claim| claim.race.as_str()))?;
        let designations = match &claim {
            Some(claim) => claim.designations.clone(),
            None => normalize_designations(message.get("designations"))?,
        };
        let practice = message.get("practice") == Some(&Value::Bool(true));
        let mut seats = vec![Seat {
            token: token.to_owned(), seat_id: "seat-1".to_owned(), display_name: name.to_owned(), race: race.clone(), designations,
            computer: false, acknowledged: false, deck: None, human_deck_id: deck_id.map(str::to_owned), computer_deck_id: None,
            opening_recipe: None, computer_policy: None, computer_player_id: None, computer_player_hash: None,
            deck_name: deck_id.and_then(|id| tables.deck(id, false)).and_then(|deck| deck.get("title").and_then(Value::as_str).map(str::to_owned)),
            deck_selection_id: None,
        }];
        if practice {
            let race = if race == "Human" { "Narn" } else { "Human" };
            seats.push(Seat {
                token: format!("computer-{}", uuid()), seat_id: "seat-2".to_owned(), display_name: "Scripted seat".to_owned(),
                race: race.to_owned(), designations: Vec::new(), computer: true, acknowledged: true, deck: Some(tables.default_deck(race)),
                human_deck_id: None, computer_deck_id: None, opening_recipe: None, computer_policy: None, computer_player_id: None,
                computer_player_hash: None, deck_name: None, deck_selection_id: None,
            });
        }
        let mut lobby = Lobby::new(uuid(), seats);
        lobby.capacity = Some(capacity.unwrap_or(2));
        lobby.manual_start = capacity.is_some();
        lobby.practice = practice;
        // Human lobbies are private join-code rooms; `privateRoom` changes nothing.
        lobby.private_code = (!practice).then(short_code);
        for seat in &lobby.seats {
            self.token_lobby.insert(seat.token.clone(), lobby.id.clone());
        }
        if let Some(code) = &lobby.private_code {
            self.code_lobby.insert(code.clone(), lobby.id.clone());
        }
        self.lobbies.push(lobby);
        let index = self.lobbies.len() - 1;
        if practice {
            self.ensure_engine(index)?;
        }
        Ok(index)
    }

    fn configure(&mut self, index: usize, token: &str, message: &Value) -> Result<(), Thrown> {
        let tables = self.tables.clone();
        let has = |key: &str| text(message, key).is_some();
        let changes = [message.get("capacity").is_some(), has("addComputerRace") || has("addComputerDeckId"), has("removeComputerSeat"), has("updateComputerSeat"), has("humanDeckId"),
            message.get("raceTeams").is_some(), message.get("fillComputers") == Some(&Value::Bool(true))];
        if changes.iter().filter(|change| **change).count() != 1 {
            return Err(Thrown::Player("Make one lobby configuration change at a time.".to_owned()));
        }
        if let Some(id) = text(message, "humanDeckId") {
            let lobby = self.lobby(index)?;
            let own = lobby.seats.iter().position(|seat| seat.token == token && !seat.computer).ok_or("Only your own human deck can be selected.".to_owned())?;
            self.select_faction_deck(index, own, id)?;
        }
        if let Some(seat_id) = text(message, "updateComputerSeat") {
            let lobby = self.lobby(index)?;
            let seat_index = lobby.seats.iter().position(|seat| seat.seat_id == seat_id && seat.computer).ok_or("Choose a computer seat.".to_owned())?;
            let player = text(message, "computerPlayerId").map(|id| tables.player(id, None)).transpose()?;
            if let Some(id) = text(message, "computerDeckId") {
                self.select_faction_deck(index, seat_index, id)?;
            }
            if let (Some(player), Some(seat)) = (player, self.lobby(index)?.seats.get_mut(seat_index)) {
                seat.computer_player_id = player.definition.get("id").and_then(Value::as_str).map(str::to_owned);
                seat.computer_player_hash = Some(player.hash.clone());
            }
        }
        if message.get("capacity").is_some() {
            let lobby = self.lobby(index)?;
            let minimum = i64::try_from(lobby.seats.len()).unwrap_or(i64::MAX).max(2);
            match message.get("capacity").and_then(Value::as_i64).filter(|capacity| (minimum..=MAX_PLAYERS).contains(capacity)) {
                Some(capacity) if lobby.race_teams.is_some() && (capacity < 4 || capacity % 2 != 0) => {
                    return Err(Thrown::Player("Race against race needs 4, 6, 8 or 10 seats.".to_owned()));
                }
                Some(capacity) => lobby.capacity = Some(capacity),
                None => return Err(Thrown::Player(format!("Capacity must fit all seats and be between 2 and {MAX_PLAYERS}."))),
            }
        }
        if let Some(settings) = message.get("raceTeams") {
            self.lobby(index)?.set_race_teams(settings)?;
        }
        if message.get("fillComputers") == Some(&Value::Bool(true)) {
            self.fill_races(index, message)?;
        }
        if let Some(seat_id) = text(message, "removeComputerSeat") {
            let lobby = self.lobby(index)?;
            let position = lobby.seats.iter().position(|seat| seat.seat_id == seat_id && seat.computer).ok_or("Only computer seats may be removed.".to_owned())?;
            let removed = lobby.seats.remove(position);
            self.token_lobby.remove(&removed.token);
        }
        let race_choice = text(message, "addComputerRace");
        let deck_choice = text(message, "addComputerDeckId");
        if race_choice.is_some() || deck_choice.is_some() {
            if race_choice.is_some() && deck_choice.is_some() {
                return Err(Thrown::Player("Choose one computer faction deck.".to_owned()));
            }
            let lobby = self.lobby(index)?;
            if i64::try_from(lobby.seats.len()).unwrap_or(i64::MAX) >= lobby.capacity.unwrap_or(2) {
                return Err(Thrown::Player("This table is full.".to_owned()));
            }
            let seat = computer_seat(&tables, lobby, race_choice, deck_choice, text(message, "computerPlayerId"))?;
            let (token, lobby_id) = (seat.token.clone(), lobby.id.clone());
            lobby.seats.push(seat);
            self.token_lobby.insert(token, lobby_id);
        }
        Ok(())
    }

    /// Give every race but the host's two computer factions, up to the table's size. Changes nothing when it cannot.
    fn fill_races(&mut self, index: usize, message: &Value) -> Result<(), Thrown> {
        let tables = self.tables.clone();
        let lobby = self.lobby(index)?;
        let host = lobby.seats.first().filter(|_| lobby.race_teams.is_some()).map(|seat| seat.race.clone());
        let host = host.ok_or_else(|| "Only race against race fills the other races.".to_owned())?;
        let wanted = usize::try_from(lobby.capacity.unwrap_or(2)).unwrap_or(0).saturating_sub(2);
        let seated = lobby.seats.len();
        let filled = (|| -> Result<(), String> {
            while lobby.seats.len() - lobby.seats_of(&host) < wanted {
                let deck = lobby.free_deck(&tables, Some(&host)).ok_or("Not enough races have two different faction decks for this many opponents. Choose fewer races, or save another faction deck.")?;
                lobby.seats.push(computer_seat(&tables, lobby, None, Some(&deck), text(message, "computerPlayerId"))?);
            }
            match lobby.seats.iter().find(|seat| seat.race != host && lobby.seats_of(&seat.race) != 2) {
                Some(seat) => Err(format!("{} has no second faction here. Change or remove that seat, then fill again.", seat.race)),
                None => Ok(()),
            }
        })();
        if let Err(problem) = filled {
            lobby.seats.truncate(seated);
            return Err(Thrown::Player(problem));
        }
        let id = lobby.id.clone();
        let tokens: Vec<String> = lobby.seats.iter().skip(seated).map(|seat| seat.token.clone()).collect();
        self.token_lobby.extend(tokens.into_iter().map(|token| (token, id.clone())));
        Ok(())
    }

    /// `joinLobby`; `Some` when the message ends without the common tail.
    fn join(&mut self, token: &str, name: &str, message: &Value) -> Result<Option<Step>, Thrown> {
        let tables = self.tables.clone();
        let refuse = |text: &str| Ok(Some(Step::Done(Answer::direct(error("lobby", text)))));
        let mut index = text(message, "lobbyId").and_then(|id| self.lobby_index(id));
        if index.is_none()
            && let Some(code) = text(message, "privateCode")
        {
            self.resume_by_private_code(code)?;
            index = self.code_lobby.get(&code.trim().to_uppercase()).cloned().and_then(|id| self.lobby_index(&id));
        }
        let Some(index) = index.filter(|index| {
            self.lobbies.get(*index).is_some_and(|lobby| matches!(lobby.status(), None | Some(Status::Setup | Status::Playing)))
        }) else {
            return refuse("That table is not open.");
        };
        let lobby = self.lobby(index)?;
        if lobby.practice {
            return refuse("Practice tables are not joinable.");
        }
        if lobby.lab {
            return refuse("Mechanic labs are not joinable.");
        }
        if lobby.seat_index(token).is_some() {
            let id = lobby.id.clone();
            self.token_lobby.insert(token.to_owned(), id);
            return Ok(Some(Step::Done(Answer { direct: vec![self.lobby_message(index, token)?], projections: self.projections(index)? })));
        }
        if lobby.roster_locked || lobby.status() == Some(Status::Playing) {
            return refuse("That match has already started.");
        }
        if i64::try_from(lobby.seats.len()).unwrap_or(i64::MAX) >= lobby.capacity.unwrap_or(2) {
            return refuse("This table is full.");
        }
        // Without a choice the player gets a faction that fits, in race against race the host's partner if free.
        let offered = if text(message, "humanDeckId").is_none() && text(message, "race").is_none() {
            match lobby.free_deck(&tables, None) {
                Some(deck) => Some(deck),
                None => return refuse("No saved faction deck fits this table. Ask the host to change a seat."),
            }
        } else {
            None
        };
        let deck_id = text(message, "humanDeckId").or(offered.as_deref());
        let joined = (|| -> Result<Seat, String> {
            let races: Vec<&str> = lobby.seats.iter().map(|seat| seat.race.as_str()).collect();
            let selected = deck_id.map(|id| tables.load_deck(id, &races, false)).transpose()?;
            let race_input = selected
                .as_ref()
                .and_then(|selected| selected.deck.get("factionRace").and_then(Value::as_str))
                .unwrap_or(text(message, "race").unwrap_or_default());
            let race = assert_playable_race(race_input)?;
            let designations = normalize_designations(match &selected {
                Some(selected) => selected.saved.get("designations"),
                None => message.get("designations"),
            })?;
            lobby.assert_race_room(&race, None)?;
            let others: Vec<FactionSeat<'_>> = lobby.seats.iter().map(Seat::faction).collect();
            tables.assert_faction_seat(&FactionSeat { race: &race, designations: &designations, deck_id }, &others)?;
            let number = lobby.seats.iter().map(|seat| seat.number().unwrap_or(0)).max().unwrap_or(0).max(0) + 1;
            Ok(Seat {
                token: token.to_owned(), seat_id: format!("seat-{number}"), display_name: name.to_owned(), race, designations,
                computer: false, acknowledged: false, deck: None, human_deck_id: deck_id.map(str::to_owned), computer_deck_id: None,
                opening_recipe: None, computer_policy: None, computer_player_id: None, computer_player_hash: None,
                deck_name: selected.and_then(|selected| selected.saved.get("title").and_then(Value::as_str).map(str::to_owned)),
                deck_selection_id: None,
            })
        })();
        match joined {
            Ok(seat) => lobby.seats.push(seat),
            Err(text) => return refuse(&text),
        }
        let id = lobby.id.clone();
        self.token_lobby.insert(token.to_owned(), id);
        self.ensure_engine(index)?;
        self.persist(index)?;
        Ok(None)
    }

    /// `handleSocial`: chat and voice, with no tail, save or computer run.
    fn social(&mut self, token: &str, message: &Value) -> Result<Answer, Thrown> {
        let kind = text(message, "type").unwrap_or_default();
        let client_msg_id = (kind == "sendChat").then(|| message.get("clientMsgId").cloned()).flatten();
        let chat_error = |code: &str, text: &str| {
            let mut out = Map::new();
            out.insert("type".to_owned(), json!("chatError"));
            out.insert("code".to_owned(), json!(code));
            out.insert("message".to_owned(), json!(text));
            if let Some(id) = &client_msg_id {
                out.insert("clientMsgId".to_owned(), id.clone());
            }
            Answer::direct(Value::Object(out))
        };
        let ice = self.ice.clone();
        let Some(index) = self.lobby_for(token) else { return Ok(chat_error("match", "No active human seat for chat/voice.")) };
        let lobby = self.lobby(index)?;
        let seat = lobby.seats.iter().find(|seat| seat.token == token);
        let (Some(match_id), true, Some(seat)) = (lobby.match_id.clone(), lobby.engine.is_some(), seat.filter(|seat| !seat.computer)) else {
            return Ok(chat_error("match", "No active human seat for chat/voice."));
        };
        let seat_id = seat.seat_id.clone();
        if text(message, "matchId") != Some(match_id.as_str()) {
            return Ok(chat_error("match", "Match mismatch."));
        }
        if kind == "voiceLeave" {
            let left = lobby.social.table_call.remove(&seat_id);
            let projections = if left { lobby.social.voice_peers(&lobby.humans(), &match_id, &ice, None)? } else { Vec::new() };
            return Ok(Answer { direct: Vec::new(), projections });
        }
        let op = text(message, "op").unwrap_or_default();
        if !lobby.chat_eligible() && !(kind == "voiceCall" && matches!(op, "leave" | "decline")) {
            return Ok(chat_error("lobby", "Chat and voice need at least two human seats."));
        }
        let human_ids: Vec<String> = lobby.seats.iter().filter(|seat| !seat.computer).map(|seat| seat.seat_id.clone()).collect();
        if kind == "sendChat" {
            let channel = message.get("channel").cloned().unwrap_or(Value::Null);
            let dm = channel.get("dm").and_then(Value::as_str).map(str::to_owned);
            if let Some(dm) = &dm {
                let target = lobby.seats.iter().find(|seat| seat.seat_id == *dm);
                if !target.is_some_and(|target| !target.computer) {
                    return Ok(chat_error("target", "Cannot message that seat."));
                }
                if *dm == seat_id {
                    return Ok(chat_error("target", "Cannot DM yourself."));
                }
            } else if channel != json!("all") {
                return Ok(chat_error("channel", "Unknown chat channel."));
            }
            let pushed = lobby.social.chat.push(
                &match_id, &seat_id, &channel, text(message, "text").unwrap_or_default(),
                text(message, "clientMsgId").unwrap_or_default(), now_ms(),
            );
            let pushed = match pushed {
                Ok(pushed) => pushed,
                Err(text) => return Ok(chat_error("reject", &text)),
            };
            let payload = json!({"type": "chatMessage", "message": pushed});
            let projections = lobby
                .seats
                .iter()
                .filter(|entry| !entry.computer && (dm.is_none() || entry.seat_id == seat_id || Some(&entry.seat_id) == dm.as_ref()))
                .map(|entry| (entry.token.clone(), payload.clone()))
                .collect();
            return Ok(Answer { direct: Vec::new(), projections });
        }
        let humans: Vec<(String, String)> = lobby.seats.iter().filter(|seat| !seat.computer).map(|seat| (seat.seat_id.clone(), seat.token.clone())).collect();
        let humans_ref: Vec<Human<'_>> = humans.iter().map(|(seat, token)| (seat.as_str(), token.as_str())).collect();
        let social = &mut lobby.social;
        if kind == "voiceCall" {
            let prior = social.calls.for_seat(&seat_id);
            let updated = social.calls.update(&seat_id, op, &human_ids, text(message, "toSeatId"), text(message, "callId"));
            let call: Call = match updated {
                Ok(call) => call,
                Err(text) => return Ok(Answer::direct(error(&format!("voice-call-{op}"), &text))),
            };
            // A repeated Leave for an older call must not disturb a newer one.
            if call.status == "ended" && prior.as_ref().map(|prior| &prior.call_id) != Some(&call.call_id) {
                return Ok(Answer { direct: Vec::new(), projections: Vec::new() });
            }
            if prior.as_ref().is_none_or(|prior| prior.call_id != call.call_id || prior.status != call.status) {
                social.voice_muted.insert(call.from.clone(), true);
                if call.status != "invited" {
                    social.voice_muted.insert(call.to.clone(), true);
                }
            }
            let mut projections = Social::call_notices(&humans_ref, &match_id, &call);
            projections.extend(social.voice_peers(&humans_ref, &match_id, &ice, None)?);
            if call.status == "active" {
                projections.extend(social.voice_peers(&humans_ref, &match_id, &ice, Some((&call.call_id, &call.from)))?);
            }
            return Ok(Answer { direct: Vec::new(), projections });
        }
        let scope = text(message, "callId");
        let restored = if kind == "voiceReady" && scope.is_none() { social.calls.for_seat(&seat_id) } else { None };
        let restored_notice: Vec<Value> = restored.iter().map(|call| call.notice(&match_id)).collect();
        if restored.is_some() && !social.calls.in_table(&seat_id) {
            return Ok(Answer { direct: restored_notice, projections: Vec::new() });
        }
        let ids = match scope {
            Some(call_id) => social.calls.peers(&seat_id, call_id),
            None => Ok(humans.iter().filter(|(seat, _)| social.calls.in_table(seat)).map(|(seat, _)| seat.clone()).collect()),
        };
        let ids = match ids {
            Ok(ids) if ids.contains(&seat_id) => ids,
            Ok(_) => return Ok(Answer::direct(error("voice-call", "Finish the private call before joining table voice."))),
            Err(text) => return Ok(Answer::direct(error("voice-call", &text))),
        };
        let recipients: Vec<&(String, String)> = humans.iter().filter(|(seat, _)| ids.contains(seat)).collect();
        let with_scope = |mut message: Map<String, Value>| {
            if let Some(call_id) = scope {
                message.insert("callId".to_owned(), json!(call_id));
            }
            Value::Object(message)
        };
        match kind {
            "voiceReady" => {
                if scope.is_none() {
                    social.table_call.insert(seat_id.clone());
                }
                let updates = social.voice_peers(&humans_ref, &match_id, &ice, scope.map(|call_id| (call_id, seat_id.as_str())))?;
                let mut direct = restored_notice;
                let mut projections = Vec::new();
                for (target, message) in updates {
                    if target == token { direct.push(message) } else { projections.push((target, message)) }
                }
                Ok(Answer { direct, projections })
            }
            "voiceSignal" => {
                let to = text(message, "toSeatId").unwrap_or_default();
                let Some((_, target)) = recipients.iter().find(|(seat, _)| seat == to && *seat != seat_id) else {
                    return Ok(Answer::direct(error(if scope.is_some() { "voice-call" } else { "voice" }, "Invalid voice peer.")));
                };
                let mut out = Map::new();
                out.insert("type".to_owned(), json!("voiceSignal"));
                out.insert("matchId".to_owned(), json!(match_id));
                out.insert("fromSeatId".to_owned(), json!(seat_id));
                out.insert("signal".to_owned(), message.get("signal").cloned().unwrap_or(Value::Null));
                Ok(Answer { direct: Vec::new(), projections: vec![(target.clone(), with_scope(out))] })
            }
            _ => {
                let (key, flag) = if kind == "voiceSpeaking" { ("speaking", "speaking") } else { ("muted", "muted") };
                let value = message.get(flag).and_then(Value::as_bool).unwrap_or(false);
                if kind == "voiceMute" {
                    social.voice_muted.insert(seat_id.clone(), value);
                }
                let projections = recipients
                    .iter()
                    .map(|(_, target)| {
                        let mut out = Map::new();
                        out.insert("type".to_owned(), json!(kind));
                        out.insert("matchId".to_owned(), json!(match_id));
                        out.insert("seatId".to_owned(), json!(seat_id));
                        out.insert(key.to_owned(), json!(value));
                        (target.clone(), with_scope(out))
                    })
                    .collect();
                Ok(Answer { direct: Vec::new(), projections })
            }
        }
    }

    /// `disconnectSocial`: the token's last socket closed.
    pub fn disconnect_social(&mut self, token: &str) -> Vec<(String, Value)> {
        let ice = self.ice.clone();
        let Some(lobby) = self.lobby_for(token).and_then(|index| self.lobbies.get_mut(index)) else { return Vec::new() };
        let (Some(match_id), Some(seat_id)) = (lobby.match_id.clone(), lobby.seats.iter().find(|seat| seat.token == token).map(|seat| seat.seat_id.clone())) else {
            return Vec::new();
        };
        let left = lobby.social.table_call.remove(&seat_id);
        let changed = lobby.social.calls.disconnect(&seat_id);
        for call in &changed {
            lobby.social.voice_muted.insert(call.from.clone(), true);
            lobby.social.voice_muted.insert(call.to.clone(), true);
        }
        if changed.is_empty() && !left {
            return Vec::new();
        }
        let humans = lobby.humans();
        let mut out: Vec<(String, Value)> = changed.iter().flat_map(|call| Social::call_notices(&humans, &match_id, call)).collect();
        out.extend(lobby.social.voice_peers(&humans, &match_id, &ice, None).unwrap_or_default());
        out
    }

    /// `unloadIdle`: save and drop started tables nobody used for `idle_ms`.
    pub fn unload_idle(&mut self, connected: &dyn Fn(&str) -> bool, idle_ms: u64) {
        let now = now_ms();
        let mut index = 0;
        while let Some(lobby) = self.lobbies.get_mut(index) {
            if lobby.engine.is_none() || lobby.match_id.is_none() || lobby.lab || lobby.computer_run.is_some() {
                index += 1;
                continue;
            }
            if lobby.seats.iter().any(|seat| !seat.computer && connected(&seat.token)) {
                lobby.last_active = Some(now);
            }
            let Some(last) = lobby.last_active else {
                lobby.last_active = Some(now);
                index += 1;
                continue;
            };
            if now.saturating_sub(last) < idle_ms {
                index += 1;
                continue;
            }
            if let Err(failure) = self.persist(index) {
                eprintln!("Idle unload failed: {failure:?}");
                index += 1;
                continue;
            }
            let lobby = self.lobbies.remove(index);
            self.token_lobby.retain(|_, id| *id != lobby.id);
            if let Some(code) = &lobby.private_code
                && self.code_lobby.get(code) == Some(&lobby.id)
            {
                self.code_lobby.remove(code);
            }
        }
    }
}

fn is_bundled(tables: &Tables, saved: &Value) -> bool {
    tables.is_bundled(saved.get("id").and_then(Value::as_str).unwrap_or_default())
}

/// `chooseOpening`: the first starting ambassador of the race, then a character, fleet and event.
fn choose_opening(tables: &Tables, engine: &Live, seat: &str, race: &str) -> Result<Value, Thrown> {
    let owned = submitted(engine, seat)?;
    let card = |instance: &Value| text(instance, "definitionId").and_then(|id| tables.card(id));
    let field = |instance: &Value, key: &str| card(instance).and_then(|card| card.get(key)).cloned().unwrap_or(Value::Null);
    let is_ambassador = |instance: &Value| field(instance, "startingAmbassador") == json!(true) && field(instance, "printedRace") == json!(race);
    let ambassador = owned.iter().find(|instance| is_ambassador(instance));
    let of_type = |kind: &str, skip: Option<&Value>| owned.iter().find(|instance| field(instance, "primaryType") == json!(kind) && Some(*instance) != skip);
    let (Some(ambassador), Some(character), Some(fleet), Some(event)) =
        (ambassador, of_type("character", ambassador), of_type("fleet", None), of_type("event", None))
    else {
        return Err(Thrown::Player(format!("No legal default opening for {race}. Choose a compatible computer deck.")));
    };
    let id = |instance: &Value| instance.get("id").cloned().unwrap_or(Value::Null);
    let mut args = Map::new();
    args.insert("ambassadorId".to_owned(), id(ambassador));
    args.insert("otherIds".to_owned(), json!([id(character), id(fleet), id(event)]));
    if race == "Non-Aligned" {
        let species = field(ambassador, "species");
        let secondary = owned.iter().find(|instance| {
            *instance != ambassador && field(instance, "startingAmbassador") == json!(true) && field(instance, "printedRace") == json!("Non-Aligned") && field(instance, "species") != species
        });
        if let Some(secondary) = secondary {
            args.insert("secondaryAmbassadorId".to_owned(), id(secondary));
        }
    }
    Ok(Value::Object(args))
}

/// The common tail after a message's own branch: show the accepted move, let computer seats
/// move, then send the lobby view (and projections) — the order Node sends them in.
pub async fn handle(shared: &Arc<Shared>, token: &str, message: &Value, admin: bool) -> Result<Answer, Thrown> {
    let step = shared.gateway().handle_sync(token, message, admin)?;
    let (mut direct, first, lobby_updates) = match step {
        Step::Done(answer) => return Ok(answer),
        Step::Tail { direct, first, lobby_updates } => (direct, first, lobby_updates),
    };
    shared.publish(&first);
    let lobby_id = {
        let gateway = shared.gateway();
        let found = gateway.lobby_for(token);
        let id = found.and_then(|index| gateway.lobbies.get(index)).map(|lobby| lobby.id.clone());
        if let Some(index) = found {
            let projections = gateway.projections(index)?;
            drop(gateway);
            shared.publish(&projections);
        }
        id
    };
    let Some(lobby_id) = lobby_id else { return Ok(Answer { direct, projections: Vec::new() }) };
    if let Err(text) = run_computers(shared, &lobby_id, COMPUTER_DECISIONS).await {
        direct.push(error("computer", &text));
    }
    let gateway = shared.gateway();
    let Some(index) = gateway.lobby_index(&lobby_id) else { return Ok(Answer { direct, projections: Vec::new() }) };
    direct.push(gateway.lobby_message(index, token)?);
    let mut projections = gateway.projections(index)?;
    if lobby_updates {
        let others: Vec<String> = gateway.lobbies.get(index).into_iter().flat_map(|lobby| lobby.seats.iter()).filter(|seat| !seat.computer && seat.token != token).map(|seat| seat.token.clone()).collect();
        for other in others {
            projections.push((other.clone(), gateway.lobby_message(index, &other)?));
        }
    }
    Ok(Answer { direct, projections })
}

/// `runComputers`: one run per table at a time; a caller that arrives meanwhile waits for it.
async fn run_computers(shared: &Arc<Shared>, lobby_id: &str, decisions: usize) -> Result<(), String> {
    let (sender, waiting) = {
        let mut gateway = shared.gateway();
        let Some(lobby) = gateway.lobby_index(lobby_id).and_then(|index| gateway.lobbies.get_mut(index)) else { return Ok(()) };
        match &lobby.computer_run {
            Some(receiver) => (None, Some(receiver.clone())),
            None => {
                let (sender, receiver) = watch::channel(None);
                lobby.computer_run = Some(receiver);
                (Some(sender), None)
            }
        }
    };
    if let Some(mut receiver) = waiting {
        let finished = receiver.wait_for(Option::is_some).await;
        return finished.map_or(Ok(()), |result| result.clone().unwrap_or(Ok(())));
    }
    let result = advance_computers(shared, lobby_id, decisions).await.map_err(|failure| match failure {
        Thrown::Player(text) => text,
        Thrown::Internal(text) => {
            eprintln!("Computer seat failed: {text}");
            "Computer could not finish its decision. Reconnect to retry.".to_owned()
        }
    });
    {
        let mut gateway = shared.gateway();
        if let Some(lobby) = gateway.lobby_index(lobby_id).and_then(|index| gateway.lobbies.get_mut(index)) {
            lobby.computer_run = None;
        }
    }
    if let Some(sender) = sender {
        sender.send_replace(Some(result.clone()));
    }
    result
}

/// `measureGame` (measurement only): play a saved match between computer seats and report how it ended.
pub async fn measure_game(shared: &Arc<Shared>, saved: Value, decisions: usize) -> Result<Value, String> {
    let lobby_id = shared.gateway().measure_setup(saved).map_err(|failure| match failure {
        Thrown::Player(text) | Thrown::Internal(text) => text,
    })?;
    let error = run_computers(shared, &lobby_id, decisions).await.err();
    let gateway = shared.gateway();
    let engine = gateway.lobby_index(&lobby_id).and_then(|index| gateway.lobbies.get(index)).and_then(|lobby| lobby.engine.as_ref()).ok_or("The measured match disappeared.")?;
    let state = serde_json::to_string(&engine.state).map_err(|failure| failure.to_string())?;
    let digest: String = Sha256::digest(state.as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect();
    let mut answer = json!({"matchId": engine.state.match_id, "version": engine.state.version, "status": engine.state.status, "digest": digest});
    if let (Some(error), Some(fields)) = (error, answer.as_object_mut()) {
        fields.insert("error".to_owned(), json!(error));
    }
    Ok(answer)
}

/// What a computer decision is made from, taken out of the table so the search runs unlocked.
struct Search {
    seat: String,
    planner: Option<TurnPlanningAgent>,
    input: AgentInput,
    start: SeatStart,
    version: i64,
    decision_id: Option<String>,
}

enum Next {
    Stop,
    Again,
    Search(Box<Search>),
    Decided { seat: String, command: Value, version: i64, decision_id: Option<String> },
}

fn decision_stamp(engine: &Live) -> (i64, Option<String>) {
    (engine.state.version, engine.state.pending.as_ref().map(|pending| pending.decision_id.clone()))
}

async fn advance_computers(shared: &Arc<Shared>, lobby_id: &str, decisions: usize) -> Result<(), Thrown> {
    let untimed = std::env::var("B5_MEASURE_UNTIMED").as_deref() == Ok("1");
    let mut attempted: Vec<String> = Vec::new();
    for guard in 0..decisions {
        // Let receipts and projections reach the sockets before the next search.
        tokio::task::yield_now().await;
        let next = shared.gateway().computer_step(lobby_id, guard, &mut attempted)?;
        let (seat, command, version, decision_id, planner) = match next {
            Next::Stop => return Ok(()),
            Next::Again => {
                publish_lobby(shared, lobby_id)?;
                continue;
            }
            Next::Decided { seat, command, version, decision_id } => (seat, command, version, decision_id, None),
            Next::Search(search) => {
                let Search { seat, planner, input, start, version, decision_id } = *search;
                let Some(mut planner) = planner else { return Err(internal("planner missing")) };
                let searched = tokio::task::spawn_blocking(move || {
                    let decided = planner.decide(&PlanRequest {
                        input: &input,
                        start: Some(&start),
                        max_steps: 192.0,
                        deadline_ms: 1000.0,
                        untimed,
                    });
                    (planner, decided)
                })
                .await
                .map_err(|_| Thrown::Player("The computer player failed. Reconnect to retry.".to_owned()))?;
                let (planner, decided) = searched;
                let command = decided.map_err(|failure| Thrown::Player(format!("Computer decision rejected: {failure}. Reconnect to retry.")))?.command;
                (seat, command, version, decision_id, Some(planner))
            }
        };
        let accepted = shared.gateway().computer_apply(lobby_id, guard, &seat, command, (version, decision_id), planner)?;
        if accepted {
            publish_lobby(shared, lobby_id)?;
        }
    }
    let gateway = shared.gateway();
    let stuck = gateway.lobby_index(lobby_id).and_then(|index| gateway.lobbies.get(index)).is_some_and(|lobby| {
        let chooser = lobby.engine.as_ref().and_then(|engine| engine.state.pending.as_ref()).map(|pending| pending.chooser_seat.as_str());
        lobby.seats.iter().any(|seat| seat.computer && Some(seat.seat_id.as_str()) == chooser)
    });
    if stuck {
        return Err(Thrown::Player("Computer reached its decision limit. Reconnect to continue.".to_owned()));
    }
    Ok(())
}

fn publish_lobby(shared: &Arc<Shared>, lobby_id: &str) -> Result<(), Thrown> {
    let gateway = shared.gateway();
    let Some(index) = gateway.lobby_index(lobby_id) else { return Ok(()) };
    let projections = gateway.projections(index)?;
    drop(gateway);
    shared.publish(&projections);
    Ok(())
}

impl Gateway {
    /// One computer step under the lock: a negotiation reply, a pass, or the inputs for a search.
    fn computer_step(&mut self, lobby_id: &str, guard: usize, attempted: &mut Vec<String>) -> Result<Next, Thrown> {
        let tables = self.tables.clone();
        let Some(index) = self.lobby_index(lobby_id) else { return Ok(Next::Stop) };
        let lobby = self.lobby(index)?;
        let Some(engine) = lobby.engine.as_mut() else { return Ok(Next::Stop) };
        if engine.state.tutorial.as_ref().is_some_and(|tutorial| serde_json::to_value(tutorial).ok().and_then(|value| value.get("stage").cloned()) != Some(json!("complete"))) {
            return Ok(Next::Stop);
        }
        let mut replied = false;
        // Negotiation replies are private, out-of-band commands: a computer may owe a draft
        // response while a human holds the ordinary decision.
        if engine.state.monitored_deals.as_ref().is_some_and(|deals| !deals.drafts.is_empty()) {
            let computers: Vec<String> = lobby.seats.iter().filter(|seat| seat.computer).map(|seat| seat.seat_id.clone()).collect();
            for seat in computers {
                let view = engine.project(&tables.content, &seat)?;
                let Some(reply) = monitored_negotiation_reply(&view).map_err(|error| Thrown::Player(error.to_string()))? else { continue };
                let arg = |key: &str| reply.pointer(&format!("/args/{key}")).map(js_string).unwrap_or_else(|| "undefined".to_owned());
                let revision = reply.pointer("/args/revision").filter(|value| !value.is_null()).map_or_else(|| arg("expectedRevision"), js_string);
                let key = format!("{seat}:{}:{revision}:{}", arg("contextId"), arg("op"));
                if attempted.contains(&key) {
                    continue;
                }
                attempted.push(key);
                let mut command = reply;
                if let Value::Object(fields) = &mut command {
                    fields.insert("matchId".to_owned(), json!(engine.state.match_id));
                    fields.insert("commandId".to_owned(), json!(format!("computer-negotiation-{}-{guard}", engine.state.version)));
                }
                if result_ok(&run_command(&tables, engine, &seat, &command)?) {
                    replied = true;
                    break;
                }
            }
        }
        if replied {
            self.persist(index)?;
            return Ok(Next::Again);
        }
        let lobby = self.lobby(index)?;
        let Some(engine) = lobby.engine.as_ref() else { return Ok(Next::Stop) };
        let Some(pending) = engine.state.pending.as_ref() else { return Ok(Next::Stop) };
        let Some(seat) = lobby.seats.iter().find(|seat| seat.seat_id == pending.chooser_seat && seat.computer) else { return Ok(Next::Stop) };
        let seat_id = seat.seat_id.clone();
        // A version that is no longer installed plays with the released player's values.
        let settings = seat.computer_player_id.as_deref().and_then(|id| tables.player(id, None).ok()).map(|player| player.settings.clone()).unwrap_or_default();
        let built = engine.engine(&tables.content);
        let observation = built.project(&seat_id).map_err(|error| Thrown::Player(error.to_string()))?;
        let (version, decision_id) = decision_stamp(engine);
        let mut input = AgentInput::new(observation);
        input.remembered_events = input.observation.get("log").cloned().unwrap_or_else(|| json!([]));
        if seat.computer_policy.as_deref() != Some("heuristic") {
            let command = LegalPassAgent.decide(&input).map_err(|error| Thrown::Player(error.to_string()))?;
            return Ok(Next::Decided { seat: seat_id, command, version, decision_id });
        }
        tables.player(seat.computer_player_id.as_deref().unwrap_or(&tables.default_player), seat.computer_player_hash.as_deref())?;
        let baseline = match &lobby.baseline {
            Some(baseline) => baseline.clone(),
            None => {
                let factions: Vec<Value> = engine
                    .state
                    .factions
                    .iter()
                    .map(|faction| {
                        json!({"seatId": faction.seat_id, "factionId": faction.faction_id, "race": faction.race,
                            "displayName": faction.display_name, "designations": faction.designations})
                    })
                    .collect();
                let manifest = serde_json::to_value(&engine.state.manifest).map_err(internal)?;
                let fresh = Engine::fresh_match_state(&engine.state.match_id, &manifest, &factions, 1.0).map_err(|error| Thrown::Player(error.to_string()))?;
                let fresh = Arc::new(fresh);
                lobby.baseline = Some(fresh.clone());
                fresh
            }
        };
        let start = built.seat_start(&seat_id, &input.observation, &baseline).map_err(|error| Thrown::Player(error.to_string()))?;
        // After a restart the seat's planner is new: give it back the standings saved with the match.
        let remembered = engine.grudges.get(&seat_id).and_then(|saved| serde_json::from_value(saved.clone()).ok());
        let planner = lobby.planners.remove(&seat_id).unwrap_or_else(|| {
            let mut planner = TurnPlanningAgent::new(HeuristicAgent::with_settings(tables.content.clone(), settings));
            if let Some(relations) = remembered {
                planner.restore_relations(relations);
            }
            planner
        });
        Ok(Next::Search(Box::new(Search { seat: seat_id, planner: Some(planner), input, start, version, decision_id })))
    }

    /// Apply a computer's decision if the table still waits on it; `true` when it moved.
    fn computer_apply(&mut self, lobby_id: &str, guard: usize, seat: &str, decided: Value, stamp: (i64, Option<String>), planner: Option<TurnPlanningAgent>) -> Result<bool, Thrown> {
        let tables = self.tables.clone();
        let Some(index) = self.lobby_index(lobby_id) else { return Ok(false) };
        let lobby = self.lobby(index)?;
        let mut relations = None;
        if let Some(planner) = planner {
            if !planner.relations().is_empty() {
                relations = Some(serde_json::to_value(planner.relations()).map_err(internal)?);
            }
            lobby.planners.insert(seat.to_owned(), planner);
        }
        let Some(engine) = lobby.engine.as_mut() else { return Ok(false) };
        if let Some(relations) = relations {
            engine.grudges.insert(seat.to_owned(), relations);
        }
        // Another seat's command may have run while this one searched.
        if decision_stamp(engine) != stamp {
            return Ok(false);
        }
        let mut command = decided;
        if let Value::Object(fields) = &mut command {
            fields.insert("commandId".to_owned(), json!(format!("computer-{}-{guard}", engine.state.version)));
            fields.insert("matchId".to_owned(), json!(engine.state.match_id));
        }
        let result = run_command(&tables, engine, seat, &command)?;
        if result.pointer("/error/code").and_then(Value::as_str) == Some("stale-version") {
            return Ok(false);
        }
        if !result_ok(&result) {
            return Err(Thrown::Player(format!(
                "Computer decision rejected: {}. Reconnect to retry.",
                result_error(&result).unwrap_or_else(|| "Unknown error".to_owned())
            )));
        }
        self.persist(index)?;
        Ok(true)
    }
}

/// `String(value)` for the negotiation dedupe key.
fn js_string(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => "null".to_owned(),
        other @ (Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => other.to_string(),
    }
}

/// Sets each bundled deck up for a practice game against another faction. A deck that cannot be set up
/// is reported as unavailable instead of failing when a player picks it. Returns those decks and why.
pub fn check_bundled_decks(tables: &mut Tables) -> Vec<(String, String)> {
    let mut failed = Vec::new();
    for deck in tables.bundled_decks() {
        let id = text(deck, "id").unwrap_or_default();
        let opponent = if text(deck, "race") == Some("Human") { "narn-war" } else { "human-diplomacy" };
        if let Err(Thrown::Player(reason) | Thrown::Internal(reason)) = practice_engine(tables, id, opponent, "Player", 11.0, false, None, None) {
            failed.push((id.to_owned(), reason));
        }
    }
    for (id, reason) in &failed {
        tables.set_unavailable(id, reason);
    }
    failed
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every bundled deck sets up; one that cannot is marked unavailable with the reason.
    #[test]
    fn bundled_decks_are_checked_at_startup() -> Result<(), String> {
        let Some(folder) = std::env::var_os("B5_SERVER_DATA") else { return Ok(()) };
        let folder = std::path::PathBuf::from(folder);
        let load = |folder: &std::path::Path| Tables::load(folder, std::path::PathBuf::from(":memory:"), &folder.join("none"), std::path::Path::new(":memory:"));
        let mut tables = load(&folder)?;
        assert!(!tables.bundled_decks().is_empty());
        assert_eq!(check_bundled_decks(&mut tables), Vec::new());

        // The same data with one deck cut to its first card.
        let broken = std::env::temp_dir().join(format!("b5-broken-deck-{}", uuid()));
        let fail = |error: std::io::Error| error.to_string();
        std::fs::create_dir_all(&broken).map_err(fail)?;
        for file in ["engine-catalog.json", "mechanics.json"] {
            std::fs::copy(folder.join(file), broken.join(file)).map_err(fail)?;
        }
        let mut data: Value = serde_json::from_str(&std::fs::read_to_string(folder.join("tables.json")).map_err(fail)?).map_err(|error| error.to_string())?;
        data.pointer_mut("/bundledDecks/0/cards").and_then(Value::as_array_mut).ok_or("no deck cards")?.truncate(1);
        let id = data.pointer("/bundledDecks/0/id").and_then(Value::as_str).ok_or("no deck id")?.to_owned();
        std::fs::write(broken.join("tables.json"), data.to_string()).map_err(fail)?;
        let tables = load(&broken);
        std::fs::remove_dir_all(&broken).map_err(fail)?;
        let mut tables = tables?;
        // The cut deck may also be the opponent of others; those fail with it.
        let failed = check_bundled_decks(&mut tables);
        assert!(failed.iter().any(|(deck, reason)| *deck == id && !reason.is_empty()));
        assert!(tables.deck_choices().iter().all(|(deck, _, _)| *deck != id));
        Ok(())
    }

    /// A table's fresh state for a fixed seed stays as saved (the TypeScript engine's, 2026-12-16). Needs the
    /// exported server data (`B5_SERVER_DATA`) for the rules manifest.
    #[test]
    fn fresh_state_matches_the_saved_one() -> Result<(), String> {
        let Some(folder) = std::env::var_os("B5_SERVER_DATA") else { return Ok(()) };
        let folder = std::path::PathBuf::from(folder);
        let check: Value = serde_json::from_str(include_str!("../test-data/fresh-match.json")).map_err(|error| error.to_string())?;
        let tables = Tables::load(&folder, std::path::PathBuf::from(":memory:"), &folder.join("none"), std::path::Path::new(":memory:"))?;
        let setups = check.get("setups").and_then(Value::as_array).cloned().unwrap_or_default();
        let seed = check.get("seed").and_then(Value::as_f64).unwrap_or_default();
        let state = fresh_state(&tables.manifest, "00000000-0000-4000-8000-000000000000", &setups, seed).map_err(|error| format!("{error:?}"))?;
        let ours = serde_json::to_value(&state).map_err(|error| error.to_string())?;
        assert_eq!(Some(&ours), check.get("state"));
        Ok(())
    }

    fn race_gateway() -> Result<Option<Gateway>, String> {
        let Some(folder) = std::env::var_os("B5_SERVER_DATA") else { return Ok(None) };
        let folder = std::path::PathBuf::from(folder);
        let tables = Tables::load(&folder, std::path::PathBuf::from(":memory:"), &folder.join("none"), std::path::Path::new(":memory:"))?;
        let store = MatchStore::open(std::path::Path::new(":memory:")).map_err(|error| error.to_string())?;
        let mut gateway = Gateway::new(Arc::new(tables), Arc::new(store));
        for token in ["ann", "ben", "cat"] {
            gateway.open_session(token, token);
        }
        Ok(Some(gateway))
    }

    /// Sends one message; `Err` holds the refusal the player reads. Only Ann is an admin.
    fn send(gateway: &mut Gateway, token: &str, message: Value) -> Result<(), String> {
        let reason = |failure: Thrown| match failure {
            Thrown::Player(text) | Thrown::Internal(text) => text,
        };
        let direct = match gateway.handle_sync(token, &message, token == "ann").map_err(reason)? {
            Step::Done(answer) => answer.direct,
            Step::Tail { direct, .. } => direct,
        };
        match direct.iter().find(|reply| text(reply, "type") == Some("error")) {
            Some(refused) => Err(text(refused, "message").unwrap_or_default().to_owned()),
            None => Ok(()),
        }
    }

    fn table(gateway: &Gateway, token: &str) -> Result<Value, String> {
        let index = gateway.lobby_for(token).ok_or("no table")?;
        gateway.lobby_view(index, token).map_err(|error| format!("{error:?}"))
    }

    fn races(view: &Value) -> Vec<String> {
        view.get("seats").and_then(Value::as_array).into_iter().flatten().filter_map(|seat| text(seat, "race")).map(str::to_owned).collect()
    }

    /// Ann hosts a race-against-race table on the Human Babylon 5 deck. Returns its id and join code.
    fn host_races(gateway: &mut Gateway, settings: Value) -> Result<(String, String), String> {
        send(gateway, "ann", json!({"type": "createLobby", "race": "Human", "humanDeckId": "human-diplomacy", "capacity": 4, "privateRoom": true}))?;
        let view = table(gateway, "ann")?;
        let id = text(&view, "lobbyId").ok_or("no id")?.to_owned();
        send(gateway, "ann", json!({"type": "configureLobby", "lobbyId": id, "raceTeams": settings}))?;
        Ok((id, text(&view, "privateCode").ok_or("no code")?.to_owned()))
    }

    #[test]
    fn only_an_admin_turns_race_against_race_on() -> Result<(), String> {
        let Some(mut gateway) = race_gateway()? else { return Ok(()) };
        send(&mut gateway, "ben", json!({"type": "createLobby", "race": "Human", "humanDeckId": "human-diplomacy", "capacity": 4, "privateRoom": true}))?;
        let id = text(&table(&gateway, "ben")?, "lobbyId").ok_or("no id")?.to_owned();
        let refused = send(&mut gateway, "ben", json!({"type": "configureLobby", "lobbyId": id, "raceTeams": {"power": 36, "lead": 12}}));
        assert_eq!(refused, Err("Admin access required.".to_owned()));
        assert_eq!(table(&gateway, "ben")?.get("raceTeams"), None);
        // Ben still sets up his table, and may join an admin's.
        send(&mut gateway, "ben", json!({"type": "configureLobby", "lobbyId": id, "capacity": 6}))?;
        let (_, code) = host_races(&mut gateway, json!({"power": 36, "lead": 12}))?;
        send(&mut gateway, "cat", json!({"type": "joinLobby", "privateCode": code}))?;
        assert!(table(&gateway, "cat")?.get("raceTeams").is_some());
        Ok(())
    }

    /// Two people create, join, fill, start, save and resume a race-against-race table.
    #[test]
    fn race_against_race_table_plays_from_setup_to_resume() -> Result<(), String> {
        let Some(mut gateway) = race_gateway()? else { return Ok(()) };
        let (id, code) = host_races(&mut gateway, json!({"power": 36, "lead": 12}))?;
        send(&mut gateway, "ben", json!({"type": "joinLobby", "privateCode": code}))?;
        let view = table(&gateway, "ben")?;
        assert_eq!(races(&view), ["Human", "Human"]);
        assert_eq!(view.get("raceTeams"), Some(&json!({"power": 36, "lead": 12, "problem": null})));
        // Ben sees the host's changes.
        let step = gateway.handle_sync("ann", &json!({"type": "configureLobby", "lobbyId": id, "raceTeams": {"power": 36, "lead": 12}}), true);
        assert!(matches!(step, Ok(Step::Tail { lobby_updates: true, .. })));
        send(&mut gateway, "ann", json!({"type": "configureLobby", "lobbyId": id, "fillComputers": true}))?;
        let view = table(&gateway, "ann")?;
        let seated = races(&view);
        assert_eq!(seated.len(), 4);
        assert_eq!(seated.get(2), seated.get(3));
        assert_ne!(seated.first(), seated.get(2));
        send(&mut gateway, "ann", json!({"type": "startMatch", "lobbyId": id}))?;

        let index = gateway.lobby_for("ann").ok_or("no table")?;
        let state = &gateway.lobbies.get(index).and_then(|lobby| lobby.engine.as_ref()).ok_or("not started")?.state;
        let (match_id, hash) = (state.match_id.clone(), state.manifest.manifest_hash.clone());
        assert_eq!((state.manifest.victory_power, state.manifest.major_margin), (36, 12));
        assert_eq!(state.manifest.mechanism_owners.victories, "race-teams");

        // A restarted server has only the save.
        let mut restarted = Gateway::new(gateway.tables.clone(), gateway.store.clone());
        assert!(restarted.resume(&match_id).map_err(|error| format!("{error:?}"))?);
        let view = table(&restarted, "ben")?;
        assert_eq!(view.get("raceTeams"), Some(&json!({"power": 36, "lead": 12, "problem": null})));
        assert_eq!(text(&view, "manifestHash"), Some(hash.as_str()));
        Ok(())
    }

    #[test]
    fn race_against_race_refuses_bad_settings_and_line_ups() -> Result<(), String> {
        let Some(mut gateway) = race_gateway()? else { return Ok(()) };
        let (id, code) = host_races(&mut gateway, json!({"power": 40, "lead": 20}))?;
        let configure = |change: Value| {
            let mut message = json!({"type": "configureLobby", "lobbyId": id});
            if let (Some(fields), Value::Object(change)) = (message.as_object_mut(), change) {
                fields.extend(change);
            }
            message
        };
        let refused = |gateway: &mut Gateway, token: &str, message: Value, part: &str| {
            let answer = send(gateway, token, message);
            assert!(answer.as_ref().is_err_and(|text| text.contains(part)), "expected {part:?}, got {answer:?}");
        };
        for power in [json!(29), json!(41), json!(35.5), json!("40")] {
            refused(&mut gateway, "ann", configure(json!({"raceTeams": {"power": power, "lead": 20}})), "30 to 40");
        }
        for lead in [json!(9), json!(21), Value::Null] {
            refused(&mut gateway, "ann", configure(json!({"raceTeams": {"power": 40, "lead": lead}})), "10 to 20");
        }
        refused(&mut gateway, "ann", configure(json!({"capacity": 5})), "4, 6, 8 or 10");
        refused(&mut gateway, "ann", configure(json!({"capacity": 2})), "4, 6, 8 or 10");
        send(&mut gateway, "ann", configure(json!({"addComputerDeckId": "psi-corps-control"})))?;
        refused(&mut gateway, "ann", configure(json!({"addComputerDeckId": "human-home-politics"})), "Human already has two");
        refused(&mut gateway, "ben", json!({"type": "joinLobby", "privateCode": code, "humanDeckId": "human-home-politics"}), "Human already has two");
        send(&mut gateway, "ben", json!({"type": "joinLobby", "privateCode": code, "humanDeckId": "narn-war"}))?;
        refused(&mut gateway, "ben", configure(json!({"humanDeckId": "human-home-politics"})), "Human already has two");
        refused(&mut gateway, "ben", configure(json!({"raceTeams": null})), "Only the host");
        send(&mut gateway, "ann", configure(json!({"addComputerDeckId": "minbari-fleets"})))?;
        refused(&mut gateway, "ann", json!({"type": "startMatch", "lobbyId": id}), "Find a partner for Narn, Minbari");
        // Minbari goes; filling then gives Narn its second faction.
        send(&mut gateway, "ann", configure(json!({"removeComputerSeat": "seat-4"})))?;
        send(&mut gateway, "ann", configure(json!({"fillComputers": true})))?;
        assert_eq!(races(&table(&gateway, "ann")?), ["Human", "Human", "Narn", "Narn"]);
        // Four opposing races need more paired decks than are bundled; nothing is added.
        send(&mut gateway, "ann", configure(json!({"capacity": 10})))?;
        refused(&mut gateway, "ann", configure(json!({"fillComputers": true})), "Not enough races");
        assert_eq!(races(&table(&gateway, "ann")?).len(), 4);
        // Back in a free-for-all the limits no longer apply.
        send(&mut gateway, "ann", configure(json!({"raceTeams": null})))?;
        send(&mut gateway, "ann", configure(json!({"addComputerDeckId": "human-home-politics"})))?;
        refused(&mut gateway, "ann", configure(json!({"raceTeams": {"power": 40, "lead": 20}})), "Human has more");
        Ok(())
    }

    /// A player who joins without a choice is the host's partner even when another race also lacks one.
    #[test]
    fn joining_fills_the_hosts_race_first() -> Result<(), String> {
        let Some(mut gateway) = race_gateway()? else { return Ok(()) };
        let (id, code) = host_races(&mut gateway, json!({"power": 30, "lead": 10}))?;
        send(&mut gateway, "ann", json!({"type": "configureLobby", "lobbyId": id, "humanDeckId": "narn-home-peace"}))?;
        send(&mut gateway, "ann", json!({"type": "configureLobby", "lobbyId": id, "addComputerDeckId": "human-diplomacy"}))?;
        for token in ["ben", "cat"] {
            send(&mut gateway, token, json!({"type": "joinLobby", "privateCode": code}))?;
        }
        assert_eq!(races(&table(&gateway, "ann")?), ["Narn", "Human", "Narn", "Human"]);
        Ok(())
    }

    /// The server's hash matches `resolvePackages`, so changed values are hashed the same way.
    #[test]
    fn race_manifest_hash_follows_its_values() -> Result<(), String> {
        let Some(gateway) = race_gateway()? else { return Ok(()) };
        let hash = |power, lead| gateway.tables.table_manifest(Some(RaceTeams { power, lead })).get("manifestHash").cloned();
        let folder = std::path::PathBuf::from(std::env::var_os("B5_SERVER_DATA").ok_or("no data")?);
        let data: Value = serde_json::from_str(&std::fs::read_to_string(folder.join("tables.json")).map_err(|error| error.to_string())?).map_err(|error| error.to_string())?;
        assert_eq!(hash(40, 20).as_ref(), data.pointer("/raceManifest/manifestHash"));
        assert_ne!(hash(39, 20), hash(40, 20));
        assert_ne!(hash(40, 19), hash(40, 20));
        Ok(())
    }

    /// Crash window: the archive holds an action the saved state lacks. Reopening replays it
    /// from the archive instead of branching history, and adds no frame.
    #[test]
    fn recording_recovers_an_unsaved_action() -> Result<(), String> {
        let Some(folder) = std::env::var_os("B5_SERVER_DATA") else { return Ok(()) };
        let folder = std::path::PathBuf::from(folder);
        let fail = |error: Thrown| match error {
            Thrown::Player(text) | Thrown::Internal(text) => text,
        };
        let tables = Tables::load(&folder, std::path::PathBuf::from(":memory:"), &folder.join("none"), std::path::Path::new(":memory:"))?;
        let mut practice = practice_engine(&tables, "human-diplomacy", "narn-war", "Tester", 5.0, false, None, Some(("p".to_owned(), "h".to_owned()))).map_err(fail)?;
        let saved = practice.live.state.clone();
        let observation = practice.live.project(&tables.content, "seat-1").map_err(fail)?;
        let decision = observation.pointer("/pending/decision").ok_or("no decision")?;
        let option = decision.pointer("/options/0/id").cloned().ok_or("no option")?;
        let command = json!({"matchId": saved.match_id, "commandId": "test-1", "expectedVersion": saved.version, "kind": "submitChoice",
            "args": {"decisionId": decision.get("decisionId"), "optionIds": [option]}});
        // A computer seat's standings are written into the frames that follow.
        practice.live.grudges.insert("seat-2".to_owned(), json!({"turn": 1.0, "standing": {"seat-1": -4.0}, "counted": []}));
        assert!(result_ok(&run_command(&tables, &mut practice.live, "seat-1", &command).map_err(fail)?));
        let last = |tables: &Tables| tables.replays.summary(&saved.match_id).ok().flatten().and_then(|summary| summary.get("lastSequence").and_then(Value::as_i64));
        let newest = tables.replays.frames(&saved.match_id, last(&tables).unwrap_or_default() - 1, 1)?;
        assert_eq!(newest.first().and_then(|frame| frame.pointer("/observation/relations/seat-2/seat-1")), Some(&json!(-4.0)));
        let frames = last(&tables);
        let mut resumed = Live::new(saved.clone());
        record(&tables, &mut resumed, Vec::new()).map_err(fail)?;
        assert_eq!(resumed.state.version, practice.live.state.version);
        assert_eq!(last(&tables), frames);
        // A save ahead of its recording is refused rather than skipping actions.
        let mut ahead = Live::new(practice.live.state.clone());
        ahead.state.version += 5;
        assert!(record(&tables, &mut ahead, Vec::new()).is_err());
        Ok(())
    }
}
