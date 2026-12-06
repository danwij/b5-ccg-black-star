//! Shared stat reads of the ability and mark engine (`stats.ts`, `action-lifetime.ts`,
//! `conflict-outcomes.ts`, `zathras-family.ts`): leadership, character traits, conflict targets
//! and the conditional "while" bonuses.
//!
//! The TypeScript read scope indexes some of these (`leadersForFleet`, `conflictsForCard`,
//! `controlled`); the indexed and unindexed answers agree for every caller, so translations read
//! the state directly (see the crate README).

use super::content::BehaviorCow;
use super::{
    blanking::{ACTIVE, Reader, in_zone},
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::action_active,
    traits::normalized_character_roles,
};
use crate::model::{
    AbilityWhileBonus, BehaviorIsaAftermathPolicy, CardDefinition, CardInstance,
    CardInstanceCopiedCardScope, CardType, Commitment, CommitmentRole, ConflictBehaviorCosmicOutcome,
    ConflictBehaviorLateConflictKind, ConflictBehaviorTargetedResolution, ConflictState,
    ConflictStateStatus, MatchState, MilitaryWhileBonus, SupportOrOpposeOrAny, ZoneName, js,
};
use serde_json::Value;
use std::borrow::Cow;

/// `["support", "innerCircle"].includes(card.zone)`.
pub(crate) fn active(card: &CardInstance) -> bool {
    in_zone(card, ACTIVE)
}

/// `conflict.status === "initiated" || conflict.status === "resolved"`.
pub(crate) fn live_conflict(conflict: &ConflictState) -> bool {
    matches!(
        conflict.status,
        ConflictStateStatus::Initiated | ConflictStateStatus::Resolved
    )
}

/// `entry.entryGeneration === undefined || entry.entryGeneration === card.entryGeneration`.
pub(crate) fn same_entry(generation: Option<i64>, card: &CardInstance) -> bool {
    generation.is_none_or(|generation| generation == card.entry_generation)
}

/// A JavaScript array length as a number.
pub(crate) fn length(count: usize) -> f64 {
    // Counts of cards and seats are far below 2^53.
    count as f64
}

/// A missing definition that TypeScript dereferences with `!` throws a TypeError; the port does
/// not model TypeError messages, so such a read has no structural answer.
pub(crate) fn missing_definition() -> EngineError {
    EngineError::Unsupported("stats: a card without a catalog definition")
}

// ts: ledFleetIds (action-lifetime.ts)
/// Current leadership can survive a readying effect and include more than one fleet.
pub(crate) fn led_fleet_ids<'s>(state: &'s MatchState, leader: &'s CardInstance) -> Vec<&'s str> {
    if !active(leader) {
        return Vec::new();
    }
    let mut ids: Vec<&str> = Vec::new();
    let named = leader
        .leader_of
        .as_deref()
        .filter(|id| !id.is_empty())
        .into_iter()
        .chain(
            leader
                .additional_leader_of
                .iter()
                .flatten()
                .map(String::as_str),
        );
    for id in named {
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    ids.retain(|id| {
        let Some(fleet) = state.instances.get(*id) else {
            return false;
        };
        let action = state.source_actions.iter().flatten().rev().find(|action| {
            action.source_id == leader.id
                && action.generation == leader.entry_generation
                && action.leading_fleet_id.as_deref() == Some(*id)
        });
        active(fleet)
            && action.is_none_or(|action| {
                !action.canceled
                    && !action.stopped.unwrap_or(false)
                    && action
                        .leading_fleet_generation
                        .is_none_or(|generation| generation == fleet.entry_generation)
            })
    });
    ids
}

// ts: leadersForFleet (stats.ts)
/// The cards leading `fleet_id`, in instance order.
pub(crate) fn leaders_for_fleet<'s>(
    state: &'s MatchState,
    fleet_id: &str,
) -> Vec<&'s CardInstance> {
    state
        .instances
        .values()
        .filter(|card| led_fleet_ids(state, card).contains(&fleet_id))
        .collect()
}

// ts: controllerAtWar (stats.ts)
pub(crate) fn controller_at_war(state: &MatchState, seat_id: &str) -> bool {
    state.relations.iter().any(|relation| {
        relation.kind == "war" && relation.parties.iter().any(|seat| seat == seat_id)
    })
}

/// `conflict.pairTargets?.includes(seat)`.
pub(crate) fn pair_targets_include(conflict: &ConflictState, seat_id: &str) -> bool {
    conflict
        .pair_targets
        .as_ref()
        .is_some_and(|(first, second)| first == seat_id || second == seat_id)
}

