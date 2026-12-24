//! The computer seat that keeps a turn plan (ts: turn-planning-agent.ts and senate-sponsorship.ts).
//! The versioned player versions stay in TypeScript; this is `0.69.1`.

use b5_kernel::engine::{Engine, error::EngineError};
use crate::planner::{
    Diagnostics, Digest, PlanRequest, Trial, TurnPlan, board_key, bound_to, digest, plan_turn, rule_key, try_offers,
};
use crate::agent::{
    AgentError, AgentInput, DecisionAgent, LegalPassAgent, decision_command,
    heuristic::{HeuristicAgent, Scored},
};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet, VecDeque};
use std::time::{Duration, Instant};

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

/// An answer and the route that produced it (`lastDecision.path`).
pub struct Decided {
    pub command: Value,
    pub path: &'static str,
}

enum Halt {
    Deadline,
    Agent(AgentError),
}

impl From<AgentError> for Halt {
    fn from(error: AgentError) -> Self {
        Self::Agent(error)
    }
}

/// How often a card no rule scores was tried this match, so that every card gets its turn, and how
/// many boards it still sits out. A card that never gained in many trials mostly fails again.
#[derive(Default)]
struct Tried {
    times: u32,
    gained: bool,
    rest: u32,
}

impl Tried {
    fn record(&mut self, gained: bool) {
        self.times += 1;
        self.gained |= gained;
        self.rest = match self.times {
            _ if self.gained => 0,
            0..=8 => 0,
            9 => 1,
            10 => 3,
            _ => 7,
        };
    }

    /// Whether the card sits this board out.
    fn rests(&mut self) -> bool {
        let rests = self.rest > 0;
        self.rest = self.rest.saturating_sub(1);
        rests
    }
}

struct SenatePayment {
    seat: String,
    turn: i64,
    card: String,
    sponsor: String,
}

struct SenateRoute {
    action: String,
    card: String,
    sponsor: String,
}

/// A revisable visible-resource turn plan, with a cheap priority check at every decision.
pub struct TurnPlanningAgent {
    fallback: HeuristicAgent,
    plan: Option<TurnPlan>,
    senate_payment: Option<SenatePayment>,
    /// What each unscored option gained when tried, on the board that `trial_board` keys.
    trials: HashMap<String, Option<Trial>>,
    trial_board: (Digest, Digest),
    tried: HashMap<String, Tried>,
    /// The tried option's own choices still to come.
    answers: VecDeque<(String, Vec<String>)>,
    last_version: i64,
    pub revisions: u32,
    pub priority_checks: u32,
    pub failures: Vec<String>,
    pub diagnostics: Option<Diagnostics>,
}

/// `None` is an untimed decision.
fn before(deadline: Option<Instant>) -> Result<(), Halt> {
    if deadline.is_some_and(|deadline| Instant::now() >= deadline) {
        return Err(Halt::Deadline);
    }
    Ok(())
}

impl TurnPlanningAgent {
    /// This seat's standing with each rival, for a host to save.
    pub fn relations(&self) -> &crate::agent::relations::Relations {
        &self.fallback.relations
    }

    /// Puts back the standings a host saved.
    pub fn restore_relations(&mut self, relations: crate::agent::relations::Relations) {
        self.fallback.relations = relations;
    }

    pub fn new(fallback: HeuristicAgent) -> Self {
        Self {
            fallback,
            plan: None,
            senate_payment: None,
            trials: HashMap::new(),
            trial_board: Default::default(),
            tried: HashMap::new(),
            answers: VecDeque::new(),
            last_version: -1,
            revisions: 0,
            priority_checks: 0,
            failures: Vec::new(),
            diagnostics: None,
        }
    }

    pub fn plan(&self) -> Option<&TurnPlan> {
        self.plan.as_ref()
    }

