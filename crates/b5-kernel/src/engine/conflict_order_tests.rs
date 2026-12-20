//! Ports of `packages/rules-fixtures/src/phase4-conflict-order-foundation.test.ts` ("R1 Resolution /
//! R2 Directing Events ordering foundation"). The TypeScript pure functions read plain arrays; here
//! the same conflicts, ordering effects and turn are set on an engine built from the action base.

use super::*;
use crate::engine::content::Content;
use crate::model::MatchState;
use std::sync::Arc;

type Res<T = ()> = Result<T, Box<dyn std::error::Error>>;

/// `c(id, seat, extra)`: declaration order is the id's digits, as in the TypeScript helper.
fn c(id: &str, seat: &str, extra: Value) -> Value {
    let order: i64 = id.trim_start_matches('c').parse().unwrap_or(0);
    let mut conflict = json!({"id": id, "origin": "character", "initiatorSeat": seat, "type": "diplomacy",
        "behaviorId": "", "faceDown": false, "status": "initiated", "resolveFirst": false, "multiSide": false,
        "war": false, "automaticOpposition": 0, "commitments": [], "alternateParticipationAbilities": [],
        "participantHalfDamageSeats": [], "support": 0, "opposition": 0, "sides": {}, "declarationOrder": order,
        "immediateAftermaths": [], "locationsCapturedIds": [], "locationsNeutralizedIds": [], "cardInstanceId": null,
        "rewardMargin": null, "targetLocationId": null, "targetFactionSeat": null, "targetCardId": null, "won": null,
        "rewardThresholdMet": null, "contested": null, "selectedFilter": null, "revealedCardId": null});
    if let (Some(object), Value::Object(extra)) = (conflict.as_object_mut(), extra) {
        object.extend(extra);
    }
    conflict
}

fn a(id: &str) -> Value {
    c(id, "a", json!({}))
}

fn effect(ids: &[&str], id: &str) -> Value {
    json!({"id": id, "turn": 3, "conflictIds": ids})
}

fn engine(conflicts: Vec<Value>, effects: Vec<Value>, turn: i64) -> Res<Engine> {
    let base: Value = serde_json::from_str(include_str!(
        "../../../../packages/rules-fixtures/cases/bases/action/human-narn.json"
    ))?;
    let mut state = MatchState::from_value(base.get("state").cloned().ok_or("base has no state")?)?;
    state.conflicts = serde_json::from_value(Value::Array(conflicts))?;
    state.conflict_order_effects = Some(serde_json::from_value(Value::Array(effects))?);
    state.turn = turn;
    Ok(Engine::new(state, Arc::new(Content::default())))
}

fn ids(conflicts: Vec<Value>, effects: Vec<Value>, turn: i64) -> Res<Vec<String>> {
    Ok(engine(conflicts, effects, turn)?.resolution_order_for(&["a".to_owned(), "b".to_owned()])?)
}

fn validate(conflicts: Vec<Value>, sequence: &[&str]) -> Res<EngineResult<()>> {
    let sequence: Vec<String> = sequence.iter().map(|id| (*id).to_owned()).collect();
    Ok(engine(conflicts, vec![], 3)?.validate_conflict_order(&sequence))
}

#[test]
// ts: R1 Resolution / R2 Directing Events ordering foundation > retains initiative and declaration order without a card override
fn retains_initiative_and_declaration_order() -> Res {
    assert_eq!(ids(vec![c("c3", "b", json!({})), a("c2"), a("c1")], vec![], 3)?, ["c1", "c2", "c3"]);
    Ok(())
}

#[test]
// ts: R1 Resolution / R2 Directing Events ordering foundation > applies the player's whole explicit permutation
fn applies_the_whole_explicit_permutation() -> Res {
    let order = ids(vec![a("c1"), c("c2", "b", json!({})), a("c3")], vec![effect(&["c2", "c3", "c1"], "order-1")], 3)?;
    assert_eq!(order, ["c2", "c3", "c1"]);
    Ok(())
}

#[test]
// ts: R1 Resolution / R2 Directing Events ordering foundation > keeps Taking Credit-style first conflicts ahead in initiative order
fn keeps_first_conflicts_ahead_in_initiative_order() -> Res {
    let first = json!({"resolveFirst": true});
    let conflicts = vec![c("c1", "b", first.clone()), c("c2", "a", first), a("c3"), a("c4")];
    assert_eq!(ids(conflicts, vec![effect(&["c4", "c3"], "order-1")], 3)?, ["c2", "c1", "c4", "c3"]);
    Ok(())
}

#[test]
// ts: R1 Resolution / R2 Directing Events ordering foundation > preserves mandatory last conflicts even for late declarations
fn preserves_mandatory_last_conflicts() -> Res {
    let conflicts = vec![c("c1", "a", json!({"resolveLast": true})), a("c2"), c("c3", "b", json!({}))];
    assert_eq!(ids(conflicts, vec![effect(&["c2"], "order-1")], 3)?, ["c2", "c3", "c1"]);
    Ok(())
}

