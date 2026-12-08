//! The activation loop of `Engine.collectActionOptions`: every card whose activated ability may be
//! offered (gameplay spine, milestone 18).
//!
//! The legality of an activation is translated only for the ability fields and effect ops listed in
//! [`SUPPORTED_KEYS`] and [`SUPPORTED_OPS`]. A [`Supported`] ability is the proof that one carries
//! nothing else, and every target check takes it, so an untranslated clause of
//! `activatedTargetLegal` cannot be skipped. The option previews are not translated: an option
//! that TypeScript would give one is refused by name.

use super::ability_payment::ability_payment;
use super::error::guard_named;
use super::{
    CharacterPaymentContext, Engine,
    action_options::{Collected, activation_choices, activated_of, character_activated_choices},
    stat_reads::{conflict_can_change_babylon, conflict_targets_seat, led_fleet_ids},
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, controlled, faction},
};
use crate::model::{
    ContinuityCardPolicy, DirectedChangeRecordKind,
    AbilityName, ActivatedBehavior, ActivatedBehaviorOrderedDiscard, CardActionRecordBoost,
    ConflictState, ConflictStateStatus, EnhancementOrContingencyOrAftermath,
    SustainedBoostSpec, ActivatedBehaviorTarget, Behavior, CardInstance, CardType,
    IdentityClass, MarkName, NativeCharacterActionKind, SustainedBoostSpecKind, TurnRuleKind, ZoneName, js,
};
use serde_json::{Value, json};

/// The `ActivatedBehavior` fields whose effect on legality is translated (or that have none).
const SUPPORTED_KEYS: [&str; 82] = [
    "cancelWarOrCardConflict",
    "readyCharacterSelection",
    "supportStrengthAbility",
    "requireInfluenceRewardRace",
    "purgeFactionMarkCost",
    "rotateTargetAndPurgeMark",
    "optionalRestoreUpTo",
    "requireReadyTarget",
    "requireFactionEnhancement",
    "requireLeadingFleet",
    "requireFactionInfluenceReward",
    "fixedRewardSupport",
    "printedPayment",
    "requireConvertedType",
    "discardWhenCounterEmpty",
    "counterPayment",
    "conflictMustTargetController",
    "recentUnrestThisTurn",
    "requireRecentUnrestIncrease",
    "targetPassedSinceLastAction",
    "forbidAmbassadorTarget",
    "requireElderAboveBabylon",
    "minimumTargetPsi",
    "targetOtherZathras",
    "peaceTension",
    "choiceId",
    "label",
    "rotate",
    "allowRotated",
    "allowNeutralized",
    "target",
    "validateTargets",
    "anyPlayer",
    "ops",
    "influenceCost",
    "oncePerTurn",
    "loseInfluenceCost",
    "raiseTensionRace",
    "sustainedBoost",
    "fleetTargetAnyFaction",
    "excludeSelf",
    "targetPrintedRace",
    "requireTargetTrait",
    "discardSelf",
    "discardMatchingAftermaths",
    "requireCrusadePile",
    "targetEnhancedFactionFleet",
    "targetFleetRaces",
    "targetParticipantUsing",
    "chosenConflictStrength",
    "forbidOwnTarget",
    "requireTargetMark",
    "targetActorRace",
    "requireTargetInnerCircle",
    "targetSponsorshipAllowance",
    "targetNonAmbassadorCharacter",
    "requireTargetCurrentAbility",
    "requireTeep",
    "requireNeutralTeep",
    "targetTypes",
    "casteConversions",
    "drawKeepOrder",
    "selfDamageRestoreFloor",
    "requireConflictTrait",
    "babylonSupport",
    "orderedDiscard",
    "oncePerTurnGroup",
    "requireForeignConflictTargetingActor",
    "blankParticipantWeapons",
    "opsTargetSelf",
    "currentAbilityCost",
    "requireConflictIsBabylon4",
    "targetOtherPlayerConflict",
    "targetAttachedHost",
    "allowSelfFactionTarget",
    "targetNonIrrevocableEnhancement",
    "conflictTypes",
    "requireConflictBabylonLoss",
    "requireOtherControllerRaceRestrictedGroup",
    "pickTensionDestinationFaction",
    "conflictType",
    "signedDelta",
];

/// The effect ops that add no clause of their own to `activatedTargetLegal`, except
/// `repairPerBaseMilitary`, `removeNormalDamage`, `retrieveTopNamedDiscard`, `responseCard`
/// and a repairing `removeDamage`, whose clauses are translated.
const SUPPORTED_OPS: [&str; 64] = [
    "grantSpecialAttack",
    "readyWithdrawHost",
    "discardHalfTargetHand",
    "dealSevereDamage",
    "neutralizeTarget",
    "gainShadowInfluence",
    "restoreAppliedInfluence",
    "adjustUnrest",
    "gainVorlonInfluence",
    "schedulePowerBonus",
    "forceApplyInfluence",
    "filteredDeckSearch",
    "reduceAllAbilities",
    "boostNonZeroAbilities",
    "globalShadowPlayDiscount",
    "lowerRecentUnrest",
    "powerBonus",
    "grantTraitAttackResistance",
    "recoverZathras",
    "grantChaosPerRaceInfluence",
    "reduceConflictCharacterContribution",
    "rotateTarget",
    "suppressTextUntilEot",
    "turnRule",
    "shuffleDeck",
    "conflictStrength",
    "peaceTension",
    "grantAttackOutgoingBonus",
    "rotateTargetIfReady",
    "agendaRoundNeutralize",
    "protectFleetLeader",
    "protectFactionParticipantsWhenAttacked",
    "opposeConflictWithBabylon",
    "transformerSearch",
    "zathrasEffect",
    "addConstructionToken",
    "addMark",
    "bankSponsorshipDiscount",
    "continuousAbility",
    "damagePerTargetDoomAndLostAftermath",
    "dealDamage",
    "drawCards",
    "drawThenBottomHand",
    "drawCrusadeCards",
    "gainInfluence",
    "grantCombatRestriction",
    "participationPolicy",
    "reduceInfluencePerAttachedHostDestiny",
    "repairPerBaseMilitary",
    "retrieveTopNamedDiscard",
    "adjustTensionBetweenFactions",
    "cancelConflict",
    "cancelWarOrCardConflict",
    "continuityCard",
    "discardEnhancementReversibly",
    "gainBabylonInfluence",
    "grantAbilityConversion",
    "grantParticipantHalfDamage",
    "removeDamage",
    "removeNormalDamage",
    "responseCard",
    "reverseLastTensionChange",
    "reverseLastUnrestChange",
    "takeControl",
];

/// The `abilityDevelopmentPreview` fields: any other one means no development preview.
const DEVELOPMENT_KEYS: [&str; 6] = [
    "rotate",
    "target",
    "validateTargets",
    "sustainedBoost",
    "ops",
    "influenceCost",
];

/// An ability whose fields and ops are all translated.
#[derive(Clone, Copy)]
pub(super) struct Supported<'a> {
    pub(super) ability: &'a ActivatedBehavior,
    repairs_per_military: bool,
    /// A `removeDamage` with `repair`.
    repairs_damage: bool,
    /// A `responseCard` of kind `kulan`.
    needs_kulan_fleet: bool,
    calls_hope_vote: bool,
    /// A `responseCard` of kind `power-supreme`.
    needs_power_targets: bool,
    /// Galen stores a card from the acting seat's hand once per turn.
    needs_galen_storage: bool,
}

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition {
        Err(EngineError::Unsupported(path))
    } else {
        Ok(())
    }
}

fn ability_value(ability: &ActivatedBehavior) -> EngineResult<Value> {
    serde_json::to_value(ability)
        .map_err(|error| EngineError::Unrepresentable(format!("an activated ability: {error}")))
}

/// The condition-card activations whose cost and effect are translated; Kemmer's
/// location prompt is not.
pub(super) fn condition_activation(ability: &ActivatedBehavior) -> bool {
    super::sponsor_costs::js_name(&ability.condition_action).is_some_and(|kind| {
        !matches!(kind.as_str(), "quest" | "kemmer")
    })
}

/// An enhancement that has its host join a conflict (`directHostParticipation`).
pub(super) fn direct_host_activation(ability: &ActivatedBehavior) -> bool {
    ability.direct_host_participation == Some(true)
}

pub(super) fn quest_activation(ability: &ActivatedBehavior) -> bool {
    super::sponsor_costs::js_name(&ability.condition_action).as_deref() == Some("quest")
}

pub(super) fn quest_activation_op(ability: &ActivatedBehavior, op: &Value) -> bool {
    quest_activation(ability) && match op.get("op").and_then(Value::as_str) {
        Some("neutralizeTarget") => true,
        Some("grantTrait") => op.get("trait").and_then(Value::as_str) == Some("Techno-mage")
            && op.get("allowFleet").is_none(),
        _ => false,
    }
}

pub(super) fn abbut_conversion(ability: &ActivatedBehavior) -> bool {
    ability.choice_id.as_deref() == Some("conversion")
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.ops_target_self == Some(true)
        && ability.current_ability_cost.as_ref().is_some_and(|cost|
            cost.ability == AbilityName::Intrigue && cost.divisor.0 == 2.0)
        && matches!(ability.ops.as_slice(), [op] if op.op() == "grantAbilityConversion")
}

pub(super) fn abbut_inspection(ability: &ActivatedBehavior) -> bool {
    ability.choice_id.as_deref() == Some("inspect")
        && ability.target == ActivatedBehaviorTarget::Faction
        && ability.allow_self_faction_target == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object120(spec)]
            if spec.zone == crate::model::DeckOrHand::Deck
                && spec.amount.is_some_and(|amount| amount.0 == 10.0)
                && spec.deck_end == Some(crate::model::EffectOpObject120DeckEnd::Bottom)
                && spec.deck_owner == Some(crate::model::ActorOrTarget::Target)
                && spec.optional_other_player.is_none())
}

pub(super) fn centauri_hand_top_activation(ability: &ActivatedBehavior) -> bool {
    ability.target == ActivatedBehaviorTarget::Faction && ability.allow_self_faction_target == Some(true)
        && ability.rotate && ability.validate_targets == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object94(op)] if op.amount.0 == 3.0)
}

pub(super) fn ranger_reveal_activation(ability: &ActivatedBehavior) -> bool {
    ability.target == ActivatedBehaviorTarget::Faction
        && ability.allow_self_faction_target.is_none()
        && ability.rotate && ability.validate_targets == Some(true)
        && ability.influence_cost.is_some_and(|cost| cost.0 == 5.0)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object219(_)])
}

pub(super) fn lennan_repair(ability: &ActivatedBehavior) -> bool {
    ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.require_leading_fleet == Some(true)
        && ability.discard_self == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object121(spec)]
            if spec.leadership_multiplier.0 == 2.0)
}

pub(super) fn looking_ahead_inspection(ability: &ActivatedBehavior) -> bool {
    ability.require_faction_enhancement == Some(true)
        && ability.once_per_turn == Some(true)
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object17(spec)]
            if spec.amount.0 == 1.0 && spec.who == crate::model::ActorOrTarget::Actor)
}

pub(super) fn doctor_standard_healing(ability: &ActivatedBehavior) -> bool {
    ability.healing == Some(crate::model::ActivatedBehaviorHealing::Standard)
        && ability.target == ActivatedBehaviorTarget::Character
        && ability.any_player == Some(true)
        && ability.rotate
        && ability.validate_targets == Some(true)
        && ability.ops.is_empty()
}

pub(super) fn matheson_healing(ability: &ActivatedBehavior) -> bool {
    ability.healing == Some(crate::model::ActivatedBehaviorHealing::Normal)
        && ability.choose_normal_healing.is_some_and(|amount| amount.0 == 3.0)
        && ability.choice_id.as_deref() == Some("heal")
        && ability.target == ActivatedBehaviorTarget::Character
        && ability.require_target_trait.as_deref() == Some("Crusade")
        && ability.rotate && ability.validate_targets == Some(true)
        && ability.ops.is_empty()
}

pub(super) fn shal_mayan_ready(ability: &ActivatedBehavior) -> Option<&crate::model::ReadyActionSpec> {
    use crate::model::{EffectOp, ReadyActionSpec};
    let spec = ability.ready_action.as_ref()?;
    let [EffectOp::Object108(op)] = ability.ops.as_slice() else { return None };
    let expected = ReadyActionSpec {
        preserve: true, own: None, cost: None, withdraw: None, inner_circle: Some(true),
        other_controller: None, withdraw_only_conflict: None, no_repeat_only_conflict: None,
        no_repeat_conflict: Some(true), ban_previous_action: None,
    };
    (ability.rotate && ability.target == ActivatedBehaviorTarget::Character
        && ability.validate_targets == Some(true)
        && ability.influence_cost.is_some_and(|cost| cost.0 == 5.0)
        && op.spec == expected && *spec == expected).then_some(spec)
}

pub(super) fn sector_90_ready(ability: &ActivatedBehavior) -> Option<&crate::model::ReadyActionSpec> {
    use crate::model::{EffectOp, ReadyActionSpec, ReadyActionSpecCost};

    let spec = ability.ready_action.as_ref()?;
    let [EffectOp::Object108(op)] = ability.ops.as_slice() else { return None; };
    let expected = ReadyActionSpec {
        preserve: false, own: Some(true), cost: None, withdraw: None, inner_circle: None,
        other_controller: None, withdraw_only_conflict: None, no_repeat_only_conflict: None,
        no_repeat_conflict: None, ban_previous_action: None,
    };
    (ability.rotate && ability.validate_targets == Some(true)
        && ability.target == ActivatedBehaviorTarget::Group
        && op.spec == expected
        && *spec == (ReadyActionSpec { cost: Some(ReadyActionSpecCost::HalfPrintedCost), ..expected }))
        .then_some(spec)
}

pub(super) fn thug_mark_activation(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.validate_targets == Some(true)
        && ability.target == ActivatedBehaviorTarget::Character
        && ability.require_source_trait.as_deref() == Some("Nightwatch")
        && ability.require_target_trait.as_deref() == Some("Nightwatch")
        && ability.target_loyal_to_actor == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object37(op)]
            if op.mark == MarkName::Strife && op.amount.0 == 1.0)
}

pub(super) fn sniper_activation(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.validate_targets == Some(true)
        && ability.target == ActivatedBehaviorTarget::Character
        && ability.require_source_trait.as_deref() == Some("Nightwatch")
        && ability.influence_cost.is_some_and(|cost| cost.0 == 4.0)
        && ability.target_race_discount.as_ref().is_some_and(|discount| discount.foreign.0 == 1.0 && discount.war.0 == 1.0)
}

pub(super) fn second_squadron_activation(ability: &ActivatedBehavior) -> bool {
    ability.target_location_of_host_conflict == Some(true)
        && ability.target == ActivatedBehaviorTarget::AnyInPlay
        && ability.forbid_own_target == Some(true)
        && ability.rotate && ability.validate_targets == Some(true)
        && matches!(ability.ops.as_slice(), [op] if op.op() == "dealDamage")
}

pub(super) fn movekk_activation(ability: &ActivatedBehavior) -> bool {
    ability.target == ActivatedBehaviorTarget::AnyInPlay && ability.rotate
        && ability.validate_targets == Some(true)
        && ability.target_printed_race.as_deref() == Some("Shadow")
        && ability.current_ability_target.as_ref().is_some_and(|gate| {
            gate.source == AbilityName::Psi
                && gate.target == crate::model::AbilityActionSpecCompareTarget::Highest
                && gate.ready.is_none() && gate.non_ambassador.is_none()
        })
        && matches!(ability.ops.as_slice(), [op] if op.op() == "rotateTargetIfReady")
}

pub(super) fn hyach_matriarch_activation(ability: &ActivatedBehavior) -> bool {
    ability.target == ActivatedBehaviorTarget::Character && ability.rotate
        && ability.validate_targets == Some(true)
        && ability.current_ability_target.as_ref().is_some_and(|gate| {
            gate.source == AbilityName::Psi
                && gate.target == crate::model::AbilityActionSpecCompareTarget::Highest
                && gate.ready == Some(true) && gate.non_ambassador == Some(true)
        })
        && matches!(ability.ops.as_slice(), [op] if op.op() == "rotateTargetIfReady")
}

pub(super) fn gerontocracy_collection(ability: &ActivatedBehavior) -> bool {
    ability.choice_id.as_deref() == Some("wisdom") && ability.rotate
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && matches!(ability.ops.as_slice(), [op] if op.op() == "addWisdomTokens")
}

pub(super) fn nobody_psi_win_cost(ability: &ActivatedBehavior) -> bool {
    !ability.rotate && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::NoneValue && ability.validate_targets == Some(true)
        && ability.counter_payment.as_ref().is_some_and(|cost| cost.counter == "psi-win" && cost.amount.0 == 3.0)
        && matches!(ability.ops.as_slice(), [op] if op.op() == "gainInfluence")
}

pub(super) fn gerontocracy_spending(ability: &ActivatedBehavior) -> bool {
    matches!(ability.choice_id.as_deref(), Some("diplomacy" | "intrigue" | "leadership"))
        && !ability.rotate && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::Character
        && ability.require_target_species.as_deref() == Some("Hyach")
        && ability.counter_payment.as_ref().is_some_and(|cost| cost.counter == "wisdom" && cost.amount.0 == 5.0)
        && matches!(ability.ops.as_slice(), [op] if op.op() == "continuousAbility")
}

pub(super) fn lochley_support(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.require_conflict_trait.as_deref() == Some("Crusade")
        && ability.babylon_support == Some(true)
        && ability.validate_targets == Some(true)
        && ability.ops.is_empty()
}

pub(super) fn silent_majority_activation(ability: &ActivatedBehavior) -> bool {
    !ability.rotate
        && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::Character
        && ability.require_target_controlled == Some(true)
        && ability.require_target_multiple == Some(true)
        && ability.require_target_trait.as_deref() == Some("Nightwatch")
        && ability.validate_targets == Some(true)
        && ability.rotate_named_cost.as_ref().is_some_and(|cost| {
            cost.name.is_none() && cost.r#trait.as_deref() == Some("Nightwatch")
                && cost.r#type == CardType::Character
        })
        && ability.choice_id.is_none()
        && ability.influence_cost.is_none()
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object37(op)]
            if op.mark == MarkName::Strife && op.amount.0 == 1.0)
}

pub(super) fn stephen_healing(ability: &ActivatedBehavior) -> bool {
    ability.healing == Some(crate::model::ActivatedBehaviorHealing::Stephen)
        && ability.rotate
        && ability.validate_targets == Some(true)
        && ability.target == ActivatedBehaviorTarget::Character
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && match ability.choice_id.as_deref() {
            Some("heal") => !flag(ability.any_player) && !flag(ability.target_actor_ambassador_injured),
            Some("ambassador") => flag(ability.any_player) && flag(ability.target_actor_ambassador_injured),
            _ => false,
        }
}

// ts: Engine.activatedInfluenceCost, `otherPlayerInfluenceCost`
pub(super) fn foreign_activation_surcharge(
    actor: &str,
    source: &CardInstance,
    ability: &ActivatedBehavior,
) -> f64 {
    if actor == source.controller_seat {
        0.0
    } else {
        ability.other_player_influence_cost.map_or(0.0, |cost| cost.0)
    }
}

pub(super) fn medical_activation(ability: &ActivatedBehavior) -> bool {
    matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object122(op)]
        if ability.medical_service == Some(op.kind))
}

pub(super) fn shadow_medallion_search(ability: &ActivatedBehavior) -> bool {
    !ability.rotate
        && ability.any_player == Some(true)
        && ability.beneficiary_only == Some(true)
        && ability.allow_rotated == Some(true)
        && ability.discard_self == Some(true)
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.validate_targets == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object8(op)]
            if op.filter == crate::model::DeckSearchFilter::ShadowRequirement
                && op.selection == crate::model::FirstOrChoose::Choose
                && op.count.0 == 1.0 && op.reveal.is_none())
}

/// Jacob Redway: rotate a Senator to search for another version of a Human character.
pub(super) fn jacob_version_search(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.specialist_action == Some(crate::model::ActivatedBehaviorSpecialistAction::Jacob)
        && ability.require_source_trait.as_deref() == Some("Senator")
        && ability.rotate_named_cost.as_ref().is_some_and(|cost| {
            cost.r#trait.as_deref() == Some("Senator") && cost.r#type == CardType::Character && cost.name.is_none()
        })
        && ability.target == ActivatedBehaviorTarget::ControlledCharacter
        && ability.target_printed_race.as_deref() == Some("Human")
        && ability.validate_targets == Some(true)
        && ability.influence_cost.is_none()
        && ability.ops.is_empty()
}

/// Non-Aligned Aide: pay printed Diplomacy to add support to a conflict it could support.
pub(super) fn aide_support(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.validate_targets == Some(true)
        && ability.require_can_participate == Some(crate::model::SupportOrOppose::Support)
        && ability.printed_payment.is_some()
        && matches!(ability.ops.as_slice(), [op] if op.op() == "addConflictSupport")
}

/// Now He's Ready: buy out the ongoing promotion of the attached host.
pub(super) fn promotion_buyout(ability: &ActivatedBehavior) -> bool {
    !ability.rotate
        && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.validate_targets == Some(true)
        && ability.deck_service == Some(crate::model::ActivatedBehaviorDeckService::PromotionBuyout)
        && ability.ops.is_empty()
}

/// Rule By the Masses: rotate to promote a Non-Aligned species ambassador for free.
pub(super) fn species_promotion(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::ControlledCharacter
        && ability.validate_targets == Some(true)
        && ability.influence_cost.is_none()
        && ability.deck_service == Some(crate::model::ActivatedBehaviorDeckService::SpeciesPromotion)
        && matches!(ability.ops.as_slice(), [op] if op.op() == "promoteTargetToInnerCircle")
}

/// Rule By the Masses: rotate and remove the agenda to draw one card per species in play.
pub(super) fn species_draw(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.validate_targets == Some(true)
        && ability.influence_cost.is_none()
        && ability.deck_service == Some(crate::model::ActivatedBehaviorDeckService::SpeciesDraw)
        && ability.ops.is_empty()
}

/// United We Stand: oppose a conflict that targets the actor with the unity counters.
pub(super) fn unity_opposition(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.validate_targets == Some(true)
        && ability.conflict_must_target_controller == Some(true)
        && ability.opposition_only == Some(true)
        && ability.deck_service == Some(crate::model::ActivatedBehaviorDeckService::UnityOpposition)
        && ability.ops.is_empty()
}

/// The Corps is Father: a beneficiary's free deck search with an empty op list.
pub(super) fn corps_father_search(ability: &ActivatedBehavior) -> bool {
    !ability.rotate
        && ability.allow_rotated == Some(true)
        && ability.any_player == Some(true)
        && ability.beneficiary_only == Some(true)
        && ability.attached_host_beneficiary == Some(true)
        && ability.corps_father_search == Some(true)
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.ops.is_empty()
}

/// G'Kar the Prophet: rotate so that no faction may attack your characters of the race while he
/// stays rotated.
pub(super) fn faction_attack_ward(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.validate_targets == Some(true)
        && ability.faction_attack_ward_race.as_deref().is_some_and(|race| !race.is_empty())
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && ability.choice_id.is_none()
}

/// Emperor Refa: rotate to return a face-down contingency of another faction to the top of its
/// controller's deck.
pub(super) fn refa_return_contingency(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::AnyInPlay
        && ability.validate_targets == Some(true)
        && ability.hidden_card_action == Some(crate::model::ActivatedBehaviorHiddenCardAction::ReturnContingency)
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && ability.choice_id.is_none()
}

/// Psi Spies: rotate with teeps whose Psi beats the target faction to inspect a face-down contingency.
pub(super) fn psi_spies_inspection(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::AnyInPlay
        && ability.validate_targets == Some(true)
        && ability.contingency_inspection_teeps == Some(true)
        && ability.hidden_card_action.is_none()
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && ability.choice_id.is_none()
}

/// They're Killing Us: sponsor a Shadow War character or fleet before the Shadow War.
pub(super) fn killing_us_sponsorship(ability: &ActivatedBehavior) -> bool {
    ability.sponsor_shadow_war_card == Some(true)
        && ability.require_converted_type == Some(crate::model::EnhancementOrAftermath::Aftermath)
        && ability.require_faction_enhancement == Some(true)
        && !ability.rotate
        && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.validate_targets == Some(true)
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && ability.choice_id.is_none()
}

/// Trakis: pay 4 and rotate to guess a contingency's title, then look at it.
pub(super) fn trakis_guess_contingency(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::AnyInPlay
        && ability.validate_targets == Some(true)
        && ability.hidden_card_action == Some(crate::model::ActivatedBehaviorHiddenCardAction::GuessContingency)
        && ability.ops.is_empty()
        && ability.influence_cost.is_some_and(|cost| cost.0 == 4.0)
        && ability.choice_id.is_none()
}

/// The Tech: rotate to put a Techno-mage contingency or event from the discard pile under a pile.
pub(super) fn tech_mage_recovery(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.validate_targets == Some(true)
        && ability.deck_service == Some(crate::model::ActivatedBehaviorDeckService::MageRecovery)
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && ability.choice_id.is_none()
}

/// Reprogramming Team: rotate and pay to move an aftermath to another character you control.
pub(super) fn reprogram_activation(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::AnyInPlay
        && ability.validate_targets == Some(true)
        && ability.deck_service == Some(crate::model::ActivatedBehaviorDeckService::Reprogram)
        && ability.ops.is_empty()
        && ability.choice_id.is_none()
}

/// Ranger Strike Team: rotate a fleet you control for Babylon 5 influence per 5 Military.
pub(super) fn ranger_strike(ability: &ActivatedBehavior) -> bool {
    !ability.rotate
        && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::Fleet
        && ability.validate_targets == Some(true)
        && ability.rotate_target_cost == Some(true)
        && ability.policy_action == Some(crate::model::ActivatedBehaviorPolicyAction::RangerStrike)
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && ability.choice_id.is_none()
}

/// Forced Evolution: rotate, purge a Shadow mark and pay a weak fleet's printed cost to neutralize it.
pub(super) fn forced_evolution_neutralize(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.choice_id.as_deref() == Some("neutralize")
        && ability.target == ActivatedBehaviorTarget::Fleet
        && ability.fleet_target_any_faction == Some(true)
        && ability.military_below_shadow_influence == Some(true)
        && ability.require_defined_printed_cost == Some(true)
        && ability.pay_target_printed_cost == Some(true)
        && ability.pay_target_printed_cost_without_discount == Some(true)
        && ability.purge_faction_mark_cost.as_ref().is_some_and(|cost| cost.mark == MarkName::Shadow && cost.amount == 1)
        && ability.validate_targets == Some(true)
        && matches!(ability.ops.as_slice(), [op] if op.op() == "neutralizeTarget")
        && ability.influence_cost.is_none()
}

/// Shadow Aid: purge two Shadow marks to boost a fleet supporting a war conflict against a location.
pub(super) fn shadow_aid_boost(ability: &ActivatedBehavior) -> bool {
    !ability.rotate
        && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::Fleet
        && ability.fleet_target_any_faction == Some(true)
        && ability.target_supporting_war_location == Some(true)
        && ability.half_elder_fleet_boost.is_some()
        && ability.purge_faction_mark_cost.as_ref().is_some_and(|cost| cost.mark == MarkName::Shadow && cost.amount == 2)
        && ability.validate_targets == Some(true)
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && ability.choice_id.is_none()
}

