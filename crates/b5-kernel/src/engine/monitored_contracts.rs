//! The Monitored Deal contract reducer (`monitored-contracts.ts`): the owner-approved finite
//! policy for structured two-party agreements, over the typed monitored state. It translates the
//! operations the structural engine runs: observing native events, assessing a native action and
//! confirming its breach, and authorizing, validating, revising, accepting and closing a
//! negotiation. Reversing a source is reached only through an untranslated flow.

use super::{
    error::{EngineError, EngineResult},
    helpers::{literal, safe_integer},
    zones::js_string,
};
use crate::model::{
    BreachOrInability, CharacterOrFleet, ConflictStateStatus, IdGeneration, MonitoredClause, MonitoredClauseProgress,
    MonitoredClauseVoteVotes, MonitoredClock, MonitoredCondition, MonitoredConflictSelector,
    MonitoredConflictType, MonitoredContext, MonitoredContextReversedFrom,
    MonitoredContextStatus, MonitoredContract, MonitoredContractStatus, MonitoredDealState,
    MonitoredAction, MonitoredBreachAssessment, MonitoredBreachMatch, MonitoredClauseProgressVoteUnits,
    MonitoredDraft, MonitoredEnd, MonitoredEntryRef, MonitoredFulfillmentReceipt,
    MonitoredPenaltyReceipt, MonitoredProgressStatus, MonitoredPublicCondition, MonitoredTerms,
    JsNumber, js,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

/// `MONITORED_POLICY_VERSION`.
const POLICY_VERSION: &str = "owner-2026-11-18-v1";

/// JavaScript's `Number.MAX_SAFE_INTEGER`.
const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;

const CONFLICT_TYPES: [&str; 6] = [
    "diplomacy",
    "intrigue",
    "military",
    "psi",
    "leadership",
    "untyped",
];

const PROHIBITIONS: [&str; 5] = [
    "no-character-attack",
    "no-fleet-attack",
    "no-opposition",
    "no-war",
    "no-targeted-conflict",
];

/// Names that JavaScript would resolve on `Object.prototype` when used as a field-table key.
const PROTOTYPE_NAMES: [&str; 12] = [
    "constructor",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toLocaleString",
    "toString",
    "valueOf",
    "__proto__",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
];

fn rejected(message: &str) -> EngineError {
    EngineError::Rejected(message.to_owned())
}

/// The string a serde string enum writes.
pub(crate) fn wire<T: Serialize>(value: &T) -> EngineResult<String> {
    match serde_json::to_value(value) {
        Ok(Value::String(text)) => Ok(text),
        Ok(_) | Err(_) => Err(EngineError::Invariant("a string enum did not serialize")),
    }
}

/// `monitoredFingerprint`: `JSON.stringify` with object keys sorted at every level.
pub(crate) fn fingerprint(value: &Value) -> String {
    js::canonical_string(value)
}

fn to_value<T: Serialize>(value: &T) -> EngineResult<Value> {
    serde_json::to_value(value)
        .map_err(|error| EngineError::Unrepresentable(format!("monitored value: {error}")))
}

// ---- Facts -----------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EntryFact {
    pub(crate) id: String,
    pub(crate) generation: i64,
    pub(crate) controller_seat: String,
    pub(crate) r#type: String,
    pub(crate) in_play: bool,
    pub(crate) public: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConflictFact {
    pub(crate) id: String,
    pub(crate) initiator_seat: String,
    pub(crate) r#type: String,
    pub(crate) target_seats: Vec<String>,
    pub(crate) status: ConflictStateStatus,
    pub(crate) initiated_turn: i64,
    pub(crate) initiated_sequence: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EntitlementFact {
    pub(crate) id: String,
    pub(crate) seat: String,
    pub(crate) controller_seat: String,
    pub(crate) votes: i64,
    pub(crate) remaining_votes: i64,
    pub(crate) option_ids: Vec<String>,
}

/// The open vote round's ballot.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BallotFact {
    pub(crate) id: String,
    pub(crate) open: bool,
    pub(crate) option_ids: Vec<String>,
    pub(crate) entitlements: Vec<EntitlementFact>,
}

/// `MonitoredFacts`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Facts {
    pub(crate) clock: MonitoredClock,
    pub(crate) active_seats: Vec<String>,
    pub(crate) entries: Vec<EntryFact>,
    pub(crate) conflicts: Vec<ConflictFact>,
    pub(crate) ballots: Vec<BallotFact>,
}

impl Facts {
    pub fn from_value(value: Value) -> Result<Self, serde_json::Error> {
        serde_json::from_value(value)
    }
}

impl Facts {
    fn active(&self, seat: &str) -> bool {
        self.active_seats.iter().any(|entry| entry == seat)
    }

    /// `publicEntry`.
    fn public_entry(&self, id: &str, generation: i64) -> bool {
        self.entries.iter().any(|entry| {
            entry.id == id && entry.generation == generation && entry.in_play && entry.public
        })
    }
}

// ---- Clauses ---------------------------------------------------------------------------------------

pub(crate) struct ClauseParts<'c> {
    pub(crate) id: &'c str,
    pub(crate) obligated_seat: &'c str,
    until: &'c MonitoredEnd,
    condition: Option<&'c MonitoredCondition>,
    /// `(firstTurn, periods)`.
    recurrence: Option<(f64, f64)>,
}

pub(crate) fn parts(clause: &MonitoredClause) -> ClauseParts<'_> {
    macro_rules! read {
        ($value:expr) => {
            ClauseParts {
                id: &$value.id,
                obligated_seat: &$value.obligated_seat,
                until: &$value.until,
                condition: $value.condition.as_ref(),
                recurrence: $value
                    .recurrence
                    .as_ref()
                    .map(|recurrence| (recurrence.first_turn.0, recurrence.periods.0)),
            }
        };
    }
    match clause {
        MonitoredClause::NoCharacterAttack(value)
        | MonitoredClause::NoFleetAttack(value)
        | MonitoredClause::NoOpposition(value)
        | MonitoredClause::NoWar(value) => read!(value),
        MonitoredClause::NoTargetedConflict(value) => read!(value),
        MonitoredClause::Support(value) => read!(value),
        MonitoredClause::Commit(value) => read!(value),
        MonitoredClause::Vote(value) => read!(value),
    }
}

fn prohibition(clause: &MonitoredClause) -> bool {
    matches!(
        clause,
        MonitoredClause::NoCharacterAttack(_)
            | MonitoredClause::NoFleetAttack(_)
            | MonitoredClause::NoOpposition(_)
            | MonitoredClause::NoWar(_)
            | MonitoredClause::NoTargetedConflict(_)
    )
}

fn conflict_selector(clause: &MonitoredClause) -> Option<&MonitoredConflictSelector> {
    match clause {
        MonitoredClause::Support(value) => Some(&value.conflict),
        MonitoredClause::Commit(value) => Some(&value.conflict),
        MonitoredClause::NoCharacterAttack(_)
        | MonitoredClause::NoFleetAttack(_)
        | MonitoredClause::NoOpposition(_)
        | MonitoredClause::NoWar(_)
        | MonitoredClause::NoTargetedConflict(_)
        | MonitoredClause::Vote(_) => None,
    }
}

/// `selectedConflict`.
pub(crate) fn selected_conflict<'a>(
    clause: &'a MonitoredClause,
    progress: &'a MonitoredClauseProgress,
) -> Option<&'a str> {
    match conflict_selector(clause)? {
        MonitoredConflictSelector::Exact(exact) => Some(&exact.conflict_id),
        MonitoredConflictSelector::Next(_) => progress.selected_conflict_id.as_deref(),
    }
}

/// `periodAt`.
fn period_at(clause: &ClauseParts<'_>, turn: i64) -> f64 {
    clause
        .recurrence
        .map_or(0.0, |(first, _)| turn as f64 - first)
}

/// `withinPeriod`.
fn within_period(clause: &ClauseParts<'_>, turn: i64) -> bool {
    let period = period_at(clause, turn);
    period >= 0.0 && clause.recurrence.is_none_or(|(_, periods)| period < periods)
}

/// `endLive`.
fn end_live(clause: &ClauseParts<'_>, facts: &Facts) -> bool {
    match clause.until {
        MonitoredEnd::Turn(end) => facts.clock.turn <= end.turn,
        MonitoredEnd::EntryLeaves(end) => {
            facts.public_entry(&end.entry.id, end.entry.generation)
        }
        MonitoredEnd::Match(_) => true,
    }
}

/// The last turn of a recurring clause: `min(firstTurn+periods-1, until.turn or Infinity)`.
fn last_turn(clause: &ClauseParts<'_>, first: f64, periods: f64) -> f64 {
    let until = match clause.until {
        MonitoredEnd::Turn(end) => end.turn as f64,
        MonitoredEnd::Match(_) | MonitoredEnd::EntryLeaves(_) => f64::INFINITY,
    };
    js::min(first + periods - 1.0, until)
}

fn open_status(status: MonitoredProgressStatus) -> bool {
    matches!(
        status,
        MonitoredProgressStatus::Due | MonitoredProgressStatus::Waiting
    )
}

fn progress_index(contract: &MonitoredContract, clause_id: &str) -> EngineResult<usize> {
    contract
        .progress
        .iter()
        .position(|progress| progress.clause_id == clause_id)
        .ok_or(EngineError::Invariant("a monitored clause has no progress"))
}

