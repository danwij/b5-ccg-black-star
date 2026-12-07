//! Stage F: `public-action-sandbox.ts`. A trusted exporter returns an explicitly enumerated public
//! payload; the simulator runs up to two actions on an engine built only from that payload.

use super::public_reconstruction::validate_monitored_snapshot;
use super::public_world::{
    FACTION_SCALARS, WORLD_SECTIONS, export_public_world, list, pick, public_world_problem, restore_public_world,
};
use super::{Engine, content::get_behavior, error::EngineError, error::EngineResult};
use crate::model::{CardDefinition, MatchCommand, MatchState};
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::collections::HashSet;

const ABILITIES: &[&str] = &["diplomacy", "intrigue", "military", "leadership", "psi"];
const LIFETIMES: &[&str] = &["endOfTurn", "permanent", "whileSourceInPlay", "whileSourceRotated"];
const BOOST_FIELDS: &[&str] = &[
    "pacification", "kind", "damageResist", "assistant", "assistantPrintedBonus", "assistantPrintedExtra",
    "abilityAmounts", "actorAmbassador", "ability", "targetHalfPsi", "targetMarkAmount", "sourceFactionMarkAmount",
    "exclusiveTargetKey", "amount", "targetTrait", "requireIntrigueTarget", "allNamed", "whileRotated",
    "neutralizeSourceWithTarget",
];
const SCHEMA: &str = "b5.public-actions.v6";

fn reject<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

fn wire<T: Serialize>(value: &T) -> EngineResult<Value> {
    serde_json::to_value(value).map_err(|error| EngineError::InvalidContent(error.to_string()))
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn int(value: &Value, key: &str) -> Option<i64> {
    value.get(key).and_then(Value::as_i64)
}

fn field(value: &Value, key: &str) -> Value {
    value.get(key).cloned().unwrap_or(Value::Null)
}

fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_f64() != Some(0.0),
        Some(Value::String(text)) => !text.is_empty(),
        Some(Value::Array(_) | Value::Object(_)) => true,
    }
}

/// A value that stores nothing: `null`, `false`, `0`, `""` or an empty list or record.
fn blank(value: &Value) -> bool {
    match value {
        Value::Array(list) => list.is_empty(),
        Value::Object(object) => object.is_empty(),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => !truthy(Some(value)),
    }
}

fn keys_within(value: &Value, allowed: &[&str]) -> bool {
    value.as_object().is_none_or(|object| object.keys().all(|key| allowed.contains(&key.as_str())))
}

/// Every entry is one of the listed keys or stores nothing.
fn plain_beyond(value: &Value, allowed: &[&str]) -> bool {
    value
        .as_object()
        .is_none_or(|object| object.iter().all(|(key, entry)| allowed.contains(&key.as_str()) || blank(entry)))
}

fn trailing_serial(id: &str) -> i64 {
    let digits = id.len() - id.trim_end_matches(|c: char| c.is_ascii_digit()).len();
    id.get(id.len() - digits..).and_then(|tail| tail.parse().ok()).unwrap_or(0)
}

fn by_ref<'a>(cards: &'a [Value], reference: &str) -> Option<&'a Value> {
    cards.iter().find(|card| text(card, "ref") == reference)
}

fn ability_deltas(deltas: Option<&Value>) -> bool {
    deltas.and_then(Value::as_object).is_none_or(|all| {
        all.iter().all(|(ability, amount)| ABILITIES.contains(&ability.as_str()) && amount.is_number())
    })
}

fn pacification(value: &Value) -> bool {
    value.is_object()
        && keys_within(value, &["race", "conflictId", "limit"])
        && !text(value, "race").is_empty()
        && !text(value, "conflictId").is_empty()
        && int(value, "limit").is_some_and(|limit| limit > 0)
}

// ts: validBoost
fn valid_boost(boost: Option<&Value>) -> bool {
    let Some(boost) = boost.filter(|boost| !boost.is_null()) else {
        return true;
    };
    let spec = field(boost, "spec");
    keys_within(boost, &["id", "generation", "spec", "targets"])
        && spec.as_object().is_some_and(|entries| {
            entries.iter().all(|(key, value)| {
                BOOST_FIELDS.contains(&key.as_str())
                    && match key.as_str() {
                        "pacification" => pacification(value),
                        "abilityAmounts" => ability_deltas(Some(value)),
                        _ => value.is_string() || value.is_number() || value.is_boolean(),
                    }
            })
        })
        && (text(&spec, "kind") != "pacification" || pacification(&field(&spec, "pacification")))
        && list(boost, "targets").iter().all(|target| keys_within(target, &["id", "generation"]))
}

// ts: cloneBoost
fn clone_boost(boost: &Value) -> Value {
    let targets: Vec<Value> = list(boost, "targets").iter().map(|target| pick(target, &["id", "generation"])).collect();
    let mut copy = pick(boost, &["id", "generation"]);
    if let Some(fields) = copy.as_object_mut() {
        fields.insert("targets".into(), Value::Array(targets));
        fields.insert("spec".into(), pick(&field(boost, "spec"), BOOST_FIELDS));
    }
    copy
}

fn conflict_history(value: &Value, seats: &[&str]) -> bool {
    ["politicsInitiated", "agendaRoundSeparateReveal", "agendaRoundInitiationDone"]
        .iter()
        .all(|key| value.get(key).is_none_or(Value::is_boolean))
        && value.get("initiatedPhase").is_none_or(|phase| {
            phase.as_str().is_some_and(|phase| {
                ["setup", "ready", "conflict", "action", "resolution", "draw", "finished"].contains(&phase)
            })
        })
        && value
            .get("reactionPresidentSeat")
            .is_none_or(|seat| seat.as_str().is_some_and(|seat| seats.contains(&seat)))
}

/// The catalog facts the sandbox admits cards by.
struct Cards<'a> {
    engine: &'a Engine,
    ruleset: &'a str,
}

