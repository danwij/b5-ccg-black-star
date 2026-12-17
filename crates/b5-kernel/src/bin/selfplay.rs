//! Rust-only computer-player self-play: seeded games played by Rust planner seats on the Rust
//! engine, one JSONL line per game.
//!
//!   selfplay <run-dir> <out.jsonl> [--games N] [--decisions N] [--only text] [--strict] [--timed] [--own seats] [--no-previews] [--settings file]
//!
//! `--settings` changes the computer player's values without a rebuild; `player-settings.json` lists them.
//! `--no-previews` is the faster training mode: menus carry no impact previews. Players decide differently without them.
//!
//! `<run-dir>` holds `catalog.json` and `setups/*.json`, written once by the TypeScript match setup
//! (`.b5-experiments/rust-selfplay-20261207/export-setups.test.ts.txt`). A guard a seat hits in the
//! real engine ends that game as `unsupported`. A guard hit only inside the planner's search prunes
//! that branch; it is recorded as `searchGuards`, and ends the game too with `--strict`.

#![forbid(unsafe_code)]
#![expect(clippy::print_stderr, reason = "a command-line tool reports on standard error")]

// Owner-approved allocator trial (2026-12-09); the Node add-on keeps the default allocator.
#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

use b5_kernel::agent::{AgentInput, DecisionAgent, heuristic::HeuristicAgent, settings::PlayerSettings};
use b5_kernel::engine::{
    Engine, content::Content, error::EngineError, planner::PlanRequest, planner_agent::TurnPlanningAgent,
};
use b5_kernel::model::{CardDefinition, MatchCommand, MatchState};
use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    error::Error,
    fs,
    io::Write,
    path::Path,
    sync::Arc,
    time::Instant,
};

struct Options {
    games: usize,
    decisions: usize,
    only: String,
    strict: bool,
    timed: bool,
    trace: usize,
    /// Leave out the options that hit an untranslated guard, and record the guards.
    discover: bool,
    /// Lockstep (`--own seat-1,seat-2`): this process decides only these seats and writes each of
    /// their commands as a JSON line to stdout; the other seats' commands are read from stdin. Two
    /// processes (e.g. two player versions) then play one deterministic game, relayed by a driver.
    own: Option<BTreeSet<String>>,
    previews: bool,
    /// The values of every seat this process decides.
    settings: PlayerSettings,
}

fn field<'v>(value: &'v Value, key: &str) -> &'v Value {
    value.get(key).unwrap_or(&Value::Null)
}

/// Discovery's key for a decision's banned options: its event sequence and prompt, so a ban survives
/// paging (each page is a new decision ID at the same sequence).
fn ban_key(view: &Value) -> Option<String> {
    let id = view.pointer("/pending/decisionId").and_then(Value::as_str)?;
    let prompt = view.pointer("/pending/decision/prompt").and_then(Value::as_str).unwrap_or_default();
    Some(format!("{}|{prompt}", id.rsplit_once('-').map_or(id, |(prefix, _)| prefix)))
}

fn guard_text(error: &EngineError) -> Option<String> {
    match error {
        EngineError::Unsupported(path) => Some((*path).to_owned()),
        EngineError::Rejected(_) | EngineError::InvalidContent(_) | EngineError::Unrepresentable(_) | EngineError::Invariant(_) | EngineError::Warned(_) | EngineError::Refused(_) | EngineError::Paused | EngineError::Settled => None,
    }
}

fn add(total: &mut Map<String, Value>, phases: &Value) {
    for (key, value) in phases.as_object().into_iter().flatten() {
        if let Some(number) = value.as_f64() {
            let sum = total.get(key).and_then(Value::as_f64).unwrap_or(0.0) + number;
            total.insert(key.clone(), json!(sum));
        }
    }
}