// ts: conflictTargetsSeat (stats.ts)
pub(crate) fn conflict_targets_seat(
    state: &MatchState,
    conflict: &ConflictState,
    seat_id: &str,
) -> bool {
    let seat = state.factions.iter().find(|seat| seat.seat_id == seat_id);
    // `conflict.targetCardId ?? conflict.targetLocationId ?? ""`
    let target_id = conflict
        .target_card_id
        .as_deref()
        .or(conflict.target_location_id.as_deref())
        .unwrap_or("");
    let target = state.instances.get(target_id);
    conflict.target_faction_seat.as_deref() == Some(seat_id)
        || seat.is_some_and(|seat| conflict.target_race.as_deref() == Some(seat.race.as_str()))
        || target.is_some_and(|target| {
            !target.uncontrolled_global.unwrap_or(false) && target.controller_seat == seat_id
        })
}

// ts: conflictTargetsController (stats.ts)
pub(crate) fn conflict_targets_controller(
    state: &MatchState,
    conflict: &ConflictState,
    seat_id: &str,
) -> bool {
    if conflict.target_faction_seat.as_deref() == Some(seat_id)
        || pair_targets_include(conflict, seat_id)
    {
        return true;
    }
    if let Some(id) = conflict
        .target_location_id
        .as_deref()
        .filter(|id| !id.is_empty())
        && state
            .instances
            .get(id)
            .is_some_and(|location| location.controller_seat == seat_id)
    {
        return true;
    }
    if let Some(id) = conflict
        .target_card_id
        .as_deref()
        .filter(|id| !id.is_empty())
        && state
            .instances
            .get(id)
            .is_some_and(|target| target.controller_seat == seat_id)
    {
        return true;
    }
    false
}

// ts: conflictResultOps (conflict-outcomes.ts)
/// The printed result operations of a conflict, as JSON objects (their union is read by field).
fn conflict_result_ops(conflict: &ConflictState) -> EngineResult<Vec<Value>> {
    behavior_result_ops(
        &conflict.behavior_id,
        conflict.declaration_blanked_at_reveal.unwrap_or(false),
    )
}

fn behavior_result_ops(behavior_id: &str, blanked: bool) -> EngineResult<Vec<Value>> {
    if blanked {
        return Ok(Vec::new());
    }
    let behavior = get_behavior(Some(behavior_id))?;
    let Some(rule) = behavior
        .as_ref()
        .and_then(|behavior| behavior.conflict.as_ref())
    else {
        return Ok(Vec::new());
    };
    rule.on_win
        .iter()
        .flatten()
        .chain(rule.on_lose.iter().flatten())
        .chain(
            rule.win_margin_ops
                .iter()
                .flat_map(|margin| margin.ops.iter()),
        )
        .map(|op| {
            serde_json::to_value(op)
                .map_err(|error| EngineError::InvalidContent(format!("effect op: {error}")))
        })
        .collect()
}

/// A JSON number field read as JavaScript would compare it (`undefined > 0` is false).
fn json_number(value: &Value, field: &str) -> Option<f64> {
    value.get(field).and_then(Value::as_f64)
}

// ts: conflictCanLowerTensions (conflict-outcomes.ts)
pub(crate) fn conflict_can_lower_tensions(conflict: &ConflictState) -> EngineResult<bool> {
    Ok(conflict_result_ops(conflict)?.iter().any(|op| {
        match op.get("op").and_then(Value::as_str) {
            Some("halveMutualTensionWithTarget") => true,
            Some("adjustTension" | "adjustTensionFromTargetRace"
                | "adjustTensionBetweenFactions" | "adjustMutualTensionWithRace") => {
                json_number(op, "amount").is_some_and(|amount| amount < 0.0)
            }
            Some("councilVote") => ["pass", "fail", "always"].into_iter()
                .flat_map(|key| op.get("spec").and_then(|spec| spec.get(key))
                    .and_then(Value::as_array).into_iter().flatten())
                .any(|outcome| {
                    outcome.get("kind").and_then(Value::as_str) == Some("tensions")
                        && json_number(outcome, "amount").is_some_and(|amount| amount < 0.0)
                }),
            _ => false,
        }
    }))
}