impl Cards<'_> {
    fn definition(&self, id: &str) -> Option<&CardDefinition> {
        self.engine.content.definition(id)
    }

    fn primary(&self, id: &str) -> EngineResult<String> {
        match self.definition(id) {
            Some(definition) => Ok(wire(&definition.primary_type)?.as_str().unwrap_or_default().to_owned()),
            None => Ok(String::new()),
        }
    }

    fn behavior(&self, id: &str) -> EngineResult<Option<Value>> {
        let reference = self.definition(id).and_then(|d| d.behavior_refs_by_ruleset.get(self.ruleset));
        get_behavior(reference.map(String::as_str))?.map(|behavior| wire(&*behavior)).transpose()
    }

    /// Only conflict-only text whose effects run at resolution is safe before that boundary.
    fn plain_conflict_source(&self, id: &str, reference: &str, conflicts: &[(&str, &str)]) -> EngineResult<bool> {
        let Some(behavior) = self.behavior(id)? else {
            return Ok(false);
        };
        let conflict = field(&behavior, "conflict");
        Ok(self.primary(id)? == "conflict"
            && conflict.is_object()
            && keys_within(&behavior, &["id", "conflict"])
            && plain_beyond(&conflict, &["conflictType", "onWin", "onLose", "rewardMargin"])
            && conflicts.iter().any(|(card, known)| *card == reference && *known == text(&behavior, "id")))
    }

    /// Only existing passive attachments; sponsorship and activated effects are separate handlers.
    fn plain_attachment(&self, id: &str) -> EngineResult<bool> {
        let Some(behavior) = self.behavior(id)? else {
            return Ok(false);
        };
        let effect = field(&behavior, "enhancement");
        Ok(self.primary(id)? == "enhancement"
            && matches!(text(&effect, "attachTo"), "character" | "fleet")
            && keys_within(&behavior, &["id", "enhancement"])
            && (truthy(effect.get("hostAbility")) || !list(&effect, "hostAbilities").is_empty())
            && keys_within(&effect, &[
                "attachTo", "hostAbility", "hostAbilities", "hostAbilityRequiresReadySource",
                "hostAbilityRequirePrintedPsi", "hostControl", "allowNeutralizedHost", "uniquePerHost",
                "requireHostTrait", "requireHostRace", "requireSponsorRace", "requireHostPrintedPsi",
                "forbidAmbassador", "forbidHostRace",
            ]))
    }

    fn plain_agenda(&self, id: &str) -> EngineResult<bool> {
        let Some(behavior) = self.behavior(id)? else {
            return Ok(false);
        };
        let effect = field(&behavior, "agenda");
        Ok(self.primary(id)? == "agenda"
            && effect.is_object()
            && keys_within(&behavior, &["id", "agenda"])
            && keys_within(&effect, &[
                "hidden", "major", "blocksStandardVictory", "sponsorWithoutRotation", "characterEntryWithoutRotation",
                "fleetDiscountWhenNone", "characterDiscountAtMost", "sponsorCharacterAbilityThreshold",
                "powerPerReadyCharacterAbilityThreshold", "controlledCharactersAbilityBonus", "powerPerBabylonInfluence",
                "fleetMilitaryWhenControllerTargeted", "powerPerReadyFleetUnmodifiedAbove", "powerPerInnerCircleRace",
                "characterDiscountPerAmbassadorMark", "onReveal", "requireMark", "ambassadorAbilityBonus",
                "innerCircleAbilityBonus", "powerPerCharacterWithMark", "initiatedWinAmbassadorMark",
                "powerPerFactionMark", "powerFromFactionMarks", "powerPerReadyCharacterAbilityTotal",
                "controlledFleetMilitary", "powerPerAlliance", "powerFromTensionToward", "powerFromHighestOwnTension",
                "totalWar", "powerFromSameRaceInfluenceGap", "sameRaceForeignConflictOpposition",
                "sponsorMinimumInfluence", "sponsorMinimumPower", "ignoreInfluenceOnlyPower",
                "victoryUniqueHighestPower", "victoryAllFactionMarkAndHighestInfluence",
            ]))
    }

    fn valid_attachment(&self, card: &Value, cards: &[Value]) -> EngineResult<bool> {
        let definition = text(card, "definitionId");
        if self.definition(definition).is_none() {
            return Ok(false);
        }
        let supported = self.plain_attachment(definition)?;
        let Some(attachment) = card.get("attachment") else {
            return Ok(!supported);
        };
        let Some(host) = by_ref(cards, text(attachment, "hostRef")) else {
            return Ok(false);
        };
        let attach_to = self
            .behavior(definition)?
            .and_then(|behavior| behavior.pointer("/enhancement/attachTo").and_then(Value::as_str).map(str::to_owned));
        Ok(supported
            && text(card, "zone") == "support"
            && text(host, "ref") != text(card, "ref")
            && host.get("attachment").is_none()
            && matches!(text(host, "zone"), "support" | "innerCircle")
            && host.get("generation") == attachment.get("hostGeneration")
            && Some(self.primary(text(host, "definitionId"))?) == attach_to)
    }

    fn valid_action_graph(&self, cards: &[Value], actions: &[Value]) -> EngineResult<bool> {
        let visible = |reference: &str| by_ref(cards, reference).filter(|card| text(card, "zone") != "hand");
        let at = |reference: &str, generation: Option<&Value>| {
            visible(reference).is_some_and(|card| card.get("generation") == generation)
        };
        let fleet = |reference: &str| -> EngineResult<bool> {
            match visible(reference) {
                Some(card) => Ok(self.primary(text(card, "definitionId"))? == "fleet"),
                None => Ok(false),
            }
        };
        let ids: HashSet<&str> = actions.iter().map(|action| text(action, "id")).collect();
        if ids.len() != actions.len() {
            return Ok(false);
        }
        for action in actions {
            if !at(text(action, "sourceId"), action.get("generation")) {
                return Ok(false);
            }
            let leading = text(action, "leadingFleetId");
            if !leading.is_empty()
                && (!fleet(leading)?
                    || action.get("leadingFleetGeneration").is_some_and(|g| !at(leading, Some(g))))
            {
                return Ok(false);
            }
        }
        for card in cards {
            let reference = text(card, "ref");
            let fleets: Vec<&str> = card
                .get("leaderOf")
                .and_then(Value::as_str)
                .into_iter()
                .chain(list(card, "additionalLeaderOf").iter().filter_map(Value::as_str))
                .collect();
            if !fleets.is_empty() {
                if text(card, "zone") == "hand" || self.primary(text(card, "definitionId"))? != "character" {
                    return Ok(false);
                }
                for id in fleets {
                    if !fleet(id)? {
                        return Ok(false);
                    }
                }
            }
            let own = actions.iter().filter(|action| text(action, "sourceId") == reference);
            let boosts = card.get("sustainedAbility").into_iter().chain(own.filter_map(|action| action.get("boost")));
            for boost in boosts.filter(|boost| !boost.is_null()) {
                if !valid_boost(Some(boost))
                    || boost.get("generation") != card.get("generation")
                    || list(boost, "targets").iter().any(|t| !at(text(t, "id"), t.get("generation")))
                {
                    return Ok(false);
                }
            }
            let assisted = actions.iter().filter_map(|action| action.get("assistance"));
            if assisted.into_iter().any(|a| !at(text(a, "ambassadorId"), a.get("generation"))) {
                return Ok(false);
            }
            let held = list(card, "modifiers").iter().all(|modifier| {
                let source = text(modifier, "sourceRef");
                let action = modifier.get("cardActionId").and_then(Value::as_str);
                let sustained = modifier.get("sustainActionId").and_then(Value::as_str);
                action.is_none_or(|id| {
                    actions.iter().any(|a| {
                        text(a, "id") == id
                            && text(a, "sourceId") == source
                            && modifier.get("sourceGeneration").is_none_or(|g| a.get("generation") == Some(g))
                    })
                }) && sustained.is_none_or(|id| {
                    by_ref(cards, source).and_then(|c| c.pointer("/sustainedAbility/id")).is_some_and(|v| v == id)
                        || actions.iter().any(|a| {
                            text(a, "sourceId") == source && a.pointer("/boost/id").is_some_and(|v| v == id)
                        })
                })
            });
            if !held {
                return Ok(false);
            }
        }
        Ok(true)
    }
}

/// Insert the listed keys of `from` into a new record under their new names.
fn renamed(from: &Value, names: &[(&str, &str)]) -> Map<String, Value> {
    names
        .iter()
        .filter_map(|(source, target)| from.get(source).map(|value| ((*target).to_owned(), value.clone())))
        .collect()
}

const UNSUPPORTED: &str = "Unsupported public state or dependency.";

