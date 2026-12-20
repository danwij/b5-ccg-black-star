//! Ports of `packages/engine-kernel/src/monitored-contracts.test.ts` ("owner Monitored
//! structured-policy reducer"). Inputs mirror the TypeScript fixtures; expectations are its
//! assertions.

use super::*;
use crate::model::{MonitoredBreachMatch, MonitoredContractAudience};

type Res<T> = Result<T, Box<dyn std::error::Error>>;

const A: &str = "human";
const B: &str = "narn";
const C: &str = "minbari";

fn facts_at(turn: i64, sequence: i64) -> Res<Facts> {
    // TypeScript entitlements omit `optionIds` and read `optionIds ?? ballot.optionIds`; the Rust
    // fact requires it, so each carries the ballot's options.
    Ok(Facts::from_value(json!({
        "clock": {"turn": turn, "sequence": sequence, "phase": "action"}, "activeSeats": [A, B, C],
        "entries": [
            {"id": "speaker", "generation": 1, "controllerSeat": A, "type": "character", "public": true, "inPlay": true},
            {"id": "agenda", "generation": 2, "controllerSeat": B, "type": "agenda", "public": true, "inPlay": true}],
        "conflicts": [
            {"id": "c1", "initiatorSeat": B, "type": "diplomacy", "targetSeats": [A], "status": "initiated", "initiatedTurn": turn, "initiatedSequence": 1},
            {"id": "c2", "initiatorSeat": B, "type": "untyped", "targetSeats": [A], "status": "initiated", "initiatedTurn": turn, "initiatedSequence": 2}],
        "ballots": [{"id": "ballot", "open": true, "optionIds": ["yes", "no"], "entitlements": [
            {"id": "foreign-ballot", "seat": B, "controllerSeat": A, "votes": 3, "remainingVotes": 3, "optionIds": ["yes", "no"]},
            {"id": "own-ballot", "seat": A, "controllerSeat": A, "votes": 1, "remainingVotes": 1, "optionIds": ["yes", "no"]}]}],
    }))?)
}

fn facts() -> Res<Facts> {
    facts_at(3, 10)
}

fn context_value() -> Value {
    json!({"id": "ctx", "proposerSeat": A, "status": "available", "createdAt": {"turn": 3, "sequence": 10, "phase": "action"}, "expiresTurn": 3,
        "source": {"sourceId": "event", "sourceGeneration": 1, "sourcePlayId": "play1", "monitor": {"id": "monitor", "generation": 1}, "rotationSequence": 1}})
}

/// `{...value, ...extra}`.
fn with(mut value: Value, extra: Value) -> Value {
    if let (Some(object), Value::Object(extra)) = (value.as_object_mut(), extra) {
        object.extend(extra);
    }
    value
}

fn base(id: &str) -> Value {
    json!({"id": id, "obligatedSeat": A, "beneficiarySeat": B, "until": {"kind": "turn", "turn": 5}})
}

fn kind(id: &str, kind: &str) -> Value {
    with(base(id), json!({"kind": kind}))
}

fn terms(clauses: Vec<Value>) -> Value {
    json!({"parties": [A, B], "clauses": clauses})
}

fn support(id: &str, minimum: i64) -> Value {
    with(base(id), json!({"kind": "support", "conflict": {"kind": "exact", "conflictId": "c1"}, "minimum": minimum, "existingContributions": true}))
}

fn commit(id: &str, generation: i64, conflict: &str) -> Value {
    with(base(id), json!({"kind": "commit", "entry": {"id": "speaker", "generation": generation}, "conflict": {"kind": "exact", "conflictId": conflict}}))
}

fn vote(id: &str) -> Value {
    with(base(id), json!({"kind": "vote", "ballotId": "ballot", "entitlementIds": ["foreign-ballot"], "optionId": "yes", "votes": 3}))
}

fn attack() -> Value {
    json!({"actor": A, "actionFaction": C, "physicalController": B, "origin": "voluntary", "intentId": "attack:one", "kind": "attack",
        "targetType": "character", "targetController": B, "target": {"id": "victim", "generation": 1}})
}

fn empty() -> Res<MonitoredDealState> {
    Ok(serde_json::from_value(json!({"contexts": [], "drafts": [], "contracts": [], "processedEventIds": []}))?)
}

fn created() -> Res<MonitoredDealState> {
    Ok(create_context(&empty()?, serde_json::from_value(context_value())?)?.state)
}

fn rv(state: &MonitoredDealState, actor: &str, ctx: &str, clauses: Vec<Value>, f: &Facts) -> Res<MonitoredDealState> {
    Ok(revise(state, actor, Some(ctx), Some(&terms(clauses)), f, None)?.state)
}

fn acc(state: &MonitoredDealState, actor: &str, ctx: &str, revision: i64, given: &str, f: &Facts) -> Res<MonitoredDealState> {
    Ok(accept(state, actor, Some(ctx), Some(&json!(revision)), Some(&json!(given)), f)?.state)
}

fn accepted_with(clauses: Vec<Value>, f: &Facts) -> Res<MonitoredDealState> {
    let state = rv(&created()?, A, "ctx", clauses, f)?;
    let draft = state.drafts[0].clone();
    let state = acc(&state, A, "ctx", draft.revision, &draft.fingerprint, f)?;
    acc(&state, B, "ctx", draft.revision, &draft.fingerprint, f)
}

fn accepted(clauses: Vec<Value>) -> Res<MonitoredDealState> {
    accepted_with(clauses, &facts()?)
}

fn event(name: &str, kind: EventKind, sequence: i64, turn: i64) -> Event {
    let phase = if name == "support-evaluated" { "resolution" } else { "action" };
    Event { id: format!("{name}-{sequence}"), at: MonitoredClock { turn, sequence, phase: phase.to_owned() }, kind }
}