// ts: conflictCanRewardFaction (conflict-outcomes.ts)
pub(crate) fn conflict_can_reward_faction(
    state: &MatchState, conflict: &ConflictState, seat: &str,
) -> EngineResult<bool> {
    use crate::model::{ConflictBehaviorRacialTreaty, ConflictBehaviorVerdict};
    if conflict.declaration_blanked_at_reveal == Some(true) {
        return Ok(false);
    }
    let behavior = get_behavior(Some(&conflict.behavior_id))?;
    let rule = behavior.as_ref().and_then(|behavior| behavior.conflict.as_ref());
    let actor = conflict.initiator_seat.as_str();
    let race = |seat: &str| state.factions.iter().find(|faction| faction.seat_id == seat)
        .map(|faction| faction.race.as_str());
    let faction_target = conflict.target_faction_seat.as_deref();
    let target_race = conflict.target_race.as_deref().or_else(|| faction_target.and_then(race));
    if let Some(rule) = rule {
        if rule.late_conflict_kind == Some(ConflictBehaviorLateConflictKind::Machine)
            || (seat == actor && (
                rule.racial_fleet_skirmish == Some(true)
                    || rule.limited_strike == Some(true)
                    || rule.knowledge_power_choice == Some(true)
                    || rule.targeted_resolution == Some(ConflictBehaviorTargetedResolution::Serendipity)
                    || rule.elder_target_reward.as_ref().is_some_and(|reward| reward.gain.0 > 0.0)
                    || rule.verdict.is_some()))
            || rule.reward_unique_leading_side_influence.is_some_and(|amount| amount.0 > 0.0)
            || rule.reward_support_extremes.as_ref().is_some_and(|reward| reward.gain.0 > 0.0)
        {
            return Ok(true);
        }
        if rule.gunboat_diplomacy == Some(true) {
            if seat == actor {
                return Ok(true);
            }
            if let Some(race) = race(seat)
                && Some(race) == target_race
                && (!state.civil_war_races.iter().any(|entry| entry == race) || Some(seat) == faction_target)
            {
                return Ok(true);
            }
        }
    }
    let target = faction_target.or_else(|| {
        conflict.target_card_id.as_ref().or(conflict.target_location_id.as_ref())
            .and_then(|id| state.instances.get(id))
            .filter(|card| card.uncontrolled_global != Some(true))
            .map(|card| card.controller_seat.as_str())
    });
    let is_target = Some(seat) == target;
    if (conflict.war && conflict.target_location_id.is_none() && target.is_some() && seat == actor)
        || rule.is_some_and(|rule| {
            ((rule.exchange_outcome_influence == Some(true)
                || rule.racial_treaty == Some(ConflictBehaviorRacialTreaty::Alliance))
                && (seat == actor || is_target))
                || (rule.verdict == Some(ConflictBehaviorVerdict::SaberRattling) && is_target)
        })
    {
        return Ok(true);
    }
    let transfer_target = target.or_else(|| state.factions.iter()
        .find(|faction| faction.seat_id != actor && !faction.eliminated)
        .map(|faction| faction.seat_id.as_str()));
    Ok(conflict_result_ops(conflict)?.iter().any(|op| {
        let positive = json_number(op, "amount").is_some_and(|amount| amount > 0.0);
        match op.get("op").and_then(Value::as_str) {
            Some("gainInfluence" | "gainInfluenceIfRatingBelow" | "transferInfluenceFromTarget") => {
                positive && seat == actor
            }
            Some("transferInfluence") => positive && Some(seat) == transfer_target,
            Some("gainInfluenceOtherFactionsOfTargetRace") => {
                positive && !is_target && race(seat) == target.and_then(race)
            }
            Some("councilVote") => ["pass", "fail", "always"].into_iter()
                .flat_map(|key| op.get("spec").and_then(|spec| spec.get(key))
                    .and_then(Value::as_array).into_iter().flatten())
                .any(|outcome| {
                    let recipient = match outcome.get("kind").and_then(Value::as_str) {
                        Some("actorInfluence") => Some(actor),
                        Some("targetInfluence") => target,
                        _ => None,
                    };
                    recipient == Some(seat) && json_number(outcome, "amount").is_some_and(|amount| amount > 0.0)
                }),
            _ => false,
        }
    }))
}

// ts: conflictCanChangeBabylon (conflict-outcomes.ts)
pub(crate) fn conflict_can_change_babylon(
    conflict: &ConflictState,
    gain: bool,
) -> EngineResult<bool> {
    behavior_can_change_babylon(
        &conflict.behavior_id,
        conflict.declaration_blanked_at_reveal.unwrap_or(false),
        gain,
    )
}

