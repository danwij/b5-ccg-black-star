//! Computer seat controllers (ts: packages/engine-kernel/src/agents.ts and monitored-controller.ts).
//!
//! A controller sees only its seat's projection ([`Engine::project`]) and answers with a command,
//! never touching engine state. [`run_seat_agents`] is the trusted scheduler that projects,
//! validates the answer and applies it.

pub mod heuristic;
pub mod race;
pub mod relations;
pub mod settings;

use b5_kernel::engine::{
    Engine,
    error::EngineError,
    monitored_contracts::{Facts, validate_terms},
};
use b5_kernel::model::{JsNumber, MatchCommand, MonitoredDealState};
use serde_json::{Map, Value, json};
use std::{fmt, time::Instant};

#[derive(Debug)]
pub enum AgentError {
    /// A controller or scheduler refusal (TypeScript `throw new Error(message)`).
    Rejected(String),
    Engine(EngineError),
}

impl fmt::Display for AgentError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rejected(message) => f.write_str(message),
            Self::Engine(error) => write!(f, "{error}"),
        }
    }
}

impl std::error::Error for AgentError {}

impl From<EngineError> for AgentError {
    fn from(error: EngineError) -> Self {
        Self::Engine(error)
    }
}

fn rejected<T>(message: impl Into<String>) -> Result<T, AgentError> {
    Err(AgentError::Rejected(message.into()))
}

/// What a controller is given: its seat's observation, the decision it answers and the events
/// it has seen.
#[derive(Debug, Clone)]
pub struct AgentInput {
    pub observation: Value,
    pub decision: Value,
    pub remembered_events: Value,
}

impl AgentInput {
    pub fn new(mut observation: Value) -> Self {
        read_own_sides(&mut observation);
        let decision = observation.pointer("/pending/decision").cloned().unwrap_or(Value::Null);
        Self { observation, decision, remembered_events: json!([]) }
    }
}

/// Gives the recipient's own conflicts with several sides a `currentStrength`, from the public briefing:
/// its side against the strongest rival side, which it must beat.
pub(crate) fn read_own_sides(view: &mut Value) {
    let recipient = view.get("recipient").cloned();
    for conflict in view.get_mut("conflicts").and_then(Value::as_array_mut).into_iter().flatten() {
        if conflict.get("currentStrength").is_some() || conflict.get("initiatorSeat") != recipient.as_ref() {
            continue;
        }
        let Some(sides) = conflict.pointer("/briefing/standing/sides").and_then(Value::as_object) else { continue };
        let (mut support, mut opposition) = (0.0_f64, 0.0_f64);
        for (seat, total) in sides {
            let total = total.as_f64().unwrap_or(0.0);
            if recipient.as_ref().and_then(Value::as_str) == Some(seat) {
                support = total;
            } else {
                opposition = opposition.max(total);
            }
        }
        if let Some(conflict) = conflict.as_object_mut() {
            conflict.insert("currentStrength".into(), json!({"support": support, "opposition": opposition, "requiredMargin": 1.0}));
        }
    }
}

pub trait DecisionAgent {
    fn agent_type(&self) -> &str;
    /// The command (a `MatchCommand` as JSON) answering the current decision.
    fn decide(&mut self, input: &AgentInput) -> Result<Value, AgentError>;
    /// A ranking of the decision's options as JSON, for controllers that rank (`None` otherwise).
    fn rank_json(&self, _input: &AgentInput) -> Result<Option<Value>, AgentError> {
        Ok(None)
    }
}

fn text<'v>(value: &'v Value, pointer: &str) -> Option<&'v str> {
    value.pointer(pointer).and_then(Value::as_str)
}

// ts: currentDecision (agents.ts)
fn current_decision(input: &AgentInput) -> Result<&Value, AgentError> {
    let view = &input.observation;
    let decision = view.pointer("/pending/decision").filter(|decision| decision.is_object());
    let Some(decision) = decision.filter(|decision| {
        decision.get("chooserSeat") == view.get("recipient")
            && decision.get("decisionId").is_some()
            && decision.get("decisionId") == input.decision.get("decisionId")
    }) else {
        return rejected("No current authorized decision for this controller.");
    };
    let (min, max) = cardinality(decision);
    let count = options(decision).len() as f64;
    if min < 0.0 || max < min || min > count {
        return rejected("Unsupported decision cardinality.");
    }
    Ok(decision)
}

/// A non-negative JavaScript count as an index (`slice(0, n)`, `Math.floor` results).
fn index(value: f64) -> usize {
    JsNumber(value.max(0.0).floor()).to_safe_integer().and_then(|n| usize::try_from(n).ok()).unwrap_or(0)
}

fn cardinality(decision: &Value) -> (f64, f64) {
    let number = |key: &str| decision.get(key).and_then(Value::as_f64).unwrap_or(f64::NAN);
    (number("min"), number("max"))
}