    /// The step's options under this decision's conflict IDs, when all are offered.
    fn resolve(&self, input: &AgentInput) -> Option<Vec<String>> {
        let step = self.plan.as_ref()?.steps.first()?;
        let options = list(&input.decision, "options");
        let offered = |id: &str| options.iter().any(|o| text(o, "id") == id);
        let conflicts = list(&input.observation, "conflicts");
        let ids: Vec<String> = step
            .option_ids
            .iter()
            .map(|id| {
                if offered(id) {
                    return id.clone();
                }
                for old in &step.conflicts {
                    let actual = conflicts.iter().find(|c| match &old.source_ref {
                        Some(source) => c.get("cardViewRef").and_then(Value::as_str) == Some(source),
                        None => {
                            text(c, "id") == old.id
                                && text(c, "initiatorSeat") == old.initiator
                                && text(c, "type") == old.r#type
                        }
                    });
                    let Some(actual) = actual else { continue };
                    if *id == old.id {
                        return text(actual, "id").to_owned();
                    }
                    if id.ends_with(&format!(":{}", old.id))
                        && let Some(head) = id.strip_suffix(&old.id)
                    {
                        return format!("{head}{}", text(actual, "id"));
                    }
                }
                id.clone()
            })
            .collect();
        ids.iter().all(|id| offered(id)).then_some(ids)
    }

    /// Tries the options the ranking cannot score, a few per decision, and returns the best that gains.
    fn best_trial(&mut self, request: &PlanRequest<'_>, ranked: &[Scored], board: (Digest, Digest), until: Option<Instant>) -> Option<Trial> {
        if board != self.trial_board {
            self.trials.clear();
            self.trial_board = board;
        }
        let mut offers: Vec<String> = ranked
            .iter()
            .filter(|offer| offer.coverage == Some("unmodeled") && !self.trials.contains_key(&offer.id))
            .filter(|offer| ["play:", "activate:", "sponsor:"].iter().any(|head| offer.id.starts_with(head)))
            // An agenda changes how we win, which the board's value does not show.
            .filter(|offer| {
                let reference = offer.id.split(':').nth(1).unwrap_or_default();
                !list(&request.input.observation, "hand").iter().any(|card| text(card, "viewRef") == reference && text(card, "primaryType") == "agenda")
            })
            .map(|offer| offer.id.clone())
            .collect();
        offers.retain(|id| {
            let rests = self.tried.get_mut(id).is_some_and(Tried::rests);
            if rests {
                self.trials.insert(id.clone(), None);
            }
            !rests
        });
        offers.sort_by_key(|id| self.tried.get(id).map_or(0, |tried| tried.times));
        offers.truncate(self.fallback.settings.search.tries);
        if !offers.is_empty() {
            for (id, trial) in try_offers(request, &self.fallback, &offers, until) {
                self.tried.entry(id.clone()).or_default().record(trial.as_ref().is_some_and(|trial| trial.gain > 0.0));
                self.trials.insert(id, trial);
            }
        }
        // By gain, then by option: a map's own order would make a match unrepeatable.
        self.trials
            .iter()
            .filter_map(|(id, trial)| Some((id, trial.as_ref().filter(|trial| trial.gain > 0.0)?)))
            .max_by(|a, b| a.1.gain.total_cmp(&b.1.gain).then_with(|| b.0.cmp(a.0)))
            .map(|(_, trial)| trial.clone())
    }

    fn answer(view: &Value, id: &str, path: &'static str) -> Decided {
        Decided {
            command: decision_command(view, &[id.to_owned()]),
            path,
        }
    }

    fn heuristic(
        &self,
        input: &AgentInput,
        ranked: &[Scored],
        until: Option<Instant>,
        path: &'static str,
    ) -> Result<Decided, Halt> {
        before(until)?;
        let command = self.fallback.choose_with(input, ranked)?;
        before(until)?;
        Ok(Decided { command, path })
    }