fn progress_mut(
    contract: &mut MonitoredContract,
    index: usize,
) -> EngineResult<&mut MonitoredClauseProgress> {
    contract
        .progress
        .get_mut(index)
        .ok_or(EngineError::Invariant("a monitored progress index is stale"))
}

// ---- Events and effects ----------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub(crate) enum EventKind {
    ActionRoundClosed,
    TurnEnded,
    TurnStarted,
    MatchEnded,
    EntryLeft(IdGeneration),
    ConflictInitiated(ConflictFact),
    ConflictCanceled(String),
    Committed {
        actor: String,
        entry: IdGeneration,
        conflict_id: String,
        support: bool,
    },
    VoteCast {
        actor: String,
        ballot_id: String,
        entitlement_id: String,
        option_id: String,
        votes: i64,
    },
    BallotClosed(String),
    WarStarted(Vec<String>),
    Eliminated(String),
    /// The initiator's supporters at resolution.
    SupportEvaluated {
        conflict_id: String,
        contributions: Vec<Contribution>,
    },
    ObjectiveInability {
        contract_id: String,
        seat: String,
        clause_ids: Vec<String>,
        reason: String,
    },
}

/// One supporting commitment as `support-evaluated` reports it. The entry the TypeScript row also
/// carries is read by no clause.
#[derive(Debug, Clone)]
pub(crate) struct Contribution {
    pub(crate) seat: String,
    pub(crate) amount: f64,
    pub(crate) committed_at_sequence: i64,
}

#[derive(Debug, Clone)]
pub(crate) struct Event {
    pub(crate) id: String,
    pub(crate) at: MonitoredClock,
    pub(crate) kind: EventKind,
}

/// The effects `monitoredApply` acts on; a closed context's effect changes nothing there.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "kind")]
pub(crate) enum Effect {
    InfluenceLoss {
        id: String,
        seat: String,
        contract_id: String,
        source_play_id: String,
        reason: BreachOrInability,
    },
    ContractEnded {
        contract_id: String,
        reason: String,
    },
    /// `reverse-penalty` / `restore-penalty`.
    PenaltyReversal {
        penalty_id: String,
        reversed: bool,
    },
}

#[derive(Debug, Clone)]
pub(crate) struct Reduction {
    pub(crate) state: MonitoredDealState,
    pub(crate) effects: Vec<Effect>,
}

fn reduction(state: &MonitoredDealState) -> Reduction {
    Reduction {
        state: state.clone(),
        effects: Vec::new(),
    }
}

/// `penalty`: one shared budget per player and contract, for either reason.
fn penalty(
    effects: &mut Vec<Effect>,
    contract: &mut MonitoredContract,
    seat: &str,
    kind: BreachOrInability,
    clause_ids: &[String],
    at: &MonitoredClock,
) {
    if contract.penalties.iter().any(|entry| entry.seat == seat) {
        return;
    }
    let id = format!("{}:penalty:{seat}", contract.id);
    contract.penalties.push(MonitoredPenaltyReceipt {
        id: id.clone(),
        seat: seat.to_owned(),
        kind,
        clause_ids: clause_ids.to_vec(),
        at: at.clone(),
        reversed: false,
    });
    effects.push(Effect::InfluenceLoss {
        id,
        seat: seat.to_owned(),
        contract_id: contract.id.clone(),
        source_play_id: contract.source.source_play_id.clone(),
        reason: kind,
    });
}

/// `endContract`.
fn end_contract(effects: &mut Vec<Effect>, contract: &mut MonitoredContract, reason: &str) {
    if contract.status != MonitoredContractStatus::Active {
        return;
    }
    contract.status = MonitoredContractStatus::Ended;
    contract.ended_reason = Some(reason.to_owned());
    for progress in &mut contract.progress {
        if open_status(progress.status) {
            progress.status = MonitoredProgressStatus::Ended;
            progress.reason = Some(reason.to_owned());
        }
    }
    effects.push(Effect::ContractEnded {
        contract_id: contract.id.clone(),
        reason: reason.to_owned(),
    });
}

/// `fulfill`.
fn fulfill(contract: &mut MonitoredContract, index: usize, event: &Event) -> EngineResult<()> {
    let progress = progress_mut(contract, index)?;
    progress.status = MonitoredProgressStatus::Fulfilled;
    progress.fulfilled_at = Some(event.at.clone());
    let (clause_id, period) = (progress.clause_id.clone(), progress.period);
    let id = format!("{}:{clause_id}:{period}:fulfilled", contract.id);
    if !contract.fulfillments.iter().any(|entry| entry.id == id) {
        contract.fulfillments.push(MonitoredFulfillmentReceipt {
            id,
            clause_id,
            period,
            at: event.at.clone(),
            event_id: event.id.clone(),
        });
    }
    Ok(())
}

/// `fail`.
fn fail(
    effects: &mut Vec<Effect>,
    contract: &mut MonitoredContract,
    clause: &MonitoredClause,
    index: usize,
    event: &Event,
    reason: &str,
) -> EngineResult<()> {
    let progress = progress_mut(contract, index)?;
    progress.status = if prohibition(clause) {
        MonitoredProgressStatus::Due
    } else {
        MonitoredProgressStatus::Impossible
    };
    progress.reason = Some(reason.to_owned());
    let clause = parts(clause);
    penalty(
        effects,
        contract,
        clause.obligated_seat,
        BreachOrInability::Inability,
        &[clause.id.to_owned()],
        &event.at,
    );
    Ok(())
}

fn selector_matches(
    initiator: &str,
    types: Option<&Vec<MonitoredConflictType>>,
    target: Option<&str>,
    conflict: &ConflictFact,
) -> EngineResult<bool> {
    if initiator != conflict.initiator_seat {
        return Ok(false);
    }
    if let Some(types) = types {
        let mut listed = false;
        for entry in types {
            listed |= wire(entry)? == conflict.r#type;
        }
        if !listed {
            return Ok(false);
        }
    }
    Ok(target
        .filter(|seat| !seat.is_empty())
        .is_none_or(|seat| conflict.target_seats.iter().any(|entry| entry == seat)))
}

fn clause_selector_matches(
    selector: &MonitoredConflictSelector,
    conflict: &ConflictFact,
) -> EngineResult<bool> {
    match selector {
        MonitoredConflictSelector::Exact(exact) => Ok(exact.conflict_id == conflict.id),
        MonitoredConflictSelector::Next(next) => selector_matches(
            &next.initiator_seat,
            next.types.as_ref(),
            next.target_seat.as_deref(),
            conflict,
        ),
    }
}

/// `conditionMatches`.
fn condition_matches(
    clause: &ClauseParts<'_>,
    contract: &MonitoredContract,
    event: &Event,
) -> EngineResult<bool> {
    let trigger = match clause.condition {
        None => return Ok(true),
        Some(MonitoredCondition::ClauseFulfilled(condition)) => {
            return Ok(contract
                .fulfillments
                .iter()
                .any(|entry| entry.clause_id == condition.clause_id));
        }
        Some(MonitoredCondition::PublicEvent(condition)) => &condition.event,
    };
    Ok(match (trigger, &event.kind) {
        (MonitoredPublicCondition::EntryLeft(trigger), EventKind::EntryLeft(entry)) => {
            trigger.entry.id == entry.id && trigger.entry.generation == entry.generation
        }
        (MonitoredPublicCondition::WarStarted(trigger), EventKind::WarStarted(parties)) => {
            parties.contains(&trigger.parties.0) && parties.contains(&trigger.parties.1)
        }
        (
            MonitoredPublicCondition::ConflictInitiated(trigger),
            EventKind::ConflictInitiated(conflict),
        ) => selector_matches(
            &trigger.selector.initiator_seat,
            trigger.selector.types.as_ref(),
            trigger.selector.target_seat.as_deref(),
            conflict,
        )?,
        (MonitoredPublicCondition::TurnStarted(trigger), EventKind::TurnStarted) => {
            event.at.turn >= trigger.turn
        }
        (
            MonitoredPublicCondition::EntryLeft(_)
            | MonitoredPublicCondition::WarStarted(_)
            | MonitoredPublicCondition::ConflictInitiated(_)
            | MonitoredPublicCondition::TurnStarted(_),
            _,
        ) => false,
    })
}

// ---- Observing -------------------------------------------------------------------------------------

/// `closeContext`.
fn close_context(state: &mut MonitoredDealState, context_id: &str, reason: &str) {
    let Some(context) = state
        .contexts
        .iter_mut()
        .find(|context| context.id == context_id)
    else {
        return;
    };
    if !matches!(
        context.status,
        MonitoredContextStatus::Available
            | MonitoredContextStatus::Drafting
            | MonitoredContextStatus::Reversed
    ) {
        return;
    }
    context.status = MonitoredContextStatus::Closed;
    context.close_reason = Some(reason.to_owned());
    context.reversed_from = None::<MonitoredContextReversedFrom>;
    state.drafts.retain(|draft| draft.context_id != context_id);
}

