//! Stage F: `public-world-state.ts`, on the wire form of a state so each record's published
//! fields are the same explicit list as TypeScript's.

use super::{error::EngineError, error::EngineResult};
use serde_json::{Map, Value, json};

const WORLD_SCALARS: &[&str] = &[
    "actionFirstSeat", "babylon5Influence", "shadowInfluence", "vorlonInfluence", "shadowWar", "shadowWarHasBegun",
    "babylonReachedTwentyBeforeShadowWar", "shadowVorlonInfluenceLocked", "skipActionRoundUntilTurn", "forbidSustainUntilTurn",
    "forbidEventsUntilTurn", "forbidCharacterSponsorUntilTurn", "cannotAttackUntilTurn", "onlyInitiatorMayDeclareSeat",
    "onlyInitiatorMayDeclareUntilTurn", "readyRounds", "cursor", "sequence", "actionOpportunitySeat",
];
pub(super) const FACTION_SCALARS: &[&str] = &[
    "unrest", "standardVictoryEligible", "powerBonus", "thresholdReduction", "sponsorDiscount", "originalRace",
    "conflictDeclared", "drakh", "psiCorps", "homeFaction", "voteWeight", "lastPassSequence", "lastSubstantiveSequence",
    "eliminated", "forfeitCause", "lastTargetOfWonWarTurn", "diplomaticRatingBonus", "directRatingBonusApplied",
    "bankedSponsorshipDiscount", "extraCardConflictUsed", "extraCardConflictsUsed", "openDeclarationsDeclinedTurn",
    "recaptureDeclinedTurn", "printedConflictDeclinedTurn",
];
/// `WORLD_FIELDS` without the scalars.
pub(super) const WORLD_SECTIONS: &[&str] = &[
    "changeLog", "reactionPresidentConflictSeat", "tensions", "civilWarRaces", "relations", "isa", "participationHistory",
    "actionBans", "conflictVictories", "actionOrdinal", "actionChances", "passMarks", "sponsoredCardHistory", "turnRules",
    "actionGrants", "actionControls", "participationEffects",
];
const DISCOUNT: &[&str] = &["anySponsor", "printedExtra", "ambassadorId", "generation", "turn", "amount", "actionId"];
const ACTION_GRANT: &[&str] =
    &["actionId", "targetId", "generation", "turn", "kind", "sustainActionId", "amount", "ability", "seatId"];
const ACTION_CONTROL: &[&str] = &["actionId", "targetId", "generation", "turn", "priorSeat", "seat", "appliedSeat"];
const PARTICIPATION_EFFECT: &[&str] = &[
    "id", "kind", "turn", "sourceSeat", "triggerActionId", "consumed", "targetId", "generation", "conflictId", "ability",
    "actionId", "active",
];
const TURN_RULE: &[&str] = &[
    "id", "kind", "sourceId", "startTurn", "endTurn", "race", "passedSeats", "observedPlays", "targetId",
    "targetGeneration", "actorSeat", "targetSeat", "cardActionId", "fromRace", "sponsoredAbilityReductions",
];
const CHANGE: &[&str] = &[
    "id", "kind", "before", "turn", "tensionKey", "unrestSeatId", "amount", "sequence", "reversed", "actionOrdinals",
];
const RELATION: &[&str] =
    &["id", "kind", "parties", "duringCivilWar", "civilWarRacesAtCreation", "treaty", "ratingBonus"];
const MAX_SAFE_INTEGER: i64 = (1 << 53) - 1;

fn reject<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

pub(super) fn list<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value.get(key).and_then(Value::as_array).map_or(&[][..], Vec::as_slice)
}

/// The listed fields a record carries; `null` is a value, an absent field stays absent.
pub(super) fn pick(record: &Value, keys: &[&str]) -> Value {
    Value::Object(
        keys.iter()
            .filter_map(|key| record.get(key).map(|value| ((*key).to_owned(), value.clone())))
            .collect(),
    )
}

fn picks(value: &Value, key: &str, keys: &[&str]) -> Value {
    Value::Array(list(value, key).iter().map(|entry| pick(entry, keys)).collect())
}

fn field(value: &Value, key: &str) -> Value {
    value.get(key).cloned().unwrap_or(Value::Null)
}

