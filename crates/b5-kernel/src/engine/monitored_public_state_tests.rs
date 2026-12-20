//! Ports of `packages/engine-kernel/src/monitored-public-state.test.ts`.

use super::super::monitored_contracts::{
    Contribution, Effect, Event, EventKind, Facts, accept, assessment, confirm_breach, create_context, revise,
};
use super::*;
use crate::model::MonitoredAction;

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn facts() -> Result<Facts, serde_json::Error> {
    Facts::from_value(json!({"clock": {"turn": 3, "phase": "action", "sequence": 10}, "activeSeats": ["a", "b"],
        "entries": [], "ballots": [], "conflicts": [{"id": "c", "initiatorSeat": "b", "type": "intrigue",
        "targetSeats": ["a"], "status": "initiated", "initiatedTurn": 3, "initiatedSequence": 1}]}))
}

fn context() -> Value {
    json!({"id": "context", "proposerSeat": "a", "status": "available",
        "createdAt": {"turn": 3, "phase": "action", "sequence": 10}, "expiresTurn": 3,
        "source": {"sourceId": "event", "sourceGeneration": 1, "sourcePlayId": "play",
            "monitor": {"id": "monitor", "generation": 1}, "rotationSequence": 1}})
}

fn pact() -> Value {
    json!({"id": "pact", "obligatedSeat": "a", "beneficiarySeat": "b", "kind": "no-character-attack",
        "until": {"kind": "match"}})
}

fn support(id: &str) -> Value {
    let mut clause = pact();
    clause["id"] = json!(id);
    clause["kind"] = json!("support");
    clause["conflict"] = json!({"kind": "exact", "conflictId": "c"});
    clause["minimum"] = json!(6);
    clause["existingContributions"] = json!(true);
    clause
}

fn attack() -> Result<MonitoredAction, serde_json::Error> {
    serde_json::from_value(json!({"kind": "attack", "actor": "a", "origin": "voluntary", "intentId": "attack",
        "targetController": "b", "targetType": "character"}))
}

fn accepted(clauses: Value) -> Result<MonitoredDealState, Box<dyn std::error::Error>> {
    let facts = facts()?;
    let empty: MonitoredDealState =
        serde_json::from_value(json!({"contexts": [], "drafts": [], "contracts": [], "processedEventIds": []}))?;
    let state = create_context(&empty, serde_json::from_value(context())?)?.state;
    let terms = json!({"parties": ["a", "b"], "clauses": clauses});
    let state = revise(&state, "a", Some("context"), Some(&terms), &facts, None)?.state;
    let draft = state.drafts.first().ok_or("no draft")?;
    let (revision, fingerprint) = (json!(draft.revision), json!(draft.fingerprint));
    let state = accept(&state, "a", Some("context"), Some(&revision), Some(&fingerprint), &facts)?.state;
    Ok(accept(&state, "b", Some("context"), Some(&revision), Some(&fingerprint), &facts)?.state)
}

// Mirrors `Engine::public_monitored_snapshot` (public_healing.rs) on a bare deal state.
fn export(state: &MonitoredDealState) -> EngineResult<Option<Value>> {
    if state.contracts.is_empty() {
        return Ok(None);
    }
    let snapshot = json!({"policyVersion": POLICY_VERSION, "contracts": to_value(&state.contracts)?});
    validate_monitored_snapshot(&snapshot)?;
    Ok(Some(snapshot))
}

// What a reconstructed world holds: the validated snapshot's contracts and nothing else.
fn hydrate_snapshot(snapshot: &Value) -> EngineResult<MonitoredDealState> {
    validate_monitored_snapshot(snapshot)?;
    monitored_contracts(snapshot)
}

fn exported(state: &MonitoredDealState) -> Result<Value, Box<dyn std::error::Error>> {
    Ok(export(state)?.ok_or("no snapshot")?)
}

fn refused_with(value: &Value, text: &str) -> bool {
    validate_monitored_snapshot(value).is_err_and(|error| error.to_string().contains(text))
}

// ts: private contexts, drafts and processed IDs never enter or change the accepted public snapshot
#[test]
fn private_negotiation_never_enters_the_public_snapshot() -> TestResult {
    let mut state = accepted(json!([pact()]))?;
    let before = exported(&state)?;
    let mut private = context();
    private["id"] = json!("private-authorization");
    private["source"]["sourcePlayId"] = json!("private-play");
    state.contexts.push(serde_json::from_value(private)?);
    let mut concealed = pact();
    concealed["id"] = json!("concealed-negotiation");
    state.drafts.push(serde_json::from_value(json!({"id": "private-draft", "contextId": "private-authorization",
        "revision": 7, "fingerprint": "private-fingerprint", "authorSeat": "a",
        "terms": {"parties": ["a", "b"], "clauses": [concealed]}, "acceptedBy": ["a"], "audience": ["a", "b"]}))?);
    state.processed_event_ids.push("private-command-id".into());
    assert_eq!(exported(&state)?, before);
    let text = before.to_string();
    for word in ["private-", "contexts", "drafts", "processedEventIds", "acceptedBy"] {
        assert!(!text.contains(word), "{word}");
    }
    assert_eq!(export(&MonitoredDealState { contracts: Vec::new(), ..state })?, None);
    let hydrated = hydrate_snapshot(&before)?;
    assert!(hydrated.contexts.is_empty() && hydrated.drafts.is_empty() && hydrated.processed_event_ids.is_empty());
    let warning = assessment(&hydrated, "a", &attack()?, &facts()?)?;
    assert_eq!(warning.map(|found| to_value(&found.kind)).transpose()?, Some(json!("requires-confirmation")));
    Ok(())
}