fn options(decision: &Value) -> Vec<&str> {
    decision
        .get("options")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|option| option.get("id").and_then(Value::as_str))
        .collect()
}

// ts: fallbackOptions (agents.ts)
/// Deterministic safe selection; empty selections are valid only when min permits them.
fn fallback_options(decision: &Value) -> Vec<String> {
    let (min, max) = cardinality(decision);
    let ids = options(decision);
    if let Some(decline) = ids.iter().find(|id| ["pass", "decline", "none", "abstain", "sustain:none"].contains(id))
        && min <= 1.0
        && max >= 1.0
    {
        return vec![(*decline).to_owned()];
    }
    ids.into_iter().take(index(min)).map(str::to_owned).collect()
}

// ts: decisionCommand (agents.ts)
/// The command choosing `option_ids`; its ID joins them with commas, as TypeScript's template does.
pub fn decision_command(observation: &Value, option_ids: &[String]) -> Value {
    let label = option_ids.join(",");
    let version = observation.get("version").cloned().unwrap_or(Value::Null);
    json!({
        "matchId": observation.pointer("/manifest/manifestHash"),
        "commandId": format!("agent-{}-{label}", js_text(&version)),
        "expectedVersion": version,
        "kind": "submitChoice",
        "args": {"decisionId": observation.pointer("/pending/decisionId"), "optionIds": option_ids},
    })
}

fn js_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => "undefined".to_owned(),
        other @ (Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => other.to_string(),
    }
}

// ts: monitoredNegotiationReply (monitored-controller.ts)
/// Initial conservative negotiation policy: future liabilities are not priced from today's strength.
pub fn monitored_negotiation_reply(view: &Value) -> Result<Option<Value>, AgentError> {
    let Some(projection) = view.get("monitoredDeals").filter(|deals| deals.is_object()) else { return Ok(None) };
    let recipient = view.get("recipient").cloned().unwrap_or(Value::Null);
    let list = |key: &str| projection.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
    let includes = |value: Option<&Value>, item: &Value| value.and_then(Value::as_array).is_some_and(|list| list.contains(item));
    let contexts = list("contexts");
    for draft in list("drafts") {
        if !includes(draft.get("audience"), &recipient)
            || !includes(draft.pointer("/terms/parties"), &recipient)
            || draft.get("authorSeat") == Some(&recipient)
            || includes(draft.get("acceptedBy"), &recipient)
        {
            continue;
        }
        let Some(context) = contexts.iter().find(|context| context.get("id") == draft.get("contextId")) else { continue };
        let status = context.get("status").and_then(Value::as_str);
        if !matches!(status, Some("drafting" | "reversed")) {
            continue;
        }
        let liable = draft
            .pointer("/terms/clauses")
            .and_then(Value::as_array)
            .is_some_and(|clauses| clauses.iter().any(|clause| clause.get("obligatedSeat") == Some(&recipient)));
        let authoring = projection.get("authoring").filter(|authoring| authoring.is_object());
        let valid = match authoring {
            Some(authoring) if context.get("expiresTurn") == authoring.pointer("/clock/turn") => {
                let facts = Facts::from_value(authoring.clone())
                    .map_err(|error| AgentError::Rejected(format!("Unreadable monitored facts: {error}")))?;
                let state = MonitoredDealState::from_contracts(projection.get("contracts").cloned().unwrap_or_else(|| json!([])))
                    .map_err(|error| AgentError::Rejected(format!("Unreadable monitored contracts: {error}")))?;
                validate_terms(draft.get("terms"), &facts, &state)?.is_empty()
            }
            _ => false,
        };
        let acceptance_open = projection.get("acceptanceOpen") == Some(&json!(true));
        if !liable && valid && (!acceptance_open || status == Some("reversed")) {
            continue;
        }
        let args = if liable || !valid {
            json!({"op": "reject", "contextId": draft.get("contextId"), "expectedRevision": draft.get("revision")})
        } else {
            json!({"op": "accept", "contextId": draft.get("contextId"), "revision": draft.get("revision"), "fingerprint": draft.get("fingerprint")})
        };
        let id = format!(
            "monitored-controller-{}-{}-{}-{}",
            js_text(&recipient),
            js_text(view.get("version").unwrap_or(&Value::Null)),
            js_text(draft.get("contextId").unwrap_or(&Value::Null)),
            js_text(draft.get("revision").unwrap_or(&Value::Null))
        );
        return Ok(Some(json!({
            "matchId": view.pointer("/manifest/manifestHash"),
            "commandId": id,
            "expectedVersion": view.get("version"),
            "kind": "monitoredDeal",
            "args": args,
        })));
    }
    Ok(None)
}

