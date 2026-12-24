//! The turn planner's search (ts: turn-planning-sandbox.ts and planning-deadline.ts). Forks are
//! in-memory clones of the Rust state; nothing is serialized for the caller per node.
//!
//! A branch that reaches an `unsupported` engine guard is pruned like any other failed branch and
//! counted in [`Diagnostics::unsupported`].
//!
//! The deadline is checked on entry to and exit from each unit of work, as TypeScript's
//! `withPlanningDeadline` does.
// shortcut: TypeScript also samples the clock inside long reads; here one operation can overrun the
// deadline by its own length before its result is discarded. Add checks if that is measurable.

use b5_kernel::engine::{Engine, NativeOffers, SeatStart, error::EngineError, planning::{Sandbox, Sponsorship}};
use crate::agent::{
    AgentError, AgentInput, read_own_sides,
    heuristic::{HeuristicAgent, Scored, UNSCORED},
    settings::PlanValues,
};
use b5_kernel::model::{
    CardInstance, CardType, CommitmentRole, ConflictState, ConflictStateStatus, FactionState, MatchCommand, MatchState, PendingChoice, PhaseName,
    TurnRuleKind, ZoneName,
    js::{self, canonical_string, locale_compare},
};
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::Arc;
use std::time::Instant;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictRef {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_ref: Option<String>,
    pub initiator: String,
    pub r#type: String,
}

/// SHA-256 of a text that is only compared, kept instead of the text to save memory.
pub type Digest = [u8; 32];

