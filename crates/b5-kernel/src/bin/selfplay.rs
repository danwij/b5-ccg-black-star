//! Rust-only computer-player self-play: seeded games played by Rust planner seats on the Rust
//! engine, one JSONL line per game.
//!
//!   selfplay <run-dir> <out.jsonl> [--games N] [--decisions N] [--only text] [--strict] [--timed]
//!
//! `<run-dir>` holds `catalog.json` and `setups/*.json`, written once by the TypeScript match setup
//! (`.b5-experiments/rust-selfplay-20261207/export-setups.test.ts.txt`). A guard a seat hits in the
//! real engine ends that game as `unsupported`. A guard hit only inside the planner's search prunes
//! that branch; it is recorded as `searchGuards`, and ends the game too with `--strict`.

#![forbid(unsafe_code)]
#![expect(clippy::print_stderr, reason = "a command-line tool reports on standard error")]

use b5_kernel::agent::{AgentInput, heuristic::HeuristicAgent};
use b5_kernel::engine::{
    Engine, content::Content, error::EngineError, planner::PlanRequest, planner_agent::TurnPlanningAgent,
};
use b5_kernel::model::{MatchCommand, MatchState};
use serde_json::{Map, Value, json};
use std::{
    collections::{BTreeMap, HashMap},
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
}

fn field<'v>(value: &'v Value, key: &str) -> &'v Value {
    value.get(key).unwrap_or(&Value::Null)
}

fn guard_text(error: &EngineError) -> Option<String> {
    match error {
        EngineError::Unsupported(path) => Some((*path).to_owned()),
        EngineError::Rejected(_) | EngineError::InvalidContent(_) | EngineError::Unrepresentable(_) | EngineError::Invariant(_) | EngineError::Paused | EngineError::Settled => None,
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
    };
    let ended = |played: &mut Played, reason: &str, detail: String| {
        reason.clone_into(&mut played.reason);
        played.detail = detail;
    };
    while played.reason.is_empty() {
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
        let step = (|| -> Result<(Value, Value, Option<Value>), EngineError> {
            let observation = engine.project(&seat)?;
            let packet = engine.capture_public_state_from(&seat, &observation)?;
            let mut input = AgentInput::new(observation);
            input.remembered_events = input.observation.get("log").cloned().unwrap_or_else(|| json!([]));
            let agent = planners
                .entry(seat.clone())
                .or_insert_with(|| TurnPlanningAgent::new(HeuristicAgent::new(content.clone())));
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
            let diagnostics = agent
                .diagnostics
                .as_ref()
                .map(|d| json!({"phases": d.phases, "unsupported": d.unsupported, "path": decided.path}));
            Ok((decided.command, input.observation, diagnostics))
        })();
        let (command, observation, diagnostics) = match step {
            Ok(done) => done,
            Err(error) => {
                match guard_text(&error) {
                    Some(guard) => {
                        *played.guards.entry(guard.clone()).or_default() += 1;
                        ended(&mut played, "unsupported", guard);
                    }
                    None => ended(&mut played, "error", error.to_string()),
                }
                break;
            }
        };
        played.ms.push(started.elapsed().as_secs_f64() * 1000.0);
        played.turn = observation.get("turn").cloned().unwrap_or(Value::Null);
        if let Some(diagnostics) = &diagnostics {
            add(&mut played.phases, field(diagnostics, "phases"));
            for (name, count) in field(diagnostics, "unsupported").as_object().into_iter().flatten() {
                let name = name.strip_prefix("not translated yet: ").unwrap_or(name).to_owned();
                *played.search_guards.entry(name).or_default() += u32::try_from(count.as_u64().unwrap_or(0))?;
            }
        }
        let mut command = command;
        if let Some(fields) = command.as_object_mut() {
            fields.insert("matchId".into(), json!(engine.state.match_id));
            fields.insert("commandId".into(), json!(format!("selfplay-{}", played.decisions)));
        }
        if played.first.len() < options.trace {
            let pruned = diagnostics.as_ref().is_some_and(|d| field(d, "unsupported").as_object().is_some_and(|u| !u.is_empty()));
            played.first.push(json!({"seat": seat, "kind": field(&command, "kind"), "args": field(&command, "args"), "pruned": pruned}));
        }
        let command: MatchCommand = serde_json::from_value(command)?;
        match engine.apply(&seat, &command) {
            Ok(result) if result.ok => played.decisions += 1,
            Ok(result) => {
                let message = result.error.map(|error| error.message).unwrap_or_default();
                ended(&mut played, "rejected", message);
            }
            Err(error) => match guard_text(&error) {
                Some(guard) => {
                    *played.guards.entry(guard.clone()).or_default() += 1;
                    ended(&mut played, "unsupported", guard);
                }
                None => ended(&mut played, "error", error.to_string()),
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
        return Err("usage: selfplay <run-dir> <out.jsonl> [--games N] [--decisions N] [--only text] [--strict] [--timed]".into());
    };
    let mut options = Options { games: usize::MAX, decisions: 400, only: String::new(), strict: false, timed: false, trace: 8 };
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
            other => return Err(format!("unknown flag {other}").into()),
        }
    }
    let catalog: Map<String, Value> = serde_json::from_slice(&fs::read(Path::new(dir).join("catalog.json"))?)?;
    let content = Arc::new(Content::from_catalog(&catalog)?);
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
        let started = Instant::now();
        let played = play(&setup, &content, &options)?;
        let wall = started.elapsed().as_secs_f64() * 1000.0;
        let mut sorted = played.ms.clone();
        sorted.sort_by(f64::total_cmp);
        let mean = if sorted.is_empty() { 0.0 } else { sorted.iter().sum::<f64>() / sorted.len() as f64 };
        let p50 = sorted.get(sorted.len().div_euclid(2)).copied().unwrap_or(0.0);
        let line = json!({
            "game": name, "seed": field(&setup, "seed"), "decks": field(&setup, "decks"), "decisions": played.decisions,
            "turns": played.turn, "endReason": played.reason, "detail": played.detail,
            "wallMs": wall, "msPerDecisionMean": mean, "msPerDecisionP50": p50,
            "phases": played.phases, "guards": played.guards, "searchGuards": played.search_guards,
            "firstDecisions": played.first, "winners": played.winners,
        });
        writeln!(out, "{line}")?;
        out.flush()?;
        eprintln!("{name}: {} after {} decisions, {wall:.0} ms", played.reason, played.decisions);
    }
    Ok(())
}

fn main() -> std::process::ExitCode {
    match run() {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("selfplay: {error}");
            std::process::ExitCode::FAILURE
        }
    }
}