/// Master of Deception: rotate to ready and withdraw its host from an intrigue conflict.
pub(super) fn deception_withdrawal(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.withdraw_host_conflict_type.is_some()
        && ability.validate_targets == Some(true)
        && matches!(ability.ops.as_slice(), [op] if op.op() == "readyWithdrawHost")
        && ability.influence_cost.is_none()
        && ability.choice_id.is_none()
}

/// Conquest Fleet: spend Chaos to negate an active Free Trade this turn.
pub(super) fn free_trade_negation(ability: &ActivatedBehavior) -> bool {
    !ability.rotate
        && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::State
        && ability.negate_free_trade_chaos.is_some()
        && ability.validate_targets == Some(true)
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && ability.choice_id.is_none()
}

/// Cynthia Torqueman: rotate to join several conflicts at once.
pub(super) fn cynthia_participation(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.multi_conflict_participation == Some(true)
        && ability.validate_targets == Some(true)
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && ability.choice_id.is_none()
        && ability.supplied_participation.is_none()
}

/// You Have a Destiny: rotate to purge a destiny or conspiracy mark and suppress a supporter.
pub(super) fn destiny_policy(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::CharacterOrFleet
        && ability.fleet_target_any_faction == Some(true)
        && ability.validate_targets == Some(true)
        && ability.policy_action == Some(crate::model::ActivatedBehaviorPolicyAction::Destiny)
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && ability.choice_id.is_none()
}

/// Racial Cooperation: apply influence to grant half of it to a faction of the same race.
pub(super) fn racial_cooperation_policy(ability: &ActivatedBehavior) -> bool {
    !ability.rotate
        && ability.any_player == Some(true)
        && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::Faction
        && ability.validate_targets == Some(true)
        && ability.policy_action == Some(crate::model::ActivatedBehaviorPolicyAction::RacialCooperation)
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && ability.choice_id.is_none()
}

/// Suarez: rotate to rotate a group and blank it until it readies.
pub(super) fn suarez_group_blank(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::Group
        && ability.validate_targets == Some(true)
        && ability.specialist_action == Some(crate::model::ActivatedBehaviorSpecialistAction::Suarez)
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && ability.choice_id.is_none()
}

pub(super) fn lethke_retains_top(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.validate_targets == Some(true)
        && ability.hidden_card_action == Some(crate::model::ActivatedBehaviorHiddenCardAction::RetainDeckTop)
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && ability.choice_id.is_none()
}

pub(super) fn lurkers_activation(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::AnyInPlay
        && ability.validate_targets == Some(true)
        && ability.target_participating_conflict_type.as_deref() == Some("intrigue")
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object42(op)] if !op.attack && op.amount.0 == 1.0)
}

pub(super) fn first_squadron_activation(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::Fleet
        && ability.fleet_target_any_faction == Some(true)
        && ability.forbid_own_target == Some(true)
        && ability.validate_targets == Some(true)
        && ability.target_shares_host_conflict == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object42(op)] if !op.attack && op.amount.0 == 1.0)
}

pub(super) fn naparishu_self_chaos(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object144(operation)]
            if operation.amount.0 == 1.0)
}

pub(super) fn jeffrey_tension_rule(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.validate_targets == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object119(op)]
            if op.kind == TurnRuleKind::AvertTension && op.next_turn.is_none()
                && op.race.as_deref() == Some("Human") && op.from_race.as_deref() == Some("Minbari"))
}

pub(super) fn deep_agent_draw_ban(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::Faction
        && ability.validate_targets == Some(true)
        && ability.influence_cost.is_some_and(|cost| cost.0 == 4.0)
        && ability.require_source_trait.as_deref() == Some("Nightwatch")
        && ability.target_foreign_faction_race == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object119(op)]
            if op.kind == TurnRuleKind::NoFreeDraws && op.next_turn.is_none()
                && op.race.is_none() && op.from_race.is_none())
}

pub(super) fn nejokk_opposition(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.validate_targets == Some(true)
        && ability.influence_cost.is_some_and(|cost| cost.0 == 3.0)
        && ability.conflict_initiator_marks.as_ref().is_some_and(|gate| {
            gate.mark == MarkName::Conspiracy && gate.minimum.0 == 3.0
        })
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object97(op)]
            if op.mark == MarkName::Conspiracy)
}

pub(super) fn underground_leader_opposition(ability: &ActivatedBehavior) -> bool {
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.validate_targets == Some(true)
        && ability.conflict_targets_non_corps_teep == Some(true)
        && ability.opposition_only == Some(true)
        && ability.ops.is_empty()
        && matches!(
            ability.chosen_conflict_strength.as_ref(),
            Some(crate::model::ActivatedBehaviorChosenConflictStrength::Object0(spec))
                if matches!(&spec.amount, crate::model::ActivatedBehaviorChosenConflictStrengthObject0Amount::Number(amount)
                    if amount.0 == 7.0)
        )
}

pub(super) fn milashi_suppression(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Character
        && ability.validate_targets == Some(true)
        && ability.require_opposing_own_conflict.as_deref() == Some("diplomacy")
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object226(_)])
}

pub(super) fn katai_ready(ability: &ActivatedBehavior) -> Option<&crate::model::ReadyActionSpec> {
    use crate::model::{EffectOp, ReadyActionSpec};
    let spec = ability.ready_action.as_ref()?;
    let [EffectOp::Object108(op)] = ability.ops.as_slice() else { return None; };
    let expected = ReadyActionSpec {
        preserve: true, own: Some(true), cost: None, withdraw: None, inner_circle: None,
        other_controller: None, withdraw_only_conflict: None, no_repeat_only_conflict: None,
        no_repeat_conflict: Some(true), ban_previous_action: None,
    };
    (!ability.rotate && ability.allow_rotated == Some(true) && ability.validate_targets == Some(true)
        && ability.target == ActivatedBehaviorTarget::Fleet
        && ability.target_attached_host == Some(true)
        && ability.influence_cost.is_some_and(|cost| cost.0 == 5.0)
        && op.spec == expected && *spec == expected)
        .then_some(spec)
}

pub(super) fn repeating_lasers_ready(ability: &ActivatedBehavior) -> Option<&crate::model::ReadyActionSpec> {
    use crate::model::{EffectOp, ReadyActionSpec};
    let spec = ability.ready_action.as_ref()?;
    let [EffectOp::Object108(op)] = ability.ops.as_slice() else { return None; };
    let expected = ReadyActionSpec {
        preserve: true, own: Some(true), cost: None, withdraw: Some(true), inner_circle: None,
        other_controller: None, withdraw_only_conflict: None, no_repeat_only_conflict: None,
        no_repeat_conflict: Some(true), ban_previous_action: None,
    };
    (ability.rotate && ability.validate_targets == Some(true)
        && ability.target == ActivatedBehaviorTarget::Fleet
        && ability.target_attached_host == Some(true)
        && ability.require_host_attack_this_turn == Some(true)
        && op.spec == expected && *spec == expected)
        .then_some(spec)
}

pub(super) fn med_lab_healing(ability: &ActivatedBehavior) -> bool {
    use crate::model::ActivatedBehaviorHealing as Healing;
    !ability.rotate && ability.any_player == Some(true) && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::Character && ability.validate_targets == Some(true)
        && ability.influence_cost.is_some_and(|cost| cost.0 == 6.0)
        && ability.healing_no_elder_marks == Some(true) && ability.ops.is_empty()
        && matches!(
            (ability.choice_id.as_deref(), ability.healing, ability.healing_ready_target),
            (Some("normal"), Some(Healing::Normal), Some(true))
                | (Some("severe"), Some(Healing::Severe), None)
        )
}

// Dr. Sarah Chambers: rotate to remove all normal damage, one severe damage, or to unneutralize
// a character with no severe damage, on your own characters.
pub(super) fn chambers_healing(ability: &ActivatedBehavior) -> bool {
    use crate::model::ActivatedBehaviorHealing as Healing;
    ability.rotate
        && ability.target == ActivatedBehaviorTarget::Character
        && ability.validate_targets == Some(true)
        && ability.ops.is_empty()
        && ability.influence_cost.is_none()
        && !flag(ability.any_player)
        && matches!(
            (ability.choice_id.as_deref(), ability.healing),
            (Some("normal"), Some(Healing::Normal))
                | (Some("severe"), Some(Healing::Severe))
                | (Some("unneutralize"), Some(Healing::Unneutralize))
        )
}

pub(super) fn hobbs_variable_healing(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Character
        && ability.validate_targets == Some(true) && ability.choice_id.is_none()
        && ability.influence_cost.is_none() && ability.ops.is_empty()
        && matches!(ability.variable_influence.as_ref(), Some(crate::model::VariableInfluenceSpec::RemoveSevere(spec))
            if spec.per_point.0 == 3.0)
}

pub(super) fn kullenbrak_event_gain(ability: &ActivatedBehavior) -> bool {
    use crate::model::EffectOp;
    !ability.rotate
        && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::Faction
        && ability.validate_targets == Some(true)
        && ability.influence_cost.is_some_and(|cost| cost.0 == 5.0)
        && ability.require_target_event_influence_gain == Some(true)
        && ability.once_per_target_per_turn == Some(true)
        && matches!(ability.ops.as_slice(), [EffectOp::Object129(loss), EffectOp::Object128(gain)]
            if loss.amount.0 == 1.0 && loss.who.is_none() && gain.amount.0 == 1.0)
}

pub(super) fn saboteurs_unrest_opposition(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.validate_targets == Some(true) && ability.ops.is_empty()
        && ability.opposition_per_initiator_unrest.is_some_and(|factor| factor.0 == 3.0)
}

pub(super) fn crystal_cities_paid_strength(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.conflict_type.as_deref() == Some("diplomacy") && ability.validate_targets == Some(true)
        && ability.influence_cost.is_none() && ability.choice_id.is_none() && ability.ops.is_empty()
        && ability.paid_conflict_strength.as_ref().is_some_and(|spec| {
            spec.per_point.0 == 3.0 && spec.support_only.is_none() && spec.multiplier.is_none()
        })
}

pub(super) fn assault_troops_paid_strength(ability: &ActivatedBehavior) -> bool {
    !ability.rotate && ability.allow_rotated == Some(true) && ability.any_player == Some(true)
        && ability.beneficiary_only == Some(true) && ability.conflict_targets_location == Some(true)
        && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.conflict_type.as_deref() == Some("military") && ability.validate_targets == Some(true)
        && ability.influence_cost.is_none() && ability.choice_id.is_none() && ability.ops.is_empty()
        && ability.paid_conflict_strength.as_ref().is_some_and(|spec| {
            spec.per_point.0 == 1.0 && spec.support_only == Some(true)
                && spec.multiplier.is_some_and(|value| value.0 == 2.0)
        })
}

pub(super) fn trent_paid_strength(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.conflict_type.is_none() && ability.validate_targets == Some(true)
        && ability.influence_cost.is_none() && ability.choice_id.is_none() && ability.ops.is_empty()
        && ability.paid_conflict_strength.as_ref().is_some_and(|spec| {
            spec.per_point.0 == 1.0 && spec.support_only == Some(true) && spec.multiplier.is_none()
        })
}

pub(super) fn galen_storage_activation(ability: &ActivatedBehavior) -> bool {
    !ability.rotate && ability.allow_rotated == Some(true) && ability.validate_targets == Some(true)
        && ability.target == ActivatedBehaviorTarget::NoneValue && ability.choice_id.is_none()
        && ability.influence_cost.is_none()
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object64(op)] if op.kind == crate::model::OngoingCardPolicy::Galen)
}

/// The `ongoingCard` kinds `apply_ongoing_card` runs; kosh, jump-gate and lochley have legality conditions.
pub(super) fn ported_ongoing(op: &Value) -> bool {
    matches!(
        op.get("kind").and_then(Value::as_str),
        Some("ceo" | "regent" | "gear" | "worth" | "master-all" | "portrait" | "kosh" | "jump-gate" | "lochley"
            | "bureaucratic" | "taunts")
    )
}

pub(super) fn mothership_admission(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Fleet
        && ability.require_target_controlled == Some(true) && ability.validate_targets == Some(true)
        && ability.influence_cost.is_none() && ability.choice_id.is_none()
        && matches!(ability.ops.as_slice(),
            [crate::model::EffectOp::Object64(op)] if op.kind == crate::model::OngoingCardPolicy::Mothership)
}

pub(super) fn watch_your_back(ability: &ActivatedBehavior) -> bool {
    !ability.rotate && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::Character && ability.validate_targets == Some(true)
        && ability.require_converted_type == Some(crate::model::EnhancementOrAftermath::Aftermath)
        && ability.require_faction_enhancement == Some(true)
        && ability.discard_self == Some(true) && ability.restore_character == Some(true)
        && ability.require_target_controlled == Some(true) && ability.ops.is_empty()
        && ability.influence_cost.is_none() && ability.choice_id.is_none()
}

pub(super) fn probes_counter_strength(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.conflict_type.is_none() && ability.validate_targets == Some(true)
        && ability.require_converted_type == Some(crate::model::EnhancementOrAftermath::Enhancement)
        && ability.require_faction_enhancement == Some(true)
        && ability.influence_cost.is_none() && ability.choice_id.is_none() && ability.ops.is_empty()
        && matches!(ability.chosen_conflict_strength.as_ref(),
            Some(crate::model::ActivatedBehaviorChosenConflictStrength::Object1(spec))
                if spec.token == "probe" && spec.spend_all.is_none() && spec.discard_when_empty.is_none())
}

pub(super) fn hunter_prey_strength(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.conflict_type.as_deref() == Some("intrigue")
        && ability.validate_targets == Some(true)
        && ability.require_converted_type == Some(crate::model::EnhancementOrAftermath::Enhancement)
        && ability.require_faction_enhancement == Some(true)
        && ability.influence_cost.is_none() && ability.choice_id.is_none() && ability.ops.is_empty()
        && matches!(ability.chosen_conflict_strength.as_ref(),
            Some(crate::model::ActivatedBehaviorChosenConflictStrength::Object0(spec))
                if matches!(&spec.amount, crate::model::ActivatedBehaviorChosenConflictStrengthObject0Amount::Number(amt)
                    if amt.0 == 2.0))
}

pub(super) fn justin_mark_doubling(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::AnyInPlay
        && ability.validate_targets == Some(true) && ability.choice_id.is_none()
        && ability.influence_cost.is_none() && ability.ops.is_empty()
        && ability.specialist_action == Some(crate::model::ActivatedBehaviorSpecialistAction::Justin)
}

pub(super) fn power_brokers(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Character
        && ability.validate_targets == Some(true) && ability.any_player == Some(true)
        && ability.power_broker == Some(true)
        && ability.influence_cost.is_none() && ability.choice_id.is_none()
        && matches!(ability.ops.as_slice(),
            [crate::model::EffectOp::Object84(op)] if op.kind == crate::model::ParticipationPolicyKind::Highest
                && op.one_conflict == Some(true) && op.require_initiated.is_none())
}

// Alwyn: rotate to deal damage equal to a chosen ability to any fleet, taking its Military back.
pub(super) fn alwyn_fleet_damage(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Fleet
        && ability.fleet_target_any_faction == Some(true)
        && ability.validate_targets == Some(true) && ability.choice_id.is_none()
        && ability.influence_cost.is_none() && ability.ops.is_empty()
        && ability.specialist_action == Some(crate::model::ActivatedBehaviorSpecialistAction::Alwyn)
}

// Dagool: rotate to move one of your characters from another faction's Diplomacy conflict to
// support one of yours.
/// Galen's Staff: without rotating, remove the staff and neutralize its host to discard a marked card.
pub(super) fn galens_staff(ability: &ActivatedBehavior) -> bool {
    !ability.rotate && ability.allow_rotated == Some(true) && ability.target == ActivatedBehaviorTarget::AnyInPlay
        && ability.validate_targets == Some(true) && ability.choice_id.is_none()
        && ability.influence_cost.is_none() && ability.ops.is_empty()
        && ability.specialist_action == Some(crate::model::ActivatedBehaviorSpecialistAction::Staff)
}

/// We'll Take Over: promote a supporting Techno-mage to the Inner Circle.
pub(super) fn take_over_promotion(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::ControlledCharacter
        && ability.validate_targets == Some(true) && ability.choice_id.is_none()
        && ability.influence_cost.is_none() && ability.ops.is_empty()
        && ability.specialist_action == Some(crate::model::ActivatedBehaviorSpecialistAction::MagePromotion)
}

pub(super) fn dagool_transfer(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::ControlledCharacter
        && ability.validate_targets == Some(true) && ability.choice_id.is_none()
        && ability.influence_cost.is_none() && ability.ops.is_empty()
        && ability.specialist_action == Some(crate::model::ActivatedBehaviorSpecialistAction::Dagool)
}

// Rathenn and Mary Ann Cramer: rotate to raise or lower a faction's tension by one, toward
// your faction (adjustTension) or toward a chosen faction (adjustTensionBetweenFactions).
pub(super) fn signed_tension(ability: &ActivatedBehavior) -> bool {
    let [op] = ability.ops.as_slice() else { return false };
    let Ok(op) = serde_json::to_value(op) else { return false };
    let name = op.get("op").and_then(Value::as_str);
    let amount = op.get("amount").and_then(Value::as_f64) == Some(1.0);
    let toward_actor = name == Some("adjustTension")
        && op.get("mutual").and_then(Value::as_bool) == Some(false)
        && !flag(ability.pick_tension_destination_faction)
        && !flag(ability.allow_self_faction_target);
    let between = name == Some("adjustTensionBetweenFactions")
        && flag(ability.pick_tension_destination_faction)
        && flag(ability.allow_self_faction_target);
    ability.rotate && ability.target == ActivatedBehaviorTarget::Faction
        && ability.signed_delta == Some(true) && ability.choice_id.is_none()
        && ability.influence_cost.is_none() && amount && (toward_actor || between)
}

// Master of Darkness: rotate to move one Shadow mark from a character to himself.
pub(super) fn darkness_shadow_transfer(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::AnyInPlay
        && ability.validate_targets == Some(true) && ability.choice_id.is_none()
        && ability.influence_cost.is_none() && ability.ops.is_empty()
        && ability.specialist_action == Some(crate::model::ActivatedBehaviorSpecialistAction::Darkness)
}

pub(super) fn master_lost_rotation(ability: &ActivatedBehavior) -> bool {
    !ability.rotate && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::Character && ability.validate_targets == Some(true)
        && ability.purge_faction_mark_cost.as_ref()
            .is_some_and(|cost| cost.mark == MarkName::Conspiracy && cost.amount == 1)
        && matches!(ability.ops.as_slice(),
            [crate::model::EffectOp::Object62(op)] if op.kind == ContinuityCardPolicy::MasterRotate)
}

pub(super) fn psi_suppressors(ability: &ActivatedBehavior) -> bool {
    !ability.rotate && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::Conflict && ability.validate_targets == Some(true)
        && ability.host_psi_suppression == Some(true)
        && ability.require_converted_type == Some(crate::model::EnhancementOrAftermath::Aftermath)
        && ability.choice_id.is_none() && ability.influence_cost.is_none() && ability.ops.is_empty()
}

pub(super) fn heralds_boost(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.validate_targets == Some(true) && ability.influence_cost.is_none()
        && ability.rotate_named_cost.as_ref().is_some_and(|cost| {
            cost.name.as_deref() == Some("Grey Council Fleet") && cost.r#type == CardType::Fleet && cost.r#trait.is_none()
        })
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object3(op)]
            if op.race == "Minbari" && op.exclude_trait.as_deref() == Some("Grey Council Member")
                && op.abilities.as_slice() == [AbilityName::Diplomacy, AbilityName::Leadership]
                && op.amount.0 == 1.0)
}

pub(super) fn ranger_training(ability: &ActivatedBehavior) -> bool {
    !ability.rotate && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::ControlledCharacter
        && ability.validate_targets == Some(true) && ability.rotate_target_cost == Some(true)
        && ability.policy_action == Some(crate::model::ActivatedBehaviorPolicyAction::RangerTraining)
        && ability.influence_cost.is_some_and(|cost| cost.0 == 10.0)
        && matches!(ability.ops.as_slice(),
            [crate::model::EffectOp::Object43(mark), crate::model::EffectOp::Object90(acquisition)]
                if mark.mark == MarkName::Vorlon && mark.amount.0 == 1.0 && mark.ongoing.is_none()
                    && mark.to_actor_ambassador.is_none() && mark.suppress_first_new_bonus.is_none()
                    && acquisition.r#trait == "Ranger" && acquisition.allow_fleet.is_none())
}

pub(super) fn yellow_journalism_restore(ability: &ActivatedBehavior) -> bool {
    !ability.rotate && ability.allow_rotated == Some(true)
        && ability.choice_id.as_deref() == Some("restore")
        && ability.target == ActivatedBehaviorTarget::ControlledCharacter
        && ability.require_target_trait.as_deref() == Some("Media")
        && ability.validate_targets == Some(true)
        && ability.require_ready_target == Some(true) && ability.rotate_target_cost == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object170(op)] if op.amount.0 == 1.0)
}

pub(super) fn nightwatch_tension(ability: &ActivatedBehavior) -> bool {
    !ability.rotate && ability.allow_rotated == Some(true)
        && ability.target == ActivatedBehaviorTarget::NoneValue && ability.validate_targets == Some(true)
        && ability.pick_own_tension_race == Some(true) && ability.signed_delta == Some(true)
        && ability.choice_id.is_none() && ability.influence_cost.is_none()
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object164(tension), crate::model::EffectOp::Object152(unrest)]
            if tension.amount.0 == 2.0 && unrest.amount.0 == 1.0
                && unrest.who == Some(crate::model::ActorOrTarget::Actor)
                && unrest.race.is_none() && unrest.record.is_none())
}

pub(super) fn government_opposition(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Group
        && ability.validate_targets == Some(true)
        && ability.target_chosen_effect_race == Some(true)
        && ability.pay_target_printed_cost == Some(true)
        && ability.pay_target_printed_cost_without_discount == Some(true)
        && ability.influence_cost.is_none() && ability.choice_id.is_none()
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object250(op)] if op.any_card == Some(true))
}

pub(super) fn rising_power_support(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.conflict_type.as_deref() == Some("diplomacy")
        && ability.validate_targets == Some(true)
        && ability.require_faction_influence_reward == Some(true)
        && ability.fixed_reward_support.is_some_and(|amount| amount.0 == 5.0)
        && ability.influence_cost.is_none() && ability.choice_id.is_none() && ability.ops.is_empty()
}

pub(super) fn biased_reporting(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.validate_targets == Some(true) && ability.require_faction_enhancement == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object180(op)] if op.amount.0 == 1.0)
}

pub(super) fn lise_mercenary_bid(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::AnyInPlay
        && ability.choice_id.as_deref() == Some("bid") && ability.validate_targets == Some(true)
        && ability.require_target_trait.as_deref() == Some("Mercenary")
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object111(op)] if matches!(op.amount.0, 2.0 | 4.0))
}

pub(super) fn shelah_ability_penalty(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Character
        && ability.exclude_self == Some(true) && ability.validate_targets == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object24(op)]
            if op.family == "shelah" && op.abilities == [AbilityName::Diplomacy, AbilityName::Intrigue])
}

pub(super) fn lyndisty_recent_damage(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Character
        && ability.target_printed_race.as_deref() == Some("Narn")
        && ability.forbid_own_target == Some(true)
        && ability.validate_targets == Some(true)
        && ability.require_damaged_not_neutralized_this_turn == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object42(damage)]
            if !damage.attack && damage.amount.0 == 3.0)
}

pub(super) fn black_omega_resistance(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Fleet
        && ability.target_attached_host == Some(true) && ability.fleet_target_any_faction == Some(true)
        && ability.validate_targets == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object99(op)] if op.amount.0 == 2.0)
}

pub(super) fn katz_protection(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Character
        && ability.target_printed_race.as_deref() == Some("Minbari")
        && ability.validate_targets == Some(true)
        && ability.require_undamaged_target == Some(true)
        && matches!(ability.ops.as_slice(), [op] if op.op() == "ignoreNormalDamageUntilEot")
}

pub(super) fn gobel_opposition(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.validate_targets == Some(true) && ability.conflict_must_target_controller == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object167(op)]
            if op.ability == AbilityName::Leadership && op.half.is_none())
}

pub(super) fn dodger_lost_aftermath(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.discard_self == Some(true)
        && ability.target == ActivatedBehaviorTarget::AnyInPlay && ability.validate_targets == Some(true)
        && ability.target_lost_aftermath_on_controlled_character == Some(true)
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object320(_)])
}

pub(super) fn drakh_raiders_attack(ability: &ActivatedBehavior) -> bool {
    use crate::model::EffectOp;
    ability.rotate && ability.target == ActivatedBehaviorTarget::Fleet
        && ability.validate_targets == Some(true) && ability.fleet_target_any_faction == Some(true)
        && ability.forbid_own_target == Some(true) && ability.require_ready_lower_military_target == Some(true)
        && matches!(ability.ops.as_slice(), [EffectOp::Object245(rotate), EffectOp::Object42(damage)]
            if rotate.record.is_none() && !damage.attack && damage.amount.0 == 1.0)
}

pub(super) fn war_fever_support(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::Conflict
        && ability.validate_targets == Some(true) && ability.ops.is_empty()
        && ability.conflict_type.as_deref() == Some("military")
        && ability.support_from_target_tension == Some(true)
}

pub(super) fn resupply_damage(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.validate_targets == Some(true)
        && ability.choice_id.as_deref() == Some("remove-damage")
        && ability.target_fleet_of_actor_race == Some(true)
        && ability.target == ActivatedBehaviorTarget::AnyInPlay
        && matches!(ability.ops.as_slice(), [crate::model::EffectOp::Object36(op)]
            if op.kind == crate::model::SevereOrNormal::Normal && op.amount.0 == 2.0
                && op.repair.is_none() && op.without_healing.is_none())
}

pub(super) fn resupply_recovery(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.validate_targets == Some(true)
        && ability.choice_id.as_deref() == Some("recover-support")
        && ability.influence_cost.is_some_and(|cost| cost.0 == 3.0)
        && ability.target == ActivatedBehaviorTarget::NoneValue && ability.ops.is_empty()
        && ability.recover_named_discard.as_ref().is_some_and(|recovery| {
            recovery.name == "Support Fleet" && recovery.forbid_won_war_target_last_turn == Some(true)
        })
}

pub(super) fn immolan_ambassador_boost(ability: &ActivatedBehavior) -> bool {
    ability.rotate && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.require_ambassador_supporting == Some(true)
        && ability.validate_targets == Some(true) && ability.ops.is_empty()
        && ability.sustained_boost.as_ref().and_then(|spec| serde_json::to_value(spec).ok())
            == Some(json!({"kind":"ability","ability":"intrigue","amount":3,"actorAmbassador":true}))
}

pub(super) fn servants_mark_search(ability: &ActivatedBehavior) -> bool {
    use crate::model::{DeckSearchFilter, EffectOp, FirstOrChoose};
    !ability.rotate && ability.allow_rotated == Some(true) && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.validate_targets == Some(true) && ability.choice_id.is_none()
        && ability.purge_faction_mark_cost.as_ref().is_some_and(|cost| cost.mark == MarkName::Vorlon && cost.amount == 1)
        && matches!(ability.ops.as_slice(), [EffectOp::Object8(op)]
            if op.filter == DeckSearchFilter::VorlonRequirementOrPicture && op.selection == FirstOrChoose::First
                && op.count.0 == 1.0 && op.reveal.is_none())
}

/// A `zathrasEffect` op, of the given kind when one is named.
pub(super) fn zathras_effect(ability: &ActivatedBehavior, kind: Option<&str>) -> bool {
    ability.ops.iter().any(|op| {
        op.op() == "zathrasEffect"
            && kind.is_none_or(|kind| {
                serde_json::to_value(op).is_ok_and(|value| value.get("kind").and_then(Value::as_str) == Some(kind))
            })
    })
}

