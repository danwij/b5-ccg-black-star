use crate::deck_validation::builtin_rules;
use crate::resident_event::{
    FactionConflictOperations, FactionConflictReceipt, ConflictConversion, InfluenceChange,
    basic_influence_loss, conflict_gain_operation, conflict_loss_operation,
};
use crate::resident_participation::{BasicMilitaryJoin, BasicParticipant, replay_basic_joins};
use crate::resident_resolution_vote::ResolutionVoteRule;
use crate::resident_setup::SetupBoard;
use crate::resident_war_settlement::BasicWarOutcome;
use crate::{Admission, KernelError, MAX_SAFE_INTEGER, ResidentMatch};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};

pub(crate) struct BasicConflictResolution {
    settled: Vec<SettledConflict>,
    canceled: Vec<usize>,
    seats: Vec<Value>,
    pub sequence: u64,
    pub serial: u64,
    casualties: Vec<(String, String, String)>,
    first_serial: u64,
}

impl BasicConflictResolution {
    pub(crate) fn returns_to_hand(&self, id: &str) -> bool {
        self.settled.iter().any(|entry| {
            entry.state["cardInstanceId"] == id
                && match &entry.reward {
                    PrintedConflictReward::FactionOperations(operations) => {
                        operations.returns_to_hand()
                    }
                    _ => false,
                }
        })
    }
}

enum PrintedConflictReward {
    None,
    Council(ResolutionVoteRule),
    DeckRebuild,
    FactionOperations(FactionConflictOperations),
    TensionOperations(crate::resident_event::ConflictTensionOperations),
    InfluenceLoss {
        requested: i64,
        recipient: String,
    },
    AttachToTarget {
        attach: bool,
    },
    Influence {
        gains: Vec<i64>,
        forbid_sustain: bool,
        log_reward: bool,
    },
}

struct SettledConflict {
    index: usize,
    state: Value,
    war: Option<(u64, BasicWarOutcome)>,
    open_aftermath: bool,
    return_to_hand: bool,
    reward: PrintedConflictReward,
    restrictions: Vec<(ConflictPlayRestriction, u64)>,
    bonus_influence: bool,
}

#[derive(Clone, Copy)]
pub(crate) enum ConflictPlayRestriction {
    Events,
    CharacterSponsorship,
    Attacks,
    Declarations,
    SkipActionRound,
}

impl ConflictPlayRestriction {
    const ALL: [Self; 5] = [
        Self::Events,
        Self::CharacterSponsorship,
        Self::Attacks,
        Self::Declarations,
        Self::SkipActionRound,
    ];

    pub(crate) fn field(self) -> &'static str {
        match self {
            Self::Events => "forbidEventsUntilTurn",
            Self::CharacterSponsorship => "forbidCharacterSponsorUntilTurn",
            Self::Attacks => "cannotAttackUntilTurn",
            Self::Declarations => "onlyInitiatorMayDeclareUntilTurn",
            Self::SkipActionRound => "skipActionRoundUntilTurn",
        }
    }

    fn notice(self, turns: u64, title: &str, initiator: &str) -> String {
        match self {
            Self::Events => format!("Events cannot be played next turn ({title})."),
            Self::CharacterSponsorship => {
                format!("Characters cannot be sponsored next turn ({title}).")
            }
            Self::Attacks => {
                format!("Characters and fleets cannot attack for {turns} turn(s) ({title}).")
            }
            Self::Declarations => {
                format!("Only {initiator} may initiate conflicts next turn ({title}).")
            }
            Self::SkipActionRound => {
                format!("The Action round will be skipped next turn ({title}).")
            }
        }
    }
}

pub(crate) fn reveal_basic_conflict(
    conflict: &mut Value,
    turn: u64,
    generation: Option<Value>,
    printed_military_reveal: bool,
) {
    conflict["faceDown"] = false.into();
    conflict["status"] = "initiated".into();
    let ordered_fields = printed_military_reveal
        || ((conflict["type"] == "military" || conflict["targetFactionSeat"].is_string())
            && conflict["origin"] == "card");
    if ordered_fields {
        if let Some(fields) = conflict.as_object_mut()
            && let Some(position) = fields.keys().position(|key| key == "origin")
        {
            fields.shift_insert(position, "initiatedTurn".into(), turn.into());
        }
    } else {
        conflict["initiatedTurn"] = turn.into();
    }
    if let Some(generation) = generation {
        conflict["declarationSourceGeneration"] = generation;
        conflict["declarationBlankedAtReveal"] = false.into();
    }
    if ordered_fields {
        if let Some(fields) = conflict.as_object_mut() {
            let index = usize::from(fields.contains_key("agendaRoundSeparateReveal"));
            fields.shift_insert(index, "agendaRoundInitiationDone".into(), true.into());
        }
    } else {
        conflict["agendaRoundInitiationDone"] = true.into();
    }
    conflict["seasonsSources"] = json!([]);
    conflict["politicsInitiated"] = true.into();
    conflict["initiatedType"] = conflict["type"].clone();
    conflict["initiationAutomaticSupport"] = 0.into();
    if let Some(location) = conflict["targetLocationId"].as_str() {
        conflict["conquestThreatKey"] = location.into();
    }
}

pub(crate) fn printed_conflict_gains(rule: &Value) -> Option<Vec<i64>> {
    let operations = rule["onWin"].as_array().filter(|ops| !ops.is_empty())?;
    operations
        .iter()
        .map(|operation| match InfluenceChange::parse(operation)? {
            InfluenceChange::Gain(amount) => Some(amount),
            InfluenceChange::Lose(_) => None,
        })
        .collect()
}

pub(crate) fn faction_conflict_result_notice(actor: &str, title: &str, won: bool) -> String {
    if won {
        format!("{actor} receives the conflict reward from {title}.")
    } else {
        format!("{actor} suffers the conflict penalty from {title}.")
    }
}

pub(crate) fn babylon_reward_receipt(conflict: &Value, serial: u64, amount: i64) -> Value {
    json!({"id":format!("op-{serial}"),"reversible":true,"reversed":false,
        "conflictId":conflict["id"],"kind":"babylonInfluence","seatId":conflict["initiatorSeat"],
        "amount":amount})
}

pub(crate) fn supports_printed_faction_reward(rule: &Value) -> bool {
    printed_faction_mark_requirement(rule).is_some()
        && (printed_conflict_loss(rule).is_some()
            || FactionConflictOperations::parse(&rule["onWin"]).is_some()
            || crate::resident_event::ConflictTensionOperations::parse(&rule["onWin"]).is_some())
}

pub(crate) fn printed_conflict_operations(
    rule: &Value,
    operations: &Value,
) -> Option<FactionConflictOperations> {
    let faction_target = printed_faction_mark_requirement(rule).is_some();
    let plan = FactionConflictOperations::parse_for_target(operations, faction_target)?;
    if faction_target
        || (rule["targetFaction"].is_null()
            && rule["targetAnyInPlay"].is_null()
            && rule["targetCharacter"].is_null()
            && rule["targetLocation"].is_null()
            && (plan.accepts_no_target() || plan.only_babylon_and_return()))
    {
        Some(plan)
    } else {
        None
    }
}

pub(crate) fn printed_margin_operations(rule: &Value) -> Option<(i64, FactionConflictOperations)> {
    let margin = &rule["winMarginOps"];
    let minimum = margin["atLeast"].as_i64()?;
    if margin.as_object()?.len() != 2
        || minimum < 0
        || rule["rewardMargin"]
            .as_i64()
            .is_some_and(|threshold| threshold > minimum)
    {
        return None;
    }
    printed_conflict_operations(rule, &rule["onWin"])?;
    Some((minimum, printed_conflict_operations(rule, &margin["ops"])?))
}

fn selected_printed_conflict_operations(
    rule: &Value,
    conflict: &Value,
) -> Option<FactionConflictOperations> {
    if conflict["won"] == false {
        return printed_conflict_operations(rule, &rule["onLose"]);
    }
    let mut plan = printed_conflict_operations(rule, &rule["onWin"])?;
    if !rule["winMarginOps"].is_null() {
        let (minimum, margin_effects) = printed_margin_operations(rule)?;
        let margin = conflict["support"]
            .as_i64()?
            .checked_sub(conflict["opposition"].as_i64()?)?;
        if margin >= minimum {
            plan = margin_effects.then(plan);
        }
    }
    if has_printed_bonus_influence(rule, conflict)? {
        plan = plan.with_bonus_influence();
    }
    Some(plan)
}

fn has_printed_bonus_influence(rule: &Value, conflict: &Value) -> Option<bool> {
    let Some(minimum) = rule.get("bonusGainInfluenceIfWonBy") else {
        return Some(false);
    };
    if conflict["won"] != true || conflict["declarationBlankedAtReveal"] == true {
        return Some(false);
    }
    let margin = conflict["support"]
        .as_i64()?
        .checked_sub(conflict["opposition"].as_i64()?)?;
    Some(margin >= minimum.as_i64()?)
}

pub(crate) fn elder_mark_requirement(rule: &Value) -> bool {
    rule.as_object().is_some_and(|fields| fields.len() == 2)
        && matches!(rule["mark"].as_str(), Some("shadow" | "vorlon"))
        && rule["amount"]
            .as_u64()
            .is_some_and(|amount| amount > 0 && amount <= MAX_SAFE_INTEGER)
}

pub(crate) fn printed_faction_mark_requirement(rule: &Value) -> Option<Option<&Value>> {
    let target = rule["targetFaction"].as_object()?;
    if rule["conflictType"] == "military"
        || !rule["targetAnyInPlay"].is_null()
        || !target.get("otherFaction").is_some_and(Value::is_boolean)
        || target.keys().any(|key| {
            !matches!(
                key.as_str(),
                "otherFaction" | "sameRace" | "requireFactionMarks"
            )
        })
        || target
            .get("sameRace")
            .is_some_and(|value| !value.is_boolean())
    {
        return None;
    }
    match target.get("requireFactionMarks") {
        None => Some(None),
        Some(requirement) if elder_mark_requirement(requirement) => Some(Some(requirement)),
        _ => None,
    }
}

pub(crate) fn printed_conflict_loss(rule: &Value) -> Option<(i64, bool)> {
    let [operation] = rule["onWin"].as_array()?.as_slice() else {
        return None;
    };
    let fields = operation.as_object()?;
    if operation["op"] != "loseInfluence"
        || fields
            .keys()
            .any(|key| !matches!(key.as_str(), "op" | "amount" | "who"))
    {
        return None;
    }
    let amount = operation["amount"].as_i64().filter(|amount| *amount > 0)?;
    let actor = match fields.get("who").and_then(Value::as_str) {
        Some("actor") => true,
        Some("target") => false,
        None if !fields.contains_key("who") => false,
        _ => return None,
    };
    Some((amount, actor))
}

fn faction_military_aura(rule: &Value) -> Option<&Value> {
    let enhancement = rule["enhancement"].as_object()?;
    let aura = enhancement.get("factionMilitaryAura")?;
    (enhancement.len() == 1
        && aura["recipients"] == "location"
        && aura["halfVorlonInfluence"] == true
        && aura.as_object()?.len() == 2)
        .then_some(aura)
}

pub(crate) fn supports_faction_enhancement_conversion(rule: &Value) -> bool {
    faction_military_aura(rule).is_some()
        && FactionConflictOperations::parse(&rule["conflict"]["onWin"])
            .and_then(|effects| effects.conversion_minimum(ConflictConversion::FactionEnhancement))
            .is_some()
}

pub(crate) fn supports_global_enhancement_conversion(rule: &Value) -> bool {
    let enhancement = &rule["enhancement"];
    enhancement["global"] == true
        && enhancement["cosmicPolicy"] == "database"
        && enhancement.as_object().is_some_and(|fields| {
            fields.keys().all(|key| matches!(key.as_str(), "global" | "cosmicPolicy"))
        })
        && FactionConflictOperations::parse(&rule["conflict"]["onWin"])
            .and_then(|effects| effects.conversion_minimum(ConflictConversion::GlobalEnhancement))
            .is_some()
}

pub(crate) fn supports_inert_faction_aftermath_conversion(rule: &Value) -> bool {
    let aftermath = &rule["aftermath"];
    aftermath["conflictConversionOnly"] == true
        && aftermath.as_object().is_some_and(|fields| {
            fields.iter().all(|(key, value)| match key.as_str() {
                "conflictConversionOnly" => true,
                "needsWon" => value.is_null(),
                "needsParticipant" | "needsSupported" | "immediate" | "useSelectedFilter" => {
                    value == false
                }
                "conflictTypes" | "ops" => value.as_array().is_some_and(Vec::is_empty),
                _ => false,
            })
        })
        && FactionConflictOperations::parse(&rule["conflict"]["onWin"])
            .is_some_and(|operations| operations.has_faction_aftermath_conversion())
}

fn copy_resolution_entries(scored: &mut Value, live: &Value) -> Option<()> {
    scored["commitments"] = live["commitments"].clone();
    if let Some(entries) = live.get("fleetSupportEntries") {
        scored["fleetSupportEntries"] = entries.clone();
    } else {
        scored.as_object_mut()?.shift_remove("fleetSupportEntries");
    }
    Some(())
}

fn faction_aftermath_origin(scored: &Value, live: &Value) -> Option<Value> {
    let mut origin = scored.clone();
    copy_resolution_entries(&mut origin, live)?;
    for entry in origin["commitments"].as_array_mut()? {
        entry["usedOwnPsi"] = (entry["sourceAbility"] == "psi").into();
    }
    origin["status"] = "initiated".into();
    let fields = origin.as_object_mut()?;
    for key in [
        "unrestOutcomeApplied",
        "resolvedTurn",
        "hyachChecked",
        "timingEnhancementOffersCaptured",
        "contingencyResponsesDone",
    ] {
        fields.shift_remove(key);
    }
    Some(origin)
}

pub(crate) fn supports_attached_host_blanking(effect: &Value) -> bool {
    effect.as_object().is_some_and(|fields| {
        fields.len() == 1 && fields.get("blankHostWhileAttached") == Some(&Value::Bool(true))
    })
}

pub(crate) fn minimum_archived_strength_contributions(
    delta: i64,
    alternatives: &[(i64, Vec<i64>)],
    doubles: &[i64],
    remaining_doubles: usize,
) -> Option<usize> {
    let target = alternatives
        .iter()
        .try_fold(delta, |total, (original, _)| total.checked_add(*original))?;
    let mut reachable = HashMap::from([(0i64, 0usize)]);
    for (_, participant) in alternatives {
        let mut next = HashMap::new();
        for (prior, used) in reachable {
            for strength in participant {
                let total = prior.checked_add(*strength)?;
                if total <= target {
                    next.entry(total)
                        .and_modify(|count: &mut usize| *count = (*count).min(used))
                        .or_insert(used);
                }
                if used < remaining_doubles {
                    let total = total.checked_add(*strength)?;
                    if total <= target {
                        next.entry(total)
                            .and_modify(|count: &mut usize| *count = (*count).min(used + 1))
                            .or_insert(used + 1);
                    }
                }
            }
        }
        reachable = next;
    }
    reachable
        .into_iter()
        .filter_map(|(chosen, used)| {
            let residual = target.checked_sub(chosen)?;
            let extra = minimum_doubled_contributions(residual, doubles, remaining_doubles - used)?;
            used.checked_add(extra)
        })
        .min()
}