impl Engine {
    /// ts: exportPublicHealing. `baseline` is the fresh state TypeScript builds for these factions.
    /// The error side is the reason nothing was exported.
    pub fn export_public_healing(&self, recipient: &str, baseline: &MatchState) -> EngineResult<Result<Value, String>> {
        let view = self.project(recipient)?;
        let state = wire(&self.state)?;
        let baseline = wire(baseline)?;
        let facts = Cards { engine: self, ruleset: &self.state.manifest.ruleset_id };
        let refused = |reason: String| Ok(Err(reason));
        let instances: Vec<&Value> =
            state.get("instances").and_then(Value::as_object).map(|all| all.values().collect()).unwrap_or_default();
        if instances.iter().any(|card| card.get("directedEventPlan").is_some()) {
            return refused("Active private directed-event continuation.".into());
        }
        for entry in list(&state, "sponsoredCardHistory") {
            if !matches!(facts.primary(text(entry, "definitionId"))?.as_str(), "character" | "fleet") {
                return refused("Unsupported sponsorship history visibility.".into());
            }
        }
        if let Some(problem) = public_world_problem(&state) {
            return refused(format!("Unreconstructed public section: {problem}."));
        }
        // Drawing from an unknown deck is outside this action-only simulation boundary.
        if list(&state, "turnRules").iter().any(|rule| text(rule, "kind") == "catchup-draw") {
            return refused("Unknown draw transition: catchup-draw.".into());
        }
        let pending = field(&state, "pending");
        if text(&state, "phase") != "action"
            || text(&pending, "chooserSeat") != recipient
            || pending.pointer("/resume/flow").is_none_or(|flow| flow != "action")
            || truthy(state.get("attackContext"))
        {
            return refused(UNSUPPORTED.into());
        }
        const PUBLIC_OR_UNUSED: &[&str] = &[
            "matchId", "manifest", "version", "status", "turn", "phase", "substep", "initiative", "activeSeat", "cursor",
            "nextSerial", "triggerSerial", "sequence", "readyRounds", "instances", "conflicts", "factions", "pending",
            "events", "receipts", "randomState", "randomLog", "deckOrder", "acknowledged", "submittedDeckLists",
            "decksSubmitted", "openingsSelected", "configFrozen", "preferences", "usedUnique", "everEnteredNames",
            "changeLog", "lastChanceSequence", "actionOrdinal", "actionChances", "discardOrder", "discardUnknown",
            "currentArgs", "observedMarkedPlays", "sourceActions", "ongoingSponsorships",
            // World scalars.
            "actionFirstSeat", "babylon5Influence", "shadowInfluence", "vorlonInfluence", "shadowWar",
            "shadowWarHasBegun", "babylonReachedTwentyBeforeShadowWar", "shadowVorlonInfluenceLocked",
            "skipActionRoundUntilTurn", "forbidSustainUntilTurn", "forbidEventsUntilTurn",
            "forbidCharacterSponsorUntilTurn", "cannotAttackUntilTurn", "onlyInitiatorMayDeclareSeat",
            "onlyInitiatorMayDeclareUntilTurn", "actionOpportunitySeat",
            // Checked below against certified public sources, and never part of the payload.
            "nativeCharacterActions", "nativeCharacterRotations", "paymentReceipts", "monitoredDeals",
            "monitoredNegotiationRevision", "monitoredOpening", "monitoredPenaltyEffects", "monitoredBreach",
            "monitoredFulfillment", "monitoredSeen", "monitoredPsi",
        ];
        let responses_done = int(&state, "responseIndex").unwrap_or(0)
            >= i64::try_from(list(&state, "responseQueue").len()).unwrap_or(i64::MAX);
        for (key, value) in state.as_object().into_iter().flatten() {
            let completed = responses_done && matches!(key.as_str(), "responseIndex" | "responseQueue");
            if PUBLIC_OR_UNUSED.contains(&key.as_str()) || WORLD_SECTIONS.contains(&key.as_str()) || completed {
                continue;
            }
            if baseline.get(key) != Some(value) {
                return refused(format!("Unreconstructed match field: {key}."));
            }
        }
        const FACTION_FIELDS: &[&str] = &[
            "seatId", "factionId", "race", "displayName", "influenceRating", "appliedInfluence", "temporaryInfluence",
            "ambassadorInstanceId", "conflictDeclared", "printedConflictDeclinedTurn", "openDeclarationsDeclinedTurn",
            "recaptureDeclinedTurn", "healRotations", "assistantDiscounts", "beginningTurnRating", "designations",
        ];
        for seat in list(&state, "factions") {
            let defaults = list(&baseline, "factions").iter().find(|f| f.get("seatId") == seat.get("seatId"));
            for (key, value) in seat.as_object().into_iter().flatten() {
                let known = FACTION_FIELDS.contains(&key.as_str())
                    || FACTION_SCALARS.contains(&key.as_str())
                    || key == "continuityApplication" && value.get("limit").is_none();
                if !known && defaults.and_then(|d| d.get(key)) != Some(value) {
                    return refused(format!("Unreconstructed faction field: {key}."));
                }
            }
        }
        let conflicts_wire = list(&state, "conflicts");
        let conflict_sources: Vec<(&str, &str)> =
            conflicts_wire.iter().map(|c| (text(c, "cardInstanceId"), text(c, "behaviorId"))).collect();
        const CARD_FIELDS: &[&str] = &[
            "id", "definitionId", "ownerSeat", "controllerSeat", "zone", "rotated", "normalDamage", "severeDamage",
            "entryGeneration", "secretKey", "lastEntryMethod", "sponsoredAtTurn", "sponsoredBySeat", "rotationPurpose",
            "faceDown", "printedDelta", "continuous", "attachedTo", "leaderOf", "additionalLeaderOf",
            "sustainLeadership", "rotationSequence", "marks", "neutralized", "neutralizedAtTurn",
            "neutralizedAtGeneration", "suppressed", "zeroed", "suppressedUntilTurn", "suppressionClearedUntilEot",
            "cannotHealUntilTurn", "normalDamageRemovedThisTurn", "suppressedBoldTraits", "sustainedAbility",
        ];
        let instance = |id: &str| state.get("instances").and_then(|all| all.get(id));
        let mut cards = Vec::new();
        for card in &instances {
            let (definition, zone, id) = (text(card, "definitionId"), text(card, "zone"), text(card, "id"));
            let behavior = facts.behavior(definition)?;
            let own_recruit = zone == "hand"
                && text(card, "ownerSeat") == recipient
                && matches!(facts.primary(definition)?.as_str(), "character" | "fleet")
                && behavior.is_none();
            if !matches!(zone, "support" | "innerCircle" | "agenda") && !own_recruit {
                continue;
            }
            if facts.definition(definition).is_none()
                || truthy(card.get("faceDown")) && !own_recruit
                || zone == "agenda" && !facts.plain_agenda(definition)?
                || behavior.is_some()
                    && !facts.plain_conflict_source(definition, id, &conflict_sources)?
                    && !facts.plain_attachment(definition)?
                    && !facts.plain_agenda(definition)?
                || truthy(card.get("attachedTo")) && !facts.plain_attachment(definition)?
                || !plain_modifiers(card, &state)
                || truthy(card.get("medicalTreatment"))
                || !list(card, "combatRestrictions").is_empty()
            {
                return refused(UNSUPPORTED.into());
            }
            if let Some((key, _)) = card
                .as_object()
                .into_iter()
                .flatten()
                .find(|(key, value)| !CARD_FIELDS.contains(&key.as_str()) && !blank(value))
            {
                return refused(format!("Unreconstructed public card field: {key}."));
            }
            if !valid_boost(card.get("sustainedAbility")) {
                return refused("Unsupported sustained ability record.".into());
            }
            let mut copy = renamed(card, &[
                ("id", "ref"), ("definitionId", "definitionId"), ("ownerSeat", "owner"), ("controllerSeat", "controller"),
                ("zone", "zone"), ("rotated", "rotated"), ("lastEntryMethod", "lastEntryMethod"),
                ("sponsoredAtTurn", "sponsoredAtTurn"), ("sponsoredBySeat", "sponsoredBySeat"),
                ("normalDamage", "normalDamage"), ("severeDamage", "severeDamage"), ("entryGeneration", "generation"),
                ("marks", "marks"), ("neutralized", "neutralized"), ("neutralizedAtTurn", "neutralizedAtTurn"),
                ("neutralizedAtGeneration", "neutralizedAtGeneration"), ("rotationSequence", "rotationSequence"),
                ("leaderOf", "leaderOf"), ("additionalLeaderOf", "additionalLeaderOf"),
                ("sustainLeadership", "sustainLeadership"), ("printedDelta", "printedDelta"),
            ]);
            if let Some(purpose) = card.get("rotationPurpose").filter(|value| !value.is_null()) {
                copy.insert("rotationPurpose".into(), pick(purpose, &["turn", "action"]));
            }
            if let Some(boost) = card.get("sustainedAbility").filter(|value| !value.is_null()) {
                copy.insert("sustainedAbility".into(), clone_boost(boost));
            }
            copy.insert("status".into(), pick(card, &[
                "suppressed", "zeroed", "suppressedUntilTurn", "suppressionClearedUntilEot", "cannotHealUntilTurn",
                "normalDamageRemovedThisTurn", "suppressedBoldTraits",
            ]));
            let host = text(card, "attachedTo");
            if !host.is_empty() {
                let mut attachment = json!({"hostRef": host});
                if let (Some(generation), Some(fields)) =
                    (instance(host).and_then(|h| h.get("entryGeneration")), attachment.as_object_mut())
                {
                    fields.insert("hostGeneration".into(), generation.clone());
                }
                copy.insert("attachment".into(), attachment);
            }
            let modifiers: Vec<Value> = list(card, "continuous")
                .iter()
                .map(|modifier| {
                    let mut copy = pick(modifier, &[
                        "sourceGeneration", "cardActionId", "sustainActionId", "perMark", "perMarkAmount", "family",
                        "assistantPrintedExtra", "ability", "amount", "until", "createsPsi", "afterModifiers",
                        "requiresExistingPsi",
                    ]);
                    if let Some(fields) = copy.as_object_mut() {
                        fields.insert("sourceRef".into(), field(modifier, "sourceId"));
                    }
                    copy
                })
                .collect();
            copy.insert("modifiers".into(), Value::Array(modifiers));
            cards.push(Value::Object(copy));
        }
        for card in &cards {
            let sourced = list(card, "modifiers")
                .iter()
                .all(|m| by_ref(&cards, text(m, "sourceRef")).is_some_and(|s| text(s, "zone") != "hand"));
            if !facts.valid_attachment(card, &cards)? || !sourced {
                return refused(UNSUPPORTED.into());
            }
        }
        const ACTION_FIELDS: &[&str] = &[
            "id", "sourceId", "generation", "turn", "rotationSequence", "boostUntilTurn", "key", "canceled", "preserved",
            "stopped", "dispositionRevision", "leadingFleetId", "leadingFleetGeneration", "assistance", "boost",
        ];
        const ASSISTANCE: &[&str] = &["ambassadorId", "generation", "seatId", "mode"];
        let mut actions = Vec::new();
        for action in list(&state, "sourceActions") {
            if !keys_within(action, ACTION_FIELDS) {
                return refused(UNSUPPORTED.into());
            }
            if action.get("assistance").is_some_and(|a| !keys_within(a, ASSISTANCE)) {
                return refused("Unsupported assistance record.".into());
            }
            if !valid_boost(action.get("boost")) {
                return refused("Unsupported sustained action record.".into());
            }
            let mut copy = pick(action, ACTION_FIELDS);
            if let (Some(boost), Some(fields)) =
                (action.get("boost").filter(|value| !value.is_null()), copy.as_object_mut())
            {
                fields.insert("boost".into(), clone_boost(boost));
            }
            actions.push(copy);
        }
        if !facts.valid_action_graph(&cards, &actions)? {
            return refused(UNSUPPORTED.into());
        }
        // Certify exact public source entries before omitting these histories.
        let history_source = |id: &str, generation: Option<&Value>| {
            cards.iter().find(|c| text(c, "ref") == id && c.get("generation") == generation && text(c, "zone") != "hand")
        };
        let seats: Vec<&str> = list(&state, "factions").iter().map(|f| text(f, "seatId")).collect();
        let (turn, sequence) = (int(&state, "turn").unwrap_or(0), int(&state, "sequence").unwrap_or(0));
        let bad_action = list(&state, "nativeCharacterActions").iter().any(|entry| {
            let source = history_source(text(entry, "id"), entry.get("generation"));
            let action = actions.iter().find(|a| a.get("id") == entry.get("actionId"));
            let (Some(source), Some(action)) = (source, action) else {
                return true;
            };
            !keys_within(entry, &[
                "actor", "id", "generation", "kind", "conflictId", "paymentKey", "turn", "actionId", "rotationSequence",
            ]) || source.get("controller") != entry.get("actor")
                || action.get("sourceId") != entry.get("id")
                || ["generation", "turn", "rotationSequence"].iter().any(|k| action.get(k) != entry.get(k))
                || !["sponsor", "promote", "build", "effect", "lead", "participate", "attack", "heal"]
                    .contains(&text(entry, "kind"))
                || entry.get("paymentKey").is_some_and(|key| !key.is_string())
                || entry.get("conflictId").is_some_and(|id| !conflicts_wire.iter().any(|c| c.get("id") == Some(id)))
        });
        if bad_action {
            return refused("Unsupported native character action history.".into());
        }
        let bad_rotation = list(&state, "nativeCharacterRotations").iter().any(|entry| {
            let Some(source) = history_source(text(entry, "id"), entry.get("generation")) else {
                return true;
            };
            !keys_within(entry, &["id", "generation", "turn", "sequence"])
                || int(entry, "turn").is_none_or(|t| t < turn - 1 || t > turn)
                || int(entry, "sequence").is_none_or(|s| s < 1 || s > int(source, "rotationSequence").unwrap_or(0))
        });
        if bad_rotation {
            return refused("Unsupported native character rotation history.".into());
        }
        let bad_payment = list(&state, "paymentReceipts").iter().any(|payment| {
            let character = payment
                .get("characterId")
                .and_then(Value::as_str)
                .map(|id| history_source(id, payment.get("characterGeneration")));
            let amount = |key: &str| payment.get(key).and_then(Value::as_f64).filter(|n| *n >= 0.0);
            let sums = match (amount("amount"), amount("ordinary"), amount("temporary")) {
                (Some(total), Some(ordinary), Some(temporary)) => total == ordinary + temporary,
                _ => false,
            };
            !keys_within(payment, &[
                "id", "actor", "payer", "amount", "ordinary", "temporary", "restricted", "turn", "sequence",
                "characterId", "characterGeneration", "actionKey", "refunded",
            ]) || text(payment, "id").is_empty()
                || payment.get("actor") != payment.get("payer")
                || !seats.contains(&text(payment, "actor"))
                || payment.get("refunded") != Some(&Value::Bool(false))
                || !sums
                || payment.get("restricted").and_then(Value::as_array).is_none_or(|r| !r.is_empty())
                || int(payment, "turn").is_none_or(|t| t < 1 || t > turn)
                || int(payment, "sequence").is_none_or(|s| s < 0 || s > sequence)
                || character.is_some_and(|c| c.is_none_or(|c| c.get("controller") != payment.get("actor")))
                || payment.get("characterGeneration").is_some() && payment.get("characterId").is_none()
                || payment.get("actionKey").is_some_and(|key| !key.is_string() || character.flatten().is_none())
        });
        if bad_payment {
            return refused("Unsupported ordinary payment history.".into());
        }
        let monitored_cause = |value: Option<&Value>| {
            value.is_none_or(|receipt| {
                receipt.as_object().is_some_and(|o| o.len() == 2)
                    && keys_within(receipt, &["actor", "origin"])
                    && seats.contains(&text(receipt, "actor"))
                    && matches!(text(receipt, "origin"), "voluntary" | "mandatory" | "reversal")
            })
        };
        const HARMLESS: &[&str] = &[
            "id", "origin", "initiatorSeat", "type", "behaviorId", "status", "rewardMargin", "commitments",
            "declarationOrder", "cardInstanceId", "declarationSourceGeneration", "declaredTurn", "initiatedTurn",
            "initiatedType", "initiatedPhase", "reactionPresidentSeat", "politicsInitiated", "agendaRoundSeparateReveal",
            "agendaRoundInitiationDone", "isaDeclarationChecked", "warDefenderSeat", "targetFactionSeat",
            "initiatingCardTraits", "monitoredInitiator",
        ];
        let mut conflicts = Vec::new();
        for conflict in conflicts_wire {
            let commitments = list(conflict, "commitments");
            if !monitored_cause(conflict.get("monitoredInitiator"))
                || commitments.iter().any(|entry| !monitored_cause(entry.get("monitoredCause")))
            {
                return refused("Invalid private monitored action provenance.".into());
            }
            if !conflict_history(conflict, &seats) {
                return refused("Invalid public conflict history.".into());
            }
            if !ABILITIES.contains(&text(conflict, "type"))
                || truthy(conflict.get("faceDown"))
                || text(conflict, "status") != "initiated"
                || truthy(conflict.get("multiSide"))
                || truthy(conflict.get("war"))
                || !plain_beyond(conflict, HARMLESS)
            {
                return refused(UNSUPPORTED.into());
            }
            let source_id = text(conflict, "cardInstanceId");
            let source = instance(source_id);
            if !source_id.is_empty() {
                let plain = match source {
                    Some(source) => {
                        text(conflict, "origin") == "card"
                            && text(source, "zone") == "support"
                            && !truthy(source.get("faceDown"))
                            && source.get("controllerSeat") == conflict.get("initiatorSeat")
                            && by_ref(&cards, source_id).is_some()
                            && conflict.get("declarationSourceGeneration") == source.get("entryGeneration")
                            && facts.plain_conflict_source(
                                text(source, "definitionId"),
                                source_id,
                                &[(source_id, text(conflict, "behaviorId"))],
                            )?
                    }
                    None => false,
                };
                if !plain {
                    return refused(UNSUPPORTED.into());
                }
            }
            if let Some(behavior) = get_behavior(Some(text(conflict, "behaviorId")))? {
                let behavior = field(&wire(&*behavior)?, "conflict");
                if !plain_beyond(&behavior, &["conflictType", "onWin", "onLose", "rewardMargin"]) {
                    return refused(UNSUPPORTED.into());
                }
            }
            const COMMITMENT: &[&str] = &[
                "instanceId", "seatId", "sideSeat", "role", "sourceAbility", "asAbility", "entryGeneration",
                "cardActionId", "leadingFleetId", "halfContribution", "usedOwnPsi", "monitoredCause",
            ];
            let uncertified = commitments.iter().any(|entry| {
                let id = text(entry, "instanceId");
                let extra = entry.as_object().into_iter().flatten().any(|(key, value)| {
                    !COMMITMENT.contains(&key.as_str())
                        && !matches!(value, Value::Null | Value::Bool(false))
                        && value.as_array().is_none_or(|a| !a.is_empty())
                });
                !["support", "oppose", "leader"].contains(&text(entry, "role"))
                    || entry
                        .get("entryGeneration")
                        .is_some_and(|g| instance(id).and_then(|c| c.get("entryGeneration")) != Some(g))
                    || extra
                    || entry.get("cardActionId").and_then(Value::as_str).is_some_and(|action| {
                        !actions.iter().any(|a| text(a, "id") == action && text(a, "sourceId") == id)
                    })
                    || by_ref(&cards, id).is_none()
            });
            if uncertified {
                return refused(UNSUPPORTED.into());
            }
            let mut copy = renamed(conflict, &[
                ("id", "id"), ("type", "type"), ("initiatorSeat", "initiator"), ("behaviorId", "behaviorId"),
                ("rewardMargin", "requiredMargin"), ("declaredTurn", "declaredTurn"), ("initiatedTurn", "initiatedTurn"),
                ("initiatedType", "initiatedType"), ("initiatedPhase", "initiatedPhase"),
                ("reactionPresidentSeat", "reactionPresidentSeat"), ("politicsInitiated", "politicsInitiated"),
                ("agendaRoundSeparateReveal", "agendaRoundSeparateReveal"),
                ("agendaRoundInitiationDone", "agendaRoundInitiationDone"),
                ("isaDeclarationChecked", "isaDeclarationChecked"), ("warDefenderSeat", "warDefenderSeat"),
                ("targetFactionSeat", "targetFactionSeat"), ("initiatingCardTraits", "initiatingCardTraits"),
            ]);
            if let Some(source) = source {
                copy.insert("source".into(), json!({"ref": source.get("id"), "generation": source.get("entryGeneration")}));
            }
            let committed: Vec<Value> = commitments
                .iter()
                .map(|entry| {
                    Value::Object(renamed(entry, &[
                        ("instanceId", "ref"), ("seatId", "seat"), ("role", "role"), ("asAbility", "ability"),
                        ("sourceAbility", "sourceAbility"), ("sideSeat", "sideSeat"),
                        ("halfContribution", "halfContribution"), ("usedOwnPsi", "usedOwnPsi"),
                        ("cardActionId", "cardActionId"), ("leadingFleetId", "leadingFleetId"),
                        ("entryGeneration", "entryGeneration"),
                    ]))
                })
                .collect();
            copy.insert("commitments".into(), Value::Array(committed));
            conflicts.push(Value::Object(copy));
        }
        let available = list(&view, "factions")
            .iter()
            .find(|f| text(f, "seatId") == recipient)
            .and_then(|f| f.get("availableInfluence"))
            .and_then(Value::as_f64)
            .unwrap_or(0.0);
        let offered = view.pointer("/pending/decision/options").and_then(Value::as_array);
        let options: Vec<&str> = offered
            .into_iter()
            .flatten()
            .filter(|option| {
                let id = text(option, "id");
                id.strip_prefix("sponsor:").is_some_and(|card| {
                    by_ref(&cards, card).is_some_and(|c| text(c, "zone") == "hand")
                        && !list(option, "sponsorshipQuotes").is_empty()
                }) || ["assist:", "lead:", "support:", "oppose:", "heal:"].iter().any(|p| id.starts_with(p))
                    || id.strip_prefix("repair:").is_some_and(|card| {
                        instance(card)
                            .and_then(|c| c.get("normalDamage"))
                            .and_then(Value::as_f64)
                            .is_some_and(|damage| damage <= available)
                    })
            })
            .map(|option| text(option, "id"))
            .collect();
        if options.is_empty() {
            return refused("No supported legal root action.".into());
        }
        let mut recruits = Vec::new();
        for card in &cards {
            let definition = text(card, "definitionId");
            if matches!(facts.primary(definition)?.as_str(), "character" | "fleet")
                && let Some(definition) = facts.definition(definition)
            {
                recruits.push(definition.identity_key.clone());
            }
        }
        let factions: Vec<Value> = list(&view, "factions")
            .iter()
            .map(|seat| {
                let mut copy = pick(seat, &[
                    "seatId", "factionId", "race", "displayName", "designations", "influenceRating", "appliedInfluence",
                    "temporaryInfluence",
                ]);
                let ambassador = list(&state, "factions")
                    .iter()
                    .find(|f| f.get("seatId") == seat.get("seatId"))
                    .map(|f| field(f, "ambassadorInstanceId"));
                if let Some(fields) = copy.as_object_mut() {
                    fields.insert("ambassadorInstanceId".into(), ambassador.unwrap_or(Value::Null));
                }
                copy
            })
            .collect();
        let mut packet = json!({
            "schema": SCHEMA,
            "binding": {
                "recipient": recipient,
                "version": view.get("version"),
                "decisionId": self.state.pending.as_ref().map(|p| p.decision_id.clone()),
                "manifestHash": view.pointer("/manifest/manifestHash"),
            },
            "manifest": view.get("manifest"),
            "turn": view.get("turn"),
            "world": export_public_world(&state, &recruits),
            "factions": factions,
            "cards": cards,
            "actions": actions,
            "conflicts": conflicts,
            "options": options,
            "unknown": {"hands": view.get("opponentHandCounts"), "decks": view.get("deckCounts")},
        });
        if let Some(monitored) = self.public_monitored_snapshot()?
            && let Some(fields) = packet.as_object_mut()
        {
            fields.insert("monitored".into(), monitored);
        }
        Ok(Ok(packet))
    }

