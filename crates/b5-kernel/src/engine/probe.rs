//! Query probes: run a translated engine method on a state and return its result as JSON, so the
//! shadow harness can compare it with the TypeScript method on the same state. A method that
//! changes state runs on a copy of the engine and answers `{ result, state }` with the state it
//! leaves ([`mutate`]); the harness runs TypeScript's on a copy too and compares both.
//!
//! Arguments arrive as JSON: a card is its instance ID, a seat (`FactionState`) its seat ID, and an
//! enum its TypeScript string. [`METHODS`] lists the methods a probe can call; the harness probes
//! the methods both sides know.

use super::abilities::StatAbility;
use super::activation_options::supported;
use super::casualty_probes::CasualtySetup;
use super::declare_admission::DeclaredKind;
use super::minor_action_probes::ActionAnswerProbe;
use super::{Engine, error::EngineError, participation};
use crate::model::{
    AbilityName, ActivatedBehavior, CardDefinition, CardInstance, CardInstanceSponsorActionMode, CardType,
    ConflictState, ConflictStateStatus, ContextualMarkGrant, EffectOp, EnhancementBehavior, FactionState, JsNumber,
    DrawRecordKind, DrawRecordPile, PhaseName, SponsorOrPromote, ZoneName,
};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::{borrow::Cow, error::Error, fmt};

/// The TypeScript names of the methods [`call`] can run.
pub const METHODS: &[&str] = &[
    "abilityActionPlans",
    "abilityActionTargets",
    "abilityAftermathPreview",
    "abilityDevelopmentPreview",
    "abilityDevelopmentPreviewBoard",
    "abilityTradeCharacters",
    "abilityUseAllowed",
    "abilityUseAllowedUncached",
    "abilityUseSources",
    "actionBanned",
    "actionChanceOrdinal",
    "actionDutyAnswer",
    "actionOpportunityControlMeasure",
    "actionOpportunityOptions",
    "actionOpportunityPreview",
    "actionOptions",
    "actionOptionsReadied",
    "actionOptionsUncached",
    "activatedInfluenceCost",
    "activatedTargetLegal",
    "activationActorAllowed",
    "activationAnswer",
    "activationChoices",
    "activeAgenda",
    "activeConflictPolicies",
    "activeHostEnhancements",
    "activeIsaMembers",
    "activeParticipantPolicies",
    "activeParticipationEffects",
    "activeStrengthAdjustments",
    "activeTurnRules",
    "addConflict",
    "addNormalDamage",
    "addRelation",
    "addSevereDamage",
    "afterAction",
    "afterAttackChoices",
    "aftermathConflictContext",
    "aftermathDevelopmentPreviews",
    "aftermathLegal",
    "aftermathNameBanned",
    "aftermathRecoverySpec",
    "aftermathTargets",
    "agendaChangeLocked",
    "agendaConflictBlocked",
    "agendaDeclarationCost",
    "agendaDisrupted",
    "agendaFleetAttackBonus",
    "agendaRevealAnswer",
    "agendaRoundConflictAvailable",
    "agendaRoundControlAllowed",
    "agendaRoundEnter",
    "agendaRoundObserve",
    "agendaRoundSeedsOccurrence",
    "agendaRoundSources",
    "agendaVictoryDeclarations",
    "agendaVictoryHomeAllowances",
    "agendaVictoryHomeLegal",
    "agendaVictoryPeopleTargets",
    "agendaVictoryReadyMilitary",
    "aidActive",
    "aidEntryFee",
    "alienPromotionBlocked",
    "allFactionHomeworlds",
    "alternatePricingPlans",
    "altruismHomeworlds",
    "alytLegal",
    "ambassadorAbility",
    "ambassadorAftermathRedirects",
    "ambassadorOfferPreviews",
    "ancientSponsorshipAvailable",
    "ancientTargetDiscount",
    "antiPsiOptions",
    "anyContingencyMatches",
    "anyInPlayConflictTargets",
    "appliedSponsorshipDiscount",
    "appliesFirstStrike",
    "apply",
    "applyAttachEnhancement",
    "applyBruderRemoval",
    "applyCharacterOutcomeRewards",
    "applyConflictCardRewards",
    "applyConflictTraitParticipateDamage",
    "applyDamageContingency",
    "applyEndReadyMarkPayments",
    "applyExposedDeadlines",
    "applyFleetSevereToLeaders",
    "applyInitiationSupport",
    "applyInterventionPolicies",
    "applyOps",
    "applyOutcomeUnrest",
    "applyParticipationEntry",
    "applyReadyEffects",
    "applyScheduledConflictMarks",
    "applySponsoredAbilityRules",
    "applyTableDrawLosses",
    "applyWarFactionReward",
    "armsRaceOptions",
    "askVote",
    "assemblyReturnLegal",
    "assemblyTargets",
    "assignAmbassador",
    "assistAnswer",
    "assistantFor",
    "assistantImprovement",
    "assistantSponsorshipDiscount",
    "assumeSinclairReplacement",
    "atWar",
    "attachWithMarkGain",
    "attachedMarkPreviews",
    "attachedParticipationAbilities",
    "attachmentActionOptions",
    "attachmentLowersAbility",
    "attack",
    "attackDamageProposal",
    "attackEffectiveAbilities",
    "attackMonitored",
    "attackOutgoingBonus",
    "attackOutside",
    "attackPacketAmount",
    "attackTargets",
    "babylon4Victories",
    "beginAbilityAction",
    "beginActivate",
    "beginActivateReadied",
    "beginCivilWar",
    "beginConferenceOutcome",
    "beginDeckBottomInspection",
    "beginDeckOrderInspection",
    "beginDraw",
    "beginFollowInspection",
    "beginKnowledgeDiscard",
    "beginPlay",
    "beginPlayReadied",
    "beginPsiInfluenceBid",
    "beginReady",
    "beginReadyAction",
    "beginReadyHealing",
    "beginResolution",
    "beginResolutionCleared",
    "beginResolutionForced",
    "beginResolutionRound",
    "beginSponsor",
    "beginSponsorReadied",
    "behavior",
    "bestPublicParticipation",
    "bestPublicParticipationUncached",
    "blackmailOptions",
    "blockedMilitary",
    "bluffRevealBanned",
    "bodyguardHalfPsi",
    "boggedDown",
    "borrowSoulLegal",
    "brinkPaymentLegal",
    "bumpWarTension",
    "calculateAttackTargets",
    "calculateCardBehavior",
    "calculateInitiative",
    "calculateNeutralizationThreshold",
    "calculateParticipation",
    "calculateOutsideAttackTargets",
    "calculatePersonalProtectionPreviews",
    "calculatePromotionCost",
    "calculateSponsorCost",
    "callForHelpOptions",
    "canAssist",
    "canBecomeAmbassador",
    "canBuild",
    "canCycleHand",
    "canDeclareAgainstFirstOnes",
    "canDeclareFromDeck",
    "canDeclarePrintedConflict",
    "canDeclarePsiInspection",
    "canDeclareRecapture",
    "canHeal",
    "canIsaAmbassadorRepair",
    "canNamedReplace",
    "canParticipate",
    "canPayActionDuty",
    "canPromote",
    "canPromoteRequirements",
    "canRepair",
    "canRepairHarmed",
    "canRotateCard",
    "canSponsor",
    "canSponsorRequirements",
    "canSustainAbility",
    "canSustainLeadership",
    "canTransferToBabylon",
    "canUseGlobalDraw",
    "cancelCouncilVote",
    "cannotBeAttacked",
    "cannotDeclareAttack",
    "cardConflictOfferLegal",
    "cardEntryApplication",
    "casualtyAftermath",
    "casualtyBoard",
    "casualtyTargetLegal",
    "casualtyTreatment",
    "ceaseFireBlocks",
    "chainOfCommandBlocksLead",
    "chainOfCommandBlocksLeadUncached",
    "characterActionCost",
    "characterAttackModifier",
    "characterRetrievalMatches",
    "characterSearchMatches",
    "characterSponsorAllowance",
    "checkNeutralization",
    "checkShadowWarThreshold",
    "checkVictory",
    "chrysalisWaiver",
    "cleanupConflict",
    "coParticipantFleetResistance",
    "collarGunTarget",
    "collectReadyPayments",
    "combatConversion",
    "combatEventAttacks",
    "combatSearchFirstOneOptions",
    "commitTargetedLocationOpposition",
    "commitmentContests",
    "completeVerdictReveal",
    "complexReplacementPreview",
    "conditionAbilityAdmission",
    "conditionActionLegal",
    "conditionConflictAdmission",
    "conditionOutsideAbility",
    "conflictAssetLegal",
    "conflictAttackEventBonus",
    "conflictCanLoseInfluence",
    "conflictControlTargetLegal",
    "conflictIsBabylon4",
    "conflictIsContested",
    "conflictMayAwardDestiny",
    "conflictParticipationUnrestricted",
    "conflictPermitsMilitary",
    "conflictRetargetCandidates",
    "conflictSource",
    "conflictStrength",
    "conflictTargetsController",
    "consultantsDeploy",
    "consultantsStore",
    "contextualParticipationOptions",
    "contingencyActionLegal",
    "contingencyFleetTargets",
    "contingencyHosts",
    "contingencyMatchesTrigger",
    "contingencyRevealAnswer",
    "continueAttackDamageBatch",
    "continueDrawAwards",
    "continueReadySustain",
    "continueResolvedConflict",
    "continuityAgendaPower",
    "continuityCarnage",
    "continuityEntry",
    "continuityKind",
    "continuityLegacyCharacters",
    "continuityPromotionTargets",
    "continuityReady",
    "continuitySearchCandidates",
    "continuityShadyEligible",
    "continuitySources",
    "continuityWonOnCards",
    "contribution",
    "controlMeasure",
    "conversionDeclarationAllowed",
    "conversionSources",
    "coordinatedFireMeasure",
    "coordinatedFirePreviews",
    "coordinatedOptions",
    "copiedApplicationCapacity",
    "copiedEventPayment",
    "copyAgendaAllowed",
    "copyEntryNetCanSustain",
    "corporateProtection",
    "corporateRaceProtection",
    "cosmicDatabaseResistance",
    "councilVoteController",
    "councilVoter",
    "createRacialTreaty",
    "crusadeDraw",
    "crusadeProtected",
    "currencyAftermathPreview",
    "currentResolving",
    "currentVictoryCandidates",
    "damage",
    "damageEventSources",
    "damageProtectionOptions",
    "damagedAftermathOverride",
    "dangerousGameBonus",
    "deathKoshMarks",
    "deck",
    "declarationSourceAvailable",
    "declareThrough",
    "declareWar",
    "declaredPlayTargets",
    "dedicatedAssistantTarget",
    "def",
    "defenseTreatyAuthority",
    "definitionPlayedMark",
    "determineDeclarationConflict",
    "diplomaticAttackBanned",
    "directConflictReceipts",
    "directedJoinLegal",
    "discardAftermathsOnHostFactionWin",
    "discardEnhancementsOnConflictLoss",
    "discardGuards",
    "discardHand",
    "distrustOpposition",
    "draalTarget",
    "dragonCount",
    "drakhSponsorshipPlan",
    "drawOne",
    "drawRound",
    "drawServiceOptions",
    "drawsForbidden",
    "dynamicAttackResistance",
    "effectUntargetable",
    "effectiveBabylonInfluence",
    "effectiveBoldTraits",
    "effectiveLoyalties",
    "elderCancelConflicts",
    "elderDevelopmentPreviews",
    "elderRestrictedConflict",
    "elderRotation",
    "eligibleReversiblePlays",
    "endCivilWar",
    "enhancementAttachmentLegal",
    "enhancementHostDiscount",
    "enhancementHostLegal",
    "enhancementMoveHosts",
    "enhancementSponsorLegal",
    "enhancementUpkeepCost",
    "enterPlay",
    "entryEconomyTargets",
    "entryMarkGainProhibited",
    "entryMarkRequirementMet",
    "entryPolicies",
    "entryPromotionActions",
    "eventActionLegal",
    "eventAdditionalTargetLegal",
    "eventEffectTextCost",
    "eventGlobalCostSurcharge",
    "eventHostProtected",
    "eventInfluenceCost",
    "eventInfluenceCostBeforeAid",
    "eventIrreversibleReason",
    "eventModes",
    "eventPlayLegal",
    "eventPlayLegalWithBudgetQuote",
    "eventRetrievalPreviews",
    "eventRotationCandidates",
    "eventSelectionCards",
    "eventStrengthConflictLegal",
    "expireEndOfTurn",
    "expireOngoingCards",
    "exportPublicReconstruction",
    "exportReplay",
    "expulsionProtected",
    "extraCardConflictAvailable",
    "eyeDevelopmentPreviews",
    "eyesConflictLegal",
    "factionAttackWardRaces",
    "factionConflictSupport",
    "factionConflictTargetLegal",
    "factionCostDelta",
    "factionEnhancementTargets",
    "factionHasMark",
    "factionMarkTotal",
    "factionMaySponsor",
    "factionPairChoices",
    "factionServiceTargets",
    "fatherAgendas",
    "feintSheridans",
    "finalPaymentHooks",
    "finalizeIsaDeclaration",
    "findFocusLegal",
    "finishActivate",
    "finishAftermathPlay",
    "finishCharacterOpenControl",
    "finishControlBid",
    "finishEndTurnEventReturn",
    "finishPlay",
    "finishPlayReadied",
    "finishPrintedConflict",
    "finishPsiInfluenceBid",
    "finishReady",
    "finishReplace",
    "finishSeatOppose",
    "finishSponsor",
    "finishSponsorReadied",
    "finishStopHostilities",
    "finishVoteTally",
    "firstActionConflictAllowed",
    "fixedSupportPreviews",
    "fleetAftermathEntryLegal",
    "fleetAttackRetaliationSources",
    "fleetHasLeaderSpace",
    "fleetLeaderAdmissionAllowed",
    "fleetLeaderAllowed",
    "fleetPreludeDamage",
    "fleetRecoveryGenerals",
    "fleetRecoveryPlans",
    "fleetRepairBlocked",
    "fleetWithdrawalSources",
    "forceAgendaDiscard",
    "forceMajeureVictory",
    "foreignCharacterActions",
    "foreignCharacterBarred",
    "foreignCharacterSponsored",
    "foreignEnhancementTarget",
    "forfeitsFreeDraw",
    "forgetDeckOrder",
    "freeCharacterEntryActions",
    "freeDrawCounts",
    "freePromotionLocations",
    "freeRepairSources",
    "friendlessAgendaTarget",
    "futilityParticipationCost",
    "gainedInfluenceFromEvent",
    "generatedDiscardTypes",
    "gestaltMembers",
    "giveMarks",
    "grantElderInfluence",
    "groupReadyCandidates",
    "hand",
    "handFilteringPreviews",
    "hasActivePreeminence",
    "hasCombatRestriction",
    "hasMarkedFleetDuty",
    "hasTensionOppositionDuty",
    "healAnswer",
    "heuristicRank",
    "hiddenAgentSources",
    "hiddenPressureOptions",
    "highestBid",
    "highestParticipationPreviews",
    "highestPsiRaceTension",
    "homeworldAnswer",
    "homeworldBonusLegal",
    "homeworldReplacementLegal",
    "hostBlocksAbilityIncreases",
    "hostCannotLeadFleets",
    "hostHasAftermathFlag",
    "hostReadyInfluenceCost",
    "hostReadyingBlocked",
    "hostRepairMaxPerTurn",
    "hostRotateInfluenceCost",
    "hostTextBlanked",
    "hostToolPlans",
    "hostToolTargets",
    "identityAllows",
    "ignoresAttackDamageReductions",
    "immediateDeclarationOptions",
    "inPlay",
    "incomeVetoSources",
    "installLab",
    "instancePsiCorps",
    "interventionDiscardCharacters",
    "isHomeworld",
    "isLostAftermath",
    "isSpeciesMember",
    "isTeep",
    "isZathras",
    "isaDeclarationAllowed",
    "isaMembershipBlocked",
    "isaTradeAdmission",
    "issueEntryCharacterMarks",
    "justinBlocksAftermath",
    "killingUsCandidates",
    "krantzDuties",
    "lastDitchTargets",
    "lateConflictAdmission",
    "lateConflictExtraBallots",
    "lateConflictLockedPresident",
    "lateConflictMachineActions",
    "lateConflictTarget",
    "lead",
    "leadCommitted",
    "leadReadied",
    "leadersWorldCitizenPermission",
    "leadersWorldHivePairs",
    "leadersWorldTheoAllowed",
    "leaveReady",
    "ledFleetAttackDamageResist",
    "ledFleetAttackPermissions",
    "legalFactionEnhancementTargets",
    "legalIsaEnhancementHosts",
    "legalSponsors",
    "liberatingAmount",
    "limitedStrikeSeatAllowed",
    "locationConflictTargets",
    "locationSponsorSaving",
    "log",
    "loseRating",
    "lowerTensionSupportOptions",
    "loyalTo",
    "loyaltyCandidates",
    "luxuryHealing",
    "mageRecoveryCards",
    "makeInstance",
    "mandatoryOppositionConflicts",
    "markCompatible",
    "markDevelopmentPreviews",
    "markDevelopmentPreviewsUncached",
    "markGainAllowed",
    "markNeutralized",
    "markRequiredPlayDiscount",
    "markRotated",
    "markTotal",
    "markedFleetSupport",
    "markedPlayRecords",
    "masterPermission",
    "matchesDeckSearch",
    "medicalDonors",
    "medicalLazarenn",
    "medicalPakmara",
    "mercenaryOptions",
    "messiahTargetAction",
    "mistakenOptions",
    "mobilizationPeaceRound",
    "mobilizationPresident",
    "monitoredAcceptanceOpen",
    "monitoredClosingAction",
    "monitoredDealFacts",
    "monitoredDealProjection",
    "monitoredDeclarationPreflight",
    "monitoredDeclaredTargets",
    "monitoredFulfillmentChoices",
    "monitoredNativeCommand",
    "monitoredObserveNative",
    "monitoredSupportCheckpoint",
    "monitoredTargetSeats",
    "monkAttackDamageResist",
    "mostOpposition",
    "motivePayments",
    "moveZone",
    "multilateralCandidates",
    "name",
    "namedRotationCandidates",
    "neutralizationThreshold",
    "neutralizeFleetLeaders",
    "nextCardSaving",
    "nextConflictPreview",
    "nextSponsorDiscount",
    "nightwatchMajority",
    "noteChance",
    "noteVoteResult",
    "observeContextualMarkGains",
    "observeMarkedCardPlays",
    "observeWithPlanningState",
    "offerBuy",
    "offerCardPlayNegation",
    "offerEndTurnEventReturns",
    "offerFleetResolutionSupport",
    "officerExchangeBetween",
    "omenDirectValues",
    "omenPrimeDirectProviders",
    "ongoingCounterActions",
    "ongoingKind",
    "ongoingMothershipGrant",
    "ongoingParticipationFee",
    "ongoingSources",
    "ongoingSponsored",
    "ongoingTauntsRecord",
    "ongoingTradePactTarget",
    "openAftermath",
    "openAggressionAllowed",
    "openConflictDeclarations",
    "openPlayerVote",
    "openResponses",
    "openVote",
    "opportunityPower",
    "opposedElderSupportBlocked",
    "oppositionAbilities",
    "optionalSponsorSavings",
    "ordinaryEventTargets",
    "otherLoyalCardSponsored",
    "outgoingDamage",
    "outsideAttackAbility",
    "outsideAttackTargets",
    "overwhelmedTargets",
    "paidDrawCost",
    "participantFleets",
    "participantHalfDamageApplies",
    "participantHalfDamageSeats",
    "participantTacticPlans",
    "participate",
    "participateFulfilling",
    "participationAbility",
    "participationAbilityValue",
    "participationOptions",
    "participationTacticPreviews",
    "participationTextAllows",
    "participationTextAllowsUncached",
    "payShadowCardSurcharge",
    "payStandstillInitiateCost",
    "paymentSpendable",
    "payoffAmbassador",
    "peaceTensionCost",
    "permanentElder",
    "perpetualWarSources",
    "personalProtectionPreviews",
    "personalQuestExposed",
    "placeAnswer",
    "plagueSpecies",
    "planningAssetChanges",
    "planningCardView",
    "planningCardViewHarmed",
    "planningCardViews",
    "planningRecruitments",
    "playAftermath",
    "playAftermathReadied",
    "playAnswer",
    "playDefinitionAllowed",
    "playNegationOffers",
    "playShadowInfluence",
    "playVorlonInfluence",
    "playedMarkThisTurn",
    "playerEnhancements",
    "politicalRace",
    "politicsMaximumUnrest",
    "politicsReconcile",
    "positiveAbilityEvent",
    "preeminenceVictory",
    "prepareDarkLegacy",
    "pressureSources",
    "printedConflictTargets",
    "project",
    "projectEvents",
    "projectReconstructionVisibility",
    "projectReplay",
    "projectView",
    "promoteAnswer",
    "promotionCost",
    "promotionPermission",
    "promotionRestriction",
    "prompt",
    "promptAction",
    "promptActionStartPayments",
    "promptAftermath",
    "promptAltruismReward",
    "promptCharacterConflictTarget",
    "promptConflict",
    "promptConquestResponse",
    "promptDiscard",
    "promptEnhancementUpkeep",
    "promptFactionConflictTarget",
    "promptHomeworldBonus",
    "promptLocationConflictTarget",
    "promptMandatoryFleetOpposition",
    "promptNGrath",
    "promptOrderedDiscardEndReady",
    "promptOverwhelmed",
    "promptRangersTransfer",
    "promptResolutionCharacterOpposition",
    "promptResolutionService",
    "promptSustainSources",
    "psiCorpsCard",
    "publicConflictStrength",
    "pump",
    "pumpAbilityPresence",
    "purgeMark",
    "purgeMarkBlocked",
    "purgeableMarkTotal",
    "pushedWarLegal",
    "queueChaos",
    "queuePropagandaDraws",
    "rabbleAttackBonus",
    "race",
    "racePsiWard",
    "racesAtWar",
    "racialCommandOptions",
    "racialHomeworldRace",
    "rangersTransferCandidate",
    "reactionCardBudget",
    "reactionParticipationPlans",
    "reactionReconcile",
    "reactionResolutionEnd",
    "reactionShadowBudget",
    "reactionThomasEnd",
    "reactionThomasGrants",
    "readyActionControlPreviews",
    "readyTargetLegal",
    "rebukeAttacks",
    "reconcileAirTensions",
    "reconcileAmbassadorCharacterRequirements",
    "reconcileAttachedMarkPurges",
    "reconcileConditionalEnhancements",
    "reconcileContinuityCards",
    "reconcileCultureUnrestFloors",
    "reconcileDamageFloors",
    "reconcileDiplomaticRatings",
    "reconcileDirectRating",
    "reconcileDiscardLedger",
    "reconcileDrakhEnhancementCustody",
    "reconcileFiniteInfluence",
    "reconcileFleetAttackMarks",
    "reconcileFleetLeaderEligibility",
    "reconcileIsaFormation",
    "reconcileMarkBoundCharacters",
    "reconcileMartialLaw",
    "reconcileOngoingCharacters",
    "reconcileOngoingPromotions",
    "reconcileProvidedHostMarks",
    "reconcileRecoveryConstraints",
    "reconcileReplacementTreatments",
    "reconcileResolutionPsiDeparture",
    "reconcileResponseRecalled",
    "reconcileRootControl",
    "reconcileServiceAttachments",
    "reconcileSourceAllowances",
    "reconcileTimingEnhancements",
    "recordAgendaConflictOutcomes",
    "recordBabylonMilestone",
    "recordBenefit",
    "recordConflictTurnObligations",
    "recordDraw",
    "recordEnhancementConflictWin",
    "recordOngoingMasterWin",
    "recordTensionChange",
    "recordUnrestChange",
    "recoveryActions",
    "recoveryEventPlans",
    "recoveryReleaseOptions",
    "recoveryReplacement",
    "recurringLocationTargets",
    "refreshAbilitySnapshot",
    "refundTemporaryInfluence",
    "rememberCharacterControllers",
    "rememberDeckPositions",
    "removeInstance",
    "removePriorAgendasForReplacement",
    "repair",
    "repairBaseMilitary",
    "repairInfluenceCost",
    "replaceAnswer",
    "replacementDiscardRequirement",
    "replacementFeatures",
    "replacementInfluenceCost",
    "replacementTermsLegal",
    "replacementTransferOptions",
    "reprisalGroups",
    "reprogramHosts",
    "requiredDraw",
    "requiredPlayMarks",
    "requiredPurgeAmount",
    "resist",
    "resolutionAftermathPayers",
    "resolutionContingencyEligible",
    "resolutionParticipantEntries",
    "resolutionPreview",
    "resolutionReactionEligible",
    "resolutionRevealEligible",
    "resolveBecomePsiCorps",
    "resolveDeclare",
    "resolveNextConflict",
    "resolveOption",
    "resolvedParticipationSource",
    "responseChaos",
    "responseDamageAvailable",
    "responseEventLegal",
    "responseFirstOne",
    "responseMilitaryAllowed",
    "responsePowerTargets",
    "responsePrioritiesPayers",
    "responseStealCount",
    "responseVictoryPenalty",
    "restingAbility",
    "restore",
    "restoreRaceStatPlans",
    "restrictedCount",
    "retaliationTargets",
    "retributionTargets",
    "returnDeployedConsultants",
    "returnToPlayFromDiscard",
    "revealConflicts",
    "reverseBenefit",
    "reverseEventPlay",
    "reverseGain",
    "reverseReadyAction",
    "reviewedConflictTargetLegal",
    "rotateCard",
    "roundControlAllowed",
    "roundDefinitionAllowed",
    "roundEventLegal",
    "roundForsakenCapture",
    "roundNegationRemaining",
    "roundPlayAllowed",
    "sameRaceAttackBonus",
    "sameRoleProtection",
    "sanctityActions",
    "scoreConflict",
    "searchReactionMeddleTargets",
    "seasonsOpposition",
    "selectOpening",
    "setDeckOrder",
    "setDirectNeutralization",
    "setTension",
    "setUnrest",
    "settleCouncilConflictPenalties",
    "settleLiquidationGains",
    "settleLoyaltyContests",
    "settleOngoingDuties",
    "settlementEntries",
    "shadowCardSurcharge",
    "shadowMarksInPlay",
    "shadowStrikePreviews",
    "sharedActivationAvailable",
    "sheridanHistorySatisfied",
    "shuffleOwnedDeck",
    "snapshot",
    "sortieConflicts",
    "sortieLegal",
    "sourceEnhancementDiscount",
    "specialistTargetLegal",
    "speciesAllowance",
    "speciesAmbassador",
    "sponsorActionTargets",
    "sponsorAffordable",
    "sponsorAnswer",
    "sponsorAnswerAcolyte",
    "sponsorAnswerDestination",
    "sponsorAnswerFaction",
    "sponsorAnswerHost",
    "sponsorBaseCost",
    "sponsorCost",
    "sponsorDiscountLocations",
    "sponsorEventAnswer",
    "sponsorInnerCircleAllowed",
    "sponsorInstanceCost",
    "sponsorPayable",
    "sponsorshipConspiracy",
    "sponsorshipRace",
    "sponsorshipRaceFactionCount",
    "sponsorshipSponsors",
    "standardVictoryBlocked",
    "stateTreatmentTargetLegal",
    "stopSustainedAbility",
    "strengthParticipationOptions",
    "strifeAttackDamage",
    "supplyOnly",
    "supportAffinityResistance",
    "supportAffinitySources",
    "supportProviders",
    "supportSideLabel",
    "supportingSponsorsActive",
    "sustainedActions",
    "tableAgendaLegal",
    "tacticalEventPlans",
    "tacticsThreeMembers",
    "takeOverBlocks",
    "takingCreditTargets",
    "targetSeat",
    "targetedMarkRequirementMet",
    "targetsFor",
    "technoMageCount",
    "teepSponsorMultiplier",
    "tensionTowardSeat",
    "timeJumpCandidates",
    "timeJumpForecast",
    "timingEnhancements",
    "transferControl",
    "transferRating",
    "transformerSearchUsed",
    "tryDiscardRetrieveContingencies",
    "turnInfluenceGains",
    "turnOrder",
    "typedSponsorshipMatches",
    "uniqueFewestInnerCircleSeat",
    "unitedFleetAttackBonus",
    "unitedFleetReady",
    "universalPolicemanOpposition",
    "unrestIncreasedSinceAction",
    "unrestOpposition",
    "unstuckReplacementActions",
    "valariusSponsorshipActions",
    "valensWarSources",
    "validateDeck",
    "verdictAbilities",
    "victoryCheckBlocked",
    "vipCharacter",
    "vipConflictLegal",
    "visibleAppliedMarks",
    "vorlonDreamPotential",
    "walkaboutRestriction",
    "warConflictEnemySeats",
    "warEndTargetAllowed",
    "warEnemySeats",
    "warFleetAttackEntries",
    "warInitiationPayment",
    "warPairAllowance",
    "warTargetCosts",
    "warTruceBlocks",
    "weaknessActions",
    "weaknessResistance",
    "workingRaceChoices",
    "workingSponsorDiscount",
    "zathrasEntryDonors",
    "zathrasNextCardCost",
    "zathrasPlayCount",
];

#[derive(Debug)]
pub enum ProbeError {
    UnknownMethod(String),
    Argument {
        method: String,
        index: usize,
        reason: String,
    },
    Result(serde_json::Error),
    /// The method failed as the engine would: rejected, unsupported, or unreadable content.
    Engine(EngineError),
}

impl From<EngineError> for ProbeError {
    fn from(error: EngineError) -> Self {
        Self::Engine(error)
    }
}

impl ProbeError {
    /// The method reached a path the port has not translated; not a divergence.
    pub fn is_unsupported(&self) -> bool {
        matches!(self, Self::Engine(EngineError::Unsupported(_)))
    }

    /// The message of a rejection, which a TypeScript `throw` with the same message matches.
    pub fn rejection(&self) -> Option<&str> {
        match self {
            Self::Engine(EngineError::Rejected(message)) => Some(message),
            Self::Engine(error) => error.warning(),
            Self::UnknownMethod(_) | Self::Argument { .. } | Self::Result(_) => None,
        }
    }
}

impl fmt::Display for ProbeError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownMethod(method) => write!(formatter, "no translated method {method}"),
            Self::Argument {
                method,
                index,
                reason,
            } => {
                write!(formatter, "{method} argument {index}: {reason}")
            }
            Self::Result(error) => write!(formatter, "result: {error}"),
            Self::Engine(error) => write!(formatter, "{error}"),
        }
    }
}

impl Error for ProbeError {}

struct Arguments<'a> {
    method: &'a str,
    values: &'a [Value],
    engine: &'a Engine,
}

impl<'a> Arguments<'a> {
    fn error(&self, index: usize, reason: impl Into<String>) -> ProbeError {
        ProbeError::Argument {
            method: self.method.to_owned(),
            index,
            reason: reason.into(),
        }
    }

    fn text(&self, index: usize) -> Result<&'a str, ProbeError> {
        let value = self.values.get(index);
        value
            .and_then(Value::as_str)
            .or_else(|| self.live_record_id(value?))
            .ok_or_else(|| self.error(index, "expected a string"))
    }

    /// The ID of a record that equals the live faction, card or printing it names.
    fn live_record_id(&self, value: &'a Value) -> Option<&'a str> {
        // The case's record can write a default the model leaves out, so both sides go through the model.
        fn read<T: DeserializeOwned + Serialize>(value: &Value) -> Option<Value> {
            serde_json::to_value(serde_json::from_value::<T>(value.clone()).ok()?).ok()
        }
        let same = |live: Result<Value, serde_json::Error>| {
            live.is_ok_and(|live| live == *value || [read::<FactionState>(value), read::<CardInstance>(value), read::<CardDefinition>(value)]
                .into_iter().flatten().any(|read| read == live))
        };
        if let Some(id) = value.get("seatId").and_then(Value::as_str) {
            let seat = self.engine.state.factions.iter().find(|seat| seat.seat_id == id)?;
            return same(serde_json::to_value(seat)).then_some(id);
        }
        let id = value.get("id").and_then(Value::as_str)?;
        let live = match (self.engine.state.instances.get(id), self.engine.content.definition(id)) {
            (Some(card), _) => serde_json::to_value(card),
            (None, Some(definition)) => serde_json::to_value(definition),
            (None, None) => return None,
        };
        same(live).then_some(id)
    }

    /// The printing a case passes, or the current definition of the card it names.
    fn definition_value(&self, index: usize) -> Result<Cow<'a, CardDefinition>, ProbeError> {
        if self.values.get(index).is_some_and(Value::is_object) {
            return self.parsed(index).map(Cow::Owned);
        }
        Ok(self.engine.def(self.card(index)?)?.into_cow())
    }

    fn card(&self, index: usize) -> Result<&'a CardInstance, ProbeError> {
        let id = self.text(index)?;
        self.engine
            .state
            .instances
            .get(id)
            .ok_or_else(|| self.error(index, format!("no instance {id}")))
    }

    /// A detached fixture card or a live instance ID.
    fn card_value(&self, index: usize) -> Result<Cow<'a, CardInstance>, ProbeError> {
        if self.values.get(index).is_some_and(Value::is_object) {
            self.parsed(index).map(Cow::Owned)
        } else {
            self.card(index).map(Cow::Borrowed)
        }
    }

    fn conflict(&self, index: usize) -> Result<&'a ConflictState, ProbeError> {
        let id = self.text(index)?;
        self.engine
            .state
            .conflicts
            .iter()
            .find(|conflict| conflict.id == id)
            .ok_or_else(|| self.error(index, format!("no conflict {id}")))
    }

    /// Authored fixture calls can pass the conflict record itself; shadow probes pass its ID.
    fn conflict_value(&self, index: usize) -> Result<Cow<'a, ConflictState>, ProbeError> {
        if self.values.get(index).is_some_and(Value::is_object) {
            self.parsed(index).or_else(|_| {
                // A hypothetical conflict with only the fields the rule reads.
                self.filled(index, serde_json::json!({
                    "id": "", "origin": "card", "initiatorSeat": "", "type": "", "cardInstanceId": null, "revealedCardId": null,
                    "behaviorId": "", "faceDown": false, "status": "initiated", "resolveFirst": false, "rewardMargin": null,
                    "multiSide": false, "war": false, "automaticOpposition": 0, "targetLocationId": null, "targetFactionSeat": null,
                    "targetCardId": null, "alternateParticipationAbilities": [], "participantHalfDamageSeats": [], "won": null,
                    "rewardThresholdMet": null, "contested": null, "selectedFilter": null, "support": 0, "opposition": 0, "commitments": [], "sides": {},
                    "declarationOrder": 0, "immediateAftermaths": [], "locationsCapturedIds": [], "locationsNeutralizedIds": [],
                }))
            }).map(Cow::Owned)
        } else {
            self.conflict(index).map(Cow::Borrowed)
        }
    }

    fn optional_conflict(&self, index: usize) -> Result<Option<Cow<'a, ConflictState>>, ProbeError> {
        match self.values.get(index) {
            None | Some(Value::Null) => Ok(None),
            Some(value) if value.get("$undefined").is_some() => Ok(None),
            Some(_) => self.conflict_value(index).map(Some),
        }
    }

    fn seat(&self, index: usize) -> Result<&'a FactionState, ProbeError> {
        let id = self.text(index)?;
        self.engine
            .state
            .factions
            .iter()
            .find(|seat| seat.seat_id == id)
            .ok_or_else(|| self.error(index, format!("no seat {id}")))
    }

    /// Cases can pass a detached faction object while shadow probes pass a seat ID.
    fn seat_value(&self, index: usize) -> Result<Cow<'a, FactionState>, ProbeError> {
        if self.values.get(index).is_some_and(Value::is_object) {
            return self.parsed(index).map(Cow::Owned);
        }
        self.seat(index).map(Cow::Borrowed)
    }

    fn optional_text(&self, index: usize) -> Result<Option<&'a str>, ProbeError> {
        match self.values.get(index) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Object(fields))
                if fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true)) =>
            {
                Ok(None)
            }
            Some(_) => self.text(index).map(Some),
        }
    }

    /// A card and its catalog definition (`catalog.get(card.definitionId)!`).
    fn card_definition(
        &self,
        index: usize,
    ) -> Result<(&'a CardInstance, &'a CardDefinition), ProbeError> {
        let card = self.card(index)?;
        let definition = self
            .engine
            .content
            .definition(&card.definition_id)
            .ok_or_else(|| self.error(index, format!("no definition {}", card.definition_id)))?;
        Ok((card, definition))
    }

    fn card_with_optional_definition(
        &self,
        definition_index: usize,
    ) -> Result<(&'a CardInstance, Cow<'a, CardDefinition>), ProbeError> {
        if self.values.get(definition_index).is_some() {
            let definition = self.parsed(definition_index)?;
            return Ok((self.card(0)?, Cow::Owned(definition)));
        }
        let (card, definition) = self.card_definition(0)?;
        Ok((card, Cow::Borrowed(definition)))
    }

    fn optional_parsed<T: DeserializeOwned>(&self, index: usize) -> Result<Option<T>, ProbeError> {
        match self.values.get(index) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Object(fields))
                if fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true)) =>
            {
                Ok(None)
            }
            Some(value) => serde_json::from_value(value.clone())
                .map(Some)
                .map_err(|error| self.error(index, error.to_string())),
        }
    }

    fn parsed<T: DeserializeOwned>(&self, index: usize) -> Result<T, ProbeError> {
        let value = self
            .values
            .get(index)
            .ok_or_else(|| self.error(index, "missing"))?;
        serde_json::from_value(value.clone()).or_else(|error| {
            // A record the case passes by its ID: look for it in the state's lists.
            let listed = value.as_str().and_then(|id| {
                let state = serde_json::to_value(&self.engine.state).ok()?;
                state.as_object()?.values().filter_map(Value::as_array).flatten()
                    .find(|entry| entry.get("id").is_some_and(|found| found == id)).cloned()
            });
            listed.and_then(|entry| serde_json::from_value(entry).ok()).ok_or_else(|| self.error(index, error.to_string()))
        })
    }

    /// A partial record an authored case passes inline: what it leaves out, TypeScript reads as undefined,
    /// which acts like these falsy values.
    fn filled<T: DeserializeOwned>(&self, index: usize, mut record: Value) -> Result<T, ProbeError> {
        let given = self.values.get(index).and_then(Value::as_object)
            .ok_or_else(|| self.error(index, "expected a record"))?;
        if let Some(fields) = record.as_object_mut() {
            fields.extend(given.clone());
        }
        serde_json::from_value(record).map_err(|error| self.error(index, error.to_string()))
    }
}