/// `setMonitoredSourceReversed`.
pub(crate) fn set_source_reversed(
    state: &MonitoredDealState, source_play_id: &str, reversed: bool, facts: &Facts,
) -> EngineResult<Reduction> {
    let mut result = reduction(state);
    let ids: Vec<String> = result.state.contexts.iter()
        .filter(|context| context.source.source_play_id == source_play_id)
        .map(|context| context.id.clone()).collect();
    for id in ids {
        let Some(context) = result.state.contexts.iter_mut().find(|context| context.id == id) else { continue };
        if reversed && matches!(context.status, MonitoredContextStatus::Available | MonitoredContextStatus::Drafting) {
            context.reversed_from = Some(if context.status == MonitoredContextStatus::Available {
                MonitoredContextReversedFrom::Available
            } else {
                MonitoredContextReversedFrom::Drafting
            });
            context.status = MonitoredContextStatus::Reversed;
            context.close_reason = Some("source-reversed".to_owned());
        } else if !reversed && context.status == MonitoredContextStatus::Reversed
            && let Some(from) = context.reversed_from
        {
            if context.expires_turn == facts.clock.turn && facts.clock.phase == "action" && facts.active(&context.proposer_seat) {
                context.status = match from {
                    MonitoredContextReversedFrom::Available => MonitoredContextStatus::Available,
                    MonitoredContextReversedFrom::Drafting => MonitoredContextStatus::Drafting,
                };
                context.reversed_from = None;
                context.close_reason = None;
            } else {
                close_context(&mut result.state, &id, "unused-authorization-expired");
            }
        }
    }
    let Reduction { state, effects } = &mut result;
    for contract in state.contracts.iter_mut().filter(|contract| contract.source.source_play_id == source_play_id) {
        if contract.reversed == reversed {
            continue;
        }
        contract.reversed = reversed;
        let clauses = contract.terms.clauses.clone();
        if !reversed && contract.status == MonitoredContractStatus::Active {
            for clause in &clauses {
                let view = parts(clause);
                let index = progress_index(contract, view.id)?;
                let progress = progress_mut(contract, index)?;
                if !end_live(&view, facts) {
                    if open_status(progress.status) {
                        progress.status = MonitoredProgressStatus::Ended;
                        progress.reason = Some("expired-during-reversal".to_owned());
                    }
                    continue;
                }
                if let Some((_, periods)) = view.recurrence {
                    let current = period_at(&view, facts.clock.turn);
                    if current >= periods {
                        progress.status = MonitoredProgressStatus::Ended;
                        progress.reason = Some("recurrence-expired-during-reversal".to_owned());
                        continue;
                    }
                    if current >= 0.0 && current != progress.period as f64 {
                        progress.period = safe_integer(current, "period")?;
                        progress.status = if progress.activated_at.is_some() || view.condition.is_none() {
                            MonitoredProgressStatus::Due
                        } else {
                            MonitoredProgressStatus::Waiting
                        };
                        progress.selected_conflict_id = None;
                        progress.selected_at_sequence = None;
                        progress.fulfilled_at = None;
                        progress.vote_units = None;
                        progress.reason = None;
                    }
                }
                if !open_status(progress.status) {
                    continue;
                }
                let selected = selected_conflict(clause, progress).map(str::to_owned);
                if let Some(selected) = selected
                    && facts.conflicts.iter().any(|conflict| {
                        conflict.id == selected && conflict.status != ConflictStateStatus::Initiated
                    })
                {
                    progress.status = MonitoredProgressStatus::Ended;
                    progress.reason = Some("selected-conflict-ended-during-reversal".to_owned());
                }
                if let MonitoredClause::Vote(vote) = clause
                    && !facts.ballots.iter().any(|ballot| ballot.id == vote.ballot_id && ballot.open)
                {
                    progress.status = MonitoredProgressStatus::Ended;
                    progress.reason = Some("ballot-closed-during-reversal".to_owned());
                }
            }
        }
        if !reversed && contract.status == MonitoredContractStatus::Active
            && contract.progress.iter().all(|progress| matches!(progress.status,
                MonitoredProgressStatus::Fulfilled | MonitoredProgressStatus::Impossible | MonitoredProgressStatus::Ended))
            && !clauses.iter().any(|clause| {
                let view = parts(clause);
                view.recurrence.is_some_and(|(first, periods)| {
                    (facts.clock.turn as f64) < last_turn(&view, first, periods)
                }) && end_live(&view, facts)
            })
        {
            end_contract(effects, contract, "all-obligations-settled");
        }
        for receipt in &mut contract.penalties {
            receipt.reversed = reversed;
            effects.push(Effect::PenaltyReversal { penalty_id: receipt.id.clone(), reversed });
        }
    }
    Ok(result)
}

/// One contract's clauses against one event.
fn observe_clauses(
    effects: &mut Vec<Effect>,
    contract: &mut MonitoredContract,
    clauses: &[MonitoredClause],
    prior_fulfilled: &[String],
    event: &Event,
) -> EngineResult<()> {
    for clause in clauses {
        let view = parts(clause);
        let index = progress_index(contract, view.id)?;
        let reversed = contract.reversed;
        let progress = progress_mut(contract, index)?;
        if let (EventKind::EntryLeft(left), MonitoredEnd::EntryLeaves(end)) =
            (&event.kind, view.until)
            && end.entry.id == left.id
            && end.entry.generation == left.generation
        {
            if open_status(progress.status) {
                progress.status = MonitoredProgressStatus::Ended;
                progress.reason = Some("public-entry-expiry".to_owned());
            }
            continue;
        }
        if let MonitoredEnd::Turn(end) = view.until
            && event.at.turn > end.turn
        {
            if open_status(progress.status) {
                progress.status = MonitoredProgressStatus::Ended;
                progress.reason = Some("turn-expired".to_owned());
            }
            continue;
        }
        if reversed {
            if matches!(event.kind, EventKind::TurnEnded)
                && matches!(view.until, MonitoredEnd::Turn(end) if end.turn == event.at.turn)
                && open_status(progress.status)
            {
                progress.status = MonitoredProgressStatus::Ended;
            }
            continue;
        }
        if matches!(event.kind, EventKind::TurnStarted)
            && let Some((_, periods)) = view.recurrence
        {
            let period = period_at(&view, event.at.turn);
            if period >= periods {
                if open_status(progress.status) {
                    progress.status = MonitoredProgressStatus::Ended;
                }
                continue;
            }
            if period >= 0.0 && period != progress.period as f64 {
                progress.period = safe_integer(period, "period")?;
                progress.status = if progress.activated_at.is_some() || view.condition.is_none() {
                    MonitoredProgressStatus::Due
                } else {
                    MonitoredProgressStatus::Waiting
                };
                progress.reason = None;
                progress.selected_conflict_id = None;
                progress.selected_at_sequence = None;
                progress.fulfilled_at = None;
                progress.vote_units = None;
            }
        }
        if progress.status == MonitoredProgressStatus::Waiting {
            let eligible = match view.condition {
                Some(MonitoredCondition::ClauseFulfilled(condition)) => {
                    prior_fulfilled.contains(&condition.clause_id)
                }
                Some(MonitoredCondition::PublicEvent(_)) | None => true,
            };
            let inactive = progress.activated_at.is_none();
            let matched = inactive && eligible && condition_matches(&view, contract, event)?;
            let progress = progress_mut(contract, index)?;
            if matched {
                progress.activated_at = Some(event.at.clone());
            }
            if progress.activated_at.is_some() && within_period(&view, event.at.turn) {
                progress.status = MonitoredProgressStatus::Due;
            }
        }
        let progress = progress_mut(contract, index)?;
        if progress.status != MonitoredProgressStatus::Due || !within_period(&view, event.at.turn) {
            continue;
        }
        if let EventKind::ObjectiveInability {
            contract_id,
            seat,
            clause_ids,
            reason,
        } = &event.kind
            && *contract_id == contract.id
            && seat == view.obligated_seat
            && clause_ids.iter().any(|id| id == view.id)
        {
            fail(effects, contract, clause, index, event, reason)?;
            continue;
        }
        let accepted = contract.accepted_at.sequence;
        let progress = progress_mut(contract, index)?;
        if let EventKind::ConflictInitiated(conflict) = &event.kind
            && let Some(selector @ MonitoredConflictSelector::Next(_)) = conflict_selector(clause)
            && progress
                .selected_conflict_id
                .as_deref()
                .is_none_or(str::is_empty)
            && clause_selector_matches(selector, conflict)?
        {
            progress.selected_conflict_id = Some(conflict.id.clone());
            progress.selected_at_sequence = Some(event.at.sequence);
        }
        let conflict_id = selected_conflict(clause, progress).map(str::to_owned);
        match &event.kind {
            EventKind::ConflictCanceled(canceled)
                if conflict_id.as_deref() == Some(canceled.as_str()) =>
            {
                progress.status = MonitoredProgressStatus::Ended;
                progress.reason = Some("selected-conflict-canceled".to_owned());
            }
            EventKind::Committed {
                actor,
                entry,
                conflict_id: committed,
                support: true,
            } if matches!(clause, MonitoredClause::Commit(commit)
                if conflict_id.as_deref() == Some(committed.as_str())
                    && actor == &commit.obligated_seat
                    && commit.entry.id == entry.id
                    && commit.entry.generation == entry.generation
                    && event.at.sequence > accepted) =>
            {
                fulfill(contract, index, event)?;
            }
            EventKind::SupportEvaluated {
                conflict_id: evaluated,
                contributions,
            } if conflict_id.as_deref() == Some(evaluated.as_str())
                && matches!(clause, MonitoredClause::Support(_)) =>
            {
                let MonitoredClause::Support(support) = clause else {
                    return Err(EngineError::Invariant("a monitored support clause changed"));
                };
                let accepted = contract.accepted_at.sequence;
                let amount: f64 = contributions
                    .iter()
                    .filter(|entry| {
                        entry.seat == support.obligated_seat
                            && (support.existing_contributions
                                || entry.committed_at_sequence > accepted)
                    })
                    .map(|entry| entry.amount.max(0.0))
                    .sum();
                if amount >= support.minimum as f64 {
                    fulfill(contract, index, event)?;
                } else {
                    fail(
                        effects,
                        contract,
                        clause,
                        index,
                        event,
                        "resolution-support-shortfall",
                    )?;
                }
            }
            EventKind::EntryLeft(left)
                if matches!(clause, MonitoredClause::Commit(commit)
                    if commit.entry.id == left.id && commit.entry.generation == left.generation) =>
            {
                fail(effects, contract, clause, index, event, "promised-entry-left")?;
            }
            EventKind::ActionRoundClosed
                if matches!(clause, MonitoredClause::Commit(_))
                    && conflict_id.as_deref().is_some_and(|id| !id.is_empty()) =>
            {
                fail(
                    effects,
                    contract,
                    clause,
                    index,
                    event,
                    "commitment-deadline-missed",
                )?;
            }
            EventKind::VoteCast { actor, ballot_id, entitlement_id, option_id, votes } => {
                if let MonitoredClause::Vote(vote) = clause
                    && vote.ballot_id == *ballot_id
                    && vote.obligated_seat == *actor
                    && vote.option_id == *option_id
                    && vote.entitlement_ids.contains(entitlement_id)
                {
                    let units = progress.vote_units.get_or_insert_default();
                    units.push(MonitoredClauseProgressVoteUnits {
                        event_id: event.id.clone(),
                        entitlement_id: entitlement_id.clone(),
                        votes: JsNumber(*votes as f64),
                    });
                    let complete = match vote.votes {
                        MonitoredClauseVoteVotes::Literal(_) => vote.entitlement_ids.iter()
                            .all(|id| units.iter().any(|unit| unit.entitlement_id == *id)),
                        MonitoredClauseVoteVotes::Number(_) => {
                            units.iter().map(|unit| unit.votes.0).sum::<f64>()
                                >= progress.required_votes.unwrap_or(0) as f64
                        }
                    };
                    if complete {
                        fulfill(contract, index, event)?;
                    }
                }
            }
            EventKind::BallotClosed(ballot_id) => {
                if let MonitoredClause::Vote(vote) = clause
                    && vote.ballot_id == *ballot_id
                {
                    if matches!(&vote.votes, MonitoredClauseVoteVotes::Number(votes) if votes.0 == 0.0) {
                        fulfill(contract, index, event)?;
                    } else {
                        fail(effects, contract, clause, index, event, "ballot-closed-unfulfilled")?;
                    }
                }
            }
            EventKind::ActionRoundClosed
            | EventKind::TurnEnded
            | EventKind::TurnStarted
            | EventKind::MatchEnded
            | EventKind::EntryLeft(_)
            | EventKind::ConflictInitiated(_)
            | EventKind::ConflictCanceled(_)
            | EventKind::Committed { .. }
            | EventKind::WarStarted(_)
            | EventKind::Eliminated(_)
            | EventKind::SupportEvaluated { .. }
            | EventKind::ObjectiveInability { .. } => {}
        }
        let expiring = view.recurrence.is_some()
            || matches!(view.until, MonitoredEnd::Turn(end) if end.turn == event.at.turn);
        let progress = progress_mut(contract, index)?;
        if matches!(event.kind, EventKind::TurnEnded) && expiring && open_status(progress.status) {
            progress.status = MonitoredProgressStatus::Ended;
            let reason = if conflict_id.as_deref().is_some_and(|id| !id.is_empty()) {
                "no-evaluation-before-expiry"
            } else {
                "no-qualifying-match"
            };
            progress.reason = Some(reason.to_owned());
        }
    }
    Ok(())
}