    /// ts: simulatePublicHealing. `self.state` is the fresh state TypeScript builds for the
    /// packet's factions.
    pub fn simulate_public_healing(
        mut self,
        packet: &Value,
        option: &str,
        expected: &Value,
        second: Option<&str>,
    ) -> EngineResult<Value> {
        const SUPPORTED: &[&str] = &["heal:", "repair:", "sponsor:", "support:", "oppose:", "lead:", "assist:"];
        let supported = |id: &str| SUPPORTED.iter().any(|prefix| id.starts_with(prefix));
        let stale = expected
            .as_object()
            .into_iter()
            .flatten()
            .any(|(key, value)| packet.get("binding").and_then(|b| b.get(key)) != Some(value));
        if text(packet, "schema") != SCHEMA || stale {
            return reject("Stale or incompatible public simulation export.");
        }
        if !list(packet, "options").iter().any(|o| o == option) || !supported(option) {
            return reject("Unsupported simulation action.");
        }
        let manifest = field(packet, "manifest");
        let ruleset = text(&manifest, "rulesetId").to_owned();
        let recipient = packet.pointer("/binding/recipient").and_then(Value::as_str).unwrap_or_default().to_owned();
        let (cards, actions, conflicts) = (list(packet, "cards"), list(packet, "actions"), list(packet, "conflicts"));
        let seats: Vec<&str> = list(packet, "factions").iter().map(|f| text(f, "seatId")).collect();
        let facts = Cards { engine: &self, ruleset: &ruleset };
        for conflict in conflicts {
            if !conflict_history(conflict, &seats) {
                return reject("Invalid public conflict history.");
            }
            let Some(reference) = conflict.get("source") else {
                continue;
            };
            let id = text(reference, "ref");
            let plain = match by_ref(cards, id) {
                Some(source) => {
                    text(source, "zone") == "support"
                        && source.get("generation") == reference.get("generation")
                        && source.get("controller") == conflict.get("initiator")
                        && facts.plain_conflict_source(
                            text(source, "definitionId"),
                            id,
                            &[(id, text(conflict, "behaviorId"))],
                        )?
                }
                None => false,
            };
            if !plain {
                return reject("Invalid public conflict source.");
            }
        }
        let conflict_sources: Vec<(&str, &str)> = conflicts
            .iter()
            .map(|c| (c.pointer("/source/ref").and_then(Value::as_str).unwrap_or_default(), text(c, "behaviorId")))
            .collect();
        for card in cards {
            if !facts.valid_attachment(card, cards)? {
                return reject("Invalid public attachment.");
            }
            let unsupported = list(card, "modifiers").iter().any(|modifier| {
                let Some(source) = by_ref(cards, text(modifier, "sourceRef")) else {
                    return true;
                };
                text(source, "zone") == "hand"
                    || modifier.get("sourceGeneration").is_some_and(|g| source.get("generation") != Some(g))
                    || !ABILITIES.contains(&text(modifier, "ability"))
                    || modifier.get("amount").is_none_or(|a| !a.is_number())
                    || !LIFETIMES.contains(&text(modifier, "until"))
            });
            if !ability_deltas(card.get("printedDelta")) || unsupported {
                return reject("Unsupported public ability modifier.");
            }
        }
        if !facts.valid_action_graph(cards, actions)? {
            return reject("Invalid public action or leadership dependency.");
        }
        for card in cards {
            let definition = text(card, "definitionId");
            if facts.definition(definition).is_none()
                || facts.behavior(definition)?.is_some()
                    && !facts.plain_conflict_source(definition, text(card, "ref"), &conflict_sources)?
                    && !facts.plain_attachment(definition)?
                    && !facts.plain_agenda(definition)?
            {
                return reject("Unsupported simulated card.");
            }
        }
        let mut base = wire(&self.state)?;
        let state = base.as_object_mut().ok_or(EngineError::Invariant("a state is an object"))?;
        let serial = cards
            .iter()
            .map(|c| text(c, "ref"))
            .chain(actions.iter().chain(conflicts).map(|a| text(a, "id")))
            .map(trailing_serial)
            .max()
            .unwrap_or(0)
            .max(0);
        let sequence = cards.iter().filter_map(|c| int(c, "rotationSequence")).max().unwrap_or(0).max(0);
        for (key, value) in [
            ("sourceActions", json!(actions)),
            ("sequence", json!(sequence)),
            ("nextSerial", json!(1 + serial)),
            ("turn", field(packet, "turn")),
            ("phase", json!("action")),
            ("status", json!("playing")),
            ("activeSeat", json!(recipient)),
            ("initiative", json!(seats)),
        ] {
            state.insert(key.into(), value);
        }
        if let Some(factions) = state.get_mut("factions").and_then(Value::as_array_mut) {
            for seat in list(packet, "factions") {
                let found = factions
                    .iter_mut()
                    .find(|f| f.get("seatId") == seat.get("seatId"))
                    .and_then(Value::as_object_mut)
                    .ok_or_else(|| EngineError::Rejected("Unknown public faction.".to_owned()))?;
                for key in ["influenceRating", "appliedInfluence", "temporaryInfluence", "ambassadorInstanceId"] {
                    found.insert(key.into(), field(seat, key));
                }
            }
        }
        let mut instances = Map::new();
        for card in cards {
            let reference = text(card, "ref").to_owned();
            instances.insert(reference, simulated_instance(card));
        }
        state.insert("instances".into(), Value::Object(instances));
        restore_public_world(&mut base, &field(packet, "world"))?;
        let rebuilt: Vec<Value> = conflicts.iter().map(simulated_conflict).collect();
        if let Some(state) = base.as_object_mut() {
            state.insert("conflicts".into(), Value::Array(rebuilt));
            if let Some(monitored) = packet.get("monitored") {
                validate_monitored_snapshot(monitored)?;
                let contracts = monitored.get("contracts");
                state.insert(
                    "monitoredDeals".into(),
                    json!({"contexts": [], "drafts": [], "contracts": contracts, "processedEventIds": []}),
                );
            }
        }
        *self.state = MatchState::from_value(base).map_err(|error| EngineError::InvalidContent(error.to_string()))?;
        let sequences = packet.pointer("/monitored/commitmentSequences").and_then(Value::as_array);
        self.prime_monitored_public_state_with(sequences.map_or(&[][..], Vec::as_slice))?;
        let mut assumptions = Vec::new();
        self.state.pending = Some(
            serde_json::from_value(json!({
                "decisionId": "simulation-heal", "chooserSeat": recipient, "kind": "action", "optional": false,
                "visibility": "public", "prompt": "Simulated healing", "publicPrompt": "Simulated healing",
                "options": [{"id": option, "label": option}], "min": 1, "max": 1, "resume": {"flow": "action"},
            }))
            .map_err(|error| EngineError::InvalidContent(error.to_string()))?,
        );
        let result = self.simulate_choice(&recipient, "simulate-1", "simulation-heal", option)?;
        if result.get("ok") != Some(&Value::Bool(true)) {
            let message = result.pointer("/error/message").and_then(Value::as_str);
            return reject(message.unwrap_or("Simulation rejected."));
        }
        self.finish_simulated_sponsor(&recipient, seats.len(), &mut assumptions)?;
        if let Some(second) = second {
            if !supported(second) {
                return reject("Unsupported second action.");
            }
            for step in 0..seats.len() {
                if self.state.pending.as_ref().is_some_and(|p| p.chooser_seat == recipient) {
                    break;
                }
                let Some(pending) = self
                    .state
                    .pending
                    .as_ref()
                    .filter(|p| self.sandbox_flow() == "action" && p.options.iter().any(|o| o.id == "pass"))
                else {
                    return reject("Unknown opponent transition.");
                };
                let (chooser, decision) = (pending.chooser_seat.clone(), pending.decision_id.clone());
                let passed = self.simulate_choice(&chooser, &format!("simulation-pass-{step}"), &decision, "pass")?;
                if passed.get("ok") != Some(&Value::Bool(true)) {
                    return reject("Opponent pass unavailable.");
                }
                assumptions.push(format!("{chooser} passes"));
            }
            let turn = int(packet, "turn");
            let ready = wire(&self.state)?;
            let Some(pending) = self.state.pending.as_ref().filter(|p| {
                text(&ready, "phase") == "action"
                    && int(&ready, "turn") == turn
                    && p.chooser_seat == recipient
                    && self.sandbox_flow() == "action"
                    && p.options.iter().any(|o| o.id == second)
            }) else {
                return reject("Second action is unavailable.");
            };
            let decision = pending.decision_id.clone();
            let result = self.simulate_choice(&recipient, "simulate-2", &decision, second)?;
            self.finish_simulated_sponsor(&recipient, seats.len(), &mut assumptions)?;
            let damaged = second.strip_prefix("repair:").is_some_and(|id| {
                self.state.instances.get(id).is_some_and(|c| c.normal_damage > 0)
            });
            if result.get("ok") != Some(&Value::Bool(true)) || self.sandbox_flow() == "repair-amount" || damaged {
                return reject("Unsupported second-action continuation.");
            }
        }
        let view = self.project(&recipient)?;
        let taken: Vec<&str> = std::iter::once(option).chain(second).collect();
        Ok(json!({
            "boundary": "after-own-action",
            "factions": view.get("factions"),
            "cards": view.get("cards"),
            "conflicts": view.get("conflicts"),
            "actions": taken,
            "assumptions": assumptions,
        }))
    }