/// A probe's answer. A mutator's state is written straight to JSON text rather than built as a
/// `Value` tree first: it is the whole state, once per mutator call.
#[derive(Debug)]
pub enum ProbeValue {
    Plain(Value),
    Mutated {
        result: Value,
        state: Box<serde_json::value::RawValue>,
    },
}

impl From<Value> for ProbeValue {
    fn from(value: Value) -> Self {
        Self::Plain(value)
    }
}

impl Serialize for ProbeValue {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct Mutated<'v> {
            result: &'v Value,
            state: &'v serde_json::value::RawValue,
        }
        match self {
            Self::Plain(value) => value.serialize(serializer),
            Self::Mutated { result, state } => Mutated { result, state }.serialize(serializer),
        }
    }
}

fn json<T: Serialize>(value: T) -> Result<ProbeValue, ProbeError> {
    serde_json::to_value(value)
        .map(ProbeValue::Plain)
        .map_err(ProbeError::Result)
}

/// A result TypeScript leaves undefined, which is not `null`.
fn optional<T: Serialize>(value: Option<T>) -> Result<ProbeValue, ProbeError> {
    match value {
        Some(value) => json(value),
        None => json(serde_json::json!({"$undefined": true})),
    }
}

/// The cards TypeScript returns where the translation returns their IDs.
fn cards(engine: &Engine, ids: &[String]) -> Result<ProbeValue, ProbeError> {
    json(ids.iter().map(|id| engine.instance(id)).collect::<Result<Vec<_>, _>>()?)
}

fn labelled(options: Vec<(String, String)>) -> Vec<Value> {
    options.into_iter().map(|(id, label)| serde_json::json!({"id": id, "label": label})).collect()
}

/// The ID of a conflict given as its record or its ID.
fn conflict_id<'a>(arguments: &Arguments<'a>, index: usize) -> Result<&'a str, ProbeError> {
    arguments.values.get(index)
        .and_then(|conflict| conflict.get("id").unwrap_or(conflict).as_str())
        .ok_or_else(|| arguments.error(index, "expected a conflict"))
}

/// A mutator probe: run the method on a copy of the engine and answer with its result and the
/// state it leaves, which the harness compares with TypeScript's under the command state rule.
fn mutate<T: Serialize>(
    engine: &Engine,
    run: impl FnOnce(&mut Engine) -> Result<T, EngineError>,
) -> Result<ProbeValue, ProbeError> {
    let mut copy = engine.clone();
    let result = run(&mut copy)?;
    Ok(ProbeValue::Mutated {
        result: serde_json::to_value(result).map_err(ProbeError::Result)?,
        state: serde_json::value::to_raw_value(&copy.state).map_err(ProbeError::Result)?,
    })
}

/// A fixture `engineFlag` step: TypeScript assigns the engine's private context field. `false` for a
/// field or value shape without a context counterpart here.
#[doc(hidden)]
pub fn set_fixture_flag(engine: &mut Engine, name: &str, value: &Value) -> bool {
    let undefined = value.is_null() || value.get("$undefined") == Some(&Value::Bool(true));
    let context = &mut engine.context;
    match (name, value) {
        ("recordingEventEffects", Value::Bool(flag)) => context.recording_event_effects = *flag,
        ("bypassDamageProtection", Value::Bool(flag)) => context.bypass_damage_protection = *flag,
        ("conflictRewardContextId", Value::String(id)) => context.conflict_reward_context_id = Some(id.clone()),
        ("conflictRewardContextId", _) if undefined => context.conflict_reward_context_id = None,
        ("currentSourceActionId", Value::String(id)) => context.current_source_action_id = Some(id.clone()),
        ("replacementPlanningActor", Value::String(seat)) => context.planning_actor = Some(seat.clone()),
        ("replacementPlanningActor", _) if undefined => context.planning_actor = None,
        ("currentSourceActionId", _) if undefined => context.current_source_action_id = None,
        _ => return false,
    }
    true
}

/// `powerOf(seat, state, catalog, false, rows)`: the power and the rows it fills.
#[doc(hidden)]
pub fn power_rows(engine: &Engine, seat: &str) -> Result<(f64, Vec<Value>), EngineError> {
    engine.power_breakdown(super::helpers::faction(&engine.state, seat)?)
}

/// Apply the stats helper to a faction during fixture execution, without payment policy or receipts.
#[doc(hidden)]
pub fn apply_fixture_payment(
    faction: &mut FactionState,
    amount: f64,
    split: Option<(f64, f64)>,
    development: bool,
) -> Result<Option<String>, EngineError> {
    if development {
        // The TS stats helper reconciles before validation, even when it returns an error.
        super::post_dispatch::reconcile_restricted_influence(faction);
        super::payments::apply_development_influence(faction, amount)
    } else {
        super::payments::apply_influence_with_split(faction, amount, split)
    }
}

/// Settle one new discard during raw case setup, without admitting a gameplay command.
#[doc(hidden)]
/// The case harness's `stats.gainInfluence(state, faction, amount, opts)` on the live state.
pub fn gain_influence_fixture(
    engine: &mut Engine,
    seat: &str,
    amount: f64,
    conflict_id: Option<&str>,
    printed_reward: bool,
    catalog: bool,
) -> Result<(), EngineError> {
    engine.gain_influence_with(seat, amount, conflict_id, printed_reward, catalog)
}

pub fn inject_discard_fixture(engine: &mut Engine, card: CardInstance) -> Result<(), EngineError> {
    if card.zone != ZoneName::Discard
        || card.entry_generation != 1
        || card.owner_seat != card.controller_seat
        || engine.state.instances.contains_key(&card.id)
    {
        return Err(EngineError::Invariant("discard fixture needs a new discarded card for its owner"));
    }
    engine.reconcile_discard_ledger()?;
    engine.state.next_serial = engine.state.next_serial.checked_add(1).ok_or_else(|| {
        EngineError::Unrepresentable(format!(
            "cannot allocate discard fixture after serial {}",
            engine.state.next_serial
        ))
    })?;
    let id = card.id.clone();
    engine.state.instances.insert(id.clone(), card)?;
    engine.settle_discard_batch(&[id])
}

// ts: Engine.canRotateCard
/// Any purpose, with the conflict it is for. A conflict only matters for an attack or a participation here:
/// otherwise TypeScript uses it for a performing card, which no probe has.
fn rotation_legal(
    engine: &Engine, card: &CardInstance, actor: &str, purpose: Option<&str>, conflict: Option<&ConflictState>,
) -> Result<bool, EngineError> {
    use super::sponsor_sources::RotationPurpose;
    let purpose = match purpose {
        None | Some("cost") => RotationPurpose::Cost,
        Some("repair") => RotationPurpose::Repair,
        Some("effect") => RotationPurpose::Effect,
        Some("attack") => return engine.can_rotate_to_attack(card, conflict.map(|conflict| conflict.id.as_str()), actor),
        Some(role) => {
            let role = super::helpers::literal(Value::from(role))?;
            return engine.can_rotate_to_join(card, conflict, role, actor);
        }
    };
    engine.can_rotate_card(card, actor, purpose)
}

/// The three `sponsorAnswer` probes differ only in the arguments the harness gives them.
fn sponsor_answer(engine: &Engine, arguments: &Arguments<'_>) -> Result<ProbeValue, ProbeError> {
    let seat = arguments.text(0)?;
    let id = arguments.card(1)?.id.clone();
    let definition: Option<String> = arguments.parsed(2)?;
    let (pick, steps) = (arguments.parsed(3)?, arguments.parsed(4)?);
    mutate(engine, |copy| {
        copy.probe_sponsor_answer(seat, &id, definition.as_deref(), pick, steps)
    })
}

/// The smaller Action Round answers differ only in the arguments the harness gives them.
fn action_answer(engine: &Engine, arguments: &Arguments<'_>) -> Result<ProbeValue, ProbeError> {
    let optional = |index| -> Result<Option<String>, ProbeError> { arguments.parsed(index) };
    let probe = ActionAnswerProbe {
        actor: arguments.text(0)?.to_owned(),
        kind: arguments.text(1)?.to_owned(),
        subject: arguments.card(2)?.id.clone(),
        other: optional(3)?,
        definition: optional(4)?,
        other_definition: optional(5)?,
        pick: arguments.parsed(6)?,
    };
    mutate(engine, |copy| copy.probe_action_answer(&probe))
}

