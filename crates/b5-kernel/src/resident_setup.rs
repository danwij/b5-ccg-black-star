use crate::resident_crusade::{CrusadeHistory, basic_crusade_host};
use crate::resident_decks::submitted_instance;
use crate::resident_opening::{
    AmbassadorSetup, crusade_trait, gambler_marks_seen, has_crusade_trait,
};
use crate::{Admission, KernelError, MAX_SAFE_INTEGER, ResidentMatch};
use serde_json::{Map, Value, json};
use std::collections::HashSet;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum SetupBoard {
    Empty,
    Submitted,
    Openings,
    Declarations,
    Actions,
    Aftermath,
    Draw,
    Ready,
}

impl SetupBoard {
    fn has_openings(self) -> bool {
        self == Self::Openings || self.is_playing()
    }

    fn is_playing(self) -> bool {
        self == Self::Declarations || self.has_action_history()
    }

    fn has_action_history(self) -> bool {
        matches!(
            self,
            Self::Actions | Self::Aftermath | Self::Draw | Self::Ready
        )
    }
}

fn empty_array(value: &Value) -> bool {
    value.as_array().is_some_and(Vec::is_empty)
}

fn valid_rekey(key: &Value, prefix: &str, minimum: u64, next: u64) -> bool {
    key.as_str()
        .and_then(|key| key.strip_prefix(prefix))
        .and_then(|serial| serial.parse::<u64>().ok())
        .is_some_and(|serial| serial > minimum && serial < next)
}

fn empty_object(value: &Value) -> bool {
    value.as_object().is_some_and(serde_json::Map::is_empty)
}