pub(super) fn supported(ability: &ActivatedBehavior) -> EngineResult<Supported<'_>> {
    let value = ability_value(ability)?;
    let fields = value
        .as_object()
        .ok_or(EngineError::Invariant("an activated ability: an object"))?;
    guard_named(
fields.keys().find(|&key| {
            !(SUPPORTED_KEYS.contains(&key.as_str())
                || key == "conditionAction" && quest_activation(ability)
                || matches!(key.as_str(), "directHostParticipation" | "requireConvertedType") && direct_host_activation(ability)
                || matches!(key.as_str(), "conditionAction" | "requireSourceTrait" | "requireTargetControlled"
                    | "requireReadyTarget" | "rotateTargetCost") && condition_activation(ability)
                || matches!(key.as_str(), "requireTargetEventInfluenceGain" | "oncePerTargetPerTurn")
                    && kullenbrak_event_gain(ability)
                || key == "variableInfluence" && hobbs_variable_healing(ability)
                || key == "variableInfluence" && variable_ability_gain(ability).is_some()
                || key == "requireOpposingOwnConflict" && milashi_suppression(ability)
                || matches!(key.as_str(), "conflictTargetsNonCorpsTeep" | "oppositionOnly")
                    && underground_leader_opposition(ability)
                || key == "conflictInitiatorMarks" && nejokk_opposition(ability)
                || key == "purgeFactionMarkCost" && (servants_mark_search(ability) || master_lost_rotation(ability))
                || key == "requireAmbassadorSupporting" && immolan_ambassador_boost(ability)
                || key == "targetFleetOfActorRace" && resupply_damage(ability)
                || key == "recoverNamedDiscard" && resupply_recovery(ability)
                || key == "supportFromTargetTension" && war_fever_support(ability)
                || key == "targetLostAftermathOnControlledCharacter" && dodger_lost_aftermath(ability)
                || matches!(key.as_str(), "hostPsiSuppression" | "requireConvertedType") && psi_suppressors(ability)
                || key == "requireTargetControlled" && mothership_admission(ability)
                || matches!(key.as_str(), "requireFactionEnhancement" | "requireConvertedType" | "requireTargetControlled" | "restoreCharacter")
                    && watch_your_back(ability)
                || key == "specialistAction" && justin_mark_doubling(ability)
                || key == "specialistAction" && darkness_shadow_transfer(ability)
                || key == "specialistAction" && dagool_transfer(ability)
                || key == "specialistAction" && (galens_staff(ability) || take_over_promotion(ability))
                || matches!(key.as_str(), "specialistAction" | "fleetTargetAnyFaction") && alwyn_fleet_damage(ability)
                || matches!(key.as_str(), "policyAction" | "rotateTargetCost") && ranger_training(ability)
                || key == "powerBroker" && power_brokers(ability)
                || key == "rotateNamedCost" && heralds_boost(ability)
                || matches!(key.as_str(), "requireReadyTarget" | "rotateTargetCost")
                    && yellow_journalism_restore(ability)
                || matches!(key.as_str(), "pickOwnTensionRace" | "signedDelta") && nightwatch_tension(ability)
                || matches!(key.as_str(), "pickOwnTensionRace" | "rotateAbilityCost") && ability_payment(ability).is_some()
                || key == "isaAdmission"
                || matches!(key.as_str(), "targetChosenEffectRace" | "payTargetPrintedCost" | "payTargetPrintedCostWithoutDiscount")
                    && government_opposition(ability)
                || matches!(key.as_str(), "requireFactionInfluenceReward" | "fixedRewardSupport")
                    && rising_power_support(ability)
                || matches!(key.as_str(), "requireFactionEnhancement" | "requireConvertedType")
                    && hunter_prey_strength(ability)
                || key == "requireFactionEnhancement" && biased_reporting(ability)
                || matches!(key.as_str(), "requireFactionEnhancement" | "requireConvertedType")
                    && probes_counter_strength(ability)
                || key == "requireUndamagedTarget" && katz_protection(ability)
                || key == "conflictMustTargetController" && gobel_opposition(ability)
                || key == "paidConflictStrength"
                    && (crystal_cities_paid_strength(ability) || trent_paid_strength(ability))
                || key == "oppositionPerInitiatorUnrest" && saboteurs_unrest_opposition(ability)
                || matches!(key.as_str(), "requireSourceTrait" | "targetForeignFactionRace")
                    && deep_agent_draw_ban(ability)
                || key == "targetSharesHostConflict" && first_squadron_activation(ability)
                || key == "targetParticipatingConflictType" && lurkers_activation(ability)
                || key == "hiddenCardAction" && lethke_retains_top(ability)
                || key == "hiddenCardAction" && refa_return_contingency(ability)
                || key == "contingencyInspectionTeeps" && psi_spies_inspection(ability)
                || key == "hiddenCardAction" && trakis_guess_contingency(ability)
                || matches!(key.as_str(), "sponsorShadowWarCard" | "requireConvertedType" | "requireFactionEnhancement")
                    && killing_us_sponsorship(ability)
                || key == "factionAttackWardRace" && faction_attack_ward(ability)
                || key == "deckService" && tech_mage_recovery(ability)
                || key == "deckService" && reprogram_activation(ability)
                || matches!(key.as_str(), "policyAction" | "rotateTargetCost") && ranger_strike(ability)
                || key == "policyAction" && (destiny_policy(ability) || racial_cooperation_policy(ability))
                || key == "specialistAction" && suarez_group_blank(ability)
                || matches!(key.as_str(), "beneficiaryOnly" | "conflictTargetsLocation" | "paidConflictStrength")
                    && assault_troops_paid_strength(ability)
                || key == "beneficiaryOnly" && shadow_medallion_search(ability)
                || matches!(key.as_str(), "beneficiaryOnly" | "attachedHostBeneficiary" | "corpsFatherSearch")
                    && corps_father_search(ability)
                || key == "deckService" && promotion_buyout(ability)
                || key == "deckService" && (species_promotion(ability) || species_draw(ability))
                || key == "requireCanParticipate" && aide_support(ability)
                || matches!(key.as_str(), "specialistAction" | "requireSourceTrait" | "rotateNamedCost" | "targetPrintedRace")
                    && jacob_version_search(ability)
                || matches!(key.as_str(), "deckService" | "conflictMustTargetController" | "oppositionOnly")
                    && unity_opposition(ability)
                || matches!(key.as_str(), "medicalService" | "otherPlayerInfluenceCost") && medical_activation(ability)
                || matches!(key.as_str(), "requireTargetControlled" | "requireTargetMultiple" | "rotateNamedCost")
                    && silent_majority_activation(ability)
                || matches!(key.as_str(), "requireConflictTrait" | "babylonSupport")
                    && lochley_support(ability)
                || matches!(key.as_str(), "requireTargetSpecies" | "counterPayment") && gerontocracy_spending(ability)
                || key == "currentAbilityTarget" && (movekk_activation(ability) || hyach_matriarch_activation(ability))
                || key == "counterPayment" && nobody_psi_win_cost(ability)
                || key == "requireDamagedNotNeutralizedThisTurn" && lyndisty_recent_damage(ability)
                || key == "requireReadyLowerMilitaryTarget" && drakh_raiders_attack(ability)
                || key == "targetLocationOfHostConflict" && second_squadron_activation(ability)
                || matches!(key.as_str(), "requireSourceTrait" | "targetRaceDiscount") && sniper_activation(ability)
                || matches!(key.as_str(), "requireSourceTrait" | "targetLoyalToActor")
                    && thug_mark_activation(ability)
                || key == "brakiriStrength" && ability.brakiri_strength == Some(true)
                    && ability.target == ActivatedBehaviorTarget::NoneValue && ability.ops.is_empty()
                || key == "readyAction" && (sector_90_ready(ability).is_some()
                    || katai_ready(ability).is_some() || shal_mayan_ready(ability).is_some())
                || matches!(key.as_str(), "readyAction" | "requireHostAttackThisTurn")
                    && repeating_lasers_ready(ability).is_some()
                || key == "targetParticipantInInfluenceTransfer"
                    && ability.target_participant_in_influence_transfer == Some(true)
                    && ability.target == ActivatedBehaviorTarget::ControlledCharacter
                || matches!(key.as_str(), "healing" | "chooseNormalHealing") && matheson_healing(ability)
                || key == "healing" && doctor_standard_healing(ability)
                || key == "healing" && chambers_healing(ability)
                || matches!(key.as_str(), "healing" | "healingNoElderMarks" | "healingReadyTarget")
                    && med_lab_healing(ability)
                || matches!(key.as_str(), "healing" | "targetActorAmbassadorInjured")
                    && stephen_healing(ability)
                || (key == "requireLeadingFleet" && lennan_repair(ability))
                || (key == "requireFactionEnhancement" && looking_ahead_inspection(ability))
                || key == "suppliedParticipation"
                || key == "joinUsConflict"
                || key == "multiConflictParticipation" && cynthia_participation(ability)
                || key == "negateFreeTradeChaos" && free_trade_negation(ability)
                || key == "withdrawHostConflictType" && deception_withdrawal(ability)
                || matches!(key.as_str(), "targetSupportingWarLocation" | "halfElderFleetBoost") && shadow_aid_boost(ability)
                || matches!(key.as_str(), "militaryBelowShadowInfluence" | "requireDefinedPrintedCost" | "payTargetPrintedCost"
                    | "payTargetPrintedCostWithoutDiscount") && forced_evolution_neutralize(ability)
                || matches!(key.as_str(), "requireActorDrakh" | "requireActorUnrestAbove")
                    && super::drakh_activations::shivkala_unrest(ability)
                || matches!(key.as_str(), "currentAbilityCost" | "opsTargetSelf") && abbut_conversion(ability)
                || key == "endReadyInfluenceCost"
                    && ability.ordered_discard == Some(ActivatedBehaviorOrderedDiscard::TopToDeck)
                    && ability.end_ready_influence_cost.is_some_and(|cost| cost.0 == 7.0))
        }).map(String::as_str),
"activation options: an untranslated ability field",
    )?;
    let mut repairs_per_military = false;
    let mut repairs_damage = false;
    let mut needs_kulan_fleet = false;
    let mut calls_hope_vote = false;
    let mut needs_power_targets = false;
    let mut needs_galen_storage = false;
    for op in fields
        .get("ops")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let name = op.get("op").and_then(Value::as_str).unwrap_or("");
        let galen_storage = name == "ongoingCard" && galen_storage_activation(ability);
        let fleet_effect_rotate = name == "rotateTargetIfReady"
            && (movekk_activation(ability) || hyach_matriarch_activation(ability) || drakh_raiders_attack(ability));
        let wisdom = name == "addWisdomTokens" && gerontocracy_collection(ability);
        let ranger_reveal = name == "revealSponsorTopCharacter" && ranger_reveal_activation(ability);
        let centauri_inspection = name == "inspectRandomHandAndTop" && centauri_hand_top_activation(ability);
        let psi_bottom = name == "inspectDeckAndBottom"
            && ability.target == ActivatedBehaviorTarget::NoneValue
            && op.get("who").and_then(Value::as_str) == Some("actor")
            && op.get("amount").and_then(Value::as_f64) == Some(2.0);
        guard_named(
((!SUPPORTED_OPS.contains(&name) && !fleet_effect_rotate && !wisdom && !galen_storage && !psi_bottom && !ranger_reveal && !centauri_inspection && !abbut_inspection(ability) && !lennan_repair(ability) && !looking_ahead_inspection(ability) && !quest_activation_op(ability, op) && !(name == "conditionAction" && condition_activation(ability))
                && !(name == "readyAction" && (sector_90_ready(ability).is_some()
                      || repeating_lasers_ready(ability).is_some() || katai_ready(ability).is_some()
                      || shal_mayan_ready(ability).is_some()))
                && !(name == "temporaryMark"
                    && (thug_mark_activation(ability) || silent_majority_activation(ability)))
                && !(name == "medicalService" && medical_activation(ability))
                && !(name == "filteredDeckSearch" && shadow_medallion_search(ability))
                && !(name == "addConflictSupport" && aide_support(ability))
                && !(name == "mercenaryBidBonus" && lise_mercenary_bid(ability))
                && !(name == "grantActionAttackResistance" && black_omega_resistance(ability))
                && !(name == "snapshotAbilityPenalty" && shelah_ability_penalty(ability))
                && !(name == "grantChaos" && naparishu_self_chaos(ability))
                && !(name == "turnRule" && (deep_agent_draw_ban(ability) || jeffrey_tension_rule(ability)))
                && !(name == "oppositionPerInitiatorMarks" && nejokk_opposition(ability))
                && !(name == "filteredDeckSearch" && servants_mark_search(ability))
                && !(name == "continuityCard" && master_lost_rotation(ability))
                && !(name == "ongoingCard" && ported_ongoing(op))
                && !(name == "ongoingCard" && mothership_admission(ability))
                && !(name == "boostRaceCharacters" && heralds_boost(ability))
                && !(matches!(name, "grantTrait" | "addMark") && ranger_training(ability))
                && !(name == "restoreAppliedInfluence" && yellow_journalism_restore(ability))
                && !(matches!(name, "adjustTensionFromTargetRace" | "adjustUnrest") && nightwatch_tension(ability))
                && !(name == "adjustTensionFromTargetRace" && ability_payment(ability).is_some())
                && !(name == "isaAdmissionVote" && flag(ability.isa_admission))
                && !(name == "adjustTension" && signed_tension(ability))
                && !(name == "promoteTargetToInnerCircle" && species_promotion(ability))
                && !(name == "suppressTextUntilEot" && government_opposition(ability))
                && !(name == "damageAttackingParticipantCharactersBeforeExchange" && biased_reporting(ability))
                && !(name == "ignoreNormalDamageUntilEot" && katz_protection(ability))
                && !(name == "discardTarget" && dodger_lost_aftermath(ability))
                && !(name == "grantAlternateOpposition" && gobel_opposition(ability))
                && !(name == "suppressOppositionAtResolution" && milashi_suppression(ability))
                && !(name == "loseInfluence" && kullenbrak_event_gain(ability))
                && !(name == "skipNextReady" && ability.supplied_participation == Some(true))
                && !matches!(name, "joinUsConflict" | "ignoreFateAwaits"))
                || (name == "dealDamage" && op.get("attack").and_then(Value::as_bool) == Some(true))).then_some(name),
"activation options: an untranslated effect op",
        )?;
        needs_galen_storage |= galen_storage;
        repairs_per_military |= name == "repairPerBaseMilitary";
        repairs_damage |= name == "removeNormalDamage"
            || (name == "removeDamage" && op.get("repair").and_then(Value::as_bool) == Some(true));
        if name == "responseCard" {
            let kind = op.get("kind").and_then(Value::as_str).unwrap_or("");
            needs_kulan_fleet |= kind == "kulan";
            needs_power_targets |= kind == "power-supreme";
            calls_hope_vote |= kind == "hope";
        }
    }
    Ok(Supported {
        ability,
        repairs_per_military,
        repairs_damage,
        needs_kulan_fleet,
        calls_hope_vote,
        needs_power_targets,
        needs_galen_storage,
    })
}

/// `ability.ops.some(op => op.op === name)`
/// A `purgeFactionMarkCost` paid by the general prompt; two cards have their own payment path.
pub(super) fn generic_mark_cost(ability: &ActivatedBehavior) -> Option<&crate::model::MarkAmount> {
    ability.purge_faction_mark_cost.as_ref()
        .filter(|_| !servants_mark_search(ability) && !master_lost_rotation(ability))
}

pub(super) fn has_op(ability: &ActivatedBehavior, name: &str) -> EngineResult<bool> {
    Ok(ability_value(ability)?
        .get("ops")
        .and_then(Value::as_array)
        .is_some_and(|ops| {
            ops.iter()
                .any(|op| op.get("op").and_then(Value::as_str) == Some(name))
        }))
}

fn flag(value: Option<bool>) -> bool {
    value.unwrap_or(false)
}

/// `Object.keys(value).every(key => allowed.includes(key))`
fn only_keys(value: &serde_json::Map<String, Value>, allowed: &[&str]) -> bool {
    value.keys().all(|key| allowed.contains(&key.as_str()))
}

impl Engine {
    /// `paymentSpendable` inside `withCharacterActionQuote(actor, card, "effect", …)`.
    fn activation_spendable(&self, actor: &str, card: &CardInstance) -> EngineResult<f64> {
        guard(
            self.state
                .character_payments
                .iter()
                .flatten()
                .any(|row| row.card_id == card.id),
            "activation options: a character credit row",
        )?;
        let seat = faction(&self.state, actor)?;
        let context = CharacterPaymentContext {
            actor: actor.to_owned(),
            card_id: card.id.clone(),
            generation: card.entry_generation,
            key: String::new(),
        };
        let hooks = self.final_payment_hooks_quoting(actor);
        let capacity = self.payment_capacity(seat, &hooks, Some(&context), false)?;
        let capacity = self.copied_application_capacity(seat, capacity)?;
        Ok(js::max(0.0, capacity - self.payment_reserved(seat)))
    }

    // ts: Engine.activatedInfluenceCost, the Sniper's exact target quote.
    pub(super) fn sniper_target_cost(&self, actor: &str, target: &CardInstance) -> EngineResult<f64> {
        let own = &faction(&self.state, actor)?.race;
        let definition = self.def(target)?;
        let at_war = self.reader().effective_loyalties(target, &definition)?.iter()
            .any(|race| self.races_at_war(Some(own.as_str()), race.as_deref()));
        Ok(4.0 - f64::from(u8::from(!self.loyal_to(target, Some(own))?))
            - f64::from(u8::from(at_war)))
    }