pub(crate) fn digest(text: impl AsRef<[u8]>) -> Digest {
    use sha2::Digest as _;
    sha2::Sha256::digest(text).into()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanStep {
    pub kind: String,
    pub option_ids: Vec<String>,
    pub conflicts: Vec<ConflictRef>,
    pub expected_board: Digest,
    pub expected_rules: Digest,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Supporter {
    pub card_ref: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conflict_source_ref: Option<String>,
    pub strength: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnPlan {
    pub turn: i64,
    pub recipient: String,
    pub manifest_hash: String,
    pub created_version: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub declaration: Option<String>,
    pub steps: Vec<PlanStep>,
    pub supporters: Vec<Supporter>,
    pub sponsorships: Vec<Sponsorship>,
    pub score: f64,
    pub winning: bool,
    pub complete: bool,
    pub certified_prefix: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub continuation_boundary: Option<String>,
    /// Rivals' conflicts that serve us at least as much as their initiators: not denied for its own sake.
    #[serde(skip_serializing_if = "BTreeSet::is_empty")]
    pub welcome: BTreeSet<String>,
    pub expansions: u32,
}

impl TurnPlan {
    /// Whether an offer only denies a rival a conflict this plan welcomes.
    pub fn spares(&self, offer: &Scored) -> bool {
        denied_conflict(offer).is_some_and(|conflict| self.welcome.contains(conflict))
    }
}

/// The rival's conflict an offer opposes for the denial or the influence swing alone.
fn denied_conflict(offer: &Scored) -> Option<&str> {
    let factors = offer.factors.as_ref()?;
    let denies = offer.id.starts_with("oppose:") && (factors.get("winDenial").is_some() || factors.get("influenceSwing").is_some());
    offer.id.rsplit(':').next().filter(|_| denies)
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Attempt {
    pub declaration: Option<String>,
    pub mode: &'static str,
    pub status: &'static str,
    pub expansions: u32,
    pub score: Option<f64>,
    pub error: Option<String>,
    pub certified_prefix: bool,
}

/// Where a planned decision's time goes. Ranking counts the policy only, not the projection it
/// reads; apply is the engine command alone.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Phases {
    /// The reconstructed state and its first engine.
    pub reconstruct_ms: f64,
    pub forks: u32,
    pub fork_ms: f64,
    pub applies: u32,
    pub apply_ms: f64,
    pub rankings: u32,
    pub ranking_ms: f64,
    /// Seat views inside the search.
    pub project_ms: f64,
    /// `board_key` and `rule_key` text, without the reads they are made from.
    pub key_ms: f64,
    /// The parts of the packet `rules` reads.
    pub capture_ms: f64,
    /// Plan scoring after its view.
    pub score_ms: f64,
    /// Victory forecasts, their fork included.
    pub forecast_ms: f64,
    /// Branches that started with the decision's performer records instead of listing them again.
    pub offer_copies: u32,
    /// With `B5_CHECK_OFFERS`, first answers whose copied records changed the outcome.
    pub offer_mismatches: u32,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostics {
    pub phases: Phases,
    pub status: &'static str,
    pub elapsed_ms: f64,
    pub expansions: u32,
    pub attempts: Vec<Attempt>,
    /// Branch ends at an untranslated engine path, by guard name.
    pub unsupported: BTreeMap<String, u32>,
}

/// One planning decision.
pub struct PlanRequest<'a> {
    pub input: &'a AgentInput,
    /// The public state to plan from (`Engine::seat_start`), in place of TypeScript's `input.planningState`.
    pub start: Option<&'a SeatStart>,
    pub max_steps: f64,
    pub deadline_ms: f64,
    /// Stop on the step budget only, as TypeScript's parity tests do by freezing
    /// `performance.now`.
    pub untimed: bool,
}

impl PlanRequest<'_> {
    pub(crate) fn elapsed(&self, since: Instant) -> f64 {
        if self.untimed { 0.0 } else { millis(since) }
    }
}

/// Why a unit of work stopped.
#[derive(Debug)]
pub(crate) enum Stop {
    Deadline,
    Failed(String),
}

type Work<T> = Result<T, Stop>;

fn failed<T>(message: &str) -> Work<T> {
    Err(Stop::Failed(message.to_owned()))
}

fn millis(since: Instant) -> f64 {
    since.elapsed().as_secs_f64() * 1000.0
}

fn text<'v>(value: &'v Value, key: &str) -> &'v str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn list<'v>(value: &'v Value, key: &str) -> &'v [Value] {
    value
        .get(key)
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

fn number(value: &Value, key: &str) -> f64 {
    value.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

fn compare(a: &str, b: &str) -> std::cmp::Ordering {
    locale_compare(a, b).unwrap_or_else(|| a.cmp(b))
}

fn pick(source: &Value, keys: &[&str], into: &mut Map<String, Value>) {
    for key in keys {
        if let Some(value) = source.get(*key) {
            into.insert((*key).to_owned(), value.clone());
        }
    }
}

// ts: turnBoardKey
pub(crate) fn board_key(view: &Value, mut generations: Vec<(String, f64)>) -> String {
    let conflicts = list(view, "conflicts");
    let key = |id: &str| -> String {
        match conflicts.iter().find(|c| text(c, "id") == id) {
            Some(c) => c.get("cardViewRef").and_then(Value::as_str).map_or_else(
                || format!("{}/{}/{id}", text(c, "initiatorSeat"), text(c, "type")),
                str::to_owned,
            ),
            None => id.to_owned(),
        }
    };
    let mut cards: Vec<&Value> = list(view, "cards")
        .iter()
        .chain(list(view, "hand"))
        .collect();
    cards.sort_by(|a, b| compare(text(a, "viewRef"), text(b, "viewRef")));
    let mut keyed: Vec<Value> = conflicts
        .iter()
        .map(|conflict| {
            let mut copy = conflict.as_object().cloned().unwrap_or_default();
            copy.insert("id".into(), json!(key(text(conflict, "id"))));
            match conflict.get("targetConflictId").and_then(Value::as_str) {
                Some(target) if !target.is_empty() => {
                    copy.insert("targetConflictId".into(), json!(key(target)));
                }
                _ => {
                    copy.remove("targetConflictId");
                }
            }
            Value::Object(copy)
        })
        .collect();
    keyed.sort_by(|a, b| compare(text(a, "id"), text(b, "id")));
    generations.sort_by(|a, b| compare(&a.0, &b.0));
    // The canonical string of the key's object, written in its sorted key order without copying the view.
    let mut out = String::from("{");
    let open = |out: &mut String, key: &str| {
        if out.len() > 1 {
            out.push(',');
        }
        js::write_json_string(out, key);
        out.push(':');
    };
    let picked = |out: &mut String, keys: &[&str]| {
        for key in keys {
            if let Some(value) = view.get(*key) {
                open(out, key);
                js::write_canonical(out, value);
            }
        }
    };
    open(&mut out, "cards");
    out.push('[');
    for (index, card) in cards.into_iter().enumerate() {
        if index > 0 {
            out.push(',');
        }
        js::write_canonical(&mut out, card);
    }
    out.push(']');
    open(&mut out, "conflicts");
    js::write_canonical(&mut out, &Value::Array(keyed));
    picked(&mut out, &["deckCounts", "diplomaticRules", "discardCounts", "factions"]);
    open(&mut out, "generations");
    js::write_canonical(&mut out, &json!(generations));
    picked(&mut out, &["globals"]);
    if let Some(hash) = view.pointer("/manifest/manifestHash") {
        open(&mut out, "manifest");
        js::write_canonical(&mut out, hash);
    }
    picked(&mut out, &["opponentHandCounts", "phase", "politicalEffects", "recipient", "states", "tensions", "turn"]);
    out.push('}');
    out
}

/// Whether `start` was made for the decision `expected` names, as a packet's binding is checked.
pub(crate) fn bound_to(start: &SeatStart, expected: &Value) -> bool {
    ["recipient", "version", "manifestHash", "decisionId"].iter().all(|key| start.binding.get(key) == expected.get(key))
}

/// The world fields [`rule_key`] leaves out.
// Bug 12: the conflict naming its target is turn progress, like the cursor; its id is not stable
// across a reconstructed world.
const BOOKKEEPING: [&str; 18] = [
    "matchId",
    "version",
    "status",
    "phase",
    "substep",
    "initiative",
    "sequence",
    "readyRounds",
    "activeSeat",
    "passMarks",
    "cursor",
    "lastChanceSequence",
    "actionOrdinal",
    "actionChances",
    "changeLog",
    "resumeStack",
    "revealedThisTrigger",
    "initiatingConflictId",
];

// ts: turnRuleKey
pub(crate) fn rule_key(packet: &Value) -> String {
    let mut out = String::from("{\"factions\":[");
    for (index, faction) in list(packet, "factions").iter().enumerate() {
        if index > 0 {
            out.push(',');
        }
        js::write_canonical_without(&mut out, faction, &["lastPassSequence", "lastSubstantiveSequence"]);
    }
    out.push_str("],\"world\":");
    js::write_canonical_without(&mut out, packet.get("world").unwrap_or(&Value::Null), &BOOKKEEPING);
    out.push('}');
    out
}

/// The action that plays a conflict from hand as our first action.
const FIRST_CONFLICT: &str = "drakh-first-conflict:";

/// The conflict rules that only say how it starts, whom it targets, who may join or what its margin pays.
const STRENGTH_RULES: [&str; 36] = [
    "conflictType", "resolveFirst", "resolveLast", "rewardMargin", "multiSide", "war", "automaticOpposition", "onWin",
    "onLose", "winMarginOps", "validateTargetEntries", "targetFaction", "targetCharacter", "targetLocation",
    "targetAssetTypes", "targetAnyInPlay", "targetAgenda", "targetFleet", "targetAnyRace", "targetlessMilitary",
    "discardUnlessConverted", "chooseAlternateParticipation", "allowAlternateParticipation", "allowAlternateOpposition",
    "unrestrictedParticipation", "requireFactionMarks", "initiationCost", "firstActionOnly", "oncePerPlayerGame",
    "uniqueIfWon", "onInitiateAmbassadorMarks", "bonusGainInfluenceIfWonBy", "discardConflictTargetIfWonBy",
    "forbidSustainIfWon", "targetConflictIncome", "printedInfluenceOnly",
];

/// Whether two sides' strengths alone decide the conflict, whoever adds them.
/// shortcut: reads the conflict's own rule only; if a card in play ever pays for who takes part, try every card.
fn strength_decides(behavior_id: &str) -> bool {
    let Ok(Some(behavior)) = b5_kernel::engine::content::get_behavior(Some(behavior_id)) else { return false };
    let Some(rule) = behavior.conflict.as_ref().filter(|rule| !rule.multi_side) else { return false };
    serde_json::to_value(rule).is_ok_and(|rule| {
        rule.as_object().is_some_and(|rule| rule.iter().all(|(key, value)| value.is_null() || STRENGTH_RULES.contains(&key.as_str())))
    })
}

/// The answers one conflict's forecast may try.
const OUTCOME_ANSWERS: u32 = 16;
/// The answers one unscored card's trial may try.
const TRIAL_ANSWERS: u32 = 96;

/// What `holdings` reads of a view, projected without the planning actor, as `project` does.
fn outcome_view(engine: &mut Engine, recipient: &str) -> Result<Value, EngineError> {
    let planning = engine.context.planning_actor.take();
    let view = engine.project_holdings(recipient);
    engine.context.planning_actor = planning;
    view
}

/// Whether a forecast drew no randomness. The planned state holds no hidden pile to read: draws are
/// counted, and `Search::unseen_gain` values the rest.
fn known_outcome(engine: &Engine, random: (i64, usize)) -> bool {
    (engine.state.random_state, engine.state.random_log.len()) == random
}

/// What each seat has in a forecast, on `reward_value`'s scale.
type Holdings = BTreeMap<String, f64>;

/// What playing an unscored option gains over passing, and our answers on the way, the option first.
#[derive(Debug, Clone)]
pub(crate) struct Trial {
    pub gain: f64,
    pub answers: Vec<(String, Vec<String>)>,
}

/// One conflict's forecast resolution.
struct Resolved {
    before: Holdings,
    after: Holdings,
    /// `None` when another conflict canceled this one.
    settled: Option<Engine>,
    /// The conflict this one canceled.
    canceled_target: Option<String>,
}

/// The outcome its chooser likes best, the first of equals. `None` when it loses and the chooser
/// avoided an answer whose outcome is unknown: that one may be better.
fn best_outcome(outcomes: Vec<(f64, Engine)>, avoided: bool) -> Option<Engine> {
    outcomes
        .into_iter()
        .reduce(|best, next| if next.0 > best.0 { next } else { best })
        .filter(|(gain, _)| !avoided || *gain >= 0.0)
        .map(|(_, engine)| engine)
}

/// The planning guard of `deck`.
fn known_piles(engine: &Engine) -> Work<()> {
    if engine.context.crossed_deck.get() {
        return failed("Replacement planning cannot cross an unknown deck boundary.");
    }
    Ok(())
}

/// A source that reads a hidden pile needs a new observation before continuing.
fn unknown_effect(value: &Value) -> bool {
    const KEYS: [&str; 11] = [
        "draw", "search", "shuffle", "random", "deck", "crusade", "hand", "reveal", "inspect",
        "vote", "bid",
    ];
    const OPS: [&str; 10] = [
        "draw", "search", "shuffle", "random", "deck", "hand", "reveal", "inspect", "vote", "bid",
    ];
    let named = |text: &str, words: &[&str]| {
        let lower = text.to_ascii_lowercase();
        words.iter().any(|word| lower.contains(word))
    };
    let entry = |key: &str, v: &Value| {
        named(key, &KEYS) && *v != Value::Bool(false) && v.as_f64() != Some(0.0)
            || key == "op" && v.as_str().is_some_and(|op| named(op, &OPS))
            || unknown_effect(v)
    };
    match value {
        Value::Object(map) => map.iter().any(|(key, v)| entry(key, v)),
        Value::Array(items) => items
            .iter()
            .enumerate()
            .any(|(index, v)| entry(&index.to_string(), v)),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => false,
    }
}

struct Budget {
    started: Instant,
    expansions: u32,
    limit: u32,
    step_limit: u32,
    deadline: f64,
    branch_deadline: f64,
    seeking_support: bool,
    untimed: bool,
}

impl Budget {
    fn elapsed(&self) -> f64 {
        if self.untimed { 0.0 } else { millis(self.started) }
    }

    fn boundary(&self) -> f64 {
        if self.seeking_support {
            self.deadline
        } else {
            self.deadline.min(self.branch_deadline)
        }
    }

    fn remaining(&self) -> bool {
        self.expansions < self.limit.min(self.step_limit) && self.elapsed() < self.boundary()
    }

    fn exhausted(&self) -> &'static str {
        if self.expansions >= self.limit {
            "step-budget"
        } else if self.elapsed() >= self.deadline {
            "deadline"
        } else {
            "branch-budget"
        }
    }
}

/// The reads of one simulated state.
#[derive(Default)]
struct Reads {
    view: Option<Arc<Value>>,
    ranking: Option<Arc<Vec<Scored>>>,
    board: Option<Digest>,
    rules: Option<Digest>,
    /// A finished victory forecast and the expansions it spent.
    forecast: Option<(Option<bool>, u32)>,
    /// The view's conflicts, for `record`; kept when the view is dropped.
    conflicts: Option<Vec<ConflictRef>>,
    /// The recipient's faction entry and assets in the view, for `score`; kept when the view is dropped.
    standing: Option<(Value, f64)>,
    /// `reward_value`, for the plans that end in this state.
    reward: Option<f64>,
    /// `commitment`'s answer, with the bar it cleared.
    commitment: Option<(f64, Option<String>)>,
}

impl Reads {
    /// Whether the reads built from the view are all cached.
    fn settled(&self) -> bool {
        self.ranking.is_some() && self.board.is_some() && self.rules.is_some()
    }

}

/// The conflicts a view shows, as a plan step records them.
pub fn conflict_refs(view: &Value) -> Vec<ConflictRef> {
    list(view, "conflicts")
        .iter()
        .map(|c| ConflictRef {
            id: text(c, "id").to_owned(),
            source_ref: c.get("cardViewRef").and_then(Value::as_str).map(str::to_owned),
            initiator: text(c, "initiatorSeat").to_owned(),
            r#type: text(c, "type").to_owned(),
        })
        .collect()
}

/// The recipient's faction entry and assets in a view, as `score` compares them.
pub fn standing(view: &Value, recipient: &str, worth: &PlanValues) -> (Value, f64) {
    let faction = list(view, "factions")
        .iter()
        .find(|f| text(f, "seatId") == recipient)
        .cloned()
        .unwrap_or(Value::Null);
    (faction, Search::assets(view, recipient, worth))
}

/// How far one seat's fleets outmatch another's, at most 10 either way.
fn military_edge(view: &Value, seat: &str, rival: &str) -> f64 {
    let fleets = |owner: &str| -> f64 {
        list(view, "cards")
            .iter()
            .filter(|c| {
                text(c, "controllerSeat") == owner
                    && text(c, "primaryType") == "fleet"
                    && matches!(text(c, "zone"), "support" | "innerCircle")
                    && c.get("neutralized") != Some(&Value::Bool(true))
            })
            .map(|c| c.get("abilities").map_or(0.0, |abilities| number(abilities, "military")))
            .sum()
    };
    (fleets(seat) - fleets(rival)).clamp(-10.0, 10.0)
}

/// How open two seats are to fight each other: 1 at war, half less under each truce between them.
fn fighting(view: &Value, seat: &FactionState, rival: &FactionState) -> f64 {
    let between = |parties: &Value| {
        let named = |f: &FactionState| {
            parties.as_array().into_iter().flatten().filter_map(Value::as_str).any(|p| p == f.seat_id || p == f.race || p == f.faction_id)
        };
        named(seat) && named(rival)
    };
    let states = list(view, "states").iter().filter(|s| s.get("active") != Some(&Value::Bool(false)) && s.get("parties").is_some_and(between));
    let truces = list(view, "diplomaticRules").iter().filter(|r| text(r, "kind") == "cease-fire" && r.get("pair").is_some_and(between)).count();
    states.map(|s| match text(s, "kind") { "war" => 1.0, "non-aggression" => -0.5, _ => 0.0 }).sum::<f64>() - truces as f64 * 0.5
}

/// `standing` for a player that plays for its race: the power is the race's, so power the partner
/// gains counts too.
fn race_standing(view: &Value, recipient: &str, worth: &PlanValues, race_aware: bool) -> (Value, f64) {
    let (mut faction, assets) = standing(view, recipient, worth);
    let race = race_aware.then(|| crate::agent::race::power(view, recipient)).flatten();
    if let (Some(power), Some(entry)) = (race, faction.as_object_mut()) {
        entry.insert("power".to_owned(), json!(power));
    }
    (faction, assets)
}

/// A state this search has read. Branches that reach the same state share its reads.
/// It keeps a SHA-256 of the state instead of a copy, to save memory. Equal states serialize
/// alike, so a lookup finds the same entry; two equal states whose maps hold keys in another
/// order only miss, and their reads are computed again.
struct Known {
    version: i64,
    /// Of the state without its receipts: they are keyed by command id, and only `apply` reads them.
    digest: Digest,
    sandbox: Option<Sandbox>,
    reads: Reads,
}

/// SHA-256 of the state's JSON form.
fn state_digest(state: &MatchState) -> Work<Digest> {
    Ok(digest(state.to_json().map_err(|error| Stop::Failed(error.to_string()))?))
}

/// One simulated engine; `known` indexes the reads of its current state.
struct World {
    engine: Engine,
    known: Option<usize>,
    /// Branched from `initial`'s action menu, its first answer not made yet: that answer may take the copied records.
    copied_offers: bool,
}

impl World {
    fn new(engine: Engine) -> Self {
        Self { engine, known: None, copied_offers: false }
    }

    fn invalidate(&mut self) {
        self.known = None;
    }

    fn pending(&self) -> Option<&PendingChoice> {
        self.engine.state.pending.as_ref()
    }

    fn offers(&self, id: &str) -> bool {
        self.pending()
            .is_some_and(|p| p.options.iter().any(|o| o.id == id))
    }
}

/// One declaration schedule being explored.
struct Branch {
    world: World,
    steps: Vec<PlanStep>,
    declaration: Option<String>,
    checkpoint: Option<TurnPlan>,
    support_first: bool,
}

struct Search<'a> {
    request: &'a PlanRequest<'a>,
    policy: &'a HeuristicAgent,
    /// The policy's plan values; a trial prices lasting changes differently.
    worth: PlanValues,
    view: &'a Value,
    recipient: String,
    initial_conflicts: HashSet<String>,
    initial_version: i64,
    bound_board: Digest,
    bound_rules: Digest,
    budget: Budget,
    best: Option<TurnPlan>,
    unsupported: BTreeMap<String, u32>,
    phases: Phases,
    known: Vec<Known>,
    /// The recipient's performer records at `initial`, listed once for every branch, and whether
    /// listing them read a draw pile (`crossed_deck`), which a branch's own listing would have marked.
    offers: Option<(NativeOffers, bool)>,
    /// `B5_CHECK_OFFERS`: answer each branch's first choice again without the copied records.
    check_offers: bool,
    /// `welcomes`, by conflict.
    /// shortcut: judged once a search, at the strength first seen; judge again if later support changes who gains.
    welcome: BTreeMap<String, bool>,
    /// `best_target`, by the question asked: both schedules of a declaration ask it.
    targets: HashMap<String, Option<String>>,
}

impl Search<'_> {
    /// The reads of `world`'s current state, shared with every earlier world in the same state.
    fn reads(&mut self, world: &mut World) -> Work<&mut Reads> {
        let at = match world.known {
            Some(at) => at,
            None => {
                let receipts = std::mem::take(&mut world.engine.state.receipts);
                let (state, sandbox) = (&world.engine.state, &world.engine.context.sandbox);
                let digest = match state_digest(state) {
                    Ok(digest) => digest,
                    Err(stop) => {
                        world.engine.state.receipts = receipts;
                        return Err(stop);
                    }
                };
                let at = match self.known.iter().position(|known| {
                    known.version == state.version && known.digest == digest && known.sandbox == *sandbox
                }) {
                    Some(at) => at,
                    None => {
                        self.known.push(Known {
                            version: state.version,
                            digest,
                            sandbox: sandbox.clone(),
                            reads: Reads::default(),
                        });
                        self.known.len() - 1
                    }
                };
                world.engine.state.receipts = receipts;
                world.known = Some(at);
                at
            }
        };
        self.known
            .get_mut(at)
            .map(|known| &mut known.reads)
            .ok_or_else(|| Stop::Failed("a known planning state".to_owned()))
    }

    fn check(&self) -> Work<()> {
        if self.budget.elapsed() >= self.budget.boundary() {
            return Err(Stop::Deadline);
        }
        Ok(())
    }

    fn engine<T>(&mut self, result: Result<T, EngineError>) -> Work<T> {
        result.map_err(|error| {
            if matches!(error, EngineError::Unsupported(_)) {
                *self.unsupported.entry(error.to_string()).or_default() += 1;
            }
            Stop::Failed(error.to_string())
        })
    }

    fn agent<T>(&mut self, result: Result<T, AgentError>) -> Work<T> {
        match result {
            Ok(value) => Ok(value),
            Err(AgentError::Engine(error)) => self.engine(Err(error)),
            Err(error) => Err(Stop::Failed(error.to_string())),
        }
    }

    fn fork(&mut self, from: &Engine, participation_only: bool) -> Work<World> {
        self.check()?;
        let started = Instant::now();
        let mut engine = Engine::new(from.state.clone(), from.content.clone());
        engine.context.planning_actor = Some(self.recipient.clone());
        engine.context.sandbox = Some(Sandbox {
            viewer: self.recipient.clone(),
            participation_only,
            sponsorships: Vec::new(),
        });
        self.phases.forks += 1;
        self.phases.fork_ms += millis(started);
        self.check()?;
        Ok(World::new(engine))
    }

    /// A branch's first answer to the action menu lists every option again only to find its performer;
    /// the records are the same in every branch from `initial`, so they are listed once and copied in
    /// just before an answer that would list them. The participation-only menu records none.
    fn copy_offers(&mut self, mut world: World, participation_only: bool) -> Work<World> {
        let action_menu = world.pending().is_some_and(|p| {
            p.chooser_seat == self.recipient && p.resume.get("flow").and_then(Value::as_str) == Some("action")
        });
        world.copied_offers = !participation_only && action_menu && world.engine.state.substep != "mercenary";
        Ok(world)
    }

    /// The recipient's performer records at `initial`, listed on first use, and whether listing them
    /// read a draw pile.
    fn initial_offers(&mut self, engine: &Engine) -> Work<(NativeOffers, bool)> {
        if let Some(offers) = &self.offers {
            return Ok(offers.clone());
        }
        let mut probe = engine.clone();
        probe.context.crossed_deck.set(false);
        let recorded = probe.record_action_offers(&self.recipient);
        self.engine(recorded)?;
        let listed = (probe.offers, probe.context.crossed_deck.get());
        self.offers = Some(listed.clone());
        Ok(listed)
    }

    fn project(&mut self, world: &mut World) -> Work<Arc<Value>> {
        if let Some(view) = &self.reads(world)?.view {
            return Ok(view.clone());
        }
        self.check()?;
        let started = Instant::now();
        let planning = world.engine.context.planning_actor.take();
        let projected = world.engine.project_planning(&self.recipient);
        world.engine.context.planning_actor = planning;
        let mut projected = self.engine(projected)?;
        self.check()?;
        read_own_sides(&mut projected);
        let fields = projected
            .as_object_mut()
            .ok_or_else(|| Stop::Failed("a projection is an object".to_owned()))?;
        let mut legal = Vec::new();
        if let Some(pending) = world.pending() {
            let source = [
                pending.resume.get("instanceId"),
                pending.resume.get("sourceId"),
                pending
                    .resume
                    .get("partial")
                    .and_then(|p| p.get("cardInstanceId")),
                pending
                    .resume
                    .get("conflictPartial")
                    .and_then(|p| p.get("cardInstanceId")),
            ]
            .into_iter()
            .flatten()
            .find_map(Value::as_str);
            let options = pending.options_value()
                .map_err(|error| Stop::Failed(error.to_string()))?;
            for option in options.as_array().into_iter().flatten() {
                legal.push(json!({"id": option.get("id"), "label": option.get("label"), "explanation": option.get("label")}));
            }
            let mut decision = json!({
                "decisionId": pending.decision_id, "chooserSeat": pending.chooser_seat,
                "kind": pending.kind, "optional": pending.optional, "prompt": pending.prompt,
                "min": pending.min, "max": pending.max, "options": options,
            });
            if let (Some(source), Some(decision)) = (source, decision.as_object_mut()) {
                decision.insert("sourceRef".into(), json!(source));
            }
            fields.insert(
                "pending".into(),
                json!({
                    "decisionId": pending.decision_id, "chooserSeat": pending.chooser_seat,
                    "youAreChooser": pending.chooser_seat == self.recipient,
                    "publicPrompt": pending.public_prompt, "decision": decision,
                }),
            );
        }
        fields.insert("legalActions".into(), Value::Array(legal));
        // Draw piles are absent from the public reconstruction: keep the observed counts.
        if let Some(counts) = self.view.get("deckCounts") {
            fields.insert("deckCounts".into(), counts.clone());
        }
        let mut hands = self
            .view
            .get("opponentHandCounts")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        let own = fields.get("hand").and_then(Value::as_array).map_or(0, Vec::len);
        hands.insert(self.recipient.clone(), json!(own));
        fields.insert("opponentHandCounts".into(), Value::Object(hands));
        for key in ["ownDeckList", "deckKnowledge"] {
            match self.view.get(key) {
                Some(value) => fields.insert(key.into(), value.clone()),
                None => fields.remove(key),
            };
        }
        let projected = Arc::new(projected);
        let reads = self.reads(world)?;
        if !reads.settled() {
            reads.view = Some(projected.clone());
        }
        self.phases.project_ms += millis(started);
        Ok(projected)
    }

    /// Once its reads are cached, a state's view is dropped: a search keeps every state it reaches,
    /// and the views were about a third of that memory. What `record` and `score` read from it stays.
    fn drop_settled_view(&mut self, world: &mut World) -> Work<()> {
        let recipient = self.recipient.clone();
        let worth = self.worth.clone();
        let race_aware = self.policy.settings.ranking.race_aware;
        let reads = self.reads(world)?;
        if !reads.settled() {
            return Ok(());
        }
        if let Some(view) = reads.view.take() {
            reads.conflicts.get_or_insert_with(|| conflict_refs(&view));
            reads.standing.get_or_insert_with(|| race_standing(&view, &recipient, &worth, race_aware));
        }
        Ok(())
    }

    fn conflicts(&mut self, world: &mut World) -> Work<Vec<ConflictRef>> {
        if let Some(conflicts) = &self.reads(world)?.conflicts {
            return Ok(conflicts.clone());
        }
        let conflicts = conflict_refs(&*self.project(world)?);
        self.reads(world)?.conflicts = Some(conflicts.clone());
        Ok(conflicts)
    }

    fn standing(&mut self, world: &mut World) -> Work<(Value, f64)> {
        if let Some(standing) = &self.reads(world)?.standing {
            return Ok(standing.clone());
        }
        let standing = race_standing(&*self.project(world)?, &self.recipient, &self.worth, self.policy.settings.ranking.race_aware);
        self.reads(world)?.standing = Some(standing.clone());
        Ok(standing)
    }

    fn ranking(&mut self, world: &mut World) -> Work<Arc<Vec<Scored>>> {
        if let Some(ranking) = &self.reads(world)?.ranking {
            return Ok(ranking.clone());
        }
        let view = self.project(world)?;
        // Lent to the ranking instead of copied.
        self.reads(world)?.view = None;
        let mut input = AgentInput::new(Arc::unwrap_or_clone(view));
        input.remembered_events = self.request.input.remembered_events.clone();
        self.check()?;
        let started = Instant::now();
        let ranked = self.policy.rank(&input);
        self.phases.rankings += 1;
        self.phases.ranking_ms += millis(started);
        let ranked = Arc::new(self.agent(ranked)?);
        self.check()?;
        let reads = self.reads(world)?;
        reads.view = Some(Arc::new(input.observation));
        reads.ranking = Some(ranked.clone());
        self.drop_settled_view(world)?;
        Ok(ranked)
    }

    fn board(&mut self, world: &mut World) -> Work<Digest> {
        if let Some(board) = &self.reads(world)?.board {
            return Ok(*board);
        }
        let view = self.project(world)?;
        let generations = world
            .engine
            .state
            .instances
            .values()
            .map(|card| (card.id.clone(), card.entry_generation as f64))
            .collect();
        let started = Instant::now();
        let board = digest(board_key(&view, generations));
        self.phases.key_ms += millis(started);
        self.reads(world)?.board = Some(board);
        self.drop_settled_view(world)?;
        Ok(board)
    }

    fn rules(&mut self, world: &mut World) -> Work<Digest> {
        if let Some(rules) = &self.reads(world)?.rules {
            return Ok(*rules);
        }
        self.check()?;
        let started = Instant::now();
        let pending = world.engine.state.pending.take();
        let planning = world.engine.context.planning_actor.take();
        let captured = world.engine.public_rules(&self.recipient, &BOOKKEEPING);
        world.engine.state.pending = pending;
        world.engine.context.planning_actor = planning;
        self.phases.capture_ms += millis(started);
        let captured = self.engine(captured)?;
        let started = Instant::now();
        let rules = digest(rule_key(&captured));
        self.phases.key_ms += millis(started);
        self.check()?;
        self.reads(world)?.rules = Some(rules);
        self.drop_settled_view(world)?;
        Ok(rules)
    }

    fn record(&mut self, branch: &mut Branch, ids: &[String]) -> Work<()> {
        self.check()?;
        let Some(pending) = branch.world.pending() else {
            return failed("Planning budget or choice boundary.");
        };
        // Chaos is assumed unmoved but left out of the plan: the live choice is ranked when it comes.
        if pending.chooser_seat != self.recipient || pending.kind == "chaos" {
            return Ok(());
        }
        let kind = pending.kind.clone();
        // A branch's first own command starts at the exact authorized input.
        let bound = branch.steps.is_empty()
            && branch.world.engine.state.version == self.initial_version
            && self.request.input.decision.get("kind").and_then(Value::as_str) == Some(&kind);
        let conflicts = if bound {
            conflict_refs(self.view)
        } else {
            self.conflicts(&mut branch.world)?
        };
        let expected_board = if bound {
            self.bound_board
        } else {
            self.board(&mut branch.world)?
        };
        let expected_rules = if bound {
            self.bound_rules
        } else {
            self.rules(&mut branch.world)?
        };
        branch.steps.push(PlanStep {
            kind,
            option_ids: ids.to_vec(),
            conflicts,
            expected_board,
            expected_rules,
        });
        self.check()
    }

    fn execute(&mut self, branch: &mut Branch, ids: &[String]) -> Work<()> {
        if branch.world.pending().is_none() || !self.budget.remaining() {
            return failed("Planning budget or choice boundary.");
        }
        self.record(branch, ids)?;
        self.budget.expansions += 1;
        branch.world.invalidate();
        self.check()?;
        // Answers that never read the records (`resolveAction`'s early returns) keep them unlisted, as before.
        let copy = std::mem::take(&mut branch.world.copied_offers)
            && ids.len() == 1
            && !["valarius-sponsor:", "unstuck-replace:", "play:", "release-recovery:"]
                .iter()
                .any(|prefix| ids.first().is_some_and(|id| id.starts_with(prefix)));
        let crossed_before = branch.world.engine.context.crossed_deck.get();
        if copy {
            let (offers, crossed) = self.initial_offers(&branch.world.engine)?;
            if crossed {
                branch.world.engine.context.crossed_deck.set(true);
            }
            // Only the performer records: the promotion order is built when first needed, as before.
            let records = &mut branch.world.engine.offers;
            records.offers = offers.offers;
            records.non_character_offers = offers.non_character_offers;
            records.actors = offers.actors;
            self.phases.offer_copies += 1;
        }
        let check_copied = self.check_offers && copy;
        let engine = &mut branch.world.engine;
        let Some(pending) = engine.state.pending.as_ref() else {
            return failed("Planning budget or choice boundary.");
        };
        let actor = pending.chooser_seat.clone();
        let command = MatchCommand::from_value(json!({
            "kind": "submitChoice",
            "args": {"decisionId": pending.decision_id, "optionIds": ids},
            "matchId": engine.state.match_id,
            "expectedVersion": engine.state.version,
            "commandId": format!("turn-plan-{}-{}", engine.state.version, self.budget.expansions),
        }))
        .map_err(|error| Stop::Failed(error.to_string()))?;
        let unchecked = check_copied.then(|| {
            let mut twin = engine.clone();
            twin.offers.offers.clear();
            twin.offers.non_character_offers.clear();
            twin.offers.actors.clear();
            twin.context.crossed_deck.set(crossed_before);
            let result = twin.apply(&actor, &command);
            (twin, result)
        });
        let started = Instant::now();
        let result = engine.apply(&actor, &command);
        if let Some((twin, twin_result)) = unchecked {
            let same = twin.state == engine.state
                && twin.offers == engine.offers
                && twin.context.crossed_deck.get() == engine.context.crossed_deck.get()
                && match (&twin_result, &result) {
                    (Ok(a), Ok(b)) => a.ok == b.ok,
                    (Err(a), Err(b)) => a.to_string() == b.to_string(),
                    _ => false,
                };
            if !same {
                self.phases.offer_mismatches += 1;
            }
        }
        self.phases.applies += 1;
        self.phases.apply_ms += millis(started);
        known_piles(engine)?;
        let result = self.engine(result)?;
        self.check()?;
        if !result.ok {
            return Err(Stop::Failed(
                result
                    .error
                    .map_or_else(|| "Native plan rejected.".to_owned(), |e| e.message),
            ));
        }
        // Random effects are outside a deterministic visible-resource plan.
        if !branch.world.engine.state.random_log.is_empty() {
            return failed("Unknown random transition.");
        }
        self.remember_support(branch)
    }

    fn action_menu(&mut self, world: &mut World) -> Work<()> {
        if world.pending().is_some() {
            return Ok(());
        }
        let state = &world.engine.state;
        if state.phase != PhaseName::Action
            || Some(state.turn) != self.view.get("turn").and_then(Value::as_i64)
            || !state.resume_stack.is_empty()
        {
            return failed("Unsettled action boundary.");
        }
        world.invalidate();
        self.seat_viewer(&mut world.engine)?;
        self.check()?;
        let prompted = world.engine.prompt_action(false);
        known_piles(&world.engine)?;
        self.engine(prompted)?;
        self.check()
    }

    fn seat_viewer(&self, engine: &mut Engine) -> Work<()> {
        let cursor = engine
            .turn_order()
            .iter()
            .position(|seat| *seat == self.recipient);
        engine.state.cursor = cursor.and_then(|at| i64::try_from(at).ok()).unwrap_or(-1);
        engine.state.active_seat = Some(self.recipient.clone());
        Ok(())
    }

    fn supported(&mut self, world: &World, id: &str) -> Work<bool> {
        let action = id.split_once(':').map(|(head, _)| head);
        if id == "pass" || id == "build" || matches!(action, Some("support" | "oppose")) {
            return Ok(true);
        }
        if !matches!(
            action,
            Some("sponsor" | "heal" | "repair" | "promote" | "lead" | "assist" | "play" | "activate")
        ) {
            return Ok(false);
        }
        let reference = id.split(':').nth(1).unwrap_or_default();
        let Some(card) = world.engine.state.instances.get(reference) else {
            return Ok(true);
        };
        let behavior = world.engine.behavior(card);
        let Some(behavior) = self.engine(behavior)? else {
            return Ok(true);
        };
        let rule = behavior.to_value().map_err(|error| Stop::Failed(error.to_string()))?;
        Ok(!unknown_effect(&rule))
    }

    /// Open conflicts whose win is ours: our own and, playing for the race, the partner's.
    fn open_conflicts(&self, engine: &Engine) -> Vec<ConflictState> {
        let state = &engine.state;
        let race = |seat: &str| state.factions.iter().find(|f| f.seat_id == seat).map(|f| f.race.as_str());
        let raced = self.policy.settings.ranking.race_aware && state.manifest.mechanism_owners.victories == "race-teams";
        state
            .conflicts
            .iter()
            .filter(|c| {
                c.status == ConflictStateStatus::Initiated
                    && (c.initiator_seat == self.recipient
                        || raced && race(&c.initiator_seat).is_some() && race(&c.initiator_seat) == race(&self.recipient))
            })
            .cloned()
            .collect()
    }

    fn sponsor_choice(&mut self, world: &mut World) -> Work<Option<String>> {
        let view = self.project(world)?;
        let Some(pending) = view.pointer("/pending/decision").filter(|d| !d.is_null()) else {
            return Ok(None);
        };
        let mut quoted: Vec<(String, f64)> = Vec::new();
        for option in list(pending, "options") {
            let Some(influence) = option.get("influenceCost").and_then(Value::as_f64) else {
                continue;
            };
            let id = text(option, "id");
            let mut readiness: f64 = 0.0;
            for conflict in self.open_conflicts(&world.engine) {
                let strength = world.engine.own_conflict_strength(&conflict);
                let Some(current) = self.engine(strength)? else {
                    continue;
                };
                let roster = world.engine.participation_options(&self.recipient, &conflict);
                let roster: Vec<Value> = self
                    .engine(roster)?
                    .into_iter()
                    .map(|(option, _)| option)
                    .filter(|o| text(o, "id").starts_with("support:"))
                    .collect();
                let mine = format!("support:{id}:{}", conflict.id);
                let ours = roster
                    .iter()
                    .find(|o| text(o, "id") == mine)
                    .map_or(0.0, |o| number(o, "participationStrength"));
                let needed = number(&current, "requiredMargin") - number(&current, "support")
                    + number(&current, "opposition");
                let total: f64 = roster.iter().map(|o| number(o, "participationStrength")).sum();
                if needed > 0.0 && ours > 0.0 {
                    readiness = readiness.max(if total >= needed && total - ours < needed {
                        200.0
                    } else {
                        12.0
                    });
                }
            }
            let faction = if id == "faction" { 0.0 } else { 0.1 };
            quoted.push((id.to_owned(), influence * 4.0 + readiness + faction));
        }
        quoted.sort_by(|a, b| a.1.total_cmp(&b.1));
        if let Some((id, _)) = quoted.into_iter().next() {
            return Ok(Some(id));
        }
        // Promotion menus offer sponsors without a quote: use their legal ranking.
        Ok(self
            .ranking(world)?
            .iter()
            .find(|o| {
                world.engine.state.instances.get(&o.id).is_some() && o.coverage != Some("unmodeled")
            })
            .map(|o| o.id.clone()))
    }

    fn settle(&mut self, branch: &mut Branch) -> Work<()> {
        self.check()?;
        for _ in 0..16 {
            let Some(p) = branch.world.pending().cloned() else {
                break;
            };
            let has = |id: &str| p.options.iter().any(|o| o.id == id);
            let one = |id: &str| vec![id.to_owned()];
            let flow = p.resume.get("flow").and_then(Value::as_str).unwrap_or_default();
            if p.kind == "action" {
                if p.chooser_seat == self.recipient {
                    return self.check();
                }
                if !has("pass") {
                    return failed("Unknown opponent action.");
                }
                self.execute(branch, &one("pass"))?;
                continue;
            }
            if p.kind == "declare" {
                if !has("decline") {
                    return failed("Unknown declaration.");
                }
                self.execute(branch, &one("decline"))?;
                continue;
            }
            if flow == "response" {
                if !has("decline") {
                    return failed("Unknown response.");
                }
                self.execute(branch, &one("decline"))?;
                continue;
            }
            if p.chooser_seat != self.recipient {
                if p.optional && has("decline") {
                    self.execute(branch, &one("decline"))?;
                    continue;
                }
                return Err(Stop::Failed(format!("Opponent choice boundary: {}, {flow}.", p.kind)));
            }
            if flow == "chaos" {
                self.execute(branch, &one("decline"))?;
                continue;
            }
            if p.kind == "sponsor-pick" {
                let Some(id) = self.sponsor_choice(&mut branch.world)? else {
                    return failed("Unknown sponsorship route.");
                };
                self.execute(branch, &[id])?;
                continue;
            }
            const ABILITIES: [&str; 5] = ["diplomacy", "intrigue", "leadership", "military", "psi"];
            if flow == "drakh-declaration"
                && p.min == 1
                && p.max == 5
                && p.options.iter().all(|o| ABILITIES.contains(&o.id.as_str()))
            {
                // Public ability permissions, not private-card selections.
                let all: Vec<String> = p.options.iter().map(|o| o.id.clone()).collect();
                self.execute(branch, &all)?;
                continue;
            }
            // Only public targets and payments: no searches, reveals, draws or response trees.
            let public_target = serde_json::to_value(p.visibility).ok() == Some(json!("public"))
                && (p.kind == "war-target"
                    || p.kind.strip_suffix("-conflict-target").is_some_and(|head| {
                        matches!(
                            head,
                            "faction"
                                | "fleet"
                                | "location"
                                | "character"
                                | "agenda"
                                | "discard-character"
                                | "any-in-play"
                                | "faction-pair"
                        )
                    }));
            let listed = matches!(
                p.kind.as_str(),
                "target" | "list" | "sponsor-destination" | "participation-ability"
            );
            if !public_target && !listed || p.min != 1 || p.max != 1 {
                return Err(Stop::Failed(format!(
                    "Unsupported choice boundary: {}, {}..{}, {flow}.",
                    p.kind, p.min, p.max
                )));
            }
            let ranked = self.ranking(&mut branch.world)?;
            if public_target
                && ranked.len() > 1
                && ranked.iter().all(|r| r.reason == UNSCORED)
                && let Some(id) = self.best_target(&branch.world.engine, &p)?
            {
                self.execute(branch, &[id])?;
                continue;
            }
            let id = ranked
                .iter()
                .find(|r| r.coverage != Some("unmodeled"))
                .map(|r| r.id.clone())
                .or_else(|| {
                    p.options
                        .first()
                        .filter(|_| public_target)
                        .map(|o| o.id.clone())
                });
            let Some(id) = id else {
                return failed("Unknown public choice.");
            };
            self.execute(branch, &[id])?;
        }
        if branch.world.pending().is_some_and(|p| p.kind != "action") {
            return failed("Unsettled continuation.");
        }
        self.check()
    }

    /// The target no rule scores whose conflict, won with every ready card of ours in support, does most
    /// for us. One we cannot win or whose outcome is unknown counts as nothing gained or lost; ties go to
    /// a rival's card, because most effects on any card do harm. `None` when no offered card starts a conflict.
    /// shortcut: only each seat's most valuable card is played through, try more if a cheaper card is the better target.
    fn best_target(&mut self, engine: &Engine, asked: &PendingChoice) -> Work<Option<String>> {
        let key = json!([asked.kind, asked.resume]).to_string();
        if let Some(id) = self.targets.get(&key) {
            return Ok(id.clone());
        }
        let mut leading: Vec<(&str, f64, &str)> = Vec::new();
        for option in &asked.options {
            let Some(card) = option.id.rsplit(':').next().and_then(|id| engine.state.instances.get(id)) else { continue };
            let worth = self.target_worth(engine, card);
            match leading.iter_mut().find(|(seat, ..)| *seat == card.controller_seat) {
                Some(entry) if worth > entry.1 => (entry.1, entry.2) = (worth, &option.id),
                Some(_) => {}
                None => leading.push((&card.controller_seat, worth, &option.id)),
            }
        }
        leading.sort_by_key(|(seat, ..)| *seat == self.recipient);
        let mut best: Option<(f64, String)> = None;
        for (_, _, target) in leading {
            self.check()?;
            let mut next = engine.clone();
            self.phases.applies += 1;
            if !Self::submit(&mut next, &[target.to_owned()], "target")? {
                continue;
            }
            let ours = |c: &&ConflictState| {
                c.initiator_seat == self.recipient && !self.initial_conflicts.contains(&c.id)
            };
            let Some(mut conflict) = next.state.conflicts.iter().rfind(ours).cloned() else {
                continue;
            };
            conflict.status = ConflictStateStatus::Initiated;
            conflict.face_down = false;
            let mut support = 0.0;
            for card in next.state.instances.values() {
                if card.controller_seat == self.recipient
                    && matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                    && !card.rotated
                    && !card.neutralized
                {
                    support += next.forecast_support_strength(card, &conflict).unwrap_or(0.0);
                }
            }
            let printed = conflict.initiation_automatic_support.unwrap_or(0);
            conflict.initiation_automatic_support = Some(printed + format!("{support:.0}").parse::<i64>().unwrap_or(0));
            let id = conflict.id.clone();
            if let Some(entry) = next.state.conflicts.iter_mut().find(|c| c.id == id) {
                *entry = conflict;
            }
            let gain = self.own_outcome(&next, &id)?.unwrap_or(0.0);
            if best.as_ref().is_none_or(|(most, _)| gain > *most) {
                best = Some((gain, target.to_owned()));
            }
        }
        let id = best.map(|(_, id)| id);
        self.targets.insert(key, id.clone());
        Ok(id)
    }

    /// What a card in play is worth to its seat, from its printed abilities.
    fn target_worth(&self, engine: &Engine, card: &CardInstance) -> f64 {
        let printed = engine.content.definition(&card.definition_id)
            .map(|definition| serde_json::to_value(&definition.printed_abilities).unwrap_or_default());
        let abilities: f64 = printed.as_ref().and_then(Value::as_object).into_iter().flatten().filter_map(|(_, v)| v.as_f64()).sum();
        abilities * self.worth.ability
            + if card.zone == ZoneName::InnerCircle { self.worth.inner_circle } else { 0.0 }
            - if card.neutralized { self.worth.neutralized } else { 0.0 }
    }

    fn reward_value(&mut self, engine: &Engine) -> Work<f64> {
        let worth = self.worth.clone();
        let mut value = 0.0;
        for conflict in self.open_conflicts(engine) {
            let strength = engine.own_conflict_strength(&conflict);
            let Some(strength) = self.engine(strength)? else {
                continue;
            };
            if number(&strength, "support") - number(&strength, "opposition")
                < number(&strength, "requiredMargin")
            {
                continue;
            }
            let rule = self.conflict_rule(&conflict.behavior_id)?;
            // Utility estimates, not a second implementation of conflict effects.
            let total = |op: &str| -> f64 {
                list(&rule, "onWin")
                    .iter()
                    .filter(|entry| text(entry, "op") == op)
                    .map(|entry| number(entry, "amount"))
                    .sum()
            };
            let truthy = |key: &str| {
                rule.get(key).is_some_and(|v| {
                    !v.is_null() && *v != Value::Bool(false) && v.as_f64() != Some(0.0) && v.as_str() != Some("")
                })
            };
            let treaty = truthy("racialTreaty") || truthy("racialFleetSkirmish");
            let estimate = (total("gainInfluence")
                + number(&rule, "rewardUniqueLeadingSideInfluence")
                + rule.get("rewardSupportExtremes").map_or(0.0, |extremes| number(extremes, "gain")))
                * worth.reward_influence
                + number(&rule, "rewardNonLeadingSidesLoseInfluence") * worth.rival_influence_loss
                + total("powerBonus") * worth.reward_power
                + if treaty { worth.treaty } else { 0.0 };
            // The tuned estimate stays where it sees a reward; any other outcome is played through.
            let outcome = if estimate == 0.0 { self.resolved_outcome(engine, &conflict.id, true)? } else { None };
            value += worth.conflict_won + outcome.unwrap_or(estimate);
        }
        // A rival's conflict that wins as it stands costs us what its resolution does to us, so opposing it can pay.
        let ids: Vec<String> = engine.state.conflicts.iter().map(|c| c.id.clone()).collect();
        for id in ids {
            value += self.rival_outcome(engine, &id)?;
        }
        Ok(value)
    }

    /// What winning one conflict of ours as it stands is worth beyond the win; `None` when it would not win
    /// or its outcome is unknown.
    fn own_outcome(&mut self, engine: &Engine, id: &str) -> Work<Option<f64>> {
        let Some(conflict) = self.open_conflicts(engine).into_iter().find(|c| c.id == id) else {
            return Ok(None);
        };
        let strength = engine.own_conflict_strength(&conflict);
        let won = self.engine(strength)?.is_some_and(|s| number(&s, "support") - number(&s, "opposition") >= number(&s, "requiredMargin"));
        if won { self.resolved_outcome(engine, id, true) } else { Ok(None) }
    }

    /// What a rival's face-up conflict does to us if it resolves as it stands: 0 when it would not win
    /// or its outcome is unknown.
    fn rival_outcome(&mut self, engine: &Engine, id: &str) -> Work<f64> {
        if !self.rival_wins(engine, id)? {
            return Ok(0.0);
        }
        Ok(self.resolved_outcome(engine, id, false)?.unwrap_or(0.0))
    }

    /// Whether a rival's face-up conflict succeeds as it stands.
    fn rival_wins(&mut self, engine: &Engine, id: &str) -> Work<bool> {
        let Some(conflict) = engine.state.conflicts.iter().find(|c| {
            c.id == id && c.status == ConflictStateStatus::Initiated && c.initiator_seat != self.recipient && !c.face_down
        }) else {
            return Ok(false);
        };
        let strength = engine.own_conflict_strength(conflict);
        Ok(self.engine(strength)?.is_some_and(|s| number(&s, "support") - number(&s, "opposition") >= number(&s, "requiredMargin")))
    }

    /// What the rivals' conflicts that succeed as they stand give the rivals, as the ranking prices opposing
    /// them: one that profits a seat close to victory also costs us `deny_win`.
    fn rival_gains(&mut self, engine: &Engine, held: &mut Holdings) -> Work<()> {
        let ids: Vec<String> = engine.state.conflicts.iter().map(|c| c.id.clone()).collect();
        let ranking = &self.policy.settings.ranking;
        let (near, deny) = (engine.state.manifest.victory_power as f64 - ranking.rival_threat_margin, ranking.deny_win);
        for id in ids {
            if !self.rival_wins(engine, &id)? {
                continue;
            }
            let Some(Resolved { before, after, .. }) = self.resolved_change(engine, &id)? else { continue };
            let mut threat = false;
            for seat in &engine.state.factions {
                if seat.seat_id == self.recipient {
                    continue;
                }
                let change = self.outcome_change(&before, &after, &seat.seat_id);
                *held.entry(seat.seat_id.clone()).or_default() += change;
                threat |= change > 0.0 && self.engine(engine.power_of(seat))? >= near;
            }
            if threat {
                *held.entry(self.recipient.clone()).or_default() -= deny;
            }
        }
        Ok(())
    }

    /// The offer that opposes a rival's conflict, or adds to our own already won one, whose gain plus the
    /// ranking's own score for it (its readiness cost) most exceeds `bar`. The greedy schedule otherwise
    /// never opposes what the ranking scores below zero, nor supports for a reward that grows with the margin.
    /// shortcut: one card at a time, search pairs if rewards that need two more supporters are missed.
    fn commitment(&mut self, world: &mut World, bar: f64) -> Work<Option<String>> {
        // Branches reach the same state by other routes; each forecast costs a view per answer.
        if let Some((seen, chosen)) = &self.reads(world)?.commitment
            && *seen == bar
        {
            return Ok(chosen.clone());
        }
        let ranking = self.ranking(world)?;
        let Some(pending) = world.pending() else {
            return Ok(None);
        };
        let (decision, actor) = (pending.decision_id.clone(), pending.chooser_seat.clone());
        let commit = |engine: &Engine, id: &str| -> Work<Option<Engine>> {
            let mut committed = engine.clone();
            let command = MatchCommand::from_value(json!({
                "kind": "submitChoice",
                "args": {"decisionId": decision, "optionIds": [id]},
                "matchId": committed.state.match_id,
                "expectedVersion": committed.state.version,
                "commandId": format!("turn-plan-commitment-{}", committed.state.version),
            }))
            .map_err(|error| Stop::Failed(error.to_string()))?;
            let random = committed.state.random_log.len();
            let accepted = committed.apply(&actor, &command).is_ok_and(|r| r.ok) && committed.state.random_log.len() == random;
            Ok(accepted.then_some(committed))
        };
        let mut offers: BTreeMap<&str, Vec<(f64, usize, &Scored)>> = BTreeMap::new();
        let mut standing: BTreeMap<&str, Option<f64>> = BTreeMap::new();
        for (rank, offer) in ranking.iter().enumerate().filter(|(_, o)| o.coverage != Some("unmodeled")) {
            let conflict = offer.id.rsplit(':').next().unwrap_or_default();
            let ours = world.engine.state.conflicts.iter().any(|c| c.id == conflict && c.initiator_seat == self.recipient);
            if !offer.id.starts_with(if ours { "support:" } else { "oppose:" }) {
                continue;
            }
            let now = match standing.get(conflict) {
                Some(now) => *now,
                None => {
                    let now = if ours { self.own_outcome(&world.engine, conflict)? } else { Some(self.rival_outcome(&world.engine, conflict)?).filter(|now| *now < 0.0) };
                    standing.insert(conflict, now);
                    now
                }
            };
            if now.is_none() {
                continue;
            }
            let Some(committed) = commit(&world.engine, &offer.id)? else { continue };
            let Some(after) = committed.state.conflicts.iter().find(|c| c.id == conflict) else { continue };
            let strength = committed.own_conflict_strength(after);
            let lead = self.engine(strength)?.map_or(f64::NEG_INFINITY, |s| number(&s, "support") - number(&s, "opposition"));
            offers.entry(conflict).or_default().push((if ours { lead } else { -lead }, rank, offer));
        }
        let mut best: Option<(f64, usize, String)> = None;
        for (conflict, mut offers) in offers {
            let Some(now) = standing.get(conflict).copied().flatten() else { continue };
            // Where strength alone decides, a weaker card lands between no change and what the strongest one does.
            let bounded = world.engine.state.conflicts.iter().any(|c| c.id == conflict && strength_decides(&c.behavior_id));
            let mut most = f64::INFINITY;
            offers.sort_by(|a, b| b.0.total_cmp(&a.0));
            for (_, rank, offer) in offers {
                let ours = offer.id.starts_with("support:");
                let beats = |gain: f64| {
                    let value = gain + offer.score;
                    value > bar && best.as_ref().is_none_or(|(v, at, _)| value > *v || value == *v && rank < *at)
                };
                if ours && most <= 0.0 || !beats(most) {
                    continue;
                }
                let Some(committed) = commit(&world.engine, &offer.id)? else { continue };
                let then = if ours { self.own_outcome(&committed, conflict)?.unwrap_or(now) } else { self.rival_outcome(&committed, conflict)? };
                let gain = then - now;
                if bounded {
                    most = most.min(gain.max(0.0));
                }
                if !(ours && gain <= 0.0) && beats(gain) {
                    best = Some((gain + offer.score, rank, offer.id.clone()));
                }
            }
        }
        let chosen = best.map(|(_, _, id)| id);
        self.reads(world)?.commitment = Some((bar, chosen.clone()));
        Ok(chosen)
    }

    /// Whether a rival's conflict that resolves as it stands gives us something, and its initiator no more.
    /// Not when it takes a rating to 20: that can end the game or start the Shadow War. An unknown outcome is not welcome.
    fn welcomes(&mut self, engine: &Engine, id: &str) -> Work<bool> {
        if let Some(welcome) = self.welcome.get(id) {
            return Ok(*welcome);
        }
        let initiator = engine.state.conflicts.iter().find(|c| c.id == id).map(|c| c.initiator_seat.clone());
        let mut welcome = false;
        if let Some(initiator) = initiator
            && let Some(Resolved { before, after, settled: Some(settled), .. }) = self.resolved_change(engine, id)?
        {
            let ours = self.outcome_change(&before, &after, &self.recipient);
            let (now, then) = (&engine.state, &settled.state);
            let reaches = |now: i64, then: i64| now < 20 && then >= 20;
            welcome = ours > 0.0
                && ours >= self.outcome_change(&before, &after, &initiator)
                && !reaches(now.babylon5_influence, then.babylon5_influence)
                && !reaches(now.shadow_influence, then.shadow_influence)
                && !reaches(now.vorlon_influence, then.vorlon_influence);
        }
        self.welcome.insert(id.to_owned(), welcome);
        Ok(welcome)
    }

    /// What resolving one conflict as it stands changes: our holdings, and for our own conflict also the
    /// rivals' losses at `rival_influence_loss`'s share of an own gain. Each question the resolution asks
    /// gets its chooser's best answer. `None` when it draws randomness, asks more than `OUTCOME_ANSWERS`
    /// can answer or reaches an engine guard: the outcome is unknown.
    fn resolved_outcome(&mut self, engine: &Engine, id: &str, ours: bool) -> Work<Option<f64>> {
        let Some(Resolved { before, after, settled, canceled_target }) = self.resolved_change(engine, id)? else {
            return Ok(None);
        };
        let Some(settled) = settled else {
            return Ok(Some(0.0));
        };
        let mut prevented = 0.0;
        if ours && let Some(target) = canceled_target {
            // Defuse the Situation: what the rivals would have had. `rival_outcome` counts what it spares us.
            let mut allowed = self.fork(engine, false)?.engine;
            allowed.state.pending = None;
            allowed.state.phase = PhaseName::Resolution;
            if let Some((with, _)) = self.resolved_holdings(allowed, &before, &target)? {
                prevented = self.outcome_change(&before, &with, &self.recipient) - self.outcome_gain(&before, &with, &self.recipient);
            }
        }
        let gain = prevented + if ours { self.outcome_gain(&before, &after, &self.recipient) } else { self.outcome_change(&before, &after, &self.recipient) };
        Ok(Some(gain + if ours { self.unseen_gain(&settled, id)? } else { 0.0 }))
    }

    /// The seats' holdings before and after one conflict resolves as it stands; `None` when that is unknown.
    fn resolved_change(&mut self, engine: &Engine, id: &str) -> Work<Option<Resolved>> {
        let mut future = self.fork(engine, false)?.engine;
        future.state.pending = None;
        future.state.phase = PhaseName::Resolution;
        let started = future.forecast_resolution_start().and_then(|_| self.holdings(&mut future));
        self.check()?;
        let Ok(before) = started else {
            return Ok(None);
        };
        // Another conflict canceled this one, as Defuse the Situation does.
        let canceled = |id: &str| future.state.conflicts.iter().any(|c| c.id == id && c.status == ConflictStateStatus::Canceled);
        if canceled(id) {
            return Ok(Some(Resolved { after: before.clone(), before, settled: None, canceled_target: None }));
        }
        let canceled_target = future.state.conflicts.iter().find(|c| c.id == id)
            .and_then(|c| c.target_conflict_id.clone())
            .filter(|target| canceled(target));
        let Some((mut after, mut settled)) = self.resolved_holdings(future.clone(), &before, id)? else {
            return Ok(None);
        };
        let mut before = before;
        // Taking Credit: what its target conflict pays, against what it pays without this one.
        let redirected = settled.state.conflict_income_redirects.iter().flatten()
            .find(|redirect| redirect.canceled != Some(true) && future.state.conflict_income_redirects.iter().flatten().all(|known| known.id != redirect.id))
            .map(|redirect| redirect.conflict_id.clone());
        if let Some(target) = redirected {
            settled.state.phase = PhaseName::Resolution;
            let paid = self.resolved_holdings(settled.clone(), &after, &target)?;
            let unpaid = self.resolved_holdings(future, &before, &target)?;
            if let (Some((with, end)), Some((without, _))) = (paid, unpaid) {
                (after, before, settled) = (with, without, end);
            }
        }
        Ok(Some(Resolved { before, after, settled: Some(settled), canceled_target }))
    }

    /// The seats' holdings once one conflict has resolved, and the resolved state.
    fn resolved_holdings(&mut self, mut future: Engine, before: &Holdings, id: &str) -> Work<Option<(Holdings, Engine)>> {
        let random = (future.state.random_state, future.state.random_log.len());
        let decks = self.view.get("deckCounts").and_then(Value::as_object).into_iter().flatten()
            .filter_map(|(seat, count)| Some((seat.clone(), count.as_i64()?)))
            .collect();
        future.state.resolving_conflict_id = Some(id.to_owned());
        let resolved = future.forecast_offers(id).and_then(|asked| if asked { Ok(false) } else { future.forecast_outcome(id, &decks).map(|()| true) });
        self.check()?;
        if !matches!(resolved, Ok(true)) {
            return Ok(None);
        }
        let mut answers = OUTCOME_ANSWERS;
        let Some(mut settled) = self.settled_outcome(future, before, random, &mut answers, true)? else {
            return Ok(None);
        };
        let after = settled.forecast_resolved(id).and_then(|()| self.holdings(&mut settled));
        let known = settled.state.pending.is_none() && known_outcome(&settled, random);
        Ok(after.ok().filter(|_| known).map(|after| (after, settled)))
    }

    /// The resolution with every open question answered. Answers whose effects already differ are
    /// compared at once. When all look alike, `follow` plays each to its end, but only once. After
    /// that, and beyond the limit, we settle for an answer we can give; a rival's is unknown.
    /// shortcut: a cost paid before a larger reward is judged by the cost, compare the ends if that misleads.
    fn settled_outcome(
        &mut self,
        engine: Engine,
        before: &Holdings,
        random: (i64, usize),
        answers: &mut u32,
        follow: bool,
    ) -> Work<Option<Engine>> {
        if !known_outcome(&engine, random) {
            return Ok(None);
        }
        let Some(pending) = engine.state.pending.as_ref() else {
            return Ok(Some(engine));
        };
        if pending.min > 1 {
            return Ok(None);
        }
        let chooser = pending.chooser_seat.clone();
        let mut choices: Vec<Vec<String>> = pending.options.iter().map(|option| vec![option.id.clone()]).collect();
        if pending.min == 0 {
            choices.push(Vec::new());
        }
        let mut tried: Vec<(f64, Engine)> = Vec::new();
        // We can leave an unknown answer alone while a known one pays; a rival may still give it.
        let mut avoided = false;
        for ids in choices {
            let Some(left) = answers.checked_sub(1) else {
                if chooser == self.recipient {
                    break;
                }
                return Ok(None);
            };
            *answers = left;
            self.check()?;
            let mut next = engine.clone();
            let accepted = Self::submit(&mut next, &ids, "outcome")?;
            let held = (accepted && known_outcome(&next, random)).then(|| self.holdings(&mut next).ok()).flatten();
            match held {
                Some(held) => tried.push((self.outcome_gain(before, &held, &chooser), next)),
                None if chooser == self.recipient => avoided = true,
                None => return Ok(None),
            }
        }
        let alike = tried.windows(2).all(|pair| matches!(pair, [(a, _), (b, _)] if a == b));
        let tied = alike && tried.len() > 1 && tried.iter().any(|(_, next)| next.state.pending.is_some());
        if tied && !follow && chooser != self.recipient {
            return Ok(None);
        }
        if !tied || !follow {
            return match best_outcome(tried, avoided) {
                Some(next) => self.settled_outcome(next, before, random, answers, follow),
                None => Ok(None),
            };
        }
        let mut ends = Vec::new();
        for (_, next) in tried {
            match self.settled_outcome(next, before, random, answers, false)? {
                Some(mut end) => {
                    if let Ok(held) = self.holdings(&mut end) {
                        ends.push((self.outcome_gain(before, &held, &chooser), end));
                    }
                }
                None if chooser == self.recipient => avoided = true,
                None => return Ok(None),
            }
        }
        Ok(best_outcome(ends, avoided))
    }

    /// Submits an answer in a copy; `false` when the rules refuse it.
    fn submit(engine: &mut Engine, ids: &[String], tag: &str) -> Work<bool> {
        let Some(pending) = engine.state.pending.as_ref() else {
            return Ok(false);
        };
        let chooser = pending.chooser_seat.clone();
        let command = MatchCommand::from_value(json!({
            "kind": "submitChoice",
            "args": {"decisionId": pending.decision_id, "optionIds": ids},
            "matchId": engine.state.match_id,
            "expectedVersion": engine.state.version,
            "commandId": format!("turn-plan-{tag}-{}", engine.state.version),
        }))
        .map_err(|error| Stop::Failed(error.to_string()))?;
        Ok(engine.apply(&chooser, &command).is_ok_and(|result| result.ok))
    }

    /// The seats' holdings for a trial that began at `from`, with the wins standing now. Boosts end with the
    /// turn, so abilities count as printed, on cards that stay; a card the trial rotated is a cost.
    fn trial_value(&mut self, engine: &Engine, from: &Engine) -> Work<Holdings> {
        let mut copy = engine.clone();
        let mut held = self.holdings(&mut copy).map_err(|error| Stop::Failed(error.to_string()))?;
        let mut value = self.reward_value(engine)?;
        for card in engine.state.instances.values() {
            if card.controller_seat != self.recipient || !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda) {
                continue;
            }
            let Some(definition) = engine.content.definition(&card.definition_id) else { continue };
            let printed = serde_json::to_value(&definition.printed_abilities).unwrap_or_default();
            let printed: f64 = printed.as_object().into_iter().flatten().filter_map(|(_, v)| v.as_f64()).sum();
            // `holdings` reads the marks a card gained; its printed ones come and go with the card.
            let marks = &definition.printed_marks;
            let good: i64 = [marks.conspiracy, marks.destiny, marks.strife, marks.shadow, marks.vorlon].into_iter().flatten().sum();
            value += printed * self.worth.lasting_ability + good as f64 * self.worth.mark - marks.doom.unwrap_or(0) as f64 * self.worth.doom_mark;
            if card.rotated && from.state.instances.get(&card.id).is_some_and(|old| !old.rotated) {
                value -= printed * self.policy.settings.plan.ability;
            }
        }
        *held.entry(self.recipient.clone()).or_default() += value;
        self.rival_gains(engine, &mut held)?;
        Ok(held)
    }

    /// The answers a quick look follows: all of a few, the ablest of the cards in play, or else the first.
    fn likely(engine: &Engine, mut choices: Vec<Vec<String>>) -> Vec<Vec<String>> {
        let able = |ids: &[String]| -> Option<f64> {
            let card = engine.state.instances.get(ids.first()?.rsplit(':').next()?)?;
            if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle) {
                return None;
            }
            let printed = serde_json::to_value(&engine.content.definition(&card.definition_id)?.printed_abilities).ok()?;
            Some(printed.as_object()?.values().filter_map(Value::as_f64).fold(0.0, f64::max))
        };
        let ablest = choices.iter().enumerate()
            .filter_map(|(index, ids)| Some((index, able(ids)?)))
            .reduce(|best, next| if next.1 > best.1 { next } else { best });
        match ablest {
            Some((index, _)) => vec![choices.swap_remove(index)],
            None if choices.len() > 4 => vec![choices.swap_remove(0)],
            None => choices,
        }
    }

    /// Gives one answer, then the best of our answers to every question it asks, until the next action.
    /// Each answer is judged by a `quick` look at where it leads, and only the best is followed with care:
    /// a card that asks for a conflict, a character, an ability and a discard has too many combinations.
    /// Rivals are assumed to let it happen. `None` when the outcome is unknown.
    /// shortcut: two answers that only pay together are missed when the quick look follows neither, try pairs then.
    fn try_answers(&mut self, engine: &Engine, from: &Engine, before: &Holdings, ids: Vec<String>, quick: bool, answers: &mut u32) -> Work<Option<Trial>> {
        self.check()?;
        let Some(left) = answers.checked_sub(1) else {
            return Ok(None);
        };
        *answers = left;
        let Some(asked) = engine.state.pending.as_ref() else {
            return Ok(None);
        };
        let step = (asked.kind.clone(), ids);
        let ours = asked.chooser_seat == self.recipient;
        let random = (engine.state.random_state, engine.state.random_log.len());
        let mut next = engine.clone();
        self.phases.applies += 1;
        if !Self::submit(&mut next, &step.1, "trial")? || !known_outcome(&next, random) || next.context.crossed_deck.get() {
            return Ok(None);
        }
        let choices: Vec<Vec<String>> = match next.state.pending.as_ref() {
            Some(pending) if pending.kind != "action" => {
                let has = |id: &str| pending.options.iter().any(|option| option.id == id);
                if pending.chooser_seat != self.recipient {
                    match ["decline", "pass"].into_iter().find(|id| has(id)) {
                        Some(id) => vec![vec![id.to_owned()]],
                        None => return Ok(None),
                    }
                } else if pending.min > 1 {
                    return Ok(None);
                } else {
                    let mut choices: Vec<Vec<String>> = pending.options.iter().map(|option| vec![option.id.clone()]).collect();
                    if pending.min == 0 {
                        choices.push(Vec::new());
                    }
                    choices
                }
            }
            _ => {
                let after = self.trial_value(&next, from)?;
                let gain = self.outcome_gain(before, &after, &self.recipient);
                return Ok(Some(Trial { gain, answers: if ours { vec![step] } else { Vec::new() } }));
            }
        };
        let asks = choices.len() > 1;
        let mut best: Option<Trial> = None;
        for ids in if quick { Self::likely(&next, choices) } else { choices } {
            if let Some(trial) = self.try_answers(&next, from, before, ids, quick || asks, answers)?
                && best.as_ref().is_none_or(|best| trial.gain > best.gain)
            {
                best = Some(trial);
            }
        }
        // A look that asked us nothing more was already the whole way.
        if !quick
            && asks
            && let Some((_, ids)) = best.as_ref().filter(|best| best.answers.len() > 1).and_then(|best| best.answers.first()).cloned()
            && let Some(trial) = self.try_answers(&next, from, before, ids, false, answers)?
            && best.as_ref().is_none_or(|best| trial.gain > best.gain)
        {
            best = Some(trial);
        }
        Ok(best.map(|mut trial| {
            if ours {
                trial.answers.insert(0, step);
            }
            trial
        }))
    }

    /// What each seat has: standing and board as `score` reads them, and what `score` leaves to the
    /// conflict that changes it (unrest, tension, marks, hands, next turn's influence, wars and truces).
    /// Influence raises power and the influence to spend too, so those count only beyond it.
    fn holdings(&self, engine: &mut Engine) -> Result<Holdings, EngineError> {
        let worth = &self.worth;
        let view = outcome_view(engine, &self.recipient)?;
        let state = &engine.state;
        let mut held = Holdings::new();
        for seat in &state.factions {
            let id = seat.seat_id.as_str();
            let (faction, mut value) = standing(&view, id, worth);
            let influence = number(&faction, "influenceRating");
            value += influence * worth.reward_influence
                + (number(&faction, "power") - influence) * worth.reward_power
                + (number(&faction, "availableInfluence") - influence) * worth.available_influence
                + engine.forecast_draws(id) as f64 * worth.hand_card
                - seat.unrest as f64 * worth.unrest;
            for rival in state.factions.iter().filter(|rival| rival.seat_id != id && !rival.eliminated) {
                value -= engine.tension_toward_seat(&rival.seat_id, id)? * worth.tension;
                value += military_edge(&view, id, &rival.seat_id) * fighting(&view, seat, rival);
            }
            // Influence for one purpose rarely buys more than one card.
            let scheduled: i64 = seat.scheduled_influence.iter().flatten()
                .filter(|grant| grant.turn > state.turn && grant.activated != Some(true))
                .map(|grant| if grant.purpose.is_some() { grant.amount.min(10) } else { grant.amount })
                .sum();
            let owed: i64 = state.ready_payments.iter().flatten()
                .filter(|due| due.seat_id == id && due.turn > state.turn)
                .map(|due| due.amount)
                .sum();
            // Good Press: a discount on one card.
            let discount: i64 = state.turn_rules.iter().flatten()
                .filter(|rule| rule.kind == TurnRuleKind::GoodPress && rule.actor_seat.as_deref() == Some(id) && rule.end_turn > state.turn)
                .map(|rule| rule.amount.unwrap_or(0).min(10))
                .sum();
            value += (scheduled + discount - owed) as f64 * worth.available_influence;
            if state.exposed_deadlines.iter().flatten().any(|due| due.seat_id == id && due.done != Some(true)) {
                value -= worth.other_card / 2.0;
            }
            if state.league_support_seat.as_deref() == Some(id) {
                value += worth.hand_card;
            }
            held.insert(id.to_owned(), value);
        }
        for card in state.instances.values() {
            let Some(value) = held.get_mut(&card.controller_seat) else { continue };
            if card.zone == ZoneName::Hand {
                *value += worth.hand_card;
            }
            if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda) {
                continue;
            }
            // A hidden agenda keeps rivals guessing.
            if card.zone == ZoneName::Agenda && card.face_down {
                *value += worth.mark;
            }
            // A conflict's printed marks count for nobody. One that stays as our enhancement after a win
            // keeps its printed type, which `assets` leaves out.
            if card.converted_card_type.is_none()
                && engine.content.definition(&card.definition_id).is_some_and(|d| d.primary_type == CardType::Conflict)
            {
                if card.enhanced_faction_seat.as_deref() == Some(card.controller_seat.as_str()) {
                    *value += worth.other_card;
                }
                continue;
            }
            let marks = &card.marks;
            let good: i64 = [marks.conspiracy, marks.destiny, marks.strife, marks.shadow, marks.vorlon].into_iter().flatten().sum();
            *value += good as f64 * worth.mark - marks.doom.unwrap_or(0) as f64 * worth.doom_mark;
            let skips = card.ready_skips.iter().flatten().filter(|skip| skip.turn > state.turn).count();
            *value -= skips as f64 * worth.normal_damage;
        }
        Ok(held)
    }

    /// What our won conflict does that the planned state cannot show: to rival hands and draw piles, and
    /// Subtle Influences' choices, which only a command can ask.
    fn unseen_gain(&mut self, engine: &Engine, id: &str) -> Work<f64> {
        let Some(conflict) = engine.state.conflicts.iter().find(|c| c.id == id && c.won == Some(true)) else {
            return Ok(0.0);
        };
        let rule = self.conflict_rule(&conflict.behavior_id)?;
        let worth = &self.worth;
        let margin = (conflict.support - conflict.opposition) as f64;
        let on_win = |op: &str| list(&rule, "onWin").iter().find(|entry| text(entry, "op") == op);
        let mut found = on_win("filteredDeckSearch").map_or(0.0, |op| number(op, "count"));
        if matches!(text(&rule, "searchOutcome"), "friend" | "raid") {
            found += 1.0;
        }
        let rival = conflict.target_faction_seat.as_deref().filter(|seat| *seat != self.recipient);
        // One point of the target's unrest or tension for each 10: its unrest up, then its tension toward us down.
        let adjusted = match text(&rule, "continuityPolicy") {
            "subtle" if margin >= 20.0 => worth.unrest * self.rival_share() + worth.tension,
            "subtle" if margin >= 10.0 => worth.unrest * self.rival_share(),
            _ => 0.0,
        };
        let hand = rival.map_or(0.0, |seat| self.view.get("opponentHandCounts").map_or(0.0, |hands| number(hands, seat)));
        let lost = if on_win("shuffleHandIntoDeck").is_some() {
            hand
        } else if text(&rule, "inspectionVerdict") == "deep-scan" {
            (margin / 10.0).floor()
        } else if text(&rule, "inspectionReward") == "margin-hand-discard" {
            (margin / 5.0).floor()
        } else {
            0.0
        };
        Ok((found + lost.min(hand) * self.rival_share()) * worth.hand_card + adjusted)
    }

    /// What a rival's loss counts for, against an own gain of the same size.
    fn rival_share(&self) -> f64 {
        let worth = &self.worth;
        worth.rival_influence_loss / worth.reward_influence.max(1.0)
    }

    fn outcome_change(&self, before: &Holdings, after: &Holdings, seat: &str) -> f64 {
        after.get(seat).unwrap_or(&0.0) - before.get(seat).unwrap_or(&0.0)
    }

    /// `outcome_change` with the other seats' losses at `rival_share`. The seat's race partner counts as the seat itself.
    fn outcome_gain(&self, before: &Holdings, after: &Holdings, seat: &str) -> f64 {
        let partner = self.policy.settings.ranking.race_aware.then(|| crate::agent::race::partner_of(self.view, seat)).flatten();
        let (ours, rivals) = after.keys().fold((0.0, 0.0), |(ours, rivals), other| {
            let change = self.outcome_change(before, after, other);
            if other == seat || Some(other.as_str()) == partner { (ours + change, rivals) } else { (ours, rivals + change) }
        });
        ours - self.rival_share() * rivals
    }

    fn conflict_rule(&mut self, behavior_id: &str) -> Work<Value> {
        let behavior = b5_kernel::engine::content::get_behavior(Some(behavior_id));
        let Some(behavior) = self.engine(behavior)? else {
            return Ok(Value::Null);
        };
        match behavior.conflict.as_ref() {
            Some(conflict) => conflict.to_value().map_err(|error| Stop::Failed(error.to_string())),
            None => Ok(Value::Null),
        }
    }

    /// Whether passing from here wins. `None` when an unknown transition leaves it open.
    fn victory_forecast(&mut self, world: &mut World) -> Work<Option<bool>> {
        if !self.budget.remaining() {
            return Ok(None);
        }
        if let Some((outcome, spent)) = self.reads(world)?.forecast {
            // The same steps as the forecast this repeats, so the budget runs out where it would.
            self.check()?;
            for _ in 0..spent {
                if !self.budget.remaining() {
                    return Ok(None);
                }
                self.budget.expansions += 1;
            }
            return Ok(outcome);
        }
        let started = Instant::now();
        let mut future = self.fork(&world.engine, false)?.engine;
        future.state.pending = None;
        future.state.phase = PhaseName::Resolution;
        let (expansions, unsupported) = (self.budget.expansions, self.unsupported.clone());
        let outcome = self.forecast_resolution(&mut future);
        self.phases.forecast_ms += millis(started);
        // A genuine unknown transition cannot certify a win.
        let cut = matches!(outcome, Err(Stop::Deadline));
        let outcome = outcome.ok().flatten();
        if !cut && self.unsupported == unsupported {
            self.reads(world)?.forecast = Some((outcome, self.budget.expansions - expansions));
        }
        Ok(outcome)
    }

    fn forecast_resolution(&mut self, future: &mut Engine) -> Work<Option<bool>> {
        let random = future.state.random_state;
        let count = future.state.random_log.len();
        let moved = |engine: &Engine| {
            engine.state.pending.is_some()
                || engine.state.random_state != random
                || engine.state.random_log.len() != count
        };
        let ready = future.forecast_resolution_start();
        let order = self.engine(ready)?;
        for id in order {
            if !self.budget.remaining() {
                // Out of budget, not a forecast: `victory_forecast` keeps none.
                return Err(Stop::Deadline);
            }
            self.budget.expansions += 1;
            future.state.resolving_conflict_id = Some(id.clone());
            // Native optional and hidden resolution choices are not presumed accepted.
            let offered = future.forecast_offers(&id);
            if self.engine(offered)? {
                return Ok(None);
            }
            let scored = future.score_conflict(&id);
            self.engine(scored)?;
            if moved(future) {
                return Ok(None);
            }
            let resolved = future.forecast_resolved(&id);
            self.engine(resolved)?;
            if future.state.pending.is_some() {
                return Ok(None);
            }
        }
        let threshold = future.check_shadow_war_threshold();
        self.engine(threshold)?;
        if moved(future) {
            return Ok(None);
        }
        known_piles(future)?;
        let winners = future.current_victory_candidates();
        let winners = self.engine(winners)?;
        Ok(Some(winners.iter().any(|w| w.seat_id == self.recipient)))
    }

    fn assets(view: &Value, recipient: &str, worth: &PlanValues) -> f64 {
        list(view, "cards")
            .iter()
            .filter(|c| {
                text(c, "controllerSeat") == recipient
                    && matches!(text(c, "zone"), "support" | "innerCircle" | "agenda")
            })
            .map(|card| {
                // A body is future flexibility, not an earned conflict reward.
                let primary = text(card, "primaryType");
                if primary == "conflict" {
                    return 0.0;
                }
                let abilities: f64 = card
                    .get("abilities")
                    .and_then(Value::as_object)
                    .into_iter()
                    .flatten()
                    .filter_map(|(_, v)| v.as_f64())
                    .sum();
                let base = if matches!(primary, "character" | "fleet") { worth.body } else { worth.other_card };
                base + abilities * worth.ability
                    + if text(card, "zone") == "innerCircle" { worth.inner_circle } else { 0.0 }
                    - number(card, "normalDamage") * worth.normal_damage
                    - number(card, "severeDamage") * worth.severe_damage
                    - if card.get("neutralized") == Some(&Value::Bool(true)) { worth.neutralized } else { 0.0 }
            })
            .sum()
    }

    fn score(&mut self, world: &mut World) -> Work<f64> {
        let (now, assets) = self.standing(world)?;
        let started = Instant::now();
        let worth = self.worth.clone();
        let (before, held) = race_standing(self.view, &self.recipient, &worth, self.policy.settings.ranking.race_aware);
        let delta = |key: &str| number(&now, key) - number(&before, key);
        let reward = match self.reads(world)?.reward {
            Some(reward) => reward,
            None => {
                let reward = self.reward_value(&world.engine)?;
                self.reads(world)?.reward = Some(reward);
                reward
            }
        };
        self.phases.score_ms += millis(started);
        Ok(delta("power") * worth.power
            + delta("influenceRating") * worth.influence_rating
            + delta("availableInfluence") * worth.available_influence
            + assets
            - held
            + reward)
    }

    fn consider(&mut self, candidate: &TurnPlan) {
        let better = self.best.as_ref().is_none_or(|best| {
            candidate.winning && !best.winning
                || candidate.winning == best.winning
                    && (candidate.score > best.score
                        || candidate.score == best.score && candidate.complete && !best.complete)
        });
        if better {
            self.best = Some(candidate.clone());
        }
    }

    fn make_plan(
        &mut self,
        branch: &mut Branch,
        declared: bool,
        complete: bool,
        certified_prefix: bool,
        continuation_boundary: Option<String>,
        secured_win: bool,
    ) -> Work<TurnPlan> {
        self.check()?;
        let mut value = self.score(&mut branch.world)?;
        if let Some(boundary) = &continuation_boundary {
            let ranked = self.ranking(&mut branch.world)?;
            let score = ranked.iter().find(|r| r.id == *boundary).map_or(0.0, |r| r.score);
            value += score.max(0.0) * 0.25;
        }
        let winning = complete
            && (secured_win || self.victory_forecast(&mut branch.world)? == Some(true));
        let mut supporters = Vec::new();
        let recipient = self.recipient.clone();
        let engine = &branch.world.engine;
        for conflict in engine
            .state
            .conflicts
            .iter()
            .filter(|c| c.initiator_seat == recipient)
        {
            for commitment in conflict.commitments.iter().filter(|p| {
                p.role == CommitmentRole::Support && p.seat_id == recipient
            }) {
                let Some(card) = engine.state.instances.get(&commitment.instance_id) else {
                    return failed("a supporter left the game");
                };
                let strength = engine.forecast_support_strength(card, conflict);
                supporters.push(Supporter {
                    card_ref: commitment.instance_id.clone(),
                    conflict_source_ref: conflict.card_instance_id.clone(),
                    strength: self.engine(strength)?,
                });
            }
        }
        let declaration = if declared {
            branch
                .steps
                .iter()
                .find(|s| s.kind == "declare")
                .and_then(|s| s.option_ids.first().cloned())
        } else {
            (self.request.input.decision.get("kind") == Some(&json!("declare")))
                .then(|| "decline".to_owned())
        };
        let sponsorships = engine
            .context
            .sandbox
            .as_ref()
            .map(|s| s.sponsorships.clone())
            .unwrap_or_default();
        self.check()?;
        Ok(TurnPlan {
            turn: self.view.get("turn").and_then(Value::as_i64).unwrap_or(0),
            recipient: self.recipient.clone(),
            manifest_hash: self
                .view
                .pointer("/manifest/manifestHash")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            created_version: self.view.get("version").and_then(Value::as_i64).unwrap_or(0),
            declaration,
            steps: branch.steps.clone(),
            supporters,
            sponsorships,
            score: value,
            winning,
            complete,
            certified_prefix,
            continuation_boundary,
            // `plan_turn` fills it in: a checkpoint is made before every conflict is judged.
            welcome: BTreeSet::new(),
            expansions: self.budget.expansions,
        })
    }

    fn secured_declaration(&mut self, engine: &Engine) -> Work<bool> {
        self.check()?;
        let created: Vec<ConflictState> = engine
            .state
            .conflicts
            .iter()
            .filter(|c| {
                !self.initial_conflicts.contains(&c.id) && c.initiator_seat == self.recipient
            })
            .cloned()
            .collect();
        let mut secured = !created.is_empty();
        for conflict in &created {
            let strength = engine.own_conflict_strength(conflict);
            secured = secured
                && self.engine(strength)?.is_some_and(|s| {
                    number(&s, "support") - number(&s, "opposition") >= number(&s, "requiredMargin")
                });
        }
        self.check()?;
        Ok(secured)
    }

    /// Run after every command: keep the first verified supported prefix.
    fn remember_support(&mut self, branch: &mut Branch) -> Work<()> {
        let declared = branch.declaration.as_deref().is_some_and(|d| d != "decline");
        let state = &branch.world.engine.state;
        if branch.checkpoint.is_some()
            || !declared
            || state.phase != PhaseName::Action
            || state.pending.as_ref().is_some_and(|p| p.kind != "action")
            || !state.resume_stack.is_empty()
            || !self.secured_declaration(&branch.world.engine)?
        {
            return Ok(());
        }
        let mut checkpoint = self.make_plan(branch, true, false, true, None, false)?;
        self.consider(&checkpoint);
        branch.checkpoint = Some(checkpoint.clone());
        if let Some(sandbox) = branch.world.engine.context.sandbox.as_mut() {
            sandbox.participation_only = false;
        }
        branch.world.invalidate();
        self.budget.seeking_support = false;
        // The prefix is saved first: a winning forecast is optional and may not erase it.
        if self.victory_forecast(&mut branch.world)? == Some(true) {
            checkpoint.winning = true;
            checkpoint.complete = true;
            self.consider(&checkpoint);
            branch.checkpoint = Some(checkpoint);
        }
        Ok(())
    }

    /// One schedule: `(complete, secured win, continuation boundary)`.
    fn run_branch(
        &mut self,
        branch: &mut Branch,
        complete: &mut bool,
        secured_win: &mut bool,
        boundary: &mut Option<String>,
    ) -> Work<()> {
        if let Some(declaration) = branch.declaration.clone().filter(|id| id.starts_with(FIRST_CONFLICT)) {
            self.action_menu(&mut branch.world)?;
            if !branch.world.offers(&declaration) {
                return failed("First-action conflict is unavailable in the reconstructed menu.");
            }
            self.execute(branch, &[declaration])?;
            self.settle(branch)?;
        } else if let Some(declaration) = branch.declaration.clone() {
            // This fork has the exact bound public state: reuse its authorized menu.
            let decision = &self.request.input.decision;
            branch.world.invalidate();
            branch.world.engine.state.pending = None;
            let mut resume = Map::new();
            resume.insert("flow".into(), json!("declare"));
            let mut partial = json!({"chooserSeat": self.recipient, "visibility": "chooser"});
            if let Some(fields) = partial.as_object_mut() {
                pick(decision, &["kind", "optional", "prompt", "options", "min", "max"], fields);
                if let Some(prompt) = decision.get("prompt") {
                    fields.insert("publicPrompt".into(), prompt.clone());
                }
            }
            self.check()?;
            let choice = branch.world.engine.choice(partial, resume);
            let choice = self.engine(choice)?;
            branch.world.engine.prompt(choice);
            if !branch.world.offers(&declaration) {
                return failed("Declaration is unavailable in the reconstructed menu.");
            }
            self.execute(branch, &[declaration])?;
            self.settle(branch)?;
        }
        let mine = |world: &World, recipient: &str| {
            world.engine.state.phase == PhaseName::Action
                && world.pending().is_some_and(|p| p.chooser_seat == recipient)
        };
        for _ in 0..self.policy.settings.search.rounds {
            if !self.budget.remaining() {
                break;
            }
            self.action_menu(&mut branch.world)?;
            self.remember_support(branch)?;
            if !mine(&branch.world, &self.recipient) {
                break;
            }
            // Take a winning outcome before spending readiness on anything else.
            if branch.world.offers("pass") && self.victory_forecast(&mut branch.world)? == Some(true) {
                let before = (self.board(&mut branch.world)?, self.rules(&mut branch.world)?);
                self.execute(branch, &["pass".to_owned()])?;
                self.settle(branch)?;
                *complete = branch.world.pending().is_none_or(|p| p.kind == "action");
                *secured_win = *complete
                    && self.board(&mut branch.world)? == before.0
                    && self.rules(&mut branch.world)? == before.1;
                break;
            }
            let ranking = self.ranking(&mut branch.world)?;
            let mut offers: Vec<Scored> = Vec::new();
            for offer in ranking.iter().filter(|o| o.score > 0.0 && o.coverage != Some("unmodeled")) {
                let welcome = match denied_conflict(offer) {
                    Some(conflict) => self.welcomes(&branch.world.engine, conflict)?,
                    None => false,
                };
                if !welcome {
                    offers.push(offer.clone());
                }
            }
            let mut ranked = Vec::new();
            for offer in &offers {
                if self.supported(&branch.world, &offer.id)? {
                    ranked.push(offer);
                }
            }
            let support_first = branch.support_first;
            let weight = |id: &str| {
                if support_first && id.starts_with("support:") {
                    150.0
                } else if !support_first && id.starts_with("sponsor:") {
                    100.0
                } else {
                    0.0
                }
            };
            // TypeScript's comparator sum is not associative, so near-ties follow V8's comparisons.
            if !js::sort_by_js_comparator(&mut ranked, |a, b| b.score + weight(&b.id) - a.score - weight(&a.id)) {
                return self.engine(Err(EngineError::Invariant("turn search: the ranked-offer sort")));
            }
            // Take offered participation before an unrelated draw ends a support-first schedule.
            let declared = branch.declaration.as_deref().is_some_and(|d| d != "decline");
            let immediate = if support_first
                && declared
                && !self.secured_declaration(&branch.world.engine)?
            {
                ranked
                    .iter()
                    .find(|o| {
                        o.id.starts_with("support:")
                            && branch.world.engine.state.conflicts.iter().any(|c| {
                                c.initiator_seat == self.recipient
                                    && !self.initial_conflicts.contains(&c.id)
                                    && o.id.ends_with(&format!(":{}", c.id))
                            })
                    })
                    .map(|o| o.id.clone())
            } else {
                None
            };
            let mut unsupported = None;
            if immediate.is_none() {
                for offer in &offers {
                    if !self.supported(&branch.world, &offer.id)? {
                        unsupported = Some(offer);
                        break;
                    }
                }
            }
            if let Some(offer) = unsupported
                && offer.score > ranked.first().map_or(0.0, |o| o.score)
            {
                // A conditional endpoint: execute it live, observe, then replan.
                *boundary = Some(offer.id.clone());
                let id = offer.id.clone();
                self.record(branch, &[id])?;
                break;
            }
            let commitment = match immediate {
                Some(_) => None,
                None => self.commitment(&mut branch.world, ranked.first().map_or(0.0, |o| o.score))?,
            };
            let id = immediate
                .or(commitment)
                .or_else(|| ranked.first().map(|o| o.id.clone()))
                .unwrap_or_else(|| "pass".to_owned());
            if !branch.world.offers(&id) {
                break;
            }
            let passed = id == "pass";
            self.execute(branch, &[id])?;
            if passed {
                self.settle(branch)?;
                *complete = branch.world.pending().is_none_or(|p| p.kind == "action");
                break;
            }
            self.settle(branch)?;
        }
        Ok(())
    }
}