/// ts: `conflictCanChangeBabylon({behaviorId}, ...)`, which reads nothing else of the conflict.
pub(crate) fn behavior_can_change_babylon(
    behavior_id: &str,
    blanked: bool,
    gain: bool,
) -> EngineResult<bool> {
    let behavior = get_behavior(Some(behavior_id))?;
    let policy = behavior
        .as_ref()
        .and_then(|behavior| behavior.conflict.as_ref());
    let late = policy.and_then(|policy| policy.late_conflict_kind);
    if !blanked {
        if (!gain && late == Some(ConflictBehaviorLateConflictKind::Raid))
            || (gain && late == Some(ConflictBehaviorLateConflictKind::Machine))
        {
            return Ok(true);
        }
        let cosmic = policy.and_then(|policy| policy.cosmic_outcome);
        if !gain
            && matches!(
                cosmic,
                Some(
                    ConflictBehaviorCosmicOutcome::AttackBabylon
                        | ConflictBehaviorCosmicOutcome::Fusion
                )
            )
        {
            return Ok(true);
        }
        if !gain
            && policy.and_then(|policy| policy.targeted_resolution)
                == Some(ConflictBehaviorTargetedResolution::Dogfight)
        {
            return Ok(true);
        }
        if !gain
            && policy.is_some_and(|policy| {
                policy.limited_strike.unwrap_or(false) || policy.gunboat_diplomacy.unwrap_or(false)
            })
        {
            return Ok(true);
        }
        if !gain
            && policy
                .and_then(|policy| policy.lose_babylon_influence_per_win_margin)
                .is_some_and(|amount| amount.0 > 0.0)
        {
            return Ok(true);
        }
    }
    for op in behavior_result_ops(behavior_id, blanked)? {
        let kind = op.get("op").and_then(Value::as_str);
        let positive = |field: &str| json_number(&op, field).is_some_and(|amount| amount > 0.0);
        let answer = match kind {
            Some("gainBabylonInfluence") => gain && positive("amount"),
            Some("loseBabylonInfluence") => !gain && positive("amount"),
            Some("councilVote") => {
                let spec = op.get("spec");
                let list = |name: &str| {
                    spec.and_then(|spec| spec.get(name))
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                };
                list("pass")
                    .chain(list("fail"))
                    .chain(list("always"))
                    .any(|outcome| {
                        outcome.get("kind").and_then(Value::as_str) == Some("babylon")
                            && json_number(outcome, "amount").is_some_and(|amount| {
                                if gain { amount > 0.0 } else { amount < 0.0 }
                            })
                    })
            }
            _ => false,
        };
        if answer {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `[...new Set(values)]` of strings, first occurrences in order.
pub(crate) fn unique_strings<'v>(values: impl IntoIterator<Item = &'v str>) -> Vec<&'v str> {
    let mut seen: Vec<&str> = Vec::new();
    for value in values {
        if !seen.contains(&value) {
            seen.push(value);
        }
    }
    seen
}

/// `/\b<word>\b/i.test(text)` for a word the helper can match exactly: ASCII word characters and
/// inner spaces. Anything else would need a regular-expression engine and has no answer here.
pub(crate) fn word_in(text: &str, word: &str) -> EngineResult<bool> {
    let plain = !word.is_empty()
        && word
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b' ')
        && word.as_bytes().first().is_some_and(|byte| *byte != b' ')
        && word.as_bytes().last().is_some_and(|byte| *byte != b' ');
    if !plain {
        return Err(EngineError::Unsupported(
            "stats: a word pattern with special characters",
        ));
    }
    Ok(js::contains_word_ignore_ascii_case(text, word))
}

/// The slice of `AbilityWhileBonus` and `MilitaryWhileBonus` that `whileBonusApplies` reads.
#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct WhileBonus<'b> {
    pub role: Option<SupportOrOpposeOrAny>,
    pub conflict_type: Option<&'b str>,
    pub targets_controller: bool,
    pub targets_faction_only: bool,
    pub targets_location: bool,
    pub controller_targeted_without_participation: bool,
    pub self_is_conflict_target: bool,
    pub while_at_war: bool,
    pub while_leading: bool,
    pub leading_fleet_race: Option<&'b str>,
    pub leading_fleet_trait: Option<&'b str>,
    pub leading_fleet_name: Option<&'b str>,
    pub leading_fleet_role: Option<SupportOrOpposeOrAny>,
    pub while_initiator_is_controller: bool,
    pub conflict_bold_trait: Option<&'b str>,
    pub any_participation_role: bool,
}

/// Truthy optional strings: `bonus.x` is tested with `!bonus.x` / `bonus.x &&`.
fn truthy(value: Option<&String>) -> Option<&str> {
    value.map(String::as_str).filter(|text| !text.is_empty())
}