    pub fn decide(&mut self, request: &PlanRequest<'_>) -> Result<Decided, AgentError> {
        let started = Instant::now();
        self.fallback.observe(&request.input.observation);
        let budget = request.deadline_ms.max(0.0);
        let ms = |value: f64| Duration::from_secs_f64(value.clamp(0.0, 86_400_000.0) / 1000.0);
        let return_deadline = started + ms(budget - (budget * 0.1).min(50.0));
        let search_deadline = return_deadline.min(started + ms(self.fallback.settings.search.search_ms(budget)));
        let timed = (!request.untimed).then_some(());
        match self.plan_decision(
            request,
            timed.map(|()| return_deadline),
            timed.map(|()| search_deadline),
        ) {
            Ok(decided) => Ok(decided),
            Err(Halt::Agent(error)) => Err(error),
            Err(Halt::Deadline) => {
                self.plan = None;
                self.failures = vec!["PlanningDeadlineExceeded: Planning deadline reached.".to_owned()];
                self.diagnostics = Some(Diagnostics {
                    status: "decision-deadline",
                    elapsed_ms: started.elapsed().as_secs_f64() * 1000.0,
                    ..Diagnostics::default()
                });
                Ok(Decided {
                    command: LegalPassAgent.decide(request.input)?,
                    path: "deadline-fallback",
                })
            }
        }
    }

