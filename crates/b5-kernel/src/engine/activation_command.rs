//! The Action Round's `activate` answer (gameplay spine, milestone 20): `beginActivate`,
//! `beginActivateWithChoice` and the generic path of `finishActivate`.
//!
//! As in `activation_options`, an ability is run only when every field and effect op it carries
//! is translated: [`COMMAND_KEYS`] and [`COMMAND_OPS`]. Anything else is refused before the first
//! write that would depend on it.

use crate::model::PhaseName;
use super::error::guard_named;
use super::opportunity::{Selection, Stage};
use super::{
    Engine, NativeOffer,
    activation_options::Supported,
    draw::DrawKind,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
};
use crate::model::{
    DrawRecordKind, PendingChoice, AbilityName, ActivatedBehavior, ActivatedBehaviorChosenConflictStrength,
    ActivatedBehaviorChosenConflictStrengthObject0Amount,
    ActivatedBehaviorChosenConflictStrengthObject0AmountLiteral, ActivatedBehaviorTarget, Behavior,
    CardActionRecordBoost,
    CardInstance, CardType, ContinuityCardPolicy, ContinuousMod, ContinuousModUntil,
    FactionStateAssistantDiscounts, IdGeneration,
    NativeCharacterActionKind, PaymentReceipts, PremonitionReplaysResumeStackType,
    SustainedBoostSpec, SustainedBoostSpecKind, TurnRuleKind, ZoneName, js,
};
use serde_json::{Map, Value, json};

/// The side and amount answered to `activated-conflict-strength`.
pub(super) struct StrengthChoice {
    pub(super) paid: f64,
    pub(super) role: String,
    pub(super) side_seat: Option<String>,
}

/// The `ActivatedBehavior` fields whose part in running the ability is translated.
const COMMAND_KEYS: [&str; 78] = [
    "minTargetIntrigue",
    "maxTargetHighestAbility",
    "requireOtherControllerRaceRestrictedGroup",
    "payTargetPrintedCost",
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
    "opsTargetSelf",
    "allowSelfFactionTarget",
    "requireForeignConflictTargetingActor",
    "peaceTension",
    "targetNonIrrevocableEnhancement",
    "targetOtherPlayerConflict",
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
    "oncePerTurnGroup",
    "loseInfluenceCost",
    "fleetTargetAnyFaction",
    "excludeSelf",
    "targetPrintedRace",
    "requireTargetTrait",
    "discardSelf",
    "requireCrusadePile",
    "targetEnhancedFactionFleet",
    "targetFleetRaces",
    "targetParticipantUsing",
    "forbidOwnTarget",
    "requireTargetMark",
    "sustainedBoost",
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
    "raiseTensionRace",
    "blankParticipantWeapons",
    "chosenConflictStrength",
    "conflictType",
    "conflictTypes",
    "requireConflictBabylonLoss",
    "requireConflictIsBabylon4",
    "targetAttachedHost",
];

/// The effect ops `apply_ops` runs for an ability.
const COMMAND_OPS: [&str; 67] = [
    "takeControl",
    "clearSevereDamage",
    "sponsorTargetFromDiscardToSupport",
    "returnTopFleetToHand",
    "clearSuppressionUntilEot",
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
    "damagePerTargetDoomAndLostAftermath",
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
    "continuityCard",
    "responseCard",
    "retrieveTopNamedDiscard",
    "bankSponsorshipDiscount",
    "drawCards",
    "drawThenBottomHand",
    "dealDamage",
    "gainInfluence",
    "grantCombatRestriction",
    "participationPolicy",
    "repairPerBaseMilitary",
    "cancelConflict",
    "cancelWarOrCardConflict",
    "discardEnhancementReversibly",
    "gainBabylonInfluence",
    "grantAbilityConversion",
    "grantParticipantHalfDamage",
    "removeDamage",
    "removeNormalDamage",
    "reverseLastTensionChange",
    "reverseLastUnrestChange",
    "continuousAbility",
    "drawCrusadeCards",
    "reduceInfluencePerAttachedHostDestiny",
];

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition {
        Err(EngineError::Unsupported(path))
    } else {
        Ok(())
    }
}

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn flag(value: Option<bool>) -> bool {
    value.unwrap_or(false)
}

/// Refuse an ability that carries an effect op outside [`COMMAND_OPS`].
pub(super) fn command_ops(ability: &ActivatedBehavior) -> EngineResult<()> {
    let value = serde_json::to_value(&ability.ops).map_err(|error| {
        EngineError::Unrepresentable(format!("an ability's effect ops: {error}"))
    })?;
    for op in value.as_array().into_iter().flatten() {
        let name = op.get("op").and_then(Value::as_str).unwrap_or("");
        let fleet_effect_rotate = name == "rotateTargetIfReady"
            && (super::activation_options::movekk_activation(ability)
                || super::activation_options::hyach_matriarch_activation(ability)
                || super::activation_options::drakh_raiders_attack(ability));
        let wisdom = name == "addWisdomTokens" && super::activation_options::gerontocracy_collection(ability);
        let ranger_reveal = name == "revealSponsorTopCharacter"
            && super::activation_options::ranger_reveal_activation(ability);
        let centauri_inspection = name == "inspectRandomHandAndTop"
            && super::activation_options::centauri_hand_top_activation(ability);
        let psi_bottom = name == "inspectDeckAndBottom"
            && ability.target == ActivatedBehaviorTarget::NoneValue
            && op.get("who").and_then(Value::as_str) == Some("actor")
            && op.get("amount").and_then(Value::as_f64) == Some(2.0);
        guard_named(
((!COMMAND_OPS.contains(&name) && !fleet_effect_rotate && !wisdom && !psi_bottom && !ranger_reveal && !centauri_inspection
                && !super::activation_options::lennan_repair(ability)
                && !super::activation_options::looking_ahead_inspection(ability)
                && !super::activation_options::galen_storage_activation(ability)
                && !super::activation_options::quest_activation_op(ability, op)
                && !(name == "conditionAction" && super::activation_options::condition_activation(ability))
                && !(name == "temporaryMark"
                    && (super::activation_options::thug_mark_activation(ability)
                        || super::activation_options::silent_majority_activation(ability)))
                && !(name == "medicalService" && super::activation_options::medical_activation(ability))
                && !(name == "filteredDeckSearch" && super::activation_options::shadow_medallion_search(ability))
                && !(name == "mercenaryBidBonus" && super::activation_options::lise_mercenary_bid(ability))
                && !(name == "grantActionAttackResistance" && super::activation_options::black_omega_resistance(ability))
                && !(name == "snapshotAbilityPenalty" && super::activation_options::shelah_ability_penalty(ability))
                && !(name == "grantChaos" && super::activation_options::naparishu_self_chaos(ability))
                && !(name == "turnRule" && (super::activation_options::deep_agent_draw_ban(ability)
                    || super::activation_options::jeffrey_tension_rule(ability)))
                && !(name == "oppositionPerInitiatorMarks" && super::activation_options::nejokk_opposition(ability))
                && !(name == "filteredDeckSearch" && super::activation_options::servants_mark_search(ability))
                && !(name == "continuityCard" && super::activation_options::master_lost_rotation(ability))
                && !(name == "ongoingCard" && super::activation_options::ported_ongoing(op))
                && !(name == "ongoingCard" && super::activation_options::mothership_admission(ability))
                && !(name == "boostRaceCharacters" && super::activation_options::heralds_boost(ability))
                && !(matches!(name, "grantTrait" | "addMark") && super::activation_options::ranger_training(ability))
                && !(name == "restoreAppliedInfluence" && super::activation_options::yellow_journalism_restore(ability))
                && !(matches!(name, "adjustTensionFromTargetRace" | "adjustUnrest")
                    && super::activation_options::nightwatch_tension(ability))
                && !(name == "adjustTensionFromTargetRace" && super::ability_payment::ability_payment(ability).is_some())
                && !(name == "isaAdmissionVote" && flag(ability.isa_admission))
                && !(matches!(name, "adjustTension" | "adjustTensionBetweenFactions")
                    && super::activation_options::signed_tension(ability))
                && !(name == "promoteTargetToInnerCircle" && super::activation_options::species_promotion(ability))
                && !(name == "suppressTextUntilEot" && super::activation_options::government_opposition(ability))
                && !(name == "damageAttackingParticipantCharactersBeforeExchange" && super::activation_options::biased_reporting(ability))
                && !(name == "ignoreNormalDamageUntilEot" && super::activation_options::katz_protection(ability))
                && !(name == "discardTarget" && super::activation_options::dodger_lost_aftermath(ability))
                && !(name == "grantAlternateOpposition" && super::activation_options::gobel_opposition(ability))
                && !(name == "suppressOppositionAtResolution" && super::activation_options::milashi_suppression(ability))
                && !(name == "addConflictSupport" && super::activation_options::aide_support(ability))
                && !(name == "loseInfluence" && super::activation_options::kullenbrak_event_gain(ability))
                && !(name == "skipNextReady" && ability.supplied_participation == Some(true))
                && !matches!(name, "joinUsConflict" | "ignoreFateAwaits")
                && !(name == "readyAction" && (super::activation_options::sector_90_ready(ability).is_some()
                    || super::activation_options::repeating_lasers_ready(ability).is_some()
                    || super::activation_options::katai_ready(ability).is_some()
                    || super::activation_options::shal_mayan_ready(ability).is_some()))
                && !super::activation_options::abbut_inspection(ability))
                || (name == "dealDamage" && op.get("attack").and_then(Value::as_bool) == Some(true))).then_some(name),
"activate: an untranslated effect op",
        )?;
    }
    Ok(())
}

/// ts: a payWithPolicy plan: payer, amount, settled debt, and the reimbursing source and generation.
type PlannedPayment = (String, i64, Option<String>, Option<(String, i64)>);

impl Engine {
    // ts: Engine.canCycleHand
    pub(crate) fn can_cycle_hand(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        Ok(source.controller_seat == actor
            && source.zone == ZoneName::Agenda
            && !source.face_down
            && !source.rotated
            && !source.neutralized
            && !self.host_text_blanked(source)?
            && self.behavior(source)?.is_some_and(|behavior| {
                behavior
                    .agenda
                    .as_ref()
                    .is_some_and(|agenda| agenda.cycle_hand_card == Some(true))
            })
            && !self.hand(actor)?.is_empty())
    }