// ts: observeMonitoredEvent
pub(crate) fn observe(
    state: &MonitoredDealState,
    event: &Event,
    facts: &Facts,
) -> EngineResult<Reduction> {
    if event.id.is_empty() || event.at.turn < 1 || event.at.sequence < 0 {
        return Err(rejected("Invalid monitored observation identity."));
    }
    if state.processed_event_ids.contains(&event.id) {
        return Ok(reduction(state));
    }
    let mut result = reduction(state);
    result.state.processed_event_ids.push(event.id.clone());
    if matches!(
        event.kind,
        EventKind::ActionRoundClosed | EventKind::TurnEnded | EventKind::MatchEnded
    ) {
        let expired: Vec<String> = result
            .state
            .contexts
            .iter()
            .filter(|context| context.expires_turn <= event.at.turn)
            .map(|context| context.id.clone())
            .collect();
        for id in expired {
            close_context(&mut result.state, &id, "unused-authorization-expired");
        }
    }
    if let EventKind::Eliminated(seat) = &event.kind {
        let contexts: Vec<(String, String)> = result
            .state
            .contexts
            .iter()
            .map(|context| (context.id.clone(), context.proposer_seat.clone()))
            .collect();
        for (id, proposer) in contexts {
            let audience = result
                .state
                .drafts
                .iter()
                .find(|draft| draft.context_id == id)
                .is_some_and(|draft| &draft.audience.0 == seat || &draft.audience.1 == seat);
            if &proposer == seat || audience {
                close_context(&mut result.state, &id, "party-eliminated");
            }
        }
    }
    for contract in &mut result.state.contracts {
        if contract.status != MonitoredContractStatus::Active
            || event.at.sequence < contract.accepted_at.sequence
        {
            continue;
        }
        let party_out = matches!(&event.kind, EventKind::Eliminated(seat)
            if &contract.terms.parties.0 == seat || &contract.terms.parties.1 == seat);
        if party_out || matches!(event.kind, EventKind::MatchEnded) {
            let reason = if matches!(event.kind, EventKind::Eliminated(_)) {
                "party-eliminated"
            } else {
                "match-ended"
            };
            end_contract(&mut result.effects, contract, reason);
            continue;
        }
        let prior_fulfilled: Vec<String> = contract
            .fulfillments
            .iter()
            .map(|entry| entry.clause_id.clone())
            .collect();
        let clauses = contract.terms.clauses.clone();
        observe_clauses(
            &mut result.effects,
            contract,
            &clauses,
            &prior_fulfilled,
            event,
        )?;
        // Newly fulfilled dependencies activate after this observation, whatever the authored
        // clause order, without credit for its checkpoint.
        for clause in &clauses {
            let view = parts(clause);
            let index = progress_index(contract, view.id)?;
            let waiting = progress_mut(contract, index)?.status == MonitoredProgressStatus::Waiting;
            if !contract.reversed
                && waiting
                && matches!(view.condition, Some(MonitoredCondition::ClauseFulfilled(_)))
                && condition_matches(&view, contract, event)?
            {
                let progress = progress_mut(contract, index)?;
                progress.activated_at = Some(event.at.clone());
                if within_period(&view, event.at.turn) {
                    progress.status = MonitoredProgressStatus::Due;
                }
            }
        }
        let settled = contract.progress.iter().all(|progress| {
            matches!(
                progress.status,
                MonitoredProgressStatus::Fulfilled
                    | MonitoredProgressStatus::Impossible
                    | MonitoredProgressStatus::Ended
            )
        });
        if !settled {
            continue;
        }
        let mut recurring = false;
        for clause in &clauses {
            let view = parts(clause);
            let index = progress_index(contract, view.id)?;
            let expired_entry = progress_mut(contract, index)?.reason.as_deref()
                == Some("public-entry-expiry");
            if let Some((first, periods)) = view.recurrence {
                recurring |= (event.at.turn as f64) < last_turn(&view, first, periods)
                    && !expired_entry
                    && match view.until {
                        MonitoredEnd::EntryLeaves(end) => {
                            facts.public_entry(&end.entry.id, end.entry.generation)
                        }
                        MonitoredEnd::Turn(_) | MonitoredEnd::Match(_) => true,
                    };
            }
        }
        if !recurring {
            end_contract(&mut result.effects, contract, "all-obligations-settled");
        }
    }
    Ok(result)
}

// ---- Obligations and breaches ------------------------------------------------------------------------

/// `activeMonitoredClauses`: the actor's due duties, as `(contract, clause, progress)`.
pub(crate) fn active_clauses<'s>(
    state: &'s MonitoredDealState,
    actor: &str,
    facts: &Facts,
) -> EngineResult<Vec<(&'s MonitoredContract, &'s MonitoredClause, &'s MonitoredClauseProgress)>> {
    let mut found = Vec::new();
    for contract in &state.contracts {
        for clause in &contract.terms.clauses {
            let view = parts(clause);
            let index = progress_index(contract, view.id)?;
            let progress = contract
                .progress
                .get(index)
                .ok_or(EngineError::Invariant("a monitored progress index is stale"))?;
            if view.obligated_seat == actor
                && contract.status == MonitoredContractStatus::Active
                && !contract.reversed
                && progress.status == MonitoredProgressStatus::Due
                && within_period(&view, facts.clock.turn)
                && end_live(&view, facts)
            {
                found.push((contract, clause, progress));
            }
        }
    }
    Ok(found)
}