fn evaluated(contributions: &[(&str, f64, i64)]) -> Event {
    let contributions = contributions.iter()
        .map(|&(seat, amount, committed_at_sequence)| Contribution { seat: seat.to_owned(), amount, committed_at_sequence })
        .collect();
    event("support-evaluated", EventKind::SupportEvaluated { conflict_id: "c1".to_owned(), contributions }, 20, 3)
}

fn committed(generation: i64, conflict: &str, sequence: i64) -> Event {
    let entry = IdGeneration { id: "speaker".to_owned(), generation };
    event("committed", EventKind::Committed { actor: A.to_owned(), entry, conflict_id: conflict.to_owned(), support: true }, sequence, 3)
}

fn entry_left(id: &str, generation: i64, sequence: i64) -> Event {
    event("entry-left", EventKind::EntryLeft(IdGeneration { id: id.to_owned(), generation }), sequence, 3)
}

fn initiated(conflict: ConflictFact, sequence: i64, turn: i64) -> Event {
    event("conflict-initiated", EventKind::ConflictInitiated(conflict), sequence, turn)
}

/// `facts().conflicts[index]` with a new ID and initiation sequence.
fn conflict(index: usize, id: &str, sequence: i64) -> Res<ConflictFact> {
    let mut conflict = facts()?.conflicts[index].clone();
    conflict.id = id.to_owned();
    conflict.initiated_sequence = sequence;
    Ok(conflict)
}

fn obs(state: &MonitoredDealState, event: &Event, f: &Facts) -> Res<Reduction> {
    Ok(observe(state, event, f)?)
}

fn ssr(state: &MonitoredDealState, reversed: bool, f: &Facts) -> Res<Reduction> {
    Ok(set_source_reversed(state, "play1", reversed, f)?)
}

/// `assessMonitoredAction`, with the actor read from the action; `None` is `{kind: "allow"}`.
fn assess(state: &MonitoredDealState, action: &Value, f: &Facts) -> Res<Option<MonitoredBreachAssessment>> {
    let actor = action["actor"].as_str().ok_or("action has no actor")?;
    Ok(assessment(state, actor, &serde_json::from_value(action.clone())?, f)?)
}

fn confirm(state: &MonitoredDealState, action: &Value, key: &str, f: &Facts) -> Res<Reduction> {
    let actor = action["actor"].as_str().ok_or("action has no actor")?;
    Ok(confirm_breach(state, actor, &serde_json::from_value(action.clone())?, key, f)?)
}

fn warning_key(state: &MonitoredDealState, action: &Value, f: &Facts) -> Res<String> {
    Ok(assess(state, action, f)?.ok_or("warning missing")?.key)
}

/// `toThrow(word)`: a rejection whose message names `word`.
fn rejects<T>(result: Res<T>, word: &str) -> bool {
    matches!(result.map_err(|error| error.downcast_ref::<EngineError>().cloned()),
        Err(Some(EngineError::Rejected(message))) if message.contains(word))
}

fn losses(effects: &[Effect]) -> usize {
    effects.iter().filter(|effect| matches!(effect, Effect::InfluenceLoss { .. })).count()
}

fn kinds(effects: &[Effect]) -> Vec<&'static str> {
    effects.iter().map(|effect| match effect {
        Effect::InfluenceLoss { .. } => "influence-loss",
        Effect::ContractEnded { .. } => "contract-ended",
        Effect::PenaltyReversal { reversed: true, .. } => "reverse-penalty",
        Effect::PenaltyReversal { reversed: false, .. } => "restore-penalty",
    }).collect()
}

fn statuses(state: &MonitoredDealState) -> Vec<MonitoredProgressStatus> {
    state.contracts[0].progress.iter().map(|progress| progress.status).collect()
}

fn validate(terms: &Value, f: &Facts) -> Res<Vec<String>> {
    Ok(validate_terms(Some(terms), f, &empty()?)?)
}

#[test]
// ts: requires both parties to accept the same exact revision and retains private draft audience
fn requires_both_parties_accept_same_revision() -> Res<()> {
    let f = facts()?;
    let state = rv(&created()?, A, "ctx", vec![kind("clause", "no-character-attack")], &f)?;
    let first = state.drafts[0].clone();
    let state = acc(&state, A, "ctx", first.revision, &first.fingerprint, &f)?;
    assert!(state.contracts.is_empty());
    assert_eq!(state.drafts[0].audience, (A.to_owned(), B.to_owned()));
    let revised = revise(&state, B, Some("ctx"), Some(&terms(vec![kind("clause", "no-fleet-attack")])), &f, Some(&json!(1)))?.state;
    assert!(revised.drafts[0].accepted_by.is_empty());
    assert!(rejects(acc(&revised, A, "ctx", 1, &first.fingerprint, &f), "stale"));
    let draft = revised.drafts[0].clone();
    let state = acc(&revised, A, "ctx", draft.revision, &draft.fingerprint, &f)?;
    let state = acc(&state, B, "ctx", draft.revision, &draft.fingerprint, &f)?;
    assert_eq!(state.contracts[0].audience, MonitoredContractAudience::Public);
    assert!(state.drafts.is_empty());
    Ok(())
}