// ts: monitoredControllerChoice (monitored-controller.ts)
/// Explicit native choices keep authoring optional and prevent a cancel/retry controller loop.
pub fn monitored_controller_choice(view: &Value) -> Option<Value> {
    let decision = view.pointer("/pending/decision").filter(|decision| decision.is_object())?;
    if decision.get("chooserSeat") != view.get("recipient") {
        return None;
    }
    let truthy = |value: Option<&Value>| value.is_some_and(|value| !matches!(value, Value::Null | Value::Bool(false)));
    let option = if truthy(decision.get("monitoredOpening")) {
        "no"
    } else if view.pointer("/monitoredDeals/warning/actor").is_some() && view.pointer("/monitoredDeals/warning/actor") == view.get("recipient") {
        "confirm"
    } else {
        return None;
    };
    if !options(decision).contains(&option) {
        return None;
    }
    Some(json!({
        "matchId": view.pointer("/manifest/manifestHash"),
        "commandId": format!("monitored-choice-{}-{}", js_text(view.get("recipient").unwrap_or(&Value::Null)), js_text(view.get("version").unwrap_or(&Value::Null))),
        "expectedVersion": view.get("version"),
        "kind": "submitChoice",
        "args": {"decisionId": decision.get("decisionId"), "optionIds": [option]},
    }))
}

fn monitored(view: &Value) -> Result<Option<Value>, AgentError> {
    match monitored_controller_choice(view) {
        Some(command) => Ok(Some(command)),
        None => monitored_negotiation_reply(view),
    }
}

/// Answers each decision with a fixed list of selections, then the safe fallback.
pub struct ScriptedController {
    steps: Vec<Vec<String>>,
    index: usize,
}

impl ScriptedController {
    pub fn new(steps: Vec<Vec<String>>) -> Self {
        Self { steps, index: 0 }
    }
}

impl DecisionAgent for ScriptedController {
    fn agent_type(&self) -> &str {
        "scripted"
    }

    fn decide(&mut self, input: &AgentInput) -> Result<Value, AgentError> {
        let decision = current_decision(input)?;
        let option = self.steps.get(self.index).cloned().unwrap_or_else(|| fallback_options(decision));
        self.index += 1;
        Ok(decision_command(&input.observation, &option))
    }
}

/// Declines optional windows and passes ordinary actions. Mandatory choices take the first legal option.
pub struct LegalPassAgent;

impl DecisionAgent for LegalPassAgent {
    fn agent_type(&self) -> &str {
        "legal-pass"
    }

    fn decide(&mut self, input: &AgentInput) -> Result<Value, AgentError> {
        if let Some(command) = monitored(&input.observation)? {
            return Ok(command);
        }
        Ok(decision_command(&input.observation, &fallback_options(current_decision(input)?)))
    }
}

/// Smoke-test policy, not a strategic opponent. Its RNG is independent of match randomness.
pub struct LegalRandomAgent {
    seed: u32,
}

impl LegalRandomAgent {
    pub fn new(seed: u32) -> Self {
        Self { seed }
    }

    fn random(&mut self) -> f64 {
        self.seed = self.seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        f64::from(self.seed) / 4_294_967_296.0
    }
}

impl DecisionAgent for LegalRandomAgent {
    fn agent_type(&self) -> &str {
        "legal-random"
    }

    fn decide(&mut self, input: &AgentInput) -> Result<Value, AgentError> {
        if let Some(command) = monitored(&input.observation)? {
            return Ok(command);
        }
        let decision = current_decision(input)?;
        let mut ids: Vec<String> = options(decision).into_iter().map(str::to_owned).collect();
        for i in (1..ids.len()).rev() {
            let j = index(self.random() * (i as f64 + 1.0));
            ids.swap(i, j);
        }
        let (min, max) = cardinality(decision);
        let max = max.min(ids.len() as f64);
        let count = min + (self.random() * (max - min + 1.0)).floor();
        ids.truncate(index(count));
        Ok(decision_command(&input.observation, &ids))
    }
}

/// ts: AgentRunReport
#[derive(Debug, Clone, PartialEq)]
pub struct AgentRunReport {
    pub reason: &'static str,
    pub decisions: u64,
    pub decision_kinds: Map<String, Value>,
}

impl AgentRunReport {
    pub fn to_json(&self) -> Value {
        json!({"reason": self.reason, "decisions": self.decisions, "decisionKinds": self.decision_kinds})
    }

    fn count(&mut self, kind: &str) {
        self.decisions += 1;
        let next = self.decision_kinds.get(kind).and_then(Value::as_u64).unwrap_or(0) + 1;
        self.decision_kinds.insert(kind.to_owned(), json!(next));
    }
}

