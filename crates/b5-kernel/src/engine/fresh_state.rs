//! A new match's starting state (ts: createMatchState, model.ts), for engines that rebuild a world
//! from a public packet the way TypeScript's `nativePublicState` does.

use super::{
    Engine,
    error::{EngineError, EngineResult},
};
use crate::model::{MatchState, js};
use serde_json::{Map, Value, json};
use std::cmp::Ordering;

/// The fields of `createMatchState` that do not depend on its arguments.
const FIXED_FIELDS: &str = r#"{
    "version": 0, "status": "setup", "turn": 0, "phase": "setup", "substep": "decks",
    "initiative": [], "instances": {}, "conflicts": [], "civilWarRaces": [], "relations": [],
    "babylon5Influence": 4, "shadowInfluence": 4, "vorlonInfluence": 4, "shadowWar": false,
    "shadowVorlonInfluenceLocked": false, "controlBidUsedTurn": {}, "skipActionRoundUntilTurn": null,
    "forbidSustainUntilTurn": null, "forbidEventsUntilTurn": null,
    "forbidCharacterSponsorUntilTurn": null, "cannotAttackUntilTurn": null,
    "onlyInitiatorMayDeclareSeat": null, "onlyInitiatorMayDeclareUntilTurn": null,
    "isa": {"exists": false, "founderSeat": null, "members": []}, "pending": null, "events": [],
    "randomLog": [], "operations": [], "leadersWorldConflictLosses": [], "eventPlays": [],
    "aftermathPlays": [], "observedMarkedPlays": [], "usedUnique": [], "bannedIdentityKeys": [],
    "removedPersonalities": [], "everEnteredNames": [], "playerVoteEffect": null,
    "babylon4Rebuild": null, "receipts": {}, "acknowledged": {}, "decksSubmitted": {},
    "openingsSelected": {}, "discardOrder": {}, "deckOrder": {}, "crusadeOrder": {},
    "crusadeHostId": {}, "resumeStack": [], "nextSerial": 1, "sequence": 0, "readyRounds": 0,
    "activeSeat": null, "passMarks": [], "cursor": 0, "resolutionQueue": [], "aftermathMarks": [],
    "grantLinks": [], "preferences": {}, "winners": [], "fractionProbe": null, "costProbe": null,
    "triggerSerial": 0, "revealedThisTrigger": [], "responseQueue": [], "responseIndex": 0,
    "lastChanceSequence": {}, "actionOrdinal": {}, "actionChances": {}, "configFrozen": false,
    "mercenaryTie": false, "currentArgs": {}, "deckBottomsArePrivate": true, "attackContext": null,
    "changeLog": [], "lab": false, "labInstalled": false, "labBooted": false, "labViewSeat": null,
    "labNote": ""
}"#;

// ts: initialTension (model.ts)
pub(super) fn initial_tension(a: &str, b: &str) -> i64 {
    let (low, high) = if js::compare_utf16(a, b) == Ordering::Greater { (b, a) } else { (a, b) };
    match (low, high) {
        ("Centauri", "Human") => 1,
        ("Human", "Minbari") => 3,
        ("Centauri", "Narn") => 4,
        _ => 2,
    }
}

fn text<'v>(seat: &'v Value, key: &str) -> EngineResult<&'v str> {
    seat.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| EngineError::InvalidContent(format!("a faction setup lacks {key}")))
}

impl Engine {
    // ts: createMatchState (model.ts)
    /// The starting state of a match for these seats. Each seat gives `seatId`, `race`,
    /// `factionId`, `displayName` and `designations`, as TypeScript's `FactionSetup`.
    pub fn fresh_match_state(match_id: &str, manifest: &Value, seats: &[Value], seed: f64) -> EngineResult<MatchState> {
        let mut factions = Vec::new();
        let mut races: Vec<&str> = Vec::new();
        for seat in seats {
            let race = text(seat, "race")?;
            let designations: Vec<&str> = seat
                .get("designations")
                .and_then(Value::as_array)
                .ok_or_else(|| EngineError::InvalidContent("a faction setup lacks designations".to_owned()))?
                .iter()
                .filter_map(Value::as_str)
                .collect();
            let has = |name: &str| designations.contains(&name);
            factions.push(json!({
                "seatId": text(seat, "seatId")?, "race": race, "factionId": text(seat, "factionId")?,
                "displayName": text(seat, "displayName")?, "designations": designations, "originalRace": race,
                "influenceRating": 4, "appliedInfluence": 0, "temporaryInfluence": 0,
                "unrest": if race == "Non-Aligned" { 2 } else { 1 },
                "eliminated": false, "forfeitCause": null, "standardVictoryEligible": true, "powerBonus": 0,
                "thresholdReduction": 0, "sponsorDiscount": 0, "ambassadorInstanceId": null,
                "conflictDeclared": false, "healRotations": [], "mercenaryBids": {},
                "drakh": has("drakh"), "psiCorps": has("psi-corps"), "homeFaction": has("home-faction"),
                "voteWeight": 0, "lastSubstantiveSequence": 0,
            }));
            if !races.contains(&race) {
                races.push(race);
            }
        }
        let mut tensions = Map::new();
        for from in &races {
            for to in &races {
                if from != to {
                    tensions.insert(format!("{from}->{to}"), json!(initial_tension(from, to)));
                }
            }
        }
        for (i, a) in seats.iter().enumerate() {
            for b in seats.iter().skip(i + 1) {
                if text(a, "race")? == text(b, "race")? {
                    let (x, y) = (text(a, "factionId")?, text(b, "factionId")?);
                    tensions.insert(format!("{x}->{y}"), json!(2));
                    tensions.insert(format!("{y}->{x}"), json!(2));
                }
            }
        }
        let mut state: Value = serde_json::from_str(FIXED_FIELDS)
            .map_err(|error| EngineError::InvalidContent(format!("the fixed fields of a fresh state: {error}")))?;
        let fields = state.as_object_mut().ok_or(EngineError::Invariant("a fresh state is an object"))?;
        fields.insert("matchId".to_owned(), json!(match_id));
        fields.insert("manifest".to_owned(), manifest.clone());
        fields.insert("factions".to_owned(), Value::Array(factions));
        fields.insert("startingTensions".to_owned(), Value::Object(tensions.clone()));
        fields.insert("tensions".to_owned(), Value::Object(tensions));
        fields.insert("randomState".to_owned(), json!(js::to_uint32(seed)));
        MatchState::from_value(state).map_err(|error| EngineError::InvalidContent(format!("a fresh match state: {error}")))
    }
}