#[test]
// ts: suspends and restores the exact private revision and partial acceptance in the same Action Round
fn suspends_and_restores_private_revision() -> Res<()> {
    let f = facts()?;
    let state = rv(&created()?, A, "ctx", vec![kind("clause", "no-war")], &f)?;
    let draft = state.drafts[0].clone();
    let state = acc(&state, A, "ctx", draft.revision, &draft.fingerprint, &f)?;
    let expected = state.drafts[0].clone();
    let state = ssr(&state, true, &f)?.state;
    assert_eq!(state.contexts[0].status, MonitoredContextStatus::Reversed);
    assert_eq!(state.contexts[0].reversed_from, Some(MonitoredContextReversedFrom::Drafting));
    assert_eq!(state.drafts[0], expected);
    assert!(acc(&state, B, "ctx", draft.revision, &draft.fingerprint, &f).is_err());
    let state = ssr(&state, false, &facts_at(3, 11)?)?.state;
    assert_eq!(state.drafts[0], expected);
    assert_eq!(state.contexts[0].status, MonitoredContextStatus::Drafting);
    let state = acc(&state, B, "ctx", draft.revision, &draft.fingerprint, &f)?;
    assert_eq!(state.contracts.len(), 1);
    Ok(())
}

fn close_during_suspension(reason: &str) -> Res<()> {
    let f = facts()?;
    let state = rv(&created()?, A, "ctx", vec![kind("clause", "no-war")], &f)?;
    let state = ssr(&state, true, &f)?.state;
    let state = close(&state, B, Some("ctx"), reason)?.state;
    let state = ssr(&state, false, &f)?.state;
    assert_eq!(state.contexts[0].status, MonitoredContextStatus::Closed);
    assert!(state.drafts.is_empty());
    Ok(())
}

#[test]
// ts: permits rejected during suspension and never resurrects that consent
fn permits_rejected_during_suspension() -> Res<()> {
    close_during_suspension("rejected")
}

#[test]
// ts: permits abandoned during suspension and never resurrects that consent
fn permits_abandoned_during_suspension() -> Res<()> {
    close_during_suspension("abandoned")
}

#[test]
// ts: does not revive unused source authority after Action Round expiry or No
fn does_not_revive_unused_source_authority() -> Res<()> {
    let f = facts()?;
    let original = created()?;
    let state = ssr(&original, true, &f)?.state;
    let state = obs(&state, &event("action-round-closed", EventKind::ActionRoundClosed, 20, 3), &f)?.state;
    let state = ssr(&state, false, &f)?.state;
    assert_eq!(state.contexts[0].status, MonitoredContextStatus::Closed);
    let state = close(&original, A, Some("ctx"), "declined")?.state;
    let state = ssr(&state, true, &f)?.state;
    let state = ssr(&state, false, &f)?.state;
    assert_eq!(state.contexts[0].status, MonitoredContextStatus::Closed);
    Ok(())
}

#[test]
// ts: does not mutate drafts/state on unauthorized, forged or stale commands
fn does_not_mutate_on_unauthorized_forged_or_stale() -> Res<()> {
    let state = created()?;
    let before = state.clone();
    assert!(rv(&state, C, "ctx", vec![kind("clause", "no-war")], &facts()?).is_err());
    assert!(create_context(&state, serde_json::from_value(context_value())?).is_err());
    assert!(rejects(rv(&state, A, "ctx", vec![kind("clause", "no-war")], &facts_at(4, 10)?), "expired"));
    assert_eq!(state, before);
    Ok(())
}

#[test]
// ts: closes No/reject/unused authorization without an influence refund or contract
fn closes_without_refund_or_contract() -> Res<()> {
    let state = created()?;
    let declined = close(&state, A, Some("ctx"), "declined")?;
    assert_eq!(declined.state.contexts[0].status, MonitoredContextStatus::Closed);
    // TypeScript emits only `context-closed` effects; Rust drops that no-op effect, so none remain.
    assert!(declined.effects.is_empty());
    let ended = obs(&state, &event("action-round-closed", EventKind::ActionRoundClosed, 20, 3), &facts()?)?;
    assert_eq!(ended.state.contexts[0].status, MonitoredContextStatus::Closed);
    assert!(ended.state.contracts.is_empty());
    Ok(())
}

#[test]
// ts: supports all five independent prohibition families and directs by actor
fn supports_five_prohibition_families_by_actor() -> Res<()> {
    // The TS reducer also allowed mandatory and reversal origins here. Rust applies origin in Engine::monitored_check
    // (reversal is allowed, mandatory is observed as inability), which has no unit test yet.
    let pairs = [
        (kind("clause", "no-character-attack"), attack()),
        (kind("clause", "no-fleet-attack"), with(attack(), json!({"targetType": "fleet"}))),
        (kind("clause", "no-opposition"), json!({"actor": A, "origin": "voluntary", "intentId": "opp", "kind": "oppose", "conflictId": "c1", "initiatorSeat": B})),
        (kind("clause", "no-war"), json!({"actor": A, "origin": "voluntary", "intentId": "war", "kind": "war", "affectedSeats": [B, C]})),
        (with(kind("clause", "no-targeted-conflict"), json!({"types": ["untyped"]})),
            json!({"actor": A, "origin": "voluntary", "intentId": "cf", "kind": "initiate-conflict", "type": "untyped", "targetSeats": [C, B]})),
    ];
    let f = facts()?;
    for (clause, action) in pairs {
        let state = accepted(vec![clause])?;
        let before = state.clone();
        assert!(assess(&state, &action, &f)?.is_some());
        assert!(assess(&state, &with(action.clone(), json!({"actor": C})), &f)?.is_none());
        assert_eq!(state, before);
    }
    Ok(())
}

#[test]
// ts: warning/cancel does not spend; confirmed breach loses once and ends both future duties
fn confirmed_breach_loses_once_and_ends_duties() -> Res<()> {
    let other = with(base("other"), json!({"obligatedSeat": B, "beneficiarySeat": A, "kind": "no-war"}));
    let state = accepted(vec![kind("clause", "no-character-attack"), other])?;
    let before = state.clone();
    let key = warning_key(&state, &attack(), &facts()?)?;
    assert_eq!(state, before);
    let confirmed = confirm(&state, &attack(), &key, &facts_at(3, 11)?)?;
    assert_eq!(losses(&confirmed.effects), 1);
    assert!(confirmed.state.contracts[0].progress.iter().all(|p| p.status == MonitoredProgressStatus::Ended));
    assert!(assess(&confirmed.state, &attack(), &facts()?)?.is_none());
    assert!(rejects(confirm(&confirmed.state, &attack(), &key, &facts()?), "stale"));
    Ok(())
}