fn printed_automatic_opposition(conflict: &Value) -> Option<i64> {
    conflict.get("automaticOpposition").map_or(Some(0), Value::as_i64)
}

pub(crate) fn has_automatic_babylon_opposition(conflict: &Value) -> bool {
    conflict["type"] == "military"
        && conflict["declarationBlankedAtReveal"] != true
        && conflict["behaviorId"]
            .as_str()
            .and_then(|id| builtin_rules().ok()?.resolve_behavior(id))
            .is_some_and(|behavior| behavior["conflict"]["cosmicOutcome"] == "attack-babylon")
}

fn score_basic_conflict(
    state: &ResidentMatch,
    conflict: &mut Value,
    turn: u64,
    participants: &[BasicParticipant<'_>],
    fleets: &[BasicMilitaryJoin<'_>],
    settled: Option<&Value>,
    preview_babylon_opposition: Option<i64>,
) -> Option<()> {
    let danger = state.dangerous_game_bonus(conflict, None)?;
    let historical_doubles = if settled.is_some() && turn < state.snapshot["turn"].as_u64()? {
        state.resolution_double_count(turn)?
    } else {
        0
    };
    // TypeScript retains totals but clears individual commitments at resolution.
    let mut archived_abilities: HashMap<(bool, &str), Vec<(i64, Vec<i64>)>> = HashMap::new();
    let mut possible_doubles: HashMap<(bool, &str), Vec<i64>> = HashMap::new();
    let mut supports = Map::new();
    let mut opposes = Map::new();
    let mut marks = Vec::new();
    let mut supporters = 0;
    for entry in participants
        .iter()
        .filter(|entry| entry.belongs_to(conflict))
    {
        if entry.role() == "attack" {
            if entry.seat() != conflict["initiatorSeat"] {
                opposes
                    .entry(entry.seat().to_owned())
                    .or_insert_with(|| 0.into());
            }
            continue;
        }
        let supporting = entry.role() == "support";
        let totals = if supporting {
            supporters += 1;
            &mut supports
        } else {
            &mut opposes
        };
        let prior = totals
            .get(entry.seat())
            .and_then(Value::as_i64)
            .unwrap_or(0);
        let bonus = if danger > 0
            && entry.role() == "oppose"
            && !state.attack_damage_at_turn(entry.source(), turn)?.0
        {
            danger
        } else {
            0
        };
        let mut strength = entry.strength;
        if settled.is_some() && !entry.archived_strengths.is_empty() {
            let mut candidates = entry.archived_strengths.clone();
            if state.snapshot["turn"] == turn && entry.resolution_doubled(state) {
                for chosen in &mut candidates {
                    *chosen = chosen.checked_mul(2)?;
                }
            }
            archived_abilities
                .entry((supporting, entry.seat()))
                .or_default()
                .push((strength, candidates));
        } else if historical_doubles > 0 && strength > 0 {
            possible_doubles
                .entry((supporting, entry.seat()))
                .or_default()
                .push(strength);
        } else if state.snapshot["turn"] == turn && entry.resolution_doubled(state) {
            strength = strength.checked_mul(2)?;
        }
        totals.insert(
            entry.seat().to_owned(),
            prior.checked_add(strength)?.checked_add(bonus)?.into(),
        );
        marks.push(entry.resolution_marks());
    }
    let mut opposition_bonus = 0;
    for fleet in fleets.iter().filter(|fleet| fleet.belongs_to(conflict)) {
        opposition_bonus += fleet.opposition_bonus;
        if fleet.role == "attack" {
            if fleet.seat() != conflict["initiatorSeat"] {
                opposes
                    .entry(fleet.seat().to_owned())
                    .or_insert_with(|| 0.into());
            }
            continue;
        }
        let totals = if fleet.role == "support" {
            supporters += fleet.supporter_count();
            &mut supports
        } else {
            &mut opposes
        };
        let prior = totals
            .get(fleet.seat())
            .and_then(Value::as_i64)
            .unwrap_or(0);
        let bonus = if danger > 0
            && fleet.role() == "oppose"
            && !state.attack_damage_at_turn(fleet.source(), turn)?.0
        {
            danger
        } else {
            0
        };
        totals.insert(
            fleet.seat().to_owned(),
            prior
                .checked_add(fleet.strength)?
                .checked_add(bonus)?
                .into(),
        );
    }
    if historical_doubles > 0 || !archived_abilities.is_empty() {
        // TypeScript clears the per-card flag at turn end and records no target receipt.
        // Validate the saved seat totals using the contributions that could have doubled.
        let saved = settled?;
        let mut remaining = historical_doubles;
        for (supporting, key, totals) in [
            (true, "resolvedSupportBySeat", &mut supports),
            (false, "resolvedOppositionBySeat", &mut opposes),
        ] {
            for (seat, total) in totals {
                let recorded = saved[key][seat.as_str()].as_i64()?;
                let delta = recorded.checked_sub(total.as_i64()?)?;
                let strengths = possible_doubles
                    .get(&(supporting, seat.as_str()))
                    .map_or(&[][..], Vec::as_slice);
                let used = if let Some(alternatives) =
                    archived_abilities.get(&(supporting, seat.as_str()))
                {
                    minimum_archived_strength_contributions(
                        delta,
                        alternatives,
                        strengths,
                        remaining,
                    )?
                } else {
                    minimum_doubled_contributions(delta, strengths, remaining)?
                };
                remaining -= used;
                *total = recorded.into();
            }
        }
    }
    let total = |sides: &Map<String, Value>| sides.values().filter_map(Value::as_i64).sum::<i64>();
    let support = total(&supports);
    // The printed bonus changes the conflict outcome, while each seat's
    // opposition record tracks only its supplied participation strength.
    let opposition = total(&opposes)
        .checked_add(opposition_bonus)?
        .checked_add(printed_automatic_opposition(conflict)?)?
        .checked_add(
        match preview_babylon_opposition {
            Some(opposition) => opposition,
            None => state.automatic_babylon_opposition(conflict, settled)?,
        },
    )?;
    let contested = !opposes.is_empty();
    let won = (conflict["origin"] == "war" && !contested) || support > opposition;
    conflict["preScoreContingenciesDone"] = true.into();
    conflict["supportingParticipantCount"] = supporters.into();
    conflict["resolvedSupportBySeat"] = supports.into();
    conflict["resolvedOppositionBySeat"] = opposes.into();
    conflict["markedParticipantsAtResolution"] = json!(marks);
    conflict["support"] = support.into();
    conflict["opposition"] = opposition.into();
    conflict["won"] = won.into();
    conflict["rewardThresholdMet"] = (won
        && conflict["rewardMargin"]
            .as_i64()
            .is_none_or(|margin| support - opposition >= margin))
    .into();
    conflict["contested"] = contested.into();
    if won
        && conflict["origin"] == "war"
        && let Some(location) = conflict["targetLocationId"].as_str()
    {
        conflict["locationsCapturedIds"] = json!([location]);
    }
    conflict["outcomeObligationsTurn"] = turn.into();
    conflict["vitalInterestsApplied"] = true.into();
    conflict["unrestOutcomeApplied"] = true.into();
    conflict["status"] = "resolved".into();
    conflict["resolvedTurn"] = turn.into();
    conflict["hyachChecked"] = true.into();
    conflict["timingEnhancementOffersCaptured"] = true.into();
    conflict["contingencyResponsesDone"] = true.into();
    if conflict["fleetSupportEntries"].is_null() {
        conflict["fleetSupportEntries"] = json!([]);
    }
    conflict["commitments"] = json!([]);
    Some(())
}

fn minimum_doubled_contributions(delta: i64, strengths: &[i64], limit: usize) -> Option<usize> {
    if delta <= 0 {
        return (delta == 0).then_some(0);
    }
    let mut counts = HashMap::from([(0i64, 0usize)]);
    for &strength in strengths {
        let additions: Vec<_> = counts
            .iter()
            .filter_map(|(&sum, &count)| {
                let next = sum.checked_add(strength)?;
                (next <= delta && count < limit).then_some((next, count + 1))
            })
            .collect();
        for (sum, count) in additions {
            let previous = counts.entry(sum).or_insert(count);
            *previous = (*previous).min(count);
        }
    }
    counts.get(&delta).copied()
}

pub(crate) fn discard_basic_conflict(card: &mut Value) {
    discard_basic_support(card, 2);
}

pub(crate) fn discard_basic_support(card: &mut Value, generation: u64) {
    card["zone"] = "discard".into();
    card["faceDown"] = false.into();
    card["entryGeneration"] = generation.into();
    card["discardedFromPlay"] = true.into();
    card["combatRestrictions"] = json!([]);
    card["printedDelta"] = json!({});
    card["neutralizedAtGeneration"] = Value::Null;
}

impl ResidentMatch {
    pub(crate) fn military_outcome_sequence(&self, settled: &Value) -> Option<u64> {
        let summary = if settled["won"].as_bool()? {
            "military conflict succeeds."
        } else {
            "military conflict fails."
        };
        let order = |row: &Value| {
            Some((
                row["resolvedTurn"].as_u64()?,
                row["resolveFirst"] != true,
                row["declarationOrder"].as_u64()?,
            ))
        };
        let target_order = order(settled)?;
        let mut earlier = 0;
        for row in self.snapshot["conflicts"].as_array()? {
            if row["status"] == "resolved"
                && row["type"] == "military"
                && row["won"] == settled["won"]
                && order(row)? < target_order
            {
                earlier += 1;
            }
        }
        self.snapshot["events"]
            .as_array()?
            .iter()
            .filter(|event| event["type"] == "public" && event["summary"] == summary)
            .nth(earlier)?["sequence"]
            .as_u64()
    }

    pub(crate) fn automatic_babylon_opposition(
        &self,
        conflict: &Value,
        settled: Option<&Value>,
    ) -> Option<i64> {
        if !has_automatic_babylon_opposition(conflict) {
            return Some(0);
        }
        if let Some(settled) = settled {
            self.babylon_influence_before_conflict(
                settled,
                self.military_outcome_sequence(settled)?,
            )
        } else {
            self.basic_effective_babylon_influence(&self.snapshot)
        }
    }

    pub(crate) fn live_automatic_opposition(&self, conflict: &Value) -> Option<i64> {
        printed_automatic_opposition(conflict)?
            .checked_add(self.automatic_babylon_opposition(conflict, None)?)
    }
    fn conflict_play_restrictions(
        &self,
        conflict: &Value,
    ) -> Option<Vec<(ConflictPlayRestriction, u64)>> {
        let mut restrictions = Vec::new();
        if conflict["won"] != true || conflict["declarationBlankedAtReveal"] == true {
            return Some(restrictions);
        }
        let Some(source) = conflict["cardInstanceId"].as_str() else {
            return Some(restrictions);
        };
        let (_, behavior) = self.basic_conflict_card_behavior(source)?;
        let rule = &behavior["conflict"];
        if rule["skipActionRoundIfWon"] == true {
            restrictions.push((ConflictPlayRestriction::SkipActionRound, 1));
        }
        let margin = conflict["support"]
            .as_i64()?
            .checked_sub(conflict["opposition"].as_i64()?)?;
        for (field, rule_kind) in [
            ("forbidEventsIfWonBy", ConflictPlayRestriction::Events),
            (
                "forbidCharacterSponsorIfWonBy",
                ConflictPlayRestriction::CharacterSponsorship,
            ),
        ] {
            if rule[field]
                .as_i64()
                .is_some_and(|minimum| margin >= minimum)
            {
                restrictions.push((rule_kind, 1));
            }
        }
        if let Some(divisor) = rule.get("cannotAttackTurnsPerMargin") {
            let divisor = divisor.as_u64().filter(|divisor| *divisor > 0)?;
            let turns = u64::try_from(margin.max(0)).ok()? / divisor;
            if turns > 0 {
                restrictions.push((ConflictPlayRestriction::Attacks, turns));
            }
        }
        if rule["forbidOthersInitiateIfWon"] == true {
            restrictions.push((ConflictPlayRestriction::Declarations, 1));
        }
        Some(restrictions)
    }

    pub(crate) fn validates_conflict_play_restrictions(&self, turn: u64) -> Option<()> {
        let mut latest = HashMap::new();
        for (index, conflict) in self.snapshot["conflicts"].as_array()?.iter().enumerate() {
            if conflict["status"] != "resolved" {
                continue;
            }
            let restrictions = self.conflict_play_restrictions(conflict)?;
            if restrictions.is_empty() {
                continue;
            }
            let played = conflict["resolvedTurn"].as_u64()?;
            let order = (played, conflict["resolveFirst"] != true, index);
            for (restriction, turns) in restrictions {
                let until = played
                    .checked_add(turns)
                    .filter(|until| *until <= MAX_SAFE_INTEGER)?;
                let actor = conflict["initiatorSeat"].as_str()?;
                let slot = latest
                    .entry(restriction.field())
                    .or_insert((order, until, actor));
                if order > slot.0 {
                    *slot = (order, until, actor);
                }
            }
        }
        ConflictPlayRestriction::ALL
            .into_iter()
            .all(|restriction| {
                let field = restriction.field();
                let expected = latest.get(field).filter(|(_, until, _)| {
                    *until > turn
                        || (*until == turn
                            && (!matches!(restriction, ConflictPlayRestriction::SkipActionRound)
                                || matches!(
                                    self.snapshot["phase"].as_str(),
                                    Some("ready" | "conflict")
                                )))
                });
                self.snapshot[field] == json!(expected.map(|(_, until, _)| *until))
                    && (!matches!(restriction, ConflictPlayRestriction::Declarations)
                        || self.snapshot["onlyInitiatorMayDeclareSeat"]
                            == json!(expected.map(|(_, _, actor)| *actor)))
            })
            .then_some(())
    }

    pub(crate) fn attacks_banned_this_turn(&self) -> bool {
        self.conflict_play_restriction_active(ConflictPlayRestriction::Attacks)
    }

    pub(crate) fn action_round_skip_due(&self) -> bool {
        let until = &self.snapshot[ConflictPlayRestriction::SkipActionRound.field()];
        until.is_u64() && *until == self.snapshot["turn"]
    }

    pub(crate) fn action_round_was_skipped(&self, turn: u64) -> Option<bool> {
        for conflict in self.snapshot["conflicts"].as_array()? {
            if conflict["status"] == "resolved"
                && conflict["resolvedTurn"].as_u64() == turn.checked_sub(1)
                && self
                    .conflict_play_restrictions(conflict)?
                    .iter()
                    .any(|(restriction, _)| {
                        matches!(restriction, ConflictPlayRestriction::SkipActionRound)
                    })
            {
                return Some(true);
            }
        }
        Some(false)
    }

    pub(crate) fn may_declare_during_conflict_restriction(&self, actor: &str) -> bool {
        !self.conflict_play_restriction_active(ConflictPlayRestriction::Declarations)
            || self.snapshot["onlyInitiatorMayDeclareSeat"] == actor
    }

    pub(crate) fn conflict_play_restriction_active(
        &self,
        restriction: ConflictPlayRestriction,
    ) -> bool {
        self.snapshot[restriction.field()]
            .as_u64()
            .zip(self.snapshot["turn"].as_u64())
            .is_some_and(|(until, turn)| turn <= until)
    }

    pub(crate) fn expire_conflict_play_restrictions(&mut self, turn: u64) {
        for restriction in ConflictPlayRestriction::ALL {
            let field = restriction.field();
            if self.snapshot[field].as_u64().is_some_and(|end| end < turn) {
                self.snapshot[field] = Value::Null;
                if matches!(restriction, ConflictPlayRestriction::Declarations) {
                    self.snapshot["onlyInitiatorMayDeclareSeat"] = Value::Null;
                }
            }
        }
    }

    /// Verify the exact targetless conflict lifecycle before accepting a
    /// retained checkpoint, including its physical entries and participation.
    pub(crate) fn archived_basic_cancellations(&self) -> Option<Vec<(u64, &str)>> {
        let turn = self.snapshot["turn"].as_u64()?;
        let plays = self.basic_cancel_plays()?;
        let conflicts = self.snapshot["conflicts"].as_array()?;
        let mut archived = Vec::new();
        for mark in self.snapshot["observedMarkedPlays"]
            .as_array()?
            .iter()
            .filter_map(|mark| mark.as_str()?.strip_prefix("conflict:"))
        {
            if conflicts.iter().any(|conflict| conflict["id"] == mark) {
                continue;
            }
            let serial = mark.strip_prefix("conflict-")?.parse::<u64>().ok()?;
            archived.push((serial, mark));
        }
        archived.sort_unstable();
        let mut missing: Vec<_> = plays
            .iter()
            .copied()
            .filter(|(played, _)| *played < turn)
            .collect();
        for conflict in conflicts
            .iter()
            .filter(|conflict| conflict["status"] == "canceled")
        {
            let declared = conflict["declaredTurn"].as_u64()?;
            if declared < turn {
                let serial = conflict["id"]
                    .as_str()?
                    .strip_prefix("conflict-")?
                    .parse::<u64>()
                    .ok()?;
                let index = missing
                    .iter()
                    .position(|(played, event)| *played == declared && *event > serial)?;
                missing.remove(index);
            }
        }
        if missing.len() != archived.len() || archived.windows(2).any(|pair| pair[0].0 == pair[1].0)
        {
            return None;
        }
        missing.sort_unstable();
        archived
            .into_iter()
            .zip(missing)
            .map(|((serial, id), (played, cancel))| {
                (serial > 0 && serial < cancel).then_some((played, id))
            })
            .collect()
    }

    pub(crate) fn basic_conflict_marks(&self, history: &[Value]) -> Option<Vec<Value>> {
        let turn = self.snapshot["turn"].as_u64()?;
        let serial = self.snapshot["nextSerial"].as_u64()?;
        let mut discard_conflicts = HashSet::new();
        for receipt in self.snapshot["operations"]
            .as_array()?
            .iter()
            .filter(|receipt| crate::resident_event::is_conflict_discard_receipt(receipt))
        {
            let id = receipt["conflictId"].as_str()?;
            if discard_conflicts.insert(id) {
                let conflict = history.iter().find(|row| row["id"] == id)?;
                self.fusion_loss_timing(conflict)??;
            }
        }
        let cancellations = self.basic_cancel_plays()?;
        let mut current_cancellations = cancellations
            .iter()
            .filter(|(played, _)| *played == turn)
            .count();
        let participants = self.basic_participation()?;
        let fleets = self.validated_military_joins(history)?;
        let combat = self.basic_combat_history()?;
        if participants
            .iter()
            .any(|entry| !history.iter().any(|conflict| entry.belongs_to(conflict)))
        {
            return None;
        }
        let phase = &self.snapshot["phase"];
        let order = self.snapshot["initiative"].as_array()?;
        let queue = self.snapshot["resolutionQueue"].as_array()?;
        let aftermaths = self.snapshot["aftermathMarks"].as_array()?;
        let open_reward = phase == "resolution" && self.snapshot["substep"] == "order";
        let open_aftermath =
            phase == "resolution" && (self.snapshot["substep"] == "aftermath" || open_reward);
        let queue_turn = if phase == "draw" || open_aftermath {
            turn
        } else {
            turn - 1
        };
        let mut queued: Vec<_> = history
            .iter()
            .filter(|record| {
                record["resolvedTurn"] == queue_turn
                    || (open_aftermath
                        && record["declaredTurn"] == turn
                        && record["status"] == "initiated")
            })
            .collect();
        queued.sort_by_key(|conflict| conflict["resolveFirst"] != true);
        let expected_queue: Vec<_> = queued.iter().map(|record| record["id"].clone()).collect();
        let complete_marks =
            aftermaths.len() == order.len() && order.iter().all(|seat| aftermaths.contains(seat));
        if queue != &expected_queue
            || (phase == "draw" && !queue.is_empty() && !complete_marks)
            || (!aftermaths.is_empty() && !open_aftermath && !complete_marks)
            || (open_aftermath
                && (!queue.contains(&self.snapshot["resolvingConflictId"])
                    || (!open_reward && aftermaths.len() >= order.len())
                    || (open_reward && !aftermaths.is_empty() && !complete_marks)
                    || !aftermaths.iter().all(|seat| order.contains(seat))
                    || aftermaths.iter().collect::<HashSet<_>>().len() != aftermaths.len()))
        {
            return None;
        }
        let mut won: Vec<_> = history
            .iter()
            .filter(|record| record["status"] == "resolved" && record["won"] == true)
            .map(|record| Some((record["resolvedTurn"].as_u64()?, record)))
            .collect::<Option<_>>()?;
        won.sort_by_key(|(turn, record)| (*turn, record["resolveFirst"] != true));
        let expected_victories: Vec<_> = won
            .into_iter()
            .map(|(turn, record)| victory_record(record, turn))
            .collect();
        if self.snapshot["conflictVictories"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
            != expected_victories
        {
            return None;
        }
        let mut marks = Vec::new();
        let mut latest_id = 0;
        let archived = self.archived_basic_cancellations()?;
        let civil_war = if history.iter().any(|conflict| conflict["origin"] == "war") {
            self.basic_war_politics()?
        } else {
            Default::default()
        };
        for (index, conflict) in history.iter().enumerate() {
            let id = conflict["id"].as_str()?;
            let number = id.strip_prefix("conflict-")?.parse::<u64>().ok()?;
            let declared = conflict["declaredTurn"].as_u64()?;
            // Ready drops canceled rows, but the surviving declarations retain
            // their original positions among conflicts declared that turn.
            let index = index
                + archived
                    .iter()
                    .filter(|(archived_turn, archived_id)| {
                        *archived_turn == declared
                            && archived_id
                                .strip_prefix("conflict-")
                                .and_then(|id| id.parse::<u64>().ok())
                                .is_some_and(|archived_number| archived_number < number)
                    })
                    .count();
            let actor = conflict["initiatorSeat"].as_str()?;
            if conflict["origin"] == "war" {
                let opponent = conflict["warDefenderSeat"].as_str()?;
                let settled = conflict["status"] == "resolved";
                let foreign = civil_war.foreign_war_at_declaration(actor, opponent, declared);
                let factions = self.snapshot["factions"].as_array()?;
                let race = &factions.iter().find(|seat| seat["seatId"] == actor)?["race"];
                let opponent_race =
                    &factions.iter().find(|seat| seat["seatId"] == opponent)?["race"];
                let civil = race == opponent_race
                    && civil_war
                        .civil_races_through(declared.saturating_sub(1))
                        .contains(race);
                if !(1..=turn).contains(&declared)
                    || (settled && declared == turn && phase != "draw" && !open_aftermath)
                    || (!settled && (declared != turn || (phase != "action" && !open_aftermath)))
                    || number <= latest_id
                    || number >= serial
                    || !(foreign || civil)
                    || actor == opponent
                {
                    return None;
                }
                let location = conflict["targetLocationId"].as_str();
                if let Some(location) = location {
                    let card = &self.snapshot["instances"][location];
                    if card["sponsoredAtTurn"].as_u64()? >= declared
                        || self.basic_location_control(location, card, declared)?.0 != opponent
                    {
                        return None;
                    }
                }
                let mut expected =
                    Self::basic_war_conflict(actor, opponent, location, number, index, declared);
                reveal_basic_conflict(&mut expected, declared, None, foreign);
                self.replay_alternate_participation(conflict, &mut expected)?;
                replay_basic_joins(&mut expected, &participants, &fleets)?;
                combat.tag_conflict(&mut expected, self)?;
                if settled {
                    score_basic_conflict(
                        self,
                        &mut expected,
                        declared,
                        &participants,
                        &fleets,
                        Some(conflict),
                        None,
                    )?;
                }
                crate::resident_world::copy_world_observation(conflict, &mut expected)?;
                if *conflict != expected {
                    return None;
                }
                latest_id = number;
                continue;
            }
            let source = conflict["cardInstanceId"].as_str()?;
            let card = &self.snapshot["instances"][source];
            let settled = conflict["status"] == "resolved";
            let canceled = conflict["status"] == "canceled";
            let open = open_aftermath && conflict["id"] == self.snapshot["resolvingConflictId"];
            let cleaned = canceled && (phase == "draw" || open_aftermath);
            let converted = settled && self.persistent_basic_conflict(source);
            let reused = self.snapshot["conflicts"]
                .as_array()?
                .iter()
                .skip(index + 1)
                .find(|later| later["cardInstanceId"] == source);
            let automatic_return = settled && self.automatically_returns_conflict(conflict);
            let returnable = automatic_return || (settled && self.offers_conflict_return(conflict));
            if let Some(later) = reused
                && (!returnable || later["declaredTurn"].as_u64()? <= declared)
            {
                return None;
            }
            let returned = returnable
                && (card["zone"] == "hand"
                    || (card["zone"] == "discard" && card["discardedFromPlay"] == false));
            let discarded =
                reused.is_none() && ((settled && !open) || cleaned) && !converted && !returned;
            if canceled {
                current_cancellations = current_cancellations.checked_sub(1)?;
                if !cancellations
                    .iter()
                    .any(|(played, cancel)| *played == declared && *cancel > number)
                {
                    return None;
                }
            }
            if !(1..=turn).contains(&declared)
                || number <= latest_id
                || number >= serial
                || !matches!(
                    conflict["type"].as_str(),
                    Some("diplomacy" | "intrigue" | "military" | "psi" | "leadership" | "untyped")
                )
                || card["ownerSeat"] != actor
                || card["controllerSeat"] != actor
                || !self.snapshot["factions"]
                    .as_array()?
                    .iter()
                    .any(|seat| seat["seatId"] == actor)
                || (reused.is_none() && card["faceDown"] != false)
                || (reused.is_none()
                    && (card["zone"]
                        != if discarded {
                            "discard"
                        } else if returned && card["discardedFromPlay"] == false {
                            "discard"
                        } else if returned {
                            "hand"
                        } else {
                            "support"
                        }
                        || card["entryGeneration"] != if discarded { 2 } else { 1 }))
                || (automatic_return && reused.is_none() && !returned)
                || (settled && declared == turn && phase != "draw" && !open_aftermath)
                || (!settled
                    && (declared != turn || (!cleaned && phase != "action" && !open_aftermath)))
            {
                return None;
            }
            if discarded
                && !self.snapshot["discardOrder"][actor]
                    .as_array()?
                    .iter()
                    .any(|entry| entry == source)
            {
                return None;
            }
            let (_, behavior) = self.basic_conflict_card_behavior(source)?;
            let target = if crate::resident_declaration::printed_military_needs_target(
                &behavior["conflict"],
            ) {
                Some((
                    conflict["warDefenderSeat"].as_str()?,
                    conflict["targetLocationId"].as_str(),
                ))
            } else {
                None
            };
            let mut expected = if conflict["initiatedPhase"] == "action" {
                self.basic_sheridan_conflict(actor, source, number, index, declared, target)?
            } else {
                let mut expected = self.basic_card_conflict(
                    actor,
                    source,
                    number,
                    index,
                    (declared, false),
                    target,
                )?;
                self.copy_printed_conflict_target(conflict, &mut expected)?;
                reveal_basic_conflict(&mut expected, declared, Some(1.into()), false);
                expected
            };
            if let Some(ambassadors) = self.replay_arrogant_ambassadors(conflict)? {
                let fields = expected.as_object_mut()?;
                let index = fields.keys().position(|key| key == "seasonsSources")?;
                fields.shift_insert(index, "cosmicAmbassadors".into(), ambassadors);
            }
            self.replay_alternate_participation(conflict, &mut expected)?;
            replay_basic_joins(&mut expected, &participants, &fleets)?;
            combat.tag_conflict(&mut expected, self)?;
            if settled {
                let reward = self.printed_conflict_reward(conflict)?;
                if let Some(casualties) = self.archived_fusion_loss(conflict)? {
                    casualties.validate_discards(self, conflict)?;
                    casualties.record_conflict(self, &mut expected)?;
                } else if discard_conflicts.contains(id) {
                    return None;
                }
                if self.rewards_conflict_conversion(conflict, &reward)? && !converted {
                    return None;
                }
                if converted
                    && card["convertedCardType"] == "aftermath"
                    && card["aftermathOrigin"]["conflict"]
                        != faction_aftermath_origin(conflict, &expected)?
                {
                    return None;
                }
                if open {
                    self.score_open_basic_aftermath(
                        &mut expected,
                        declared,
                        &participants,
                        &fleets,
                        conflict,
                    )?;
                    if open_reward {
                        match reward {
                            PrintedConflictReward::Council(_)
                            | PrintedConflictReward::DeckRebuild => {}
                            PrintedConflictReward::None
                            | PrintedConflictReward::Influence { .. }
                            | PrintedConflictReward::InfluenceLoss { .. }
                            | PrintedConflictReward::FactionOperations(_)
                                if self.offers_conflict_return(conflict) => {}
                            PrintedConflictReward::None
                            | PrintedConflictReward::Influence { .. }
                            | PrintedConflictReward::InfluenceLoss { .. }
                            | PrintedConflictReward::AttachToTarget { .. }
                            | PrintedConflictReward::TensionOperations(_)
                            | PrintedConflictReward::FactionOperations(_) => return None,
                        }
                        Self::remove_resolution_reward_flags(&mut expected)?;
                    }
                } else {
                    score_basic_conflict(
                        self,
                        &mut expected,
                        declared,
                        &participants,
                        &fleets,
                        Some(conflict),
                        None,
                    )?;
                }
                // Babylon 4 enters the aftermath window directly after the last offer.
                if matches!(reward, PrintedConflictReward::DeckRebuild)
                    || self.offers_conflict_return(conflict)
                {
                    Self::remove_resolution_reward_flags(&mut expected)?;
                }
            } else if canceled {
                expected["status"] = "canceled".into();
                if cleaned {
                    self.clean_canceled_conflict(&mut expected)?;
                }
            }
            if open {
                let mut immediate = self
                    .conflict_reversal_history()?
                    .into_iter()
                    .filter(|play| play.conflict_id == id)
                    .map(|play| (play.serial, play.definition_id))
                    .collect::<Vec<_>>();
                for (play, _) in self.unrest_aftermath_history()? {
                    if play["conflictId"] == id && self.unrest_aftermath_is_immediate(play)? {
                        let serial = play["id"]
                            .as_str()?
                            .strip_prefix("aftermath-play-")?
                            .parse()
                            .ok()?;
                        immediate.push((serial, play["definitionId"].as_str()?));
                    }
                }
                immediate.sort_unstable_by_key(|(serial, _)| *serial);
                expected["immediateAftermaths"] = json!(
                    immediate
                        .into_iter()
                        .map(|(_, definition)| format!("{definition}:{id}"))
                        .collect::<Vec<_>>()
                );
            }
            if expected["status"] != "declared" {
                crate::resident_world::copy_world_observation(conflict, &mut expected)?;
            }
            if *conflict != expected {
                return None;
            }
            latest_id = number;
            for prefix in ["conflict:", "granted:conflict:", "reacted:conflict:"] {
                marks.push(format!("{prefix}{id}").into());
            }
        }
        if current_cancellations != 0 {
            return None;
        }
        for (_, id) in archived {
            for prefix in ["conflict:", "granted:conflict:", "reacted:conflict:"] {
                marks.push(format!("{prefix}{id}").into());
            }
        }
        Some(marks)
    }

    pub(crate) fn remove_resolution_reward_flags(conflict: &mut Value) -> Option<()> {
        let fields = conflict.as_object_mut()?;
        for key in [
            "hyachChecked",
            "timingEnhancementOffersCaptured",
            "contingencyResponsesDone",
        ] {
            fields.shift_remove(key);
        }
        Some(())
    }

    pub(crate) fn finish_basic_resolution_reward(
        &mut self,
        actor: &str,
        conflict_id: &str,
        sequence: u64,
        serial: u64,
    ) -> Result<bool, KernelError> {
        let conflict = self.snapshot["conflicts"]
            .as_array_mut()
            .ok_or(KernelError::InvalidSnapshot("resolution reward conflict"))?
            .iter_mut()
            .find(|conflict| conflict["id"] == conflict_id)
            .ok_or(KernelError::InvalidSnapshot("resolution reward conflict"))?;
        for key in [
            "hyachChecked",
            "timingEnhancementOffersCaptured",
            "contingencyResponsesDone",
        ] {
            conflict[key] = true.into();
        }
        self.begin_basic_aftermath(actor, conflict_id, sequence, serial)
    }

    fn conflict_attachment_subtype(&self, conflict: &Value) -> Option<(String, bool)> {
        let source = conflict["cardInstanceId"].as_str()?;
        let target = conflict["targetCardId"].as_str()?;
        if source == target {
            return None;
        }
        let instances = self.snapshot["instances"].as_object()?;
        let host = instances.get(target)?;
        let definition = self
            .event_catalog
            .as_ref()?
            .get(host["definitionId"].as_str()?)?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let reference = &definition["behaviorRefsByRuleset"][ruleset];
        let prohibited = if reference.is_null() {
            false
        } else {
            let rule = crate::deck_validation::builtin_rules()
                .ok()?
                .resolve_behavior(reference.as_str()?)?;
            (host["faceDown"] == false
                && host["suppressed"] == false
                && (rule["fleet"]["cannotBeEnhanced"] == true
                    || rule["character"]["cannotBeEnhanced"] == true))
                .then_some(true)?
        };
        if !matches!(
            host["zone"].as_str(),
            Some("innerCircle" | "support" | "agenda")
        ) || host["entryGeneration"] != conflict["targetCardGeneration"]
            || !host["convertedCardType"].is_null()
        {
            return None;
        }
        let kind = definition["primaryType"].as_str()?;
        let mut letters = kind.chars();
        let subtype = format!("{}{}", letters.next()?.to_uppercase(), letters.as_str());
        Some((subtype, !prohibited))
    }

    pub(crate) fn persistent_basic_conflict(&self, source: &str) -> bool {
        self.basic_conflict_attachment(source).is_some()
            || self.basic_conflict_conversion(source).is_some()
    }

    pub(crate) fn medical_database_resistance(
        &self,
        controller: &str,
        turn: u64,
        serial: u64,
    ) -> Option<u64> {
        let mut databases = 0;
        for conflict in self.snapshot["conflicts"].as_array().into_iter().flatten() {
            if conflict["status"] != "resolved"
                || conflict["won"] != true
                || conflict["resolvedTurn"].as_u64().is_none_or(|resolved| resolved >= turn)
            {
                continue;
            }
            let Some(id) = conflict["cardInstanceId"].as_str() else {
                continue;
            };
            let card = self.snapshot["instances"].get(id)?;
            if card["zone"] != "support"
                || card["convertedCardType"] != "enhancement"
                || card["uncontrolledGlobal"] != true
                || crate::resident_event::text_blanked(card)
                || card["textBlank"] == true
            {
                continue;
            }
            let Some((_, behavior)) = self.basic_conflict_card_behavior(id) else {
                continue;
            };
            if behavior["enhancement"]["cosmicPolicy"] == "database" {
                self.basic_conflict_conversion(id)?;
                databases += 1;
            }
        }
        if databases == 0 {
            return Some(0);
        }
        let members = self.basic_isa_members_at_declaration(turn, Some(serial))?;
        if !members.iter().any(|seat| seat == controller) {
            return Some(0);
        }
        let active = self.snapshot["factions"]
            .as_array()?
            .iter()
            .filter(|seat| seat["eliminated"] != true && seat["forfeitCause"].is_null()
                && members.contains(&seat["seatId"]))
            .count();
        u64::try_from(active / 2).ok()?.checked_mul(databases)
    }

    pub(crate) fn basic_conflict_conversion(
        &self,
        source: &str,
    ) -> Option<(&Value, i64, ConflictConversion)> {
        let card = self.snapshot["instances"].get(source)?;
        let (_, behavior) = self.basic_conflict_card_behavior(source)?;
        let kind =
            ConflictConversion::parse(&card["convertedCardType"], &card["convertedSubtypes"])?;
        let supported = match kind {
            ConflictConversion::FactionEnhancement => supports_faction_enhancement_conversion(&behavior),
            ConflictConversion::GlobalEnhancement => supports_global_enhancement_conversion(&behavior),
            ConflictConversion::WonAftermath | ConflictConversion::PlainAftermath => {
                supports_inert_faction_aftermath_conversion(&behavior)
            }
        };
        if card["zone"] != "support"
            || card["faceDown"] != false
            || !supported
        {
            return None;
        }
        let conflict = self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .find(|conflict| {
                conflict["cardInstanceId"] == source
                    && conflict["status"] == "resolved"
                    && conflict["won"] == true
                    && conflict["rewardThresholdMet"] == true
                    && conflict["declarationBlankedAtReveal"] != true
            })?;
        let margin = conflict["support"]
            .as_i64()?
            .checked_sub(conflict["opposition"].as_i64()?)?;
        let minimum = FactionConflictOperations::parse(&behavior["conflict"]["onWin"])?
            .conversion_minimum(kind)?;
        let origin = &card["aftermathOrigin"];
        let valid_origin = if kind.card_type() == "enhancement" {
            origin.is_null()
        } else {
            origin.as_object().is_some_and(|fields| fields.len() == 3)
                && origin["actor"] == conflict["initiatorSeat"]
                && origin["generation"] == card["entryGeneration"]
                && origin["conflict"] == faction_aftermath_origin(conflict, &origin["conflict"])?
        };
        let valid_target = if kind.is_global() {
            card["uncontrolledGlobal"] == true && card.get("enhancedFactionSeat").is_none()
        } else {
            card["enhancedFactionSeat"] == conflict["initiatorSeat"]
        };
        (margin >= minimum
            && valid_origin
            && valid_target
            && card["controllerSeat"] == conflict["initiatorSeat"]
            && card["entryGeneration"] == 1
            && card["attachedTo"].is_null()
            && !self.duplicate_conflict_conversion(
                &self.snapshot,
                source,
                &conflict["initiatorSeat"],
                kind,
            )?
            && card["conversionMargin"] == margin)
            .then_some((conflict, margin, kind))
    }

    fn duplicate_conflict_conversion(
        &self,
        snapshot: &Value,
        source: &str,
        seat: &Value,
        kind: ConflictConversion,
    ) -> Option<bool> {
        let (definition, _) = self.basic_conflict_card_behavior(source)?;
        let catalog = self.event_catalog.as_deref()?;
        Some(snapshot["instances"].as_object()?.iter().any(|(id, card)| {
            id != source
                && matches!(
                    card["zone"].as_str(),
                    Some("support" | "innerCircle" | "agenda")
                )
                && card["convertedCardType"] == kind.card_type()
                && (kind.is_global() || card["enhancedFactionSeat"] == *seat)
                && card["definitionId"]
                    .as_str()
                    .and_then(|id| catalog.get(id))
                    .is_some_and(|other| other["identityKey"] == definition["identityKey"])
        }))
    }

    fn rewards_conflict_conversion(
        &self,
        conflict: &Value,
        reward: &PrintedConflictReward,
    ) -> Option<bool> {
        let PrintedConflictReward::FactionOperations(operations) = reward else {
            return Some(false);
        };
        if !operations.has_conflict_conversion() {
            return Some(false);
        }
        let margin = conflict["support"]
            .as_i64()?
            .checked_sub(conflict["opposition"].as_i64()?)?;
        for kind in [
            ConflictConversion::FactionEnhancement,
            ConflictConversion::GlobalEnhancement,
            ConflictConversion::WonAftermath,
            ConflictConversion::PlainAftermath,
        ] {
            if operations
                .conversion_minimum(kind)
                .is_some_and(|minimum| margin.max(0) >= minimum)
                && !self.duplicate_conflict_conversion(
                    &self.snapshot,
                    conflict["cardInstanceId"].as_str()?,
                    &conflict["initiatorSeat"],
                    kind,
                )?
            {
                return Some(true);
            }
        }
        Some(false)
    }

    pub(crate) fn stage_conflict_conversion(
        &self,
        staged: &mut Value,
        conflict_id: &str,
        source: &str,
        minimum: i64,
        kind: ConflictConversion,
    ) -> Option<Option<String>> {
        let conflict = staged["conflicts"]
            .as_array()?
            .iter()
            .find(|row| row["id"] == conflict_id)?;
        if conflict["won"] != true || conflict["cardInstanceId"] != source {
            return None;
        }
        let margin = conflict["support"]
            .as_i64()?
            .checked_sub(conflict["opposition"].as_i64()?)?
            .max(0);
        if margin < minimum {
            return Some(None);
        }
        let seat = conflict["initiatorSeat"].clone();
        if self.duplicate_conflict_conversion(staged, source, &seat, kind)? {
            let (definition, _) = self.basic_conflict_card_behavior(source)?;
            let title = definition["name"].as_str()?;
            return Some(Some(format!(
                "{title} cannot create a second copy on the same target."
            )));
        }
        let origin = if kind.card_type() == "enhancement" {
            None
        } else {
            let generation = staged["instances"][source]["entryGeneration"].as_u64()?;
            Some(
                json!({"actor":seat,"generation":generation,"conflict":faction_aftermath_origin(
                conflict, conflict,
            )?}),
            )
        };
        let card = staged["instances"].get_mut(source)?;
        card["convertedCardType"] = kind.card_type().into();
        card["convertedSubtypes"] = kind.subtypes();
        card["conversionMargin"] = margin.into();
        if kind.is_global() {
            card["uncontrolledGlobal"] = true.into();
            card.as_object_mut()?.shift_remove("enhancedFactionSeat");
        } else {
            card["enhancedFactionSeat"] = seat;
        }
        if let Some(origin) = origin {
            card["aftermathOrigin"] = origin;
        }
        Some(None)
    }

    pub(crate) fn basic_location_military_with_aura(
        &self,
        definition: &Value,
        controller: Option<&str>,
        turn: u64,
        cutoff: u64,
    ) -> Option<i64> {
        let printed = definition["printedAbilities"]["military"].as_i64()?;
        let Some(controller) = controller else {
            return Some(printed);
        };
        self.snapshot["instances"]
            .as_object()?
            .iter()
            .filter(|(_, source)| {
                source["enhancedFactionSeat"] == controller && source["neutralized"] == false
            })
            .filter_map(|(id, _)| self.basic_conflict_conversion(id))
            .filter(|(conflict, _, kind)| {
                *kind == ConflictConversion::FactionEnhancement
                    && conflict["resolvedTurn"]
                        .as_u64()
                        .is_some_and(|resolved| resolved < turn)
            })
            .try_fold(printed, |strength, _| {
                let vorlon = self.basic_vorlon_influence_before(cutoff)?;
                strength.checked_add(vorlon / 2 + vorlon % 2)
            })
    }

    pub(crate) fn basic_conflict_attachment(&self, source: &str) -> Option<(&str, String)> {
        let conflict = self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .find(|conflict| {
                conflict["cardInstanceId"] == source && conflict["status"] == "resolved"
            })?;
        if !matches!(
            self.printed_conflict_reward(conflict)?,
            PrintedConflictReward::AttachToTarget { attach: true }
        ) {
            return None;
        }
        let card = self.snapshot["instances"].get(source)?;
        let host = conflict["targetCardId"].as_str()?;
        let (subtype, _) = self.conflict_attachment_subtype(conflict)?;
        if card["zone"] != "support"
            || card["faceDown"] != false
            || card["ownerSeat"] != conflict["initiatorSeat"]
            || card["controllerSeat"] != conflict["initiatorSeat"]
            || card["entryGeneration"] != 1
            || card["attachedTo"] != host
            || card["convertedCardType"] != "enhancement"
            || card["convertedSubtypes"] != json!([subtype])
        {
            return None;
        }
        Some((host, subtype))
    }

    fn apply_conflict_attachment(&mut self, index: usize) -> Option<String> {
        let conflict = self.snapshot["conflicts"].get(index)?;
        let source = conflict["cardInstanceId"].as_str()?.to_owned();
        let target = conflict["targetCardId"].as_str()?.to_owned();
        let (subtype, true) = self.conflict_attachment_subtype(conflict)? else {
            return None;
        };
        let (definition, _) = self.basic_conflict_card_behavior(&source)?;
        let catalog = self.event_catalog.as_deref()?;
        let host = catalog.get(self.snapshot["instances"][&target]["definitionId"].as_str()?)?;
        let message = format!(
            "{} becomes an enhancement on {}.",
            definition["name"].as_str()?,
            host["name"].as_str()?
        );
        let card = &mut self.snapshot["instances"][source];
        card["attachedTo"] = target.into();
        card["convertedCardType"] = "enhancement".into();
        card["convertedSubtypes"] = json!([subtype]);
        Some(message)
    }

    fn archived_faction_conflict_results(
        &self,
    ) -> Option<Vec<(FactionConflictOperations, &Value, u64, u64)>> {
        let conflicts = self.snapshot["conflicts"].as_array()?;
        let events = self.snapshot["events"].as_array()?;
        let mut labels = HashMap::new();
        let mut results = Vec::new();
        for conflict in conflicts.iter().filter(|conflict| {
            conflict["status"] == "resolved"
                && (conflict["rewardThresholdMet"] == true || conflict["won"] == false)
        }) {
            let Some(source) = conflict["cardInstanceId"].as_str() else {
                continue;
            };
            let (definition, behavior) = self.basic_conflict_card_behavior(source)?;
            let rule = &behavior["conflict"];
            let won = conflict["won"] == true;
            if won
                && rule["winMarginOps"].is_null()
                && rule["bonusGainInfluenceIfWonBy"].is_null()
                && (printed_conflict_loss(rule).is_some() || printed_conflict_gains(rule).is_some())
            {
                continue;
            }
            let Some(plan) = selected_printed_conflict_operations(rule, conflict) else {
                continue;
            };
            if conflict["declarationBlankedAtReveal"] == true && plan.skips_when_blanked() {
                continue;
            }
            let turn = conflict["resolvedTurn"].as_u64()?;
            let title = definition["name"].as_str()?;
            let actor = self.snapshot["factions"]
                .as_array()?
                .iter()
                .find(|faction| faction["seatId"] == conflict["initiatorSeat"])?["displayName"]
                .as_str()?;
            let label = faction_conflict_result_notice(actor, title, won);
            let preceding = labels.entry(label.clone()).or_insert(0);
            let event = events.iter().find(|event| {
                event["type"] == "public"
                    && event["summary"] == label
                    && event["sequence"]
                        .as_u64()
                        .is_some_and(|seq| seq > *preceding)
            })?;
            let sequence = event["sequence"].as_u64()?;
            *preceding = sequence;
            results.push((plan, conflict, turn, sequence));
        }
        Some(results)
    }

    pub(crate) fn archived_faction_conflict_receipts(
        &self,
    ) -> Option<Vec<FactionConflictReceipt<'_>>> {
        self.collect_faction_conflict_receipts(false)
    }

    pub(crate) fn archived_faction_mark_receipts(&self) -> Option<Vec<FactionConflictReceipt<'_>>> {
        self.collect_faction_conflict_receipts(true)
    }

    fn collect_faction_conflict_receipts(
        &self,
        marks_only: bool,
    ) -> Option<Vec<FactionConflictReceipt<'_>>> {
        let mut receipts = Vec::new();
        for (plan, conflict, turn, sequence) in self.archived_faction_conflict_results()? {
            // Dynamic rewards can consult older marks while their own receipts
            // are being replayed. Replay only mark operations for that lookup.
            if marks_only {
                receipts.extend(plan.archived_mark_receipts(self, conflict, turn, sequence)?);
            } else {
                receipts.extend(plan.archived_receipts(self, conflict, turn, sequence)?);
            }
        }
        receipts.sort_by_key(|receipt| receipt.sequence);
        Some(receipts)
    }

    pub(crate) fn archived_faction_conflict_unrest(&self) -> Option<Vec<&Value>> {
        let mut changes = Vec::new();
        for (plan, conflict, turn, sequence) in self.archived_faction_conflict_results()? {
            changes.extend(plan.unrest_changes(self, conflict, turn, sequence)?);
        }
        Some(changes)
    }

    pub(crate) fn resolution_influence_operations(&self) -> Option<Vec<&Value>> {
        let operations = self.snapshot["operations"].as_array()?;
        let conflicts = self.snapshot["conflicts"].as_array()?;
        let reversals = self.conflict_reversal_history()?;
        let mut awards = Vec::new();
        for conflict in conflicts.iter().filter(|conflict| {
            conflict["status"] == "resolved"
                && conflict["won"] == true
                && conflict["rewardThresholdMet"] == true
                && conflict["declarationBlankedAtReveal"] != true
        }) {
            let Some(source) = conflict["cardInstanceId"].as_str() else {
                continue;
            };
            let (_, behavior) = self.basic_conflict_card_behavior(source)?;
            let rule = &behavior["conflict"];
            if rule.get("winMarginOps").is_some() || rule.get("bonusGainInfluenceIfWonBy").is_some()
            {
                continue;
            }
            if let Some((requested, actor)) = printed_conflict_loss(rule) {
                let recipient = if actor {
                    &conflict["initiatorSeat"]
                } else {
                    conflict
                        .get("targetFactionSeat")
                        .filter(|target| target.is_string())
                        .unwrap_or(&conflict["initiatorSeat"])
                };
                let mut matching = operations.iter().filter(|op| {
                    op["kind"] == "loseInfluence" && op["conflictId"] == conflict["id"]
                });
                if let Some(receipt) = matching.next() {
                    let serial: u64 = receipt["id"].as_str()?.strip_prefix("op-")?.parse().ok()?;
                    let amount = receipt["amount"].as_i64()?;
                    let applied = receipt["ordinaryApplied"].as_i64()?;
                    let mut expected = conflict_loss_operation(
                        conflict["id"].as_str()?,
                        serial,
                        recipient.as_str()?,
                        amount,
                        applied,
                    );
                    if reversals
                        .iter()
                        .any(|play| conflict["id"] == play.conflict_id)
                        && conflict["irreversibleEffectReason"].is_null()
                    {
                        expected["reversed"] = true.into();
                    }
                    if !(1..=requested).contains(&amount)
                        || !(0..=amount).contains(&applied)
                        || serial >= self.snapshot["nextSerial"].as_u64()?
                        || *receipt != expected
                        || matching.next().is_some()
                    {
                        return None;
                    }
                    awards.push(receipt);
                }
                continue;
            }
            let Some(gains) = printed_conflict_gains(rule) else {
                continue;
            };
            let mut matching = operations.iter().filter(|operation| {
                operation["conflictId"] == conflict["id"] && operation["kind"] == "gainInfluence"
            });
            let gains = if self.insufficient_conflict_support(conflict)? {
                Vec::new()
            } else {
                gains
            };
            for amount in gains {
                let receipt = matching.next()?;
                let serial = receipt["id"]
                    .as_str()?
                    .strip_prefix("op-")?
                    .parse::<u64>()
                    .ok()?;
                let scanned = self.snapshot["pending"]["resume"]["flow"] != "return-conflict-hand"
                    || self.snapshot["resolvingConflictId"] != conflict["id"];
                let mut expected = conflict_gain_operation(
                    conflict["id"].as_str()?,
                    serial,
                    conflict["initiatorSeat"].as_str()?,
                    source,
                    conflict["resolvedTurn"].as_u64()?,
                    amount,
                    scanned,
                );
                if reversals
                    .iter()
                    .any(|play| conflict["id"] == play.conflict_id)
                    && conflict["irreversibleEffectReason"].is_null()
                {
                    expected["reversed"] = true.into();
                }
                if serial >= self.snapshot["nextSerial"].as_u64()? || *receipt != expected {
                    return None;
                }
                awards.push(receipt);
            }
            if matching.next().is_some() {
                return None;
            }
        }
        awards.extend(
            self.archived_faction_conflict_receipts()?
                .into_iter()
                .filter_map(|receipt| {
                    matches!(
                        receipt.operation["kind"].as_str(),
                        Some("gainInfluence" | "loseInfluence" | "babylonInfluence")
                    )
                    .then_some(receipt.operation)
                }),
        );
        awards.extend(
            self.combat_babylon_receipts()?
                .into_iter()
                .map(|(_, receipt)| receipt),
        );
        Some(awards)
    }

    pub(crate) fn resolution_influence_gain(&self, actor: &str, turn: u64) -> Option<i64> {
        self.resolution_influence_operations()?
            .into_iter()
            .filter(|operation| {
                operation["kind"] == "gainInfluence"
                    && operation["effectTurn"] == turn
                    && operation["seatId"] == actor
                    && operation["reversed"] != true
            })
            .try_fold(0i64, |sum, operation| {
                sum.checked_add(operation["amount"].as_i64()?)
            })
    }

    pub(crate) fn note_basic_conflict_loss(&mut self, loss: Value, turn: u64) -> Option<()> {
        let history = self.snapshot["leadersWorldConflictLosses"].as_array_mut()?;
        history.retain(|entry| {
            entry["turn"]
                .as_u64()
                .is_some_and(|prior| prior >= turn.saturating_sub(1))
        });
        if !history.contains(&loss) {
            history.push(loss);
        }
        Some(())
    }

    pub(crate) fn resolution_influence_loss(&self, actor: &str, turn: u64) -> Option<(i64, i64)> {
        let conflicts = self.snapshot["conflicts"].as_array()?;
        self.resolution_influence_operations()?
            .into_iter()
            .filter(|op| {
                op["kind"] == "loseInfluence"
                    && op["seatId"] == actor
                    && op["reversed"] == false
                    && conflicts.iter().any(|conflict| {
                        conflict["id"] == op["conflictId"] && conflict["resolvedTurn"] == turn
                    })
            })
            .try_fold((0i64, 0i64), |(rating, applied), op| {
                Some((
                    rating.checked_add(op["amount"].as_i64()?)?,
                    applied.checked_add(op["ordinaryApplied"].as_i64()?)?,
                ))
            })
    }

    pub(crate) fn validates_sustain_policy(&self, turn: u64) -> Option<()> {
        let mut until = Value::Null;
        for conflict in self.snapshot["conflicts"]
            .as_array()?
            .iter()
            .filter(|conflict| conflict["status"] == "resolved" && conflict["won"] == true)
        {
            let Some(source) = conflict["cardInstanceId"].as_str() else {
                continue;
            };
            let (_, rule) = self.basic_conflict_card_behavior(source)?;
            if rule["conflict"]["forbidSustainIfWon"] == true {
                let end = conflict["resolvedTurn"].as_u64()?.checked_add(1)?;
                if end >= turn && until.as_u64().is_none_or(|previous| end > previous) {
                    until = end.into();
                }
            }
        }
        (until == self.snapshot["forbidSustainUntilTurn"]).then_some(())
    }

    pub(crate) fn basic_conflict_returned_to_hand(&self, source: &str) -> bool {
        self.snapshot["conflicts"]
            .as_array()
            .is_some_and(|conflicts| {
                conflicts
                    .iter()
                    .rev()
                    .find(|row| row["cardInstanceId"] == source)
                    .is_some_and(|row| {
                        row["status"] == "resolved"
                            && (self.offers_conflict_return(row)
                                || self.automatically_returns_conflict(row))
                    })
            })
    }

    fn automatically_returns_conflict(&self, conflict: &Value) -> bool {
        conflict["rewardThresholdMet"] == true
            && conflict["declarationBlankedAtReveal"] != true
            && conflict["cardInstanceId"]
                .as_str()
                .and_then(|source| self.basic_conflict_card_behavior(source))
                .is_some_and(|(_, behavior)| {
                    let rule = &behavior["conflict"];
                    selected_printed_conflict_operations(rule, conflict)
                        .is_some_and(|operations| operations.returns_to_hand())
                })
    }

    pub(crate) fn has_printed_babylon_reward(&self, conflict: &Value) -> bool {
        conflict["cardInstanceId"]
            .as_str()
            .and_then(|source| self.basic_conflict_card_behavior(source))
            .and_then(|(_, behavior)| {
                selected_printed_conflict_operations(&behavior["conflict"], conflict)
            })
            .is_some_and(|operations| operations.has_babylon())
    }

    fn offers_conflict_return(&self, conflict: &Value) -> bool {
        if conflict["won"] != true || conflict["declarationBlankedAtReveal"] == true {
            return false;
        }
        let margin = conflict["support"]
            .as_i64()
            .zip(conflict["opposition"].as_i64())
            .and_then(|(support, opposition)| support.checked_sub(opposition));
        let threshold = conflict["cardInstanceId"]
            .as_str()
            .and_then(|source| self.basic_conflict_card_behavior(source))
            .and_then(|(_, behavior)| {
                behavior["conflict"]["offerReturnConflictToHandIfMargin"].as_i64()
            });
        margin
            .zip(threshold)
            .is_some_and(|(margin, threshold)| margin >= threshold)
    }

    fn conflict_return_prompt(
        &self,
        conflict: &Value,
        sequence: u64,
        serial: u64,
    ) -> Option<Value> {
        if !self.offers_conflict_return(conflict) {
            return None;
        }
        let source = conflict["cardInstanceId"].as_str()?;
        let actor = conflict["initiatorSeat"].as_str()?;
        let (definition, _) = self.basic_conflict_card_behavior(source)?;
        let title = definition["name"].as_str()?;
        let name = self.snapshot["factions"]
            .as_array()?
            .iter()
            .find(|seat| seat["seatId"] == actor)?["displayName"]
            .as_str()?;
        let identity = self.vote_question_identity(source, true)?;
        Some(json!({
            "chooserSeat":actor,"kind":"return-conflict-hand","optional":true,"visibility":"public",
            "prompt":format!("Return {title} to your hand?"),
            "publicPrompt":format!("{name} may return {title} to hand."),
            "options":[{"id":"return","label":"Return to hand"},{"id":"decline","label":"Leave it"}],
            "min":1,"max":1,"resume":{"flow":"return-conflict-hand","conflictId":conflict["id"],
                "instanceId":source,"questionSourceId":source,"questionSourceIdentity":identity},
            "questionSourceId":source,"decisionId":format!("dec-{sequence}-{serial}")
        }))
    }

    fn conflict_return_frame(&self) -> Option<(&Value, u64, u64)> {
        if self.snapshot["substep"] != "order" || !self.supports_setup_board(SetupBoard::Aftermath)
        {
            return None;
        }
        let conflicts = self.snapshot["conflicts"].as_array()?;
        self.basic_conflict_marks(conflicts)?;
        let conflict = conflicts
            .iter()
            .find(|row| row["id"] == self.snapshot["resolvingConflictId"])?;
        let sequence = self.snapshot["sequence"].as_u64()?;
        let serial = self.snapshot["nextSerial"].as_u64()?;
        let prompt = self.conflict_return_prompt(
            conflict,
            sequence.checked_sub(1)?,
            serial.checked_sub(1)?,
        )?;
        self.resolution_influence_operations()?;
        (self.snapshot["pending"] == prompt).then_some((conflict, sequence, serial))
    }

    pub(crate) fn submit_conflict_return(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        let Some((conflict, sequence, serial)) = self.conflict_return_frame() else {
            return Ok(Admission::NeedsGameplay);
        };
        let conflict = conflict.clone();
        let conflict_id = conflict["id"]
            .as_str()
            .ok_or_else(|| KernelError::InvalidSnapshot("return conflict id"))?;
        let answer = match self.vote_choice(actor, command_id, args) {
            Ok(answer) => answer,
            Err(admission) => return Ok(admission),
        };
        let original = self.snapshot.clone();
        let version = self.next_version()?;
        self.snapshot["currentArgs"] = args.clone();
        let result = self
            .apply_conflict_return_outcome(actor, &conflict, &answer, sequence + 1)
            .and_then(|()| self.begin_basic_aftermath(actor, conflict_id, sequence + 1, serial));
        if !matches!(result, Ok(true)) {
            self.snapshot = original;
            return result.map(|_| Admission::NeedsGameplay);
        }
        Ok(self.complete_success(command_id, version))
    }

    fn apply_conflict_return_outcome(
        &mut self,
        command_actor: &str,
        conflict: &Value,
        answer: &str,
        sequence: u64,
    ) -> Result<(), KernelError> {
        let invalid = || KernelError::InvalidSnapshot("return conflict choice");
        let source = conflict["cardInstanceId"].as_str().ok_or_else(invalid)?;
        let actor = conflict["initiatorSeat"].as_str().ok_or_else(invalid)?;
        let title = self
            .basic_conflict_card_behavior(source)
            .and_then(|(definition, _)| definition["name"].as_str())
            .ok_or_else(invalid)?;
        let name = self.snapshot["factions"]
            .as_array()
            .and_then(|seats| seats.iter().find(|seat| seat["seatId"] == actor))
            .and_then(|seat| seat["displayName"].as_str())
            .ok_or_else(invalid)?;
        let message = if answer == "return" {
            format!("{title} returns to {name}'s hand.")
        } else {
            format!("{name} leaves {title} in play.")
        };
        if answer == "return" {
            let card = &mut self.snapshot["instances"][source];
            card["zone"] = "hand".into();
            card["faceDown"] = false.into();
            card["controllerSeat"] = card["ownerSeat"].clone();
            card["attachedTo"] = Value::Null;
        }
        for operation in self.snapshot["operations"]
            .as_array_mut()
            .ok_or_else(invalid)?
        {
            if operation["conflictId"] == conflict["id"] && operation["kind"] == "gainInfluence" {
                operation["homeworldCandidates"] = json!([]);
            }
        }
        self.append_public_event(command_actor, message, sequence);
        Ok(())
    }

    pub(crate) fn apply_preference_in_conflict_return(
        &mut self,
        actor: &str,
    ) -> Result<bool, KernelError> {
        let Some((conflict, sequence, serial)) = self.conflict_return_frame() else {
            return Ok(false);
        };
        let Some(chooser) = conflict["initiatorSeat"].as_str() else {
            return Ok(false);
        };
        if !self.auto_declines(chooser) {
            return Ok(true);
        }
        let conflict = conflict.clone();
        let chooser = conflict["initiatorSeat"]
            .as_str()
            .ok_or_else(|| KernelError::InvalidSnapshot("return conflict initiator"))?;
        let id = conflict["id"]
            .as_str()
            .ok_or_else(|| KernelError::InvalidSnapshot("return conflict id"))?;
        self.append_automatic_choice(actor, chooser, "public", sequence + 1);
        self.apply_conflict_return_outcome(actor, &conflict, "decline", sequence + 2)?;
        self.begin_basic_aftermath(actor, id, sequence + 2, serial)
    }

    fn printed_conflict_reward(&self, conflict: &Value) -> Option<PrintedConflictReward> {
        let Some(source) = conflict["cardInstanceId"].as_str() else {
            return Some(PrintedConflictReward::None);
        };
        let (_, behavior) = self.basic_conflict_card_behavior(source)?;
        let rule = &behavior["conflict"];
        if conflict["declarationBlankedAtReveal"] != true
            && conflict["targetCardId"].is_null()
            && conflict["targetLocationId"].is_null()
            && (conflict["rewardThresholdMet"] == true || conflict["won"] == false)
            && let Some(operations) = crate::resident_event::ConflictTensionOperations::parse(
                &rule[if conflict["won"] == true {
                    "onWin"
                } else {
                    "onLose"
                }],
            )
            && (!operations.requires_faction_target() || conflict["targetFactionSeat"].is_string())
        {
            return Some(PrintedConflictReward::TensionOperations(operations));
        }
        if conflict["won"] == false {
            if rule["onLose"].is_null() || rule["onLose"].as_array().is_some_and(Vec::is_empty) {
                return Some(PrintedConflictReward::None);
            }
            return Some(PrintedConflictReward::FactionOperations(
                printed_conflict_operations(rule, &rule["onLose"])?,
            ));
        }
        if conflict["won"] != true {
            return Some(PrintedConflictReward::None);
        }
        let rewards = &rule["onWin"];
        let forbid_sustain = rule["forbidSustainIfWon"] == true;
        let qualified = conflict["rewardThresholdMet"] == true;
        if !rule["winMarginOps"].is_null() || !rule["bonusGainInfluenceIfWonBy"].is_null() {
            return if qualified {
                Some(PrintedConflictReward::FactionOperations(
                    selected_printed_conflict_operations(rule, conflict)?,
                ))
            } else {
                Some(PrintedConflictReward::None)
            };
        }
        if let Some(gains) = printed_conflict_gains(rule) {
            let gains = if qualified && !self.insufficient_conflict_support(conflict)? {
                gains
            } else {
                Vec::new()
            };
            return Some(PrintedConflictReward::Influence {
                gains,
                forbid_sustain,
                log_reward: qualified,
            });
        }
        if forbid_sustain {
            return None;
        }
        if !qualified {
            return Some(PrintedConflictReward::None);
        }
        if let Some((requested, actor)) = printed_conflict_loss(rule) {
            let recipient = if actor {
                conflict["initiatorSeat"].as_str()?
            } else {
                conflict["targetFactionSeat"]
                    .as_str()
                    .or_else(|| conflict["initiatorSeat"].as_str())?
            };
            return Some(PrintedConflictReward::InfluenceLoss {
                requested,
                recipient: recipient.to_owned(),
            });
        }
        if let Some(operations) = printed_conflict_operations(rule, rewards) {
            if conflict["declarationBlankedAtReveal"] == true && operations.skips_when_blanked() {
                return Some(PrintedConflictReward::None);
            }
            return Some(PrintedConflictReward::FactionOperations(operations));
        }
        if rewards.is_null() || rewards.as_array().is_some_and(Vec::is_empty) {
            return Some(PrintedConflictReward::None);
        }
        if let Some(vote) = ResolutionVoteRule::parse(rewards) {
            return Some(PrintedConflictReward::Council(vote));
        }
        if *rewards == json!([{"op":"babylon4RebuildOffers"}]) {
            return Some(PrintedConflictReward::DeckRebuild);
        }
        if let Some([operation]) = rewards.as_array().map(Vec::as_slice)
            && operation["op"] == "attachSelfAsEnhancementOnConflictTarget"
            && operation
                .as_object()
                .is_some_and(|fields| fields.len() == 1)
            && supports_attached_host_blanking(&behavior["enhancement"])
        {
            let (_, attach) = self.conflict_attachment_subtype(conflict)?;
            return Some(PrintedConflictReward::AttachToTarget { attach });
        }
        None
    }

    fn insufficient_conflict_support(&self, conflict: &Value) -> Option<bool> {
        let count = self.basic_conflict_policy_count(
            conflict,
            crate::resident_event::TargetConflictPolicy::InsufficientSupport,
            None,
        )?;
        Some(count > 0 && conflict["supportingParticipantCount"].as_u64()? <= 3)
    }

    fn supports_conflict_influence_loss_policies(&self) -> Option<bool> {
        let catalog = self.event_catalog.as_deref()?;
        let ruleset = self.snapshot["manifest"]["rulesetId"].as_str()?;
        let rules = builtin_rules().ok()?;
        for card in self.snapshot["instances"]
            .as_object()?
            .values()
            .filter(|card| {
                matches!(
                    card["zone"].as_str(),
                    Some("support" | "innerCircle" | "agenda")
                )
            })
        {
            let definition = catalog.get(card["definitionId"].as_str()?)?;
            let Some(behavior) = definition["behaviorRefsByRuleset"][ruleset]
                .as_str()
                .and_then(|reference| rules.resolve_behavior(reference))
            else {
                continue;
            };
            if behavior["agenda"]["responsePolicy"] == "terror"
                || behavior["conflict"]["recurringKind"] == "thirdspace"
                || behavior["enhancement"]["conflictLossBlocksNextBuild"] == true
                || (card["faceDown"] == true
                    && card["attachedTo"].is_string()
                    && behavior["contingency"]["trigger"] == "loseInfluenceNotYourAction")
            {
                return Some(false);
            }
        }
        Some(true)
    }

    pub(crate) fn plan_basic_conflicts(
        &self,
        sequence: u64,
        serial: u64,
    ) -> Result<Option<BasicConflictResolution>, KernelError> {
        let history = self.snapshot["conflicts"]
            .as_array()
            .expect("validated conflicts");
        let mut indices: Vec<_> = history
            .iter()
            .enumerate()
            .filter_map(|(index, conflict)| (conflict["status"] == "initiated").then_some(index))
            .collect();
        // These declarations were made in initiative order. A stable sort
        // moves the printed priority conflicts ahead of the ordinary group.
        indices.sort_by_key(|&index| history[index]["resolveFirst"] != true);
        let seats = self.snapshot["initiative"]
            .as_array()
            .expect("validated initiative")
            .clone();
        if indices.iter().any(|&index| {
            !self.snapshot["discardOrder"]
                [history[index]["initiatorSeat"].as_str().unwrap_or_default()]
            .is_array()
        }) {
            return Ok(None);
        }
        let Some(participants) = self.basic_participation() else {
            return Ok(None);
        };
        let Some(fleets) = self.validated_military_joins(history) else {
            return Ok(None);
        };
        let turn = self.snapshot["turn"].as_u64().expect("validated turn");
        let last_dynamic_score = indices
            .iter()
            .rposition(|&index| has_automatic_babylon_opposition(&history[index]));
        let mut score_preview = last_dynamic_score
            .filter(|&position| position > 0)
            .map(|_| self.snapshot.clone());
        let settled: Option<Vec<_>> = indices
            .into_iter()
            .enumerate()
            .map(|(position, index)| {
                let mut conflict = history[index].clone();
                let preview_babylon_opposition = match score_preview.as_ref() {
                    Some(staged) if has_automatic_babylon_opposition(&conflict) => {
                        Some(self.basic_effective_babylon_influence(staged)?)
                    }
                    _ => None,
                };
                score_basic_conflict(
                    self,
                    &mut conflict,
                    turn,
                    &participants,
                    &fleets,
                    None,
                    preview_babylon_opposition,
                )?;
                let reward = self.printed_conflict_reward(&conflict)?;
                if last_dynamic_score.is_some_and(|last| position < last)
                    && let Some(staged) = &mut score_preview
                    && let PrintedConflictReward::FactionOperations(effects) = &reward
                {
                    staged["phase"] = "resolution".into();
                    staged["conflicts"][index] = conflict.clone();
                    if effects.needs_resolution_commitments() {
                        copy_resolution_entries(&mut staged["conflicts"][index], &history[index])?;
                    }
                    self.stage_faction_conflict_operations(
                        staged, &conflict, effects, turn, serial,
                    )?;
                }
                let restrictions = self.conflict_play_restrictions(&conflict)?;
                let bonus_influence = if let Some(source) = conflict["cardInstanceId"].as_str() {
                    let (_, behavior) = self.basic_conflict_card_behavior(source)?;
                    has_printed_bonus_influence(&behavior["conflict"], &conflict)?
                } else {
                    false
                };
                if restrictions.iter().any(|(_, turns)| {
                    turn.checked_add(*turns)
                        .is_none_or(|until| until > MAX_SAFE_INTEGER)
                }) {
                    return None;
                }
                Some(SettledConflict {
                    index,
                    return_to_hand: self.offers_conflict_return(&conflict),
                    state: conflict,
                    war: None,
                    open_aftermath: false,
                    reward,
                    restrictions,
                    bonus_influence,
                })
            })
            .collect();
        let Some(mut settled) = settled else {
            return Ok(None);
        };
        // Later conflicts in this phase are pre-scored. A newly converted
        // location aura could change a subsequent location's opposition.
        let conversions: Option<Vec<_>> = settled
            .iter()
            .map(|entry| self.rewards_conflict_conversion(&entry.state, &entry.reward))
            .collect();
        let Some(conversions) = conversions else {
            return Ok(None);
        };
        for (position, entry) in settled.iter().enumerate() {
            if conversions[position]
                && settled[position + 1..]
                    .iter()
                    .zip(&conversions[position + 1..])
                    .any(|(later, converts)| {
                        (later.state["targetLocationId"].is_string()
                            && later.state["targetFactionSeat"] == entry.state["initiatorSeat"])
                            || (*converts
                                && later.state["initiatorSeat"] == entry.state["initiatorSeat"])
                    })
            {
                return Ok(None);
            }
        }
        let mut extra_events = 0;
        let mut extra_serials = 0;
        let has_war = settled
            .iter()
            .any(|conflict| conflict.state["origin"] == "war");
        let has_loss = settled
            .iter()
            .any(|entry| matches!(entry.reward, PrintedConflictReward::InfluenceLoss { .. }));
        let has_faction_operations = settled
            .iter()
            .any(|entry| matches!(entry.reward, PrintedConflictReward::FactionOperations(_)));
        let has_other_faction_operations = settled.iter().any(|entry| {
            matches!(&entry.reward, PrintedConflictReward::FactionOperations(effects)
                if effects.requires_faction_loss_validation())
        });
        let has_tension_operations = settled
            .iter()
            .any(|entry| matches!(entry.reward, PrintedConflictReward::TensionOperations(_)));
        if has_tension_operations && self.basic_event_table_without_reactions().is_none() {
            return Ok(None);
        }
        if (has_loss || has_other_faction_operations)
            && self.supports_conflict_influence_loss_policies() != Some(true)
        {
            return Ok(None);
        }
        // Captures precede later rewards. Precomputed totals are only safe
        // when the captured location contributes no strength to a later war.
        // Mark receipt replay still assumes the holder's controller is stable.
        if has_other_faction_operations
            && has_war
            && settled.iter().enumerate().any(|(index, entry)| {
                if entry.state["origin"] != "war" || entry.state["won"] != true {
                    return false;
                }
                let Some(location) = entry.state["targetLocationId"].as_str() else {
                    return false;
                };
                let marks = &self.snapshot["instances"][location]["marks"];
                ["shadow", "vorlon"]
                    .into_iter()
                    .any(|mark| marks[mark].as_u64().is_some_and(|amount| amount > 0))
                    || settled[index + 1..].iter().any(|later| {
                        later.state["targetLocationId"] == entry.state["targetLocationId"]
                            && (later.state["origin"] != "war"
                                || fleets.iter().any(|entry| {
                                    entry.belongs_to(&later.state) && entry.source() == location
                                }))
                    })
            })
        {
            return Ok(None);
        }
        let mut staged =
            (has_faction_operations || has_tension_operations).then(|| self.snapshot.clone());
        if has_war || has_loss || has_faction_operations || has_tension_operations {
            if has_war
                && (self.basic_event_table_without_reactions().is_none()
                    || self.basic_war_history(None).is_none_or(|wars| {
                        wars.is_empty()
                            && self.snapshot["tensions"] != self.snapshot["startingTensions"]
                            && self
                                .basic_festival_reveals()
                                .is_none_or(|reveals| reveals.is_empty())
                            && self
                                .resolution_vote_awards()
                                .is_none_or(|awards| awards.is_empty())
                            && self
                                .played_tension_adjustments()
                                .is_none_or(|adjustments| adjustments.is_empty())
                    }))
            {
                return Ok(None);
            }
            let factions = self.snapshot["factions"]
                .as_array()
                .expect("validated seats");
            let ratings: Option<Vec<_>> = factions
                .iter()
                .map(|seat| seat["influenceRating"].as_i64())
                .collect();
            let (Some(mut ratings), Some(tensions)) =
                (ratings, self.snapshot["tensions"].as_object())
            else {
                return Ok(None);
            };
            let mut tensions = tensions.clone();
            for (position, conflict) in settled.iter_mut().enumerate() {
                if let PrintedConflictReward::TensionOperations(effects) = &conflict.reward {
                    let Some(staged) = staged.as_mut() else {
                        return Ok(None);
                    };
                    staged["phase"] = "resolution".into();
                    staged["tensions"] = Value::Object(tensions);
                    let Some(applied) = self.stage_conflict_tension_operations(
                        staged,
                        &conflict.state,
                        effects,
                        turn,
                        serial + extra_serials,
                    ) else {
                        return Ok(None);
                    };
                    let Value::Object(preview) = staged["tensions"].take() else {
                        return Ok(None);
                    };
                    tensions = preview;
                    extra_events += 1 + applied.notices.len() as u64;
                    extra_serials += applied.effect_serials;
                }
                if let PrintedConflictReward::Influence { gains, .. } = &conflict.reward {
                    if !gains.is_empty() {
                        let Some(index) = factions
                            .iter()
                            .position(|seat| seat["seatId"] == conflict.state["initiatorSeat"])
                        else {
                            return Ok(None);
                        };
                        let Some(rating) =
                            gains.iter().try_fold(ratings[index], |rating, amount| {
                                InfluenceChange::Gain(*amount)
                                    .apply(rating, 0)
                                    .map(|(rating, _)| rating)
                            })
                        else {
                            return Ok(None);
                        };
                        ratings[index] = rating;
                        extra_serials += gains.len() as u64;
                    }
                }
                if let PrintedConflictReward::InfluenceLoss {
                    requested,
                    recipient,
                } = &conflict.reward
                {
                    let Some(index) = factions
                        .iter()
                        .position(|seat| seat["seatId"] == recipient.as_str())
                    else {
                        return Ok(None);
                    };
                    let Some((amount, _)) = basic_influence_loss(*requested, ratings[index], 0)
                    else {
                        return Ok(None);
                    };
                    ratings[index] -= amount;
                    if let Some(staged) = &mut staged {
                        let applied = &mut staged["factions"][index]["appliedInfluence"];
                        let Some(before) = applied.as_i64() else {
                            return Ok(None);
                        };
                        *applied = (before - before.min(amount)).into();
                    }
                    extra_serials += u64::from(amount > 0);
                }
                if conflict.return_to_hand {
                    extra_serials += 1;
                }
                if let PrintedConflictReward::FactionOperations(effects) = &conflict.reward {
                    let Some(staged) = &mut staged else {
                        return Ok(None);
                    };
                    staged["phase"] = "resolution".into();
                    if effects.has_database_tensions() {
                        staged["tensions"] = Value::Object(tensions.clone());
                    }
                    staged["conflicts"][conflict.index] = conflict.state.clone();
                    if effects.needs_resolution_commitments()
                        && copy_resolution_entries(
                            &mut staged["conflicts"][conflict.index],
                            &history[conflict.index],
                        )
                        .is_none()
                    {
                        return Ok(None);
                    }
                    let Some(rows) = staged["factions"].as_array_mut() else {
                        return Ok(None);
                    };
                    for (row, rating) in rows.iter_mut().zip(&ratings) {
                        row["influenceRating"] = (*rating).into();
                    }
                    let Some(applied) = self.stage_faction_conflict_operations(
                        staged,
                        &conflict.state,
                        effects,
                        turn,
                        serial + extra_serials,
                    ) else {
                        return Ok(None);
                    };
                    let Some(rows) = staged["factions"].as_array() else {
                        return Ok(None);
                    };
                    for (rating, row) in ratings.iter_mut().zip(rows) {
                        let Some(value) = row["influenceRating"].as_i64() else {
                            return Ok(None);
                        };
                        *rating = value;
                    }
                    if effects.has_database_tensions() {
                        let Value::Object(preview) = staged["tensions"].take() else {
                            return Ok(None);
                        };
                        tensions = preview;
                    }
                    extra_events += 1 + applied.notices.len() as u64;
                    extra_serials += applied.receipts.len() as u64 + applied.effect_serials;
                }
                if conflict.state["origin"] != "war" {
                    continue;
                }
                let Some(outcome) = self.basic_war_outcome(
                    &conflict.state,
                    &ratings,
                    &tensions,
                    self.snapshot["civilWarRaces"]
                        .as_array()
                        .ok_or(KernelError::InvalidSnapshot("civil war races"))?,
                ) else {
                    return Ok(None);
                };
                outcome.advance_preview(&mut ratings, &mut tensions);
                if let Some(staged) = &mut staged {
                    if outcome.stage_capture(staged).is_none() {
                        return Ok(None);
                    }
                    let applied = &mut staged["factions"][outcome.defender]["appliedInfluence"];
                    let Some(before) = applied.as_i64() else {
                        return Ok(None);
                    };
                    *applied = (before - before.min(outcome.transfer)).into();
                }
                let (events, serials) = outcome.counters();
                let outcome_serial = serial + position as u64 * seats.len() as u64 + extra_serials;
                conflict.war = Some((outcome_serial, outcome));
                extra_events += events;
                extra_serials += serials;
            }
        }
        let Some(casualties) =
            self.basic_draw_support_casualties(staged.as_ref().unwrap_or(&self.snapshot))
        else {
            return Ok(None);
        };
        for entry in &mut settled {
            let mut aftermath = entry.state.clone();
            aftermath["commitments"] = history[entry.index]["commitments"].clone();
            for seat in seats.iter().filter_map(Value::as_str) {
                let Some(options) = self.basic_aftermath_options(seat, &aftermath) else {
                    return Ok(None);
                };
                entry.open_aftermath |= options.len() > 1;
            }
            if matches!(entry.reward, PrintedConflictReward::Council(_)) {
                let initiator = entry.state["initiatorSeat"]
                    .as_str()
                    .ok_or(KernelError::InvalidSnapshot("resolution vote initiator"))?;
                if self.ordinary_resolution_vote(initiator).is_none() {
                    return Ok(None);
                }
            }
            let starts_reward = entry.return_to_hand
                || matches!(
                    entry.reward,
                    PrintedConflictReward::Council(_) | PrintedConflictReward::DeckRebuild
                );
            extra_events += entry.restrictions.len() as u64 + u64::from(entry.bonus_influence);
            if let PrintedConflictReward::AttachToTarget { attach } = entry.reward {
                extra_events += 1 + u64::from(attach);
            }
            if let PrintedConflictReward::Influence {
                gains,
                forbid_sustain,
                log_reward,
            } = &entry.reward
            {
                extra_events += u64::from(*forbid_sustain) + u64::from(*log_reward);
                if !(has_war || has_loss || has_faction_operations) {
                    extra_serials += gains.len() as u64;
                }
            }
            if matches!(entry.reward, PrintedConflictReward::InfluenceLoss { .. }) {
                extra_events += 1;
            }
            if entry.return_to_hand {
                if !(has_war || has_loss || has_faction_operations) {
                    extra_serials += 1;
                }
                if entry.state["initiatorSeat"]
                    .as_str()
                    .is_some_and(|seat| self.auto_declines(seat))
                {
                    extra_events += 2;
                }
            }
            if starts_reward {
                Self::remove_resolution_reward_flags(&mut entry.state)
                    .ok_or(KernelError::InvalidSnapshot("resolution reward conflict"))?;
            }
            if entry.open_aftermath || starts_reward {
                entry.state["commitments"] = history[entry.index]["commitments"].clone();
                Self::write_open_aftermath_commitments(&mut entry.state)
                    .ok_or(KernelError::InvalidSnapshot("aftermath commitments"))?;
            }
        }
        let first_serial = serial;
        let skipped = (settled.len() as u64)
            .checked_mul(seats.len() as u64)
            .ok_or(KernelError::InvalidSnapshot("resolution counters"))?;
        let serial = serial
            .checked_add(skipped + extra_serials)
            .filter(|end| *end < MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("nextSerial"))?;
        let sequence = sequence
            .checked_add(skipped + settled.len() as u64 + extra_events + casualties.len() as u64)
            .filter(|end| *end <= MAX_SAFE_INTEGER)
            .ok_or(KernelError::InvalidSnapshot("sequence"))?;
        Ok(Some(BasicConflictResolution {
            settled,
            canceled: history
                .iter()
                .enumerate()
                .filter_map(|(index, conflict)| {
                    let already_cleaned = self.snapshot["phase"] == "resolution"
                        && conflict.get("fleetSupportEntries").is_some()
                        && conflict["cardInstanceId"]
                            .as_str()
                            .is_none_or(|id| self.snapshot["instances"][id]["zone"] == "discard");
                    (conflict["status"] == "canceled" && !already_cleaned).then_some(index)
                })
                .collect(),
            seats,
            sequence,
            serial,
            casualties,
            first_serial,
        }))
    }

    fn basic_draw_support_casualties(
        &self,
        staged: &Value,
    ) -> Option<Vec<(String, String, String)>> {
        let mut casualties = Vec::new();
        for (id, card) in staged["instances"].as_object()? {
            if card["zone"] != "support" || card["neutralized"] != true {
                continue;
            }
            let definition = match self
                .basic_sponsored_fleet(id, card)
                .or_else(|| self.basic_sponsored_location(id, card))
            {
                Some(fleet) => fleet,
                None => {
                    self.sponsored_character_psi(id, card)?;
                    self.event_catalog
                        .as_ref()?
                        .get(card["definitionId"].as_str()?)?
                }
            };
            let owner = card["ownerSeat"].as_str()?;
            self.snapshot["discardOrder"][owner].as_array()?;
            casualties.push((
                id.clone(),
                owner.to_owned(),
                definition["name"].as_str()?.to_owned(),
            ));
        }
        Some(casualties)
    }

    pub(crate) fn resolve_basic_conflicts(
        &mut self,
        actor: &str,
        plan: BasicConflictResolution,
        mut sequence: u64,
    ) -> Result<(u64, Option<Value>), KernelError> {
        let turn = self.snapshot["turn"].as_u64().expect("validated turn");
        self.snapshot["mobilizationResolutionTurn"] = turn.into();
        let resolving = self.snapshot["phase"] == "resolution";
        let has_new_conflicts = !plan.settled.is_empty();
        let queue = if resolving {
            self.snapshot["resolutionQueue"].clone()
        } else {
            json!(
                plan.settled
                    .iter()
                    .map(|entry| &entry.state["id"])
                    .collect::<Vec<_>>()
            )
        };
        self.snapshot["resolutionQueue"] = queue;
        let mut next_serial = plan.first_serial;
        for index in plan.canceled {
            let mut conflict = self.snapshot["conflicts"][index].clone();
            self.clean_canceled_conflict(&mut conflict)
                .ok_or(KernelError::InvalidSnapshot("canceled conflict"))?;
            if let Some(source) = conflict["cardInstanceId"].as_str() {
                let owner = conflict["initiatorSeat"]
                    .as_str()
                    .ok_or(KernelError::InvalidSnapshot("canceled conflict initiator"))?;
                discard_basic_conflict(&mut self.snapshot["instances"][source]);
                self.snapshot["discardOrder"][owner]
                    .as_array_mut()
                    .ok_or(KernelError::InvalidSnapshot("discard pile"))?
                    .insert(0, source.into());
            }
            self.snapshot["conflicts"][index] = conflict;
        }
        for SettledConflict {
            index,
            state: conflict,
            war,
            open_aftermath,
            return_to_hand,
            reward,
            restrictions,
            bonus_influence,
        } in plan.settled
        {
            if let Some((serial, outcome)) = war {
                sequence = self
                    .apply_basic_war_outcome(actor, &outcome, turn, sequence, serial)
                    .ok_or(KernelError::InvalidSnapshot("war capture"))?;
                next_serial = serial + outcome.counters().1;
            }
            let conflict_id = conflict["id"]
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("conflict id"))?
                .to_owned();
            let source = conflict["cardInstanceId"].as_str().map(str::to_owned);
            let initiator = conflict["initiatorSeat"]
                .as_str()
                .expect("validated initiator")
                .to_owned();
            let kind = conflict["type"].as_str().expect("validated type");
            let subject = if kind == "untyped" {
                source
                    .as_deref()
                    .and_then(|id| self.basic_conflict_card_behavior(id))
                    .and_then(|(definition, _)| definition["name"].as_str())
                    .map_or_else(
                        || "Conflict".to_owned(),
                        |title| format!("Conflict {title}"),
                    )
            } else {
                format!("{kind} conflict")
            };
            let outcome = if conflict["won"] == true {
                "succeeds"
            } else {
                "fails"
            };
            let message = format!("{subject} {outcome}.");
            if conflict["won"] == true {
                self.append_action_record("conflictVictories", victory_record(&conflict, turn));
            }
            let resolution_entries =
                matches!(&reward, PrintedConflictReward::FactionOperations(effects)
                    if effects.needs_resolution_commitments())
                .then(|| self.snapshot["conflicts"][index].clone());
            self.snapshot["conflicts"][index] = conflict;
            for (restriction, turns) in restrictions {
                let title = source
                    .as_deref()
                    .and_then(|id| self.basic_conflict_card_behavior(id))
                    .and_then(|(definition, _)| definition["name"].as_str())
                    .ok_or(KernelError::InvalidSnapshot("conflict restriction source"))?;
                let name = self.snapshot["factions"]
                    .as_array()
                    .and_then(|factions| {
                        factions
                            .iter()
                            .find(|faction| faction["seatId"] == initiator)
                    })
                    .and_then(|faction| faction["displayName"].as_str())
                    .ok_or(KernelError::InvalidSnapshot(
                        "conflict restriction initiator",
                    ))?;
                let message = restriction.notice(turns, title, name);
                self.snapshot[restriction.field()] = (turn + turns).into();
                if matches!(restriction, ConflictPlayRestriction::Declarations) {
                    self.snapshot["onlyInitiatorMayDeclareSeat"] = initiator.as_str().into();
                }
                sequence += 1;
                self.append_public_event(actor, message, sequence);
            }
            if bonus_influence {
                let title = source
                    .as_deref()
                    .and_then(|id| self.basic_conflict_card_behavior(id))
                    .and_then(|(definition, _)| definition["name"].as_str())
                    .ok_or(KernelError::InvalidSnapshot("bonus influence source"))?;
                let name = self.snapshot["factions"]
                    .as_array()
                    .and_then(|factions| {
                        factions
                            .iter()
                            .find(|faction| faction["seatId"] == initiator)
                    })
                    .and_then(|faction| faction["displayName"].as_str())
                    .ok_or(KernelError::InvalidSnapshot("bonus influence initiator"))?;
                let message = format!("{name} gains 1 influence ({title}).");
                sequence += 1;
                self.append_public_event(actor, message, sequence);
            }
            if !matches!(reward, PrintedConflictReward::None) {
                let mut log_reward = true;
                let continuation = match reward {
                    PrintedConflictReward::Council(vote) => {
                        Some(self.open_resolution_vote(index, vote, sequence, next_serial)?)
                    }
                    PrintedConflictReward::DeckRebuild => {
                        Some(self.open_babylon_four_rebuild(index, sequence, next_serial)?)
                    }
                    PrintedConflictReward::AttachToTarget { attach } => {
                        if attach {
                            let message = self
                                .apply_conflict_attachment(index)
                                .ok_or(KernelError::InvalidSnapshot("conflict attachment"))?;
                            sequence += 1;
                            self.append_public_event(actor, message, sequence);
                        }
                        None
                    }
                    PrintedConflictReward::Influence {
                        gains,
                        forbid_sustain,
                        log_reward: announces_reward,
                    } => {
                        if forbid_sustain {
                            self.snapshot["forbidSustainUntilTurn"] = (turn + 1).into();
                            let title = self
                                .basic_conflict_card_behavior(source.as_deref().unwrap_or_default())
                                .and_then(|(definition, _)| definition["name"].as_str())
                                .ok_or_else(|| {
                                    KernelError::InvalidSnapshot("sustain policy source")
                                })?;
                            let summary = format!(
                                "Sustain is forbidden until the end of next turn ({title})."
                            );
                            sequence += 1;
                            self.append_public_event(actor, summary, sequence);
                        }
                        log_reward = announces_reward;
                        if !gains.is_empty() {
                            next_serial += self
                                .apply_conflict_influence(
                                    index,
                                    &initiator,
                                    gains.into_iter().map(InfluenceChange::Gain),
                                    turn,
                                    next_serial,
                                    !return_to_hand,
                                )
                                .ok_or(KernelError::InvalidSnapshot("resolution influence gain"))?;
                        }
                        None
                    }
                    PrintedConflictReward::InfluenceLoss {
                        requested,
                        recipient,
                    } => {
                        log_reward = true;
                        let written = self
                            .apply_conflict_influence(
                                index,
                                &recipient,
                                [InfluenceChange::Lose(requested)],
                                turn,
                                next_serial,
                                false,
                            )
                            .ok_or(KernelError::InvalidSnapshot("resolution influence loss"))?;
                        next_serial += written;
                        None
                    }
                    PrintedConflictReward::FactionOperations(effects) => {
                        let invalid = || KernelError::InvalidSnapshot("faction conflict reward");
                        let mut staged = self.snapshot.clone();
                        if let Some(live) = &resolution_entries {
                            copy_resolution_entries(&mut staged["conflicts"][index], live)
                                .ok_or_else(invalid)?;
                        }
                        staged["phase"] = "resolution".into();
                        staged["sequence"] = sequence.into();
                        let applied = self
                            .stage_faction_conflict_operations(
                                &mut staged,
                                &self.snapshot["conflicts"][index],
                                &effects,
                                turn,
                                next_serial,
                            )
                            .ok_or_else(invalid)?;
                        self.snapshot["factions"] = std::mem::take(&mut staged["factions"]);
                        self.snapshot["instances"] = std::mem::take(&mut staged["instances"]);
                        self.snapshot["changeLog"] = staged["changeLog"].take();
                        if effects.has_database_tensions() {
                            self.snapshot["tensions"] = staged["tensions"].take();
                        }
                        if effects.has_fusion_loss() {
                            self.snapshot["discardOrder"] = staged["discardOrder"].take();
                            if let Some(history) = staged.get_mut("neutralizationHistory") {
                                self.snapshot["neutralizationHistory"] = history.take();
                            }
                            for ledger in [
                                "recoveryNeutralizations",
                                "casualtyNeutralizations",
                                "neutralizedCharacterEntries",
                            ] {
                                if let Some(rows) = staged["conflicts"][index].get_mut(ledger) {
                                    self.snapshot["conflicts"][index][ledger] = rows.take();
                                }
                            }
                        }
                        for key in ["shadowInfluence", "vorlonInfluence", "babylon5Influence"] {
                            self.snapshot[key] = staged[key].take();
                        }
                        if let Some(milestone) = staged.as_object_mut().and_then(|snapshot| {
                            snapshot.shift_remove("babylonReachedTwentyBeforeShadowWar")
                        }) {
                            self.snapshot["babylonReachedTwentyBeforeShadowWar"] = milestone;
                        }
                        for operation in applied.receipts {
                            if operation["kind"] == "loseInfluence" {
                                self.note_basic_conflict_loss(
                                    json!({"turn":turn,
                                    "seatId":operation["seatId"],"conflictId":conflict_id,
                                    "initiatorSeat":initiator}),
                                    turn,
                                )
                                .ok_or_else(invalid)?;
                            }
                            self.append_action_record("operations", operation);
                            next_serial += 1;
                        }
                        next_serial += applied.effect_serials;
                        for notice in applied.notices {
                            sequence += 1;
                            self.append_public_event(actor, notice, sequence);
                        }
                        None
                    }
                    PrintedConflictReward::TensionOperations(effects) => {
                        let mut staged = self.snapshot.clone();
                        staged["phase"] = "resolution".into();
                        staged["sequence"] = sequence.into();
                        let applied = self
                            .stage_conflict_tension_operations(
                                &mut staged,
                                &self.snapshot["conflicts"][index],
                                &effects,
                                turn,
                                next_serial,
                            )
                            .ok_or(KernelError::InvalidSnapshot("conflict tension reward"))?;
                        self.snapshot["tensions"] = staged["tensions"].take();
                        self.snapshot["changeLog"] = staged["changeLog"].take();
                        next_serial += applied.effect_serials;
                        for notice in applied.notices {
                            sequence += 1;
                            self.append_public_event(actor, notice, sequence);
                        }
                        None
                    }
                    PrintedConflictReward::None => None,
                };
                if log_reward {
                    let title = self
                        .basic_conflict_card_behavior(source.as_deref().unwrap_or_default())
                        .and_then(|(definition, _)| definition["name"].as_str())
                        .ok_or(KernelError::InvalidSnapshot("resolution vote source"))?;
                    let name = self.snapshot["factions"]
                        .as_array()
                        .and_then(|factions| {
                            factions.iter().find(|seat| seat["seatId"] == initiator)
                        })
                        .and_then(|seat| seat["displayName"].as_str())
                        .ok_or(KernelError::InvalidSnapshot("resolution vote initiator"))?;
                    let won = self.snapshot["conflicts"][index]["won"] == true;
                    let reward = faction_conflict_result_notice(name, title, won);
                    sequence += 1;
                    self.append_public_event(actor, reward, sequence);
                }
                if let Some(next) = continuation {
                    self.append_public_event(actor, message, sequence + 1);
                    return Ok((next, None));
                }
            }
            if return_to_hand {
                if self.auto_declines(&initiator) {
                    self.append_public_event(actor, message, sequence + 1);
                    self.append_automatic_choice(actor, &initiator, "public", sequence + 2);
                    let conflict = self.snapshot["conflicts"][index].clone();
                    self.apply_conflict_return_outcome(actor, &conflict, "decline", sequence + 3)?;
                    if !open_aftermath {
                        self.snapshot["conflicts"][index]["commitments"] = json!([]);
                        self.snapshot["conflicts"][index]["fleetSupportEntries"] = json!([]);
                    }
                    sequence += 3;
                    next_serial += 1;
                } else {
                    let prompt = self
                        .conflict_return_prompt(
                            &self.snapshot["conflicts"][index],
                            sequence,
                            next_serial,
                        )
                        .ok_or_else(|| KernelError::InvalidSnapshot("conflict return prompt"))?;
                    self.append_public_event(actor, message, sequence + 1);
                    self.snapshot["phase"] = "resolution".into();
                    self.snapshot["substep"] = "order".into();
                    self.snapshot["resolvingConflictId"] = conflict_id.into();
                    self.snapshot["cursor"] = 0.into();
                    self.snapshot["activeSeat"] = prompt["chooserSeat"].clone();
                    self.snapshot["pending"] = prompt;
                    self.snapshot["nextSerial"] = (next_serial + 1).into();
                    return Ok((next_serial + 1, None));
                }
            } else {
                sequence += 1;
                self.append_public_event(actor, message, sequence);
            }
            if open_aftermath {
                if !self.begin_basic_aftermath(actor, &conflict_id, sequence, next_serial)? {
                    return Err(KernelError::InvalidSnapshot("aftermath transition"));
                }
                return Ok((next_serial, None));
            }
            next_serial += plan.seats.len() as u64;
            // The pump emits one determined pass per seat in the empty
            // Aftermath window and consumes each of their decision IDs.
            for seat in &plan.seats {
                sequence += 1;
                self.snapshot["events"].as_array_mut().expect("validated events").push(json!({
                    "sequence":sequence,"type":"public","summary":"A determined choice was resolved automatically.",
                    "seatId":seat,"data":{"visibility":"public","commandActorSeatId":actor},
                }));
            }
            if let Some(source) = source
                && self.snapshot["instances"][&source]["zone"] != "hand"
                && !self.persistent_basic_conflict(&source)
            {
                discard_basic_conflict(&mut self.snapshot["instances"][&source]);
                self.snapshot["discardOrder"][&initiator]
                    .as_array_mut()
                    .expect("validated discard pile")
                    .insert(0, source.into());
            }
        }
        if has_new_conflicts {
            self.snapshot["aftermathMarks"] = json!(plan.seats);
        }
        let pending_ids: Vec<_> = plan
            .casualties
            .iter()
            .map(|(source, _, _)| source.clone())
            .collect();
        let mut groups: Vec<(String, Vec<Value>)> = Vec::new();
        for (source, owner, name) in plan.casualties {
            let card = &mut self.snapshot["instances"][&source];
            discard_basic_support(card, 3);
            card["controllerSeat"] = card["ownerSeat"].clone();
            if !card["leaderOf"].is_null() {
                card["leaderOf"] = Value::Null;
            }
            let reference = json!({"instanceId":source,"generation":3});
            if let Some((_, cards)) = groups.iter_mut().find(|(seat, _)| *seat == owner) {
                cards.push(reference);
            } else {
                groups.push((owner, vec![reference]));
            }
            sequence += 1;
            self.append_public_event(
                actor,
                format!("{name} is discarded from the supporting row."),
                sequence,
            );
        }
        self.snapshot["sequence"] = sequence.into();
        let (serial, mut continuation) = self.settle_basic_discard_orders(groups, plan.serial)?;
        if let Some(frame) = &mut continuation {
            frame["pendingIds"] = json!(pending_ids);
        }
        Ok((serial, continuation))
    }

    fn write_open_aftermath_commitments(conflict: &mut Value) -> Option<()> {
        for entry in conflict["commitments"].as_array_mut()? {
            entry["usedOwnPsi"] = (entry["sourceAbility"] == "psi").into();
        }
        conflict
            .as_object_mut()?
            .shift_remove("fleetSupportEntries");
        Some(())
    }

    fn score_open_basic_aftermath(
        &self,
        conflict: &mut Value,
        turn: u64,
        participants: &[BasicParticipant<'_>],
        fleets: &[BasicMilitaryJoin<'_>],
        settled: &Value,
    ) -> Option<()> {
        let commitments = conflict["commitments"].clone();
        score_basic_conflict(
            self,
            conflict,
            turn,
            participants,
            fleets,
            Some(settled),
            None,
        )?;
        conflict["commitments"] = commitments;
        Self::write_open_aftermath_commitments(conflict)
    }

    fn clean_canceled_conflict(&self, conflict: &mut Value) -> Option<()> {
        if conflict.get("fleetSupportEntries").is_none() {
            let catalog = self.event_catalog.as_deref()?;
            let fleet_support: Vec<_> = conflict["commitments"]
                .as_array()?
                .iter()
                .filter(|entry| entry["role"] == "support")
                .filter_map(|entry| {
                    let id = entry["instanceId"].as_str()?;
                    let card = self.snapshot["instances"].get(id)?;
                    let definition = catalog.get(card["definitionId"].as_str()?)?;
                    (definition["primaryType"] == "fleet")
                        .then(|| json!({"id":id,"generation":card["entryGeneration"]}))
                })
                .collect();
            conflict["fleetSupportEntries"] = json!(fleet_support);
        }
        conflict["commitments"] = json!([]);
        conflict["immediateAftermaths"] = json!([]);
        Some(())
    }
}

fn victory_record(conflict: &Value, turn: u64) -> Value {
    json!({"conflictId":conflict["id"],"seatId":conflict["initiatorSeat"],"turn":turn})
}

#[cfg(test)]
mod archived_participation_tests {
    use super::minimum_archived_strength_contributions;

    #[test]
    fn archived_untyped_totals_must_be_reachable_from_legal_abilities() {
        let strengths = [(2, vec![2, 3, 6]), (3, vec![1, 3, 6])];
        assert_eq!(
            minimum_archived_strength_contributions(3, &strengths, &[], 0),
            Some(0)
        );
        assert_eq!(
            minimum_archived_strength_contributions(-2, &strengths, &[], 0),
            Some(0)
        );
        assert_eq!(
            minimum_archived_strength_contributions(5, &strengths, &[], 0),
            None
        );
        assert_eq!(
            minimum_archived_strength_contributions(8, &strengths, &[], 1),
            Some(1)
        );
        assert_eq!(
            minimum_archived_strength_contributions(8, &strengths, &[], 0),
            None
        );
    }
}