    // ts: Engine.beginCycleHand
    fn begin_cycle_hand(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        if !self.can_cycle_hand(actor, source)? {
            return rejected("That agenda cannot cycle a card.");
        }
        let generation = source.entry_generation;
        let mut entries = Vec::new();
        let mut options = Vec::new();
        for card in self.hand(actor)? {
            entries.push(json!({
                "id": card.id,
                "generation": card.entry_generation,
                "key": card.secret_key,
            }));
            options.push(json!({ "id": card.id, "label": self.def(card)?.name }));
        }
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "chooser",
            "prompt": "Choose a card to put on the bottom of your deck.",
            "publicPrompt": format!("{} is choosing a hand card.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("agenda-cycle-hand"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("sourceGeneration".to_owned(), json!(generation));
        resume.insert("entries".to_owned(), Value::Array(entries));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishCycleHand
    pub(crate) fn finish_cycle_hand(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str);
        let source = self.state.instances.get(text("sourceId").unwrap_or(""));
        let card = self.state.instances.get(option);
        let changed = "That hand card or agenda changed.";
        let (Some(source), Some(card)) = (source, card) else {
            return rejected(changed);
        };
        let listed = pending
            .resume
            .get("entries")
            .and_then(Value::as_array)
            .is_some_and(|entries| {
                entries.iter().any(|entry| {
                    entry.get("id").and_then(Value::as_str) == Some(option)
                        && entry.get("generation").and_then(Value::as_i64)
                            == Some(card.entry_generation)
                        && entry.get("key").and_then(Value::as_str)
                            == Some(card.secret_key.as_str())
                })
            });
        if pending.resume.get("sourceGeneration").and_then(Value::as_i64)
            != Some(source.entry_generation)
            || !self.can_cycle_hand(actor, source)?
            || self.zone_seat(card) != actor
            || card.zone != ZoneName::Hand
            || !listed
        {
            return rejected(changed);
        }
        let source_id = source.id.clone();
        self.mark_rotated(&source_id)?;
        self.move_zone(option, ZoneName::Deck)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let card = self.instance_mut(option)?;
        card.entry_generation += 1;
        card.face_down = true;
        card.secret_key = format!("deck-{serial}");
        let mut order: Vec<String> = self.state.deck_order.get(actor).map_or_else(Vec::new, |stored| {
            stored.iter().filter(|id| *id != option).cloned().collect()
        });
        order.push(option.to_owned());
        self.set_deck_order(actor, order)?;
        let deck = self.deck(actor);
        self.draw_one(
            actor,
            &deck,
            DrawKind {
                kind: DrawRecordKind::CardEffect,
                influence_paid: None,
            },
        )?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.beginActivate
    pub(crate) fn begin_activate(&mut self, actor: &str, instance_id: &str) -> EngineResult<()> {
        if let Some(card) = self.state.instances.get(instance_id)
            && self.def(card)?.primary_type == CardType::Character
            && self
                .context
                .native_character_actor
                .as_ref()
                .is_none_or(|native| {
                    native.id != card.id
                        || native.generation != card.entry_generation
                        || native.kind != NativeCharacterActionKind::Effect
                })
        {
            let performer = NativeOffer {
                actor: actor.to_owned(),
                id: card.id.clone(),
                generation: card.entry_generation,
                kind: NativeCharacterActionKind::Effect,
                conflict_id: None,
                payment_key: None,
            };
            return self.with_native_character_actor(performer, None, |engine| {
                engine.begin_activate(actor, instance_id)
            });
        }
        let Some(card) = self.state.instances.get(instance_id) else {
            return rejected("That ability is not available while its text is blanked.");
        };
        if self.host_text_blanked(card)? {
            return rejected("That ability is not available while its text is blanked.");
        }
        let behavior = self.behavior(card)?;
        let Some(behavior) = behavior.as_deref() else {
            return rejected("That ability is not available.");
        };
        if behavior.location.as_ref().is_some_and(|l| l.purge_mark_return_named.is_some()) {
            return self.begin_shadow_ship_return(actor, instance_id);
        }
        if behavior
            .agenda
            .as_ref()
            .is_some_and(|a| flag(a.cycle_hand_card))
        {
            return self.begin_cycle_hand(actor, instance_id);
        }
        let choices = super::action_options::activation_choices(behavior);
        let mut allowed = false;
        for choice in &choices {
            if self.activation_actor_allowed(actor, card, choice)? {
                allowed = true;
                break;
            }
        }
        if !allowed {
            return rejected("That ability is not available.");
        }
        let check = super::action_options::activated_of(behavior);
        let character_choices = super::action_options::character_activated_choices(behavior);
        if (self.character_action_rotated(card)?
            && !(check.is_some_and(|c| flag(c.allow_rotated))
                || character_choices.iter().any(|c| flag(c.allow_rotated))))
            || (card.neutralized
                && !(check.is_some_and(|c| flag(c.allow_neutralized))
                    || self.leaders_world_theo_allowed(card)?))
        {
            return rejected("That card cannot use its ability.");
        }
        let validates = behavior
            .fleet
            .as_ref()
            .is_some_and(|f| f.activated.is_some())
            || check.is_some_and(|c| {
                flag(c.validate_targets) || flag(c.require_recent_unrest_increase)
            })
            || character_choices.iter().any(|c| flag(c.validate_targets));
        if validates
            && ((card.neutralized_at_turn == Some(self.state.turn)
                && !check.is_some_and(|c| flag(c.allow_neutralized)))
                || self.host_text_blanked(card)?
                || !self.activation_zone(card, behavior))
        {
            return rejected("That fleet cannot use its ability.");
        }
        if behavior.character.as_ref().is_some_and(|c| flag(c.initiate_hand_conflict_extra)) {
            return self.begin_extra_hand_conflict(actor, instance_id);
        }
        if behavior.character.as_ref().is_some_and(|c| flag(c.initiate_conflict_extra)) {
            return self.begin_initiate_conflict_extra(actor, instance_id);
        }
        if check.is_some_and(|initial| initial.policy_action.is_some()) && self.action_banned(card, "activate:default")? {
            return rejected("That canceled ability cannot be repeated this turn.");
        }
        if let Some(initial) = check {
            let supported = super::activation_options::supported(initial)?;
            if initial
                .discard_matching_aftermaths
                .is_some_and(|count| js::truthy_number(count.0))
            {
                if !self.activation_target_legal(actor, card, supported, None, None)? {
                    return rejected("Not enough aftermath copies in play.");
                }
                return self.prompt_aftermath_copies(actor, instance_id, initial);
            }
            if initial.rotate && !self.can_rotate_for_activation(card, actor)? {
                return rejected("Unrest prevents rotating that location.");
            }
            if initial.target == ActivatedBehaviorTarget::NoneValue
                && !self.activation_target_legal(actor, card, supported, None, None)?
            {
                return rejected("That ability is not legal.");
            }
        }
        let mut open: Vec<ActivatedBehavior> = Vec::new();
        for choice in &character_choices {
            if !self.activation_actor_allowed(actor, card, choice)? {
                continue;
            }
            if (choice.healing.is_some()
                || flag(choice.any_player)
                || flag(choice.validate_targets))
                && !self.shared_activation_available(actor, card, choice)?
            {
                continue;
            }
            open.push((*choice).clone());
        }
        if open.len() > 1 {
            return self.prompt_activation_choice(actor, instance_id, &open);
        }
        let activated = match open.into_iter().next() {
            Some(choice) => choice,
            None => match check {
                Some(check) => check.clone(),
                None => return rejected("That ability is not available."),
            },
        };
        self.begin_activate_with_choice(actor, instance_id, activated)
    }

    /// The prompt for the aftermath copies an ability discards.
    fn prompt_aftermath_copies(
        &mut self,
        actor: &str,
        instance_id: &str,
        initial: &ActivatedBehavior,
    ) -> EngineResult<()> {
        let source = self
            .state
            .instances
            .get(instance_id)
            .ok_or(EngineError::Invariant("an activation: the source"))?;
        let identity = self.def(source)?.identity_key.clone();
        let generation = source.entry_generation;
        // ts: Engine.aftermathCopyCandidates
        let mut options = Vec::new();
        let mut generations = Map::new();
        for copy in controlled(&self.state.instances, actor) {
            let definition = self.def(copy)?;
            if !self.in_play(copy)
                || definition.primary_type != CardType::Aftermath
                || definition.identity_key != identity
            {
                continue;
            }
            let on = match copy.attached_to.as_deref().filter(|id| !id.is_empty()) {
                Some(host) => {
                    let host = self
                        .state
                        .instances
                        .get(host)
                        .ok_or(EngineError::Invariant("an aftermath: its host"))?;
                    self.def(host)?.name.clone()
                }
                None => self.name(actor),
            };
            options.push(json!({ "id": copy.id, "label": format!("{} on {on}", definition.name) }));
            generations.insert(copy.id.clone(), json!(copy.entry_generation));
        }
        let count = initial
            .discard_matching_aftermaths
            .ok_or(EngineError::Invariant("an aftermath discard: a count"))?;
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": format!("Choose {} aftermaths to discard.", js::number_to_string(count.0)),
            "publicPrompt": format!("{} is choosing aftermaths.", self.name(actor)),
            "options": options,
            "min": count,
            "max": count,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("aftermath-copies"));
        resume.insert("instanceId".to_owned(), json!(instance_id));
        resume.insert("generation".to_owned(), json!(generation));
        resume.insert("generations".to_owned(), Value::Object(generations));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// The prompt for one of several abilities. Their previews are refused by card.
    fn prompt_activation_choice(
        &mut self,
        actor: &str,
        instance_id: &str,
        open: &[ActivatedBehavior],
    ) -> EngineResult<()> {
        let card = self
            .state
            .instances
            .get(instance_id)
            .ok_or(EngineError::Invariant("an activation: the source"))?;
        let behavior = self.behavior(card)?;
        let behavior = behavior.as_deref().ok_or(EngineError::Invariant(
            "an activation: the source's behavior",
        ))?;
        self.activation_preview_guards(behavior)?;
        let grouped = behavior
            .group
            .as_ref()
            .is_some_and(|g| g.activated_choices.is_some());
        // `currentAbilityCost`, `opsTargetSelf` and `targetRaceDiscount` are not supported
        // fields, so `supported` refuses a choice that carries one.
        let mut checked = Vec::new();
        for choice in open {
            checked.push(super::activation_options::supported(choice)?);
        }
        if grouped || open.iter().any(super::activation_options::abbut_conversion) {
            let mut any = false;
            for choice in open {
                if self.activation_has_target(actor, card, choice)? {
                    any = true;
                    break;
                }
            }
            if !any {
                return rejected("No legal group ability is available.");
            }
        }
        let rotated = self.character_action_rotated(card)?;
        let seat = faction(&self.state, actor)?;
        let spendable = self.payment_spendable(seat)?;
        let crusade = self.has_crusade_host(actor);
        let no_conflicts = !self.active_turn_rules(TurnRuleKind::NoConflicts).is_empty();
        let mut options = Vec::new();
        for (index, (choice, supported)) in open.iter().zip(checked).enumerate() {
            if (rotated && !flag(choice.allow_rotated))
                || spendable < self.activation_cost(actor, card, supported)?
                || (flag(choice.require_crusade_pile) && !crusade)
                || ((grouped || super::activation_options::abbut_conversion(choice))
                    && !self.activation_has_target(actor, card, choice)?)
                || (no_conflicts && super::activation_options::has_op(choice, "generateConflict")?)
            {
                continue;
            }
            let id = choice
                .choice_id
                .clone()
                .unwrap_or_else(|| format!("choice:{index}"));
            let label = choice
                .label
                .clone()
                .unwrap_or_else(|| format!("Ability {}", index + 1));
            let mut option = json!({ "id": id, "label": label });
            if let Some(quotes) = self.fixed_support_previews(actor, card, choice.choice_id.as_deref(), None)?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("fixedSupport".to_owned(), json!(quotes));
            }
            if let Some(recovery) = self.stephen_recovery_choices(actor, card, Some(choice), None)?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("recoveryChoices".to_owned(), recovery);
            }
            if let Some(recovery) = self.med_lab_recovery_choices(actor, card, Some(choice), None)?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("recoveryChoices".to_owned(), recovery);
            }
            if let Some(recovery) = self.chambers_recovery_choices(actor, card, Some(choice), None)?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("recoveryChoices".to_owned(), recovery);
            }
            options.push(option);
        }
        let generation = card.entry_generation;
        let partial = json!({
            "chooserSeat": actor,
            "kind": "activate-choice",
            "optional": false,
            "visibility": "public",
            "prompt": format!("Choose an ability on {}.", self.def(card)?.name),
            "publicPrompt": format!("{} is choosing an ability.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("activate-choice"));
        resume.insert("instanceId".to_owned(), json!(instance_id));
        resume.insert("sourceGeneration".to_owned(), json!(generation));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// The zones an ability with target validation may be used from.
    fn activation_zone(&self, card: &CardInstance, behavior: &Behavior) -> bool {
        matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
            || (card.zone == ZoneName::Agenda
                && !card.face_down
                && behavior.agenda.as_ref().is_some_and(|agenda| {
                    agenda.activated.is_some()
                        || agenda
                            .activated_choices
                            .as_ref()
                            .is_some_and(|choices| !choices.is_empty())
                }))
    }

    /// The proof that running this ability is translated: only [`COMMAND_KEYS`] and
    /// [`COMMAND_OPS`], which the legality check accepts too.
    fn command_ability<'b>(
        &self,
        ability: &'b ActivatedBehavior,
    ) -> EngineResult<Supported<'b>> {
        let value = serde_json::to_value(ability).map_err(|error| {
            EngineError::Unrepresentable(format!("an activated ability: {error}"))
        })?;
        let fields = value
            .as_object()
            .ok_or(EngineError::Invariant("an activated ability: an object"))?;
        guard_named(
fields
                .keys()
                .find(|&key| !(COMMAND_KEYS.contains(&key.as_str())
                    || (key == "conditionAction" && super::activation_options::quest_activation(ability))
                    || (matches!(key.as_str(), "conditionAction" | "requireSourceTrait" | "requireTargetControlled"
                        | "requireReadyTarget" | "rotateTargetCost")
                        && super::activation_options::condition_activation(ability))
                    || (matches!(key.as_str(), "requireTargetEventInfluenceGain" | "oncePerTargetPerTurn")
                        && super::activation_options::kullenbrak_event_gain(ability))
                    || (matches!(key.as_str(), "directHostParticipation" | "requireConvertedType")
                        && super::activation_options::direct_host_activation(ability))
                    || (key == "variableInfluence" && super::activation_options::hobbs_variable_healing(ability))
                    || (key == "variableInfluence" && super::activation_options::variable_ability_gain(ability).is_some())
                    || (matches!(key.as_str(), "healing" | "healingNoElderMarks" | "healingReadyTarget")
                        && super::activation_options::med_lab_healing(ability))
                    || (key == "requireOpposingOwnConflict" && super::activation_options::milashi_suppression(ability))
                    || (matches!(key.as_str(), "conflictTargetsNonCorpsTeep" | "oppositionOnly")
                        && super::activation_options::underground_leader_opposition(ability))
                    || (key == "conflictInitiatorMarks" && super::activation_options::nejokk_opposition(ability))
                    || (key == "purgeFactionMarkCost"
                        && (super::activation_options::servants_mark_search(ability)
                            || super::activation_options::master_lost_rotation(ability)))
                    || (key == "requireAmbassadorSupporting" && super::activation_options::immolan_ambassador_boost(ability))
                    || (key == "targetFleetOfActorRace" && super::activation_options::resupply_damage(ability))
                    || (key == "recoverNamedDiscard" && super::activation_options::resupply_recovery(ability))
                    || (key == "supportFromTargetTension" && super::activation_options::war_fever_support(ability))
                    || (key == "targetLostAftermathOnControlledCharacter" && super::activation_options::dodger_lost_aftermath(ability))
                    || (matches!(key.as_str(), "hostPsiSuppression" | "requireConvertedType")
                        && super::activation_options::psi_suppressors(ability))
                    || (key == "requireTargetControlled" && super::activation_options::mothership_admission(ability))
                    || (matches!(key.as_str(), "requireFactionEnhancement" | "requireConvertedType" | "requireTargetControlled" | "restoreCharacter")
                        && super::activation_options::watch_your_back(ability))
                    || (key == "specialistAction" && super::activation_options::justin_mark_doubling(ability))
                    || (key == "specialistAction" && super::activation_options::darkness_shadow_transfer(ability))
                    || (key == "hiddenCardAction" && super::activation_options::refa_return_contingency(ability))
                    || (key == "contingencyInspectionTeeps" && super::activation_options::psi_spies_inspection(ability))
                    || (key == "hiddenCardAction" && super::activation_options::trakis_guess_contingency(ability))
                    || (matches!(key.as_str(), "sponsorShadowWarCard" | "requireConvertedType" | "requireFactionEnhancement")
                        && super::activation_options::killing_us_sponsorship(ability))
                    || (key == "factionAttackWardRace" && super::activation_options::faction_attack_ward(ability))
                    || (key == "deckService" && super::activation_options::tech_mage_recovery(ability))
                    || (key == "deckService" && super::activation_options::reprogram_activation(ability))
                    || (matches!(key.as_str(), "policyAction" | "rotateTargetCost")
                        && super::activation_options::ranger_strike(ability))
                    || (key == "policyAction"
                        && (super::activation_options::destiny_policy(ability)
                            || super::activation_options::racial_cooperation_policy(ability)))
                    || (key == "specialistAction" && super::activation_options::suarez_group_blank(ability))
                    || (matches!(key.as_str(), "signedDelta" | "pickTensionDestinationFaction" | "allowSelfFactionTarget")
                        && super::activation_options::signed_tension(ability))
                    || (key == "specialistAction" && super::activation_options::dagool_transfer(ability))
                    || (key == "specialistAction" && (super::activation_options::galens_staff(ability)
                        || super::activation_options::take_over_promotion(ability)))
                    || (matches!(key.as_str(), "specialistAction" | "fleetTargetAnyFaction")
                        && super::activation_options::alwyn_fleet_damage(ability))
                    || (matches!(key.as_str(), "policyAction" | "rotateTargetCost") && super::activation_options::ranger_training(ability))
                    || (key == "powerBroker" && super::activation_options::power_brokers(ability))
                    || (key == "rotateNamedCost" && super::activation_options::heralds_boost(ability))
                    || (matches!(key.as_str(), "requireReadyTarget" | "rotateTargetCost")
                        && super::activation_options::yellow_journalism_restore(ability))
                    || (matches!(key.as_str(), "pickOwnTensionRace" | "signedDelta")
                        && super::activation_options::nightwatch_tension(ability))
                    || (matches!(key.as_str(), "pickOwnTensionRace" | "rotateAbilityCost")
                        && super::ability_payment::ability_payment(ability).is_some())
                    || key == "isaAdmission"
                    || (matches!(key.as_str(), "targetChosenEffectRace" | "payTargetPrintedCost" | "payTargetPrintedCostWithoutDiscount")
                        && super::activation_options::government_opposition(ability))
                    || (matches!(key.as_str(), "requireFactionInfluenceReward" | "fixedRewardSupport")
                        && super::activation_options::rising_power_support(ability))
                    || (matches!(key.as_str(), "requireFactionEnhancement" | "requireConvertedType")
                        && super::activation_options::hunter_prey_strength(ability))
                    || (key == "requireFactionEnhancement" && super::activation_options::biased_reporting(ability))
                    || (matches!(key.as_str(), "requireFactionEnhancement" | "requireConvertedType")
                        && super::activation_options::probes_counter_strength(ability))
                    || (key == "requireUndamagedTarget" && super::activation_options::katz_protection(ability))
                    || (key == "conflictMustTargetController" && super::activation_options::gobel_opposition(ability))
                    || (key == "paidConflictStrength"
                        && (super::activation_options::crystal_cities_paid_strength(ability)
                            || super::activation_options::trent_paid_strength(ability)))
                    || (key == "oppositionPerInitiatorUnrest" && super::activation_options::saboteurs_unrest_opposition(ability))
                    || (matches!(key.as_str(), "requireSourceTrait" | "targetForeignFactionRace")
                        && super::activation_options::deep_agent_draw_ban(ability))
                    || (key == "targetSharesHostConflict"
                        && super::activation_options::first_squadron_activation(ability))
                    || (key == "targetParticipatingConflictType"
                        && super::activation_options::lurkers_activation(ability))
                    || (key == "hiddenCardAction" && super::activation_options::lethke_retains_top(ability))
                    || (matches!(key.as_str(), "beneficiaryOnly" | "conflictTargetsLocation" | "paidConflictStrength")
                        && super::activation_options::assault_troops_paid_strength(ability))
                    || (key == "beneficiaryOnly" && super::activation_options::shadow_medallion_search(ability))
                    || (matches!(key.as_str(), "beneficiaryOnly" | "attachedHostBeneficiary" | "corpsFatherSearch")
                        && super::activation_options::corps_father_search(ability))
                    || (key == "deckService" && super::activation_options::promotion_buyout(ability))
                    || (key == "deckService" && (super::activation_options::species_promotion(ability)
                        || super::activation_options::species_draw(ability)))
                    || (key == "requireCanParticipate" && super::activation_options::aide_support(ability))
                    || (matches!(key.as_str(), "specialistAction" | "requireSourceTrait" | "rotateNamedCost" | "targetPrintedRace")
                        && super::activation_options::jacob_version_search(ability))
                    || (matches!(key.as_str(), "deckService" | "conflictMustTargetController" | "oppositionOnly")
                        && super::activation_options::unity_opposition(ability))
                    || (matches!(key.as_str(), "medicalService" | "otherPlayerInfluenceCost")
                        && super::activation_options::medical_activation(ability))
                    || (matches!(key.as_str(), "healing" | "targetActorAmbassadorInjured")
                        && super::activation_options::stephen_healing(ability))
                    || (matches!(key.as_str(), "requireTargetControlled" | "requireTargetMultiple" | "rotateNamedCost")
                        && super::activation_options::silent_majority_activation(ability))
                      || (matches!(key.as_str(), "requireConflictTrait" | "babylonSupport")
                          && super::activation_options::lochley_support(ability))
                    || (matches!(key.as_str(), "requireTargetSpecies" | "counterPayment")
                        && super::activation_options::gerontocracy_spending(ability))
                    || (key == "currentAbilityTarget"
                        && (super::activation_options::movekk_activation(ability)
                            || super::activation_options::hyach_matriarch_activation(ability)))
                    || (key == "counterPayment" && super::activation_options::nobody_psi_win_cost(ability))
                    || (key == "requireDamagedNotNeutralizedThisTurn"
                        && super::activation_options::lyndisty_recent_damage(ability))
                    || (key == "requireReadyLowerMilitaryTarget" && super::activation_options::drakh_raiders_attack(ability))
                    || (key == "targetLocationOfHostConflict"
                        && super::activation_options::second_squadron_activation(ability))
                    || (matches!(key.as_str(), "requireSourceTrait" | "targetRaceDiscount")
                        && super::activation_options::sniper_activation(ability))
                    || (matches!(key.as_str(), "requireSourceTrait" | "targetLoyalToActor")
                        && super::activation_options::thug_mark_activation(ability))
                    || (key == "brakiriStrength" && ability.brakiri_strength == Some(true)
                        && ability.target == ActivatedBehaviorTarget::NoneValue && ability.ops.is_empty())
                    || (key == "readyAction" && (super::activation_options::sector_90_ready(ability).is_some()
                        || super::activation_options::katai_ready(ability).is_some()
                          || super::activation_options::shal_mayan_ready(ability).is_some()))
                    || (matches!(key.as_str(), "readyAction" | "requireHostAttackThisTurn")
                        && super::activation_options::repeating_lasers_ready(ability).is_some())
                    || (key == "targetParticipantInInfluenceTransfer"
                        && ability.target_participant_in_influence_transfer == Some(true)
                        && ability.target == ActivatedBehaviorTarget::ControlledCharacter)
                    || (matches!(key.as_str(), "healing" | "chooseNormalHealing")
                        && super::activation_options::matheson_healing(ability))
                    || (key == "healing" && super::activation_options::doctor_standard_healing(ability))
                    || (key == "healing" && super::activation_options::chambers_healing(ability))
                    || (key == "requireLeadingFleet" && super::activation_options::lennan_repair(ability))
                    || (key == "requireFactionEnhancement"
                        && super::activation_options::looking_ahead_inspection(ability))
                    || key == "suppliedParticipation"
                    || key == "joinUsConflict"
                    || (key == "multiConflictParticipation" && super::activation_options::cynthia_participation(ability))
                    || (key == "negateFreeTradeChaos" && super::activation_options::free_trade_negation(ability))
                    || (key == "withdrawHostConflictType" && super::activation_options::deception_withdrawal(ability))
                    || (matches!(key.as_str(), "targetSupportingWarLocation" | "halfElderFleetBoost")
                        && super::activation_options::shadow_aid_boost(ability))
                    || (matches!(key.as_str(), "militaryBelowShadowInfluence" | "requireDefinedPrintedCost"
                        | "payTargetPrintedCost" | "payTargetPrintedCostWithoutDiscount")
                        && super::activation_options::forced_evolution_neutralize(ability))
                    || matches!(key.as_str(), "requireActorDrakh" | "requireActorUnrestAbove")
                        && super::drakh_activations::shivkala_unrest(ability)
                    || matches!(key.as_str(), "currentAbilityCost" | "opsTargetSelf")
                        && super::activation_options::abbut_conversion(ability)
                    || key == "allowSelfFactionTarget" && (super::activation_options::abbut_inspection(ability)
                            || super::activation_options::zathras_effect(ability, None)
                            || super::activation_options::centauri_hand_top_activation(ability)))).map(String::as_str),
"activate: an untranslated ability field",
        )?;
        command_ops(ability)?;
        super::activation_options::supported(ability)
    }

    // ts: Engine.shadowShipReturnPairs
    /// Each mark holder that can pay with each named ship in the actor's discard pile, as
    /// `holder|ship`.
    pub(super) fn shadow_ship_return_pairs(&self, actor: &str, source: &CardInstance) -> EngineResult<Vec<(String, String, String)>> {
        let behavior = self.behavior(source)?;
        let Some(spec) = behavior.as_ref().and_then(|b| b.location.as_ref()).and_then(|l| l.purge_mark_return_named.as_ref()) else {
            return Ok(Vec::new());
        };
        let holders = self.mark_cost_sources(actor, spec.mark)?;
        let mut ships = Vec::new();
        for card in self.state.instances.values() {
            if card.owner_seat == actor && card.zone == ZoneName::Discard && self.def(card)?.name == spec.name {
                ships.push(card.id.clone());
            }
        }
        let mut pairs = Vec::new();
        for holder in &holders {
            for ship in &ships {
                pairs.push((format!("{holder}|{ship}"), holder.clone(), ship.clone()));
            }
        }
        Ok(pairs)
    }

    // ts: Engine.beginShadowShipReturn
    fn begin_shadow_ship_return(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let pairs = self.shadow_ship_return_pairs(actor, source)?;
        if !self.in_play(source) || source.face_down || source.neutralized || self.host_text_blanked(source)? || pairs.is_empty() {
            return rejected("That Shadow Ship return is not legal.");
        }
        let generation = source.entry_generation;
        let mut entries = Map::new();
        let mut options = Vec::new();
        for (id, holder, ship) in &pairs {
            entries.insert(id.clone(), json!({
                "holder": self.instance(holder)?.entry_generation, "ship": self.instance(ship)?.entry_generation,
            }));
            options.push(json!({"id": id, "label": format!("Purge a Shadow Mark from {} and return a Shadow Ship", self.def(self.instance(holder)?)?.name)}));
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("shadow-ship-return"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("generation".to_owned(), json!(generation));
        resume.insert("entries".to_owned(), Value::Object(entries));
        if let [(id, _, _)] = pairs.as_slice() {
            let record: crate::model::JsRecord<Value> = super::helpers::literal(Value::Object(resume))?;
            return self.finish_shadow_ship_return(actor, id, &record);
        }
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose a Shadow Mark to purge and a Shadow Ship to return.",
            "publicPrompt": format!("{} is returning a Shadow Ship.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishShadowShipReturn
    pub(crate) fn finish_shadow_ship_return(
        &mut self, actor: &str, option: &str, resume: &crate::model::JsRecord<Value>,
    ) -> EngineResult<()> {
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let entry = resume.get("entries").and_then(|entries| entries.get(option));
        let generation_of = |key: &str| entry.and_then(|entry| entry.get(key)).and_then(Value::as_i64);
        let mut pair = None;
        let mut current = false;
        if let Some(source) = self.state.instances.get(&source_id) {
            pair = self.shadow_ship_return_pairs(actor, source)?.into_iter().find(|(id, _, _)| id == option);
            current = resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                && self.in_play(source) && !source.face_down && !source.neutralized && !self.host_text_blanked(source)?;
        }
        let pair = pair.filter(|(_, holder, ship)| {
            current
                && self.state.instances.get(holder).map(|card| card.entry_generation) == generation_of("holder")
                && self.state.instances.get(ship).map(|card| card.entry_generation) == generation_of("ship")
        });
        let Some((_, holder, ship)) = pair else {
            return rejected("That Shadow Ship return changed.");
        };
        let mark = self.behavior(self.instance(&source_id)?)?
            .and_then(|b| b.location.as_ref().and_then(|l| l.purge_mark_return_named.as_ref()).map(|spec| spec.mark))
            .ok_or(EngineError::Invariant("finishShadowShipReturn: the spec"))?;
        let holders = self.mark_cost_sources(actor, mark)?;
        self.pay_purge_cost(actor, &source_id, mark, &holders, Some(&holder))?;
        self.move_zone(&ship, ZoneName::Hand)?;
        let secret = format!("recovered-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let card = self.instance_mut(&ship)?;
        card.face_down = true;
        card.secret_key = secret;
        self.log("public", &format!("{} purges a Shadow Mark and returns a Shadow Ship to hand.", self.name(actor)), None)?;
        self.note_chance(actor, true)?;
        self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)
    }

    // ts: Engine.applySpecialistAction, dagool
    fn begin_dagool_transfer(&mut self, actor: &str, source_id: &str, target_id: &str) -> EngineResult<()> {
        let target = self.instance(target_id)?;
        let mut pairs = Vec::new();
        let destinations = self.dagool_destinations(actor, target)?;
        for old in self.dagool_origins(actor, target) {
            for next in &destinations {
                pairs.push((old.clone(), next.clone()));
            }
        }
        if pairs.is_empty() {
            return Ok(());
        }
        let options: Vec<Value> = pairs.iter().enumerate()
            .map(|(index, (old, next))| json!({"id": index.to_string(), "label": format!("{old} \u{2192} {next}")}))
            .collect();
        let source = self.instance(source_id)?;
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("dagool-transfer"));
        resume.insert("sourceId".to_owned(), json!(source.id));
        resume.insert("generation".to_owned(), json!(source.entry_generation));
        resume.insert("targetId".to_owned(), json!(target.id));
        resume.insert("targetGeneration".to_owned(), json!(target.entry_generation));
        if let Some(action) = &self.context.current_source_action_id {
            resume.insert("actionId".to_owned(), json!(action));
        }
        resume.insert("turn".to_owned(), json!(self.state.turn));
        resume.insert("pairs".to_owned(), json!(pairs.iter().map(|(old, next)| json!({"old": old, "next": next})).collect::<Vec<_>>()));
        let choice = self.choice(json!({
            "questionSourceId": source.id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "public", "prompt": "Choose the old and new Diplomacy conflicts.",
            "publicPrompt": format!("{} is moving a participant.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishPermissionAction, dagool-transfer
    pub(crate) fn finish_dagool_transfer(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (source_id, target_id) = (text("sourceId"), text("targetId"));
        let live = |id: &str, key: &str| self.state.instances.get(id).is_some_and(|card| {
            self.in_play(card) && Some(card.entry_generation) == resume.get(key).and_then(Value::as_i64)
        });
        if !live(&source_id, "generation")
            || !live(&target_id, "targetGeneration")
            || self.instance(&source_id)?.controller_seat != actor
            || resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || !super::helpers::action_active(&self.state, resume.get("actionId").and_then(Value::as_str))
        {
            return rejected("That character action changed.");
        }
        let pair = option.parse::<usize>().ok()
            .and_then(|index| resume.get("pairs").and_then(Value::as_array).and_then(|pairs| pairs.get(index)));
        let old = pair.and_then(|pair| pair.get("old")).and_then(Value::as_str).unwrap_or_default().to_owned();
        let next = pair.and_then(|pair| pair.get("next")).and_then(Value::as_str).unwrap_or_default().to_owned();
        let target = self.instance(&target_id)?;
        let (generation, target_key) = (target.entry_generation, target.id.clone());
        if !self.dagool_origins(actor, target).contains(&old) || !self.dagool_destinations(actor, target)?.contains(&next) {
            return rejected("That Diplomacy transfer changed.");
        }
        let saved: Vec<_> = self.conflict(&old)?.commitments.iter().filter(|entry| entry.instance_id == target_key).cloned().collect();
        let Some(mut entry) = saved.iter().find(|entry| entry.role != crate::model::CommitmentRole::Leader).or(saved.first()).cloned() else {
            return rejected("That Diplomacy transfer changed.");
        };
        let change = format!("dagool-transfer-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.conflict_mut(&old)?.commitments.retain(|entry| entry.instance_id != target_key);
        entry.role = crate::model::CommitmentRole::Support;
        entry.side_seat = actor.to_owned();
        entry.participation_change_id = Some(change.clone());
        let supported = entry.entry_generation.is_none_or(|entry| entry == generation);
        self.conflict_mut(&next)?.commitments.push(entry);
        self.note_participation_history(&target_key, generation, &next, supported)?;
        let withdrawn: Vec<Value> = saved.iter().map(|entry| json!({"conflictId": old, "entry": entry})).collect();
        self.record_benefit(json!({
            "kind": "participationWithdrawal", "seatId": actor, "amount": 1, "targetInstanceId": target_key,
            "targetEntryGeneration": generation, "effectTurn": self.state.turn, "addedParticipationId": change,
            "withdrawnCommitments": withdrawn,
        }))?;
        self.after_action(actor, true)
    }

    // ts: Engine.applyPolicyAction, ranger-strike
    fn apply_ranger_strike(&mut self, actor: &str, source_id: &str, military: f64) -> EngineResult<()> {
        let cap = if self.state.shadow_war || self.state.shadow_war_has_begun == Some(true) {
            f64::INFINITY
        } else {
            (19.0 - self.effective_babylon_influence()?.0).max(0.0)
        };
        let amount = (military / 5.0).floor().min(cap);
        let start = self.state.operations.len();
        let op = super::helpers::literal(json!({"op": "gainBabylonInfluence", "amount": crate::model::JsNumber(amount)}))?;
        self.apply_ops(actor, source_id, &[op], &[])?;
        if self.state.operations.len() == start {
            self.record_benefit_with(json!({
                "kind": "babylonInfluence", "seatId": actor, "sourceInstanceId": source_id,
                "amount": crate::model::JsNumber(amount),
            }), true)?;
        }
        let turn = self.state.turn;
        for operation in self.state.operations.iter_mut().skip(start) {
            if operation.kind == crate::model::OperationKind::BabylonInfluence {
                operation.temporary_elder = Some(true);
                operation.effect_turn = Some(turn);
            }
        }
        Ok(())
    }

    // ts: Engine.beginActivateWithChoice, Alwyn's ability choice
    fn prompt_alwyn_ability(&mut self, actor: &str, instance_id: &str) -> EngineResult<()> {
        let card = self.instance(instance_id)?;
        let definition = self.def(card)?;
        let mut options = Vec::new();
        for ability in crate::model::ABILITIES {
            let amount = self.reader().current_ability(card, &definition, ability)?;
            let name = super::sponsor_costs::js_name(&ability).unwrap_or_default();
            options.push(json!({"id": name, "label": format!("{name}: {} damage", js::number_to_string(amount))}));
        }
        let resume = super::helpers::literal(json!({
            "flow": "alwyn-ability", "sourceId": card.id, "generation": card.entry_generation,
        }))?;
        let choice = self.choice(json!({
            "questionSourceId": card.id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "public", "prompt": "Choose the ability Alwyn uses to deal damage.",
            "publicPrompt": format!("{} is choosing Alwyn's ability.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, alwyn-ability
    pub(crate) fn finish_alwyn_ability(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That ability selection changed.".to_owned());
        let id = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?.to_owned();
        let source = self.state.instances.get(&id).ok_or_else(changed)?;
        let ability: Option<AbilityName> = serde_json::from_value(json!(option)).ok();
        // ts: Engine.hiddenSourceReady
        let ready = pending.resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
            && source.controller_seat == actor
            && self.in_play(source)
            && !source.face_down
            && !source.rotated
            && ((!source.neutralized && source.neutralized_at_turn != Some(self.state.turn))
                || self.leaders_world_theo_allowed(source)?)
            && !self.host_text_blanked(source)?
            && !self.action_banned(source, "activate:default")?
            && self.can_rotate_card_for_cost(source)?;
        let Some(ability) = ability.filter(|_| ready) else {
            return Err(changed());
        };
        self.instance_mut(&id)?.alwyn_ability = Some(ability);
        // beginActivateWithChoice(actor, id, "default")
        let behavior = self.behavior(self.instance(&id)?)?;
        let activated = behavior.as_deref().and_then(|behavior| {
            super::action_options::activation_choices(behavior).into_iter()
                .find(|choice| choice.choice_id.as_deref() == Some("default"))
                .or_else(|| super::action_options::activated_of(behavior))
                .cloned()
        });
        let Some(activated) = activated else {
            return rejected("That ability is not available.");
        };
        self.begin_activate_with_choice(actor, &id, activated)
    }

    // ts: Engine.applySpecialistAction, alwyn
    fn apply_alwyn_damage(&mut self, actor: &str, instance_id: &str, target_id: Option<&str>) -> EngineResult<()> {
        let target_id = target_id.ok_or(EngineError::Invariant("Alwyn: a target fleet"))?.to_owned();
        let source = self.instance(instance_id)?;
        let Some(ability) = source.alwyn_ability else {
            return rejected("Choose Alwyn's damage ability.");
        };
        let outgoing = self.reader().current_ability(source, self.def(source)?.as_ref(), ability)?;
        let target = self.instance(&target_id)?;
        let incoming = self.reader().current_ability(target, self.def(target)?.as_ref(), AbilityName::Military)?;
        self.instance_mut(instance_id)?.alwyn_ability = None;
        let source_id = instance_id.to_owned();
        self.with_discard_batch(|engine| {
            let op = super::helpers::literal(json!({"op":"dealDamage","amount":crate::model::JsNumber(outgoing),"attack":false}))?;
            engine.apply_ops(actor, &source_id, &[op], std::slice::from_ref(&target_id))?;
            let op = super::helpers::literal(json!({"op":"dealDamage","amount":crate::model::JsNumber(incoming),"attack":false}))?;
            engine.apply_ops(actor, &source_id, &[op], std::slice::from_ref(&source_id))
        })
    }

    // ts: Engine.beginActivateWithChoice
    /// The dedicated ordered-discard path admits Blue Narn and Galen's Crystal Ball.
    pub(super) fn begin_activate_with_choice(
        &mut self,
        actor: &str,
        instance_id: &str,
        activated: ActivatedBehavior,
    ) -> EngineResult<()> {
        if activated.ordered_discard == Some(crate::model::ActivatedBehaviorOrderedDiscard::TopToDeck)
            && activated.end_ready_influence_cost.is_some_and(|cost| cost.0 == 7.0)
        {
            let card = self.instance(instance_id)?;
            if !self.can_rotate_for_activation(card, actor)? {
                return rejected("Unrest prevents rotating that location.");
            }
            return self.begin_blue_narn_discard(actor, instance_id);
        }
        if activated.ordered_discard == Some(crate::model::ActivatedBehaviorOrderedDiscard::BorrowCharacter) {
            return self.begin_borrow_discard(actor, instance_id);
        }
        if activated.ordered_discard == Some(crate::model::ActivatedBehaviorOrderedDiscard::PlayEvent) {
            return self.begin_play_event_discard(actor, instance_id);
        }
        if activated.ordered_discard == Some(crate::model::ActivatedBehaviorOrderedDiscard::BottomToDeck) {
            return self.begin_crystal_ball_discard(actor, instance_id);
        }
        let supported = self.command_ability(&activated)?;
        let Some(card) = self.state.instances.get(instance_id) else {
            return rejected("That ability is not available while its text is blanked.");
        };
        if self.host_text_blanked(card)? {
            return rejected("That ability is not available while its text is blanked.");
        }
        if super::activation_options::alwyn_fleet_damage(&activated) && card.alwyn_ability.is_none() {
            return self.prompt_alwyn_ability(actor, instance_id);
        }
        let card = self.instance(instance_id)?;
        if activated.rotate && !self.can_rotate_for_activation(card, actor)? {
            return rejected("Unrest prevents rotating that location.");
        }
        if !self.active_turn_rules(TurnRuleKind::NoConflicts).is_empty()
            && super::activation_options::has_op(&activated, "generateConflict")?
        {
            return rejected("No conflicts may be initiated this turn.");
        }
        if super::activation_options::lennan_repair(&activated) {
            if !self.behavior(card)?.is_some_and(|behavior| behavior.id == "character.lennan") {
                return Err(EngineError::Unsupported("activate-led-fleet: a different source"));
            }
            let fleets = self.lennan_repair_targets(actor, card)?;
            match fleets.as_slice() {
                [] => return rejected("No led fleet can be repaired."),
                [fleet] => return self.finish_activate(actor, instance_id, Some(fleet), &activated, None),
                _ => {}
            }
            let mut options = Vec::new();
            let mut generations = Map::new();
            for id in &fleets {
                let fleet = self.instance(id)?;
                let mut option = Map::new();
                option.insert("id".to_owned(), json!(id));
                option.insert("label".to_owned(), json!(self.def(fleet)?.name));
                if let Some(quote) = self.lennan_opportunity(actor, card, Some(id))? {
                    option.insert("actionOpportunity".to_owned(), quote);
                }
                options.push(Value::Object(option));
                generations.insert(id.clone(), json!(fleet.entry_generation));
            }
            let resume = super::helpers::literal(json!({
                "flow":"activate-led-fleet","instanceId":instance_id,
                "sourceGeneration":card.entry_generation,"targetGenerations":Value::Object(generations)
            }))?;
            let choice = self.choice(json!({
                "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                "prompt":"Choose a led fleet to repair.","publicPrompt":"A player is choosing a led fleet.",
                "options":options,"min":1,"max":1
            }),resume)?;
            self.prompt(choice);
            return Ok(());
        }
        if activated.brakiri_strength == Some(true) {
            return self.begin_brakiri_activation(actor, instance_id);
        }
        if activated.target == ActivatedBehaviorTarget::NoneValue {
            return self.finish_activate(actor, instance_id, None, &activated, None);
        }
        let options = self.activation_target_options(actor, card, supported)?;
        if options.is_empty() {
            return rejected("There is no legal target for that ability.");
        }
        if let [(only, _)] = options.as_slice() {
            let only = only.clone();
            return self.finish_activate(actor, instance_id, Some(&only), &activated, None);
        }
        let mut generations = Map::new();
        for (id, _) in &options {
            if let Some(target) = self.state.instances.get(id) {
                generations.insert(id.clone(), json!(target.entry_generation));
            }
        }
        let choice_id = activated
            .choice_id
            .clone()
            .unwrap_or_else(|| "default".to_owned());
        let generation = card.entry_generation;
        let mut listed = Vec::with_capacity(options.len());
        for (id, label) in &options {
            let label = if super::activation_options::sniper_activation(&activated) {
                format!("{label} ({} influence)", self.sniper_target_cost(actor, self.instance(id)?)?)
            } else {
                label.clone()
            };
            let mut option = json!({ "id": id, "label": label });
            if activated.target == ActivatedBehaviorTarget::Conflict
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("conflictId".to_owned(), json!(id));
            }
            if let Some(quotes) = self.economy_protection_previews(actor, card, Some(id))?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("economyProtection".to_owned(), json!(quotes));
            }
            if let Some(quotes) = self.asset_opportunity_previews(actor, card, Some(id))?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("assetOpportunity".to_owned(), json!(quotes));
            }
            if let Some(quotes) = self.fixed_support_previews(actor, card, activated.choice_id.as_deref(), Some(id))?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("fixedSupport".to_owned(), json!(quotes));
            }
            if let Some(quotes) = self.contextual_control_previews(actor, card, Some(id))?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("contextualControl".to_owned(), json!(quotes));
            }
            if let Some(development) = self.ability_development_preview(actor, card, Some(id))?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("development".to_owned(), development);
            }
            if let Some(recovery) = self.doctor_standard_recovery_choices(actor, card, Some(id))?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("recoveryChoices".to_owned(), recovery);
            }
            if let Some(recovery) = self.stephen_recovery_choices(actor, card, Some(&activated), Some(id))?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("recoveryChoices".to_owned(), recovery);
            }
            if let Some(recovery) = self.med_lab_recovery_choices(actor, card, Some(&activated), Some(id))?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("recoveryChoices".to_owned(), recovery);
            }
            if let Some(recovery) = self.chambers_recovery_choices(actor, card, Some(&activated), Some(id))?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("recoveryChoices".to_owned(), recovery);
            }
            if let Some(quotes) = self.weapon_suppression_previews(actor, card, 0.0, Some(id))?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("weaponSuppression".to_owned(), json!(quotes));
            }
            listed.push(option);
        }
        self.action_opportunity_choices(actor, card, &mut listed, &Selection::default(), Stage::Target)?;
        let partial = json!({
            "chooserSeat": actor,
            "kind": "target",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose a target for the ability.",
            "publicPrompt": format!("{} is choosing an ability target.", self.name(actor)),
            "options": listed,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("activate-target"));
        resume.insert("instanceId".to_owned(), json!(instance_id));
        resume.insert("choiceId".to_owned(), json!(choice_id));
        resume.insert("sourceGeneration".to_owned(), json!(generation));
        resume.insert("targetGenerations".to_owned(), Value::Object(generations));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// The `(id, label)` options of a targeted ability, with TypeScript's filters. The option
    /// previews are refused beforehand, by the card names `activation_preview_guards` lists.
    pub(super) fn finish_lennan_repair(
        &mut self, actor: &str, selected: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That led fleet changed.".to_owned());
        let resume = &pending.resume;
        let source = resume.get("instanceId").and_then(Value::as_str).ok_or_else(changed)?;
        let leader = self.state.instances.get(source).ok_or_else(changed)?;
        let fleet = self.state.instances.get(selected).ok_or_else(changed)?;
        if resume.get("sourceGeneration").and_then(Value::as_i64) != Some(leader.entry_generation)
            || resume.get("targetGenerations").and_then(|entries| entries.get(selected))
                .and_then(Value::as_i64) != Some(fleet.entry_generation)
            || !super::stat_reads::led_fleet_ids(&self.state, leader).contains(&selected)
        {
            return Err(changed());
        }
        let behavior = self.behavior(leader)?.filter(|behavior| behavior.id == "character.lennan")
            .ok_or(EngineError::Unsupported("activate-led-fleet: a different source"))?;
        let ability = super::action_options::activated_of(&behavior)
            .filter(|ability| super::activation_options::lennan_repair(ability))
            .ok_or_else(changed)?.clone();
        self.finish_activate(actor, source, Some(selected), &ability, None)
    }

    fn activation_target_options(
        &self,
        actor: &str,
        source: &CardInstance,
        activated: Supported<'_>,
    ) -> EngineResult<Vec<(String, String)>> {
        let ability = activated.ability;
        let behavior = self.behavior(source)?;
        let behavior = behavior.as_deref().ok_or(EngineError::Invariant(
            "an activation: the source's behavior",
        ))?;
        self.activation_preview_guards(behavior)?;
        let fleet_ability = behavior
            .fleet
            .as_ref()
            .is_some_and(|f| f.activated.is_some());
        let validates = flag(ability.validate_targets);
        let mut candidates: Vec<&CardInstance> = Vec::new();
        let mut options = Vec::new();
        match ability.target {
            ActivatedBehaviorTarget::Enhancement
            | ActivatedBehaviorTarget::FleetOrLocation
            | ActivatedBehaviorTarget::Location
            | ActivatedBehaviorTarget::AnyInPlay => {
                for target in self.state.instances.values() {
                    if self.activation_target_legal(
                        actor,
                        source,
                        activated,
                        Some(target),
                        Some(&target.id),
                    )? {
                        candidates.push(target);
                    }
                }
            }
            ActivatedBehaviorTarget::CharacterOrFleet => {
                for target in self.targets_for(actor, "character-or-fleet")? {
                    if self.activation_target_legal(
                        actor,
                        source,
                        activated,
                        Some(target),
                        Some(&target.id),
                    )? {
                        candidates.push(target);
                    }
                }
            }
            ActivatedBehaviorTarget::Character | ActivatedBehaviorTarget::ControlledCharacter => {
                let kind = if ability.target == ActivatedBehaviorTarget::ControlledCharacter {
                    "controlled-character"
                } else {
                    "character"
                };
                // TypeScript filters by activatedTargetLegal for validated, fleet and rotateTarget abilities.
                let filtered = ability.sustained_boost.is_some()
                    || validates
                    || fleet_ability
                    || ability.ops.iter().any(|op| op.op() == "rotateTarget");
                for target in self.targets_for(actor, kind)? {
                    if filtered
                        && !self.activation_target_legal(
                            actor,
                            source,
                            activated,
                            Some(target),
                            Some(&target.id),
                        )?
                    {
                        continue;
                    }
                    // Agent may target neutralized characters: printed plus delta intrigue
                    if let Some(minimum) = ability.min_target_intrigue
                        && self.reader().base_ability(target, &*self.def(target)?, AbilityName::Intrigue)? < minimum.0
                    {
                        continue;
                    }
                    if flag(ability.require_teep)
                        && self.def(target)?.printed_abilities.psi.unwrap_or(0) <= 0
                    {
                        continue;
                    }
                    if let Some(race) = ability.target_printed_race.as_deref()
                        && !race.is_empty()
                        && !self.loyal_to(target, Some(race))?
                    {
                        continue;
                    }
                    if let Some(maximum) = ability.max_target_highest_ability
                        && self.greatest_pre_damage_over(&self.state, target)? > maximum.0
                    {
                        continue;
                    }
                    candidates.push(target);
                }
            }
            ActivatedBehaviorTarget::Fleet => {
                for target in self.targets_for(actor, "fleet")? {
                    if flag(ability.fleet_target_any_faction) || target.controller_seat == actor {
                        candidates.push(target);
                    }
                }
            }
            ActivatedBehaviorTarget::Group => {
                let actor_race = faction(&self.state, actor)?.race.clone();
                for target in self.targets_for(actor, "group")? {
                    if flag(ability.require_other_controller_race_restricted_group) {
                        let definition = self.def(target)?;
                        if target.controller_seat == actor || !definition.race_restricted
                            || definition.printed_race.as_deref() != Some(actor_race.as_str())
                        {
                            continue;
                        }
                    }
                    candidates.push(target);
                }
            }
            ActivatedBehaviorTarget::Conflict => {
                for conflict in &self.state.conflicts {
                    if conflict.status == crate::model::ConflictStateStatus::Initiated
                        && ability
                            .conflict_type
                            .as_deref()
                            .is_none_or(|kind| kind.is_empty() || conflict.r#type == kind)
                        && (!validates
                            || self.activation_target_legal(
                                actor,
                                source,
                                activated,
                                None,
                                Some(&conflict.id),
                            )?)
                    {
                        options.push((conflict.id.clone(), self.conflict_title(conflict, actor)?));
                    }
                }
            }
            ActivatedBehaviorTarget::Faction
                if (super::activation_options::deep_agent_draw_ban(ability) && behavior.id == "character.deep-agent")
                    || (super::activation_options::kullenbrak_event_gain(ability) && behavior.id == "character.kullenbrak")
                    || (super::activation_options::abbut_inspection(ability) && behavior.id == "character.abbut")
                    || (super::activation_options::ranger_reveal_activation(ability) && behavior.id == "group.ranger-operations")
                    || (super::activation_options::centauri_hand_top_activation(ability) && behavior.id == "character.centauri-telepath")
                    || super::activation_options::zathras_effect(ability, None)
                    || ability.allow_self_faction_target == Some(true)
                    || ability.ops.iter().any(|op| op.op() == "forceApplyInfluence") =>
            {
                options = self.inspection_activation_faction_options(actor, source, activated)?;
            }
            // ts: Engine.beginActivateWithChoice, a faction target other than the actor's own
            ActivatedBehaviorTarget::Faction if super::activation_options::signed_tension(ability) => {
                options = self.inspection_activation_faction_options(actor, source, activated)?;
                options.retain(|(id, _)| self.target_seat(&[id.as_str()], actor) != actor);
            }
            // ts: Engine.beginActivateWithChoice, a state target
            ActivatedBehaviorTarget::State => {
                for relation in &self.state.relations {
                    if self.activation_target_legal(actor, source, activated, None, Some(&relation.id))? {
                        let names: Vec<String> = relation.parties.iter().map(|seat| self.name(seat).to_string()).collect();
                        options.push((relation.id.clone(), format!("Negate Free Trade: {}", names.join(" / "))));
                    }
                }
            }
            // ts: Engine.beginActivateWithChoice, a faction target: the seat's ambassador or the seat
            ActivatedBehaviorTarget::Faction => {
                let names: Vec<String> = ability.require_target_discard_named.iter().flatten()
                    .map(|name| name.to_lowercase()).collect();
                for seat in self.turn_order() {
                    if ability.allow_self_faction_target != Some(true) && seat == actor {
                        continue;
                    }
                    if !names.is_empty() {
                        let mut has = false;
                        for entry in self.state.instances.values() {
                            if entry.zone == ZoneName::Discard
                                && entry.owner_seat == seat
                                && names.contains(&self.def(entry)?.name.to_lowercase())
                            {
                                has = true;
                                break;
                            }
                        }
                        if !has {
                            continue;
                        }
                    }
                    if validates
                        && !self.activation_target_legal(actor, source, activated, None, Some(&format!("seat:{seat}")))?
                    {
                        continue;
                    }
                    let id = match self.ambassador_card(faction(&self.state, &seat)?) {
                        Some(ambassador) => ambassador.id.clone(),
                        None => format!("seat:{seat}"),
                    };
                    // The closing activatedTargetLegal filter reads the option id as an instance.
                    if (validates || fleet_ability)
                        && !self.activation_target_legal(actor, source, activated, self.state.instances.get(&id), Some(&id))?
                    {
                        continue;
                    }
                    options.push((id, self.name(&seat).to_string()));
                }
            }
            // ts: Engine.beginActivateWithChoice, another player's discarded priced location
            ActivatedBehaviorTarget::DiscardLocationOther => {
                for entry in self.state.instances.values() {
                    if entry.zone == ZoneName::Discard && entry.owner_seat != actor {
                        let definition = self.def(entry)?;
                        if definition.primary_type == CardType::Location
                            && self.identity_allows(&definition, None)?
                            && definition.printed_cost.is_some()
                        {
                            candidates.push(entry);
                        }
                    }
                }
            }
            // ts: Engine.beginActivateWithChoice, a captured location that is no Homeworld
            ActivatedBehaviorTarget::CapturedNonHomeworldLocation => {
                for entry in controlled(&self.state.instances, actor) {
                    let definition = self.def(entry)?;
                    if definition.primary_type != CardType::Location
                        || entry.captured_from_seat.as_deref().is_none_or(str::is_empty)
                        || self.is_homeworld(entry)?
                        || definition.bold_traits.join(" ").to_lowercase().contains("homeworld")
                    {
                        continue;
                    }
                    candidates.push(entry);
                }
            }
            // TypeScript has no branch for a discarded fleet: no options.
            ActivatedBehaviorTarget::DiscardFleet => {}
            ActivatedBehaviorTarget::NoneValue => {
                return Err(EngineError::Unsupported("activate: a target kind"));
            }
        }
        // `rotateTarget` is not a command op, so only these filter again.
        for target in candidates {
            if (validates || fleet_ability)
                && !self.activation_target_legal(
                    actor,
                    source,
                    activated,
                    Some(target),
                    Some(&target.id),
                )?
            {
                continue;
            }
            let label = if super::activation_options::refa_return_contingency(ability)
                || super::activation_options::psi_spies_inspection(ability)
                || super::activation_options::trakis_guess_contingency(ability)
            {
                self.contingency_public_label(target)?
            } else {
                self.def(target)?.name.clone()
            };
            options.push((target.id.clone(), label));
        }
        Ok(options)
    }

    // ts: Engine.contingencyPublicLabel
    fn contingency_public_label(&self, target: &CardInstance) -> EngineResult<String> {
        let host = target.attached_to.as_deref().and_then(|id| self.state.instances.get(id));
        Ok(match host.filter(|host| !host.face_down) {
            Some(host) => format!("Face-down contingency on {}", self.def(host)?.name),
            None => format!("Face-down contingency on {}", self.name(&target.controller_seat)),
        })
    }

    // ts: Engine.contingencyTeepCandidates
    pub(super) fn contingency_teep_candidates(&self, actor: &str, source: &CardInstance) -> EngineResult<Vec<&CardInstance>> {
        let mut candidates = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if card.id != source.id
                && self.in_play(card)
                && !card.face_down
                && self.is_teep(card)?
                && !card.rotated
                && !card.neutralized
                && card.neutralized_at_turn != Some(self.state.turn)
                && !self.action_banned(card, "activate-cost")?
                && self.can_rotate_card(card, actor, super::sponsor_sources::RotationPurpose::Cost)?
            {
                candidates.push(card);
            }
        }
        Ok(candidates)
    }

    fn current_psi(&self, card: &CardInstance) -> EngineResult<f64> {
        self.reader().current_ability(card, self.def(card)?.as_ref(), AbilityName::Psi)
    }

    // ts: Engine.contingencyInspectionThreshold
    fn contingency_inspection_threshold(&self, target: &CardInstance) -> EngineResult<f64> {
        let mut highest: f64 = 0.0;
        for card in controlled(&self.state.instances, &target.controller_seat) {
            if !self.in_play(card) {
                continue;
            }
            let definition = self.def(card)?;
            highest = js::max(highest, self.reader().current_ability(card, definition.as_ref(), AbilityName::Psi)?);
            highest = js::max(highest, self.reader().current_ability(card, definition.as_ref(), AbilityName::Intrigue)?);
        }
        Ok(highest)
    }

    // ts: Engine.contingencyTeepTargetLegal
    pub(super) fn contingency_teep_target_legal(&self, actor: &str, source: &CardInstance, target: &CardInstance) -> EngineResult<bool> {
        if !self.in_play(target) || !target.face_down || self.def(target)?.primary_type != CardType::Contingency {
            return Ok(false);
        }
        let budget = self.payment_spendable(faction(&self.state, actor)?)? - self.host_rotate_influence_cost(source)?;
        if budget < 0.0 {
            return Ok(false);
        }
        // Sparse cost/Psi frontier: (cost, best Psi), keyed by cost.
        let mut frontier: Vec<(f64, f64)> = vec![(0.0, 0.0)];
        for card in self.contingency_teep_candidates(actor, source)? {
            let tax = self.host_rotate_influence_cost(card)?;
            let psi = self.current_psi(card)?;
            let mut next = frontier.clone();
            for &(cost, value) in &frontier {
                if cost + tax <= budget {
                    match next.iter_mut().find(|(key, _)| *key == cost + tax) {
                        Some(entry) => entry.1 = js::max(entry.1, value + psi),
                        None => next.push((cost + tax, js::max(0.0, value + psi))),
                    }
                }
            }
            frontier = next;
        }
        let best = frontier.iter().fold(f64::NEG_INFINITY, |best, &(_, value)| js::max(best, value));
        Ok(best > self.contingency_inspection_threshold(target)?)
    }

    // ts: Engine.activate, contingencyInspectionTeeps
    fn prompt_contingency_teep_cost(&mut self, actor: &str, source_id: &str, target_id: Option<&str>) -> EngineResult<()> {
        let card = self.instance(source_id)?;
        let target = target_id.and_then(|id| self.state.instances.get(id));
        let Some(target) = target.filter(|target| self.contingency_teep_target_legal(actor, card, target).unwrap_or(false)) else {
            return Err(EngineError::Rejected("Choose a legal face-down contingency.".to_owned()));
        };
        let mut options = Vec::new();
        let mut entries = Map::new();
        for teep in self.contingency_teep_candidates(actor, card)? {
            let psi = self.current_psi(teep)?;
            options.push(json!({"id": teep.id, "label": format!("{} (current Psi {})", self.def(teep)?.name, js::number_to_string(psi))}));
            entries.insert(teep.id.clone(), json!(teep.entry_generation));
        }
        let count = options.len();
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose one or more teeps whose total current Psi exceeds both the highest current Psi and the highest current Intrigue in the target faction.",
                "publicPrompt": format!("{} is choosing teeps to rotate.", self.name(actor)),
                "options": options, "min": 1, "max": count,
            }),
            json_object(json!({
                "flow": "contingency-inspection-teep-cost", "sourceId": card.id, "sourceGeneration": card.entry_generation,
                "targetId": target.id, "targetGeneration": target.entry_generation, "targetKey": target.secret_key,
                "entries": entries,
            }))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishContingencyTeepInspection
    pub(super) fn finish_contingency_teep_inspection(&mut self, actor: &str, pending: &PendingChoice, ids: &[String]) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let generation = |key: &str| resume.get(key).and_then(Value::as_i64);
        let source = self.state.instances.get(&text("sourceId"));
        let source_usable = match source {
            Some(source) => {
                Some(source.entry_generation) == generation("sourceGeneration")
                    && source.controller_seat == actor
                    && self.in_play(source)
                    && !source.face_down
                    && !source.rotated
                    && !source.neutralized
                    && source.neutralized_at_turn != Some(self.state.turn)
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|behavior| behavior.enhancement.as_ref()
                        .and_then(|enhancement| enhancement.activated.as_ref())
                        .is_some_and(|activated| activated.contingency_inspection_teeps == Some(true)))
                    && !self.action_banned(source, "activate:default")?
                    && self.can_rotate_card(source, actor, super::sponsor_sources::RotationPurpose::Cost)?
            }
            None => false,
        };
        let Some(source) = source.filter(|_| source_usable) else {
            return Err(EngineError::Rejected("That inspection source cannot act.".to_owned()));
        };
        let target = self.state.instances.get(&text("targetId"));
        let target_usable = match target {
            Some(target) => Some(target.entry_generation) == generation("targetGeneration")
                && Some(target.secret_key.as_str()) == resume.get("targetKey").and_then(Value::as_str)
                && self.contingency_teep_target_legal(actor, source, target)?,
            None => false,
        };
        let Some(target) = target.filter(|_| target_usable) else {
            return Err(EngineError::Rejected("That contingency target changed.".to_owned()));
        };
        let candidates = self.contingency_teep_candidates(actor, source)?;
        let mut distinct: Vec<&String> = ids.iter().collect();
        distinct.sort();
        distinct.dedup();
        if ids.is_empty() || distinct.len() != ids.len() {
            return Err(EngineError::Rejected("Choose distinct teeps.".to_owned()));
        }
        let mut selected = Vec::new();
        for id in ids {
            let card = candidates.iter().find(|card| &card.id == id).filter(|card| {
                resume.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64) == Some(card.entry_generation)
            });
            let Some(card) = card else {
                return Err(EngineError::Rejected("That teep cannot pay the rotation cost.".to_owned()));
            };
            selected.push(*card);
        }
        let mut psi = 0.0;
        for card in &selected {
            psi += self.current_psi(card)?;
        }
        if psi <= self.contingency_inspection_threshold(target)? {
            return Err(EngineError::Rejected("The selected current Psi must exceed both faction maxima.".to_owned()));
        }
        let mut cost = self.host_rotate_influence_cost(source)?;
        for card in &selected {
            cost += self.host_rotate_influence_cost(card)?;
        }
        if cost > self.payment_spendable(faction(&self.state, actor)?)? {
            return Err(EngineError::Rejected("Not enough influence for the rotation costs.".to_owned()));
        }
        let source_id = source.id.clone();
        let target_id = target.id.clone();
        let selected: Vec<String> = selected.iter().map(|card| card.id.clone()).collect();
        let action = self.begin_card_action(&source_id, "activate:default")?;
        let previous = self.context.current_source_action_id.replace(action);
        let result = (|| {
            self.rotate_for_cost(&source_id, actor)?;
            for id in &selected {
                self.rotate_for_cost(id, actor)?;
            }
            self.begin_contingency_inspection(actor, &source_id, &target_id)
        })();
        self.context.current_source_action_id = previous;
        result?;
        self.note_chance(actor, true)?;
        if self.state.pending.is_some() {
            self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)
        } else {
            self.after_action(actor, true)
        }
    }

    // ts: Engine.beginCardInspection, one face-down contingency
    pub(super) fn begin_contingency_inspection(&mut self, actor: &str, source_id: &str, target_id: &str) -> EngineResult<()> {
        let target = self.instance(target_id)?;
        let name = self.def(target)?.name.clone();
        let cards = [json!({"id": target.id, "key": target.secret_key, "generation": target.entry_generation})];
        self.begin_support_inspection(actor, source_id, &cards, &[name])
    }

    // ts: Engine.beginCardInspection, contingencies shown in the "support" zone
    pub(super) fn begin_support_inspection(
        &mut self, actor: &str, source_id: &str, cards: &[Value], names: &[String],
    ) -> EngineResult<()> {
        if let Some(play) = self.state.event_plays.iter_mut().rev()
            .find(|play| play.source_instance_id.as_deref() == Some(source_id))
        {
            play.irreversible_reason = Some("Private information cannot be unrevealed (REV03).".to_owned());
        }
        self.log("chooser", &format!("Shown cards: {}.", names.join(", ")), Some(actor))?;
        self.prompt_support_inspection_review(actor, source_id, cards, 0, None)
    }

    // ts: Engine.promptHandInspection, zone "support" with no follow-up
    pub(super) fn prompt_support_inspection_review(&mut self, actor: &str, source_id: &str, cards: &[Value], page: usize, next: Option<Value>) -> EngineResult<()> {
        if let Some(conflict) = self.current_resolving()?
            && conflict.card_instance_id.as_deref() == Some(source_id)
            && !cards.is_empty()
        {
            let id = conflict.id.clone();
            self.conflict_mut(&id)?.irreversible_effect_reason =
                Some("A printed conflict effect revealed private information (REV03).".to_owned());
        }
        let pages = cards.len().div_ceil(3);
        if page >= pages {
            return Err(EngineError::Rejected("Choose a hand page.".to_owned()));
        }
        let mut options = Vec::new();
        if page > 0 {
            options.push(json!({"id":format!("page:{}", page - 1),"label":"Previous cards"}));
        }
        if page + 1 < pages {
            options.push(json!({"id":format!("page:{}", page + 1),"label":"Next cards"}));
        }
        options.push(json!({"id":"done","label":"Finished reviewing"}));
        let mut choice = self.choice(
            json!({
                "chooserSeat":actor,"kind":"hand-inspection","optional":false,"visibility":"chooser",
                "prompt":format!("Review the shown contingency (page {} of {pages}). Tap a card to inspect it.", page + 1),
                "publicPrompt":format!("{} is reviewing shown cards.", self.name(actor)),
                "options":options,"min":1,"max":1,
            }),
            json_object(json!({"flow":"hand-inspection","sourceId":source_id,"cards":cards,"page":page,"zone":"support"}))?,
        )?;
        if let Some(next) = next {
            choice.resume.insert("inspectionNext".to_owned(), next)?;
        }
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.requiresShadowWar
    fn requires_shadow_war(&self, card: &CardInstance) -> EngineResult<bool> {
        let behavior = self.definition_behavior(self.def(card)?.as_ref())?;
        Ok(behavior.as_deref().is_some_and(|behavior| {
            behavior.character.as_ref().is_some_and(|character| character.sponsor_during_shadow_war == Some(true))
                || behavior.fleet.as_ref().is_some_and(|fleet| {
                    fleet.sponsor_during_shadow_war == Some(true)
                        || js::truthy_str(fleet.sponsor_after_shadow_war_and_named_entry.as_deref())
                })
        }))
    }

    // ts: Engine.killingUsCandidates
    /// canSponsor is asked on a copy of the engine with the card's Shadow War probe set.
    pub(super) fn killing_us_candidates(&self, actor: &str) -> EngineResult<Vec<String>> {
        let mut candidates = Vec::new();
        for card in self.hand(actor)? {
            if !matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet)
                || !self.requires_shadow_war(card)?
            {
                continue;
            }
            let mut probe = self.clone();
            probe.context.shadow_war_sponsor_probe = Some((actor.to_owned(), card.id.clone(), card.entry_generation));
            if probe.can_sponsor(faction(&probe.state, actor)?, probe.instance(&card.id)?, false, false)? {
                candidates.push(card.id.clone());
            }
        }
        Ok(candidates)
    }

    // ts: Engine.promptKillingUs
    fn prompt_killing_us(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let cards = self.killing_us_candidates(actor)?;
        if cards.is_empty() {
            return Err(EngineError::Rejected("There is no payable Shadow War sponsorship.".to_owned()));
        }
        let mut options = Vec::new();
        let mut entries = Map::new();
        for id in &cards {
            let card = self.instance(id)?;
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            entries.insert(card.id.clone(), json!({"generation": card.entry_generation, "key": card.secret_key}));
        }
        let source = self.instance(source_id)?;
        let resume = json_object(json!({
            "flow": "killing-us-sponsor", "sourceId": source.id, "generation": source.entry_generation,
            "turn": self.state.turn, "entries": entries,
        }))?;
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "chooser",
                "prompt": "Choose a character or fleet to sponsor; meet and pay every other requirement.",
                "publicPrompt": format!("{} is choosing a Shadow War sponsorship.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishKillingUs
    pub(super) fn finish_killing_us(&mut self, actor: &str, id: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let source = self.state.instances.get(resume.get("sourceId").and_then(Value::as_str).unwrap_or_default());
        let entry = resume.get("entries").and_then(|entries| entries.get(id));
        let legal = match (source, self.state.instances.get(id)) {
            (Some(source), Some(card)) => {
                Some(source.entry_generation) == resume.get("generation").and_then(Value::as_i64)
                    && source.controller_seat == actor
                    && self.in_play(source)
                    && !source.neutralized
                    && source.converted_card_type == Some(crate::model::EnhancementOrContingencyOrAftermath::Aftermath)
                    && self.faction_enhancement_targets(source)?.iter().any(|seat| seat == actor)
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.as_deref().and_then(|behavior| super::action_options::activated_of(behavior))
                        .is_some_and(|activated| activated.sponsor_shadow_war_card == Some(true))
                    && !self.action_banned(source, "activate:default")?
                    && Some(card.entry_generation) == entry.and_then(|entry| entry.get("generation")).and_then(Value::as_i64)
                    && Some(card.secret_key.as_str()) == entry.and_then(|entry| entry.get("key")).and_then(Value::as_str)
                    && self.state.phase == PhaseName::Action
                    && Some(self.state.turn) == resume.get("turn").and_then(Value::as_i64)
                    && self.killing_us_candidates(actor)?.iter().any(|candidate| candidate == id)
            }
            _ => false,
        };
        if !legal {
            return Err(EngineError::Rejected("That Shadow War sponsorship changed.".to_owned()));
        }
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let action_id = self.begin_card_action(&source_id, "activate:default")?;
        let turn = self.state.turn;
        let card = self.instance_mut(id)?;
        card.shadow_war_sponsorship = Some(Box::new(crate::model::CardInstanceShadowWarSponsorship {
            actor: actor.to_owned(), generation: card.entry_generation, action_id, turn,
        }));
        self.remove_instance(&source_id, ZoneName::Discard)?;
        self.begin_sponsor(actor, id, None)
    }

    // ts: Engine.hiddenSourceReady
    fn hidden_source_ready(&self, actor: &str, source: &CardInstance, generation: Option<i64>) -> EngineResult<bool> {
        Ok(generation.is_none_or(|generation| source.entry_generation == generation)
            && source.controller_seat == actor
            && self.in_play(source)
            && !source.face_down
            && !source.rotated
            && ((!source.neutralized && source.neutralized_at_turn != Some(self.state.turn))
                || self.leaders_world_theo_allowed(source)?)
            && !self.host_text_blanked(source)?
            && !self.action_banned(source, "activate:default")?
            && self.can_rotate_card(source, actor, super::sponsor_sources::RotationPurpose::Cost)?)
    }

    // ts: Engine.commitHiddenCardAction
    fn commit_hidden_card_action(&mut self, actor: &str, source_id: &str, influence_cost: f64) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        if !self.hidden_source_ready(actor, source, None)? {
            return Err(EngineError::Rejected("That hidden-card action source cannot act.".to_owned()));
        }
        if self.payment_spendable(faction(&self.state, actor)?)? < influence_cost + self.host_rotate_influence_cost(source)? {
            return Err(EngineError::Rejected("Not enough influence for this action.".to_owned()));
        }
        if let Some(error) = self.pay_influence(actor, influence_cost)? {
            return Err(EngineError::Rejected(error));
        }
        self.begin_card_action(source_id, "activate:default")?;
        self.rotate_for_cost(source_id, actor)
    }

    // ts: Engine.beginHiddenCardAction, guess-contingency
    fn prompt_hidden_title_guess(&mut self, actor: &str, source_id: &str, target_id: Option<&str>) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let target = target_id.and_then(|id| self.state.instances.get(id));
        let behavior = self.behavior(source)?;
        let legal = match (behavior.as_deref().and_then(|behavior| super::action_options::activated_of(behavior)), target) {
            (Some(activated), Some(target)) => self.hidden_source_ready(actor, source, None)?
                && self.activation_target_legal(actor, source, super::activation_options::supported(activated)?, Some(target), Some(&target.id))?,
            _ => false,
        };
        let Some(target) = target.filter(|_| legal) else {
            return Err(EngineError::Rejected("That hidden-card action is not legal.".to_owned()));
        };
        let mut titles: Vec<String> = self.content.definitions()
            .filter(|definition| definition.primary_type == CardType::Contingency)
            .map(|definition| definition.name.clone())
            .collect();
        titles.sort();
        titles.dedup();
        let options: Vec<Value> = titles.iter().map(|title| json!({"id": title, "label": title})).collect();
        let resume = json_object(json!({
            "flow": "hidden-title-guess", "sourceId": source.id, "sourceGeneration": source.entry_generation,
            "targetId": target.id, "targetGeneration": target.entry_generation, "targetKey": target.secret_key,
        }))?;
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Guess the contingency's title before looking at it.",
                "publicPrompt": format!("{} is guessing a contingency title.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishHiddenTitleGuess
    pub(super) fn finish_hidden_title_guess(&mut self, actor: &str, pending: &PendingChoice, title: &str) -> EngineResult<()> {
        let resume = &pending.resume;
        let source = self.state.instances.get(resume.get("sourceId").and_then(Value::as_str).unwrap_or_default());
        let target = self.state.instances.get(resume.get("targetId").and_then(Value::as_str).unwrap_or_default());
        let behavior = match source {
            Some(source) => self.behavior(source)?,
            None => None,
        };
        let activated = behavior.as_deref().and_then(|behavior| super::action_options::activated_of(behavior));
        let legal = match (source, activated, target) {
            (Some(source), Some(activated), Some(target)) => {
                self.hidden_source_ready(actor, source, resume.get("sourceGeneration").and_then(Value::as_i64))?
                    && activated.hidden_card_action == Some(crate::model::ActivatedBehaviorHiddenCardAction::GuessContingency)
                    && Some(target.entry_generation) == resume.get("targetGeneration").and_then(Value::as_i64)
                    && Some(target.secret_key.as_str()) == resume.get("targetKey").and_then(Value::as_str)
                    && self.activation_target_legal(actor, source, super::activation_options::supported(activated)?, Some(target), Some(&target.id))?
                    && self.content.definitions()
                        .any(|definition| definition.primary_type == CardType::Contingency && definition.name == title)
            }
            _ => false,
        };
        let (Some(source), Some(activated), Some(target)) = (source, activated, target) else {
            return Err(EngineError::Rejected("That title guess is no longer legal.".to_owned()));
        };
        if !legal {
            return Err(EngineError::Rejected("That title guess is no longer legal.".to_owned()));
        }
        let host = target.attached_to.as_deref().and_then(|id| self.state.instances.get(id));
        let discard = match host {
            Some(host) => self.loyal_to(host, Some("Centauri"))? || faction(&self.state, &host.controller_seat)?.race == "Centauri",
            None => false,
        };
        let next = json!({
            "kind": "guess-result", "targetId": target.id, "targetGeneration": target.entry_generation,
            "targetKey": target.secret_key, "correct": self.def(target)?.name == title, "discard": discard,
            "deckSeat": target.controller_seat,
        });
        let influence_cost = activated.influence_cost.map_or(0.0, |cost| cost.0);
        let (source_id, target_id) = (source.id.clone(), target.id.clone());
        self.commit_hidden_card_action(actor, &source_id, influence_cost)?;
        self.log("public", &format!("{} guesses {title}.", self.name(actor)), None)?;
        self.begin_contingency_inspection(actor, &source_id, &target_id)?;
        if let Some(pending) = self.state.pending.as_mut() {
            pending.resume.insert("inspectionNext".to_owned(), next)?;
        }
        self.note_chance(actor, true)?;
        if self.state.pending.is_some() {
            self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)
        } else {
            self.after_action(actor, true)
        }
    }

    // ts: Engine.finishGuessedContingency
    pub(super) fn finish_guessed_contingency(&mut self, next: &Value) -> EngineResult<()> {
        let Some(target) = next.get("targetId").and_then(Value::as_str).and_then(|id| self.state.instances.get(id)) else {
            return Ok(());
        };
        if Some(target.entry_generation) != next.get("targetGeneration").and_then(Value::as_i64)
            || Some(target.secret_key.as_str()) != next.get("targetKey").and_then(Value::as_str)
            || !self.in_play(target)
        {
            return Ok(());
        }
        let id = target.id.clone();
        if next.get("correct").and_then(Value::as_bool) != Some(true) {
            self.instance_mut(&id)?.face_down = true;
            return Ok(());
        }
        if next.get("discard").and_then(Value::as_bool) == Some(true) {
            return self.remove_instance(&id, ZoneName::Discard);
        }
        let seat = next.get("deckSeat").and_then(Value::as_str).unwrap_or_default().to_owned();
        self.top_deck_entry(&id, &seat)?;
        self.shuffle_owned_deck(&seat, "guessed-contingency")
    }

    // ts: Engine.topDeckEntry
    pub(crate) fn top_deck_entry(&mut self, id: &str, seat: &str) -> EngineResult<()> {
        let seats: Vec<String> = self.state.factions.iter().map(|seat| seat.seat_id.clone()).collect();
        for other in seats {
            let order: Vec<String> = self.state.deck_order.get(&other).into_iter().flatten()
                .filter(|entry| entry.as_str() != id).cloned().collect();
            self.set_deck_order(&other, order)?;
        }
        if self.in_play(self.instance(id)?) {
            self.remove_instance(id, ZoneName::Removed)?;
        }
        self.move_zone(id, ZoneName::Deck)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let card = self.instance_mut(id)?;
        card.face_down = true;
        card.attached_to = None;
        card.stored_on_instance_id = None;
        card.controller_seat = seat.to_owned();
        card.secret_key = format!("deck-{seat}-{serial}");
        let mut order = vec![id.to_owned()];
        order.extend(self.state.deck_order.get(seat).into_iter().flatten().filter(|entry| entry.as_str() != id).cloned());
        self.set_deck_order(seat, order).map(|_| ())
    }

    // ts: Engine.promptMageRecovery
    fn prompt_mage_recovery(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let cards = self.mage_recovery_cards(actor)?;
        if cards.is_empty() {
            return rejected("No eligible Techno-mage card is in your discard pile.");
        }
        let mut options = Vec::new();
        let mut entries = Map::new();
        for id in &cards {
            let card = self.instance(id)?;
            options.push(json!({"id": id, "label": self.def(card)?.name}));
            entries.insert(id.clone(), json!(card.entry_generation));
        }
        let source = self.instance(source_id)?;
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("mage-recovery"));
        resume.insert("sourceId".to_owned(), json!(source.id));
        resume.insert("generation".to_owned(), json!(source.entry_generation));
        if let Some(action) = &self.context.current_source_action_id {
            resume.insert("actionId".to_owned(), json!(action));
        }
        resume.insert("turn".to_owned(), json!(self.state.turn));
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = self.choice(json!({
            "questionSourceId": source.id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "public", "prompt": "Choose a required Techno-mage contingency or event to recover.",
            "publicPrompt": format!("{} is recovering a Techno-mage card.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishMageRecovery
    pub(crate) fn finish_mage_recovery(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let live = self.state.instances.get(&source_id).is_some_and(|source| {
            Some(source.entry_generation) == resume.get("generation").and_then(Value::as_i64)
                && self.in_play(source)
                && source.controller_seat == actor
        });
        if !live
            || self.host_text_blanked(self.instance(&source_id)?)?
            || resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || !super::helpers::action_active(&self.state, resume.get("actionId").and_then(Value::as_str))
        {
            return rejected("That recovery action changed.");
        }
        let cards = self.mage_recovery_cards(actor)?;
        let Some(card_id) = resume.get("cardId").and_then(Value::as_str).map(str::to_owned) else {
            let generation = resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
            let Some(card) = cards.iter().filter_map(|id| self.state.instances.get(id))
                .find(|card| card.id == option && Some(card.entry_generation) == generation)
            else {
                return rejected("That discarded entry changed.");
            };
            let (card_id, card_generation) = (card.id.clone(), card.entry_generation);
            let mut options = vec![json!({"id": "deck", "label": "Bottom of main deck"})];
            if self.state.crusade_host_id.get(actor).is_some_and(|host| host.as_deref().is_some_and(|host| !host.is_empty())) {
                options.push(json!({"id": "crusade", "label": "Bottom of Crusade pile"}));
            }
            let mut next: Map<String, Value> = resume.iter().map(|(key, value)| (key.clone(), value.clone())).collect();
            next.insert("cardId".to_owned(), json!(card_id));
            next.insert("cardGeneration".to_owned(), json!(card_generation));
            let choice = self.choice(json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "chooser",
                "prompt": "Choose the destination pile.",
                "publicPrompt": format!("{} is choosing a recovery destination.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }), next)?;
            self.prompt(choice);
            return Ok(());
        };
        let crusade = self.state.crusade_host_id.get(actor).is_some_and(|host| host.as_deref().is_some_and(|host| !host.is_empty()));
        let valid = cards.contains(&card_id)
            && self.state.instances.get(&card_id).map(|card| card.entry_generation) == resume.get("cardGeneration").and_then(Value::as_i64)
            && (option == "deck" || (option == "crusade" && crusade));
        if !valid {
            return rejected("That recovery destination changed.");
        }
        let zone = if option == "deck" { ZoneName::Deck } else { ZoneName::Crusade };
        self.move_zone(&card_id, zone)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let card = self.instance_mut(&card_id)?;
        card.face_down = true;
        card.secret_key = format!("recovered-{serial}");
        if option == "deck" {
            let mut order: Vec<String> = self.state.deck_order.get(actor).into_iter().flatten()
                .filter(|entry| **entry != card_id).cloned().collect();
            order.push(card_id);
            self.set_deck_order(actor, order)?;
        } else {
            let order = self.state.crusade_order.get_mut(actor);
            match order {
                Some(order) => order.push(card_id),
                None => {
                    self.state.crusade_order.insert(actor.to_owned(), vec![card_id])
                        .map_err(|_| EngineError::Invariant("a seat ID used as an array index"))?;
                }
            }
        }
        self.after_action(actor, true)
    }

    // ts: Engine.finishActivate, its generic path
    /// Every branch of TypeScript's method that reads a field outside [`COMMAND_KEYS`] is absent:
    /// the caller's [`Engine::command_ability`] refused such abilities.
    pub(super) fn finish_activate(
        &mut self,
        actor: &str,
        instance_id: &str,
        target_id: Option<&str>,
        activated: &ActivatedBehavior,
        variable_amount: Option<f64>,
    ) -> EngineResult<()> {
        let ranger = activated.ops.iter().any(|op| matches!(op, crate::model::EffectOp::Object219(_)));
        if !ranger && !super::activation_options::mothership_admission(activated)
            && !super::activation_options::galen_storage_activation(activated)
            && !super::activation_options::nobody_psi_win_cost(activated)
            && !super::activation_options::shelah_ability_penalty(activated)
            && !super::activation_options::black_omega_resistance(activated)
            && !super::activation_options::lise_mercenary_bid(activated)
            && super::activation_options::shal_mayan_ready(activated).is_none()
        {
            return self.finish_activate_with(actor, instance_id, target_id, activated, variable_amount, None, None);
        }
        let checkpoint = self.context.command_checkpoint.as_deref().cloned()
            .unwrap_or_else(|| (*self.state).clone());
        let result = self.finish_activate_with(actor, instance_id, target_id, activated, variable_amount, None, None);
        if matches!(&result, Err(EngineError::Unsupported(_))) {
            *self.state = checkpoint;
        }
        result
    }

    /// [`Engine::finish_activate`] with the answered conflict strength or named rotation payer.
    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript signature")]
    pub(super) fn finish_activate_with(
        &mut self,
        actor: &str,
        instance_id: &str,
        target_id: Option<&str>,
        activated: &ActivatedBehavior,
        variable_amount: Option<f64>,
        strength: Option<&StrengthChoice>,
        named_payer: Option<&str>,
    ) -> EngineResult<()> {
        self.finish_activate_with_destination(
            actor, instance_id, target_id, activated, variable_amount, strength, named_payer, None,
        )
    }

    // ts: Engine.replaceWithSheridanReborn
    fn replace_with_sheridan_reborn(&mut self, actor: &str) -> EngineResult<()> {
        let seat = faction(&self.state, actor)?;
        let ambassador = self.ambassador_card(seat)
            .filter(|card| self.def(card).is_ok_and(|definition| definition.personality_key.as_deref() == Some("john-sheridan")));
        let Some(ambassador) = ambassador else {
            return rejected("Lorien requires John Sheridan as your ambassador.");
        };
        let Some(reborn) = self.hand(actor)?.into_iter().find(|card| card.definition_id == "published.sheridan-reborn") else {
            return rejected("Sheridan Reborn must be in your hand.");
        };
        let (ambassador_id, reborn_id, marks) = (ambassador.id.clone(), reborn.id.clone(), ambassador.marks.clone());
        let attachments: Vec<String> = self.state.instances.values()
            .filter(|card| card.attached_to.as_deref() == Some(ambassador_id.as_str()))
            .map(|card| card.id.clone()).collect();
        // Same personality key: remove John without permanently barring the reborn printing.
        self.move_zone(&ambassador_id, ZoneName::Removed)?;
        let john = self.instance_mut(&ambassador_id)?;
        john.attached_to = None;
        john.leader_of = None;
        john.additional_leader_of = None;
        self.enter_play_by(&reborn_id, ZoneName::InnerCircle, actor, actor, super::entry::EntryMethod::Replace { explicit: false })?;
        self.instance_mut(&reborn_id)?.marks = marks;
        for id in attachments {
            self.instance_mut(&id)?.attached_to = Some(reborn_id.clone());
            self.move_zone(&id, ZoneName::Support)?;
        }
        self.assign_ambassador(actor, &reborn_id)?;
        let text = format!("{} replaces John Sheridan with Sheridan Reborn (authorized transfer).", self.name(actor));
        self.log("public", &text, None)
    }

    /// The conflict cards Sheridan Reborn may initiate.
    fn extra_conflict_cards(&self, actor: &str) -> EngineResult<Vec<String>> {
        let mut out = Vec::new();
        for card in self.agenda_round_conflict_cards(actor)? {
            if self.behavior(card)?.is_some_and(|behavior| behavior.conflict.is_some()) {
                out.push(card.id.clone());
            }
        }
        Ok(out)
    }

    // ts: Engine.beginInitiateConflictExtra
    fn begin_initiate_conflict_extra(&mut self, actor: &str, instance_id: &str) -> EngineResult<()> {
        if !self.state.instances.get(instance_id).is_some_and(|card| card.controller_seat == actor) {
            return rejected("That ability is not available.");
        }
        let conflicts = self.extra_conflict_cards(actor)?;
        if conflicts.is_empty() {
            return rejected("Sheridan Reborn needs a conflict card in hand.");
        }
        let prior = self.state.action_ordinal.get(actor).copied().unwrap_or(0);
        if self.payment_spendable(faction(&self.state, actor)?)? < (3 * prior) as f64 {
            return rejected("Not enough influence for the additional conflict.");
        }
        if let [only] = conflicts.as_slice() {
            return self.finish_initiate_conflict_extra(actor, instance_id, only);
        }
        let mut options = Vec::new();
        for id in &conflicts {
            options.push(json!({"id": id, "label": self.def(self.instance(id)?)?.name}));
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("initiate-conflict-extra"));
        resume.insert("instanceId".to_owned(), json!(instance_id));
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "initiate-conflict-extra", "optional": false, "visibility": "public",
            "prompt": "Choose a conflict card to initiate (additional conflict).",
            "publicPrompt": format!("{} is initiating an additional conflict.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishInitiateConflictExtra
    pub(crate) fn finish_initiate_conflict_extra(
        &mut self, actor: &str, instance_id: &str, conflict_card_id: &str,
    ) -> EngineResult<()> {
        let illegal = || EngineError::Rejected("That additional conflict is not legal.".to_owned());
        let sheridan = self.state.instances.get(instance_id).ok_or_else(illegal)?;
        let card = self.state.instances.get(conflict_card_id).ok_or_else(illegal)?;
        let behavior = self.behavior(card)?;
        if !self.agenda_round_conflict_available(actor, card)? {
            return Err(illegal());
        }
        let Some(spec) = behavior.as_deref().and_then(|behavior| behavior.conflict.as_ref()) else {
            return Err(illegal());
        };
        let behavior_id = behavior.as_deref().map(|behavior| behavior.id.clone()).unwrap_or_default();
        let spec = serde_json::to_value(spec)
            .map_err(|_| EngineError::Invariant("an additional conflict: the conflict behavior"))?;
        let sheridan_name = self.def(sheridan)?.name.clone();
        let definition = self.def(card)?;
        let seat = faction(&self.state, actor)?;
        let prior = self.state.action_ordinal.get(actor).copied().unwrap_or(0) as f64;
        let cost = if card.zone == ZoneName::Discard { 5.0 } else { 0.0 } + self.agenda_round_fee(actor)?
            + (3.0 * prior + self.shadow_card_surcharge(seat, &definition)?
                - self.mark_required_play_discount(seat, &definition)?).max(0.0);
        let unique = definition.identity_class == crate::model::IdentityClass::Unique;
        if let Some(error) = self.pay_influence(actor, cost)? {
            return rejected(&error);
        }
        self.mark_rotated(instance_id)?;
        self.move_zone(conflict_card_id, ZoneName::Support)?;
        let card = self.instance_mut(conflict_card_id)?;
        actor.clone_into(&mut card.controller_seat);
        card.face_down = false;
        if unique {
            self.consume_unique(conflict_card_id)?;
        }
        let mut partial = Map::new();
        partial.insert("origin".to_owned(), json!("card"));
        partial.insert("initiatorSeat".to_owned(), json!(actor));
        for (from, to) in [("conflictType", "type")] {
            if let Some(value) = spec.get(from) {
                partial.insert(to.to_owned(), value.clone());
            }
        }
        partial.insert("cardInstanceId".to_owned(), json!(conflict_card_id));
        partial.insert("behaviorId".to_owned(), json!(behavior_id));
        partial.insert("faceDown".to_owned(), json!(false));
        for key in ["resolveFirst", "rewardMargin", "multiSide", "war", "automaticOpposition"] {
            if let Some(value) = spec.get(key) {
                partial.insert(key.to_owned(), value.clone());
            }
        }
        partial.insert("status".to_owned(), json!("initiated"));
        self.add_conflict(&partial)?;
        let kind = spec.get("conflictType").and_then(Value::as_str).unwrap_or("undefined");
        let text = format!("{} initiates an additional {kind} conflict with {sheridan_name}.", self.name(actor));
        self.log("public", &text, None)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.finishActivate, Stephen Franklin's severe healing once the target became neutralized
    fn prompt_paid_healing(&mut self, actor: &str, source_id: &str, target_id: &str) -> EngineResult<()> {
        let target = self.instance(target_id)?;
        let blocked = self.fleet_damage_removal_blocked(target)?;
        let mut options = Vec::new();
        for amount in 0..=target.severe_damage.min(2) {
            options.push(json!({
                "id": amount.to_string(),
                "recoveryChoices": [{
                    "sourceRef": source_id, "targetRef": target.id, "rotatesSource": false, "normalRemoved": 0,
                    "severeRemoved": if blocked { 0 } else { amount.min(target.severe_damage) },
                    "unneutralizes": false,
                    "influenceCost": super::participation::number(self.healing_influence_cost(target, amount as f64)?)?,
                }],
                "label": format!("Remove {amount} severe damage"),
            }));
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("activated-paid-healing"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("targetId".to_owned(), json!(target.id));
        resume.insert("targetGeneration".to_owned(), json!(target.entry_generation));
        resume.insert("actionId".to_owned(), json!(self.context.current_source_action_id));
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose up to two severe damage tokens to remove.",
            "publicPrompt": format!("{} is choosing how much to heal.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the activated-paid-healing branch of Engine.resolveOptionNative
    pub(crate) fn finish_paid_healing(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let text = |key: &str| match pending.resume.get(key) {
            Some(Value::String(id)) => id.clone(),
            Some(other) => other.to_string(),
            None => "undefined".to_owned(),
        };
        let (source_id, target_id) = (text("sourceId"), text("targetId"));
        let target = self.state.instances.get(&target_id);
        if !self.state.instances.contains_key(&source_id) || !target.is_some_and(|target| {
            pending.resume.get("targetGeneration").and_then(Value::as_i64) == Some(target.entry_generation)
                && matches!(target.zone, ZoneName::Support | ZoneName::InnerCircle)
                && target.neutralized
        }) {
            return rejected("That paid healing target changed.");
        }
        let severe = target.map_or(0, |target| target.severe_damage);
        // `Number(option)`
        let amount = if option.trim().is_empty() { 0.0 } else { option.trim().parse::<f64>().unwrap_or(f64::NAN) };
        if amount.fract() != 0.0 || amount < 0.0 || amount > severe.min(2) as f64 {
            return rejected("That healing amount is no longer legal.");
        }
        let previous = self.context.current_source_action_id.replace(text("actionId"));
        let op = super::helpers::literal(json!({"op": "removeDamage", "kind": "severe", "amount": amount}));
        let result = op.and_then(|op| self.apply_ops(actor, &source_id, &[op], &[target_id]));
        self.context.current_source_action_id = previous;
        result
    }

    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript signature")]
    pub(super) fn finish_activate_with_destination(
        &mut self,
        actor: &str,
        instance_id: &str,
        target_id: Option<&str>,
        activated: &ActivatedBehavior,
        variable_amount: Option<f64>,
        strength: Option<&StrengthChoice>,
        named_payer: Option<&str>,
        tension_destination: Option<&str>,
    ) -> EngineResult<()> {
        let supported = self.command_ability(activated)?;
        // The destination and sign prompts come after the source checks that reject first.
        if super::activation_options::signed_tension(activated)
            && let Some(card) = self.state.instances.get(instance_id)
            && !self.host_text_blanked(card)?
            && (!activated.rotate || self.can_rotate_for_activation(card, actor)?)
            && !self.signed_tension_chosen(actor, instance_id, target_id, activated, tension_destination)?
        {
            return Ok(());
        }
        let Some(card) = self.state.instances.get(instance_id) else {
            return rejected("That ability is not available.");
        };
        if self.host_text_blanked(card)? {
            return rejected("That ability is not available.");
        }
        let turn = self.state.turn;
        if self.continuity_kind(card)? == Some(ContinuityCardPolicy::Within)
            && activated.choice_id.as_deref() == Some("accident")
            && !card.continuity_within_payment.as_ref().is_some_and(|payment| {
                payment.turn == js::JsNumber(turn as f64)
                    && payment.generation == js::JsNumber(card.entry_generation as f64)
            })
        {
            if let Some(host) = card.attached_to.as_deref().and_then(|id| self.state.instances.get(id))
                && self.character_service_ready(actor, host, "within-search")?
                && self.payment_spendable(faction(&self.state, actor)?)?
                    >= 2.0 + self.host_rotate_influence_cost(host)?
                        + if activated.rotate { self.host_rotate_influence_cost(card)? } else { 0.0 }
            {
                // TypeScript stores structuredClone(Array.from(arguments)); a target-none activation passes
                // (actor, instanceId, null, undefined, undefined, activated), and undefined reads back as null.
                let (host_id, host_generation) = (host.id.clone(), host.entry_generation);
                let mut args = vec![json!(actor), json!(instance_id), json!(target_id), Value::Null,
                    json!(tension_destination), serde_json::to_value(activated)
                        .map_err(|_| EngineError::Invariant("an activation: the stored ability"))?];
                if let Some(amount) = variable_amount {
                    args.extend([Value::Null, super::participation::number(amount)?]);
                }
                let mut data = Map::new();
                data.insert("activationArgs".to_owned(), Value::Array(args));
                data.insert("hostId".to_owned(), json!(host_id));
                data.insert("hostGeneration".to_owned(), json!(host_generation));
                let options = vec![
                    json!({"id": "no", "label": "Apply 5 influence"}),
                    json!({"id": "yes", "label": "Rotate the host and reduce the cost by 3"}),
                ];
                return self.continuity_prompt_with(actor, instance_id, "within-discount", options, data, false);
            }
            let generation = card.entry_generation;
            self.instance_mut(instance_id)?.continuity_within_payment =
                Some(Box::new(crate::model::CardInstanceContinuityWithinPayment {
                    turn: js::JsNumber(turn as f64),
                    generation: js::JsNumber(generation as f64),
                    use_host: false,
                    host_id: None,
                    host_generation: None,
                }));
        }
        let Some(card) = self.state.instances.get(instance_id) else {
            return rejected("That ability is not available.");
        };
        if activated.policy_action.is_some() && self.action_banned(card, "activate:default")? {
            return rejected("That canceled ability cannot be repeated this turn.");
        }
        if super::activation_options::direct_host_activation(activated) {
            return self.finish_direct_host_participation(actor, instance_id, target_id);
        }
        if super::activation_options::reprogram_activation(activated)
            && self.reprogram_destination_pending(actor, instance_id, target_id, tension_destination)?
        {
            return Ok(());
        }
        let Some(card) = self.state.instances.get(instance_id) else {
            return rejected("That ability is not available.");
        };
        if activated.rotate && target_id == Some(instance_id) && activated.ops.iter().any(|op| op.op() == "rotateTarget") {
            return rejected("A character cannot pay its rotation and then rotate itself.");
        }
        if activated.rotate && !self.can_rotate_for_activation(card, actor)? {
            return rejected("Unrest prevents rotating that location.");
        }
        let behavior = self.behavior(card)?;
        let behavior = behavior.as_deref().ok_or(EngineError::Invariant(
            "an activation: the source's behavior",
        ))?;
        if super::activation_options::naparishu_self_chaos(activated) {
            guard(behavior.id != "character.naparishu", "activate: another Chaos grant")?;
            self.effect_application_allows(instance_id)?;
            guard(card.chaos.checked_add(1).is_none(), "activate: a Chaos total outside native range")?;
        }
        if behavior
            .fleet
            .as_ref()
            .is_some_and(|f| f.activated.is_some())
            || flag(activated.validate_targets)
        {
            if !self.activation_actor_allowed(actor, card, activated)?
                || (self.character_action_rotated(card)? && !flag(activated.allow_rotated))
                || (card.neutralized && !flag(activated.allow_neutralized))
                || (card.neutralized_at_turn == Some(self.state.turn)
                    && !flag(activated.allow_neutralized))
                || self.host_text_blanked(card)?
                || !self.activation_zone(card, behavior)
            {
                return rejected("That card cannot use its ability.");
            }
            let target = target_id.and_then(|id| self.state.instances.get(id));
            if !self.unrest_requirement_met(actor, supported.ability, target_id)? {
                return rejected("That unrest did not increase since your last action.");
            }
            if !self.activation_target_legal(actor, card, supported, target, target_id)? {
                return rejected("Choose a legal target.");
            }
        }
        // ts: Engine.preparePolicyAction; the answered selection rides on the destination argument.
        let policy = activated.policy_action.filter(|_| {
            super::activation_options::destiny_policy(activated)
                || super::activation_options::racial_cooperation_policy(activated)
        });
        if let Some(kind) = policy
            && self.prepare_policy_action(actor, instance_id, kind, target_id, tension_destination)?
        {
            return Ok(());
        }
        if super::activation_options::killing_us_sponsorship(activated) {
            return self.prompt_killing_us(actor, instance_id);
        }
        let card = self.instance(instance_id)?;
        if super::activation_options::psi_suppressors(activated) {
            let host = self.psi_suppression_host(actor, card, target_id)
                .ok_or_else(|| EngineError::Rejected("That suppression target changed.".to_owned()))?
                .id.clone();
            self.begin_card_action(instance_id, "psi-suppressors")?;
            self.remove_instance(instance_id, ZoneName::Discard)?;
            self.apply_current_ability_value(actor, instance_id, &host, AbilityName::Psi, 1.0, true)?;
            self.note_chance(actor, true)?;
            return self.after_action(actor, true);
        }
        if super::activation_options::nightwatch_tension(activated) {
            return self.prompt_nightwatch_tension_race(actor, instance_id);
        }
        if super::ability_payment::ability_payment(activated).is_some() {
            return self.activate_ability_payment(actor, instance_id, None, &[]);
        }
        if super::activation_options::watch_your_back(activated) {
            let target = target_id.ok_or(EngineError::Invariant("Watch Your Back: a restoration target"))?;
            return if let Some(selected) = named_payer {
                self.commit_watch_restoration(actor,instance_id,target,selected)
            } else {
                self.prompt_watch_restoration(actor,instance_id,target)
            };
        }
        if super::activation_options::trakis_guess_contingency(activated) {
            return self.prompt_hidden_title_guess(actor, instance_id, target_id);
        }
        if super::activation_options::psi_spies_inspection(activated) {
            return self.prompt_contingency_teep_cost(actor, instance_id, target_id);
        }
        if (activated.require_influence_reward_race.is_some() || flag(activated.babylon_support))
            && let Some(target) = target_id
            && let Some(conflict) = self.state.conflicts.iter().find(|conflict| conflict.id == target)
            && conflict.multi_side
        {
            let seats: Vec<String> = super::helpers::active_factions(&self.state).map(|f| f.seat_id.clone()).collect();
            let Some(strength) = strength else {
                let name = self.def(self.instance(instance_id)?)?.name.clone();
                let mut options = Vec::new();
                for id in &seats {
                    options.push(json!({"id": id, "conflictId": conflict.id, "label": self.support_side_label(conflict, actor, id)?}));
                }
                let mut resume = Map::new();
                resume.insert("flow".to_owned(), json!("activate-group-support-side"));
                resume.insert("instanceId".to_owned(), json!(instance_id));
                resume.insert("generation".to_owned(), json!(self.instance(instance_id)?.entry_generation));
                resume.insert("targetId".to_owned(), json!(target));
                if let Some(choice) = activated.choice_id.as_deref() {
                    resume.insert("choiceId".to_owned(), json!(choice));
                }
                let choice = self.choice(json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": format!("Choose which side {name} supports in {}.", self.conflict_title(conflict, actor)?),
                    "publicPrompt": format!("{} is choosing which side {name} supports in {}.",
                        self.name(actor), self.conflict_short_name(conflict, actor)?),
                    "options": options, "min": 1, "max": 1,
                }), resume)?;
                self.prompt(choice);
                return Ok(());
            };
            if !strength.side_seat.as_ref().is_some_and(|side| !side.is_empty() && seats.contains(side)) {
                return rejected("Choose an active conflict side.");
            }
        }
        // ts: Engine.beginHiddenCardAction, return-contingency
        if super::activation_options::refa_return_contingency(activated) {
            let target = target_id.ok_or_else(|| EngineError::Rejected("That hidden-card action is not legal.".to_owned()))?.to_owned();
            guard(self.host_rotate_influence_cost(card)? > 0.0, "Emperor Refa: a rotation cost")?;
            self.begin_card_action(instance_id, "activate:default")?;
            self.rotate_for_activation(instance_id, actor)?;
            let seat = self.instance(&target)?.controller_seat.clone();
            self.top_deck_entry(&target, &seat)?;
            self.note_chance(actor, true)?;
            return if self.state.pending.is_some() {
                self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)
            } else {
                self.after_action(actor, true)
            };
        }
        if super::activation_options::lethke_retains_top(activated) {
            guard(self.host_rotate_influence_cost(card)? > 0.0, "Lethke: a rotation cost")?;
            self.begin_card_action(instance_id, "activate:default")?;
            self.rotate_for_activation(instance_id, actor)?;
            self.begin_lethke_retention(actor, instance_id)?;
            self.note_chance(actor, true)?;
            return self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction);
        }
        if let Some(spec) = activated.chosen_conflict_strength.as_ref()
            && !self.conflict_strength_chosen(
                actor, instance_id, target_id, activated, spec, strength,
            )?
        {
            return Ok(());
        }
        let paid_strength = super::activation_options::crystal_cities_paid_strength(activated)
            || super::activation_options::trent_paid_strength(activated)
            || super::activation_options::assault_troops_paid_strength(activated);
        if let Some(spec) = activated.paid_conflict_strength.as_ref().filter(|_| paid_strength)
            && !self.paid_conflict_strength(actor, instance_id, target_id, strength, spec, activated.rotate)?
        {
            return Ok(());
        }
        if super::activation_options::silent_majority_activation(activated) {
            let card = self.instance(instance_id)?;
            let target = self.instance(target_id.ok_or_else(|| {
                EngineError::Rejected("Choose a legal target.".to_owned())
            })?)?;
            let candidates = self.silent_majority_payers(actor, card)?;
            if let Some(payer) = named_payer {
                if !candidates.iter().any(|entry| entry.id == payer) {
                    return rejected("The additional rotation source changed.");
                }
            } else {
                let mut options = Vec::new();
                let mut entries = Map::new();
                for payer in candidates {
                    options.push(json!({"id": payer.id, "label": self.def(payer)?.name}));
                    entries.insert(payer.id.clone(), json!(payer.entry_generation));
                }
                let choice = self.choice(json!({
                    "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                    "prompt":"Choose Nightwatch to rotate.",
                    "publicPrompt":format!("{} is choosing an additional rotation cost.", self.name(actor)),
                    "options":options,"min":1,"max":1,
                }),super::helpers::literal(json!({
                    "flow":"activate-named-rotation","instanceId":instance_id,"generation":card.entry_generation,
                    "targetId":target.id,"targetGeneration":target.entry_generation,"entries":entries,
                }))?)?;
                self.prompt(choice);
                return Ok(());
            }
        }
        if super::activation_options::jacob_version_search(activated) {
            let card = self.instance(instance_id)?;
            let target = self.instance(target_id.ok_or_else(|| {
                EngineError::Rejected("Choose a legal target.".to_owned())
            })?)?;
            let candidates = self.jacob_senators(actor, card)?;
            if candidates.is_empty() {
                return rejected("The additional rotation cost is unavailable.");
            }
            if let Some(payer) = named_payer {
                if !candidates.iter().any(|entry| entry.id == payer) {
                    return rejected("The additional rotation source changed.");
                }
            } else {
                let mut options = Vec::new();
                let mut entries = Map::new();
                for payer in candidates {
                    options.push(json!({"id": payer.id, "label": self.def(payer)?.name}));
                    entries.insert(payer.id.clone(), json!(payer.entry_generation));
                }
                let choice = self.choice(json!({
                    "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                    "prompt":"Choose Senator to rotate.",
                    "publicPrompt":format!("{} is choosing an additional rotation cost.", self.name(actor)),
                    "options":options,"min":1,"max":1,
                }),super::helpers::literal(json!({
                    "flow":"activate-named-rotation","instanceId":instance_id,"generation":card.entry_generation,
                    "targetId":target.id,"targetGeneration":target.entry_generation,"entries":entries,
                }))?)?;
                self.prompt(choice);
                return Ok(());
            }
        }
        if super::activation_options::heralds_boost(activated) {
            let card = self.instance(instance_id)?;
            let payers = self.heralds_rotation_payers(actor, card)?;
            if let Some(selected) = named_payer {
                if !payers.iter().any(|payer| payer.id == selected) {
                    return rejected("The additional rotation source changed.");
                }
            } else {
                let options: Vec<_> = payers.iter()
                    .map(|payer| json!({"id":payer.id,"label":"Grey Council Fleet"})).collect();
                let entries: Map<String, Value> = payers.iter()
                    .map(|payer| (payer.id.clone(), json!(payer.entry_generation))).collect();
                let choice = self.choice(json!({
                    "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                    "prompt":"Choose Grey Council Fleet to rotate.",
                    "publicPrompt":format!("{} is choosing an additional rotation cost.", self.name(actor)),
                    "options":options,"min":1,"max":1,
                }),super::helpers::literal(json!({
                    "flow":"activate-named-rotation","instanceId":instance_id,"generation":card.entry_generation,
                    "targetId":null,"entries":entries,
                }))?)?;
                self.prompt(choice);
                return Ok(());
            }
        }
        if super::activation_options::master_lost_rotation(activated) {
            let generation = self.instance(instance_id)?.entry_generation;
            let target = self.instance(target_id.ok_or_else(|| {
                EngineError::Rejected("Choose an unrotated character with a Lost aftermath.".to_owned())
            })?)?;
            let holders = self.master_conspiracy_holders(actor)?;
            if let Some(payer) = named_payer {
                if !holders.iter().any(|(holder, _)| holder.id == payer) {
                    return rejected("That mark payment changed.");
                }
            } else {
                let mut options = Vec::new();
                let mut entries = Map::new();
                for (holder,count) in holders {
                    let name = &self.def(holder)?.name;
                    for index in 0..count {
                        let id = format!("{}|{index}",holder.id);
                        options.push(json!({"id":id,"label":format!("{name}: conspiracy mark {}",index+1)}));
                        entries.insert(id,json!(holder.entry_generation));
                    }
                }
                let pending = self.choice(json!({
                    "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                    "prompt":"Choose 1 conspiracy marks to purge.",
                    "publicPrompt":format!("{} is choosing mark payment.",self.name(actor)),
                    "options":options,"min":1,"max":1,
                }),super::helpers::literal(json!({
                    "flow":"activated-mark-payment","sourceId":instance_id,"generation":generation,
                    "targetId":target.id,"targetGeneration":target.entry_generation,
                    "turn":self.state.turn,"entries":entries,
                }))?)?;
                self.prompt(pending);
                return Ok(());
            }
        }
        if super::activation_options::resupply_recovery(activated) && target_id.is_none() {
            let generation = self.instance(instance_id)?.entry_generation;
            let mut options = Vec::new();
            let mut entries = Map::new();
            for card in self.resupply_support_fleets(actor)? {
                options.push(json!({"id":card.id,"label":self.def(card)?.name}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
            let pending = self.choice(json!({
                "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                "prompt":"Choose a Support Fleet from your discard pile.",
                "publicPrompt":format!("{} is choosing service recipients.", self.name(actor)),
                "options":options,"min":1,"max":1,
            }),super::helpers::literal(json!({
                "flow":"activated-service-entries","sourceId":instance_id,"generation":generation,
                "choiceId":"recover-support","turn":self.state.turn,"entries":entries,
            }))?)?;
            self.prompt(pending);
            return Ok(());
        }
        if super::activation_options::servants_mark_search(activated) && target_id.is_none() {
            let generation = self.instance(instance_id)?.entry_generation;
            let mut options = Vec::new();
            let mut entries = Map::new();
            for (holder, count) in self.servants_mark_holders(actor)? {
                let name = self.def(holder)?.name.clone();
                let quote = self.servants_mark_quote(actor, instance_id, Some(&holder.id))?;
                for index in 0..count {
                    let id = format!("{}|{index}", holder.id);
                    let mut option = json!({"id":id,"label":format!("{name}: vorlon mark {}", index+1)});
                    if let Some(quote) = quote.as_ref() && let Some(fields) = option.as_object_mut() {
                        fields.insert("markSearch".to_owned(), quote.clone());
                    }
                    options.push(option);
                    entries.insert(id, json!(holder.entry_generation));
                }
            }
            let pending = self.choice(json!({
                "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                "prompt":"Choose 1 vorlon marks to purge.",
                "publicPrompt":format!("{} is choosing mark payment.", self.name(actor)),
                "options":options,"min":1,"max":1,
            }),super::helpers::literal(json!({
                "flow":"activated-mark-payment","sourceId":instance_id,"generation":generation,
                "targetId":null,"turn":self.state.turn,"entries":entries,
            }))?)?;
            self.prompt(pending);
            return Ok(());
        }
        if activated.supplied_participation == Some(true) || super::activation_options::cynthia_participation(activated) {
            let target_id = target_id.filter(|_| activated.supplied_participation == Some(true));
            return self.strength_participation(actor, instance_id, Vec::new(), false, target_id.map(str::to_owned));
        }
        if activated.peace_tension == Some(true) && self.prepare_peace_tension(actor, instance_id)? {
            return Ok(());
        }
        if let Some(kind) = activated.medical_service
            && !self.prepare_medical_service(actor, instance_id, kind)?
        {
            return Ok(());
        }
        if let Some(race) = activated.raise_tension_race.as_deref() {
            let destinations = self.fixed_race_tension_destinations(race);
            if let Some(destination) = tension_destination {
                if !destinations.iter().any(|race| race == destination) {
                    return rejected("That racial tension destination changed.");
                }
            } else if destinations.len() > 1 {
                let source = self.instance(instance_id)?;
                guard(!self.behavior(source)?.is_some_and(|rule| rule.id == "agenda.finish-the-war") || race != "Human",
                    "activate: a civil-war tension destination")?;
                let options: Vec<_> = destinations.iter().map(|destination| {
                    let label = self.state.factions.iter().find(|seat| self.political_race(seat) == *destination)
                        .map_or(destination.as_str(), |seat| seat.display_name.as_str());
                    json!({"id":format!("race:{destination}"),"label":label})
                }).collect();
                let resume = super::helpers::literal(json!({
                    "flow":"activate-own-tension-race","instanceId":instance_id,
                    "generation":source.entry_generation,
                }))?;
                let choice = self.choice(json!({
                    "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                    "prompt":"Choose the civil-war faction for your tension increase.",
                    "publicPrompt":format!("{} is choosing a tension destination.", self.name(actor)),
                    "options":options,"min":1,"max":1,
                }), resume)?;
                self.prompt(choice);
                return Ok(());
            }
        }
        if let Some(floor) = activated.self_damage_restore_floor
            && !self.self_damage_chosen(actor, instance_id, floor.0, variable_amount)?
        {
            return Ok(());
        }
        let card = self
            .state
            .instances
            .get(instance_id)
            .ok_or(EngineError::Invariant("an activation: the source"))?;
        let behavior = self.behavior(card)?;
        if super::activation_options::quest_activation(activated)
            && let Some(target_id) = target_id
        {
            self.quest_trait_benefit_guard(self.instance(target_id)?)?;
        }
        let hobbs_target = if super::activation_options::hobbs_variable_healing(activated) {
            let target = self.instance(target_id.ok_or_else(|| {
                EngineError::Rejected("Choose a legal target.".to_owned())
            })?)?;
            let maximum = super::helpers::safe_integer(
                self.payment_spendable(faction(&self.state, actor)?)?.floor(), "Lilian Hobbs payment maximum",
            )?;
            let Some(paid) = variable_amount else {
                let options: Vec<_> = (0..=maximum).map(|amount| json!({
                    "id":amount.to_string(),"label":format!("Apply {amount} influence"),
                })).collect();
                let choice = self.choice(json!({
                    "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                    "prompt":"Choose influence to apply.",
                    "publicPrompt":format!("{} is choosing an influence payment.", self.name(actor)),
                    "options":options,"min":1,"max":1,
                }),super::helpers::literal(json!({
                    "flow":"variable-influence","instanceId":card.id,"targetId":target.id,
                    "sourceGeneration":card.entry_generation,"targetGeneration":target.entry_generation,"mode":"activate",
                }))?)?;
                self.prompt(choice);
                return Ok(());
            };
            if paid.fract() != 0.0 || paid < 0.0 || paid > maximum as f64 {
                return rejected("That influence amount cannot be applied.");
            }
            guard(self.host_rotate_influence_cost(card)? > 0.0, "Lilian Hobbs: a rotation cost")?;
            Some((target.id.clone(), target.entry_generation, paid))
        } else {
            None
        };
        // ts: the variableInfluence branch of Engine.finishActivate, for an ability gain on the source
        let variable_gain = if let Some(spec) = super::activation_options::variable_ability_gain(activated) {
            if target_id.is_some() || self.def(card)?.primary_type != CardType::Character || !self.in_play(card) {
                return rejected("Choose a legal target.");
            }
            let Some(paid) = variable_amount else {
                let (card_id, generation) = (card.id.clone(), card.entry_generation);
                let maximum = self.variable_ability_max(actor, spec, card)?;
                let step = spec.per_point.0;
                let count = super::helpers::safe_integer((maximum / step).floor(), "a variable payment count")?;
                let previews = self.paid_ability_development_previews(actor, card)?.unwrap_or_default();
                let mut options = Vec::new();
                for index in 0..=count {
                    let amount = index as f64 * step;
                    let mut option = Map::new();
                    option.insert("id".to_owned(), json!(js::number_to_string(amount)));
                    if let Some(preview) = previews.iter().find(|preview| preview["paymentAmount"].as_f64() == Some(amount)) {
                        option.insert("development".to_owned(), preview.clone());
                    }
                    option.insert("label".to_owned(), json!(format!("Apply {} influence", js::number_to_string(amount))));
                    options.push(Value::Object(option));
                }
                let choice = self.choice(json!({
                    "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                    "prompt":"Choose influence to apply.",
                    "publicPrompt":format!("{} is choosing an influence payment.", self.name(actor)),
                    "options":options,"min":1,"max":1,
                }),super::helpers::literal(json!({
                    "flow":"variable-influence","instanceId":card_id,"targetId":"",
                    "sourceGeneration":generation,"targetGeneration":generation,"mode":"activate",
                }))?)?;
                self.prompt(choice);
                return Ok(());
            };
            if paid.fract() != 0.0 || paid < 0.0 || paid % spec.per_point.0 != 0.0
                || paid > self.variable_ability_max(actor, spec, card)?
            {
                return rejected("That influence amount cannot be applied.");
            }
            Some((spec.clone(), paid))
        } else {
            None
        };
        let doctor_target = if super::activation_options::doctor_standard_healing(activated) {
            if !behavior.as_deref().is_some_and(|behavior| behavior.id == "character.doctor-franklin") {
                return Err(EngineError::Unsupported("standard healing: a different source"));
            }
            let id = target_id.ok_or_else(|| EngineError::Rejected("Choose a legal target.".to_owned()))?;
            Some((id, self.instance(id)?.entry_generation))
        } else {
            None
        };
        let stephen_target = if super::activation_options::stephen_healing(activated) {
            let target = self.instance(target_id.ok_or_else(|| {
                EngineError::Rejected("Choose a character to heal.".to_owned())
            })?)?;
            let severe = target.neutralized;
            let amount = if severe {
                let maximum = target.severe_damage.min(2);
                let Some(amount) = variable_amount else {
                    let blocked = self.fleet_damage_removal_blocked(target)?;
                    let options: Vec<_> = (0..=maximum).map(|amount| json!({
                        "id":amount.to_string(),"label":format!("Remove {amount} severe damage"),
                        "recoveryChoices":[{
                            "sourceRef":card.id,"targetRef":target.id,"rotatesSource":false,
                            "normalRemoved":0,"severeRemoved":if blocked { 0 } else { amount },
                            "unneutralizes":false,"influenceCost":0,
                        }],
                    })).collect();
                    let choice = self.choice(json!({
                        "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                        "prompt":"Choose up to two severe damage tokens to remove.",
                        "publicPrompt":format!("{} is choosing how much to heal.", self.name(actor)),
                        "options":options,"min":1,"max":1,
                    }),super::helpers::literal(json!({
                        "flow":"activated-healing-amount","sourceId":card.id,"generation":card.entry_generation,
                        "targetId":target.id,"targetGeneration":target.entry_generation,"choiceId":activated.choice_id,
                    }))?)?;
                    self.prompt(choice);
                    return Ok(());
                };
                if amount.fract() != 0.0 || amount < 0.0 || amount > maximum as f64 {
                    return rejected("That healing amount is no longer legal.");
                }
                amount
            } else {
                if variable_amount.is_some() {
                    return rejected("That healing amount is no longer legal.");
                }
                js::MAX_SAFE_INTEGER
            };
            Some((target.id.clone(), target.entry_generation, severe, amount))
        } else {
            None
        };
        let med_lab_target = if super::activation_options::med_lab_healing(activated) {
            let target = self.instance(target_id.ok_or_else(|| {
                EngineError::Rejected("Choose a character to heal.".to_owned())
            })?)?;
            let severe = activated.healing == Some(crate::model::ActivatedBehaviorHealing::Severe);
            Some((target.id.clone(), target.entry_generation, severe))
        } else {
            None
        };
        let chambers_target = if super::activation_options::chambers_healing(activated) {
            let target = self.instance(target_id.ok_or_else(|| {
                EngineError::Rejected("Choose a character to heal.".to_owned())
            })?)?;
            Some((target.id.clone(), target.entry_generation, activated.healing))
        } else {
            None
        };
        let matheson_target = if super::activation_options::matheson_healing(activated) {
            if !behavior.as_deref().is_some_and(|behavior| behavior.id == "character.john-matheson") {
                return Err(EngineError::Unsupported("normal-heal-amount: a different source"));
            }
            let target = self.instance(target_id.ok_or_else(|| EngineError::Rejected("Choose a character to heal.".to_owned()))?)?;
            let maximum = super::helpers::safe_integer(
                (target.normal_damage as f64 - self.normal_damage_floor(target)?).clamp(0.0, 3.0),
                "Matheson normal healing amount",
            )?;
            guard(self.healing_influence_cost(target, 1.0)? != 0.0, "Matheson: a paid healing target")?;
            let Some(amount) = variable_amount else {
                let options: Vec<_> = (0..=maximum).map(|amount| json!({
                    "id":amount.to_string(),"label":format!("Remove {amount} normal damage"),
                })).collect();
                let choice = self.choice(json!({
                    "chooserSeat":actor,"kind":"amount","optional":false,"visibility":"public",
                    "prompt":"Choose how much normal damage to remove.","publicPrompt":"A player is choosing a healing amount.",
                    "options":options,"min":1,"max":1,
                }),super::helpers::literal(json!({
                    "flow":"normal-heal-amount","sourceId":instance_id,"sourceGeneration":card.entry_generation,
                    "targetId":target.id,"targetGeneration":target.entry_generation,"choiceId":activated.choice_id,
                }))?)?;
                self.prompt(choice);
                return Ok(());
            };
            if amount.fract() != 0.0 || amount < 0.0 || amount > maximum as f64 {
                return rejected("That healing amount is no longer legal.");
            }
            Some((target.id.clone(), target.entry_generation, amount))
        } else {
            None
        };
        // ts: Engine.finishActivate, optionalRestoreUpTo with Engine.serviceRestoreMaximum
        if let Some(up_to) = activated.optional_restore_up_to {
            let own = faction(&self.state, actor)?;
            let mut applied = own.applied_influence;
            let own_target = target_id.is_some_and(|id| {
                id == format!("seat:{actor}")
                    || self.state.instances.get(id).is_some_and(|card| card.controller_seat == actor)
            });
            if own_target {
                for op in &activated.ops {
                    let value = serde_json::to_value(op)
                        .map_err(|_| EngineError::Invariant("a restoring ability's op"))?;
                    if value.get("op").and_then(Value::as_str) == Some("forceApplyInfluence")
                        && value.get("basis").and_then(Value::as_str) == Some("fixed")
                    {
                        let amount = value.get("amount").and_then(Value::as_f64).unwrap_or(0.0);
                        let paid = self.payment_spendable(own)?.min(amount);
                        let mut trial = self.clone();
                        if let Some(error) = trial.pay_influence(actor, paid)? {
                            return rejected(&error);
                        }
                        applied = faction(&trial.state, actor)?.applied_influence;
                        break;
                    }
                }
            }
            let maximum = up_to.0.min(applied as f64);
            let Some(amount) = variable_amount else {
                let options: Vec<Value> = (0..=super::helpers::safe_integer(maximum, "a restoration maximum")?)
                    .map(|n| json!({"id": n.to_string(), "label": format!("Restore {n} spent influence")}))
                    .collect();
                let generation = self.instance(instance_id)?.entry_generation;
                let choice = self.choice(json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": format!("Choose how much spent influence to restore (0-{maximum})."),
                    "publicPrompt": format!("{} is choosing restored influence.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }), super::helpers::literal(json!({
                    "flow": "activated-service-restore", "sourceId": instance_id, "generation": generation,
                    "targetId": target_id, "choiceId": activated.choice_id.clone().unwrap_or_default(),
                    "turn": self.state.turn,
                }))?)?;
                self.prompt(choice);
                return Ok(());
            };
            if amount.fract() != 0.0 || amount < 0.0 || amount > maximum {
                return rejected("That restoration quantity changed.");
            }
        }
        // ts: Engine.finishActivate, the mark of rotateTargetAndPurgeMark
        if activated.rotate_target_and_purge_mark == Some(true) {
            let target = self.instance(target_id.ok_or_else(|| EngineError::Rejected("Choose a character.".to_owned()))?)?;
            let marks = self.removable_marks(target)?;
            let Some(chosen) = named_payer else {
                let mut options: Vec<Value> = marks.iter().map(|mark| json!({"id": mark, "label": mark})).collect();
                let selection = Selection { target: Some(target.id.clone()), ..Selection::default() };
                self.action_opportunity_choices(actor, self.instance(instance_id)?, &mut options, &selection, Stage::Mark)?;
                let choice = self.choice(json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": "Choose one mark to remove.",
                    "publicPrompt": format!("{} is choosing a mark to remove.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }), super::helpers::literal(json!({
                    "flow": "activate-purge-mark", "instanceId": instance_id, "targetId": target_id,
                    "choiceId": activated.choice_id.clone().unwrap_or_default(),
                }))?)?;
                self.prompt(choice);
                return Ok(());
            };
            if !marks.contains(&chosen) {
                return rejected("That mark cannot be removed.");
            }
        }
        // ts: Engine.finishActivate, the payment of purgeFactionMarkCost
        let mut mark_payment: Vec<String> = Vec::new();
        if let Some(cost) = super::activation_options::generic_mark_cost(activated) {
            // ts: `requiredPurgeAmount(actor, mark, amount)`, which Fate Awaits doubles.
            let amount = super::helpers::safe_integer(self.required_purge(actor, cost.amount as f64)?, "a mark cost")?;
            let holders = self.mark_cost_holders(actor, cost.mark)?;
            let available: i64 = holders.iter().map(|(_, count)| count).sum();
            if self.purge_mark_blocked(cost.mark)? || available < amount {
                return rejected("Not enough removable marks for this action.");
            }
            let name = serde_json::to_value(cost.mark)
                .ok().and_then(|value| value.as_str().map(str::to_owned))
                .ok_or(EngineError::Invariant("a mark name"))?;
            let Some(selected) = named_payer else {
                let mut options = Vec::new();
                let mut entries = Map::new();
                for (holder, count) in holders {
                    let title = self.def(holder)?.name.clone();
                    for index in 0..count {
                        let id = format!("{}|{index}", holder.id);
                        options.push(json!({"id": id, "label": format!("{title}: {name} mark {}", index + 1)}));
                        entries.insert(id, json!(holder.entry_generation));
                    }
                }
                let generation = self.instance(instance_id)?.entry_generation;
                let target_generation = target_id.and_then(|id| self.state.instances.get(id)).map(|card| card.entry_generation);
                let choice = self.choice(json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": format!("Choose {} {name} marks to purge.", amount),
                    "publicPrompt": format!("{} is choosing mark payment.", self.name(actor)),
                    "options": options, "min": amount, "max": amount,
                }), super::helpers::literal(json!({
                    "flow": "activated-mark-payment", "choiceId": activated.choice_id, "sourceId": instance_id,
                    "generation": generation, "targetId": target_id, "targetGeneration": target_generation,
                    "turn": self.state.turn, "entries": entries,
                }))?)?;
                self.prompt(choice);
                return Ok(());
            };
            mark_payment = selected.split(',').map(str::to_owned).collect();
            if i64::try_from(mark_payment.len()).ok() != Some(amount)
                || mark_payment.iter().any(|id| !holders.iter().any(|(holder, _)| holder.id == *id))
                || holders.iter().any(|(holder, count)| {
                    i64::try_from(mark_payment.iter().filter(|id| **id == holder.id).count()).map_or(true, |held| held > *count)
                })
            {
                return rejected("That mark payment changed.");
            }
        }
        if let Some(cost) = super::activation_options::generic_mark_cost(activated) {
            for holder in &mark_payment {
                let op = super::helpers::literal(json!({
                    "op": "purgeMark", "mark": cost.mark, "amount": 1, "exactQuantity": true,
                }))?;
                self.apply_ops(actor, instance_id, &[op], std::slice::from_ref(holder))?;
            }
        }
        // ts: Engine.finishActivate, the recipients of readyCharacterSelection
        if let Some(selection) = activated.ready_character_selection.as_ref() {
            let candidates = self.group_ready_candidates(actor, &selection.r#trait)?;
            let each = selection.cost_each.0;
            let source = self.instance(instance_id)?;
            let base = activated.influence_cost.map_or(0.0, |cost| cost.0)
                + if activated.rotate { self.host_rotate_influence_cost(source)? } else { 0.0 };
            let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
            let affordable = ((spendable - base).max(0.0) / each).floor();
            let maximum = (candidates.len() as f64).min(affordable);
            let Some(selected) = named_payer else {
                let mut options = Vec::new();
                let mut entries = Map::new();
                for id in &candidates {
                    let card = self.instance(id)?;
                    options.push(json!({"id": id, "label": self.def(card)?.name}));
                    entries.insert(id.clone(), json!(card.entry_generation));
                }
                let generation = source.entry_generation;
                let choice = self.choice(json!({
                    "chooserSeat": actor, "kind": "list", "optional": true, "visibility": "public",
                    "prompt": "Choose Corporate characters to ready; apply 3 influence for each.",
                    "publicPrompt": format!("{} is choosing service recipients.", self.name(actor)),
                    "options": options, "min": 0,
                    "max": super::helpers::safe_integer(maximum, "ready recipients")?,
                }), super::helpers::literal(json!({
                    "flow": "activated-service-entries", "sourceId": instance_id, "generation": generation,
                    "choiceId": activated.choice_id.clone().unwrap_or_default(), "turn": self.state.turn,
                    "entries": entries,
                }))?)?;
                self.prompt(choice);
                return Ok(());
            };
            let ready_recipients: Vec<String> = selected.split(',').filter(|id| !id.is_empty()).map(str::to_owned).collect();
            let mut distinct = ready_recipients.clone();
            distinct.sort();
            distinct.dedup();
            if distinct.len() != ready_recipients.len()
                || ready_recipients.len() as f64 > maximum
                || ready_recipients.iter().any(|id| !candidates.contains(id))
            {
                return rejected("Those service recipients are no longer legal.");
            }
            if let Some(error) = self.pay_activation_influence(actor, each * ready_recipients.len() as f64)? {
                return rejected(&error);
            }
        }
        // ts: Engine.finishActivate, printedPayment
        if let Some(payment) = activated.printed_payment.as_ref() {
            let card = self.instance(instance_id)?;
            let definition = self.def(card)?;
            if self.reader().effective_printed_ability(card, &definition, payment.ability)? < payment.amount as f64 {
                return rejected("Printed ability payment is insufficient.");
            }
            let amount = payment.amount;
            let deltas = &mut self.instance_mut(instance_id)?.printed_delta;
            let slot = match payment.ability {
                AbilityName::Diplomacy => &mut deltas.diplomacy,
                AbilityName::Intrigue => &mut deltas.intrigue,
                AbilityName::Military => &mut deltas.military,
                AbilityName::Psi => &mut deltas.psi,
                AbilityName::Leadership => &mut deltas.leadership,
            };
            *slot = Some(slot.unwrap_or(0) - amount);
        }
        // ts: Engine.finishActivate, counterPayment
        if let Some(cost) = activated.counter_payment.as_ref() {
            let amount = super::helpers::safe_integer(cost.amount.0, "a counter payment")?;
            let counters = self.instance_mut(instance_id)?.effect_counters.as_mut()
                .ok_or_else(|| EngineError::Rejected("Not enough agenda counters.".to_owned()))?;
            let held = counters.get(cost.counter.as_str()).copied().unwrap_or(0);
            if held < amount {
                return rejected("Not enough agenda counters.");
            }
            counters.insert(cost.counter.clone(), held - amount)?;
        }
        if let Some(cost) = activated.current_ability_cost.as_ref() {
            if !super::activation_options::abbut_conversion(activated)
                || !behavior.as_deref().is_some_and(|behavior| behavior.id == "character.abbut")
            {
                return Err(EngineError::Unsupported("activate: a different variable ability cost"));
            }
            let card = self.instance(instance_id)?;
            let definition = self.def(card)?;
            let amount = self.reader().current_ability(card, &definition, cost.ability)?;
            if let Some(error) = self.pay_influence(actor, (amount / cost.divisor.0).ceil())? {
                return Err(EngineError::Rejected(error));
            }
        }
        if let Some((_, _, paid)) = hobbs_target.as_ref()
            && let Some(error) = self.pay_influence(actor, *paid)?
        {
            return rejected(&error);
        }
        if let Some((_, paid)) = variable_gain.as_ref()
            && let Some(error) = self.pay_influence(actor, *paid)?
        {
            return rejected(&error);
        }
        let variable_amount = if super::activation_options::justin_mark_doubling(activated) {
            let target = self.instance(target_id.ok_or(EngineError::Invariant("Justin: a target"))?)?;
            let marks = self.mark_total(target,crate::model::MarkName::Shadow)?;
            if let Some(error) = self.pay_activation_influence(actor,5.0 * marks)? {
                return rejected(&error);
            }
            Some(marks)
        } else {
            variable_amount
        };
        // ts: Engine.finishActivate, policyMilitary: the fleet's Military before its rotation
        let strike_military = if super::activation_options::ranger_strike(activated) {
            let target = self.instance(target_id.ok_or_else(|| EngineError::Rejected("Choose a legal target.".to_owned()))?)?;
            Some(self.reader().current_ability(target, self.def(target)?.as_ref(), AbilityName::Military)?)
        } else {
            None
        };
        if super::activation_options::racial_cooperation_policy(activated) {
            self.pay_policy_selection(actor, tension_destination)?;
        }
        // Trace rotates its target as a cost, like Ranger training.
        if super::activation_options::ranger_training(activated)
            || super::activation_options::ranger_strike(activated)
            || (super::activation_options::condition_activation(activated)
                && activated.rotate_target_cost == Some(true))
        {
            let target = target_id.ok_or_else(|| EngineError::Rejected("Choose a legal target.".to_owned()))?;
            self.rotate_for_cost(target, actor)?;
            self.begin_card_action(target, "media-restore")?;
        }
        let influence = activated.influence_cost.map_or(0.0, |cost| cost.0);
        let surcharge = super::activation_options::foreign_activation_surcharge(
            actor,
            self.instance(instance_id)?,
            activated,
        );
        // An incarnation has no printed activation cost: it pays its host's.
        if js::truthy_number(influence)
            || surcharge != 0.0
            || super::activation_options::sector_90_ready(activated).is_some()
            || self.continuity_kind(self.instance(instance_id)?)? == Some(ContinuityCardPolicy::Incarnate)
        {
            let cost = if super::activation_options::sniper_activation(activated) {
                let target = target_id.ok_or_else(|| EngineError::Rejected("Choose a legal target.".to_owned()))?;
                self.sniper_target_cost(actor, self.instance(target)?)?
            } else {
                self.activation_cost(actor, self.instance(instance_id)?, supported)?
            };
            let ready_cost = if let Some(spec) = super::activation_options::sector_90_ready(activated) {
                let target = target_id.ok_or_else(|| EngineError::Rejected("Choose a legal target.".to_owned()))?;
                self.ready_action_cost(spec, self.instance(target)?)?
            } else {
                0.0
            };
            if let Some(error) = self.pay_activation_influence(actor, cost + surcharge + ready_cost)? {
                return Err(EngineError::Rejected(error));
            }
        }
        // ts: Engine.finishActivate, payTargetPrintedCost
        if flag(activated.pay_target_printed_cost)
            && let Some(target) = target_id
        {
            let printed = match self.state.instances.get(target) {
                Some(card) => self.def(card)?.printed_cost,
                None => None,
            }
            .ok_or_else(|| EngineError::Rejected("That target has no printed cost.".to_owned()))?;
            let discount = if flag(activated.pay_target_printed_cost_without_discount) {
                0
            } else {
                faction(&self.state, actor)?.banked_sponsorship_discount.unwrap_or(0)
            };
            if let Some(error) = self.pay_influence(actor, (printed - discount).max(0) as f64)? {
                return rejected(&error);
            }
        }
        if let Some(loss) = activated.lose_influence_cost
            && js::truthy_number(loss.0)
        {
            let op = serde_json::from_value(json!({ "op": "loseInfluence", "amount": loss }))
                .map_err(|error| {
                    EngineError::Unrepresentable(format!("an influence loss op: {error}"))
                })?;
            self.apply_ops(actor, instance_id, &[op], &[])?;
        }
        if super::activation_options::yellow_journalism_restore(activated) {
            let target = target_id.ok_or_else(|| EngineError::Rejected("Choose a legal target.".to_owned()))?;
            self.rotate_for_cost(target, actor)?;
            self.begin_card_action(target, "media-restore")?;
        }
        if super::activation_options::power_brokers(activated) {
            let owner = self.instance(instance_id)?.controller_seat.clone();
            if owner == actor {
                let op = super::helpers::literal(json!({"op":"loseInfluence","amount":1}))?;
                self.apply_ops(actor,instance_id,&[op],&[])?;
            } else {
                self.transfer_rating(actor,&owner,1.0,None)?;
            }
        }
        // The same argument carries the picks of three other prompts, which pay nothing by rotating.
        if let Some(payer) = named_payer
            && activated.rotate_target_and_purge_mark != Some(true)
            && activated.ready_character_selection.is_none()
            && super::activation_options::generic_mark_cost(activated).is_none()
        {
            if super::activation_options::master_lost_rotation(activated) {
                let op = super::helpers::literal(json!({
                    "op":"purgeMark","mark":"conspiracy","amount":1,"exactQuantity":true,
                }))?;
                self.apply_ops(actor, instance_id, &[op], &[payer.to_owned()])?;
            } else {
                self.rotate_for_cost(payer, actor)?;
            }
        }
        if super::activation_options::servants_mark_search(activated) {
            let payer = target_id.ok_or(EngineError::Invariant("Servants of Order: a mark payer"))?;
            let op = super::helpers::literal(json!({
                "op":"purgeMark","mark":"vorlon","amount":1,"exactQuantity":true,
            }))?;
            self.apply_ops(actor, instance_id, &[op], &[payer.to_owned()])?;
        }
        if activated.rotate {
            self.rotate_for_activation(instance_id, actor)?;
        }
        let key = format!(
            "activate:{}",
            activated.choice_id.as_deref().unwrap_or("default")
        );
        let card = self
            .state
            .instances
            .get(instance_id)
            .ok_or(EngineError::Invariant("an activation: the source"))?;
        if self.action_banned(card, &key)? {
            return rejected("That canceled ability cannot be repeated this turn.");
        }
        let within = self.continuity_kind(card)? == Some(ContinuityCardPolicy::Within);
        if within && activated.choice_id.as_deref() == Some("accident")
            && let Some(payment) = card.continuity_within_payment.clone().filter(|payment| payment.use_host)
        {
            let host = payment.host_id.as_deref().and_then(|id| self.state.instances.get(id));
            let ready = match host {
                Some(host) => Some(js::JsNumber(host.entry_generation as f64)) == payment.host_generation
                    && self.character_service_ready(actor, host, "within-search")?,
                None => false,
            };
            let Some(host_id) = host.filter(|_| ready).map(|host| host.id.clone()) else {
                return rejected("The host search payment changed.");
            };
            self.rotate_for_activation(&host_id, actor)?;
            self.begin_card_action(&host_id, "within-search")?;
        }
        if within {
            self.instance_mut(instance_id)?.continuity_within_payment = None;
        }
        let action_id = self.begin_card_action(instance_id, &key)?;
        // ts: Engine.finishActivate, `action.factionAttackWardRace`
        if let Some(race) = activated.faction_attack_ward_race.as_ref().filter(|race| !race.is_empty())
            && let Some(record) = self.state.source_actions.iter_mut().flatten().find(|record| record.id == action_id)
        {
            record.faction_attack_ward_race = Some(race.clone());
        }
        let previous = self.context.current_source_action_id.replace(action_id);
        let applied = self.activation_effects(
            actor,
            instance_id,
            target_id,
            activated,
            variable_amount,
            strength,
            tension_destination,
        ).and_then(|()| {
            if let Some(military) = strike_military {
                self.apply_ranger_strike(actor, instance_id, military)?;
            }
            if let Some(kind) = policy {
                self.apply_policy_action(actor, instance_id, kind, target_id, tension_destination)?;
            }
            // ts: Engine.finishActivate, halfElderFleetBoost
            if let (Some(elder), Some(target)) = (activated.half_elder_fleet_boost, target_id)
                && super::activation_options::shadow_aid_boost(activated)
            {
                let influence = if elder == crate::model::ShadowOrVorlon::Shadow {
                    self.state.shadow_influence
                } else {
                    self.state.vorlon_influence
                };
                let op = super::helpers::literal(json!({
                    "op": "continuousAbility", "ability": "military", "amount": (influence + 1).div_euclid(2), "until": "endOfTurn",
                }))?;
                self.apply_ops(actor, instance_id, &[op], &[target.to_owned()])?;
            }
            // ts: Engine.finishActivate, negateFreeTradeChaos
            if let (Some(cost), Some(relation)) = (activated.negate_free_trade_chaos, target_id)
                && super::activation_options::free_trade_negation(activated)
            {
                let cost = super::helpers::safe_integer(cost.0, "a Free Trade negation cost")?;
                let card = self.instance_mut(instance_id)?;
                card.chaos -= cost;
                let negation = super::helpers::literal(json!({
                    "relationId": relation, "turn": self.state.turn, "sourceId": instance_id,
                }))?;
                self.state.state_negations.get_or_insert_default().push(negation);
            }
            if activated.rotate_target_and_purge_mark == Some(true)
                && let (Some(mark), Some(target)) = (named_payer, target_id)
            {
                self.rotate_location_for_effect(target, actor)?;
                let op = super::helpers::literal(json!({"op": "purgeMark", "mark": mark, "amount": 1}))?;
                self.apply_ops(actor, instance_id, &[op], &[target.to_owned()])?;
            }
            if activated.ready_character_selection.is_some() {
                let source = self.instance(instance_id)?.entry_generation;
                let mut entries = Vec::new();
                for id in named_payer.unwrap_or_default().split(',').filter(|id| !id.is_empty()) {
                    entries.push(json!({"id": id, "generation": self.instance(id)?.entry_generation}));
                }
                self.state.group_ready_queue = Some(super::helpers::literal(json!({
                    "actor": actor, "sourceId": instance_id, "sourceGeneration": source,
                    "turn": self.state.turn, "entries": entries,
                }))?);
                self.continue_group_readying()?;
            }
            if let Some((id, generation, severe, amount)) = stephen_target
                && self.state.instances.get(&id).is_some_and(|target| {
                    target.entry_generation == generation && self.in_play(target)
                })
            {
                // The target's neutralization is read again after the rotation cost: `healingAmount`
                // is only given when it was neutralized before.
                let target = self.instance(&id)?;
                if target.neutralized && !severe {
                    self.prompt_paid_healing(actor, instance_id, &id)?;
                } else {
                    let now = target.neutralized;
                    let op = super::helpers::literal(json!({
                        "op":"removeDamage","kind":if now {"severe"} else {"normal"},
                        "amount":if now { amount } else { js::MAX_SAFE_INTEGER },
                    }))?;
                    self.apply_ops(actor, instance_id, &[op], &[id])?;
                }
            }
            if let Some((id, generation, severe)) = med_lab_target
                && self.state.instances.get(&id).is_some_and(|target| {
                    target.entry_generation == generation
                        && matches!(target.zone, ZoneName::Support | ZoneName::InnerCircle)
                })
            {
                let op = super::helpers::literal(json!({
                    "op":"removeDamage","kind":if severe {"severe"} else {"normal"},
                    "amount":if severe {1.0} else {js::MAX_SAFE_INTEGER},
                }))?;
                self.apply_ops(actor, instance_id, &[op], &[id])?;
            }
            if let Some((id, generation, healing)) = chambers_target
                && self.state.instances.get(&id).is_some_and(|target| {
                    target.entry_generation == generation
                        && matches!(target.zone, ZoneName::Support | ZoneName::InnerCircle)
                })
            {
                use crate::model::ActivatedBehaviorHealing as Healing;
                if healing == Some(Healing::Unneutralize) {
                    self.instance_mut(&id)?.neutralized = false;
                    self.check_neutralization(&id)?;
                } else {
                    let severe = healing == Some(Healing::Severe);
                    let op = super::helpers::literal(json!({
                        "op":"removeDamage","kind":if severe {"severe"} else {"normal"},
                        "amount":if severe {1.0} else {js::MAX_SAFE_INTEGER},
                    }))?;
                    self.apply_ops(actor, instance_id, &[op], &[id])?;
                }
            }
            if let Some((id, generation, paid)) = hobbs_target
                && self.state.instances.get(&id).is_some_and(|target| {
                    target.entry_generation == generation && self.in_play(target)
                })
            {
                let op = super::helpers::literal(json!({
                    "op":"removeDamage","kind":"severe","amount":(paid / 3.0).floor(),"repair":false,
                }))?;
                self.apply_ops(actor, instance_id, &[op], &[id])?;
            }
            if let Some((spec, paid)) = variable_gain.as_ref() {
                let amount = self.variable_ability_op(spec, self.instance(instance_id)?, *paid)?;
                let ability = serde_json::to_value(spec.ability)
                    .map_err(|error| EngineError::Unrepresentable(format!("an ability name: {error}")))?;
                let op = super::helpers::literal(json!({
                    "op":"continuousAbility","ability":ability,"amount":super::participation::number(amount)?,"until":"endOfTurn",
                }))?;
                self.apply_ops(actor, instance_id, &[op], &[instance_id.to_owned()])?;
            }
            if let Some((id, generation)) = doctor_target {
                self.finish_doctor_standard_healing(actor, instance_id, id, generation)?;
            }
            if let Some((id, generation, amount)) = matheson_target
                && self.state.instances.get(&id).is_some_and(|card| {
                    card.entry_generation == generation && self.in_play(card)
                })
            {
                let op = super::helpers::literal(json!({
                    "op":"removeDamage","kind":"normal","amount":crate::model::JsNumber(amount),
                }))?;
                self.apply_ops(actor, instance_id, &[op], &[id])?;
            }
            Ok(())
        });
        self.context.current_source_action_id = previous;
        applied?;
        let card = self
            .state
            .instances
            .get(instance_id)
            .ok_or(EngineError::Invariant("an activation: the source"))?;
        let summary = format!(
            "{} uses {}'s ability.",
            self.name(actor),
            self.def(card)?.name
        );
        self.log("public", &summary, None)?;
        self.note_chance(actor, true)?;
        if self.state.pending_discard_retrieval.is_some()
            && super::activation_options::has_op(activated, "retrieveTopNamedDiscard")?
        {
            self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)?;
            return self.open_discard_retrieve_responses();
        }
        if self.state.pending.is_some() {
            self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)
        } else {
            self.after_action(actor, true)
        }
    }

        pub(super) fn nightwatch_tension_races(&self, actor: &str) -> EngineResult<Vec<String>> {
        let own = &faction(&self.state, actor)?.race;
        let mut races = Vec::new();
        for other in super::helpers::active_factions(&self.state) {
            if other.seat_id != actor && &other.race != own && !races.contains(&other.race) {
                races.push(other.race.clone());
            }
        }
        Ok(races)
    }

    // ts: Engine.finishActivate, pickTensionDestinationFaction and signedDelta
    /// `false` while a destination or the sign is still to be chosen and its prompt is raised.
    fn signed_tension_chosen(
        &mut self,
        actor: &str,
        instance_id: &str,
        target_id: Option<&str>,
        activated: &ActivatedBehavior,
        destination: Option<&str>,
    ) -> EngineResult<bool> {
        let card = self.instance(instance_id)?;
        let generation = card.entry_generation;
        if flag(activated.pick_tension_destination_faction) && destination.is_none()
            && let Some(target) = target_id
        {
            let from = self.target_seat(&[target], actor);
            let destinations: Vec<String> = self.turn_order().into_iter().filter(|seat| *seat != from).collect();
            match destinations.as_slice() {
                [] => return rejected("There is no legal destination faction."),
                [only] => {
                    let only = only.clone();
                    self.finish_activate_with_destination(
                        actor, instance_id, target_id, activated, None, None, None, Some(&only),
                    )?;
                    return Ok(false);
                }
                _ => {}
            }
            let mut options: Vec<Value> = destinations.iter()
                .map(|seat| json!({"id": format!("seat:{seat}"), "label": self.name(seat)}))
                .collect();
            let selection = Selection { target: Some(target.to_owned()), ..Selection::default() };
            self.action_opportunity_choices(actor, self.instance(instance_id)?, &mut options, &selection, Stage::Destination)?;
            let choice = self.choice(json!({
                "chooserSeat":actor,"kind":"tension-destination","optional":false,"visibility":"public",
                "prompt":"Choose the faction that tension is directed toward.",
                "publicPrompt":format!("{} is choosing a tension destination.", self.name(actor)),
                "options":options,"min":1,"max":1,
            }), super::helpers::literal(json!({
                "flow":"tension-destination","mode":"activate","instanceId":instance_id,"targetId":target,
            }))?)?;
            self.prompt(choice);
            return Ok(false);
        }
        if self.context.signed_amount.is_some() {
            return Ok(true);
        }
        let mut options = vec![json!({"id":"delta:+1","label":"+1"}), json!({"id":"delta:-1","label":"−1"})];
        let selection = Selection {
            target: target_id.map(str::to_owned),
            destination: destination.map(str::to_owned),
            ..Selection::default()
        };
        self.action_opportunity_choices(actor, self.instance(instance_id)?, &mut options, &selection, Stage::Sign)?;
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"signed-delta","optional":false,"visibility":"public",
            "prompt":"Choose +1 or −1.",
            "publicPrompt":format!("{} is choosing a signed amount.", self.name(actor)),
            "options":options,
            "min":1,"max":1,
        }), super::helpers::literal(json!({
            "flow":"signed-delta","instanceId":instance_id,"targetId":target_id.unwrap_or(""),"mode":"activate",
            "sourceGeneration":generation,"destinationFactionSeat":destination.unwrap_or(""),
        }))?)?;
        self.prompt(choice);
        Ok(false)
    }

    // ts: Engine.resolveOptionNative, the tension-destination and signed-delta answers of an activation
    pub(super) fn answer_signed_tension(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let instance_id = text("instanceId");
        let target = text("targetId");
        let target_id = (!target.is_empty()).then_some(target.as_str());
        let card = self.instance(&instance_id)?;
        let behavior = self.behavior(card)?.ok_or(EngineError::Invariant("a tension source behavior"))?;
        let activated = super::action_options::activated_of(&behavior).cloned()
            .ok_or(EngineError::Invariant("a tension source ability"))?;
        if pending.flow() == Some("tension-destination") {
            let seat = option.strip_prefix("seat:").unwrap_or(option).to_owned();
            return self.finish_activate_with_destination(actor, &instance_id, target_id, &activated, None, None, None, Some(&seat));
        }
        if resume.get("sourceGeneration").is_some_and(|generation| generation.as_i64() != Some(card.entry_generation)) {
            return rejected("That ability source changed.");
        }
        let amount = option.strip_prefix("delta:").and_then(|amount| amount.parse::<i64>().ok()).unwrap_or(0);
        let destination = text("destinationFactionSeat");
        self.context.signed_amount = Some(amount);
        let result = self.finish_activate_with_destination(
            actor, &instance_id, target_id, &activated, None, None, None,
            (!destination.is_empty()).then_some(destination.as_str()),
        );
        self.context.signed_amount = None;
        result
    }

    pub(super) fn signed_tension_pending(&self, pending: &PendingChoice) -> EngineResult<bool> {
        if !matches!(pending.flow(), Some("signed-delta" | "tension-destination"))
            || pending.resume.get("mode").and_then(Value::as_str) != Some("activate")
        {
            return Ok(false);
        }
        let Some(source) = pending.resume.get("instanceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id)) else { return Ok(false); };
        Ok(self.behavior(source)?.as_deref()
            .and_then(|behavior| super::action_options::activated_of(behavior))
            .is_some_and(super::activation_options::signed_tension))
    }

    fn prompt_nightwatch_tension_race(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        let generation = self.instance(source)?.entry_generation;
        let options: Vec<_> = self.nightwatch_tension_races(actor)?.iter()
            .map(|race| json!({"id":format!("race:{race}"),"label":race})).collect();
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":"Choose a race for your tension change.",
            "publicPrompt":format!("{} is choosing a tension destination.", self.name(actor)),
            "options":options,"min":1,"max":1,
        }), super::helpers::literal(json!({
            "flow":"activate-own-tension-race","instanceId":source,"generation":generation,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn nightwatch_tension_pending(&self, pending: &PendingChoice) -> EngineResult<bool> {
        if pending.flow() != Some("activate-own-tension-race")
            && !(pending.flow() == Some("signed-delta")
                && pending.resume.get("mode").and_then(Value::as_str) == Some("activate")
                && pending.resume.get("targetId").and_then(Value::as_str) == Some(""))
        {
            return Ok(false);
        }
        let Some(source) = pending.resume.get("instanceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id)) else { return Ok(false); };
        Ok(self.behavior(source)?.is_some_and(|behavior| behavior.id == "group.nightwatch-enforcers"))
    }

    pub(super) fn answer_nightwatch_tension(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source = pending.resume.get("instanceId").and_then(Value::as_str).ok_or(
            EngineError::Invariant("Nightwatch: an activation source"),
        )?;
        let card = self.instance(source)?;
        let race_choice = pending.flow() == Some("activate-own-tension-race");
        let generation_key = if race_choice { "generation" } else { "sourceGeneration" };
        if pending.resume.get(generation_key).and_then(Value::as_i64) != Some(card.entry_generation) {
            return rejected(if race_choice { "That group entry changed." } else { "That ability source changed." });
        }
        let behavior = self.behavior(card)?.ok_or(EngineError::Invariant("Nightwatch: a source behavior"))?;
        let ability = super::action_options::activated_of(&behavior)
            .ok_or(EngineError::Invariant("Nightwatch: a printed activation"))?;
        if !super::activation_options::nightwatch_tension(ability)
            || !self.shared_activation_available(actor, card, ability)?
        {
            return rejected("That card cannot use its ability.");
        }
        let destination = if race_choice { Some(option) } else {
            pending.resume.get("destinationFactionSeat").and_then(Value::as_str)
        }.and_then(|entry| entry.strip_prefix("race:"))
            .ok_or_else(|| EngineError::Rejected("That tension destination is not legal.".to_owned()))?;
        if !self.nightwatch_tension_races(actor)?.iter().any(|race| race == destination) {
            return rejected("That tension destination is not legal.");
        }
        if race_choice {
            let generation = card.entry_generation;
            let name = self.name(actor);
            let prompt = self.choice(json!({
                "chooserSeat":actor,"kind":"signed-delta","optional":false,"visibility":"public",
                "prompt":"Choose +2 or −2.","publicPrompt":format!("{name} is choosing a signed amount."),
                "options":[{"id":"delta:+2","label":"+2"},{"id":"delta:-2","label":"−2"}],
                "min":1,"max":1,
            }), super::helpers::literal(json!({
                "flow":"signed-delta","instanceId":source,"targetId":"","mode":"activate",
                "sourceGeneration":generation,"destinationFactionSeat":format!("race:{destination}"),
            }))?)?;
            self.prompt(prompt);
            return Ok(());
        }
        let delta = match option {
            "delta:+2" => 2,
            "delta:-2" => -2,
            _ => return rejected("Choose a legal signed amount."),
        };
        if self.action_banned(card, "activate:default")? {
            return rejected("That canceled ability cannot be repeated this turn.");
        }
        let summary = format!("{} uses {}'s ability.", self.name(actor), self.def(card)?.name);
        let ops = super::helpers::literal::<Vec<crate::model::EffectOp>>(json!([
            {"op":"adjustTensionFromTargetRace","amount":delta},
            {"op":"adjustUnrest","who":"actor","amount":1},
        ]))?;
        let action_id = self.begin_card_action(source, "activate:default")?;
        let previous = self.context.current_source_action_id.replace(action_id);
        let applied = self.apply_ops(actor, source, &ops, &[format!("seat:{actor}"), format!("race:{destination}")]);
        self.context.current_source_action_id = previous;
        applied?;
        self.log("public", &summary, None)?;
        self.note_chance(actor, true)?;
        if self.state.pending.is_some() {
            self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)
        } else {
            self.after_action(actor, true)
        }
    }

    fn finish_doctor_standard_healing(
        &mut self, actor: &str, source: &str, id: &str, generation: i64,
    ) -> EngineResult<()> {
        let Some(card) = self.state.instances.get(id) else { return Ok(()); };
        if card.entry_generation != generation || !self.in_play(card) {
            return Ok(());
        }
        let severe = card.neutralized && card.severe_damage > 0;
        let revive = card.neutralized && !severe;
        let op = super::helpers::literal(json!({
            "op": "removeDamage", "kind": if severe { "severe" } else { "normal" },
            "amount": if severe { 1_i64 } else { 9_007_199_254_740_991_i64 },
        }))?;
        self.apply_ops(actor, source, &[op], &[id.to_owned()])?;
        if revive {
            self.instance_mut(id)?.neutralized = false;
            self.check_neutralization(id)?;
        }
        Ok(())
    }

    fn inspection_activation_faction_options(
        &self, actor: &str, source: &CardInstance, activated: Supported<'_>,
    ) -> EngineResult<Vec<(String, String)>> {
        let mut options = Vec::new();
        for seat_id in self.turn_order() {
            let seat_ref = format!("seat:{seat_id}");
            if !self.unrest_requirement_met(actor, activated.ability, Some(&seat_ref))?
                || !self.activation_target_legal(actor, source, activated, None, Some(&seat_ref))?
            {
                continue;
            }
            let seat = faction(&self.state, &seat_id)?;
            let id = self.ambassador_card(seat).map_or(seat_ref, |card| card.id.clone());
            options.push((id, self.name(&seat_id)));
        }
        Ok(options)
    }

    /// The effects inside the ability's card action.
    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript signature")]
    fn activation_effects(
        &mut self,
        actor: &str,
        instance_id: &str,
        target_id: Option<&str>,
        activated: &ActivatedBehavior,
        variable_amount: Option<f64>,
        strength: Option<&StrengthChoice>,
        tension_destination: Option<&str>,
    ) -> EngineResult<()> {
        let within = self.continuity_kind(self.instance(instance_id)?)? == Some(ContinuityCardPolicy::Within);
        if super::activation_options::galen_storage_activation(activated) {
            return self.prompt_galen_store(actor, instance_id);
        }
        if super::activation_options::mothership_admission(activated) {
            let target = target_id.ok_or(EngineError::Invariant("Mothership: target fleet"))?;
            let source = self.instance(instance_id)?;
            let fleet = self.instance(target)?;
            let amount = self.mothership_chaos_cost(actor, source, fleet)?
                .ok_or_else(|| EngineError::Rejected("Choose a legal target.".to_owned()))?;
            let action = self.context.current_source_action_id.clone()
                .ok_or(EngineError::Invariant("Mothership: source action"))?;
            return self.prompt_mothership_payment(actor, instance_id, target, amount, &action);
        }
        if let Some(race) = activated.raise_tension_race.as_deref() {
            let causer = self.instance(instance_id)?.controller_seat.clone();
            self.raise_race_tension(actor, race, tension_destination, &causer)?;
        }
        if activated.self_damage_restore_floor.is_some() {
            let amount = variable_amount
                .ok_or(EngineError::Invariant("self damage: a chosen amount"))?;
            self.add_direct_damage(instance_id, amount)?;
            let op = serde_json::from_value(
                json!({ "op": "restoreAppliedInfluence", "amount": amount }),
            )
            .map_err(|error| {
                EngineError::Unrepresentable(format!("an influence restore op: {error}"))
            })?;
            self.apply_ops(actor, instance_id, &[op], &[])?;
        }
        if let Some(conversions) = activated.caste_conversions.as_ref()
            && let Some(target_id) = target_id
        {
            for conversion in conversions {
                let op = serde_json::from_value(
                    json!({ "op": "grantAbilityConversion", "conversion": conversion }),
                )
                .map_err(|error| {
                    EngineError::Unrepresentable(format!("an ability conversion op: {error}"))
                })?;
                self.apply_ops(actor, instance_id, &[op], &[target_id.to_owned()])?;
            }
        }
        if let Some(order) = activated.draw_keep_order.as_ref() {
            self.draw_to_keep(actor, instance_id, order.draw.0, order.keep.0)?;
        }
        if let Some(choice) = strength {
            if let Some(ActivatedBehaviorChosenConflictStrength::Object1(token)) = activated.chosen_conflict_strength.as_ref() {
                let spent = super::helpers::safe_integer(choice.paid, "a token payment")?;
                let source = self.instance_mut(instance_id)?;
                let counters = source.effect_counters.get_or_insert_default();
                let remaining = counters.get(&token.token).copied().unwrap_or(0) - spent;
                counters.insert(token.token.clone(), remaining)?;
                self.apply_chosen_strength(actor, instance_id, target_id, choice)?;
                if token.discard_when_empty != Some(false) && remaining == 0 {
                    self.remove_instance(instance_id, ZoneName::Discard)?;
                }
            } else if super::activation_options::crystal_cities_paid_strength(activated) {
                let contribution = StrengthChoice {
                    paid: (choice.paid / 3.0).floor(), role: choice.role.clone(), side_seat: choice.side_seat.clone(),
                };
                self.apply_chosen_strength(actor, instance_id, target_id, &contribution)?;
            } else if super::activation_options::assault_troops_paid_strength(activated) {
                let contribution = StrengthChoice {
                    paid: choice.paid * 2.0, role: choice.role.clone(), side_seat: choice.side_seat.clone(),
                };
                self.apply_chosen_strength(actor, instance_id, target_id, &contribution)?;
            } else {
                self.apply_chosen_strength(actor, instance_id, target_id, choice)?;
            }
        }
        if super::activation_options::rising_power_support(activated) {
            let conflict = self.state.conflicts.iter().find(|conflict| Some(conflict.id.as_str()) == target_id)
                .ok_or_else(|| EngineError::Rejected("Choose an initiated conflict.".to_owned()))?;
            let side = if conflict.multi_side { actor } else { conflict.initiator_seat.as_str() };
            let op = serde_json::from_value(json!({
                "op": "conflictStrength", "role": "support", "sideSeat": side, "amount": 5,
            })).map_err(|error| EngineError::Unrepresentable(format!("an agenda support op: {error}")))?;
            let conflict_ids = [conflict.id.clone()];
            self.apply_ops(actor, instance_id, &[op], &conflict_ids)?;
        }
        if super::activation_options::lochley_support(activated) {
            let conflict = self.state.conflicts.iter().find(|conflict| Some(conflict.id.as_str()) == target_id)
                .ok_or_else(|| EngineError::Rejected("Choose an initiated conflict.".to_owned()))?;
            let amount = super::helpers::safe_integer(
                self.effective_babylon_influence()?.0, "Lochley's Babylon support strength",
            )?;
            // `sideSeat: conflict.multiSide ? strengthChoice?.sideSeat : conflict.initiatorSeat`
            let side = if conflict.multi_side {
                strength.and_then(|choice| choice.side_seat.clone())
            } else {
                Some(conflict.initiator_seat.clone())
            };
            let mut op = json!({"op": "conflictStrength", "role": "support", "amount": amount});
            if let Some(side) = side
                && let Some(fields) = op.as_object_mut()
            {
                fields.insert("sideSeat".to_owned(), json!(side));
            }
            let op = serde_json::from_value(op)
                .map_err(|error| EngineError::Unrepresentable(format!("a Babylon support op: {error}")))?;
            let conflict_ids = [conflict.id.clone()];
            self.apply_ops(actor, instance_id, &[op], &conflict_ids)?;
        }
        if let Some(amount) = activated.target_sponsorship_allowance
            && js::truthy_number(amount.0)
            && let Some(target_id) = target_id
        {
            let target = self.instance(target_id)?;
            let controller = target.controller_seat.clone();
            let grant = FactionStateAssistantDiscounts {
                consumed: None,
                any_sponsor: Some(true),
                printed_extra: None,
                ambassador_id: target_id.to_owned(),
                generation: target.entry_generation,
                turn: self.state.turn,
                amount: super::helpers::safe_integer(amount.0, "a targeted sponsorship allowance")?,
                action_id: self.context.current_source_action_id.clone().ok_or(
                    EngineError::Invariant("a targeted sponsorship allowance needs a card action"),
                )?,
            };
            self.faction_mut(&controller)?
                .assistant_discounts
                .get_or_insert_with(Vec::new)
                .push(grant);
        }
        if let Some(spec) = activated.sustained_boost.as_ref() {
            self.start_sustained_boost(actor, instance_id, spec, target_id)?;
        }
        if super::activation_options::saboteurs_unrest_opposition(activated) {
            let conflict = self.state.conflicts.iter().find(|conflict| {
                Some(conflict.id.as_str()) == target_id
                    && conflict.status == crate::model::ConflictStateStatus::Initiated && !conflict.multi_side
            }).ok_or_else(|| EngineError::Rejected("Choose an opposable conflict.".to_owned()))?;
            let unrest = faction(&self.state, &conflict.initiator_seat)?.unrest;
            let amount = super::helpers::safe_integer(3.0 * unrest as f64, "Saboteurs opposition strength")?;
            let op = super::helpers::literal(json!({"op":"conflictStrength","role":"oppose","amount":amount}))?;
            let conflict_ids = [conflict.id.clone()];
            self.apply_ops(actor, instance_id, &[op], &conflict_ids)?;
        }
        if super::activation_options::war_fever_support(activated) {
            let (id, target) = self.war_fever_conflict_target(actor, target_id)
                .ok_or_else(|| EngineError::Rejected("That foreign conflict target changed.".to_owned()))?;
            let tension = self.tension_toward_seat(actor, target)?;
            let amount = super::helpers::safe_integer(tension, "War Fever support strength")?;
            let op = super::helpers::literal(json!({"op":"conflictStrength","role":"support","sideSeat":actor,"amount":amount}))?;
            self.apply_ops(actor, instance_id, &[op], &[id.to_owned()])?;
        }
        if super::activation_options::resupply_recovery(activated) {
            let selected = target_id.ok_or(EngineError::Invariant("Resupply Network: selected card"))?;
            self.move_zone(selected, ZoneName::Hand)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(selected)?;
            card.face_down = true;
            card.secret_key = format!("recovered-{serial}");
        }
        let targets: Vec<String> = if super::activation_options::resupply_recovery(activated) {
            Vec::new()
        } else if super::activation_options::abbut_conversion(activated) || flag(activated.ops_target_self) {
            vec![instance_id.to_owned()]
        } else if super::activation_options::deep_agent_draw_ban(activated)
            || super::activation_options::kullenbrak_event_gain(activated)
            || super::activation_options::abbut_inspection(activated)
            || super::activation_options::ranger_reveal_activation(activated)
            || super::activation_options::centauri_hand_top_activation(activated)
        {
            let target = target_id.ok_or_else(|| EngineError::Rejected("Choose an active faction.".to_owned()))?;
            vec![format!("seat:{}", self.target_seat(&[target], actor))]
        } else {
            target_id.map(str::to_owned).into_iter().collect()
        };
        if flag(activated.blank_participant_weapons)
            && let Some(conflict) = target_id
        {
            for weapon in self.participant_weapons(conflict)? {
                let op = serde_json::from_value(
                    json!({ "op": "suppressTextUntilEot", "anyCard": true }),
                )
                .map_err(|error| {
                    EngineError::Unrepresentable(format!("a suppression op: {error}"))
                })?;
                self.apply_ops(actor, instance_id, &[op], &[weapon])?;
            }
        }
        let source = self
            .state
            .instances
            .get(instance_id)
            .ok_or(EngineError::Invariant("an activation: the source"))?;
        // Without ops, `applyOps` still records a group source's targets.
        let kullenbrak_use = if super::activation_options::kullenbrak_event_gain(activated) {
            let id = target_id.ok_or_else(|| EngineError::Rejected("Choose an active faction.".to_owned()))?;
            Some(crate::model::CardInstanceActivationTargetUses {
                turn:self.state.turn, generation:source.entry_generation, seat_id:self.target_seat(&[id], actor),
            })
        } else {
            None
        };
        let replaces_sheridan = self.behavior(self.instance(instance_id)?)?.as_deref()
            .and_then(|behavior| behavior.character.as_ref())
            .is_some_and(|character| flag(character.replace_sheridan_reborn));
        if replaces_sheridan {
            self.replace_with_sheridan_reborn(actor)?;
        } else if super::activation_options::justin_mark_doubling(activated) {
            let marks = variable_amount.ok_or(EngineError::Invariant("Justin: a mark snapshot"))?;
            let op = super::helpers::literal(json!({"op":"addMark","mark":"shadow","amount":marks}))?;
            self.apply_ops(actor,instance_id,&[op],&targets)?;
        } else if super::activation_options::alwyn_fleet_damage(activated) {
            self.apply_alwyn_damage(actor, instance_id, target_id)?;
        } else if super::activation_options::tech_mage_recovery(activated) {
            self.prompt_mage_recovery(actor, instance_id)?;
        } else if super::activation_options::reprogram_activation(activated) {
            let moved = target_id.ok_or(EngineError::Invariant("Reprogramming Team: the moved aftermath"))?;
            let host = tension_destination.ok_or(EngineError::Invariant("Reprogramming Team: the new host"))?;
            self.apply_reprogram(moved, host)?;
        } else if super::activation_options::suarez_group_blank(activated) {
            // ts: Engine.applySpecialistAction, suarez
            let target = target_id.ok_or(EngineError::Invariant("Suarez: a target group"))?.to_owned();
            if !self.instance(&target)?.rotated {
                self.mark_rotated(&target)?;
            }
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let action_id = self.context.current_source_action_id.clone();
            let card = self.instance_mut(&target)?;
            let entry = crate::model::CardInstanceGroupSuppressions {
                id: format!("group-suppression-{serial}"),
                generation: card.entry_generation,
                rotation_sequence: card.rotation_sequence.unwrap_or(0),
                action_id,
                ready_cost: 3,
            };
            card.group_suppressions.get_or_insert_default().push(entry);
        } else if super::activation_options::species_draw(activated) {
            // ts: Engine.finishActivate, species-draw
            let mut species = 0;
            for name in self.non_aligned_species() {
                let mut member = false;
                for card in controlled(&self.state.instances, actor) {
                    member |= self.in_play(card) && self.is_species_member(card, name)?;
                }
                species += i64::from(member);
            }
            self.remove_instance(instance_id, ZoneName::Removed)?;
            let op = super::helpers::literal(json!({"op":"drawCards","amount":species}))?;
            self.apply_ops(actor, instance_id, &[op], &[])?;
        } else if super::activation_options::dagool_transfer(activated) {
            let target = target_id.ok_or(EngineError::Invariant("Dagool: a target"))?.to_owned();
            self.begin_dagool_transfer(actor, instance_id, &target)?;
        } else if super::activation_options::take_over_promotion(activated) {
            // ts: Engine.applySpecialistAction, mage-promotion
            let target = target_id.ok_or(EngineError::Invariant("We'll Take Over: a target"))?.to_owned();
            self.move_zone(&target, ZoneName::InnerCircle)?;
            self.instance_mut(&target)?.face_down = false;
        } else if super::activation_options::galens_staff(activated) {
            // ts: Engine.applySpecialistAction, staff
            let target = target_id.ok_or(EngineError::Invariant("Galen's Staff: a target"))?.to_owned();
            let host = self.instance(instance_id)?.attached_to.clone()
                .ok_or(EngineError::Invariant("Galen's Staff: a host"))?;
            self.remove_instance(instance_id, ZoneName::Removed)?;
            self.mark_neutralized(&host)?;
            self.instance_mut(&host)?.neutralized_at_turn = Some(self.state.turn);
            self.remove_instance(&target, ZoneName::Discard)?;
        } else if super::activation_options::darkness_shadow_transfer(activated) {
            // ts: Engine.applySpecialistAction, darkness
            let purge = super::helpers::literal(json!({"op":"purgeMark","mark":"shadow","amount":1}))?;
            self.apply_ops(actor, instance_id, &[purge], &targets)?;
            let gain = super::helpers::literal(json!({"op":"addMark","mark":"shadow","amount":1}))?;
            self.apply_ops(actor, instance_id, &[gain], &[instance_id.to_owned()])?;
        } else if super::activation_options::master_lost_rotation(activated) {
            let target = self.instance(target_id.ok_or(EngineError::Invariant("Master Manipulation: target"))?)?;
            if !self.master_lost_host(target)? || !self.can_rotate_card_for_cost(target)? {
                return rejected("That character cannot rotate.");
            }
            let op = super::helpers::literal(json!({"op":"rotateTargetIfReady","record":true}))?;
            self.apply_ops(actor, instance_id, &[op], &targets)?;
        } else if super::activation_options::servants_mark_search(activated) {
            self.finish_servants_deck_search(actor, instance_id)?;
        } else if let Some(kind) = activated.medical_service {
            self.apply_medical_service(actor, instance_id, kind)?;
        } else if super::activation_options::shadow_medallion_search(activated) {
            self.open_shadow_medallion_search(actor, instance_id)?;
        } else if super::activation_options::corps_father_search(activated) {
            self.begin_father_search(actor, instance_id)?;
        } else if super::activation_options::jacob_version_search(activated) {
            let target = target_id.ok_or(EngineError::Invariant("Jacob Redway: a target"))?.to_owned();
            self.begin_jacob_search(actor, instance_id, &target)?;
        } else if super::activation_options::promotion_buyout(activated) {
            let host = self.instance(instance_id)?.attached_to.clone()
                .ok_or(EngineError::Invariant("Now He's Ready: the host"))?;
            let seat = faction(&self.state, actor)?;
            let price = self.promotion_cost(seat, self.instance(&host)?, None)?;
            if let Some(error) = self.pay_influence(actor, price)? {
                return rejected(&error);
            }
            self.instance_mut(instance_id)?.ongoing_promotion = None;
            self.move_zone(instance_id, ZoneName::Hand)?;
            let card = self.instance_mut(instance_id)?;
            card.attached_to = None;
            card.face_down = true;
        } else if super::activation_options::unity_opposition(activated) {
            let conflict_id = target_id.ok_or(EngineError::Invariant("United We Stand: a conflict"))?.to_owned();
            let card = self.instance(instance_id)?;
            let amount = card.effect_counters.as_ref().and_then(|counters| counters.get("unity")).copied().unwrap_or(0);
            let id = format!("unity-{}", self.state.next_serial);
            let entry = super::helpers::literal(json!({
                "id": id, "sourceInstanceId": card.id, "sourceGeneration": card.entry_generation, "actorSeat": actor,
                "turn": self.state.turn, "cardActionId": self.context.current_source_action_id,
                "amount": amount, "role": "oppose", "contests": true,
            }))?;
            self.state.next_serial += 1;
            let conflict = self.state.conflicts.iter_mut().find(|c| c.id == conflict_id)
                .ok_or(EngineError::Invariant("United We Stand: the conflict"))?;
            conflict.strength_adjustments.get_or_insert_default().push(entry);
        } else if super::activation_options::nejokk_opposition(activated) {
            let strength = self.nejokk_conflict_strength(target_id)?
                .ok_or_else(|| EngineError::Rejected("Choose an opposable conflict.".to_owned()))?;
            let amount = super::helpers::safe_integer(strength, "Nejokk's opposition strength")?;
            let op = super::helpers::literal(json!({"op":"conflictStrength","role":"oppose","amount":amount}))?;
            self.apply_ops(actor, instance_id, &[op], &targets)?;
        } else if super::activation_options::milashi_suppression(activated) {
            let target = self.instance(target_id.ok_or_else(|| {
                EngineError::Rejected("Choose an opposing character.".to_owned())
            })?)?;
            let id = format!("participation-effect-{}", self.state.next_serial);
            let effect = super::helpers::literal(json!({
                "id":id,"kind":"suppress-opposition","sourceId":instance_id,
                "sourceGeneration":source.entry_generation,"sourceSeat":actor,"turn":self.state.turn,
                "targetId":target.id,"generation":target.entry_generation,"active":true,
                "actionId":self.ongoing_action_id(instance_id)?.ok_or(EngineError::Invariant("Milashi: card action"))?,
            }))?;
            self.state.next_serial += 1;
            self.state.participation_effects.get_or_insert_default().push(effect);
            self.record_benefit(json!({"kind":"participationEffect","seatId":actor,"amount":1,"ruleEffectId":id}))?;
        } else if super::activation_options::signed_tension(activated) {
            let amount = self.context.signed_amount.take()
                .ok_or(EngineError::Invariant("a signed tension amount"))?;
            let mut ops = Vec::new();
            for op in &activated.ops {
                let mut value = serde_json::to_value(op)
                    .map_err(|error| EngineError::Unrepresentable(format!("a tension op: {error}")))?;
                if let Some(fields) = value.as_object_mut() {
                    fields.insert("amount".to_owned(), json!(amount));
                }
                ops.push(super::helpers::literal::<crate::model::EffectOp>(value)?);
            }
            let mut targets = targets;
            if let Some(seat) = tension_destination {
                targets.push(if seat.starts_with("race:") { seat.to_owned() } else { format!("seat:{seat}") });
            }
            self.apply_ops(actor, instance_id, &ops, &targets)?;
        } else if !activated.ops.is_empty() || self.def(source)?.primary_type == CardType::Group {
            if within && flag(activated.discard_self) {
                self.remove_instance(instance_id, ZoneName::Discard)?;
            }
            self.apply_ops(actor, instance_id, &activated.ops, &targets)?;
        }
        // A Rising Power's support is applied by its own branch above, with the multi-side rule.
        if activated.optional_restore_up_to.is_some() {
            let amount = super::helpers::safe_integer(variable_amount.unwrap_or(0.0), "a restoration quantity")?;
            let op = super::helpers::literal(json!({"op": "restoreAppliedInfluence", "amount": amount}))?;
            self.apply_ops(actor, instance_id, &[op], &[])?;
        }
        if let Some(amount) = activated.fixed_reward_support
            && let Some(target) = target_id
            && !super::activation_options::rising_power_support(activated)
        {
            let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == target)
                .ok_or(EngineError::Invariant("a supported conflict is missing"))?;
            let side = if conflict.multi_side {
                strength.and_then(|choice| choice.side_seat.clone()).unwrap_or_else(|| actor.to_owned())
            } else {
                conflict.initiator_seat.clone()
            };
            let amount = super::helpers::safe_integer(amount.0, "reward support")?;
            let op = super::helpers::literal(json!({
                "op": "conflictStrength", "role": "support", "sideSeat": side, "amount": amount,
            }))?;
            self.apply_ops(actor, instance_id, &[op], &[target.to_owned()])?;
        }
        if let Some(counter) = activated.discard_when_counter_empty.as_deref()
            && self.instance(instance_id)?.effect_counters.as_ref()
                .and_then(|counters| counters.get(counter)).copied().unwrap_or(0) == 0
        {
            self.remove_instance(instance_id, ZoneName::Discard)?;
        }
        if let Some(entry) = kullenbrak_use {
            self.instance_mut(instance_id)?.activation_target_uses.get_or_insert_default().push(entry);
        }
        if flag(activated.discard_self) && !within {
            self.remove_instance(instance_id, ZoneName::Discard)?;
        }
        Ok(())
    }

    fn paid_conflict_strength(
        &mut self,
        actor: &str,
        source: &str,
        target: Option<&str>,
        choice: Option<&StrengthChoice>,
        spec: &crate::model::ActivatedBehaviorPaidConflictStrength,
        rotate: bool,
    ) -> EngineResult<bool> {
        let conflict = self.state.conflicts.iter().find(|conflict| {
            Some(conflict.id.as_str()) == target && conflict.status == crate::model::ConflictStateStatus::Initiated
        }).ok_or_else(|| EngineError::Rejected("Choose an active conflict.".to_owned()))?;
        let maximum = super::helpers::safe_integer(
            self.payment_spendable(faction(&self.state, actor)?)?.floor().max(0.0), "paid conflict strength",
        )?;
        let roles: Vec<_> = if conflict.multi_side {
            super::helpers::active_factions(&self.state).map(|seat| ("support", Some(seat.seat_id.as_str()))).collect()
        } else {
            let mut roles = vec![("support", Some(conflict.initiator_seat.as_str()))];
            if spec.support_only != Some(true) {
                roles.push(("oppose", None));
            }
            roles
        };
        let card = self.instance(source)?;
        if let Some(choice) = choice {
            if choice.paid.fract() != 0.0 || choice.paid < 0.0 || choice.paid > maximum as f64
                || !roles.iter().any(|(role, side)| *role == choice.role && *side == choice.side_seat.as_deref())
            {
                return rejected("That payment or side is no longer legal.");
            }
            guard(rotate && self.host_rotate_influence_cost(card)? > 0.0, "paid conflict strength: a rotation cost")?;
            if let Some(error) = self.pay_influence(actor, choice.paid)? {
                return rejected(&error);
            }
            return Ok(true);
        }
        let mut options = Vec::new();
        for (role, side) in roles {
            for paid in 0..=maximum {
                let points = (paid as f64 / spec.per_point.0).floor()
                    * spec.multiplier.map_or(1.0, |value| value.0);
                let (id, label) = match side {
                    Some(seat) => (
                        format!("{role}:{seat}:{paid}"),
                        format!("Apply {paid}: +{points} {role} for {}", self.name(seat)),
                    ),
                    None => (format!("{role}:{paid}"), format!("Apply {paid}: +{points} {role}")),
                };
                options.push(json!({"id":id,"label":label}));
            }
        }
        let generation = card.entry_generation;
        let conflict_id = conflict.id.clone();
        let pending = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":"Choose payment and conflict strength.",
            "publicPrompt":format!("{} is choosing payment and a side.", self.name(actor)),
            "options":options,"min":1,"max":1,
        }),super::helpers::literal(json!({
            "flow":"activated-conflict-strength","instanceId":source,"generation":generation,"conflictId":conflict_id,
        }))?)?;
        self.prompt(pending);
        Ok(false)
    }

    // ts: the activate-own-tension-race answer of Engine.resolveOptionNative
    pub(super) fn finish_tension_destination(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That group entry changed.".to_owned());
        let source = pending.resume.get("instanceId").and_then(Value::as_str).ok_or_else(changed)?;
        let card = self.state.instances.get(source).filter(|card| {
            Some(card.entry_generation) == pending.resume.get("generation").and_then(Value::as_i64)
        }).ok_or_else(changed)?;
        let behavior = self.behavior(card)?.ok_or_else(changed)?;
        let activated = super::action_options::activated_of(&behavior)
            .filter(|rule| behavior.id == "agenda.finish-the-war"
                && rule.raise_tension_race.as_deref() == Some("Human"))
            .ok_or_else(changed)?.clone();
        let destination = option.strip_prefix("race:").ok_or_else(|| {
            EngineError::Rejected("That racial tension destination changed.".to_owned())
        })?;
        let checkpoint = self.context.command_checkpoint.as_deref().cloned()
            .unwrap_or_else(|| (*self.state).clone());
        let result = self.finish_activate_with_destination(
            actor, source, None, &activated, None, None, None, Some(destination),
        );
        if matches!(&result, Err(EngineError::Unsupported(_))) {
            *self.state = checkpoint;
        }
        result
    }

    // ts: the chosenConflictStrength prompt and check of Engine.finishActivate
    /// `false` when the strength is still to be chosen and the prompt has been raised.
    /// Only a fixed amount is translated.
    fn conflict_strength_chosen(
        &mut self,
        actor: &str,
        instance_id: &str,
        target_id: Option<&str>,
        activated: &ActivatedBehavior,
        spec: &ActivatedBehaviorChosenConflictStrength,
        choice: Option<&StrengthChoice>,
    ) -> EngineResult<bool> {
        let Some(conflict) = self.state.conflicts.iter().find(|conflict| {
            Some(conflict.id.as_str()) == target_id
                && conflict.status == crate::model::ConflictStateStatus::Initiated
        }) else {
            return rejected("Choose an active conflict.");
        };
        let card = self.instance(instance_id)?;
        let token_spec = match spec {
            ActivatedBehaviorChosenConflictStrength::Object1(token) => Some(token),
            ActivatedBehaviorChosenConflictStrength::Object0(_) => None,
        };
        let token_strength = token_spec.is_some();
        // ts: a fixed amount, or a token spec with spendAll, must spend exactly the maximum.
        let exact = token_spec.is_none_or(|token| token.spend_all == Some(true));
        let maximum = match spec {
            ActivatedBehaviorChosenConflictStrength::Object0(fixed) => {
                match &fixed.amount {
                    ActivatedBehaviorChosenConflictStrengthObject0Amount::Number(amount) => amount.0,
                    ActivatedBehaviorChosenConflictStrengthObject0Amount::Literal(
                        ActivatedBehaviorChosenConflictStrengthObject0AmountLiteral::InfluenceGap,
                    ) => {
                        let reader = self.reader();
                        let mut highest = 0.0;
                        for seat in super::helpers::active_factions(&self.state) {
                            highest = js::max(highest, reader.effective_influence_rating(seat)?);
                        }
                        highest - reader.effective_influence_rating(faction(&self.state, actor)?)?
                    }
                }
            }
            ActivatedBehaviorChosenConflictStrength::Object1(token) => {
                card.effect_counters.as_ref().and_then(|counters| counters.get(&token.token))
                    .copied().unwrap_or(0).max(0) as f64
            }
        };
        let roles: Vec<(&str, Option<String>)> = if super::activation_options::underground_leader_opposition(activated) {
            if conflict.multi_side {
                return rejected("Choose an opposable conflict.");
            }
            vec![("oppose", None)]
        } else if conflict.multi_side {
            super::helpers::active_factions(&self.state)
                .map(|seat| ("support", Some(seat.seat_id.clone())))
                .collect()
        } else {
            vec![
                ("support", Some(conflict.initiator_seat.clone())),
                ("oppose", None),
            ]
        };
        if let Some(choice) = choice {
            if (exact && choice.paid != maximum)
                || (token_strength && (choice.paid.fract() != 0.0 || choice.paid < 0.0 || choice.paid > maximum))
                || !roles
                    .iter()
                    .any(|(role, side)| *role == choice.role && *side == choice.side_seat)
            {
                return rejected("That amount or side is no longer legal.");
            }
            return Ok(true);
        }
        let amount = super::helpers::safe_integer(maximum, "a chosen strength")?;
        let minimum = if exact { amount } else { 0 };
        let mut options = Vec::new();
        for (role, side) in &roles {
            for amount in minimum..=amount {
                options.push(match side {
                    Some(seat) => json!({
                        "id": format!("{role}:{seat}:{amount}"),
                        "label": format!("+{amount} {role} for {}", self.name(seat)),
                    }),
                    None => json!({
                        "id": format!("{role}:{amount}"),
                        "label": format!("+{amount} {role}"),
                    }),
                });
            }
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("activated-conflict-strength"));
        resume.insert("instanceId".to_owned(), json!(instance_id));
        resume.insert("generation".to_owned(), json!(card.entry_generation));
        resume.insert("conflictId".to_owned(), json!(conflict.id));
        if let Some(choice_id) = activated.choice_id.as_deref() {
            resume.insert("choiceId".to_owned(), json!(choice_id));
        }
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose conflict strength and a side.",
            "publicPrompt": format!("{} is choosing conflict strength.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(false)
    }

    // ts: the chosenConflictStrength effect of Engine.finishActivate
    fn apply_chosen_strength(
        &mut self,
        actor: &str,
        instance_id: &str,
        target_id: Option<&str>,
        choice: &StrengthChoice,
    ) -> EngineResult<()> {
        let mut op = json!({ "op": "conflictStrength", "role": choice.role, "amount": choice.paid });
        if let Some(side) = &choice.side_seat
            && let Some(fields) = op.as_object_mut()
        {
            fields.insert("sideSeat".to_owned(), json!(side));
        }
        let op = serde_json::from_value(op).map_err(|error| {
            EngineError::Unrepresentable(format!("a conflict strength op: {error}"))
        })?;
        let targets: Vec<String> = target_id.map(str::to_owned).into_iter().collect();
        self.apply_ops(actor, instance_id, &[op], &targets)
    }

    // ts: the selfDamageRestoreFloor prompt and check of Engine.finishActivate
    /// `false` when the amount is still to be chosen and the prompt has been raised.
    fn self_damage_chosen(
        &mut self,
        actor: &str,
        instance_id: &str,
        floor: f64,
        amount: Option<f64>,
    ) -> EngineResult<bool> {
        let card = self
            .state
            .instances
            .get(instance_id)
            .ok_or(EngineError::Invariant("an activation: the source"))?;
        let definition = self.def(card)?;
        let military = self
            .reader()
            .current_ability(card, &definition, AbilityName::Military)?;
        let applied = faction(&self.state, actor)?.applied_influence as f64;
        let maximum = js::max(0.0, js::min(applied, (military - floor).floor()));
        if let Some(amount) = amount {
            if amount.fract() != 0.0 || amount < 0.0 || amount > maximum {
                return rejected("That damage/restoration amount is no longer legal.");
            }
            return Ok(true);
        }
        let maximum = super::helpers::safe_integer(maximum, "a restore maximum")?;
        let generation = card.entry_generation;
        let options: Vec<Value> = (0..=maximum)
            .map(|n| {
                json!({ "id": n.to_string(), "label": format!("Apply {n} damage; restore {n} influence") })
            })
            .collect();
        let turn = self.state.turn;
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": format!("Choose damage to apply and equal spent influence to restore (0-{maximum})."),
            "publicPrompt": format!("{} is choosing damage and restored influence.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("location-damage-restore"));
        resume.insert("sourceId".to_owned(), json!(instance_id));
        resume.insert("generation".to_owned(), json!(generation));
        resume.insert("turn".to_owned(), json!(turn));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(false)
    }

    // ts: the drawKeepOrder branch of Engine.finishActivate
    fn draw_to_keep(
        &mut self,
        actor: &str,
        source_id: &str,
        draw: f64,
        keep: f64,
    ) -> EngineResult<()> {
        let mut drawn = Vec::new();
        let mut options = Vec::new();
        for id in self.draw_for_effect(actor, source_id, draw)? {
            let card = self
                .state
                .instances
                .get(&id)
                .ok_or(EngineError::Invariant("a drawn card"))?;
            drawn.push(json!({
                "id": card.id,
                "generation": card.entry_generation,
                "key": card.secret_key,
            }));
            options.push(json!({ "id": card.id, "label": self.def(card)?.name }));
        }
        let keep = super::helpers::safe_integer(keep, "drawKeepOrder.keep")?;
        let turn = self.state.turn;
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "chooser",
            "prompt": "Keep one of the five drawn cards; return the other four in their original order.",
            "publicPrompt": format!("{} is choosing which drawn card to keep.", self.name(actor)),
            "options": options,
            "min": keep,
            "max": keep,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("location-draw-keep"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("turn".to_owned(), json!(turn));
        resume.insert("drawn".to_owned(), Value::Array(drawn));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.startSustainedBoost
    /// A boost of a target, the actor's ambassador or every card of one name, with an
    /// assistant's bonuses. The kinds that other pipelines read are refused.
    pub(crate) fn start_sustained_boost(
        &mut self,
        actor: &str,
        source_id: &str,
        spec: &SustainedBoostSpec,
        target_id: Option<&str>,
    ) -> EngineResult<()> {
        let abilities: Vec<AbilityName> = match spec.kind {
            SustainedBoostSpecKind::SourceMilitary => vec![AbilityName::Military],
            SustainedBoostSpecKind::SourcePsi => vec![AbilityName::Psi],
            SustainedBoostSpecKind::Ability => vec![spec.ability.ok_or(
                EngineError::Invariant("a sustained ability boost: its ability"),
            )?],
            SustainedBoostSpecKind::Intrigue => vec![AbilityName::Intrigue],
            SustainedBoostSpecKind::All => vec![
                AbilityName::Diplomacy,
                AbilityName::Intrigue,
                AbilityName::Psi,
                AbilityName::Leadership,
            ],
            SustainedBoostSpecKind::Nonzero => super::participation::ABILITIES.to_vec(),
            // These two return before any ability changes.
            SustainedBoostSpecKind::SuppressStrife | SustainedBoostSpecKind::SheridanMarks => Vec::new(),
            // TypeScript's fallback ability.
            SustainedBoostSpecKind::ReadyLock | SustainedBoostSpecKind::Pacification => vec![AbilityName::Intrigue],
        };
        let source = self
            .state
            .instances
            .get(source_id)
            .ok_or(EngineError::Invariant("an activation: the source"))?;
        if source.sustained_ability.as_ref().is_some_and(|boost| {
            boost.spec.while_rotated == Some(true)
                && !self.state.source_actions.iter().flatten().any(|action| {
                    action.boost.as_ref().is_some_and(|b| b.id == boost.id)
                        && action.preserved
                        && !action.canceled
                })
        }) {
            self.stop_sustained_ability(source_id)?;
        }
        let recipients = self.boost_recipients(actor, spec, target_id)?;
        let id = format!("sustained-ability-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let source = self
            .state
            .instances
            .get_mut(source_id)
            .ok_or(EngineError::Invariant("an activation: the source"))?;
        let generation = source.entry_generation;
        let boost = CardActionRecordBoost {
            id: id.clone(),
            generation,
            spec: spec.clone(),
            targets: recipients.clone(),
        };
        source.sustained_ability = Some(Box::new(boost.clone()));
        // `latestCardAction`
        let mut latest = None;
        if let Some(action) = self
            .state
            .source_actions
            .iter_mut()
            .flatten()
            .rev()
            .find(|action| action.source_id == source_id && action.generation == generation)
        {
            action.boost = Some(boost);
            latest = Some(action.id.clone());
        }
        if spec.kind == SustainedBoostSpecKind::SheridanMarks {
            return Ok(());
        }
        // ts: Engine.startSustainedBoost, suppressStrife: an action grant per target
        if spec.kind == SustainedBoostSpecKind::SuppressStrife {
            let Some(action_id) = latest else {
                return Err(EngineError::Rejected(
                    "A sustained damage modifier requires an authoritative source action.".to_owned(),
                ));
            };
            let turn = self.state.turn;
            let grants = self.state.action_grants.get_or_insert_with(Vec::new);
            for recipient in &recipients {
                grants.push(crate::model::ActionGrant {
                    action_id: action_id.clone(),
                    target_id: recipient.id.clone(),
                    generation: recipient.generation,
                    turn,
                    kind: crate::model::ActionGrantKind::SuppressStrife,
                    sustain_action_id: Some(id.clone()),
                    amount: None,
                    ability: None,
                    seat_id: None,
                });
            }
            return Ok(());
        }
        let source = self
            .state
            .instances
            .get(source_id)
            .ok_or(EngineError::Invariant("an activation: the source"))?;
        let amount = match spec.kind {
            SustainedBoostSpecKind::SourceMilitary | SustainedBoostSpecKind::SourcePsi => {
                let ability = if spec.kind == SustainedBoostSpecKind::SourceMilitary {
                    AbilityName::Military
                } else {
                    AbilityName::Psi
                };
                let definition = self.def(source)?;
                Some(self.reader().current_ability(source, &definition, ability)?)
            }
            SustainedBoostSpecKind::Ability
            | SustainedBoostSpecKind::Intrigue
            | SustainedBoostSpecKind::All
            | SustainedBoostSpecKind::Nonzero
            | SustainedBoostSpecKind::SuppressStrife
            | SustainedBoostSpecKind::ReadyLock
            | SustainedBoostSpecKind::SheridanMarks
            | SustainedBoostSpecKind::Pacification => spec.amount.map(|amount| amount as f64),
        };
        let action_id = self.ongoing_action_id(source_id)?;
        for recipient in &recipients {
            let target = self
                .state
                .instances
                .get(&recipient.id)
                .ok_or(EngineError::Invariant("a sustained boost: its target"))?;
            // `targetAmount`, read once, before this recipient's abilities change.
            let target_amount = if let Some(mark) = spec.source_faction_mark_amount {
                Some(self.faction_mark_total(faction(&self.state, actor)?, mark)?)
            } else if let Some(mark) = spec.target_mark_amount {
                Some(self.mark_total(target, mark)?)
            } else if spec.target_half_psi == Some(true) {
                let definition = self.def(target)?;
                let psi = self
                    .reader()
                    .current_ability(target, &definition, AbilityName::Psi)?;
                // `roundUpFraction(psi, 2)`
                Some((psi / 2.0).ceil())
            } else {
                amount
            };
            let mut named = abilities.clone();
            if spec.existing_abilities_only == Some(true) {
                let definition = self.def(target)?;
                let printed = &definition.printed_abilities;
                let character = definition.primary_type == CardType::Character;
                named = super::participation::ABILITIES
                    .into_iter()
                    .filter(|ability| match ability {
                        AbilityName::Diplomacy => printed.diplomacy.is_some(),
                        AbilityName::Intrigue => printed.intrigue.is_some(),
                        AbilityName::Psi => printed.psi.is_some(),
                        AbilityName::Leadership => printed.leadership.is_some() || character,
                        AbilityName::Military => printed.military.is_some(),
                    })
                    .collect();
            }
            for ability in named {
                let target = self
                    .state
                    .instances
                    .get(&recipient.id)
                    .ok_or(EngineError::Invariant("a sustained boost: its target"))?;
                if spec.kind == SustainedBoostSpecKind::Nonzero {
                    let definition = self.def(target)?;
                    if self
                        .reader()
                        .current_ability(target, &definition, ability)?
                        <= 0.0
                    {
                        continue;
                    }
                }
                // `spec.abilityAmounts?.[ability] ?? targetAmount`
                let listed = spec
                    .ability_amounts
                    .as_ref()
                    .and_then(|amounts| match ability {
                        AbilityName::Diplomacy => amounts.diplomacy,
                        AbilityName::Intrigue => amounts.intrigue,
                        AbilityName::Psi => amounts.psi,
                        AbilityName::Leadership => amounts.leadership,
                        AbilityName::Military => amounts.military,
                    });
                let value = listed.map(|value| value as f64).or(target_amount).ok_or(
                    EngineError::Unsupported("startSustainedBoost: a boost without an amount"),
                )?;
                if value <= 0.0 || self.host_blocks_ability_increases(target)? {
                    continue;
                }
                let assistant = spec.assistant == Some(true);
                let family = if spec.assistant_printed_bonus == Some(true)
                    && ability == AbilityName::Diplomacy
                {
                    Some("assistant-printed-bonus".to_owned())
                } else {
                    assistant.then(|| "assistant".to_owned())
                };
                let modifier = ContinuousMod {
                    assistant_printed_extra: spec
                        .assistant_printed_extra
                        .filter(|_| assistant && ability != AbilityName::Psi),
                    card_action_id: action_id.clone(),
                    after_modifiers: None,
                    family,
                    requires_existing_psi: None,
                    sustain_action_id: Some(id.clone()),
                    source_generation: Some(generation),
                    ability,
                    amount: super::helpers::safe_integer(value, "a boost amount")?,
                    until: if spec.while_rotated == Some(true) {
                        ContinuousModUntil::WhileSourceRotated
                    } else {
                        ContinuousModUntil::EndOfTurn
                    },
                    source_id: source_id.to_owned(),
                    creates_psi: false,
                    per_mark: None,
                    per_mark_amount: None,
                };
                self.state
                    .instances
                    .get_mut(&recipient.id)
                    .ok_or(EngineError::Invariant("a sustained boost: its target"))?
                    .continuous
                    .push(modifier);
            }
        }
        if spec.neutralize_source_with_target == Some(true)
            && recipients.iter().any(|recipient| {
                self.state
                    .instances
                    .get(&recipient.id)
                    .is_some_and(|target| target.neutralized)
            })
        {
            self.mark_neutralized(source_id)?;
            self.neutralize_fleet_leaders(source_id)?;
        }
        Ok(())
    }

    /// The cards a sustained boost applies to, in TypeScript's order.
    fn boost_recipients(
        &self,
        actor: &str,
        spec: &SustainedBoostSpec,
        target_id: Option<&str>,
    ) -> EngineResult<Vec<IdGeneration>> {
        let reference = |card: &CardInstance| IdGeneration {
            id: card.id.clone(),
            generation: card.entry_generation,
        };
        if spec.actor_ambassador == Some(true) {
            let ambassador = self
                .ambassador_card(faction(&self.state, actor)?)
                .ok_or(EngineError::Unsupported(
                    "startSustainedBoost: a missing ambassador",
                ))?;
            return Ok(vec![reference(ambassador)]);
        }
        if let Some(name) = spec.all_named.as_deref().filter(|name| !name.is_empty()) {
            let mut named = Vec::new();
            for card in self.state.instances.values() {
                if self.in_play(card) && self.def(card)?.name == name {
                    named.push(reference(card));
                }
            }
            return Ok(named);
        }
        let target = target_id
            .and_then(|id| self.state.instances.get(id))
            .ok_or(EngineError::Invariant("a sustained boost: its target"))?;
        Ok(vec![reference(target)])
    }

    // ts: payWithPolicy (final-payments.ts), through Engine.payInfluence, during an action
    /// A seat applies its own influence for an ability. Credit chips, corporate debts,
    /// corporations and copied events are refused. Returns TypeScript's error message.
    pub(crate) fn pay_activation_influence(
        &mut self,
        actor: &str,
        amount: f64,
    ) -> EngineResult<Option<String>> {
        self.pay_action_influence(actor, amount, false)
    }

    // ts: Engine.payDevelopmentInfluence, for native promotion during the Action round.
    pub(super) fn pay_development_influence(
        &mut self,
        actor: &str,
        amount: f64,
    ) -> EngineResult<Option<String>> {
        self.pay_action_influence(actor, amount, true)
    }

    fn pay_action_influence(
        &mut self,
        actor: &str,
        amount: f64,
        development: bool,
    ) -> EngineResult<Option<String>> {
        if self.context.copied_payment_bypass {
            return self.pay_activation_with_policy(actor, amount, development);
        }
        if self.copied_event_payment().is_some_and(|active| active.copy.actor == actor) {
            return self.apply_copied_application(actor, amount, None);
        }
        let before = self.state.payment_receipts.as_ref().map_or(0, Vec::len);
        let error = self.pay_activation_with_policy(actor, amount, development)?;
        if error.is_none() {
            let paid = self.paid_since(actor, before);
            self.note_event_application(actor, paid, 0);
        }
        Ok(error)
    }

    /// The actor's payment receipts from index `before` on.
    pub(crate) fn paid_since(&self, actor: &str, before: usize) -> i64 {
        self.state
            .payment_receipts
            .iter()
            .flatten()
            .skip(before)
            .filter(|payment| payment.actor == actor)
            .map(|payment| payment.amount)
            .sum()
    }

    // ts: Engine.noteEventApplication
    /// What the paying event's controller actually applied to it.
    pub(crate) fn note_event_application(&mut self, actor: &str, amount: i64, entry: i64) {
        let Some(paying) = self.context.event_payment_source.as_ref() else {
            return;
        };
        let (id, generation) = (paying.id.clone(), paying.generation);
        let Some(source) = self.state.instances.get_mut(&id) else {
            return;
        };
        if source.controller_seat != actor || source.entry_generation != generation {
            return;
        }
        let mut row = source
            .event_application_actual
            .take()
            .filter(|row| row.generation == source.entry_generation)
            .unwrap_or_else(|| {
                Box::new(crate::model::CardInstanceEventApplicationActual {
                    generation: source.entry_generation,
                    amount: 0,
                    entry_amount: 0,
                })
            });
        row.amount += amount;
        row.entry_amount += entry;
        source.event_application_actual = Some(row);
    }

    // ts: payWithPolicy (final-payments.ts)
    fn pay_activation_with_policy(
        &mut self,
        actor: &str,
        amount: f64,
        development: bool,
    ) -> EngineResult<Option<String>> {
        let apply = if development {
            super::payments::apply_development_influence
        } else {
            super::payments::apply_influence
        };
        let hooks = self.final_payment_hooks();
        let context = self.context.character_payment_context.clone();
        faction(&self.state, actor)?;
        if hooks
            .current_actor
            .as_deref()
            .is_none_or(|current| current.is_empty())
        {
            let seat = self.activation_payer(actor)?;
            return apply(seat, amount);
        }
        if !amount.is_finite() || amount < 0.0 {
            return Ok(Some(
                "Influence costs must be finite and nonnegative.".to_owned(),
            ));
        }
        if amount == 0.0 {
            return Ok(None);
        }
        let sequence = self.state.sequence;
        let event_source = self.context.event_payment_source.clone();
        let current = hooks.current_actor.as_deref() == Some(actor);
        // Receipt numbering of this application, which keys its rule choices.
        let application = self.state.payment_receipts.as_ref().map_or(0, Vec::len);
        let mut remaining = crate::model::JsNumber(amount)
            .to_safe_integer()
            .ok_or_else(|| EngineError::Unrepresentable(format!("a payment {amount}")))?;
        let mut discount = 0;
        if let Some(context) = context.as_ref().filter(|context| context.actor == actor)
            && self.payment_character(Some(context)).is_some()
        {
            let mut at = self.state.character_payments.iter().flatten().position(|row| row.key == context.key);
            let chips = self.payment_chips(Some(context))?;
            if at.is_none() && !chips.is_empty() {
                let rows = self.state.character_payments.get_or_insert_default();
                at = Some(rows.len());
                rows.push(crate::model::CharacterPayments {
                    key: context.key.clone(), actor: actor.to_owned(), card_id: context.card_id.clone(),
                    generation: context.generation, remaining: 0,
                });
                for source in chips {
                    let parts = vec![serde_json::json!(context.key), serde_json::json!(application), serde_json::json!(remaining)];
                    let options = vec![
                        serde_json::json!({"id":"keep","label":"Keep Credit Chip"}),
                        serde_json::json!({"id":"discard","label":"Discard Credit Chip: reduce this character action's cost by 2"}),
                    ];
                    if self.continuity_rule_decision(actor, &source, "credit-chip", parts, options, false)?.as_deref() == Some("discard") {
                        self.remove_instance(&source, ZoneName::Discard)?;
                        if let Some(row) = self.state.character_payments.iter_mut().flatten().find(|row| row.key == context.key) {
                            row.remaining += 2;
                        }
                    }
                }
            }
            // shortcut: no surcharge floor (paymentCardEntry is unported); card entry never pays through a chip here.
            if let Some(row) = at.and_then(|at| self.state.character_payments.as_mut()?.get_mut(at)) {
                discount = remaining.min(row.remaining);
                row.remaining -= discount;
                remaining -= discount;
            }
        }
        // (payer, amount, settled debt, reimbursement source)
        let mut plans: Vec<PlannedPayment> = Vec::new();
        if self.state.phase == PhaseName::Action && current {
            for debt in self.state.corporate_debts.clone().unwrap_or_default() {
                if debt.lender != actor || debt.settled || debt.turn >= self.state.turn || debt.amount > remaining {
                    continue;
                }
                let payer = self.state.factions.iter().any(|f| f.seat_id == debt.borrower && !f.eliminated);
                if !payer || !self.state.instances.contains_key(&debt.source_id)
                    || self.payment_available(&debt.borrower, development, &plans)? < debt.amount
                {
                    continue;
                }
                let parts = vec![serde_json::json!(debt.id), serde_json::json!(application), serde_json::json!(remaining)];
                let options = vec![
                    serde_json::json!({"id":"later","label":"Keep the future reimbursement requirement"}),
                    serde_json::json!({"id":"require","label":format!("Require the agreed {} influence for this action", debt.amount)}),
                ];
                if self.continuity_rule_decision(actor, &debt.source_id, "corporation-require", parts, options, false)?.as_deref() != Some("require") {
                    continue;
                }
                remaining -= debt.amount;
                plans.push((debt.borrower, debt.amount, Some(debt.id), None));
            }
        }
        let corporation = if current {
            self.payment_corporation(actor, context.as_ref())?
                .map(|card| (card.id.clone(), card.entry_generation))
        } else {
            None
        };
        let refused = |source: &str| EngineError::Refused(Box::new(super::error::PaymentRefusal {
            actor: actor.to_owned(),
            source_id: source.to_owned(),
            event_id: event_source.as_ref().map(|event| event.id.clone()),
        }));
        if let Some((source, source_generation)) = corporation.as_ref() {
            let mut considered: Vec<String> = Vec::new();
            for n in 0..self.state.factions.len() {
                if remaining <= 0 {
                    break;
                }
                let own = self.payment_available(actor, development, &plans)?;
                let mut options = Vec::new();
                if own >= remaining {
                    options.push(serde_json::json!({"id":"self","label":format!("Apply the remaining {remaining} influence yourself")}));
                }
                let mut others = Vec::new();
                for f in &self.state.factions {
                    if f.seat_id == actor || f.eliminated || considered.contains(&f.seat_id) {
                        continue;
                    }
                    let free = self.payment_available(&f.seat_id, development, &plans)?;
                    if free <= 0 {
                        continue;
                    }
                    others.push(f.seat_id.clone());
                    for quantity in 1..=remaining.min(free) {
                        let id = serde_json::to_string(&(&f.seat_id, quantity))
                            .map_err(|error| EngineError::Unrepresentable(format!("a payment option: {error}")))?;
                        options.push(serde_json::json!({"id":id,"label":format!("Ask {} to apply {quantity} influence", f.display_name)}));
                    }
                }
                if options.is_empty() {
                    return Err(refused(source));
                }
                let parts = vec![serde_json::json!(application), serde_json::json!(n), serde_json::json!(remaining), serde_json::json!(considered)];
                let chosen = self.continuity_rule_decision(actor, source, "corporation-request", parts, options, false)?;
                let Some(chosen) = chosen.filter(|chosen| chosen != "self") else {
                    break;
                };
                let (payer, quantity): (String, i64) = serde_json::from_str(&chosen)
                    .map_err(|error| EngineError::Unrepresentable(format!("a payment option: {error}")))?;
                if !others.contains(&payer) || quantity < 1
                    || quantity > remaining.min(self.payment_available(&payer, development, &plans)?)
                {
                    return Ok(Some("That foreign payment changed.".to_owned()));
                }
                considered.push(payer.clone());
                let parts = vec![serde_json::json!(application), serde_json::json!(n), serde_json::json!(actor), serde_json::json!(quantity)];
                let options = vec![
                    serde_json::json!({"id":"decline","label":"Decline to apply influence"}),
                    serde_json::json!({"id":"gift","label":format!("Apply {quantity} influence without reimbursement")}),
                    serde_json::json!({"id":"require","label":format!("Apply {quantity} influence, requiring exact future reimbursement")}),
                ];
                let answer = self.continuity_rule_decision(&payer, source, "corporation-willing", parts, options, false)?;
                let required = answer.as_deref() == Some("require");
                if !required && answer.as_deref() != Some("gift") {
                    continue;
                }
                if required {
                    let parts = vec![serde_json::json!(application), serde_json::json!(n), serde_json::json!(payer), serde_json::json!(quantity)];
                    let options = vec![
                        serde_json::json!({"id":"decline","label":"Decline that reimbursement requirement"}),
                        serde_json::json!({"id":"accept","label":format!("Accept the future {quantity} influence requirement")}),
                    ];
                    if self.continuity_rule_decision(actor, source, "corporation-permission", parts, options, false)?.as_deref() != Some("accept") {
                        continue;
                    }
                }
                plans.push((payer, quantity, None, required.then(|| (source.clone(), *source_generation))));
                remaining -= quantity;
            }
        }
        if self.payment_available(actor, development, &plans)? < remaining {
            if let Some((source, _)) = corporation.as_ref() {
                return Err(refused(source));
            }
            return Ok(Some("Not enough influence after the willing payments.".to_owned()));
        }
        if remaining > 0 {
            plans.push((actor.to_owned(), remaining, None, None));
        }
        for (payer, paid, debt, loan) in plans {
            let entry = self.activation_payer(&payer)?;
            let before_applied = entry.applied_influence;
            let before_temporary = entry.temporary_influence;
            let grants = entry.restricted_restorations.clone();
            if let Some(error) = apply(entry, paid as f64)? {
                return Ok(Some(error));
            }
            let mut restricted = Vec::new();
            let mut restricted_paid = 0;
            for grant in grants.into_iter().flatten() {
                let left = entry
                    .restricted_restorations
                    .iter()
                    .flatten()
                    .find(|current| current.id == grant.id)
                    .map_or(0, |current| current.remaining);
                let spent = grant.remaining - left;
                if spent > 0 {
                    restricted_paid += spent;
                    restricted.push(crate::model::IdAmount {
                        id: grant.id,
                        amount: crate::model::JsNumber(spent as f64),
                    });
                }
            }
            let ordinary = entry.applied_influence - before_applied - restricted_paid;
            let temporary = before_temporary - entry.temporary_influence;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let id = format!("payment-{serial}");
            let receipt = PaymentReceipts {
                id: id.clone(),
                actor: actor.to_owned(),
                payer: payer.clone(),
                amount: paid,
                ordinary,
                temporary,
                restricted,
                turn: self.state.turn,
                sequence,
                character_id: context.as_ref().map(|context| context.card_id.clone()),
                character_generation: context.as_ref().map(|context| context.generation),
                action_key: context.as_ref().map(|context| context.key.clone()),
                event_source_id: event_source.as_ref().map(|source| source.id.clone()),
                event_source_generation: event_source.as_ref().map(|source| source.generation),
                discount: (discount != 0).then_some(discount),
                refunded: false,
            };
            self.state.payment_receipts.get_or_insert_with(Vec::new).push(receipt);
            if let Some(debt) = debt
                && let Some(row) = self.state.corporate_debts.iter_mut().flatten().find(|row| row.id == debt)
            {
                row.settled = true;
                row.payment_id = Some(id);
            }
            if let Some((source_id, source_generation)) = loan {
                let serial = self.state.next_serial;
                self.state.next_serial += 1;
                self.state.corporate_debts.get_or_insert_default().push(crate::model::CorporateDebts {
                    id: format!("corporation-debt-{serial}"), borrower: actor.to_owned(), lender: payer,
                    amount: paid, turn: self.state.turn, source_id, source_generation, settled: false,
                    payment_id: None,
                });
            }
        }
        Ok(None)
    }

    /// A payer's raw spendable influence less what this application already plans to take.
    fn payment_available(
        &self,
        seat: &str,
        development: bool,
        plans: &[PlannedPayment],
    ) -> EngineResult<i64> {
        let entry = faction(&self.state, seat)?;
        let raw = super::payments::spendable(entry)
            + if development { super::payments::restricted_restored(entry) } else { 0.0 };
        let planned: i64 = plans.iter().filter(|plan| plan.0 == seat).map(|plan| plan.1).sum();
        let raw = crate::model::JsNumber(raw).to_safe_integer().ok_or_else(|| EngineError::Unrepresentable(format!("spendable influence {raw}")))?;
        Ok((raw - planned).max(0))
    }

    fn activation_payer(
        &mut self,
        actor: &str,
    ) -> EngineResult<&mut crate::model::FactionState> {
        self.state
            .factions
            .iter_mut()
            .find(|entry| entry.seat_id == actor)
            .ok_or_else(|| EngineError::Rejected(format!("Unknown seat {actor}")))
    }

    // ts: Engine.rotateCard, for an ability's cost rotation
    pub(super) fn rotate_for_activation(&mut self, id: &str, actor: &str) -> EngineResult<()> {
        self.rotate_card(id, actor, |engine, card| engine.can_rotate_for_activation(card, actor))
    }
}

fn json_object(value: Value) -> EngineResult<Map<String, Value>> {
    match value {
        Value::Object(fields) => Ok(fields),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => {
            Err(EngineError::Invariant("a resume: an object"))
        }
    }
}