#[test]
// ts: does not conflate reused clause IDs belonging to independent monitored deals
fn does_not_conflate_reused_clause_ids() -> Res<()> {
    let f = facts()?;
    let clause = commit("clause-1", 1, "c1");
    let state = accepted(vec![clause.clone()])?;
    let source = with(context_value()["source"].clone(), json!({"sourcePlayId": "play2"}));
    let second = with(context_value(), json!({"id": "ctx2", "source": source}));
    let state = create_context(&state, serde_json::from_value(second)?)?.state;
    let state = rv(&state, A, "ctx2", vec![with(clause, json!({"conflict": {"kind": "exact", "conflictId": "c2"}}))], &f)?;
    let draft = state.drafts[0].clone();
    let state = acc(&state, A, "ctx2", draft.revision, &draft.fingerprint, &f)?;
    let state = acc(&state, B, "ctx2", draft.revision, &draft.fingerprint, &f)?;
    let id = state.contracts[0].id.clone();
    let action = json!({"actor": A, "origin": "voluntary", "intentId": "close", "kind": "close-action-round",
        "unfulfilledDuties": [{"contractId": id, "clauseId": "clause-1"}]});
    let found = assess(&state, &action, &f)?.ok_or("requires-confirmation")?;
    assert_eq!(found.matches, vec![MonitoredBreachMatch { contract_id: id, clause_ids: vec!["clause-1".to_owned()] }]);
    Ok(())
}

#[test]
// ts: confirms across transport sequence changes but rejects changed turn or native intent
fn confirms_across_sequence_rejects_turn_or_intent() -> Res<()> {
    let state = accepted(vec![kind("clause", "no-character-attack")])?;
    let key = warning_key(&state, &attack(), &facts()?)?;
    assert!(confirm(&state, &attack(), &key, &facts_at(3, 999)?).is_ok());
    assert!(rejects(confirm(&state, &attack(), &key, &facts_at(4, 10)?), "stale"));
    assert!(rejects(confirm(&state, &with(attack(), json!({"intentId": "different"})), &key, &facts()?), "stale"));
    Ok(())
}

#[test]
// ts: measures only actual own live resolution contributions, not another seat or acceptance strength
fn measures_only_own_resolution_contributions() -> Res<()> {
    let f = facts()?;
    let state = accepted(vec![support("support", 6), kind("keep", "no-war")])?;
    let result = obs(&state, &evaluated(&[(A, 4.0, 1), (B, 20.0, 1)]), &f)?;
    assert_eq!(result.state.contracts[0].progress[0].status, MonitoredProgressStatus::Impossible);
    assert_eq!(losses(&result.effects), 1);
    assert_eq!(result.state.contracts[0].status, MonitoredContractStatus::Active);
    let restored = obs(&state, &evaluated(&[(A, 6.0, 1)]), &f)?;
    assert_eq!(restored.state.contracts[0].progress[0].status, MonitoredProgressStatus::Fulfilled);
    Ok(())
}

#[test]
// ts: shares one penalty budget across inability and a later voluntary breach
fn shares_one_penalty_budget() -> Res<()> {
    let f = facts()?;
    let state = accepted(vec![support("support", 6), kind("pact", "no-character-attack")])?;
    let state = obs(&state, &evaluated(&[]), &f)?.state;
    let key = warning_key(&state, &attack(), &f)?;
    let breach = confirm(&state, &attack(), &key, &f)?;
    assert_eq!(losses(&breach.effects), 0);
    assert_eq!(breach.state.contracts[0].penalties.len(), 1);
    assert_eq!(breach.state.contracts[0].status, MonitoredContractStatus::Ended);
    Ok(())
}

#[test]
// ts: does not multiply loss by clauses, repeated checkpoints or snapshot replay
fn does_not_multiply_loss() -> Res<()> {
    let f = facts()?;
    let state = accepted(vec![support("one", 6), support("two", 6)])?;
    let e = evaluated(&[]);
    let first = obs(&state, &e, &f)?;
    assert_eq!(losses(&first.effects), 1);
    assert!(obs(&first.state, &e, &f)?.effects.is_empty());
    let replay = obs(&state.clone(), &e, &f)?;
    assert_eq!(replay.state, first.state);
    assert_eq!(serde_json::to_value(&replay.effects)?, serde_json::to_value(&first.effects)?);
    Ok(())
}

#[test]
// ts: allows nonexclusive shared support credit and respects explicit existing/new policy
fn allows_shared_support_credit_and_existing_policy() -> Res<()> {
    let clauses = vec![support("one", 6), support("two", 6), with(support("new", 6), json!({"existingContributions": false}))];
    let result = obs(&accepted(clauses)?, &evaluated(&[(A, 6.0, 2)]), &facts()?)?;
    use MonitoredProgressStatus::{Fulfilled, Impossible};
    assert_eq!(statuses(&result.state), vec![Fulfilled, Fulfilled, Impossible]);
    Ok(())
}