fn apply(engine: &mut Engine, seat: &str, command: Value) -> Result<(bool, String), AgentError> {
    let command = MatchCommand::from_value(command)
        .map_err(|error| AgentError::Rejected(format!("Controller returned an unreadable command: {error}")))?;
    let result = engine.apply(seat, &command)?;
    let message = result.error.as_ref().map(|error| error.message.clone()).unwrap_or_default();
    Ok((result.ok, message))
}

fn with_ids(mut command: Value, match_id: &str, command_id: String) -> Value {
    if let Some(fields) = command.as_object_mut() {
        fields.insert("matchId".into(), json!(match_id));
        fields.insert("commandId".into(), json!(command_id));
    }
    command
}

// ts: runSeatAgents (agents.ts)
/// Drive the seats in `agents` (in their order) until the match finishes, a seat without an
/// agent must answer, no decision is pending, or `limit` decisions were made. A controller that
/// takes longer than `deadline_ms` is an error; Rust controllers are synchronous, so the
/// deadline is checked after the answer.
pub fn run_seat_agents(
    engine: &mut Engine,
    agents: &mut [(String, Box<dyn DecisionAgent>)],
    deadline_ms: f64,
    limit: u64,
) -> Result<AgentRunReport, AgentError> {
    if !deadline_ms.is_finite() || deadline_ms <= 0.0 {
        return rejected("Invalid controller run budget.");
    }
    let finished = |engine: &Engine| serde_json::to_value(engine.state.status).ok() == Some(json!("finished"));
    let mut memory: Map<String, Value> = Map::new();
    let mut report = AgentRunReport { reason: "decision-limit", decisions: 0, decision_kinds: Map::new() };
    let mut human = false;
    let mut step = 0;
    while step < limit && !finished(engine) {
        let match_id = engine.state.match_id.clone();
        // Trusted scheduling may inspect recipient IDs, never feed private state to the policy.
        let drafted: Vec<String> = match &engine.state.monitored_deals {
            Some(deals) if !deals.drafts.is_empty() => agents
                .iter()
                .map(|(seat, _)| seat.clone())
                .filter(|seat| deals.drafts.iter().any(|draft| (draft.audience.0 == *seat || draft.audience.1 == *seat) && !draft.accepted_by.contains(seat)))
                .collect(),
            _ => Vec::new(),
        };
        let mut negotiated = false;
        for seat in drafted {
            let observation = engine.project(&seat)?;
            let Some(reply) = monitored_negotiation_reply(&observation)? else { continue };
            let version = js_text(observation.get("version").unwrap_or(&Value::Null));
            let reply = with_ids(reply, &match_id, format!("agent-monitored-{seat}-{version}-{step}"));
            let (ok, message) = apply(engine, &seat, reply)?;
            if !ok {
                return rejected(if message.is_empty() { "Controller monitored response was rejected.".to_owned() } else { message });
            }
            report.count("monitored-negotiation");
            memory.insert(seat.clone(), engine.project_events(Some(&seat))?);
            negotiated = true;
            break;
        }
        if negotiated {
            step += 1;
            continue;
        }
        let Some(seat) = engine.state.pending.as_ref().map(|pending| pending.chooser_seat.clone()) else { break };
        let Some((_, agent)) = agents.iter_mut().find(|(id, _)| *id == seat) else {
            human = true;
            break;
        };
        let observation = engine.project(&seat)?;
        let mut input = AgentInput::new(observation);
        input.remembered_events = memory.get(&seat).cloned().unwrap_or_else(|| json!([]));
        let started = Instant::now();
        let choice = if agent.agent_type() == "scripted" { None } else { monitored_controller_choice(&input.observation) };
        let command = match choice {
            Some(command) => command,
            None => agent.decide(&input)?,
        };
        if started.elapsed().as_secs_f64() * 1000.0 > deadline_ms {
            return rejected(format!("Controller deadline exceeded for {seat}."));
        }
        let view = &input.observation;
        let decision_id = view.pointer("/pending/decisionId");
        let current_id = engine.state.pending.as_ref().map(|pending| json!(pending.decision_id));
        if view.get("version") != Some(&json!(engine.state.version)) || decision_id != current_id.as_ref() {
            return rejected("Stale controller decision discarded.");
        }
        if command.get("expectedVersion") != view.get("version") || command.pointer("/args/decisionId") != decision_id {
            return rejected("Controller returned a command for a different decision.");
        }
        let schema = view.pointer("/pending/decision").filter(|decision| decision.is_object());
        let ids = command.pointer("/args/optionIds").and_then(Value::as_array);
        let kind = command.get("kind").and_then(Value::as_str);
        let free_entry = kind == Some("freeCharacterEntry")
            && schema.and_then(|schema| schema.get("kind")) == Some(&json!("action"))
            && command.pointer("/args/actionId").and_then(Value::as_str).is_some_and(|action| {
                action.starts_with("anytime-free:sponsor:")
                    && view
                        .get("legalActions")
                        .and_then(Value::as_array)
                        .is_some_and(|actions| actions.iter().any(|entry| entry.get("id").and_then(Value::as_str) == Some(action)))
            });
        let menu_choice = kind == Some("submitChoice")
            && match (schema, ids) {
                (Some(schema), Some(ids)) => {
                    let (min, max) = cardinality(schema);
                    let menu = options(schema);
                    let count = ids.len() as f64;
                    let mut seen = std::collections::BTreeSet::new();
                    count >= min
                        && count <= max
                        && ids.iter().all(|id| id.as_str().is_some_and(|id| seen.insert(id.to_owned()) && menu.contains(&id)))
                }
                _ => false,
            };
        let Some(schema) = schema.filter(|_| free_entry || menu_choice) else {
            return rejected("Controller returned an invalid selection.");
        };
        let version = js_text(view.get("version").unwrap_or(&Value::Null));
        let decision_kind = text(schema, "/kind").unwrap_or("").to_owned();
        let shown_ids = serde_json::to_string(&ids).unwrap_or_default();
        let (ok, message) = apply(engine, &seat, with_ids(command, &match_id, format!("agent-{seat}-{version}-{step}")))?;
        if !ok {
            let message = if message.is_empty() { "Agent command failed.".to_owned() } else { message };
            return rejected(format!("Controller rejected at step {step}, seat {seat}, {decision_kind}, options {shown_ids}: {message}"));
        }
        report.count(&decision_kind);
        memory.insert(seat.clone(), engine.project_events(Some(&seat))?);
        step += 1;
    }
    report.reason = if finished(engine) {
        "finished"
    } else if engine.state.pending.is_none() {
        "no-pending-decision"
    } else if human {
        "human-decision"
    } else {
        "decision-limit"
    };
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn view(min: i64, max: i64, ids: &[&str]) -> AgentInput {
        let options: Vec<Value> = ids.iter().map(|id| json!({"id": id, "label": id})).collect();
        AgentInput::new(json!({
            "recipient": "a", "version": 3, "manifest": {"manifestHash": "m"},
            "pending": {"decisionId": "d", "decision": {"decisionId": "d", "chooserSeat": "a", "kind": "list", "min": min, "max": max, "options": options}},
        }))
    }

    #[test]
    fn legal_pass_prefers_pass_and_otherwise_takes_the_minimum() -> Result<(), AgentError> {
        let pass = LegalPassAgent.decide(&view(1, 1, &["a", "pass"]))?;
        assert_eq!(pass.pointer("/args/optionIds"), Some(&json!(["pass"])));
        let first = LegalPassAgent.decide(&view(2, 3, &["a", "b", "c"]))?;
        assert_eq!(first.pointer("/args/optionIds"), Some(&json!(["a", "b"])));
        Ok(())
    }

    #[test]
    fn own_sides_are_read_against_the_strongest_rival() {
        let conflict = |initiator: &str| json!({"initiatorSeat": initiator, "briefing": {"standing": {"sides": {"a": 4, "b": 6, "c": 1}}}});
        let input = AgentInput::new(json!({"recipient": "a", "conflicts": [conflict("a"), conflict("b")]}));
        assert_eq!(input.observation.pointer("/conflicts/0/currentStrength"), Some(&json!({"support": 4.0, "opposition": 6.0, "requiredMargin": 1.0})));
        assert_eq!(input.observation.pointer("/conflicts/1/currentStrength"), None);
    }

    #[test]
    fn legal_random_matches_the_typescript_lcg() {
        // ts: new LegalRandomAgent(1): first draw (1664525 + 1013904223) / 2^32.
        let mut agent = LegalRandomAgent::new(1);
        assert_eq!(agent.random(), 1_015_568_748.0 / 4_294_967_296.0);
    }
}

