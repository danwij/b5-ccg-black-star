//! Ports of `packages/engine-kernel/src/influence-payment.test.ts`.

use super::{apply_influence, apply_influence_with_split};
use crate::model::FactionState;
use serde_json::{Value, json};

type TestResult = Result<(), Box<dyn std::error::Error>>;

/// TS `seat()`: rating 8, applied 3, temporary 5. The other required fields take
/// `fresh_match_state`'s starting values; they are not read by `applyInfluence`.
fn seat(overrides: Value) -> Result<FactionState, serde_json::Error> {
    let mut entry = json!({
        "seatId": "p1", "race": "Human", "factionId": "human", "displayName": "P1", "designations": [],
        "originalRace": "Human", "influenceRating": 8, "appliedInfluence": 3, "temporaryInfluence": 5,
        "unrest": 1, "eliminated": false, "forfeitCause": null, "standardVictoryEligible": true,
        "powerBonus": 0, "thresholdReduction": 0, "sponsorDiscount": 0, "ambassadorInstanceId": null,
        "conflictDeclared": false, "healRotations": [], "mercenaryBids": {}, "drakh": false,
        "psiCorps": false, "homeFaction": false, "voteWeight": 0, "lastSubstantiveSequence": 0,
    });
    if let (Some(base), Value::Object(extra)) = (entry.as_object_mut(), overrides) {
        base.extend(extra);
    }
    serde_json::from_value(entry)
}

fn message(text: &str) -> Option<String> {
    Some(text.to_owned())
}

// ts: uses ordinary influence first and charges scheduled grants in order
#[test]
fn uses_ordinary_influence_first_and_charges_scheduled_grants_in_order() -> TestResult {
    let mut entry = seat(json!({
        "restrictedRestorations": [{"id": "reserved", "sourceId": "card", "sourceGeneration": 1, "remaining": 3, "turn": 1}],
        "continuityApplication": {"turn": 1, "applied": 2, "limit": 9},
        "scheduledInfluence": [
            {"id": "suspended", "turn": 1, "amount": 10, "activated": true, "suspended": true},
            {"id": "sponsor-only", "turn": 1, "amount": 10, "activated": true, "purpose": "character-sponsor"},
            {"id": "first", "turn": 1, "amount": 1, "activated": true, "allowanceSpent": 0},
            {"id": "next", "turn": 1, "amount": 5, "activated": true, "remaining": 4, "allowanceSpent": 1},
        ],
    }))?;
    assert_eq!(apply_influence(&mut entry, 5.0)?, None);
    let after = serde_json::to_value(&entry)?;
    assert_eq!(
        (&after["influenceRating"], &after["appliedInfluence"], &after["temporaryInfluence"]),
        (&json!(8), &json!(5), &json!(2))
    );
    assert_eq!(after["continuityApplication"]["applied"], json!(7));
    assert_eq!(after["restrictedRestorations"][0]["remaining"], json!(3));
    assert_eq!(
        after["scheduledInfluence"],
        json!([
            {"id": "suspended", "turn": 1, "amount": 10, "activated": true, "suspended": true},
            {"id": "sponsor-only", "turn": 1, "amount": 10, "activated": true, "purpose": "character-sponsor"},
            {"id": "first", "turn": 1, "amount": 1, "activated": true, "remaining": 0, "allowanceSpent": 1},
            {"id": "next", "turn": 1, "amount": 5, "activated": true, "remaining": 2, "allowanceSpent": 3},
        ])
    );
    Ok(())
}

// ts: keeps rejected and zero-cost payments atomic and preserves error order
#[test]
fn keeps_rejected_and_zero_cost_payments_atomic_and_preserves_error_order() -> TestResult {
    // TS `{ordinary: n}` leaves temporary undefined, which it pays as 0.
    let mut limited = seat(json!({"continuityApplication": {"turn": 1, "applied": 2, "limit": 4}}))?;
    let before = limited.clone();
    assert_eq!(
        apply_influence_with_split(&mut limited, 3.0, Some((1.0, 0.0)))?,
        message("Balance prevents this influence application.")
    );
    assert_eq!(apply_influence_with_split(&mut limited, 2.0, Some((1.0, 0.0)))?, message("Payment does not match the cost."));
    assert_eq!(apply_influence_with_split(&mut limited, 0.0, Some((9.0, 0.0)))?, None);
    assert_eq!(apply_influence(&mut limited, -1.0)?, message("Influence costs cannot be negative."));
    assert_eq!(limited, before);
    let mut reserve_only = seat(json!({"appliedInfluence": 8, "temporaryInfluence": 1}))?;
    assert_eq!(apply_influence_with_split(&mut reserve_only, 2.0, Some((0.0, 2.0)))?, message("Not enough influence."));
    assert_eq!(apply_influence_with_split(&mut reserve_only, 1.0, Some((0.0, 1.0)))?, None);
    assert_eq!(
        (reserve_only.influence_rating, reserve_only.applied_influence, reserve_only.temporary_influence),
        (8, 8, 0)
    );
    Ok(())
}