// ts: exportPublicWorld
pub(super) fn export_public_world(state: &Value, recruit_identities: &[String]) -> Value {
    let used: Vec<&Value> = list(state, "usedUnique")
        .iter()
        .filter(|id| id.as_str().is_some_and(|id| recruit_identities.iter().any(|known| known == id)))
        .collect();
    let relations: Vec<Value> = list(state, "relations")
        .iter()
        .map(|relation| {
            let mut copy = pick(relation, RELATION);
            if let (Some(treaty), Some(fields)) = (relation.get("treaty"), copy.as_object_mut()) {
                fields.insert("treaty".into(), pick(treaty, &["id", "races", "partners", "sourceId"]));
            }
            copy
        })
        .collect();
    let factions: Vec<Value> = list(state, "factions")
        .iter()
        .map(|seat| {
            let mut copy = json!({
                "seatId": field(seat, "seatId"),
                "values": pick(seat, FACTION_SCALARS),
                "healRotations": field(seat, "healRotations"),
                "assistantDiscounts": picks(seat, "assistantDiscounts", DISCOUNT),
            });
            if let (Some(rating), Some(fields)) = (seat.get("beginningTurnRating"), copy.as_object_mut()) {
                fields.insert("beginningTurnRating".into(), pick(rating, &["turn", "rating"]));
            }
            copy
        })
        .collect();
    let chances: Map<String, Value> = state
        .get("actionChances")
        .and_then(Value::as_object)
        .map(|all| all.iter().map(|(seat, entry)| (seat.clone(), pick(entry, &["turn", "count"]))).collect())
        .unwrap_or_default();
    let mut world = json!({
        "changeLog": picks(state, "changeLog", CHANGE),
        "sponsoredCardHistory": picks(state, "sponsoredCardHistory", &["definitionId", "playerSeat", "turn"]),
        "usedRecruitIdentities": used,
        "scalars": pick(state, WORLD_SCALARS),
        "tensions": field(state, "tensions"),
        "civilWarRaces": field(state, "civilWarRaces"),
        "initiative": field(state, "initiative"),
        "passMarks": field(state, "passMarks"),
        "isa": pick(&field(state, "isa"), &["exists", "founderSeat", "members"]),
        "relations": relations,
        "factions": factions,
        "actionGrants": picks(state, "actionGrants", ACTION_GRANT),
        "actionControls": picks(state, "actionControls", ACTION_CONTROL),
        "participationEffects": picks(state, "participationEffects", PARTICIPATION_EFFECT),
        "turnRules": picks(state, "turnRules", TURN_RULE),
        "participationHistory": list(state, "participationHistory").iter().map(|entry| {
            let mut copy = pick(entry, &["sourceId", "generation", "turn", "conflictId"]);
            if entry.get("supported") == Some(&Value::Bool(true))
                && let Some(fields) = copy.as_object_mut()
            {
                fields.insert("supported".into(), Value::Bool(true));
            }
            copy
        }).collect::<Vec<_>>(),
        "actionBans": picks(state, "actionBans", &["id", "sourceId", "generation", "turn", "key"]),
        "conflictVictories": picks(state, "conflictVictories", &["conflictId", "seatId", "turn"]),
        "lastChanceSequence": field(state, "lastChanceSequence"),
        "actionOrdinal": field(state, "actionOrdinal"),
        "actionChances": chances,
    });
    if let (Some(seat), Some(fields)) = (state.get("reactionPresidentConflictSeat"), world.as_object_mut()) {
        fields.insert("reactionPresidentConflictSeat".into(), pick(seat, &["turn", "actor"]));
    }
    world
}

fn natural(value: &Value) -> bool {
    value.as_i64().is_some_and(|n| (0..=MAX_SAFE_INTEGER).contains(&n))
}

fn only(value: &Value, keys: &[&str]) -> bool {
    value.as_object().is_some_and(|object| object.keys().all(|key| keys.contains(&key.as_str())))
}

fn directed_history(value: Option<&Value>, seats: &[&str], turn: i64) -> bool {
    let Some(value) = value else {
        return true;
    };
    value.as_array().is_some_and(|entries| {
        entries.iter().all(|change| {
            let known = |seat: &Value| seat.as_str().is_some_and(|seat| seats.contains(&seat));
            let kind = change.get("kind").and_then(Value::as_str);
            only(change, CHANGE)
                && change.get("id").and_then(Value::as_str).is_some_and(|id| !id.is_empty())
                && matches!(kind, Some("tension" | "unrest"))
                && change.get("amount").is_some_and(Value::is_i64)
                && change.get("sequence").is_some_and(natural)
                && change.get("reversed").is_some_and(Value::is_boolean)
                && change.get("before").is_none_or(natural)
                && change.get("turn").is_none_or(|t| natural(t) && t.as_i64().is_some_and(|t| t <= turn))
                && if kind == Some("unrest") {
                    change.get("unrestSeatId").is_some_and(known) && change.get("tensionKey").is_none()
                } else {
                    change.get("tensionKey").and_then(Value::as_str).is_some_and(|key| !key.is_empty())
                        && change.get("unrestSeatId").is_none()
                }
                && change.get("actionOrdinals").is_none_or(|ordinals| {
                    ordinals.as_object().is_some_and(|all| {
                        all.iter().all(|(seat, n)| seats.contains(&seat.as_str()) && natural(n))
                    })
                })
        })
    })
}