#[cfg(test)]
mod monitored_controller_tests {
    // ts: packages/engine-kernel/src/monitored-controller.test.ts
    use super::*;
    use b5_kernel::engine::content::Content;
    use b5_kernel::model::MatchState;
    use std::{error::Error, path::Path, sync::Arc};

    type Fallible = Result<(), Box<dyn Error>>;

    fn setup() -> Value {
        let clock = json!({"turn": 3, "sequence": 20, "phase": "action"});
        json!({"recipient": "bot", "version": 8, "manifest": {"manifestHash": "manifest"}, "monitoredDeals": {
            "contexts": [{"id": "ctx", "proposerSeat": "other", "status": "drafting", "createdAt": clock, "expiresTurn": 3,
                "source": {"sourceId": "event", "sourceGeneration": 1, "sourcePlayId": "play", "monitor": {"id": "monitor", "generation": 1}, "rotationSequence": 1}}],
            "drafts": [{"id": "d", "contextId": "ctx", "revision": 4, "fingerprint": "exact-reviewed", "authorSeat": "other", "acceptedBy": [], "audience": ["other", "bot"],
                "terms": {"parties": ["other", "bot"], "clauses": [{"id": "peace", "kind": "no-war", "obligatedSeat": "other", "beneficiarySeat": "bot", "until": {"kind": "turn", "turn": 137}}]}}],
            "contracts": [], "acceptanceOpen": true,
            "authoring": {"clock": clock, "activeSeats": ["bot", "other"], "entries": [], "conflicts": [], "ballots": []},
        }})
    }