#[test]
// ts: freezes the first matching next conflict and cancellation does not bind the next one
fn freezes_first_next_conflict() -> Res<()> {
    let f = facts()?;
    let clause = with(support("support", 6), json!({"conflict": {"kind": "next", "initiatorSeat": B, "types": ["diplomacy"]}}));
    let state = accepted(vec![clause, kind("pact", "no-war")])?;
    let state = obs(&state, &initiated(conflict(0, "first", 20)?, 20, 3), &f)?.state;
    let canceled = obs(&state, &event("conflict-canceled", EventKind::ConflictCanceled("first".to_owned()), 21, 3), &f)?;
    assert_eq!(losses(&canceled.effects), 0);
    let state = obs(&canceled.state, &initiated(conflict(0, "second", 20)?, 22, 3), &f)?.state;
    let progress = &state.contracts[0].progress[0];
    assert_eq!(progress.selected_conflict_id.as_deref(), Some("first"));
    assert_eq!(progress.status, MonitoredProgressStatus::Ended);
    Ok(())
}

#[test]
// ts: materializes only one recurring period even for a huge negotiated duration
fn materializes_one_recurring_period() -> Res<()> {
    let clause = with(support("support", 6), json!({"until": {"kind": "match"}, "conflict": {"kind": "next", "initiatorSeat": B}, "recurrence": {"firstTurn": 3, "periods": 1_000_000}}));
    let state = accepted(vec![clause])?;
    let ended = obs(&state, &event("turn-ended", EventKind::TurnEnded, 20, 3), &facts()?)?;
    assert_eq!(losses(&ended.effects), 0);
    let state = obs(&ended.state, &event("turn-started", EventKind::TurnStarted, 21, 4), &facts_at(4, 10)?)?.state;
    assert_eq!(state.contracts[0].progress.len(), 1);
    assert_eq!(state.contracts[0].progress[0].period, 1);
    assert_eq!(state.contracts[0].progress[0].status, MonitoredProgressStatus::Due);
    let round_trip: MonitoredDealState = serde_json::from_value(serde_json::to_value(&state)?)?;
    assert_eq!(round_trip, state);
    Ok(())
}

#[test]
// ts: rejects unsupported recurring fixed objects while retaining freely chosen next-selector counts
fn rejects_recurring_fixed_objects() -> Res<()> {
    let f = facts()?;
    assert!(!validate(&terms(vec![with(support("support", 6), json!({"recurrence": {"firstTurn": 3, "periods": 2}}))]), &f)?.is_empty());
    let ballot = with(vote("clause"), json!({"votes": 1, "recurrence": {"firstTurn": 3, "periods": 2}}));
    assert!(!validate(&terms(vec![ballot.clone()]), &f)?.is_empty());
    assert!(validate(&terms(vec![with(ballot, json!({"recurrence": {"firstTurn": 3, "periods": 1}}))]), &f)?.is_empty());
    let next = with(support("support", 6), json!({"until": {"kind": "match"}, "conflict": {"kind": "next", "initiatorSeat": B}, "recurrence": {"firstTurn": 3, "periods": 5_000_000}}));
    assert!(validate(&terms(vec![next]), &f)?.is_empty());
    Ok(())
}

#[test]
// ts: entry-bounded expiry ends a lazy recurring contract without waiting for future periods
fn entry_bounded_expiry_ends_lazy_recurring() -> Res<()> {
    let clause = with(support("support", 6), json!({"until": {"kind": "entry-leaves", "entry": {"id": "agenda", "generation": 2}},
        "conflict": {"kind": "next", "initiatorSeat": B}, "recurrence": {"firstTurn": 3, "periods": 1_000_000}}));
    let result = obs(&accepted(vec![clause])?, &entry_left("agenda", 2, 20), &facts()?)?;
    assert_eq!(result.state.contracts[0].status, MonitoredContractStatus::Ended);
    assert_eq!(losses(&result.effects), 0);
    Ok(())
}

#[test]
// ts: fulfills exact card commitment as an action, regardless of later source departure
fn fulfills_exact_commitment_despite_departure() -> Res<()> {
    let f = facts()?;
    let state = accepted(vec![commit("clause", 1, "c1")])?;
    let state = obs(&state, &committed(1, "c1", 20), &f)?.state;
    let gone = obs(&state, &entry_left("speaker", 1, 21), &f)?;
    assert_eq!(gone.state.contracts[0].fulfillments.len(), 1);
    assert_eq!(losses(&gone.effects), 0);
    Ok(())
}

#[test]
// ts: permits sequential exact action promises for the same entry without inventing a ready or Multiple grant
fn permits_sequential_exact_action_promises() -> Res<()> {
    let f = facts()?;
    let clauses = vec![commit("one", 1, "c1"), commit("two", 1, "c2")];
    assert!(validate(&terms(clauses.clone()), &f)?.is_empty());
    let state = accepted(clauses)?;
    let state = obs(&state, &committed(1, "c1", 20), &f)?.state;
    use MonitoredProgressStatus::{Due, Fulfilled};
    assert_eq!(statuses(&state), vec![Fulfilled, Due]);
    // The adapter may emit this only after a separate native legal ready/grant.
    let state = obs(&state, &committed(1, "c2", 21), &f)?.state;
    assert_eq!(statuses(&state), vec![Fulfilled, Fulfilled]);
    Ok(())
}

#[test]
// ts: does not substitute a returned entry or fake an action before acceptance
fn does_not_substitute_returned_entry() -> Res<()> {
    let f = facts()?;
    let state = accepted(vec![commit("clause", 1, "c1")])?;
    let wrong = obs(&state, &committed(2, "c1", 20), &f)?;
    assert!(wrong.state.contracts[0].fulfillments.is_empty());
    let close = obs(&wrong.state, &event("action-round-closed", EventKind::ActionRoundClosed, 21, 3), &f)?;
    assert!(losses(&close.effects) > 0);
    Ok(())
}

fn cast(votes: i64) -> Event {
    event("vote-cast", EventKind::VoteCast { actor: A.to_owned(), ballot_id: "ballot".to_owned(),
        entitlement_id: "foreign-ballot".to_owned(), option_id: "yes".to_owned(), votes }, 20, 3)
}