    pub(super) fn public_monitored_snapshot(&self) -> EngineResult<Option<Value>> {
        let Some(deals) = self.state.monitored_deals.as_ref().filter(|deals| !deals.contracts.is_empty()) else {
            return Ok(None);
        };
        let version = super::public_reconstruction::POLICY_VERSION;
        let mut snapshot = json!({"policyVersion": version, "contracts": wire(&deals.contracts)?});
        let sequences = self.monitored_public_commitment_sequences()?;
        if !sequences.is_empty()
            && let Some(fields) = snapshot.as_object_mut()
        {
            fields.insert("commitmentSequences".into(), wire(&sequences)?);
        }
        validate_monitored_snapshot(&snapshot)?;
        Ok(Some(snapshot))
    }

    fn sandbox_flow(&self) -> &str {
        self.state.pending.as_ref().and_then(|p| p.resume.get("flow")).and_then(Value::as_str).unwrap_or_default()
    }

    fn simulate_choice(&mut self, actor: &str, id: &str, decision: &str, option: &str) -> EngineResult<Value> {
        let command: MatchCommand = serde_json::from_value(json!({
            "matchId": self.state.match_id, "commandId": id, "expectedVersion": self.state.version,
            "kind": "submitChoice", "args": {"decisionId": decision, "optionIds": [option]},
        }))
        .map_err(|error| EngineError::InvalidContent(error.to_string()))?;
        wire(&self.apply(actor, &command)?)
    }