fn js_boolean(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(value) => *value,
        Value::Number(value) => value.as_f64().is_some_and(|number| number != 0.0),
        Value::String(value) => !value.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn empty_seat_lists(value: &Value) -> bool {
    value
        .as_object()
        .is_some_and(|lists| lists.values().all(empty_array))
}

// Accept only the supported parts of turn-zero setup produced by the reference.
// New state fields require an explicit review before this slice can handle them.
fn setup_field(key: &str, value: &Value, board: SetupBoard, turn: u64, ready_start: bool) -> bool {
    if key == "preferences" {
        return value.as_object().is_some_and(|preferences| {
            preferences.values().all(|preference| {
                preference
                    .as_object()
                    .is_some_and(|fields| fields.len() == 1)
                    && preference["autoDeclineOptional"].is_boolean()
            })
        });
    }
    if board.is_playing() {
        match key {
            "isa" if (board.has_action_history() || turn > 1) && value["exists"] == true => {
                return value["founderSeat"].is_string() && value["members"].is_array();
            }
            "forbidSustainUntilTurn" => {
                return value.is_null()
                    || value
                        .as_u64()
                        .is_some_and(|end| (turn..=turn.saturating_add(1)).contains(&end));
            }
            "cannotAttackUntilTurn"
            | "forbidEventsUntilTurn"
            | "forbidCharacterSponsorUntilTurn"
            | "skipActionRoundUntilTurn"
            | "onlyInitiatorMayDeclareUntilTurn" => {
                return value.is_null()
                    || value
                        .as_u64()
                        .is_some_and(|end| (turn..=MAX_SAFE_INTEGER).contains(&end));
            }
            "onlyInitiatorMayDeclareSeat" => return value.is_null() || value.is_string(),
            "usedUnique" => {
                return value
                    .as_array()
                    .is_some_and(|entries| entries.iter().all(Value::is_string));
            }
            "conflictPolicies" | "turnRules" => return value.is_array(),
            "participationEffects"
            | "gestalts"
            | "globalShadowDiscounts"
            | "delayedPowerBonuses"
            | "zathrasEffects"
            | "conflictEntryPolicies"
            | "drawObligations"
            | "worldGoneMad"
            | "conflictOrderEffects"
            | "unexpectedActivities"
            | "fateIgnores"
            | "grantedAbilityActions"
                if board.is_playing() =>
            {
                return value.is_array();
            }
            "conflicts"
            | "resolutionQueue"
            | "aftermathMarks"
            | "attackHistory"
            | "agendaVictoryLosses"
            | "participationHistory"
            | "conflictVictories" => return value.is_array(),
            "revealedThisTrigger" => {
                return value
                    .as_array()
                    .is_some_and(|entries| entries.iter().all(Value::is_string));
            }
            "babylon5Influence" => {
                return value
                    .as_u64()
                    .is_some_and(|amount| amount <= MAX_SAFE_INTEGER);
            }
            "babylonReachedTwentyBeforeShadowWar" => return value == true,
            "eventPlays" | "observedMarkedPlays" if board.has_action_history() || turn > 1 => {
                return value.is_array();
            }
            "discardOrder" => {
                return value
                    .as_object()
                    .is_some_and(|seats| seats.values().all(Value::is_array));
            }
            "readyRounds" => return value == turn.saturating_sub(if ready_start { 2 } else { 1 }),
            "civilWarRaces" | "relations" => return value.is_array(),
            "warObservedTurn" => {
                return value
                    .as_u64()
                    .is_some_and(|observed| (1..=turn).contains(&observed));
            }
            "neutralizationHistory" => return value.is_array(),
            "shadowInfluence" | "vorlonInfluence" => return value.as_u64().is_some(),
            "changeLog" | "aftermathPlays" | "retainedAftermathHistory" => return value.is_array(),
            "leadersWorldConflictLosses" => return value.is_array(),
            _ => {}
        }
    }
    if board.is_playing() && turn > 1 {
        match key {
            "hostBoostUses"
            | "delayedCharacterDamage"
            | "borrowedDiscardCharacters"
            | "readyPayments" => return empty_array(value),
            "mobilizationResolutionTurn" | "resolutionSearchTurn" => {
                let started_in_resolution =
                    board == SetupBoard::Aftermath && key == "mobilizationResolutionTurn";
                return value
                    == if board == SetupBoard::Draw || started_in_resolution {
                        turn
                    } else {
                        turn - 1
                    };
            }
            "drawRoundStart" => {
                return value["turn"]
                    == if board == SetupBoard::Draw {
                        turn
                    } else {
                        turn - 1
                    }
                    && value["handSizes"].is_object();
            }
            "freeDrawForfeits" => {
                return value
                    == &json!({"turn":if board == SetupBoard::Draw { turn } else { turn - 1 },"seats":[]});
            }
            "triggerSerial" | "responseIndex" => return value.as_u64().is_some(),
            "everEnteredNames"
            | "sponsoredCardHistory"
            | "ongoingSponsorships"
            | "drawHistory"
            | "paymentReceipts"
            | "nativeCharacterRotations"
            | "sourceActions"
            | "nativeCharacterActions"
            | "operations" => return value.is_array(),
            "actionOpportunitySeat" => return value.is_string(),
            "lastChanceSequence" | "actionOrdinal" | "actionChances" => return value.is_object(),
            _ => {}
        }
    }
    if board == SetupBoard::Ready {
        match key {
            "phase" => return value == "ready",
            "substep" => return value == "sustain",
            "readyResourcesOpen" => return value == true,
            "reactionPresidentConflictSeat" => return value == &json!({"turn":turn-1}),
            "pending" => {
                return (value["kind"] == "sustain" && value["resume"]["flow"] == "sustain")
                    || (value["kind"] == "target"
                        && value["resume"]["flow"] == "flagship-transfer");
            }
            _ => {}
        }
    }
    if board == SetupBoard::Aftermath {
        match key {
            "phase" => return value == "resolution",
            "substep" => return value == "aftermath" || value == "order",
            "pending" => {
                return matches!(
                    (value["kind"].as_str(), value["resume"]["flow"].as_str()),
                    (Some("aftermath"), Some("aftermath"))
                        | (Some("babylon4-offer"), Some("babylon4-offer"))
                        | (Some("babylon4-remove"), Some("babylon4-remove"))
                        | (Some("babylon4-add"), Some("babylon4-add"))
                        | (Some("babylon4-hand"), Some("babylon4-hand"))
                        | (Some("list"), Some("aftermath-resolution"))
                        | (Some("list"), Some("council-vote-order"))
                        | (Some("vote"), Some("vote"))
                        | (Some("return-conflict-hand"), Some("return-conflict-hand"))
                );
            }
            "voteRound" | "councilVoteEffect" => return value.is_object(),
            "babylon4Rebuild" => return value.is_null() || value.is_object(),
            "resolvingConflictId" => return value.is_string(),
            "mobilizationResolutionTurn" => return value == turn,
            _ => {}
        }
    }
    if board == SetupBoard::Draw {
        match key {
            "phase" => return value == "draw",
            "substep" => return value == "cleanup",
            "pending" => {
                return matches!(value["kind"].as_str(), Some("discard" | "buy"))
                    && value["kind"] == value["resume"]["flow"];
            }
            "mobilizationResolutionTurn" | "resolutionSearchTurn" => return value == 1,
            "drawRoundStart" => return value["turn"] == 1 && value["handSizes"].is_object(),
            "freeDrawForfeits" => return value == &json!({"turn":1,"seats":[]}),
            "drawHistory" => return value.is_array(),
            "discardOrder" => {
                return value
                    .as_object()
                    .is_some_and(|seats| seats.values().all(Value::is_array));
            }
            _ => {}
        }
    }
    if board.is_playing() && key == "characterPayments" {
        return value.as_array().is_some_and(|rows| !rows.is_empty());
    }
    if board.is_playing() && key == "corporateDebts" {
        return value.as_array().is_some_and(|debts| !debts.is_empty());
    }
    if board.is_playing() && key == "specialCardPlayHistory" {
        return value.is_array();
    }
    if board.is_playing() && key == "removedPersonalities" {
        return value
            .as_array()
            .is_some_and(|items| items.iter().all(Value::is_string));
    }
    if board.has_action_history() {
        match key {
            "phase" => return value == "action",
            "substep" => return value == "actions",
            "conflicts" => return empty_array(value),
            "immediateDeclaration" => return value.is_object(),
            "voteRound" | "cardPlayWindow" => {
                return board == SetupBoard::Actions && value.is_object();
            }
            "pending" => {
                return ((value["kind"] == "list"
                    && value["resume"]["flow"] == "immediate-declaration-source")
                    || (value["kind"] == "war-target" && value["resume"]["flow"] == "war-target")
                    || (value["kind"] == "action" && value["resume"]["flow"] == "action")
                    || (value["kind"] == "vote" && value["resume"]["flow"] == "vote")
                    || (value["kind"] == "list"
                        && value["resume"]["flow"] == "card-play-negation")
                    || (value["kind"] == "list"
                        && value["resume"]["flow"] == "participation-ability")
                    || (value["kind"] == "list" && value["resume"]["flow"] == "build-pick")
                    || (value["kind"] == "sponsor-pick"
                        && value["resume"]["flow"] == "sponsor-pick")
                    || (value["kind"] == "amount" && value["resume"]["flow"] == "repair-amount")
                    || (value["kind"] == "list"
                        && value["resume"]["flow"] == "isa-ambassador-repair")
                    || (value["kind"] == "attach-contingency"
                        && value["resume"]["flow"] == "attach-contingency")
                    || (value["kind"] == "attach-enhancement"
                        && value["resume"]["flow"] == "attach-enhancement")
                    || (value["kind"] == "list" && value["resume"]["flow"] == "fleet-mode")
                    || (value["kind"] == "list"
                        && matches!(
                            value["resume"]["flow"].as_str(),
                            Some(
                                "tualakh-ability"
                                    | "enhancement-highest-ability"
                                    | "sponsorship-race"
                                    | "exposed-attack"
                                    | "ability-target"
                            )
                        ))
                    || (value["kind"] == "event-mark-cost"
                        && value["resume"]["flow"] == "event-mark-cost")
                    || (value["kind"] == "signed-delta"
                        && value["resume"]["flow"] == "signed-delta"
                        && value["resume"]["mode"] == "event")
                    || (value["kind"] == "target"
                        && value["resume"]["flow"] == "target"
                        && value["resume"]["mode"] == "event")
                    || (value["kind"] == "response"
                        && value["resume"]["flow"] == "response"
                        && matches!(
                            value["resume"]["trigger"].as_str(),
                            Some(
                                "characterSponsored"
                                    | "duringCouncilVote"
                                    | "councilVotePassed"
                                    | "discardRetrieve"
                            )
                        )))
                    && value["chooserSeat"].is_string()
                    && value["decisionId"].is_string();
            }
            "actionOpportunitySeat" => return value.is_string(),
            "pendingDiscardRetrieval" => return value.is_object(),
            "lastChanceSequence" | "actionOrdinal" | "actionChances" => return value.is_object(),
            "triggerSerial" | "responseIndex" => return value.as_u64().is_some(),
            "passMarks"
            | "responseQueue"
            | "resumeStack"
            | "sponsoredCardHistory"
            | "ongoingSponsorships"
            | "observedMarkedPlays"
            | "everEnteredNames"
            | "drawHistory"
            | "paymentReceipts"
            | "operations"
            | "nativeCharacterRotations"
            | "sourceActions"
            | "nativeCharacterActions" => return value.is_array(),
            _ => {}
        }
    }
    if board.is_playing() {
        match key {
            "status" => return value == "playing",
            "phase" => return value == "conflict",
            "substep" => return value == "declare",
            "turn" => return value == turn,
            "cursor" => return value.as_u64().is_some(),
            "initiative" | "conflicts" => return value.is_array(),
            "configFrozen" => return value == true,
            "reactionPresidentConflictSeat" => return value == &json!({"turn":turn}),
            "pending" => {
                return matches!(
                    value["kind"].as_str(),
                    Some(
                        "declare"
                            | "war-target"
                            | "any-in-play-conflict-target"
                            | "faction-conflict-target"
                    )
                ) && value["resume"]["flow"] == value["kind"]
                    && value["chooserSeat"].is_string()
                    && value["decisionId"].is_string();
            }
            _ => {}
        }
    }
    if board.has_openings() {
        match key {
            "deckOrder" | "crusadeOrder" | "crusadeHostId" => return value.is_object(),
            "pending" => {
                return value.is_null()
                    || (value["resume"]["flow"] == "crusade-pile"
                        && value["chooserSeat"].is_string()
                        && value["decisionId"].is_string());
            }
            "activeSeat" => return value.is_null() || value.is_string(),
            "bannedIdentityKeys" => return value.is_array(),
            "sheridanSucceededSinclair" | "sinclairAssumedReplaced" => return value == true,
            "randomLog" => {
                return value
                    .as_array()
                    .is_some_and(|log| log.iter().all(Value::is_string));
            }
            "openingsSelected" => {
                return value
                    .as_object()
                    .is_some_and(|seats| seats.values().all(Value::is_boolean));
            }
            _ => {}
        }
    }
    if board != SetupBoard::Empty {
        match key {
            "instances" | "submittedDeckLists" | "currentArgs" => return value.is_object(),
            "decksSubmitted" | "openingsSelected" => {
                return value.as_object().is_some_and(|fields| {
                    fields
                        .values()
                        .all(|flag| flag == &(key == "decksSubmitted"))
                });
            }
            "nextSerial" => {
                return value
                    .as_u64()
                    .is_some_and(|serial| (1..=MAX_SAFE_INTEGER).contains(&serial));
            }
            "configFrozen" => return value.is_boolean(),
            _ => {}
        }
    }
    match key {
        "matchId" => value.is_string(),
        "version" | "sequence" | "randomState" => value.is_number(),
        "privateRandom" => value.is_null() || value.is_object(),
        "manifest" => value.is_object(),
        "status" | "phase" => value == "setup",
        "substep" => value == "decks",
        "turn" | "readyRounds" | "cursor" | "triggerSerial" | "responseIndex" => value == 0,
        "nextSerial" => value == 1,
        "babylon5Influence" | "shadowInfluence" | "vorlonInfluence" => value == 4,
        "deckBottomsArePrivate" => value.is_boolean(),
        "shadowWar"
        | "shadowVorlonInfluenceLocked"
        | "configFrozen"
        | "mercenaryTie"
        | "lab"
        | "labInstalled"
        | "labBooted" => value == false,
        "fractionProbe" if board.is_playing() => {
            value.is_null() || value == &json!({"rounded": 3, "groups": 2})
        }
        "costProbe" if board.is_playing() => {
            value.is_null() || value == &json!({"defined": false, "value": null})
        }
        "fractionProbe" | "costProbe" => value.is_null(),
        "skipActionRoundUntilTurn"
        | "forbidSustainUntilTurn"
        | "forbidEventsUntilTurn"
        | "forbidCharacterSponsorUntilTurn"
        | "cannotAttackUntilTurn"
        | "onlyInitiatorMayDeclareSeat"
        | "onlyInitiatorMayDeclareUntilTurn"
        | "pending"
        | "playerVoteEffect"
        | "babylon4Rebuild"
        | "activeSeat"
        | "attackContext"
        | "labViewSeat" => value.is_null(),
        "instances" | "controlBidUsedTurn" | "decksSubmitted" | "openingsSelected"
        | "deckOrder" | "crusadeOrder" | "crusadeHostId" | "lastChanceSequence"
        | "actionOrdinal" | "actionChances" => empty_object(value),
        "currentArgs" => value.is_object(),
        "initiative"
        | "conflicts"
        | "civilWarRaces"
        | "relations"
        | "randomLog"
        | "operations"
        | "leadersWorldConflictLosses"
        | "eventPlays"
        | "aftermathPlays"
        | "observedMarkedPlays"
        | "usedUnique"
        | "bannedIdentityKeys"
        | "removedPersonalities"
        | "everEnteredNames"
        | "resumeStack"
        | "passMarks"
        | "resolutionQueue"
        | "aftermathMarks"
        | "winners"
        | "revealedThisTrigger"
        | "responseQueue"
        | "changeLog" => empty_array(value),
        "grantLinks" if board.is_playing() => value.is_array(),
        "grantLinks" => empty_array(value),
        "receipts" | "tensions" | "startingTensions" => value.is_object(),
        "acknowledged" => value
            .as_object()
            .is_some_and(|seats| seats.values().all(Value::is_boolean)),
        "discardOrder" | "discardUnknown" => empty_seat_lists(value),
        "events" | "factions" => value.is_array(),
        "isa" => value == &json!({"exists":false,"founderSeat":null,"members":[]}),
        "labNote" => value == "",
        _ => false,
    }
}

fn safe_seat_integer(value: &Value) -> bool {
    value
        .as_i64()
        .is_some_and(|amount| amount.unsigned_abs() <= MAX_SAFE_INTEGER)
}

fn typed_sponsorship_discount(value: &Value) -> bool {
    let Some(fields) = value.as_object() else {
        return false;
    };
    fields.keys().all(|key| {
        matches!(
            key.as_str(),
            "amount" | "turn" | "trait" | "race" | "cardType"
        )
    }) && safe_seat_integer(&value["amount"])
        && value["turn"].as_u64().is_some()
        && value
            .get("trait")
            .is_none_or(|trait_name| trait_name.is_string())
        && value.get("race").is_none_or(|race| race.is_string())
        && value
            .get("cardType")
            .is_none_or(|card_type| card_type == "enhancement")
}

fn setup_seat_field(key: &str, value: &Value, opened: bool, board: SetupBoard, turn: u64) -> bool {
    if board.is_playing() && key == "scheduledInfluence" {
        return value.is_array();
    }
    if key == "lastTargetOfWonWarTurn" && board.is_playing() {
        return value
            .as_u64()
            .is_some_and(|war_turn| (1..=turn).contains(&war_turn));
    }
    if board.is_playing() && turn > 1 {
        match key {
            "scheduledInfluence" | "restrictedRestorations" => return empty_array(value),
            "extraCardConflictUsed" => return value == false,
            "extraCardConflictsUsed" => return value == 0,
            "lastSubstantiveSequence" | "lastPassSequence" => return value.as_u64().is_some(),
            "bankedSponsorshipDiscount" => return safe_seat_integer(value),
            _ => {}
        }
    }
    if board.has_action_history() {
        match key {
            "appliedInfluence" | "lastSubstantiveSequence" | "lastPassSequence" => {
                return value.as_u64().is_some();
            }
            "healRotations" => return value.is_array(),
            "continuityApplication" => return value.is_object(),
            "bankedSponsorshipDiscount" => return safe_seat_integer(value),
            _ => {}
        }
    }
    if board.is_playing() {
        match key {
            "temporaryInfluence" => {
                return value
                    .as_i64()
                    .is_some_and(|amount| (0..=MAX_SAFE_INTEGER as i64).contains(&amount));
            }
            "powerBonus" if board.has_action_history() || turn > 1 => {
                return value
                    .as_i64()
                    .is_some_and(|power| power.unsigned_abs() <= MAX_SAFE_INTEGER);
            }
            "conflictDeclared" => return value.is_boolean(),
            "beginningTurnRating" => return value.is_object(),
            "continuityApplication" => return value == &json!({"turn":turn,"applied":0}),
            "printedConflictDeclinedTurn"
            | "openDeclarationsDeclinedTurn"
            | "recaptureDeclinedTurn" => {
                return value
                    .as_u64()
                    .is_some_and(|value| (1..=turn).contains(&value));
            }
            _ => {}
        }
    }
    match key {
        "seatId" | "race" | "originalRace" | "factionId" | "displayName" => value.is_string(),
        "designations" => value
            .as_array()
            .is_some_and(|items| items.iter().all(Value::is_string)),
        "influenceRating" | "unrest" => value.is_number(),
        "sponsorDiscount" | "thresholdReduction" if board.is_playing() => safe_seat_integer(value),
        "sponsorDiscount" | "thresholdReduction" => value == 0,
        "typedSponsorshipDiscounts" if board.is_playing() => value
            .as_array()
            .is_some_and(|entries| entries.iter().all(typed_sponsorship_discount)),
        "appliedInfluence"
        | "temporaryInfluence"
        | "powerBonus"
        | "voteWeight"
        | "lastSubstantiveSequence"
        | "directRatingBonusApplied" => value == 0,
        "eliminated" | "conflictDeclared" => value == false,
        "standardVictoryEligible" | "drakh" | "psiCorps" | "homeFaction" => value.is_boolean(),
        "forfeitCause" => value.is_null(),
        "ambassadorInstanceId" if board == SetupBoard::Openings && !opened => {
            value.is_null() || value.is_string()
        }
        "ambassadorInstanceId" if opened => value.is_string(),
        "ambassadorInstanceId" => value.is_null(),
        "healRotations" => empty_array(value),
        "roundGambler" => board.has_openings() && value.is_object(),
        "mercenaryBids" => empty_object(value),
        "continuityApplication" => value == &json!({"turn":0,"applied":0}),
        _ => false,
    }
}

// Deck replacement removes the old cards immediately and leaves some ordered
// references in the checkpoint. All retired IDs predate the current deck.
fn validate_retired_opening_ids<'a>(
    seat: &str,
    instances: &Map<String, Value>,
    ids: impl Iterator<Item = Option<&'a str>>,
    seen: &mut HashSet<&'a str>,
) -> Option<()> {
    let serial = |id: &str| id.strip_prefix("inst-")?.parse::<u64>().ok();
    let first_replacement = instances
        .iter()
        .filter(|(_, card)| card["ownerSeat"] == seat)
        .filter_map(|(id, _)| serial(id))
        .min()?;
    for id in ids {
        let id = id?;
        let old = serial(id)?;
        if old == 0
            || first_replacement.saturating_sub(old) <= 1
            || instances.contains_key(id)
            || !seen.insert(id)
        {
            return None;
        }
    }
    Some(())
}