/// The search at the decision's own state, and that state's engine. `Err` is the diagnostic status.
fn begin<'a>(
    request: &'a PlanRequest<'a>,
    policy: &'a HeuristicAgent,
    started: Instant,
    limit: u32,
    deadline: f64,
) -> Result<(Search<'a>, Engine), &'static str> {
    let view = &request.input.observation;
    let decision = &request.input.decision;
    let start = request.start.ok_or("missing-planning-state")?;
    let recipient = text(view, "recipient").to_owned();
    let expected = json!({
        "recipient": recipient, "version": view.get("version"),
        "decisionId": decision.get("decisionId"),
        "manifestHash": view.pointer("/manifest/manifestHash"),
    });
    let reconstructing = Instant::now();
    if !bound_to(start, &expected) {
        return Err(if request.elapsed(started) >= deadline { "deadline" } else { "reconstruction-failed" });
    }
    let mut initial = Engine::new(start.state.clone(), policy.content());
    if initial.planning_start(view, &recipient).is_err() {
        return Err("reconstruction-failed");
    }
    let reconstruct_ms = millis(reconstructing);
    let search = Search {
        request,
        policy,
        worth: policy.settings.plan.clone(),
        view,
        recipient,
        initial_conflicts: initial.state.conflicts.iter().map(|c| c.id.clone()).collect(),
        initial_version: initial.state.version,
        bound_board: Digest::default(),
        bound_rules: Digest::default(),
        budget: Budget {
            started,
            expansions: 0,
            limit,
            step_limit: limit,
            deadline,
            branch_deadline: deadline,
            seeking_support: false,
            untimed: request.untimed,
        },
        best: None,
        unsupported: BTreeMap::new(),
        phases: Phases {
            reconstruct_ms,
            ..Phases::default()
        },
        known: Vec::new(),
        offers: None,
        check_offers: std::env::var_os("B5_CHECK_OFFERS").is_some(),
        welcome: BTreeMap::new(),
        targets: HashMap::new(),
    };
    Ok((search, initial))
}

/// Tries each option the ranking cannot score, and says what the best way to play it gains over passing.
/// Only effects the visible state decides: one that reads a hidden pile or draws randomness gains `None`,
/// as does one the deadline cut off, which `Err` marks so that it is tried again.
pub(crate) fn try_offers(request: &PlanRequest<'_>, policy: &HeuristicAgent, offers: &[String], deadline_at: Option<Instant>) -> Vec<(String, Option<Trial>)> {
    let started = Instant::now();
    let deadline = deadline_at.map_or(f64::INFINITY, |at| at.saturating_duration_since(started).as_secs_f64() * 1000.0);
    let mut seen = Vec::new();
    let Ok((mut search, initial)) = begin(request, policy, started, u32::MAX, deadline) else {
        return seen;
    };
    search.worth.ability = 0.0;
    search.worth.neutralized = search.worth.setback;
    let Ok(world) = search.fork(&initial, false) else {
        return seen;
    };
    let Ok(before) = search.trial_value(&world.engine, &world.engine) else {
        return seen;
    };
    for id in offers {
        let mut answers = TRIAL_ANSWERS;
        let trial = match search.supported(&world, id) {
            Ok(true) => search.try_answers(&world.engine, &world.engine, &before, vec![id.clone()], false, &mut answers),
            Ok(false) => Ok(None),
            Err(stop) => Err(stop),
        };
        match trial {
            Ok(trial) => seen.push((id.clone(), trial)),
            Err(Stop::Failed(_)) => seen.push((id.clone(), None)),
            Err(Stop::Deadline) => break,
        }
    }
    seen
}

/// No private hands or deck order enter this search. Effects and costs run in the native rules.
// ts: planTurn
pub fn plan_turn(
    request: &PlanRequest<'_>,
    policy: &HeuristicAgent,
    failures: &mut Vec<String>,
    initial_ranking: Option<&[Scored]>,
    diagnostics: &mut Diagnostics,
    deadline_at: Option<Instant>,
) -> Option<TurnPlan> {
    let started = Instant::now();
    let mut stop = |status| {
        diagnostics.status = status;
        diagnostics.elapsed_ms = millis(started);
        None
    };
    let view = &request.input.observation;
    let decision = &request.input.decision;
    let Some(start) = request.start else {
        return stop("missing-planning-state");
    };
    let kind = text(decision, "kind");
    if !matches!(kind, "declare" | "action") {
        return stop("unsupported-decision");
    }
    if request.max_steps < 1.0 || request.deadline_ms <= 0.0 {
        return stop("no-budget");
    }
    // Unknown references can be mandatory rule dependencies.
    if start.unknown_references {
        return stop("unknown-references");
    }
    let limit = (0..=256_u32)
        .rev()
        .find(|steps| f64::from(*steps) <= request.max_steps)
        .unwrap_or(0);
    let until_return = deadline_at.map_or(f64::INFINITY, |at| {
        at.saturating_duration_since(started).as_secs_f64() * 1000.0
    });
    let deadline = policy.settings.search.search_ms(request.deadline_ms)
        .min(until_return)
        .max(0.0);
    let (mut search, initial) = match begin(request, policy, started, limit, deadline) {
        Ok(begun) => begun,
        Err(status) => return stop(status),
    };
    search.bound_board = digest(board_key(view, start.generations.clone()));
    search.bound_rules = digest(rule_key(&start.rules));
    if request.elapsed(started) >= deadline {
        return stop("deadline");
    }
    diagnostics.status = "searching";

    let initial_ranks = match initial_ranking {
        Some(ranks) => ranks.to_vec(),
        None => policy.rank(request.input).unwrap_or_default(),
    };
    let eligible = |o: &Scored| {
        let factor = |key: &str| o.factors.as_ref().and_then(|f| f.get(key)).and_then(Value::as_f64);
        o.id != "decline"
            && (o.score > 0.0
                || o.factors.as_ref().is_some_and(|f| f.get("declarationValue").is_some())
                    && factor("earlyIncomeConservation").unwrap_or(0.0) >= 0.0
                    && factor("outmatched").unwrap_or(0.0) >= 0.0)
            && o.coverage != Some("unmodeled")
            && o.id.starts_with("declare")
    };
    let mut seen = HashSet::new();
    let mut shortlist = Vec::new();
    for option in initial_ranks
        .iter()
        .filter(|o| o.id == "decline" || o.id.starts_with("declare"))
    {
        if !(eligible(option) || option.id == "decline") {
            continue;
        }
        // Identical held copies do not need the same schedule simulated twice.
        let card = option.id.strip_prefix("declare:").and_then(|id| {
            start.cards.iter().find(|c| text(c, "id") == id)
        });
        let key = match card.and_then(Value::as_object) {
            Some(card) => {
                let mut card = card.clone();
                card.remove("id");
                canonical_string(&json!({"card": card, "score": option.score}))
            }
            None => option.id.clone(),
        };
        if seen.contains(&key) || shortlist.len() >= policy.settings.search.declarations && option.id != "decline" {
            continue;
        }
        seen.insert(key);
        if option.id != "decline" {
            shortlist.push(option.id.clone());
        }
    }
    let declarations: Vec<Option<String>> = if kind == "declare" {
        shortlist
            .into_iter()
            .chain(["decline".to_owned()])
            .map(Some)
            .collect()
    } else {
        // A conflict played as the first action (Defuse the Situation, Taking Credit) is a declaration too.
        list(decision, "options")
            .iter()
            .map(|o| text(o, "id"))
            .filter(|id| id.starts_with(FIRST_CONFLICT))
            .take(policy.settings.search.declarations)
            .map(|id| Some(id.to_owned()))
            .chain([None])
            .collect()
    };

    // Useful declarations first; the rest of the budget goes to alternate allocations.
    for support_first in [true, false] {
        for (index, declaration) in declarations.iter().enumerate() {
            search.budget.step_limit = limit;
            search.budget.branch_deadline = deadline;
            search.budget.seeking_support = false;
            if !search.budget.remaining() {
                break;
            }
            let jobs = u32::try_from(declarations.len() - index).unwrap_or(u32::MAX);
            let free = limit.saturating_sub(search.budget.expansions);
            search.budget.step_limit = search.budget.expansions + free.checked_div(jobs).unwrap_or(0).max(1);
            let elapsed = search.budget.elapsed();
            let available = (deadline - elapsed).max(0.0);
            // A first-pass candidate gets a useful minimum quantum.
            let share = available / f64::from(jobs);
            let floor = if support_first { (deadline * 0.4).min(220.0) } else { 0.0 };
            search.budget.branch_deadline = elapsed + available.min(share.max(floor));
            let declared = declaration.as_deref().is_some_and(|d| d != "decline");
            // A first-action conflict needs the whole action menu.
            let support_only = support_first && declared && kind == "declare";
            search.budget.seeking_support = support_only;
            let expansions = search.budget.expansions;
            let mode = if support_first { "support-first" } else { "development-first" };
            let mut attempt = Attempt {
                declaration: declaration.clone(),
                mode,
                status: "searching",
                ..Attempt::default()
            };
            let world = match search
                .fork(&initial, support_only)
                .and_then(|world| search.copy_offers(world, support_only))
            {
                Ok(world) => world,
                Err(error) => {
                    attempt.status = search.budget.exhausted();
                    attempt.error = Some(format!("{error:?}"));
                    diagnostics.attempts.push(attempt);
                    continue;
                }
            };
            let mut branch = Branch {
                world,
                steps: Vec::new(),
                declaration: declaration.clone(),
                checkpoint: None,
                support_first,
            };
            let (mut complete, mut secured_win, mut boundary) = (false, false, None);
            let mut valid = true;
            let mut ran =
                search.run_branch(&mut branch, &mut complete, &mut secured_win, &mut boundary);
            // Do not spend a conflict whose schedule never reaches its reward.
            if ran.is_ok() && declared {
                match search.secured_declaration(&branch.world.engine) {
                    Ok(secured) => valid = secured,
                    Err(error) => ran = Err(error),
                }
            }
            if let Err(error) = ran {
                let message = match error {
                    Stop::Deadline => "Planning deadline reached.".to_owned(),
                    Stop::Failed(message) => message,
                };
                failures.push(format!(
                    "{}/{mode}: {message}",
                    declaration.as_deref().unwrap_or("action")
                ));
                attempt.error = Some(message);
                valid = false;
            }
            attempt.status = if !search.budget.remaining() {
                search.budget.exhausted()
            } else if !valid {
                "unsupported-or-unreachable"
            } else if !complete && boundary.is_none() {
                "incomplete"
            } else {
                "evaluated"
            };
            let unfinished = !valid || !complete && boundary.is_none();
            if unfinished && let Some(checkpoint) = &branch.checkpoint {
                attempt.certified_prefix = true;
                attempt.score = Some(checkpoint.score);
            }
            attempt.expansions = search.budget.expansions - expansions;
            if !unfinished && search.budget.remaining() {
                match search.make_plan(&mut branch, declared, complete, false, boundary, secured_win)
                {
                    Ok(candidate) => {
                        attempt.score = Some(candidate.score);
                        search.consider(&candidate);
                    }
                    Err(error) => {
                        attempt.status = search.budget.exhausted();
                        attempt.error = Some(format!("{error:?}"));
                    }
                }
            }
            diagnostics.attempts.push(attempt);
        }
    }
    search.budget.step_limit = limit;
    search.budget.branch_deadline = deadline;
    search.budget.seeking_support = false;
    diagnostics.expansions = search.budget.expansions;
    diagnostics.elapsed_ms = millis(started);
    diagnostics.status = if !search.budget.remaining() {
        search.budget.exhausted()
    } else if search.best.is_some() {
        "evaluated"
    } else {
        "no-verified-plan"
    };
    diagnostics.unsupported = search.unsupported;
    diagnostics.phases = search.phases;
    search.best.map(|mut best| {
        best.expansions = search.budget.expansions;
        best.welcome = search.welcome.iter().filter(|(_, welcome)| **welcome).map(|(id, _)| id.clone()).collect();
        best
    })
}

#[cfg(test)]
mod key_tests {
    use super::*;

    #[test]
    fn only_plain_conflicts_are_decided_by_strength() {
        assert!(strength_decides("conflict.aggressive-action"));
        // Racial Diplomacy doubles at its resolution; ranked sides; a rule of its own.
        for other in ["conflict.test-their-mettle", "conflict.prey-on-the-weak", "conflict.euphrates-treaty", "unknown"] {
            assert!(!strength_decides(other), "{other}");
        }
    }

    // The JSON-building keys these replace, kept to prove the strings are the same.
fn board_key_json(view: &Value, mut generations: Vec<(String, f64)>) -> String {
    let conflicts = list(view, "conflicts");
    let key = |id: &str| -> String {
        match conflicts.iter().find(|c| text(c, "id") == id) {
            Some(c) => c.get("cardViewRef").and_then(Value::as_str).map_or_else(
                || format!("{}/{}/{id}", text(c, "initiatorSeat"), text(c, "type")),
                str::to_owned,
            ),
            None => id.to_owned(),
        }
    };
    let mut cards: Vec<&Value> = list(view, "cards")
        .iter()
        .chain(list(view, "hand"))
        .collect();
    cards.sort_by(|a, b| compare(text(a, "viewRef"), text(b, "viewRef")));
    let mut keyed: Vec<Value> = conflicts
        .iter()
        .map(|conflict| {
            let mut copy = conflict.as_object().cloned().unwrap_or_default();
            copy.insert("id".into(), json!(key(text(conflict, "id"))));
            match conflict.get("targetConflictId").and_then(Value::as_str) {
                Some(target) if !target.is_empty() => {
                    copy.insert("targetConflictId".into(), json!(key(target)));
                }
                _ => {
                    copy.remove("targetConflictId");
                }
            }
            Value::Object(copy)
        })
        .collect();
    keyed.sort_by(|a, b| compare(text(a, "id"), text(b, "id")));
    generations.sort_by(|a, b| compare(&a.0, &b.0));
    let mut out = Map::new();
    pick(view, &["turn", "phase", "recipient"], &mut out);
    if let Some(hash) = view.pointer("/manifest/manifestHash") {
        out.insert("manifest".into(), hash.clone());
    }
    pick(
        view,
        &[
            "factions",
            "globals",
            "tensions",
            "states",
            "deckCounts",
            "opponentHandCounts",
            "discardCounts",
            "politicalEffects",
            "diplomaticRules",
        ],
        &mut out,
    );
    out.insert("cards".into(), json!(cards));
    out.insert("conflicts".into(), Value::Array(keyed));
    out.insert("generations".into(), json!(generations));
    canonical_string(&Value::Object(out))
}

fn rule_key_json(packet: &Value) -> String {
    let without = |value: &Value, keys: &[&str]| -> Value {
        Value::Object(
            value
                .as_object()
                .into_iter()
                .flatten()
                .filter(|(key, _)| !keys.contains(&key.as_str()))
                .map(|(key, entry)| (key.clone(), entry.clone()))
                .collect(),
        )
    };
    let world = without(packet.get("world").unwrap_or(&Value::Null), &BOOKKEEPING);
    let factions: Vec<Value> = list(packet, "factions")
        .iter()
        .map(|faction| without(faction, &["lastPassSequence", "lastSubstantiveSequence"]))
        .collect();
    canonical_string(&json!({"world": world, "factions": factions}))
}

    #[test]
    fn keys_written_directly_equal_the_json_built_ones() {
        let view = json!({
            "turn": 3, "phase": "action", "recipient": "b", "manifest": {"manifestHash": "m1", "other": 1},
            "globals": {"z": 1, "a": [2, {"y": null, "b": "t\"x"}]}, "tensions": {"a-b": 2}, "states": null,
            "deckCounts": {"a": 30}, "opponentHandCounts": {"a": 5}, "factions": [{"seatId": "a", "power": 4.5}],
            "politicalEffects": [], "extra": "not keyed",
            "cards": [{"viewRef": "c2", "definitionId": "x", "zone": "table"}, {"viewRef": "c10", "hidden": true}],
            "hand": [{"viewRef": "c1", "definitionId": "y"}],
            "conflicts": [
                {"id": "k2", "initiatorSeat": "a", "type": "military", "targetConflictId": "k1"},
                {"id": "k1", "cardViewRef": "c2", "targetConflictId": ""},
            ],
        });
        let generations = vec![("c2".to_owned(), 2.0), ("c1".to_owned(), 1.0), ("c10".to_owned(), 0.0)];
        assert_eq!(board_key(&view, generations.clone()), board_key_json(&view, generations));
        let bare = json!({"recipient": "a"});
        assert_eq!(board_key(&bare, Vec::new()), board_key_json(&bare, Vec::new()));
        let packet = json!({
            "world": {"turn": 3, "actionOrdinal": 9, "changeLog": [1], "b": {"z": 1, "a": 2}, "a": "é"},
            "factions": [{"seatId": "a", "lastPassSequence": 4, "lastSubstantiveSequence": 2, "power": 3}, "odd"],
        });
        assert_eq!(rule_key(&packet), rule_key_json(&packet));
        assert_eq!(rule_key(&json!({})), rule_key_json(&json!({})));
    }
}