#[test]
// ts: binds legal proxy-controlled ballot units and exact weight, without granting votes
fn binds_proxy_ballot_units_and_weight() -> Res<()> {
    let f = facts()?;
    let clause = vote("clause");
    assert!(validate(&terms(vec![clause.clone()]), &f)?.is_empty());
    let result = obs(&accepted(vec![clause.clone()])?, &cast(3), &f)?;
    assert_eq!(result.state.contracts[0].progress[0].status, MonitoredProgressStatus::Fulfilled);
    let mut foreign = facts()?;
    foreign.ballots[0].entitlements[0].controller_seat = B.to_owned();
    assert!(!validate(&terms(vec![clause.clone()]), &foreign)?.is_empty());
    assert!(!validate(&terms(vec![with(clause.clone(), json!({"votes": 4}))]), &f)?.is_empty());
    let mut abstention = facts()?;
    abstention.ballots[0].entitlements[0].option_ids = vec!["abstain".to_owned()];
    assert!(!validate(&terms(vec![clause]), &abstention)?.is_empty());
    Ok(())
}

#[test]
// ts: measures the remaining whole ballot units separately for overlapping numeric promises
fn measures_remaining_units_for_overlapping_promises() -> Res<()> {
    let mut f = facts()?;
    f.ballots[0].entitlements.push(EntitlementFact { id: "third".to_owned(), seat: C.to_owned(), controller_seat: A.to_owned(),
        votes: 4, remaining_votes: 4, option_ids: vec!["yes".to_owned(), "no".to_owned()] });
    let small = with(vote("small"), json!({"entitlementIds": ["foreign-ballot", "own-ballot"]}));
    let large = with(small.clone(), json!({"id": "large", "entitlementIds": ["foreign-ballot", "third"]}));
    let state = accepted_with(vec![small, large], &f)?;
    let action = json!({"actor": A, "origin": "voluntary", "intentId": "cast", "kind": "cast-vote", "ballotId": "ballot",
        "entitlementId": "foreign-ballot", "optionId": "no", "votes": 3, "remainingVotes": 3});
    let found = assess(&state, &action, &f)?.ok_or("requires-confirmation")?;
    assert_eq!(found.matches[0].clause_ids, vec!["small".to_owned()]);
    Ok(())
}

#[test]
// ts: all-votes follows exact native whole-unit casts when weights change; numeric promises keep their count
fn all_votes_follows_casts_numeric_keeps_count() -> Res<()> {
    let f = facts()?;
    let clause = with(vote("clause"), json!({"votes": "all"}));
    let all = obs(&accepted(vec![clause.clone()])?, &cast(2), &f)?;
    assert_eq!(all.state.contracts[0].progress[0].status, MonitoredProgressStatus::Fulfilled);
    let numeric = obs(&accepted(vec![with(clause, json!({"votes": 3}))])?, &cast(2), &f)?;
    assert_eq!(numeric.state.contracts[0].progress[0].status, MonitoredProgressStatus::Due);
    Ok(())
}

#[test]
// ts: preserves conditional activation independent of authored clause order
fn conditional_activation_independent_of_order() -> Res<()> {
    let f = facts()?;
    let dependent = with(kind("dependent", "no-character-attack"), json!({"condition": {"kind": "clause-fulfilled", "clauseId": "support"}}));
    for clauses in [vec![dependent.clone(), support("support", 6)], vec![support("support", 6), dependent.clone()]] {
        let state = accepted(clauses)?;
        assert!(assess(&state, &attack(), &f)?.is_none());
        let done = obs(&state, &evaluated(&[(A, 6.0, 1)]), &f)?.state;
        assert!(assess(&done, &attack(), &f)?.is_some());
    }
    Ok(())
}

#[test]
// ts: supports public-event activation, inclusive turn expiry and entry-bounded expiry
fn public_event_activation_and_expiry() -> Res<()> {
    let f = facts()?;
    let clause = with(kind("clause", "no-character-attack"), json!({"until": {"kind": "entry-leaves", "entry": {"id": "agenda", "generation": 2}},
        "condition": {"kind": "public-event", "event": {"kind": "war-started", "parties": [A, C]}}}));
    let state = accepted(vec![clause])?;
    let state = obs(&state, &event("war-started", EventKind::WarStarted(vec![C.to_owned(), A.to_owned()]), 20, 3), &f)?.state;
    assert!(assess(&state, &attack(), &f)?.is_some());
    let state = obs(&state, &entry_left("agenda", 2, 21), &f)?.state;
    assert!(assess(&state, &attack(), &f)?.is_none());
    let turn_state = accepted(vec![kind("clause", "no-character-attack")])?;
    assert!(assess(&turn_state, &attack(), &facts_at(5, 10)?)?.is_some());
    assert!(assess(&turn_state, &attack(), &facts_at(6, 10)?)?.is_none());
    Ok(())
}

#[test]
// ts: allows mandatory consequences but separately observes objective inability
fn allows_mandatory_observes_inability() -> Res<()> {
    let f = facts()?;
    let state = accepted(vec![kind("clause", "no-character-attack"), kind("other", "no-war")])?;
    // The TS reducer also allowed mandatory and reversal origins here. Rust applies origin in Engine::monitored_check
    // (reversal is allowed, mandatory is observed as inability), which has no unit test yet.
    let inability = EventKind::ObjectiveInability { contract_id: state.contracts[0].id.clone(), seat: A.to_owned(),
        clause_ids: vec!["clause".to_owned()], reason: "mandatory-effect".to_owned() };
    let result = obs(&state, &event("objective-inability", inability, 20, 3), &f)?;
    assert!(losses(&result.effects) > 0);
    assert_eq!(result.state.contracts[0].progress[0].status, MonitoredProgressStatus::Due);
    assert_eq!(result.state.contracts[0].progress[1].status, MonitoredProgressStatus::Due);
    assert!(assess(&result.state, &attack(), &f)?.is_some());
    Ok(())
}