impl ResidentMatch {
    pub(crate) fn supports_setup_board(&self, board: SetupBoard) -> bool {
        let turn = if board.is_playing() {
            let Some(turn) = self.snapshot["turn"]
                .as_u64()
                .filter(|turn| (1..MAX_SAFE_INTEGER).contains(turn))
            else {
                return false;
            };
            turn
        } else {
            0
        };
        let consumed_ready_skips = if board.is_playing() {
            let Some(skips) = self.validate_ready_skips(turn) else {
                return false;
            };
            skips
        } else {
            std::collections::HashSet::new()
        };
        let (status, phase) = match board {
            SetupBoard::Declarations => ("playing", "conflict"),
            SetupBoard::Actions => ("playing", "action"),
            SetupBoard::Aftermath => ("playing", "resolution"),
            SetupBoard::Draw => ("playing", "draw"),
            SetupBoard::Ready => ("playing", "ready"),
            _ => ("setup", "setup"),
        };
        if (board.is_playing()
            && (self.validate_basic_temporary_abilities(turn).is_none()
                || self.validate_combat_restrictions(turn).is_none()
                || self.validate_target_conflict_policies(turn).is_none()
                || self.validate_event_turn_rules(turn).is_none()
                || self.validate_participation_effects().is_none()
                || self.validate_gestalts().is_none()
                || self.validate_shadow_discounts().is_none()
                || self.validate_power_schedules().is_none()
                || self.validate_zathras_effects().is_none()
                || self.validate_entry_policies().is_none()
                || self.validate_draw_obligations().is_none()
                || self.validate_world_obligation_history(turn).is_none()
                || self.validate_conflict_orders().is_none()
                || self.validate_unexpected_activities().is_none()
                || self.validate_fate_ignores().is_none()
                || self.validate_ability_grants().is_none()
                || self.validate_scheduled_influence().is_none()
                || self.validate_construction_tokens().is_none()
                || self.validates_sustain_policy(turn).is_none()
                || self.validates_conflict_play_restrictions(turn).is_none()
                || self.valid_unique_conflict_history().is_none()))
            || self.snapshot["status"] != status
            || self.snapshot["phase"] != phase
            || (self.snapshot["isa"]["exists"] == true
                && (self.snapshot["relations"]
                    .as_array()
                    .is_none_or(|relations| {
                        relations
                            .iter()
                            .any(|relation| relation["kind"] != "free-trade")
                    })
                    || self.snapshot["civilWarRaces"] != json!([]))
                && self.basic_war_politics().is_none())
            || !self.snapshot.as_object().is_some_and(|fields| {
                // The optional discard ledger is added at the first acknowledgment.
                fields.len()
                    == 84
                        + usize::from(fields.contains_key("discardUnknown"))
                        + usize::from(fields.contains_key("privateRandom"))
                        + usize::from(board.is_playing())
                        + usize::from(board == SetupBoard::Ready)
                        + usize::from(
                            board == SetupBoard::Actions && fields.contains_key("voteRound"),
                        )
                        + usize::from(
                            board == SetupBoard::Actions && fields.contains_key("cardPlayWindow"),
                        )
                        + usize::from(
                            board == SetupBoard::Actions
                                && fields.contains_key("pendingDiscardRetrieval"),
                        )
                        + usize::from(
                            board.has_action_history()
                                && fields.contains_key("immediateDeclaration"),
                        )
                        + if board.has_action_history() || turn > 1 {
                            1 + [
                                "paymentReceipts",
                                "nativeCharacterRotations",
                                "sourceActions",
                                "nativeCharacterActions",
                                "sponsoredCardHistory",
                                "ongoingSponsorships",
                            ]
                            .iter()
                            .filter(|key| fields.contains_key(**key))
                            .count()
                        } else {
                            0
                        }
                        + 4 * usize::from(board == SetupBoard::Draw || turn > 1)
                        + usize::from(board == SetupBoard::Aftermath)
                        + usize::from(board == SetupBoard::Aftermath && turn == 1)
                        + 2 * usize::from(
                            board == SetupBoard::Aftermath
                                && fields.contains_key("councilVoteEffect"),
                        )
                        + usize::from(
                            board.is_playing() && fields.contains_key("retainedAftermathHistory"),
                        )
                        + usize::from(board.is_playing() && fields.contains_key("drawHistory"))
                        + if turn > 1 {
                            6 + usize::from(
                                board != SetupBoard::Ready || fields.contains_key("readyPayments"),
                            )
                        } else {
                            0
                        }
                        + usize::from(
                            board.is_playing()
                                && fields.contains_key("babylonReachedTwentyBeforeShadowWar"),
                        )
                        + if board.is_playing() {
                            usize::from(fields.contains_key("specialCardPlayHistory"))
                                + usize::from(fields.contains_key("corporateDebts"))
                                + usize::from(fields.contains_key("characterPayments"))
                                + usize::from(fields.contains_key("participationHistory"))
                                + usize::from(fields.contains_key("attackHistory"))
                                + usize::from(fields.contains_key("agendaVictoryLosses"))
                                + usize::from(fields.contains_key("conflictVictories"))
                                + usize::from(fields.contains_key("warObservedTurn"))
                                + usize::from(fields.contains_key("neutralizationHistory"))
                                + usize::from(turn == 1 && fields.contains_key("conflictPolicies"))
                                + usize::from(turn == 1 && fields.contains_key("turnRules"))
                                + usize::from(fields.contains_key("participationEffects"))
                                + usize::from(fields.contains_key("gestalts"))
                                + usize::from(fields.contains_key("globalShadowDiscounts"))
                                + usize::from(
                                    turn == 1 && fields.contains_key("delayedPowerBonuses"),
                                )
                                + usize::from(fields.contains_key("zathrasEffects"))
                                + usize::from(fields.contains_key("conflictEntryPolicies"))
                                + usize::from(fields.contains_key("drawObligations"))
                                + usize::from(fields.contains_key("worldGoneMad"))
                                + usize::from(fields.contains_key("conflictOrderEffects"))
                                + usize::from(fields.contains_key("unexpectedActivities"))
                                + usize::from(fields.contains_key("fateIgnores"))
                                + usize::from(fields.contains_key("grantedAbilityActions"))
                        } else {
                            0
                        }
                        + if board.has_openings() {
                            usize::from(fields.contains_key("sheridanSucceededSinclair"))
                                + usize::from(fields.contains_key("sinclairAssumedReplaced"))
                        } else {
                            0
                        }
                        + usize::from(
                            board != SetupBoard::Empty && fields.contains_key("submittedDeckLists"),
                        )
                    && fields.iter().all(|(k, v)| {
                        setup_field(
                            k,
                            v,
                            board,
                            turn,
                            board == SetupBoard::Ready
                                && fields.get("pending").is_some_and(|pending| {
                                    pending["resume"]["flow"] == "flagship-transfer"
                                        && pending["resume"]["timing"] == "readyStart"
                                }),
                        )
                    })
            })
            || !self.snapshot["events"].is_array()
            || !self.snapshot["acknowledged"].is_object()
            || (!board.is_playing() && !empty_seat_lists(&self.snapshot["discardOrder"]))
        {
            return false;
        }

        let Some(factions) = self.snapshot["factions"].as_array() else {
            return false;
        };
        if board.has_openings() {
            let active = &self.snapshot["activeSeat"];
            let pending = &self.snapshot["pending"];
            if (!pending.is_null()
                && &pending["chooserSeat"] != active
                && !(matches!(board, SetupBoard::Declarations | SetupBoard::Actions)
                    && self.basic_superfleet_discard_choices().is_some()))
                || (!active.is_null() && !factions.iter().any(|seat| &seat["seatId"] == active))
                || (pending.is_null()
                    && active.as_str().is_some_and(|seat| {
                        self.snapshot["openingsSelected"][seat] != true
                            && !(board == SetupBoard::Openings
                                && self.snapshot["deckOrder"][seat].is_array())
                    }))
            {
                return false;
            }
        }
        let has_drakh_module = self.snapshot["manifest"]["packages"]
            .as_array()
            .is_some_and(|packages| {
                packages
                    .iter()
                    .any(|package| package["id"] == "module-drakh")
            });
        if !factions.iter().all(|faction| {
            let starts_drakh = faction["designations"]
                .as_array()
                .is_some_and(|designations| designations.iter().any(|entry| entry == "drakh"));
            // A starting designation keeps the standard-victory flag supplied at setup.
            // Conversion during play changes that flag and has its own entry effects.
            if faction["drakh"] != starts_drakh
                || (starts_drakh
                    && (!has_drakh_module || faction["standardVictoryEligible"] != true))
            {
                return false;
            }
            let opened = board.has_openings()
                && faction["seatId"]
                    .as_str()
                    .is_some_and(|id| self.snapshot["openingsSelected"][id] == true);
            faction["seatId"].as_str().is_some_and(|id| {
                id.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
                    && id
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
            }) && faction.as_object().is_some_and(|fields| {
                fields.len()
                    == 25
                        + usize::from(fields.contains_key("continuityApplication"))
                        + usize::from(fields.contains_key("directRatingBonusApplied"))
                        + usize::from(board.has_openings() && fields.contains_key("roundGambler"))
                        + if board.is_playing() {
                            1 + [
                                "printedConflictDeclinedTurn",
                                "openDeclarationsDeclinedTurn",
                                "recaptureDeclinedTurn",
                            ]
                            .iter()
                            .filter(|key| fields.contains_key(**key))
                            .count()
                        } else {
                            0
                        }
                        + usize::from(
                            (board.has_action_history() || turn > 1)
                                && fields.contains_key("lastPassSequence"),
                        )
                        + if turn > 1 { 4 } else { 0 }
                        + usize::from(
                            board.is_playing()
                                && turn <= 1
                                && fields.contains_key("scheduledInfluence"),
                        )
                        + usize::from(
                            board.is_playing() && fields.contains_key("lastTargetOfWonWarTurn"),
                        )
                        + usize::from(
                            (board.has_action_history() || turn > 1)
                                && fields.contains_key("bankedSponsorshipDiscount"),
                        )
                        + usize::from(
                            board.is_playing() && fields.contains_key("typedSponsorshipDiscounts"),
                        )
                    && fields
                        .iter()
                        .all(|(k, v)| setup_seat_field(k, v, opened, board, turn))
            })
        }) {
            return false;
        }
        if board == SetupBoard::Empty {
            return true;
        }
        let Some(next) = self.snapshot["nextSerial"].as_u64() else {
            return false;
        };
        self.snapshot["instances"]
            .as_object()
            .is_some_and(|instances| {
                if turn == 0
                    && !self.snapshot["decksSubmitted"]
                        .as_object()
                        .is_some_and(|submitted| {
                            submitted.keys().all(|seat| {
                                self.snapshot["acknowledged"][seat] == true
                                    && instances
                                        .values()
                                        .any(|card| card["ownerSeat"] == seat.as_str())
                            })
                        })
                {
                    return false;
                }
                let (deck_ids, crusade_history) = if board.has_openings() {
                    let Some(history) =
                        self.validate_crusade_history(turn, board.has_action_history(), next)
                    else {
                        return false;
                    };
                    let Some(ids) = self.opening_deck_ids(factions, instances, board, &history)
                    else {
                        return false;
                    };
                    (ids, history)
                } else {
                    (HashSet::new(), CrusadeHistory::default())
                };
                let removals = if board.is_playing() {
                    let Some(removals) = self.basic_succession_history() else {
                        return false;
                    };
                    removals
                } else {
                    Default::default()
                };
                let festivals = if board.is_playing() {
                    let Some(festivals) = self.basic_festival_reveals() else { return false; };
                    festivals
                } else {
                    Vec::new()
                };
                let payoffs = if board.is_playing() {
                    let Some(payoffs) = self.basic_payoff_reveals() else { return false; };
                    if self.snapshot["revealedThisTrigger"].as_array().is_some_and(|entries| {
                        entries.iter().any(|id| !payoffs.iter().any(|payoff| instances[payoff.source]["definitionId"] == *id)
                            && !festivals.iter().any(|festival| festival.definition == id))
                    }) { return false; }
                    payoffs
                } else {
                    Vec::new()
                };
                let native_marks = if board.is_playing() {
                    let Some(marks) = self.basic_native_mark_history() else { return false; };
                    marks
                } else {
                    Default::default()
                };
                let printed_deltas = if board.is_playing() {
                    let Some(deltas) = self.printed_deltas_at(turn) else { return false; };
                    deltas
                } else {
                    Default::default()
                };
                let mut archived_cancellations = if board.is_playing() {
                    let Some(archived) = self.archived_basic_cancellations() else {
                        return false;
                    };
                    archived.len()
                } else {
                    0
                };
                if board.is_playing() {
                    let doubled = instances.values()
                        .filter(|card| card["resolutionDouble"] == true)
                        .count();
                    if doubled > 0 && self.resolution_double_count(turn).is_none_or(|plays| doubled > plays) {
                        return false;
                    }
                }
                instances.iter().all(|(id, card)| {
                    let Some(serial) = id
                        .strip_prefix("inst-")
                        .and_then(|s| s.parse::<u64>().ok())
                        .filter(|serial| serial.checked_add(1).is_some_and(|secret| secret < next))
                    else {
                        return false;
                    };
                    let (Some(owner), Some(definition)) =
                        (card["ownerSeat"].as_str(), card["definitionId"].as_str())
                    else {
                        return false;
                    };
                    if turn == 0 && self.snapshot["decksSubmitted"][owner] != true {
                        return false;
                    }
                    let Some(seat) = factions.iter().find(|seat| seat["seatId"] == owner) else {
                        return false;
                    };
                    let mut expected = submitted_instance(owner, definition, serial);
                    if let Some(marks) = native_marks.native.get(id.as_str()) {
                        expected["marks"] = marks.clone();
                    }
                    if let Some(printed) = printed_deltas.get(id.as_str()) {
                        expected["printedDelta"] = printed["printedDelta"].clone();
                    }
                    let retired_leader = self.basic_retired_fleet_leader(id, card);
                    let retired_participant = self.basic_retired_participant(id, card);
                    let discarded_flagship = self.basic_discarded_superfleet_flagship(id, card).is_some();
                    let discarded_chip = self.basic_discarded_credit_chip(id,card).is_some();
                    let attached_character = self.basic_attached_character_enhancement(id, card).is_some();
                    let attachment = discarded_chip || discarded_flagship || self.basic_attached_flagship(id, card).is_some()
                        || attached_character
                        || self.basic_pending_attachment(id, card).is_some();
                    let world_discard = self.world_discarded_character(id, card);
                    let sponsored_psi = (turn > 1)
                        .then(|| self.sponsored_character_psi(id, card)
                            .or_else(|| world_discard.map(|(_, psi)| psi)))
                        .flatten();
                    let removed_turn = removals.get(id.as_str()).copied();
                    let reversal_payer = removed_turn.and_then(|_| self.conflict_reversal_retiree(id));
                    let named_turn = self
                        .basic_named_entry(id, card)
                        .and_then(|_| self.named_entry_record(id, card)?["turn"].as_u64());
                    let location = self.basic_location_entry(id, card);
                    let sponsored_turn = card["sponsoredAtTurn"].as_u64().filter(|_| {
                        (removed_turn.is_some() && card["entryGeneration"] == 2)
                            || reversal_payer.is_some()
                            || attachment
                            || self.basic_fleet_entry(id, card).is_some()
                            || self.basic_sponsored_group(id, card).is_some()
                            || turn > 1
                                && (sponsored_psi.is_some()
                                    || retired_leader.is_some()
                                    || retired_participant.is_some()
                                    || location.is_some()
                                    || self.basic_discarded_superfleet(id, card).is_some())
                    });
                    if sponsored_turn == Some(1) {
                        crate::resident_sponsorship::enter_sponsored_card(&mut expected, owner, 1);
                        if attached_character {
                            if let Some(uncontrolled) = card.get("uncontrolledGlobal") {
                                expected["uncontrolledGlobal"] = uncontrolled.clone();
                            } else if let Some(fields) = expected.as_object_mut() {
                                fields.shift_remove("uncontrolledGlobal");
                            }
                        }
                    }
                    if turn > 1 {
                        crate::resident_turn_one::expire_basic_card(&mut expected);
                    }
                    if let Some(entry_turn) = sponsored_turn.filter(|entry| *entry > 1) {
                        let character_attachment = self.basic_attachment_entry(id,card).is_some_and(|definition| {
                            self.snapshot["manifest"]["rulesetId"].as_str().is_some_and(|ruleset| {
                                crate::resident_sponsorship::basic_character_attachment_rule(definition,ruleset).is_some()
                            })
                        });
                        if character_attachment || discarded_chip {
                            crate::resident_sponsorship::enter_character_attachment(&mut expected,owner,entry_turn);
                            if self.basic_pending_attachment(id, card).is_some() {
                                expected["uncontrolledGlobal"] = false.into();
                            } else if (attached_character || discarded_chip)
                                && let Some(uncontrolled) = card.get("uncontrolledGlobal")
                            {
                                expected["uncontrolledGlobal"] = uncontrolled.clone();
                            }
                        } else {
                            crate::resident_sponsorship::enter_sponsored_card(&mut expected,owner,entry_turn);
                        }
                        if card["secretKey"] != expected["secretKey"] {
                            if !valid_rekey(
                                &card["secretKey"],
                                &format!("hand-{id}-"),
                                serial + 1,
                                next,
                            ) {
                                return false;
                            }
                            expected["secretKey"] = card["secretKey"].clone();
                        }
                    }
                    if named_turn.is_some() {
                        let zone = if card["rowRevision"] == 1 {
                            Value::from("support")
                        } else {
                            card["zone"].clone()
                        };
                        crate::resident_replacement::enter_named_character(&mut expected, &zone);
                        if card["secretKey"] != expected["secretKey"] {
                            if !valid_rekey(
                                &card["secretKey"],
                                &format!("hand-{id}-"),
                                serial + 1,
                                next,
                            ) {
                                return false;
                            }
                            expected["secretKey"] = card["secretKey"].clone();
                        }
                    }
                    if let Some(purged) = native_marks.printed_purges.get(id.as_str()).filter(|value| *value != &json!({})) {
                        expected["purgedPrintedMarks"] = purged.clone();
                    }
                    if let Some(definition) = location {
                        let Some((controller, prior, revision)) =
                            self.basic_location_control(id, card, u64::MAX)
                        else {
                            return false;
                        };
                        if let Some(prior) = prior {
                            let Some(suppressed) =
                                self.basic_location_suppressed(definition, controller)
                            else {
                                return false;
                            };
                            if card["zone"] != "discard" {
                                expected["controllerSeat"] = controller.into();
                            }
                            expected["suppressed"] = suppressed.into();
                            expected["capturedFromSeat"] = prior.into();
                            expected["captureMethod"] = "war".into();
                            expected["locationControlRevision"] = revision.into();
                        }
                    }
                    if board.has_openings() && self.snapshot["openingsSelected"][owner] == true {
                        match card["zone"].as_str() {
                            Some(zone @ ("innerCircle" | "removed")) if seat["ambassadorInstanceId"] == id.as_str()
                                && (zone == "innerCircle" || reversal_payer.is_some()) => {
                                expected["zone"] = zone.into();
                                if let Some((generation, _)) = reversal_payer {
                                    expected["entryGeneration"] = (generation + 1).into();
                                    expected["combatRestrictions"] = json!([]);
                                }
                                if board.is_playing() {
                                    for key in crate::resident_damage::DAMAGE_FIELDS {
                                        if let Some(value) = card.get(key) {
                                            expected[key] = value.clone();
                                        }
                                    }
                                }
                                if board.has_action_history() && card["rotated"] == true
                                    || turn > 1 && card.get("rotationSequence").is_some()
                                {
                                    if !card["rotationSequence"]
                                        .as_u64()
                                        .is_some_and(|sequence| sequence < next)
                                    {
                                        return false;
                                    }
                                    expected["rotated"] = card["rotated"].clone();
                                    expected["rotationSequence"] = card["rotationSequence"].clone();
                                    if let Some(purpose) =
                                        self.basic_development_rotation_purpose(id)
                                    {
                                        expected["rotationPurpose"] = purpose;
                                    }
                                }
                                let psi_turn = removed_turn.unwrap_or(turn);
                                if psi_turn > 1 && named_turn.is_none_or(|entered| entered < psi_turn) {
                                    let Some(psi) = self
                                        .event_catalog
                                        .as_ref()
                                        .and_then(|catalog| catalog.get(definition))
                                        .map(|def| {
                                            def["printedAbilities"]["psi"]
                                                .as_i64()
                                                .unwrap_or(0)
                                                .max(0)
                                        })
                                    else {
                                        return false;
                                    };
                                    let healed = seat["healRotations"]
                                        .as_array()
                                        .is_some_and(|heals| heals.contains(&card["id"]));
                                    let prior_neutralization = card["neutralizedAtTurn"]
                                        .as_u64()
                                        .is_some_and(|injury| injury < turn);
                                    let psi = if self.snapshot.get("attackHistory").is_some()
                                        && card.get("lastDamageTurn").is_some()
                                    {
                                        let Some((neutralized, normal)) =
                                            self.attack_damage_at_turn(id, turn - 1)
                                        else {
                                            return false;
                                        };
                                        if neutralized {
                                            0
                                        } else {
                                            psi.saturating_sub(normal).max(0)
                                        }
                                    } else if prior_neutralization
                                        && (card["neutralized"] == true || healed)
                                    {
                                        0
                                    } else if card["lastDamageTurn"]
                                        .as_u64()
                                        .is_some_and(|injury| injury < turn)
                                    {
                                        let normal = if healed {
                                            card["normalDamageTaken"]["amount"].as_i64()
                                        } else {
                                            card["normalDamage"].as_i64()
                                        };
                                        let Some(normal) = normal.filter(|damage| *damage >= 0)
                                        else {
                                            return false;
                                        };
                                        psi.saturating_sub(normal).max(0)
                                    } else {
                                        psi
                                    };
                                    expected["beginningTurnPsi"] =
                                        json!({"turn":psi_turn,"generation":reversal_payer.map_or_else(|| expected["entryGeneration"].clone(), |(generation, _)| generation.into()),"value":psi});
                                }
                            }
                            Some("removed") if card["entryGeneration"] == 2
                                && (self.active_babylon_four_rebuild(owner) || self.completed_babylon_four_rebuild(owner)) => {
                                expected["zone"] = "removed".into();
                                expected["faceDown"] = true.into();
                                expected["entryGeneration"] = 2.into();
                                expected["combatRestrictions"] = json!([]);
                                expected["neutralizedAtGeneration"] = Value::Null;
                                let initial_key = card["secretKey"] == expected["secretKey"];
                                let deck_key = valid_rekey(&card["secretKey"], "secret-", serial + 1, next);
                                let hand_key = valid_rekey(&card["secretKey"], &format!("hand-{id}-"), serial + 1, next);
                                if !(initial_key || deck_key || hand_key) {
                                    return false;
                                }
                                expected["secretKey"] = card["secretKey"].clone();
                            }
                            Some("removed") if card["entryGeneration"] == 1 && removed_turn.is_some() => {
                                let removal_turn = removed_turn.unwrap_or_default();
                                let Some(definition) = self.event_catalog.as_deref().and_then(|catalog| catalog.get(definition)) else {
                                    return false;
                                };
                                expected["zone"] = "removed".into();
                                expected["faceDown"] = false.into();
                                if let Some(rotation) = self.snapshot["sourceActions"].as_array()
                                    .into_iter().flatten().rev().find(|action| action["sourceId"] == id.as_str())
                                {
                                    expected["rotationSequence"] = rotation["rotationSequence"].clone();
                                    expected["rotated"] = (rotation["turn"] == removal_turn).into();
                                }
                                if let Some(purpose) = self.basic_development_rotation_purpose(id) {
                                    expected["rotationPurpose"] = purpose;
                                }
                                let psi = definition["printedAbilities"]["psi"].as_i64().unwrap_or(0).max(0);
                                expected["beginningTurnPsi"] = json!({"turn":removal_turn,"generation":1,"value":psi});
                            }
                            Some("support" | "discard" | "hand") if board.is_playing()
                                && self.retained_event_state(id, card).is_some() => {
                                let Some((state, generation)) = self.retained_event_state(id, card) else {
                                    return false;
                                };
                                if state.write_entry(&mut expected, generation).is_none() {
                                    return false;
                                }
                                for key in ["eventDefinitionSnapshot", "eventApplicationStart",
                                    "eventApplicationDraft", "eventApplicationActual"] {
                                    if let Some(value) = card.get(key) {
                                        expected[key] = value.clone();
                                    }
                                }
                                if card["secretKey"] != expected["secretKey"] {
                                    if !valid_rekey(&card["secretKey"], &format!("hand-{id}-"), serial + 1, next) {
                                        return false;
                                    }
                                    expected["secretKey"] = card["secretKey"].clone();
                                }
                            }
                            Some("hand") => {
                                expected["zone"] = "hand".into();
                                expected["faceDown"] = (!self.basic_conflict_returned_to_hand(id)).into();
                                let pending = &self.snapshot["pending"];
                                if board == SetupBoard::Actions
                                    && (pending["resume"]["flow"] == "event-mark-cost"
                                        || (pending["resume"]["flow"] == "signed-delta"
                                            && pending["resume"]["mode"] == "event")
                                        || (pending["resume"]["flow"] == "target"
                                            && pending["resume"]["mode"] == "event"))
                                    && pending["resume"]["instanceId"] == id.as_str()
                                {
                                    for key in ["eventDefinitionSnapshot", "eventApplicationStart"]
                                    {
                                        expected[key] = card[key].clone();
                                    }
                                }
                                if board == SetupBoard::Actions
                                    && self.snapshot["cardPlayWindow"]["sourceId"] == id.as_str()
                                {
                                    for field in ["eventDefinitionSnapshot", "eventApplicationStart", "eventApplicationDraft", "publicDeclarationKey"] {
                                        expected[field] = card[field].clone();
                                    }
                                }
                                if (board == SetupBoard::Draw
                                    || turn > 1
                                    || crusade_history.drawn.contains(id.as_str())
                                    || self.completed_babylon_four_rebuild(owner)
                                    || self.event_drew_card(id))
                                    && card["secretKey"] != expected["secretKey"]
                                {
                                    if !valid_rekey(
                                        &card["secretKey"],
                                        &format!("hand-{id}-"),
                                        serial + 1,
                                        next,
                                    ) {
                                        return false;
                                    }
                                    expected["secretKey"] = card["secretKey"].clone();
                                }
                            }
                            Some(zone @ ("support" | "discard")) if board.is_playing()
                                && self.basic_ballot_aftermath_entry(id, card).is_some() => {
                                expected["zone"] = zone.into();
                                expected["faceDown"] = false.into();
                                expected["aftermathOrigin"] = card["aftermathOrigin"].clone();
                                if zone == "support" {
                                    expected["enhancedFactionSeat"] = owner.into();
                                } else {
                                    crate::resident_conflict_resolution::discard_basic_support(&mut expected, 2);
                                }
                                if card["secretKey"] != expected["secretKey"] {
                                    if !valid_rekey(&card["secretKey"], &format!("hand-{id}-"), serial + 1, next) {
                                        return false;
                                    }
                                    expected["secretKey"] = card["secretKey"].clone();
                                }
                            }
                            Some("discard") if board.is_playing() && sponsored_turn.is_none() => {
                                expected["zone"] = "discard".into();
                                expected["discardedFromPlay"] = false.into();
                                let settled_conflict = self.snapshot["conflicts"]
                                    .as_array()
                                    .is_some_and(|history| {
                                        history.iter().any(|conflict| {
                                            conflict["cardInstanceId"] == id.as_str()
                                                && matches!(conflict["status"].as_str(), Some("resolved" | "canceled"))
                                        })
                                    });
                                let archived_conflict = !settled_conflict
                                    && archived_cancellations > 0
                                    && card["discardedFromPlay"] == true
                                    && self.basic_conflict_card_behavior(id).is_some();
                                if archived_conflict {
                                    archived_cancellations -= 1;
                                }
                                if (settled_conflict || archived_conflict)
                                    && !(card["discardedFromPlay"] == false && self.basic_conflict_returned_to_hand(id)) {
                                    crate::resident_conflict_resolution::discard_basic_conflict(
                                        &mut expected,
                                    );
                                }
                                if card["secretKey"] != expected["secretKey"] {
                                    if !valid_rekey(
                                        &card["secretKey"],
                                        &format!("hand-{id}-"),
                                        serial + 1,
                                        next,
                                    ) {
                                        return false;
                                    }
                                    expected["secretKey"] = card["secretKey"].clone();
                                }
                                if festivals.iter().any(|festival| festival.source == id.as_str()) {
                                    expected["discardedFromPlay"] = true.into();
                                    expected["contingencyHostGeneration"] = card["contingencyHostGeneration"].clone();
                                }
                                if payoffs.iter().any(|payoff| payoff.source == id.as_str()) {
                                    expected["entryGeneration"] = 2.into();
                                    expected["discardedFromPlay"] = true.into();
                                    expected["combatRestrictions"] = json!([]);
                                    expected["neutralizedAtGeneration"] = Value::Null;
                                    expected["contingencyHostGeneration"] = card["contingencyHostGeneration"].clone();
                                }
                                if self.snapshot["eventPlays"].as_array().is_some_and(|plays| {
                                    plays
                                        .iter()
                                        .any(|play| play["sourceInstanceId"] == id.as_str())
                                }) || (self.basic_reversal_definition(definition).is_some()
                                    && self.snapshot["specialCardPlayHistory"].as_array().into_iter().flatten()
                                        .any(|record| record["instanceId"] == id.as_str())) {
                                    if self.basic_vote_declaration_key(card).is_some() {
                                        expected["publicDeclarationKey"] = card["secretKey"].clone();
                                    }
                                    for field in [
                                        "eventDefinitionSnapshot",
                                        "eventApplicationStart",
                                        "eventApplicationDraft",
                                        "eventApplicationActual",
                                    ] {
                                        expected[field] = card[field].clone();
                                    }
                                }
                            }
                            Some("support") if board.is_playing()
                                && self.basic_hidden_vote_contingency(id, card).is_some() => {
                                let Some((host, generation)) = self.basic_hidden_vote_contingency(id, card) else {
                                    return false;
                                };
                                expected["zone"] = "support".into();
                                expected["faceDown"] = true.into();
                                expected["attachedTo"] = host.into();
                                expected["contingencyHostGeneration"] = generation.into();
                                if card["secretKey"] != expected["secretKey"] {
                                    if !valid_rekey(&card["secretKey"], &format!("hand-{id}-"), serial + 1, next) {
                                        return false;
                                    }
                                    expected["secretKey"] = card["secretKey"].clone();
                                }
                            }
                            Some("support")
                                if self.snapshot["crusadeHostId"][owner] == id.as_str() =>
                            {
                                expected["zone"] = "support".into();
                                if let Some(history) = crusade_history.hosts.get(id.as_str()) {
                                    let action_turn = turn - u64::from(board == SetupBoard::Ready);
                                    expected["rotated"] = (history.turn == action_turn).into();
                                    expected["rotationSequence"] = history.rotation.into();
                                }
                            }
                            Some(zone @ ("support" | "innerCircle" | "discard" | "removed"))
                                if sponsored_turn.or(named_turn).is_some()
                                    && (zone != "removed" || removed_turn.is_some()) =>
                            {
                                let psi_turn = world_discard.map_or(turn, |(due, _)| due);
                                if let Some(definition) = retired_leader.or(retired_participant) {
                                    let Some(injury) = card["neutralizedAtTurn"].as_u64() else {
                                        return false;
                                    };
                                    if sponsored_turn.is_some_and(|entry| entry < injury) {
                                        let psi = definition["printedAbilities"]["psi"]
                                            .as_i64()
                                            .unwrap_or(0)
                                            .max(0);
                                        expected["beginningTurnPsi"] =
                                            json!({"turn":injury,"generation":2,"value":psi});
                                    }
                                    expected["sustainLeadership"] =
                                        self.active_lead_record(id).is_some().into();
                                } else if let Some(removal_turn) = removed_turn {
                                    expected["zone"] = "removed".into();
                                    if let Some((generation, _)) = reversal_payer {
                                        expected["entryGeneration"] = (generation + 1).into();
                                    }
                                    if sponsored_turn.is_some_and(|entry| entry < removal_turn) {
                                        let Some(definition) =
                                            reversal_payer.map(|(_, definition)| definition)
                                                .or_else(|| self.basic_succession_character(id, card))
                                        else {
                                            return false;
                                        };
                                        let psi = definition["printedAbilities"]["psi"]
                                            .as_i64()
                                            .unwrap_or(0)
                                            .max(0);
                                        expected["beginningTurnPsi"] =
                                            json!({"turn":removal_turn,"generation":2,"value":psi});
                                    }
                                } else if let Some(psi) = sponsored_psi.filter(|_| {
                                    sponsored_turn
                                        .or(named_turn)
                                        .is_some_and(|entry| entry < psi_turn)
                                }) {
                                    let psi = if self.snapshot["attackHistory"].is_array()
                                        && card["lastDamageTurn"]
                                            .as_u64()
                                            .is_some_and(|injury| injury < psi_turn)
                                    {
                                        let Some((neutralized, normal)) =
                                            self.attack_damage_at_turn(id, psi_turn - 1)
                                        else {
                                            return false;
                                        };
                                        if neutralized {
                                            0
                                        } else {
                                            psi.saturating_sub(normal).max(0)
                                        }
                                    } else if card["neutralizedAtTurn"]
                                        .as_u64()
                                        .is_some_and(|injury| injury < psi_turn)
                                    {
                                        0
                                    } else {
                                        psi
                                    };
                                    expected["beginningTurnPsi"] =
                                        json!({"turn":psi_turn,"generation":2,"value":psi});
                                }
                                if attachment {
                                    expected["attachedTo"] = card["attachedTo"].clone();
                                    if self.basic_council_diplomacy_counter(id, card).is_some_and(|count| count > 0) {
                                        expected["effectCounters"] = card["effectCounters"].clone();
                                    }
                                }
                                if (zone == "innerCircle" && named_turn.is_none())
                                    || (matches!(zone, "innerCircle" | "removed")
                                        && card["rowRevision"] == 1)
                                {
                                    expected["zone"] = zone.into();
                                    expected["rowRevision"] = 1.into();
                                }
                                if card.get("rowRevision").is_some()
                                    && let Some(revision) = self.row_revision_after_world_demotion(id, card)
                                {
                                    expected["rowRevision"] = revision.into();
                                }
                                for key in crate::resident_damage::DAMAGE_FIELDS {
                                    if let Some(value) = card.get(key) {
                                        expected[key] = value.clone();
                                    }
                                }
                                if zone == "discard" {
                                    crate::resident_conflict_resolution::discard_basic_support(
                                        &mut expected,
                                        if discarded_flagship { 2 } else { 3 },
                                    );
                                }
                                if let Some(actions) = self.snapshot["sourceActions"].as_array() {
                                    for action in actions.iter().filter(|action|
                                        action["turn"] == turn && action["key"] == "isa-repair"
                                            && action["isaRepair"]["targetId"] == *id
                                    ) {
                                        let Some((_, amount)) = self.validated_isa_repair(action) else {
                                            return false;
                                        };
                                        let Some(total) = expected["normalDamageRemovedThisTurn"].as_u64()
                                            .and_then(|previous| previous.checked_add(amount)) else {
                                            return false;
                                        };
                                        expected["normalDamageRemovedThisTurn"] = total.into();
                                    }
                                }
                                if let Some(action) = self.last_sponsored_rotation(id) {
                                    let Some(rotation) = action["rotationSequence"]
                                        .as_u64()
                                        .filter(|sequence| *sequence < next)
                                    else {
                                        return false;
                                    };
                                    let action_turn = turn - u64::from(board == SetupBoard::Ready);
                                    expected["rotationSequence"] = rotation.into();
                                    let still_rotated = removed_turn.is_some()
                                        || self.snapshot["phase"] != "ready"
                                        || self.snapshot["pending"]["resume"]["timing"]
                                            != "endReady"
                                        || !card["leaderOf"].is_null();
                                    if action["key"] == "repair" && action["turn"] == turn {
                                        let Some(receipt) = self.validated_basic_repair(action)
                                        else {
                                            return false;
                                        };
                                        let Some(total) = expected["normalDamageRemovedThisTurn"].as_u64()
                                            .and_then(|removed| removed.checked_add(receipt.amount))
                                        else {
                                            return false;
                                        };
                                        expected["normalDamageRemovedThisTurn"] = total.into();
                                    }
                                    let released_after_removal =
                                        removed_turn.is_some_and(|removal_turn| {
                                            removal_turn < turn && ((action["key"] == "lead"
                                                && action["stopped"] == true)
                                                || (reversal_payer.is_some() && (board != SetupBoard::Ready
                                                    || self.snapshot["pending"]["resume"]["timing"] == "endReady")))
                                        });
                                    expected["rotated"] = (!released_after_removal
                                        && (action["turn"] == removed_turn.unwrap_or(action_turn)
                                            && still_rotated
                                            || (card["neutralized"] == true
                                                && (sponsored_psi.is_some()
                                                    || retired_leader.is_some()
                                                    || retired_participant.is_some()
                                                    || card["neutralizedAtTurn"]
                                                        == card["lastDamageTurn"]))))
                                        .into();
                                    if let Some(purpose) =
                                        self.basic_development_rotation_purpose(id)
                                    {
                                        expected["rotationPurpose"] = purpose;
                                    }
                                }
                            }
                            Some("support") if board.is_playing() && self.basic_conflict_conversion(id).is_some() => {
                                let Some((conflict, margin, kind)) = self.basic_conflict_conversion(id) else { return false; };
                                expected["zone"] = "support".into();
                                expected["faceDown"] = false.into();
                                expected["convertedCardType"] = kind.card_type().into();
                                expected["convertedSubtypes"] = kind.subtypes();
                                expected["conversionMargin"] = margin.into();
                                if kind.is_global() {
                                    expected["uncontrolledGlobal"] = true.into();
                                } else {
                                    expected["enhancedFactionSeat"] = conflict["initiatorSeat"].clone();
                                }
                                if kind.card_type() == "aftermath" {
                                    expected["aftermathOrigin"] = card["aftermathOrigin"].clone();
                                }
                            }
                            Some("support") if board.is_playing() && self.basic_conflict_attachment(id).is_some() => {
                                let Some((host, subtype)) = self.basic_conflict_attachment(id) else {return false;};
                                expected["zone"] = "support".into();
                                expected["faceDown"] = false.into();
                                expected["attachedTo"] = host.into();
                                expected["convertedCardType"] = "enhancement".into();
                                expected["convertedSubtypes"] = json!([subtype]);
                            }
                            Some("support")
                                if turn == 1
                                    && board.has_action_history()
                                    && self.snapshot["ongoingSponsorships"]
                                        .as_array()
                                        .is_some_and(|records| {
                                            records.iter().any(|record| {
                                                record["actor"] == owner
                                                    && record["targetId"] == id.as_str()
                                            })
                                        }) =>
                            {
                                crate::resident_sponsorship::enter_sponsored_card(
                                    &mut expected,
                                    owner,
                                    1,
                                );
                            }
                            Some("support")
                                if matches!(
                                    board,
                                    SetupBoard::Declarations | SetupBoard::Actions | SetupBoard::Aftermath
                                ) && (self.snapshot["conflicts"].as_array().is_some_and(
                                    |conflicts| {
                                        conflicts.iter().any(|conflict| {
                                            conflict["initiatorSeat"] == owner
                                                && conflict["cardInstanceId"] == id.as_str()
                                        })
                                    },
                                ) || (board == SetupBoard::Declarations
                                    || board == SetupBoard::Actions
                                        && self.snapshot["immediateDeclaration"]["choosing"] == false)
                                    && matches!(self.snapshot["pending"]["kind"].as_str(), Some("war-target" | "any-in-play-conflict-target" | "faction-conflict-target"))
                                    && self.snapshot["pending"]["questionSourceId"] == id.as_str()) =>
                            {
                                expected["zone"] = "support".into();
                                expected["faceDown"] = (board == SetupBoard::Declarations
                                    || self.snapshot["pending"]["questionSourceId"] == id.as_str()
                                        && matches!(self.snapshot["pending"]["kind"].as_str(), Some("war-target" | "any-in-play-conflict-target" | "faction-conflict-target")))
                                    .into();
                                if turn > 1 && card["secretKey"] != expected["secretKey"] {
                                    if !valid_rekey(
                                        &card["secretKey"],
                                        &format!("hand-{id}-"),
                                        serial + 1,
                                        next,
                                    ) {
                                        return false;
                                    }
                                    expected["secretKey"] = card["secretKey"].clone();
                                }
                            }
                            Some(zone @ ("deck" | "crusade")) => {
                                let (prefix, ordered) = if zone == "deck" {
                                    ("secret-", deck_ids.contains(id.as_str()))
                                } else {
                                    (
                                        "crusade-",
                                        self.snapshot["crusadeOrder"][owner]
                                            .as_array()
                                            .is_some_and(|pile| {
                                                pile.iter().any(|entry| entry == id.as_str())
                                            }),
                                    )
                                };
                                let valid_key = card["secretKey"]
                                    .as_str()
                                    .and_then(|key| key.strip_prefix(prefix))
                                    .and_then(|key| key.parse::<u64>().ok())
                                    .is_some_and(|key| key > serial + 1 && key < next);
                                let draw_key = (board == SetupBoard::Draw
                                    || turn > 1
                                    || self.event_draw_rekeyed(owner))
                                    && zone == "deck"
                                    && self.snapshot["deckOrder"][owner]
                                        .as_array()
                                        .and_then(|order| {
                                            order.iter().position(|entry| entry == id.as_str())
                                        })
                                        .is_some_and(|index| {
                                            valid_rekey(
                                                &card["secretKey"],
                                                &format!("deck-{owner}-{index}-"),
                                                serial + 1,
                                                next,
                                            )
                                        });
                                let hand_key = zone == "deck"
                                    && self.event_hand_shuffled(owner)
                                    && valid_rekey(
                                        &card["secretKey"],
                                        &format!("hand-{id}-"),
                                        serial + 1,
                                        next,
                                    );
                                let shuffle_key = zone == "deck"
                                    && self.event_shuffled_deck(owner)
                                    && card["secretKey"]
                                        .as_str()
                                        .and_then(|key| key.strip_prefix(&format!("deck-{owner}-")))
                                        .is_some_and(|rest| {
                                            !rest.contains('-')
                                                && rest.parse::<u64>().ok().is_some_and(|stamp| {
                                                    stamp > serial + 1 && stamp < next
                                                })
                                        });
                                let accepted_rebuild = zone == "deck" && self.active_babylon_four_rebuild(owner);
                                let returned_hand = accepted_rebuild
                                    && (card["secretKey"] == expected["secretKey"]
                                        || valid_rekey(&card["secretKey"], &format!("hand-{id}-"), serial + 1, next));
                                let rebuild_shuffle = zone == "deck" && self.completed_babylon_four_rebuild(owner)
                                    && card["secretKey"].as_str()
                                        .and_then(|key| key.strip_prefix(&format!("deck-{owner}-")))
                                        .and_then(|key| key.rsplit_once('-'))
                                        .and_then(|(stamp, position)| Some((stamp.parse::<u64>().ok()?, position.parse::<usize>().ok()?)))
                                        .is_some_and(|(stamp, position)| stamp > serial + 1 && stamp < next
                                            && self.snapshot["deckOrder"][owner].get(position) == Some(&Value::from(id.as_str())));
                                if !ordered || !(valid_key || draw_key || shuffle_key || hand_key || returned_hand || rebuild_shuffle) {
                                    return false;
                                }
                                expected["zone"] = zone.into();
                                expected["faceDown"] = true.into();
                                expected["secretKey"] = card["secretKey"].clone();
                            }
                            _ => return false,
                        }
                    }
                    if (matches!(expected["zone"].as_str(), Some("innerCircle" | "support"))
                        || removed_turn.is_some())
                        && let Some(lead) = self.active_lead_record(id)
                    {
                        expected["rotated"] = true.into();
                        expected["rotationSequence"] = lead["rotationSequence"].clone();
                        expected["leaderOf"] = lead["leadingFleetId"].clone();
                        expected["sustainLeadership"] = true.into();
                    }
                    if board.is_playing() {
                        expected["continuous"] = card["continuous"].clone();
                        if card["resolutionDouble"] == true {
                            expected["resolutionDouble"] = true.into();
                        }
                        if let Some(restrictions) = card.get("combatRestrictions") {
                            expected["combatRestrictions"] = restrictions.clone();
                        }
                        if let Some(tokens) = card.get("constructionTokens") {
                            expected["constructionTokens"] = tokens.clone();
                        }
                        if let Some(grants) = card.get("abilityConversions") {
                            expected["abilityConversions"] = grants.clone();
                        }
                        if card
                            .get("attackOutgoingBonusUntilEot")
                            .and_then(Value::as_i64)
                            .is_some_and(|bonus| bonus != 0)
                        {
                            expected["attackOutgoingBonusUntilEot"] =
                                card["attackOutgoingBonusUntilEot"].clone();
                        }
                        if !self.explain_fleet_mode(card, &mut expected)
                            || !self.explain_entry_choices(card, &mut expected)
                        {
                            return false;
                        }
                        if let Some(skips) = card.get("readySkips") {
                            expected["readySkips"] = skips.clone();
                        }
                        if card["rotated"] == true
                            && card["neutralized"] == false
                            && card["leaderOf"].is_null()
                            && (crate::resident_event::ready_skip_due(card, turn)
                                || consumed_ready_skips.contains(id.as_str()))
                        {
                            expected["rotated"] = true.into();
                            if expected.get("rotationSequence").is_none()
                                && card["rotationSequence"]
                                    .as_u64()
                                    .is_some_and(|sequence| sequence < next)
                            {
                                expected["rotationSequence"] = card["rotationSequence"].clone();
                            }
                        }
                    }
                    card == &expected
                })
            })
    }