    // ts: TurnPlanningAgent.decide
    fn plan_decision(
        &mut self,
        request: &PlanRequest<'_>,
        return_deadline: Option<Instant>,
        search_deadline: Option<Instant>,
    ) -> Result<Decided, Halt> {
        let input = request.input;
        let view = &input.observation;
        let decision = &input.decision;
        let present = !decision.is_null();
        let kind = text(decision, "kind");
        let recipient = text(view, "recipient");
        let mine = present && text(decision, "chooserSeat") == recipient;
        let options = list(decision, "options");
        let cards = list(view, "cards");
        let faction = list(view, "factions")
            .iter()
            .find(|seat| text(seat, "seatId") == recipient);
        let ambassador_ref = faction.map_or("", |f| text(f, "ambassadorViewRef"));
        let definition_of = |reference: &str| {
            cards
                .iter()
                .find(|c| text(c, "viewRef") == reference)
                .map_or("", |c| text(c, "definitionId"))
        };
        let source_definition = decision
            .pointer("/sourceCard/definitionId")
            .and_then(Value::as_str)
            .unwrap_or_default();

        // Ranking validates the authorized decision and catches newly urgent opportunities.
        if mine
            && kind == "list"
            && source_definition == "owner:47"
            && options.iter().any(|o| text(o, "id") == "gain")
        {
            self.plan = None;
            return Ok(Self::answer(view, "gain", "conflict-reward"));
        }
        before(return_deadline)?;
        let ranking = Instant::now();
        let ranked = self.fallback.rank(input)?;
        let ranking_ms = ranking.elapsed().as_secs_f64() * 1000.0;
        before(return_deadline)?;
        self.priority_checks += 1;
        let version = view.get("version").and_then(Value::as_i64).unwrap_or(0);
        let turn = view.get("turn").and_then(Value::as_i64).unwrap_or(0);
        let manifest = view
            .pointer("/manifest/manifestHash")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if version <= self.last_version
            || self.plan.as_ref().is_some_and(|p| {
                p.turn != turn || p.recipient != recipient || p.manifest_hash != manifest
            })
        {
            self.plan = None;
        }
        self.last_version = version;
        if kind == "action" {
            self.answers.clear();
        }
        if mine && let Some((asked, ids)) = self.answers.pop_front() {
            if asked == kind && ids.iter().all(|id| options.iter().any(|o| text(o, "id") == id)) {
                return Ok(Decided { command: decision_command(view, &ids), path: "tried" });
            }
            // The live choice differs from the one tried: rank it instead.
            self.answers.clear();
        }
        if !present {
            return self.heuristic(input, &ranked, return_deadline, "fallback");
        }
        if kind == "action"
            && list(view, "legalActions")
                .iter()
                .any(|a| text(a, "id").starts_with("anytime-free:sponsor:"))
        {
            let free = self.heuristic(input, &ranked, return_deadline, "free-entry")?;
            if text(&free.command, "kind") != "submitChoice" {
                self.plan = None;
                return Ok(free);
            }
        }
        let neroon = mine
            && matches!(
                definition_of(ambassador_ref),
                "owner:982" | "owner:67" | "owner:1344"
            );
        let quartermaster = list(view, "hand")
            .iter()
            .find(|card| text(card, "definitionId") == "owner:1181")
            .map(|card| text(card, "viewRef"));
        if neroon
            && matches!(kind, "target" | "attach-enhancement")
            && (source_definition == "owner:1181"
                || quartermaster.is_some() && quartermaster == decision.get("sourceRef").and_then(Value::as_str))
            && let Some(deeron) = options
                .iter()
                .find(|o| definition_of(text(o, "id")) == "owner:332")
        {
            return Ok(Self::answer(view, text(deeron, "id"), "quartermaster-host"));
        }
        let start = request.start.filter(|start| {
            let bound = &start.binding;
            text(bound, "recipient") == recipient
                && bound.get("version") == view.get("version")
                && bound.get("decisionId") == decision.get("decisionId")
                && text(bound, "manifestHash") == manifest
        });
        before(return_deadline)?;
        let key = start.map(|start| digest(board_key(view, start.generations.clone())));
        let rules = start.map(|start| digest(rule_key(&start.rules)));
        before(return_deadline)?;
        let mut ids = self.resolve(input);
        let race_aware = self.fallback.settings.ranking.race_aware;
        let urgent = ranked.iter().find(|option| {
            if option.score <= 0.0 {
                return false;
            }
            if option.id.starts_with("oppose:") {
                let conflict = list(view, "conflicts")
                    .iter()
                    .find(|c| option.id.ends_with(&format!(":{}", text(c, "id"))));
                if let Some(c) = conflict
                    && let Some(strength) = c.get("currentStrength").filter(|s| !s.is_null())
                    && let Some(rival) = list(view, "factions")
                        .iter()
                        .find(|f| text(f, "seatId") == text(c, "initiatorSeat"))
                    && text(rival, "seatId") != recipient
                    && !(race_aware && Some(text(rival, "seatId")) == crate::agent::race::partner(view))
                    && race_aware.then(|| crate::agent::race::power(view, text(rival, "seatId"))).flatten().unwrap_or_else(|| number(rival, "power"))
                        >= view
                            .pointer("/manifest/victoryPower")
                            .and_then(Value::as_f64)
                            .unwrap_or(f64::INFINITY)
                            - 1.0
                    && number(strength, "support") - number(strength, "opposition")
                        >= number(strength, "requiredMargin")
                {
                    return true;
                }
            }
            ["play:", "activate:", "attack:"]
                .iter()
                .any(|head| option.id.starts_with(head))
                && option.score >= 180.0
        });
        let planned = ids.as_ref().and_then(|ids| ids.first());
        let planned_score = planned
            .and_then(|id| ranked.iter().find(|r| r.id == *id))
            .map_or(f64::NEG_INFINITY, |r| r.score);
        // Reconsider decisive denial or victory rather than follow a stale schedule.
        if kind == "action"
            && let Some(urgent) = urgent
            && Some(&urgent.id) != planned
            && (urgent.id.starts_with("oppose:")
                || urgent.score >= (planned_score + 35.0).max(180.0))
        {
            self.plan = None;
            return Ok(Self::answer(view, &urgent.id, "priority"));
        }
        if mine {
            if kind == "sponsor-pick"
                && let Some(payment) = &self.senate_payment
                && payment.seat == recipient
                && payment.turn == turn
                && Some(payment.card.as_str()) == decision.get("sourceRef").and_then(Value::as_str)
                && options.iter().any(|o| text(o, "id") == payment.sponsor)
            {
                let sponsor = payment.sponsor.clone();
                self.senate_payment = None;
                return Ok(Self::answer(view, &sponsor, "senate-sponsor"));
            }
            if kind == "action" {
                self.senate_payment = None;
                let participants: HashSet<&str> = ranked
                    .iter()
                    .filter(|r| {
                        r.score > 0.0
                            && (r.id.starts_with("support:") || r.id.starts_with("oppose:"))
                    })
                    .filter_map(|r| r.id.split(':').nth(1))
                    .collect();
                before(return_deadline)?;
                let route = self.senate_sponsorship(request, &participants, return_deadline)?;
                before(return_deadline)?;
                if let Some(route) = route {
                    self.plan = None;
                    self.senate_payment = Some(SenatePayment {
                        seat: recipient.to_owned(),
                        turn,
                        card: route.card,
                        sponsor: route.sponsor,
                    });
                    return Ok(Self::answer(view, &route.action, "senate-power"));
                }
            }
        }
        if neroon && kind == "action" {
            let deploy = options
                .iter()
                .find(|o| text(o, "discountedFleetSponsor") == ambassador_ref && o.get("discountedFleetSponsor").is_some());
            let assist = options.iter().find(|o| {
                text(o, "id").split(':').nth(2) == Some("discount")
                    && o.pointer("/assistant/ambassadorRef").and_then(Value::as_str)
                        == Some(ambassador_ref)
                    && o.pointer("/assistant/unlockedFleetRefs")
                        .and_then(Value::as_array)
                        .is_some_and(|refs| !refs.is_empty())
            });
            if let Some(option) = deploy.or(assist) {
                self.plan = None;
                let path = if deploy.is_some() { "discounted-fleet" } else { "unlock-fleet" };
                return Ok(Self::answer(view, text(option, "id"), path));
            }
        }
        // Use an otherwise idle action to prepare for the next fleet draw.
        let prepare_quartermaster = |selection: &[&str]| -> Option<String> {
            let quartermaster = quartermaster?;
            if !neroon
                || faction.map_or(0.0, |f| number(f, "influenceRating")) < 10.0
                || kind != "action"
                || selection.first() != Some(&"pass")
            {
                return None;
            }
            // A pass may be followed by another action: keep influence for a fleet in reach.
            let offered = |id: String| options.iter().any(|o| text(o, "id") == id);
            if list(view, "hand").iter().any(|card| {
                text(card, "primaryType") == "fleet"
                    && (offered(format!("sponsor:{}", text(card, "viewRef")))
                        || offered(format!("united-fleet:{}", text(card, "viewRef"))))
            }) {
                return None;
            }
            if cards.iter().any(|c| {
                text(c, "controllerSeat") == recipient
                    && text(c, "definitionId") == "owner:1181"
                    && !text(c, "attachedTo").is_empty()
            }) {
                return None;
            }
            let id = format!("sponsor:{quartermaster}");
            offered(id.clone()).then_some(id)
        };
        let usable = |plan: Option<&TurnPlan>, ids: &Option<Vec<String>>| {
            plan.and_then(|p| p.steps.first())
                .is_some_and(|step| step.kind == kind && ids.is_some())
        };
        let fresh = usable(self.plan.as_ref(), &ids)
            && self.plan.as_ref().and_then(|p| p.steps.first()).is_some_and(|step| {
                key == Some(step.expected_board)
                    && rules == Some(step.expected_rules)
            });
        // A plan that is still good needs no trial until it runs out.
        let idle = !fresh || ids.as_ref().is_some_and(|ids| ids.first().is_some_and(|id| id == "pass"));
        let trial = match (key, rules) {
            (Some(key), Some(rules)) if mine && kind == "action" && idle => {
                let until = search_deadline.map(|at| {
                    let now = Instant::now();
                    now + at.saturating_duration_since(now).mul_f64(self.fallback.settings.search.tries_share)
                });
                self.best_trial(request, &ranked, (key, rules), until)
            }
            _ => None,
        };
        if !fresh {
            self.plan = None;
            if matches!(kind, "declare" | "action") {
                self.revisions += 1;
                self.failures.clear();
                let mut diagnostics = Diagnostics {
                    status: "not-started",
                    ..Diagnostics::default()
                };
                self.plan = plan_turn(
                    request,
                    &self.fallback,
                    &mut self.failures,
                    Some(&ranked),
                    &mut diagnostics,
                    search_deadline,
                );
                // The priority ranking above is the search's first ranking.
                diagnostics.phases.rankings += 1;
                diagnostics.phases.ranking_ms += ranking_ms;
                self.diagnostics = Some(diagnostics);
            }
            ids = self.resolve(input);
        }
        if let Some(mut trial) = trial
            && !self.plan.as_ref().is_some_and(|plan| plan.winning)
        {
            let score = |id: &str| ranked.iter().find(|r| r.id == id).map_or(0.0, |r| r.score);
            let next = if usable(self.plan.as_ref(), &ids) { ids.as_ref().and_then(|ids| ids.first()) } else { None };
            let bar = match next {
                // The search took an option the ranking rejects, for a reason only it saw: let it finish.
                Some(id) if id != "pass" && score(id) <= 0.0 => f64::INFINITY,
                Some(id) => score(id),
                None => ranked.iter().filter(|r| r.coverage != Some("unmodeled")).map(|r| r.score).fold(0.0, f64::max),
            };
            // The two scores differ in scale: a plain opposition that does as much on the trial's own saves the card.
            let spared = |id: &String| {
                try_offers(request, &self.fallback, std::slice::from_ref(id), search_deadline)
                    .into_iter()
                    .any(|(_, plain)| plain.is_some_and(|plain| plain.gain >= trial.gain))
            };
            if trial.gain > bar && !trial.answers.is_empty() && !next.filter(|id| id.starts_with("oppose:")).is_some_and(spared) {
                let (_, first) = trial.answers.remove(0);
                self.plan = None;
                self.answers = trial.answers.into();
                return Ok(Decided { command: decision_command(view, &first), path: "tried" });
            }
        }
        if usable(self.plan.as_ref(), &ids)
            && let Some(ids) = &ids
        {
            let selection: Vec<&str> = ids.iter().map(String::as_str).collect();
            if let Some(setup) = prepare_quartermaster(&selection) {
                self.plan = None;
                return Ok(Self::answer(view, &setup, "prepare-quartermaster"));
            }
            // The search's menus carry no previews, so its pass can miss an option the live ranking wants.
            if kind == "action"
                && selection.first() == Some(&"pass")
                && !self.plan.as_ref().is_some_and(|plan| plan.winning)
            {
                let passing = ranked.iter().find(|r| r.id == "pass").map_or(0.0, |r| r.score);
                let spared = |offer: &Scored| self.plan.as_ref().is_some_and(|plan| plan.spares(offer));
                if let Some(best) = ranked.iter().find(|r| r.score > passing && r.coverage != Some("unmodeled") && !spared(r)) {
                    self.plan = None;
                    return Ok(Self::answer(view, &best.id, "over-pass"));
                }
            }
            if let Some(plan) = self.plan.as_mut()
                && !plan.steps.is_empty()
            {
                plan.steps.remove(0);
            }
            return Ok(Decided {
                command: decision_command(view, ids),
                path: "plan",
            });
        }
        // An incomplete declaration search preserves the card.
        if kind == "declare" && options.iter().any(|o| text(o, "id") == "decline") {
            return Ok(Self::answer(view, "decline", "unverified-declaration"));
        }
        let fallback = self.heuristic(input, &ranked, return_deadline, "fallback")?;
        let selection: Vec<&str> = list(
            fallback.command.get("args").unwrap_or(&Value::Null),
            "optionIds",
        )
        .iter()
        .filter_map(Value::as_str)
        .collect();
        Ok(match prepare_quartermaster(&selection) {
            Some(setup) => Self::answer(view, &setup, "prepare-quartermaster"),
            None => fallback,
        })
    }