impl<'b> WhileBonus<'b> {
    pub(crate) fn from_ability(bonus: &'b AbilityWhileBonus) -> Self {
        WhileBonus {
            role: bonus.role,
            conflict_type: truthy(bonus.conflict_type.as_ref()),
            targets_controller: bonus.targets_controller.unwrap_or(false),
            targets_faction_only: bonus.targets_faction_only.unwrap_or(false),
            targets_location: bonus.targets_location.unwrap_or(false),
            controller_targeted_without_participation: false,
            self_is_conflict_target: bonus.self_is_conflict_target.unwrap_or(false),
            while_at_war: bonus.while_at_war.unwrap_or(false),
            while_leading: bonus.while_leading.unwrap_or(false),
            leading_fleet_race: truthy(bonus.leading_fleet_race.as_ref()),
            leading_fleet_trait: truthy(bonus.leading_fleet_trait.as_ref()),
            leading_fleet_name: truthy(bonus.leading_fleet_name.as_ref()),
            leading_fleet_role: bonus.leading_fleet_role,
            while_initiator_is_controller: bonus.while_initiator_is_controller.unwrap_or(false),
            conflict_bold_trait: truthy(bonus.conflict_bold_trait.as_ref()),
            any_participation_role: bonus.any_participation_role.unwrap_or(false),
        }
    }

    pub(crate) fn from_military(bonus: &'b MilitaryWhileBonus) -> Self {
        WhileBonus {
            role: bonus.role,
            conflict_type: truthy(bonus.conflict_type.as_ref()),
            targets_controller: bonus.targets_controller.unwrap_or(false),
            targets_location: bonus.targets_location.unwrap_or(false),
            controller_targeted_without_participation: bonus
                .controller_targeted_without_participation
                .unwrap_or(false),
            ..WhileBonus::default()
        }
    }
}

impl<'a> Reader<'a> {
    /// stats.hasCharacterTrait when optional state/catalog arguments are omitted.
    /// That TypeScript form reads only the supplied printing and physical-card suppressions.
    pub(crate) fn has_static_character_trait(
        &self,
        card: &CardInstance,
        definition: &CardDefinition,
        r#trait: &str,
    ) -> bool {
        let definition = card
            .copied_card
            .as_ref()
            .filter(|copy| {
                copy.generation == card.entry_generation && copy.scope != CardInstanceCopiedCardScope::Text
            })
            .map_or(definition, |copy| &copy.definition);
        if card.converted_card_type.is_some() || definition.primary_type != CardType::Character {
            return false;
        }
        let lower = r#trait.to_lowercase();
        if ["lord", "lady", "minister", "prime minister"].contains(&lower.as_str())
            && js::contains_word_ignore_ascii_case(&definition.name, r#trait)
        {
            return true;
        }
        if lower == "senator" {
            let name = definition.name.as_bytes();
            if name.get(..7).is_some_and(|head| head.eq_ignore_ascii_case(b"senator"))
                && name.get(7).is_none_or(|byte| !(byte.is_ascii_alphanumeric() || *byte == b'_'))
            {
                return true;
            }
        }
        let bold: Vec<&str> = definition.bold_traits.iter().map(String::as_str).collect();
        let mut traits = definition.bold_traits.clone();
        traits.extend(definition.normalized_traits.iter().flatten().cloned());
        traits.extend(normalized_character_roles(
            definition.primary_type,
            definition.printed_race.as_deref(),
            &bold,
        ));
        traits.iter().any(|text| {
            let text = text.to_lowercase();
            !card.suppressed_bold_traits
                .iter()
                .any(|suppressed| suppressed.to_lowercase() == text)
                && text.contains(&lower)
        })
    }

    /// `effectiveCatalogDefinition(catalog, card, state)!`, which TypeScript dereferences.
    pub(crate) fn definition_of(
        &self,
        card: &'a CardInstance,
    ) -> EngineResult<Cow<'a, CardDefinition>> {
        self.effective_catalog_definition(card)?
            .ok_or_else(missing_definition)
    }

    /// `getBehavior(definition.behaviorRefsByRuleset[rulesetId])`.
    pub(crate) fn definition_behavior(
        &self,
        definition: &CardDefinition,
    ) -> EngineResult<Option<BehaviorCow>> {
        get_behavior(
            definition
                .behavior_refs_by_ruleset
                .get(&self.state.manifest.ruleset_id)
                .map(String::as_str),
        )
    }

    /// `getBehavior(definition.behaviorRefsByRuleset[rulesetId] ?? Object.values(definition.behaviorRefsByRuleset)[0])`.
    pub(crate) fn definition_behavior_or_first(
        &self,
        definition: &CardDefinition,
    ) -> EngineResult<Option<BehaviorCow>> {
        let reference = definition
            .behavior_refs_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .or_else(|| definition.behavior_refs_by_ruleset.values().next());
        get_behavior(reference.map(String::as_str))
    }