// ts: public snapshots are detached, JSON-stable, and preserve known optional undefined without accepting unknown fields
#[test]
fn snapshots_are_json_stable_and_refuse_unknown_fields() -> TestResult {
    let mut state = accepted(json!([pact()]))?;
    let progress = state.contracts.first_mut().and_then(|c| c.progress.first_mut()).ok_or("no progress")?;
    progress.reason = None;
    let mut snapshot = exported(&state)?;
    assert_eq!(serde_json::from_str::<Value>(&snapshot.to_string())?, snapshot);
    assert!(snapshot.pointer("/contracts/0/progress/0").ok_or("no progress")?.get("reason").is_none());
    // Detachment: the snapshot is an owned `Value`, so editing it cannot reach the typed state.
    snapshot["contracts"][0]["progress"][0]["status"] = json!("ended");
    let kept = state.contracts.first().and_then(|c| c.progress.first()).ok_or("no progress")?;
    assert_eq!(to_value(&kept.status)?, json!("due"));
    // JSON has no `undefined`; an unknown key holding `null` is the closest present-but-empty field.
    let mut unknown = exported(&state)?;
    unknown["contracts"][0]["unreviewedPrivateField"] = Value::Null;
    assert!(refused_with(&unknown, "schema"));
    Ok(())
}

// ts: rejects unreviewed or malformed public snapshot %s (10 rows; "extra-array" is not portable, see below)
#[test]
fn rejects_unreviewed_or_malformed_public_snapshots() -> TestResult {
    let base = exported(&accepted(json!([pact()]))?)?;
    let rows: [(&str, &str, Value); 9] = [
        ("top", "/drafts", json!([])),
        ("contract", "/contracts/0/checkpoint", json!({})),
        ("source", "/contracts/0/source/paymentKey", json!("private")),
        ("terms", "/contracts/0/terms/chat", json!("not executable")),
        ("clause", "/contracts/0/terms/clauses/0/arbitraryHostility", json!(true)),
        ("progress", "/contracts/0/progress/0/fulfillmentCommand", json!({"id": "private"})),
        ("prototype-name", "/toString", json!("unreviewed")),
        ("policy", "/policyVersion", json!("unreviewed-policy")),
        // `delete value.contracts[0]` leaves a hole, which JSON writes as `null`.
        ("sparse", "/contracts/0", Value::Null),
    ];
    // "extra-array" sets a named property on the contracts array; a JSON array cannot hold one.
    for (kind, pointer, replacement) in rows {
        let mut value = base.clone();
        let (parent, key) = pointer.rsplit_once('/').ok_or("pointer")?;
        let slot = value.pointer_mut(parent).ok_or(kind)?;
        match slot {
            Value::Array(list) => *list.get_mut(key.parse::<usize>()?).ok_or(kind)? = replacement,
            Value::Object(object) => {
                object.insert(key.to_owned(), replacement);
            }
            Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => return Err(format!("{kind}: not a container").into()),
        }
        assert!(validate_monitored_snapshot(&value).is_err(), "{kind}");
    }
    Ok(())
}

// ts: cannot turn an ongoing prohibition into a paid inability buyout through a forged public status
#[test]
fn a_forged_impossible_prohibition_is_refused() -> TestResult {
    let mut snapshot = exported(&accepted(json!([pact()]))?)?;
    snapshot["contracts"][0]["progress"][0]["status"] = json!("impossible");
    assert!(refused_with(&snapshot, "dependencies"));
    Ok(())
}

// ts: preserves historical accepted refs without fabricating present ballot or card eligibility
#[test]
fn historical_refs_survive_hydration_but_a_forged_receipt_does_not() -> TestResult {
    let clause = support("promise");
    let snapshot = exported(&accepted(json!([clause, pact()]))?)?;
    let hydrated = hydrate_snapshot(&snapshot)?;
    let first = hydrated.contracts.first().and_then(|c| c.terms.clauses.first()).ok_or("no clause")?;
    assert_eq!(to_value(first)?, clause);
    let mut malformed = snapshot.clone();
    malformed["contracts"][0]["progress"][0]["status"] = json!("fulfilled");
    assert!(refused_with(&malformed, "dependencies"));
    Ok(())
}

// ts: keeps the shared penalty budget after public hydration so later breach ends both duties without another loss
#[test]
fn the_shared_penalty_budget_survives_hydration() -> TestResult {
    let facts = facts()?;
    let state = accepted(json!([support("support"), pact()]))?;
    let event = Event {
        id: "resolution".into(),
        at: serde_json::from_value(json!({"turn": 3, "phase": "resolution", "sequence": 20}))?,
        kind: EventKind::SupportEvaluated { conflict_id: "c".into(), contributions: Vec::<Contribution>::new() },
    };
    let state = super::super::monitored_contracts::observe(&state, &event, &facts)?.state;
    let state = hydrate_snapshot(&exported(&state)?)?;
    let action = attack()?;
    let warning = assessment(&state, "a", &action, &facts)?.ok_or("warning missing")?;
    let result = confirm_breach(&state, "a", &action, &warning.key, &facts)?;
    assert!(!result.effects.iter().any(|effect| matches!(effect, Effect::InfluenceLoss { .. })));
    assert_eq!(to_value(&result.state.contracts.first().ok_or("no contract")?.status)?, json!("ended"));
    Ok(())
}