struct Played {
    reason: String,
    guards: BTreeMap<String, u32>,
    search_guards: BTreeMap<String, u32>,
    decisions: usize,
    turn: Value,
    ms: Vec<f64>,
    phases: Map<String, Value>,
    first: Vec<Value>,
    detail: String,
    winners: Value,
    /// Discovery: guard to (kinds, hits, first turn, first decision).
    discovered: BTreeMap<String, (BTreeSet<&'static str>, u32, Value, usize)>,
}

fn note(played: &mut Played, guard: &str, kind: &'static str, turn: Value, hits: u32) {
    let decision = played.decisions;
    let entry = played.discovered.entry(guard.to_owned()).or_insert_with(|| (BTreeSet::new(), 0, turn, decision));
    entry.0.insert(kind);
    entry.1 += hits;
}

fn play(setup: &Value, content: &Arc<Content>, options: &Options) -> Result<Played, Box<dyn Error>> {
    let state: MatchState = serde_json::from_value(setup.get("state").cloned().unwrap_or(Value::Null))?;
    let baseline: MatchState = serde_json::from_value(setup.get("baseline").cloned().unwrap_or(Value::Null))?;
    let mut engine = Engine::new(state, content.clone());
    let mut planners: HashMap<String, TurnPlanningAgent> = HashMap::new();
    let mut played = Played {
        reason: String::new(),
        guards: BTreeMap::new(),
        search_guards: BTreeMap::new(),
        decisions: 0,
        turn: Value::Null,
        ms: Vec::new(),
        phases: Map::new(),
        first: Vec::new(),
        detail: String::new(),
        winners: Value::Null,
        discovered: BTreeMap::new(),
    };
    let mut banned_options: HashMap<String, BTreeSet<String>> = HashMap::new();
    // Discovery: applied decisions in a row that logged no event (a choice cycling without progress).
    let (mut quiet, mut last_sequence) = (0_u32, -1_i64);
    let ended = |played: &mut Played, reason: &str, detail: String| {
        reason.clone_into(&mut played.reason);
        played.detail = detail;
    };
    'game: while played.reason.is_empty() {
        if serde_json::to_value(engine.state.status)? == json!("finished") {
            ended(&mut played, "finished", String::new());
            break;
        }
        let Some(seat) = engine.state.pending.as_ref().map(|pending| pending.chooser_seat.clone()) else {
            ended(&mut played, "no-pending-decision", String::new());
            break;
        };
        if played.decisions >= options.decisions {
            ended(&mut played, "decision-limit", String::new());
            break;
        }
        let started = Instant::now();
        let mut tries = 0;
        let done = 'attempt: loop {
        engine.discovery_reset();
        let step = (|| -> Result<(Value, Value, Option<Value>), EngineError> {
            let mut observation = engine.project(&seat)?;
            if options.discover
                && let Some(banned) = ban_key(&observation).and_then(|key| banned_options.get(&key))
            {
                // Options an earlier try of this decision found untranslated are not offered.
                if let Some(menu) = observation.pointer_mut("/pending/decision/options").and_then(Value::as_array_mut) {
                    menu.retain(|option| !option.get("id").and_then(Value::as_str).is_some_and(|id| banned.contains(id)));
                    let min = observation.pointer("/pending/decision/min").and_then(Value::as_f64).unwrap_or(0.0);
                    let left = observation.pointer("/pending/decision/options").and_then(Value::as_array).map_or(0, Vec::len);
                    if (left as f64) < min {
                        return Err(EngineError::Rejected("discovery: no option left".to_owned()));
                    }
                }
            }
            // `B5_SELFPLAY_OPTIONS_AT=n` prints the option IDs offered at decision n, for parity triage.
            if std::env::var("B5_SELFPLAY_OPTIONS_AT").ok().and_then(|n| n.parse::<usize>().ok()) == Some(played.decisions) {
                let ids: Vec<&str> = observation.pointer("/pending/decision/options").and_then(Value::as_array).into_iter().flatten()
                    .filter_map(|option| option.get("id").and_then(Value::as_str)).collect();
                eprintln!("options at {}: {ids:?}", played.decisions);
                if let Ok(path) = std::env::var("B5_SELFPLAY_OPTIONS_OUT") {
                    fs::write(path, observation.pointer("/pending/decision/options").map(Value::to_string).unwrap_or_default())
                        .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
                }
            }
            // Lockstep: another process decides this seat; its command arrives as one JSON line on stdin.
            if options.own.as_ref().is_some_and(|own| !own.contains(&seat)) {
                let mut line = String::new();
                std::io::stdin().read_line(&mut line).map_err(|error| EngineError::Unrepresentable(format!("lockstep: {error}")))?;
                let command: Value = serde_json::from_str(&line).map_err(|error| EngineError::Unrepresentable(format!("lockstep: {error}")))?;
                return Ok((command, observation, None));
            }
            let packet = engine.capture_public_state_from(&seat, &observation)?;
            let mut input = AgentInput::new(observation);
            input.remembered_events = input.observation.get("log").cloned().unwrap_or_else(|| json!([]));
            let agent = planners
                .entry(seat.clone())
                .or_insert_with(|| TurnPlanningAgent::new(HeuristicAgent::with_settings(content.clone(), options.settings.clone())));
            let decided = agent
                .decide(&PlanRequest {
                    input: &input,
                    packet: Some(&packet),
                    baseline: Some(&baseline),
                    max_steps: 192.0,
                    deadline_ms: 1000.0,
                    untimed: !options.timed,
                })
                .map_err(|error| match error {
                    b5_kernel::agent::AgentError::Engine(error) => error,
                    b5_kernel::agent::AgentError::Rejected(message) => EngineError::Rejected(message),
                })?;
            let mut decided = decided;
            // A plan that still names an option found untranslated: the heuristic picks among the rest.
            if options.discover
                && let Some(banned) = ban_key(&input.observation).and_then(|key| banned_options.get(&key))
                && decided.command.pointer("/args/optionIds").and_then(Value::as_array).is_some_and(|ids| ids.iter().any(|id| id.as_str().is_some_and(|id| banned.contains(id))))
            {
                decided.command = HeuristicAgent::with_settings(content.clone(), options.settings.clone())
                    .decide(&input)
                    .map_err(|error| match error {
                        b5_kernel::agent::AgentError::Engine(error) => error,
                        b5_kernel::agent::AgentError::Rejected(message) => EngineError::Rejected(message),
                    })?;
            }
            // `B5_SELFPLAY_PLAN_OUT=file` with `B5_SELFPLAY_PLAN_FROM=n` appends the planner's state after
            // each decision from n on, for parity triage.
            if let (Ok(path), Some(from)) = (
                std::env::var("B5_SELFPLAY_PLAN_OUT"),
                std::env::var("B5_SELFPLAY_PLAN_FROM").ok().and_then(|n| n.parse::<usize>().ok()),
            ) && played.decisions >= from
            {
                let row = json!({"index": played.decisions, "seat": seat, "path": decided.path, "command": decided.command,
                    "revisions": agent.revisions, "failures": agent.failures, "plan": agent.plan(), "diagnostics": agent.diagnostics});
                let mut file = fs::OpenOptions::new().create(true).append(true).open(path)
                    .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
                file.write_all(format!("{row}
").as_bytes())
                    .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
            }
            let diagnostics = agent
                .diagnostics
                .as_ref()
                .map(|d| json!({"phases": d.phases, "unsupported": d.unsupported, "path": decided.path}));
            Ok((decided.command, input.observation, diagnostics))
        })();
        match step {
            Ok(done) => break 'attempt Some(done),
            Err(error) => {
                let turn = json!(engine.state.turn);
                if options.discover && tries < 40 {
                    if let Some(guard) = guard_text(&error) {
                        note(&mut played, &guard, "view", turn, 1);
                        if let Some(culprit) = engine.discovery_culprit() {
                            engine.discovery_ban(&culprit);
                            tries += 1;
                            continue 'attempt;
                        }
                        ended(&mut played, "stuck", guard);
                        break 'attempt None;
                    }
                    if matches!(&error, EngineError::Rejected(message) if message == "discovery: no option left") {
                        let last = played.discovered.keys().next_back().cloned().unwrap_or_default();
                        ended(&mut played, "stuck", last);
                        break 'attempt None;
                    }
                }
                match guard_text(&error) {
                    Some(guard) => {
                        *played.guards.entry(guard.clone()).or_default() += 1;
                        ended(&mut played, "unsupported", guard);
                    }
                    None => ended(&mut played, "error", error.to_string()),
                }
                break 'attempt None;
            }
        }
        };
        let Some((command, observation, diagnostics)) = done else { break };
        if options.own.as_ref().is_some_and(|own| own.contains(&seat)) {
            let mut stdout = std::io::stdout().lock();
            writeln!(stdout, "{command}")?;
            stdout.flush()?;
        }
        played.ms.push(started.elapsed().as_secs_f64() * 1000.0);
        played.turn = observation.get("turn").cloned().unwrap_or(Value::Null);
        if let Some(diagnostics) = &diagnostics {
            add(&mut played.phases, field(diagnostics, "phases"));
            for (name, count) in field(diagnostics, "unsupported").as_object().into_iter().flatten() {
                let name = name.strip_prefix("not translated yet: ").unwrap_or(name).to_owned();
                let hits = u32::try_from(count.as_u64().unwrap_or(0))?;
                if options.discover {
                    note(&mut played, &name, "search", observation.get("turn").cloned().unwrap_or(Value::Null), hits);
                }
                *played.search_guards.entry(name).or_default() += hits;
            }
        }
        let mut command = command;
        if let Some(fields) = command.as_object_mut() {
            fields.insert("matchId".into(), json!(engine.state.match_id));
            fields.insert("commandId".into(), json!(format!("selfplay-{}", played.decisions)));
        }
        let traced = played.first.len() < options.trace;
        if traced {
            let pruned = diagnostics.as_ref().is_some_and(|d| field(d, "unsupported").as_object().is_some_and(|u| !u.is_empty()));
            let path = diagnostics.as_ref().map_or(Value::Null, |d| field(d, "path").clone());
            played.first.push(json!({"seat": seat, "kind": field(&command, "kind"), "args": field(&command, "args"), "pruned": pruned, "path": path}));
        }
        let shown = command.to_string();
        let command: MatchCommand = serde_json::from_value(command)?;
        let snapshot = options.discover.then(|| engine.clone());
        engine.discovery_reset();
        let events_before = engine.state.events.len();
        match engine.apply(&seat, &command) {
            Ok(result) if result.ok => {
                // `B5_SELFPLAY_EVENTS_AT=n` prints the public events decision n added, for parity triage.
                if std::env::var("B5_SELFPLAY_EVENTS_AT").ok().and_then(|n| n.parse::<usize>().ok()) == Some(played.decisions) {
                    for event in engine.state.events.iter().skip(events_before) {
                        eprintln!("  {} {} {}", event.sequence, event.r#type, event.summary);
                    }
                }
                // Discovery takes some commands back; a replay applies only the marked ones.
                if traced && let Some(entry) = played.first.last_mut().and_then(Value::as_object_mut) {
                    entry.insert("applied".to_owned(), Value::Bool(true));
                }
                played.decisions += 1;
                if options.discover {
                    quiet = if engine.state.sequence == last_sequence { quiet + 1 } else { 0 };
                    last_sequence = engine.state.sequence;
                    if quiet > 40 {
                        let last = played.discovered.keys().next_back().cloned().unwrap_or_default();
                        ended(&mut played, "stuck", format!("no progress for 40 decisions; last guard {last}"));
                    }
                }
            }
            Ok(result) => {
                let message = result.error.map(|error| error.message).unwrap_or_default();
                eprintln!("rejected at decision {}: {shown}", played.decisions);
                // Discovery's heuristic fallback skips the planner's simulation, so it can pick an
                // option the engine then rejects: take it back and offer the rest, as for a guard.
                if let Some(before) = snapshot {
                    engine = before;
                    let turn = played.turn.clone();
                    note(&mut played, &format!("rejected: {message}"), "apply", turn, 1);
                    let decision = ban_key(&engine.project(&seat)?).unwrap_or_default();
                    let chosen: Vec<String> = command.args.get("optionIds").and_then(Value::as_array).into_iter().flatten()
                        .filter_map(|id| id.as_str().map(str::to_owned)).collect();
                    let seen = banned_options.entry(decision).or_default();
                    if chosen.is_empty() || chosen.iter().all(|id| seen.contains(id)) {
                        ended(&mut played, "rejected", message);
                    }
                    seen.extend(chosen);
                    continue 'game;
                }
                ended(&mut played, "rejected", message);
            }
            Err(error) => match (guard_text(&error), snapshot) {
                (Some(guard), Some(before)) => {
                    // The chosen action is untranslated: take it back, offer the rest.
                    // Building the next decision's options inside the command names a card; else the chosen option is the cause.
                    let culprit = engine.discovery_culprit();
                    engine = before;
                    let turn = played.turn.clone();
                    note(&mut played, &guard, "apply", turn, 1);
                    let chosen: Vec<String> = match command.args.get("optionIds").and_then(Value::as_array) {
                        Some(ids) => ids.iter().filter_map(|id| id.as_str().map(str::to_owned)).collect(),
                        None => command.args.get("actionId").and_then(Value::as_str).map(str::to_owned).into_iter().collect(),
                    };
                    let decision = ban_key(&engine.project(&seat)?).unwrap_or_default();
                    if let Some(card) = culprit {
                        engine.discovery_ban(&card);
                        continue 'game;
                    }
                    let seen = banned_options.entry(decision).or_default();
                    if chosen.iter().all(|id| seen.contains(id)) {
                        ended(&mut played, "stuck", guard);
                    }
                    seen.extend(chosen);
                    continue 'game;
                }
                (Some(guard), None) => {
                    *played.guards.entry(guard.clone()).or_default() += 1;
                    ended(&mut played, "unsupported", guard);
                }
                (None, _) => ended(&mut played, "error", error.to_string()),
            },
        }
        if options.strict && !played.search_guards.is_empty() && played.reason.is_empty() {
            ended(&mut played, "unsupported", "search guard (--strict)".to_owned());
        }
    }
    played.winners = serde_json::to_value(&engine.state)?.get("winners").cloned().unwrap_or(Value::Null);
    Ok(played)
}

fn run() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (Some(dir), Some(out)) = (args.first(), args.get(1)) else {
        return Err("usage: selfplay <run-dir> <out.jsonl> [--games N] [--decisions N] [--only text] [--strict] [--timed] [--no-previews] [--settings file]".into());
    };
    let mut options = Options { games: usize::MAX, decisions: 400, only: String::new(), strict: false, timed: false, trace: 8, discover: false, own: None, previews: true, settings: PlayerSettings::default() };
    let mut rest = args.iter().skip(2);
    while let Some(flag) = rest.next() {
        let mut value = || rest.next().cloned().ok_or("a flag is missing its value");
        match flag.as_str() {
            "--games" => options.games = value()?.parse()?,
            "--decisions" => options.decisions = value()?.parse()?,
            "--only" => options.only = value()?,
            "--strict" => options.strict = true,
            "--timed" => options.timed = true,
            "--trace" => options.trace = value()?.parse()?,
            "--discover" => options.discover = true,
            "--own" => options.own = Some(value()?.split(',').map(str::to_owned).collect()),
            "--no-previews" => options.previews = false,
            "--settings" => options.settings = PlayerSettings::parse(&fs::read_to_string(value()?)?)?,
            other => return Err(format!("unknown flag {other}").into()),
        }
    }
    // Typed straight from the file: a JSON tree of the catalog is about 30 MB at start-up.
    let catalog: IndexMap<String, CardDefinition> = serde_json::from_slice(&fs::read(Path::new(dir).join("catalog.json"))?)?;
    // A streamed parse leaves growth slack in its Vecs and Strings (about 4 MB, held all run); clones are sized exactly.
    let catalog: IndexMap<String, CardDefinition> = catalog.into_iter().map(|(id, definition)| (id, definition.clone())).collect();
    let mut content = Content::from_typed_catalog(catalog)?;
    content.without_previews = !options.previews;
    let content = Arc::new(content);
    let mut files: Vec<_> = fs::read_dir(Path::new(dir).join("setups"))?.collect::<Result<_, _>>()?;
    files.sort_by_key(fs::DirEntry::file_name);
    let mut out = fs::File::create(out)?;
    let mut ran = 0;
    for file in files {
        let name = file.file_name().to_string_lossy().trim_end_matches(".json").to_owned();
        if !name.contains(&options.only) || ran >= options.games {
            continue;
        }
        ran += 1;
        let setup: Value = serde_json::from_slice(&fs::read(file.path())?)?;
        // `B5_SELFPLAY_CHECK_FRESH=1` compares Engine::fresh_match_state with the setup's TypeScript
        // baseline (createMatchState for the same factions) instead of playing.
        if std::env::var_os("B5_SELFPLAY_CHECK_FRESH").is_some() {
            let state = field(&setup, "state");
            let seats: Vec<Value> = field(state, "factions").as_array().into_iter().flatten().cloned().collect();
            let fresh = Engine::fresh_match_state(field(state, "matchId").as_str().unwrap_or_default(), field(state, "manifest"), &seats, 1.0)?;
            let made = serde_json::to_value(&fresh)?;
            let expected = field(&setup, "baseline");
            let keys: BTreeSet<&String> = made.as_object().into_iter().flatten().chain(expected.as_object().into_iter().flatten()).map(|(k, _)| k).collect();
            let differing: Vec<&&String> = keys.iter().filter(|k| made.get(k.as_str()) != expected.get(k.as_str())).collect();
            eprintln!("{name}: {}", if differing.is_empty() { "fresh state equal".to_owned() } else { format!("differs at {differing:?}") });
            continue;
        }
        let started = Instant::now();
        let played = play(&setup, &content, &options)?;
        let wall = started.elapsed().as_secs_f64() * 1000.0;
        let mut sorted = played.ms.clone();
        sorted.sort_by(f64::total_cmp);
        let mean = if sorted.is_empty() { 0.0 } else { sorted.iter().sum::<f64>() / sorted.len() as f64 };
        let p50 = sorted.get(sorted.len().div_euclid(2)).copied().unwrap_or(0.0);
        let p95 = sorted.get((sorted.len() * 95).div_euclid(100).min(sorted.len().saturating_sub(1))).copied().unwrap_or(0.0);
        let max = sorted.last().copied().unwrap_or(0.0);
        let line = json!({
            "game": name, "seed": field(&setup, "seed"), "decks": field(&setup, "decks"), "decisions": played.decisions,
            "turns": played.turn, "endReason": played.reason, "previews": options.previews, "settings": options.settings, "detail": played.detail,
            "wallMs": wall, "msPerDecisionMean": mean, "msPerDecisionP50": p50, "msPerDecisionP95": p95, "msPerDecisionMax": max,
            "phases": played.phases, "guards": played.guards, "searchGuards": played.search_guards,
            "firstDecisions": played.first, "winners": played.winners,
            "discovery": played.discovered.iter().map(|(guard, (kinds, hits, turn, decision))| (guard.clone(), json!({"kinds": kinds, "hits": hits, "firstTurn": turn, "firstDecision": decision}))).collect::<Map<String, Value>>(),
        });
        writeln!(out, "{line}")?;
        out.flush()?;
        eprintln!("{name}: {} after {} decisions, {wall:.0} ms", played.reason, played.decisions);
    }
    Ok(())
}

fn main() -> std::process::ExitCode {
    // `B5_SELFPLAY_STACK_KB` runs the games on a thread with that stack, to measure how deep they go.
    let stack = std::env::var("B5_SELFPLAY_STACK_KB").ok().and_then(|kb| kb.parse::<usize>().ok());
    let outcome = match stack {
        Some(kb) => std::thread::Builder::new()
            .stack_size(kb << 10)
            .spawn(|| run().map_err(|error| error.to_string()))
            .map_err(|error| error.to_string())
            .and_then(|games| games.join().unwrap_or_else(|_| Err("the game thread panicked".to_owned()))),
        None => run().map_err(|error| error.to_string()),
    };
    #[cfg(feature = "repeat-probe")]
    if let Some(path) = std::env::var_os("B5_REPEAT_PROBE_OUT")
        && let Err(error) = b5_kernel::engine::repeat_probe::write_report(Path::new(&path))
    {
        eprintln!("selfplay: repeat probe report: {error}");
    }
    match outcome {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("selfplay: {error}");
            std::process::ExitCode::FAILURE
        }
    }
}