    fn at<'a>(view: &'a mut Value, path: &str) -> Result<&'a mut Value, Box<dyn Error>> {
        view.pointer_mut(path).ok_or_else(|| format!("no {path}").into())
    }

    fn reply(view: &Value) -> Result<Option<Value>, AgentError> {
        monitored_negotiation_reply(view)
    }

    #[test]
    // ts: conservative monitored controller decisions > accepts a lawful no-liability benefit using the exact revision without inspecting hands
    fn accepts_lawful_benefit_with_exact_revision() -> Fallible {
        // The view has no hand; a Value cannot trap a read the way the TS getter does.
        let command = reply(&setup())?.ok_or("no reply")?;
        assert_eq!(command.get("kind"), Some(&json!("monitoredDeal")));
        assert_eq!(command.get("expectedVersion"), Some(&json!(8)));
        assert_eq!(command.pointer("/args/op"), Some(&json!("accept")));
        assert_eq!(command.pointer("/args/revision"), Some(&json!(4)));
        assert_eq!(command.pointer("/args/fingerprint"), Some(&json!("exact-reviewed")));
        Ok(())
    }

    #[test]
    // ts: conservative monitored controller decisions > declines a future liability rather than clamping a freely proposed amount to current strength
    fn declines_future_liability() -> Fallible {
        let mut view = setup();
        *at(&mut view, "/monitoredDeals/drafts/0/terms/clauses")? = json!([{"id": "future", "kind": "support", "obligatedSeat": "bot", "beneficiarySeat": "other",
            "until": {"kind": "turn", "turn": 137}, "conflict": {"kind": "next", "initiatorSeat": "other"}, "minimum": 137, "existingContributions": false}]);
        let command = reply(&view)?.ok_or("no reply")?;
        assert_eq!(command.get("args"), Some(&json!({"op": "reject", "contextId": "ctx", "expectedRevision": 4})));
        assert_eq!(view.pointer("/monitoredDeals/drafts/0/terms/clauses/0/minimum"), Some(&json!(137)));
        Ok(())
    }

    #[test]
    // ts: conservative monitored controller decisions > waits for a stable acceptance boundary and ignores nonrecipient or previously accepted drafts
    fn waits_for_boundary_and_ignores_foreign_or_accepted_drafts() -> Fallible {
        let mut view = setup();
        *at(&mut view, "/monitoredDeals/acceptanceOpen")? = json!(false);
        assert_eq!(reply(&view)?, None);
        *at(&mut view, "/monitoredDeals/acceptanceOpen")? = json!(true);
        *at(&mut view, "/monitoredDeals/drafts/0/acceptedBy")? = json!(["bot"]);
        assert_eq!(reply(&view)?, None);
        *at(&mut view, "/monitoredDeals/drafts/0/acceptedBy")? = json!([]);
        *at(&mut view, "/monitoredDeals/drafts/0/audience")? = json!(["other", "third"]);
        assert_eq!(reply(&view)?, None);
        Ok(())
    }

    #[test]
    // ts: conservative monitored controller decisions > declines composer authoring and resolves an already-selected warned action through explicit native confirmation
    fn declines_authoring_and_confirms_warned_action() -> Fallible {
        let mut view = setup();
        view["pending"] = json!({"decisionId": "p", "decision": {"decisionId": "p", "chooserSeat": "bot", "kind": "list", "min": 1, "max": 1, "optional": false,
            "prompt": "Propose now?", "monitoredOpening": true, "options": [{"id": "no", "label": "No"}, {"id": "yes", "label": "Yes"}]}});
        let command = monitored_controller_choice(&view).ok_or("no choice")?;
        assert_eq!(command.get("args"), Some(&json!({"decisionId": "p", "optionIds": ["no"]})));
        let decision = at(&mut view, "/pending/decision")?.as_object_mut().ok_or("decision")?;
        decision.remove("monitoredOpening");
        decision.insert("options".into(), json!([{"id": "cancel", "label": "Change action"}, {"id": "confirm", "label": "Confirm breach"}]));
        view["monitoredDeals"]["warning"] = json!({"kind": "requires-confirmation", "actor": "bot", "key": "semantic-key", "warning": "Lose 2 and end the pact",
            "matches": [{"contractId": "c", "clauseIds": ["peace"]}]});
        let command = monitored_controller_choice(&view).ok_or("no choice")?;
        assert_eq!(command.pointer("/args/optionIds"), Some(&json!(["confirm"])));
        Ok(())
    }

    #[test]
    // ts: monitored controller integration > waits on suspended benefit-only offers while still allowing rejection of liability
    fn suspended_offers_wait_but_liability_is_rejected() -> Fallible {
        let mut view = setup();
        *at(&mut view, "/monitoredDeals/contexts/0/status")? = json!("reversed");
        assert_eq!(reply(&view)?, None);
        *at(&mut view, "/monitoredDeals/drafts/0/terms/clauses/0/obligatedSeat")? = json!("bot");
        *at(&mut view, "/monitoredDeals/drafts/0/terms/clauses/0/beneficiarySeat")? = json!("other");
        assert_eq!(reply(&view)?.and_then(|command| command.pointer("/args/op").cloned()), Some(json!("reject")));
        Ok(())
    }

    /// The real board of phase4-monitored-negotiation-replay.json: seat-human plays a monitored
    /// event (owner:936, monitor owner:846), leaving its own "Propose now?" opening pending.
    fn opening_engine() -> Result<Engine, Box<dyn Error>> {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/rules-fixtures/cases");
        let read = |file: &str| -> Result<Value, Box<dyn Error>> {
            let text = std::fs::read_to_string(dir.join(file)).map_err(|error| format!("{file}: {error} (run `npm run cases:bases`)"))?;
            Ok(serde_json::from_str(&text)?)
        };
        let base = read("bases/monitored/owner-1128.json")?;
        let mut catalog: Map<String, Value> = serde_json::from_value(read("generated/catalog.json")?)?;
        catalog.extend(base.get("catalogPatches").and_then(Value::as_object).cloned().unwrap_or_default());
        let mut state = base.get("state").cloned().ok_or("base has no state")?;
        let mut serial = state.get("nextSerial").and_then(Value::as_u64).ok_or("no nextSerial")?;
        let mut inject = |definition: &str, zone: &str| -> Result<String, Box<dyn Error>> {
            let id = format!("matrix-{}-{serial}", definition.replace(':', "-"));
            let hidden = zone == "hand";
            let card = json!({
                "id": id, "definitionId": definition, "ownerSeat": "seat-human", "controllerSeat": "seat-human", "zone": zone,
                "rotated": false, "neutralized": false, "neutralizedAtTurn": null, "normalDamage": 0, "severeDamage": 0, "marks": {}, "entryGeneration": 1,
                "secretKey": format!("matrix-{serial}"), "faceDown": hidden, "attachedTo": null, "linkedInstanceId": null,
                "freeReplaceWithName": null, "suppressedBoldTraits": [], "leaderOf": null, "sustainLeadership": false,
                "continuous": [], "printedDelta": {}, "zeroed": false, "resolutionDouble": false, "chaos": 0, "suppressed": false,
                "capturedFromSeat": null, "captureMethod": null, "controlUntilEotPriorSeat": null, "suppressionClearedUntilEot": false,
                "suppressedUntilTurn": null, "temporaryUntilEndOfTurn": false, "dustNeutralizeAtEot": false, "dustStartedZeroPsi": false,
                "storedInstanceIds": [], "storedOnInstanceId": null, "lastEntryMethod": if hidden { Value::Null } else { json!("putIntoPlay") },
            });
            state["instances"].as_object_mut().ok_or("no instances")?.insert(id.clone(), card);
            serial += 1;
            Ok(id)
        };
        inject("owner:846", "support")?;
        let subject = inject("owner:936", "hand")?;
        let decision = format!("service-action-{serial}");
        state["nextSerial"] = json!(serial + 1);
        state["pending"] = json!({"decisionId": decision, "chooserSeat": "seat-human", "kind": "action", "optional": false, "visibility": "public",
            "prompt": "Action", "publicPrompt": "Action", "options": [{"id": format!("play:{subject}"), "label": "play"}], "min": 1, "max": 1, "resume": {"flow": "action"}});
        let mut engine = Engine::new(MatchState::from_value(state)?, Arc::new(Content::from_catalog(&catalog)?));
        command(&mut engine, "seat-human", "submitChoice", json!({"decisionId": decision, "optionIds": [format!("play:{subject}")]}))?;
        assert_eq!(serde_json::to_value(&engine.state.pending)?.pointer("/resume/flow"), Some(&json!("monitored-deal-start")));
        Ok(engine)
    }

    fn command(engine: &mut Engine, seat: &str, kind: &str, args: Value) -> Fallible {
        let command = json!({"matchId": engine.state.match_id, "commandId": format!("test-{}", engine.state.version), "expectedVersion": engine.state.version, "kind": kind, "args": args});
        let result = engine.apply(seat, &MatchCommand::from_value(command)?)?;
        if result.ok { Ok(()) } else { Err(format!("{kind} rejected: {:?}", result.error.map(|error| error.message)).into()) }
    }

    /// The debug build's projection needs more than a test thread's default stack.
    fn on_big_stack(test: fn() -> Fallible) -> Fallible {
        let worker = std::thread::Builder::new().stack_size(256 << 20).spawn(move || test().map_err(|error| error.to_string()))?;
        worker.join().map_err(|_| "test thread panicked")?.map_err(Into::into)
    }

    struct NoNativeOpportunity;

    impl DecisionAgent for NoNativeOpportunity {
        fn agent_type(&self) -> &str {
            "legal-pass"
        }

        fn decide(&mut self, _: &AgentInput) -> Result<Value, AgentError> {
            rejected("No native bot opportunity")
        }
    }

    #[test]
    // ts: monitored controller integration > sends an exact private bot reply while human gameplay remains pending and never calls the ordinary policy
    fn bot_replies_privately_while_human_decision_pends() -> Fallible {
        on_big_stack(|| {
            let mut engine = opening_engine()?;
            let pending = serde_json::to_value(&engine.state.pending)?;
            command(&mut engine, "seat-human", "submitChoice", json!({"decisionId": pending["decisionId"], "optionIds": ["yes"]}))?;
            let context = engine.state.monitored_deals.as_ref().and_then(|deals| deals.contexts.first()).map(|context| context.id.clone()).ok_or("no context")?;
            command(&mut engine, "seat-human", "monitoredDeal", json!({"op": "propose", "contextId": context, "terms": {"parties": ["seat-human", "seat-narn"],
                "clauses": [{"id": "peace", "kind": "no-war", "obligatedSeat": "seat-human", "beneficiarySeat": "seat-narn", "until": {"kind": "match"}}]}}))?;
            let draft = engine.state.monitored_deals.as_ref().and_then(|deals| deals.drafts.first()).cloned().ok_or("no draft")?;
            // seat-narn acts next; its pass hands the gameplay decision back to the human seat.
            let narn = serde_json::to_value(&engine.state.pending)?;
            command(&mut engine, "seat-narn", "submitChoice", json!({"decisionId": narn["decisionId"], "optionIds": ["pass"]}))?;
            let pending = serde_json::to_value(&engine.state.pending)?;
            assert_eq!(pending["chooserSeat"], json!("seat-human"));
            let mut agents: Vec<(String, Box<dyn DecisionAgent>)> = vec![("seat-narn".into(), Box::new(NoNativeOpportunity))];
            let report = run_seat_agents(&mut engine, &mut agents, 1000.0, 4)?;
            // The accept carried the exact revision and fingerprint, or the engine would have refused it.
            let accepted = engine.state.monitored_deals.as_ref().and_then(|deals| deals.drafts.first()).map(|draft| draft.accepted_by.clone());
            let contracted = engine.state.monitored_deals.as_ref().is_some_and(|deals| !deals.contracts.is_empty());
            assert!(contracted || accepted.is_some_and(|seats| seats.contains(&"seat-narn".to_owned())), "seat-narn did not accept revision {}", draft.revision);
            assert_eq!(serde_json::to_value(&engine.state.pending)?, pending);
            assert_eq!(report.to_json(), json!({"reason": "human-decision", "decisions": 1, "decisionKinds": {"monitored-negotiation": 1}}));
            Ok(())
        })
    }

    #[test]
    // ts: monitored controller integration > the driver preserves a scripted native Yes instead of replacing it with conservative No
    fn driver_keeps_scripted_yes() -> Fallible {
        on_big_stack(|| {
            let mut engine = opening_engine()?;
            let mut agents: Vec<(String, Box<dyn DecisionAgent>)> = vec![("seat-human".into(), Box::new(ScriptedController::new(vec![vec!["yes".into()]])))];
            let report = run_seat_agents(&mut engine, &mut agents, 1000.0, 1)?;
            assert_eq!(report.decisions, 1);
            // Yes opens the context for proposals; No does not.
            let status = engine.state.monitored_deals.as_ref().and_then(|deals| deals.contexts.first()).map(|context| serde_json::to_value(context.status)).transpose()?;
            assert_eq!(status, Some(json!("available")));
            // Contrast: the conservative policy's No leaves the opening unused.
            let mut engine = opening_engine()?;
            let mut agents: Vec<(String, Box<dyn DecisionAgent>)> = vec![("seat-human".into(), Box::new(LegalPassAgent))];
            run_seat_agents(&mut engine, &mut agents, 1000.0, 1)?;
            let status = engine.state.monitored_deals.as_ref().and_then(|deals| deals.contexts.first()).map(|context| serde_json::to_value(context.status)).transpose()?;
            assert_ne!(status, Some(json!("available")));
            Ok(())
        })
    }
}