/// Run `method` (its TypeScript name) with JSON `args` and return the result as JSON.
pub fn call(engine: &Engine, method: &str, args: &[Value]) -> Result<ProbeValue, ProbeError> {
    let arguments = Arguments {
        method,
        values: args,
        engine,
    };
    match method {
        "agendaVictoryDeclarations" => json(engine.agenda_victory_declarations(arguments.text(0)?)?),
        "afterAttackChoices" => json(engine.after_attack_choices(arguments.text(0)?, arguments.optional_text(1)?)?.into_iter()
            .map(|(id, choice)| serde_json::json!({
                "id": id, "historyId": choice.history_id, "role": choice.role, "sideSeat": choice.side_seat,
            })).collect::<Vec<_>>()),
        "aidActive" => json(engine.aid_active(arguments.text(0)?)?),
        // TypeScript changes the proposal it is handed; the answer is that proposal.
        "applyDamageContingency" => {
            let mut proposal = arguments.parsed(1)?;
            let chosen = args.first().and_then(|option| option.get("id"));
            let option = engine.damage_protection_options(&proposal)?.into_iter()
                .find(|option| chosen == Some(&Value::from(option.id.as_str())))
                .ok_or_else(|| arguments.error(0, "expected a protection the proposal offers"))?;
            mutate(engine, |copy| copy.apply_damage_contingency(&option, &mut proposal).map(|()| proposal))
        }
        "bestPublicParticipationUncached" => {
            let (card, conflict, role) = (arguments.card(0)?, arguments.conflict_value(1)?, arguments.parsed(2)?);
            json(JsNumber(engine.best_public_participation(card, &conflict, role)?))
        }
        "calculateNeutralizationThreshold" => json(JsNumber(engine.neutralization_threshold(arguments.card(0)?)?)),
        "calculateCardBehavior" => json(engine.calculate_card_behavior(arguments.card(0)?)?.as_deref()),
        "conditionAbilityAdmission" => json(engine.condition_ability_admission(
            arguments.card(0)?, &*arguments.conflict_value(1)?, arguments.parsed(2)?,
        )),
        "consultantsDeploy" => {
            let (actor, stored) = (arguments.text(0)?, arguments.optional_text(1)?.unwrap_or_default());
            mutate(engine, |copy| copy.consultants_deploy(actor, stored))
        }
        "continueDrawAwards" => mutate(engine, Engine::continue_draw_awards),
        "continuityPromotionTargets" => {
            json(engine.continuity_promotion_targets(arguments.text(0)?, &*arguments.conflict_value(1)?)?)
        }
        "continuityShadyEligible" => json(engine.continuity_shady_eligible(arguments.card(0)?, &*arguments.conflict_value(1)?)?),
        "continuityWonOnCards" => cards(engine, &engine.continuity_won_on_cards(arguments.text(0)?)?),
        "corporateRaceProtection" => json(engine.corporate_race_protection(arguments.text(0)?)?),
        // The races by seat; TypeScript answers with a map of sets.
        "factionAttackWardRaces" => {
            let mut wards = serde_json::Map::new();
            for seat in &engine.state.factions {
                let mut races = engine.faction_attack_ward_races(&seat.seat_id)?;
                races.sort_unstable();
                races.dedup();
                if !races.is_empty() {
                    wards.insert(seat.seat_id.clone(), serde_json::json!(races));
                }
            }
            json(wards)
        }
        "finishCharacterOpenControl" => {
            let (actor, option) = (arguments.text(0)?, arguments.text(1)?);
            mutate(engine, |copy| copy.finish_character_open_control(actor, option))
        }
        "finishControlBid" => {
            let (actor, id) = (arguments.text(0)?, arguments.text(1)?);
            mutate(engine, |copy| copy.finish_control_bid(actor, id))
        }
        "finishPrintedConflict" => {
            let (actor, source, target) = (arguments.text(0)?, arguments.text(1)?, arguments.optional_text(2)?);
            mutate(engine, |copy| copy.finish_printed_conflict(actor, source, target))
        }
        "finishPsiInfluenceBid" => {
            let (actor, lyta, sign) = (arguments.text(0)?, arguments.text(1)?, arguments.text(3)?);
            let amount: JsNumber = arguments.parsed(2)?;
            mutate(engine, |copy| copy.finish_psi_influence_bid(actor, lyta, amount.0, sign))
        }
        "finishSeatOppose" => {
            let (actor, enhancement, conflict) = (arguments.text(0)?, arguments.text(1)?, arguments.text(2)?);
            mutate(engine, |copy| copy.finish_seat_oppose(actor, enhancement, conflict))
        }
        "finishStopHostilities" => {
            let id = conflict_id(&arguments, 0)?;
            mutate(engine, |copy| copy.finish_stop_hostilities(id))
        }
        "forceAgendaDiscard" => {
            let id = &arguments.card(0)?.id;
            mutate(engine, |copy| copy.force_agenda_discard(id))
        }
        "freeRepairSources" => json(engine.free_repair_sources(arguments.text(0)?, arguments.card(1)?)?),
        "giveMarks" => {
            let (seat, marks, source) = (&arguments.seat(0)?.seat_id, arguments.parsed(1)?, arguments.text(2)?);
            let ongoing = arguments.parsed(3)?;
            mutate(engine, |copy| copy.give_marks(seat, &marks, source, ongoing))
        }
        "ignoresAttackDamageReductions" => json(engine.ignores_attack_damage_reductions(arguments.card(0)?)?),
        "isZathras" => json(engine.is_zathras(&*arguments.definition_value(0)?)),
        // TypeScript appends to the array it is given; the answer is what it appends to an empty one.
        "lateConflictExtraBallots" => mutate(engine, |copy| {
            let mut order = Vec::new();
            copy.add_legitimacy_ballots(&mut order)?;
            Ok(order)
        }),
        "messiahTargetAction" => optional(engine.messiah_target_action(arguments.card(0)?)
            .map(|action| serde_json::json!({"kind": action.kind, "conflicts": action.conflicts}))),
        "mobilizationPeaceRound" => mutate(engine, Engine::mobilization_peace_round),
        "opposedElderSupportBlocked" => {
            json(engine.opposed_elder_support_blocked(arguments.card(0)?, &*arguments.conflict_value(1)?)?)
        }
        "overwhelmedTargets" => json(engine.overwhelmed_targets(&*arguments.conflict_value(0)?)?),
        "participationAbilityValue" => json(JsNumber(engine.participation_ability_value(
            arguments.card(0)?, &*arguments.conflict_value(1)?, arguments.parsed(2)?, arguments.parsed(3)?,
        )?)),
        "perpetualWarSources" => json(engine.perpetual_war_sources(arguments.text(0)?)?),
        "personalProtectionPreviews" => optional(engine.personal_protection_previews(
            arguments.text(0)?, arguments.card(1)?, arguments.optional_text(2)?, arguments.optional_parsed(3)?.unwrap_or(false),
        )?),
        "pressureSources" => {
            let kind = arguments.text(0)?;
            let mut sources = Vec::new();
            for source in engine.state.instances.values() {
                if engine.in_play(source)
                    && engine.behavior(source)?.as_ref().and_then(|behavior| behavior.enhancement.as_deref()).is_some_and(|rule| {
                        let flag = match kind {
                            "informationOverload" => rule.information_overload,
                            "insurrection" => rule.insurrection,
                            "isolationism" => rule.isolationism,
                            "tensionDiscard" => rule.tension_discard,
                            "capturedHomeworldIncome" => rule.captured_homeworld_income,
                            _ => None,
                        };
                        flag == Some(true)
                    })
                    && !engine.host_text_blanked(source)?
                {
                    sources.push(source);
                }
            }
            json(sources)
        }
        "projectReplay" => json(engine.project_replay()?),
        "projectView" => {
            let parts = super::projection::ViewParts {
                replay: arguments.optional_parsed(1)?.unwrap_or(false),
                deck_knowledge: arguments.optional_parsed(2)?.unwrap_or(true),
                decisions: arguments.optional_parsed(3)?.unwrap_or(true),
                log: true,
            };
            let state = serde_json::to_value(&engine.state).map_err(ProbeError::Result)?;
            json(engine.project_view(arguments.text(0)?, &state, parts)?)
        }
        "promptAltruismReward" => mutate(engine, Engine::prompt_altruism_reward),
        "promptHomeworldBonus" => {
            let current = engine.current_resolving()?.map(|conflict| conflict.id.clone());
            mutate(engine, |copy| current.map_or(Ok(false), |id| copy.homeworld_bonus_offers(&id)))
        }
        "promptNGrath" => mutate(engine, Engine::prompt_ngrath),
        "queuePropagandaDraws" => {
            let (attacker, target, neutralized) = (arguments.text(0)?, arguments.text(1)?, arguments.parsed(2)?);
            mutate(engine, |copy| copy.queue_propaganda_draws(attacker, target, neutralized))
        }
        "racePsiWard" => json(engine.race_psi_ward(arguments.text(0)?, arguments.text(1)?)),
        "racialCommandOptions" => json(labelled(engine.racial_command_options(arguments.text(0)?)?)),
        "rangersTransferCandidate" => match engine.rangers_transfer_candidate()? {
            Some((fleet, targets)) => json(serde_json::json!({"fleet": engine.instance(&fleet)?, "targets": targets})),
            None => optional(None::<Value>),
        },
        "reactionThomasEnd" => mutate(engine, Engine::reaction_thomas_end),
        "reactionThomasGrants" => mutate(engine, Engine::reaction_thomas_grants),
        "recordBenefit" => {
            let (partial, persist) = (arguments.parsed(0)?, arguments.optional_parsed(1)?.unwrap_or(false));
            mutate(engine, |copy| copy.record_benefit_with(partial, persist))
        }
        "recoveryActions" => {
            let mut offers = super::action_options::Collected::default();
            engine.recovery_actions(arguments.text(0)?, &mut offers)?;
            json(offers.options)
        }
        "replacementFeatures" => json(engine.replacement_features()?),
        "requiredPurgeAmount" => json(JsNumber(engine.required_purge(arguments.text(0)?, arguments.parsed(2)?)?)),
        "resolveOption" => {
            let (actor, pending, ids) = (arguments.text(0)?, arguments.parsed(1)?, arguments.parsed::<Vec<String>>(2)?);
            mutate(engine, |copy| copy.resolve_option(actor, pending, &ids))
        }
        "responseChaos" => json(engine.response_chaos(arguments.text(0)?)),
        "responseDamageAvailable" => {
            json(JsNumber(engine.response_damage_available(arguments.card(0)?, arguments.text(1)? == "severe")?))
        }
        "returnDeployedConsultants" => mutate(engine, Engine::return_deployed_consultants),
        "roundNegationRemaining" => {
            let (frame, actor) = (arguments.parsed(0)?, arguments.text(1)?);
            let lose = arguments.optional_parsed(2)?.unwrap_or(false);
            mutate(engine, |copy| Ok(JsNumber(copy.round_negation_remaining(&frame, actor, lose)?)))
        }
        "sanctityActions" => json(engine.sanctity_actions(arguments.text(0)?)?),
        "searchReactionMeddleTargets" => json(engine.search_reaction_meddle_targets(arguments.card(0)?)?),
        "settleLoyaltyContests" => mutate(engine, Engine::settle_loyalty_contests),
        "shuffleOwnedDeck" => {
            let (actor, label) = (arguments.text(0)?, arguments.text(1)?);
            mutate(engine, |copy| copy.shuffle_owned_deck(actor, label))
        }
        "sourceEnhancementDiscount" => json(JsNumber(engine.source_enhancement_discount(
            &*arguments.seat_value(0)?, &*arguments.definition_value(1)?, arguments.optional_text(2)?,
        )?)),
        "teepSponsorMultiplier" => json(JsNumber(engine.teep_sponsor_multiplier(&*arguments.definition_value(0)?)?)),
        "unrestIncreasedSinceAction" => json(engine.unrest_increased_since_action(
            arguments.text(0)?, arguments.text(1)?, arguments.optional_parsed(2)?.unwrap_or(false),
        )?),
        "unstuckReplacementActions" => json(engine.unstuck_replacement_actions(arguments.text(0)?)?),
        "valensWarSources" => cards(engine, &engine.valens_war_sources(arguments.optional_text(0)?)?),
        // The generations by card; TypeScript answers with a map of sets.
        "warFleetAttackEntries" => {
            let mut entries = serde_json::Map::new();
            for (id, generation) in engine.war_fleet_attack_entries()? {
                let generation = generation.map_or_else(|| serde_json::json!({"$undefined": true}), Value::from);
                if let Value::Array(known) = entries.entry(id).or_insert_with(|| Value::Array(Vec::new()))
                    && !known.contains(&generation)
                {
                    known.push(generation);
                }
            }
            json(entries)
        }
        "weaknessActions" => json(engine.weakness_actions(arguments.text(0)?)?),
        "actionOptionsUncached" => {
            let (seat, mercenary) = (arguments.text(0)?, arguments.optional_parsed(1)?.unwrap_or(false));
            if arguments.optional_parsed(2)?.unwrap_or(false) {
                return Err(arguments.error(2, "not accepted here: with the action opportunities"));
            }
            mutate(engine, |copy| copy.probe_action_options_uncached(seat, mercenary))
        }
        "aftermathConflictContext" => {
            json(super::aftermath::aftermath_conflict_context(&*arguments.conflict_value(0)?)?.as_ref())
        }
        "applyBruderRemoval" => {
            let (attacker, target) = (&arguments.card(0)?.id, &arguments.card(1)?.id);
            mutate(engine, |copy| copy.apply_bruder_removal(attacker, target))
        }
        "applyExposedDeadlines" => mutate(engine, Engine::apply_exposed_deadlines),
        "applyInterventionPolicies" => mutate(engine, Engine::apply_intervention_policies),
        "applyOutcomeUnrest" => {
            let id = conflict_id(&arguments, 0)?;
            mutate(engine, |copy| copy.apply_outcome_unrest(id))
        }
        "attachWithMarkGain" => {
            let (source, host) = (&arguments.card(0)?.id, &arguments.card(1)?.id);
            mutate(engine, |copy| copy.attach_with_mark_gain(source, host))
        }
        "attachedMarkPreviews" => {
            if arguments.optional_parsed::<Value>(3)?.is_none() {
                return optional(engine.attached_mark_previews(
                    arguments.text(0)?, arguments.card(1)?, arguments.optional_text(2)?,
                    arguments.optional_parsed(4)?.unwrap_or(false),
                )?);
            }
            optional(engine.aftermath_mark_previews(
                arguments.text(0)?, arguments.card(1)?, arguments.optional_text(2)?, &*arguments.conflict_value(3)?,
            )?)
        }
        "attachedParticipationAbilities" => {
            json(engine.attached_participation_abilities(arguments.card(0)?, &*arguments.conflict_value(1)?)?)
        }
        "beginDeckBottomInspection" => {
            let (actor, source, deck) = (arguments.text(0)?, arguments.text(1)?, arguments.text(2)?);
            let amount: usize = arguments.parsed(3)?;
            let after = arguments.optional_text(4)?;
            mutate(engine, |copy| copy.begin_pci_deck_inspection(actor, source, deck, amount, after))
        }
        "beginFollowInspection" => {
            if arguments.text(1)? != "race-hands" {
                // The other kinds' ports also set `inspectionRewardDone`, which TypeScript's caller does.
                return Err(arguments.error(1, "not accepted here: another kind"));
            }
            let conflict = arguments.conflict(0)?;
            let seats = super::helpers::active_factions(&engine.state)
                .filter(|seat| conflict.target_race.as_deref() == Some(seat.race.as_str()))
                .map(|seat| seat.seat_id.clone())
                .collect();
            mutate(engine, |copy| copy.prompt_race_hand_inspections(&conflict.id, seats, false))
        }
        "beginPsiInfluenceBid" => {
            let (actor, source) = (arguments.text(0)?, arguments.text(1)?);
            let amount: JsNumber = arguments.parsed(2)?;
            let option = format!("psi-bid:{source}:{}", crate::model::js::number_to_string(amount.0));
            mutate(engine, |copy| copy.begin_psi_influence_bid(actor, &option))
        }
        "blackmailOptions" => json(engine.blackmail_options(&*arguments.conflict_value(0)?)?),
        "borrowSoulLegal" => json(engine.borrow_soul_legal(arguments.text(0)?, arguments.card(1)?)?),
        "calculateOutsideAttackTargets" => {
            let attacker = arguments.card(0)?;
            let special = arguments.optional_parsed(1)?.unwrap_or(false);
            let granted = arguments.optional_parsed(2)?.unwrap_or(false);
            let payer = arguments.optional_text(3)?.unwrap_or(&attacker.controller_seat);
            json(engine.outside_targets_of(attacker, payer, special.then_some(granted))?)
        }
        "cancelCouncilVote" => {
            let actor = arguments.text(0)?;
            let open = engine.state.vote_round.as_ref().is_some_and(|round| {
                round.kind == crate::model::VoteRoundKind::Council
                    && serde_json::to_value(round.phase).is_ok_and(|phase| phase == "before" || phase == "ballot")
            });
            if !open {
                return Err(EngineError::Rejected("There is no council vote to cancel.".to_owned()).into());
            }
            mutate(engine, |copy| copy.cancel_native_council_vote(actor))
        }
        "conflictRetargetCandidates" => json(engine.conflict_retarget_candidates(&*arguments.conflict_value(0)?)?),
        "consultantsStore" => {
            let (actor, group, card) = (arguments.text(0)?, arguments.text(1)?, arguments.text(2)?);
            mutate(engine, |copy| copy.consultants_store(actor, group, card))
        }
        "continueAttackDamageBatch" => mutate(engine, Engine::continue_waiting_damage_batch),
        "copyAgendaAllowed" => {
            let definition: CardDefinition = arguments.parsed(1)?;
            let physical = arguments.optional_text(2)?.map(|_| arguments.card(2)).transpose()?;
            json(engine.copy_agenda_allowed(arguments.text(0)?, &definition, physical)?)
        }
        "damagedAftermathOverride" => {
            let effect = arguments.filled(1, serde_json::json!({
                "ops": [], "needsWon": null, "needsParticipant": false, "needsSupported": false,
            }))?;
            json(engine.damaged_aftermath_override(&*arguments.conflict_value(0)?, &effect)?)
        }
        "endCivilWar" => {
            let race = arguments.text(0)?;
            mutate(engine, |copy| copy.end_civil_war(race))
        }
        "enhancementMoveHosts" => {
            cards(engine, &engine.enhancement_move_hosts(arguments.text(0)?, arguments.card(1)?)?)
        }
        "enhancementUpkeepCost" => {
            let source = arguments.card(0)?;
            let actor = engine.faction_enhancement_targets(source)?.into_iter().next()
                .unwrap_or_else(|| source.controller_seat.clone());
            optional(engine.translated_upkeep_cost(source, &actor)?)
        }
        "entryMarkRequirementMet" => {
            let need = arguments.parsed(1)?;
            let actual: Option<JsNumber> = arguments.optional_parsed(2)?;
            let extra: Option<JsNumber> = arguments.optional_parsed(3)?;
            json(engine.entry_mark_requirement_met_with(
                arguments.text(0)?, &need, actual.map(|actual| actual.0), extra.map_or(0.0, |extra| extra.0),
            )?)
        }
        "expireOngoingCards" => mutate(engine, Engine::expire_ongoing_cards),
        "expulsionProtected" => json(engine.expulsion_protected(arguments.text(0)?)?),
        "eyesConflictLegal" => json(engine.eyes_conflict_legal(&*arguments.conflict_value(0)?)?),
        "factionConflictSupport" => json(JsNumber(
            engine.faction_conflict_support(&*arguments.conflict_value(0)?, arguments.text(1)?)?,
        )),
        "factionHasMark" => json(engine.faction_has_mark(&*arguments.seat_value(0)?, arguments.parsed(1)?)?),
        "finishActivate" => {
            let (actor, id, target) = (arguments.text(0)?, arguments.text(1)?, arguments.optional_text(2)?);
            for index in [3, 4, 6, 9, 10, 11, 12, 13] {
                if arguments.optional_parsed::<Value>(index)?.is_some() {
                    return Err(arguments.error(index, "not accepted here: a chosen part"));
                }
            }
            let amount: Option<JsNumber> = arguments.optional_parsed(7)?;
            let activated = match arguments.optional_parsed::<ActivatedBehavior>(5)? {
                Some(activated) => Some(activated),
                None => match engine.state.instances.get(id) {
                    Some(card) => engine.behavior(card)?.as_deref()
                        .and_then(|behavior| super::action_options::activated_of(behavior).cloned()),
                    None => None,
                },
            };
            let Some(activated) = activated else {
                return Err(EngineError::Rejected("That ability is not available.".to_owned()).into());
            };
            let amount = amount.map(|amount| amount.0);
            let strength = arguments.optional_parsed::<Value>(8)?.map(|choice| {
                let text = |key: &str| choice.get(key).and_then(Value::as_str).map(str::to_owned);
                Ok::<_, ProbeError>(super::activation_command::StrengthChoice {
                    paid: choice.get("paid").and_then(Value::as_f64).ok_or_else(|| arguments.error(8, "expected what is paid"))?,
                    role: text("role").ok_or_else(|| arguments.error(8, "expected a role"))?,
                    side_seat: text("sideSeat"),
                })
            }).transpose()?;
            mutate(engine, |copy| match &strength {
                Some(_) => copy.finish_activate_with(actor, id, target, &activated, amount, strength.as_ref(), None),
                None => copy.finish_activate(actor, id, target, &activated, amount),
            })
        }
        "forceMajeureVictory" => json(engine.force_majeure_victory(arguments.text(0)?, arguments.card(1)?)?),
        "freeCharacterEntryActions" => json(engine.free_character_entry_actions(arguments.text(0)?)?),
        "handFilteringPreviews" => {
            let source = arguments.card(1)?;
            if !engine.behavior(source)?.is_some_and(|b| b.id == "group.imperial-telepaths") {
                return optional(None::<Value>);
            }
            optional(engine.imperial_activation_forecast(arguments.text(0)?, source)?)
        }
        "hasMarkedFleetDuty" => json(engine.has_marked_fleet_duty(arguments.text(0)?)?),
        "homeworldBonusLegal" => json(engine.homeworld_bonus_legal(arguments.card(0)?, arguments.text(1)?)?),
        "hostCannotLeadFleets" => json(engine.host_cannot_lead_fleets(arguments.card(0)?)?),
        "isaTradeAdmission" => json(engine.isa_trade_admission()?),
        "justinBlocksAftermath" => {
            json(engine.justin_blocks_aftermath(arguments.card(0)?, &*arguments.conflict_value(1)?)?)
        }
        "ledFleetAttackPermissions" => json(engine.led_fleet_attack_permissions(arguments.card(0)?)?),
        "locationConflictTargets" => {
            let partial: Value = arguments.parsed(1)?;
            let kind = partial.get("type").and_then(Value::as_str)
                .ok_or_else(|| arguments.error(1, "expected a conflict type"))?;
            let ids = engine.location_conflict_targets(arguments.text(0)?, kind, &arguments.parsed(2)?)?;
            let mut options = Vec::new();
            for id in ids {
                let label = engine.def(engine.instance(&id)?)?.name.clone();
                options.push((id, label));
            }
            json(labelled(options))
        }
        "luxuryHealing" => json(engine.luxury_healing(arguments.card(0)?)?),
        "mandatoryOppositionConflicts" => {
            let ids = engine.mandatory_opposition_conflicts(arguments.card(0)?)?;
            json(ids.iter().filter_map(|id| engine.state.conflicts.iter().find(|c| c.id == *id)).collect::<Vec<_>>())
        }
        "markedPlayRecords" => json(engine.marked_play_records()?.into_iter().map(|record| {
            let mut entry = serde_json::json!({
                "key": record.key, "definitionId": record.definition_id, "playerSeat": record.player_seat,
            });
            if let (Some(turn), Some(fields)) = (record.turn, entry.as_object_mut()) {
                fields.insert("turn".to_owned(), Value::from(turn));
            }
            entry
        }).collect::<Vec<_>>()),
        "namedRotationCandidates" => cards(engine, &engine.named_rotation_candidates(
            arguments.text(0)?, arguments.card(1)?, &arguments.parsed(2)?,
        )?),
        "officerExchangeBetween" => json(engine.officer_exchange_between(arguments.text(0)?, arguments.text(1)?)?),
        "ongoingMothershipGrant" => {
            json(engine.ongoing_mothership_grant(arguments.card(0)?, &*arguments.conflict_value(1)?)?)
        }
        "ongoingSources" => json(engine.ongoing_sources(arguments.parsed(0)?)?),
        "ongoingSponsored" => {
            let (id, actor) = (&arguments.card(0)?.id, arguments.text(1)?);
            mutate(engine, |copy| copy.ongoing_galen_sponsorship(id, actor))
        }
        "ongoingTradePactTarget" => {
            let spec: Option<crate::model::ConflictBehavior> = arguments.optional_parsed(1)?;
            json(engine.ongoing_trade_pact_target(arguments.text(0)?, spec.as_ref(), &*arguments.seat_value(2)?)?)
        }
        "participantHalfDamageSeats" => {
            json(engine.participant_half_damage_seats(&*arguments.conflict_value(0)?))
        }
        "payStandstillInitiateCost" => {
            let actor = arguments.text(0)?;
            mutate(engine, |copy| copy.pay_standstill_initiate_cost(actor))
        }
        "printedConflictTargets" => {
            let kind = engine.printed_conflict_kind(arguments.card(0)?)?;
            json(engine.printed_conflict_target_cards(kind.unwrap_or(""))?)
        }
        "promptCharacterConflictTarget" => {
            let (actor, partial, spec) = (arguments.text(0)?, arguments.parsed(1)?, arguments.parsed(2)?);
            mutate(engine, |copy| copy.prompt_character_conflict_target(actor, partial, &spec))
        }
        "promptLocationConflictTarget" => {
            let (actor, partial) = (arguments.text(0)?, arguments.parsed(1)?);
            // The gate is TypeScript's whole argument; the conflict type is only there to fill the record.
            let spec: crate::model::ConflictBehavior = serde_json::from_value(serde_json::json!({
                "targetLocation": arguments.parsed::<Value>(2)?,
                "conflictType": args.get(1).and_then(|partial| partial.get("type")).cloned().unwrap_or(Value::Null),
            })).map_err(|error| arguments.error(2, error.to_string()))?;
            mutate(engine, |copy| copy.prompt_location_conflict_target(actor, partial, &spec))
        }
        "promptMandatoryFleetOpposition" => mutate(engine, Engine::prompt_mandatory_fleet_opposition),
        "promptOverwhelmed" => mutate(engine, Engine::prompt_overwhelmed),
        "promptRangersTransfer" => mutate(engine, Engine::prompt_rangers_transfer),
        "promptResolutionService" => mutate(engine, Engine::prompt_resolution_service),
        "reconcileConditionalEnhancements" => mutate(engine, Engine::reconcile_conditional_enhancements),
        "reconcileDrakhEnhancementCustody" => mutate(engine, Engine::reconcile_drakh_enhancement_custody),
        "reconcileFleetLeaderEligibility" => mutate(engine, Engine::reconcile_fleet_leader_eligibility),
        "reconcileMarkBoundCharacters" => mutate(engine, Engine::reconcile_mark_bound_characters),
        "reconcileOngoingCharacters" => mutate(engine, Engine::reconcile_ongoing_characters),
        "reconcileResolutionPsiDeparture" => mutate(engine, Engine::reconcile_resolution_psi_departure),
        "reconcileResponseRecalled" => mutate(engine, Engine::reconcile_response_recalled),
        "refundTemporaryInfluence" => {
            let (seat, amount) = (&arguments.seat(0)?.seat_id, arguments.parsed(1)?);
            mutate(engine, |copy| copy.refund_temporary_influence(seat, amount))
        }
        "replacementTermsLegal" => json(engine.replacement_terms_legal(
            arguments.card(0)?, arguments.card(1)?, arguments.optional_parsed(2)?.unwrap_or(false),
        )?),
        "reprisalGroups" => cards(engine, &engine.reprisal_groups(&*arguments.conflict_value(0)?)?),
        "responsePrioritiesPayers" => {
            cards(engine, &engine.response_priorities_payers(arguments.text(0)?, arguments.card(1)?)?)
        }
        "roundForsakenCapture" => {
            let (source, target) = (&arguments.card(0)?.id, &arguments.card(1)?.id);
            mutate(engine, |copy| copy.round_forsaken_capture(source, target))
        }
        "selectOpening" => {
            let (actor, opening) = (arguments.text(0)?, arguments.parsed(1)?);
            mutate(engine, |copy| copy.select_opening(actor, &opening))
        }
        "setUnrest" => {
            let seat = &arguments.seat(0)?.seat_id;
            let proposed: JsNumber = arguments.parsed(1)?;
            mutate(engine, |copy| copy.set_unrest(seat, proposed.0, "", seat))
        }
        "settleOngoingDuties" => mutate(engine, Engine::settle_ongoing_duties),
        "specialistTargetLegal" => {
            let target = arguments.optional_text(3)?.and_then(|id| engine.state.instances.get(id));
            json(engine.specialist_target_legal(arguments.text(0)?, arguments.card(1)?, arguments.text(2)?, target)?)
        }
        "supplyOnly" => json(engine.supply_only(arguments.card(0)?)?),
        "takingCreditTargets" => json(engine.drakh_target_conflicts("", false)?),
        "transferRating" => {
            let (donor, recipient) = (&arguments.seat(0)?.seat_id, &arguments.seat(1)?.seat_id);
            if args.len() > 3 {
                return Err(arguments.error(3, "not accepted here: a temporary transfer"));
            }
            let amount: JsNumber = arguments.parsed(2)?;
            // TypeScript returns a refusal instead of throwing it.
            match mutate(engine, |copy| copy.transfer_rating(donor, recipient, amount.0, None)) {
                Err(ProbeError::Engine(EngineError::Rejected(message))) => json(message),
                outcome => outcome,
            }
        }
        "unitedFleetReady" => {
            json(engine.united_fleet_ready(&arguments.seat_value(0)?.seat_id, arguments.card(1)?)?)
        }
        "warEndTargetAllowed" => {
            let pair: [String; 2] = arguments.parsed(1)?;
            let [left, right] = &pair;
            json(engine.war_end_target_allowed(arguments.text(0)?, [left, right])?)
        }
        "warPairAllowance" => json(engine.war_pair_allowance(arguments.card(0)?)?),
        "workingRaceChoices" => json(engine.working_race_choices(arguments.card(0)?, arguments.card(1)?)?),
        "workingSponsorDiscount" => {
            let definition: CardDefinition = arguments.parsed(1)?;
            json(JsNumber(engine.working_sponsor_discount(
                &*arguments.seat_value(0)?, &definition, arguments.optional_text(2)?,
            )?))
        }
        "attackOutgoingBonus" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one attacker card"));
            }
            json(JsNumber(engine.attack_outgoing_bonus(arguments.card(0)?)?))
        }
        "activeHostEnhancements" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one host card"));
            }
            json(engine.active_host_enhancements(arguments.card(0)?)?)
        }
        "agendaFleetAttackBonus" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected attacker and target fleets"));
            }
            json(JsNumber(engine.agenda_fleet_attack_bonus(arguments.card(0)?, arguments.card(1)?)?))
        }
        "attackPacketAmount" if (2..=3).contains(&args.len()) => {
            let proposal: crate::model::DamageProposal = arguments.parsed(0)?;
            let target = arguments.card_value(1)?;
            let source = match args.get(2) {
                None | Some(Value::Null) => None,
                Some(Value::Object(fields))
                    if fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true)) => None,
                Some(_) => Some(arguments.card_value(2)?),
            };
            json(JsNumber(engine.attack_packet_amount(
                super::attack_damage::Packet::of(&proposal),
                target.as_ref(),
                source.as_ref().map(|card| card.as_ref()),
            )?))
        }
        "abilityActionPlans" if args.len() == 1 => {
            json(engine.probe_ability_action_plans(arguments.text(0)?)?)
        }
        "abilityActionTargets" if args.len() == 1 => {
            let plan: Value = arguments.parsed(0)?;
            json(engine.probe_ability_action_targets(&plan)?)
        }
        "reconcileFleetAttackMarks" if args.is_empty() => {
            mutate(engine, |copy| copy.reconcile_fleet_attack_marks())
        }
        "reconcileTimingEnhancements" if args.is_empty() => {
            mutate(engine, |copy| copy.reconcile_timing_enhancements())
        }
        "canCycleHand" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected actor and source agenda"));
            }
            let actor = arguments.text(0)?;
            let source = arguments.card(1)?;
            json(engine.can_cycle_hand(actor, source)?)
        }
        "canPayActionDuty" if args.len() == 2 => {
            let actor = arguments.text(0)?;
            let source = arguments.card_value(1)?;
            let mut is_live_source = false;
            for live in engine.state.instances.values() {
                if live.id == source.id && engine.action_duty_cost(actor, live)?.is_some() {
                    is_live_source = true;
                    break;
                }
            }
            json(is_live_source && engine.payable_action_duty(actor, source.as_ref())?.is_some())
        }
        "canTransferToBabylon" if args.len() == 2 => {
            json(engine.can_transfer_to_babylon(arguments.text(0)?, arguments.card(1)?)?)
        }
        "conflictPermitsMilitary" if args.len() == 1 => {
            let conflict = arguments.conflict_value(0)?;
            json(engine.conflict_permits_military(conflict.as_ref())?)
        }
        "eventModes" if args.len() == 2 => {
            json(engine.event_modes(arguments.text(0)?, arguments.card(1)?)?)
        }
        "feintSheridans" if args.len() == 1 => {
            json(engine.feint_sheridans(arguments.text(0)?)?)
        }
        "hiddenAgentSources" if args.len() == 1 => {
            json(engine.hidden_agent_sources(arguments.text(0)?)?)
        }
        "medicalPakmara" => {
            if !args.is_empty() {
                return Err(arguments.error(args.len(), "expected no optional affordability arguments"));
            }
            let mut cards = Vec::new();
            for card in engine.state.instances.values() {
                if !engine.in_play(card)
                    || engine.def(card)?.primary_type != CardType::Character
                    || card.cannot_heal_until_turn.flatten() == Some(engine.state.turn)
                {
                    continue;
                }
                if engine.is_species_member(card, "Pak'ma'ra")? {
                    cards.push(card);
                }
            }
            json(cards)
        }
        "medicalDonors" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one actor seat"));
            }
            let actor = arguments.text(0)?;
            mutate(engine, |copy| copy.medical_donors(actor))
        }
        "conflictSource" => {
            if args.len() != 1 { return Err(arguments.error(args.len(), "expected one card")); }
            json(engine.conflict_source(arguments.card(0)?)?)
        }
        "fleetRepairBlocked" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one card"));
            }
            json(engine.fleet_repair_blocked(arguments.card(0)?)?)
        }
        "isHomeworld" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one card"));
            }
            json(engine.is_homeworld(arguments.card(0)?)?)
        }
        "effectiveLoyalties" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one card"));
            }
            let card = arguments.card(0)?;
            let definition = engine.def(card)?;
            json(engine.reader().effective_loyalties(card, definition.as_ref())?)
        }
        "eventStrengthConflictLegal" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected an event and conflict"));
            }
            let event: crate::model::EventBehavior = arguments.parsed(0)?;
            let conflict = arguments.conflict(1)?;
            let oppose = event.conflict_strength.as_ref().is_some_and(|strength| {
                strength.mode == crate::model::EventBehaviorConflictStrengthMode::Oppose
            });
            json(super::events::event_strength_conflict_legal(
                conflict,
                event.conflict_type.as_deref(),
                oppose,
            ))
        }
        "playerEnhancements" if args.len() == 1 => {
            json(engine.player_enhancements(arguments.text(0)?)?)
        }
        "supportProviders" if args.len() == 1 => {
            let conflict = arguments.conflict_value(0)?;
            json(engine.support_providers(&conflict)?)
        }
        "supportingSponsorsActive" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one seat ID"));
            }
            json(engine.supporting_sponsors_active(arguments.text(0)?)?)
        }
        "promptFlagshipTransfers" if args.len() == 2 => {
            let timing = arguments.text(0)?.to_owned();
            let seats: Vec<String> = arguments.parsed(1)?;
            mutate(engine, |copy| copy.probe_flagship_transfers(&timing, &seats))
        }
        "drakhBatchActions" if args.len() == 1 => json(engine.drakh_batch_actions(arguments.text(0)?, true)?),
        "drakhExchangePairs" if args.len() == 1 => {
            let mut pairs = Vec::new();
            for pair in engine.drakh_exchange_pairs(arguments.text(0)?)? {
                pairs.push(serde_json::json!({
                    "down": engine.instance(&pair.down)?,
                    "up": engine.instance(&pair.up)?,
                    "cost": pair.cost,
                }));
            }
            json(pairs)
        }
        "pawnLive" if args.len() == 2 => json(engine.pawn_live(arguments.text(0)?, arguments.card(1)?)),
        "pawnConflictTargets" if args.len() == 1 => json(engine.pawn_conflict_targets(arguments.text(0)?)?),
        "contextualControlPreviews" if args.len() == 2 => {
            match engine.contextual_control_previews(arguments.text(0)?, arguments.card(1)?, None)? {
                Some(quotes) => json(quotes),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        // `contextualControlPreviews(actor, source, {mode, targetId, payerId, grantId})`: the chaos
        // and pain-action modes. Other filter fields are not translated.
        "contextualControlPreviews" if args.len() == 3 => {
            let filter = arguments.values.get(2).and_then(Value::as_object)
                .ok_or_else(|| arguments.error(2, "expected a filter record"))?;
            if filter.keys().any(|key| !["mode", "targetId", "payerId", "grantId"].contains(&key.as_str())) {
                return Err(arguments.error(2, "unsupported filter fields"));
            }
            let field = |key: &str| filter.get(key).and_then(Value::as_str);
            let (actor, source) = (arguments.text(0)?, arguments.card(1)?);
            let quotes = match field("mode") {
                Some("chaos") if field("payerId").is_none() && field("grantId").is_none() => {
                    let quote = super::drakh_exchange::DrakhQuote {
                        chaos: true,
                        target_id: field("targetId"),
                        ..super::drakh_exchange::DrakhQuote::default()
                    };
                    engine.drakh_control_previews(actor, source, quote)?
                }
                Some("pain-action") => {
                    let payer = field("payerId").ok_or_else(|| arguments.error(2, "expected a payerId"))?;
                    let grant = field("grantId").ok_or_else(|| arguments.error(2, "expected a grantId"))?;
                    engine.pain_action_control_previews(actor, payer, grant, field("targetId"), None)?
                }
                _ => return Err(arguments.error(2, "unsupported filter mode")),
            };
            match quotes {
                Some(quotes) => json(quotes),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "timeJumpCandidates" if args.len() == 1 => {
            let candidates = engine.time_jump_candidates(arguments.text(0)?)?;
            let mut cards = Vec::with_capacity(candidates.len());
            for id in candidates {
                cards.push(engine.state.instances.get(&id).ok_or(EngineError::Invariant(
                    "time-jump candidate disappeared from the state",
                ))?);
            }
            json(cards)
        }
        "visibleAppliedMarks" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one card"));
            }
            json(engine.visible_applied_marks(arguments.card(0)?)?)
        }
        "warInitiationPayment" => {
            if !(1..=3).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected actor, optional target and race-wide flag"));
            }
            let race_wide = match args.get(2) {
                None => false,
                Some(value) if value.get("$undefined") == Some(&Value::Bool(true)) => {
                    false
                }
                Some(value) => value
                    .as_bool()
                    .ok_or_else(|| arguments.error(2, "expected a boolean"))?,
            };
            let target = arguments.optional_text(1)?.filter(|target| !target.is_empty());
            json(JsNumber(engine.war_initiation_payment(arguments.text(0)?, target, race_wide)?))
        }
        "krantzDuties" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one actor"));
            }
            json(engine.krantz_duties(arguments.text(0)?)?)
        }
        "hostReadyInfluenceCost" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one host card"));
            }
            json(JsNumber(engine.host_ready_influence_cost(arguments.card(0)?)?))
        }
        "hostReadyingBlocked" => {
            if !(1..=2).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected a card and optional preserveActions"));
            }
            let preserve_actions = match args.get(1) {
                None | Some(Value::Null) => false,
                Some(Value::Object(fields))
                    if fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true)) => false,
                Some(_) => arguments.parsed(1)?,
            };
            let host = arguments.card(0)?;
            if preserve_actions {
                json(engine.ready_target_blocked_except_led_fleet(host)?)
            } else {
                json(engine.host_readying_blocked(host)?)
            }
        }
        "recordUnrestChange" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected a seat and a whole unrest delta"));
            }
            let seat = &arguments.seat(0)?.seat_id;
            let amount = arguments.parsed(1)?;
            mutate(engine, |copy| copy.record_unrest_change(seat, amount))
        }
        "hostRepairMaxPerTurn" => json(JsNumber(
            engine.host_repair_max_per_turn(arguments.card(0)?)?,
        )),
        "participantFleets" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one conflict"));
            }
            json(engine.participant_fleet_cards(arguments.conflict(0)?)?)
        }
        "personalQuestExposed" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one card"));
            }
            json(engine.personal_quest_exposed(arguments.card(0)?)?)
        }
        "futilityParticipationCost" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected card and ability"));
            }
            json(JsNumber(engine.futility_participation_cost(arguments.card(0)?, arguments.parsed(1)?)?))
        }
        "tableAgendaLegal" => json(engine.table_agenda_legal(
            arguments.text(0)?, arguments.card(1)?,
        )?),
        "targetedMarkRequirementMet" => {
            if !(3..=4).contains(&arguments.values.len()) { return Err(arguments.error(3, "expected three or four arguments")); }
            let requirement=arguments.optional_parsed::<crate::model::MarkAmount>(1)?;
            let faction_target=arguments.optional_parsed::<bool>(3)?.unwrap_or(false);
            json(engine.targeted_mark_requirement_met(arguments.text(0)?,requirement.as_ref(),arguments.text(2)?,faction_target)?)
        }
        "resolutionPreview" => Ok(ProbeValue::Plain(
            engine.resolution_preview(&arguments.conflict(0)?.id)?,
        )),
        "reactionShadowBudget" => json(engine.reaction_shadow_grants(arguments.text(0)?)?.into_iter()
            .map(|(source, generation, amount)| serde_json::json!({
                "sourceId": source, "generation": generation, "turn": engine.state.turn, "amount": amount,
            }))
            .collect::<Vec<_>>()),
        "resolutionContingencyEligible" => json(engine.resolution_contingency_eligible(arguments.card(0)?)?),
        "resolutionParticipantEntries" => json(engine.resolution_participant_entries(arguments.conflict(0)?)),
        "lastDitchTargets" => json(engine.last_ditch_targets(
            arguments.text(0)?, arguments.conflict(1)?,
        )?),
        "resolutionRevealEligible" if args.len() == 3 => {
            let card = arguments.card(0)?;
            let conflict = arguments.conflict_value(1)?;
            let mode = match arguments.text(2)? {
                "forbid-lost" => Some(crate::model::ContingencyBehaviorResolutionEffect::ForbidLost),
                "use-psi" => Some(crate::model::ContingencyBehaviorResolutionEffect::UsePsi),
                _ => None,
            };
            let Some(mode) = mode else { return json(false); };
            json(engine.resolution_reveal_eligible(card, &conflict, mode)?)
        }
        "resolutionReactionEligible" if args.len() == 3 => {
            let source = arguments.card(0)?;
            let conflict = arguments.conflict_value(1)?;
            if !engine.state.conflicts.iter().any(|entry| entry == conflict.as_ref()) {
                return Err(arguments.error(1, "not accepted here: detached conflict"));
            }
            let trigger: crate::model::ContingencyTrigger = arguments.parsed(2)?;
            json(engine.resolution_reaction_eligible(source, conflict.as_ref(), trigger)?)
        }
        "sponsorshipConspiracy" => {
            let seat = arguments.seat_value(0)?;
            let definition: CardDefinition = arguments.parsed(1)?;
            json(JsNumber(engine.sponsorship_conspiracy(&seat, &definition)?))
        }
        "action-lifetime.beginCardAction" if args.len() == 2 => {
            let card = arguments.card(0)?;
            let key = arguments.text(1)?;
            mutate(engine, |copy| {
                let id = copy.begin_card_action(&card.id, key)?;
                copy.state.source_actions.iter().flatten().find(|action| action.id == id)
                    .cloned().ok_or(EngineError::Invariant("a newly begun fixture action"))
            })
        }
        "action-lifetime.latestCardAction" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one source card"));
            }
            let card = arguments.card(0)?;
            match engine.latest_card_action(&card.id, card.entry_generation) {
                Some(action) => json(action),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "actionOpportunityPreview" => {
            if !(2..=3).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected actor, source card, and selection"));
            }
            let actor = arguments.text(0)?;
            let source = arguments.card(1)?;
            let selection: Value = arguments.optional_parsed(2)?.unwrap_or_else(|| serde_json::json!({}));
            let fields = selection.as_object().ok_or_else(|| arguments.error(2, "expected a selection"))?;
            let text = |key: &str| fields.get(key).and_then(Value::as_str).map(str::to_owned);
            if fields.keys().any(|key| !matches!(key.as_str(), "targetRef" | "signedAmount" | "destinationFactionSeat" | "mark" | "leadRef")) {
                return Err(arguments.error(2, "not accepted here: a selection field"));
            }
            let picked = super::opportunity::Selection {
                target: text("targetRef"),
                signed: fields.get("signedAmount").and_then(Value::as_f64),
                destination: text("destinationFactionSeat"),
                mark: text("mark"),
            };
            let lead = text("leadRef");
            match engine.action_opportunity_preview(actor, source, &picked, lead.as_deref())? {
                Some(quote) => json(quote),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "action-lifetime.ledFleetIds" if args.len() == 1 => {
            json(super::stat_reads::led_fleet_ids(&engine.state, arguments.card(0)?))
        }
        "readyTargetLegal" => json(engine.ready_target_legal(arguments.text(0)?, &arguments.parsed::<crate::model::ReadyActionSpec>(1)?, arguments.card(2)?)?),
        "lateConflictTarget" => {
            if args.len() != 3 {
                return Err(arguments.error(args.len(), "expected an actor, conflict behavior and target ID"));
            }
            arguments.text(0)?;
            json(engine.late_conflict_target(&arguments.parsed(1)?, arguments.text(2)?)?)
        }
        "reviewedConflictTargetLegal" => {
            if args.len() != 3 {
                return Err(arguments.error(args.len(), "expected an actor, conflict behavior and target ID"));
            }
            json(engine.reviewed_conflict_target_legal(
                arguments.text(0)?,
                &arguments.parsed(1)?,
                arguments.text(2)?,
            )?)
        }
        "elderCancelConflicts" => {
            if !args.is_empty() {
                return Err(arguments.error(args.len(), "expected no arguments"));
            }
            let conflicts = engine.state.conflicts.iter().filter(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && (conflict.war
                        || conflict.card_instance_id.as_deref().is_some_and(|id| !id.is_empty()))
            }).collect::<Vec<_>>();
            json(conflicts)
        }
        "lateConflictAdmission" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected actor and conflict card"));
            }
            let actor = arguments.text(0)?;
            let card = arguments.card(1)?;
            let spec = engine
                .behavior(card)?
                .as_ref()
                .and_then(|behavior| behavior.conflict.as_deref())
                .cloned();
            json(engine.late_conflict_admission(actor, card, spec.as_ref())?)
        }
        "conversionSources" => json(engine.conversion_sources(arguments.card(0)?, arguments.parsed::<AbilityName>(1)?)?),
        "assistantFor" => {
            let seat = arguments.seat_value(0)?;
            json(engine.assistant_for(&seat, arguments.card(1)?)?)
        }
        "activeTurnRules" => json(engine.active_turn_rules(arguments.parsed::<crate::model::TurnRuleKind>(0)?)),
        "activatedInfluenceCost" if matches!(args.len(), 3 | 4) => {
            use super::activation_options::{foreign_activation_surcharge, sniper_activation, supported};
            let actor = arguments.text(0)?;
            let source = arguments.card(1)?;
            let ability: ActivatedBehavior = arguments.parsed(2)?;
            if args.len() == 4 {
                if !sniper_activation(&ability)
                    || !engine.behavior(source)?.is_some_and(|behavior| behavior.id == "character.sniper")
                {
                    return Err(arguments.error(3, "only the Sniper's price is quoted for a target"));
                }
                return json(JsNumber(engine.sniper_target_cost(actor, arguments.card(3)?)?));
            }
            let cost = engine.activation_cost(actor, source, supported(&ability)?)?;
            json(JsNumber(cost + foreign_activation_surcharge(actor, source, &ability)))
        }
        "activatedTargetLegal" => {
            // Cases call TypeScript's actor/source/ability form. The shadow sends a choice index.
            if matches!(args, [Value::String(_), Value::String(_), Value::Object(_), ..])
                && args.len() <= 5
            {
                let actor = arguments.text(0)?;
                let source = arguments.card(1)?;
                let ability: ActivatedBehavior = arguments.parsed(2)?;
                let target = arguments
                    .optional_text(3)?
                    .map(|id| engine.instance(id))
                    .transpose()?;
                // TypeScript's targetId default applies to undefined, but not explicit null.
                let target_id = match args.get(4) {
                    Some(Value::Null) => None,
                    _ => arguments
                        .optional_text(4)?
                        .or_else(|| target.map(|card| card.id.as_str())),
                };
                return json(engine.activation_target_legal(
                    actor,
                    source,
                    supported(&ability)?,
                    target,
                    target_id,
                )?);
            }
            let id = arguments.card(0)?.id.as_str();
            let index: usize = arguments.parsed(1)?;
            let target: Option<String> = arguments.parsed(2)?;
            json(engine.probe_activated_target_legal(id, index, target.as_deref())?)
        }
        "sharedActivationAvailable" => json(engine.probe_shared_activation_available(
            arguments.text(0)?,
            &arguments.card(1)?.id,
            arguments.parsed(2)?,
        )?),
        "activationChoices" => match engine.behavior(arguments.card(0)?)? {
            Some(behavior) => json(super::action_options::activation_choices(&behavior)),
            None => json(Vec::<ActivatedBehavior>::new()),
        },
        "activationAnswer" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let (pick, stale) = (arguments.parsed(2)?, arguments.parsed(3)?);
            mutate(engine, |copy| {
                copy.probe_activation_answer(seat, &id, pick, stale)
            })
        }
        "actionOptionBanned" => json(engine.action_option_banned(arguments.text(0)?)?),
        "actionOptionsReadied" => {
            let seat = arguments.text(0)?;
            mutate(engine, |copy| copy.probe_readied_options(seat))
        }
        "lead" => {
            let (actor, leader) = (arguments.text(0)?, arguments.text(1)?);
            let fleet = arguments.text(2)?;
            mutate(engine, |copy| {
                copy.probe_lead(actor, leader, fleet, false, false)
            })
        }
        "leadReadied" => {
            let (actor, leader) = (arguments.text(0)?, arguments.text(1)?);
            let fleet = arguments.text(2)?;
            mutate(engine, |copy| {
                copy.probe_lead(actor, leader, fleet, true, false)
            })
        }
        "leadCommitted" => {
            let (actor, leader) = (arguments.text(0)?, arguments.text(1)?);
            let fleet = arguments.text(2)?;
            mutate(engine, |copy| {
                copy.probe_lead(actor, leader, fleet, true, true)
            })
        }
        "leaveReady" => {
            if !args.is_empty() {
                return Err(arguments.error(args.len(), "unsupported argument count"));
            }
            mutate(engine, |copy| copy.leave_ready())
        }
        "beginActivate" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            mutate(engine, |copy| copy.probe_begin_activate(seat, &id, false))
        }
        "beginActivateReadied" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            mutate(engine, |copy| copy.probe_begin_activate(seat, &id, true))
        }
        "finishAftermathPlay" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let conflict = arguments.text(2)?;
            let target = match args.get(3) {
                None | Some(Value::Null) => None,
                Some(Value::Object(fields))
                    if fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true)) => None,
                Some(Value::String(target)) => Some(target.clone()),
                Some(Value::Array(targets)) if targets.is_empty() => None,
                Some(Value::Array(targets)) if targets.len() == 1 => {
                    Some(targets.first().and_then(Value::as_str)
                        .ok_or_else(|| arguments.error(3, "target list must contain a string"))?.to_owned())
                }
                Some(Value::Array(_)) => return Err(arguments.error(3, "expected at most one target")),
                Some(_) => return Err(arguments.error(3, "expected a target ID or target list")),
            };
            mutate(engine, |copy| {
                copy.probe_finish_aftermath_play(seat, &id, conflict, target.as_deref())
            })
        }
        "casualtyBoard" => json(engine.probe_casualty_board(arguments.text(0)?)?),
        "casualtyTargetLegal" => {
            let seat = arguments.text(0)?;
            let kind = arguments.parsed(1)?;
            json(engine.casualty_target_legal(seat, kind, arguments.card(2)?)?)
        }
        "casualtyTreatment" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let definition = arguments.text(2)?;
            let lent = arguments.text(3)?;
            let held: Vec<String> = arguments.parsed(4)?;
            let pick = arguments.parsed(5)?;
            mutate(engine, |copy| {
                copy.probe_casualty_treatment(seat, &id, (definition, lent), &held, pick)
            })
        }
        "casualtyAftermath" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let conflict = arguments.text(2)?;
            let definition = arguments.text(3)?;
            let lent: Option<String> = arguments.parsed(4)?;
            let lent_card: Option<String> = arguments.parsed(5)?;
            let target: Option<String> = arguments.parsed(6)?;
            let setup = CasualtySetup {
                definition,
                lent: lent.as_deref(),
                lent_card: lent_card.as_deref(),
                target: target.as_deref(),
                pick: arguments.parsed(7)?,
            };
            mutate(engine, |copy| {
                copy.probe_casualty_aftermath(seat, &id, conflict, &setup)
            })
        }
        "playVorlonInfluence" if (1..=3).contains(&args.len()) => {
            let actor = arguments.text(0)?;
            let card = match arguments.values.get(1) {
                None | Some(Value::Null) => None,
                Some(Value::Object(fields))
                    if fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true)) => None,
                Some(_) => Some(arguments.card(1)?),
            };
            let preview = match arguments.values.get(2) {
                None | Some(Value::Null) => false,
                Some(value) => value
                    .as_bool()
                    .ok_or_else(|| arguments.error(2, "expected a preview flag"))?,
            };
            let selected = match card {
                Some(card) => engine.selected_legacy_influence(
                    actor,
                    card,
                    crate::model::MarkName::Vorlon,
                )?,
                None => None,
            };
            let available = match card {
                Some(card) if preview => engine.legacy_side_available(
                    actor,
                    card,
                    crate::model::MarkName::Vorlon,
                )?,
                _ => false,
            };
            let amount = match selected {
                Some(amount) => amount,
                None if preview && available => {
                    let seat = arguments.seat(0)?;
                    crate::model::js::max(
                        engine.state.vorlon_influence as f64,
                        engine.faction_mark_total(seat, crate::model::MarkName::Vorlon)?,
                    )
                }
                None => engine.state.vorlon_influence as f64,
            };
            json(JsNumber(amount))
        }
        "playAftermath" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let conflict = arguments.text(2)?;
            let options = (arguments.parsed(3)?, arguments.parsed(4)?, false);
            let definition: Option<String> = arguments.parsed(5)?;
            mutate(engine, |copy| {
                copy.probe_play_aftermath(seat, &id, conflict, options, definition.as_deref())
            })
        }
        "playAftermathReadied" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let conflict = arguments.text(2)?;
            let options = (arguments.parsed(3)?, arguments.parsed(4)?, true);
            let definition: Option<String> = arguments.parsed(5)?;
            mutate(engine, |copy| {
                copy.probe_play_aftermath(seat, &id, conflict, options, definition.as_deref())
            })
        }
        "beginPlay" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            mutate(engine, |copy| copy.probe_play(seat, &id, None, false))
        }
        "beginPlayReadied" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            mutate(engine, |copy| copy.probe_play(seat, &id, None, true))
        }
        "finishPlay" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let target: Option<String> = arguments.parsed(2)?;
            mutate(engine, |copy| {
                copy.probe_play(seat, &id, Some(target.as_deref()), false)
            })
        }
        "finishPlayReadied" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let target: Option<String> = arguments.parsed(2)?;
            mutate(engine, |copy| {
                copy.probe_play(seat, &id, Some(target.as_deref()), true)
            })
        }
        "beginSponsor" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            mutate(engine, |copy| copy.probe_sponsor(seat, &id, None, false))
        }
        "sponsorAnswer" => sponsor_answer(engine, &arguments),
        "sponsorAnswerDestination" => sponsor_answer(engine, &arguments),
        "sponsorAnswerFaction" => sponsor_answer(engine, &arguments),
        "sponsorAnswerHost" => sponsor_answer(engine, &arguments),
        "sponsorAnswerAcolyte" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let source = arguments.card(2)?.id.clone();
            let source_definition: String = arguments.parsed(3)?;
            let definition: Option<String> = arguments.parsed(4)?;
            let (pick, steps) = (arguments.parsed(5)?, arguments.parsed(6)?);
            mutate(engine, |copy| {
                copy.instance_mut(&source)?.definition_id = source_definition.clone();
                copy.probe_sponsor_answer(seat, &id, definition.as_deref(), pick, steps)
            })
        }
        "sponsorActionTargets" => {
            let mode: CardInstanceSponsorActionMode = arguments.parsed(1)?;
            json(engine.sponsor_action_targets(arguments.text(0)?, mode, None)?)
        }
        "sponsorEventAnswer" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let definition: String = arguments.parsed(2)?;
            let reversal: String = arguments.parsed(3)?;
            let (pick, steps) = (arguments.parsed(4)?, arguments.parsed(5)?);
            mutate(engine, |copy| {
                copy.probe_sponsor_event(seat, &id, &definition, &reversal, pick, steps)
            })
        }
        "agendaRoundSeedsOccurrence" => {
            let target = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let definition: String = arguments.parsed(2)?;
            mutate(engine, |copy| {
                let card = copy.instance_mut(&id)?;
                card.zone = ZoneName::Agenda;
                card.face_down = false;
                card.neutralized = false;
                card.definition_id = definition.clone();
                copy.state.phase = PhaseName::Action;
                copy.state.action_opportunity_seat = Some(target.to_owned());
                copy.agenda_round_seeds_occurrence(target)?;
                copy.agenda_round_seeds_occurrence(target)
            })
        }
        "applyAttachEnhancement" => {
            if args.len() == 4 {
                let actor = arguments.text(0)?.to_owned();
                let source = arguments.card(1)?.id.clone();
                let host = arguments.card(2)?.id.clone();
                let open_responses = arguments.parsed(3)?;
                return mutate(engine, move |copy| {
                    copy.apply_attach_enhancement(&actor, &source, &host, open_responses)
                });
            }
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected source and host, or actor, source, host, and response flag"));
            }
            let source = arguments.card(0)?;
            let (actor, id) = (source.controller_seat.clone(), source.id.clone());
            let host = arguments.card(1)?.id.clone();
            mutate(engine, |copy| {
                copy.state.pending = None;
                copy.apply_attach_enhancement(&actor, &id, &host, true)
            })
        }
        "actionBanned" => json(engine.action_banned(arguments.card(0)?, arguments.text(1)?)?),
        "actionDutyAnswer" => action_answer(engine, &arguments),
        "agendaRevealAnswer" => action_answer(engine, &arguments),
        "assistAnswer" => action_answer(engine, &arguments),
        "assignAmbassador" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "unsupported argument count"));
            }
            let actor = arguments.text(0)?;
            let card_id = arguments.card(1)?.id.clone();
            mutate(engine, |copy| copy.assign_ambassador(actor, &card_id))
        }
        "assistantSponsorshipDiscount" if (1..=2).contains(&args.len()) => {
            let seat = arguments.seat_value(0)?;
            let sponsor = arguments.optional_text(1)?;
            json(JsNumber(engine.assistant_sponsorship_discount(&seat, sponsor)?))
        }
        "contingencyRevealAnswer" => action_answer(engine, &arguments),
        "healAnswer" => action_answer(engine, &arguments),
        "homeworldAnswer" => action_answer(engine, &arguments),
        "placeAnswer" => action_answer(engine, &arguments),
        "playAnswer" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let (pick, steps) = (arguments.parsed(2)?, arguments.parsed(3)?);
            mutate(engine, |copy| copy.probe_play_answer(seat, &id, pick, steps))
        }
        "promoteAnswer" => action_answer(engine, &arguments),
        "replaceAnswer" => action_answer(engine, &arguments),
        "finishReplace" if args.len() == 4 => {
            let actor = arguments.text(0)?;
            let target = arguments.text(1)?;
            let replacement = arguments.text(2)?;
            let options: Value = arguments.parsed(3)?;
            if options != serde_json::json!({"free": false, "transferMarks": false}) {
                return Err(arguments.error(3, "not accepted here: explicit options"));
            }
            mutate(engine, |copy| copy.finish_replace(actor, target, replacement, &super::replacement::ReplaceOptions::menu(false)))
        }
        "repairBaseMilitary" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one fleet"));
            }
            let id = &arguments.card(0)?.id;
            json(JsNumber(engine.repair_base_military(id)?))
        }
        "agendaRoundEnter" => {
            let id = arguments.card(0)?.id.clone();
            mutate(engine, |copy| copy.probe_agenda_round_enter(&id))
        }
        "elderRotation" => {
            let pick = arguments.parsed(0)?;
            mutate(engine, |copy| copy.probe_elder_rotation(pick))
        }
        "enhancementAttachmentLegal" => {
            json(engine.enhancement_attachment_legal(arguments.card(0)?, arguments.card(1)?)?)
        }
        "enhancementHostDiscount" if args.len() == 2 => {
            let actor = arguments.text(0)?;
            let host = arguments.card_value(1)?;
            json(JsNumber(engine.enhancement_host_discount(actor, host.as_ref())?))
        }
        "enhancementHostLegal" => {
            let effect: EnhancementBehavior = arguments.parsed(0)?;
            json(engine.enhancement_host_legal(
                &effect,
                arguments.card(1)?,
                arguments.optional_text(2)?,
            )?)
        }
        "homeworldReplacementLegal" if args.len() == 3 => {
            let actor = arguments.text(0)?;
            let target = arguments.card(1)?;
            let replacement = arguments.card(2)?;
            let multiple_homeworld = engine.behavior(replacement)?.is_some_and(|behavior| {
                behavior.location.as_deref().is_some_and(|location| location.multiple_homeworld == Some(true))
            });
            json(multiple_homeworld && engine.homeworld_replacement_legal(actor, target, replacement)?)
        }
        "homeworldReplacementLegal" if args.len() == 2 => {
            let replacement = arguments.card(0)?.id.clone();
            let target = arguments.card(1)?.id.clone();
            mutate(engine, |copy| {
                copy.probe_homeworld_replacement(&replacement, &target)
            })
        }
        "beginSponsorReadied" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            mutate(engine, |copy| copy.probe_sponsor(seat, &id, None, true))
        }
        "finishSponsor" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let sponsor = arguments.text(2)?;
            mutate(engine, |copy| copy.probe_sponsor(seat, &id, Some(sponsor), false))
        }
        "finishSponsorReadied" => {
            let seat = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let sponsor = arguments.text(2)?;
            mutate(engine, |copy| copy.probe_sponsor(seat, &id, Some(sponsor), true))
        }
        "alternatePricingPlans" => json(engine.alternate_pricing_plans(arguments.text(0)?)?),
        "noteChance" if args.len() == 2 => {
            let actor = arguments.text(0)?;
            let substantive = arguments.parsed::<bool>(1)?;
            mutate(engine, |copy| copy.note_chance(actor, substantive))
        }
        "neutralizeFleetLeaders" => {
            let fleet_id = arguments.card(0)?.id.clone();
            mutate(engine, |copy| copy.neutralize_fleet_leaders(&fleet_id))
        }
        "nextSponsorDiscount" => json(JsNumber(engine.next_sponsor_discount(arguments.text(0)?)?)),
        "canParticipate" => {
            let card = arguments.card(0)?;
            let conflict = arguments.conflict_value(1)?;
            let payer = arguments.optional_text(3)?.unwrap_or(&card.controller_seat);
            let ability = arguments.optional_parsed::<Value>(4)?.map(|chosen| {
                let ability = |key: &str| chosen.get(key).cloned()
                    .and_then(|name| serde_json::from_value::<AbilityName>(name).ok())
                    .ok_or_else(|| arguments.error(4, "expected a source and an effective ability"));
                Ok::<_, ProbeError>((ability("source")?, ability("as")?))
            }).transpose()?;
            json(engine.can_participate_with(card, conflict.as_ref(), arguments.parsed(2)?, payer, ability)?)
        }
        "action-lifetime.setActionDisposition" if args.len() == 2 => {
            let card = arguments.card(0)?;
            let preserve = arguments.parsed(1)?;
            mutate(engine, |copy| Ok(copy.set_action_disposition(&card.id, card.entry_generation, preserve)
                .unwrap_or_else(|| serde_json::json!({"$undefined":true}))))
        }
        "action-lifetime.reverseActionDisposition" if args.len() == 1 => {
            let receipt = arguments.parsed(0)?;
            mutate(engine, |copy| Ok(copy.reverse_ready_disposition(&receipt)))
        }
        "conflictStrength" => {
            let conflict = arguments.conflict_value(0)?;
            let (support, opposition) = engine.conflict_strength(&conflict)?;
            Ok(serde_json::json!({
                "support": participation::number(support)?,
                "opposition": participation::number(opposition)?,
                "opposingParticipants": engine.conflict_opposing_participants(&conflict)?,
            })
            .into())
        }
        "commitmentContests" if args.len() == 1 => {
            let reference = arguments.parsed::<Value>(0)?;
            let id = reference.get("conflictId").and_then(Value::as_str)
                .ok_or_else(|| arguments.error(0, "no conflict ID"))?;
            let conflict = engine.state.conflicts.iter().find(|conflict| conflict.id == id)
                .ok_or_else(|| arguments.error(0, "no current conflict"))?;
            let index = reference.get("position").and_then(Value::as_u64)
                .and_then(|index| usize::try_from(index).ok())
                .ok_or_else(|| arguments.error(0, "no commitment index"))?;
            let entry = conflict.commitments.get(index)
                .ok_or_else(|| arguments.error(0, "no current commitment"))?;
            json(engine.commitment_contests(entry)?)
        }
        "contribution" => {
            let conflict: ConflictState = arguments.parsed(1)?;
            let contribution = if let Some(position) = args.first()
                .and_then(|value| value.get("commitmentPosition"))
            {
                let position = position.as_u64().and_then(|index| usize::try_from(index).ok())
                    .ok_or_else(|| arguments.error(0, "expected a commitment index"))?;
                let entry = conflict.commitments.get(position)
                    .ok_or_else(|| arguments.error(0, "no commitment at that index"))?;
                engine.contribution_probe(entry, &conflict)?
            } else {
                engine.contribution_probe(&arguments.parsed(0)?, &conflict)?
            };
            json(JsNumber(contribution))
        }
        "distrustOpposition" => json(JsNumber(
            engine.distrust_opposition(arguments.conflict(0)?)?,
        )),
        "participationOptions" => {
            let labels = arguments.optional_parsed(2)?.unwrap_or(true);
            let mut options = engine.participation_options(arguments.text(0)?, arguments.conflict(1)?)?;
            if !labels {
                for (option, _) in &mut options {
                    if let Some(fields) = option.as_object_mut() {
                        fields.insert("label".to_owned(), Value::from(""));
                    }
                }
            }
            json(options.into_iter().map(|(option, _)| option).collect::<Vec<_>>())
        }
        "oppositionAbilities" => json(engine.opposition_abilities(arguments.conflict(0)?)?),
        "commitTargetedLocationOpposition" => {
            let conflict_id = arguments.conflict(0)?.id.clone();
            mutate(engine, move |copy| copy.commit_targeted_location_opposition(&conflict_id))
        }
        "fleetPreludeDamage" => json(JsNumber(engine.fleet_prelude_damage(
            arguments.card(0)?, arguments.card(1)?,
        )?)),
        "ancientSponsorshipAvailable" => {
            json(engine.ancient_sponsorship_available(arguments.seat(0)?, arguments.card(1)?)?)
        }
        "appliedSponsorshipDiscount" => {
            let definition = engine.def(arguments.card(1)?)?;
            json(JsNumber(engine.applied_sponsorship_discount(
                arguments.seat(0)?,
                &definition,
                None,
                None,
                false,
            )?))
        }
        "calculateSponsorCost" => {
            let seat = arguments.seat_value(0)?;
            let definition = arguments.definition_value(1)?;
            let discount = args
                .get(4)
                .filter(|value| !value.is_null())
                .map(|_| arguments.parsed::<JsNumber>(4))
                .transpose()?
                .map_or(0.0, |discount| discount.0);
            let half_cost = arguments.optional_parsed::<bool>(5)?.unwrap_or(false);
            json(engine.calculate_sponsor_cost(
                &seat,
                &definition,
                arguments.optional_text(2)?,
                arguments.optional_text(3)?,
                discount,
                half_cost,
            )?)
        }
        "canSponsor" => {
            let seat = arguments.seat_value(0)?;
            let card = arguments.card_value(1)?;
            let free_agenda = args.get(2).and_then(Value::as_bool).unwrap_or(false);
            let requirements_only = args.get(3).and_then(Value::as_bool).unwrap_or(false);
            json(engine.can_sponsor(&seat, &card, free_agenda, requirements_only)?)
        }
        "canSponsorRequirements" => {
            json(engine.can_sponsor(arguments.seat(0)?, arguments.card(1)?, false, true)?)
        }
        "enhancementSponsorLegal" => {
            let card_index = match args.len() {
                2 => 0,
                3 => 1,
                _ => return Err(arguments.error(args.len(), "expected two cards, optionally preceded by a seat")),
            };
            json(engine.enhancement_sponsor_legal(arguments.card(card_index)?, arguments.card(card_index + 1)?)?)
        }
        "freePromotionLocations" if args.len() == 2 => {
            json(engine.free_promotion_locations(arguments.text(0)?, arguments.card(1)?)?)
        }
        "factionCostDelta" => {
            if !(2..=5).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected 2 to 5 arguments"));
            }
            let definition = if args.get(1).is_some_and(Value::is_object) {
                Cow::Owned(arguments.parsed::<CardDefinition>(1)?)
            } else {
                engine.def(arguments.card(1)?)?.into_cow()
            };
            let seat = arguments.seat_value(0)?;
            let promotion = match args.get(2) {
                None | Some(Value::Null) => false,
                Some(Value::Bool(value)) => *value,
                Some(Value::Object(fields))
                    if fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true)) => false,
                Some(_) => return Err(arguments.error(2, "expected an optional Boolean")),
            };
            let race = if args.get(3) == Some(&Value::Null) {
                Some(None)
            } else {
                arguments.optional_text(3)?.map(Some)
            };
            let instance = match args.get(4) {
                None | Some(Value::Null) => None,
                Some(Value::Object(fields))
                    if fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true)) => None,
                Some(_) => Some(arguments.card_value(4)?),
            };
            json(JsNumber(engine.faction_cost_delta(
                &seat,
                &definition,
                promotion,
                race,
                instance.as_deref(),
            )?))
        }
        "optionalSponsorSavings" => json(JsNumber(engine.optional_sponsor_savings(
            arguments.seat(0)?,
            arguments.card(1)?,
            SponsorOrPromote::Sponsor,
        )?)),
        "sponsorAffordable" => json(engine.sponsor_affordable(
            arguments.seat(0)?,
            arguments.card(1)?,
            arguments.card(2)?,
            None,
        )?),
        "sponsorBaseCost" if (2..=5).contains(&args.len()) => {
            let seat = arguments.seat_value(0)?;
            let definition = if args.get(1).is_some_and(Value::is_object) {
                Cow::Owned(arguments.parsed::<CardDefinition>(1)?)
            } else {
                engine.def(arguments.card(1)?)?.into_cow()
            };
            let host = arguments.optional_text(2)?;
            let sponsor = arguments.optional_text(3)?;
            let half_cost = match args.get(4) {
                None | Some(Value::Null) => false,
                Some(Value::Bool(value)) => *value,
                Some(Value::Object(fields))
                    if fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true)) => false,
                Some(_) => return Err(arguments.error(4, "expected an optional Boolean")),
            };
            json(engine.sponsor_base_cost(&seat, &definition, host, sponsor, half_cost)?)
        }
        "markRequiredPlayDiscount" | "shadowCardSurcharge" if args.len() == 2 => {
            let seat = arguments.seat_value(0)?;
            let definition: CardDefinition = arguments.parsed(1)?;
            let amount = if method == "markRequiredPlayDiscount" {
                engine.mark_required_play_discount(&seat, &definition)?
            } else {
                engine.shadow_card_surcharge(&seat, &definition)?
            };
            json(JsNumber(amount))
        }
        "sponsorCost" => {
            let seat = arguments.seat_value(0)?;
            let definition = if args.get(1).is_some_and(Value::is_object) {
                Cow::Owned(arguments.parsed::<CardDefinition>(1)?)
            } else {
                engine.def(arguments.card(1)?)?.into_cow()
            };
            let additional_discount = args
                .get(4)
                .filter(|value| !value.is_null())
                .map(|_| arguments.parsed::<JsNumber>(4))
                .transpose()?
                .map_or(0.0, |discount| discount.0);
            json(engine.sponsor_cost(
                &seat,
                &definition,
                arguments.optional_text(2)?,
                arguments.optional_text(3)?,
                additional_discount,
            )?)
        }
        "locationSponsorSaving" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one source card"));
            }
            json(JsNumber(engine.location_sponsor_saving(arguments.card(0)?)?))
        }
        "sponsorDiscountLocations" => json(engine.sponsor_discount_locations(
            arguments.text(0)?,
            arguments.card(1)?,
            arguments.card(2)?,
        )?),
        "sponsorInnerCircleAllowed" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected actor and card definition"));
            }
            let definition: CardDefinition = arguments.parsed(1)?;
            json(engine.sponsor_inner_circle_allowed(arguments.text(0)?, &definition)?)
        }
        "sponsorshipRace" => {
            let definition = if args.get(1).is_some_and(Value::is_object) {
                Cow::Owned(arguments.parsed::<CardDefinition>(1)?)
            } else {
                engine.def(arguments.card(1)?)?.into_cow()
            };
            json(engine.sponsorship_race(arguments.seat_value(0)?.as_ref(), &definition)?)
        }
        "drawOne" => {
            let actor = arguments.text(0)?;
            let deck: Vec<String> = arguments.parsed(1)?;
            let kind = match args.get(2).and_then(|context| context.get("kind")) {
                Some(kind) => serde_json::from_value(kind.clone())
                    .map_err(|error| arguments.error(2, error.to_string()))?,
                None => DrawRecordKind::CardEffect,
            };
            mutate(engine, |copy| {
                let context = super::draw::DrawKind { kind, influence_paid: None };
                let drawn = copy.draw_one(actor, &deck, context)?;
                Ok(match deck.first().filter(|_| drawn) {
                    Some(id) => serde_json::json!(copy.instance(id)?),
                    None => serde_json::json!({"$undefined": true}),
                })
            })
        }
        "applyEndReadyMarkPayments" => mutate(engine, Engine::apply_end_ready_mark_payments),
        "sponsorInstanceCost" => json(engine.sponsor_instance_cost(
            arguments.seat_value(0)?.as_ref(),
            arguments.card(1)?,
            arguments.optional_text(2)?,
            arguments.optional_text(3)?,
            0.0,
        )?),
        "sponsorPayable" => {
            let definition = arguments.definition_value(1)?;
            json(JsNumber(engine.sponsor_payable(
                arguments.seat(0)?,
                &definition,
                arguments.optional_parsed(2)?.unwrap_or(5.0),
            )?))
        }
        "sponsorshipRaceFactionCount" if args.len() == 2 => {
            let actor = arguments.text(0)?;
            let race: Option<String> = arguments.parsed(1)?;
            json(JsNumber(engine.sponsorship_race_faction_count(actor, race.as_deref())?))
        }
        "sponsorshipSponsors" => {
            let seat = arguments.seat_value(0)?;
            let sources = engine.sponsorship_sponsors(seat.as_ref(), arguments.card(1)?)?;
            json(sources.iter().map(|card| &card.id).collect::<Vec<_>>())
        }
        "vorlonDreamPotential" => json(JsNumber(engine.vorlon_dream_potential(
            arguments.seat(0)?,
            arguments.card(1)?,
            arguments.parsed(2)?,
        )?)),
        "activeIsaMembers" => json(engine.active_isa_members()),
        "activeAgenda" => json(engine.active_agenda(arguments.seat(0)?)?.as_deref()),
        "allFactionHomeworlds" => json(engine.all_faction_homeworlds(arguments.text(0)?)?),
        "anyInPlayConflictTargets" => json(engine.any_in_play_conflict_target_options(
            arguments.text(0)?, &arguments.parsed(1)?,
        )?),
        "activeParticipantPolicies" => json(engine.active_participant_policies()),
        "activeStrengthAdjustments" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one conflict"));
            }
            let conflict = arguments.conflict(0)?;
            let mut result = Vec::new();
            for (adjustment, amount) in engine.active_strength_adjustments(conflict)? {
                let mut value = serde_json::to_value(adjustment).map_err(|error| {
                    EngineError::Unrepresentable(format!(
                        "activeStrengthAdjustments: {error}"
                    ))
                })?;
                let fields = value
                    .as_object_mut()
                    .ok_or(EngineError::Invariant(
                        "an active strength adjustment serializes as an object",
                    ))?;
                fields.insert(
                    "amount".to_owned(),
                    serde_json::Number::from_f64(amount)
                        .map(Value::Number)
                        .unwrap_or(Value::Null),
                );
                result.push(value);
            }
            json(result)
        }
        "agendaRoundConflictAvailable" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected an actor and card"));
            }
            json(engine.agenda_round_conflict_available(arguments.text(0)?, arguments.card(1)?)?)
        }
        "agendaRoundControlAllowed" => {
            json(engine.agenda_round_control_allowed(arguments.text(0)?, arguments.card(1)?)?)
        }
        "agendaRoundSources" => {
            let actor: Option<String> = arguments.parsed(1)?;
            let sources = engine.agenda_round_sources(arguments.parsed(0)?, actor.as_deref())?;
            json(sources.iter().map(|card| &card.id).collect::<Vec<_>>())
        }
        "agendaRoundObserve" => mutate(engine, Engine::agenda_round_observe),
        "agendaDisrupted" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one seat"));
            }
            json(engine.agenda_disrupted(arguments.text(0)?)?)
        }
        "mobilizationPresident" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected a card and conflict"));
            }
            json(engine.mobilization_president(arguments.card(0)?, arguments.conflict(1)?)?)
        }
        "conditionConflictAdmission" => {
            if args.len() != 1 || arguments.text(0)? != "out-sky" {
                return Err(arguments.error(args.len(), "expected the one-argument out-sky policy"));
            }
            json(engine.out_sky_declaration_allowed())
        }
        "canHeal" => json(engine.can_heal(arguments.card(0)?)?),
        "canIsaAmbassadorRepair" if args.len() == 2 => {
            let actor = arguments.text(0)?;
            let source = arguments.card_value(1)?;
            json(engine.can_isa_ambassador_repair(actor, source.as_ref())?)
        }
        "canAssist" => json(
            !engine
                .assistable_targets(arguments.text(0)?, arguments.card(1)?)?
                .is_empty(),
        ),
        "combatConversion" if (1..=2).contains(&args.len()) => {
            let card = arguments.card(0)?;
            let conversion = match args.get(1) {
                Some(_) => engine.combat_conversion(card, arguments.card(1)?)?,
                None => None,
            };
            match conversion {
                Some((source, effective)) => json(serde_json::json!({"source": source, "as": effective})),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "conditionOutsideAbility" if args.len() == 2 => {
            let attacker = arguments.card(0)?;
            let target = arguments.card(1)?;
            match engine.condition_outside_ability(attacker, target)? {
                Some(ability) => json(ability),
                None => json(serde_json::json!({ "$undefined": true })),
            }
        }
        "outsideAttackAbility" if (2..=5).contains(&args.len()) => {
            let attacker = arguments.card(0)?;
            let target = arguments.card(1)?;
            let special = match args.get(2) {
                None | Some(Value::Null) => false,
                Some(value) => value
                    .as_bool()
                    .ok_or_else(|| arguments.error(2, "expected a special-attack flag"))?,
            };
            let granted = match args.get(3) {
                None | Some(Value::Null) => false,
                Some(value) => value
                    .as_bool()
                    .ok_or_else(|| arguments.error(3, "expected a granted-attack flag"))?,
            };
            let payer = args
                .get(4)
                .map(|_| arguments.text(4))
                .transpose()?
                .map_or(attacker.controller_seat.as_str(), |seat| seat);
            match engine.outside_attack_ability(
                attacker,
                target,
                special.then_some(granted),
                payer,
            )? {
                Some(ability) => json(ability),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "outsideAttackTargets" => {
            // TypeScript's `(attacker, special = false, granted = false, rotationPayer = controller)`.
            let attacker = arguments.card(0)?;
            let flag = |index: usize| arguments.values.get(index).and_then(Value::as_bool).unwrap_or(false);
            let payer = arguments.values.get(3).and_then(Value::as_str).unwrap_or(&attacker.controller_seat);
            let targets: Vec<&str> = engine
                .outside_targets_of(attacker, payer, flag(1).then(|| flag(2)))?
                .into_iter()
                .map(|target| target.id.as_str())
                .collect();
            json(targets)
        }
        "anyContingencyMatches" => {
            let (attacker, target) = (arguments.card(0)?, arguments.card(1)?);
            json(engine.probe_pre_attack_response(&attacker.id, &target.id)?)
        }
        "canRepair" => {
            let seat = arguments.seat_value(0)?;
            let card = arguments.card_value(1)?;
            json(engine.can_repair(&seat, &card)?)
        }
        "canRotateCard" => {
            let card = arguments.card_value(0)?;
            let actor = arguments.optional_text(1)?.unwrap_or(&card.controller_seat);
            let conflict = arguments.optional_conflict(3)?;
            json(rotation_legal(engine, &card, actor, arguments.optional_text(2)?, conflict.as_deref())?)
        }
        "canSustainAbility" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one source card"));
            }
            json(engine.can_sustain_ability(arguments.card(0)?)?)
        }
        "canBuild" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one faction"));
            }
            let seat = arguments.seat_value(0)?;
            json(engine.can_build(seat.as_ref())?)
        }
        "blockedMilitary" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "unsupported argument count"));
            }
            json(engine.blocked_military(arguments.text(0)?, arguments.optional_text(1)?)?)
        }
        "repair" if args.len() == 2 => {
            let actor = arguments.text(0)?;
            let id = arguments.text(1)?;
            mutate(engine, |copy| copy.begin_fleet_repair(actor, id))
        }
        "repairInfluenceCost" => {
            let card = arguments.card(0)?;
            let amount = match arguments.values.get(1) {
                None => f64::NAN,
                Some(Value::Null) => 0.0,
                Some(_) => arguments.parsed::<JsNumber>(1)?.0,
            };
            json(JsNumber(engine.repair_influence_cost(card, amount)?))
        }
        "canRepairHarmed" => {
            let id = arguments.card(0)?.id.clone();
            let damage = arguments.parsed(1)?;
            mutate(engine, |copy| copy.probe_harmed_repair(&id, damage))
        }
        "fatherAgendas" => {
            let ids = engine.father_agendas(arguments.text(0)?, Some(arguments.card(1)?))?;
            json(ids.iter().map(|id| engine.instance(id)).collect::<Result<Vec<_>, _>>()?)
        }
        "abilityAftermathPreview" => {
            let preview = engine.ability_aftermath_preview(
                arguments.text(0)?,
                &*arguments.card_value(1)?,
                &*arguments.conflict_value(2)?,
            )?;
            json(preview.unwrap_or_else(|| serde_json::json!({"$undefined": true})))
        }
        "abilityDevelopmentPreview" => json(engine.leader_development_preview(
            arguments.text(0)?,
            arguments.card(1)?,
            arguments.card(2)?,
        )?),
        "abilityDevelopmentPreviewBoard" => json(engine.ability_development_preview(
            arguments.text(0)?,
            arguments.card(1)?,
            None,
        )?),
        "alytLegal" => json(engine.alyt_legal(arguments.card(0)?, arguments.card(1)?, false)?),
        "chainOfCommandBlocksLead" => {
            json(engine.chain_of_command_blocks_lead(arguments.card(0)?)?)
        }
        "defenseTreatyAuthority" => {
            json(engine.defense_treaty_authority(arguments.text(0)?, arguments.card(1)?)?)
        }
        "fleetHasLeaderSpace" => {
            json(engine.fleet_has_leader_space(arguments.card(0)?, arguments.card(1)?)?)
        }
        "fleetLeaderAdmissionAllowed" => {
            json(engine.fleet_leader_admission_allowed(arguments.card(0)?, arguments.card(1)?)?)
        }
        "fleetLeaderAllowed" => {
            json(engine.fleet_leader_allowed(arguments.card(0)?, arguments.card(1)?)?)
        }
        "canPromote" => {
            let seat = arguments.seat_value(0)?;
            let requirements_only = arguments.optional_parsed(2)?.unwrap_or(false);
            json(engine.can_promote(seat.as_ref(), arguments.card(1)?, requirements_only)?)
        }
        "canPromoteRequirements" => {
            json(engine.can_promote(arguments.seat(0)?, arguments.card(1)?, true)?)
        }
        "calculatePromotionCost" => {
            let seat = arguments.seat_value(0)?;
            let cost = engine.calculate_promotion_cost(
                seat.as_ref(),
                arguments.card(1)?,
                arguments.optional_text(2)?,
                engine.context.agenda_round_forging_pricing,
            )?;
            json(participation::number(cost)?)
        }
        "promotionCost" => {
            let seat = arguments.seat_value(0)?;
            let cost = engine.promotion_cost(
                &seat,
                arguments.card(1)?,
                arguments.optional_text(2)?,
            )?;
            json(participation::number(cost)?)
        }
        "promotionPermission" => json(engine.promotion_permission(arguments.card(0)?)?),
        "promotionRestriction" => json(engine.promotion_restriction(arguments.card(0)?)?),
        "returnToPlayFromDiscard" if args.is_empty() => {
            mutate(engine, Engine::return_to_play_from_discard)
        }
        "highestPsiRaceTension" => {
            if args.len() != 1 { return Err(arguments.error(1, "expected one faction")); }
            let seat = arguments.seat_value(0)?;
            json(JsNumber(engine.highest_psi_race_tension(seat.as_ref())?))
        }

        "observeMarkedCardPlays" => mutate(engine, Engine::observe_marked_card_plays),
        "continueResolvedConflict" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one conflict"));
            }
            let conflict = arguments.conflict_value(0)?;
            let id = conflict.id.clone();
            mutate(engine, |copy| copy.continue_resolved_conflict(&id))
        }
        "continuityAgendaPower" if args.len() == 1 => {
            json(engine.continuity_agenda_power(arguments.card(0)?)?)
        }
        "continuityReady" if args.is_empty() => mutate(engine, Engine::continuity_ready),
        "continuityCarnage" => {
            let index = args.get(1).and_then(Value::as_u64).and_then(|index| usize::try_from(index).ok());
            let (2, Some(index)) = (args.len(), index) else {
                return Err(arguments.error(args.len(), "expected a live card and an index"));
            };
            let id = &arguments.card(0)?.id;
            mutate(engine, |copy| copy.continue_mass_carnage(id, index))
        }
        "continuityEntry" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one live card"));
            }
            let id = &arguments.card(0)?.id;
            mutate(engine, |copy| copy.continuity_entry(id))
        }
        "agendaVictoryHomeAllowances" => mutate(engine, Engine::agenda_victory_home_allowances),
        "assumeSinclairReplacement" => mutate(engine, |copy| {
            copy.assume_sinclair_replacement();
            Ok(())
        }),
        "checkShadowWarThreshold" => mutate(engine, Engine::check_shadow_war_threshold),
        "observeContextualMarkGains" => mutate(engine, Engine::observe_contextual_mark_gains),
        "omenPrimeDirectProviders" => mutate(engine, Engine::omen_prime_direct_providers),
        "politicsReconcile" => mutate(engine, Engine::politics_reconcile),
        "pump" => mutate(engine, Engine::pump),
        "calculateInitiative" => mutate(engine, Engine::calculate_initiative),
        "completeVerdictReveal" => mutate(engine, Engine::complete_verdict_reveal),
        // Runs on a copy, as TypeScript's does: it refreshes engine fields outside the state.
        "mercenaryOptions" => {
            let seat = arguments.text(0)?;
            mutate(engine, |copy| copy.mercenary_options(seat))
        }
        "actionOptions" => {
            let seat = arguments.text(0)?;
            mutate(engine, |copy| copy.action_options(seat))
        }
        "attachmentLowersAbility" if args.len() == 2 => {
            json(engine.attachment_lowers_ability(arguments.card(0)?, arguments.card(1)?)?)
        }
        "hostToolPlans" if args.len() == 1 => {
            json(engine.probe_host_tool_plans(arguments.text(0)?)?)
        }
        "hostToolTargets" if args.len() == 1 => {
            let plan: Value = arguments.parsed(0)?;
            let field = |key| plan.get(key).cloned().ok_or_else(|| {
                arguments.error(0, format!("expected a host tool plan with {key}"))
            });
            let parse = |key| serde_json::from_value::<CardInstance>(field(key)?)
                .map_err(|error| arguments.error(0, format!("invalid {key}: {error}")));
            let source = parse("source")?;
            let host = parse("host")?;
            let kind = serde_json::from_value(field("kind")?)
                .map_err(|error| arguments.error(0, format!("invalid kind: {error}")))?;
            json(engine.probe_host_tool_targets(&source, &host, kind)?)
        }
        "attachmentActionOptions" if args.len() == 1 => {
            json(engine.attachment_action_options(arguments.text(0)?)?)
        }
        "promptAction" => {
            let mercenary = arguments.parsed(0)?;
            mutate(engine, |copy| copy.prompt_action(mercenary))
        }
        "promptAftermath" => mutate(engine, Engine::prompt_aftermath),
        "promptConflict" => mutate(engine, Engine::prompt_conflict),
        "promptDiscard" => mutate(engine, Engine::prompt_discard),
        "promptEnhancementUpkeep" => mutate(engine, Engine::prompt_enhancement_upkeep),
        "promptFactionConflictTarget" if args.len() == 3 => {
            let actor = arguments.text(0)?;
            let partial = arguments.parsed(1)?;
            let gate = arguments.parsed(2)?;
            mutate(engine, |copy| {
                copy.prompt_faction_conflict_target(actor, partial, &gate)
            })
        }
        "beginReady" => mutate(engine, Engine::begin_ready),
        "promptOrderedDiscardEndReady" if args.len() <= 1 => {
            let queue = args.first().map(|_| arguments.parsed(0)).transpose()?;
            mutate(engine, |copy| copy.prompt_ordered_discard_end_ready(queue))
        }
        "applyReadyEffects" if args.is_empty() => mutate(engine, Engine::apply_ready_effects),
        "expireEndOfTurn" => mutate(engine, Engine::expire_end_of_turn),
        "revealConflicts" => mutate(engine, Engine::reveal_conflicts),
        "determineDeclarationConflict" if args.len() == 1 => {
            let id = &arguments.conflict(0)?.id;
            mutate(engine, |copy| copy.determine_declaration_conflict(id))
        }
        "applyInitiationSupport" if args.len() == 1 => {
            let id = &arguments.conflict(0)?.id;
            mutate(engine, |copy| copy.apply_initiation_support(id))
        }
        "applyConflictCardRewards" if args.len() == 1 => {
            let conflict = arguments.conflict(0)?;
            mutate(engine, |copy| copy.apply_conflict_card_rewards(&conflict.id))
        }
        "finishReady" if (1..=2).contains(&args.len()) => {
            let keep: Vec<String> = arguments.parsed(0)?;
            let kept_actions: Option<Vec<String>> = if args.len() == 2 { Some(arguments.parsed(1)?) } else { None };
            mutate(engine, |copy| copy.finish_ready(keep, kept_actions, false))
        }
        "promptSustainSources" => {
            let ids: Vec<String> = arguments.parsed(0)?;
            let keep: Vec<String> = arguments.parsed(1)?;
            let kept_actions: Option<Vec<String>> = if args.len() > 2 { Some(arguments.parsed(2)?) } else { None };
            mutate(engine, |copy| copy.prompt_sustain_sources(&ids, keep, kept_actions))
        }
        "stopSustainedAbility" => {
            let source = &arguments.card(0)?.id;
            mutate(engine, |copy| copy.stop_sustained_ability(source))
        }
        "canSustainLeadership" => {
            let fleet = if args.len() > 1 { Some(arguments.text(1)?) } else { None };
            json(engine.can_sustain_leadership(arguments.card(0)?, fleet)?)
        }
        "beginReadyAction" if args.len() == 4 => {
            let actor = arguments.text(0)?;
            let source = &arguments.card(1)?.id;
            let target = &arguments.card(2)?.id;
            let spec: crate::model::ReadyActionSpec = arguments.parsed(3)?;
            mutate(engine, |copy| copy.begin_ready_action(actor, source, target, &spec))
        }
        "addNormalDamage" if args.len() == 2 => {
            let id = &arguments.card(0)?.id;
            let amount: f64 = arguments.parsed(1)?;
            mutate(engine, |copy| {
                if copy.effect_application_allows(id)? {
                    copy.add_direct_damage(id, amount)?;
                }
                Ok(())
            })
        }
        "checkNeutralization" => {
            let card = arguments.card(0)?;
            let damage_source = arguments.optional_text(1)?;
            let from_aftermath = arguments.optional_parsed(2)?.unwrap_or(false);
            mutate(engine, |copy| copy.check_neutralization_with(&card.id, damage_source, from_aftermath))
        }
        "discardAftermathsOnHostFactionWin" if args.len() == 1 => {
            let conflict = arguments.conflict_value(0)?;
            mutate(engine, |copy| copy.discard_aftermaths_on_host_faction_win(&conflict))
        }
        "discardEnhancementsOnConflictLoss" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one live conflict"));
            }
            let conflict = arguments.conflict(0)?;
            mutate(engine, |copy| copy.discard_enhancements_on_conflict_loss(&conflict.id))
        }
        "applyWarFactionReward" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one live conflict"));
            }
            let id = &arguments.conflict(0)?.id;
            mutate(engine, |copy| copy.apply_war_faction_reward(id))
        }
        "applyConflictTraitParticipateDamage" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected a live conflict and joining card"));
            }
            let conflict = &arguments.conflict(0)?.id;
            let joining = &arguments.card(1)?.id;
            mutate(engine, |copy| copy.apply_conflict_trait_participate_damage(conflict, joining))
        }
        // `calculateParticipation(card, conflict, role, rotationPayer)` with no ability override.
        "calculateParticipation" if (4..=5).contains(&args.len()) => {
            match args.get(4) {
                None | Some(Value::Null) => {}
                Some(value) if value.get("$undefined") == Some(&Value::Bool(true)) => {}
                Some(_) => return Err(arguments.error(4, "an ability override is not translated")),
            }
            let role: crate::model::SupportOrOppose = arguments.parsed(2)?;
            json(engine.calculate_participation(arguments.card(0)?, arguments.conflict(1)?, role, arguments.text(3)?, None)?)
        }
        "cleanupConflict" => {
            let conflict = arguments.text(0)?;
            mutate(engine, |copy| copy.cleanup_conflict(conflict))
        }
        "instancePsiCorps" => json(engine.instance_psi_corps(arguments.card(0)?)?),
        "markNeutralized" if args.len() == 1 => {
            let card = arguments.card(0)?;
            mutate(engine, |copy| copy.mark_neutralized(&card.id))
        }
        "requiredPlayMarks" if (1..=2).contains(&args.len()) => {
            let need = arguments.parsed::<crate::model::MarkAmount>(0)?;
            let extra = arguments
                .optional_parsed::<JsNumber>(1)?
                .map_or(0.0, |amount| amount.0);
            json(JsNumber(engine.required_play_marks(&need, extra)?))
        }
        "requiredDraw" if (1..=2).contains(&args.len()) => {
            let actor = arguments.text(0)?;
            let remaining = args
                .get(1)
                .map(|_| arguments.parsed::<JsNumber>(1))
                .transpose()?
                .map(|count| count.0);
            mutate(engine, |copy| copy.required_draw(actor, remaining))
        }
        "offerBuy" if args.len() == 1 => {
            let actor = arguments.text(0)?;
            mutate(engine, |copy| copy.offer_buy(actor))
        }
        "applyTableDrawLosses" if args.is_empty() => {
            mutate(engine, Engine::apply_table_draw_losses)
        }
        "beginDraw" => mutate(engine, Engine::begin_draw),
        "resolveNextConflict" => mutate(engine, Engine::resolve_next_conflict),
        "openAftermath" if args.is_empty() => mutate(engine, Engine::open_current_aftermath),
        "openConflictDeclarations" if args.is_empty() => json(engine.open_conflict_declarations()),
        "bumpWarTension" if args.len() == 1 => {
            let conflict = arguments.conflict(0)?;
            mutate(engine, |copy| copy.bump_war_tension(&conflict.id))
        }
        "addConflict" => {
            let partial = arguments.parsed(0)?;
            mutate(engine, |copy| {
                let id = copy.add_conflict(&partial)?;
                Ok(copy.conflict(&id)?.clone())
            })
        }
        "askVote" => {
            if !(5..=8).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected 5 to 8 arguments"));
            }
            let order: Vec<String> = arguments.parsed(0)?;
            let index = arguments.parsed(1)?;
            let votes = arguments.parsed(2)?;
            let isa = arguments.parsed(3)?;
            let league = arguments.parsed(4)?;
            let flag = |index| {
                if args.len() > index { arguments.parsed(index) } else { Ok(false) }
            };
            let (player, ordered, responded) = (flag(5)?, flag(6)?, flag(7)?);
            mutate(engine, |copy| {
                copy.probe_resume_native_ballot(&order, index, &votes, isa, league, player, ordered, responded)
            })
        }
        "openVote" if args.len() == 1 => {
            let actor = arguments.text(0)?;
            mutate(engine, |copy| copy.open_ordinary_council_vote(actor))
        }
        "scoreConflict" => {
            let id = &arguments.conflict(0)?.id;
            mutate(engine, |copy| copy.score_conflict(id))
        }
        "applyParticipationEntry" => {
            let conflict = arguments.conflict_value(0)?;
            let card = arguments.card_value(1)?;
            let (rotated, role) = (arguments.parsed(2)?, arguments.optional_parsed(3)?);
            let index = engine.state.conflicts.iter().position(|entry| entry == conflict.as_ref())
                .ok_or_else(|| arguments.error(0, "not accepted here: a detached conflict"))?;
            if engine.instance(&card.id)? != card.as_ref() {
                return Err(arguments.error(1, "not accepted here: a detached card"));
            }
            mutate(engine, |copy| copy.apply_participation_entry(index, &card.id, rotated, role))
        }
        "applyOps" => {
            let actor = arguments.text(0)?;
            let source = &arguments.card(1)?.id;
            let ops: Vec<EffectOp> = arguments.parsed(2)?;
            let targets: Vec<String> = arguments.parsed(3)?;
            mutate(engine, |copy| copy.apply_ops(actor, source, &ops, &targets))
        }
        "beginResolutionForced" => {
            let outcome = arguments.text(0)?;
            let win = outcome.starts_with("win");
            let bare = outcome.ends_with("-bare");
            mutate(engine, |copy| {
                copy.state.pending = None;
                if bare {
                    let mut aftermaths = Vec::new();
                    for card in copy.state.instances.values() {
                        if card.zone == ZoneName::Hand
                            && copy.def(card)?.primary_type == CardType::Aftermath
                        {
                            aftermaths.push(card.id.clone());
                        }
                    }
                    for id in aftermaths {
                        let card = copy
                            .state
                            .instances
                            .get_mut(&id)
                            .ok_or(EngineError::Invariant("a hand card is missing"))?;
                        card.zone = ZoneName::Outside;
                    }
                }
                for conflict in &mut copy.state.conflicts {
                    if conflict.status == ConflictStateStatus::Initiated {
                        if win {
                            conflict.initiation_automatic_support = Some(100);
                        } else {
                            conflict.automatic_opposition = 100;
                        }
                    }
                }
                copy.begin_resolution()
            })
        }
        // The Resolution flow with every aftermath prompt passed, forced as above or as it is.
        "beginResolutionRound" => {
            let outcome = arguments.text(0)?;
            mutate(engine, |copy| {
                copy.state.pending = None;
                for conflict in &mut copy.state.conflicts {
                    if conflict.status == ConflictStateStatus::Initiated {
                        if outcome == "win" {
                            conflict.initiation_automatic_support = Some(100);
                        } else if outcome == "lose" {
                            conflict.automatic_opposition = 100;
                        }
                    }
                }
                copy.begin_resolution()?;
                for _ in 0..40 {
                    let Some(pending) = &copy.state.pending else {
                        break;
                    };
                    if pending.flow() != Some("aftermath") {
                        break;
                    }
                    let actor = pending.chooser_seat.clone();
                    copy.state.pending = None;
                    copy.resolve_aftermath(&actor, "pass")?;
                }
                Ok(())
            })
        }
        "aftermathLegal" => json(engine.aftermath_legal(
            arguments.text(0)?,
            arguments.text(1)?,
            arguments.text(2)?,
        )?),
        "settlementEntries" => {
            if args.len() != 4 {
                return Err(arguments.error(args.len(), "expected actor, settlement kind, conflict and targets"));
            }
            let actor = arguments.text(0)?;
            let kind = arguments.text(1)?;
            let conflict = arguments.conflict_value(2)?;
            let targets: Vec<String> = arguments.parsed(3)?;
            json(engine.settlement_entries(actor, kind, conflict.as_ref(), &targets)?
                .iter().map(|card| card.id.as_str()).collect::<Vec<_>>())
        }
        "removeInstance" => {
            let (card, zone) = (arguments.text(0)?, arguments.parsed(1)?);
            mutate(engine, |copy| copy.remove_instance(card, zone))
        }
        "issueEntryCharacterMarks" if args.len() == 1 => {
            let entered = arguments.card_value(0)?;
            let live = engine.instance(&entered.id)?;
            if live != entered.as_ref() {
                return Err(arguments.error(0, "not accepted here: detached entry"));
            }
            let definition = engine.def(live)?;
            mutate(engine, |copy| copy.issue_entry_character_marks(&entered.id, &definition))
        }
        "removePriorAgendasForReplacement" => {
            let (actor, card) = (arguments.text(0)?, arguments.card(1)?);
            mutate(engine, |copy| {
                let moved = copy.remove_prior_agendas_for_replacement(actor, &card.id)?;
                moved.iter().map(|id| copy.instance(id).cloned()).collect::<Result<Vec<_>, EngineError>>()
            })
        }
        "enterPlay" => {
            // ts: Engine.enterPlay(card, zone, controller, method, sponsoringSeat, sponsorInstanceId)
            let method = Some(arguments.optional_text(3)?.unwrap_or("putIntoPlay"));
            let explicit = arguments.optional_parsed::<bool>(6)?.unwrap_or(false);
            let day_of_dead = arguments.optional_parsed::<bool>(7)?.unwrap_or(false);
            if !(3..=8).contains(&args.len())
                || !matches!(method, Some("putIntoPlay" | "returnToPlay" | "sponsor" | "replace"))
                || explicit && method != Some("replace")
                || day_of_dead && method != Some("returnToPlay")
            {
                return Err(arguments.error(3, "not accepted here: direct entry method or options"));
            }
            let card = arguments.card(0)?;
            let zone = arguments.parsed(1)?;
            if !matches!(zone, ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda) {
                return Err(arguments.error(1, "not accepted here: direct entry destination"));
            }
            let controller = arguments.text(2)?;
            let sponsoring = arguments.optional_text(4)?.unwrap_or(controller);
            let sponsor_id = arguments.optional_text(5)?;
            let method = match method {
                Some("returnToPlay") if day_of_dead => super::entry::EntryMethod::ReturnReplacementOnly,
                Some("returnToPlay") => super::entry::EntryMethod::ReturnToPlay,
                Some("sponsor") => super::entry::EntryMethod::Sponsor { sponsor_id },
                Some("replace") => super::entry::EntryMethod::Replace { explicit },
                _ => super::entry::EntryMethod::PutIntoPlay,
            };
            mutate(engine, |copy| {
                copy.enter_play_by(&card.id, zone, controller, sponsoring, method)
            })
        }
        "moveZone" => {
            let id = &arguments.card(0)?.id;
            let zone = arguments.parsed(1)?;
            mutate(engine, |copy| copy.move_zone(id, zone))
        }
        "makeInstance" => {
            let owner = arguments.text(0)?.to_owned();
            let definition_id = arguments.text(1)?.to_owned();
            let zone = arguments.parsed(2)?;
            mutate(engine, move |copy| {
                let id = copy.make_instance(&owner, &definition_id, zone)?;
                copy.state
                    .instances
                    .get(&id)
                    .cloned()
                    .ok_or(EngineError::Invariant("makeInstance: the created card"))
            })
        }
        "replacementDiscardRequirement" if args.len() == 2 => json(JsNumber(
            engine.replacement_discard_requirement(arguments.card(0)?, arguments.text(1)?)?,
        )),
        "replacementInfluenceCost" => json(JsNumber(
            engine.replacement_influence_cost(arguments.card(0)?, arguments.card(1)?)?,
        )),
        // As answering the Action Round prompt would, the pending choice is cleared first.
        "beginResolution" => mutate(engine, Engine::begin_resolution),
        "beginResolutionCleared" => mutate(engine, |copy| {
            copy.state.pending = None;
            copy.begin_resolution()
        }),
        "reactionReconcile" => mutate(engine, Engine::reaction_reconcile),
        "reconcileAmbassadorCharacterRequirements" => {
            mutate(engine, Engine::reconcile_ambassador_character_requirements)
        }
        "reconcileAttachedMarkPurges" => mutate(engine, Engine::reconcile_attached_mark_purges),
        "reconcileContinuityCards" => mutate(engine, Engine::reconcile_continuity_cards),
        "reconcileCultureUnrestFloors" => mutate(engine, Engine::reconcile_culture_unrest_floors),
        "reconcileDamageFloors" => mutate(engine, Engine::reconcile_damage_floors),
        "reconcileDirectRating" => mutate(engine, Engine::reconcile_direct_rating),
        "reconcileIsaFormation" => mutate(engine, Engine::reconcile_isa_formation),
        "reconcileMartialLaw" => mutate(engine, Engine::reconcile_martial_law),
        "reconcileOngoingPromotions" if args.is_empty() => {
            mutate(engine, Engine::reconcile_ongoing_promotions)
        }
        "reconcileProvidedHostMarks" => mutate(engine, Engine::reconcile_provided_host_marks),
        "rememberDeckPositions" if args.len() == 3 => {
            let actor = arguments.text(0)?;
            let deck_seat = arguments.text(1)?;
            let supplied: Vec<crate::model::DeckKnowledgeKnownPositions> = arguments.parsed(2)?;
            let positions = supplied
                .into_iter()
                .map(|entry| (entry.position, entry.definition_id))
                .collect::<Vec<_>>();
            mutate(engine, |copy| {
                copy.remember_deck_positions(actor, deck_seat, &positions)
            })
        }
        "reconcileRecoveryConstraints" => mutate(engine, Engine::reconcile_recovery_constraints),
        "recoveryReleaseOptions" if args.len() == 1 => {
            json(engine.recovery_release_options(arguments.text(0)?)?)
        }
        "reconcileReplacementTreatments" => mutate(engine, Engine::reconcile_replacement_treatments),
        "reconcileRootControl" => mutate(engine, Engine::reconcile_root_control),
        "reconcileServiceAttachments" => mutate(engine, Engine::reconcile_service_attachments),
        "politicsMaximumUnrest" => json(engine.politics_maximum_unrest(arguments.seat(0)?)?),
        "roundControlAllowed" => {
            json(engine.round_control_allowed(arguments.text(0)?, arguments.card(1)?)?)
        }
        "takeOverBlocks" => json(engine.take_over_blocks(arguments.text(0)?)?),
        "forgetDeckOrder" => {
            let seat = arguments.text(0)?;
            mutate(engine, |copy| {
                copy.forget_deck_order(seat);
                Ok(())
            })
        }
        "log" => {
            let (visibility, summary) = (arguments.text(0)?, arguments.text(1)?);
            let seat: Option<String> = arguments.optional_parsed(2)?;
            mutate(engine, |copy| {
                copy.log(visibility, summary, seat.as_deref())
            })
        }
        "prompt" => {
            let choice = arguments.parsed(0)?;
            mutate(engine, |copy| {
                copy.prompt(choice);
                Ok(())
            })
        }
        "reconcileDiscardLedger" => mutate(engine, Engine::reconcile_discard_ledger),
        "reconcileFiniteInfluence" => mutate(engine, Engine::reconcile_finite_influence),
        "recordBabylonMilestone" => mutate(engine, Engine::record_babylon_milestone),
        "reverseEventPlay" if args.len() == 2 => {
            let actor = &arguments.seat(0)?.seat_id;
            let play = arguments.text(1)?;
            mutate(engine, |copy| copy.reverse_event_play(actor, Some(play), None))
        }
        "rotateCard" => {
            let (actor, purpose) = (arguments.optional_text(1)?, arguments.optional_text(2)?);
            let conflict = arguments.optional_conflict(3)?;
            let observed: Option<CardInstance> = match args.first() {
                Some(Value::Object(_)) => Some(arguments.parsed(0)?),
                _ => None,
            };
            let id = match &observed {
                Some(card) => card.id.clone(),
                None => arguments.card(0)?.id.clone(),
            };
            mutate(engine, move |copy| {
                let card = copy.instance(&id)?;
                if observed.as_ref().is_some_and(|seen| seen.entry_generation != card.entry_generation) {
                    // TypeScript's callers pass the live instance; only a probe can hand it an older entry's copy.
                    return Err(EngineError::Invariant("rotateCard: a stale card reference"));
                }
                let actor = actor.unwrap_or(&card.controller_seat).to_owned();
                let allowed = |engine: &Engine, card: &CardInstance| rotation_legal(engine, card, &actor, purpose, conflict.as_deref());
                if matches!(purpose, Some("attack" | "support" | "oppose")) {
                    copy.rotate_into_conflict(&id, &actor, conflict.as_deref(), allowed)?;
                } else {
                    copy.rotate_card(&id, &actor, allowed)?;
                }
                Ok(serde_json::json!({"$undefined": true}))
            })
        }
        "racesAtWar" if args.len() == 2 => json(engine.races_at_war(
            arguments.optional_text(0)?, arguments.optional_text(1)?,
        )),
        "tryDiscardRetrieveContingencies" if args.len() == 2 => {
            let actor = arguments.text(0)?;
            let target = arguments.text(1)?;
            mutate(engine, |copy| copy.try_discard_retrieve(actor, target))
        }
        "eventIrreversibleReason" if args.len() == 1 => {
            if let Some(id) = args.first().and_then(Value::as_str) {
                let play = engine.state.event_plays.iter().find(|play| play.id == id)
                    .ok_or_else(|| arguments.error(0, format!("no event play {id}")))?;
                match engine.event_irreversible_reason(play)? {
                    Some(reason) => json(reason),
                    None => json(serde_json::json!({"$undefined": true})),
                }
            } else {
                let play: crate::model::EventPlayRecord = arguments.parsed(0)?;
                match engine.event_irreversible_reason(&play)? {
                    Some(reason) => json(reason),
                    None => json(serde_json::json!({"$undefined": true})),
                }
            }
        }
        // `reverseBenefit(entry, grantToSeat, eventRestorationGain)` on a state operation.
        "reverseBenefit" if (2..=3).contains(&args.len()) && args.first().is_some_and(Value::is_string) => {
            let id = arguments.text(0)?;
            let grant = arguments.optional_text(1)?;
            let restoration = match args.get(2) {
                None | Some(Value::Null) => false,
                Some(Value::Bool(flag)) => *flag,
                Some(_) => return Err(arguments.error(2, "expected a flag")),
            };
            match grant {
                None => mutate(engine, |copy| copy.reverse_benefit(id, restoration)),
                Some(seat) if !restoration => mutate(engine, |copy| copy.steal_benefit(id, seat)),
                Some(_) => Err(arguments.error(2, "a granted reversal with a restoration gain is not translated")),
            }
        }
        "reverseBenefit" if args.len() == 1 => {
            if args.first().is_some_and(Value::is_object) {
                let op: crate::model::OperationRecord = arguments.parsed(0)?;
                mutate(engine, |copy| copy.reverse_detached_benefit(op))
            } else {
                let id = arguments.text(0)?;
                mutate(engine, |copy| copy.reverse_benefit(id, false))
            }
        }
        "recordConflictTurnObligations" if args.len() == 1 => {
            let id = &arguments.conflict(0)?.id;
            mutate(engine, |copy| copy.record_conflict_turn_obligations(id))
        }
        "recordDraw" if args.len() == 4 => {
            let actor = arguments.text(0)?.to_owned();
            let id = arguments.card(1)?.id.clone();
            let pile: DrawRecordPile = arguments.parsed(2)?;
            let context = arguments.values.get(3).ok_or_else(|| arguments.error(3, "expected a draw context"))?;
            if !context.as_object().is_some_and(|fields| fields.len() == 1)
                || context.get("kind").and_then(Value::as_str) != Some("card-effect")
            {
                return Err(arguments.error(3, "expected a card-effect draw"));
            }
            let kind = DrawRecordKind::CardEffect;
            mutate(engine, |copy| {
                copy.record_draw_with_pile(
                    &actor,
                    &id,
                    super::draw::DrawKind { kind, influence_paid: None },
                    pile,
                    None,
                )
            })
        }
        "otherLoyalCardSponsored" if args.len() == 2 => {
            let actor = arguments.text(0)?;
            let id = &arguments.card(1)?.id;
            mutate(engine, |copy| copy.other_loyal_card_sponsored(actor, id))
        }
        "afterAction" if args.len() == 2 && engine.state.air_restoration_offers.as_ref().is_some_and(|queue| !queue.is_empty()) => {
            let actor = arguments.text(0)?;
            let substantive = arguments.parsed::<bool>(1)?;
            mutate(engine, |copy| copy.after_action(actor, substantive))
        }
        "reconcileAirTensions" if args.is_empty() => mutate(engine, Engine::reconcile_air_tensions),
        "setTension" => {
            let key = arguments.text(0)?;
            let proposed: JsNumber = arguments.parsed(1)?;
            let causer = match arguments.values.get(2) {
                None | Some(Value::Null) => None,
                Some(_) => Some(arguments.text(2)?),
            };
            mutate(engine, |copy| copy.set_tension(key, proposed.0, causer))
        }
        "snapshot" => json(&engine.state),
        "restore" if args.len() == 1 => {
            let snapshot = arguments.parsed(0)?;
            mutate(engine, |copy| copy.restore_snapshot(snapshot))
        }
        "setDeckOrder" => {
            let (seat, order) = (arguments.text(0)?, arguments.parsed(1)?);
            mutate(engine, |copy| copy.set_deck_order(seat, order))
        }
        "stats.shadowWarThreshold" => json(engine.reader().shadow_war_threshold()?),
        // The list of a read scope; TypeScript scans every instance outside one.
        "stats.attackResistanceSources" => {
            use super::proj_protection::ResistanceSourceKind;
            let kind = match arguments.text(0)? {
                "fleet" => ResistanceSourceKind::Fleet,
                "conditional" => ResistanceSourceKind::Conditional,
                _ => return Err(arguments.error(0, "expected fleet or conditional")),
            };
            json(engine.attack_resistance_sources(kind)?)
        }
        "stats.implantsPsiProtected" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected a fleet card"));
            }
            let fleet = arguments.card_value(0)?;
            json(engine.reader().implants_psi_protected(&fleet)?)
        }
        "conflict-outcomes.conflictCanLowerTensions" => json(super::stat_reads::conflict_can_lower_tensions(
            arguments.conflict_value(0)?.as_ref(),
        )?),
        "conflict-outcomes.conflictCanRewardFaction" => json(super::stat_reads::conflict_can_reward_faction(
            &engine.state, arguments.conflict_value(0)?.as_ref(), arguments.text(1)?,
        )?),
        "stats.hasCharacterTrait" => {
            let definition: CardDefinition = arguments.parsed(1)?;
            let r#trait = arguments.text(2)?;
            // A fourth argument `true` passes the live state and catalog; a null card is `undefined`.
            let card = match args.first() {
                None | Some(Value::Null) => None,
                Some(_) => Some(arguments.card(0)?),
            };
            match (card, args.get(3) == Some(&Value::Bool(true))) {
                (Some(card), false) => json(engine.reader().has_static_character_trait(card, &definition, r#trait)),
                (card, _) => json(engine.reader().has_character_trait(card, &definition, r#trait)?),
            }
        }
        "conflictCanLoseInfluence" => {
            let conflict = arguments.conflict_value(0)?;
            let members: Vec<String> = arguments.parsed(1)?;
            json(engine.conflict_can_lose_influence(conflict.as_ref(), &members)?)
        }
        "conflict-outcomes.conflictCanRaiseTensions" => json(engine.conflict_can_raise_tensions(
            arguments.conflict_value(0)?.as_ref(),
        )?),
        "conflict-outcomes.conflictCanChangeBabylon" => json(match arguments.text(1)? {
            "gain" => super::stat_reads::conflict_can_change_babylon(arguments.conflict_value(0)?.as_ref(), true)?,
            "lose" => super::stat_reads::conflict_can_change_babylon(arguments.conflict_value(0)?.as_ref(), false)?,
            _ => false,
        }),
        "stats.agendaPowerAllowed" => {
            let definition: CardDefinition = arguments.parsed(1)?;
            json(engine.reader().agenda_power_allowed(arguments.text(0)?, &definition)?)
        }
        "stats.tableCharacterResistance" => {
            json(JsNumber(engine.table_character_resistance_value(arguments.card(0)?)?))
        }
        "stats.developmentSpendable" => {
            let seat = arguments.seat_value(0)?;
            json(JsNumber(
                super::payments::spendable(&seat) + super::payments::restricted_restored(&seat),
            ))
        }
        "stats.spendable" => {
            let seat = arguments.seat_value(0)?;
            json(JsNumber(super::payments::spendable(&seat)))
        }
        "stats.tableEnhancements" => {
            let effects = engine.reader().table_enhancements()?;
            json(
                effects
                    .iter()
                    .map(|(source, effect)| serde_json::json!({ "source": source, "effect": effect }))
                    .collect::<Vec<_>>(),
            )
        }
        "cannotBeAttacked" => {
            if !(1..=3).contains(&args.len()) {
                return Err(arguments.error(args.len(), "unsupported argument count"));
            }
            let attacker = arguments.optional_text(1)?.map(|_| arguments.card(1)).transpose()?;
            let conflict = arguments.optional_text(2)?.map(|_| arguments.conflict(2)).transpose()?;
            json(engine.cannot_be_attacked(arguments.card(0)?, attacker, conflict)?)
        }
        "dynamicAttackResistance" => {
            if !(2..=4).contains(&args.len()) {
                return Err(arguments.error(args.len(), "unsupported argument count"));
            }
            let opponent = arguments.optional_text(2)?.map(|_| arguments.card(2)).transpose()?;
            let ability = arguments.optional_text(3)?.map(StatAbility::of_type);
            json(JsNumber(engine.dynamic_attack_resistance(
                arguments.card(0)?,
                arguments.parsed(1)?,
                opponent,
                ability,
                None,
            )?))
        }
        "contingencyHosts" => {
            if args.len() != 3 {
                return Err(arguments.error(args.len(), "unsupported argument count"));
            }
            let actor = arguments.seat(0)?;
            let card = arguments.card(1)?;
            let contingency: crate::model::ContingencyBehavior = arguments.parsed(2)?;
            json(engine.contingency_hosts(&actor.seat_id, card, &contingency)?
                .iter().map(|card| &card.id).collect::<Vec<_>>())
        }
        "racialHomeworldRace" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "unsupported argument count"));
            }
            match engine.racial_homeworld_race(arguments.card(0)?)? {
                Some(race) => json(race),
                None => json(serde_json::json!({ "$undefined": true })),
            }
        }
        "recurringLocationTargets" => {
            if !(2..=3).contains(&args.len()) {
                return Err(arguments.error(args.len(), "unsupported argument count"));
            }
            let kind = match arguments.text(1)? {
                "cloud" => crate::model::ConflictStateRecurringKind::Cloud,
                "killer" => crate::model::ConflictStateRecurringKind::Killer,
                _ => return Err(arguments.error(1, "expected cloud or killer")),
            };
            if args.get(2).is_some_and(|value| {
                value != &Value::Bool(false) && value != &serde_json::json!({ "$undefined": true })
            }) {
                return Err(arguments.error(2, "only the ordinary recurring admission is translated"));
            }
            json(engine.recurring_location_targets(&arguments.seat(0)?.seat_id, kind)?)
        }
        "participationAbility" => {
            if !(2..=3).contains(&args.len()) {
                return Err(arguments.error(args.len(), "unsupported argument count"));
            }
            let role = match args.get(2) {
                None => crate::model::SupportOrOppose::Support,
                Some(value) if value == &serde_json::json!({ "$undefined": true }) => {
                    crate::model::SupportOrOppose::Support
                }
                Some(_) => arguments.parsed(2)?,
            };
            let conflict = arguments.conflict(1)?;
            let chosen = engine.participation_ability(arguments.card(0)?, conflict, role)?;
            if chosen.half {
                json(serde_json::json!({ "source": chosen.source, "as": chosen.counts_as, "half": true }))
            } else {
                json(serde_json::json!({ "source": chosen.source, "as": chosen.counts_as }))
            }
        }
        "conflictControlTargetLegal" => {
            if args.len() != 3 {
                return Err(arguments.error(args.len(), "expected actor, event behavior and conflict"));
            }
            let actor = arguments.text(0)?;
            let event: crate::model::EventBehavior = arguments.parsed(1)?;
            let conflict = arguments.conflict_value(2)?;
            // TypeScript returns true for an event without a conflict control.
            json(match event.conflict_control {
                Some(control) => engine.ordinary_conflict_control_target_legal(actor, control, &conflict)?,
                None => true,
            })
        }
        "eventAdditionalTargetLegal" => {
            if !(3..=4).contains(&args.len()) {
                return Err(arguments.error(args.len(), "unsupported argument count"));
            }
            let actor = arguments.seat(0)?;
            let event: crate::model::EventBehavior = arguments.parsed(1)?;
            json(engine.event_additional_target_legal(
                &actor.seat_id,
                &event,
                arguments.card(2)?,
                arguments.optional_text(3)?,
            )?)
        }
        "entryMarkGainProhibited" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "unsupported argument count"));
            }
            let definition_id = arguments.text(0)?;
            let definition = engine.content.definition(definition_id)
                .ok_or_else(|| arguments.error(0, format!("no definition {definition_id}")))?;
            json(engine.entry_mark_gain_prohibited(definition, &arguments.seat(1)?.seat_id)?)
        }
        "aftermathRecoverySpec" => {
            if args.len() != 4 {
                return Err(arguments.error(args.len(), "expected an actor, source, conflict and targets"));
            }
            let actor = arguments.text(0)?;
            let source = arguments.card(1)?;
            let conflict = arguments.conflict(2)?;
            let targets: Vec<String> = arguments.parsed(3)?;
            let behavior = engine.behavior(source)?;
            match behavior.as_ref().map(|b| b.id.as_str()) {
                Some("aftermath.personal-growth") => {
                    json(engine.probe_aftermath_deck_recovery_spec(actor, source, conflict, &targets)?)
                }
                Some("aftermath.new-uniforms") => {
                    json(engine.probe_aftermath_deck_recovery_spec(actor, source, conflict, &[])?)
                }
                _ if targets.is_empty() => {
                    json(engine.probe_aftermath_discard_recovery_spec(actor, source, conflict)?)
                }
                _ => Err(arguments.error(3, "expected an empty list for a discard recovery")),
            }
        }
        "aftermathTargets" => {
            if !(3..=5).contains(&args.len()) {
                return Err(arguments.error(args.len(), "unsupported argument count"));
            }
            let effect: Option<crate::model::AftermathBehavior> = match args.get(4) {
                None | Some(Value::Null) => None,
                Some(value) if value == &serde_json::json!({ "$undefined": true }) => None,
                Some(_) => Some(arguments.filled(4, serde_json::json!({
                    "needsWon": null, "needsParticipant": false, "needsSupported": false, "conflictTypes": [],
                    "immediate": false, "useSelectedFilter": false, "ops": [],
                }))?),
            };
            let conflict = if args.get(1).is_some_and(Value::is_object) {
                Cow::Owned(arguments.filled::<ConflictState>(1, serde_json::json!({
                    "origin": "card", "type": "", "cardInstanceId": null, "behaviorId": "", "faceDown": false,
                    "status": "resolved", "resolveFirst": false, "rewardMargin": null, "multiSide": false, "war": false,
                    "automaticOpposition": 0, "targetLocationId": null, "targetFactionSeat": null, "targetCardId": null,
                    "commitments": [], "alternateParticipationAbilities": [], "participantHalfDamageSeats": [],
                    "won": null, "rewardThresholdMet": null, "contested": null, "selectedFilter": null, "support": 0, "opposition": 0,
                    "sides": {}, "declarationOrder": 0, "immediateAftermaths": [], "selectedFilter": null,
                    "locationsCapturedIds": [], "locationsNeutralizedIds": [], "revealedCardId": null,
                }))?)
            } else {
                Cow::Borrowed(arguments.conflict(1)?)
            };
            json(engine.aftermath_targets(
                &arguments.seat(0)?.seat_id,
                &conflict,
                arguments.text(2)?,
                arguments.optional_text(3)?,
                effect.as_ref(),
            )?)
        }
        "ordinaryEventTargets" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "unsupported argument count"));
            }
            let actor = arguments.seat(0)?;
            let card = arguments.card(1)?;
            let behavior = engine.behavior(card)?;
            let event = behavior.as_ref().and_then(|behavior| behavior.event.as_deref())
                .ok_or_else(|| arguments.error(1, "expected a card with native event behavior"))?;
            json(engine.ordinary_event_targets(&actor.seat_id, card, event)?
                .iter().map(|card| &card.id).collect::<Vec<_>>())
        }
        "transferControl" => {
            if args.len() != 3 {
                return Err(arguments.error(args.len(), "expected 3 argument(s)"));
            }
            let card = arguments.card(0)?;
            let recipient = &arguments.seat(1)?.seat_id;
            let options = args.get(2).and_then(Value::as_object)
                .ok_or_else(|| arguments.error(2, "expected transfer options"))?;
            if options.keys().any(|key| !["until", "asLocationCapture", "captureMethod", "conflict"].contains(&key.as_str())) {
                return Err(arguments.error(2, "unknown transfer option"));
            }
            let capture = (options.get("asLocationCapture") == Some(&Value::Bool(true))).then(|| {
                match options.get("captureMethod").and_then(Value::as_str) {
                    Some("war") => crate::model::WarOrEffect::War,
                    _ => crate::model::WarOrEffect::Effect,
                }
            });
            let conflict = options.get("conflict")
                .and_then(|conflict| conflict.as_str().or_else(|| conflict.get("id").and_then(Value::as_str)));
            let transfer = super::control_transfer::ControlTransfer {
                // `opts.until ?? "permanent"`.
                until_end_of_turn: options.get("until").and_then(Value::as_str) == Some("endOfTurn"),
                capture,
                conflict,
            };
            mutate(engine, |copy| copy.transfer_control(&card.id, recipient, &transfer))
        }
        "councilVoteController" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected 1 argument(s)"));
            }
            let seat = arguments.text(0)?;
            mutate(engine, |copy| copy.native_council_vote_controller(seat))
        }
        "councilVoter" if args.len() == 1 => {
            let seat = arguments.seat_value(0)?;
            json(engine.council_voter(seat.as_ref())?)
        }
        "finishVoteTally" => {
            if !(3..=5).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected 3 to 5 arguments"));
            }
            let votes = arguments.parsed(0)?;
            let isa = arguments.parsed(1)?;
            let order: Vec<String> = arguments.parsed(2)?;
            let league = if args.len() > 3 { arguments.parsed(3)? } else { false };
            let player = if args.len() > 4 { arguments.parsed(4)? } else { false };
            mutate(engine, |copy| copy.probe_finish_native_vote_tally(&order, &votes, isa, league, player))
        }
        "noteVoteResult" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected 1 argument(s)"));
            }
            let passed = arguments.parsed(0)?;
            mutate(engine, |copy| copy.note_native_vote_result(passed))
        }
        "openPlayerVote" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected 1 argument(s)"));
            }
            let seat = &arguments.seat(0)?.seat_id;
            mutate(engine, |copy| copy.open_native_player_vote(seat))
        }
        "payoffAmbassador" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected 1 argument(s)"));
            }
            match engine.payoff_ambassador(&arguments.seat(0)?.seat_id)? {
                Some(card) => json(card),
                None => json(serde_json::json!({ "$undefined": true })),
            }
        }
        "dedicatedAssistantTarget" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected 2 argument(s)"));
            }
            json(engine.dedicated_assistant_target(arguments.card(0)?, arguments.conflict(1)?)?)
        }
        "coParticipantFleetResistance" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected 1 argument(s)"));
            }
            json(JsNumber(engine.co_participant_fleet_resistance(arguments.card(0)?, None)?))
        }
        "uniqueFewestInnerCircleSeat" => {
            if !args.is_empty() {
                return Err(arguments.error(args.len(), "expected 0 argument(s)"));
            }
            match engine.unique_fewest_inner_circle_seat()? {
                Some(seat) => json(seat),
                None => json(serde_json::json!({ "$undefined": true })),
            }
        }
        "assistantImprovement" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected 1 argument(s)"));
            }
            json(JsNumber(engine.assistant_improvement(arguments.card(0)?)?))
        }
        "contingencyMatchesTrigger" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected 2 argument(s)"));
            }
            match arguments.text(1)? {
                "postAttack" => json(engine.matches_post_attack(arguments.card(0)?)?),
                "buildInfluence" => json(engine.corporate_connections_eligible(arguments.card(0)?)?),
                _ => Err(arguments.error(1, "expected a translated contingency trigger")),
            }
        }
        // `behavior({definitionId})`: a bare card record reads its printed behavior.
        "behavior" if args.first().and_then(Value::as_object).is_some_and(|fields| {
            fields.len() == 1 && fields.get("definitionId").is_some_and(Value::is_string)
        }) => {
            let id = args.first().and_then(|card| card.get("definitionId")).and_then(Value::as_str)
                .ok_or_else(|| arguments.error(0, "expected a definition ID"))?;
            let definition = engine.content.definition(id).ok_or_else(|| arguments.error(0, "unknown definition"))?;
            json(engine.definition_behavior(definition)?.as_deref())
        }
        "behavior" => json(engine.behavior(arguments.card(0)?)?.as_deref()),
        "card-behaviors.getBehavior" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one behavior ID"));
            }
            match super::content::get_behavior(arguments.optional_text(0)?)? {
                Some(behavior) => json(behavior.as_ref()),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "contextual-marks.addContextualMark" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected recipient card and grant"));
            }
            let recipient_id = arguments.card(0)?.id.clone();
            let generation = arguments.card(0)?.entry_generation;
            let mut value = args.get(1).cloned()
                .ok_or_else(|| arguments.error(1, "expected a mark grant object"))?;
            let Some(fields) = value.as_object_mut() else {
                return Err(arguments.error(1, "expected a mark grant object"));
            };
            fields.insert("recipientGeneration".to_owned(), Value::from(generation));
            fields.insert("purged".to_owned(), Value::from(0));
            let grant: ContextualMarkGrant = serde_json::from_value(value)
                .map_err(|error| arguments.error(1, error.to_string()))?;
            if grant.amount <= 0 || grant.amount > 9_007_199_254_740_991 {
                return Err(EngineError::Rejected(
                    "A mark grant requires a positive integer amount.".to_owned(),
                ).into());
            }
            mutate(engine, move |copy| {
                let recipient = copy.instance_mut(&recipient_id)?;
                let recipient_generation = recipient.entry_generation;
                let grants = recipient.contextual_mark_grants.get_or_insert_default();
                if grants.iter().any(|existing| {
                    existing.id == grant.id && existing.recipient_generation == recipient_generation
                }) {
                    return Ok(false);
                }
                grants.push(grant);
                Ok(true)
            })
        }
        "discard-order.orderedDiscard" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one owner seat"));
            }
            let owner = arguments.text(0)?;
            let pile = engine.checked_discard_pile(owner, &[])?;
            if engine.state.discard_unknown.as_ref().and_then(|unknown| unknown.get(owner))
                .is_some_and(|unknown| !unknown.is_empty())
            {
                return Err(EngineError::Rejected(
                    "Discard history is unavailable; do not infer order from instance enumeration.".to_owned(),
                ).into());
            }
            json(pile)
        }
        "discard-order.discardEdge" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected owner seat and edge"));
            }
            let owner = arguments.text(0)?;
            let edge = arguments.text(1)?;
            let pile = engine.checked_discard_pile(owner, &[])?;
            if engine.state.discard_unknown.as_ref().and_then(|unknown| unknown.get(owner))
                .is_some_and(|unknown| !unknown.is_empty())
            {
                return Err(EngineError::Rejected(
                    "Discard history is unavailable; do not infer order from instance enumeration.".to_owned(),
                ).into());
            }
            let id = if edge == "top" { pile.first() } else { pile.last() };
            match id.and_then(|id| engine.state.instances.get(id)) {
                Some(card) => json(card),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "discard-order.prepareDiscardOrder" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected a discard batch"));
            }
            let ids: Vec<String> = arguments.parsed(0)?;
            let mut seen = std::collections::HashSet::new();
            if ids.iter().any(|id| !seen.insert(id.as_str())) {
                return Err(EngineError::Rejected("A discard batch repeats a card.".to_owned()).into());
            }
            let mut owners: Vec<crate::model::DiscardOrderBatchOwners> = Vec::new();
            for id in &ids {
                let card = engine.state.instances.get(id).ok_or_else(|| {
                    EngineError::Rejected("Ordering requires a card in its discard pile.".to_owned())
                })?;
                if card.zone != ZoneName::Discard {
                    return Err(EngineError::Rejected("Ordering requires a card in its discard pile.".to_owned()).into());
                }
                let owner = match owners.iter_mut().find(|owner| owner.owner_seat == card.owner_seat) {
                    Some(owner) => owner,
                    None => {
                        owners.push(crate::model::DiscardOrderBatchOwners {
                            owner_seat: card.owner_seat.clone(),
                            previous_top_to_bottom: Vec::new(),
                            cards: Vec::new(),
                        });
                        owners.last_mut().ok_or(EngineError::Invariant("a discard-order owner"))?
                    }
                };
                owner.cards.push(crate::model::DiscardOrderBatchOwnersCards {
                    instance_id: id.clone(), generation: card.entry_generation,
                });
            }
            for owner in &mut owners {
                let incoming: Vec<String> = owner.cards.iter().map(|card| card.instance_id.clone()).collect();
                owner.previous_top_to_bottom = engine.checked_discard_pile(&owner.owner_seat, &incoming)?;
            }
            json(crate::model::DiscardOrderBatch { owners })
        }
        "discard-order.finishDiscardOrder" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected discard batch and owner answers"));
            }
            let batch: crate::model::DiscardOrderBatch = arguments.parsed(0)?;
            let answers: std::collections::HashMap<String, Vec<String>> = arguments.parsed(1)?;
            let owners: std::collections::HashSet<&str> = batch.owners.iter()
                .map(|owner| owner.owner_seat.as_str()).collect();
            if owners.len() != batch.owners.len() {
                return Err(EngineError::Rejected("A discard batch repeats an owner.".to_owned()).into());
            }
            if answers.keys().any(|seat| !owners.contains(seat.as_str())) {
                return Err(EngineError::Rejected("Only a discarded card's owner may order that pile.".to_owned()).into());
            }
            let answer_lists: Vec<Vec<String>> = batch.owners.iter().map(|owner| {
                answers.get(&owner.owner_seat).cloned().or_else(|| {
                    (owner.cards.len() == 1).then(|| owner.cards.iter().map(|card| card.instance_id.clone()).collect())
                }).ok_or_else(|| EngineError::Rejected("Choose the exact order of all simultaneously discarded cards.".to_owned()))
            }).collect::<Result<_, _>>()?;
            mutate(engine, move |copy| {
                if batch.owners.is_empty() {
                    copy.state.discard_order.get_or_insert_with(crate::model::JsRecord::new);
                }
                for (owner, answer) in batch.owners.iter().zip(answer_lists.iter()) {
                    copy.finish_discard_order(owner, answer)?;
                }
                Ok(serde_json::json!({"$undefined": true}))
            })
        }
        "discard-recovery.prepareDiscardRecovery" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected owner seat and recovery query"));
            }
            let owner = arguments.text(0)?;
            let query = arguments.parsed::<Value>(1)?;
            let fields = query.as_object().ok_or_else(|| arguments.error(1, "expected a recovery query"))?;
            let selection = fields.get("selection").and_then(Value::as_str)
                .ok_or_else(|| arguments.error(1, "expected a recovery selection"))?;
            if selection != "top" && selection != "first-matching" {
                return Err(EngineError::Rejected("Invalid discard recovery selection.".to_owned()).into());
            }
            let types: Option<Vec<String>> = fields.get("types").map(|value| {
                serde_json::from_value(value.clone()).map_err(|error| arguments.error(1, error.to_string()))
            }).transpose()?;
            let names: Option<Vec<String>> = fields.get("names").map(|value| {
                serde_json::from_value(value.clone()).map_err(|error| arguments.error(1, error.to_string()))
            }).transpose()?;
            if types.as_ref().is_some_and(Vec::is_empty) || names.as_ref().is_some_and(Vec::is_empty) {
                return Err(EngineError::Rejected("Discard recovery filters cannot be empty.".to_owned()).into());
            }
            let pile = engine.checked_discard_pile(owner, &[])?;
            if engine.state.discard_unknown.as_ref().and_then(|unknown| unknown.get(owner))
                .is_some_and(|unknown| !unknown.is_empty())
            {
                return Err(EngineError::Rejected(
                    "Discard history is unavailable; do not infer order from instance enumeration.".to_owned(),
                ).into());
            }
            let matches = |id: &str| -> Result<bool, ProbeError> {
                let Some(card) = engine.state.instances.get(id) else { return Ok(false); };
                let base = engine.content.definition(&card.definition_id).ok_or_else(|| {
                    EngineError::Rejected("Discard recovery card definition is unavailable.".to_owned())
                })?;
                let definition = match card.copied_card.as_ref()
                    .filter(|copy| copy.generation == card.entry_generation
                        && copy.scope != crate::model::CardInstanceCopiedCardScope::Text)
                {
                    Some(copy) => &copy.definition,
                    None => base,
                };
                let primary_type = serde_json::to_value(definition.primary_type).map_err(ProbeError::Result)?;
                Ok(types.as_ref().is_none_or(|types| primary_type.as_str().is_some_and(|kind| types.iter().any(|entry| entry == kind)))
                    && names.as_ref().is_none_or(|names| names.contains(&definition.name)))
            };
            let selected = if selection == "top" {
                match pile.first() {
                    Some(id) if matches(id)? => Some(id),
                    _ => None,
                }
            } else {
                let mut selected = None;
                for id in &pile {
                    if matches(id)? {
                        selected = Some(id);
                        break;
                    }
                }
                selected
            };
            let Some(id) = selected else {
                return json(serde_json::json!({"$undefined": true}));
            };
            let card = engine.state.instances.get(id).ok_or_else(|| {
                ProbeError::Argument { method: method.to_owned(), index: 0, reason: format!("no instance {id}") }
            })?;
            json(serde_json::json!({
                "ownerSeat": owner,
                "instanceId": card.id,
                "definitionId": card.definition_id,
                "generation": card.entry_generation,
                "query": query,
            }))
        }
        "continuityKind" => json(engine.continuity_kind(arguments.card(0)?)?),
        "continuitySources" => {
            let include_blanked = arguments.optional_parsed(1)?.unwrap_or(false);
            let sources = engine.continuity_sources(arguments.parsed(0)?, include_blanked)?;
            json(sources.iter().map(|card| &card.id).collect::<Vec<_>>())
        }
        "omenDirectValues" => {
            let controller: Option<String> = arguments.optional_parsed(0)?;
            json(engine.omen_direct_values(controller.as_deref())?)
        }
        "ongoingKind" => json(engine.ongoing_kind(arguments.card(0)?)?),
        "effectiveBabylonInfluence" => json(engine.effective_babylon_influence()?),
        "project" => Ok(ProbeValue::Plain(engine.project(arguments.text(0)?)?)),
        // The heuristic computer player's ranking for the seat that must answer.
        "heuristicRank" => {
            let input = crate::agent::AgentInput::new(engine.project(arguments.text(0)?)?);
            let agent = crate::agent::heuristic::HeuristicAgent::new(engine.content.clone());
            match agent.rank(&input) {
                Ok(ranked) => Ok(ProbeValue::Plain(Value::Array(ranked.iter().map(|option| option.to_json()).collect()))),
                Err(crate::agent::AgentError::Engine(error)) => Err(error.into()),
                Err(crate::agent::AgentError::Rejected(message)) => Err(EngineError::Rejected(message).into()),
            }
        }
        "projectEvents" => {
            let recipient: Option<String> = arguments.parsed(0)?;
            Ok(ProbeValue::Plain(engine.project_events(recipient.as_deref())?))
        }
        "publicConflictStrength" => {
            let conflict = arguments.conflict_value(0)?;
            match engine.public_conflict_strength(&conflict)? {
                Some(strength) => json(strength),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "projectReconstructionVisibility" => {
            let recipient = arguments.text(0)?;
            Ok(ProbeValue::Plain(engine.project_reconstruction_visibility(recipient)?))
        }
        "conflictAssetLegal" if args.len() == 3 => {
            let actor = arguments.text(0)?;
            let card = arguments.card(1)?;
            let effect: Option<crate::model::ConflictBehavior> = match arguments.values.get(2) {
                None | Some(Value::Null) => None,
                Some(Value::Object(fields))
                    if fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true)) => None,
                Some(_) => Some(arguments.filled(2, serde_json::json!({
                    "conflictType": "", "resolveFirst": false, "multiSide": false, "war": false, "automaticOpposition": 0,
                    "rewardMargin": null,
                }))?),
            };
            let reverse_effect = super::content::get_behavior(Some("conflict.reverse-engineering"))?
                .and_then(|behavior| behavior.conflict.clone());
            let behavior_id = if effect.is_some() && reverse_effect.as_deref() == effect.as_ref() {
                "conflict.reverse-engineering"
            } else {
                ""
            };
            json(engine.conflict_asset_legal(actor, card, behavior_id, effect.as_ref())?)
        }
        "conflictAttackEventBonus" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected an attacker and target"));
            }
            json(JsNumber(engine.conflict_attack_event_bonus(
                arguments.card(0)?,
                arguments.card(1)?,
            )?))
        }
        "loyalTo" => {
            let race: Option<String> = arguments.parsed(1)?;
            json(engine.loyal_to(arguments.card(0)?, race.as_deref())?)
        }
        "promptResolutionCharacterOpposition" => {
            let id = arguments.conflict_value(0)?.id.clone();
            mutate(engine, |copy| copy.prompt_resolution_character_opposition(&id))
        }
        "grantElderInfluence" => {
            let side = arguments.parsed(0)?;
            mutate(engine, |copy| copy.grant_elder_influence(side))
        }
        "offerFleetResolutionSupport" => {
            let conflict_id = arguments.conflict_value(0)?.id.clone();
            mutate(engine, |copy| copy.offer_fleet_resolution_support(&conflict_id))
        }
        "contingencyFleetTargets" => json(engine.contingency_fleet_targets()?),
        "bluffRevealBanned" => json(engine.bluff_reveal_banned(arguments.card(0)?)),
        "contextualParticipationOptions" => {
            if args.len() != 3 {
                return Err(arguments.error(args.len(), "expected a card, conflict and role"));
            }
            let card = arguments.card(0)?;
            let conflict = arguments.conflict_value(1)?;
            let conflict = conflict.as_ref();
            let options = engine.contextual_participation_options(card, conflict, arguments.parsed(2)?)?;
            let values = options
                .iter()
                .map(|option| {
                    let mut fields = serde_json::Map::new();
                    fields.insert("source".into(), serde_json::json!(option.source));
                    fields.insert("as".into(), serde_json::json!(option.counts_as));
                    if option.half {
                        fields.insert("half".into(), Value::Bool(true));
                    }
                    if option.highest {
                        fields.insert("highest".into(), Value::Bool(true));
                    }
                    Value::Object(fields)
                })
                .collect::<Vec<_>>();
            json(values)
        }
        "characterRetrievalMatches" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected an actor and retrieval specification"));
            }
            let ids = engine.retrieval_matches(arguments.text(0)?, &arguments.parsed(1)?)?;
            let cards = ids
                .iter()
                .map(|id| engine.instance(id))
                .collect::<Result<Vec<_>, _>>()?;
            json(cards)
        }
        "characterSearchMatches" => json(engine.character_search_matches(&arguments.parsed(0)?)?),
        "chrysalisWaiver" => json(engine.chrysalis_waiver(arguments.text(0)?)?),
        "hasActivePreeminence" => json(engine.has_active_preeminence(arguments.card(0)?)?),
        "hasCombatRestriction" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected card and restriction kind"));
            }
            json(engine.has_combat_restriction(
                arguments.card(0)?,
                arguments.parsed::<crate::model::CombatRestriction>(1)?,
            ))
        }
        "incomeVetoSources" if args.len() == 1 => {
            let conflict = arguments.conflict_value(0)?;
            json(engine.income_veto_sources(conflict.as_ref())?)
        }
        "hasTensionOppositionDuty" if args.len() == 1 => {
            json(engine.has_tension_opposition_duty(arguments.text(0)?)?)
        }
        "leadersWorldTheoAllowed" => json(engine.leaders_world_theo_allowed(arguments.card(0)?)?),
        "plagueSpecies" => {
            if !args.is_empty() {
                return Err(arguments.error(args.len(), "expected no arguments"));
            }
            json(engine.plague_species()?)
        }
        "speciesAmbassador" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one card for the default species check"));
            }
            json(engine.species_ambassador(arguments.card(0)?)?)
        }
        "speciesAllowance" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one source card"));
            }
            json(engine.species_allowance(arguments.card(0)?)?)
        }
        "effectiveBoldTraits" => json(engine.effective_bold_traits(arguments.card(0)?)?),
        "crusadeDraw" if args.len() == 2 || args.len() == 3 => {
            let actor = arguments.text(0)?.to_owned();
            let host_id = arguments.text(1)?;
            let generation = if args.len() == 3 {
                Some(arguments.text(2)?)
            } else {
                None
            };
            let answer = generation.map_or_else(|| host_id.to_owned(), |value| format!("{host_id}:{value}"));
            mutate(engine, |copy| copy.crusade_draw(&actor, &answer))
        }
        "crusadeProtected" if args.len() == 1 => {
            json(engine.crusade_protected(arguments.card(0)?)?)
        }
        "definitionPlayedMark" if args.len() == 2 => {
            let definition = engine.content.definition(arguments.text(0)?);
            json(engine.definition_played_mark(definition, arguments.parsed(1)?)?)
        }
        "def" => json(engine.def(arguments.card(0)?)?.as_ref()),
        "turnOrder" => json(engine.turn_order()),
        "universalPolicemanOpposition" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one conflict"));
            }
            json(JsNumber(
                engine.universal_policeman_opposition(arguments.conflict(0)?)?,
            ))
        }
        "hand" => json(
            engine
                .hand(arguments.text(0)?)?
                .iter()
                .map(|card| &card.id)
                .collect::<Vec<_>>(),
        ),
        "deck" => json(engine.deck(arguments.text(0)?)),
        "race" => json(engine.race(arguments.card(0)?)?),
        "recoveryReplacement" => json(engine.recovery_replacement(arguments.card(0)?, arguments.card(1)?)?),
        "canNamedReplace" => {
            let search_only = arguments.optional_parsed(2)?.unwrap_or(false);
            json(engine.can_named_replace_with_search(arguments.card(0)?, arguments.card(1)?, search_only)?)
        }
        "canBecomeAmbassador" => {
            json(engine.can_become_ambassador(arguments.text(0)?, arguments.card(1)?)?)
        }
        "psiCorpsCard" => {
            let id = arguments.text(0)?;
            let definition = engine
                .content
                .definition(id)
                .ok_or_else(|| arguments.error(0, format!("no definition {id}")))?;
            let seat = match arguments.values.get(1) {
                None | Some(Value::Null) => None,
                Some(_) => Some(arguments.seat(1)?),
            };
            json(engine.psi_corps_card(definition, seat)?)
        }
        "entryPolicies" => json(engine.entry_policies(arguments.parsed(0)?)),
        "factionMarkTotal" => {
            let seat = arguments.seat_value(0)?;
            json(JsNumber(engine.faction_mark_total(&seat, arguments.parsed(1)?)?))
        }
        "factionMaySponsor" => {
            json(engine.faction_may_sponsor(arguments.seat(0)?, arguments.card(1)?)?)
        }
        "inPlay" => json(engine.in_play(arguments.card(0)?)),
        "isaDeclarationAllowed" => {
            if !(3..=5).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected an actor, conflict type, behavior ID and optional targets"));
            }
            json(engine.isa_declaration_allowed(
                arguments.text(0)?,
                arguments.text(1)?,
                arguments.text(2)?,
                arguments.optional_text(3)?,
                arguments.optional_text(4)?,
            )?)
        }
        "isaMembershipBlocked" => json(engine.isa_membership_blocked(arguments.text(0)?)?),
        "isSpeciesMember" => {
            let card = arguments.card(0)?;
            json(engine.is_species_member(card, arguments.text(1)?)?)
        }
        "isLostAftermath" => {
            let card = arguments.card(0)?;
            let definition = engine.def(card)?;
            let subtypes = card.converted_subtypes.as_deref().unwrap_or(&definition.subtypes);
            json(subtypes.iter().any(|subtype| subtype.to_lowercase().contains("lost")))
        }
        "gestaltMembers" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one Gestalt grant"));
            }
            let grant: crate::model::Gestalts = if args.first().is_some_and(Value::is_string) {
                let id = arguments.text(0)?;
                engine
                    .state
                    .gestalts
                    .as_ref()
                    .and_then(|grants| grants.iter().find(|grant| grant.id == id))
                    .cloned()
                    .ok_or_else(|| arguments.error(0, format!("no Gestalt grant {id}")))?
            } else {
                arguments.parsed(0)?
            };
            json(engine.gestalt_members(&grant)?)
        }
        "isTeep" => json(engine.is_teep(arguments.card(0)?)?),
        "restrictedCount" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one faction"));
            }
            let seat = arguments.seat_value(0)?;
            json(JsNumber(engine.restricted_count(&seat)?))
        }
        "legalSponsors" => {
            if !(1..=2).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected a faction and optional action"));
            }
            let seat = arguments.seat_value(0)?;
            let sources = engine.legal_sponsors(&seat, arguments.optional_text(1)?)?;
            json(sources.iter().map(|card| &card.id).collect::<Vec<_>>())
        }
        "name" => json(engine.name(arguments.text(0)?)),
        "permanentElder" => json(engine.permanent_elder(arguments.parsed(0)?)),
        "reverseGain" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one live faction"));
            }
            let seat = &arguments.seat(0)?.seat_id;
            mutate(engine, |copy| copy.reverse_last_gain(seat))
        }
        "politicalRace" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected 1 argument"));
            }
            let seat = arguments.seat_value(0)?;
            json(engine.political_race(seat.as_ref()))
        }
        "restingAbility" => json(JsNumber(
            engine.resting_ability(arguments.card(0)?, arguments.parsed(1)?)?,
        )),
        "hostBlocksAbilityIncreases" => {
            json(engine.host_blocks_ability_increases(arguments.card(0)?)?)
        }
        "hostHasAftermathFlag" if args.len() == 2 => {
            let flag = match arguments.text(1)? {
                "hostCannotAct" => super::sponsor_sources::AftermathFlag::HostCannotAct,
                "hostCannotPromote" => super::sponsor_sources::AftermathFlag::HostCannotPromote,
                "hostCannotAttack" => super::sponsor_sources::AftermathFlag::HostCannotAttack,
                "hostCannotParticipateInControllerInitiated" => super::sponsor_sources::AftermathFlag::HostCannotParticipateInControllerInitiated,
                "hostCannotParticipate" => super::sponsor_sources::AftermathFlag::HostCannotParticipate,
                "hostLedFleetsCannotAttack" => super::sponsor_sources::AftermathFlag::HostLedFleetsCannotAttack,
                "hostLedFleetsBlockedInControllerInitiated" => super::sponsor_sources::AftermathFlag::HostLedFleetsBlockedInControllerInitiated,
                "blocksOtherPlayersAftermaths" => super::sponsor_sources::AftermathFlag::BlocksOtherPlayersAftermaths,
                _ => return Err(arguments.error(1, "not accepted here: this flag")),
            };
            let host = arguments.card_value(0)?;
            json(engine.host_has_aftermath_flag(host.as_ref(), flag)?)
        }
        "hostRotateInfluenceCost" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one card"));
            }
            let card = arguments.card_value(0)?;
            json(JsNumber(engine.host_rotate_influence_cost(&card)?))
        }
        "hostTextBlanked" => json(engine.host_text_blanked(arguments.card(0)?)?),
        "stats.cardIrrevocable" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected a card"));
            }
            let card = arguments.card_value(0)?;
            json(engine.reader().card_irrevocable(&card)?)
        }
        "stats.cardTextBlanked" => json(engine.reader().card_text_blanked(arguments.card(0)?)?),
        "stats.controlled" => {
            if !(1..=2).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected a seat and optional zone"));
            }
            let seat = arguments.text(0)?;
            let zone: Option<ZoneName> = arguments.optional_parsed(1)?;
            let cards = super::helpers::controlled(&engine.state.instances, seat)
                .filter(|card| {
                    zone.as_ref().is_none_or(|zone| &card.zone == zone)
                })
                .collect::<Vec<_>>();
            json(cards)
        }
        "stats.declarationBlanks" => json(engine.reader().declaration_blanks(arguments.card(0)?)?),
        "stats.activeFreeTrade" => {
            let relation: crate::model::Relations = arguments.parsed(0)?;
            json(engine.reader().active_free_trade(&relation)?)
        }
        "stats.cardLoyalTo" => {
            let (card, definition) = arguments.card_with_optional_definition(2)?;
            let race: Option<String> = arguments.parsed(1)?;
            json(engine.reader().card_loyal_to(card, &definition, race.as_deref())?)
        }
        "stats.effectiveRace" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected card and definition"));
            }
            let card = arguments.card_value(0)?;
            let definition: CardDefinition = arguments.parsed(1)?;
            json(engine.reader().effective_race(&card, &definition)?)
        }
        "stats.effectiveLoyalties" => {
            let (card, definition) = arguments.card_with_optional_definition(1)?;
            json(engine.reader().effective_loyalties(card, &definition)?)
        }
        "stats.effectiveTraits" => {
            let (card, definition) = arguments.card_with_optional_definition(1)?;
            json(engine.reader().effective_traits(card, &definition)?)
        }
        "ambassadorAbility" => json(JsNumber(
            engine.ambassador_ability(arguments.seat(0)?, arguments.parsed(1)?)?,
        )),
        "ambassadorAftermathRedirects" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected an actor and aftermath behavior"));
            }
            let actor = arguments.text(0)?;
            let effect: Option<crate::model::AftermathBehavior> = match args.get(1) {
                None | Some(Value::Null) => None,
                Some(value) if value == &serde_json::json!({"$undefined": true}) => None,
                Some(_) => Some(arguments.filled(1, serde_json::json!({
                    "needsWon": null, "needsParticipant": false, "needsSupported": false, "conflictTypes": [],
                    "immediate": false, "useSelectedFilter": false, "ops": [],
                }))?),
            };
            let ids = engine.ambassador_aftermath_redirects(actor, effect.as_ref())?;
            let cards = ids.iter()
                .map(|id| engine.instance(id).cloned())
                .collect::<Result<Vec<_>, _>>()?;
            json(cards)
        }
        "stats.baseAbility" => {
            let (card, definition) = arguments.card_with_optional_definition(2)?;
            json(JsNumber(engine.reader().base_ability(
                card,
                &definition,
                StatAbility::of_type(arguments.text(1)?),
            )?))
        }
        "stats.characterMarkCount" => json(JsNumber(
            engine
                .reader()
                .character_mark_count(arguments.card(0)?, arguments.parsed(1)?)?,
        )),
        "sustainedActions" if args.len() == 1 => {
            json(engine.sustained_actions(arguments.card(0)?))
        }
        "stats.currentAbility" => {
            let (card, definition) = arguments.card_with_optional_definition(2)?;
            json(JsNumber(engine.reader().current_ability(
                card,
                &definition,
                StatAbility::of_type(arguments.text(1)?),
            )?))
        }
        "stats.effectiveBabylonInfluence" => {
            if !args.is_empty() {
                return Err(arguments.error(args.len(), "expected no internal arguments"));
            }
            json(engine.reader().effective_babylon_influence()?)
        }
        "stats.effectiveInfluenceRating" => json(JsNumber(
            engine
                .reader()
                .effective_influence_rating(arguments.seat(0)?)?,
        )),
        "stats.effectivePrintedAbility" => {
            let (card, definition) = arguments.card_with_optional_definition(2)?;
            json(JsNumber(engine.reader().effective_printed_ability(
                card,
                &definition,
                StatAbility::of_type(arguments.text(1)?),
            )?))
        }
        "stats.factionMarkCount" => json(JsNumber(
            engine
                .reader()
                .faction_mark_count(arguments.seat(0)?, arguments.parsed(1)?)?,
        )),
        "stats.greatestPreDamage" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected card and definition"));
            }
            let card = arguments.card_value(0)?;
            let base_definition: CardDefinition = arguments.parsed(1)?;
            let reader = engine.reader();
            let definition = reader.effective_instance_definition(&card, &base_definition)?;
            let mut greatest = 0.0;
            for ability in [
                AbilityName::Diplomacy,
                AbilityName::Intrigue,
                AbilityName::Psi,
                AbilityName::Military,
                AbilityName::Leadership,
            ] {
                greatest = crate::model::js::max(
                    greatest,
                    reader.pre_damage_ability(&card, definition, ability, &[])?,
                );
            }
            json(JsNumber(greatest))
        }
        "stats.preDamageAbility" => {
            let (card, definition) = arguments.card_with_optional_definition(2)?;
            json(JsNumber(engine.reader().pre_damage_ability(
                card,
                &definition,
                StatAbility::of_type(arguments.text(1)?),
                &[],
            )?))
        }
        "stats.hostEffectSources" => {
            json(engine.reader().host_effect_sources(arguments.card(0)?)?)
        }
        "cardEntryApplication" => {
            let target: Option<String> = arguments.parsed(2)?;
            json(engine.card_entry_application(
                arguments.text(0)?,
                arguments.card(1)?,
                target.as_deref(),
            )?)
        }
        "copiedApplicationCapacity" => {
            let ordinary: f64 = arguments.parsed(1)?;
            json(engine.copied_application_capacity(arguments.seat(0)?, ordinary)?)
        }
        "copiedEventPayment" => {
            json(engine.copied_event_payment().map(
                |active| serde_json::json!({ "source": active.source.id, "copy": active.copy }),
            ))
        }
        "eventActionLegal" => {
            json(engine.event_action_legal(arguments.text(0)?, arguments.card(1)?)?)
        }
        "eventRotationCandidates" => {
            let event: crate::model::EventBehavior = arguments.parsed(1)?;
            json(engine.event_rotation_candidates(arguments.text(0)?, &event)?)
        }
        "eligibleReversiblePlays" if args.len() == 1 => {
            json(engine.eligible_reversible_plays(arguments.text(0)?)?)
        }
        "extraCardConflictAvailable" => {
            json(engine.extra_card_conflict_available(arguments.text(0)?)?)
        }
        "abilityTradeCharacters" if args.len() == 2 => {
            let event: crate::model::EventBehavior = arguments.parsed(1)?;
            let mut characters = Vec::new();
            for (id, qualifies) in engine.ability_trade_characters(arguments.text(0)?, &event)? {
                let card = engine.state.instances.get(&id);
                characters.push(serde_json::json!({"card": card, "qualifies": qualifies}));
            }
            json(characters)
        }
        "eventEffectTextCost" => {
            if !(1..=3).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected a source, optional target and optional actor"));
            }
            let source = arguments.card_value(0)?;
            let target = arguments.optional_text(1)?;
            let actor = match args.get(2) {
                None => source.controller_seat.as_str(),
                Some(Value::Object(fields))
                    if fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true)) =>
                {
                    source.controller_seat.as_str()
                }
                Some(_) => arguments.text(2)?,
            };
            json(JsNumber(engine.event_effect_text_cost(&source, target, actor)?))
        }
        "eventGlobalCostSurcharge" => json(engine.event_global_cost_surcharge()),
        "eventHostProtected" => {
            let target: Option<String> = arguments.parsed(1)?;
            let kind: Option<String> = arguments.parsed(2)?;
            let event_name: Option<String> = if args.len() > 3 { arguments.parsed(3)? } else { None };
            json(engine.event_host_protected(
                arguments.text(0)?,
                target.as_deref(),
                kind.as_deref(),
                event_name.as_deref(),
            )?)
        }
        "eventInfluenceCost" => {
            let target: Option<String> = arguments.parsed(2)?;
            json(engine.event_influence_cost(
                arguments.text(0)?,
                arguments.card(1)?,
                target.as_deref(),
            )?)
        }
        "eventInfluenceCostBeforeAid" => {
            let target: Option<String> = arguments.parsed(2)?;
            json(engine.event_influence_cost_before_aid(
                arguments.text(0)?,
                arguments.card(1)?,
                target.as_deref(),
            )?)
        }
        "recoveryEventPlans" => {
            let (actor, source) = (arguments.text(0)?, arguments.card(1)?);
            json(match arguments.parsed(2)? {
                crate::model::RecoveryEventKind::Heroic => engine.heroic_aid_plans(actor, source)?,
                crate::model::RecoveryEventKind::NotDead => engine.not_dead_yet_plans(actor, source)?,
                crate::model::RecoveryEventKind::Position => engine.offer_a_position_plans(actor)?,
                crate::model::RecoveryEventKind::Ideals => engine.return_to_ideals_plans(actor)?,
                crate::model::RecoveryEventKind::Triple => engine.triple_cross_plans(actor)?,
            })
        }
        "generatedDiscardTypes" if args.len() == 2 => {
            let actor = arguments.text(0)?;
            let source = arguments.card_value(1)?;
            json(engine.generated_discard_types(actor, &source)?)
        }
        "eventPlayLegal" => json(engine.event_play_legal(arguments.text(0)?, arguments.card(1)?)?),
        "entryPromotionActions" if args.len() == 1 => {
            json(engine.delenn_entry_promotion_options(arguments.text(0)?)?)
        }
        "validateDeck" if args.len() == 2 => {
            let actor = arguments.text(0)?;
            let deck: Value = arguments.parsed(1)?;
            json(engine.validate_deck(actor, &deck)?)
        }
        "valariusSponsorshipActions" if args.len() == 1 => {
            json(engine.valarius_sponsorship_options(arguments.text(0)?)?)
        }
        "interventionDiscardCharacters" if args.len() == 1 => {
            json(engine.intervention_discard_characters(arguments.text(0)?)?)
        }
        "limitedStrikeSeatAllowed" => json(engine.limited_strike_seat_allowed(arguments.text(0)?, arguments.conflict(1)?)),
        "immediateDeclarationOptions" if (1..=5).contains(&args.len()) => {
            let reserve = args.get(1).and_then(Value::as_f64).unwrap_or(0.0);
            let card_only = match args.get(3).and_then(Value::as_bool) {
                Some(value) => value,
                None => engine.state.immediate_declaration.as_ref().and_then(|frame| frame.card_only).unwrap_or(false),
            };
            let candidates: Option<std::collections::BTreeSet<String>> = args.get(4).map(|value| {
                value.get("$set").unwrap_or(value).as_array().map(|items| {
                    items.iter().filter_map(Value::as_str).map(str::to_owned).collect()
                }).unwrap_or_default()
            });
            let options = engine.immediate_declaration_entries_reserved(
                arguments.text(0)?, reserve, arguments.optional_text(2)?, card_only, candidates.as_ref(),
            )?;
            json(options.iter().map(|(id, label)| serde_json::json!({"id": id, "label": label})).collect::<Vec<_>>())
        }
        "eventSelectionCards" => {
            json(engine.event_selection_cards(arguments.text(0)?, arguments.card(1)?)?)
        }
        "eventPlayLegalWithBudgetQuote" => json(
            engine.event_play_legal_with_budget_quote(arguments.text(0)?, arguments.card(1)?)?,
        ),
        "finalPaymentHooks" => {
            // An unset field is missing, as TypeScript's `undefined`.
            let hooks = engine.final_payment_hooks();
            let mut fields = serde_json::Map::new();
            if let Some(actor) = hooks.current_actor {
                fields.insert("currentActor".to_owned(), Value::from(actor));
            }
            json(Value::Object(fields))
        }
        "ancientTargetDiscount" => {
            if !(1..=2).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected a definition and optional target"));
            }
            let definition = arguments.parsed::<CardDefinition>(0)?;
            let target = arguments.optional_text(1)?;
            json(JsNumber(engine.ancient_target_discount(&definition, target)?))
        }
        "identityAllows" => {
            let seat = arguments.optional_text(1)?;
            let definition = if args.first().is_some_and(Value::is_object) {
                Cow::Owned(arguments.parsed::<CardDefinition>(0)?)
            } else {
                engine.def(arguments.card(0)?)?.into_cow()
            };
            json(engine.identity_allows(&definition, seat)?)
        }
        "loseRating" => {
            if !(3..=4).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected a faction, amount, floor and optional origin"));
            }
            let seat = &arguments.seat(0)?.seat_id;
            let amount = arguments.parsed::<JsNumber>(1)?.0;
            let floor = arguments.parsed::<JsNumber>(2)?.0;
            let origin = match args.get(3) {
                None => None,
                Some(value) if value.get("$undefined") == Some(&Value::Bool(true)) => None,
                Some(Value::Null) => Some(None),
                Some(_) => Some(Some(arguments.text(3)?.to_owned())),
            };
            mutate(engine, |copy| copy.lose_rating_from(seat, amount, floor, origin))
        }
        "paymentSpendable" => json(engine.payment_spendable(arguments.seat(0)?)?),
        "drakhSponsorshipPlan" if args.len() == 2 => {
            match engine.drakh_sponsorship_plan(arguments.text(0)?, arguments.card(1)?)? {
                Some((cost, sponsors)) => json(serde_json::json!({
                    "cost": JsNumber(cost),
                    "sponsors": sponsors,
                })),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "drawsForbidden" => json(engine.draws_forbidden(arguments.text(0)?)?),
        "foreignCharacterSponsored" if args.len() == 2 => {
            let actor = arguments.text(0)?.to_owned();
            let instance_id = arguments.card(1)?.id.clone();
            mutate(engine, |copy| copy.foreign_character_sponsored(&actor, &instance_id))
        }
        "forfeitsFreeDraw" => json(engine.forfeits_free_draw(arguments.text(0)?)?),
        "freeDrawCounts" => {
            let (minimum, maximum) = engine.free_draw_counts(arguments.text(0)?)?;
            Ok(serde_json::json!({ "minimum": minimum, "maximum": maximum }).into())
        }
        "payShadowCardSurcharge" if args.len() == 2 => {
            let actor = arguments.text(0)?;
            let card = arguments.card(1)?;
            mutate(engine, |copy| copy.pay_shadow_card_surcharge(actor, &card.id, None))
        }
        "paidDrawCost" => json(engine.paid_draw_cost(arguments.text(0)?)?),
        "discardHand" => {
            let seat = arguments.text(0)?;
            mutate(engine, |copy| copy.probe_discard_hand(seat))
        }
        "offerEndTurnEventReturns" => mutate(engine, Engine::offer_paid_recovery_returns),
        "finishEndTurnEventReturn" => {
            let actor = arguments.text(0)?;
            let id = arguments.text(1)?;
            let destination = arguments.text(2)?;
            mutate(engine, |copy| copy.finish_paid_recovery_return(actor, id, destination))
        }
        "checkVictory" => {
            let mode = match args {
                [] => None,
                [Value::String(mode)] => Some(mode.as_str()),
                _ => return Err(arguments.error(0, "expected no arguments or one probe mode")),
            };
            mutate(engine, |copy| {
                if let Some(mode) = mode {
                    copy.state.pending = None;
                    copy.probe_victory_setup(mode);
                }
                copy.check_victory()
            })
        }
        "canDeclarePsiInspection" if args.len() == 2 => {
            json(engine.can_declare_inspection(arguments.text(0)?, arguments.card(1)?)?)
        }
        "cardConflictOfferLegal" => json(engine.card_conflict_offer_legal(
            arguments.text(0)?,
            arguments.card(1)?,
            arguments.parsed(2)?,
            arguments.parsed(3)?,
        )?),
        "conversionDeclarationAllowed" => {
            json(engine.conversion_declaration_allowed(arguments.text(0)?, arguments.card(1)?)?)
        }
        "warConflictEnemySeats" => json(engine.war_conflict_enemy_seats(arguments.text(0)?)?),
        "ceaseFireBlocks" => {
            if !(2..=3).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected 2 or 3 arguments"));
            }
            let race_wide = if args.len() == 3 { arguments.parsed(2)? } else { false };
            json(engine.cease_fire_blocks(arguments.text(0)?, arguments.text(1)?, race_wide)?)
        }
        "warTruceBlocks" => {
            if !(2..=3).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected 2 or 3 arguments"));
            }
            let race_wide = if args.len() == 3 { arguments.parsed(2)? } else { false };
            json(engine.war_truce_blocks(arguments.text(0)?, arguments.text(1)?, race_wide)?)
        }
        "verdictAbilities" => json(engine.verdict_abilities(arguments.card(0)?)?),
        "warTargetCosts" => json(
            engine
                .war_target_costs(arguments.text(0)?)?
                .into_iter()
                .map(JsNumber)
                .collect::<Vec<_>>(),
        ),
        "factionConflictTargetLegal" => {
            let entry: FactionState = arguments.parsed(1)?;
            let gate = arguments.parsed(2)?;
            let partial: Value = arguments.parsed(3)?;
            let field = |key| {
                partial
                    .get(key)
                    .and_then(Value::as_str)
                    .ok_or_else(|| arguments.error(3, format!("expected a string for {key}")))
            };
            json(engine.faction_conflict_target_legal(
                arguments.text(0)?,
                &entry,
                &gate,
                &DeclaredKind {
                    conflict_type: field("type")?,
                    behavior_id: field("behaviorId")?,
                },
            )?)
        }
        "factionPairChoices" => {
            let actor = arguments.text(0)?;
            if args.get(1).is_some_and(Value::is_object) {
                let spec: crate::model::ConflictBehavior = arguments.parsed(1)?;
                json(engine.faction_pair_choices(actor, &spec)?)
            } else {
                let behavior_id = arguments.text(1)?;
                let behavior = super::content::get_behavior(Some(behavior_id))?;
                let spec = behavior
                    .as_ref()
                    .and_then(|b| b.conflict.as_deref())
                    .ok_or_else(|| arguments.error(1, "not a conflict behavior"))?;
                json(engine.faction_pair_choices(actor, spec)?)
            }
        }
        "actionOpportunityControlMeasure" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one actor seat"));
            }
            let actor = arguments.text(0)?;
            mutate(engine, |copy| copy.action_opportunity_control_measure(actor))
        }
        "drawServiceOptions" if args.len() == 1 => {
            json(engine.draw_service_options(arguments.text(0)?)?)
        }
        "ambassadorOfferPreviews" if (2..=4).contains(&args.len()) => {
            let existing: Option<Value> = arguments.optional_parsed(2)?;
            match engine.ambassador_offer_previews(
                arguments.text(0)?,
                arguments.card(1)?,
                existing.as_ref(),
                arguments.optional_parsed(3)?,
            )? {
                Some(previews) => json(previews),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "coordinatedFirePreviews" if (2..=5).contains(&args.len()) => {
            let selection: Option<Vec<String>> = arguments.optional_parsed(2)?;
            match engine.coordinated_fire_previews(
                arguments.text(0)?,
                arguments.card(1)?,
                selection.as_deref(),
                arguments.optional_text(3)?,
                arguments.optional_text(4)?,
            )? {
                Some(previews) => json(previews),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "coordinatedOptions" if args.len() == 1 => {
            let options = engine.coordinated_options(arguments.text(0)?)?;
            json(options.iter().map(|option| {
                serde_json::json!({"ids": option.ids, "targetId": option.target_id, "conflictId": option.conflict_id})
            }).collect::<Vec<_>>())
        }
        "coordinatedFireMeasure" if args.len() == 1 => {
            let actor = arguments.text(0)?;
            mutate(engine, |copy| copy.control_measure(actor, false))
        }
        "reactionCardBudget" if (1..=2).contains(&args.len()) => {
            let card = if args.len() == 2 { Some(arguments.card_value(1)?) } else { None };
            json(JsNumber(engine.reaction_card_budget(arguments.text(0)?, card.as_deref())?))
        }
        "actionOpportunityOptions" => {
            let actor = arguments.text(0)?;
            let mut options: Vec<Value> = arguments.parsed(1)?;
            engine.action_opportunity_options(actor, &mut options)?;
            json(options)
        }
        "legalFactionEnhancementTargets" => {
            json(engine.legal_faction_enhancement_targets(arguments.card(0)?, false)?)
        }
        "monkAttackDamageResist" => {
            let given = arguments.optional_text(1)?;
            let conflict_id = given.or_else(|| engine.state.attack_context.as_ref()
                .filter(|context| context.outside_conflict != Some(true))
                .map(|context| context.conflict_id.as_str()));
            let attacked = arguments.optional_parsed(2)?.unwrap_or(true);
            json(JsNumber(engine.monk_attack_damage_resist(arguments.card(0)?, conflict_id, attacked, None)?))
        }
        "reconcileSourceAllowances" if args.is_empty() => mutate(engine, Engine::reconcile_source_allowances),
        "agendaDeclarationCost" if args.len() == 1 => {
            json(JsNumber(engine.agenda_declaration_cost(arguments.card(0)?)?))
        }
        "leadersWorldCitizenPermission" if args.len() == 1 => json(engine.citizen_permission(arguments.card(0)?)?),
        // `{id, source, target}` with the card records, as TypeScript returns them.
        "fleetRecoveryPlans" if args.len() == 1 => {
            let mut plans = Vec::new();
            for plan in engine.fleet_recovery_plans(arguments.text(0)?)? {
                plans.push(serde_json::json!({
                    "id": plan.id,
                    "source": engine.instance(&plan.source)?,
                    "target": engine.instance(&plan.target)?,
                }));
            }
            json(plans)
        }
        // `tacticalEventPlans(actor, source, kind, paid = false)`.
        "tacticalEventPlans" if (3..=4).contains(&args.len()) => {
            let paid = match args.get(3) {
                None | Some(Value::Null) => false,
                Some(value) if value.get("$undefined") == Some(&Value::Bool(true)) => false,
                Some(_) => arguments.parsed(3)?,
            };
            json(engine.tactical_event_plans(arguments.text(0)?, arguments.card(1)?, arguments.parsed(2)?, paid)?)
        }
        "draalTarget" if args.len() == 1 => json(engine.draal_target(arguments.card(0)?)?),
        "foreignCharacterActions" if args.len() == 1 => {
            let actor = arguments.text(0)?;
            mutate(engine, |copy| copy.foreign_character_actions(actor))
        }
        // TypeScript returns the discarded card records.
        "mageRecoveryCards" if args.len() == 1 => {
            let mut cards = Vec::new();
            for id in engine.mage_recovery_cards(arguments.text(0)?)? {
                cards.push(engine.instance(&id)?);
            }
            json(cards)
        }
        "typedSponsorshipMatches" if args.len() == 2 => {
            let definition: CardDefinition = arguments.parsed(0)?;
            let grant: crate::model::FactionStateTypedSponsorshipDiscounts = arguments.parsed(1)?;
            json(super::sponsor_discounts::typed_sponsorship_matches(&definition, &grant))
        }
        // `{id, label, source, kind, key, before}` with the source card record.
        "restoreRaceStatPlans" if args.len() == 1 => {
            let mut plans = Vec::new();
            for plan in engine.restore_race_stat_plans(arguments.text(0)?)? {
                plans.push(serde_json::json!({
                    "id": plan.id,
                    "label": plan.label,
                    "source": engine.instance(&plan.source)?,
                    "kind": plan.kind,
                    "key": plan.key,
                    "before": plan.before,
                }));
            }
            json(plans)
        }
        "motivePayments" => json(engine.probe_motive_payments(arguments.text(0)?)?),
        "participationTextAllows" | "participationTextAllowsUncached" => json(engine.participation_text_allows(
            arguments.card(0)?,
            &*arguments.conflict_value(1)?,
            match args.get(2) {
                None => false,
                Some(Value::Object(fields))
                    if fields.len() == 1
                        && fields.get("$undefined") == Some(&Value::Bool(true)) =>
                {
                    false
                }
                Some(_) => arguments.parsed(2)?,
            },
        )?),
        "cannotDeclareAttack" => {
            let conflict = match args.get(1) {
                None | Some(Value::Null) => None,
                Some(Value::Object(fields))
                    if fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true)) => None,
                Some(_) => Some(arguments.conflict_value(1)?),
            };
            json(engine.cannot_declare_attack(arguments.card(0)?, conflict.as_deref())?)
        }
        "characterAttackModifier" => {
            if args.len() != 5 {
                return Err(arguments.error(args.len(), "expected card, opponent, ability, attacking and field"));
            }
            let opponent = arguments.optional_text(1)?.map(|id| engine.instance(id)).transpose()?;
            let ability = match arguments.optional_text(2)? {
                Some(_) => Some(StatAbility::of_type(arguments.text(2)?)),
                None => None,
            };
            let outgoing = match arguments.text(4)? {
                "outgoing" => true,
                "resist" => false,
                _ => return Err(arguments.error(4, "expected outgoing or resist")),
            };
            json(JsNumber(engine.character_attack_modifier(
                arguments.card(0)?, opponent, ability, arguments.parsed(3)?, outgoing,
            )?))
        }
        "calculateAttackTargets" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected an attacker and a conflict"));
            }
            let attacker = arguments.card(0)?;
            let conflict = if args.get(1).is_some_and(Value::is_object) {
                let detached = arguments.parsed::<serde_json::Map<String, Value>>(1)?;
                let fields = [
                    "id", "status", "type", "initiatorSeat", "behaviorId", "origin",
                    "faceDown", "declarationBlankedAtReveal", "commitments",
                ];
                if detached.len() != fields.len()
                    || fields.iter().any(|key| !detached.contains_key(*key))
                    || detached.get("origin").and_then(Value::as_str) != Some("card")
                    || detached.get("behaviorId").and_then(Value::as_str) != Some("")
                    || !matches!(
                        detached.get("type").and_then(Value::as_str),
                        Some("diplomacy" | "military")
                    )
                {
                    return Err(arguments.error(1, "expected an ordinary detached Diplomacy or Military conflict"));
                }
                // The authored partial has no printed or targeted policy. Only the detached
                // typed read gets the otherwise required, unused state fields.
                let mut typed = serde_json::Map::from_iter([
                    ("cardInstanceId".to_owned(), Value::Null),
                    ("resolveFirst".to_owned(), Value::Bool(false)),
                    ("rewardMargin".to_owned(), Value::Null),
                    ("multiSide".to_owned(), Value::Bool(false)),
                    ("war".to_owned(), Value::Bool(false)),
                    ("automaticOpposition".to_owned(), serde_json::json!(0)),
                    ("targetLocationId".to_owned(), Value::Null),
                    ("targetFactionSeat".to_owned(), Value::Null),
                    ("targetCardId".to_owned(), Value::Null),
                    ("alternateParticipationAbilities".to_owned(), Value::Array(Vec::new())),
                    ("participantHalfDamageSeats".to_owned(), Value::Array(Vec::new())),
                    ("won".to_owned(), Value::Null),
                    ("rewardThresholdMet".to_owned(), Value::Null),
                    ("contested".to_owned(), Value::Null),
                    ("support".to_owned(), serde_json::json!(0)),
                    ("opposition".to_owned(), serde_json::json!(0)),
                    ("sides".to_owned(), Value::Object(serde_json::Map::new())),
                    ("declarationOrder".to_owned(), serde_json::json!(0)),
                    ("immediateAftermaths".to_owned(), Value::Array(Vec::new())),
                    ("selectedFilter".to_owned(), Value::Null),
                    ("locationsCapturedIds".to_owned(), Value::Array(Vec::new())),
                    ("locationsNeutralizedIds".to_owned(), Value::Array(Vec::new())),
                    ("revealedCardId".to_owned(), Value::Null),
                ]);
                typed.extend(detached);
                Cow::Owned(serde_json::from_value::<ConflictState>(Value::Object(typed))
                    .map_err(|error| arguments.error(1, error.to_string()))?)
            } else {
                Cow::Borrowed(arguments.conflict(1)?)
            };
            json(engine.calculate_attack_targets(
                attacker, &conflict, &attacker.controller_seat, false, None,
            )?)
        }
        "diplomaticAttackBanned" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected 2 card arguments"));
            }
            json(engine.diplomatic_attack_banned(arguments.card(0)?, arguments.card(1)?)?)
        }
        "attackTargets" => {
            let attacker = arguments.card(0)?;
            let payer = if args.get(2).is_some() {
                arguments.text(2)?
            } else {
                &attacker.controller_seat
            };
            let paid_rotation = args
                .get(3)
                .map(|_| arguments.parsed(3))
                .transpose()?
                .unwrap_or(false);
            let candidate_ids: Option<Vec<String>> =
                args.get(4).map(|_| arguments.parsed(4)).transpose()?;
            let targets: Vec<&str> = engine
                .calculate_attack_targets(
                    attacker,
                    arguments.conflict(1)?,
                    payer,
                    paid_rotation,
                    candidate_ids.as_deref(),
                )?
                .into_iter()
                .map(|target| target.id.as_str())
                .collect();
            json(targets)
        }
        "appliesFirstStrike" => {
            if args.len() != 3 {
                return Err(arguments.error(args.len(), "expected card, opponent, and wasAttacked"));
            }
            json(engine.applies_first_strike(
                arguments.card(0)?,
                arguments.card(1)?,
                arguments.parsed(2)?,
            )?)
        }
        "planningCardView" => json(engine.planning_card_view(arguments.card(0)?)?),
        "planningCardViewHarmed" => {
            let (id, harm) = (arguments.card(0)?.id.clone(), arguments.text(1)?.to_owned());
            mutate(engine, |copy| copy.probe_harmed_card_view(&id, &harm))
        }
        "preeminenceVictory" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one seat"));
            }
            json(engine.preeminence_victory(arguments.text(0)?)?)
        }
        "atWar" => json(engine.at_war(arguments.text(0)?)),
        "attack" => {
            let (actor, option) = (arguments.text(0)?, arguments.text(1)?);
            mutate(engine, |copy| copy.probe_attack(actor, option))
        }
        "attackOutside" => {
            let (actor, option) = (arguments.text(0)?, arguments.text(1)?);
            mutate(engine, |copy| copy.probe_attack(actor, option))
        }
        "damage" if (3..=5).contains(&args.len()) => {
            let id = &arguments.card(0)?.id;
            let amount = arguments.parsed(1)?;
            let attack: bool = arguments.parsed(2)?;
            let source = arguments.optional_text(3)?;
            let record = match args.get(4) {
                None | Some(Value::Null) => false,
                Some(Value::Object(fields))
                    if fields.len() == 1
                        && fields.get("$undefined") == Some(&Value::Bool(true)) =>
                {
                    false
                }
                Some(_) => arguments.parsed(4)?,
            };
            let source = source.filter(|id| !id.is_empty());
            mutate(engine, |copy| {
                let amount = if attack {
                    let card = copy.instance(id)?;
                    let resisted = copy.resist(card, amount, None, false, None, false)?;
                    copy.ignore_first_attack_points(card, resisted)?
                } else {
                    amount
                };
                copy.rule_damage(id, amount, source, record)
            })
        }
        "resist" => {
            let attack_ability = arguments.optional_text(2)?.map(StatAbility::of_type);
            let force_half = arguments.optional_parsed(3)?.unwrap_or(false);
            let opponent = arguments.optional_text(4)?.map(|_| arguments.card(4)).transpose()?;
            let was_attacked = arguments.optional_parsed(5)?.unwrap_or(false);
            json(JsNumber(engine.resist(
                arguments.card(0)?,
                arguments.parsed(1)?,
                attack_ability,
                force_half,
                opponent,
                was_attacked,
            )?))
        }
        "markCompatible" => {
            let seat = arguments.seat_value(0)?;
            json(engine.mark_compatible(&seat, arguments.parsed(1)?)?)
        }
        "readyActionControlPreviews" if (2..=3).contains(&args.len()) => {
            match engine.ready_action_control_previews(arguments.text(0)?, arguments.card(1)?, arguments.optional_text(2)?)? {
                Some(quotes) => json(quotes),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "secretMastersVictory" if args.len() == 1 => json(engine.secret_masters_victory(arguments.text(0)?)?),
        "applyWarAgendaRewards" if args.len() == 1 => {
            let id = args.first().and_then(|conflict| conflict.get("id").unwrap_or(conflict).as_str())
                .ok_or_else(|| arguments.error(0, "expected a conflict"))?;
            mutate(engine, |copy| copy.apply_war_agenda_rewards(id))
        }
        "characterOpportunityPreview" if args.len() == 2 => {
            match engine.character_opportunity(arguments.text(0)?, arguments.card(1)?)? {
                Some(quote) => json(quote),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "characterOpportunityPreviews" if args.len() == 2 => {
            let ids = args.get(1).and_then(Value::as_array).ok_or_else(|| arguments.error(1, "expected a card list"))?;
            let mut sources = Vec::new();
            for id in ids {
                // A list keeps its `{"$ref": "state.instances.<id>"}` entries unresolved.
                let id = id.as_str()
                    .or_else(|| id.get("id").and_then(Value::as_str))
                    .or_else(|| id.get("$ref").and_then(Value::as_str)
                        .and_then(|path| path.strip_prefix("state.instances.")))
                    .ok_or_else(|| arguments.error(1, "expected cards or card IDs"))?;
                sources.push(engine.state.instances.get(id).ok_or_else(|| arguments.error(1, format!("no instance {id}")))?);
            }
            json(Value::Object(engine.character_opportunity_previews(arguments.text(0)?, &sources)?))
        }
        "assetOpportunityPreviews" if (2..=3).contains(&args.len()) => {
            match engine.asset_opportunity_previews(arguments.text(0)?, arguments.card(1)?, arguments.optional_text(2)?)? {
                Some(quotes) => json(quotes),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "economyProtectionPreviews" if (2..=3).contains(&args.len()) => {
            match engine.economy_protection_previews(arguments.text(0)?, arguments.card(1)?, arguments.optional_text(2)?)? {
                Some(quotes) => json(quotes),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "eventOpportunityPreview" if args.len() == 2 => {
            match engine.event_opportunity_preview(arguments.text(0)?, arguments.card(1)?)? {
                Some(quote) => json(quote),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "markDevelopmentPreviews" => {
            match engine.mark_development_previews(arguments.text(0)?, arguments.card(1)?)? {
                Some(quotes) => json(quotes),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "markGainAllowed" => {
            json(engine.mark_gain_allowed_except(
                arguments.card(0)?, arguments.parsed(1)?, arguments.optional_text(2)?,
            )?)
        }
        "markTotal" => {
            let card = arguments.card_value(0)?;
            json(JsNumber(engine.mark_total(&card, arguments.parsed(1)?)?))
        }
        "purgeableMarkTotal" => json(JsNumber(
            engine.simple_purgeable_total(arguments.card(0)?, arguments.parsed(1)?)?,
        )),
        "outgoingDamage" => json(JsNumber(
            engine.outgoing_damage(arguments.card(0)?, StatAbility::of_type(arguments.text(1)?))?,
        )),
        "strifeAttackDamage" => {
            if !(1..=2).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected a card and optional recipient"));
            }
            let recipient = match args.get(1) {
                None | Some(Value::Null) => None,
                Some(Value::Object(fields))
                    if fields.len() == 1 && fields.get("$undefined") == Some(&Value::Bool(true)) => None,
                Some(_) => Some(arguments.card(1)?),
            };
            json(JsNumber(engine.strife_attack_damage(arguments.card(0)?, recipient)?))
        }
        "sameRaceAttackBonus" => json(JsNumber(
            engine.same_race_attack_bonus(arguments.card(0)?, arguments.card(1)?)?,
        )),
        "purgeMark" => {
            let (actor, card) = (arguments.text(0)?, arguments.card(1)?.id.clone());
            let op: EffectOp = arguments.parsed(2)?;
            mutate(engine, |copy| {
                copy.apply_ops(actor, &card, &[op], std::slice::from_ref(&card))
            })
        }
        "monitoredAcceptanceOpen" => json(engine.monitored_acceptance_open()?),
        "monitoredDealFacts" => json(engine.monitored_authoring_facts()?),
        "monitoredTargetSeats" => json(engine.monitored_target_seats(arguments.conflict(0)?)?),
        "monitoredFulfillmentChoices" => {
            let (deals, actor) = (arguments.parsed(0)?, arguments.text(1)?);
            mutate(engine, |copy| copy.probe_monitored_choices(deals, actor))
        }
        "monitoredNativeCommand" => {
            let (deals, actor) = (arguments.parsed(0)?, arguments.text(1)?);
            let intent = arguments.parsed(2)?;
            mutate(engine, |copy| copy.probe_monitored_command(deals, actor, &intent))
        }
        "attackMonitored" => {
            let deals = arguments.parsed(0)?;
            let (actor, option) = (arguments.text(1)?, arguments.text(2)?);
            mutate(engine, |copy| copy.probe_monitored_attack(deals, actor, option))
        }
        "monitoredSupportCheckpoint" => {
            let (deals, conflict) = (arguments.parsed(0)?, arguments.text(1)?);
            let play = arguments.parsed(2)?;
            mutate(engine, |copy| copy.probe_support_checkpoint(deals, conflict, play))
        }
        "monitoredDeclarationPreflight" => {
            let (deals, actor) = (arguments.parsed(0)?, arguments.text(1)?);
            let card = arguments.text(2)?;
            mutate(engine, |copy| copy.probe_declaration_preflight(deals, actor, card))
        }
        "monitoredDeclaredTargets" => {
            let (deals, conflict) = (arguments.parsed(0)?, arguments.text(1)?);
            let target = arguments.text(2)?;
            let play = arguments.parsed(3)?;
            mutate(engine, |copy| {
                copy.probe_declared_targets(deals, conflict, target, play)
            })
        }
        "monitoredClosingAction" => {
            let (deals, actor) = (arguments.parsed(0)?, arguments.text(1)?);
            mutate(engine, |copy| copy.probe_closing_action(deals, actor))
        }
        "participate" => {
            let (actor, option) = (arguments.text(0)?, arguments.text(1)?);
            mutate(engine, |copy| copy.probe_participate(actor, option, None))
        }
        "participateFulfilling" => {
            let deals = arguments.parsed(0)?;
            let (actor, option) = (arguments.text(1)?, arguments.text(2)?);
            mutate(engine, |copy| {
                copy.probe_participate(actor, option, Some(deals))
            })
        }
        "monitoredObserveNative" => {
            let (deals, edit) = (arguments.parsed(0)?, arguments.text(1)?);
            let play = arguments.parsed(2)?;
            mutate(engine, |copy| copy.probe_monitored_observe(deals, edit, play))
        }
        "tensionTowardSeat" if args.len() == 2 => {
            json(JsNumber(engine.tension_toward_seat(arguments.text(0)?, arguments.text(1)?)?))
        }
        "timeJumpForecast" => {
            json(engine.time_jump_forecast(arguments.text(0)?, &arguments.card(1)?.id)?)
        }
        "resolveDeclare" => {
            let (actor, option) = (arguments.text(0)?, arguments.text(1)?);
            mutate(engine, |copy| {
                copy.state.pending = None;
                copy.resolve_declare(actor, option)
            })
        }
        "declareThrough" => {
            let (actor, option) = (arguments.text(0)?, arguments.text(1)?);
            mutate(engine, |copy| copy.probe_declare_through(actor, option))
        }
        "declareWar" => {
            let (from, to, cause) = (arguments.text(0)?, arguments.text(1)?, arguments.text(2)?);
            if args.len() > 3 {
                return Err(arguments.error(3, "not accepted here: semantic attribution"));
            }
            mutate(engine, |copy| if cause == "self" {
                copy.declare_own_war(from, to, "")
            } else {
                copy.declare_forced_war(from, to, "", "")
            })
        }
        "beginCivilWar" => {
            let race = arguments.text(0)?;
            mutate(engine, |copy| copy.begin_civil_war(race, "", ""))
        }
        "agendaVictoryReadyMilitary" => {
            json(JsNumber(engine.agenda_victory_ready_military(arguments.text(0)?)?))
        }
        "currentVictoryCandidates" => json(engine.current_victory_candidates()?),
        "standardVictoryBlocked" => {
            let seat = arguments.seat_value(0)?;
            json(engine.standard_victory_blocked(&seat)?)
        }
        "victoryCheckBlocked" if args.len() == 1 => {
            let seat = arguments.seat_value(0)?;
            json(engine.victory_check_blocked(&seat)?)
        }
        "stats.powerOf" => json(JsNumber(engine.power_of(arguments.seat(0)?)?)),
        "drawRound" => {
            let discard = arguments.text(0)? == "discard";
            mutate(engine, |copy| copy.probe_draw_round(discard))
        }
        "playDefinitionAllowed" => {
            let seat: Option<String> = arguments.optional_parsed(1)?;
            let definition = if args.first().is_some_and(Value::is_object) {
                Cow::Owned(arguments.parsed::<CardDefinition>(0)?)
            } else {
                engine.def(arguments.card(0)?)?.into_cow()
            };
            json(engine.play_definition_allowed(&definition, seat.as_deref())?)
        }
        "responseStealCount" => json(JsNumber(engine.response_steal_count(arguments.text(0)?)?)),
        "responseEventLegal" => {
            json(engine.response_event_legal(arguments.text(0)?, arguments.card(1)?)?)
        }
        "roundDefinitionAllowed" => json(
            engine
                .round_definition_allowed(arguments.text(0)?, &*engine.def(arguments.card(1)?)?)?,
        ),
        "roundEventLegal" => {
            json(engine.round_event_legal(arguments.text(0)?, arguments.card(1)?)?)
        }
        "roundPlayAllowed" => {
            json(engine.round_play_allowed(arguments.text(0)?, arguments.card(1)?)?)
        }
        "targetsFor" => {
            let targets = engine.targets_for(arguments.text(0)?, arguments.text(1)?)?;
            json(
                targets
                    .iter()
                    .map(|card| card.id.as_str())
                    .collect::<Vec<_>>(),
            )
        }
        "fleetWithdrawalSources" => {
            if !args.is_empty() {
                return Err(arguments.error(args.len(), "expected no arguments"));
            }
            let sources = engine.fleet_withdrawal_sources()?;
            json(sources.iter().map(|card| &card.id).collect::<Vec<_>>())
        }
        "discardGuards" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one target card"));
            }
            let guards = engine.discard_guards(arguments.card(0)?)?;
            json(guards)
        }
        "activeConflictPolicies" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one conflict policy kind"));
            }
            let kind = arguments.parsed::<crate::model::ConflictPolicyKind>(0)?;
            let turn = engine.state.turn;
            let effects = engine.state.conflict_policies.as_deref().unwrap_or_default()
                .iter()
                .filter(|effect| effect.kind == kind && effect.start_turn <= turn && effect.end_turn >= turn)
                .cloned()
                .collect::<Vec<_>>();
            json(effects)
        }
        "agendaChangeLocked" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one seat ID"));
            }
            json(engine.agenda_change_locked(arguments.text(0)?)?)
        }
        "responseMilitaryAllowed" => {
            if !(3..=6).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected actor, conflict type, behavior ID, and optional targets/strict flag"));
            }
            let actor = arguments.text(0)?;
            let conflict_type = arguments.text(1)?;
            let behavior_id = arguments.text(2)?;
            let target_seat = arguments.optional_text(3)?;
            let target_card = arguments.optional_text(4)?;
            let strict = if args.len() > 5 { arguments.parsed::<bool>(5)? } else { false };
            json(engine.response_military_allowed(actor, conflict_type, behavior_id, target_seat, target_card, strict)?)
        }
        "resolutionAftermathPayers" => {
            if args.len() != 3 {
                return Err(arguments.error(args.len(), "expected actor, conflict and resolution change"));
            }
            let actor = arguments.text(0)?;
            let conflict = arguments.conflict_value(1)?;
            let kind = arguments.text(2)?;
            json(engine.resolution_aftermath_payers(actor, conflict.as_ref(), kind)?
                .iter().map(|card| card.id.as_str()).collect::<Vec<_>>())
        }
        "technoMageCount" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one seat ID"));
            }
            json(JsNumber(engine.techno_mage_count(arguments.text(0)?)?))
        }
        "purgeMarkBlocked" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one mark"));
            }
            json(engine.purge_mark_blocked(arguments.parsed::<crate::model::MarkName>(0)?)?)
        }
        "setDirectNeutralization" => {
            if args.len() != 4 {
                return Err(arguments.error(args.len(), "expected actor, source, target, and neutralized flag"));
            }
            let actor = arguments.text(0)?;
            let source = arguments.card(1)?.id.clone();
            let target = arguments.card(2)?.id.clone();
            let neutralized = arguments.parsed::<bool>(3)?;
            mutate(engine, |copy| copy.set_direct_neutralization(actor, &source, &target, neutralized))
        }
        "contingencyActionLegal" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected actor and contingency card"));
            }
            let actor = arguments.text(0)?;
            let card = arguments.card_value(1)?;
            json(engine.contingency_action_legal(actor, card.as_ref())?)
        }
        "attackDamageProposal" => {
            let proposal_id = arguments.optional_text(6)?;
            let source = arguments.card(0)?.id.clone();
            let target = arguments.card(1)?.id.clone();
            let amount = arguments.parsed::<f64>(2)?;
            let ability = arguments.parsed::<AbilityName>(3)?;
            let was_attacked = arguments.parsed::<bool>(4)?;
            let force_half = arguments.parsed::<bool>(5)?;
            mutate(engine, |copy| {
                let serial = copy.state.next_serial;
                let mut proposal = copy.attack_damage_proposal(&source, &target, amount, ability, was_attacked, force_half)?;
                if let Some(id) = proposal_id {
                    id.clone_into(&mut proposal.id);
                    copy.state.next_serial = serial;
                }
                Ok(proposal)
            })
        }
        "firstActionConflictAllowed" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected actor and conflict behavior"));
            }
            let actor = arguments.text(0)?;
            let effect = arguments.parsed::<crate::model::ConflictBehavior>(1)?;
            let mut used_behavior_id = String::new();
            for use_ in engine.state.conflict_game_uses.as_deref().unwrap_or_default() {
                if use_.seat_id != actor {
                    continue;
                }
                let behavior = super::content::get_behavior(Some(&use_.behavior_id))?;
                if behavior.as_ref().and_then(|behavior| behavior.conflict.as_deref()) == Some(&effect) {
                    used_behavior_id.clone_from(&use_.behavior_id);
                    break;
                }
            }
            json(engine.first_action_conflict_allowed(actor, &used_behavior_id, &effect)?)
        }
        "boggedDown" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one seat ID"));
            }
            json(engine.bogged_down(arguments.text(0)?))
        }
        "altruismHomeworlds" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one actor seat"));
            }
            json(engine.altruism_homeworlds(arguments.text(0)?)?)
        }
        "attackEffectiveAbilities" => {
            if args.len() != 3 {
                return Err(arguments.error(args.len(), "expected target, conflict, and attacker"));
            }
            json(engine.attack_effective_abilities(
                arguments.card(0)?,
                arguments.conflict(1)?,
                arguments.card(2)?,
            )?)
        }
        "canDeclareRecapture" => json(engine.can_declare_recapture(
            arguments.text(0)?, arguments.card(1)?,
        )?),
        "canDeclareFromDeck" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected actor and source card"));
            }
            let actor = arguments.text(0)?;
            let source = arguments.card_value(1)?;
            json(engine.can_declare_from_deck(actor, source.as_ref())?)
        }
        "fleetAftermathEntryLegal" => {
            if args.len() != 3 {
                return Err(arguments.error(args.len(), "expected actor, card and conflict"));
            }
            let actor = arguments.text(0)?;
            let card = arguments.card(1)?.id.clone();
            let conflict = arguments.conflict_value(2)?.id.clone();
            json(engine.fleet_aftermath_entry_legal(actor, &card, &conflict)?)
        }
        "applyCharacterOutcomeRewards" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one conflict"));
            }
            let id = arguments.conflict_value(0)?.id.clone();
            mutate(engine, |copy| copy.apply_character_outcome_rewards(&id))
        }
        "prepareDarkLegacy" => {
            if args.len() != 4 {
                return Err(arguments.error(args.len(), "expected actor, card, kind and option"));
            }
            let actor = arguments.text(0)?;
            let id = arguments.card(1)?.id.clone();
            let (kind, option) = (arguments.text(2)?, arguments.text(3)?);
            mutate(engine, |copy| copy.prepare_dark_legacy(actor, &id, kind, option))
        }
        "conflictParticipationUnrestricted" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one conflict"));
            }
            let conflict = arguments.conflict_value(0)?;
            json(engine.conflict_participation_unrestricted(conflict.as_ref())?)
        }
        "conflictTargetsController" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected a conflict and seat ID"));
            }
            let conflict = arguments.conflict_value(0)?;
            json(engine.conflict_targets_controller(conflict.as_ref(), arguments.text(1)?)?)
        }
        "finalizeIsaDeclaration" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected a conflict"));
            }
            let conflict_id = arguments.conflict_value(0)?.id.clone();
            mutate(engine, |copy| copy.finalize_isa_declaration(&conflict_id))
        }
        "gainedInfluenceFromEvent" => {
            if args.len() != 1 {
                return Err(arguments.error(args.len(), "expected one seat ID"));
            }
            json(engine.gained_influence_from_event(arguments.text(0)?)?)
        }
        "medicalLazarenn" => {
            if args.len() > 2 {
                return Err(arguments.error(args.len(), "expected an optional actor and source"));
            }
            let actor = args.first().map(|_| arguments.text(0)).transpose()?;
            let source = args.get(1).map(|_| arguments.card(1)).transpose()?;
            json(engine.medical_lazarenn(actor, source)?)
        }
        "resolvedParticipationSource" => {
            if args.len() != 2 {
                return Err(arguments.error(args.len(), "expected a commitment and conflict"));
            }
            let entry = arguments.parsed::<crate::model::Commitment>(0)?;
            let conflict = arguments.conflict_value(1)?;
            json(engine.resolved_participation_source(&entry, conflict.as_ref()))
        }
        "strengthParticipationOptions" => {
            if !(1..=3).contains(&args.len()) {
                return Err(arguments.error(args.len(), "expected a card, excluded conflict IDs, and optional conflict ID"));
            }
            let card = arguments.card(0)?;
            let excluded = if args.get(1).is_some() {
                arguments.parsed::<Vec<String>>(1)?
            } else {
                Vec::new()
            };
            let only = match args.get(2) {
                None | Some(Value::Null) => None,
                Some(Value::String(id)) if !id.is_empty() => Some(id.as_str()),
                Some(Value::String(_)) => None,
                Some(_) => return Err(arguments.error(2, "expected an optional conflict ID")),
            };
            json(engine.strength_participation_options(card, &excluded, only)?)
        }
        "zathrasNextCardCost" if (1..=2).contains(&args.len()) => {
            let definition: Option<CardDefinition> = arguments.optional_parsed(1)?;
            json(JsNumber(
                engine.zathras_next_card_cost(arguments.text(0)?, definition.as_ref()),
            ))
        }
        "aidEntryFee" if (2..=3).contains(&args.len()) => {
            let definition: CardDefinition = arguments.parsed(1)?;
            let target = arguments.optional_text(2)?;
            json(JsNumber(engine.aid_entry_fee(arguments.text(0)?, &definition, target)?))
        }
        "deathKoshMarks" if args.len() == 1 => {
            json(engine.death_kosh_marks(arguments.text(0)?)?)
        }
        "peaceTensionCost" if args.len() == 1 => {
            json(JsNumber(engine.peace_tension_cost(arguments.text(0)?)?))
        }
        "bodyguardHalfPsi" if args.len() == 3 => {
            let conflict: ConflictState = arguments.parsed(1)?;
            json(engine.bodyguard_half_psi(
                arguments.card(0)?,
                &conflict,
                arguments.text(2)? == "oppose",
            )?)
        }
        "sheridanHistorySatisfied" if args.is_empty() => {
            json(engine.sheridan_history_satisfied()?)
        }
        "foreignEnhancementTarget" if args.len() == 2 => {
            json(engine.foreign_enhancement_target(arguments.text(0)?, arguments.card(1)?)?)
        }
        "vipConflictLegal" if args.len() == 1 => {
            let conflict: ConflictState = arguments.parsed(0)?;
            json(engine.vip_conflict_legal(&conflict)?)
        }
        "friendlessAgendaTarget" if args.len() == 1 => {
            json(engine.friendless_agenda_target(arguments.card(0)?)?)
        }
        "shadowMarksInPlay" if args.is_empty() => {
            json(JsNumber(engine.shadow_marks_in_play()?))
        }
        "transformerSearchUsed" if args.len() == 1 => {
            json(engine.transformer_search_used(arguments.card(0)?))
        }
        "effectUntargetable" if args.len() == 1 => {
            json(engine.effect_untargetable(arguments.card(0)?)?)
        }
        "findFocusLegal" if args.len() == 1 => {
            json(engine.find_focus_legal(arguments.text(0)?)?)
        }
        "nightwatchMajority" if args.len() == 1 => {
            json(engine.nightwatch_majority(arguments.text(0)?)?)
        }
        "multilateralCandidates" if args.len() == 1 => {
            json(engine.multilateral_candidates(arguments.text(0)?)?)
        }
        "actionChanceOrdinal" if args.len() == 1 => {
            json(engine.action_chance_ordinal(arguments.text(0)?))
        }
        "conditionActionLegal" if (3..=5).contains(&args.len()) => {
            let target = match args.get(3) {
                Some(value) if !value.is_null() && value.get("$undefined").is_none() => {
                    Some(arguments.card(3)?)
                }
                _ => None,
            };
            json(engine.condition_action_legal(
                arguments.text(0)?,
                arguments.card(1)?,
                arguments.text(2)?,
                target,
                arguments.optional_text(4)?,
            )?)
        }
        "playedMarkThisTurn" if (1..=2).contains(&args.len()) => {
            let mark: crate::model::MarkName = arguments.parsed(0)?;
            json(engine.played_mark_this_turn(mark, arguments.optional_text(1)?)?)
        }
        "babylon4Victories" if args.len() == 1 => {
            json(engine.babylon4_victories(arguments.text(0)?)?)
        }
        "characterSponsorAllowance" if args.len() == 2 => {
            let definition: CardDefinition = arguments.parsed(1)?;
            json(JsNumber(engine.character_sponsor_allowance(&*arguments.seat_value(0)?, &definition)))
        }
        "stateTreatmentTargetLegal" if args.len() == 3 => {
            let kind: crate::model::EventBehaviorStateTreatment = arguments.parsed(1)?;
            json(engine.state_treatment_target_legal(arguments.text(0)?, kind, arguments.card(2)?)?)
        }
        "openAggressionAllowed" if args.len() == 1 => {
            json(engine.open_aggression_allowed(arguments.text(0)?)?)
        }
        "ongoingTauntsRecord" if (1..=2).contains(&args.len()) => {
            let target = match args.get(1) {
                Some(value) if !value.is_null() && value.get("$undefined").is_none() => {
                    Some(arguments.card(1)?)
                }
                _ => None,
            };
            match engine.ongoing_taunts_record(arguments.text(0)?, target) {
                Some(record) => json(record),
                None => json(serde_json::json!({"$undefined": true})),
            }
        }
        "collarGunTarget" if args.len() == 3 => {
            let conflict: ConflictState = arguments.parsed(2)?;
            json(engine.collar_gun_target(arguments.text(0)?, arguments.card(1)?, &conflict)?)
        }
        "promptActionStartPayments" if args.is_empty() => mutate(engine, Engine::prompt_action_start_payments),
        "rememberCharacterControllers" if args.is_empty() => mutate(engine, Engine::remember_character_controllers),
        "beginReadyHealing" if args.is_empty() => mutate(engine, Engine::begin_ready_healing),
        "recordAgendaConflictOutcomes" if args.len() == 1 => {
            let id = args.first().and_then(|conflict| conflict.get("id").unwrap_or(conflict).as_str())
                .ok_or_else(|| arguments.error(0, "expected a conflict"))?;
            mutate(engine, |copy| copy.record_agenda_conflict_outcomes(id))
        }
        "settleCouncilConflictPenalties" if args.len() == 1 => {
            let id = args.first().and_then(|conflict| conflict.get("id").unwrap_or(conflict).as_str())
                .ok_or_else(|| arguments.error(0, "expected a conflict"))?;
            mutate(engine, |copy| copy.settle_council_conflict_penalties(id))
        }
        "matchesDeckSearch" if args.len() == 2 => json(engine.matches_deck_search(arguments.card(0)?, arguments.text(1)?)?),
        "declarationSourceAvailable" if args.len() == 2 => json(engine.declaration_source_available(arguments.text(0)?, arguments.text(1)?)?),
        "assemblyReturnLegal" if args.len() == 2 => json(engine.assembly_return_legal(arguments.text(0)?, arguments.card(1)?)?),
        "factionEnhancementTargets" if args.len() == 1 => json(engine.faction_enhancement_targets(arguments.card(0)?)?),
        "sameRoleProtection" if args.len() == 1 => json(engine.same_role_protection(arguments.card(0)?)?),
        "applyFleetSevereToLeaders" if (2..=3).contains(&args.len()) => {
            let fleet = &arguments.card(0)?.id;
            let amount: JsNumber = arguments.parsed(1)?;
            match arguments.optional_text(2)? {
                Some(source) => mutate(engine, |copy| {
                    copy.apply_fleet_severe_to_leaders(source, fleet, amount.0)
                }),
                None => mutate(engine, |_| Ok(())),
            }
        }
        "nextCardSaving" if args.len() == 1 => {
            json(JsNumber(engine.next_card_saving(arguments.text(0)?)))
        }
        "zathrasPlayCount" if args.len() == 1 => {
            json(engine.zathras_play_count(arguments.text(0)?))
        }
        "promptConquestResponse" => mutate(engine, Engine::prompt_conquest_response),
        "markRotated" => {
            let id = &arguments.card(0)?.id;
            mutate(engine, |copy| copy.mark_rotated(id))
        }
        "abilityUseAllowed" | "abilityUseAllowedUncached" => {
            let card = arguments.card_value(0)?;
            let source: AbilityName = arguments.parsed(1)?;
            let effective = arguments.optional_parsed(4)?.unwrap_or(source);
            json(if arguments.text(2)? == "attack" {
                engine.attack_ability_use_allowed(&card, source, effective)?
            } else {
                let conflict = arguments.conflict_value(3)?;
                engine.ability_use_allowed(&card, source, arguments.parsed(2)?, &conflict, effective)?
            })
        }
        "abilityUseSources" => {
            let card = arguments.card_value(0)?;
            let effective: AbilityName = arguments.parsed(1)?;
            if arguments.optional_text(2)?.is_some_and(|role| role != "attack") {
                let conflict = arguments.conflict_value(3)?;
                return json(engine.participation_use_sources(&card, &conflict, arguments.parsed(2)?, effective)?);
            }
            json(match arguments.optional_text(4)? {
                Some(_) => engine.attack_use_sources(&card, effective, arguments.card(4)?)?,
                None => engine.unopposed_attack_sources(&card, effective)?,
            })
        }
        "applySponsoredAbilityRules" => {
            let (card, definition) = arguments.card_definition(0)?;
            mutate(engine, |copy| {
                if !matches!(definition.primary_type, CardType::Character | CardType::Fleet) {
                    return Ok(());
                }
                copy.apply_sponsored_ability_rules(&card.id, definition)
            })
        }
        "declaredPlayTargets" => json(engine.declared_play_targets(&arguments.parsed::<Vec<String>>(1)?)),
        "characterActionCost" => {
            let seat = arguments.seat_value(0)?.seat_id.clone();
            let card = arguments.card(1)?;
            let sponsor = arguments.optional_text(3)?;
            // The translated prices read the acolyte uses from the state.
            if arguments.parsed::<Vec<Value>>(4)?.len() != engine.state.acolyte_uses.as_ref().map_or(0, Vec::len) {
                return Err(arguments.error(4, "not accepted here: acolyte uses outside the state"));
            }
            if arguments.text(2)? == "promote" {
                json(JsNumber(engine.promotion_action_cost(&seat, card, sponsor)?))
            } else {
                match engine.sponsor_action_cost(&seat, card, sponsor)? {
                    super::sponsor_costs::Price::Cost(cost) => json(JsNumber(cost)),
                    super::sponsor_costs::Price::Illegal => json("illegal"),
                }
            }
        }
        "currencyAftermathPreview" => {
            let conflict = arguments.conflict_value(2)?;
            optional(engine.currency_aftermath_preview(arguments.text(0)?, arguments.card(1)?, &conflict)?)
        }
        "elderDevelopmentPreviews" => {
            let conflict = arguments.conflict_value(2)?;
            optional(engine.elder_development_previews(
                arguments.text(0)?, arguments.card(1)?, &conflict, arguments.optional_text(3)?,
            )?)
        }
        "aftermathDevelopmentPreviews" => {
            let conflict = arguments.conflict_value(2)?;
            optional(engine.aftermath_development_previews(
                arguments.text(0)?, arguments.card(1)?, &conflict, arguments.optional_text(3)?,
            )?)
        }
        "conflictIsContested" => {
            let conflict = arguments.conflict_value(0)?;
            let opposing = match arguments.optional_parsed(1)? {
                Some(opposing) => opposing,
                None => engine.conflict_opposing_participants(&conflict)?,
            };
            json(engine.conflict_is_contested(&conflict, opposing)?)
        }
        "monitoredDealProjection" => json(engine.monitored_deal_projection(arguments.optional_text(0)?)?),
        "exportPublicReconstruction" => json(engine.capture_public_state(arguments.text(0)?)?),
        "observeWithPlanningState" => {
            let recipient = arguments.text(0)?;
            let observation = engine.project(recipient)?;
            let planning = engine.capture_public_state_from(recipient, &observation)?;
            json(serde_json::json!({"observation": observation, "planningState": planning}))
        }
        "opportunityPower" => {
            json(engine.opportunity_power()?.into_iter().map(|row| serde_json::json!({
                "seatId": row.seat_id, "power": JsNumber(row.power), "blocked": row.blocked, "rating": row.rating,
            })).collect::<Vec<_>>())
        }
        "unrestOpposition" => json(JsNumber(engine.unrest_opposition(arguments.conflict_value(0)?.as_ref())?)),
        "seasonsOpposition" => json(JsNumber(engine.seasons_opposition(arguments.conflict_value(0)?.as_ref())?)),
        "currentResolving" => optional(engine.current_resolving()?),
        "lateConflictMachineActions" => json(engine.late_conflict_machine_actions(arguments.text(0)?)?),
        "lateConflictLockedPresident" => json(engine.late_conflict_locked_president(arguments.card(0)?)?),
        "offerCardPlayNegation" => {
            let (actor, card) = (arguments.text(0)?, arguments.card(1)?);
            let given: Vec<Value> = arguments.parsed(4)?;
            let targets: Vec<String> = arguments.parsed(5)?;
            let influence = arguments.parsed::<JsNumber>(6)?.0;
            let rotations: Vec<String> = arguments.optional_parsed(7)?.unwrap_or_default();
            let marks = arguments.optional_parsed::<JsNumber>(8)?.map_or(0.0, |marks| marks.0);
            if arguments.text(2)? == "aftermath" {
                return mutate(engine, |copy| {
                    copy.offer_aftermath_negation(actor, &card.id, given, &targets, influence, &rotations)
                });
            }
            let behavior = engine.behavior(card)?;
            let event = behavior.as_ref().and_then(|behavior| behavior.event.as_deref())
                .ok_or_else(|| arguments.error(1, "expected an event card"))?;
            if targets.len() > 1 {
                return Err(arguments.error(5, "not accepted here: several event targets"));
            }
            let choices = super::play_command::PlayChoices::default();
            mutate(engine, |copy| {
                let offered = copy.offer_card_play_negation(super::play_negation::Declaration {
                    actor, card_id: &card.id, target_id: targets.first().map(String::as_str), choices: &choices,
                    influence, rotations, marks,
                }, event)?;
                // The window keeps the arguments the caller gave.
                if offered && let Some(window) = copy.state.card_play_window.as_mut() {
                    window.args = given;
                }
                Ok(offered)
            })
        }
        "playNegationOffers" => {
            let frame = arguments.parsed(0)?;
            json(engine.clone().play_negation_offers(&frame, arguments.text(1)?)?)
        }
        "controlMeasure" => {
            let actor = arguments.text(0)?;
            let (attacks, fleets) = (arguments.parsed(1)?, arguments.optional_parsed(2)?.unwrap_or(false));
            let recruitments = arguments.optional_parsed(3)?.unwrap_or(true);
            if arguments.optional_parsed::<Value>(4)?.is_some() {
                return Err(arguments.error(4, "not accepted here: excluded margins"));
            }
            mutate(engine, |copy| {
                let recruits = if recruitments { copy.control_recruits(actor)? } else { Vec::new() };
                let mut measured = copy.control_measure_with(actor, attacks, fleets)?;
                if let Some(fields) = measured.as_object_mut() {
                    fields.insert("recruits".to_owned(), Value::Array(recruits));
                }
                Ok(measured)
            })
        }
        "weaknessResistance" => {
            let opponent = arguments.optional_text(1)?.map(|_| arguments.card(1)).transpose()?;
            json(JsNumber(engine.weakness_resistance(arguments.card(0)?, opponent)?))
        }
        "addRelation" => {
            let kind = arguments.text(0)?;
            let parties: [String; 2] = arguments.parsed(1)?;
            mutate(engine, |copy| copy.add_relation(kind, [&parties[0], &parties[1]], None))
        }
        "nextConflictPreview" => optional(engine.next_conflict_preview(arguments.text(0)?, arguments.card(1)?)?),
        "walkaboutRestriction" => {
            json(engine.walkabout_restriction(arguments.card(0)?, arguments.optional_parsed(1)?.unwrap_or(false))?)
        }
        "damageProtectionOptions" => {
            let mut options = Vec::new();
            for option in engine.damage_protection_options(&arguments.parsed(0)?)? {
                let mut row = serde_json::json!({
                    "id": option.id,
                    "source": engine.instance(&option.source_id)?,
                    "recipient": engine.instance(&option.recipient_id)?,
                    "rotate": engine.instance(&option.rotate_id)?,
                });
                for (key, set) in [("mandatory", option.mandatory), ("noRotation", option.no_rotation)] {
                    if set && let Some(fields) = row.as_object_mut() {
                        fields.insert(key.to_owned(), Value::Bool(true));
                    }
                }
                options.push(row);
            }
            json(options)
        }
        "warEnemySeats" => json(engine.war_enemy_seats(arguments.text(0)?)),
        "reactionResolutionEnd" => mutate(engine, Engine::reaction_resolution_end),
        "conflictMayAwardDestiny" => {
            let conflict = arguments.conflict_value(0)?;
            json(engine.conflict_may_award_destiny(&conflict.id))
        }
        "applyScheduledConflictMarks" => {
            let id = conflict_id(&arguments, 0)?;
            mutate(engine, |copy| copy.apply_scheduled_conflict_marks(id))
        }
        "agendaConflictBlocked" => json(engine.agenda_conflict_blocked(&arguments.card(0)?.id)?),
        "apply" => {
            let actor = arguments.text(0)?;
            let command: crate::model::MatchCommand = arguments.parsed(1)?;
            mutate(engine, |copy| copy.apply(actor, &command))
        }
        "alienPromotionBlocked" => json(engine.alien_promotion_blocked(arguments.card(0)?)?),
        "collectReadyPayments" => {
            let timing = arguments.parsed(0)?;
            mutate(engine, |copy| copy.collect_ready_payments(timing))
        }
        "killingUsCandidates" => cards(engine, &engine.killing_us_candidates(arguments.text(0)?)?),
        "cosmicDatabaseResistance" => json(JsNumber(engine.cosmic_database_resistance()?)),
        "rabbleAttackBonus" => {
            let (attacker, target) = (arguments.card(0)?, arguments.card(1)?);
            json(JsNumber(engine.table_attack_bonus(attacker, target)? - engine.agenda_fleet_attack_bonus(attacker, target)?))
        }
        "combatSearchFirstOneOptions" => {
            let options = engine.combat_search_first_one_options(arguments.text(0)?, &arguments.card(1)?.id)?;
            json(options.into_iter().map(|(id, generation, kind, label)| {
                serde_json::json!({"id": id, "generation": generation, "kind": kind, "label": label})
            }).collect::<Vec<_>>())
        }
        "mistakenOptions" => {
            let host = match arguments.optional_text(1)? {
                Some(host) => Some(host),
                None => arguments.card(0)?.attached_to.as_deref(),
            };
            let targets = match host.and_then(|id| engine.state.instances.get(id)) {
                Some(host) => engine.mistaken_identity_targets(host)?,
                None => Vec::new(),
            };
            json(targets.into_iter().map(|(conflict, target, _, name)| serde_json::json!({
                "id": format!("{conflict}|{target}"), "label": format!("Redirect the conflict to {name}"),
            })).collect::<Vec<_>>())
        }
        "responseVictoryPenalty" => {
            let (actor, isa) = (arguments.text(0)?, &engine.state.isa);
            let outside = isa.exists && !isa.members.iter().any(|seat| seat == actor);
            json(if outside { 2 * isa.members.len() } else { 0 })
        }
        "canDeclarePrintedConflict" => json(engine.can_declare_printed_conflict(arguments.text(0)?, arguments.card(1)?)?),
        "canDeclareAgainstFirstOnes" => json(engine.can_declare_against_first_ones(arguments.text(0)?, arguments.card(1)?)?),
        "directedJoinLegal" => {
            let conflict = arguments.conflict_value(2)?;
            json(engine.directed_join_legal(
                arguments.text(0)?, arguments.card(1)?, &conflict, arguments.parsed(3)?, arguments.parsed(4)?, arguments.parsed(5)?,
            )?)
        }
        "legalIsaEnhancementHosts" => json(engine.legal_isa_enhancement_hosts(arguments.card(0)?)?),
        "planningAssetChanges" => json(engine.planning_asset_changes(&arguments.parsed::<Vec<Value>>(0)?)?),
        "planningCardViews" => {
            let mut chosen = Vec::new();
            for entry in arguments.parsed::<Vec<Value>>(0)? {
                chosen.push(engine.instance(entry.get("id").unwrap_or(&entry).as_str().unwrap_or_default())?);
            }
            json(engine.planning_card_views(&chosen)?)
        }
        "neutralizationThreshold" => json(JsNumber(engine.neutralization_threshold(arguments.card(0)?)?)),
        "exportReplay" => {
            let (audience, state) = (arguments.text(0)?, &engine.state);
            let mut events = Vec::new();
            for event in &state.events {
                let event = serde_json::to_value(event).map_err(ProbeError::Result)?;
                if audience == "audit" || event.pointer("/data/visibility").and_then(Value::as_str) != Some("chooser") {
                    events.push(event);
                }
            }
            json(serde_json::json!({
                "audience": audience, "manifestHash": state.manifest.manifest_hash,
                "schemaVersion": state.manifest.schema_version, "events": events,
                "finalVersion": state.version, "winners": state.winners,
            }))
        }
        "directConflictReceipts" => {
            let ids = engine.direct_conflict_receipts(arguments.conflict_value(0)?.as_ref())?;
            json(engine.state.operations.iter().filter(|op| ids.contains(&op.id)).collect::<Vec<_>>())
        }
        "participationTacticPreviews" => optional(engine.participation_tactic_previews(
            arguments.text(0)?, arguments.card(1)?, arguments.optional_text(2)?,
            arguments.optional_text(3)?, arguments.optional_text(4)?,
        )?),
        "installLab" => {
            let request = arguments.parsed(0)?;
            mutate(engine, |copy| copy.install_lab(&request))
        }
        "reprogramHosts" => cards(engine, &engine.reprogram_hosts(arguments.text(0)?, arguments.card(1)?)?),
        "corporateProtection" => {
            json(engine.corporate_protection(arguments.text(0)?, arguments.optional_parsed(1)?.unwrap_or(false))?)
        }
        "conflictIsBabylon4" => json(engine.conflict_is_babylon4(arguments.conflict_value(0)?.as_ref())?),
        "positiveAbilityEvent" => json(engine.positive_ability_event(&arguments.parsed(0)?)?),
        "ongoingParticipationFee" => {
            json(JsNumber(engine.ongoing_participation_fee(arguments.card(0)?, arguments.conflict_value(1)?.as_ref())?))
        }
        "elderRestrictedConflict" => json(engine.elder_restricted_conflict(arguments.conflict_value(0)?.as_ref())?),
        "sortieConflicts" => {
            let ids = engine.sortie_conflicts(arguments.card(0)?)?;
            json(engine.state.conflicts.iter().filter(|conflict| ids.contains(&conflict.id)).collect::<Vec<_>>())
        }
        "groupReadyCandidates" => cards(engine, &engine.group_ready_candidates(arguments.text(0)?, arguments.text(1)?)?),
        "playShadowInfluence" => {
            let (actor, card) = (arguments.text(0)?, arguments.card(1)?);
            json(JsNumber(if arguments.optional_parsed(2)?.unwrap_or(false) {
                engine.preview_shadow_influence(actor, card)?
            } else {
                engine.play_shadow_influence(actor, card)?
            }))
        }
        "dangerousGameBonus" => {
            json(JsNumber(engine.dangerous_game_bonus(arguments.card(0)?, arguments.conflict_value(1)?.as_ref())?))
        }
        "ledFleetAttackDamageResist" => json(JsNumber(engine.led_fleet_attack_damage_resist(arguments.card(0)?, None)?)),
        "entryEconomyTargets" => {
            let (actor, source) = (arguments.text(0)?, arguments.card(1)?);
            json(match arguments.text(2)? {
                "soul" => engine.soul_targets(actor)?,
                kind => engine.business_targets(actor, source, kind == "visitor")?,
            })
        }
        "fleetRecoveryGenerals" => cards(engine, &engine.fleet_recovery_generals(arguments.text(0)?, arguments.card(1)?)?),
        "fleetAttackRetaliationSources" => {
            let (attacker, target) = (arguments.card(0)?, arguments.card(1)?);
            let fleets = engine.def(attacker)?.primary_type == CardType::Fleet
                && engine.def(target)?.primary_type == CardType::Fleet;
            let sources = if fleets { engine.fleet_attack_retaliation(&target.controller_seat)? } else { Vec::new() };
            cards(engine, &sources.into_iter().map(|(id, _)| id).collect::<Vec<_>>())
        }
        "leadersWorldHivePairs" => {
            let mut pairs = Vec::new();
            for (source, host) in engine.leaders_world_hive_pairs()? {
                pairs.push(serde_json::json!({"source": engine.instance(&source)?, "host": engine.instance(&host)?}));
            }
            json(pairs)
        }
        "masterPermission" => json(engine.master_permission(arguments.card(0)?, arguments.conflict_value(1)?.as_ref())?),
        "participantTacticPlans" => json(engine.participant_tactic_plans(arguments.text(0)?, arguments.parsed(2)?)?),
        "reactionParticipationPlans" => {
            json(engine.reaction_join_plans(arguments.card(0)?, arguments.conflict_value(1)?.as_ref())?)
        }
        "markedFleetSupport" => json(engine.marked_fleet_support(arguments.card(0)?, arguments.conflict_value(1)?.as_ref())?),
        "retributionTargets" => json(engine.retribution_targets(arguments.text(0)?, arguments.parsed(2)?)?),
        "dragonCount" => json(engine.dragon_count(arguments.text(0)?)?),
        "participantHalfDamageApplies" => json(engine.participant_half_damage_applies(arguments.card(0)?)?),
        "eventRetrievalPreviews" => {
            optional(engine.event_retrieval_previews(arguments.text(0)?, arguments.card(1)?, arguments.optional_text(2)?)?)
        }
        "shadowStrikePreviews" => {
            optional(engine.shadow_strike_previews(arguments.text(0)?, arguments.card(1)?, arguments.optional_text(2)?)?)
        }
        "highestParticipationPreviews" => {
            optional(engine.highest_participation_previews(arguments.text(0)?, arguments.card(1)?, arguments.optional_text(2)?)?)
        }
        "calculatePersonalProtectionPreviews" => optional(engine.personal_protection_previews(
            arguments.text(0)?, arguments.card(1)?, arguments.optional_text(2)?, arguments.optional_parsed(3)?.unwrap_or(false),
        )?),
        "eyeDevelopmentPreviews" => optional(engine.eye_development_previews(
            arguments.text(0)?, arguments.card(1)?, arguments.optional_text(2)?, arguments.optional_parsed(3)?.unwrap_or(false),
        )?),
        "fixedSupportPreviews" => optional(engine.fixed_support_previews(
            arguments.text(0)?, arguments.card(1)?, arguments.optional_text(2)?, arguments.optional_text(3)?,
        )?),
        "markDevelopmentPreviewsUncached" => {
            optional(engine.mark_development_previews(arguments.text(0)?, arguments.card(1)?)?)
        }
        "complexReplacementPreview" => {
            let free = arguments.parsed(3)?;
            json(engine.complex_replacement_preview(
                arguments.text(0)?, arguments.card(1)?, arguments.card(2)?, free, arguments.optional_parsed(4)?.unwrap_or(free),
            )?)
        }
        "agendaVictoryHomeLegal" => {
            let target = arguments.optional_text(2)?.map(|_| arguments.card(2)).transpose()?;
            json(engine.agenda_victory_home_legal(arguments.text(0)?, arguments.card(1)?, target)?)
        }
        "agendaVictoryPeopleTargets" => json(engine.agenda_victory_people_targets(arguments.text(0)?)?),
        "factionServiceTargets" => {
            let targets = engine.faction_service_targets(arguments.text(0)?, arguments.card(1)?, arguments.text(2)?)?;
            json(targets.into_iter().map(|(id, label, generation)| match generation {
                Some(generation) => serde_json::json!({"id": id, "label": label, "generation": generation}),
                None => serde_json::json!({"id": id, "label": label}),
            }).collect::<Vec<_>>())
        }
        "armsRaceOptions" => {
            let options = engine.arms_race_options(arguments.text(0)?, arguments.card(1)?)?;
            json(options.into_iter().map(|option| serde_json::json!({
                "id": option.id, "race": option.race, "political": option.political, "fleetId": option.fleet_id,
                "generation": option.generation, "cost": JsNumber(option.cost),
            })).collect::<Vec<_>>())
        }
        "unitedFleetAttackBonus" => json(JsNumber(engine.united_fleet_attack_bonus(arguments.card(0)?, arguments.card(1)?)?)),
        "addSevereDamage" => {
            let id = &arguments.card(0)?.id;
            let amount = arguments.parsed::<JsNumber>(1)?.0;
            let source = arguments.optional_text(2)?.unwrap_or_default();
            mutate(engine, |copy| {
                if !copy.effect_application_allows(id)? {
                    return Ok(());
                }
                if let Some(card) = copy.state.instances.get(source)
                    && !copy.effect_source_applies(card, copy.instance(id)?, None, &[])?
                {
                    return Ok(());
                }
                copy.add_scoped_severe_damage(source, id, amount)
            })
        }
        "activationActorAllowed" => {
            json(engine.activation_actor_allowed(arguments.text(0)?, arguments.card(1)?, &arguments.parsed(2)?)?)
        }
        "beginDeckOrderInspection" => {
            let (actor, source, deck) = (arguments.text(0)?, arguments.text(1)?, arguments.text(2)?);
            let amount = arguments.parsed(3)?;
            mutate(engine, |copy| copy.begin_deck_order_inspection(actor, source, deck, amount))
        }
        "reconcileDiplomaticRatings" => mutate(engine, Engine::reconcile_diplomatic_ratings),
        "supportAffinityResistance" => {
            json(JsNumber(engine.support_affinity_resistance(arguments.card(0)?, None)?))
        }
        "responseFirstOne" => json(engine.response_first_one(arguments.text(0)?)?),
        "beginKnowledgeDiscard" => {
            let conflict = conflict_id(&arguments, 0)?;
            let count: i64 = arguments.parsed(1)?;
            mutate(engine, |copy| copy.begin_knowledge_discard(conflict, count))
        }
        "hiddenPressureOptions" => {
            json(labelled(engine.hidden_pressure_options(arguments.text(0)?, arguments.card(1)?)?))
        }
        "retaliationTargets" => {
            let ids: Vec<String> =
                engine.retaliation_targets(&arguments.parsed(0)?)?.iter().map(|card| card.id.clone()).collect();
            cards(engine, &ids)
        }
        "continuitySearchCandidates" => cards(
            engine,
            &engine.continuity_search_candidates(arguments.text(0)?, &arguments.card(1)?.id, arguments.text(2)?)?,
        ),
        "copyEntryNetCanSustain" => json(engine.copy_entry_net_can_sustain(arguments.card(0)?)?),
        "zathrasEntryDonors" => {
            cards(engine, &engine.zathras_entry_donors(arguments.text(0)?, arguments.card(1)?)?)
        }
        "continuityLegacyCharacters" => cards(engine, &engine.continuity_legacy_characters(arguments.text(0)?)?),
        // With `sourceActive` = the source's text is not blanked.
        "contextual-marks.contextualMarkTotal" => {
            json(JsNumber(engine.reader().contextual_mark_total(arguments.card(0)?, arguments.parsed(1)?)?))
        }
        // With `sourceActive` = always, which a blanked source would answer differently here.
        "contextual-marks.purgeContextualMarks" => {
            let recipient = arguments.card(0)?;
            let (mark, amount) = (arguments.parsed(1)?, arguments.parsed(2)?);
            for grant in recipient.contextual_mark_grants.iter().flatten() {
                if let Some(source) = grant.source.as_ref().and_then(|entry| engine.state.instances.get(&entry.id))
                    && engine.reader().card_text_blanked(source)?
                {
                    return Err(arguments.error(0, "not accepted here: a blanked source"));
                }
            }
            mutate(engine, |copy| {
                let deltas = copy.purge_contextual_marks(&recipient.id, mark, amount)?;
                Ok(deltas.into_iter().map(|(id, amount)| serde_json::json!({"id": id, "amount": amount})).collect::<Vec<_>>())
            })
        }
        "copied-definition.composeCopiedDefinition" => {
            let (raw, donor) = (arguments.parsed(0)?, arguments.parsed(1)?);
            match arguments.text(2)? {
                "all" => json(super::copy_conflict::compose_full_copy(&raw, &donor)),
                "drone" => json(super::drone_entry::compose_drone_copy(&raw, &donor)),
                "text" | "event" => json(super::changeling_net::compose_text_copy(&raw, &donor)?),
                _ => Err(arguments.error(2, "expected a copy scope")),
            }
        }
        // The helpers of public-state-reconstruction.ts, reconstruction-contract.ts and deck-knowledge.ts,
        // over plain records.
        "public-state-reconstruction.reconstructPublicState" => {
            let packet: Value = arguments.parsed(0)?;
            let state = engine.rebuild_public_state(&packet, &arguments.parsed(1)?)?;
            json(serde_json::json!({
                "engine": {"state": state}, "boundary": "public-state-only",
                "unknown": packet.get("unknown"),
            }))
        }
        "public-state-reconstruction.reconstructPlanningState" => {
            json(engine.rebuild_public_state(&arguments.parsed(0)?, &arguments.parsed(1)?)?)
        }
        "public-state-reconstruction.replacementPlanningState" => {
            json(&engine.planning_world(arguments.text(0)?)?.state)
        }
        "captureReconstructionContract" => {
            let packet: Option<Value> = arguments.optional_parsed(1)?;
            json(super::reconstruction_contract::capture_reconstruction_contract(&arguments.parsed(0)?, packet.as_ref())?)
        }
        "assessReconstruction" => {
            json(super::reconstruction_contract::assess_reconstruction(&arguments.parsed(0)?, &arguments.parsed(1)?))
        }
        "remainingDeckKnowledge" => {
            let submitted: Option<Value> = arguments.optional_parsed(1)?;
            let positions: Option<Value> = arguments.optional_parsed(4)?;
            json(super::reconstruction_contract::deck_knowledge_of_records(
                arguments.text(0)?, submitted.as_ref(), &arguments.parsed::<Vec<Value>>(2)?, arguments.parsed(3)?,
                positions.as_ref(),
            )?)
        }
        "deckKnowledgeFor" => {
            optional(super::reconstruction_contract::deck_knowledge_for(&arguments.parsed(0)?, arguments.optional_text(1)?)?)
        }
        "firstEligibleProbabilities" => {
            optional(super::event_previews::first_eligible_probabilities(&arguments.parsed(0)?, &arguments.parsed(1)?))
        }
        "drawPairProbabilities" => {
            optional(super::reconstruction_contract::draw_pair_probabilities(&arguments.parsed(0)?))
        }
        "public-world-state.exportPublicWorld" => {
            let recruits: Option<Vec<String>> = arguments.optional_parsed(0)?;
            let state = serde_json::to_value(&engine.state)
                .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
            json(super::public_world::export_public_world(&state, &recruits.unwrap_or_default()))
        }
        // `sampleContinuation(position, definitions, seed)`: the sampled engine's state.
        "sampleContinuation" => {
            let position: Value = arguments.parsed(0)?;
            let packet = position.get("publicState").cloned().unwrap_or(Value::Null);
            json(serde_json::json!({
                "state": engine.fresh_packet_engine(&packet)?.sample_continuation(&position, arguments.parsed(1)?)?,
            }))
        }
        "continuationBoundaryProblem" => {
            let state = serde_json::to_value(&engine.state)
                .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
            let mut baseline = engine.fresh_packet_engine(&state)?.state;
            baseline.match_id.clone_from(&engine.state.match_id);
            optional(engine.continuation_boundary_problem(arguments.text(0)?, &baseline)?)
        }
        "discard-order.removeDiscardOrderEntry" => {
            let id = arguments.text(0)?;
            if engine.instance(id)?.zone != ZoneName::Discard {
                return Err(EngineError::Rejected("Choose a card in its discard pile.".to_owned()).into());
            }
            mutate(engine, |copy| copy.remove_discard_order_entry(id))
        }
        // `loseInfluence(entry, amount, floor)` with the entry's seat.
        "stats.loseInfluence" => {
            let (seat, amount, floor) = (arguments.text(0)?, arguments.parsed(1)?, arguments.parsed(2)?);
            mutate(engine, |copy| copy.lose_influence(seat, amount, floor))
        }
        "public-world-state.restorePublicWorld" => {
            let world: Value = arguments.parsed(0)?;
            mutate(engine, |copy| {
                let unreadable = |error: serde_json::Error| EngineError::Unrepresentable(error.to_string());
                let mut state = serde_json::to_value(&copy.state).map_err(unreadable)?;
                super::public_world::restore_public_world(&mut state, &world)?;
                *copy.state = serde_json::from_value(state).map_err(unreadable)?;
                Ok(())
            })
        }
        "card-effect-applicability.unstuckPlaceholder" => {
            json(super::blanking::unstuck_placeholder(Some(arguments.card(0)?)))
        }
        "discard-recovery.validateDiscardRecovery" => {
            let plan: Value = arguments.parsed(0)?;
            let part = |key: &str| plan.get(key).cloned().unwrap_or(Value::Null);
            let ProbeValue::Plain(current) =
                call(engine, "discard-recovery.prepareDiscardRecovery", &[part("ownerSeat"), part("query")])?
            else {
                return Err(EngineError::Invariant("preparing a discard recovery only reads").into());
            };
            if ["instanceId", "definitionId", "generation"].iter().any(|key| current.get(key) != plan.get(key)) {
                return Err(EngineError::Rejected("The selected discard recovery card changed.".to_owned()).into());
            }
            let id = current.get("instanceId").and_then(Value::as_str)
                .ok_or(EngineError::Invariant("a prepared recovery names its card"))?;
            json(engine.instance(id)?)
        }
        "conflict-order.conflictResolutionOrder" => {
            let order = engine.resolution_order_for(&arguments.parsed::<Vec<String>>(1)?)?;
            json(order.iter().filter_map(|id| engine.state.conflicts.iter().find(|entry| entry.id == *id)).collect::<Vec<_>>())
        }
        "zathras-family.isZathrasCharacter" => {
            json(super::event_costs::is_zathras_character(&arguments.parsed(0)?)?)
        }
        "zathras-family.isZathrasFamilyCard" => {
            json(super::event_costs::is_zathras_family_card(&arguments.parsed(0)?)?)
        }
        "zathras-family.isCurrentZathrasCharacter" => {
            // A card is converted only to an enhancement, contingency or aftermath.
            let definition = arguments.parsed(1)?;
            json(arguments.card(0)?.converted_card_type.is_none()
                && super::event_costs::is_zathras_character(&definition)?)
        }
        "stats.attachedCards" => json(engine.reader().attached_cards(arguments.text(0)?)),
        "stats.activeAgendaPolicies" => json(engine.reader().active_agenda_policies(arguments.text(0)?)?),
        "stats.activeRangers" => json(engine.reader().active_rangers()?),
        "stats.leadersForFleet" => json(super::stat_reads::leaders_for_fleet(&engine.state, arguments.text(0)?)),
        "stats.conditionalAttachedMarkTotal" => {
            json(JsNumber(engine.reader().conditional_attached_mark_total(arguments.card(0)?, arguments.parsed(1)?)?))
        }
        "stats.conflictSupporterCount" => json(engine.conflict_supporter_count(arguments.conflict(0)?)?),
        "stats.instancesOf" if args.len() == 1 => {
            let seat = arguments.text(0)?;
            json(engine.state.instances.values().filter(|card| card.owner_seat == seat).collect::<Vec<_>>())
        }
        "stats.availableOrdinary" => json(JsNumber(super::payments::available_ordinary(&arguments.parsed(0)?))),
        "copied-definition.effectiveCardDefinition" => {
            optional(engine.reader().effective_catalog_definition(arguments.card(0)?)?)
        }
        "action-lifetime.ignoresNormalDamage" => {
            let card = arguments.card(0)?;
            json(card.ignore_normal_damage_until_eot == Some(true)
                || engine.reader().action_grant_amount(card, crate::model::ActionGrantKind::IgnoreDamage, None)? > 0)
        }
        // With the cases' context: text active while the card is not suppressed, identity from the catalog.
        "faction-enhancement-targets.factionEnhancementSeats" => {
            let text_active = |card: &CardInstance| Ok(!card.suppressed);
            json(engine.reader().faction_enhancement_seats_with(
                arguments.card(0)?,
                Some(&text_active),
                super::blanking::Identity::Strict,
                None,
            )?)
        }
        "callForHelpOptions" => json(labelled(engine.call_for_help_options(arguments.text(0)?, arguments.text(1)?)?)),
        "antiPsiOptions" => json(labelled(engine.anti_psi_options(arguments.text(0)?)?)),
        "replacementTransferOptions" => json(labelled(engine.replacement_transfer_options(arguments.card(0)?)?)),
        "beginAbilityAction" => {
            let (actor, id, payer) = (arguments.text(0)?, arguments.text(1)?, arguments.text(2)?);
            mutate(engine, |copy| copy.begin_ability_action(actor, id, payer))
        }
        "planningRecruitments" => json(engine.planning_recruitment_quotes(
            arguments.text(0)?,
            &arguments.optional_parsed(1)?.unwrap_or_else(|| vec![CardType::Character, CardType::Fleet]),
            &arguments.optional_parsed::<Vec<String>>(2)?.unwrap_or_default(),
        )?),
        "targetSeat" => {
            let targets: Vec<String> = arguments.parsed(0)?;
            let targets: Vec<&str> = targets.iter().map(String::as_str).collect();
            json(engine.target_seat(&targets, arguments.text(1)?))
        }
        "responsePowerTargets" => json(engine.response_power_targets(arguments.text(0)?)?),
        "beginConferenceOutcome" => {
            let id = conflict_id(&arguments, 0)?;
            mutate(engine, |copy| copy.begin_conference_outcome(id))
        }
        "damageEventSources" => json(engine.damage_event_sources(arguments.text(0)?, &arguments.parsed(1)?)?),
        "timingEnhancements" => json(engine.timing_enhancements()?),
        "pumpAbilityPresence" => {
            let presence = engine.pump_ability_presence()?;
            json(serde_json::json!({
                "hasLocationDefense": presence.has_location_defense, "hasTargetedAbility": presence.has_targeted_ability,
                "hasNewAura": presence.has_new_aura, "hasReadyAura": presence.has_ready_aura,
            }))
        }
        "assemblyTargets" => json(engine.assembly_targets(arguments.text(0)?, arguments.text(1)?)?),
        "loyaltyCandidates" => {
            let mut pairs = Vec::new();
            for [copy, target] in engine.loyalty_candidates(arguments.text(0)?)? {
                pairs.push(serde_json::json!({"copy": engine.instance(&copy.0)?, "target": engine.instance(&target.0)?}));
            }
            json(pairs)
        }
        "lowerTensionSupportOptions" => {
            let options = engine.lower_tension_support_options(arguments.text(0)?, arguments.card(1)?)?;
            json(options.into_iter().map(|(id, index, side)| serde_json::json!({
                "id": id, "conflict": engine.state.conflicts.get(index), "sideSeat": side,
            })).collect::<Vec<_>>())
        }
        "foreignCharacterBarred" => json(engine.foreign_character_barred(arguments.text(0)?, arguments.card(1)?)?),
        "recordEnhancementConflictWin" => {
            let id = conflict_id(&arguments, 0)?;
            mutate(engine, |copy| copy.after_reward_guards(id))
        }
        "recordOngoingMasterWin" => {
            let id = conflict_id(&arguments, 0)?;
            mutate(engine, |copy| copy.record_ongoing_master_win(id))
        }
        "mostOpposition" => optional(engine.most_opposition(arguments.conflict_value(0)?.as_ref())?),
        "openResponses" => {
            if arguments.text(0)? != "characterSponsored" {
                return Err(arguments.error(0, "expected characterSponsored"));
            }
            mutate(engine, Engine::open_character_sponsored_responses)
        }
        "canUseGlobalDraw" => json(engine.global_draw_cost(arguments.text(0)?, arguments.card(1)?)?.is_some()),
        "liberatingAmount" => json(engine.liberating_amount(arguments.text(0)?)?),
        "turnInfluenceGains" => json(JsNumber(engine.turn_influence_gains(arguments.text(0)?))),
        "rebukeAttacks" => json(engine.rebuke_attacks(arguments.text(0)?, arguments.optional_text(1)?)?),
        "aftermathNameBanned" => json(engine.aftermath_name_banned(arguments.text(0)?, arguments.text(1)?)),
        "ongoingCounterActions" => json(engine.ongoing_counter_actions(arguments.text(0)?)?),
        "brinkPaymentLegal" => json(engine.brink_payment_legal(arguments.parsed(0)?)?),
        "activeParticipationEffects" => json(engine.active_participation_effects().collect::<Vec<_>>()),
        "resolveSpotlightReplayAftermaths" => {
            let actor = arguments.text(0)?;
            mutate(engine, |copy| copy.resolve_spotlight_replay_aftermaths(actor))
        }
        "resolveBecomePsiCorps" => {
            let actor = arguments.text(0)?;
            mutate(engine, |copy| copy.resolve_become_psi_corps(actor))
        }
        "continueReadySustain" => mutate(engine, Engine::continue_ready_sustain),
        "recordTensionChange" => {
            let (key, amount) = (arguments.text(0)?, arguments.parsed(1)?);
            mutate(engine, |copy| copy.record_tension_change(key, amount))
        }
        "tacticsThreeMembers" => json(engine.tactics_three_members(&arguments.parsed(0)?)),
        "supportSideLabel" => json(engine.support_side_label(
            arguments.conflict_value(0)?.as_ref(), arguments.text(1)?, arguments.text(2)?,
        )?),
        "createRacialTreaty" => {
            let (id, source, kind) = (conflict_id(&arguments, 0)?, &arguments.card(1)?.id, arguments.parsed(2)?);
            mutate(engine, |copy| copy.create_racial_treaty(id, source, kind))
        }
        "supportAffinitySources" => {
            let sources = engine.support_affinity_sources(arguments.card(0)?)?;
            cards(engine, &sources.into_iter().map(|(id, _)| id).collect::<Vec<_>>())
        }
        "queueChaos" => {
            let actor = arguments.text(0)?;
            mutate(engine, |copy| copy.queue_chaos(actor))
        }
        "refreshAbilitySnapshot" => {
            let id = &arguments.card(0)?.id;
            mutate(engine, |copy| copy.refresh_ability_snapshot(id))
        }
        "bestPublicParticipation" => json(JsNumber(engine.best_public_participation(
            arguments.card(0)?, arguments.conflict_value(1)?.as_ref(), arguments.parsed(2)?,
        )?)),
        "vipCharacter" => {
            let (card, definition) = arguments.card_definition(0)?;
            json(engine.vip_character(card, definition)?)
        }
        "chainOfCommandBlocksLeadUncached" => json(engine.chain_of_command_blocks_lead(arguments.card(0)?)?),
        "reverseReadyAction" => {
            let receipt = arguments.parsed(0)?;
            mutate(engine, |copy| copy.reverse_ready_action(&receipt))
        }
        "settleLiquidationGains" => mutate(engine, Engine::settle_liquidation_gains),
        "combatEventAttacks" => {
            json(engine.combat_event_attacks(arguments.text(0)?, arguments.parsed(1)?, arguments.optional_text(2)?)?)
        }
        "pushedWarLegal" => json(engine.pushed_war_legal(arguments.text(0)?, arguments.text(1)?)?),
        "sortieLegal" => json(engine.sortie_legal(arguments.text(0)?, &arguments.parsed(1)?)?),
        other => Err(ProbeError::UnknownMethod(other.to_owned())),
    }
}