    fn monitored_boundary(&self) -> EngineResult<()> {
        if self.state.monitored_breach.is_some() {
            return reject("Monitored agreement requires explicit confirmation; simulation stops before committing the warned action.");
        }
        Ok(())
    }

    // ts: finishSponsor
    fn finish_simulated_sponsor(&mut self, recipient: &str, seats: usize, assumptions: &mut Vec<String>) -> EngineResult<()> {
        self.monitored_boundary()?;
        let sponsoring = self.sandbox_flow() == "sponsor-pick";
        if let Some(pending) = self.state.pending.as_ref().filter(|p| sponsoring && p.chooser_seat == recipient) {
            let decision = pending.decision_id.clone();
            let view = self.project(recipient)?;
            let offered = view.pointer("/pending/decision/options").and_then(Value::as_array);
            let cost = |option: &Value| option.get("influenceCost").and_then(Value::as_f64);
            let sponsor = offered.into_iter().flatten().min_by(|a, b| {
                let cheap = cost(a).unwrap_or(f64::INFINITY).total_cmp(&cost(b).unwrap_or(f64::INFINITY));
                cheap.then_with(|| text(a, "id").cmp(text(b, "id")))
            });
            let Some(sponsor) = sponsor.filter(|s| cost(s).is_some()) else {
                return reject("Unsupported sponsor choice.");
            };
            let paid = self.simulate_choice(recipient, "simulation-sponsor", &decision, text(sponsor, "id"))?;
            if paid.get("ok") != Some(&Value::Bool(true)) {
                return reject("Unsupported sponsorship.");
            }
        }
        for _ in 0..seats * 2 {
            let responding = self.sandbox_flow() == "response";
            let Some(response) =
                self.state.pending.as_ref().filter(|p| responding && p.options.iter().any(|o| o.id == "decline"))
            else {
                break;
            };
            let (chooser, decision) = (response.chooser_seat.clone(), response.decision_id.clone());
            let id = format!("simulation-decline-{}", self.state.version);
            let declined = self.simulate_choice(&chooser, &id, &decision, "decline")?;
            if declined.get("ok") != Some(&Value::Bool(true)) {
                return reject("Unsupported response.");
            }
            assumptions.push(format!("{chooser} declines response"));
        }
        self.monitored_boundary()?;
        if self.sandbox_flow() != "action" {
            return reject("Unsupported action continuation.");
        }
        Ok(())
    }
}