fn effect_kinds(world: &Value) -> Option<&'static str> {
    const TURN: &[&str] = &[
        "influence-gain-ban", "automatic-conflict-support", "protect-babylon-loss", "next-card-saving", "ban-shadow-plays",
        "ban-vorlon-plays", "ban-own-shadow-plays", "ban-own-vorlon-plays", "discard-enhancement-eot",
        "ignore-character-strife", "no-conflict-income", "open-conflict-declarations", "no-victory-checks",
        "event-cost-surcharge", "no-free-draws", "relaxation", "doom-rotation-damage", "same-race-attack-damage",
        "fleet-severe-to-leader", "unrest-play-surcharge", "halve-sponsored-abilities", "location-sponsorship",
        "extra-card-conflict", "catchup-draw", "ignore-player-power", "avert-tension", "block-transfers", "bogged-down",
        "ignore-aftermath-outcome", "no-conflicts", "open-season", "military-elder-fleets-only", "no-draws",
    ];
    const GRANT: &[&str] = &[
        "oppositionAbility", "protectLeader", "resistance", "halfDamage", "outgoing", "participantHalfDamage",
        "ignoreDamage", "clearSuppression", "suppressStrife",
    ];
    const EFFECT: &[&str] = &[
        "suppress-support", "resolution-psi", "supply-only", "next-fleet-half", "block-entry", "suppress-opposition",
        "ban-ability", "global-entry-ban",
    ];
    let unknown = |key: &str, kinds: &[&str]| {
        list(world, key)
            .iter()
            .any(|entry| !entry.get("kind").and_then(Value::as_str).is_some_and(|kind| kinds.contains(&kind)))
    };
    if unknown("turnRules", TURN) {
        Some("turnRules.kind")
    } else if unknown("actionGrants", GRANT) {
        Some("actionGrants.kind")
    } else if unknown("participationEffects", EFFECT) {
        Some("participationEffects.kind")
    } else {
        None
    }
}

fn beginning_rating(value: &Value) -> bool {
    only(value, &["turn", "rating"])
        && value.get("turn").is_some_and(natural)
        && value.get("rating").and_then(Value::as_f64).is_some_and(|rating| rating >= 0.0)
}

fn president(value: &Value, seats: &[&str], turn: i64) -> bool {
    only(value, &["turn", "actor"])
        && value.get("turn").and_then(Value::as_i64).is_some_and(|t| (0..=turn).contains(&t))
        && value.get("actor").is_none_or(|actor| actor.as_str().is_some_and(|actor| seats.contains(&actor)))
}

fn seats(state: &Value) -> Vec<&str> {
    list(state, "factions").iter().filter_map(|seat| seat.get("seatId").and_then(Value::as_str)).collect()
}

// ts: publicWorldProblem: new state fields must be reviewed, not silently dropped.
pub(super) fn public_world_problem(state: &Value) -> Option<&'static str> {
    if let Some(problem) = effect_kinds(state) {
        return Some(problem);
    }
    let seats = seats(state);
    let turn = state.get("turn").and_then(Value::as_i64).unwrap_or_default();
    if !directed_history(state.get("changeLog"), &seats, turn) {
        return Some("changeLog");
    }
    if state.get("reactionPresidentConflictSeat").is_some_and(|value| !president(value, &seats, turn)) {
        return Some("reactionPresidentConflictSeat");
    }
    if list(state, "factions")
        .iter()
        .any(|seat| seat.get("beginningTurnRating").is_some_and(|rating| !beginning_rating(rating)))
    {
        return Some("beginningTurnRating");
    }
    let all = |key: &str| list(state, key).iter().collect::<Vec<_>>();
    let sections: [(&'static str, Vec<&Value>, &[&str]); 13] = [
        ("sponsoredCardHistory", all("sponsoredCardHistory"), &["definitionId", "playerSeat", "turn"]),
        (
            "assistantDiscounts",
            list(state, "factions").iter().flat_map(|seat| list(seat, "assistantDiscounts")).collect(),
            &["printedExtra", "ambassadorId", "generation", "turn", "amount", "actionId"],
        ),
        ("relations", all("relations"), RELATION),
        (
            "treaties",
            list(state, "relations").iter().filter_map(|relation| relation.get("treaty")).collect(),
            &["id", "races", "partners", "sourceId"],
        ),
        ("turnRules", all("turnRules"), TURN_RULE),
        ("actionGrants", all("actionGrants"), ACTION_GRANT),
        ("actionControls", all("actionControls"), ACTION_CONTROL),
        ("participationEffects", all("participationEffects"), PARTICIPATION_EFFECT),
        ("participationHistory", all("participationHistory"), &["sourceId", "generation", "turn", "conflictId", "supported"]),
        ("actionBans", all("actionBans"), &["id", "sourceId", "generation", "turn", "key"]),
        ("conflictVictories", all("conflictVictories"), &["conflictId", "seatId", "turn"]),
        (
            "actionChances",
            state.get("actionChances").and_then(Value::as_object).map(|all| all.values().collect()).unwrap_or_default(),
            &["turn", "count"],
        ),
        ("isa", state.get("isa").into_iter().collect(), &["exists", "founderSeat", "members"]),
    ];
    sections
        .into_iter()
        .find(|(_, entries, allowed)| entries.iter().any(|entry| !only(entry, allowed)))
        .map(|(name, _, _)| name)
}