#[test]
// ts: R1 Resolution / R2 Directing Events ordering foundation > excludes first and last conflicts from the player's movable choices
fn excludes_first_and_last_from_movable_choices() -> Res {
    let conflicts = vec![c("c1", "a", json!({"resolveFirst": true})), a("c2"), c("c3", "a", json!({"resolveLast": true}))];
    assert_eq!(engine(conflicts, vec![], 3)?.reorderable_conflicts(), ["c2"]);
    Ok(())
}

#[test]
// ts: R1 Resolution / R2 Directing Events ordering foundation > puts a later Secret Strike after all still-active designated conflicts
fn puts_a_later_secret_strike_after_designated_conflicts() -> Res {
    let order = ids(vec![a("c1"), c("c2", "b", json!({})), a("c3")], vec![effect(&["c2", "c1"], "order-1")], 3)?;
    assert_eq!(order, ["c2", "c1", "c3"]);
    Ok(())
}

#[test]
// ts: R1 Resolution / R2 Directing Events ordering foundation > omits canceled and resolved conflicts without substituting another target
fn omits_canceled_and_resolved_conflicts() -> Res {
    let conflicts = vec![c("c1", "a", json!({"status": "canceled"})), a("c2"), c("c3", "a", json!({"status": "resolved"}))];
    assert_eq!(ids(conflicts, vec![effect(&["c3", "c1", "c2"], "order-1")], 3)?, ["c2"]);
    Ok(())
}

#[test]
// ts: R1 Resolution / R2 Directing Events ordering foundation > uses the latest ordering and exposes the old one when it is reversed
fn uses_the_latest_ordering_and_exposes_the_old_one() -> Res {
    let cards = || vec![a("c1"), a("c2"), a("c3")];
    let old = effect(&["c3", "c2", "c1"], "order-1");
    let latest = effect(&["c2", "c1", "c3"], "order-2");
    assert_eq!(ids(cards(), vec![old.clone(), latest], 3)?, ["c2", "c1", "c3"]);
    assert_eq!(ids(cards(), vec![old], 3)?, ["c3", "c2", "c1"]);
    Ok(())
}

#[test]
// ts: R1 Resolution / R2 Directing Events ordering foundation > expires ordering by turn rather than retaining a previous turn's sequence
fn expires_ordering_by_turn() -> Res {
    assert_eq!(ids(vec![a("c1"), a("c2")], vec![effect(&["c2", "c1"], "order-1")], 4)?, ["c1", "c2"]);
    Ok(())
}

#[test]
// ts: R1 Resolution / R2 Directing Events ordering foundation > accepts a complete unique permutation including the empty case
fn accepts_a_complete_unique_permutation() -> Res {
    validate(vec![a("c1"), a("c2")], &["c2", "c1"])??;
    validate(vec![], &[])??;
    Ok(())
}

#[test]
// ts: R1 Resolution / R2 Directing Events ordering foundation > rejects an incomplete, duplicated or foreign sequence $sequence
fn rejects_an_incomplete_duplicated_or_foreign_sequence() -> Res {
    let sequences: [&[&str]; 4] = [&["c1"], &["c1", "c1"], &["c1", "unknown"], &["c1", "c2", "c3"]];
    for sequence in sequences {
        let error = validate(vec![a("c1"), a("c2")], sequence)?.err().ok_or("sequence accepted")?;
        assert!(matches!(&error, EngineError::Rejected(message) if message == "Choose every movable conflict exactly once."), "{sequence:?}");
    }
    Ok(())
}

#[test]
// ts: R1 Resolution / R2 Directing Events ordering foundation > does not mutate input conflicts or recorded effect order
fn does_not_mutate_conflicts_or_effect_order() -> Res {
    // No caller-owned input in Rust: the engine's own conflicts and effects stay unchanged.
    let engine = engine(vec![a("c2"), a("c1")], vec![effect(&["c2", "c1"], "order-1")], 3)?;
    let before = serde_json::to_string(&(&engine.state.conflicts, &engine.state.conflict_order_effects))?;
    engine.resolution_order_for(&["a".to_owned(), "b".to_owned()])?;
    assert_eq!(serde_json::to_string(&(&engine.state.conflicts, &engine.state.conflict_order_effects))?, before);
    Ok(())
}

#[test]
// ts: R1 Resolution / R2 Directing Events ordering foundation > serializes the pending ordering data without engine closures
fn serializes_the_pending_ordering_data() -> Res {
    // Closures have no Rust counterpart: the state survives a JSON round trip with the same order.
    let initiative = ["a".to_owned(), "b".to_owned()];
    let live = engine(vec![a("c1"), a("c2")], vec![effect(&["c2", "c1"], "order-1")], 3)?;
    let copy = MatchState::from_value(serde_json::to_value(&*live.state)?)?;
    let copied = Engine::new(copy, Arc::new(Content::default())).resolution_order_for(&initiative)?;
    assert_eq!(copied, live.resolution_order_for(&initiative)?);
    assert_eq!(copied, ["c2", "c1"]);
    Ok(())
}