/// Action-backed lifetimes and hidden sources require separate reconstruction handlers.
fn plain_modifiers(card: &Value, state: &Value) -> bool {
    const FIELDS: &[&str] = &[
        "sourceId", "sourceGeneration", "ability", "amount", "until", "createsPsi", "afterModifiers",
        "requiresExistingPsi", "cardActionId", "sustainActionId", "perMark", "perMarkAmount", "family",
        "assistantPrintedExtra",
    ];
    ability_deltas(card.get("printedDelta"))
        && list(card, "continuous").iter().all(|modifier| {
            let source = state.get("instances").and_then(|all| all.get(text(modifier, "sourceId")));
            source.is_some_and(|source| {
                !truthy(source.get("faceDown"))
                    && matches!(text(source, "zone"), "support" | "innerCircle")
                    && modifier.get("sourceGeneration").is_none_or(|g| source.get("entryGeneration") == Some(g))
            }) && ABILITIES.contains(&text(modifier, "ability"))
                && modifier.get("amount").is_some_and(Value::is_number)
                && LIFETIMES.contains(&text(modifier, "until"))
                && keys_within(modifier, FIELDS)
        })
}

fn simulated_instance(card: &Value) -> Value {
    let mut instance = renamed(card, &[
        ("ref", "id"), ("definitionId", "definitionId"), ("owner", "ownerSeat"), ("controller", "controllerSeat"),
        ("zone", "zone"), ("rotated", "rotated"), ("rotationSequence", "rotationSequence"),
        ("neutralized", "neutralized"), ("neutralizedAtTurn", "neutralizedAtTurn"),
        ("neutralizedAtGeneration", "neutralizedAtGeneration"), ("normalDamage", "normalDamage"),
        ("severeDamage", "severeDamage"), ("marks", "marks"), ("generation", "entryGeneration"),
        ("leaderOf", "leaderOf"), ("additionalLeaderOf", "additionalLeaderOf"),
        ("sustainLeadership", "sustainLeadership"), ("printedDelta", "printedDelta"),
        ("sponsoredAtTurn", "sponsoredAtTurn"), ("sponsoredBySeat", "sponsoredBySeat"),
        ("rotationPurpose", "rotationPurpose"),
    ]);
    if let Some(boost) = card.get("sustainedAbility") {
        instance.insert("sustainedAbility".into(), clone_boost(boost));
    }
    if let Some(status) = card.get("status").and_then(Value::as_object) {
        instance.extend(status.clone());
    }
    let modifiers: Vec<Value> = list(card, "modifiers")
        .iter()
        .map(|modifier| {
            let mut copy = modifier.clone();
            if let Some(fields) = copy.as_object_mut()
                && let Some(source) = fields.remove("sourceRef")
            {
                fields.insert("sourceId".into(), source);
            }
            copy
        })
        .collect();
    let host = card.pointer("/attachment/hostRef").cloned().unwrap_or(Value::Null);
    for (key, value) in [
        ("continuous", Value::Array(modifiers)),
        ("secretKey", json!("simulation-only")),
        ("faceDown", json!(text(card, "zone") == "hand")),
        ("attachedTo", host),
        ("linkedInstanceId", Value::Null),
        ("freeReplaceWithName", Value::Null),
        ("resolutionDouble", json!(false)),
        ("chaos", json!(0)),
        ("capturedFromSeat", Value::Null),
        ("captureMethod", Value::Null),
        ("controlUntilEotPriorSeat", Value::Null),
        ("temporaryUntilEndOfTurn", json!(false)),
        ("dustNeutralizeAtEot", json!(false)),
        ("dustStartedZeroPsi", json!(false)),
        ("storedInstanceIds", json!([])),
        ("storedOnInstanceId", Value::Null),
        ("lastEntryMethod", field(card, "lastEntryMethod")),
    ] {
        instance.insert(key.into(), value);
    }
    instance.entry("neutralizedAtTurn").or_insert(Value::Null);
    instance.entry("suppressedUntilTurn").or_insert(Value::Null);
    Value::Object(instance)
}