#[test]
// ts: source reversal removes enforcement and references actual loss receipts without erasing fulfilled actions
fn source_reversal_removes_enforcement() -> Res<()> {
    let f = facts()?;
    let state = accepted(vec![support("support", 6), kind("pact", "no-character-attack")])?;
    let state = obs(&state, &evaluated(&[]), &f)?.state;
    let reversed = ssr(&state, true, &f)?;
    assert_eq!(kinds(&reversed.effects), vec!["reverse-penalty"]);
    assert!(assess(&reversed.state, &attack(), &f)?.is_none());
    assert!(ssr(&reversed.state, true, &f)?.effects.is_empty());
    let restored = ssr(&reversed.state, false, &f)?;
    assert_eq!(kinds(&restored.effects), vec!["restore-penalty"]);
    assert_eq!(restored.state.contracts[0].penalties.len(), 1);
    Ok(())
}

#[test]
// ts: reversal preserves a completed independent commitment receipt and does not replay fulfillment
fn reversal_preserves_commitment_receipt() -> Res<()> {
    let f = facts()?;
    let state = accepted(vec![support("support", 6), kind("pact", "no-character-attack")])?;
    let state = obs(&state, &evaluated(&[(A, 6.0, 1)]), &f)?.state;
    let receipts = state.contracts[0].fulfillments.clone();
    let reversed = ssr(&state, true, &f)?.state;
    assert_eq!(reversed.contracts[0].fulfillments, receipts);
    let restored = ssr(&reversed, false, &f)?.state;
    assert_eq!(restored.contracts[0].fulfillments, receipts);
    assert_eq!(restored.contracts[0].progress[0].status, MonitoredProgressStatus::Fulfilled);
    Ok(())
}

fn activates_public_condition(event_condition: Value, observed: Event) -> Res<()> {
    let turn = observed.at.turn;
    let clause = with(kind("clause", "no-character-attack"), json!({"condition": {"kind": "public-event", "event": event_condition}}));
    let state = accepted(vec![clause])?;
    let next = obs(&state, &observed, &facts_at(turn, 10)?)?.state;
    assert!(assess(&next, &attack(), &facts_at(turn, 10)?)?.is_some());
    Ok(())
}

#[test]
// ts: activates the exact public condition entry-left without inspecting private state
fn activates_public_condition_entry_left() -> Res<()> {
    activates_public_condition(json!({"kind": "entry-left", "entry": {"id": "agenda", "generation": 2}}), entry_left("agenda", 2, 20))
}

#[test]
// ts: activates the exact public condition turn-started without inspecting private state
fn activates_public_condition_turn_started() -> Res<()> {
    activates_public_condition(json!({"kind": "turn-started", "turn": 4}), event("turn-started", EventKind::TurnStarted, 20, 4))
}

#[test]
// ts: activates the exact public condition conflict-initiated without inspecting private state
fn activates_public_condition_conflict_initiated() -> Res<()> {
    activates_public_condition(json!({"kind": "conflict-initiated", "selector": {"kind": "next", "initiatorSeat": B, "types": ["untyped"]}}),
        initiated(conflict(1, "new-untyped", 20)?, 20, 3))
}

fn recurring() -> Value {
    with(support("support", 6), json!({"until": {"kind": "match"}, "conflict": {"kind": "next", "initiatorSeat": B}, "recurrence": {"firstTurn": 3, "periods": 3}}))
}

#[test]
// ts: restores only the current lazy recurring period without retroactively selecting an inactive conflict
fn restores_current_period_without_retroactive_selection() -> Res<()> {
    let f = facts()?;
    let state = accepted(vec![recurring()])?;
    let old = conflict(0, "old", 20)?;
    let state = obs(&state, &initiated(old.clone(), 20, 3), &f)?.state;
    let state = ssr(&state, true, &f)?.state;
    let state = obs(&state, &event("turn-ended", EventKind::TurnEnded, 21, 3), &f)?.state;
    let state = obs(&state, &event("turn-started", EventKind::TurnStarted, 22, 4), &facts_at(4, 10)?)?.state;
    let mut inactive = old.clone();
    inactive.id = "inactive".to_owned();
    inactive.initiated_turn = 4;
    inactive.initiated_sequence = 23;
    let state = obs(&state, &initiated(inactive.clone(), 23, 4), &facts_at(4, 10)?)?.state;
    let mut current = facts_at(4, 24)?;
    let mut resolved = old;
    resolved.status = ConflictStateStatus::Resolved;
    current.conflicts = vec![resolved, inactive.clone()];
    let restored = ssr(&state, false, &current)?;
    let progress = &restored.state.contracts[0].progress[0];
    assert_eq!((progress.period, progress.status), (1, MonitoredProgressStatus::Due));
    assert_eq!(progress.selected_conflict_id, None);
    assert_eq!(losses(&restored.effects), 0);
    let mut later = inactive;
    later.id = "later".to_owned();
    let state = obs(&restored.state, &initiated(later, 25, 4), &current)?.state;
    assert_eq!(state.contracts[0].progress[0].selected_conflict_id.as_deref(), Some("later"));
    Ok(())
}