    // ts: Engine.activatedInfluenceCost, without its untranslated pricing fields
    /// `otherPlayerInfluenceCost` and the discount fields are not supported fields.
    pub(super) fn activation_cost(
        &self,
        actor: &str,
        source: &CardInstance,
        ability: Supported<'_>,
    ) -> EngineResult<f64> {
        // ts: Engine.activatedInfluenceCost, an incarnation costs its host's printed cost
        if self.continuity_kind(source)? == Some(ContinuityCardPolicy::Incarnate) {
            return Ok(self.incarnate_host_cost(source)?.unwrap_or(9_007_199_254_740_991.0));
        }
        // ts: Engine.activatedInfluenceCost, the chosen or cheapest tension reduction
        if ability.ability.peace_tension == Some(true) {
            if let Some(chosen) = source.peace_tension_choice.as_ref() {
                return self.peace_tension_cost(&chosen.from);
            }
            let mut cheapest = f64::INFINITY;
            for (from, _) in self.peace_tension_pairs()? {
                cheapest = js::min(cheapest, self.peace_tension_cost(&from)?);
            }
            return Ok(cheapest);
        }
        let base = ability.ability.influence_cost.map_or(0.0, |cost| cost.0);
        let mut cost = if sniper_activation(ability.ability) { base - 2.0 } else { base };
        // ts: Engine.activatedInfluenceCost, Within's Accident search: 3 less when its host rotates
        if self.continuity_kind(source)? == Some(ContinuityCardPolicy::Within)
            && ability.ability.choice_id.as_deref() == Some("accident")
        {
            let paid = source.continuity_within_payment.as_ref().filter(|payment| {
                payment.turn.0 == self.state.turn as f64 && payment.generation.0 == source.entry_generation as f64
            });
            if let Some(payment) = paid {
                if payment.use_host {
                    cost -= 3.0;
                }
            } else if let Some(host) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id))
                && self.character_service_ready(actor, host, "within-search")?
            {
                cost = js::min(cost, js::max(0.0, cost - 3.0) + self.host_rotate_influence_cost(host)?);
            }
        }
        Ok(js::max(0.0, cost))
    }

    /// `canRotateCard(card, actor)` inside the card's own quoted effect action.
    pub(super) fn can_rotate_for_activation(&self, card: &CardInstance, actor: &str) -> EngineResult<bool> {
        if !self.messiah_action_allowed(card, NativeCharacterActionKind::Effect, None)? {
            return Ok(false);
        }
        if actor == card.controller_seat {
            return self.can_rotate_card_for_cost(card);
        }
        if !self.messiah_rotation_allowed(card)? {
            return Ok(false);
        }
        guard(
            self.state
                .abandoned_sources
                .as_ref()
                .is_some_and(|sources| !sources.is_empty()),
            "withEffectRecipient",
        )?;
        self.rotation_allowed(card, actor, super::sponsor_sources::RotationPurpose::Cost)
    }

    // ts: Engine.agendaVictoryActionLegal
    /// None for a source that is not a feast, onslaught or search-home agenda.
    pub(crate) fn agenda_victory_action_legal(
        &self,
        actor: &str,
        source: &CardInstance,
        target: Option<&CardInstance>,
    ) -> EngineResult<Option<bool>> {
        Ok(match self.continuity_kind(source)? {
            Some(ContinuityCardPolicy::Feast) => Some(!self.agenda_victory_feast_pairs()?.is_empty()),
            Some(ContinuityCardPolicy::Onslaught) => Some(
                self.agenda_victory_ready_military(actor)? >= 50.0
                    && !self.agenda_conflict_blocked(&source.id)?
                    && !self.no_conflicts_rule()
                    && self.isa_declaration_allowed(actor, "military", "conflict.onslaught", None, None)?
                    && self.agenda_victory_standstill_allowed(actor)?,
            ),
            Some(ContinuityCardPolicy::SearchHome) => Some(self.agenda_victory_home_legal(actor, source, target)?),
            _ => None,
        })
    }

    // ts: Engine.agendaVictoryFeastPairs
    /// The (from, to) seat pairs that may declare war, one per political tension key.
    pub(crate) fn agenda_victory_feast_pairs(&self) -> EngineResult<Vec<(String, String)>> {
        let mut out = Vec::new();
        let mut seen = Vec::new();
        for from in active_factions(&self.state) {
            for to in active_factions(&self.state) {
                if from.seat_id == to.seat_id
                    || from.drakh
                    || to.drakh
                    || self.tension_toward_seat(&from.seat_id, &to.seat_id)? < 5.0
                    || self.war_enemy_seats(&from.seat_id).contains(&to.seat_id.as_str())
                {
                    continue;
                }
                let key = super::sponsor_costs::tension_key(&self.political_race(from), &self.political_race(to));
                if seen.contains(&key) {
                    continue;
                }
                seen.push(key);
                out.push((from.seat_id.clone(), to.seat_id.clone()));
            }
        }
        Ok(out)
    }

    // ts: Engine.agendaVictoryStandstillAllowed
    pub(crate) fn agenda_victory_standstill_allowed(&self, actor: &str) -> EngineResult<bool> {
        let Some(ambassador) = self.ambassador_card(faction(&self.state, actor)?) else {
            return Ok(true);
        };
        let mut gated = false;
        for card in self.state.instances.values() {
            if card.attached_to.as_deref() == Some(ambassador.id.as_str())
                && !card.neutralized
                && self.in_play(card)
                && self.behavior(card)?.is_some_and(|behavior| behavior.aftermath.as_ref()
                    .is_some_and(|aftermath| aftermath.host_faction_must_rotate_ic_to_initiate == Some(true)))
            {
                gated = true;
                break;
            }
        }
        if !gated {
            return Ok(true);
        }
        for card in controlled(&self.state.instances, actor) {
            if card.zone == ZoneName::InnerCircle
                && !card.rotated
                && !card.neutralized
                && self.def(card)?.primary_type == CardType::Character
                && self.can_rotate_card(card, actor, super::sponsor_sources::RotationPurpose::Cost)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.agendaVictoryHomeLegal
    pub(crate) fn agenda_victory_home_legal(
        &self,
        actor: &str,
        source: &CardInstance,
        target: Option<&CardInstance>,
    ) -> EngineResult<bool> {
        let Some(target) = target else { return Ok(false) };
        if !self.in_play(target)
            || (target.face_down && !target.neutralized)
            || !self.is_homeworld(target)?
            || self.effect_untargetable(target)?
            || !self.round_control_allowed(actor, target)?
            || !self.flagship_control_allowed(target, actor)?
        {
            return Ok(false);
        }
        if self.state.instances.values().any(|card| {
            self.in_play(card)
                && card.controller_seat == actor
                && card.agenda_victory_home.iter().flatten().any(|grant| {
                    grant.actor == actor && grant.generation == card.entry_generation
                })
        }) {
            return Ok(false);
        }
        let definition = self.def(target)?;
        let military = self.reader().effective_printed_ability(target, &definition, AbilityName::Military)?;
        if (source.chaos as f64) < military {
            return Ok(false);
        }
        let seat = faction(&self.state, actor)?;
        for mark in [MarkName::Shadow, MarkName::Vorlon] {
            if !(self.mark_compatible(seat, mark)?
                || self.mark_total(target, mark)? == 0.0
                || !self.purge_mark_blocked(mark)?)
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.politicsColonyTarget
    pub(crate) fn politics_colony_target(
        &self,
        actor: &str,
        source: &CardInstance,
        target: &CardInstance,
    ) -> EngineResult<bool> {
        if !self.in_play(target)
            || target.face_down
            || target.controller_seat == actor
            || self.def(target)?.primary_type != CardType::Location
            || self.effect_untargetable(target)?
            || self.agenda_conflict_blocked(&source.id)?
            || self.no_conflicts_rule()
        {
            return Ok(false);
        }
        let behavior = super::content::get_behavior(Some("conflict.telepath-colony"))?;
        let Some(spec) = behavior.as_ref().and_then(|behavior| behavior.conflict.as_ref()) else {
            return Err(EngineError::InvalidContent("conflict.telepath-colony has no conflict behavior".to_owned()));
        };
        Ok(self.reviewed_conflict_target_legal(actor, spec, &target.id)?
            && self.isa_declaration_allowed(
                actor,
                "diplomacy",
                "conflict.telepath-colony",
                Some(&target.controller_seat),
                Some(&target.id),
            )?)
    }

    // ts: Engine.isaAdmissionAllowed
    pub(super) fn isa_admission_allowed(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(source)
            && source.converted_card_type == Some(EnhancementOrContingencyOrAftermath::Aftermath)
            && self.behavior(source)?.is_some_and(|behavior| behavior.event.as_ref()
                .is_some_and(|event| event.remaining_tactics == Some(crate::model::IsaOrWorldOrExpendable::Isa)))
            && self.state.isa.exists
            && !faction(&self.state, actor)?.drakh
            && !self.state.isa.members.iter().any(|member| member == actor)
            && !self.isa_membership_blocked(actor)?)
    }

    // ts: Engine.activationActorAllowed
    pub(super) fn activation_actor_allowed(
        &self,
        actor: &str,
        source: &CardInstance,
        ability: &ActivatedBehavior,
    ) -> EngineResult<bool> {
        if !self.activation_actor_conditions(actor, ability)?
            || (flag(ability.isa_admission) && !self.isa_admission_allowed(actor, source)?)
        {
            return Ok(false);
        }
        if flag(ability.beneficiary_only)
            && !self.faction_enhancement_targets(source)?.iter().any(|seat| seat == actor)
            && !(flag(ability.attached_host_beneficiary)
                && source.attached_to.as_deref().and_then(|id| self.state.instances.get(id))
                    .is_some_and(|host| host.controller_seat == actor))
        {
            return Ok(false);
        }
        let own = self.character_action_authority(actor, source)?;
        if own || (flag(ability.any_player) && self.in_play(source) && !source.face_down) {
            return Ok(true);
        }
        // `foreignFleetAuthority` is the remaining way. For an activation only a defense
        // treaty grants it: mutual defense answers support, opposition and attacks.
        Ok(self.in_play(source)
            && source.controller_seat != actor
            && self.def(source)?.primary_type == CardType::Fleet
            && self.defense_treaty_authority(actor, source)?)
    }

    // ts: Engine.unrestIncreasedSinceAction
    // ts: Engine.removableMarks
    pub(super) fn removable_marks(&self, target: &CardInstance) -> EngineResult<Vec<&'static str>> {
        use crate::model::MarkName;
        let required = self.required_purge(&target.controller_seat, 1.0)?;
        let mut marks = Vec::new();
        for (name, mark) in [
            ("strife", MarkName::Strife), ("conspiracy", MarkName::Conspiracy), ("doom", MarkName::Doom),
            ("destiny", MarkName::Destiny), ("shadow", MarkName::Shadow), ("vorlon", MarkName::Vorlon),
        ] {
            if self.simple_purgeable_total(target, mark)? >= required && !self.purge_mark_blocked(mark)? {
                marks.push(name);
            }
        }
        Ok(marks)
    }

    /// The controlled cards whose marks can pay an activation's `purgeFactionMarkCost`.
    pub(super) fn mark_cost_holders(
        &self,
        actor: &str,
        mark: MarkName,
    ) -> EngineResult<Vec<(&CardInstance, i64)>> {
        self.fate_awaits_guard()?;
        let mut holders = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card)
                || !matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet | CardType::Location)
            {
                continue;
            }
            let count = super::helpers::safe_integer(self.simple_purgeable_total(card, mark)?, "purgeable marks")?;
            if count > 0 {
                holders.push((card, count));
            }
        }
        Ok(holders)
    }

    // ts: Engine.groupReadyCandidates
    pub(super) fn group_ready_candidates(&self, actor: &str, wanted: &str) -> EngineResult<Vec<String>> {
        let spec: crate::model::ReadyActionSpec =
            super::helpers::literal(serde_json::json!({"preserve": false, "own": true}))?;
        let mut found = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            let definition = self.def(card)?;
            if !self.in_play(card)
                || definition.primary_type != CardType::Character
                || !self.has_character_trait(Some(card), &definition, wanted)?
                || !self.ready_target_legal(actor, &spec, card)?
            {
                continue;
            }
            let led = led_fleet_ids(&self.state, card);
            let committed = self.state.conflicts.iter().any(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && conflict.commitments.iter().any(|entry| {
                        (entry.instance_id == card.id
                            && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                            || led.contains(&entry.instance_id.as_str()))
                            && action_active(&self.state, entry.card_action_id.as_deref())
                    })
            });
            if !committed {
                found.push(card.id.clone());
            }
        }
        Ok(found)
    }

    /// The printed cost of an incarnation's host, if it is in play with a defined one.
    fn incarnate_host_cost(&self, source: &CardInstance) -> EngineResult<Option<f64>> {
        let Some(host) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id)) else {
            return Ok(None);
        };
        let definition = self.def(host)?;
        if !self.in_play(host) || definition.undefined_influence_cost == Some(true) {
            return Ok(None);
        }
        Ok(definition.printed_cost.map(|cost| cost as f64))
    }

    // ts: Engine.activationTargetOptions and finishActivate, requireRecentUnrestIncrease
    /// Not part of `activatedTargetLegal`, so it never hides an ability choice.
    pub(super) fn unrest_requirement_met(
        &self,
        actor: &str,
        ability: &ActivatedBehavior,
        target_id: Option<&str>,
    ) -> EngineResult<bool> {
        if ability.require_recent_unrest_increase != Some(true) {
            return Ok(true);
        }
        let Some(id) = target_id else {
            return Ok(false);
        };
        self.unrest_increased_since_action(
            actor,
            &self.target_seat(&[id], actor),
            ability.recent_unrest_this_turn == Some(true),
        )
    }

    pub(super) fn unrest_increased_since_action(
        &self,
        actor: &str,
        seat_id: &str,
        this_turn: bool,
    ) -> EngineResult<bool> {
        let last = faction(&self.state, actor)?.last_substantive_sequence;
        let ordinal = self.state.action_ordinal.get(actor).copied().unwrap_or(0);
        Ok(self.state.change_log.iter().any(|entry| {
            entry.kind == DirectedChangeRecordKind::Unrest
                && entry.unrest_seat_id.as_deref() == Some(seat_id)
                && entry.amount > 0
                && !entry.reversed
                && (!this_turn || entry.turn.is_none_or(|turn| turn == self.state.turn))
                && match entry.action_ordinals.as_ref() {
                    Some(ordinals) => ordinals.get(actor).copied().unwrap_or(0) == ordinal,
                    None => entry.sequence > last,
                }
        }))
    }

    /// The restrictions `activatedTargetLegal` reads from the source's own card: a used
    /// transformer search, a Sheridan target, an extra conflict and a ship to return.
    fn source_restriction_allows(
        &self,
        actor: &str,
        source: &CardInstance,
        behavior: Option<&Behavior>,
        ability: &ActivatedBehavior,
        target: Option<&CardInstance>,
    ) -> EngineResult<bool> {
        let Some(behavior) = behavior else {
            return Ok(true);
        };
        if let Some(character) = behavior.character.as_ref() {
            // ts: Engine.transformerSearchUsed
            if character.transformer_search.is_some()
                && self.state.source_actions.iter().flatten().any(|action| {
                    action.source_id == source.id
                        && action.game_use_key.as_deref() == Some("delenn-transformer-search")
                })
            {
                return Ok(false);
            }
            if flag(character.target_sheridan) {
                let Some(target) = target else {
                    return Ok(false);
                };
                if !self.def(target)?.name.to_lowercase().contains("sheridan") {
                    return Ok(false);
                }
            }
            if flag(character.initiate_hand_conflict_extra)
                && !self.extra_hand_conflict_target_legal(actor, source)?
            {
                return Ok(false);
            }
        }
        // `shadowShipReturnPairs` needs the named ship in the discard pile.
        if ability.target == ActivatedBehaviorTarget::NoneValue
            && let Some(spec) = behavior
                .location
                .as_ref()
                .and_then(|l| l.purge_mark_return_named.as_ref())
        {
            for card in self.state.instances.values() {
                if card.owner_seat == actor
                    && card.zone == ZoneName::Discard
                    && self.def(card)?.name == spec.name
                {
                    return Err(EngineError::Unsupported(
                        "activatedTargetLegal: a ship to return",
                    ));
                }
            }
            return Ok(false);
        }
        Ok(true)
    }

    // ts: Engine.activatedTargetLegal, for a supported ability
    pub(super) fn activation_target_legal(
        &self,
        actor: &str,
        source: &CardInstance,
        activated: Supported<'_>,
        target: Option<&CardInstance>,
        target_id: Option<&str>,
    ) -> EngineResult<bool> {
        let ability = activated.ability;
        // ts: Engine.activatedTargetLegal, deckService "reprogram"
        if reprogram_activation(ability) {
            let Some(target) = target else {
                return Ok(false);
            };
            if self.reprogram_hosts(actor, target)?.is_empty() {
                return Ok(false);
            }
        }
        if let Some(kind) = ability.medical_service {
            let price = ability.influence_cost.map_or(0.0, |cost| cost.0)
                + foreign_activation_surcharge(actor, source, ability)
                + if ability.rotate { self.host_rotate_influence_cost(source)? } else { 0.0 };
            return Ok(self.payment_spendable(faction(&self.state, actor)?)? >= price
                && self.medical_service_available(actor, source, kind)?);
        }
        if ability.peace_tension == Some(true) {
            return Ok(!self.affordable_peace_tensions(actor)?.is_empty());
        }
        if nobody_psi_win_cost(ability)
            && (!self.behavior(source)?.is_some_and(|rule| rule.id == "agenda.nobody-can-stop-us")
                || source.effect_counters.as_ref().and_then(|counters| counters.get("psi-win"))
                    .copied().unwrap_or(0) < 3)
        {
            return Ok(false);
        }
        if zathras_effect(ability, Some("restore-text")) {
            let Some(target) = target else {
                return Ok(false);
            };
            if (target.converted_card_type.is_none() && self.def(target)?.primary_type != CardType::Enhancement)
                || !self.in_play(target)
                || !self.host_text_blanked(target)?
            {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, opposing a conflict against a favor
        if ability.target == ActivatedBehaviorTarget::Conflict
            && ability.ops.iter().any(|op| {
                serde_json::to_value(op).is_ok_and(|op| op.get("op").and_then(Value::as_str) == Some("conflictStrength") && op.get("role").and_then(Value::as_str) == Some("oppose"))
            })
            && self.state.favor_obligations.iter().flatten().any(|duty| {
                duty.recipient == actor && duty.conflict_id.as_deref() == target_id
            })
        {
            return Ok(false);
        }
        // ts: Engine.activatedTargetLegal, targetOtherZathras
        if ability.target_other_zathras == Some(true) {
            let Some(target) = target else {
                return Ok(false);
            };
            if target.id == source.id
                || !self.is_current_zathras_character(target)?
                || !self.in_play(target)
                || target.rotated
                || target.neutralized
                || !self.can_rotate_for_activation(target, actor)?
                || self.payment_spendable(faction(&self.state, actor)?)?
                    < self.host_rotate_influence_cost(source)? + self.host_rotate_influence_cost(target)?
            {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, minimumTargetPsi
        if let Some(minimum) = ability.minimum_target_psi {
            let Some(target) = target else {
                return Ok(false);
            };
            let definition = self.def(target)?;
            if self.reader().current_ability(target, &definition, AbilityName::Psi)? < minimum.0 {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, requireElderAboveBabylon
        if ability.require_elder_above_babylon == Some(true)
            && self.state.shadow_influence.max(self.state.vorlon_influence) as f64
                <= self.effective_babylon_influence()?.0
        {
            return Ok(false);
        }
        // ts: Engine.activatedTargetLegal, forbidAmbassadorTarget
        if ability.forbid_ambassador_target == Some(true)
            && let Some(target) = target
            && self.state.factions.iter().any(|seat| seat.ambassador_instance_id.as_deref() == Some(target.id.as_str()))
        {
            return Ok(false);
        }
        // ts: Engine.activatedTargetLegal, targetPassedSinceLastAction
        if ability.target_passed_since_last_action == Some(true) {
            let seat_id = target
                .map(|card| card.controller_seat.as_str())
                .or_else(|| target_id.map(|id| id.strip_prefix("seat:").unwrap_or(id)));
            let own = faction(&self.state, actor)?;
            let since = own.last_substantive_sequence.max(own.last_pass_sequence.unwrap_or(-1));
            if !active_factions(&self.state)
                .any(|seat| Some(seat.seat_id.as_str()) == seat_id && seat.last_pass_sequence.unwrap_or(-1) > since)
            {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, conflictMustTargetController
        if ability.conflict_must_target_controller == Some(true) {
            let Some(conflict) = self.state.conflicts.iter().find(|c| Some(c.id.as_str()) == target_id) else {
                return Ok(false);
            };
            if !self.conflict_targets_controller(conflict, &source.controller_seat)? {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, counterPayment
        if let Some(cost) = ability.counter_payment.as_ref()
            && (source.effect_counters.as_ref().and_then(|counters| counters.get(cost.counter.as_str()))
                .copied().unwrap_or(0) as f64) < cost.amount.0
        {
            return Ok(false);
        }
        // ts: Engine.activatedTargetLegal, requireConvertedType
        if let Some(wanted) = ability.require_converted_type
            && serde_json::to_value(source.converted_card_type).ok() != serde_json::to_value(Some(wanted)).ok()
        {
            return Ok(false);
        }
        // ts: Engine.activatedTargetLegal, printedPayment
        if let Some(payment) = ability.printed_payment.as_ref() {
            let definition = self.def(source)?;
            if self.reader().effective_printed_ability(source, &definition, payment.ability)? < payment.amount as f64 {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, requireLeadingFleet
        if ability.require_leading_fleet == Some(true) {
            let led = led_fleet_ids(&self.state, source);
            if ability.target == ActivatedBehaviorTarget::Fleet
                && !target.is_some_and(|card| led.contains(&card.id.as_str()))
            {
                return Ok(false);
            }
            let chosen = target_id.filter(|id| led.contains(id)).or_else(|| led.first().copied());
            let Some(fleet) = chosen.and_then(|id| self.state.instances.get(id)) else {
                return Ok(false);
            };
            if !self.in_play(fleet)
                || fleet.neutralized
                || fleet.controller_seat != actor
                || self.def(fleet)?.primary_type != CardType::Fleet
                || has_op(ability, "repairLedFleet")? && self.fleet_repair_blocked(fleet)?
            {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, suppliedParticipation
        if ability.supplied_participation == Some(true) {
            let mut allowed = false;
            for conflict in self.state.conflicts.iter().filter(|conflict| Some(conflict.id.as_str()) == target_id) {
                for role in [crate::model::SupportOrOppose::Support, crate::model::SupportOrOppose::Oppose] {
                    allowed = allowed || self.can_participate(source, conflict, role, &source.controller_seat)?;
                }
            }
            if !allowed {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, requireFactionEnhancement
        if ability.require_faction_enhancement == Some(true) && source.enhanced_faction_seat.as_deref() != Some(actor) {
            return Ok(false);
        }
        // ts: Engine.activatedTargetLegal, requireReadyTarget
        if ability.require_ready_target == Some(true) {
            let Some(target) = target else {
                return Ok(false);
            };
            // A card of another seat is never legal for these; asking whether it could rotate
            // would reach the untranslated foreign-fleet clause of canRotateCard.
            if target.controller_seat != actor
                && (ability.target == ActivatedBehaviorTarget::ControlledCharacter
                    || ability.require_target_controlled == Some(true))
            {
                return Ok(false);
            }
            if target.rotated
                || target.neutralized
                || !self.can_rotate_for_activation(target, actor)?
                || self.payment_spendable(faction(&self.state, actor)?)? < self.host_rotate_influence_cost(target)?
            {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, rotateTargetAndPurgeMark
        if ability.rotate_target_and_purge_mark == Some(true)
            && let Some(target) = target
            && (target.rotated
                || target.neutralized
                || target.neutralized_at_turn == Some(self.state.turn)
                || self.removable_marks(target)?.is_empty())
        {
            return Ok(false);
        }
        // ts: Engine.activatedTargetLegal, purgeFactionMarkCost
        if let Some(cost) = generic_mark_cost(ability) {
            let mut total = 0.0;
            for (_, count) in self.mark_cost_holders(actor, cost.mark)? {
                total += count as f64;
            }
            if self.purge_mark_blocked(cost.mark)? || total < cost.amount as f64 {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, requireInfluenceRewardRace and supportStrengthAbility
        if ability.require_influence_reward_race.is_some() || ability.support_strength_ability.is_some() {
            let Some(conflict) = self.state.conflicts.iter().find(|c| Some(c.id.as_str()) == target_id) else {
                return Ok(false);
            };
            if let Some(race) = ability.require_influence_reward_race.as_ref() {
                let wanted = serde_json::to_value(race).ok();
                let mut rewarded = false;
                for seat in active_factions(&self.state) {
                    rewarded |= serde_json::to_value(&seat.race).ok() == wanted
                        && super::stat_reads::conflict_can_reward_faction(&self.state, conflict, &seat.seat_id)?;
                }
                if !rewarded {
                    return Ok(false);
                }
            }
            if let Some(used) = ability.support_strength_ability {
                let named = super::participation::ability_named(&conflict.r#type) == Some(used)
                    || conflict.alternate_participation_abilities.contains(&used);
                if !named
                    || !self.ability_use_allowed(source, used, crate::model::SupportOrOppose::Support, conflict, used)?
                {
                    return Ok(false);
                }
            }
        }
        // ts: Engine.activatedTargetLegal, the five combined marks of agendaRoundNeutralize
        if ability.ops.iter().any(|op| op.op() == "agendaRoundNeutralize") {
            let Some(target) = target else {
                return Ok(false);
            };
            let mut marks = 0.0;
            for mark in [MarkName::Doom, MarkName::Shadow, MarkName::Vorlon] {
                marks += self.mark_total(target, mark)?;
            }
            if marks < 5.0 {
                return Ok(false);
            }
        }
        if jeffrey_tension_rule(ability)
            && !self.behavior(source)?.is_some_and(|rule| rule.id == "character.jeffrey-sinclair")
        {
            return Ok(false);
        }
        if lise_mercenary_bid(ability)
            && !self.behavior(source)?.is_some_and(|rule| {
                matches!(rule.id.as_str(), "character.lise-hampton-edgars" | "character.william-edgars")
            })
        {
            return Ok(false);
        }
        if shelah_ability_penalty(ability)
            && !self.behavior(source)?.is_some_and(|rule| rule.id == "character.shelah")
        {
            return Ok(false);
        }
        if doctor_standard_healing(ability) {
            let Some(target) = target else { return Ok(false); };
            if !self.in_play(target) || self.def(target)?.primary_type != CardType::Character
                || target.cannot_heal_until_turn == Some(Some(self.state.turn))
                || target.neutralized_at_turn == Some(self.state.turn)
                || (target.neutralized && target.zone != ZoneName::InnerCircle)
                || (!target.neutralized && target.normal_damage == 0)
            {
                return Ok(false);
            }
            guard(self.healing_influence_cost(target, 1.0)? != 0.0,
                "Doctor Franklin: a paid healing target")?;
        }
        if stephen_healing(ability) {
            let Some(target) = target else { return Ok(false); };
            if !self.behavior(source)?.is_some_and(|behavior| behavior.id == "character.stephen-franklin")
                || !self.in_play(target) || self.def(target)?.primary_type != CardType::Character
            {
                return Ok(false);
            }
            if flag(ability.target_actor_ambassador_injured)
                && (faction(&self.state, actor)?.ambassador_instance_id.as_deref() != Some(target.id.as_str())
                    || (!target.neutralized && target.normal_damage == 0 && target.severe_damage == 0))
            {
                return Ok(false);
            }
            guard(self.healing_influence_cost(target, 1.0)? != 0.0, "Stephen Franklin: a paid healing target")?;
        }
        if med_lab_healing(ability) {
            let Some(target) = target else { return Ok(false); };
            if !self.behavior(source)?.is_some_and(|behavior| behavior.id == "enhancement.med-lab")
                || !self.in_play(target) || self.def(target)?.primary_type != CardType::Character
                || (flag(ability.healing_ready_target) && (target.rotated || target.neutralized))
                || self.mark_total(target, MarkName::Shadow)? > 0.0
                || self.mark_total(target, MarkName::Vorlon)? > 0.0
            {
                return Ok(false);
            }
            guard(self.healing_influence_cost(target, 1.0)? > 0.0, "Med Lab: an additional healing fee")?;
        }
        if chambers_healing(ability) {
            let Some(target) = target else { return Ok(false); };
            if !self.behavior(source)?.is_some_and(|behavior| behavior.id == "character.dr-sarah-chambers")
                || !self.in_play(target) || self.def(target)?.primary_type != CardType::Character
                || (ability.healing == Some(crate::model::ActivatedBehaviorHealing::Unneutralize)
                    && (!target.neutralized || target.severe_damage != 0))
            {
                return Ok(false);
            }
            guard(self.healing_influence_cost(target, 1.0)? != 0.0, "Sarah Chambers: a paid healing target")?;
        }
        if matheson_healing(ability) {
            let Some(target) = target else { return Ok(false); };
            if !self.in_play(target) || self.def(target)?.primary_type != CardType::Character {
                return Ok(false);
            }
        }
        if flag(ability.target_participant_in_influence_transfer) {
            let Some(target) = target else { return Ok(false); };
            if !self.behavior(source)?.is_some_and(|behavior| behavior.id == "character.mr-adams")
                || !self.adams_transfer_participant(actor, target)?
            {
                return Ok(false);
            }
        }
        if let Some(spec) = sector_90_ready(ability) {
            let Some(target) = target else { return Ok(false); };
            if !self.behavior(source)?.is_some_and(|behavior| behavior.id == "location.sector-90")
                || !self.ready_target_legal(actor, spec, target)?
                || self.payment_spendable(faction(&self.state, actor)?)? < self.ready_action_cost(spec, target)?
            {
                return Ok(false);
            }
        }
        if flag(ability.brakiri_strength) {
            return Ok(target.is_none() && source.controller_seat == actor
                && !source.rotated && !source.neutralized
                && self.behavior(source)?.is_some_and(|behavior| behavior.id == "character.brakiri-priest")
                && self.can_rotate_for_activation(source, actor)?
                && !self.brakiri_hand_candidates(actor)?.is_empty());
        }
        if thug_mark_activation(ability) {
            let Some(target) = target else { return Ok(false); };
            let definition = self.def(source)?;
            if !self.behavior(source)?.is_some_and(|behavior| behavior.id == "character.thug")
                || !self.has_character_trait(Some(source), &definition, "Nightwatch")?
                || !self.loyal_to(target, Some(&faction(&self.state, actor)?.race))?
            {
                return Ok(false);
            }
        }
        if sniper_activation(ability) {
            let Some(target) = target else { return Ok(false); };
            let definition = self.def(source)?;
            if !self.behavior(source)?.is_some_and(|behavior| behavior.id == "character.sniper")
                || !self.has_character_trait(Some(source), &definition, "Nightwatch")?
                || self.payment_spendable(faction(&self.state, actor)?)? < self.sniper_target_cost(actor, target)?
            {
                return Ok(false);
            }
        }
        if second_squadron_activation(ability) {
            let Some(target) = target else { return Ok(false); };
            if !self.in_play(target) || self.def(target)?.primary_type != CardType::Location
                || !self.behavior(source)?.is_some_and(|behavior| behavior.id == "enhancement.second-squadron")
            {
                return Ok(false);
            }
            if !self.second_squadron_conflict_target(source, target)? {
                return Ok(false);
            }
        }
        if drakh_raiders_attack(ability) {
            let Some(target) = target else { return Ok(false); };
            let target_definition = self.def(target)?;
            if !self.behavior(source)?.is_some_and(|behavior| behavior.id == "fleet.drakh-raiders")
                || !self.in_play(target) || target_definition.primary_type != CardType::Fleet
                || target.controller_seat == actor || target.rotated || target.neutralized
                || !self.can_effect_rotate_fleet(actor, target)?
            {
                return Ok(false);
            }
            let source_definition = self.def(source)?;
            if self.reader().current_ability(target, &target_definition, AbilityName::Military)?
                >= self.reader().current_ability(source, &source_definition, AbilityName::Military)?
            {
                return Ok(false);
            }
        }
        let hyach = hyach_matriarch_activation(ability);
        if movekk_activation(ability) || hyach {
            let Some(target) = target else { return Ok(false); };
            let definition = self.def(target)?;
            let behavior_id = if hyach { "character.hyach-matriarch" } else { "character.movekk" };
            if !self.in_play(target) || !matches!(definition.primary_type, CardType::Character | CardType::Fleet)
                || !self.behavior(source)?.is_some_and(|behavior| behavior.id == behavior_id)
                || self.reader().implants_psi_protected(target)?
            {
                return Ok(false);
            }
            if hyach {
                if target.rotated || target.neutralized || self.state.factions.iter().any(|seat| {
                    seat.ambassador_instance_id.as_deref() == Some(target.id.as_str())
                }) {
                    return Ok(false);
                }
            } else if !self.loyal_to(target, Some("Shadow"))? {
                return Ok(false);
            }
            let source_definition = self.def(source)?;
            let source_psi = self.reader().current_ability(source, &source_definition, AbilityName::Psi)?;
            for ability in super::participation::ABILITIES {
                if self.reader().current_ability(target, &definition, ability)? >= source_psi {
                    return Ok(false);
                }
            }
        }
        if gerontocracy_spending(ability) {
            let Some(target) = target else { return Ok(false); };
            if !self.behavior(source)?.is_some_and(|behavior| behavior.id == "enhancement.gerontocracy")
                || source.effect_counters.as_ref().and_then(|counters| counters.get("wisdom")).copied().unwrap_or(0) < 5
                || !self.is_species_member(target, "Hyach")?
            {
                return Ok(false);
            }
        }
        if looking_ahead_inspection(ability)
            && (source.enhanced_faction_seat.as_deref() != Some(actor)
                || !self.behavior(source)?.is_some_and(|behavior| behavior.id == "conflict.looking-ahead"))
        {
            return Ok(false);
        }
        if ability.cancel_war_or_card_conflict == Some(true) && self.elder_cancel_conflicts().is_empty() {
            return Ok(false);
        }
        if condition_activation(ability) {
            if let Some(name) = ability.require_source_trait.as_deref()
                && !self.has_character_trait(Some(source), &*self.def(source)?, name)?
            {
                return Ok(false);
            }
            let kind = super::sponsor_costs::js_name(&ability.condition_action).unwrap_or_default();
            if !self.condition_action_legal(actor, source, &kind, target, target_id)? {
                return Ok(false);
            }
        }
        if quest_activation(ability) {
            let Some(card) = target else { return Ok(false) };
            if !self.in_play(card) || card.neutralized || self.def(card)?.primary_type != CardType::Character
                || card.controller_seat != actor || self.is_techno_mage(card)?
            {
                return Ok(false);
            }
        }
        let continuity = self.continuity_kind(source)?;
        if self.agenda_victory_action_legal(actor, source, target)? == Some(false) {
            return Ok(false);
        }
        // ts: Engine.activatedTargetLegal, a colony agenda needs a legal location target
        if continuity == Some(ContinuityCardPolicy::Colony)
            && !match target {
                Some(target) => self.politics_colony_target(actor, source, target)?,
                None => false,
            }
        {
            return Ok(false);
        }
        // ts: Engine.activatedTargetLegal, an incarnation needs a priced host in play
        if continuity == Some(ContinuityCardPolicy::Incarnate) && self.incarnate_host_cost(source)?.is_none() {
            return Ok(false);
        }
        if continuity == Some(ContinuityCardPolicy::Legend) && !self.legend_has_sheridan()? {
            return Ok(false);
        }
        if activated.calls_hope_vote
            && !match self.ambassador_card(faction(&self.state, actor)?) {
                Some(ambassador) => self.character_service_ready(actor, ambassador, "hope-vote")?,
                None => false,
            }
        {
            return Ok(false);
        }
        if activated.needs_power_targets && self.response_power_targets(actor)?.is_empty() {
            return Ok(false);
        }
        if activated.needs_kulan_fleet && self.kulan_fleets(actor, source)?.is_empty() {
            return Ok(false);
        }
        // ts: Engine.ongoingActivationLegal, the kosh kind.
        if ability.ops.iter().any(|op| matches!(op,
            crate::model::EffectOp::Object64(op) if op.kind == crate::model::OngoingCardPolicy::Kosh))
            && !self.kosh_activation_legal(actor)?
        {
            return Ok(false);
        }
        // ts: Engine.ongoingActivationLegal, the jump-gate kind.
        if ability.ops.iter().any(|op| matches!(op,
            crate::model::EffectOp::Object64(op) if op.kind == crate::model::OngoingCardPolicy::JumpGate))
            && !self.jump_gate_activation_legal(actor, source)?
        {
            return Ok(false);
        }
        // ts: Engine.ongoingActivationLegal, the lochley kind.
        if ability.ops.iter().any(|op| matches!(op,
            crate::model::EffectOp::Object64(op) if op.kind == crate::model::OngoingCardPolicy::Lochley))
            && !self.lochley_activation_legal(actor, source)?
        {
            return Ok(false);
        }
        // ts: Engine.ongoingActivationLegal, the untargeted Galen storage option.
        if activated.needs_galen_storage
            && (self.ongoing_kind(source)? != Some(crate::model::OngoingCardPolicy::Galen)
                || source.effect_counters.as_ref().and_then(|counters| counters.get("galenStored"))
                == Some(&self.state.turn)
                || self.hand(actor)?.is_empty())
        {
            return Ok(false);
        }
        let behavior = self.behavior(source)?;
        let behavior = behavior.as_deref().map(|behavior| &**behavior);
        if silent_majority_activation(ability) {
            let Some(target) = target else {
                return Ok(false);
            };
            if !behavior.is_some_and(|behavior| behavior.id == "enhancement.silent-majority")
                || target.controller_seat != actor
                || self.def(target)?.identity_class != IdentityClass::Multiple
                || self.silent_majority_payers(actor, source)?.is_empty()
            {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, sponsorShadowWarCard
        if killing_us_sponsorship(ability) && self.killing_us_candidates(actor)?.is_empty() {
            return Ok(false);
        }
        // ts: Engine.activatedTargetLegal, hiddenCardAction guess-contingency
        if trakis_guess_contingency(ability) {
            let cost = ability.influence_cost.map_or(0.0, |cost| cost.0);
            if self.payment_spendable(faction(&self.state, actor)?)? < cost + self.host_rotate_influence_cost(source)? {
                return Ok(false);
            }
            let Some(target) = target else { return Ok(false); };
            return Ok(self.in_play(target) && self.def(target)?.primary_type == CardType::Contingency);
        }
        // ts: Engine.activatedTargetLegal, contingencyInspectionTeeps
        if psi_spies_inspection(ability) {
            return match target {
                Some(target) => self.contingency_teep_target_legal(actor, source, target),
                None => Ok(false),
            };
        }
        // ts: Engine.activatedTargetLegal, hiddenCardAction return-contingency
        if refa_return_contingency(ability) {
            if self.payment_spendable(faction(&self.state, actor)?)? < self.host_rotate_influence_cost(source)? {
                return Ok(false);
            }
            let Some(target) = target else { return Ok(false); };
            return Ok(behavior.is_some_and(|behavior| behavior.id == "character.emperor-refa")
                && self.in_play(target)
                && self.def(target)?.primary_type == CardType::Contingency
                && target.face_down
                && target.controller_seat != actor);
        }
        // ts: Engine.activatedTargetLegal, deckService mage-recovery
        if tech_mage_recovery(ability)
            && (!behavior.is_some_and(|behavior| behavior.id == "enhancement.the-tech")
                || self.mage_recovery_cards(actor)?.is_empty())
        {
            return Ok(false);
        }
        // ts: Engine.policyTargetLegal, ranger-strike, with the rotateTargetCost check
        if ranger_strike(ability) {
            let Some(target) = target else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "group.ranger-strike-team")
                || !self.in_play(target)
                || target.controller_seat != actor
                || target.rotated
                || target.neutralized
                || target.neutralized_at_turn == Some(self.state.turn)
                || !self.can_rotate_card_for_cost(target)?
                || self.action_banned(target, "media-restore")?
                || self.payment_spendable(faction(&self.state, actor)?)? < self.host_rotate_influence_cost(target)?
                || self.def(target)?.primary_type != CardType::Fleet
            {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, payTargetPrintedCostWithoutDiscount, militaryBelowShadowInfluence
        // and requireDefinedPrintedCost
        if forced_evolution_neutralize(ability) {
            let Some(target) = target else { return Ok(false); };
            let definition = self.def(target)?;
            let Some(cost) = definition.printed_cost else { return Ok(false); };
            let price = cost as f64 + self.host_rotate_influence_cost(source)?;
            if definition.undefined_influence_cost == Some(true)
                || self.payment_spendable(faction(&self.state, actor)?)? < price
                || target.neutralized
                || self.reader().current_ability(target, definition.as_ref(), AbilityName::Military)?
                    >= self.state.shadow_influence as f64
            {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, targetSupportingWarLocation
        if shadow_aid_boost(ability) {
            let Some(target) = target else { return Ok(false); };
            let mut supported = false;
            for conflict in &self.state.conflicts {
                let location = conflict.target_location_id.is_some()
                    || match conflict.target_card_id.as_deref().and_then(|id| self.state.instances.get(id)) {
                        Some(card) => self.def(card)?.primary_type == CardType::Location,
                        None => false,
                    };
                supported |= conflict.status == ConflictStateStatus::Initiated
                    && conflict.war
                    && location
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == target.id
                            && entry.role == crate::model::CommitmentRole::Support
                            && entry.entry_generation.is_none_or(|generation| generation == target.entry_generation)
                            && action_active(&self.state, entry.card_action_id.as_deref())
                    });
            }
            if !supported {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, withdrawHostConflictType
        if let Some(kind) = ability.withdraw_host_conflict_type.as_deref().filter(|_| deception_withdrawal(ability)) {
            let spec = crate::model::ReadyActionSpec {
                preserve: false, own: Some(true), cost: None, withdraw: None, inner_circle: None,
                other_controller: None, withdraw_only_conflict: None, no_repeat_only_conflict: None,
                no_repeat_conflict: None, ban_previous_action: None,
            };
            let Some(host) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id)) else {
                return Ok(false);
            };
            if !self.in_play(host)
                || host.controller_seat != actor
                || !self.ready_target_legal(actor, &spec, host)?
                || !self.state.conflicts.iter().any(|conflict| {
                    Some(conflict.id.as_str()) == target_id
                        && conflict.r#type == kind
                        && conflict.status == ConflictStateStatus::Initiated
                        && conflict.commitments.iter().any(|entry| {
                            entry.instance_id == host.id
                                && entry.role != crate::model::CommitmentRole::Leader
                                && entry.entry_generation.is_none_or(|generation| generation == host.entry_generation)
                                && action_active(&self.state, entry.card_action_id.as_deref())
                        })
                })
            {
                return Ok(false);
            }
        }
        // ts: Engine.policyTargetLegal, destiny and racial-cooperation
        if (destiny_policy(ability) || racial_cooperation_policy(ability))
            && let Some(kind) = ability.policy_action
            && !self.policy_target_legal(actor, source, kind, target, target_id)?
        {
            return Ok(false);
        }
        // ts: Engine.specialistTargetLegal, suarez
        if suarez_group_blank(ability) {
            let Some(target) = target else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "character.suarez")
                || !self.in_play(target)
                || source.zone != ZoneName::InnerCircle
                || self.def(target)?.primary_type != CardType::Group
            {
                return Ok(false);
            }
        }
        if lethke_retains_top(ability) {
            return Ok(behavior.is_some_and(|behavior| behavior.id == "character.lethke-zum-bartrado")
                && source.controller_seat == actor && !source.face_down && !source.rotated
                && !source.neutralized && source.neutralized_at_turn != Some(self.state.turn)
                && source.retained_deck_entry.is_none() && self.in_play(source)
                && !self.action_banned(source, "activate:default")?
                && self.can_rotate_for_activation(source, actor)?
                && self.lethke_has_current_tops()?);
        }
        if lurkers_activation(ability)
            && (!behavior.is_some_and(|behavior| behavior.id == "group.lurkers")
                || !target.is_some_and(|target| self.state.conflicts.iter().any(|conflict| {
                    conflict.status == ConflictStateStatus::Initiated && conflict.r#type == "intrigue"
                        && conflict.commitments.iter().any(|entry| entry.instance_id == target.id)
                })))
        {
            return Ok(false);
        }
        if first_squadron_activation(ability) {
            let Some(target) = target else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "enhancement.first-squadron")
                || !self.first_squadron_conflict_target(source, target)?
            {
                return Ok(false);
            }
        }
        if deep_agent_draw_ban(ability) {
            let Some(target_id) = target_id else { return Ok(false); };
            let seat_id = self.target_seat(&[target_id], actor);
            let owner = faction(&self.state, actor)?;
            if !behavior.is_some_and(|behavior| behavior.id == "character.deep-agent")
                || !self.has_character_trait(Some(source), self.def(source)?.as_ref(), "Nightwatch")?
                || !active_factions(&self.state).any(|seat| {
                    seat.seat_id == seat_id && seat.race != owner.race
                })
            {
                return Ok(false);
            }
        }
        if saboteurs_unrest_opposition(ability)
            && (!behavior.is_some_and(|behavior| behavior.id == "group.saboteurs")
                || !self.conflict_by_id(target_id).is_some_and(|conflict| {
                    conflict.status == ConflictStateStatus::Initiated && !conflict.multi_side
                }))
        {
            return Ok(false);
        }
        if mothership_admission(ability) {
            let Some(target) = target else { return Ok(false); };
            let Some(amount) = self.mothership_chaos_cost(actor, source, target)? else { return Ok(false); };
            if self.mothership_chaos_holders(actor).iter().map(|holder| holder.chaos).sum::<i64>() < amount {
                return Ok(false);
            }
        }
        if watch_your_back(ability) {
            let Some(target) = target else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "conflict.watch-your-back")
                || source.converted_card_type != Some(EnhancementOrContingencyOrAftermath::Aftermath)
                || source.enhanced_faction_seat.as_deref() != Some(actor)
                || !self.in_play(target) || target.controller_seat != actor
                || self.def(target)?.primary_type != CardType::Character
                || (!self.watch_healing_affordable(actor,target)? && self.watch_attachments(target)?.is_empty())
            {
                return Ok(false);
            }
        }
        if assault_troops_paid_strength(ability) {
            let Some(conflict) = self.conflict_by_id(target_id) else { return Ok(false); };
            let Some(location) = conflict.target_location_id.as_deref().or(conflict.target_card_id.as_deref())
                .and_then(|id| self.state.instances.get(id))
            else { return Ok(false); };
            if !self.in_play(location) || self.def(location)?.primary_type != CardType::Location {
                return Ok(false);
            }
        }
        if justin_mark_doubling(ability) {
            let Some(target) = target else { return Ok(false); };
            let seat = faction(&self.state, actor)?;
            if !behavior.is_some_and(|behavior| behavior.id == "character.justin")
                || source.sponsored_by_seat.as_deref() != Some(actor)
                || source.last_entry_method != Some(crate::model::CardInstanceLastEntryMethod::Sponsor)
                || !self.in_play(target) || self.def(target)?.primary_type != CardType::Character
                || target.controller_seat != actor
                || self.faction_mark_gain_blocked(actor,MarkName::Shadow)?
                || self.faction_has_mark(seat,MarkName::Vorlon)?
                || !self.mark_gain_allowed(target,MarkName::Shadow)?
                || self.payment_spendable(seat)?
                    < 5.0 * self.mark_total(target,MarkName::Shadow)? + self.host_rotate_influence_cost(source)?
            {
                return Ok(false);
            }
        }
        // ts: Engine.specialistTargetLegal, alwyn
        if alwyn_fleet_damage(ability) {
            let Some(target) = target else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "character.alwyn")
                || !self.in_play(target)
                || self.def(target)?.primary_type != CardType::Fleet
            {
                return Ok(false);
            }
        }
        // ts: Engine.specialistTargetLegal, dagool
        if dagool_transfer(ability) {
            let Some(target) = target else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "character.dagool")
                || !self.in_play(target)
                || target.controller_seat != actor
                || self.def(target)?.primary_type != CardType::Character
                || self.dagool_origins(actor, target).is_empty()
            {
                return Ok(false);
            }
        }
        // ts: Engine.specialistTargetLegal, mage-promotion
        if take_over_promotion(ability) {
            let Some(target) = target else { return Ok(false); };
            let definition = self.def(target)?;
            if !self.in_play(target)
                || target.controller_seat != actor
                || target.zone != ZoneName::Support
                || definition.primary_type != CardType::Character
                || !self.has_character_trait(Some(target), definition.as_ref(), "Techno-mage")?
                || self.promotion_restriction(target)?
            {
                return Ok(false);
            }
        }
        // ts: Engine.specialistTargetLegal, staff
        if galens_staff(ability) {
            let Some(target) = target else { return Ok(false); };
            let host = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id));
            let Some(host) = host else { return Ok(false); };
            if !self.in_play(target)
                || !self.in_play(host)
                || host.neutralized
                || host.controller_seat != actor
                || self.reader().card_irrevocable(target)?
            {
                return Ok(false);
            }
            let mut conference = self.conference_cards(actor, "aftermath")?;
            conference.extend(self.conference_cards(actor, "enhancement")?);
            if !conference.iter().any(|(id, _, _)| id == &target.id) {
                return Ok(false);
            }
            let definition = self.content.definition(&target.definition_id);
            let mut marked = false;
            for mark in [MarkName::Shadow, MarkName::Vorlon, MarkName::Conspiracy, MarkName::Destiny, MarkName::Strife, MarkName::Doom] {
                if self.definition_played_mark(definition, mark)? {
                    marked = true;
                    break;
                }
            }
            if !marked {
                return Ok(false);
            }
        }
        // ts: Engine.specialistTargetLegal, darkness
        if darkness_shadow_transfer(ability) {
            let Some(target) = target else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "character.master-darkness")
                || !self.in_play(target)
            {
                return Ok(false);
            }
            let definition = self.def(target)?;
            if definition.primary_type != CardType::Character
                || definition.printed_race.as_deref() == Some("Drakh")
                || definition.subtypes.iter().any(|subtype| subtype == "Drakh")
            {
                return Ok(false);
            }
            let required = self.required_purge(&target.controller_seat, 1.0)?;
            if self.simple_purgeable_total(target, MarkName::Shadow)? < required
                || self.purge_mark_blocked(MarkName::Shadow)?
                || !self.mark_gain_allowed(source, MarkName::Shadow)?
                || !self.mark_compatible(faction(&self.state, actor)?, MarkName::Shadow)?
                || (target.controller_seat != source.controller_seat
                    && self.faction_mark_total(faction(&self.state, &target.controller_seat)?, MarkName::Shadow)? <= required)
            {
                return Ok(false);
            }
        }
        if power_brokers(ability)
            && (!behavior.is_some_and(|behavior| behavior.id == "group.power-brokers")
                || faction(&self.state,actor)?.influence_rating < 4)
        {
            return Ok(false);
        }
        if master_lost_rotation(ability) {
            let Some(target) = target else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "enhancement.master-manipulation")
                || !self.master_lost_host(target)? || self.master_conspiracy_holders(actor)?.is_empty()
            {
                return Ok(false);
            }
            guard(target.neutralized,"Master Manipulation: a neutralized target rotation")?;
        }
        if crystal_cities_paid_strength(ability)
            && !behavior.is_some_and(|behavior| behavior.id == "enhancement.crystal-cities")
        {
            return Ok(false);
        }
        if trent_paid_strength(ability)
            && !behavior.is_some_and(|behavior| behavior.id == "character.elizabeth-trent")
        {
            return Ok(false);
        }
        if probes_counter_strength(ability)
            && (!behavior.is_some_and(|behavior| behavior.id == "conflict.probes")
                || source.converted_card_type != Some(EnhancementOrContingencyOrAftermath::Enhancement)
                || source.enhanced_faction_seat.as_deref() != Some(actor))
        {
            return Ok(false);
        }
        if hunter_prey_strength(ability)
            && (!behavior.is_some_and(|behavior| behavior.id == "conflict.hunter-prey")
                || source.converted_card_type != Some(EnhancementOrContingencyOrAftermath::Enhancement)
                || source.enhanced_faction_seat.as_deref() != Some(actor))
        {
            return Ok(false);
        }
        if psi_suppressors(ability) {
            return Ok(behavior.is_some_and(|behavior| behavior.id == "conflict.psi-suppressors")
                && source.converted_card_type == Some(EnhancementOrContingencyOrAftermath::Aftermath)
                && self.psi_suppression_host(actor, source, target_id).is_some());
        }
        if heralds_boost(ability)
            && (!behavior.is_some_and(|behavior| behavior.id == "group.heralds-of-the-grey")
                || self.heralds_rotation_payers(actor, source)?.is_empty())
        {
            return Ok(false);
        }
        if ranger_training(ability) {
            let Some(target) = target else { return Ok(false); };
            let seat = faction(&self.state, actor)?;
            let definition = self.def(target)?;
            if !behavior.is_some_and(|behavior| behavior.id == "enhancement.ranger-training")
                || !self.in_play(target) || definition.primary_type != CardType::Character
                || target.controller_seat != actor || target.rotated || target.neutralized
                || target.neutralized_at_turn == Some(self.state.turn)
                || self.action_banned(target,"media-restore")? || !self.can_rotate_card_for_cost(target)?
                || self.payment_spendable(seat)? < 10.0 + self.host_rotate_influence_cost(target)?
                || self.has_character_trait(Some(target), definition.as_ref(), "Ranger")?
                || self.mark_total(target, MarkName::Shadow)? != 0.0
                || self.faction_mark_total(seat, MarkName::Shadow)? != 0.0
                || self.faction_mark_gain_blocked(actor, MarkName::Vorlon)?
                || !self.mark_gain_allowed(target, MarkName::Vorlon)?
            {
                return Ok(false);
            }
        }
        if yellow_journalism_restore(ability) {
            let Some(target) = target else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "enhancement.yellow-journalism")
                || target.controller_seat != actor || target.rotated || target.neutralized
                || self.action_banned(target, "media-restore")?
                || !self.can_rotate_card_for_cost(target)?
                || self.payment_spendable(faction(&self.state, actor)?)? < self.host_rotate_influence_cost(target)?
            {
                return Ok(false);
            }
        }
        if let Some(payment) = ability_payment(ability)
            && !self.ability_payment_legal(actor, payment)?
        {
            return Ok(false);
        }
        if nightwatch_tension(ability)
            && (!behavior.is_some_and(|behavior| behavior.id == "group.nightwatch-enforcers")
                || self.nightwatch_tension_races(actor)?.is_empty())
        {
            return Ok(false);
        }
        if government_opposition(ability) {
            let Some(target) = target else { return Ok(false); };
            let Some(race) = source.chosen_effect_race.as_deref().filter(|race| !race.is_empty())
            else { return Ok(false); };
            let definition = self.def(target)?;
            let Some(cost) = definition.printed_cost else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "group.government-opposition")
                || definition.undefined_influence_cost == Some(true)
                || !self.loyal_to(target, Some(race))?
                || self.payment_spendable(faction(&self.state, actor)?)?
                    < cost as f64 + self.host_rotate_influence_cost(source)?
            {
                return Ok(false);
            }
        }
        if rising_power_support(ability) {
            let Some(conflict) = self.conflict_by_id(target_id) else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "agenda.a-rising-power")
                || !super::stat_reads::conflict_can_reward_faction(&self.state, conflict, actor)?
            {
                return Ok(false);
            }
        }
        if biased_reporting(ability)
            && (!behavior.is_some_and(|behavior| behavior.id == "enhancement.biased-reporting")
                || source.enhanced_faction_seat.as_deref() != Some(actor))
        {
            return Ok(false);
        }
        if katz_protection(ability) {
            let Some(target) = target else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "character.katz")
                || target.normal_damage > 0 || target.severe_damage > 0 || target.neutralized
            {
                return Ok(false);
            }
        }
        if gobel_opposition(ability) {
            let Some(conflict) = self.conflict_by_id(target_id) else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "character.gobel")
                || !self.conflict_targets_controller(conflict, &source.controller_seat)?
            {
                return Ok(false);
            }
        }
        if dodger_lost_aftermath(ability) {
            let Some(target) = target else { return Ok(false); };
            let Some(host) = target.attached_to.as_deref().and_then(|id| self.state.instances.get(id))
            else { return Ok(false); };
            let definition = self.def(target)?;
            if !behavior.is_some_and(|behavior| behavior.id == "character.dodger")
                || !self.in_play(target) || definition.primary_type != CardType::Aftermath
                || !target.converted_subtypes.as_ref().unwrap_or(&definition.subtypes).iter()
                    .any(|subtype| subtype.to_lowercase().contains("lost"))
                || !self.in_play(host) || self.def(host)?.primary_type != CardType::Character
                || host.controller_seat != actor
            {
                return Ok(false);
            }
        }
        if war_fever_support(ability)
            && (!behavior.is_some_and(|behavior| behavior.id == "enhancement.war-fever")
                || self.war_fever_conflict_target(actor, target_id).is_none())
        {
            return Ok(false);
        }
        if resupply_damage(ability) {
            let Some(target) = target else { return Ok(false); };
            let race = &faction(&self.state, actor)?.race;
            if !behavior.is_some_and(|behavior| behavior.id == "group.resupply-network")
                || !self.in_play(target) || self.def(target)?.primary_type != CardType::Fleet
                || !self.loyal_to(target, Some(race.as_str()))?
            {
                return Ok(false);
            }
        }
        if resupply_recovery(ability) {
            if !behavior.is_some_and(|behavior| behavior.id == "group.resupply-network")
                || faction(&self.state, actor)?.last_target_of_won_war_turn == self.state.turn.checked_sub(1)
            {
                return Ok(false);
            }
            return Ok(self.resupply_support_fleets(actor)?.iter().any(|card| {
                target_id.is_none_or(|id| id == card.id)
            }));
        }
        if immolan_ambassador_boost(ability) {
            let Some(ambassador) = self.ambassador_card(faction(&self.state, actor)?)
            else { return Ok(false); };
            return Ok(target.is_none() && behavior.is_some_and(|behavior| behavior.id == "location.immolan-v")
                && self.in_play(ambassador) && ambassador.controller_seat == actor && !ambassador.neutralized
                && self.state.conflicts.iter().any(|conflict| {
                    conflict.status == ConflictStateStatus::Initiated && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == ambassador.id && entry.role == crate::model::CommitmentRole::Support
                    })
                }));
        }
        if servants_mark_search(ability) {
            if !behavior.is_some_and(|behavior| behavior.id == "agenda.servants-of-order") {
                return Ok(false);
            }
            return Ok(self.servants_mark_holders(actor)?.iter().any(|(card, _)| {
                target_id.is_none_or(|id| id == card.id)
            }));
        }
        if nejokk_opposition(ability)
            && (!behavior.is_some_and(|behavior| behavior.id == "character.nejokk")
                || self.nejokk_conflict_strength(target_id)?.is_none_or(|amount| amount < 3.0))
        {
            return Ok(false);
        }
        if underground_leader_opposition(ability) {
            let Some(conflict) = self.conflict_by_id(target_id).filter(|conflict| {
                conflict.status == ConflictStateStatus::Initiated && !conflict.multi_side
            }) else { return Ok(false); };
            let Some(recipient) = self.live_conflict_card_target(conflict) else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "character.underground-leader")
                || self.def(recipient)?.primary_type != CardType::Character
                || !self.is_teep(recipient)?
                || self.instance_psi_corps(recipient)?
            {
                return Ok(false);
            }
        }
        if milashi_suppression(ability) {
            let Some(target) = target else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "character.milashi-voktal")
                || !self.state.conflicts.iter().any(|conflict| {
                    conflict.status == ConflictStateStatus::Initiated && conflict.initiator_seat == actor
                        && conflict.r#type == "diplomacy" && conflict.commitments.iter().any(|entry| {
                            entry.instance_id == target.id && entry.role == crate::model::CommitmentRole::Oppose
                                && entry.entry_generation.is_none_or(|generation| generation == target.entry_generation)
                                && action_active(&self.state, entry.card_action_id.as_deref())
                        })
                })
            {
                return Ok(false);
            }
        }
        if let Some(spec) = shal_mayan_ready(ability) {
            let Some(target) = target else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "character.shal-mayan")
                || !self.ready_target_legal(actor, spec, target)?
            {
                return Ok(false);
            }
        }
        if let Some(spec) = katai_ready(ability) {
            let Some(target) = target else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "enhancement.the-katai")
                || !self.ready_target_legal(actor, spec, target)?
            {
                return Ok(false);
            }
        }
        if let Some(spec) = repeating_lasers_ready(ability) {
            let Some(target) = target else { return Ok(false); };
            let Some(host) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id))
            else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "enhancement.repeating-lasers")
                || !self.state.source_actions.iter().flatten().any(|action| {
                    action.source_id == host.id && action.generation == host.entry_generation
                        && action.turn == self.state.turn && action.key == "attack" && !action.canceled
                })
                || !self.ready_target_legal(actor, spec, target)?
            {
                return Ok(false);
            }
        }
        if hobbs_variable_healing(ability) {
            let Some(target) = target else { return Ok(false); };
            if !behavior.is_some_and(|behavior| behavior.id == "character.lilian-hobbs")
                || !self.in_play(target) || self.def(target)?.primary_type != CardType::Character
            {
                return Ok(false);
            }
            guard(self.healing_influence_cost(target, 1.0)? > 0.0, "Lilian Hobbs: an additional healing fee")?;
        }
        if kullenbrak_event_gain(ability) {
            let Some(target_id) = target_id else { return Ok(false); };
            let seat = self.target_seat(&[target_id], actor);
            if !behavior.is_some_and(|behavior| behavior.id == "character.kullenbrak")
                || !active_factions(&self.state).any(|faction| faction.seat_id == seat && seat != actor)
                || source.activation_target_uses.iter().flatten().any(|entry| {
                    entry.turn == self.state.turn && entry.generation == source.entry_generation && entry.seat_id == seat
                })
                || !self.kullenbrak_current_event_gain(&seat)?
            {
                return Ok(false);
            }
        }
        if flag(ability.require_conflict_is_babylon4) {
            let Some(conflict) = self.conflict_by_id(target_id) else {
                return Ok(false);
            };
            if !self.conflict_is_babylon4(conflict)? {
                return Ok(false);
            }
        }
        if !self.source_restriction_allows(actor, source, behavior, ability, target)? {
            return Ok(false);
        }
        if !self.named_discards_available(actor, ability)? {
            return Ok(false);
        }
        // ts: Engine.activatedTargetLegal, directHostParticipation: the ready host may join the conflict
        if direct_host_activation(ability) {
            if let Some(target) = target
                && self.effect_untargetable(target)?
            {
                return Ok(false);
            }
            let host = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id));
            let conflict = self.conflict_by_id(target_id);
            let (Some(host), Some(conflict)) = (host, conflict) else { return Ok(false) };
            if host.rotated || host.neutralized || host.neutralized_at_turn == Some(self.state.turn) {
                return Ok(false);
            }
            for role in [crate::model::SupportOrOppose::Support, crate::model::SupportOrOppose::Oppose] {
                if self.directed_join_legal(actor, host, conflict, role, super::participation_grant::GrantCount::Director, false)? {
                    return Ok(true);
                }
            }
            return Ok(false);
        }
        if let Some(target) = target {
            if self.effect_untargetable(target)? {
                return Ok(false);
            }
            // ts: Engine.activatedTargetLegal, the healing points the target's controller can pay
            if self.healing_influence_cost(target, 1.0)? != 0.0 {
                use crate::model::ActivatedBehaviorHealing as Healing;
                let reserve = self.activation_cost(actor, source, activated)?
                    + if ability.rotate { self.host_rotate_influence_cost(source)? } else { 0.0 };
                let normal = (target.normal_damage as f64 - self.normal_damage_floor(target)?).max(0.0);
                let healed = if ability.choose_normal_healing.is_some()
                    || (ability.healing == Some(Healing::Stephen) && target.neutralized)
                {
                    0.0
                } else {
                    match ability.healing {
                        Some(Healing::Normal | Healing::Stephen) => normal,
                        Some(Healing::Severe) => (target.severe_damage as f64).min(1.0),
                        // ts: Engine.naturalHealingAmount
                        Some(Healing::Standard) => if target.neutralized && target.severe_damage > 0 { 1.0 } else { normal },
                        Some(Healing::Unneutralize) | None => 0.0,
                    }
                };
                let points = self.healing_points_in_ops(target, &ability.ops)? + healed;
                if points > self.healing_point_budget(target, actor, reserve)? {
                    return Ok(false);
                }
            }
        }
        if flag(ability.target_non_irrevocable_enhancement) {
            let Some(target) = target else {
                return Ok(false);
            };
            let enhancement = match target.converted_card_type {
                Some(converted) => converted == EnhancementOrContingencyOrAftermath::Enhancement,
                None => self.def(target)?.primary_type == CardType::Enhancement,
            };
            if !self.in_play(target)
                || !enhancement
                || !self.is_effective_enhancement(target)?
                || self.reader().card_irrevocable(target)?
            {
                return Ok(false);
            }
        }
        if flag(ability.require_foreign_conflict_targeting_actor)
            && !self.conflict_by_id(target_id).is_some_and(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && conflict.initiator_seat != actor
                    && conflict_targets_seat(&self.state, conflict, actor)
            })
        {
            return Ok(false);
        }
        if !self.activation_actor_allowed(actor, source, ability)? {
            return Ok(false);
        }
        // ts: Engine.activatedTargetLegal, a free-trade state target
        if ability.target == ActivatedBehaviorTarget::State {
            guard(!free_trade_negation(ability), "activatedTargetLegal: a state target")?;
            let Some(relation) = self.state.relations.iter()
                .find(|relation| Some(relation.id.as_str()) == target_id && relation.kind == "free-trade")
            else {
                return Ok(false);
            };
            let cost = ability.negate_free_trade_chaos.map_or(0.0, |cost| cost.0);
            return Ok(self.reader().active_free_trade(relation)?
                && source.chaos as f64 >= cost
                && !self.state.state_negations.iter().flatten()
                    .any(|negation| negation.turn == self.state.turn && negation.relation_id == relation.id));
        }
        if let Some(target) = target
            && self.def(source)?.primary_type == CardType::Enhancement
            && !self.host_text_blanked(target)?
        {
            let behavior = self.behavior(target)?;
            if behavior.as_ref().is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| flag(c.cannot_be_enhanced))
            }) {
                return Ok(false);
            }
            if let Some(race) = behavior
                .as_ref()
                .and_then(|b| b.fleet.as_ref())
                .and_then(|f| f.enhancement_race.as_deref())
                && !self.loyal_to(source, Some(race))?
            {
                return Ok(false);
            }
        }
        if lochley_support(ability)
            && !behavior.is_some_and(|behavior| behavior.id == "character.captain-lochley")
        {
            return Ok(false);
        }
        if let Some(wanted) = ability.require_conflict_trait.as_deref().filter(|name| !name.is_empty())
            && !self.initiated_conflict_has_trait(target_id, wanted)?
        {
            return Ok(false);
        }
        if lochley_support(ability)
            && self.conflict_by_id(target_id).is_some_and(|conflict| conflict.multi_side)
        {
            return Err(EngineError::Unsupported("activate: a multilateral Babylon support choice"));
        }
        if flag(ability.target_other_player_conflict)
            && !self.conflict_by_id(target_id).is_some_and(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && conflict
                        .target_faction_seat
                        .as_deref()
                        .is_some_and(|seat| !seat.is_empty() && seat != conflict.initiator_seat)
            })
        {
            return Ok(false);
        }
        if let Some(cost) = ability.lose_influence_cost
            && cost.0 != 0.0
            && faction(&self.state, actor)?.influence_rating as f64 - cost.0 < 3.0
        {
            return Ok(false);
        }
        if let Some(used) = ability.target_participant_using {
            let Some(target) = target else {
                return Ok(false);
            };
            let participates = self.state.conflicts.iter().any(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == target.id
                            && entry.source_ability == used
                            && entry
                                .entry_generation
                                .is_none_or(|generation| generation == target.entry_generation)
                            && action_active(&self.state, entry.card_action_id.as_deref())
                    })
            });
            if !participates {
                return Ok(false);
            }
        }
        if flag(ability.once_per_turn) {
            let group = ability
                .once_per_turn_group
                .as_deref()
                .filter(|group| !group.is_empty());
            let key = format!(
                "activate:{}",
                group.unwrap_or_else(|| ability.choice_id.as_deref().unwrap_or("default"))
            );
            if self.state.source_actions.iter().flatten().any(|action| {
                action.source_id == source.id
                    && action.generation == source.entry_generation
                    && action.turn == self.state.turn
                    && if group.is_some() {
                        action.key.starts_with(&key)
                    } else {
                        action.key == key
                    }
            }) {
                return Ok(false);
            }
        }
        if flag(ability.require_target_inner_circle)
            && !target.is_some_and(|card| {
                card.zone == ZoneName::InnerCircle && card.controller_seat == actor
            })
        {
            return Ok(false);
        }
        if corps_father_search(ability) && !self.father_search_legal(actor, source)? {
            return Ok(false);
        }
        if jacob_version_search(ability) {
            // requireSourceTrait, the named rotation and specialistTargetLegal("jacob")
            if !self.has_character_trait(Some(source), &*self.def(source)?, "Senator")?
                || self.jacob_senators(actor, source)?.is_empty()
                || !target.is_some_and(|card| card.controller_seat == actor)
            {
                return Ok(false);
            }
            let Some(target) = target else { return Ok(false) };
            if self.def(target)?.primary_type != CardType::Character || !self.loyal_to(target, Some("Human"))? {
                return Ok(false);
            }
        }
        // ts: activatedTargetLegal, requireCanParticipate
        if let Some(role) = ability.require_can_participate.filter(|_| aide_support(ability)) {
            let Some(conflict) = self.state.conflicts.iter().find(|c| Some(c.id.as_str()) == target_id) else {
                return Ok(false);
            };
            if !self.can_participate(source, conflict, role, actor)? {
                return Ok(false);
            }
        }
        if promotion_buyout(ability) {
            let host = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id));
            let Some(host) = host.filter(|host| host.zone == ZoneName::InnerCircle && host.controller_seat == actor) else {
                return Ok(false);
            };
            let seat = faction(&self.state, actor)?;
            if !source.ongoing_promotion.as_ref().is_some_and(|promotion| promotion.active)
                || self.payment_spendable(seat)? < self.promotion_cost(seat, host, None)?
            {
                return Ok(false);
            }
        }
        // ts: Engine.activatedTargetLegal, species-promotion
        if species_promotion(ability) {
            let Some(target) = target else { return Ok(false); };
            if target.zone != ZoneName::Support
                || !self.loyal_to(target, Some("Non-Aligned"))?
                || !self.species_ambassador(target)?
                || (self.promotion_restriction(target)? && !self.promotion_permission(target)?)
            {
                return Ok(false);
            }
            let mut promoted = 0.0;
            for card in controlled(&self.state.instances, actor) {
                if card.zone == ZoneName::InnerCircle
                    && self.loyal_to(card, Some("Non-Aligned"))?
                    && self.species_ambassador(card)?
                {
                    promoted += 1.0;
                }
            }
            if promoted > self.effective_babylon_influence()?.0 {
                return Ok(false);
            }
        }
        if unity_opposition(ability) {
            if !self.state.conflicts.iter().any(|c| Some(c.id.as_str()) == target_id) {
                return Ok(false);
            }
            let mut legal = false;
            for conflict in &self.state.conflicts {
                if Some(conflict.id.as_str()) == target_id
                    && conflict.status == ConflictStateStatus::Initiated
                    && !conflict.multi_side
                    && conflict_targets_seat(&self.state, conflict, actor)
                {
                    legal = true;
                }
            }
            if !legal {
                return Ok(false);
            }
        }
        if let Some(cost) = ability.current_ability_cost.as_ref() {
            let definition = self.def(source)?;
            let value = self.reader().current_ability(source, &definition, cost.ability)?;
            if self.payment_spendable(faction(&self.state, actor)?)? < (value / cost.divisor.0).ceil() {
                return Ok(false);
            }
        }
        if flag(ability.require_teep) {
            let Some(target) = target else {
                return Ok(false);
            };
            if !self.is_teep(target)? {
                return Ok(false);
            }
        }
        if flag(ability.require_neutral_teep) {
            let Some(target) = target else {
                return Ok(false);
            };
            if !self.loyal_to(target, Some("Neutral"))? || !self.is_teep(target)? {
                return Ok(false);
            }
        }
        if let Some(kind) = ability.ordered_discard {
            return Ok(self.ordered_discard_source_legal(actor, source, ability)?
                && if kind == ActivatedBehaviorOrderedDiscard::PlayEvent {
                    self.has_playable_discard_event(actor, &source.id)?
                } else {
                    self.ordered_discard_has_candidate(actor, kind)?
                });
        }
        if flag(ability.require_crusade_pile) && !self.has_crusade_host(actor) {
            return Ok(false);
        }
        if let Some(order) = ability.draw_keep_order.as_ref()
            && (self.deck(actor).len() as f64) < order.draw.0
        {
            return Ok(false);
        }
        if flag(ability.target_actor_race) {
            let Some(target) = target else {
                return Ok(false);
            };
            if !self.loyal_to(target, Some(&faction(&self.state, actor)?.race))? {
                return Ok(false);
            }
        }
        if let Some(target) = target {
            if flag(ability.target_non_ambassador_character)
                && self.def(target)?.primary_type == CardType::Character
                && self.state.factions.iter().any(|seat| {
                    seat.ambassador_instance_id.as_deref() == Some(target.id.as_str())
                })
            {
                return Ok(false);
            }
            if ability.target_types.is_some() {
                if !self.target_type_listed(ability, target)? {
                    return Ok(false);
                }
                if let Some(race) = ability.target_printed_race.as_deref()
                    && !race.is_empty()
                    && !self.loyal_to(target, Some(race))?
                {
                    return Ok(false);
                }
            }
        }
        if black_omega_resistance(ability)
            && !self.behavior(source)?.is_some_and(|rule| rule.id == "enhancement.black-omega-squadron")
        {
            return Ok(false);
        }
        if flag(ability.target_attached_host) {
            let Some(target) = target else {
                return Ok(false);
            };
            if !self.shared_enhancement_host_listed(source, target)? {
                return Ok(false);
            }
        }
        if let Some(count) = ability.discard_matching_aftermaths
            && count.0 != 0.0
        {
            let identity = self.def(source)?.identity_key.clone();
            let mut copies = 0.0;
            for card in controlled(&self.state.instances, actor) {
                if self.in_play(card)
                    && self.def(card)?.primary_type == CardType::Aftermath
                    && self.def(card)?.identity_key == identity
                {
                    copies += 1.0;
                }
            }
            if copies < count.0 {
                return Ok(false);
            }
        }
        if let Some(target) = target {
            if flag(ability.target_enhanced_faction_fleet)
                && !self
                    .faction_enhancement_targets(source)?
                    .contains(&target.controller_seat)
            {
                return Ok(false);
            }
            if let Some(races) = ability.target_fleet_races.as_ref() {
                let definition = self.def(target)?;
                if !self
                    .reader()
                    .effective_loyalties(target, &definition)?
                    .iter()
                    .any(|race| races.iter().any(|r| r == race.as_deref().unwrap_or("")))
                {
                    return Ok(false);
                }
            }
        }
        if activated.repairs_per_military {
            let Some(target) = target else {
                return Ok(false);
            };
            if target.neutralized
                || target.normal_damage <= 0
                || self.fleet_repair_blocked(target)?
            {
                return Ok(false);
            }
        }
        if activated.repairs_damage
            && let Some(target) = target
            && self.fleet_repair_blocked(target)?
        {
            return Ok(false);
        }
        if lennan_repair(ability) {
            let links = led_fleet_ids(&self.state, source);
            let selected = target_id.filter(|id| links.contains(id)).or_else(|| links.first().copied());
            let Some(fleet) = selected.and_then(|id| self.state.instances.get(id)) else {
                return Ok(false);
            };
            return Ok(target.is_none_or(|target| target.id == fleet.id)
                && self.in_play(fleet) && fleet.controller_seat == actor && !fleet.neutralized
                && self.def(fleet)?.primary_type == CardType::Fleet && !self.fleet_repair_blocked(fleet)?);
        }
        match ability.target {
            ActivatedBehaviorTarget::NoneValue => return Ok(target.is_none()),
            ActivatedBehaviorTarget::Faction => {
                let wanted = target
                    .map(|card| card.controller_seat.as_str())
                    .or_else(|| target_id.map(|id| id.strip_prefix("seat:").unwrap_or(id)));
                return Ok(active_factions(&self.state).any(|seat| {
                    Some(seat.seat_id.as_str()) == wanted
                        && (flag(ability.allow_self_faction_target) || seat.seat_id != actor)
                }));
            }
            ActivatedBehaviorTarget::Conflict => {
                // The other conflict restrictions are not supported fields.
                let Some(conflict) = self.conflict_by_id(target_id) else {
                    return Ok(false);
                };
                return Ok(conflict.status == ConflictStateStatus::Initiated
                    && ability
                        .conflict_type
                        .as_deref()
                        .is_none_or(|kind| kind.is_empty() || conflict.r#type == kind)
                    && ability
                        .conflict_types
                        .as_ref()
                        .is_none_or(|kinds| kinds.contains(&conflict.r#type))
                    && (!flag(ability.require_conflict_babylon_loss)
                        || conflict_can_change_babylon(conflict, false)?));
            }
            ActivatedBehaviorTarget::Character
            | ActivatedBehaviorTarget::Group
            | ActivatedBehaviorTarget::Fleet
            | ActivatedBehaviorTarget::Location
            | ActivatedBehaviorTarget::Enhancement
            | ActivatedBehaviorTarget::ControlledCharacter
            | ActivatedBehaviorTarget::CharacterOrFleet
            | ActivatedBehaviorTarget::FleetOrLocation
            | ActivatedBehaviorTarget::AnyInPlay => {}
            ActivatedBehaviorTarget::State
            | ActivatedBehaviorTarget::DiscardFleet
            | ActivatedBehaviorTarget::DiscardLocationOther
            | ActivatedBehaviorTarget::CapturedNonHomeworldLocation => {
                return Err(EngineError::Unsupported(
                    "activatedTargetLegal: a target kind",
                ));
            }
        }
        let Some(target) = target else {
            return Ok(false);
        };
        if !self.in_play(target) {
            return Ok(false);
        }
        if flag(ability.exclude_self) && target.id == source.id {
            return Ok(false);
        }
        if has_op(ability, "rotateTarget")?
            && (target.rotated || target.neutralized || ability.rotate && target.id == source.id)
        {
            return Ok(false);
        }
        if let Some(wanted) = ability.require_target_trait.as_deref() {
            let wanted = wanted.to_lowercase();
            if !self
                .effective_bold_traits(target)?
                .iter()
                .any(|name| name.to_lowercase().contains(&wanted))
            {
                return Ok(false);
            }
        }
        if flag(ability.forbid_own_target) && target.controller_seat == actor {
            return Ok(false);
        }
        if lyndisty_recent_damage(ability)
            && (target.last_normal_damage_turn != Some(self.state.turn)
                || target.neutralized || target.neutralized_at_turn == Some(self.state.turn)
                || !self.behavior(source)?.is_some_and(|rule| rule.id == "character.lyndisty"))
        {
            return Ok(false);
        }
        if let Some(mark) = ability.require_target_mark
            && self.mark_total(target, mark)? < 1.0
        {
            return Ok(false);
        }
        if flag(ability.join_us_conflict) && !self.join_us_target(actor, source, target)? {
            return Ok(false);
        }
        let primary = self.def(target)?.primary_type;
        if ability.target == ActivatedBehaviorTarget::AnyInPlay {
            return Ok(!(primary == CardType::Agenda && target.face_down));
        }
        if let Some(boost) = ability.sustained_boost.as_ref() {
            let needed = if ability.target == ActivatedBehaviorTarget::Fleet {
                CardType::Fleet
            } else {
                CardType::Character
            };
            if primary != needed {
                return Ok(false);
            }
            if !self.boost_target_allowed(source, boost, target)? {
                return Ok(false);
            }
        }
        if let Some(requirement) = &ability.require_target_current_ability {
            let definition = self.def(target)?;
            if self
                .reader()
                .current_ability(target, &definition, requirement.ability)?
                != requirement.equals.0
            {
                return Ok(false);
            }
        }
        let own = target.controller_seat == actor;
        Ok(match ability.target {
            ActivatedBehaviorTarget::CharacterOrFleet => {
                primary == CardType::Character || primary == CardType::Fleet
            }
            ActivatedBehaviorTarget::Enhancement => {
                guard(
                    target.converted_card_type.is_some(),
                    "activatedTargetLegal: a converted enhancement target",
                )?;
                primary == CardType::Enhancement
            }
            ActivatedBehaviorTarget::Group => primary == CardType::Group,
            ActivatedBehaviorTarget::Location => primary == CardType::Location,
            ActivatedBehaviorTarget::FleetOrLocation => {
                (primary == CardType::Fleet || primary == CardType::Location) && own
            }
            ActivatedBehaviorTarget::Fleet => {
                primary == CardType::Fleet
                    && (flag(ability.fleet_target_any_faction) || own)
                    && match ability.target_printed_race.as_deref() {
                        Some(race) if !race.is_empty() => self.loyal_to(target, Some(race))?,
                        Some(_) | None => true,
                    }
            }
            ActivatedBehaviorTarget::Character | ActivatedBehaviorTarget::ControlledCharacter => {
                primary == CardType::Character
                    && (ability.target != ActivatedBehaviorTarget::ControlledCharacter || own)
                    && match ability.target_printed_race.as_deref() {
                        Some(race) if !race.is_empty() => self.loyal_to(target, Some(race))?,
                        Some(_) | None => true,
                    }
            }
            ActivatedBehaviorTarget::Conflict
            | ActivatedBehaviorTarget::Faction
            | ActivatedBehaviorTarget::NoneValue
            | ActivatedBehaviorTarget::AnyInPlay
            | ActivatedBehaviorTarget::State
            | ActivatedBehaviorTarget::DiscardFleet
            | ActivatedBehaviorTarget::DiscardLocationOther
            | ActivatedBehaviorTarget::CapturedNonHomeworldLocation => false,
        })
    }

    fn conflict_by_id(&self, id: Option<&str>) -> Option<&ConflictState> {
        self.state
            .conflicts
            .iter()
            .find(|conflict| Some(conflict.id.as_str()) == id)
    }

    pub(super) fn heralds_rotation_payers(
        &self, actor: &str, source: &CardInstance,
    ) -> EngineResult<Vec<&CardInstance>> {
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        let source_fee = self.host_rotate_influence_cost(source)?;
        let mut candidates = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if card.id == source.id || !self.in_play(card) || card.rotated || card.neutralized
                || card.neutralized_at_turn == Some(self.state.turn)
            {
                continue;
            }
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Fleet && definition.name == "Grey Council Fleet"
                && !self.action_banned(card, "activate-cost")?
                && self.can_rotate_card_for_cost(card)?
                && spendable >= source_fee + self.host_rotate_influence_cost(card)?
            {
                candidates.push(card);
            }
        }
        Ok(candidates)
    }

    pub(super) fn silent_majority_payers(
        &self, actor: &str, source: &CardInstance,
    ) -> EngineResult<Vec<&CardInstance>> {
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        let mut candidates = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if card.id == source.id || !self.in_play(card) || card.rotated || card.neutralized
                || card.neutralized_at_turn == Some(self.state.turn)
                || self.def(card)?.primary_type != CardType::Character
                || !self.effective_bold_traits(card)?.iter()
                    .any(|value| value.to_lowercase().contains("nightwatch"))
                || self.action_banned(card, "activate-cost")?
                || !self.can_rotate_card_for_cost(card)?
                || spendable < self.host_rotate_influence_cost(card)?
            {
                continue;
            }
            candidates.push(card);
        }
        Ok(candidates)
    }

    pub(super) fn psi_suppression_host<'a>(
        &'a self, actor: &str, source: &CardInstance, target: Option<&str>,
    ) -> Option<&'a CardInstance> {
        let host = self.state.instances.get(source.attached_to.as_deref()?)?;
        let conflict = self.conflict_by_id(target)?;
        (self.in_play(host) && conflict.status == ConflictStateStatus::Initiated
            && conflict.initiator_seat == actor && conflict.commitments.iter().any(|entry| {
                entry.instance_id == host.id
                    && entry.entry_generation.is_none_or(|generation| generation == host.entry_generation)
                    && action_active(&self.state, entry.card_action_id.as_deref())
            })).then_some(host)
    }

    pub(super) fn war_fever_conflict_target(&self, actor: &str, id: Option<&str>) -> Option<(&str, &str)> {
        let conflict = self.conflict_by_id(id).filter(|conflict| {
            conflict.status == ConflictStateStatus::Initiated && conflict.r#type == "military"
                && conflict.initiator_seat == actor
        })?;
        let target = conflict.target_faction_seat.as_deref().or_else(|| {
            let card = conflict.target_location_id.as_deref().or(conflict.target_card_id.as_deref())?;
            self.state.instances.get(card).map(|card| card.controller_seat.as_str())
        })?;
        (!target.is_empty() && target != actor
            && active_factions(&self.state).any(|seat| seat.seat_id == target))
            .then_some((conflict.id.as_str(), target))
    }

    pub(super) fn resupply_support_fleets(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut cards = Vec::new();
        for card in self.state.instances.values() {
            if card.owner_seat == actor && card.zone == ZoneName::Discard && self.def(card)?.name == "Support Fleet" {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    pub(super) fn master_lost_host(&self, target: &CardInstance) -> EngineResult<bool> {
        if !self.in_play(target) || self.def(target)?.primary_type != CardType::Character || target.rotated {
            return Ok(false);
        }
        for card in self.state.instances.values() {
            if !self.in_play(card) || card.attached_to.as_deref() != Some(target.id.as_str()) {
                continue;
            }
            let definition = self.def(card)?;
            let aftermath = card.converted_card_type.map_or(
                definition.primary_type == CardType::Aftermath,
                |kind| kind == EnhancementOrContingencyOrAftermath::Aftermath,
            );
            if aftermath && card.converted_subtypes.as_ref().unwrap_or(&definition.subtypes)
                .iter().any(|subtype| subtype == "Lost")
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub(super) fn master_conspiracy_holders(&self, actor: &str) -> EngineResult<Vec<(&CardInstance,i64)>> {
        if self.purge_mark_blocked(MarkName::Conspiracy)? {
            return Ok(Vec::new());
        }
        self.fate_awaits_guard()?;
        let mut holders = Vec::new();
        for card in controlled(&self.state.instances,actor) {
            if self.in_play(card) && matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet | CardType::Location) {
                let quantity = super::helpers::safe_integer(
                    self.simple_purgeable_total(card, MarkName::Conspiracy)?.floor(), "Conspiracy mark payment",
                )?;
                if quantity > 0 {
                    holders.push((card, quantity));
                }
            }
        }
        Ok(holders)
    }

    pub(super) fn servants_mark_holders(&self, actor: &str) -> EngineResult<Vec<(&CardInstance, i64)>> {
        if self.purge_mark_blocked(MarkName::Vorlon)? {
            return Ok(Vec::new());
        }
        self.fate_awaits_guard()?;
        let mut holders = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card) && matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet | CardType::Location) {
                let quantity = super::helpers::safe_integer(
                    self.simple_purgeable_total(card, MarkName::Vorlon)?.floor(), "Vorlon mark payment",
                )?;
                if quantity > 0 {
                    holders.push((card, quantity));
                }
            }
        }
        Ok(holders)
    }

    pub(super) fn servants_mark_quote(
        &self, actor: &str, source: &str, holder: Option<&str>,
    ) -> EngineResult<Option<Value>> {
        if !self.public_development_quote_safe() {
            return Ok(None);
        }
        let mut quote = serde_json::Map::new();
        quote.insert("sourceRef".to_owned(), json!(source));
        quote.insert("mark".to_owned(), json!("vorlon"));
        quote.insert("amount".to_owned(), json!(1));
        quote.insert("factionTotal".to_owned(), json!(crate::model::JsNumber(
            self.faction_mark_total(faction(&self.state, actor)?, MarkName::Vorlon)?,
        )));
        if let Some(holder) = holder {
            quote.insert("holderRef".to_owned(), json!(holder));
        }
        Ok(Some(Value::Object(quote)))
    }

    pub(super) fn nejokk_conflict_strength(&self, id: Option<&str>) -> EngineResult<Option<f64>> {
        let Some(conflict) = self.conflict_by_id(id).filter(|conflict| {
            conflict.status == ConflictStateStatus::Initiated && !conflict.multi_side
        }) else { return Ok(None); };
        self.faction_mark_total(faction(&self.state, &conflict.initiator_seat)?, MarkName::Conspiracy).map(Some)
    }

    fn kullenbrak_current_event_gain(&self, seat: &str) -> EngineResult<bool> {
        for operation in &self.state.operations {
            if operation.kind != crate::model::OperationKind::GainInfluence
                || operation.seat_id != seat || operation.amount <= 0 || operation.reversed
            {
                continue;
            }
            if operation.effect_turn == Some(self.state.turn)
                && let Some(source) = operation.source_instance_id.as_deref().and_then(|id| self.state.instances.get(id))
                && self.def(source)?.primary_type == CardType::Event
            {
                return Ok(true);
            }
            if self.state.event_plays.iter().any(|play| {
                play.turn == Some(self.state.turn) && !play.reversed && play.operation_ids.contains(&operation.id)
            }) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// The `requireConflictTrait` clause of `activatedTargetLegal`.
    fn initiated_conflict_has_trait(&self, id: Option<&str>, wanted: &str) -> EngineResult<bool> {
        let Some(conflict) = self.conflict_by_id(id) else {
            return Ok(false);
        };
        let traits = match conflict.initiating_card_traits.as_ref() {
            Some(traits) => traits.clone(),
            None => match conflict
                .card_instance_id
                .as_ref()
                .and_then(|id| self.state.instances.get(id))
            {
                Some(card) => self.effective_bold_traits(card)?,
                None => Vec::new(),
            },
        };
        let wanted = wanted.to_lowercase();
        Ok(conflict.status == ConflictStateStatus::Initiated
            && traits.iter().any(|name| name.to_lowercase().contains(&wanted)))
    }

    fn first_squadron_conflict_target(
        &self, source: &CardInstance, target: &CardInstance,
    ) -> EngineResult<bool> {
        if !self.in_play(target) {
            return Ok(false);
        }
        let current_fleet = |entry: &crate::model::Commitment, fleet: &CardInstance| {
            entry.instance_id == fleet.id && entry.role != crate::model::CommitmentRole::Leader
                && entry.entry_generation.is_none_or(|generation| generation == fleet.entry_generation)
                && action_active(&self.state, entry.card_action_id.as_deref())
        };
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated
                || !conflict.commitments.iter().any(|entry| current_fleet(entry, target))
            {
                continue;
            }
            for entry in &conflict.commitments {
                if let Some(host) = self.state.instances.get(&entry.instance_id)
                    && current_fleet(entry, host)
                    && self.shared_enhancement_host_listed(source, host)?
                {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    // ts: Engine.sharedEnhancementHosts, as a membership test
    pub(super) fn shared_enhancement_host_listed(
        &self,
        source: &CardInstance,
        target: &CardInstance,
    ) -> EngineResult<bool> {
        let grant = source
            .valarius_faction
            .as_ref()
            .filter(|grant| grant.generation == source.entry_generation);
        let Some(grant) = grant else {
            return Ok(source.attached_to.as_deref() == Some(target.id.as_str())
                && self.in_play(target));
        };
        Ok(target.controller_seat == grant.seat_id
            && self.in_play(target)
            && self.def(target)?.primary_type == CardType::Fleet
            && self.loyal_to(target, Some("Centauri"))?
            && self.effect_source_applies(source, target, None, &[])?)
    }

    // ts: Engine.orderedDiscardSourceLegal
    pub(super) fn ordered_discard_source_legal(
        &self,
        actor: &str,
        source: &CardInstance,
        ability: &ActivatedBehavior,
    ) -> EngineResult<bool> {
        Ok(source.controller_seat == actor
            && self.in_play(source)
            && !self.host_text_blanked(source)?
            && (!source.rotated || flag(ability.allow_rotated))
            && (!source.neutralized || flag(ability.allow_neutralized))
            && (source.neutralized_at_turn != Some(self.state.turn)
                || flag(ability.allow_neutralized))
            && !self.action_banned(source, "activate:default")?)
    }

    // ts: Engine.orderedDiscardCandidates, whether there is one
    fn ordered_discard_has_candidate(
        &self,
        actor: &str,
        kind: ActivatedBehaviorOrderedDiscard,
    ) -> EngineResult<bool> {
        Ok(!self.ordered_discard_candidates(actor, kind)?.is_empty())
    }

    pub(super) fn ordered_discard_candidates(
        &self,
        actor: &str,
        kind: ActivatedBehaviorOrderedDiscard,
    ) -> EngineResult<Vec<&CardInstance>> {
        let own_pile = kind == ActivatedBehaviorOrderedDiscard::BottomToDeck;
        let mut candidates = Vec::new();
        for seat in active_factions(&self.state) {
            if own_pile != (seat.seat_id == actor)
                || self
                    .state
                    .discard_unknown
                    .as_ref()
                    .and_then(|unknown| unknown.get(&seat.seat_id))
                    .is_some_and(|unknown| !unknown.is_empty())
            {
                continue;
            }
            let mut pile = Vec::new();
            for id in self.checked_discard_pile(&seat.seat_id, &[])? {
                pile.push(
                    self.state
                        .instances
                        .get(&id)
                        .ok_or(EngineError::Invariant("orderedDiscard: a card"))?,
                );
            }
            let card = match kind {
                ActivatedBehaviorOrderedDiscard::BottomToDeck => pile.last().copied(),
                ActivatedBehaviorOrderedDiscard::BorrowCharacter => {
                    let mut character = None;
                    for card in &pile {
                        if self.def(card)?.primary_type == CardType::Character {
                            character = Some(*card);
                            break;
                        }
                    }
                    character
                }
                ActivatedBehaviorOrderedDiscard::TopToDeck
                | ActivatedBehaviorOrderedDiscard::PlayEvent => pile.first().copied(),
            };
            let Some(card) = card else {
                continue;
            };
            let definition = self.def(card)?;
            match kind {
                // R2 2000-03-19: special sponsorship conditions are bypassed; must-replace is not.
                ActivatedBehaviorOrderedDiscard::BorrowCharacter => {
                    if !self.identity_allows(&definition, None)?
                        || self.behavior(card)?.is_some_and(|b| {
                            b.character
                                .as_ref()
                                .is_some_and(|c| c.must_replace_named.is_some())
                        })
                        || definition.printed_race.as_deref() == Some("Drakh")
                        || definition.subtypes.iter().any(|subtype| subtype == "Drakh")
                    {
                        continue;
                    }
                }
                // A caller with the source also previews the play.
                ActivatedBehaviorOrderedDiscard::PlayEvent => {
                    if definition.primary_type != CardType::Event {
                        continue;
                    }
                }
                ActivatedBehaviorOrderedDiscard::TopToDeck
                | ActivatedBehaviorOrderedDiscard::BottomToDeck => {}
            }
            candidates.push(card);
        }
        Ok(candidates)
    }

    pub(super) fn has_crusade_host(&self, actor: &str) -> bool {
        self.state
            .crusade_host_id
            .get(actor)
            .is_some_and(|host| host.as_deref().is_some_and(|id| !id.is_empty()))
    }

    pub(super) fn lennan_repair_targets(
        &self, actor: &str, leader: &CardInstance,
    ) -> EngineResult<Vec<String>> {
        let mut targets = Vec::new();
        for id in led_fleet_ids(&self.state, leader) {
            let fleet = self.instance(id)?;
            if self.in_play(fleet) && !fleet.neutralized && fleet.controller_seat == actor
                && !self.fleet_repair_blocked(fleet)?
            {
                targets.push(id.to_owned());
            }
        }
        Ok(targets)
    }

    // ts: Engine.activatedChoiceHasTarget
    pub(super) fn activation_has_target(
        &self,
        actor: &str,
        source: &CardInstance,
        choice: &ActivatedBehavior,
    ) -> EngineResult<bool> {
        let activated = supported(choice)?;
        if !self.named_discards_available(actor, choice)? {
            return Ok(false);
        }
        if source.rotated && !flag(choice.allow_rotated) {
            return Ok(false);
        }
        match choice.target {
            ActivatedBehaviorTarget::Faction => {
                for seat in active_factions(&self.state) {
                    let id = format!("seat:{}", seat.seat_id);
                    if self.activation_target_legal(actor, source, activated, None, Some(&id))? {
                        return Ok(true);
                    }
                }
                Ok(false)
            }
            ActivatedBehaviorTarget::NoneValue => {
                self.activation_target_legal(actor, source, activated, None, None)
            }
            ActivatedBehaviorTarget::Conflict => {
                for conflict in &self.state.conflicts {
                    if self.activation_target_legal(
                        actor,
                        source,
                        activated,
                        None,
                        Some(&conflict.id),
                    )? {
                        return Ok(true);
                    }
                }
                Ok(false)
            }
            ActivatedBehaviorTarget::Character
            | ActivatedBehaviorTarget::Group
            | ActivatedBehaviorTarget::Fleet
            | ActivatedBehaviorTarget::Location
            | ActivatedBehaviorTarget::Enhancement
            | ActivatedBehaviorTarget::ControlledCharacter
            | ActivatedBehaviorTarget::CharacterOrFleet
            | ActivatedBehaviorTarget::AnyInPlay
            | ActivatedBehaviorTarget::State
            | ActivatedBehaviorTarget::FleetOrLocation
            | ActivatedBehaviorTarget::DiscardFleet
            | ActivatedBehaviorTarget::DiscardLocationOther
            | ActivatedBehaviorTarget::CapturedNonHomeworldLocation => {
                self.any_card_target(actor, source, activated)
            }
        }
    }

    /// `ability.targetTypes.includes(this.def(target).primaryType)`
    fn target_type_listed(
        &self,
        ability: &ActivatedBehavior,
        target: &CardInstance,
    ) -> EngineResult<bool> {
        let primary = serde_json::to_value(self.def(target)?.primary_type).map_err(|error| {
            EngineError::Unrepresentable(format!("a card type: {error}"))
        })?;
        Ok(ability_value(ability)?
            .get("targetTypes")
            .and_then(Value::as_array)
            .is_some_and(|types| types.contains(&primary)))
    }

    /// Every `retrieveTopNamedDiscard` op has its card in the actor's ordered discard pile
    /// (`Engine.topNamedDiscard`).
    fn named_discards_available(
        &self,
        actor: &str,
        ability: &ActivatedBehavior,
    ) -> EngineResult<bool> {
        let value = ability_value(ability)?;
        for op in value
            .get("ops")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            if op.get("op").and_then(Value::as_str) != Some("retrieveTopNamedDiscard") {
                continue;
            }
            // `orderedDiscard` fails on a legacy unordered tail.
            guard(
                self.state
                    .discard_unknown
                    .as_ref()
                    .and_then(|unknown| unknown.get(actor))
                    .is_some_and(|unknown| !unknown.is_empty()),
                "orderedDiscard: an unordered tail",
            )?;
            let name = op.get("name").and_then(Value::as_str);
            let mut found = false;
            for id in self.checked_discard_pile(actor, &[])? {
                let Some(card) = self.state.instances.get(&id) else {
                    continue;
                };
                if card.zone == ZoneName::Discard && Some(self.def(card)?.name.as_str()) == name {
                    found = true;
                    break;
                }
            }
            if !found {
                return Ok(false);
            }
        }
        Ok(true)
    }

    fn any_card_target(
        &self,
        actor: &str,
        source: &CardInstance,
        activated: Supported<'_>,
    ) -> EngineResult<bool> {
        for target in self.state.instances.values() {
            if self.activation_target_legal(
                actor,
                source,
                activated,
                Some(target),
                Some(&target.id),
            )? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.doctorRecoveryChoices, Stephen's no-healing-fee targets.
    pub(super) fn stephen_recovery_choices(
        &self, actor: &str, source: &CardInstance, selected: Option<&ActivatedBehavior>,
        target_id: Option<&str>,
    ) -> EngineResult<Option<Value>> {
        if source.face_down || source.neutralized || !self.in_play(source) || self.host_text_blanked(source)? {
            return Ok(None);
        }
        let behavior = self.behavior(source)?;
        let Some(behavior) = behavior.as_deref().filter(|behavior| behavior.id == "character.stephen-franklin")
        else { return Ok(None); };
        let choices = selected.map_or_else(|| activation_choices(behavior), |choice| vec![choice]);
        let mut quotes = Vec::new();
        for ability in choices {
            if !stephen_healing(ability) || !self.shared_activation_available(actor, source, ability)? {
                continue;
            }
            let checked = supported(ability)?;
            for target in self.state.instances.values() {
                if target.controller_seat != actor || target.face_down || target_id.is_some_and(|id| id != target.id)
                    || !self.activation_target_legal(actor, source, checked, Some(target), Some(&target.id))?
                {
                    continue;
                }
                let blocked = self.fleet_damage_removal_blocked(target)?;
                let normal = if target.neutralized || blocked { 0.0 } else {
                    js::max(0.0, target.normal_damage as f64 - self.normal_damage_floor(target)?)
                };
                quotes.push(json!({
                    "sourceRef": source.id, "targetRef": target.id, "rotatesSource": true,
                    "survivalThreatsAvoided": self.recovery_survival_threats(target, normal)?,
                    "conflictGains": self.recovery_conflict_gains(source, target, normal, true)?,
                    "normalRemoved": crate::model::JsNumber(normal),
                    "severeRemoved": if target.neutralized && !blocked { target.severe_damage.min(2) } else { 0 },
                    "unneutralizes": false,
                    "influenceCost": crate::model::JsNumber(self.host_rotate_influence_cost(source)?),
                }));
            }
        }
        Ok((!quotes.is_empty()).then_some(Value::Array(quotes)))
    }

    // ts: Engine.doctorRecoveryChoices for Med Lab's two fixed treatments.
    pub(super) fn med_lab_recovery_choices(
        &self, actor: &str, source: &CardInstance, selected: Option<&ActivatedBehavior>,
        target_id: Option<&str>,
    ) -> EngineResult<Option<Value>> {
        if source.face_down || source.neutralized || !self.in_play(source) || self.host_text_blanked(source)? {
            return Ok(None);
        }
        let behavior = self.behavior(source)?;
        let Some(behavior) = behavior.as_deref().filter(|behavior| behavior.id == "enhancement.med-lab")
        else { return Ok(None); };
        let choices = selected.map_or_else(|| activation_choices(behavior), |choice| vec![choice]);
        let mut quotes = Vec::new();
        for ability in choices {
            if !med_lab_healing(ability) || !self.shared_activation_available(actor, source, ability)? {
                continue;
            }
            let checked = supported(ability)?;
            for target in self.state.instances.values() {
                if target.controller_seat != actor || target.face_down || target_id.is_some_and(|id| id != target.id)
                    || !self.activation_target_legal(actor, source, checked, Some(target), Some(&target.id))?
                {
                    continue;
                }
                let blocked = self.fleet_damage_removal_blocked(target)?;
                let severe = ability.healing == Some(crate::model::ActivatedBehaviorHealing::Severe);
                let normal = if severe || blocked { 0.0 } else {
                    js::max(0.0, target.normal_damage as f64 - self.normal_damage_floor(target)?)
                };
                quotes.push(json!({
                    "sourceRef":source.id,"targetRef":target.id,"rotatesSource":false,
                    "survivalThreatsAvoided": self.recovery_survival_threats(target, normal)?,
                    "conflictGains": self.recovery_conflict_gains(source, target, normal, false)?,
                    "normalRemoved":crate::model::JsNumber(normal),
                    "severeRemoved":i64::from(severe && !blocked && target.severe_damage > 0),
                    "unneutralizes":false,"influenceCost":6,
                }));
            }
        }
        Ok((!quotes.is_empty()).then_some(Value::Array(quotes)))
    }

    // ts: Engine.dagoolOrigins
    pub(super) fn dagool_origins(&self, actor: &str, target: &CardInstance) -> Vec<String> {
        self.state.conflicts.iter()
            .filter(|conflict| conflict.status == ConflictStateStatus::Initiated && conflict.r#type == "diplomacy"
                && conflict.initiator_seat != actor
                && conflict.commitments.iter().any(|entry| entry.instance_id == target.id
                    && entry.entry_generation.is_none_or(|generation| generation == target.entry_generation)
                    && action_active(&self.state, entry.card_action_id.as_deref())))
            .map(|conflict| conflict.id.clone())
            .collect()
    }

    // ts: Engine.dagoolDestinations
    /// The actor's Diplomacy conflicts the target could support once freed and readied.
    pub(super) fn dagool_destinations(&self, actor: &str, target: &CardInstance) -> EngineResult<Vec<String>> {
        let mut preview = self.clone();
        if let Some(member) = preview.state.instances.get_mut(&target.id) {
            member.rotated = false;
        }
        for conflict in &mut preview.state.conflicts {
            conflict.commitments.retain(|entry| entry.instance_id != target.id);
        }
        let member = preview.instance(&target.id)?;
        let mut out = Vec::new();
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated || conflict.r#type != "diplomacy" || conflict.initiator_seat != actor {
                continue;
            }
            let Some(copy) = preview.state.conflicts.iter().find(|entry| entry.id == conflict.id) else { continue };
            if preview.can_participate(member, copy, crate::model::SupportOrOppose::Support, &member.controller_seat)? {
                out.push(conflict.id.clone());
            }
        }
        Ok(out)
    }

    // ts: Engine.mageRecoveryCards
    pub(super) fn mage_recovery_cards(&self, actor: &str) -> EngineResult<Vec<String>> {
        let mut cards = Vec::new();
        for card in self.state.instances.values() {
            if card.zone != ZoneName::Discard || card.owner_seat != actor {
                continue;
            }
            let primary = self.def(card)?.primary_type;
            let behavior = self.behavior(card)?;
            let mage = |name: Option<&str>| name == Some("Techno-mage");
            let eligible = match primary {
                CardType::Contingency => behavior.as_ref()
                    .and_then(|b| b.contingency.as_ref())
                    .is_some_and(|c| mage(c.require_host_trait.as_deref())),
                CardType::Event => behavior.as_ref().and_then(|b| b.event.as_ref()).is_some_and(|event| {
                    mage(event.rotate_controlled_character.as_ref().and_then(|spec| spec.r#trait.as_deref()))
                        || mage(event.rotate_controlled_trait.as_deref())
                        || mage(event.rotate_ambassador_and_trait.as_deref())
                }),
                CardType::Character | CardType::Group | CardType::Fleet | CardType::Location | CardType::Enhancement | CardType::Agenda | CardType::Conflict | CardType::Aftermath => false,
            };
            if eligible {
                cards.push(card.id.clone());
            }
        }
        Ok(cards)
    }

    // ts: Engine.doctorRecoveryChoices for Dr. Sarah Chambers' three treatments.
    pub(super) fn chambers_recovery_choices(
        &self, actor: &str, source: &CardInstance, selected: Option<&ActivatedBehavior>,
        target_id: Option<&str>,
    ) -> EngineResult<Option<Value>> {
        use crate::model::ActivatedBehaviorHealing as Healing;
        if source.face_down || source.neutralized || !self.in_play(source) || self.host_text_blanked(source)? {
            return Ok(None);
        }
        let behavior = self.behavior(source)?;
        let Some(behavior) = behavior.as_deref().filter(|behavior| behavior.id == "character.dr-sarah-chambers")
        else { return Ok(None); };
        let choices = selected.map_or_else(|| activation_choices(behavior), |choice| vec![choice]);
        let mut quotes = Vec::new();
        for ability in choices {
            if !chambers_healing(ability)
                || !self.activation_actor_allowed(actor, source, ability)?
                || !self.shared_activation_available(actor, source, ability)?
            {
                continue;
            }
            let revival = ability.healing == Some(Healing::Unneutralize);
            let severe = ability.healing == Some(Healing::Severe);
            let checked = supported(ability)?;
            for target in self.state.instances.values() {
                if target.controller_seat != actor || target.face_down || target_id.is_some_and(|id| id != target.id)
                    || (revival && target.normal_damage > 0)
                    || !self.activation_target_legal(actor, source, checked, Some(target), Some(&target.id))?
                {
                    continue;
                }
                let blocked = self.fleet_damage_removal_blocked(target)?;
                let amount = if revival || blocked {
                    0.0
                } else if severe {
                    (target.severe_damage as f64).min(1.0)
                } else {
                    js::max(0.0, target.normal_damage as f64 - self.normal_damage_floor(target)?)
                };
                quotes.push(json!({
                    "sourceRef": source.id, "targetRef": target.id, "rotatesSource": true,
                    "survivalThreatsAvoided": self.recovery_survival_threats(target, if severe { 0.0 } else { amount })?,
                    "conflictGains": self.recovery_conflict_gains(source, target, if severe { 0.0 } else { amount }, true)?,
                    "normalRemoved": crate::model::JsNumber(if severe { 0.0 } else { amount }),
                    "severeRemoved": crate::model::JsNumber(if severe { amount } else { 0.0 }),
                    "unneutralizes": revival,
                    "influenceCost": crate::model::JsNumber(self.host_rotate_influence_cost(source)?),
                }));
            }
        }
        Ok((!quotes.is_empty()).then_some(Value::Array(quotes)))
    }

    // ts: Engine.doctorRecoveryChoices, standard healing outside a live ordinary conflict.
    pub(super) fn doctor_standard_recovery_choices(
        &self, actor: &str, source: &CardInstance, target_id: Option<&str>,
    ) -> EngineResult<Option<Value>> {
        if source.face_down {
            return Ok(None);
        }
        let behavior = self.behavior(source)?;
        let Some(ability) = behavior.as_deref().filter(|behavior| behavior.id == "character.doctor-franklin")
            .and_then(|behavior| activated_of(behavior)).filter(|ability| doctor_standard_healing(ability))
        else { return Ok(None); };
        if !self.shared_activation_available(actor, source, ability)? {
            return Ok(None);
        }
        let supported = supported(ability)?;
        let mut quotes = Vec::new();
        for target in self.state.instances.values() {
            if target.controller_seat != actor || target.face_down || target_id.is_some_and(|id| id != target.id)
                || !self.activation_target_legal(actor, source, supported, Some(target), Some(&target.id))?
            {
                continue;
            }
            let floor = self.normal_damage_floor(target)?;
            let revival = target.neutralized && target.severe_damage == 0;
            if revival && floor > 0.0 {
                continue;
            }
            let severe = target.neutralized && target.severe_damage > 0;
            let blocked = self.fleet_damage_removal_blocked(target)?;
            let normal = if severe || blocked { 0.0 } else { js::max(0.0, target.normal_damage as f64 - floor) };
            quotes.push(json!({
                "sourceRef": source.id, "targetRef": target.id, "rotatesSource": true,
                "survivalThreatsAvoided": self.recovery_survival_threats(target, normal)?,
                    "conflictGains": self.recovery_conflict_gains(source, target, normal, true)?,
                "normalRemoved": crate::model::JsNumber(normal), "severeRemoved": i64::from(severe && !blocked),
                "unneutralizes": revival,
                "influenceCost": crate::model::JsNumber(self.host_rotate_influence_cost(source)?),
            }));
        }
        Ok((!quotes.is_empty()).then_some(Value::Array(quotes)))
    }

    // ts: Engine.activatedTargetLegal, the ordinary Diplomacy war result.
    fn adams_transfer_participant(&self, actor: &str, target: &CardInstance) -> EngineResult<bool> {
        if target.controller_seat != actor {
            return Ok(false);
        }
        let fleets = led_fleet_ids(&self.state, target);
        let mut untranslated = false;
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated
                || !conflict.commitments.iter().any(|entry| {
                    let direct = entry.instance_id == target.id;
                    (direct || entry.leading_fleet_id.as_deref().is_some_and(|id| fleets.contains(&id)))
                        && (!direct || entry.entry_generation.is_none_or(|generation| generation == target.entry_generation))
                        && action_active(&self.state, entry.card_action_id.as_deref())
                })
            {
                continue;
            }
            if conflict.behavior_id != "conflict.diplomacy" {
                untranslated |= conflict.declaration_blanked_at_reveal != Some(true);
                continue;
            }
            if conflict.war && conflict.declaration_blanked_at_reveal != Some(true)
                && conflict.target_location_id.as_deref().is_none_or(str::is_empty)
                && let Some(loser) = conflict.target_faction_seat.as_deref()
                && loser != conflict.initiator_seat
                && active_factions(&self.state).any(|seat| seat.seat_id == loser)
                && active_factions(&self.state).any(|seat| seat.seat_id == conflict.initiator_seat)
            {
                return Ok(true);
            }
        }
        guard(untranslated, "activatedTargetLegal: another influence-transfer outcome")?;
        Ok(false)
    }

    // ts: Engine.activatedTargetLegal for a location targeted by a shared enhancement host.
    fn second_squadron_conflict_target(&self, source: &CardInstance, target: &CardInstance) -> EngineResult<bool> {
        let grant = source.valarius_faction.as_ref().filter(|grant| grant.generation == source.entry_generation);
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated
                || conflict.target_location_id.as_deref() != Some(target.id.as_str())
            {
                continue;
            }
            for entry in &conflict.commitments {
                if entry.role == crate::model::CommitmentRole::Leader
                    || !action_active(&self.state, entry.card_action_id.as_deref())
                {
                    continue;
                }
                let Some(host) = self.state.instances.get(&entry.instance_id) else { continue; };
                if !self.in_play(host) || !entry.entry_generation.is_none_or(|generation| generation == host.entry_generation) {
                    continue;
                }
                if let Some(grant) = grant {
                    if host.controller_seat == grant.seat_id && self.def(host)?.primary_type == CardType::Fleet
                        && self.loyal_to(host, Some("Centauri"))?
                        && self.effect_source_applies(source, host, None, &[])?
                    {
                        return Ok(true);
                    }
                } else if source.attached_to.as_deref() == Some(host.id.as_str()) {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    // ts: Engine.sharedActivationAvailable
    pub(super) fn shared_activation_available(
        &self,
        actor: &str,
        source: &CardInstance,
        choice: &ActivatedBehavior,
    ) -> EngineResult<bool> {
        // The necessary conditions first, so an untranslated ability of an unusable source is
        // refused only when it could matter.
        if !self.activation_actor_allowed(actor, source, choice)?
            || !self.in_play(source)
            || (source.neutralized && !flag(choice.allow_neutralized))
            || (source.neutralized_at_turn == Some(self.state.turn)
                && !flag(choice.allow_neutralized))
            || self.host_text_blanked(source)?
            || (self.character_action_rotated(source)? && !flag(choice.allow_rotated))
            || (choice.rotate && !self.can_rotate_for_activation(source, actor)?)
        {
            return Ok(false);
        }
        let activated = supported(choice)?;
        if self.activation_spendable(actor, source)?
            < self.activation_cost(actor, source, activated)?
        {
            return Ok(false);
        }
        self.activation_has_target(actor, source, choice)
    }

    /// The preview fields of the pushed option. TypeScript would add one for these cards, which is
    /// not translated.
    pub(super) fn activation_preview_guards(
        &self,
        behavior: &Behavior,
    ) -> EngineResult<()> {
        if self.context.offers_only {
            return Ok(());
        }
        let planning = self.context.planning_actor.is_some();
        let safe = self.public_development_quote_safe();
        let id = behavior.id.as_str();
        // contextualControl (economyProtection and assetOpportunity are attached by the callers)
        guard(
            !planning
                && safe
                && matches!(
                    id,
                    "event.pain"
                        | "event.gestalt"
                ),
            "activation preview: a planned quote",
        )?;
        guard(
            behavior.group.as_ref().is_some_and(|g| g.additional_psi_inspection.is_some())
                && !matches!(id, "group.psi-corps-intelligence" | "group.psi-corps-intelligence-original"),
            "activation preview: an additional Psi inspection",
        )?;
        // recoveryChoices
        guard(
            activation_choices(behavior)
                .iter()
                .any(|choice| choice.healing.is_some()
                    && (id != "character.doctor-franklin" || !doctor_standard_healing(choice))
                    && (id != "character.john-matheson" || !matheson_healing(choice))
                    && (id != "character.stephen-franklin" || !stephen_healing(choice))
                    && (id != "enhancement.med-lab" || !med_lab_healing(choice))
                    && (id != "character.dr-sarah-chambers" || !chambers_healing(choice))),
            "doctorRecoveryChoices",
        )?;
        if let Some(activated) = activated_of(behavior) {
            guard(
                activated.variable_influence.is_some() && !activated.rotate
                    && variable_ability_gain(activated).is_none(),
                "paidAbilityDevelopmentPreviews",
            )?;
        }
        Ok(())
    }

    // ts: the sustainedBoost clauses of Engine.activatedTargetLegal
    fn boost_target_allowed(
        &self,
        source: &CardInstance,
        boost: &SustainedBoostSpec,
        target: &CardInstance,
    ) -> EngineResult<bool> {
        if let Some(wanted) = boost.target_trait.as_deref().filter(|name| !name.is_empty()) {
            let wanted = wanted.to_lowercase();
            if !self
                .effective_bold_traits(target)?
                .iter()
                .any(|name| name.to_lowercase().contains(&wanted))
            {
                return Ok(false);
            }
        }
        if boost.kind == SustainedBoostSpecKind::SourcePsi {
            let mut unharmed = target.clone();
            unharmed.normal_damage = 0;
            unharmed.severe_damage = 0;
            unharmed.neutralized = false;
            let definition = self.def(target)?;
            if self
                .reader()
                .current_ability(&unharmed, &definition, AbilityName::Psi)?
                <= 0.0
            {
                return Ok(false);
            }
        }
        if let Some(key) = boost
            .exclusive_target_key
            .as_deref()
            .filter(|key| !key.is_empty())
        {
            for other in self.state.instances.values() {
                if other.id != source.id
                    && self.in_play(other)
                    && !other.neutralized
                    && self.sustained_actions(other).iter().any(|action| {
                        action.generation == other.entry_generation
                            && action.spec.exclusive_target_key.as_deref() == Some(key)
                            && action.targets.iter().any(|held| {
                                held.id == target.id && held.generation == target.entry_generation
                            })
                    })
                {
                    return Ok(false);
                }
            }
        }
        Ok(!flag(boost.require_intrigue_target)
            || self.state.conflicts.iter().any(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && conflict.r#type == "intrigue"
                    && conflict.target_card_id.as_deref() == Some(target.id.as_str())
            }))
    }

    // ts: Engine.sustainedActions
    pub(super) fn sustained_actions<'a>(&'a self, source: &'a CardInstance) -> Vec<&'a CardActionRecordBoost> {
        let actions = || self.state.source_actions.iter().flatten();
        let mut saved: Vec<&CardActionRecordBoost> = actions()
            .filter(|action| {
                action.source_id == source.id
                    && action.generation == source.entry_generation
                    && !action.canceled
                    && !action.stopped.unwrap_or(false)
            })
            .filter_map(|action| {
                action.boost.as_ref().filter(|boost| {
                    !flag(boost.spec.while_rotated)
                        || action.preserved
                        || (source.rotated && source.rotation_sequence == action.rotation_sequence)
                })
            })
            .collect();
        if let Some(own) = source.sustained_ability.as_ref()
            && (!flag(own.spec.while_rotated) || source.rotated)
            && !saved.iter().any(|boost| boost.id == own.id)
            && !actions().any(|action| {
                action.boost.as_ref().is_some_and(|boost| boost.id == own.id)
                    && (action.canceled || action.stopped.unwrap_or(false))
            })
        {
            saved.push(own);
        }
        saved
    }

    // ts: Engine.abilityDevelopmentPreview without a leader target
    /// What the cards a rotating boost may target would gain in each initiated conflict. A
    /// Leadership gains without an eligible fleet have no development target.
    pub(super) fn ability_development_preview(
        &self,
        actor: &str,
        source: &CardInstance,
        selected: Option<&str>,
    ) -> EngineResult<Option<Value>> {
        if source.controller_seat != actor
            || source.face_down
            || self.host_text_blanked(source)?
            || source.neutralized
        {
            return Ok(None);
        }
        let behavior = self.behavior(source)?;
        let Some(behavior) = behavior.as_deref() else {
            return Ok(None);
        };
        let Some(activated) = activated_of(behavior) else {
            return Ok(None);
        };
        if character_activated_choices(behavior).len() > 1
            || !activated.rotate
            || !matches!(
                activated.target,
                ActivatedBehaviorTarget::Character
                    | ActivatedBehaviorTarget::ControlledCharacter
                    | ActivatedBehaviorTarget::Fleet
            )
        {
            return Ok(None);
        }
        let value = ability_value(activated)?;
        if value
            .as_object()
            .is_some_and(|fields| !only_keys(fields, &DEVELOPMENT_KEYS))
        {
            return Ok(None);
        }
        let boost = activated.sustained_boost.as_ref();
        if let Some(boost) = boost
            && (boost.source_faction_mark_amount.is_some() || flag(boost.target_half_psi))
            && !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        let ops = value.get("ops").and_then(Value::as_array);
        let op_count = ops.map_or(0, Vec::len);
        let boost_value = value.get("sustainedBoost").and_then(Value::as_object);
        let mut half = false;
        // `ability` and `amount` of the three previewed forms.
        let (ability, amount) = if let Some(boost) = boost
            && flag(boost.target_half_psi)
            && boost.kind == SustainedBoostSpecKind::Ability
            && let Some(ability) = boost.ability
            && op_count == 0
            && boost_value.is_some_and(|fields| {
                only_keys(
                    fields,
                    &[
                        "kind",
                        "ability",
                        "targetHalfPsi",
                        "exclusiveTargetKey",
                        "whileRotated",
                    ],
                )
            }) {
            half = true;
            (ability, 1.0)
        } else if let Some(boost) = boost
            && op_count == 0
            && boost.kind == SustainedBoostSpecKind::Ability
            && let Some(ability) = boost.ability
            && (boost.amount.is_some_and(|amount| amount != 0)
                || boost.source_faction_mark_amount.is_some())
            && boost_value.is_some_and(|fields| {
                only_keys(
                    fields,
                    &[
                        "kind",
                        "ability",
                        "amount",
                        "whileRotated",
                        "sourceFactionMarkAmount",
                    ],
                )
            })
        {
            let amount = match boost.source_faction_mark_amount {
                Some(mark) => self.faction_mark_total(faction(&self.state, actor)?, mark)?,
                None => boost.amount.map_or(0.0, |amount| amount as f64),
            };
            (ability, amount)
        } else if boost.is_none()
            && op_count == 1
            && let Some(op) = ops.and_then(|ops| ops.first()).and_then(Value::as_object)
            && op.get("op").and_then(Value::as_str) == Some("continuousAbility")
            && matches!(
                op.get("until").and_then(Value::as_str),
                Some("whileSourceRotated" | "endOfTurn")
            )
            && only_keys(op, &["op", "ability", "amount", "until"])
        {
            let ability = op
                .get("ability")
                .cloned()
                .map(serde_json::from_value::<AbilityName>)
                .transpose()
                .map_err(|error| {
                    EngineError::Unrepresentable(format!("a previewed ability: {error}"))
                })?
                .ok_or(EngineError::Invariant("a previewed boost: its ability"))?;
            let amount = op
                .get("amount")
                .and_then(Value::as_f64)
                .ok_or(EngineError::Invariant("a previewed boost: its amount"))?;
            (ability, amount)
        } else {
            return Ok(None);
        };
        let checked = supported(activated)?;
        let price = self.activation_cost(actor, source, checked)? + self.host_rotate_influence_cost(source)?;
        if amount <= 0.0 {
            return Ok(None);
        }
        let mut legal = Vec::new();
        for target in controlled(&self.state.instances, actor) {
            if self.in_play(target)
                && !target.face_down
                && selected.is_none_or(|id| id.is_empty() || target.id == id)
                && self.activation_target_legal(actor, source, checked, Some(target), None)?
            {
                legal.push(target);
            }
        }
        let mut targets = Vec::new();
        for target in legal {
            if target.neutralized
                || target.id == source.id
                || self.host_blocks_ability_increases(target)?
            {
                continue;
            }
            if ability == AbilityName::Leadership {
                targets.extend(self.leadership_gain_quotes(actor, source, target, amount)?);
                continue;
            }
            let gain = if half {
                let definition = self.def(target)?;
                // `roundUpFraction(psi, 2)`
                (self
                    .reader()
                    .current_ability(target, &definition, AbilityName::Psi)?
                    / 2.0)
                    .ceil()
            } else {
                amount
            };
            if gain > 0.0 {
                targets.push(self.development_target(source, target, ability, gain)?);
            }
        }
        Ok(Some(json!({
            "sourceRef": source.id,
            "influenceCost": super::participation::number(price)?,
            "targets": targets,
        })))
    }

    /// The shadow probes of one ability: the choice by its index in `activationChoices`.
    fn probe_choice(
        &self,
        source_id: &str,
        index: usize,
    ) -> EngineResult<(&CardInstance, ActivatedBehavior)> {
        let source = self
            .state
            .instances
            .get(source_id)
            .ok_or(EngineError::Invariant("an activation probe: a source"))?;
        let behavior = self.behavior(source)?;
        let choice = behavior
            .as_deref()
            .and_then(|b| activation_choices(b).get(index).map(|choice| (*choice).clone()))
            .ok_or(EngineError::Invariant("an activation probe: a choice"))?;
        Ok((source, choice))
    }

    pub(crate) fn probe_activated_target_legal(
        &self,
        source_id: &str,
        index: usize,
        target_id: Option<&str>,
    ) -> EngineResult<bool> {
        let (source, choice) = self.probe_choice(source_id, index)?;
        let target = target_id.and_then(|id| self.state.instances.get(id));
        self.activation_target_legal(
            &source.controller_seat,
            source,
            supported(&choice)?,
            target,
            target_id,
        )
    }

    pub(crate) fn probe_shared_activation_available(
        &self,
        actor: &str,
        source_id: &str,
        index: usize,
    ) -> EngineResult<bool> {
        let (source, choice) = self.probe_choice(source_id, index)?;
        self.shared_activation_available(actor, source, &choice)
    }

    /// `actionOptions` on a board whose cards are ready and whose seats have influence to spend,
    /// which reaches more abilities than the fixtures' own boards.
    pub(crate) fn probe_readied_options(&mut self, actor: &str) -> EngineResult<Vec<Value>> {
        self.probe_ready_board();
        self.action_options(actor)
    }

    /// `beginActivate` outside a command, optionally on the readied board.
    pub(crate) fn probe_begin_activate(
        &mut self,
        actor: &str,
        source_id: &str,
        readied: bool,
    ) -> EngineResult<()> {
        self.state.pending = None;
        if readied {
            self.probe_ready_board();
        }
        self.begin_activate(actor, source_id)
    }

    pub(crate) fn probe_ready_board(&mut self) {
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let Some(card) = self.state.instances.get_mut(&id) else {
                continue;
            };
            if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle) {
                continue;
            }
            card.rotated = false;
            card.neutralized = false;
            card.neutralized_at_turn = None;
        }
        for seat in &mut self.state.factions {
            seat.applied_influence += 30;
        }
    }

    fn push_activation(
        &self,
        actor: &str,
        card: &CardInstance,
        behavior: &Behavior,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        self.activation_preview_guards(behavior)?;
        let label = self.activation_label(actor, card, behavior)?;
        let mut option = json!({ "id": format!("activate:{}", card.id), "label": label });
        if !self.context.offers_only
            && self.context.planning_actor.is_none()
            && self.public_development_quote_safe()
            && self.character_opportunity_eligible(actor, card)?
        {
            let preview = if self.no_war_tension(card)? {
                Some(json!({"kind": "no-war-tension", "sourceRef": card.id}))
            } else {
                self.character_opportunity(actor, card)?
            };
            if let Some(preview) = preview
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("characterOpportunity".to_owned(), preview);
            }
        }
        if !self.context.offers_only
            && matches!(behavior.id.as_str(),
                "group.psi-corps-intelligence" | "group.psi-corps-intelligence-original")
            && let Some(ability) = activated_of(behavior)
        {
            let cost = self.activation_cost(actor, card, supported(ability)?)?
                + self.host_rotate_influence_cost(card)?;
            if let Some(fields) = option.as_object_mut() {
                fields.insert("influenceCost".to_owned(), super::participation::number(cost)?);
            }
        }
        if !self.context.offers_only
            && behavior.id == "group.imperial-telepaths"
            && let Some(preview) = self.imperial_activation_forecast(actor, card)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("handFiltering".to_owned(), preview);
        }
        if !self.context.offers_only
            && let Some(recovery) = self.doctor_standard_recovery_choices(actor, card, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("recoveryChoices".to_owned(), recovery);
        }
        if !self.context.offers_only
            && let Some(recovery) = self.stephen_recovery_choices(actor, card, None, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("recoveryChoices".to_owned(), recovery);
        }
        if !self.context.offers_only
            && let Some(recovery) = self.med_lab_recovery_choices(actor, card, None, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("recoveryChoices".to_owned(), recovery);
        }
        if !self.context.offers_only
            && let Some(recovery) = self.chambers_recovery_choices(actor, card, None, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("recoveryChoices".to_owned(), recovery);
        }
        if !self.context.offers_only && behavior.id == "agenda.servants-of-order"
            && activated_of(behavior).is_some_and(servants_mark_search)
            && let Some(quote) = self.servants_mark_quote(actor, &card.id, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("markSearch".to_owned(), quote);
        }
        if !self.context.offers_only
            && let Some(quotes) = self.economy_protection_previews(actor, card, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("economyProtection".to_owned(), json!(quotes));
        }
        if !self.context.offers_only
            && let Some(quotes) = self.asset_opportunity_previews(actor, card, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("assetOpportunity".to_owned(), json!(quotes));
        }
        if !self.context.offers_only
            && let Some(quotes) = self.fixed_support_previews(actor, card, None, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("fixedSupport".to_owned(), json!(quotes));
        }
        if !self.context.offers_only
            && let Some(quotes) = self.contextual_control_previews(actor, card, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("contextualControl".to_owned(), json!(quotes));
        }
        if !self.context.offers_only
            && let Some(quotes) = self.paid_ability_development_previews(actor, card)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("developmentChoices".to_owned(), Value::Array(quotes));
        }
        if !self.context.offers_only
            && let Some(payment) = self.ability_payment_preview(actor, card, &[])?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("abilityPayment".to_owned(), payment);
        }
        if !self.context.offers_only
            && let Some(quotes) = self.weapon_suppression_previews(actor, card, 0.0, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("weaponSuppression".to_owned(), json!(quotes));
        }
        if !self.context.offers_only
            && let Some(development) = self.ability_development_preview(actor, card, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("development".to_owned(), development);
        }
        self.character_action_offer(
            collected,
            card,
            option,
            NativeCharacterActionKind::Effect,
            None,
        )
    }

    // ts: Engine.collectActionOptions, the activation loop
    pub(crate) fn activation_options(
        &self,
        actor: &str,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        let mut cards = Vec::new();
        for card in self.state.instances.values() {
            let own = self.character_action_authority(actor, card)?;
            let behavior = self.behavior(card)?;
            let shared = self.in_play(card)
                && !card.face_down
                && behavior.as_ref().is_some_and(|b| {
                    activation_choices(b)
                        .iter()
                        .any(|choice| flag(choice.any_player))
                });
            if own || shared {
                cards.push(card);
            }
        }
        // Each card is quoted under `withCharacterActionQuote(actor, card, "effect")`. The quote only
        // changes what a read answers through payment chips, final-payment cards or a recorded
        // character payment; with any of those the loop runs on a detached copy of the engine whose
        // payment context is the card's, as TypeScript's fields are while it quotes.
        if !self.character_quote_sensitive()? {
            for card in cards {
                self.activation_option(actor, card, collected)?;
            }
            return Ok(());
        }
        let ids: Vec<String> = cards.iter().map(|card| card.id.clone()).collect();
        let mut quote = self.clone();
        for id in ids {
            quote.enter_character_action_quote(actor, &id, NativeCharacterActionKind::Effect, &self.context)?;
            let card = quote.instance(&id)?;
            quote.activation_option(actor, card, collected)?;
        }
        Ok(())
    }

    /// A payment chip, a final-payment card or a recorded character payment can make a character
    /// action's quote differ from the plain evaluation.
    pub(crate) fn character_quote_sensitive(&self) -> EngineResult<bool> {
        if self.state.character_payments.as_ref().is_some_and(|rows| !rows.is_empty()) {
            return Ok(true);
        }
        for card in self.state.instances.values() {
            if self.in_play(card) && self.payment_hook_kind(card)?.is_some() {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.withCharacterActionQuote
    /// `run` sees the engine as TypeScript's quote does: on a detached copy whose payment context
    /// is the character's when that can change a read, else on this engine.
    pub(crate) fn with_character_action_quote<T>(
        &self,
        actor: &str,
        id: &str,
        kind: NativeCharacterActionKind,
        run: impl FnOnce(&Engine) -> EngineResult<T>,
    ) -> EngineResult<T> {
        if !self.character_quote_sensitive()? {
            return run(self);
        }
        let mut quote = self.clone();
        quote.enter_character_action_quote(actor, id, kind, &self.context)?;
        run(&quote)
    }

    // ts: Engine.withCharacterActionQuote, with Engine.withCharacterPaymentActor(freshQuote)
    /// Sets the quote's native actor and payment context from the `outer` context, as TypeScript's
    /// fields are inside the quote; the engine is a detached copy, so nothing is restored.
    fn enter_character_action_quote(
        &mut self,
        actor: &str,
        id: &str,
        kind: NativeCharacterActionKind,
        outer: &super::CommandContext,
    ) -> EngineResult<()> {
        let character = self.instance(id)?;
        let generation = character.entry_generation;
        let frame_key = self
            .foreign_character_frames()
            .iter()
            .find(|frame| {
                frame.target_id == id
                    && frame.target_generation == generation
                    && frame.action_faction == actor
            })
            .and_then(|frame| frame.payment_key.clone());
        // The outer native action's key, kept by TypeScript on the native actor, is its payment
        // context's key in Rust.
        let outer_key = outer
            .native_character_actor
            .as_ref()
            .filter(|native| native.id == id && native.generation == generation && native.actor == actor)
            .and(outer.character_payment_context.as_ref())
            .filter(|context| context.card_id == id && context.generation == generation && context.actor == actor)
            .map(|context| context.key.clone());
        let key = match frame_key.or(outer_key) {
            Some(key) => key,
            None => serde_json::to_string(&(
                self.state.turn,
                actor,
                self.action_chance_ordinal(actor),
                &character.id,
                generation,
                character.rotation_sequence.unwrap_or(0),
                self.latest_card_action(&character.id, generation).map(|action| action.id.clone()),
                kind,
            ))
            .map_err(|error| EngineError::Unrepresentable(format!("a payment key: {error}")))?,
        };
        self.context.native_character_actor = Some(super::NativeCharacterActor {
            actor: actor.to_owned(),
            id: id.to_owned(),
            generation,
            kind,
        });
        self.context.character_payment_context = Some(CharacterPaymentContext {
            actor: actor.to_owned(),
            card_id: id.to_owned(),
            generation,
            key,
        });
        Ok(())
    }

    fn character_opportunity_eligible(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        if card.controller_seat != actor
            || !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
        {
            return Ok(false);
        }
        let Some(behavior) = self.behavior(card)? else {
            return Ok(false);
        };
        if !matches!(
            behavior.id.as_str(),
            "character.narn-agitator" | "character.khamak" | "character.jeffrey-sinclair"
        ) {
            return Ok(false);
        }
        match activated_of(&behavior) {
            Some(ability) => self.shared_activation_available(actor, card, ability),
            None => Ok(false),
        }
    }

    // ts: Engine.knownJeffreyWarTensions, as "is there none" for Sinclair
    fn no_war_tension(&self, card: &CardInstance) -> EngineResult<bool> {
        if !self.behavior(card)?.is_some_and(|b| b.id == "character.jeffrey-sinclair") {
            return Ok(false);
        }
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated
                || conflict.face_down
                || !conflict.war
            {
                continue;
            }
            let Some(target) = conflict.target_faction_seat.as_deref().filter(|id| !id.is_empty()) else {
                continue;
            };
            if faction(&self.state, target)?.race == "Minbari"
                && faction(&self.state, &conflict.initiator_seat)?.race == "Human"
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    fn activation_option(
        &self,
        actor: &str,
        card: &CardInstance,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        let Some(behavior) = self.behavior(card)? else {
            return Ok(());
        };
        let behavior = behavior.as_ref();
        let shared = activation_choices(behavior);
        let usable_zone = matches!(card.zone, ZoneName::InnerCircle | ZoneName::Support)
            || (card.zone == ZoneName::Agenda && !card.face_down && !shared.is_empty());
        if !usable_zone || self.host_text_blanked(card)? {
            return Ok(());
        }
        if shared
            .iter()
            .any(|choice| choice.healing.is_some() || flag(choice.any_player))
        {
            for choice in &shared {
                if self.shared_activation_available(actor, card, choice)? {
                    return self.push_activation(actor, card, behavior, collected);
                }
            }
            return Ok(());
        }
        let check = activated_of(behavior);
        let choices = character_activated_choices(behavior);
        let rotated = self.character_action_rotated(card)?;
        if rotated
            && !(check.is_some_and(|c| flag(c.allow_rotated))
                || choices.iter().any(|c| flag(c.allow_rotated)))
        {
            return Ok(());
        }
        if card.neutralized
            && !(check.is_some_and(|c| flag(c.allow_neutralized))
                || self.leaders_world_theo_allowed(card)?)
        {
            return Ok(());
        }
        if check.is_none() && choices.is_empty() {
            return Ok(());
        }
        let mut another = false;
        for choice in choices.iter().skip(1) {
            if (!rotated || flag(choice.allow_rotated))
                && self.activation_has_target(actor, card, choice)?
            {
                another = true;
                break;
            }
        }
        if let Some(check) = check
            && flag(check.once_per_turn)
            && !another
            && !self.activation_target_legal(actor, card, supported(check)?, None, None)?
        {
            return Ok(());
        }
        if check.is_some_and(|c| c.rotate) && !self.can_rotate_for_activation(card, actor)? {
            return Ok(());
        }
        if !self.active_turn_rules(TurnRuleKind::NoConflicts).is_empty() {
            let mut all = !choices.is_empty();
            for choice in &choices {
                all = all && has_op(choice, "generateConflict")?;
            }
            if all {
                return Ok(());
            }
            if let Some(check) = check
                && has_op(check, "generateConflict")?
            {
                return Ok(());
            }
        }
        if let Some(check) = check
            && flag(check.require_recent_unrest_increase)
        {
            if self.host_text_blanked(card)? || card.neutralized_at_turn == Some(self.state.turn) {
                return Ok(());
            }
            let seat = faction(&self.state, actor)?;
            if self.payment_spendable(seat)? < check.influence_cost.map_or(0.0, |cost| cost.0) {
                return Ok(());
            }
            let this_turn = flag(check.recent_unrest_this_turn);
            let mut increased = false;
            for entry in active_factions(&self.state) {
                increased |= self.unrest_increased_since_action(actor, &entry.seat_id, this_turn)?;
            }
            if !increased {
                return Ok(());
            }
        }
        let fleet_ability = behavior
            .fleet
            .as_ref()
            .is_some_and(|f| f.activated.is_some());
        let mut validate = fleet_ability;
        if let Some(check) = check {
            validate = validate
                || flag(check.validate_targets)
                || flag(check.require_recent_unrest_increase)
                || has_op(check, "rotateTarget")?;
        }
        if validate {
            let ability = check.ok_or(EngineError::Invariant("activatedOf: a fleet ability"))?;
            if (card.neutralized_at_turn == Some(self.state.turn) && !flag(ability.allow_neutralized))
                || self.host_text_blanked(card)?
            {
                return Ok(());
            }
            let activated = supported(ability)?;
            if self.activation_spendable(actor, card)?
                < self.activation_cost(actor, card, activated)?
            {
                return Ok(());
            }
            match ability.target {
                ActivatedBehaviorTarget::NoneValue => {
                    if !another
                        && !self.activation_target_legal(actor, card, activated, None, None)?
                    {
                        return Ok(());
                    }
                }
                ActivatedBehaviorTarget::State => {
                    if !another {
                        let mut found = false;
                        for relation in &self.state.relations {
                            if self.activation_target_legal(actor, card, activated, None, Some(&relation.id))? {
                                found = true;
                                break;
                            }
                        }
                        if !found {
                            return Ok(());
                        }
                    }
                }
                ActivatedBehaviorTarget::Conflict => {
                    if !another {
                        let mut found = false;
                        for conflict in &self.state.conflicts {
                            if self.activation_target_legal(
                                actor,
                                card,
                                activated,
                                None,
                                Some(&conflict.id),
                            )? {
                                found = true;
                                break;
                            }
                        }
                        if !found {
                            return Ok(());
                        }
                    }
                }
                ActivatedBehaviorTarget::Faction if deep_agent_draw_ban(ability) => {
                    if !self.activation_has_target(actor, card, ability)? {
                        return Ok(());
                    }
                }
                ActivatedBehaviorTarget::Character
                | ActivatedBehaviorTarget::Group
                | ActivatedBehaviorTarget::Fleet
                | ActivatedBehaviorTarget::Location
                | ActivatedBehaviorTarget::Enhancement
                | ActivatedBehaviorTarget::Faction
                | ActivatedBehaviorTarget::ControlledCharacter
                | ActivatedBehaviorTarget::CharacterOrFleet
                | ActivatedBehaviorTarget::AnyInPlay
                | ActivatedBehaviorTarget::FleetOrLocation
                | ActivatedBehaviorTarget::DiscardFleet
                | ActivatedBehaviorTarget::DiscardLocationOther
                | ActivatedBehaviorTarget::CapturedNonHomeworldLocation => {
                    if !another && !self.any_card_target(actor, card, activated)? {
                        return Ok(());
                    }
                }
            }
        }
        if choices.len() > 1 && choices.iter().all(|c| flag(c.validate_targets)) {
            if card.neutralized_at_turn == Some(self.state.turn) || self.host_text_blanked(card)? {
                return Ok(());
            }
            let grouped = behavior
                .group
                .as_ref()
                .is_some_and(|g| g.activated_choices.is_some())
                || behavior
                    .agenda
                    .as_ref()
                    .is_some_and(|a| a.activated_choices.is_some());
            let mut open = false;
            for choice in &choices {
                if rotated && !flag(choice.allow_rotated) {
                    continue;
                }
                let activated = supported(choice)?;
                if self.activation_spendable(actor, card)?
                    < self.activation_cost(actor, card, activated)?
                {
                    continue;
                }
                if flag(choice.require_crusade_pile) && !self.has_crusade_host(actor) {
                    continue;
                }
                // `targetRaceDiscount` is not a supported field.
                if (grouped
                    || choice.current_ability_cost.is_some()
                    || flag(choice.ops_target_self))
                    && !self.activation_has_target(actor, card, choice)?
                {
                    continue;
                }
                open = true;
                break;
            }
            if !open {
                return Ok(());
            }
        }
        // An ability without validation is offered whatever its fields: TypeScript checks nothing
        // more before the option.
        self.push_activation(actor, card, behavior, collected)
    }
}

/// Miagi Hidoshi: a free, rotation-less paid ability gain on the source itself.
pub(super) fn variable_ability_gain(ability: &ActivatedBehavior) -> Option<&crate::model::VariableInfluenceSpecAbility> {
    let crate::model::VariableInfluenceSpec::Ability(spec) = ability.variable_influence.as_ref()? else {
        return None;
    };
    let fields = serde_json::to_value(ability).ok()?;
    (!ability.rotate
        && ability.target == ActivatedBehaviorTarget::NoneValue
        && ability.ops.is_empty()
        && spec.direction.0 == 1.0
        && fields.as_object()?.keys().all(|key| {
            matches!(key.as_str(), "rotate" | "allowRotated" | "target" | "validateTargets" | "variableInfluence" | "ops")
        }))
    .then_some(spec)
}

impl Engine {
    // ts: Engine.variableMax, for an ability gain
    pub(super) fn variable_ability_max(
        &self,
        actor: &str,
        spec: &crate::model::VariableInfluenceSpecAbility,
        target: &CardInstance,
    ) -> EngineResult<f64> {
        let mut maximum = self.payment_spendable(faction(&self.state, actor)?)?.floor();
        if let Some(cap) = spec.cap {
            let current = self.reader().current_ability(target, &*self.def(target)?, spec.ability)?;
            maximum = maximum.min((cap.0 - current).max(0.0) * spec.per_point.0);
        }
        Ok(maximum)
    }

    // ts: Engine.variableInfluenceOps, for an ability gain
    pub(super) fn variable_ability_op(
        &self,
        spec: &crate::model::VariableInfluenceSpecAbility,
        target: &CardInstance,
        paid: f64,
    ) -> EngineResult<f64> {
        let amount = (paid / spec.per_point.0).floor();
        let current = self.reader().current_ability(target, &*self.def(target)?, spec.ability)?;
        Ok(if spec.direction.0 > 0.0 {
            amount.min((spec.cap.map_or(f64::INFINITY, |cap| cap.0) - current).max(0.0))
        } else {
            -amount.min((current - spec.floor.map_or(0.0, |floor| floor.0)).max(0.0))
        })
    }

    // ts: Engine.paidAbilityDevelopmentPreviews
    pub(super) fn paid_ability_development_previews(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Option<Vec<Value>>> {
        let Some(behavior) = self.behavior(source)? else { return Ok(None) };
        let Some(activated) = activated_of(&behavior) else { return Ok(None) };
        let Some(spec) = variable_ability_gain(activated) else { return Ok(None) };
        if source.controller_seat != actor
            || !self.in_play(source)
            || source.face_down
            || source.neutralized
            || self.host_text_blanked(source)?
            || (source.rotated && !flag(activated.allow_rotated))
            || character_activated_choices(&behavior).len() > 1
            || self.def(source)?.primary_type != CardType::Character
        {
            return Ok(None);
        }
        let maximum = self.variable_ability_max(actor, spec, source)?;
        let step = spec.per_point.0;
        let count = super::helpers::safe_integer((maximum / step).floor(), "a variable payment count")?;
        let mut out = Vec::new();
        for index in 0..=count {
            let paid = index as f64 * step;
            let amount = self.variable_ability_op(spec, source, paid)?;
            let target = self.development_target_with(source, source, spec.ability, amount, false)?;
            out.push(serde_json::json!({
                "sourceRef": source.id, "rotatesSource": false,
                "paymentAmount": super::participation::number(paid)?,
                "influenceCost": super::participation::number(paid)?, "targets": [target],
            }));
        }
        Ok(Some(out))
    }
}