fn simulated_conflict(conflict: &Value) -> Value {
    let mut copy = renamed(conflict, &[
        ("id", "id"), ("initiator", "initiatorSeat"), ("type", "type"), ("behaviorId", "behaviorId"),
        ("declaredTurn", "declaredTurn"), ("initiatedTurn", "initiatedTurn"), ("initiatedType", "initiatedType"),
        ("initiatedPhase", "initiatedPhase"), ("reactionPresidentSeat", "reactionPresidentSeat"),
        ("politicsInitiated", "politicsInitiated"), ("agendaRoundSeparateReveal", "agendaRoundSeparateReveal"),
        ("agendaRoundInitiationDone", "agendaRoundInitiationDone"),
        ("isaDeclarationChecked", "isaDeclarationChecked"), ("warDefenderSeat", "warDefenderSeat"),
        ("targetFactionSeat", "targetFactionSeat"), ("initiatingCardTraits", "initiatingCardTraits"),
        ("requiredMargin", "rewardMargin"),
    ]);
    if let Some(source) = conflict.get("source") {
        copy.insert("declarationSourceGeneration".into(), field(source, "generation"));
        copy.insert("declarationBlankedAtReveal".into(), json!(false));
    }
    let commitments: Vec<Value> = list(conflict, "commitments")
        .iter()
        .map(|entry| {
            Value::Object(renamed(entry, &[
                ("ref", "instanceId"), ("seat", "seatId"), ("sideSeat", "sideSeat"), ("role", "role"),
                ("cardActionId", "cardActionId"), ("leadingFleetId", "leadingFleetId"),
                ("entryGeneration", "entryGeneration"), ("sourceAbility", "sourceAbility"), ("ability", "asAbility"),
                ("halfContribution", "halfContribution"), ("usedOwnPsi", "usedOwnPsi"),
            ]))
        })
        .collect();
    let source = conflict.pointer("/source/ref").cloned().unwrap_or(Value::Null);
    for (key, value) in [
        ("origin", json!("card")),
        ("cardInstanceId", source),
        ("revealedCardId", Value::Null),
        ("faceDown", json!(false)),
        ("status", json!("initiated")),
        ("resolveFirst", json!(false)),
        ("multiSide", json!(false)),
        ("war", json!(false)),
        ("automaticOpposition", json!(0)),
        ("targetLocationId", Value::Null),
        ("targetCardId", Value::Null),
        ("alternateParticipationAbilities", json!([])),
        ("participantHalfDamageSeats", json!([])),
        ("commitments", Value::Array(commitments)),
        ("won", Value::Null),
        ("rewardThresholdMet", Value::Null),
        ("contested", Value::Null),
        ("support", json!(0)),
        ("opposition", json!(0)),
        ("sides", json!({})),
        ("declarationOrder", json!(0)),
        ("immediateAftermaths", json!([])),
        ("selectedFilter", Value::Null),
        ("locationsCapturedIds", json!([])),
        ("locationsNeutralizedIds", json!([])),
    ] {
        copy.insert(key.into(), value);
    }
    Value::Object(copy)
}