fn breaches(
    contract_id: &str,
    clause: &MonitoredClause,
    progress: &MonitoredClauseProgress,
    action: &MonitoredAction,
    facts: &Facts,
) -> bool {
    let unmade = |action: &MonitoredAction| {
        matches!(action, MonitoredAction::CloseActionRound(close) if close.unfulfilled_duties.iter()
            .any(|duty| duty.contract_id == contract_id && duty.clause_id == parts(clause).id))
    };
    let attacks = |fleet: bool, beneficiary: &str| {
        matches!(action, MonitoredAction::Attack(attack) if attack.target_controller == beneficiary
            && (attack.target_type == CharacterOrFleet::Fleet) == fleet)
    };
    match clause {
        MonitoredClause::NoCharacterAttack(clause) => attacks(false, &clause.beneficiary_seat),
        MonitoredClause::NoFleetAttack(clause) => attacks(true, &clause.beneficiary_seat),
        MonitoredClause::NoOpposition(clause) => {
            matches!(action, MonitoredAction::Oppose(oppose) if oppose.initiator_seat == clause.beneficiary_seat)
        }
        MonitoredClause::NoWar(clause) => {
            matches!(action, MonitoredAction::War(war) if war.affected_seats.contains(&clause.beneficiary_seat))
        }
        MonitoredClause::NoTargetedConflict(clause) => {
            matches!(action, MonitoredAction::InitiateConflict(conflict)
                if conflict.target_seats.contains(&clause.beneficiary_seat)
                    && clause.types.as_ref().is_none_or(|types| types.contains(&conflict.r#type)))
        }
        MonitoredClause::Commit(commit) => {
            if let MonitoredAction::AbandonEntryDuty(exit) = action {
                let expires = matches!(&commit.until, MonitoredEnd::EntryLeaves(end) if end.entry == exit.entry);
                commit.entry == exit.entry && !expires
            } else {
                unmade(action)
            }
        }
        MonitoredClause::Support(_) => unmade(action),
        MonitoredClause::Vote(vote) => {
            let MonitoredAction::CastVote(cast) = action else { return false };
            if vote.ballot_id != cast.ballot_id
                || !vote.entitlement_ids.contains(&cast.entitlement_id)
                || vote.option_id == cast.option_id
            {
                return false;
            }
            let supplied: f64 = progress.vote_units.iter().flatten().map(|unit| unit.votes.0).sum();
            let remaining: i64 = facts.ballots.iter().find(|ballot| ballot.id == vote.ballot_id)
                .map_or(0, |ballot| {
                    ballot.entitlements.iter().filter(|unit| {
                        unit.id != cast.entitlement_id
                            && vote.entitlement_ids.contains(&unit.id)
                            && unit.controller_seat == vote.obligated_seat
                            && unit.option_ids.contains(&vote.option_id)
                    }).map(|unit| unit.remaining_votes).sum()
                });
            matches!(vote.votes, MonitoredClauseVoteVotes::Literal(_))
                || supplied + (remaining as f64) < progress.required_votes.unwrap_or(0) as f64
        }
    }
}

/// The warning a voluntary breach must be confirmed against.
const BREACH_WARNING: &str = "Confirming ends both parties' future obligations and loses 2 influence per affected deal, at most once per player per deal including earlier inability losses.";

/// The assessment of a voluntary action; `None` allows it.
pub(crate) fn assessment(
    state: &MonitoredDealState,
    actor: &str,
    action: &MonitoredAction,
    facts: &Facts,
) -> EngineResult<Option<MonitoredBreachAssessment>> {
    let matches = assess(state, actor, action, facts)?;
    if matches.is_empty() {
        return Ok(None);
    }
    let mut affected = Vec::new();
    for (id, _) in &matches {
        let contract = state.contracts.iter().find(|contract| contract.id == *id)
            .ok_or(EngineError::Invariant("a breached contract is missing"))?;
        let penalties: Vec<_> = contract.penalties.iter().map(|penalty| &penalty.id).collect();
        affected.push(json!({"id": id, "fingerprint": contract.fingerprint, "penalties": penalties}));
    }
    let matches: Vec<_> = matches.into_iter()
        .map(|(contract_id, clause_ids)| MonitoredBreachMatch { contract_id, clause_ids }).collect();
    let key = fingerprint(&json!({
        "policy": POLICY_VERSION, "action": to_value(action)?,
        "at": {"turn": facts.clock.turn, "phase": facts.clock.phase},
        "matches": to_value(&matches)?, "contracts": affected,
    }));
    Ok(Some(MonitoredBreachAssessment {
        kind: crate::model::MonitoredBreachAssessmentKind::RequiresConfirmation,
        key, actor: actor.to_owned(), matches, warning: BREACH_WARNING.to_owned(),
    }))
}

// ts: confirmMonitoredBreach
pub(crate) fn confirm_breach(
    state: &MonitoredDealState,
    actor: &str,
    action: &MonitoredAction,
    key: &str,
    facts: &Facts,
) -> EngineResult<Reduction> {
    let assessment = assessment(state, actor, action, facts)?.filter(|found| found.key == key)
        .ok_or_else(|| rejected("The monitored breach warning is stale; reassess this exact native action."))?;
    let mut result = reduction(state);
    for found in &assessment.matches {
        let contract = result.state.contracts.iter_mut().find(|contract| contract.id == found.contract_id)
            .ok_or(EngineError::Invariant("a breached contract is missing"))?;
        penalty(&mut result.effects, contract, actor, BreachOrInability::Breach, &found.clause_ids, &facts.clock);
        end_contract(&mut result.effects, contract, "confirmed-voluntary-breach");
    }
    Ok(result)
}

// ts: assessMonitoredAction
/// The contracts a voluntary action would breach, as `(contractId, clauseIds)` in TypeScript's
/// sorted order. Empty means the action is allowed.
fn assess(
    state: &MonitoredDealState,
    actor: &str,
    action: &MonitoredAction,
    facts: &Facts,
) -> EngineResult<Vec<(String, Vec<String>)>> {
    let mut matches: Vec<(String, Vec<String>)> = Vec::new();
    for (contract, clause, progress) in active_clauses(state, actor, facts)? {
        if !breaches(&contract.id, clause, progress, action, facts) {
            continue;
        }
        let id = parts(clause).id.to_owned();
        match matches.iter_mut().find(|(held, _)| *held == contract.id) {
            Some((_, ids)) => ids.push(id),
            None => matches.push((contract.id.clone(), vec![id])),
        }
    }
    let collatable = matches
        .iter()
        .all(|(id, _)| js::locale_compare(id, id).is_some());
    if !collatable {
        return Err(EngineError::Invariant(
            "assessMonitoredAction: contract IDs are ASCII, which always collates",
        ));
    }
    matches.sort_by(|(a, _), (b, _)| js::locale_compare(a, b).unwrap_or(std::cmp::Ordering::Equal));
    for (_, ids) in &mut matches {
        ids.sort_by(|a, b| js::compare_utf16(a, b));
    }
    Ok(matches)
}

// ---- Validation --------------------------------------------------------------------------------------

/// `exact(value, keys, errors, path)`.
fn exact(value: &Map<String, Value>, keys: &[&str], errors: &mut Vec<String>, path: &str) {
    for key in value.keys() {
        if !keys.contains(&key.as_str()) {
            errors.push(format!("{path}: unsupported field {key}."));
        }
    }
}

/// `integer(value, min)`: a safe integer at least `min`.
fn integer(value: Option<&Value>, min: f64) -> Option<f64> {
    value.and_then(Value::as_f64).filter(|number| {
        number.fract() == 0.0 && number.abs() <= MAX_SAFE_INTEGER && *number >= min
    })
}

/// `text(value)`: a nonempty string.
fn text(value: Option<&Value>) -> Option<&str> {
    value.and_then(Value::as_str).filter(|text| !text.is_empty())
}

/// `entryValid`.
fn entry_ref(value: Option<&Value>) -> Option<(&str, i64)> {
    let object = value?.as_object()?;
    if !object.keys().all(|key| key == "id" || key == "generation") {
        return None;
    }
    let generation = integer(object.get("generation"), 0.0)?;
    let generation = safe_integer(generation, "generation").ok()?;
    Some((text(object.get("id"))?, generation))
}

/// `facts.activeSeats.includes(String(value))`.
fn active_by_string(value: Option<&Value>, facts: &Facts) -> EngineResult<bool> {
    Ok(facts.active(&js_string(value)?))
}

fn types_valid(value: &Value) -> bool {
    value.as_array().is_some_and(|types| {
        !types.is_empty()
            && types.iter().all(|entry| {
                entry
                    .as_str()
                    .is_some_and(|entry| CONFLICT_TYPES.contains(&entry))
            })
    })
}

/// `selectorValid`.
fn selector_valid(
    value: Option<&Value>,
    facts: &Facts,
    errors: &mut Vec<String>,
    path: &str,
) -> EngineResult<bool> {
    let Some(value) = value.and_then(Value::as_object) else {
        errors.push(format!("{path}: conflict selector is required."));
        return Ok(false);
    };
    match value.get("kind").and_then(Value::as_str) {
        Some("exact") => {
            exact(value, &["kind", "conflictId"], errors, path);
            let live = text(value.get("conflictId")).is_some_and(|id| {
                facts.conflicts.iter().any(|conflict| {
                    conflict.id == id && conflict.status == ConflictStateStatus::Initiated
                })
            });
            if !live {
                errors.push(format!("{path}: select an active public conflict."));
            }
        }
        Some("next") => {
            exact(
                value,
                &["kind", "initiatorSeat", "types", "targetSeat"],
                errors,
                path,
            );
            if !active_by_string(value.get("initiatorSeat"), facts)? {
                errors.push(format!("{path}: invalid initiator."));
            }
            if value.get("types").is_some_and(|types| !types_valid(types)) {
                errors.push(format!("{path}: invalid conflict types."));
            }
            if let Some(target) = value.get("targetSeat")
                && !active_by_string(Some(target), facts)?
            {
                errors.push(format!("{path}: invalid target faction."));
            }
        }
        Some(_) | None => errors.push(format!("{path}: unsupported conflict selector.")),
    }
    Ok(true)
}

fn condition_errors(
    clause: &Map<String, Value>,
    facts: &Facts,
    errors: &mut Vec<String>,
    path: &str,
) -> EngineResult<()> {
    let Some(condition) = clause.get("condition") else {
        return Ok(());
    };
    let Some(condition) = condition.as_object() else {
        errors.push(format!("{path}: invalid activation condition."));
        return Ok(());
    };
    match condition.get("kind").and_then(Value::as_str) {
        Some("clause-fulfilled") => {
            exact(condition, &["kind", "clauseId"], errors, path);
            let named = text(condition.get("clauseId")).is_some()
                && condition.get("clauseId") != clause.get("id");
            if !named {
                errors.push(format!("{path}: invalid dependency."));
            }
        }
        Some("public-event") => {
            exact(condition, &["kind", "event"], errors, path);
            let Some(event) = condition.get("event").and_then(Value::as_object) else {
                errors.push(format!("{path}: a supported public event is required."));
                return Ok(());
            };
            match event.get("kind").and_then(Value::as_str) {
                Some("entry-left") => {
                    exact(event, &["kind", "entry"], errors, path);
                    if !entry_ref(event.get("entry"))
                        .is_some_and(|(id, generation)| facts.public_entry(id, generation))
                    {
                        errors.push(format!("{path}: invalid public entry condition."));
                    }
                }
                Some("war-started") => {
                    exact(event, &["kind", "parties"], errors, path);
                    let valid = match event.get("parties").and_then(Value::as_array) {
                        Some(parties) => {
                            let strings: Vec<&str> =
                                parties.iter().filter_map(Value::as_str).collect();
                            matches!(strings.as_slice(), [first, second]
                                if parties.len() == 2 && first != second
                                    && facts.active(first) && facts.active(second))
                        }
                        None => false,
                    };
                    if !valid {
                        errors.push(format!("{path}: invalid war endpoints."));
                    }
                }
                Some("turn-started") => {
                    exact(event, &["kind", "turn"], errors, path);
                    if integer(event.get("turn"), facts.clock.turn as f64).is_none() {
                        errors.push(format!("{path}: invalid activation turn."));
                    }
                }
                Some("conflict-initiated") => {
                    exact(event, &["kind", "selector"], errors, path);
                    let selector = event.get("selector");
                    if selector_valid(selector, facts, errors, path)?
                        && selector
                            .and_then(|selector| selector.get("kind"))
                            .and_then(Value::as_str)
                            != Some("next")
                    {
                        errors.push(format!(
                            "{path}: public condition needs a next-conflict selector."
                        ));
                    }
                }
                Some(_) | None => errors.push(format!("{path}: unsupported public condition.")),
            }
        }
        Some(_) | None => errors.push(format!("{path}: unsupported activation condition.")),
    }
    Ok(())
}

fn clause_errors(
    clause: &Map<String, Value>,
    parties: [&str; 2],
    ids: &mut Vec<String>,
    facts: &Facts,
    errors: &mut Vec<String>,
) -> EngineResult<()> {
    // `clause ${clause.id ?? "?"}`
    let label = match clause.get("id") {
        None | Some(Value::Null) => "?".to_owned(),
        id => js_string(id)?,
    };
    let path = format!("clause {label}");
    // `fields[clause.kind]` keys by String(kind); the kind comparisons below match only strings.
    let (kind, key) = match clause.get("kind") {
        Some(Value::String(kind)) => (kind.as_str(), kind.clone()),
        None => ("", "undefined".to_owned()),
        other => ("", js_string(other)?),
    };
    if PROTOTYPE_NAMES.contains(&key.as_str()) {
        // TypeScript spreads the inherited member, which is not iterable: a TypeError.
        return Err(EngineError::Invariant("validateMonitoredTerms: a clause kind naming an Object member"));
    }
    let extra: &[&str] = match key.as_str() {
        "support" => &["conflict", "minimum", "existingContributions"],
        "commit" => &["conflict", "entry"],
        "vote" => &["ballotId", "entitlementIds", "optionId", "votes"],
        "no-targeted-conflict" => &["types"],
        _ => &[],
    };
    let mut fields = vec![
        "id",
        "obligatedSeat",
        "beneficiarySeat",
        "kind",
        "until",
        "condition",
        "recurrence",
    ];
    fields.extend_from_slice(extra);
    exact(clause, &fields, errors, &path);
    let id = text(clause.get("id"));
    if id.is_none_or(|id| ids.iter().any(|held| held == id)) {
        errors.push(format!("{path}: a unique nonempty ID is required."));
    }
    if let Some(id) = clause.get("id").and_then(Value::as_str) {
        ids.push(id.to_owned());
    }
    let obligated = clause.get("obligatedSeat").and_then(Value::as_str);
    let beneficiary = clause.get("beneficiarySeat").and_then(Value::as_str);
    let party = |seat: Option<&str>| seat.is_some_and(|seat| parties.contains(&seat));
    if !party(obligated) || !party(beneficiary) || obligated == beneficiary {
        errors.push(format!(
            "{path}: obligation and beneficiary must be the two parties."
        ));
    }
    if !PROHIBITIONS.contains(&kind) && !["support", "commit", "vote"].contains(&kind) {
        errors.push(format!("{path}: unsupported clause kind."));
    }
    let end = clause.get("until").and_then(Value::as_object);
    match end {
        None => errors.push(format!("{path}: an explicit end is required.")),
        Some(end) => match end.get("kind").and_then(Value::as_str) {
            Some("turn") => {
                exact(end, &["kind", "turn"], errors, &path);
                if integer(end.get("turn"), facts.clock.turn as f64).is_none() {
                    errors.push(format!("{path}: invalid inclusive final turn."));
                }
            }
            Some("entry-leaves") => {
                exact(end, &["kind", "entry"], errors, &path);
                if !entry_ref(end.get("entry"))
                    .is_some_and(|(id, generation)| facts.public_entry(id, generation))
                {
                    errors.push(format!("{path}: expiry must bind a current public entry."));
                }
            }
            Some("match") => exact(end, &["kind"], errors, &path),
            Some(_) | None => errors.push(format!("{path}: unsupported end condition.")),
        },
    }
    if let Some(recurrence) = clause.get("recurrence") {
        let valid = recurrence.as_object().and_then(|object| {
            let first = integer(object.get("firstTurn"), facts.clock.turn as f64)?;
            let periods = integer(object.get("periods"), 1.0)?;
            ((first + periods - 1.0).abs() <= MAX_SAFE_INTEGER).then_some((object, first, periods))
        });
        match valid {
            None => errors.push(format!("{path}: invalid recurrence.")),
            Some((object, first, periods)) => {
                exact(object, &["firstTurn", "periods"], errors, &path);
                if let Some(end) = end
                    && end.get("kind").and_then(Value::as_str) == Some("turn")
                {
                    // `>` converts the final turn to a number: undefined is NaN, null 0.
                    let turn = match end.get("turn") {
                        Some(Value::Number(turn)) => turn.as_f64(),
                        None => None,
                        Some(Value::Null) => Some(0.0),
                        Some(Value::Bool(flag)) => Some(f64::from(u8::from(*flag))),
                        // A string, list or object converts through its string form.
                        Some(other) => Some(string_to_number(&js_string(Some(other))?)),
                    };
                    if turn.is_some_and(|turn| first + periods - 1.0 > turn) {
                        errors.push(format!("{path}: recurrence extends past its declared final turn."));
                    }
                }
            }
        }
    }
    condition_errors(clause, facts, errors, &path)?;
    if kind == "support" || kind == "commit" {
        selector_valid(clause.get("conflict"), facts, errors, &path)?;
    }
    let periods = clause
        .get("recurrence")
        .and_then(|recurrence| integer(recurrence.get("periods"), 0.0));
    if periods.is_some_and(|periods| periods > 1.0) {
        if kind == "vote" {
            errors.push(format!(
                "{path}: a fixed current ballot is one occurrence; recurring ballot selectors are unsupported."
            ));
        }
        if (kind == "support" || kind == "commit")
            && clause
                .get("conflict")
                .and_then(|conflict| conflict.get("kind"))
                .and_then(Value::as_str)
                != Some("next")
        {
            errors.push(format!(
                "{path}: multi-period cooperation requires a per-period next-conflict selector."
            ));
        }
    }
    if kind == "support"
        && (integer(clause.get("minimum"), 0.0).is_none()
            || !clause
                .get("existingContributions")
                .is_some_and(Value::is_boolean))
    {
        errors.push(format!(
            "{path}: minimum and existing-contribution policy are required."
        ));
    }
    if kind == "commit" {
        let entry = entry_ref(clause.get("entry")).and_then(|(id, generation)| {
            facts.entries.iter().find(|entry| {
                entry.id == id && entry.generation == generation && entry.in_play && entry.public
            })
        });
        if !entry.is_some_and(|entry| {
            obligated == Some(entry.controller_seat.as_str())
                && ["character", "fleet"].contains(&entry.r#type.as_str())
        }) {
            errors.push(format!(
                "{path}: select a public character/fleet entry controlled by the promisor."
            ));
        }
    }
    if kind == "no-targeted-conflict"
        && clause.get("types").is_some_and(|types| !types_valid(types))
    {
        errors.push(format!("{path}: invalid conflict categories."));
    }
    if kind == "vote" {
        vote_errors(clause, obligated, facts, errors, &path);
    }
    Ok(())
}

fn vote_errors(
    clause: &Map<String, Value>,
    obligated: Option<&str>,
    facts: &Facts,
    errors: &mut Vec<String>,
    path: &str,
) {
    let field = |key: &str| clause.get(key).and_then(Value::as_str);
    let all = field("votes") == Some("all");
    let amount = integer(clause.get("votes"), 0.0);
    let ballot = facts.ballots.iter().find(|ballot| field("ballotId") == Some(ballot.id.as_str()) && ballot.open);
    let ids: &[Value] = clause.get("entitlementIds").and_then(Value::as_array).map_or(&[], Vec::as_slice);
    let mut remaining = 0;
    let legal = ballot.is_some_and(|ballot| {
        let Some(option) = field("optionId").filter(|option| ballot.option_ids.iter().any(|id| id == option)) else {
            return false;
        };
        !ids.is_empty()
            && ids.iter().enumerate().all(|(index, id)| {
                let unit = ballot.entitlements.iter().find(|unit| {
                    id.as_str() == Some(unit.id.as_str())
                        && obligated == Some(unit.controller_seat.as_str())
                        && unit.remaining_votes > 0
                        && unit.option_ids.iter().any(|id| id == option)
                });
                !ids.iter().take(index).any(|prior| prior == id) && unit.is_some()
            })
            && {
                remaining = ballot.entitlements.iter()
                    .filter(|unit| ids.iter().any(|id| id.as_str() == Some(unit.id.as_str())))
                    .map(|unit| unit.remaining_votes).sum();
                all || amount.is_some()
            }
    });
    if !legal {
        errors.push(format!(
            "{path}: select a current legal ballot, controlled entitlement, option and vote quantity."
        ));
    } else if !all && amount.is_some_and(|amount| amount > remaining as f64) {
        errors.push(format!("{path}: promised quantity exceeds these remaining entitlements."));
    }
}

fn unique(errors: Vec<String>) -> Vec<String> {
    let mut seen: Vec<String> = Vec::new();
    for error in errors {
        if !seen.contains(&error) {
            seen.push(error);
        }
    }
    seen
}

/// A vote clause's `(first, last)` turns for the conflicting-option check.
fn vote_interval(clause: &ClauseParts<'_>, turn: i64) -> (f64, f64) {
    let first = clause.recurrence.map_or(turn as f64, |(first, _)| first);
    let until = match clause.until {
        MonitoredEnd::Turn(end) => end.turn as f64,
        MonitoredEnd::Match(_) | MonitoredEnd::EntryLeaves(_) => f64::INFINITY,
    };
    let recurrence = clause
        .recurrence
        .map_or(f64::INFINITY, |(first, periods)| first + periods - 1.0);
    (first, js::min(until, recurrence))
}

// ts: validateMonitoredTerms
pub fn validate_terms(
    terms: Option<&Value>,
    facts: &Facts,
    state: &MonitoredDealState,
) -> EngineResult<Vec<String>> {
    let Some(object) = terms.and_then(Value::as_object) else {
        return Ok(vec!["Terms must be a structured object.".to_owned()]);
    };
    let mut errors = Vec::new();
    exact(object, &["parties", "clauses"], &mut errors, "terms");
    let parties: Vec<&str> = object
        .get("parties")
        .and_then(Value::as_array)
        .filter(|parties| parties.len() == 2)
        .map(|parties| {
            parties
                .iter()
                .filter_map(Value::as_str)
                .filter(|seat| !seat.is_empty() && facts.active(seat))
                .collect()
        })
        .unwrap_or_default();
    let [first, second] = parties.as_slice() else {
        errors.push("Two distinct active parties are required.".to_owned());
        return Ok(errors);
    };
    if first == second {
        errors.push("Two distinct active parties are required.".to_owned());
        return Ok(errors);
    }
    let Some(clauses) = object
        .get("clauses")
        .and_then(Value::as_array)
        .filter(|clauses| !clauses.is_empty())
    else {
        errors.push("At least one supported clause is required.".to_owned());
        return Ok(errors);
    };
    let mut ids = Vec::new();
    for clause in clauses {
        match clause.as_object() {
            Some(clause) => {
                clause_errors(clause, [first, second], &mut ids, facts, &mut errors)?;
            }
            None => errors.push("Every clause must be an object.".to_owned()),
        }
    }
    if !errors.is_empty() {
        return Ok(unique(errors));
    }
    let typed: MonitoredTerms = literal(Value::Object(object.clone()))?;
    for clause in &typed.clauses {
        let mut visited = vec![parts(clause).id];
        let mut current = clause;
        while let Some(MonitoredCondition::ClauseFulfilled(condition)) = parts(current).condition {
            let parent = typed
                .clauses
                .iter()
                .find(|candidate| parts(candidate).id == condition.clause_id);
            match parent {
                Some(parent) if !prohibition(parent) && !visited.contains(&parts(parent).id) => {
                    visited.push(parts(parent).id);
                    current = parent;
                }
                Some(_) | None => {
                    errors.push(format!(
                        "clause {}: dependency must be acyclic and name a positive duty.",
                        parts(clause).id
                    ));
                    break;
                }
            }
        }
    }
    let all: Vec<&MonitoredClause> = state
        .contracts
        .iter()
        .filter(|contract| {
            contract.status == MonitoredContractStatus::Active && !contract.reversed
        })
        .flat_map(|contract| contract.terms.clauses.iter())
        .chain(typed.clauses.iter())
        .collect();
    for (index, a) in all.iter().enumerate() {
        for b in all.iter().skip(index + 1) {
            let (left, right) = (parts(a), parts(b));
            let (a_start, a_end) = vote_interval(&left, facts.clock.turn);
            let (b_start, b_end) = vote_interval(&right, facts.clock.turn);
            if left.obligated_seat != right.obligated_seat || a_end < b_start || b_end < a_start {
                continue;
            }
            // These promise completed actions, not maintained simultaneous participation.
            if let (MonitoredClause::Vote(a), MonitoredClause::Vote(b)) = (a, b)
                && a.ballot_id == b.ballot_id
                && a.option_id != b.option_id
                && a.entitlement_ids
                    .iter()
                    .any(|id| b.entitlement_ids.contains(id))
            {
                errors.push(
                    "The same voting entitlement cannot be promised to conflicting options."
                        .to_owned(),
                );
            }
        }
    }
    Ok(unique(errors))
}

// ---- Negotiation -------------------------------------------------------------------------------------

fn context_index(state: &MonitoredDealState, id: Option<&str>) -> EngineResult<usize> {
    state
        .contexts
        .iter()
        .position(|context| Some(context.id.as_str()) == id)
        .ok_or_else(|| rejected("Unknown Monitored Deal authorization."))
}

fn context_at(state: &MonitoredDealState, index: usize) -> EngineResult<&MonitoredContext> {
    state
        .contexts
        .get(index)
        .ok_or(EngineError::Invariant("a monitored context index is stale"))
}

fn context_live(context: &MonitoredContext, facts: &Facts) -> bool {
    matches!(
        context.status,
        MonitoredContextStatus::Available | MonitoredContextStatus::Drafting
    ) && context.expires_turn == facts.clock.turn
        && facts.active(&context.proposer_seat)
}

fn draft_for<'s>(state: &'s MonitoredDealState, context_id: &str) -> Option<&'s MonitoredDraft> {
    state
        .drafts
        .iter()
        .find(|draft| draft.context_id == context_id)
}

fn in_audience(draft: &MonitoredDraft, seat: &str) -> bool {
    draft.audience.0 == seat || draft.audience.1 == seat
}

/// `value === number` for a JSON argument.
fn equals_number(value: Option<&Value>, number: i64) -> bool {
    value.and_then(Value::as_f64) == Some(number as f64)
}

fn sorted_pair(first: &str, second: &str) -> Vec<String> {
    let mut pair = vec![first.to_owned(), second.to_owned()];
    pair.sort_by(|a, b| js::compare_utf16(a, b));
    pair
}

// ts: createMonitoredContext
pub(crate) fn create_context(
    state: &MonitoredDealState,
    context: MonitoredContext,
) -> EngineResult<Reduction> {
    if state.contexts.iter().any(|entry| {
        entry.id == context.id || entry.source.source_play_id == context.source.source_play_id
    }) {
        return Err(rejected("This event play already has a monitored context."));
    }
    // `integer(value, min)`: a safe integer of at least `min`.
    let safe = |value: i64, min: i64| value >= min && (value as f64).abs() <= MAX_SAFE_INTEGER;
    let source = &context.source;
    if context.id.is_empty()
        || context.proposer_seat.is_empty()
        || source.source_id.is_empty()
        || source.source_play_id.is_empty()
        || source.monitor.id.is_empty()
        || !safe(source.monitor.generation, 0)
        || !safe(source.source_generation, 0)
        || !safe(source.rotation_sequence, 1)
        || context.status != MonitoredContextStatus::Available
        || context.expires_turn != context.created_at.turn
    {
        return Err(rejected("Invalid Monitored Deal source provenance."));
    }
    let mut result = reduction(state);
    result.state.contexts.push(context);
    Ok(result)
}

// ts: closeMonitoredContext
pub(crate) fn close(
    state: &MonitoredDealState,
    actor: &str,
    context_id: Option<&str>,
    reason: &str,
) -> EngineResult<Reduction> {
    let index = context_index(state, context_id)?;
    let original = context_at(state, index)?;
    let audience = draft_for(state, &original.id).is_some_and(|draft| in_audience(draft, actor));
    if actor != original.proposer_seat && !audience {
        return Err(rejected("Only a monitored party may close this draft."));
    }
    if !matches!(
        original.status,
        MonitoredContextStatus::Available
            | MonitoredContextStatus::Drafting
            | MonitoredContextStatus::Reversed
    ) {
        return Err(rejected("This monitored negotiation is already closed."));
    }
    let mut result = reduction(state);
    close_context(&mut result.state, &original.id, reason);
    Ok(result)
}

// ts: reviseMonitoredDraft
pub(crate) fn revise(
    state: &MonitoredDealState,
    actor: &str,
    context_id: Option<&str>,
    terms: Option<&Value>,
    facts: &Facts,
    expected_revision: Option<&Value>,
) -> EngineResult<Reduction> {
    let index = context_index(state, context_id)?;
    let context = context_at(state, index)?;
    let old = draft_for(state, &context.id);
    if !context_live(context, facts) {
        return Err(rejected("This Monitored Deal authorization has expired."));
    }
    let stale = match old {
        Some(old) => !in_audience(old, actor) || !equals_number(expected_revision, old.revision),
        None => {
            actor != context.proposer_seat
                || expected_revision.is_some() && !equals_number(expected_revision, 0)
        }
    };
    if stale {
        return Err(rejected("The monitored revision is stale or unauthorized."));
    }
    let errors = validate_terms(terms, facts, state)?;
    if !errors.is_empty() {
        return Err(EngineError::Rejected(errors.join(" ")));
    }
    let raw = terms.ok_or(EngineError::Invariant("validated terms are missing"))?;
    let typed: MonitoredTerms = literal(raw.clone())?;
    let (first, second) = (typed.parties.0.as_str(), typed.parties.1.as_str());
    let party = |seat: &str| seat == first || seat == second;
    let changed = old.is_some_and(|old| {
        sorted_pair(&old.audience.0, &old.audience.1) != sorted_pair(first, second)
    });
    if !party(actor) || !party(&context.proposer_seat) || changed {
        return Err(rejected("Counteroffers must retain the same two parties."));
    }
    let revision = old.map_or(0, |old| old.revision) + 1;
    if revision as f64 > MAX_SAFE_INTEGER {
        return Err(rejected("Monitored revision overflow."));
    }
    let draft = MonitoredDraft {
        id: format!("{}:draft", context.id),
        context_id: context.id.clone(),
        revision,
        fingerprint: fingerprint(raw),
        author_seat: actor.to_owned(),
        audience: typed.parties.clone(),
        terms: typed,
        accepted_by: Vec::new(),
    };
    let context_id = context.id.clone();
    let mut result = reduction(state);
    result
        .state
        .drafts
        .retain(|entry| entry.context_id != context_id);
    result.state.drafts.push(draft);
    if let Some(context) = result.state.contexts.get_mut(index) {
        context.status = MonitoredContextStatus::Drafting;
    }
    Ok(result)
}

/// `initialProgress`.
fn initial_progress(
    clause: &MonitoredClause,
    facts: &Facts,
) -> EngineResult<MonitoredClauseProgress> {
    let view = parts(clause);
    let active = view.condition.is_none() && within_period(&view, facts.clock.turn);
    let period = js::max(0.0, period_at(&view, facts.clock.turn));
    let required_votes = match clause {
        MonitoredClause::Vote(vote) => match &vote.votes {
            MonitoredClauseVoteVotes::Number(votes) => Some(safe_integer(votes.0, "requiredVotes")?),
            MonitoredClauseVoteVotes::Literal(_) => {
                let ballot = facts.ballots.iter().find(|ballot| ballot.id == vote.ballot_id)
                    .ok_or(EngineError::Invariant("the promised ballot is closed"))?;
                Some(ballot.entitlements.iter().filter(|unit| vote.entitlement_ids.contains(&unit.id))
                    .map(|unit| unit.remaining_votes).sum())
            }
        },
        MonitoredClause::NoCharacterAttack(_)
        | MonitoredClause::NoFleetAttack(_)
        | MonitoredClause::NoOpposition(_)
        | MonitoredClause::NoWar(_)
        | MonitoredClause::NoTargetedConflict(_)
        | MonitoredClause::Support(_)
        | MonitoredClause::Commit(_) => None,
    };
    Ok(MonitoredClauseProgress {
        clause_id: view.id.to_owned(),
        period: safe_integer(period, "period")?,
        status: if active {
            MonitoredProgressStatus::Due
        } else {
            MonitoredProgressStatus::Waiting
        },
        activated_at: active.then(|| facts.clock.clone()),
        selected_conflict_id: None,
        selected_at_sequence: None,
        fulfilled_at: None,
        reason: None,
        required_votes,
        vote_units: None,
    })
}

// ts: acceptMonitoredDraft
pub(crate) fn accept(
    state: &MonitoredDealState,
    actor: &str,
    context_id: Option<&str>,
    revision: Option<&Value>,
    given: Option<&Value>,
    facts: &Facts,
) -> EngineResult<Reduction> {
    let index = context_index(state, context_id)?;
    let context = context_at(state, index)?;
    let stale = || rejected("The monitored acceptance is stale or unauthorized.");
    let draft = draft_for(state, &context.id).ok_or_else(stale)?;
    let given = given.and_then(Value::as_str);
    if !context_live(context, facts)
        || !equals_number(revision, draft.revision)
        || given != Some(draft.fingerprint.as_str())
        || !in_audience(draft, actor)
    {
        return Err(stale());
    }
    let errors = validate_terms(Some(&to_value(&draft.terms)?), facts, state)?;
    if !errors.is_empty() {
        return Err(EngineError::Rejected(errors.join(" ")));
    }
    let revision = draft.revision;
    let fingerprint = draft.fingerprint.clone();
    let context_id = context.id.clone();
    let source = context.source.clone();
    let mut result = reduction(state);
    let updated = result
        .state
        .drafts
        .iter_mut()
        .find(|draft| draft.context_id == context_id)
        .ok_or(EngineError::Invariant("a monitored draft is missing"))?;
    if !updated.accepted_by.iter().any(|seat| seat == actor) {
        updated.accepted_by.push(actor.to_owned());
    }
    let agreed = [&updated.audience.0, &updated.audience.1]
        .into_iter()
        .all(|seat| updated.accepted_by.contains(seat));
    if !agreed {
        return Ok(result);
    }
    let terms = updated.terms.clone();
    let progress = terms
        .clauses
        .iter()
        .map(|clause| initial_progress(clause, facts))
        .collect::<EngineResult<Vec<_>>>()?;
    let contract = literal(json!({
        "id": format!("{context_id}:contract"),
        "contextId": context_id,
        "policyVersion": POLICY_VERSION,
        "source": to_value(&source)?,
        "revision": revision,
        "fingerprint": fingerprint,
        "terms": to_value(&terms)?,
        "acceptedAt": to_value(&facts.clock)?,
        "audience": "public",
        "status": "active",
        "reversed": false,
        "progress": to_value(&progress)?,
        "fulfillments": [],
        "penalties": [],
    }))?;
    result.state.contracts.push(contract);
    if let Some(context) = result.state.contexts.get_mut(index) {
        context.status = MonitoredContextStatus::Accepted;
    }
    result
        .state
        .drafts
        .retain(|draft| draft.context_id != context_id);
    Ok(result)
}

/// A clause's `entry`, for the fulfillment menu.
pub(crate) fn commit_entry(clause: &MonitoredClause) -> Option<&MonitoredEntryRef> {
    match clause {
        MonitoredClause::Commit(commit) => Some(&commit.entry),
        MonitoredClause::NoCharacterAttack(_)
        | MonitoredClause::NoFleetAttack(_)
        | MonitoredClause::NoOpposition(_)
        | MonitoredClause::NoWar(_)
        | MonitoredClause::NoTargetedConflict(_)
        | MonitoredClause::Support(_)
        | MonitoredClause::Vote(_) => None,
    }
}

/// `Number(text)`: trimmed, empty is 0, `0x`/`0o`/`0b` integers, `Infinity`, else a decimal or NaN.
pub(super) fn string_to_number(text: &str) -> f64 {
    let trimmed = text.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    if trimmed.is_empty() {
        return 0.0;
    }
    let radix = match trimmed.get(..2) {
        Some("0x" | "0X") => Some(16),
        Some("0o" | "0O") => Some(8),
        Some("0b" | "0B") => Some(2),
        _ => None,
    };
    if let Some(radix) = radix {
        let digits = trimmed.get(2..).unwrap_or_default();
        return u128::from_str_radix(digits, radix).map_or(f64::NAN, |value| value as f64);
    }
    let (sign, rest) = match trimmed.strip_prefix('-') {
        Some(rest) => (-1.0, rest),
        None => (1.0, trimmed.strip_prefix('+').unwrap_or(trimmed)),
    };
    if rest == "Infinity" {
        return sign * f64::INFINITY;
    }
    if !rest.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '+' | '-')) {
        return f64::NAN;
    }
    rest.parse::<f64>().map_or(f64::NAN, |value| sign * value)
}

#[cfg(test)]
#[path = "monitored_contracts_tests.rs"]
mod tests;