fn assign(target: &mut Map<String, Value>, values: &Value, keys: &[&str]) -> EngineResult<()> {
    let Some(values) = values.as_object() else {
        return reject("Invalid public world field.");
    };
    for (key, value) in values {
        if !keys.contains(&key.as_str()) || value.is_array() || value.is_object() {
            return reject("Invalid public world field.");
        }
        target.insert(key.clone(), value.clone());
    }
    Ok(())
}

// ts: restorePublicWorld
pub(super) fn restore_public_world(state: &mut Value, world: &Value) -> EngineResult<()> {
    if effect_kinds(world).is_some() {
        return reject("Unsupported public effect kind.");
    }
    let known: Vec<String> = seats(state).into_iter().map(str::to_owned).collect();
    let known: Vec<&str> = known.iter().map(String::as_str).collect();
    let turn = state.get("turn").and_then(Value::as_i64).unwrap_or_default();
    let presidency = world.get("reactionPresidentConflictSeat");
    if presidency.is_some_and(|value| !president(value, &known, turn)) {
        return reject("Invalid Conflict Round presidency snapshot.");
    }
    if !directed_history(world.get("changeLog"), &known, turn) {
        return reject("Invalid public directed-change history.");
    }
    if list(world, "turnRules").iter().any(|rule| rule.get("kind").is_some_and(|kind| kind == "catchup-draw")) {
        return reject("Unknown draw transition: catchup-draw.");
    }
    let target = state.as_object_mut().ok_or(EngineError::Invariant("a state is an object"))?;
    assign(target, &field(world, "scalars"), WORLD_SCALARS)?;
    match presidency {
        Some(value) => target.insert("reactionPresidentConflictSeat".into(), value.clone()),
        None => target.remove("reactionPresidentConflictSeat"),
    };
    for (to, from) in [
        ("changeLog", "changeLog"), ("usedUnique", "usedRecruitIdentities"), ("sponsoredCardHistory", "sponsoredCardHistory"),
        ("tensions", "tensions"), ("civilWarRaces", "civilWarRaces"), ("initiative", "initiative"), ("passMarks", "passMarks"),
        ("isa", "isa"), ("relations", "relations"), ("actionGrants", "actionGrants"), ("actionControls", "actionControls"),
        ("participationEffects", "participationEffects"), ("turnRules", "turnRules"),
        ("participationHistory", "participationHistory"), ("actionBans", "actionBans"),
        ("conflictVictories", "conflictVictories"), ("lastChanceSequence", "lastChanceSequence"),
        ("actionOrdinal", "actionOrdinal"), ("actionChances", "actionChances"),
    ] {
        match world.get(from) {
            Some(value) => target.insert(to.into(), value.clone()),
            None => target.remove(to),
        };
    }
    for seat in list(world, "factions") {
        let found = target
            .get_mut("factions")
            .and_then(Value::as_array_mut)
            .and_then(|all| all.iter_mut().find(|entry| entry.get("seatId") == seat.get("seatId")))
            .and_then(Value::as_object_mut);
        let Some(found) = found else {
            return reject("Unknown public faction.");
        };
        assign(found, &field(seat, "values"), FACTION_SCALARS)?;
        match seat.get("beginningTurnRating") {
            Some(rating) if !beginning_rating(rating) => return reject("Invalid beginning-turn rating."),
            Some(rating) => found.insert("beginningTurnRating".into(), rating.clone()),
            None => found.remove("beginningTurnRating"),
        };
        found.insert("healRotations".into(), field(seat, "healRotations"));
        found.insert("assistantDiscounts".into(), field(seat, "assistantDiscounts"));
    }
    Ok(())
}