    /// `getBehavior(effectiveCatalogDefinition(catalog, card, state)!.behaviorRefsByRuleset[rulesetId])`.
    pub(crate) fn strict_behavior(
        &self,
        card: &'a CardInstance,
    ) -> EngineResult<Option<BehaviorCow>> {
        let definition = self.definition_of(card)?;
        self.definition_behavior(&definition)
    }

    // ts: hasCharacterTrait (stats.ts)
    /// R2 Oversight Committee, 30 Nov 1999: Senator Young qualifies by his title. Without a card,
    /// the definition's printed and normalized traits are read.
    pub(crate) fn has_character_trait(
        &self,
        card: Option<&'a CardInstance>,
        definition: &CardDefinition,
        r#trait: &str,
    ) -> EngineResult<bool> {
        let definition = match card {
            Some(card) => self.effective_instance_definition(card, definition)?,
            None => Cow::Borrowed(definition),
        };
        // `convertedCardType` is never "character", so a converted card is not a character.
        let character = match card.and_then(|card| card.converted_card_type) {
            Some(_) => false,
            None => definition.primary_type == CardType::Character,
        };
        if !character {
            return Ok(false);
        }
        let lower = r#trait.to_lowercase();
        if ["lord", "lady", "minister", "prime minister"].contains(&lower.as_str())
            && js::contains_word_ignore_ascii_case(&definition.name, r#trait)
        {
            return Ok(true);
        }
        if lower == "senator" {
            let name = definition.name.as_bytes();
            let starts = name
                .get(..7)
                .is_some_and(|head| head.eq_ignore_ascii_case(b"senator"))
                && name
                    .get(7)
                    .is_none_or(|byte| !(byte.is_ascii_alphanumeric() || *byte == b'_'));
            if starts {
                return Ok(true);
            }
        }
        let traits = match card {
            Some(card) => self.effective_traits(card, &definition)?,
            None => {
                let bold: Vec<&str> = definition.bold_traits.iter().map(String::as_str).collect();
                let mut all = definition.bold_traits.clone();
                all.extend(definition.normalized_traits.iter().flatten().cloned());
                all.extend(normalized_character_roles(
                    definition.primary_type,
                    definition.printed_race.as_deref(),
                    &bold,
                ));
                all
            }
        };
        let suppressed: &[String] = card.map_or(&[], |card| card.suppressed_bold_traits.as_slice());
        Ok(traits.iter().any(|text| {
            let text = text.to_lowercase();
            !suppressed.iter().any(|entry| entry.to_lowercase() == text) && text.contains(&lower)
        }))
    }

    // ts: effectiveRace (stats.ts)
    pub(crate) fn effective_race(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
    ) -> EngineResult<Option<String>> {
        let definition = self.effective_instance_definition(card, definition)?;
        Ok(self
            .effective_loyalties(card, &definition)?
            .into_iter()
            .next()
            .flatten())
    }

    /// `cardLoyalTo(card, definition, race)` where `race` may be undefined (never loyal).
    pub(crate) fn loyal_to_race(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
        race: Option<&str>,
    ) -> EngineResult<bool> {
        match race {
            Some(race) => self.card_loyal_to(card, definition, Some(race)),
            None => Ok(false),
        }
    }

    // ts: fleetMatchesLeadingFilters (stats.ts)
    fn fleet_matches_leading_filters(
        &self,
        fleet: &'a CardInstance,
        bonus: &WhileBonus<'_>,
    ) -> EngineResult<bool> {
        let Some(definition) = self.effective_catalog_definition(fleet)? else {
            return Ok(false);
        };
        if bonus
            .leading_fleet_name
            .is_some_and(|name| definition.name != name)
        {
            return Ok(false);
        }
        if let Some(race) = bonus.leading_fleet_race
            && !self.card_loyal_to(fleet, &definition, Some(race))?
        {
            return Ok(false);
        }
        if let Some(r#trait) = bonus.leading_fleet_trait {
            let needle = r#trait.to_lowercase();
            if !definition
                .bold_traits
                .iter()
                .any(|entry| entry.to_lowercase().contains(&needle))
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: conflictHasBoldTrait (stats.ts)
    fn conflict_has_bold_trait(
        &self,
        conflict: &'a ConflictState,
        r#trait: &str,
    ) -> EngineResult<bool> {
        let needle = r#trait.to_lowercase();
        if let Some(id) = conflict
            .card_instance_id
            .as_deref()
            .filter(|id| !id.is_empty())
            && let Some(instance) = self.state.instances.get(id)
            && let Some(definition) = self.effective_catalog_definition(instance)?
            && definition
                .bold_traits
                .iter()
                .any(|entry| entry.to_lowercase().contains(&needle))
        {
            return Ok(true);
        }
        Ok(false)
    }

    // ts: whileBonusApplies (stats.ts)
    pub(crate) fn while_bonus_applies(
        &self,
        card: &'a CardInstance,
        bonus: &WhileBonus<'_>,
    ) -> EngineResult<bool> {
        let state = self.state;
        if bonus.while_at_war && !controller_at_war(state, &card.controller_seat) {
            return Ok(false);
        }
        let live: Vec<&'a ConflictState> = state
            .conflicts
            .iter()
            .filter(|conflict| live_conflict(conflict))
            .collect();
        if bonus.while_leading {
            for fleet_id in led_fleet_ids(state, card) {
                let Some(fleet) = state.instances.get(fleet_id) else {
                    continue;
                };
                if fleet.neutralized || !self.fleet_matches_leading_filters(fleet, bonus)? {
                    continue;
                }
                if bonus.role.is_none()
                    && bonus.leading_fleet_role.is_none()
                    && bonus.conflict_type.is_none()
                    && !bonus.targets_controller
                    && !bonus.targets_location
                    && !bonus.while_initiator_is_controller
                {
                    return Ok(true);
                }
                for conflict in &live {
                    if bonus
                        .conflict_type
                        .is_some_and(|kind| conflict.r#type != kind)
                    {
                        continue;
                    }
                    if bonus.targets_faction_only
                        && conflict.target_faction_seat.as_deref()
                            != Some(card.controller_seat.as_str())
                        && !pair_targets_include(conflict, &card.controller_seat)
                    {
                        continue;
                    }
                    if bonus.targets_controller
                        && !conflict_targets_controller(state, conflict, &card.controller_seat)
                    {
                        continue;
                    }
                    if bonus.targets_location
                        && !js::truthy_str(conflict.target_location_id.as_deref())
                    {
                        continue;
                    }
                    if bonus.while_initiator_is_controller
                        && conflict.initiator_seat != card.controller_seat
                    {
                        continue;
                    }
                    let commitment = conflict.commitments.iter().find(|entry| {
                        entry.instance_id == fleet.id
                            && entry.role != CommitmentRole::Leader
                            && same_entry(entry.entry_generation, fleet)
                            && action_active(state, entry.card_action_id.as_deref())
                    });
                    let Some(commitment) = commitment else {
                        continue;
                    };
                    if bonus.leading_fleet_role == Some(SupportOrOpposeOrAny::Support)
                        && commitment.role != CommitmentRole::Support
                    {
                        continue;
                    }
                    if bonus.leading_fleet_role == Some(SupportOrOpposeOrAny::Oppose)
                        && commitment.role != CommitmentRole::Oppose
                    {
                        continue;
                    }
                    return Ok(true);
                }
            }
            return Ok(false);
        }
        if bonus.while_at_war
            && bonus.role.is_none()
            && bonus.conflict_type.is_none()
            && !bonus.targets_controller
            && !bonus.targets_location
            && !bonus.self_is_conflict_target
            && !bonus.controller_targeted_without_participation
            && !bonus.while_initiator_is_controller
        {
            return Ok(true);
        }
        for conflict in &live {
            if bonus
                .conflict_type
                .is_some_and(|kind| conflict.r#type != kind)
            {
                continue;
            }
            if bonus.targets_faction_only
                && conflict.target_faction_seat.as_deref() != Some(card.controller_seat.as_str())
                && !pair_targets_include(conflict, &card.controller_seat)
            {
                continue;
            }
            if let Some(r#trait) = bonus.conflict_bold_trait
                && !self.conflict_has_bold_trait(conflict, r#trait)?
            {
                continue;
            }
            if bonus.targets_controller
                && !conflict_targets_controller(state, conflict, &card.controller_seat)
            {
                continue;
            }
            if bonus.targets_location && !js::truthy_str(conflict.target_location_id.as_deref()) {
                continue;
            }
            if bonus.self_is_conflict_target
                && conflict.target_card_id.as_deref() != Some(card.id.as_str())
            {
                continue;
            }
            if bonus.while_initiator_is_controller
                && conflict.initiator_seat != card.controller_seat
            {
                continue;
            }
            if bonus.controller_targeted_without_participation {
                if conflict_targets_controller(state, conflict, &card.controller_seat) {
                    return Ok(true);
                }
                continue;
            }
            if bonus.self_is_conflict_target {
                return Ok(true);
            }
            let commitment = conflict.commitments.iter().find(|entry| {
                if entry.instance_id != card.id {
                    return false;
                }
                if !same_entry(entry.entry_generation, card)
                    || !action_active(state, entry.card_action_id.as_deref())
                {
                    return false;
                }
                if bonus.any_participation_role {
                    if entry.role == CommitmentRole::Leader {
                        let led = led_fleet_ids(state, card);
                        return match entry
                            .leading_fleet_id
                            .as_deref()
                            .filter(|id| !id.is_empty())
                        {
                            Some(id) => led.contains(&id),
                            None => led.iter().any(|id| {
                                conflict.commitments.iter().any(|other| {
                                    other.instance_id == *id && other.role != CommitmentRole::Leader
                                })
                            }),
                        };
                    }
                    return true;
                }
                entry.role != CommitmentRole::Leader
            });
            let Some(commitment) = commitment else {
                continue;
            };
            if bonus.role == Some(SupportOrOpposeOrAny::Support)
                && commitment.role != CommitmentRole::Support
            {
                continue;
            }
            if bonus.role == Some(SupportOrOpposeOrAny::Oppose)
                && commitment.role != CommitmentRole::Oppose
            {
                continue;
            }
            return Ok(true);
        }
        Ok(false)
    }

    // ts: sameSideFleetPeers (stats.ts)
    /// Participants on a binary side, or the same chosen multi-side, independent of controller.
    pub(crate) fn same_side_fleet_peers(
        &self,
        source: &'a CardInstance,
    ) -> EngineResult<Vec<&'a CardInstance>> {
        let state = self.state;
        let behavior = self.card_behavior(source)?;
        let Some(spec) = behavior
            .as_ref()
            .and_then(|behavior| behavior.fleet.as_ref()?.same_side_fleet_aura.as_ref())
        else {
            return Ok(Vec::new());
        };
        if source.neutralized || !active(source) || self.card_text_blanked(source)? {
            return Ok(Vec::new());
        }
        let mut result: Vec<&'a CardInstance> = Vec::new();
        for conflict in &state.conflicts {
            if !live_conflict(conflict) || conflict.r#type != spec.conflict_type {
                continue;
            }
            let valid: Vec<_> = conflict
                .commitments
                .iter()
                .filter(|entry| {
                    state.instances.get(&entry.instance_id).is_some_and(|card| {
                        active(card)
                            && same_entry(entry.entry_generation, card)
                            && action_active(state, entry.card_action_id.as_deref())
                    })
                })
                .collect();
            let Some(own) = valid.iter().find(|entry| {
                entry.instance_id == source.id
                    && matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose)
            }) else {
                continue;
            };
            let side = |entry: &Commitment| -> String {
                if conflict.multi_side {
                    entry.side_seat.clone()
                } else if entry.role != CommitmentRole::Oppose
                    && (entry.role == CommitmentRole::Support
                        || entry.side_seat == conflict.initiator_seat)
                {
                    "support".to_owned()
                } else {
                    "opposition".to_owned()
                }
            };
            let own_side = side(own);
            for entry in &valid {
                let Some(peer) = state.instances.get(&entry.instance_id) else {
                    continue;
                };
                if peer.id == source.id
                    || !matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose)
                    || peer.neutralized
                {
                    continue;
                }
                let definition = self.definition_of(peer)?;
                if definition.primary_type == CardType::Fleet
                    && self.card_loyal_to(peer, &definition, Some(&spec.race))?
                    && side(entry) == own_side
                {
                    // `Map.set` keeps the first insertion position of a key.
                    if !result.iter().any(|card| card.id == peer.id) {
                        result.push(peer);
                    }
                }
            }
        }
        Ok(result)
    }

    // ts: activeIsaAftermaths (stats.ts)
    pub(crate) fn active_isa_aftermaths(
        &self,
        kind: BehaviorIsaAftermathPolicy,
    ) -> EngineResult<Vec<&'a CardInstance>> {
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if !source.active_isa_aftermath_policy.unwrap_or(false)
                || source.zone != ZoneName::Support
                || source.face_down
                || self.card_text_blanked(source)?
            {
                continue;
            }
            let policy = self
                .card_behavior(source)?
                .and_then(|behavior| behavior.isa_aftermath_policy);
            if policy == Some(kind) {
                sources.push(source);
            }
        }
        Ok(sources)
    }
}