impl Engine {
    // ts: Engine.elderRestrictedConflict
    pub(super) fn elder_restricted_conflict(&self, conflict: &ConflictState) -> Result<bool, EngineError> {
        let behavior = super::content::get_behavior(Some(&conflict.behavior_id))?;
        if let Some(rule) = behavior.as_ref().and_then(|behavior| behavior.conflict.as_deref())
            && (rule.require_drakh_faction == Some(true)
                || rule.require_faction_marks.as_ref().is_some_and(|need| {
                    matches!(need.mark, crate::model::MarkName::Shadow | crate::model::MarkName::Vorlon) && need.amount > 0
                }))
        {
            return Ok(true);
        }
        let Some(card) = conflict.card_instance_id.as_ref().and_then(|id| self.state.instances.get(id)) else {
            return Ok(false);
        };
        let definition = self.def(card)?;
        Ok(definition.printed_vorlon_requirement.is_some_and(|marks| marks > 0)
            || (definition.race_restricted && definition.printed_race.as_deref() == Some("Drakh")))
    }

    // ts: Engine.conflictMayAwardDestiny
    pub(super) fn conflict_may_award_destiny(&self, id: &str) -> bool {
        self.state.conflict_policies.iter().flatten().any(|policy| {
            policy.kind == crate::model::ConflictPolicyKind::StakesMarks
                && policy.conflict_id.as_deref() == Some(id)
                && policy.start_turn <= self.state.turn
                && policy.end_turn >= self.state.turn
        })
    }