#[test]
// ts: ends the canceled selected instance during suspension without charging or selecting another match in that period
fn ends_canceled_selected_instance_during_suspension() -> Res<()> {
    let f = facts()?;
    let state = accepted(vec![recurring()])?;
    let selected = conflict(0, "selected", 20)?;
    let state = obs(&state, &initiated(selected.clone(), 20, 3), &f)?.state;
    let state = ssr(&state, true, &f)?.state;
    let state = obs(&state, &event("conflict-canceled", EventKind::ConflictCanceled("selected".to_owned()), 21, 3), &f)?.state;
    let mut current = facts()?;
    let mut canceled = selected.clone();
    canceled.status = ConflictStateStatus::Canceled;
    current.conflicts = vec![canceled];
    let restored = ssr(&state, false, &current)?;
    let progress = &restored.state.contracts[0].progress[0];
    assert_eq!(progress.selected_conflict_id.as_deref(), Some("selected"));
    assert_eq!(progress.status, MonitoredProgressStatus::Ended);
    assert_eq!(losses(&restored.effects), 0);
    let mut second = selected;
    second.id = "second".to_owned();
    let state = obs(&restored.state, &initiated(second, 22, 3), &current)?.state;
    assert_eq!(state.contracts[0].progress[0].selected_conflict_id.as_deref(), Some("selected"));
    Ok(())
}

#[test]
// ts: does not manufacture an activation event or resurrect a closed ballot during suspension
fn no_manufactured_activation_or_resurrected_ballot() -> Res<()> {
    let f = facts()?;
    let waiting = with(recurring(), json!({"condition": {"kind": "public-event", "event": {"kind": "war-started", "parties": [A, C]}}}));
    let state = accepted(vec![waiting])?;
    let state = ssr(&state, true, &f)?.state;
    let state = obs(&state, &event("war-started", EventKind::WarStarted(vec![A.to_owned(), C.to_owned()]), 21, 4), &facts_at(4, 10)?)?.state;
    let state = ssr(&state, false, &facts_at(4, 10)?)?.state;
    let progress = &state.contracts[0].progress[0];
    assert_eq!((progress.period, progress.status), (1, MonitoredProgressStatus::Waiting));
    assert_eq!(progress.activated_at, None);
    let state = accepted(vec![vote("clause")])?;
    let state = ssr(&state, true, &f)?.state;
    let mut current = facts()?;
    current.ballots = Vec::new();
    let restored = ssr(&state, false, &current)?;
    assert_eq!(restored.state.contracts[0].progress[0].status, MonitoredProgressStatus::Ended);
    assert_eq!(losses(&restored.effects), 0);
    Ok(())
}

#[test]
// ts: monitor departure is independent; elimination ends future duties without additional penalty
fn monitor_departure_independent_elimination_ends() -> Res<()> {
    let f = facts()?;
    let state = accepted(vec![kind("clause", "no-character-attack")])?;
    let state = obs(&state, &entry_left("monitor", 1, 20), &f)?.state;
    assert_eq!(active_clauses(&state, A, &f)?.len(), 1);
    let eliminated = obs(&state, &event("eliminated", EventKind::Eliminated(B.to_owned()), 21, 3), &f)?;
    assert_eq!(eliminated.state.contracts[0].status, MonitoredContractStatus::Ended);
    assert_eq!(losses(&eliminated.effects), 0);
    Ok(())
}

#[test]
// ts: rejects unreviewed fields, unsafe amounts, cycles, illegal identities and exclusive overlap
fn rejects_unreviewed_unsafe_cycles_identities_overlap() -> Res<()> {
    let f = facts()?;
    let unsafe_minimum = 9_007_199_254_740_992_u64; // Number.MAX_SAFE_INTEGER + 1
    let candidates = [
        with(terms(vec![support("support", 6)]), json!({"chat": "do anything"})),
        terms(vec![with(support("support", 6), json!({"minimum": unsafe_minimum}))]),
        terms(vec![support("support", -1)]),
        terms(vec![with(support("support", 6), json!({"recurrence": {"firstTurn": 3, "periods": 9_007_199_254_740_991_u64}}))]),
        terms(vec![with(support("support", 6), json!({"condition": {"kind": "clause-fulfilled", "clauseId": "support"}}))]),
        terms(vec![commit("clause", 2, "c1")]),
        terms(vec![with(vote("one"), json!({"votes": 1})), with(vote("two"), json!({"optionId": "no", "votes": 1}))]),
    ];
    for candidate in &candidates {
        assert!(!validate(candidate, &f)?.is_empty(), "{candidate}");
    }
    assert_eq!(fingerprint(&json!({"b": 2, "a": 1})), fingerprint(&json!({"a": 1, "b": 2})));
    Ok(())
}

#[test]
// ts: honors exact-entry departure expiry without treating it as voluntary forfeiture
fn honors_exact_entry_departure_expiry() -> Res<()> {
    let entry = json!({"id": "speaker", "generation": 1});
    let clause = with(commit("clause", 1, "c1"), json!({"until": {"kind": "entry-leaves", "entry": entry}}));
    let state = accepted(vec![clause.clone()])?;
    let departure = json!({"actor": A, "origin": "voluntary", "intentId": "discard-speaker", "kind": "abandon-entry-duty", "entry": entry});
    assert!(assess(&state, &departure, &facts()?)?.is_none());
    let mut gone = facts()?;
    gone.entries.retain(|e| e.id != "speaker");
    let ended = obs(&state, &entry_left("speaker", 1, 20), &gone)?;
    let progress = &ended.state.contracts[0].progress[0];
    assert_eq!(progress.status, MonitoredProgressStatus::Ended);
    assert_eq!(progress.reason.as_deref(), Some("public-entry-expiry"));
    assert_eq!(kinds(&ended.effects), vec!["contract-ended"]);
    assert!(ended.state.contracts[0].penalties.is_empty());
    let independent = accepted(vec![with(clause, json!({"until": {"kind": "entry-leaves", "entry": {"id": "agenda", "generation": 2}}}))])?;
    assert!(assess(&independent, &departure, &facts()?)?.is_some());
    Ok(())
}