    // ts: senateSponsorship
    fn senate_sponsorship(
        &self,
        request: &PlanRequest<'_>,
        useful: &HashSet<&str>,
        until: Option<Instant>,
    ) -> Result<Option<SenateRoute>, Halt> {
        let view = &request.input.observation;
        let decision = &request.input.decision;
        let seat = text(view, "recipient");
        let Some(start) = request.start else {
            return Ok(None);
        };
        if text(decision, "kind") != "action"
            || text(decision, "chooserSeat") != seat
            || start.unknown_references
        {
            return Ok(None);
        }
        let Some(own) = list(view, "factions").iter().find(|f| text(f, "seatId") == seat) else {
            return Ok(None);
        };
        let power = number(own, "power");
        if number(own, "influenceRating") < 10.0 || power >= 15.0 {
            return Ok(None);
        }
        let ambassador = list(view, "cards")
            .iter()
            .find(|c| text(c, "viewRef") == text(own, "ambassadorViewRef"))
            .map_or("", |c| text(c, "definitionId"));
        if !matches!(ambassador, "owner:731" | "owner:735") {
            return Ok(None);
        }
        let Some(group) = list(view, "hand")
            .iter()
            .find(|c| text(c, "definitionId") == "owner:1055")
            .map(|c| text(c, "viewRef"))
        else {
            return Ok(None);
        };
        let wanted = format!("sponsor:{group}");
        let Some(action) = list(decision, "options").iter().find(|o| text(o, "id") == wanted) else {
            return Ok(None);
        };
        let quotes = list(action, "sponsorshipQuotes");
        if quotes.is_empty() {
            return Ok(None);
        }
        let goal = if power < 12.0 { 12.0 } else { 15.0 };
        let expected = json!({
            "recipient": seat, "version": view.get("version"),
            "decisionId": decision.get("decisionId"),
            "manifestHash": view.pointer("/manifest/manifestHash"),
        });
        let content = self.fallback.content();
        let evaluate = || -> Result<Option<SenateRoute>, Halt> {
            let engine_error = |error: EngineError| Halt::Agent(AgentError::Engine(error));
            if !bound_to(start, &expected) {
                return Err(engine_error(EngineError::Rejected("Stale or incompatible public reconstruction.".to_owned())));
            }
            let initial = Engine::new(start.state.clone(), content.clone());
            let powers = |world: &Engine| -> Result<Vec<f64>, Halt> {
                world
                    .state
                    .factions
                    .iter()
                    .map(|f| world.power_of(f).map_err(engine_error))
                    .collect()
            };
            let start = powers(&initial)?;
            let Some(own_index) = initial.state.factions.iter().position(|f| f.seat_id == seat)
            else {
                return Ok(None);
            };
            let at = |values: &[f64], index: usize| values.get(index).copied().unwrap_or(0.0);
            if at(&start, own_index) != power {
                return Ok(None);
            }
            let income_before = conflict_income(&initial, seat).map_err(engine_error)?;
            let mut best: Option<SenateRoute> = None;
            let mut best_score = 0.0;
            for quote in quotes {
                before(until)?;
                let sponsor = text(quote, "sponsorRef");
                let mut world = Engine::new(initial.state.clone(), content.clone());
                world.context.planning_actor = Some(seat.to_owned());
                world.state.pending = None;
                let ready = world.state.instances.get(sponsor).is_some_and(|c| !c.rotated);
                world
                    .finish_sponsor_phased(seat, group, sponsor, seat, true)
                    .map_err(engine_error)?;
                let entered = world
                    .state
                    .instances
                    .get(group)
                    .and_then(|c| serde_json::to_value(c.zone).ok());
                if entered != Some(json!("support")) {
                    continue;
                }
                let rotated = world.state.instances.get(sponsor).is_some_and(|c| c.rotated);
                if ready && rotated && useful.contains(sponsor) {
                    continue;
                }
                let after = powers(&world)?;
                let income = conflict_income(&world, seat).map_err(engine_error)? - income_before;
                // The recurring benefit on the same board once the payer readies.
                if ready && let Some(card) = world.state.instances.get_mut(sponsor) {
                    card.rotated = false;
                }
                let restored = powers(&world)?;
                let rival = restored
                    .iter()
                    .enumerate()
                    .map(|(i, p)| if i == own_index { 0.0 } else { p - at(&start, i) })
                    .fold(0.0, f64::max);
                let cap = |gain: f64| (goal - power).min(gain);
                let immediate = cap(at(&after, own_index) - at(&start, own_index) + income);
                let recurring = cap(at(&restored, own_index) - at(&start, own_index) + income);
                if recurring <= rival || immediate < 0.0 {
                    continue;
                }
                let score = immediate * 50.0 + recurring * 32.0
                    - rival * 50.0
                    - number(quote, "cost") * 3.0;
                if score > best_score {
                    best_score = score;
                    best = Some(SenateRoute {
                        action: wanted.clone(),
                        card: group.to_owned(),
                        sponsor: sponsor.to_owned(),
                    });
                }
            }
            Ok(best)
        };
        match evaluate() {
            // An incomplete public reconstruction cannot certify a sponsorship.
            Err(Halt::Agent(_)) => Ok(None),
            other => other,
        }
    }
}