    // ts: Engine.incomeVetoSources
    pub(crate) fn income_veto_sources(
        &self,
        conflict: &ConflictState,
    ) -> Result<Vec<&CardInstance>, EngineError> {
        if conflict.multi_side || conflict.income_veto == Some(true) {
            return Ok(Vec::new());
        }
        let (support, opposition) = self.conflict_strength(conflict)?;
        let margin = support - opposition;
        if margin <= 0.0 {
            return Ok(Vec::new());
        }
        let mut highest_support = 0.0_f64;
        for entry in self.resolution_participant_entries(conflict) {
            if entry.role == crate::model::CommitmentRole::Support {
                highest_support = highest_support.max(self.contribution(entry, conflict)?);
            }
        }
        if margin > highest_support || highest_support <= 0.0 {
            return Ok(Vec::new());
        }
        let turn_order = self.turn_order();
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            if !self.behavior(source)?.is_some_and(|behavior| {
                behavior.aftermath.as_deref().is_some_and(|aftermath| {
                    aftermath.conflict_income_veto == Some(true)
                })
            }) {
                continue;
            }
            let Some(host) = source
                .attached_to
                .as_deref()
                .and_then(|id| self.state.instances.get(id))
            else {
                continue;
            };
            if !self.in_play(host) {
                continue;
            }
            let declined_key = format!("{}:{}", source.id, source.entry_generation);
            if conflict
                .income_veto_declined
                .as_ref()
                .is_some_and(|declined| declined.contains(&declined_key))
            {
                continue;
            }
            sources.push(source);
        }
        if sources.iter().any(|source| crate::model::js::locale_compare(&source.id, &source.id).is_none()) {
            // Instance IDs are the engine's own `inst-<serial>`; only a hand-written state has others.
            return Err(EngineError::Invariant("incomeVetoSources: a non-ASCII instance ID"));
        }
        sources.sort_by(|left, right| {
            let left_order = turn_order
                .iter()
                .position(|seat| seat == &left.controller_seat);
            let right_order = turn_order
                .iter()
                .position(|seat| seat == &right.controller_seat);
            left_order
                .cmp(&right_order)
                .then_with(|| crate::model::js::locale_compare(&left.id, &right.id).unwrap_or(std::cmp::Ordering::Equal))
        });
        Ok(sources)
    }

    // ts: Engine.hasTensionOppositionDuty
    pub(crate) fn has_tension_opposition_duty(&self, actor: &str) -> Result<bool, EngineError> {
        if self.bogged_down(actor) {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            if source.controller_seat != actor || !self.in_play(source) || self.host_text_blanked(source)? {
                continue;
            }
            if !self.behavior(source)?.is_some_and(|behavior| {
                behavior.character.as_deref().is_some_and(|character| {
                    character.must_oppose_tension_raising_conflict == Some(true)
                })
            }) {
                continue;
            }
            for conflict in &self.state.conflicts {
                if !conflict.multi_side
                    && self.conflict_can_raise_tensions(conflict)?
                    && self.can_participate(
                        source,
                        conflict,
                        crate::model::SupportOrOppose::Oppose,
                        actor,
                    )?
                {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    fn conflict_can_raise_tensions(
        &self,
        conflict: &ConflictState,
    ) -> Result<bool, EngineError> {
        if conflict.declaration_blanked_at_reveal == Some(true) {
            return Ok(false);
        }
        if conflict.war {
            return Ok(true);
        }
        let behavior = super::content::get_behavior(Some(&conflict.behavior_id))?;
        let Some(rule) = behavior.as_ref().and_then(|behavior| behavior.conflict.as_deref()) else {
            return Ok(false);
        };
        if matches!(
            rule.late_conflict_kind,
            Some(crate::model::ConflictBehaviorLateConflictKind::Mercy
                | crate::model::ConflictBehaviorLateConflictKind::Raid)
        ) || rule.racial_fleet_skirmish == Some(true)
            || rule.verdict == Some(crate::model::ConflictBehaviorVerdict::SaberRattling)
            || rule.offer_target_tension == Some(true)
            || rule.on_initiate_mutual_tension_war == Some(true)
        {
            return Ok(true);
        }
        let mut ops = Vec::new();
        if let Some(on_win) = &rule.on_win { ops.extend(on_win); }
        if let Some(on_lose) = &rule.on_lose { ops.extend(on_lose); }
        if let Some(margin) = &rule.win_margin_ops { ops.extend(&margin.ops); }
        for effect in ops {
            let value = serde_json::to_value(effect)
                .map_err(|error| EngineError::InvalidContent(error.to_string()))?;
            let operation = value.get("op").and_then(Value::as_str).unwrap_or_default();
            let amount = value.get("amount").and_then(Value::as_f64).unwrap_or(0.0);
            if operation == "raiseIncomingTensions"
                || (matches!(
                    operation,
                    "adjustTension"
                        | "adjustTensionFromTargetRace"
                        | "adjustTensionBetweenFactions"
                        | "adjustMutualTensionWithRace"
                        | "adjustAllTensions"
                ) && amount > 0.0)
            {
                return Ok(true);
            }
            if operation == "councilVote"
                && let Some(spec) = value.get("spec")
                && ["pass", "fail", "always"].into_iter().any(|key| {
                    spec.get(key)
                        .and_then(Value::as_array)
                        .is_some_and(|outcomes| outcomes.iter().any(|outcome| {
                            outcome.get("kind").and_then(Value::as_str) == Some("tensions")
                                && outcome.get("amount").and_then(Value::as_f64).is_some_and(|amount| amount > 0.0)
                        }))
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }
    /// The `checkVictory` probe's boards: "win" raises the first faction high enough to win,
    /// "win-clear" also empties every other rating, so that a victory is certain.
    fn probe_victory_setup(&mut self, mode: &str) {
        if mode != "win" && mode != "win-clear" {
            return;
        }
        for (index, seat) in self.state.factions.iter_mut().enumerate() {
            if index == 0 {
                seat.influence_rating = 40;
                if mode == "win-clear" {
                    seat.standard_victory_eligible = true;
                }
            } else if mode == "win-clear" {
                seat.influence_rating = 0;
            }
        }
    }

    /// The `declareThrough` probe: a declaration, its target answered with the first option, and
    /// every later seat declining, which reveals the declared conflicts.
    fn probe_declare_through(&mut self, actor: &str, option: &str) -> Result<(), EngineError> {
        self.state.pending = None;
        self.resolve_declare(actor, option)?;
        for _ in 0..8 {
            let Some(pending) = self.state.pending.clone() else {
                break;
            };
            let chooser = pending.chooser_seat.clone();
            if pending.flow() == Some("declare") {
                self.state.pending = None;
                self.resolve_declare(&chooser, "decline")?;
                continue;
            }
            let Some(first) = pending.options.first().map(|choice| choice.id.clone()) else {
                break;
            };
            if !pending
                .flow()
                .is_some_and(|flow| flow.ends_with("-target"))
            {
                break;
            }
            self.state.pending = None;
            self.resolve_option_native(&chooser, &pending, &[first])?;
        }
        Ok(())
    }

    /// The `discardHand` probe: a seat's whole hand discarded in one batch.
    fn probe_discard_hand(&mut self, seat: &str) -> Result<(), EngineError> {
        let ids: Vec<String> = self.hand(seat)?.iter().map(|card| card.id.clone()).collect();
        self.with_discard_batch(|engine| {
            for id in &ids {
                engine.move_zone(id, ZoneName::Discard)?;
            }
            Ok(())
        })
    }

    /// The `drawRound` probe: a Draw round from its first discard prompt, answered by every seat
    /// but the last.
    fn probe_draw_round(&mut self, discard: bool) -> Result<(), EngineError> {
        self.state.pending = None;
        self.state.phase = PhaseName::Draw;
        self.state.cursor = 0;
        self.prompt_discard()?;
        let seats = super::helpers::length_i64(self.turn_order().len(), "drawRound: seats")?;
        for step in 0..12 {
            if self.state.cursor >= seats - 1 {
                break;
            }
            let Some(pending) = self.state.pending.take() else {
                break;
            };
            let actor = pending.chooser_seat.clone();
            match pending.flow() {
                Some("discard") => {
                    let option = pending
                        .options
                        .get(1)
                        .filter(|_| discard && step % 2 == 0)
                        .map_or("none", |option| option.id.as_str())
                        .to_owned();
                    self.finish_discard(&actor, &[option])?;
                }
                Some("buy") => {
                    let buy = discard && pending.options.iter().any(|option| option.id == "buy");
                    self.finish_buy(&actor, if buy { "buy" } else { "decline" })?;
                }
                Some("forfeit-pick") => {
                    let option = pending
                        .options
                        .first()
                        .ok_or(EngineError::Invariant("drawRound: no forfeit option"))?
                        .id
                        .clone();
                    self.finish_forfeit_pick(&actor, &option)?;
                }
                _ => {
                    self.state.pending = Some(pending);
                    break;
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_listed_method_is_dispatched() {
        // A method listed but not dispatched would fail every probe of it as unknown.
        for method in METHODS {
            let source = include_str!("probe.rs");
            assert!(
                source.lines().any(|line| line.contains(&format!("\"{method}\"")) && line.contains("=>")),
                "{method} is listed but not dispatched"
            );
        }
        let mut sorted = METHODS.to_vec();
        sorted.sort_unstable();
        assert_eq!(sorted, METHODS, "keep METHODS sorted");
    }
}