    fn opening_deck_ids<'a>(
        &'a self,
        factions: &[Value],
        instances: &Map<String, Value>,
        board: SetupBoard,
        crusade_history: &CrusadeHistory<'_>,
    ) -> Option<HashSet<&'a str>> {
        let mut deck_ids = HashSet::new();
        let mut replaced = HashSet::new();
        let mut retired_ids = HashSet::new();
        for (seat, cards) in self.snapshot["deckOrder"].as_object()? {
            if self.snapshot["openingsSelected"][seat] != true {
                let faction = factions
                    .iter()
                    .find(|faction| faction["seatId"] == seat.as_str())?;
                if board != SetupBoard::Openings
                    || self.snapshot["openingsSelected"][seat] != false
                    || self.snapshot["decksSubmitted"][seat] != true
                {
                    return None;
                }
                let ambassador = faction["ambassadorInstanceId"].as_str()?;
                let retired = std::iter::once(Some(ambassador))
                    .chain(cards.as_array()?.iter().map(Value::as_str));
                validate_retired_opening_ids(seat, instances, retired, &mut retired_ids)?;
                replaced.insert(seat.as_str());
                continue;
            }
            for id in cards.as_array()? {
                let id = id.as_str()?;
                let card = instances.get(id)?;
                if card["ownerSeat"] != seat.as_str()
                    || card["zone"] != "deck"
                    || !deck_ids.insert(id)
                {
                    return None;
                }
            }
        }
        let mut assumes_sinclair_replacement = false;
        let named_entries = self.named_replacement_entries()?;
        for seat in factions {
            let Some(id) = seat["ambassadorInstanceId"].as_str() else {
                if seat.get("roundGambler").is_some() {
                    return None;
                }
                continue;
            };
            let seat_id = seat["seatId"].as_str()?;
            if replaced.contains(seat_id) {
                self.validate_retired_gambler(seat, instances, &retired_ids)?;
                continue;
            }
            let card = instances.get(id)?;
            let definition = self
                .event_catalog
                .as_ref()?
                .get(card["definitionId"].as_str()?)?;
            let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
            let original = named_entries
                .iter()
                .find(|entry| entry.cost > 0 && entry.incoming == id && entry.actor == seat_id);
            let (opening_id, opening, entry_generation) = if let Some(entry) = original {
                let previous = instances.get(entry.target)?;
                (
                    entry.target,
                    self.event_catalog
                        .as_ref()?
                        .get(previous["definitionId"].as_str()?)?,
                    &previous["entryGeneration"],
                )
            } else {
                (id, definition, &card["entryGeneration"])
            };
            let reversal_generation = self
                .conflict_reversal_retiree(id)
                .map(|(generation, _)| Value::from(generation));
            let entry_generation = reversal_generation.as_ref().unwrap_or(entry_generation);
            let setup = AmbassadorSetup::for_definition(opening, ruleset)?;
            assumes_sinclair_replacement |= setup.assumes_sinclair_replacement;
            if !setup.gambler {
                self.validate_retired_gambler(seat, instances, &retired_ids)?;
            }
            if self.snapshot["decksSubmitted"][seat_id] != true
                || !self.snapshot["deckOrder"][seat_id].is_array()
                || card["ownerSeat"] != seat_id
                || (card["zone"] != "innerCircle" && self.conflict_reversal_retiree(id).is_none())
                || opening["startingAmbassador"] != true
                || opening["printedRace"] != seat["race"]
                || !setup.matches_seat(seat, opening_id, entry_generation)
            {
                return None;
            }
        }
        let mut banned_keys = HashSet::new();
        if assumes_sinclair_replacement
            || self.snapshot.get("sheridanSucceededSinclair").is_some()
            || self.snapshot.get("sinclairAssumedReplaced").is_some()
        {
            let keys = self.sinclair_identity_keys.as_ref()?;
            if self.snapshot["sheridanSucceededSinclair"] != true
                || self.snapshot["sinclairAssumedReplaced"] != true
            {
                return None;
            }
            banned_keys.extend(keys.iter().map(String::as_str));
        }
        if board.is_playing() {
            for reversal in self.conflict_reversal_history()? {
                let (_, definition) = self.conflict_reversal_retiree(reversal.payer)?;
                banned_keys.extend(self.conflict_reversal_ban_keys(definition)?);
            }
        }
        let banned = self.snapshot["bannedIdentityKeys"].as_array()?;
        if banned.len() != banned_keys.len()
            || !banned
                .iter()
                .all(|key| key.as_str().is_some_and(|key| banned_keys.contains(key)))
        {
            return None;
        }
        self.validate_crusade_openings(instances, board, crusade_history, &mut retired_ids)?;
        Some(deck_ids)
    }

    fn validate_retired_gambler(
        &self,
        seat: &Value,
        instances: &Map<String, Value>,
        retired_opening_ids: &HashSet<&str>,
    ) -> Option<()> {
        let Some(gambler) = seat.get("roundGambler") else {
            return Some(());
        };
        let owner = seat["seatId"].as_str()?;
        let id = gambler["id"].as_str()?;
        if gambler["id"] != seat["ambassadorInstanceId"] || !retired_opening_ids.contains(id) {
            validate_retired_opening_ids(
                owner,
                instances,
                std::iter::once(Some(id)),
                &mut HashSet::new(),
            )?;
        }
        let mut count = 0;
        let mut marks_seen = false;
        for draw in self.snapshot["drawHistory"]
            .as_array()
            .into_iter()
            .flatten()
        {
            if draw["seatId"] == owner {
                let card = instances.get(draw["instanceId"].as_str()?)?;
                let definition = self
                    .event_catalog
                    .as_ref()?
                    .get(card["definitionId"].as_str()?)?;
                count += 1;
                marks_seen |= gambler_marks_seen(definition);
            }
        }
        (*gambler == json!({"id":id,"generation":1,"cardsDrawn":count,"marksSeen":marks_seen}))
            .then_some(())
    }

    fn validate_crusade_openings<'a>(
        &'a self,
        instances: &Map<String, Value>,
        board: SetupBoard,
        history: &CrusadeHistory<'_>,
        retired_ids: &mut HashSet<&'a str>,
    ) -> Option<()> {
        let hosts = self.snapshot["crusadeHostId"].as_object()?;
        let piles = self.snapshot["crusadeOrder"].as_object()?;
        if hosts.len() != piles.len() {
            return None;
        }
        if hosts.is_empty() {
            return Some(());
        }
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let catalog = self.event_catalog.as_deref()?;
        for (seat, id) in hosts {
            let id = id.as_str()?;
            let pile = piles.get(seat)?.as_array()?;
            if self.snapshot["decksSubmitted"][seat] != true {
                return None;
            }
            let Some(host) = instances.get(id) else {
                // Opening without a new pile preserves the retired references.
                if pile.len() < 20 {
                    return None;
                }
                self.snapshot["deckOrder"][seat].as_array()?;
                let ids = std::iter::once(Some(id)).chain(pile.iter().map(Value::as_str));
                validate_retired_opening_ids(seat, instances, ids, retired_ids)?;
                continue;
            };
            let definition = catalog.get(host["definitionId"].as_str()?)?;
            let keyword = if board.is_playing() {
                basic_crusade_host(definition, ruleset)?
            } else {
                crusade_trait(definition, ruleset)?
            };
            if self.snapshot["openingsSelected"][seat] != true
                || host["ownerSeat"] != seat.as_str()
                || host["zone"] != "support"
                || pile.len() + history.hosts.get(id).map_or(0, |host| host.draws) < 20
                || (board == SetupBoard::Openings
                    && self.snapshot["deckOrder"][seat].as_array()?.len() < 70)
            {
                return None;
            }
            let mut seen = HashSet::new();
            for id in pile {
                let id = id.as_str()?;
                let card = instances.get(id)?;
                let definition = catalog.get(card["definitionId"].as_str()?)?;
                if card["ownerSeat"] != seat.as_str()
                    || card["zone"] != "crusade"
                    || !seen.insert(id)
                    || !has_crusade_trait(definition, ruleset, &keyword)
                {
                    return None;
                }
            }
        }
        Some(())
    }

    pub(crate) fn set_preference(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        if !args.is_object() {
            return Ok(Admission::NeedsGameplay);
        }
        // The continuation guard runs before dispatch and leaves the pending choice in place.
        if [
            "damageCommandContinuation",
            "discardCommandContinuation",
            "guardedDiscardContinuation",
        ]
        .iter()
        .any(|key| js_boolean(&self.snapshot[*key]))
        {
            if !self.snapshot["factions"]
                .as_array()
                .is_some_and(|seats| seats.iter().all(Value::is_object))
            {
                return Err(KernelError::InvalidSnapshot("factions"));
            }
            self.clear_reaction_quotes();
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "Finish the pending rule decision before changing preferences.",
            ));
        }
        if !self.snapshot["factions"]
            .as_array()
            .is_some_and(|seats| seats.iter().any(|seat| seat["seatId"] == actor))
        {
            return Ok(Admission::NeedsGameplay);
        }
        let setup = self.supports_setup_board(SetupBoard::Empty) || self.supports_openings();
        if !setup && self.snapshot["status"] != "playing" {
            return Ok(Admission::NeedsGameplay);
        }
        if !self.snapshot["preferences"].is_object() {
            return Ok(Admission::NeedsGameplay);
        }
        let version = self.next_version()?;
        let before = (!setup).then(|| self.snapshot.clone());
        if setup {
            self.reconcile_empty_setup()?;
        }
        self.snapshot["currentArgs"] = args.clone();
        self.snapshot["preferences"][actor] = json!({
            "autoDeclineOptional": js_boolean(&args["autoDeclineOptional"]),
        });
        if let Some(before) = before {
            let pending = &self.snapshot["pending"];
            if matches!(
                pending["resume"]["flow"].as_str(),
                Some("card-play-negation" | "vote")
            ) || (pending["resume"]["flow"] == "response"
                && matches!(
                    pending["resume"]["trigger"].as_str(),
                    Some("duringCouncilVote" | "councilVotePassed")
                ))
            {
                return self.apply_preference_in_vote(actor, command_id, args, version, before);
            }
            let progress = match self.snapshot["pending"]["resume"]["flow"].as_str() {
                Some("war-target") if self.snapshot["phase"] == "action" => {
                    self.apply_preference_in_action(actor)
                }
                Some(
                    "action"
                    | "response"
                    | "participation-ability"
                    | "build-pick"
                    | "attach-contingency"
                    | "sponsor-pick"
                    | "attach-enhancement"
                    | "repair-amount"
                    | "isa-ambassador-repair"
                    | "immediate-declaration-source",
                ) => self.apply_preference_in_action(actor),
                Some("declare" | "war-target") => self.matches_basic_declaration_prompt(),
                Some("aftermath") => Ok(self.validates_basic_aftermath_prompt()),
                Some("return-conflict-hand") => self.apply_preference_in_conflict_return(actor),
                Some("discard" | "buy") => self.apply_preference_in_draw(actor),
                Some("sustain") => self.apply_preference_in_sustain(actor),
                Some("flagship-transfer") => Ok(self.validates_basic_flagship_transfer()),
                _ => Ok(false),
            };
            if !matches!(progress, Ok(true)) {
                self.snapshot = before;
                return progress.map(|_| Admission::NeedsGameplay);
            }
        }
        Ok(self.complete_success(command_id, version))
    }

    pub(crate) fn acknowledge_setup(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        if !args.is_object() {
            return Ok(Admission::NeedsGameplay);
        }
        if self.snapshot["configFrozen"] == true {
            return Ok(self.reject_command(
                command_id,
                "illegal",
                "The rules manifest is already frozen.",
            ));
        }
        if !self.supports_setup_board(SetupBoard::Empty) && !self.supports_openings() {
            return Ok(Admission::NeedsGameplay);
        }
        let factions = self.snapshot["factions"]
            .as_array()
            .expect("setup factions were checked");
        let Some(seat) = factions.iter().find(|seat| seat["seatId"] == actor) else {
            return Ok(Admission::NeedsGameplay);
        };

        let version = self.next_version()?;
        let sequence = self.next_event_sequence()?;
        let name = seat["displayName"].as_str().unwrap_or(actor);
        let message = format!("{name} acknowledged the rules manifest.");
        self.reconcile_empty_setup()?;
        self.snapshot["currentArgs"] = args.clone();
        self.snapshot["acknowledged"][actor] = true.into();
        self.append_public_event(actor, message, sequence);
        Ok(self.complete_success(command_id, version))
    }

    pub(crate) fn reconcile_empty_setup(&mut self) -> Result<(), KernelError> {
        let seat_ids: Vec<_> = self.snapshot["factions"]
            .as_array()
            .ok_or_else(|| KernelError::InvalidSnapshot("factions"))?
            .iter()
            .map(|seat| {
                seat["seatId"]
                    .as_str()
                    .map(str::to_owned)
                    .ok_or_else(|| KernelError::InvalidSnapshot("factions.seatId"))
            })
            .collect::<Result<_, _>>()?;

        if self.snapshot.get("discardUnknown").is_none() {
            self.snapshot["discardUnknown"] = json!({});
        }
        for seat in seat_ids {
            self.snapshot["discardOrder"][&seat] = json!([]);
            self.snapshot["discardUnknown"][&seat] = json!([]);
        }
        for seat in self.snapshot["factions"]
            .as_array_mut()
            .expect("factions were validated")
        {
            seat["continuityApplication"] = json!({"turn":0,"applied":0});
            seat["directRatingBonusApplied"] = 0.into();
        }
        Ok(())
    }
}