/// Committed support's influence rewards on the public board.
// ts: conflictIncome (senate-sponsorship.ts)
fn conflict_income(world: &Engine, seat: &str) -> Result<f64, EngineError> {
    let mut income = 0.0;
    for conflict in &world.state.conflicts {
        if serde_json::to_value(conflict.status).ok() != Some(json!("initiated"))
            || conflict.initiator_seat != seat
        {
            continue;
        }
        let Some(behavior) = b5_kernel::engine::content::get_behavior(Some(&conflict.behavior_id))? else {
            continue;
        };
        let Some(rule) = behavior.conflict.as_ref() else {
            continue;
        };
        let rule = rule.to_value()
            .map_err(|_| EngineError::Unrepresentable("a conflict rule".to_owned()))?;
        let Some(strength) = world.public_conflict_strength(conflict)? else {
            continue;
        };
        if rule.get("multiSide") == Some(&Value::Bool(true)) {
            continue;
        }
        let margin = number(&strength, "support") - number(&strength, "opposition");
        if margin < number(&strength, "requiredMargin") {
            continue;
        }
        income += list(&rule, "onWin")
            .iter()
            .filter(|op| text(op, "op") == "gainInfluence")
            .map(|op| number(op, "amount"))
            .sum::<f64>();
        let bonus = number(&rule, "bonusGainInfluenceIfWonBy");
        if bonus != 0.0 && margin >= bonus {
            income += 1.0;
        }
    }
    Ok(income)
}

#[cfg(test)]
mod tests {
    use super::Tried;

    #[test]
    fn a_card_that_keeps_failing_sits_out_boards_until_it_gains() {
        // `x` is a trial without a gain, `+` one with a gain and `.` a board the card sits out.
        let play = |gains: &[usize]| -> String {
            let mut card = Tried::default();
            (0..32).map(|board| {
                if card.rests() {
                    return '.';
                }
                let gained = gains.contains(&board);
                card.record(gained);
                if gained { '+' } else { 'x' }
            }).collect()
        };
        assert_eq!(play(&[]), "xxxxxxxxx.x...x.......x.......x.");
        assert_eq!(play(&[14]), "xxxxxxxxx.x...+xxxxxxxxxxxxxxxxx");
        assert_eq!(play(&[2]), "xx+xxxxxxxxxxxxxxxxxxxxxxxxxxxxx");
    }
}
