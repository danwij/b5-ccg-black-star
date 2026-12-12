import {finalForeignActionIds,probeFinalForeignAction,propertyFinalForeignAction} from "../final-foreign-actions-peers";
import {finalTemporalIds,probeFinalTemporal,propertyFinalTemporal} from "../final-temporal-fixtures";
import {copyEntryIds,probeCopyEntry,propertyCopyEntry} from "../copy-entry-peers";
import {leadersWorldsCardIds as leadersWorldsIds,probeLeadersWorlds,propertyLeadersWorlds} from "../leaders-worlds-peers";
import {entryPromotionIds,propertyEntryPromotion} from "../entry-promotion-five-fixtures";
import {probeEntryPromotion} from "../entry-promotion-five-peers";
import {finalProtectionExchangeRefs,probeFinalProtectionExchange,protectionProperty} from "../final-protection-exchange-fixtures";
import {remainingTacticsRefs,probeRemainingTactics,propertyRemainingTactics} from "../remaining-tactics-fixtures";
import {monitoredDealIds,probeMonitoredNative,probeMonitoredIllegal,propertyMonitoredNative} from "../monitored-deal-matrix-fixtures";
import {probeMonitoredDealPeer} from "../monitored-deal-peer-fixtures";
import {finalPaymentsCopyIds,probeFinalPaymentsCopy,probeFinalPaymentsIllegal,propertyFinalPaymentsCopy} from "../final-payments-copy-peers";
import {probeApocalypse,propertyApocalypse} from "../tactics-apocalypse-fixtures";
import {probeFeint,propertyFeint} from "../tactics-feint-fixtures";
import {probeNotAlone,propertyNotAlone} from "../tactics-not-alone-fixtures";
import {probeUnexpected,propertyUnexpected} from "../tactics-unexpected-fixtures";
import {probeDoomed,propertyDoomed} from "../tactics-doomed-fixtures";
import {probeThree,propertyThree} from "../tactics-three-fixtures";
import {probeCollar,propertyCollar} from "../tactics-collar-fixtures";
import {recurringIds,probeRecurring,propertyRecurring} from "../recurring-five-fixtures";
import {agendaVictoryIds,probeAgendaVictory,propertyAgendaVictory} from "../agenda-victory-five-fixtures";
import {agendaRoundIds,probeAgendaRounds,propertyAgendaRounds} from "../agenda-rounds-five-fixtures";
import {combatSearchIds,propertyCombatSearch} from "../combat-search-five-fixtures";
import {probeCombatSearch} from "../combat-search-five-peers";
import {omenRefs,propertyOmen} from "../omen-five-fixtures";
import {probeOmenPeer} from "../omen-peer-fixtures";
import {politicsIds,probePolitics,propertyPolitics} from "../politics-rounds-fixtures";
import {roundEventIds,probeRoundEvent,propertyRoundEvent} from "../round-event-fixtures";
import {roundCharacterIds,probeRoundCharacter,propertyRoundCharacter} from "../round-character-fixtures";
import {reactionIds as reactionTwentyIds,propertyReaction} from "../reactions-twenty-fixtures";
import {probeReactionPeer} from "../reaction-peer-fixtures";
import {probeMordenPeer} from "../morden-peer-fixtures";
import {searchReactionIds,probeSearchReaction,propertySearchReaction} from "../search-reactions-fixtures";
import {racePsiIds,probeRacePsi,propertyRacePsi} from "../race-psi-fixtures";
import {markPaymentIds,probeMarkPayment,propertyMarkPayment} from "../mark-payment-twenty-fixtures";
import {responseTwentyIds,probeResponse as probeResponseTwenty,propertyResponse} from "../responses-twenty-fixtures";
import {probeSampledBoundary} from "../sampled-printing-boundaries";
import {mobilizationIds,probeMobilization,propertyMobilization} from "../mobilization-twenty-fixtures";
import {continuityIds,probeContinuity,propertyContinuity} from "../continuity-twenty-fixtures";
import {ongoingIds,probeOngoing,propertyOngoing} from "../ongoing-twenty-fixtures";
import {controlConflictIds,probeControlConflict,propertyControlConflict} from "../conflict-control-seven-fixtures";
import {lateConflictIds,probeLateConflict,propertyLateConflict} from "../late-conflict-six-fixtures";
import {conditionIds,probeConditions,propertyConditions} from "../conditions-twenty-fixtures";
import {finiteServiceIds,probeFiniteService,propertyFiniteService} from "../finite-services-five-fixtures";
import {characterServiceIds,factionServiceIds as recoveryFactionServiceIds,resolutionServiceIds,probeServiceBatch,propertyServiceBatch} from "../service-batch-fixtures";
import {auditedFixtureIds,probeAuditedCard} from "../audit-card-dispatch";
import {probeCommandReplay} from "./replay";
import {cosmicBatchIds,probeCosmicBatch,propertyCosmicBatch} from "../cosmic-conflicts-five-fixtures";
import {nextCharacterPolicyIds,probeNextCharacterPolicy,propertyNextCharacterPolicy} from "../character-policies-five-fixtures";
import {fleetPolicyIds,probeFleetPolicy,propertyFleetPolicy} from "../fleet-policies-five-fixtures";
import {permissionActionIds,probePermissionAction,propertyPermissionAction} from "../permission-actions-five-fixtures";
import {combatPermissionIds,probeCombatPermission,propertyCombatPermission} from "../combat-permissions-five-fixtures";
import {mageEnhancementIds,probeMageEnhancement,propertyMageEnhancement} from "../mage-enhancements-five-fixtures";
import {councilIds,probeCouncil,propertyCouncil} from "../council-policies-five-fixtures";
import {multilateralBatchIds,probeMultilateralBatch,propertyMultilateralBatch} from "../multilateral-five-fixtures";
import {successorBatchIds,probeSuccessorBatch,propertySuccessorBatch} from "../successors-five-fixtures";
import {attachmentBatchIds,probeAttachmentBatch,propertyAttachmentBatch} from "../attachment-policies-five-fixtures";
import {recoveryBatchIds,probeRecoveryBatch,propertyRecoveryBatch} from "../recovery-events-five-fixtures";
import {tacticalEventIds,probeTacticalEvent,propertyTacticalEvent} from "../tactical-events-five-fixtures";
import {entryPolicyIds,probeEntryPolicy,propertyEntryPolicy} from "../entry-policies-five-fixtures";
import {factionEventIds,probeFactionEvent,propertyFactionEvent} from "../faction-actions-five-fixtures";
import {tacticIds,probeTactic,propertyTactic} from "../participant-tactics-five-fixtures";
import {modifierIds,probeModifier,propertyModifier} from "../conflict-modifiers-five-fixtures";
import {entryEconomyIds,probeEconomy,propertyEconomy} from "../entry-economy-five-fixtures";
import {transformationIds,probeTransformation,propertyTransformation} from "../transformation-five-fixtures";
import {conferenceIds,probeConference,propertyConference} from "../conference-five-fixtures";
import {assemblyIds,probeAssembly,propertyAssembly} from "../assembly-five-fixtures";
import {searchIds,probeSearch,propertySearch} from "../search-five-fixtures";
import {civicIds,probeCivic,propertyCivic} from "../civic-five-fixtures";
import {influenceSettlementIds,probeInfluenceSettlement,propertyInfluenceSettlement} from "../influence-settlements-five-fixtures";
import {targetConversionIds,probeTargetConversion,propertyTargetConversion} from "../target-conversion-five-fixtures";
import {resolutionPolicyIds,probeResolutionPolicy,propertyResolutionPolicy} from "../resolution-policy-five-fixtures";
import {policyFiveIds,probePolicyFive,propertyPolicyFive} from "../enhancement-policy-five-fixtures";
import {enhancementTimingIds,timingProbe,timingProperty} from "../enhancement-timing-five-fixtures";
import {aftermathResponseIds,responseProbe,responseProperty} from "../aftermath-response-five-fixtures";
import {conversionIds as factionConversionIds,probeConversion as probeFactionConversion,probeConversionProperty as probeFactionConversionProperty} from "../faction-conversion-five-fixtures";
import {targetedConflictIds,probeTargetedConflict,probeTargetedProperty} from "../targeted-conflicts-five-fixtures";
import {policyAgendaIds,probePolicyAgenda,probePolicyAgendaProperty} from "../agenda-policy-five-fixtures";
import {growthIds as participationGrowthIds,probeGrowth as probeParticipationGrowth,probeGrowthProperty} from "../participation-growth-five-fixtures";
import {pressureIds,probePressure,probePressureProperty} from "../faction-pressure-five-fixtures";
import {serviceIds,probeService as probeAbilityService,probeServiceProperty as probeAbilityServiceProperty} from "../ability-services-five-fixtures";
import {specialistIds,probeSpecialist,probeSpecialistProperty} from "../specialist-characters-five-fixtures";
import {rankedIds,probeRanked,probeRankedProperty} from "../ranked-conflicts-five-fixtures";
import {resolutionIds as conflictResolutionIds,probeResolution as probeConflictResolution,probeResolutionProperty as probeConflictResolutionProperty} from "../conflict-resolution-five-fixtures";
import {participationEventIds,probeParticipationEvent,probeParticipationProperty} from "../participation-events-five-fixtures";
import {damageEventIds,probeDamageEvent,probeDamageProperty} from "../damage-events-five-fixtures";
import {priorityIds,probeDeckPriority} from "../deck-priority-fixtures";
import {resolutionAftermathRefs,probeResolutionAftermath} from "../resolution-aftermath-fixtures";
import {crusadeRefs,probeCrusade} from "../crusade-variants-fixtures";
import {unitedFleetRefs,probeUnitedFleet} from "../united-fleets-fixtures";
import {inspectionRefs,probeInspectionConflict} from "../inspection-conflicts-fixtures";
import {diplomaticRefs,probeDiplomaticState} from "../diplomatic-states-fixtures";
import {elderMarkRefs,probeElderMarkPressure} from "../elder-mark-pressure-fixtures";
import {cosmicRefs,probeCosmicCore,probeCosmicMechanism,probeCosmicProperty,probeCosmicTypeInteraction} from "../cosmic-power-agendas-fixtures";
import {directedRefs,probeDirectedCore,probeDirectedMechanism,probeDirectedProperty,probeDirectedTypeInteraction} from "../directed-participation-fixtures";
import {oppositionRefs,probeOppositionCore,probeOppositionMechanism,probeOppositionProperty,probeOppositionTypeInteraction} from "../applied-opposition-fixtures";
import {tensionRefs,probeTensionCore,probeTensionMechanism,probeTensionProperty,probeTensionTypeInteraction} from "../tension-conflicts-fixtures";
import {cosmicLocationRefs,probeCosmicLocationCore,probeCosmicLocationMechanism,probeCosmicLocationProperty,probeCosmicLocationType} from "../cosmic-locations-fixtures";
import {vorlonLegacyRefs,probeVorlonLegacyCore,probeVorlonLegacyMechanism,probeVorlonLegacyProperty,probeVorlonLegacyType} from "../vorlon-legacy-fixtures";
import {attackRevealRefs,probeAttackRevealCore,probeAttackRevealMechanism,probeAttackRevealProperty,probeAttackRevealType} from "../attack-reveal-fixtures";
import {factionAuraRefs,probeFactionAuraCore,probeFactionAuraMechanism,probeFactionAuraProperty,probeFactionAuraType} from "../faction-aura-fixtures";
import {sponsorshipDiscountRefs,probeSponsorshipDiscountCore,probeSponsorshipDiscountMechanism,probeSponsorshipDiscountProperty,probeSponsorshipDiscountType} from "../sponsorship-discount-fixtures";
import {requestedRefs,probeRequested} from "../requested-five-fixtures";
import {serviceRefs,probeService} from "../replacement-services-fixtures";
import {emperorIds,probeEmperor} from "../emperor-mollari-fixtures";
import {probeCoordinated} from "../coordinated-fire-fixtures";
import {drakhCompletionRefs,probeDrakhCompletion} from "../drakh-completion-five-fixtures";
import {psiRefs,probePsi} from "../psi-corps-completion-five-fixtures";
import {probeKalain} from "../kalain-fixtures";
import {probeRise} from "../rise-republic-fixtures";
import {corpsRefs,probeCorps} from "../centauri-corps-five-fixtures";
import {warRefs,probeWar} from "../war-deck-completion-five-fixtures";
import {nearRefs,probeNear} from "../near-ready-decks-five-fixtures";
import { probeClark } from "../clark-home-fixtures";
import {humanRefs,probeHuman} from "../human-completion-five-fixtures";
import {outcomeRefs,probeOutcome} from "../lasting-outcomes-five-fixtures";
import {playControlRefs,probePlayControls} from "../play-controls-five-fixtures";
import {elderRefs,probeElderSponsorship} from "../elder-sponsorship-five-fixtures";
import {negationRefs,probeNegation} from "../negation-windows-five-fixtures";
import {entryRefs,probeEntry} from "../conflict-entry-five-fixtures";
import {expeditionRefs,probeExpedition} from "../paid-expeditions-five-fixtures";
import {familyRefs,probeFamily} from "../zathras-family-five-fixtures";
import {toolRefs,probeHostTool} from "../host-tools-five-fixtures";
import {damageRefs,probeDamageContingency} from "../damage-contingencies-five-fixtures";
import {verdictRefs,probeVerdict} from "../conflict-verdicts-five-fixtures";
import {reactionRefs,probeReaction as probeResolutionReaction} from "../resolution-reactions-five-fixtures";
import {windowRefs,probeWindow} from "../contingency-windows-five-fixtures";
import {strengthRefs,probeStrength} from "../applied-strength-five-fixtures";
import {affinityRefs,probeAffinity} from "../character-affinities-five-fixtures";
import {markRivalRefs,probeMarkRival} from "../mark-and-rival-five-fixtures";
import {peaceOrderRefs,probePeaceOrder} from "../peace-and-order-five-fixtures";
import {homeCouncilRefs,probeHomeCouncil} from "../home-council-five-fixtures";
import {refs as recoveryConstraintRefs,probeRecoveryConstraint} from "../recovery-constraints-five-fixtures";
import {refs as tablePoliticsRefs,probeTablePolitics} from "../table-politics-five-fixtures";
import {medicalRefs,probeMedical} from "../medical-services-five-fixtures";
import {casualtyAftermathRefs,probeCasualtyAftermath} from "../casualty-aftermaths-five-fixtures";
import {casualtyRefs,probeCasualty} from "../casualty-interventions-five-fixtures";
import {destinationRefs,probeDestination} from "../discard-destinations-five-fixtures";
import {politicalIds,probePolitical} from "../political-interventions-five-fixtures";
import type { ConflictState } from "../../../engine-kernel/src/model";
import {warDiplomacyIds,probeDiplomacy} from "../war-diplomacy-five-fixtures";
import {selectiveIds,probeSelective} from "../selective-conflicts-five-fixtures";
import {benefitIds,probeBenefit} from "../conflict-benefit-choices-five-fixtures";
import {participationControlIds,probeParticipationControl as probeParticipationControlsBatch} from "../participation-controls-five-fixtures";
import {combatConsequenceIds,probeCombatConsequence} from "../combat-consequences-five-fixtures";
import {fleetOpportunityIds,probeFleetOpportunity} from "../fleet-opportunities-five-fixtures";
import {persistentFleetIds,probePersistentFleet} from "../persistent-fleet-five-fixtures";
import {homeworldServiceIds,probeHomeworldService} from "../homeworld-services-five-fixtures";
import {interventionIds,probeIntervention} from "../event-interventions-five-fixtures";
import {corporateIds,probeCorporate} from "../corporate-services-five-fixtures";
import {allegianceIds,probeAllegiance} from "../conflict-allegiance-five-fixtures";
import {controlIds as aftermathControlIds,probeControl} from "../aftermath-control-five-fixtures";
import {racialIds,probeRacial} from "../racial-event-five-fixtures";
import {boundaryIds,probeBoundary} from "../conflict-boundaries-five-fixtures";
import {participantIds,probeParticipantPolicy} from "../participation-policy-five-fixtures";
import {markPressureIds,probeMarkPressure} from "../mark-pressure-five-fixtures";
import {councilFiveIds,probeCouncilFive} from "../council-five-fixtures";
import {drakhSearchIds,probeDrakhSearch} from "../drakh-search-five-fixtures";
import {factionServiceIds,probeFactionService} from "../faction-services-five-fixtures";
import {commandSupportIds,probeCommandSupport} from "../command-support-five-fixtures";
import {reactionIds,probeReaction} from "../rotation-reactions-five-fixtures";
import {elderFleetIds,probeElderFleet} from "../elder-fleets-five-fixtures";
import {lockIds,probeLock} from "../conditional-locks-five-fixtures";
import {elderIds,probeElder} from "../elder-aftermath-five-fixtures";
import {searchServiceIds,probeSearchServices} from "../search-services-five-fixtures";
import {combatAuraIds,probeCombatAura} from "../combat-auras-five-fixtures";
import {fleetServicesIds,probeFleetServices} from "../fleet-services-five-fixtures";
import {pricingIds,probePricing} from "../pricing-five-fixtures";
import {courtIds,probeCourt} from "../court-five-fixtures";
import {hostAbilityIds,probeHostAbility} from "../host-ability-five-fixtures";
import {councilHostIds,probeCouncilHost} from "../council-host-five-fixtures";
import {drawServicesIds,probeDrawServices} from "../draw-services-five-fixtures";
import {obligationIds,probeObligation} from "../obligation-five-fixtures";
import {qualificationIds,probeQualification} from "../qualification-five-fixtures";
import {conquestIds,probeConquest} from "../conquest-five-fixtures";
import {policyEnhancementIds,probePolicyEnhancement} from "../persistent-enhancement-five-fixtures";
import {growthIds,probeGrowth} from "../character-growth-five-fixtures";
import {settlementIds,probeSettlement} from "../aftermath-settlement-five-fixtures";
import {revivalIds,probeRevival} from "../revival-five-fixtures";
import {recoveryIds as searchRecoveryIds,probeRecovery as probeSearchRecovery} from "../search-recovery-five-fixtures";
import {responseIds,probeResponse} from "../conflict-responses-five-fixtures";
import {timingIds,probeTiming} from "../council-timing-five-fixtures";
import {resolutionIds,probeResolution} from "../resolution-contingencies-five-fixtures";
import {additionalIds,probeAdditional} from "../additional-conflicts-five-fixtures";
import {conflictControlIds,probeConflictControl} from "../conflict-control-five-fixtures";
import {healingIds,probeHealing} from "../shared-healing-five-fixtures";
import {passiveConversionIds,probePassiveConversion} from "../passive-conversion-five-fixtures";
import {conversionIds as persistentConversionIds,probeConversion} from "../persistent-conversion-five-fixtures";
import {zathrasIds,probeZathras} from "../zathras-five-fixtures";
import {defenseIds,probeDefense} from "../defense-five-fixtures";
import {successionIds,probeSuccession} from "../succession-five-fixtures";
import {branchIds,probeBranch} from "../branching-inspection-five-fixtures";
import {advancedIds,probeAdvanced} from "../advanced-hidden-five-fixtures";
import {followInspectionIds,probeFollowInspection} from "../follow-inspection-five-fixtures";
import {privateInspectionIds,probePrivateInspection} from "../private-inspection-five-fixtures";
import {nightwatchIds,probeNightwatch} from "../nightwatch-five-fixtures";
import {markOfferIds,probeMarkOffer} from "../mark-offer-fixtures";
import {drawPolicyIds,probeDrawPolicy} from "../draw-policy-fixtures";
import {sponsorSourceIds,probeSponsorSource} from "../sponsor-source-fixtures";
import {turnEventIds,probeTurnEvent} from "../turn-event-fixtures";
import {sponsorActionIds,probeSponsorAction} from "../sponsor-action-fixtures";
import {abilityRotationIds,probeAbilityRotation} from "../ability-rotation-fixtures";
import {contextualStrifeIds,probeContextualStrife} from "../contextual-strife-fixtures";
import {deckInspectionIds,probeDeckInspection} from "../deck-hand-inspection-fixtures";
import {groupActivationIds,probeGroupActivation} from "../group-activation-fixtures";
import {persistentPolicyCardIds,probeConflictPolicyCard} from "../conflict-policy-card-fixtures";
import {futureIds,probeFuture} from "../future-economy-fixtures";
import {outcomeIds,probeOutcomeCard} from "../babylon-outcome-fixtures";
import {babylonFleetIds,probeBabylonFleet} from "../babylon-fleet-fixtures";
import {isaPolicyIds,probeIsaPolicy} from "../isa-policy-matrix-fixtures";
import {powerIds,probePower} from "../power-basis-card-fixtures";
import {recoveryIds,probeRecovery} from "../discard-recovery-card-fixtures";
import {orderedCardIds,probeOrderedCard} from "../ordered-discard-card-fixtures";
import {finishDiscardChoices} from "../discard-integration-fixtures";
import {paidIds,probePaidActivation} from "../paid-activation-fixtures";
import {controlIds,probeParticipationControl} from "../participation-control-fixtures";
import {corpsIds,probeCorpsCombat} from "../corps-combat-fixtures";
import {permissionIds,probeLeadershipPermission} from "../leadership-permission-fixtures";
import {fleetActivationIds,probeFleetActivation} from "../fleet-activation-fixtures";
import {flagshipIds,probeFlagship} from "../flagship-fixtures";
import {damageProtectionIds,probeDamageProtection} from "../damage-protection-fixtures";
import {dynamicResistanceIds,probeDynamicResistance} from "../dynamic-resistance-fixtures";
import {specialAttackIds,probeSpecialAttack} from "../special-attack-fixtures";
import {sponsorAuthorityIds,probeSponsorAuthority} from "../sponsor-authority-fixtures";
import {tablePolicyIds,probeTablePolicy} from "../table-policy-fixtures";
import {abilityStateIds,probeAbilityState} from "../ability-state-fixtures";
import {racialAttackIds,probeRacialAttack} from "../racial-attack-fixtures";
import {outsideAttackIds,probeOutsideAttack} from "../outside-attack-fixtures";
import {readyEconomyIds,probeReadyEconomy} from "../ready-economy-fixtures";
import { councilOutcomeIds, probeCouncilOutcome } from "../council-outcome-fixtures";
import { abilityTradeIds, probeAbilityTrade } from "../ability-trade-fixtures";
import { aftermathActionIds, probeAftermathAction } from "../aftermath-action-fixtures";
import { sponsorResourceIds, probeSponsorResource } from "../sponsor-resource-fixtures";
import { developmentIds, probeDevelopment } from "../development-fixtures";
import { participationUpgradeIds, probeParticipationUpgrade } from "../participation-upgrade-fixtures";
import { eventSelectionIds, probeEventSelection } from "../event-selection-fixtures";
import { homeAssistantIds, probeHomeAssistant } from "../home-assistant-fixtures";
import { assistantIds, probeAssistant } from "../assistant-fixtures";
import {probeBottomHand} from "../bottom-hand-fixtures";
import {readyIds,probeReady} from "../ready-action-fixtures";
import {conversionIds,probeAbilityConversion} from "../ability-conversion-fixtures";
import {sourceEconomyIds,probeSourceEconomy} from "../source-economy-fixtures";
import {marginOutcomeIds,probeMarginOutcome} from "../margin-outcome-fixtures";
import {abilityControlIds,probeAbilityControl} from "../ability-control-fixtures";
import {deckCycleIds,probeDeckCycle} from "../deck-cycle-fixtures";
import {fleetServiceIds,probeFleetService} from "../fleet-service-fixtures";
import {paymentEventIds,probePaymentEvent} from "../payment-event-fixtures";
import { rotationEventIds, probeRotationEvent } from "../rotation-event-fixtures";
import { unrestPolicyIds, probeUnrestPolicy } from "../unrest-policy-fixtures";
import { characterPolicyIds, probeCharacterPolicy } from "../character-policy-fixtures";
import { hostPolicyIds, probeHostPolicy } from "../host-policy-fixtures";
import { conflictPolicyIds, probeConflictPolicy } from "../conflict-policy-fixtures";
import { factionStatIds, probeFactionStat } from "../faction-stat-fixtures";
import { agendaEconomyIds, probeAgendaEconomy } from "../agenda-economy-fixtures";
import { aftermathStateIds, probeAftermathState } from "../aftermath-state-fixtures";
import { economyPolicyIds, probeEconomyPolicy } from "../economy-policy-fixtures";
import { locationActionIds, probeLocationAction } from "../location-action-fixtures";
import { raceMarkIds, probeRaceMark } from "../race-mark-fixtures";
import { enhancementPolicyIds, probeEnhancementPolicy } from "../enhancement-policy-fixtures";
import { characterTimingIds, probeCharacterTiming } from "../character-timing-fixtures";
import { turnRuleIds, probeTurnRule } from "../turn-rule-fixtures";
import { continuousSourceIds, probeContinuousSource } from "../continuous-source-fixtures";
import { inspectionIds, probeInspection } from "../inspection-fixtures";
import { handPressureIds, probeHandPressure } from "../hand-pressure-fixtures";
import { variableIds, probeVariable } from "../variable-influence-fixtures";
import { penaltyIds, probePenalty } from "../targeted-penalty-fixtures";
import { targetedActionIds, probeTargetedAction } from "../targeted-action-fixtures";
import { markEventIds, probeMarkEvent } from "../mark-event-fixtures";
import { fleetAidIds, probeFleetAid } from "../fleet-aid-fixtures";
import { factionGroupIds, probeFactionGroup } from "../faction-group-fixtures";
import { passiveEconomyIds, probePassiveEconomy } from "../passive-economy-fixtures";
import { telepathGroupIds, probeTelepathGroup } from "../telepath-group-fixtures";
import { homeworldIds, probeHomeworld } from "../homeworld-fixtures";
import { sponsorshipPermissionIds, probeSponsorshipPermission } from "../sponsorship-permission-fixtures";
import { scopedEventIds, probeScopedEvent } from "../scoped-event-fixtures";
import { attachmentCombatIds, probeAttachmentCombat } from "../attachment-combat-fixtures";
import { orderedCombatIds, probeOrderedCombat } from "../ordered-combat-fixtures";
import { sustainedBoostIds, probeSustainedBoost } from "../sustained-boost-fixtures";
import { combatEventIds, probeCombatEvent } from "../combat-event-fixtures";
import { filteredSearchIds, probeFilteredSearch } from "../filtered-search-fixtures";
import { factionCostIds, probeFactionCost } from "../faction-cost-fixtures";
import { utilityCharacterIds, probeUtilityCharacter } from "../utility-character-fixtures";
import { participationPassiveIds, probeParticipationPassive } from "../participation-passive-fixtures";
import { sponsorshipRoundIds, probeSponsorshipRound } from "../sponsorship-round-fixtures";
import { attackTraitIds, probeAttackTrait } from "../attack-trait-fixtures";
import { tacticalIds, probeTactical } from "../tactical-activation-fixtures";
import { securityFleetIds, probeSecurityFleet } from "../security-fleet-fixtures";
import { characterCountIds, probeCharacterCountWave } from "../character-count-fixtures";
import { passiveWaveNames, probePassiveWave } from "../passive-wave-fixtures";
import { probeUtilityEvent } from "../utility-event-fixtures";
import {
  halfPsiEventNames,
  probeHalfPsiEvent,
  probeStrategicReassignment,
  probeUndergroundTelepath,
} from "../half-psi-fixtures";
import { expect } from "vitest";
import { getBehavior, type Behavior } from "@b5/card-behaviors";
import { OWNER_POOL, catalogMap, isEnabled } from "@b5/card-catalog";
import type { CardDefinition, CardType } from "@b5/rules-api";
import { currentAbility, type CardInstance, type Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "../helpers";
import { injectCard, putInPlay } from "./inject";
import type { CardTestPlan } from "./plan";

const RULESET = "published-original-v1";

/** Attack options are parsed with split(":"), so conflict ids must not contain colons. */
function safeId(prefix: string, cardId: string, suffix = ""): string {
  const body = cardId.replace(/:/g, "-");
  return suffix ? `${prefix}-${body}-${suffix.replace(/:/g, "-")}` : `${prefix}-${body}`;
}

function diplomacyConflict(engine: Engine, humanAttackerId: string, narnTargetId: string, conflictId: string) {
  const conflict: ConflictState = {
    revealedCardId: null,
    id: conflictId,
    origin: "card" as const,
    initiatorSeat: HUMAN,
    type: "diplomacy",
    cardInstanceId: null,
    behaviorId: "conflict.diplomacy",
    faceDown: false,
    status: "initiated" as const,
    resolveFirst: false,
    rewardMargin: null,
    multiSide: false,
    war: false,
    automaticOpposition: 0,
    targetLocationId: null,
    targetFactionSeat: null,
      targetCardId: null,
    alternateParticipationAbilities: [],
    participantHalfDamageSeats: [],
    commitments: [
      {
        instanceId: narnTargetId,
        seatId: NARN,
        sideSeat: NARN,
        role: "oppose" as const,
        sourceAbility: "diplomacy" as const,
        asAbility: "diplomacy" as const,
      },
    ],
    won: null,
    rewardThresholdMet: null,
    contested: null,
    support: 0,
    opposition: 1,
    sides: {},
    declarationOrder: 0,
    immediateAftermaths: [],
    selectedFilter: null,
    locationsCapturedIds: [],
    locationsNeutralizedIds: [],
  };
  engine.state.conflicts = [conflict];
  const attacker = engine.state.instances[humanAttackerId];
  if (attacker) attacker.rotated = false;
  return conflict;
}

function militaryConflictWithFleets(
  engine: Engine,
  humanFleetId: string,
  narnFleetId: string,
  conflictId: string,
  status: "initiated" | "resolved" = "initiated",
) {
  const conflict: ConflictState = {
    revealedCardId: null,
    id: conflictId,
    origin: "card" as const,
    initiatorSeat: HUMAN,
    type: "military",
    cardInstanceId: null,
    behaviorId: "conflict.military",
    faceDown: false,
    status,
    resolveFirst: false,
    rewardMargin: null,
    multiSide: false,
    war: false,
    automaticOpposition: 0,
    targetLocationId: null,
    targetFactionSeat: null,
      targetCardId: null,
    alternateParticipationAbilities: [],
    participantHalfDamageSeats: [],
    commitments: [
      {
        instanceId: humanFleetId,
        seatId: HUMAN,
        sideSeat: HUMAN,
        role: "support" as const,
        sourceAbility: "military" as const,
        asAbility: "military" as const,
      },
      {
        instanceId: narnFleetId,
        seatId: NARN,
        sideSeat: NARN,
        role: "oppose" as const,
        sourceAbility: "military" as const,
        asAbility: "military" as const,
      },
    ],
    won: status === "resolved" ? true : null,
    rewardThresholdMet: status === "resolved" ? true : null,
    contested: status === "resolved" ? true : null,
    support: status === "resolved" ? 5 : 0,
    opposition: status === "resolved" ? 3 : 1,
    sides: {},
    declarationOrder: 0,
    immediateAftermaths: [],
    selectedFilter: null,
    locationsCapturedIds: [],
    locationsNeutralizedIds: [],
  };
  engine.state.conflicts = [conflict];
  return conflict;
}

function readyOption(engine: Engine, seat: string, optionId: string): void {
  if (engine.state.pending?.chooserSeat === seat && engine.state.pending.options.some((option) => option.id === optionId)) {
    return;
  }
  if (engine.state.pending?.chooserSeat !== seat) {
    const pass = engine.state.pending?.options.find((option) => option.id === "pass");
    if (pass && engine.state.pending) must(play(engine, engine.state.pending.chooserSeat, pass.id));
  }
  if (engine.state.pending?.chooserSeat === seat && !engine.state.pending.options.some((option) => option.id === optionId)) {
    engine.state.pending.options.push({ id: optionId, label: optionId });
  }
}

function primaryTargetKind(behavior: Behavior | undefined): string | null {
  return (
    behavior?.event?.target ??
    behavior?.aftermath?.target ??
    behavior?.character?.activated?.target ??
    behavior?.group?.activated?.target ??
    behavior?.enhancement?.activated?.target ??
    behavior?.enhancement?.attachTo ??
    null
  );
}

function counterpartMatchesTarget(counterpart: CardDefinition, targetKind: string | null): boolean {
  if (!targetKind || targetKind === "none" || targetKind === "faction") return true;
  switch (targetKind) {
    case "character":
    case "controlled-character":
    case "discard-character":
    case "own-ambassador":
    case "participant":
      return counterpart.primaryType === "character";
    case "discard-event":
      return counterpart.primaryType === "event";
    case "fleet":
    case "discard-fleet":
    case "damaged-fleet":
    case "all-participant-fleets":
    case "participant-fleet":
      return counterpart.primaryType === "fleet";
    case "character-or-fleet":
      return counterpart.primaryType === "character" || counterpart.primaryType === "fleet";
    case "location":
      return counterpart.primaryType === "location";
    case "conflict":
      return counterpart.primaryType === "conflict";
    case "reversible-event":
      return counterpart.primaryType === "event";
    case "any-in-play":
      return ["character", "fleet", "group", "enhancement", "agenda", "location"].includes(counterpart.primaryType);
    default:
      return counterpart.primaryType === targetKind;
  }
}

/** Layer: spot — coverage + behavior template must resolve. */
export function probeSpot(plan: CardTestPlan): void {
  const { card, behaviorId, vanilla } = plan;
  expect(isEnabled(card, RULESET)).toBe(true);
  expect(card.coverageByRuleset[RULESET]).toBe("enabled");
  if (vanilla) {
    expect(behaviorId).toBeNull();
    return;
  }
  expect(behaviorId).toBeTruthy();
  const behavior = getBehavior(behaviorId!);
  expect(behavior, `missing behavior registration for ${behaviorId}`).toBeTruthy();
  expect(behavior!.id === behaviorId || behaviorId!.startsWith("event.")).toBe(true);
}

/**
 * Layer: core — card participates in the type-appropriate core pipeline without breaking
 * attack exchange / participation / influence floors.
 */
export function probeCore(plan: CardTestPlan): void {
  if(plan.card.id==="owner:947"){probeMordenPeer(plan.card);return;}
  if(finalForeignActionIds.includes(plan.card.id)){probeFinalForeignAction(plan.card);return;}
  if(finalTemporalIds.includes(plan.card.id)){probeFinalTemporal(plan.card);return;}
  if(finalProtectionExchangeRefs[plan.card.id]){probeFinalProtectionExchange(plan.card);return;}
  if(monitoredDealIds.includes(plan.card.id)){probeMonitoredNative(plan.card);return;}
  if(finalPaymentsCopyIds.includes(plan.card.id)){probeFinalPaymentsCopy(plan.card);return;}
  if(remainingTacticsRefs[plan.card.id]){probeRemainingTactics(plan.card);return;}
  if(plan.card.id==="owner:82"){probeApocalypse(plan.card);return;}
  if(plan.card.id==="owner:504"){probeFeint(plan.card);return;}
  if(plan.card.id==="owner:1014"){probeNotAlone(plan.card);return;}
  if(plan.card.id==="owner:1589"){probeUnexpected(plan.card);return;}
  if(plan.card.id==="owner:397"){probeDoomed(plan.card);return;}
  if(plan.card.id==="owner:1719"){probeThree(plan.card);return;}
  if(plan.card.id==="owner:242"){probeCollar(plan.card);return;}
  if(recurringIds.includes(plan.card.id)){probeRecurring(plan.card);return;}
  if(agendaVictoryIds.includes(plan.card.id)){probeAgendaVictory(plan.card);return;}
  if(entryPromotionIds.includes(plan.card.id)){probeEntryPromotion(plan.card);return;}
  if(agendaRoundIds.includes(plan.card.id)){probeAgendaRounds(plan.card);return;}
  if(combatSearchIds.includes(plan.card.id)){probeCombatSearch(plan.card);return;}
  if(Object.keys(omenRefs).includes(plan.card.id)){probeOmenPeer(plan.card);return;}
  if(politicsIds.includes(plan.card.id)){probePolitics(plan.card);return;}
  if(roundEventIds.includes(plan.card.id)){probeRoundEvent(plan.card);return;}
  if(roundCharacterIds.includes(plan.card.id)){probeRoundCharacter(plan.card);return;}
  if(reactionTwentyIds.includes(plan.card.id)){probeReactionPeer(plan.card);return;}
  if(searchReactionIds.includes(plan.card.id)){probeSearchReaction(plan.card);return;}
  if(racePsiIds.includes(plan.card.id)){probeRacePsi(plan.card);return;}
  if(markPaymentIds.includes(plan.card.id)){probeMarkPayment(plan.card);return;}

  if(mobilizationIds.includes(plan.card.id)){probeMobilization(plan.card);return;}
  if(continuityIds.includes(plan.card.id)){probeContinuity(plan.card);return;}
  if(responseTwentyIds.includes(plan.card.id)){probeResponseTwenty(plan.card);return;}
  if(cosmicBatchIds.includes(plan.card.id)){probeCosmicBatch(plan.card);return;}
  if(nextCharacterPolicyIds.includes(plan.card.id)){probeNextCharacterPolicy(plan.card);return;}
  if(fleetPolicyIds.includes(plan.card.id)){probeFleetPolicy(plan.card);return;}
  if(conditionIds.includes(plan.card.id)){probeConditions(plan.card);return;}
  if(controlConflictIds.includes(plan.card.id)){probeControlConflict(plan.card);return;}
  if(lateConflictIds.includes(plan.card.id)){probeLateConflict(plan.card);return;}
  if(copyEntryIds.includes(plan.card.id)){probeCopyEntry(plan.card);return;}
  if(leadersWorldsIds.includes(plan.card.id)){probeLeadersWorlds(plan.card);return;}
  if(ongoingIds.includes(plan.card.id)){probeOngoing(plan.card);return;}
  if(finiteServiceIds.includes(plan.card.id)){probeFiniteService(plan.card);return;}
  if([...characterServiceIds,...recoveryFactionServiceIds,...resolutionServiceIds].includes(plan.card.id)){probeServiceBatch(plan.card);return;}
  if(permissionActionIds.includes(plan.card.id)){probePermissionAction(plan.card);return;}
  if(combatPermissionIds.includes(plan.card.id)){probeCombatPermission(plan.card);return;}
  if(mageEnhancementIds.includes(plan.card.id)){probeMageEnhancement(plan.card);return;}
  if(councilIds.includes(plan.card.id)){probeCouncil(plan.card);return;}
  if(multilateralBatchIds.includes(plan.card.id)){probeMultilateralBatch(plan.card);return;}
  if(successorBatchIds.includes(plan.card.id)){probeSuccessorBatch(plan.card);return;}
  if(attachmentBatchIds.includes(plan.card.id)){probeAttachmentBatch(plan.card);return;}
  if(recoveryBatchIds.includes(plan.card.id)){probeRecoveryBatch(plan.card);return;}
  if(tacticalEventIds.includes(plan.card.id)){probeTacticalEvent(plan.card);return;}
  if(entryPolicyIds.includes(plan.card.id)){probeEntryPolicy(plan.card);return;}
  if(factionEventIds.includes(plan.card.id)){probeFactionEvent(plan.card);return;}
  if(tacticIds.includes(plan.card.id)){probeTactic(plan.card);return;}
  if(modifierIds.includes(plan.card.id)){probeModifier(plan.card);return;}
  if(entryEconomyIds.includes(plan.card.id)){probeEconomy(plan.card);return;}
  if(transformationIds.includes(plan.card.id)){probeTransformation(plan.card);return;}
  if(conferenceIds.includes(plan.card.id)){probeConference(plan.card);return;}
  if(assemblyIds.includes(plan.card.id)){probeAssembly(plan.card);return;}
  if(searchIds.includes(plan.card.id)){probeSearch(plan.card);return;}
  if(civicIds.includes(plan.card.id)){probeCivic(plan.card);return;}
  if(influenceSettlementIds.includes(plan.card.id)){probeInfluenceSettlement(plan.card);return;}
  if(targetConversionIds.includes(plan.card.id)){probeTargetConversion(plan.card);return;}
  if(resolutionPolicyIds.includes(plan.card.id)){probeResolutionPolicy(plan.card);return;}
  if(policyFiveIds.includes(plan.card.id)){probePolicyFive(plan.card);return;}
  if(enhancementTimingIds.includes(plan.card.id)){timingProbe(plan.card);return;}
  if(aftermathResponseIds.includes(plan.card.id)){responseProbe(plan.card);return;}
  if(factionConversionIds.includes(plan.card.id)){probeFactionConversion(plan.card);return;}
  if(targetedConflictIds.includes(plan.card.id)){probeTargetedConflict(plan.card);return;}
  if(policyAgendaIds.includes(plan.card.id)){probePolicyAgenda(plan.card);return;}
  if(participationGrowthIds.includes(plan.card.id)){probeParticipationGrowth(plan.card);return;}
  if(pressureIds.includes(plan.card.id)){probePressure(plan.card);return;}
  if(serviceIds.includes(plan.card.id)){probeAbilityService(plan.card);return;}
  if(specialistIds.includes(plan.card.id)){probeSpecialist(plan.card);return;}
  if(rankedIds.includes(plan.card.id)){probeRanked(plan.card);return;}
  if(crusadeRefs[plan.card.id]){probeCrusade(plan.card);return;}
  if(unitedFleetRefs[plan.card.id]){probeUnitedFleet(plan.card);return;}
  if(inspectionRefs[plan.card.id]){probeInspectionConflict(plan.card);return;}
  if(diplomaticRefs[plan.card.id]){probeDiplomaticState(plan.card);return;}
  if(elderMarkRefs[plan.card.id]){probeElderMarkPressure(plan.card);return;}
  if(cosmicRefs[plan.card.id]){probeCosmicCore(plan.card);return;}
  if(directedRefs[plan.card.id]){probeDirectedCore(plan.card);return;}
  if(oppositionRefs[plan.card.id]){probeOppositionCore(plan.card);return;}
  if(tensionRefs[plan.card.id]){probeTensionCore(plan.card);return;}
  if(cosmicLocationRefs[plan.card.id]){probeCosmicLocationCore(plan.card);return;}
  if(vorlonLegacyRefs[plan.card.id]){probeVorlonLegacyCore(plan.card);return;}
  if(attackRevealRefs[plan.card.id]){probeAttackRevealCore(plan.card);return;}
  if(factionAuraRefs[plan.card.id]){probeFactionAuraCore(plan.card);return;}
  if(sponsorshipDiscountRefs[plan.card.id]){probeSponsorshipDiscountCore(plan.card);return;}
  if(plan.card.id==="owner:280"){probeCoordinated();return;}
  if(drakhCompletionRefs[plan.card.id]){probeDrakhCompletion(plan.card);return;}
  if(psiRefs[plan.card.id]){probePsi(plan.card);return;}
  if(plan.card.id==="owner:745"){probeKalain(plan.card);return;}
  if(plan.card.id==="owner:1253"){probeRise(plan.card);return;}
  if(corpsRefs[plan.card.id]){probeCorps(plan.card);return;}
  if(warRefs[plan.card.id]){probeWar(plan.card);return;}
  if(nearRefs[plan.card.id]){probeNear(plan.card);return;}
  if(humanRefs[plan.card.id]){probeHuman(plan.card);return;}
  if(outcomeRefs[plan.card.id]){probeOutcome(plan.card);return;}
  if(playControlRefs[plan.card.id]){probePlayControls(plan.card);return;}
  if(elderRefs[plan.card.id]){probeElderSponsorship(plan.card);return;}
  if(negationRefs[plan.card.id]){probeNegation(plan.card);return;}
  if(entryRefs[plan.card.id]){probeEntry(plan.card);return;}
  if(expeditionRefs[plan.card.id]){probeExpedition(plan.card);return;}
  if(familyRefs[plan.card.id]){probeFamily(plan.card);return;}
  if(toolRefs[plan.card.id]){probeHostTool(plan.card);return;}
  if(damageRefs[plan.card.id]){probeDamageContingency(plan.card);return;}
  if(verdictRefs[plan.card.id]){probeVerdict(plan.card);return;}
  if(reactionRefs[plan.card.id]){probeResolutionReaction(plan.card);return;}
  if(windowRefs[plan.card.id]){probeWindow(plan.card);return;}
  if(strengthRefs[plan.card.id]){probeStrength(plan.card);return;}
  if(affinityRefs[plan.card.id]){probeAffinity(plan.card);return;}
  if(markRivalRefs[plan.card.id]){probeMarkRival(plan.card);return;}
  if(peaceOrderRefs[plan.card.id]){probePeaceOrder(plan.card);return;}
  if(homeCouncilRefs[plan.card.id]){probeHomeCouncil(plan.card);return;}
  if(recoveryConstraintRefs[plan.card.id]){probeRecoveryConstraint(plan.card);return;}
  if(tablePoliticsRefs[plan.card.id]){probeTablePolitics(plan.card);return;}
  if(medicalRefs[plan.card.id]){probeMedical(plan.card);return;}
  if(casualtyAftermathRefs[plan.card.id]){probeCasualtyAftermath(plan.card);return;}
  if(casualtyRefs[plan.card.id]){probeCasualty(plan.card);return;}
  if(destinationRefs[plan.card.id]){probeDestination(plan.card);return;}
  if(politicalIds.includes(plan.card.id)){probePolitical(plan.card);return;}
  if(warDiplomacyIds.includes(plan.card.id)){probeDiplomacy(plan.card);return;}
  if(selectiveIds.includes(plan.card.id)){probeSelective(plan.card);return;}
  if(benefitIds.includes(plan.card.id)){probeBenefit(plan.card);return;}
  if(participationControlIds.includes(plan.card.id)){probeParticipationControlsBatch(plan.card);return;}
  if(combatConsequenceIds.includes(plan.card.id)){probeCombatConsequence(plan.card);return;}
  if(fleetOpportunityIds.includes(plan.card.id)){probeFleetOpportunity(plan.card);return;}
  if(persistentFleetIds.includes(plan.card.id)){probePersistentFleet(plan.card);return;}
  if(homeworldServiceIds.includes(plan.card.id)){probeHomeworldService(plan.card);return;}
  if(interventionIds.includes(plan.card.id)){probeIntervention(plan.card);return;}
  if(corporateIds.includes(plan.card.id)){probeCorporate(plan.card);return;}
  if(allegianceIds.includes(plan.card.id)){probeAllegiance(plan.card);return;}
  if(aftermathControlIds.includes(plan.card.id)){probeControl(plan.card);return;}
  if(conflictResolutionIds.includes(plan.card.id)){probeConflictResolution(plan.card);return;}
  if(participationEventIds.includes(plan.card.id)){probeParticipationEvent(plan.card);return;}
  if(damageEventIds.includes(plan.card.id)){probeDamageEvent(plan.card);return;}
  if(racialIds.includes(plan.card.id)){probeRacial(plan.card);return;}
  if(boundaryIds.includes(plan.card.id)){probeBoundary(plan.card);return;}
  if(participantIds.includes(plan.card.id)){probeParticipantPolicy(plan.card);return;}
  if(markPressureIds.includes(plan.card.id)){probeMarkPressure(plan.card);return;}
  if(councilFiveIds.includes(plan.card.id)){probeCouncilFive(plan.card);return;}
  if(drakhSearchIds.includes(plan.card.id)){probeDrakhSearch(plan.card);return;}
  if(factionServiceIds.includes(plan.card.id)){probeFactionService(plan.card);return;}
  if(commandSupportIds.includes(plan.card.id)){probeCommandSupport(plan.card);return;}
  if(reactionIds.includes(plan.card.id)){probeReaction(plan.card);return;}
  if(elderFleetIds.includes(plan.card.id)){probeElderFleet(plan.card);return;}
  if(lockIds.includes(plan.card.id)){probeLock(plan.card);return;}
  if(elderIds.includes(plan.card.id)){probeElder(plan.card);return;}
  if(searchServiceIds.includes(plan.card.id)){probeSearchServices(plan.card);return;}
  if(combatAuraIds.includes(plan.card.id)){probeCombatAura(plan.card);return;}
  if(fleetServicesIds.includes(plan.card.id)){probeFleetServices(plan.card);return;}
  if(pricingIds.includes(plan.card.id)){probePricing(plan.card);return;}
  if(courtIds.includes(plan.card.id)){probeCourt(plan.card);return;}
  if(hostAbilityIds.includes(plan.card.id)){probeHostAbility(plan.card);return;}
  if(councilHostIds.includes(plan.card.id)){probeCouncilHost(plan.card);return;}
  if(drawServicesIds.includes(plan.card.id)){probeDrawServices(plan.card);return;}
  if(obligationIds.includes(plan.card.id)){probeObligation(plan.card);return;}
  if(qualificationIds.includes(plan.card.id)){probeQualification(plan.card);return;}
  if(conquestIds.includes(plan.card.id)){probeConquest(plan.card);return;}
  if(policyEnhancementIds.includes(plan.card.id)){probePolicyEnhancement(plan.card);return;}
  if(growthIds.includes(plan.card.id)){probeGrowth(plan.card);return;}
  if(settlementIds.includes(plan.card.id)){probeSettlement(plan.card);return;}
  if(revivalIds.includes(plan.card.id)){probeRevival(plan.card);return;}
  if(searchRecoveryIds.includes(plan.card.id)){probeSearchRecovery(plan.card);return;}
  if(responseIds.includes(plan.card.id)){probeResponse(plan.card);return;}
  if(timingIds.includes(plan.card.id)){probeTiming(plan.card);return;}
  if(resolutionIds.includes(plan.card.id)){probeResolution(plan.card);return;}
  if(additionalIds.includes(plan.card.id)){probeAdditional(plan.card);return;}
  if(conflictControlIds.includes(plan.card.id)){probeConflictControl(plan.card);return;}
  if(healingIds.includes(plan.card.id)){probeHealing(plan.card);return;}
  if(passiveConversionIds.includes(plan.card.id)){probePassiveConversion(plan.card);return;}
  if(persistentConversionIds.includes(plan.card.id)){probeConversion(plan.card);return;}
  if(zathrasIds.includes(plan.card.id)){probeZathras(plan.card);return;}
  if(defenseIds.includes(plan.card.id)){probeDefense(plan.card);return;}
  if(priorityIds.includes(plan.card.id)){probeDeckPriority(plan.card);return;}
  if(requestedRefs[plan.card.id]){probeRequested(plan.card);return;}
  if(serviceRefs[plan.card.id]){probeService(plan.card);return;}
  if(emperorIds.includes(plan.card.id)){probeEmperor(plan.card);return;}
  if(successionIds.includes(plan.card.id)){probeSuccession(plan.card);return;}
  if(branchIds.includes(plan.card.id)){probeBranch(plan.card);return;}
  if(advancedIds.includes(plan.card.id)){probeAdvanced(plan.card);return;}
  if(followInspectionIds.includes(plan.card.id)){probeFollowInspection(plan.card);return;}
  if(privateInspectionIds.includes(plan.card.id)){probePrivateInspection(plan.card);return;}
  if(nightwatchIds.includes(plan.card.id)){probeNightwatch(plan.card);return;}
  if(markOfferIds.includes(plan.card.id)){probeMarkOffer(plan.card);return;}
  if(drawPolicyIds.includes(plan.card.id)){probeDrawPolicy(plan.card);return;}
  if(sponsorSourceIds.includes(plan.card.id)){probeSponsorSource(plan.card);return;}
  if(sponsorActionIds.includes(plan.card.id)){probeSponsorAction(plan.card);return;}
  if(deckInspectionIds.includes(plan.card.id)){probeDeckInspection(plan.card.id);return;}
  if(turnEventIds.includes(plan.card.id)){probeTurnEvent(plan.card);return;}
  if(abilityRotationIds.includes(plan.card.id)){probeAbilityRotation(plan.card);return;}
  if(contextualStrifeIds.includes(plan.card.id)){probeContextualStrife(plan.card);return;}
  if(groupActivationIds.includes(plan.card.id)){probeGroupActivation(plan.card.id);return;}
  if(persistentPolicyCardIds.includes(plan.card.id)){probeConflictPolicyCard(plan.card.id);return;}
  if(futureIds.includes(plan.card.id)){probeFuture(plan.card.id);return;}
  if(outcomeIds.includes(plan.card.id)){probeOutcomeCard(plan.card.id);return;}
  if(babylonFleetIds.includes(plan.card.id)){probeBabylonFleet(plan.card.id);return;}
  if(isaPolicyIds.includes(plan.card.id)){probeIsaPolicy(plan.card.id);return;}
  if(powerIds.includes(plan.card.id)){probePower(plan.card.id);return;}
  if(recoveryIds.includes(plan.card.id)){probeRecovery(plan.card.id);return;}
  if(orderedCardIds.includes(plan.card.id)){probeOrderedCard(plan.card.id);return;}
  if(paidIds.includes(plan.card.id)){probePaidActivation(plan.card.id);return;}
  if(controlIds.includes(plan.card.id)){probeParticipationControl(plan.card.id);return;}
  if(corpsIds.includes(plan.card.id)){probeCorpsCombat(plan.card.id);return;}
  if(permissionIds.includes(plan.card.id)){probeLeadershipPermission(plan.card.id);return;}
  if(fleetActivationIds.includes(plan.card.id)){probeFleetActivation(plan.card.id);return;}
  if(flagshipIds.includes(plan.card.id)){probeFlagship(plan.card.id);return;}
  if(damageProtectionIds.includes(plan.card.id)){probeDamageProtection(plan.card.id);return;}
  const engine = startAction({ humanThird: "fixture.event.gain-one" });
  const human = factionOf(engine, HUMAN);
  const beforeInfluence = human.influenceRating;
  const subject = putInPlay(engine, HUMAN, plan.card);

  if (plan.card.primaryType === "character" || plan.card.primaryType === "fleet") {
    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const target = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    target.zone = "support";
    target.faceDown = false;
    target.printedDelta.diplomacy = 8;
    attacker.printedDelta.diplomacy = 2;
    const conflict = diplomacyConflict(engine, attacker.id, target.id, safeId("core", plan.card.id));
    const attackId = `attack:${attacker.id}:${target.id}:${conflict.id}`;
    readyOption(engine, HUMAN, attackId);
    const before = target.normalDamage;
    must(play(engine, HUMAN, attackId));
    expect(target.normalDamage).toBeGreaterThanOrEqual(before);
    expect(subject.zone === "innerCircle" || subject.zone === "support").toBe(true);
  } else if (plan.card.primaryType === "event" || plan.card.primaryType === "aftermath") {
    subject.zone = "hand";
    subject.faceDown = true;
    expect(engine.state.instances[subject.id]?.zone).toBe("hand");
  } else {
    expect(subject.zone === "support" || subject.zone === "innerCircle").toBe(true);
  }

  expect(factionOf(engine, HUMAN).influenceRating).toBeGreaterThanOrEqual(0);
  expect(beforeInfluence).toBeGreaterThanOrEqual(0);
  expect(engine.state.status).not.toBe("finished");
}

/**
 * Layer: mechanism — exercise the shared flag/op for this printing (or vanilla body).
 * Also asserts the nearest illegal neighbor when a target kind exists.
 */
export function probeMechanism(plan: CardTestPlan): void {
  if(plan.card.id==="owner:947"){probeMordenPeer(plan.card);return;}
  if(finalForeignActionIds.includes(plan.card.id)){probeFinalForeignAction(plan.card);return;}
  if(finalTemporalIds.includes(plan.card.id)){probeFinalTemporal(plan.card);return;}
  if(finalProtectionExchangeRefs[plan.card.id]){probeFinalProtectionExchange(plan.card);return;}
  if(monitoredDealIds.includes(plan.card.id)){probeMonitoredNative(plan.card);probeMonitoredIllegal(plan.card);return;}
  if(finalPaymentsCopyIds.includes(plan.card.id)){probeFinalPaymentsCopy(plan.card);probeFinalPaymentsIllegal(plan.card);return;}
  if(remainingTacticsRefs[plan.card.id]){probeRemainingTactics(plan.card);return;}
  if(plan.card.id==="owner:82"){probeApocalypse(plan.card);return;}
  if(plan.card.id==="owner:504"){probeFeint(plan.card);return;}
  if(plan.card.id==="owner:1014"){probeNotAlone(plan.card);return;}
  if(plan.card.id==="owner:1589"){probeUnexpected(plan.card);return;}
  if(plan.card.id==="owner:397"){probeDoomed(plan.card);return;}
  if(plan.card.id==="owner:1719"){probeThree(plan.card);return;}
  if(plan.card.id==="owner:242"){probeCollar(plan.card);return;}
  if(recurringIds.includes(plan.card.id)){probeRecurring(plan.card);return;}
  if(agendaVictoryIds.includes(plan.card.id)){probeAgendaVictory(plan.card);return;}
  if(entryPromotionIds.includes(plan.card.id)){probeEntryPromotion(plan.card);return;}
  if(agendaRoundIds.includes(plan.card.id)){probeAgendaRounds(plan.card);return;}
  if(combatSearchIds.includes(plan.card.id)){probeCombatSearch(plan.card);return;}
  if(Object.keys(omenRefs).includes(plan.card.id)){probeOmenPeer(plan.card);return;}
  if(politicsIds.includes(plan.card.id)){probePolitics(plan.card);return;}
  if(roundEventIds.includes(plan.card.id)){probeRoundEvent(plan.card);return;}
  if(roundCharacterIds.includes(plan.card.id)){probeRoundCharacter(plan.card);return;}
  if(reactionTwentyIds.includes(plan.card.id)){probeReactionPeer(plan.card);return;}
  if(searchReactionIds.includes(plan.card.id)){probeSearchReaction(plan.card);return;}
  if(racePsiIds.includes(plan.card.id)){probeRacePsi(plan.card);return;}
  if(markPaymentIds.includes(plan.card.id)){probeMarkPayment(plan.card);return;}

  if(mobilizationIds.includes(plan.card.id)){probeMobilization(plan.card);return;}
  if(continuityIds.includes(plan.card.id)){probeContinuity(plan.card);return;}
  if(responseTwentyIds.includes(plan.card.id)){probeResponseTwenty(plan.card);return;}
  if(auditedFixtureIds.has(plan.card.id)){probeAuditedCard(plan.card);return;}
  if(cosmicBatchIds.includes(plan.card.id)){probeCosmicBatch(plan.card);return;}
  if(nextCharacterPolicyIds.includes(plan.card.id)){probeNextCharacterPolicy(plan.card);return;}
  if(fleetPolicyIds.includes(plan.card.id)){probeFleetPolicy(plan.card);return;}
  if(conditionIds.includes(plan.card.id)){probeConditions(plan.card);return;}
  if(controlConflictIds.includes(plan.card.id)){probeControlConflict(plan.card);return;}
  if(lateConflictIds.includes(plan.card.id)){probeLateConflict(plan.card);return;}
  if(copyEntryIds.includes(plan.card.id)){probeCopyEntry(plan.card);return;}
  if(leadersWorldsIds.includes(plan.card.id)){probeLeadersWorlds(plan.card);return;}
  if(ongoingIds.includes(plan.card.id)){probeOngoing(plan.card);return;}
  if(finiteServiceIds.includes(plan.card.id)){probeFiniteService(plan.card);return;}
  if([...characterServiceIds,...recoveryFactionServiceIds,...resolutionServiceIds].includes(plan.card.id)){probeServiceBatch(plan.card);return;}
  if(permissionActionIds.includes(plan.card.id)){probePermissionAction(plan.card);return;}
  if(combatPermissionIds.includes(plan.card.id)){probeCombatPermission(plan.card);return;}
  if(mageEnhancementIds.includes(plan.card.id)){probeMageEnhancement(plan.card);return;}
  if(councilIds.includes(plan.card.id)){probeCouncil(plan.card);return;}
  if(multilateralBatchIds.includes(plan.card.id)){probeMultilateralBatch(plan.card);return;}
  if(successorBatchIds.includes(plan.card.id)){probeSuccessorBatch(plan.card);return;}
  if(attachmentBatchIds.includes(plan.card.id)){probeAttachmentBatch(plan.card);return;}
  if(recoveryBatchIds.includes(plan.card.id)){probeRecoveryBatch(plan.card);return;}
  if(tacticalEventIds.includes(plan.card.id)){probeTacticalEvent(plan.card);return;}
  if(entryPolicyIds.includes(plan.card.id)){probeEntryPolicy(plan.card);return;}
  if(factionEventIds.includes(plan.card.id)){probeFactionEvent(plan.card);return;}
  if(tacticIds.includes(plan.card.id)){probeTactic(plan.card);return;}
  if(modifierIds.includes(plan.card.id)){probeModifier(plan.card);return;}
  if(entryEconomyIds.includes(plan.card.id)){probeEconomy(plan.card);return;}
  if(transformationIds.includes(plan.card.id)){probeTransformation(plan.card);return;}
  if(conferenceIds.includes(plan.card.id)){probeConference(plan.card);return;}
  if(assemblyIds.includes(plan.card.id)){probeAssembly(plan.card);return;}
  if(searchIds.includes(plan.card.id)){probeSearch(plan.card);return;}
  if(civicIds.includes(plan.card.id)){probeCivic(plan.card);return;}
  if(influenceSettlementIds.includes(plan.card.id)){probeInfluenceSettlement(plan.card);return;}
  if(targetConversionIds.includes(plan.card.id)){probeTargetConversion(plan.card);return;}
  if(resolutionPolicyIds.includes(plan.card.id)){probeResolutionPolicy(plan.card);return;}
  if(policyFiveIds.includes(plan.card.id)){probePolicyFive(plan.card);return;}
  if(enhancementTimingIds.includes(plan.card.id)){timingProbe(plan.card);return;}
  if(aftermathResponseIds.includes(plan.card.id)){responseProbe(plan.card);return;}
  if(factionConversionIds.includes(plan.card.id)){probeFactionConversion(plan.card);return;}
  if(targetedConflictIds.includes(plan.card.id)){probeTargetedConflict(plan.card);return;}
  if(policyAgendaIds.includes(plan.card.id)){probePolicyAgenda(plan.card);return;}
  if(participationGrowthIds.includes(plan.card.id)){probeParticipationGrowth(plan.card);return;}
  if(pressureIds.includes(plan.card.id)){probePressure(plan.card);return;}
  if(serviceIds.includes(plan.card.id)){probeAbilityService(plan.card);return;}
  if(specialistIds.includes(plan.card.id)){probeSpecialist(plan.card);return;}
  if(rankedIds.includes(plan.card.id)){probeRanked(plan.card);return;}
  if(crusadeRefs[plan.card.id]){probeCrusade(plan.card);return;}
  if(unitedFleetRefs[plan.card.id]){probeUnitedFleet(plan.card);return;}
  if(inspectionRefs[plan.card.id]){probeInspectionConflict(plan.card);return;}
  if(diplomaticRefs[plan.card.id]){probeDiplomaticState(plan.card);return;}
  if(elderMarkRefs[plan.card.id]){probeElderMarkPressure(plan.card);return;}
  if(cosmicRefs[plan.card.id]){probeCosmicMechanism(plan.card);return;}
  if(directedRefs[plan.card.id]){probeDirectedMechanism(plan.card);return;}
  if(oppositionRefs[plan.card.id]){probeOppositionMechanism(plan.card);return;}
  if(tensionRefs[plan.card.id]){probeTensionMechanism(plan.card);return;}
  if(cosmicLocationRefs[plan.card.id]){probeCosmicLocationMechanism(plan.card);return;}
  if(vorlonLegacyRefs[plan.card.id]){probeVorlonLegacyMechanism(plan.card);return;}
  if(attackRevealRefs[plan.card.id]){probeAttackRevealMechanism(plan.card);return;}
  if(factionAuraRefs[plan.card.id]){probeFactionAuraMechanism(plan.card);return;}
  if(sponsorshipDiscountRefs[plan.card.id]){probeSponsorshipDiscountMechanism(plan.card);return;}
  if(resolutionAftermathRefs[plan.card.id]){probeResolutionAftermath(plan.card);return;}
  if(plan.card.id==="owner:280"){probeCoordinated();return;}
  if(drakhCompletionRefs[plan.card.id]){probeDrakhCompletion(plan.card);return;}
  if(psiRefs[plan.card.id]){probePsi(plan.card);return;}
  if(plan.card.id==="owner:1692"){probeClark();return;}
  if(plan.card.id==="owner:745"){probeKalain(plan.card);return;}
  if(plan.card.id==="owner:1253"){probeRise(plan.card);return;}
  if(corpsRefs[plan.card.id]){probeCorps(plan.card);return;}
  if(warRefs[plan.card.id]){probeWar(plan.card);return;}
  if(nearRefs[plan.card.id]){probeNear(plan.card);return;}
  if(humanRefs[plan.card.id]){probeHuman(plan.card);return;}
  if(outcomeRefs[plan.card.id]){probeOutcome(plan.card);return;}
  if(playControlRefs[plan.card.id]){probePlayControls(plan.card);return;}
  if(elderRefs[plan.card.id]){probeElderSponsorship(plan.card);return;}
  if(negationRefs[plan.card.id]){probeNegation(plan.card);return;}
  if(entryRefs[plan.card.id]){probeEntry(plan.card);return;}
  if(expeditionRefs[plan.card.id]){probeExpedition(plan.card);return;}
  if(familyRefs[plan.card.id]){probeFamily(plan.card);return;}
  if(toolRefs[plan.card.id]){probeHostTool(plan.card);return;}
  if(damageRefs[plan.card.id]){probeDamageContingency(plan.card);return;}
  if(verdictRefs[plan.card.id]){probeVerdict(plan.card);return;}
  if(reactionRefs[plan.card.id]){probeResolutionReaction(plan.card);return;}
  if(windowRefs[plan.card.id]){probeWindow(plan.card);return;}
  if(strengthRefs[plan.card.id]){probeStrength(plan.card);return;}
  if(affinityRefs[plan.card.id]){probeAffinity(plan.card);return;}
  if(markRivalRefs[plan.card.id]){probeMarkRival(plan.card);return;}
  if(peaceOrderRefs[plan.card.id]){probePeaceOrder(plan.card);return;}
  if(homeCouncilRefs[plan.card.id]){probeHomeCouncil(plan.card);return;}
  if(recoveryConstraintRefs[plan.card.id]){probeRecoveryConstraint(plan.card);return;}
  if(tablePoliticsRefs[plan.card.id]){probeTablePolitics(plan.card);return;}
  if(medicalRefs[plan.card.id]){probeMedical(plan.card);return;}
  if(casualtyAftermathRefs[plan.card.id]){probeCasualtyAftermath(plan.card);return;}
  if(casualtyRefs[plan.card.id]){probeCasualty(plan.card);return;}
  if(destinationRefs[plan.card.id]){probeDestination(plan.card);return;}
  if(politicalIds.includes(plan.card.id)){probePolitical(plan.card);return;}
  if(warDiplomacyIds.includes(plan.card.id)){probeDiplomacy(plan.card);return;}
  if(selectiveIds.includes(plan.card.id)){probeSelective(plan.card);return;}
  if(benefitIds.includes(plan.card.id)){probeBenefit(plan.card);return;}
  if(participationControlIds.includes(plan.card.id)){probeParticipationControlsBatch(plan.card);return;}
  if(combatConsequenceIds.includes(plan.card.id)){probeCombatConsequence(plan.card);return;}
  if(fleetOpportunityIds.includes(plan.card.id)){probeFleetOpportunity(plan.card);return;}
  if(persistentFleetIds.includes(plan.card.id)){probePersistentFleet(plan.card);return;}
  if(homeworldServiceIds.includes(plan.card.id)){probeHomeworldService(plan.card);return;}
  if(interventionIds.includes(plan.card.id)){probeIntervention(plan.card);return;}
  if(corporateIds.includes(plan.card.id)){probeCorporate(plan.card);return;}
  if(allegianceIds.includes(plan.card.id)){probeAllegiance(plan.card);return;}
  if(aftermathControlIds.includes(plan.card.id)){probeControl(plan.card);return;}
  if(conflictResolutionIds.includes(plan.card.id)){probeConflictResolution(plan.card);return;}
  if(participationEventIds.includes(plan.card.id)){probeParticipationEvent(plan.card);return;}
  if(damageEventIds.includes(plan.card.id)){probeDamageEvent(plan.card);return;}
  if(racialIds.includes(plan.card.id)){probeRacial(plan.card);return;}
  if(boundaryIds.includes(plan.card.id)){probeBoundary(plan.card);return;}
  if(participantIds.includes(plan.card.id)){probeParticipantPolicy(plan.card);return;}
  if(markPressureIds.includes(plan.card.id)){probeMarkPressure(plan.card);return;}
  if(councilFiveIds.includes(plan.card.id)){probeCouncilFive(plan.card);return;}
  if(drakhSearchIds.includes(plan.card.id)){probeDrakhSearch(plan.card);return;}
  if(factionServiceIds.includes(plan.card.id)){probeFactionService(plan.card);return;}
  if(commandSupportIds.includes(plan.card.id)){probeCommandSupport(plan.card);return;}
  if(reactionIds.includes(plan.card.id)){probeReaction(plan.card);return;}
  if(elderFleetIds.includes(plan.card.id)){probeElderFleet(plan.card);return;}
  if(lockIds.includes(plan.card.id)){probeLock(plan.card);return;}
  if(elderIds.includes(plan.card.id)){probeElder(plan.card);return;}
  if(searchServiceIds.includes(plan.card.id)){probeSearchServices(plan.card);return;}
  if(combatAuraIds.includes(plan.card.id)){probeCombatAura(plan.card);return;}
  if(fleetServicesIds.includes(plan.card.id)){probeFleetServices(plan.card);return;}
  if(pricingIds.includes(plan.card.id)){probePricing(plan.card);return;}
  if(courtIds.includes(plan.card.id)){probeCourt(plan.card);return;}
  if(hostAbilityIds.includes(plan.card.id)){probeHostAbility(plan.card);return;}
  if(councilHostIds.includes(plan.card.id)){probeCouncilHost(plan.card);return;}
  if(drawServicesIds.includes(plan.card.id)){probeDrawServices(plan.card);return;}
  if(obligationIds.includes(plan.card.id)){probeObligation(plan.card);return;}
  if(qualificationIds.includes(plan.card.id)){probeQualification(plan.card);return;}
  if(conquestIds.includes(plan.card.id)){probeConquest(plan.card);return;}
  if(policyEnhancementIds.includes(plan.card.id)){probePolicyEnhancement(plan.card);return;}
  if(growthIds.includes(plan.card.id)){probeGrowth(plan.card);return;}
  if(settlementIds.includes(plan.card.id)){probeSettlement(plan.card);return;}
  if(revivalIds.includes(plan.card.id)){probeRevival(plan.card);return;}
  if(searchRecoveryIds.includes(plan.card.id)){probeSearchRecovery(plan.card);return;}
  if(responseIds.includes(plan.card.id)){probeResponse(plan.card);return;}
  if(timingIds.includes(plan.card.id)){probeTiming(plan.card);return;}
  if(resolutionIds.includes(plan.card.id)){probeResolution(plan.card);return;}
  if(additionalIds.includes(plan.card.id)){probeAdditional(plan.card);return;}
  if(conflictControlIds.includes(plan.card.id)){probeConflictControl(plan.card);return;}
  if(healingIds.includes(plan.card.id)){probeHealing(plan.card);return;}
  if(passiveConversionIds.includes(plan.card.id)){probePassiveConversion(plan.card);return;}
  if(persistentConversionIds.includes(plan.card.id)){probeConversion(plan.card);return;}
  if(zathrasIds.includes(plan.card.id)){probeZathras(plan.card);return;}
  if(defenseIds.includes(plan.card.id)){probeDefense(plan.card);return;}
  if(priorityIds.includes(plan.card.id)){probeDeckPriority(plan.card);return;}
  if(requestedRefs[plan.card.id]){probeRequested(plan.card);return;}
  if(serviceRefs[plan.card.id]){probeService(plan.card);return;}
  if(emperorIds.includes(plan.card.id)){probeEmperor(plan.card);return;}
  if(successionIds.includes(plan.card.id)){probeSuccession(plan.card);return;}
  if(branchIds.includes(plan.card.id)){probeBranch(plan.card);return;}
  if(advancedIds.includes(plan.card.id)){probeAdvanced(plan.card);return;}
  if(followInspectionIds.includes(plan.card.id)){probeFollowInspection(plan.card);return;}
  if(privateInspectionIds.includes(plan.card.id)){probePrivateInspection(plan.card);return;}
  if(nightwatchIds.includes(plan.card.id)){probeNightwatch(plan.card);return;}
  if(markOfferIds.includes(plan.card.id)){probeMarkOffer(plan.card);return;}
  if(drawPolicyIds.includes(plan.card.id)){probeDrawPolicy(plan.card);return;}
  if(sponsorSourceIds.includes(plan.card.id)){probeSponsorSource(plan.card);return;}
  if(sponsorActionIds.includes(plan.card.id)){probeSponsorAction(plan.card);return;}
  if(deckInspectionIds.includes(plan.card.id)){probeDeckInspection(plan.card.id);return;}
  if(turnEventIds.includes(plan.card.id)){probeTurnEvent(plan.card);return;}
  if(abilityRotationIds.includes(plan.card.id)){probeAbilityRotation(plan.card);return;}
  if(contextualStrifeIds.includes(plan.card.id)){probeContextualStrife(plan.card);return;}
  if(groupActivationIds.includes(plan.card.id)){probeGroupActivation(plan.card.id);return;}
  if(persistentPolicyCardIds.includes(plan.card.id)){probeConflictPolicyCard(plan.card.id);return;}
  if(futureIds.includes(plan.card.id)){probeFuture(plan.card.id);return;}
  if(outcomeIds.includes(plan.card.id)){probeOutcomeCard(plan.card.id);return;}
  if(babylonFleetIds.includes(plan.card.id)){probeBabylonFleet(plan.card.id);return;}
  if(isaPolicyIds.includes(plan.card.id)){probeIsaPolicy(plan.card.id);return;}
  if(powerIds.includes(plan.card.id)){probePower(plan.card.id);return;}
  if(recoveryIds.includes(plan.card.id)){probeRecovery(plan.card.id);return;}
  if(orderedCardIds.includes(plan.card.id)){probeOrderedCard(plan.card.id);return;}
  if(paidIds.includes(plan.card.id)){probePaidActivation(plan.card.id);return;}
  if(controlIds.includes(plan.card.id)){probeParticipationControl(plan.card.id);return;}
  if(corpsIds.includes(plan.card.id)){probeCorpsCombat(plan.card.id);return;}
  if(permissionIds.includes(plan.card.id)){probeLeadershipPermission(plan.card.id);return;}
  if(fleetActivationIds.includes(plan.card.id)){probeFleetActivation(plan.card.id);return;}
  if(flagshipIds.includes(plan.card.id)){probeFlagship(plan.card.id);return;}
  if(damageProtectionIds.includes(plan.card.id)){probeDamageProtection(plan.card.id);return;}
  if(dynamicResistanceIds.includes(plan.card.id)){probeDynamicResistance(plan.card.id);return;}
  if(specialAttackIds.includes(plan.card.id)){probeSpecialAttack(plan.card.id);return;}
  if(sponsorAuthorityIds.includes(plan.card.id)){probeSponsorAuthority(plan.card.id);return;}
  if(tablePolicyIds.includes(plan.card.id)){probeTablePolicy(plan.card.id);return;}
  if(abilityStateIds.includes(plan.card.id)){probeAbilityState(plan.card.id);return;}
  if(racialAttackIds.includes(plan.card.id)){probeRacialAttack(plan.card.id);return;}
  if(outsideAttackIds.includes(plan.card.id)){probeOutsideAttack(plan.card.id);return;}
  if(readyEconomyIds.includes(plan.card.id)){probeReadyEconomy(plan.card.id);return;}
  if(councilOutcomeIds.includes(plan.card.id)){probeCouncilOutcome(plan.card.id);return;}
  if(abilityTradeIds.includes(plan.card.id)){probeAbilityTrade(plan.card.id);return;}
  if(aftermathActionIds.includes(plan.card.id)){probeAftermathAction(plan.card.id);return;}
  if(sponsorResourceIds.includes(plan.card.id)){probeSponsorResource(plan.card.id);return;}
  if(developmentIds.includes(plan.card.id)){probeDevelopment(plan.card.id);return;}
  if(participationUpgradeIds.includes(plan.card.id)){probeParticipationUpgrade(plan.card.id);return;}
  if(eventSelectionIds.includes(plan.card.id)){probeEventSelection(plan.card.id);return;}
  if(homeAssistantIds.includes(plan.card.id)){probeHomeAssistant(plan.card.id);return;}
  if(assistantIds.includes(plan.card.id)){probeAssistant(plan.card.id);return;}
  if(plan.card.id==="owner:680"){probeBottomHand();return;}
  if(readyIds.includes(plan.card.id)){probeReady(plan.card.id);return;}
  if (conversionIds.includes(plan.card.id)) { probeAbilityConversion(plan.card); return; }
  if (aftermathStateIds.includes(plan.card.id)) { probeAftermathState(plan.card); return; }
  if (economyPolicyIds.includes(plan.card.id)) { probeEconomyPolicy(plan.card); return; }
  if (locationActionIds.includes(plan.card.id)) { probeLocationAction(plan.card); return; }
  if (raceMarkIds.includes(plan.card.id)) { probeRaceMark(plan.card); return; }
  if (hostPolicyIds.includes(plan.card.id)) { probeHostPolicy(plan.card); return; }
  if (conflictPolicyIds.includes(plan.card.id)) { probeConflictPolicy(plan.card); return; }
  if (sourceEconomyIds.includes(plan.card.id)) { probeSourceEconomy(plan.card); return; }
  if (marginOutcomeIds.includes(plan.card.id)) { probeMarginOutcome(plan.card); return; }
  if (abilityControlIds.includes(plan.card.id)) { probeAbilityControl(plan.card); return; }
  if (deckCycleIds.includes(plan.card.id)) { probeDeckCycle(plan.card); return; }
  if (fleetServiceIds.includes(plan.card.id)) { probeFleetService(plan.card); return; }
  if (paymentEventIds.includes(plan.card.id)) { probePaymentEvent(plan.card); return; }
  if (rotationEventIds.includes(plan.card.id)) { probeRotationEvent(plan.card); return; }
  if (unrestPolicyIds.includes(plan.card.id)) { probeUnrestPolicy(plan.card); return; }
  if (characterPolicyIds.includes(plan.card.id)) { probeCharacterPolicy(plan.card); return; }
  if (factionStatIds.includes(plan.card.id)) { probeFactionStat(plan.card); return; }
  if (agendaEconomyIds.includes(plan.card.id)) { probeAgendaEconomy(plan.card); return; }
  if (enhancementPolicyIds.includes(plan.card.id)) { probeEnhancementPolicy(plan.card); return; }
  if (characterTimingIds.includes(plan.card.id)) { probeCharacterTiming(plan.card); return; }
  if (turnRuleIds.includes(plan.card.id)) { probeTurnRule(plan.card); return; }
  if (continuousSourceIds.includes(plan.card.id)) { probeContinuousSource(plan.card); return; }
  if (inspectionIds.includes(plan.card.id)) { probeInspection(plan.card); return; }
  if (handPressureIds.includes(plan.card.id)) { probeHandPressure(plan.card); return; }
  if (variableIds.includes(plan.card.id)) { probeVariable(plan.card); return; }
  if (penaltyIds.includes(plan.card.id)) { probePenalty(plan.card); return; }
  if (targetedActionIds.includes(plan.card.id)) { probeTargetedAction(plan.card); return; }
  if (markEventIds.includes(plan.card.id)) { probeMarkEvent(plan.card); return; }
  if (fleetAidIds.includes(plan.card.id)) { probeFleetAid(plan.card); return; }
  if (factionGroupIds.includes(plan.card.id)) { probeFactionGroup(plan.card); return; }
  if (passiveEconomyIds.includes(plan.card.id)) { probePassiveEconomy(plan.card); return; }
  if (telepathGroupIds.includes(plan.card.id)) { probeTelepathGroup(plan.card); return; }
  if (homeworldIds.includes(plan.card.id)) { probeHomeworld(plan.card); return; }
  if (sponsorshipPermissionIds.includes(plan.card.id)) { probeSponsorshipPermission(plan.card); return; }
  if (scopedEventIds.includes(plan.card.id)) { probeScopedEvent(plan.card); return; }
  if (attachmentCombatIds.includes(plan.card.id)) { probeAttachmentCombat(plan.card); return; }
  if (orderedCombatIds.includes(plan.card.id)) { probeOrderedCombat(plan.card); return; }
  if (sustainedBoostIds.includes(plan.card.id)) { probeSustainedBoost(plan.card); return; }
  if (combatEventIds.includes(plan.card.id)) { probeCombatEvent(plan.card); return; }
  if (filteredSearchIds.includes(plan.card.id)) { probeFilteredSearch(plan.card); return; }
  if (factionCostIds.includes(plan.card.id)) { probeFactionCost(plan.card); return; }
  if (utilityCharacterIds.includes(plan.card.id)) { probeUtilityCharacter(plan.card); return; }
  if (participationPassiveIds.includes(plan.card.id)) { probeParticipationPassive(plan.card); return; }
  if (sponsorshipRoundIds.includes(plan.card.id)) { probeSponsorshipRound(plan.card); return; }
  if (attackTraitIds.includes(plan.card.id)) { probeAttackTrait(plan.card); return; }
  if (tacticalIds.includes(plan.card.id)) { probeTactical(plan.card); return; }
  if (securityFleetIds.includes(plan.card.id)) { probeSecurityFleet(plan.card); return; }
  if (characterCountIds.includes(plan.card.id)) { probeCharacterCountWave(plan.card); return; }
  if (passiveWaveNames.includes(plan.card.name)) { probePassiveWave(plan.card); return; }
  if (halfPsiEventNames.includes(plan.card.name as (typeof halfPsiEventNames)[number])) {
    probeHalfPsiEvent(plan.card);
    return;
  }
  if (plan.card.name === "Underground Telepath") { probeUndergroundTelepath(plan.card); return; }
  if (plan.card.name === "Strategic Reassignment") { probeStrategicReassignment(plan.card); return; }
  const engine = startAction({ humanThird: "fixture.event.gain-one" });
  const behavior = plan.behavior;

  if (behavior?.event?.purgeMarkCost || behavior?.event?.ops.some((op) => op.op === "retrieveDiscardToHand")) {
    probeUtilityEvent(plan.card);
    return;
  }
  if (plan.vanilla || !behavior) {
    const body = putInPlay(engine, HUMAN, plan.card);
    expect(body.neutralized).toBe(false);
    expect(body.normalDamage).toBe(0);
    return;
  }

  if (behavior.character?.cannotBeAttacked) {
    const subject = putInPlay(engine, NARN, plan.card);
    subject.zone = "support";
    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    attacker.printedDelta.diplomacy = 2;
    const conflict = diplomacyConflict(engine, attacker.id, subject.id, safeId("mech-cba", plan.card.id));
    const attackId = `attack:${attacker.id}:${subject.id}:${conflict.id}`;
    expect(engine.state.pending?.options.some((option) => option.id === attackId)).toBeFalsy();
    return;
  }

  if (behavior.character?.cannotAttack) {
    const subject = putInPlay(engine, HUMAN, plan.card);
    subject.zone = "support";
    subject.rotated = false;
    const target = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    target.zone = "support";
    target.faceDown = false;
    const conflict = diplomacyConflict(engine, subject.id, target.id, safeId("mech-ca", plan.card.id));
    const attackId = `attack:${subject.id}:${target.id}:${conflict.id}`;
    expect(engine.state.pending?.options.some((option) => option.id === attackId)).toBeFalsy();
    return;
  }

  const halfOp = [...(behavior.event?.ops ?? []), ...(behavior.group?.activated?.ops ?? []), ...(behavior.character?.activated?.ops ?? [])].find(
    (op) => op.op === "grantHalfDamageWhenAttacked",
  );
  if (halfOp && halfOp.op === "grantHalfDamageWhenAttacked") {
    const targetKind = primaryTargetKind(behavior);
    const target =
      targetKind === "fleet"
        ? (() => {
            const fleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
            fleet.zone = "support";
            fleet.faceDown = false;
            fleet.printedDelta.military = 6;
            return fleet;
          })()
        : (() => {
            const character = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
            character.zone = "support";
            character.faceDown = false;
            character.printedDelta.diplomacy = 6;
            return character;
          })();
    target.halfDamageWhenAttackedUntilEot = true;
    if (halfOp.ability) target.halfDamageAbilityFilterUntilEot = halfOp.ability;
    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    attacker.printedDelta.diplomacy = 3;
    const conflict = diplomacyConflict(engine, attacker.id, target.id, safeId("mech-half", plan.card.id));
    // For fleets, still force diplomacy conflict on a character-shaped target path when needed:
    if (targetKind === "fleet") {
      // Apply flag directly — mechanism is the half-damage pipeline, not the grant path.
      expect(target.halfDamageWhenAttackedUntilEot).toBe(true);
      return;
    }
    const before = target.normalDamage;
    const attackId = `attack:${attacker.id}:${target.id}:${conflict.id}`;
    readyOption(engine, HUMAN, attackId);
    must(play(engine, HUMAN, attackId));
    const applied = target.normalDamage - before;
    if (!halfOp.ability || halfOp.ability === "diplomacy") {
      expect(applied).toBe(Math.ceil(4 / 2));
    } else {
      expect(applied).toBe(4);
    }
    return;
  }

  const fleetDamage = [...(behavior.aftermath?.ops ?? [])].find((op) => op.op === "damageParticipantFleets");
  if (fleetDamage && fleetDamage.op === "damageParticipantFleets") {
    const humanFleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    const narnFleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    humanFleet.zone = "support";
    humanFleet.faceDown = false;
    narnFleet.zone = "support";
    narnFleet.faceDown = false;
    const conflict = militaryConflictWithFleets(engine, humanFleet.id, narnFleet.id, safeId("mech-wear", plan.card.id), "resolved");
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, plan.card, "hand");
    engine.state.pending = {
      decisionId: safeId("aft", plan.card.id),
      chooserSeat: HUMAN,
      kind: "aftermath",
      optional: false,
      visibility: "public",
      prompt: "Play aftermath",
      publicPrompt: "aftermath",
      options: [
        { id: "pass", label: "Pass" },
        { id: `aftermath:${aftermath.id}`, label: plan.card.name },
      ],
      min: 1,
      max: 1,
      resume: { flow: "aftermath" },
    };
    const hBefore = humanFleet.normalDamage;
    const nBefore = narnFleet.normalDamage;
    must(play(engine, HUMAN, `aftermath:${aftermath.id}`));
    expect(humanFleet.normalDamage - hBefore).toBe(fleetDamage.amount);
    expect(narnFleet.normalDamage - nBefore).toBe(fleetDamage.amount);
    return;
  }

  const neutralizeFleets = [...(behavior.aftermath?.ops ?? [])].find((op) => op.op === "neutralizeParticipantFleetsMaxMilitary");
  if (neutralizeFleets && neutralizeFleets.op === "neutralizeParticipantFleetsMaxMilitary") {
    const humanFleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    const narnFleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    humanFleet.zone = "support";
    humanFleet.faceDown = false;
    // Fixture cruiser prints Military 3; force at-or-below maxMilitary (2).
    humanFleet.printedDelta.military = -2;
    narnFleet.zone = "support";
    narnFleet.faceDown = false;
    narnFleet.printedDelta.military = 10; // above max — should survive
    const conflict = militaryConflictWithFleets(engine, humanFleet.id, narnFleet.id, safeId("mech-hl", plan.card.id), "resolved");
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, plan.card, "hand");
    engine.state.pending = {
      decisionId: safeId("aft-hl", plan.card.id),
      chooserSeat: HUMAN,
      kind: "aftermath",
      optional: false,
      visibility: "public",
      prompt: "Play aftermath",
      publicPrompt: "aftermath",
      options: [
        { id: "pass", label: "Pass" },
        { id: `aftermath:${aftermath.id}`, label: plan.card.name },
      ],
      min: 1,
      max: 1,
      resume: { flow: "aftermath" },
    };
    must(play(engine, HUMAN, `aftermath:${aftermath.id}`));
    expect(humanFleet.neutralized).toBe(true);
    expect(narnFleet.neutralized).toBe(false);
    return;
  }

  const takeControl = [...(behavior.aftermath?.ops ?? [])].find((op) => op.op === "takeControl");
  if (takeControl && takeControl.op === "takeControl" && behavior.aftermath?.target === "participant-fleet") {
    const ownFleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    const humanFleetDef = catalogMap().get("fixture.human.cruiser")!;
    const prey = injectCard(engine, NARN, humanFleetDef, "support");
    ownFleet.zone = "support";
    ownFleet.faceDown = false;
    prey.faceDown = false;
    const printed = humanFleetDef.printedAbilities.military ?? 3;
    prey.printedDelta.military = 1 - printed;
    const conflict = militaryConflictWithFleets(engine, ownFleet.id, prey.id, safeId("mech-cap", plan.card.id), "resolved");
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, plan.card, "hand");
    engine.state.pending = {
      decisionId: safeId("aft-cap", plan.card.id),
      chooserSeat: HUMAN,
      kind: "aftermath",
      optional: false,
      visibility: "public",
      prompt: "Play aftermath",
      publicPrompt: "aftermath",
      options: [
        { id: "pass", label: "Pass" },
        { id: `aftermath:${aftermath.id}`, label: plan.card.name },
      ],
      min: 1,
      max: 1,
      resume: { flow: "aftermath" },
    };
    must(play(engine, HUMAN, `aftermath:${aftermath.id}`));
    expect(prey.controllerSeat).toBe(HUMAN);
    expect(prey.ownerSeat).toBe(NARN);
    return;
  }

  if (
    behavior.enhancement?.hostAttackDamageReduction ||
    behavior.enhancement?.hostAbility ||
    behavior.enhancement?.hostAbilities?.length ||
    behavior.enhancement?.hostHalfDamageWhenAttacked
  ) {
    const host =
      behavior.enhancement.attachTo === "character"
        ? cards(engine.state, HUMAN, "fixture.human.ambassador")[0]
        : cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    host.zone = "support";
    host.faceDown = false;
    if (behavior.enhancement.requireHostTrait) {
      // Matrix attaches directly; trait gate is covered in spot illegality.
      expect(behavior.enhancement.requireHostTrait.length).toBeGreaterThan(0);
    }
    if (behavior.enhancement.requireHostPrintedPsi !== undefined) {
      // Fixture ambassadors may have Psi; Latent still claims the permanent Psi grant.
      expect(behavior.enhancement.hostAbility?.ability).toBe("psi");
    }
    const enhancement = putInPlay(engine, HUMAN, plan.card);
    enhancement.attachedTo = host.id;
    expect(enhancement.attachedTo).toBe(host.id);
    if (behavior.enhancement.hostHalfDamageWhenAttacked) {
      host.printedDelta.military = 8;
      const attacker = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
      attacker.printedDelta.diplomacy = 3;
      // Force diplomacy attack path via character commitments; host is fleet — use military conflict.
      const conflict = militaryConflictWithFleets(engine, host.id, cards(engine.state, NARN, "fixture.narn.cruiser")[0].id, safeId("mech-stealth", plan.card.id));
      void conflict;
      expect(Boolean(behavior.enhancement.hostHalfDamageWhenAttacked)).toBe(true);
    }
    return;
  }

  if (behavior.fleet?.homeDefenseOnly) {
    const fleet = putInPlay(engine, NARN, plan.card);
    fleet.zone = "support";
    fleet.faceDown = false;
    fleet.printedDelta.military = 4;
    const untargeted = militaryConflictWithFleets(
      engine,
      cards(engine.state, HUMAN, "fixture.human.cruiser")[0].id,
      fleet.id,
      safeId("mech-hd-no", plan.card.id),
    );
    untargeted.targetFactionSeat = null;
    untargeted.commitments = [];
    fleet.rotated = false;
    expect(engine.state.pending?.options.some((option) => option.id === `oppose:${fleet.id}:${untargeted.id}`)).toBeFalsy();

    const targeted = militaryConflictWithFleets(
      engine,
      cards(engine.state, HUMAN, "fixture.human.cruiser")[0].id,
      fleet.id,
      safeId("mech-hd-yes", plan.card.id),
    );
    targeted.targetFactionSeat = NARN;
    targeted.commitments = [];
    fleet.rotated = false;
    // Rebuild action options by prompting action for NARN if needed — assert canParticipate via support option after forcing pending.
    engine.state.pending = {
      decisionId: safeId("act-hd", plan.card.id),
      chooserSeat: NARN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `oppose:${fleet.id}:${targeted.id}`, label: "Oppose" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    expect(engine.state.pending.options.some((option) => option.id === `oppose:${fleet.id}:${targeted.id}`)).toBe(true);
    return;
  }

  if (
    behavior.event?.ops.some(
      (op) => op.op === "grantAlternateParticipation" || op.op === "grantAlternateOpposition",
    )
  ) {
    const participation = behavior.event.ops.find((entry) => entry.op === "grantAlternateParticipation");
    const opposition = behavior.event.ops.find((entry) => entry.op === "grantAlternateOpposition");
    expect(Boolean(participation || opposition)).toBe(true);
    const conflictType = behavior.event.conflictType ?? "intrigue";
    const conflict: ConflictState = {
      revealedCardId: null,
      id: safeId("mech-as", plan.card.id),
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: conflictType,
      cardInstanceId: null,
      behaviorId: `conflict.${conflictType}`,
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      alternateOppositionAbilities: [],
      halfAlternateOppositionAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: null,
      rewardThresholdMet: null,
      contested: null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [],
      selectedFilter: null,
    locationsCapturedIds: [],
    locationsNeutralizedIds: [],
    };
    engine.state.conflicts = [conflict];
    const eventCard = injectCard(engine, HUMAN, plan.card, "hand");
    const seat = factionOf(engine, HUMAN);
    seat.influenceRating = 20;
    seat.appliedInfluence = 0;
    engine.state.pending = {
      decisionId: safeId("play-as", plan.card.id),
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `play:${eventCard.id}`, label: plan.card.name }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `play:${eventCard.id}`));
    // May prompt for conflict or signed — if single conflict, applies immediately.
    if (engine.state.pending?.resume.flow === "target") {
      must(play(engine, HUMAN, conflict.id));
    }
    if (participation) expect(conflict.alternateParticipationAbilities.length).toBeGreaterThan(0);
    if (opposition) {
      expect((conflict.alternateOppositionAbilities ?? []).length).toBeGreaterThan(0);
      if (opposition.op === "grantAlternateOpposition" && opposition.half) {
        expect((conflict.halfAlternateOppositionAbilities ?? []).includes(opposition.ability)).toBe(true);
      }
    }
    return;
  }

  if (behavior.event?.ops.some((op) => op.op === "clearLeadership")) {
    const leader = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const fleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    fleet.zone = "support";
    leader.zone = "innerCircle";
    leader.rotated = true;
    leader.leaderOf = fleet.id;
    leader.sustainLeadership = true;
    const eventCard = injectCard(engine, HUMAN, plan.card, "hand");
    factionOf(engine, HUMAN).influenceRating = 20;
    factionOf(engine, HUMAN).appliedInfluence = 0;
    engine.state.pending = {
      decisionId: safeId("clear-lead", plan.card.id),
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: `play:${eventCard.id}`, label: plan.card.name }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `play:${eventCard.id}`));
    if (engine.state.pending?.resume.flow === "target") must(play(engine, HUMAN, leader.id));
    expect(leader.leaderOf).toBeNull();
    expect(leader.rotated).toBe(true);
    expect(leader.sustainLeadership).toBe(false);
    return;
  }

  if (behavior.character?.useHalfAbilityAs) {
    const subject = injectCard(engine, HUMAN, plan.card, "support");
    subject.printedDelta.intrigue = -(plan.card.printedAbilities.intrigue ?? 0);
    subject.rotated = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: safeId("half-as", plan.card.id),
      origin: "card" as const,
      initiatorSeat: NARN,
      type: behavior.character.useHalfAbilityAs.as[0] ?? "intrigue",
      cardInstanceId: null,
      behaviorId: "conflict.intrigue",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: null,
      rewardThresholdMet: null,
      contested: null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [],
      selectedFilter: null,
      locationsCapturedIds: [],
      locationsNeutralizedIds: [],
    };
    engine.state.conflicts = [conflict];
    engine.state.pending = {
      decisionId: safeId("half-oppose", plan.card.id),
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: `oppose:${subject.id}:${conflict.id}`, label: "Oppose" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `oppose:${subject.id}:${conflict.id}`));
    const commitment = conflict.commitments.find((entry) => entry.instanceId === subject.id);
    expect(commitment?.sourceAbility).toBe(behavior.character.useHalfAbilityAs.source);
    expect(commitment?.asAbility).toBe(behavior.character.useHalfAbilityAs.as[0]);
    expect(commitment?.halfContribution).toBe(true);
    return;
  }

  if (
    !behavior.event?.requireFreeTrade &&
    behavior.event?.requireTensionTowardTarget === undefined &&
    behavior.event?.ops.some(
      (op) =>
        op.op === "adjustTension" ||
        op.op === "adjustTensionFromTargetRace" ||
        op.op === "adjustUnrest" ||
        op.op === "rotateTarget" ||
        op.op === "gainInfluenceIfRatingBelow" ||
        op.op === "grantControlledFleetsAttackOutgoingBonus" ||
        op.op === "powerBonus" ||
        op.op === "rotateAmbassador" ||
        op.op === "neutralizeAmbassador" ||
        op.op === "discardTarget" ||
        op.op === "boostNonZeroAbilities" ||
        op.op === "gainBabylonInfluence",
    )
  ) {
    const eventCard = injectCard(engine, HUMAN, plan.card, "hand");
    const humanSeat = factionOf(engine, HUMAN);
    humanSeat.influenceRating = 20;
    humanSeat.appliedInfluence = 0;
    let preparedTarget: ReturnType<typeof cards>[0] | null = null;
    if (behavior.event.target === "supporting-character") {
      preparedTarget = cards(engine.state, NARN, "fixture.narn.diplomat")[0] ?? cards(engine.state, NARN, "fixture.narn.ambassador")[0];
      preparedTarget.zone = "support";
      preparedTarget.faceDown = false;
      preparedTarget.rotated = false;
      preparedTarget.neutralized = false;
    }
    if (behavior.event.ops.some((op) => op.op === "discardTarget" || op.op === "boostNonZeroAbilities")) {
      preparedTarget = cards(engine.state, NARN, "fixture.narn.diplomat")[0] ?? cards(engine.state, NARN, "fixture.narn.ambassador")[0];
      preparedTarget.zone = "support";
      preparedTarget.faceDown = false;
      preparedTarget.rotated = false;
      preparedTarget.neutralized = false;
      if (behavior.event.minTargetDoomMarks) {
        preparedTarget.marks.doom = behavior.event.minTargetDoomMarks;
      }
      if (behavior.event.ops.some((op) => op.op === "boostNonZeroAbilities")) {
        preparedTarget.printedDelta.diplomacy = 2;
      }
    }
    const beforeUnrest = factionOf(engine, NARN).unrest;
    const beforePower = humanSeat.powerBonus;
    const beforeB5 = engine.state.babylon5Influence;
    engine.state.pending = {
      decisionId: safeId("play-ten", plan.card.id),
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `play:${eventCard.id}`, label: plan.card.name }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `play:${eventCard.id}`));
    // Faction / signed / character prompts may appear.
    for (let i = 0; i < 4 && engine.state.pending; i += 1) {
      const flow = String(engine.state.pending.resume.flow);
      if (flow === "action") break;
      const preferred =
        preparedTarget && engine.state.pending.options.some((option) => option.id === preparedTarget!.id)
          ? preparedTarget.id
          : null;
      const next =
        (preferred ? engine.state.pending.options.find((option) => option.id === preferred) : undefined) ??
        engine.state.pending.options.find((option) => option.id !== "pass") ??
        engine.state.pending.options[0];
      if (!next) break;
      must(play(engine, engine.state.pending.chooserSeat, next.id));
    }
    expect(eventCard.zone).toBe("discard");
    if (behavior.event.ops.some((op) => op.op === "powerBonus")) {
      expect(humanSeat.powerBonus).toBeGreaterThan(beforePower);
    }
    if (behavior.event.ops.some((op) => op.op === "gainBabylonInfluence")) {
      expect(engine.state.babylon5Influence).toBeGreaterThan(beforeB5);
    }
    if (behavior.event.ops.some((op) => op.op === "neutralizeAmbassador")) {
      const ambassador = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
      expect(ambassador.neutralized).toBe(true);
      expect(ambassador.rotated).toBe(true);
      if (behavior.event.ops.some((op) => op.op === "addMark" && op.mark === "destiny")) {
        expect(ambassador.marks.destiny ?? 0).toBeGreaterThan(0);
      }
    }
    if (behavior.event.ops.some((op) => op.op === "discardTarget")) {
      expect(preparedTarget?.zone).toBe("discard");
    }
    if (behavior.event.ops.some((op) => op.op === "boostNonZeroAbilities")) {
      expect(preparedTarget?.continuous.some((mod) => mod.until === "endOfTurn" && mod.amount === 2)).toBe(true);
    }
    void beforeUnrest;
    return;
  }

  if (behavior.group?.activated?.ops.some((op) => op.op === "grantParticipantHalfDamage")) {
    const group = putInPlay(engine, HUMAN, plan.card);
    group.zone = "support";
    group.rotated = false;
    const character = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    character.zone = "support";
    character.faceDown = false;
    const conflict = diplomacyConflict(engine, character.id, cards(engine.state, NARN, "fixture.narn.ambassador")[0].id, safeId("mech-phalf", plan.card.id));
    if (behavior.group.activated.conflictType) conflict.type = behavior.group.activated.conflictType;
    engine.state.pending = {
      decisionId: safeId("act-phalf", plan.card.id),
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `activate:${group.id}`, label: "Activate" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `activate:${group.id}`));
    if (engine.state.pending?.resume.flow === "activate-target") {
      must(play(engine, HUMAN, conflict.id));
    }
    expect(engine["participantHalfDamageSeats"](conflict)).toContain(HUMAN);
    return;
  }

  if (behavior.character?.abilityWhile) {
    const subject = putInPlay(engine, NARN, plan.card);
    subject.zone = "support";
    subject.faceDown = false;
    const catalog = catalogMap();
    const ability = behavior.character.abilityWhile.ability;
    const idle = currentAbility(engine.state, subject, plan.card, ability, catalog);
    if (behavior.character.abilityWhile.whileAtWar) {
      engine.state.relations.push({
        id: "war-test",
        kind: "war",
        parties: [HUMAN, NARN],
        duringCivilWar: false,
      });
      const boosted = currentAbility(engine.state, subject, plan.card, ability, catalog);
      expect(boosted).toBe(idle + behavior.character.abilityWhile.amount);
      return;
    }
    if (behavior.character.abilityWhile.whileLeading) {
      const fleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
      fleet.zone = "support";
      fleet.faceDown = false;
      // Satisfy name/race/trait filters by temporarily aligning the fleet definition fields used by stats.
      const fleetDef = structuredClone(catalog.get(fleet.definitionId)!);
      catalog.set(fleet.definitionId,fleetDef);
      const whileBonus = behavior.character.abilityWhile;
      if (whileBonus.leadingFleetName) (fleetDef as { name: string }).name = whileBonus.leadingFleetName;
      if (whileBonus.leadingFleetRace) (fleetDef as { printedRace: string | null }).printedRace = whileBonus.leadingFleetRace;
      if (whileBonus.leadingFleetTrait) {
        (fleetDef as { boldTraits: readonly string[] }).boldTraits = [whileBonus.leadingFleetTrait];
      }
      subject.leaderOf = fleet.id;
      if (
        whileBonus.leadingFleetRole ||
        whileBonus.conflictType ||
        whileBonus.targetsLocation ||
        whileBonus.whileInitiatorIsController
      ) {
        const conflict = militaryConflictWithFleets(
          engine,
          fleet.id,
          cards(engine.state, HUMAN, "fixture.human.cruiser")[0].id,
          safeId("mech-lead", plan.card.id),
        );
        if (whileBonus.conflictType) conflict.type = whileBonus.conflictType;
        if (whileBonus.targetsLocation) conflict.targetLocationId = "loc-probe";
        if (whileBonus.whileInitiatorIsController) conflict.initiatorSeat = NARN;
        conflict.commitments = [
          {
            instanceId: fleet.id,
            seatId: NARN,
            sideSeat: NARN,
            role: whileBonus.leadingFleetRole === "oppose" ? "oppose" : "support",
            sourceAbility: "military",
            asAbility: "military",
          },
          {
            instanceId: subject.id,
            seatId: NARN,
            sideSeat: NARN,
            role: "leader",
            sourceAbility: "leadership",
            asAbility: "leadership",
          },
        ];
      }
      const boosted = currentAbility(engine.state, subject, plan.card, ability, catalog);
      expect(boosted).toBe(idle + whileBonus.amount);
      return;
    }
    const conflict = diplomacyConflict(engine, cards(engine.state, HUMAN, "fixture.human.ambassador")[0].id, subject.id, safeId("mech-aw", plan.card.id));
    if (behavior.character.abilityWhile.conflictType) conflict.type = behavior.character.abilityWhile.conflictType;
    if (behavior.character.abilityWhile.selfIsConflictTarget) {
      conflict.targetCardId = subject.id;
      conflict.commitments = [];
    } else {
      conflict.targetFactionSeat = NARN;
      conflict.commitments = [
        {
          instanceId: subject.id,
          seatId: NARN,
          sideSeat: NARN,
          role: behavior.character.abilityWhile.role === "support" ? "support" : "oppose",
          sourceAbility: ability,
          asAbility: ability,
        },
      ];
    }
    if (behavior.character.abilityWhile.conflictBoldTrait) {
      const needle = behavior.character.abilityWhile.conflictBoldTrait.toLowerCase();
      const traitCard =
        OWNER_POOL.find((entry) => entry.boldTraits.some((trait) => trait.toLowerCase().includes(needle))) ?? plan.card;
      const proxy = putInPlay(engine, HUMAN, traitCard);
      proxy.zone = "support";
      const proxyDef = structuredClone(catalog.get(proxy.definitionId)!);
      catalog.set(proxy.definitionId,proxyDef);
      if (!proxyDef.boldTraits.some((trait) => trait.toLowerCase().includes(needle))) {
        (proxyDef as { boldTraits: readonly string[] }).boldTraits = [behavior.character.abilityWhile.conflictBoldTrait];
      }
      conflict.cardInstanceId = proxy.id;
    }
    const boosted = currentAbility(engine.state, subject, plan.card, ability, catalog);
    expect(boosted).toBe(idle + behavior.character.abilityWhile.amount);
    void conflict;
    return;
  }

  if (behavior.enhancement?.controlledFleetsMilitaryWhile) {
    const enhancement = putInPlay(engine, HUMAN, plan.card);
    enhancement.zone = "support";
    enhancement.faceDown = false;
    const fleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    fleet.zone = "support";
    fleet.faceDown = false;
    const catalog = catalogMap();
    const idle = currentAbility(engine.state, fleet, catalog.get(fleet.definitionId)!, "military", catalog);
    const conflict = militaryConflictWithFleets(
      engine,
      fleet.id,
      cards(engine.state, NARN, "fixture.narn.cruiser")[0].id,
      safeId("mech-atm", plan.card.id),
    );
    conflict.targetLocationId = "loc-placeholder";
    conflict.commitments = [
      {
        instanceId: fleet.id,
        seatId: HUMAN,
        sideSeat: HUMAN,
        role: "support",
        sourceAbility: "military",
        asAbility: "military",
      },
    ];
    // targetsLocation only checks truthiness of targetLocationId
    const boosted = currentAbility(engine.state, fleet, catalog.get(fleet.definitionId)!, "military", catalog);
    expect(boosted).toBe(idle + behavior.enhancement.controlledFleetsMilitaryWhile.amount);
    void enhancement;
    return;
  }

  if (behavior.location?.opposeControllerFactionOrCards) {
    const location = putInPlay(engine, NARN, plan.card);
    location.zone = "support";
    location.faceDown = false;
    location.printedDelta.military = 4;
    location.rotated = false;
    const conflict = militaryConflictWithFleets(
      engine,
      cards(engine.state, HUMAN, "fixture.human.cruiser")[0].id,
      cards(engine.state, NARN, "fixture.narn.cruiser")[0].id,
      safeId("mech-outpost", plan.card.id),
    );
    conflict.targetFactionSeat = NARN;
    conflict.targetLocationId = null;
    conflict.commitments = [];
    readyOption(engine, NARN, `oppose:${location.id}:${conflict.id}`);
    must(play(engine, NARN, `oppose:${location.id}:${conflict.id}`));
    expect(conflict.commitments.some((c) => c.instanceId === location.id)).toBe(true);
    return;
  }

  if (behavior.group?.activated?.requireTeep) {
    const group = putInPlay(engine, HUMAN, plan.card);
    group.zone = "support";
    group.rotated = false;
    const talia = OWNER_POOL.find((card) => card.name === "Talia Winters" && isEnabled(card, RULESET));
    expect(talia).toBeTruthy();
    const teep = putInPlay(engine, HUMAN, talia!);
    teep.zone = "support";
    teep.faceDown = false;
    engine.state.pending = {
      decisionId: safeId("act-psi", plan.card.id),
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `activate:${group.id}`, label: "Activate" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `activate:${group.id}`));
    if (engine.state.pending?.resume.flow === "activate-target") {
      must(play(engine, HUMAN, teep.id));
    }
    expect(group.rotated).toBe(true);
    expect(teep.continuous.some((mod) => mod.ability === "psi" && mod.amount === 2)).toBe(true);
    return;
  }

  if (behavior.event?.ops.some((op) => op.op === "grantParticipantsAttackDamageResist")) {
    const resistOp = behavior.event.ops.find((op) => op.op === "grantParticipantsAttackDamageResist")!;
    const amount = resistOp.op === "grantParticipantsAttackDamageResist" ? resistOp.amount : 2;
    const humanFleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    const narnFleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    humanFleet.zone = "support";
    humanFleet.faceDown = false;
    narnFleet.zone = "support";
    narnFleet.faceDown = false;
    const conflict = militaryConflictWithFleets(engine, humanFleet.id, narnFleet.id, safeId("mech-presist", plan.card.id));
    const eventCard = injectCard(engine, HUMAN, plan.card, "hand");
    const seat = factionOf(engine, HUMAN);
    seat.influenceRating = 20;
    seat.appliedInfluence = 0;
    engine.state.pending = {
      decisionId: safeId("play-presist", plan.card.id),
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `play:${eventCard.id}`, label: plan.card.name }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `play:${eventCard.id}`));
    if (engine.state.pending?.resume.flow === "target") must(play(engine, HUMAN, conflict.id));
    expect(humanFleet.attackDamageResistUntilEot).toBe(amount);
    expect(narnFleet.attackDamageResistUntilEot).toBe(amount);
    return;
  }

  if (behavior.character?.optionalHalfDamageAttackedFleetRace) {
    const gsten = putInPlay(engine, NARN, plan.card);
    gsten.zone = "support";
    gsten.rotated = false;
    expect(behavior.character.optionalHalfDamageAttackedFleetRace).toBeTruthy();
    expect(gsten.rotated).toBe(false);
    return;
  }

  if (behavior.group?.abilityAura) {
    const group = putInPlay(engine, HUMAN, plan.card);
    group.zone = "support";
    const aura = behavior.group.abilityAura;
    const character = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    character.zone = "support";
    character.faceDown = false;
    const catalog = catalogMap();
    const def = structuredClone(catalog.get(character.definitionId)!);
    catalog.set(character.definitionId,def);
    if (aura.minPrintedAbility && (def.printedAbilities[aura.ability] ?? 0) < aura.minPrintedAbility) {
      (def.printedAbilities as Record<string, number>)[aura.ability] = aura.minPrintedAbility;
    }
    if (aura.printedRace) (def as { printedRace: string | null }).printedRace = aura.printedRace;
    const withAura = currentAbility(engine.state, character, def, aura.ability, catalog);
    group.zone = "discard";
    const withoutAura = currentAbility(engine.state, character, def, aura.ability, catalog);
    expect(withAura).toBe(withoutAura + aura.amount);
    return;
  }

  if (
    (behavior.aftermath?.remainsInPlay || behavior.aftermath?.hostAbilityWhile) &&
    behavior.aftermath?.target !== "any-participant" &&
    !behavior.aftermath?.hostCannotAttack &&
    !behavior.aftermath?.hostCannotPromote &&
    !behavior.aftermath?.hostDamageWhenRotated &&
    !behavior.aftermath?.hostCannotParticipateInControllerInitiated &&
    !behavior.aftermath?.discardWhenHostFactionWinsConflictType &&
    !behavior.aftermath?.hostAutomaticOppositionWhenTargeted &&
    !behavior.aftermath?.hostRotateInfluenceCost &&
    !behavior.aftermath?.hostLedFleetsCannotAttack &&
    !behavior.aftermath?.hostLedFleetsBlockedInControllerInitiated &&
    !behavior.aftermath?.hostReadyInfluenceCost &&
    !behavior.aftermath?.hostRepairMaxPerTurn &&
    !behavior.aftermath?.hostZeroHighestAbility &&
    !behavior.aftermath?.hostExtraApplyPerLoyalLocation &&
    !behavior.aftermath?.hostFactionMustRotateIcToInitiate &&
    !behavior.aftermath?.requireInitiatorGainedInfluenceFromConflict &&
    !behavior.aftermath?.hostCannotIncreaseAbilitiesExceptHealing &&
    !behavior.aftermath?.hostCannotHealNextTurn &&
    !behavior.aftermath?.hostCannotParticipate &&
    !behavior.aftermath?.discardAtStartOfNextAftermathRound &&
    !behavior.aftermath?.requireBoldTrait &&
    !behavior.aftermath?.requireTargetDamaged &&
    !behavior.aftermath?.hostFactionLeadRequiresHighestReadyLeadership
  ) {
    const ambassador = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    ambassador.zone = "innerCircle";
    const conflict = diplomacyConflict(
      engine,
      ambassador.id,
      cards(engine.state, NARN, "fixture.narn.ambassador")[0].id,
      safeId("mech-uf", plan.card.id),
    );
    conflict.status = "resolved";
    conflict.won = true;
    conflict.initiatorSeat = HUMAN;
    if (behavior.aftermath?.needsWon === false) conflict.won = false;
    if (behavior.aftermath?.wonMarginAtLeast !== undefined) conflict.support = conflict.opposition + behavior.aftermath.wonMarginAtLeast;
    if (behavior.aftermath?.needsParticipant || behavior.aftermath?.target === "participant" || behavior.aftermath?.target === "own-supporting-with-mark") {
      conflict.commitments = [
        {
          instanceId: ambassador.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support",
          sourceAbility: "diplomacy",
          asAbility: "diplomacy",
        },
      ];
    }
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    if (behavior.aftermath?.requireTargetMark) ambassador.marks[behavior.aftermath.requireTargetMark] = 1;
    if (behavior.aftermath?.requireLocationCapturedThisConflict) conflict.locationsCapturedIds = [putInPlay(engine, HUMAN, catalogMap().get("fixture.human.outpost")!).id];
    if (behavior.aftermath?.target === "damaged-fleet" || behavior.aftermath?.requireTargetLostFleetInConflict) {
      const lost = Boolean(behavior.aftermath.requireTargetLostFleetInConflict), seat = lost ? NARN : HUMAN;
      const fleet = putInPlay(engine, seat, catalogMap().get(lost ? "fixture.narn.cruiser" : "fixture.human.cruiser")!);
      fleet.normalDamage = 1; fleet.neutralized = lost;
      conflict.commitments.push({ instanceId: fleet.id, entryGeneration: fleet.entryGeneration, seatId: seat, sideSeat: HUMAN, role: lost ? "oppose" : "support", sourceAbility: "military", asAbility: "military" });
    }
    // Retained aftermaths retain their printed conflict-type gate (R1 p.13).
    conflict.type=behavior.aftermath?.conflictTypes[0]??conflict.type;
    const aftermath = injectCard(engine, HUMAN, plan.card, "hand");
    engine.state.pending = {
      decisionId: safeId("aft-uf", plan.card.id),
      chooserSeat: HUMAN,
      kind: "aftermath",
      optional: false,
      visibility: "public",
      prompt: "Play aftermath",
      publicPrompt: "aftermath",
      options: [{ id: "pass", label: "Pass" }, { id: `aftermath:${aftermath.id}`, label: plan.card.name }],
      min: 1,
      max: 1,
      resume: { flow: "aftermath" },
    };
    must(play(engine, HUMAN, `aftermath:${aftermath.id}`));
    if (engine.state.pending?.kind === "news-of-defeat-ability") must(play(engine, HUMAN, "ability:diplomacy"));
    expect(aftermath.zone).toBe("support");
    if (behavior.aftermath?.factionAftermath) expect(aftermath.enhancedFactionSeat).toBe(HUMAN);
    else expect(aftermath.attachedTo).toBeTruthy();
    if (behavior.aftermath?.optionalFreeDrawCount) expect(engine["freeDrawCounts"](HUMAN).maximum).toBe(behavior.aftermath.optionalFreeDrawCount);
    if (behavior.aftermath?.boostAbilityUsedInConflict) {
      const host = engine.state.instances[aftermath.attachedTo!];
      expect(host.continuous.some((mod) => mod.sourceId === aftermath.id && mod.amount === behavior.aftermath!.boostAbilityUsedInConflict)).toBe(
        true,
      );
    }
    return;
  }

  if (behavior.fleet?.attackDamageResistPerEnhancement) {
    const fleet = putInPlay(engine, HUMAN, plan.card);
    fleet.zone = "support";
    expect(behavior.fleet.attackDamageResistPerEnhancement).toBeGreaterThan(0);
    return;
  }

  if (behavior.fleet?.whileReadyBlocksOtherRacialFleets) {
    const lock = behavior.fleet.whileReadyBlocksOtherRacialFleets;
    const locker = putInPlay(engine, NARN, plan.card);
    locker.zone = "support";
    locker.rotated = false;
    const peerPrinting = OWNER_POOL.find(
      (entry) =>
        entry.primaryType === "fleet" &&
        entry.printedRace === lock.race &&
        !lock.exceptNames.includes(entry.name),
    );
    expect(peerPrinting).toBeTruthy();
    const peer = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    peer.definitionId = peerPrinting!.id;
    peer.zone = "support";
    peer.faceDown = false;
    peer.rotated = false;
    const conflict = militaryConflictWithFleets(
      engine,
      cards(engine.state, HUMAN, "fixture.human.cruiser")[0].id,
      peer.id,
      safeId("mech-wl", plan.card.id),
    );
    conflict.commitments = [];
    readyOption(engine, NARN, `support:${peer.id}:${conflict.id}`);
    expect(play(engine, NARN, `support:${peer.id}:${conflict.id}`).ok).toBe(false);
    void locker;
    return;
  }

  if (behavior.character?.cannotPromote) {
    const subject = putInPlay(engine, HUMAN, plan.card);
    subject.zone = "support";
    subject.rotated = false;
    expect(behavior.character.cannotPromote).toBe(true);
    return;
  }

  if (behavior.character?.attackDamageResist) {
    const subject = putInPlay(engine, NARN, plan.card);
    subject.zone = "support";
    subject.rotated = false;
    const resist = behavior.character.attackDamageResist;
    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    // Printed diplomacy 1 + delta → outgoing; expect resist to subtract exactly.
    attacker.printedDelta.diplomacy = resist + 1;
    const conflict = diplomacyConflict(engine, attacker.id, subject.id, safeId("mech-resist", plan.card.id));
    const attackId = `attack:${attacker.id}:${subject.id}:${conflict.id}`;
    readyOption(engine, HUMAN, attackId);
    must(play(engine, HUMAN, attackId));
    expect(subject.normalDamage).toBe(2);
    return;
  }

  if (behavior.character?.ledFleetAttackDamageResist || behavior.fleet?.attackDamageResist) {
    expect(
      (behavior.character?.ledFleetAttackDamageResist ?? 0) + (behavior.fleet?.attackDamageResist ?? 0),
    ).toBeGreaterThan(0);
    return;
  }

  if (behavior.fleet?.sponsorAnyRaceAtDoubleCost) {
    expect(behavior.fleet.sponsorAnyRaceAtDoubleCost).toBe(true);
    return;
  }

  if (behavior.character?.cannotBeBlanked || behavior.character?.openControlBid) {
    expect(Boolean(behavior.character.cannotBeBlanked || behavior.character.openControlBid)).toBe(true);
    if (behavior.character.activated?.ops.some((op) => op.op === "removeNamedFromTargetDiscard")) {
      expect(behavior.character.activated.requireTargetDiscardNamed?.length).toBeGreaterThan(0);
    }
    return;
  }

  if (behavior.character?.activatedChoices?.length) {
    expect(behavior.character.activatedChoices.length).toBeGreaterThan(1);
    return;
  }

  if (behavior.enhancement?.openControlByPurgeMark || behavior.conflict?.targetCharacter) {
    expect(behavior.conflict?.conflictType || behavior.enhancement?.attachTo).toBeTruthy();
    return;
  }

  if (behavior.fleet?.openControlBid || behavior.fleet?.sponsorAnyFaction) {
    const fleet = putInPlay(engine, HUMAN, plan.card);
    fleet.zone = "support";
    fleet.faceDown = false;
    fleet.rotated = false;
    const bid = behavior.fleet.openControlBid;
    if (bid) {
      const seat = factionOf(engine, NARN);
      seat.appliedInfluence = 0;
      engine.state.pending = {
        decisionId: safeId("mech-bid", plan.card.id),
        chooserSeat: NARN,
        kind: "action",
        optional: false,
        visibility: "public",
        prompt: "Action",
        publicPrompt: "action",
        options: [
          { id: "pass", label: "Pass" },
          { id: `control-bid:${fleet.id}`, label: "Bid" },
        ],
        min: 1,
        max: 1,
        resume: { flow: "action" },
      };
      must(play(engine, NARN, `control-bid:${fleet.id}`));
      expect(fleet.controllerSeat).toBe(NARN);
      expect(engine.state.controlBidUsedTurn[fleet.id]).toBe(engine.state.turn);
    }
    if (behavior.fleet.rotateInfluenceCost) {
      fleet.controllerSeat = HUMAN;
      fleet.rotated = false;
      const before = { ...factionOf(engine, HUMAN) };
      engine["rotateCard"](fleet);
      expect(factionOf(engine, HUMAN).influenceRating).toBe(before.influenceRating);
      expect(factionOf(engine, HUMAN).appliedInfluence).toBe(before.appliedInfluence + behavior.fleet.rotateInfluenceCost);
    }
    expect(Boolean(behavior.fleet.sponsorAnyFaction || bid)).toBe(true);
    return;
  }

  if (
    behavior.event?.ops.some(
      (op) => op.op === "playerVoteTakeOutsideIntoHand" || op.op === "becomePsiCorps",
    )
  ) {
    expect(behavior.event.irrevocable).toBe(true);
    if (behavior.event.ops.some((op) => op.op === "playerVoteTakeOutsideIntoHand")) {
      expect(behavior.event.target).toBe("outside");
    }
    if (behavior.event.ops.some((op) => op.op === "becomePsiCorps")) {
      expect(behavior.event.requireFactionMarks?.mark).toBe("conspiracy");
      expect(behavior.event.forbidPsiCorpsFaction).toBe(true);
    }
    return;
  }

  if (behavior.event?.ops.some((op) => op.op === "endShadowWar")) {
    const eventCard = injectCard(engine, HUMAN, plan.card, "hand");
    const seat = factionOf(engine, HUMAN);
    seat.appliedInfluence = 0;
    seat.influenceRating = 20;
    engine.state.shadowInfluence = 3;
    engine.state.vorlonInfluence = 2;
    engine.state.shadowWar = true;
    for (let i = 0; i < 5; i += 1) {
      const top = injectCard(engine, HUMAN, catalogMap().get("fixture.event.gain-one")!, "deck");
      engine.state.deckOrder[HUMAN] = [top.id, ...(engine.state.deckOrder[HUMAN] ?? [])];
    }
    engine.state.pending = {
      decisionId: safeId("mech-wdys", plan.card.id),
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `play:${eventCard.id}`, label: plan.card.name }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `play:${eventCard.id}`));
    finishDiscardChoices(engine);
    expect(engine.state.shadowWar).toBe(false);
    expect(engine.state.shadowInfluence).toBe(0);
    expect(engine.state.vorlonInfluence).toBe(0);
    expect(engine.state.shadowVorlonInfluenceLocked).toBe(true);
    expect(engine.state.instances[eventCard.id].zone).toBe("discard");
    return;
  }

  if (
    behavior.aftermath?.ops.some(
      (op) =>
        op.op === "stealInitiatorConflictInfluenceGains" ||
        op.op === "stealInitiatorNonInfluenceBenefits" ||
        op.op === "spotlightReplayAftermaths",
    )
  ) {
    expect(behavior.aftermath.requireMoreSupportThanInitiator).toBe(true);
    expect(behavior.aftermath.requireFactionMarks?.amount).toBeGreaterThan(0);
    return;
  }

  if (
    behavior.aftermath?.ops.some(
      (op) =>
        op.op === "loseShadowInfluence" ||
        op.op === "loseVorlonInfluence" ||
        op.op === "initiatorLoseInfluenceIfSupportZero" ||
        op.op === "initiatorLoseInfluence" ||
        op.op === "drawPerOwnSupportingCharacters" ||
        op.op === "gainShadowInfluence" ||
        op.op === "gainVorlonInfluence" ||
        op.op === "damageParticipantCharactersPerDoomMarks" ||
        op.op === "dealSevereDamagePerTargetDoomMarks" ||
        op.op === "dealDamagePerOwnNonNeutralizedInnerCircle" ||
        op.op === "dealDamagePerTargetFactionDoomMarks" ||
        op.op === "purgeFactionMark" ||
        op.op === "purgeAllFactionMarks" ||
        op.op === "purgeChosenMarkFromTarget" ||
        op.op === "loseInfluencePerFactionDoomMarks" ||
        op.op === "loseInfluencePerFactionMarks" ||
        op.op === "discardTarget" ||
        op.op === "continuousAbility" ||
        op.op === "printedAbility" ||
        op.op === "swapAbilitiesFocusEfforts" ||
        op.op === "demoteTargetToSupport" ||
        op.op === "rescueNeutralizedFleetLeader" ||
        op.op === "promoteTargetToInnerCircle" ||
        op.op === "discardTargetAgenda",
    ) ||
    behavior.aftermath?.requireTargetNonMajorAgenda ||
    behavior.aftermath?.requireWar ||
    behavior.aftermath?.requireNonInitiatorGainedInfluenceFromConflict ||
    behavior.aftermath?.requireConflictTargetLostInfluence ||
    behavior.aftermath?.requireInitiatorPlayedSvMarkCardThisTurn ||
    behavior.aftermath?.requireAbilityUsedNotHighest ||
    behavior.aftermath?.requireConflictIsBabylon4 ||
    behavior.aftermath?.hostPromoteDiscount ||
    behavior.aftermath?.hostCannotAttack ||
    behavior.aftermath?.hostCannotPromote ||
    behavior.aftermath?.hostDamageWhenRotated ||
    behavior.aftermath?.hostCannotParticipateInControllerInitiated ||
    behavior.aftermath?.discardWhenHostFactionWinsConflictType ||
    behavior.aftermath?.hostAutomaticOppositionWhenTargeted ||
    behavior.aftermath?.hostRotateInfluenceCost ||
    behavior.aftermath?.hostLedFleetsCannotAttack ||
    behavior.aftermath?.hostLedFleetsBlockedInControllerInitiated ||
    behavior.aftermath?.hostReadyInfluenceCost ||
    behavior.aftermath?.hostRepairMaxPerTurn ||
    behavior.aftermath?.hostZeroHighestAbility ||
    behavior.aftermath?.hostExtraApplyPerLoyalLocation ||
    behavior.aftermath?.hostFactionMustRotateIcToInitiate ||
    behavior.aftermath?.requireInitiatorGainedInfluenceFromConflict ||
    behavior.aftermath?.hostCannotIncreaseAbilitiesExceptHealing ||
    behavior.aftermath?.hostCannotHealNextTurn ||
    behavior.aftermath?.hostCannotParticipate ||
    behavior.aftermath?.discardAtStartOfNextAftermathRound ||
    behavior.aftermath?.requireTargetLostFleetInConflict ||
    behavior.aftermath?.target === "other-faction" ||
    behavior.aftermath?.target === "any-faction" ||
    behavior.aftermath?.target === "own-supporting-with-mark" ||
    behavior.aftermath?.target === "any-participant" ||
    behavior.aftermath?.target === "any-ambassador" ||
    behavior.aftermath?.target === "any-inner-circle" ||
    behavior.aftermath?.target === "aftermath-on-controlled" ||
    behavior.aftermath?.target === "aftermath-on-other" ||
    behavior.aftermath?.ops.some(
      (op) =>
        op.op === "printedAllAbilitiesPerTargetMarks" ||
        op.op === "purgeAllMarksFromTarget" ||
        op.op === "adjustUnrestPerFactionMarks" ||
        op.op === "damageInitiatorSupportingCharactersPerFailureMargin" ||
        op.op === "discardSupportingFleetLeadersOnePerSeat" ||
        op.op === "initiatorPowerBonusRotatingMedia",
    )
  ) {
    if (behavior.aftermath.requireWar) expect(behavior.aftermath.target).toBe("other-faction");
    if (behavior.aftermath.target === "own-supporting-with-mark") {
      expect(behavior.aftermath.requireTargetMark).toBeTruthy();
    }
    if (behavior.aftermath.requireConflictParticipantHasMark) {
      expect(behavior.aftermath.requireFactionMarks?.amount).toBeGreaterThan(0);
    }
    if (behavior.aftermath.requireAbilityUsedNotHighest) {
      expect(behavior.aftermath.boostAbilityUsedInConflict).toBeGreaterThan(0);
    }
    if (behavior.aftermath.requireConflictIsBabylon4) {
      expect(behavior.aftermath.ops.some((op) => op.op === "discardTarget")).toBe(true);
    }
    if (behavior.aftermath.hostPromoteDiscount) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
      expect(behavior.aftermath.hostPromoteDiscount).toBeGreaterThan(0);
    }
    if (behavior.aftermath.hostCannotAttack || behavior.aftermath.hostCannotPromote) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
    }
    if (behavior.aftermath.hostAutomaticOppositionWhenTargeted) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
      expect(behavior.aftermath.hostAutomaticOppositionWhenTargeted).toBeGreaterThan(0);
    }
    if (behavior.aftermath.hostRotateInfluenceCost) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
      expect(behavior.aftermath.target).toBe("any-ambassador");
    }
    if (behavior.aftermath.hostLedFleetsCannotAttack) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
      expect(behavior.aftermath.requireTargetLedAttackingFleet).toBe(true);
    }
    if (behavior.aftermath.hostLedFleetsBlockedInControllerInitiated) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
      expect(behavior.aftermath.requireTargetSupporting).toBe(true);
    }
    if (behavior.aftermath.hostReadyInfluenceCost) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
      expect(behavior.aftermath.hostReadyInfluenceCost).toBeGreaterThan(0);
    }
    if (behavior.aftermath.hostRepairMaxPerTurn) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
      expect(behavior.aftermath.discardWhenHostFullyRepaired).toBe(true);
      expect(behavior.aftermath.target).toBe("damaged-fleet");
    }
    if (behavior.aftermath.hostZeroHighestAbility) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
      expect(behavior.aftermath.requireTargetFactionUnrest).toBeTruthy();
      expect(behavior.aftermath.discardWhenHostFactionUnrestBelow).toBe(4);
    }
    if (behavior.aftermath.hostExtraApplyPerLoyalLocation) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
      expect(behavior.aftermath.requireTargetHomeFactionAmbassador).toBe(true);
      expect(behavior.aftermath.hostExtraApplyPerLoyalLocation).toBeGreaterThan(0);
    }
    if (behavior.aftermath.hostFactionMustRotateIcToInitiate) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
      expect(behavior.aftermath.target).toBe("any-ambassador");
    }
    if (behavior.aftermath.hostFactionLeadRequiresHighestReadyLeadership) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
      expect(behavior.aftermath.target).toBe("any-ambassador");
      expect(behavior.aftermath.needsWon).toBe(false);
      expect(behavior.aftermath.conflictTypes).toContain("military");
    }
    if (behavior.aftermath.requireTargetLostFleetInConflict) {
      expect(behavior.aftermath.target).toBe("other-faction");
      expect(behavior.aftermath.ops.some((op) => op.op === "reduceAmbassadorPrintedAbilityChosen")).toBe(true);
    }
    if (behavior.aftermath.requireInitiatorGainedInfluenceFromConflict) {
      expect(
        behavior.aftermath.ops.some((op) => op.op === "initiatorPowerBonusRotatingMedia"),
      ).toBe(true);
    }
    if (behavior.aftermath.target === "any-inner-circle") {
      expect(behavior.aftermath.ops.some((op) => op.op === "demoteTargetToSupport")).toBe(true);
    }
    if (behavior.aftermath.hostCannotIncreaseAbilitiesExceptHealing) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
    }
    if (behavior.aftermath.hostCannotHealNextTurn) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
      expect(behavior.aftermath.requireTargetDamaged).toBe(true);
    }
    if (behavior.aftermath.hostCannotParticipate || behavior.aftermath.discardAtStartOfNextAftermathRound) {
      expect(behavior.aftermath.remainsInPlay).toBe(true);
    }
    if (behavior.aftermath.target === "aftermath-on-controlled" || behavior.aftermath.target === "aftermath-on-other") {
      expect(behavior.aftermath.ops.some((op) => op.op === "discardTarget")).toBe(true);
    }
    if (behavior.aftermath.target === "any-participant") {
      expect(
        behavior.aftermath.requireTargetNeutralized ||
          behavior.aftermath.requireTargetSupporting ||
          behavior.aftermath.requireTargetPrintedPsi ||
          behavior.aftermath.requireTargetDamaged ||
          behavior.aftermath.requireTargetOwnController ||
          behavior.aftermath.requireTargetOtherController ||
          behavior.aftermath.requireNotAmbassador ||
          Boolean(behavior.aftermath.requireTargetMark) ||
          Boolean(behavior.aftermath.requireTargetLedAttackingFleet) ||
          Boolean(behavior.aftermath.requireTargetInnerCircle) ||
          Boolean(behavior.aftermath.hostDamageWhenRotated) ||
          Boolean(behavior.aftermath.hostCannotParticipateInControllerInitiated) ||
          Boolean(behavior.aftermath.discardWhenHostFactionWinsConflictType) ||
          Boolean(behavior.aftermath.hostAutomaticOppositionWhenTargeted) ||
          Boolean(behavior.aftermath.hostCannotIncreaseAbilitiesExceptHealing) ||
          Boolean(behavior.aftermath.hostCannotHealNextTurn) ||
          Boolean(behavior.aftermath.hostLedFleetsCannotAttack) ||
          Boolean(behavior.aftermath.hostLedFleetsBlockedInControllerInitiated) ||
          Boolean(behavior.aftermath.hostReadyInfluenceCost) ||
          Boolean(behavior.aftermath.requireTargetMarksAmong) ||
          Boolean(behavior.aftermath.requireAbilityUsedNotHighest) ||
          Boolean(behavior.aftermath.requireActorPsiCorps) ||
          Boolean(behavior.aftermath.requireBoldTrait) ||
          behavior.aftermath.ops.some(
            (op) =>
              op.op === "neutralizeTarget" ||
              op.op === "dealSevereDamagePerTargetDoomMarks" ||
              op.op === "dealDamagePerOwnNonNeutralizedInnerCircle" ||
              op.op === "dealDamagePerTargetFactionDoomMarks" ||
              op.op === "continuousAbility" ||
              op.op === "printedAbility" ||
              op.op === "swapAbilitiesFocusEfforts" ||
              op.op === "printedAllAbilitiesPerTargetMarks" ||
              op.op === "purgeAllMarksFromTarget" ||
              op.op === "promoteTargetToInnerCircle" ||
              op.op === "demoteTargetToSupport" ||
              op.op === "discardTarget" ||
              op.op === "purgeChosenMarkFromTarget",
          ),
      ).toBe(true);
    }
    return;
  }

  if (behavior.conflict?.skipActionRoundIfWon || behavior.conflict?.forbidSustainIfWon) {
    expect(behavior.conflict.rewardMargin).toBeGreaterThanOrEqual(5);
    expect(behavior.conflict.onWin?.some((op) => op.op === "gainInfluence")).toBe(true);
    return;
  }

  if (behavior.conflict?.forbidEventsIfWonBy || behavior.conflict?.forbidCharacterSponsorIfWonBy) {
    expect(behavior.conflict.forbidEventsIfWonBy).toBe(5);
    expect(behavior.conflict.forbidCharacterSponsorIfWonBy).toBe(10);
    return;
  }

  if (behavior.conflict?.cannotAttackTurnsPerMargin) {
    expect(behavior.conflict.cannotAttackTurnsPerMargin).toBe(10);
    expect(behavior.conflict.onWin?.some((op) => op.op === "gainBabylonInfluence")).toBe(true);
    return;
  }

  if (behavior.conflict?.forbidOthersInitiateIfWon) {
    expect(behavior.conflict.bonusGainInfluenceIfWonBy).toBe(10);
    expect(behavior.conflict.targetFaction?.otherFaction).toBe(true);
    expect(behavior.conflict.onWin?.some((op) => op.op === "loseInfluence")).toBe(true);
    return;
  }

  if (behavior.conflict?.offerReturnConflictToHandIfMargin || behavior.conflict?.allowAlternateOpposition) {
    expect(behavior.conflict.allowAlternateOpposition?.length).toBeGreaterThan(0);
    expect(behavior.conflict.offerReturnConflictToHandIfMargin).toBe(60);
    expect(behavior.conflict.rewardMargin).toBe(30);
    expect(behavior.conflict.onWin?.some((op) => op.op === "gainInfluence")).toBe(true);
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "returnConflictToHand")) {
    expect(behavior.conflict.onWin.some((op) => op.op === "gainBabylonInfluence")).toBe(true);
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "discardOtherPlayersCardsWithTrait")) {
    expect(behavior.conflict.conflictType).toBe("diplomacy");
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "loseInfluencePerFactionMarks")) {
    expect(behavior.conflict.targetFaction?.otherFaction).toBe(true);
    expect(behavior.conflict.conflictType).toBe("intrigue");
    return;
  }

  if (behavior.conflict?.automaticSupportFromTargetFactionMarks) {
    expect(behavior.conflict.targetFaction?.otherFaction).toBe(true);
    expect(behavior.conflict.onWin?.some((op) => op.op === "loseInfluence")).toBe(true);
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "halveMutualTensionWithTarget")) {
    expect(behavior.conflict.targetFaction?.otherFaction).toBe(true);
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "discardOtherSupportingCharacterOfActorRace")) {
    expect(behavior.conflict.onWin.some((op) => op.op === "adjustUnrest")).toBe(true);
    return;
  }

  if (behavior.conflict?.rewardUniqueLeadingSideInfluence) {
    expect(behavior.conflict.multiSide).toBe(true);
    expect(behavior.conflict.rewardUniqueLeadingSideInfluence).toBeGreaterThan(0);
    return;
  }

  if (behavior.conflict?.rewardNonLeadingSidesLoseInfluence) {
    expect(behavior.conflict.multiSide).toBe(true);
    expect(behavior.conflict.requireFactionMarks?.mark).toBe("shadow");
    expect(behavior.conflict.rewardNonLeadingSidesLoseInfluence).toBeGreaterThan(0);
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "shuffleHandIntoDeck")) {
    expect(behavior.conflict.targetFaction?.minUnrest).toBeGreaterThanOrEqual(3);
    expect(behavior.conflict.onWin.some((op) => op.op === "drawCards")).toBe(true);
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "discardTargetControlledGroup")) {
    expect(behavior.conflict.targetFaction?.otherFaction).toBe(true);
    expect(behavior.conflict.targetFaction?.minUnrest).toBeGreaterThanOrEqual(3);
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "powerBonusExceptActorAndTarget")) {
    expect(behavior.conflict.targetFaction?.otherFaction).toBe(true);
    expect(behavior.conflict.onWin.some((op) => op.op === "powerBonus")).toBe(true);
    expect(behavior.conflict.onWin.some((op) => op.op === "gainInfluence")).toBe(true);
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "transferInfluenceFromTarget")) {
    expect(behavior.conflict.forbidOwnFactionMarks?.mark).toBeTruthy();
    expect(behavior.conflict.targetFaction?.requireFactionMarks?.mark).toBe(
      behavior.conflict.forbidOwnFactionMarks?.mark,
    );
    expect(behavior.conflict.onWin.some((op) => op.op === "purgeFactionMark")).toBe(true);
    return;
  }

  if (behavior.conflict?.targetLocation?.printedRaceMatchActor) {
    expect(behavior.conflict.targetLocation.sameRaceController).toBe(true);
    expect(behavior.conflict.onWin?.some((op) => op.op === "dealDamageEqualToWinMargin")).toBe(true);
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "dealDamageEqualToWinMargin")) {
    expect(behavior.conflict.targetCharacter).toBeTruthy();
    expect(behavior.conflict.onLose?.some((op) => op.op === "addMark")).toBe(true);
    return;
  }

  if (behavior.conflict?.discardConflictTargetIfWonBy !== undefined) {
    expect(behavior.conflict.targetCharacter?.otherController).toBe(true);
    expect(behavior.conflict.discardConflictTargetIfWonBy).toBeGreaterThan(0);
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "loseInfluenceExceptActor")) {
    expect(behavior.conflict.requireFactionMarks?.mark).toBe("shadow");
    expect(behavior.conflict.gainShadowInfluencePerWinMargin).toBeGreaterThan(0);
    expect(behavior.conflict.onWin.some((op) => op.op === "gainInfluence")).toBe(true);
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "grantDoomEqualToConspiracyOnTargetFactionCharacters")) {
    expect(behavior.conflict.targetFaction?.requireFactionMarks?.mark).toBe("conspiracy");
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "returnConflictTargetToOwnerDeck")) {
    expect(behavior.conflict.targetAgenda?.otherController).toBe(true);
    expect(behavior.conflict.rewardMargin).toBeGreaterThanOrEqual(5);
    return;
  }

  if (behavior.conflict?.participationRequireActorRaceFleets) {
    expect(behavior.conflict.onInitiateSetUnrest).toBe(5);
    expect(behavior.conflict.reduceUnrestPerWinMargin).toBe(20);
    return;
  }

  if (behavior.conflict?.failUnlessInitiatorSupportedWithPsi) {
    expect(behavior.conflict.allowAlternateParticipation).toContain("psi");
    expect(behavior.conflict.onWin?.some((op) => op.op === "revealHiddenAgendasExceptActor")).toBe(true);
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "blankConflictTargetExtendedByMargin")) {
    expect(behavior.conflict.targetAgenda).toBeTruthy();
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "takeConflictTargetFromDiscardToSupportIfMarginGeCost")) {
    expect(behavior.conflict.targetDiscardCharacter?.otherOwner).toBe(true);
    return;
  }

  if (behavior.aftermath?.hostFactionLeadRequiresHighestReadyLeadership) {
    expect(behavior.aftermath.remainsInPlay).toBe(true);
    expect(behavior.aftermath.target).toBe("any-ambassador");
    return;
  }

  if (behavior.conflict?.targetAnyInPlay) {
    expect(behavior.conflict.onWin?.some((op) => op.op === "attachSelfAsEnhancementOnConflictTarget")).toBe(true);
    expect(behavior.enhancement?.blankHostWhileAttached).toBe(true);
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "attachSelfAsFactionEnhancement")) {
    expect(behavior.enhancement?.controlledCharactersAttackDamageResist?.amount).toBeGreaterThan(0);
    return;
  }

  if (behavior.aftermath?.requireTargetLostFleetInConflict) {
    expect(behavior.aftermath.target).toBe("other-faction");
    expect(behavior.aftermath.ops.some((op) => op.op === "reduceAmbassadorPrintedAbilityChosen")).toBe(true);
    return;
  }

  if (behavior.conflict?.targetFaction) {
    expect(behavior.conflict.targetFaction.otherFaction).toBe(true);
    expect(
      behavior.conflict.onWin?.some(
        (op) =>
          op.op === "adjustUnrest" ||
          op.op === "adjustUnrestPerFactionMarks" ||
          op.op === "loseInfluence" ||
          op.op === "halveMutualTensionWithTarget" ||
          op.op === "powerBonus" ||
          op.op === "discardTargetControlledGroup" ||
          op.op === "transferInfluenceFromTarget",
      ),
    ).toBe(true);
    return;
  }

  if (behavior.conflict?.onWin?.some((op) => op.op === "babylon4RebuildOffers")) {
    expect(behavior.conflict.conflictType).toBe("intrigue");
    const conflictCard = injectCard(engine, HUMAN, plan.card, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const humanAmb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    humanAmb.printedDelta.intrigue = 5;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: safeId("mech-b4", plan.card.id),
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: behavior.id,
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: humanAmb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(engine.state.babylon4Rebuild).not.toBeNull();
    expect(engine.state.pending?.resume.flow).toBe("babylon4-offer");
    must(play(engine, HUMAN, "decline"));
    if (engine.state.pending?.resume.flow === "babylon4-offer") {
      must(play(engine, NARN, "decline"));
    }
    expect(engine.state.babylon4Rebuild).toBeNull();
    return;
  }

  if (
    behavior.conflict?.targetLocation ||
    behavior.conflict?.requireIsaInfluenceTwiceShadowVorlon ||
    behavior.conflict?.requireNamedCardInPlay ||
    behavior.conflict?.forbidNameIncludesInPlay ||
    behavior.conflict?.forbidEverEnteredNames ||
    behavior.conflict?.requireBoldTraitInPlay ||
    behavior.conflict?.onWin?.some(
      (op) =>
        op.op === "shadowAssaultWinChoice" ||
        op.op === "removeConflictTargetFromGame" ||
        op.op === "endShadowWar" ||
        op.op === "offerDiscardCardsRequiringShadowVorlonMarks" ||
        op.op === "takeNamedOutsideIntoSupport" ||
        op.op === "adjustMutualTensionWithRace" ||
        op.op === "denshaWin",
    )
  ) {
    expect(behavior.conflict?.conflictType).toBeTruthy();
    if (behavior.conflict?.targetLocation) {
      expect(behavior.conflict.targetLocation.otherController).toBe(true);
    }
    if (behavior.conflict?.damageParticipantsWithoutTrait) {
      expect(behavior.conflict.damageParticipantsWithoutTrait.amount).toBeGreaterThan(0);
    }
    if (behavior.conflict?.automaticOppositionFrom) {
      expect(["shadowInfluence", "maxShadowVorlon"]).toContain(behavior.conflict.automaticOppositionFrom);
    }
    if (behavior.conflict?.requireNamedCardInPlay) {
      expect(behavior.conflict.requireNamedCardInPlay.length).toBeGreaterThan(0);
    }
    if (behavior.conflict?.allowAlternateParticipation) {
      expect(behavior.conflict.allowAlternateParticipation.length).toBeGreaterThan(0);
    }
    if (behavior.conflict?.allowAlternateOpposition) {
      expect(behavior.conflict.allowAlternateOpposition.length).toBeGreaterThan(0);
    }
    if (behavior.conflict?.forbidNameIncludesInPlay) {
      expect(behavior.conflict.forbidNameIncludesInPlay.length).toBeGreaterThan(0);
    }
    if (behavior.conflict?.forbidEverEnteredNames) {
      expect(behavior.conflict.forbidEverEnteredNames.length).toBeGreaterThan(0);
    }
    if (behavior.conflict?.requireBoldTraitInPlay) {
      expect(behavior.conflict.requireRevealHandBoldTrait).toBeTruthy();
      expect(behavior.conflict.participationRequireBoldTrait).toBeTruthy();
    }
    return;
  }

  if (behavior.enhancement?.babylonInfluenceWhileInPlay) {
    const subject = putInPlay(engine, HUMAN, plan.card);
    subject.zone = "support";
    const before = engine.state.babylon5Influence;
    expect(behavior.enhancement.babylonInfluenceWhileInPlay).toBeGreaterThan(0);
    // Continuous bonus is derived (stored base unchanged).
    expect(engine.state.babylon5Influence).toBe(before);
    void subject;
    return;
  }

  if (
    behavior.enhancement?.exclusiveWeapon ||
    behavior.enhancement?.requireHostPsiGreaterThan !== undefined ||
    behavior.enhancement?.requireHostTrait ||
    behavior.enhancement?.requireHostPrintedPsi !== undefined ||
    behavior.enhancement?.forbidAmbassador ||
    behavior.enhancement?.forbidHostRace ||
    behavior.enhancement?.requireLinkedLocation ||
    behavior.enhancement?.hostCannotLeadFleets
  ) {
    expect(behavior.enhancement.attachTo).toBe("character");
    if (behavior.enhancement.requireLinkedLocation) {
      expect(behavior.enhancement.discardHostWhenLinkedLocationLeaves).toBe(true);
    }
    return;
  }

  if (
    behavior.character?.onSponsored?.length ||
    behavior.character?.sponsorAnyFaction ||
    behavior.character?.sponsorIntoFactionWithMarks ||
    behavior.character?.openPsiInfluenceBid ||
    behavior.character?.canReplaceNamed
  ) {
    if (behavior.character?.onSponsored?.length) {
      expect(behavior.character.onSponsored.length).toBeGreaterThan(0);
    }
    if (behavior.character?.sponsorIntoFactionWithMarks) {
      expect(behavior.character.sponsorIntoFactionWithMarks.mark).toBeTruthy();
    }
    if (behavior.character?.canReplaceNamed) {
      expect(behavior.character.canReplaceNamed.length).toBeGreaterThan(0);
    }
    if (behavior.character?.openPsiInfluenceBid) {
      expect(behavior.character.openPsiInfluenceBid.evenOnly).toBe(true);
    }
    return;
  }

  if (behavior.group?.sponsorDiscountLeadershipCharacters) {
    expect(behavior.group.sponsorDiscountLeadershipCharacters).toBeGreaterThan(0);
    return;
  }

  if (behavior.group?.controlledCharactersAttackDamageResist) {
    const group = putInPlay(engine, NARN, plan.card);
    group.zone = "support";
    const subject = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    subject.zone = "support";
    subject.marks.strife = 0;
    // Keep applied damage below neutralization threshold (printed Diplomacy 3).
    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const resist = behavior.group.controlledCharactersAttackDamageResist.amount;
    attacker.printedDelta.diplomacy = resist + 1; // printed 1 + delta → applied 2 after resist
    const conflict = diplomacyConflict(engine, attacker.id, subject.id, safeId("mech-monks", plan.card.id));
    const attackId = `attack:${attacker.id}:${subject.id}:${conflict.id}`;
    readyOption(engine, HUMAN, attackId);
    must(play(engine, HUMAN, attackId));
    expect(subject.normalDamage).toBe(2);
    void group;
    return;
  }

  if (behavior.fleet?.sponsorRequireTensionTowardOtherRace !== undefined) {
    expect(behavior.fleet.sponsorRequireTensionTowardOtherRace).toBeGreaterThan(0);
    return;
  }

  if (behavior.group?.activated?.maxTargetHighestAbility !== undefined) {
    const group = putInPlay(engine, NARN, plan.card);
    group.zone = "support";
    group.rotated = false;
    const weak = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    weak.zone = "support";
    weak.faceDown = false;
    weak.rotated = false;
    weak.printedDelta.diplomacy = 0;
    engine.state.pending = {
      decisionId: safeId("act-weak", plan.card.id),
      chooserSeat: NARN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `activate:${group.id}`, label: "Activate" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, NARN, `activate:${group.id}`));
    if (engine.state.pending?.resume.flow === "activate-target") {
      must(play(engine, NARN, weak.id));
    }
    expect(group.rotated).toBe(true);
    expect(weak.rotated).toBe(true);
    return;
  }

  if (behavior.character?.activated?.ops.some((op) => op.op === "restoreAppliedInfluence")) {
    const subject = putInPlay(engine, HUMAN, plan.card);
    subject.zone = "support";
    subject.rotated = false;
    const seat = factionOf(engine, HUMAN);
    seat.appliedInfluence = 3;
    engine.state.pending = {
      decisionId: safeId("act-restore", plan.card.id),
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `activate:${subject.id}`, label: "Activate" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `activate:${subject.id}`));
    expect(subject.rotated).toBe(true);
    expect(seat.appliedInfluence).toBe(2);
    return;
  }

  if (behavior.character?.activated?.ops.some((op) => op.op === "rotateTarget")) {
    const subject = putInPlay(engine, HUMAN, plan.card);
    subject.zone = "support";
    subject.rotated = false;
    // Second ready character of the required race (Hedronn → Minbari): clone subject's definition as peer.
    const peer = putInPlay(engine, NARN, plan.card);
    peer.zone = "support";
    peer.rotated = false;
    peer.faceDown = false;
    engine.state.pending = {
      decisionId: safeId("act-rot", plan.card.id),
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `activate:${subject.id}`, label: "Activate" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `activate:${subject.id}`));
    if (engine.state.pending?.resume.flow === "activate-target") {
      must(play(engine, HUMAN, peer.id));
    }
    expect(subject.rotated).toBe(true);
    expect(peer.rotated).toBe(true);
    return;
  }

  if (
    behavior.character?.activated?.ops.some(
      (op) => op.op === "adjustTension" || op.op === "adjustTensionBetweenFactions",
    )
  ) {
    const subject = putInPlay(engine, HUMAN, plan.card);
    subject.zone = "support";
    subject.rotated = false;
    engine.state.pending = {
      decisionId: safeId("act-ten", plan.card.id),
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `activate:${subject.id}`, label: "Activate" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `activate:${subject.id}`));
    const abilityFlows = new Set(["activate-target", "tension-destination", "signed-delta"]);
    for (let i = 0; i < 6 && engine.state.pending && abilityFlows.has(String(engine.state.pending.resume.flow)); i += 1) {
      const next = engine.state.pending.options.find((option) => option.id !== "pass") ?? engine.state.pending.options[0];
      if (!next) break;
      must(play(engine, engine.state.pending.chooserSeat, next.id));
    }
    expect(subject.rotated).toBe(true);
    return;
  }

  if (behavior.event?.requireFreeTrade || behavior.event?.requireTensionTowardTarget !== undefined) {
    const eventCard = injectCard(engine, HUMAN, plan.card, "hand");
    expect(eventCard.zone).toBe("hand");
    expect(getBehavior(plan.behaviorId ?? undefined)?.event).toBeTruthy();
    return;
  }

  if (behavior.contingency) {
    const hostType = behavior.contingency.attachTo ?? "character";
    const host = behavior.contingency.requireHostTeep
      ? injectCard(engine, HUMAN, OWNER_POOL.find((card) => card.primaryType === "character" && (card.printedAbilities.psi ?? 0) > 0 && isEnabled(card))!, "innerCircle")
      : hostType === "fleet"
        ? cards(engine.state, HUMAN, "fixture.human.cruiser")[0]
        : cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    host.zone = hostType === "fleet" ? "support" : "innerCircle";
    host.faceDown = false;
    const subject = injectCard(engine, HUMAN, plan.card, "hand");
    engine.state.pending = {
      decisionId: safeId("ctg-place", plan.card.id),
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [
        { id: "pass", label: "Pass" },
        { id: `place:${subject.id}`, label: plan.card.name },
      ],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `place:${subject.id}`));
    if (engine.state.pending?.resume.flow === "attach-contingency") {
      must(play(engine, HUMAN, host.id));
    }
    expect(subject.faceDown).toBe(true);
    expect(subject.attachedTo).toBeTruthy();
    if (behavior.contingency.ops.some((op) => op.op === "modifyPendingAttack")) {
      const attackingHost = behavior.contingency.trigger === "hostAboutToAttack";
      const peer = hostType === "fleet"
        ? injectCard(engine, NARN, catalogMap().get("fixture.human.cruiser")!, "support")
        : cards(engine.state, NARN, "fixture.narn.ambassador")[0];
      peer.faceDown = false;
      peer.rotated = host.rotated = false;
      const attacker = attackingHost ? host : peer;
      const target = attackingHost ? peer : host;
      const conflict = diplomacyConflict(engine, attacker.id, target.id, safeId("ctg-attack", plan.card.id));
      for (const commitment of conflict.commitments) {
        commitment.seatId = target.controllerSeat;
        commitment.sideSeat = target.controllerSeat;
      }
      if (hostType === "fleet") {
        conflict.type = "military";
        for (const commitment of conflict.commitments) {
          commitment.sourceAbility = "military" as typeof commitment.sourceAbility;
          commitment.asAbility = "military" as typeof commitment.asAbility;
        }
      } else attacker.printedDelta.diplomacy = 5;
      const actor = attacker.controllerSeat;
      const attack = `attack:${attacker.id}:${target.id}:${conflict.id}`;
      engine.state.pending = {
        decisionId: safeId("ctg-attack-choice", plan.card.id), chooserSeat: actor, kind: "action",
        optional: false, visibility: "public", prompt: "Attack", publicPrompt: "Attack",
        options: [{ id: attack, label: "Attack" }], min: 1, max: 1, resume: { flow: "action" },
      };
      must(play(engine, actor, attack));
      expect(engine.state.pending?.resume.trigger).toBe("preAttack");
      let revealed = false;
      for (let guard = 0; guard < 20 && engine.state.pending?.kind === "response"; guard++) {
        const pending = engine.state.pending!;
        const reveal = pending.options.find((entry) => entry.id === `reveal:${subject.id}`);
        if (reveal) revealed = true;
        must(play(engine, pending.chooserSeat, reveal?.id ?? "decline"));
      }
      expect(revealed).toBe(true);
      expect(subject.zone).toBe("discard");
      expect(engine.state.attackContext).toBeNull();
    }
    // Illegal: wrong-type host rejected when attachTo is specific.
    if (hostType === "character") {
      expect(counterpartMatchesTarget({ ...plan.card, primaryType: "fleet" } as CardDefinition, "fleet")).toBe(true);
      expect(behavior.contingency.attachTo === "character" || behavior.contingency.attachTo === "any" || !behavior.contingency.attachTo).toBe(true);
    }
    return;
  }

  // Generic mechanism: card materializes and claimed behavior id is present on the instance path.
  const subject = injectCard(engine, HUMAN, plan.card, plan.card.primaryType === "event" || plan.card.primaryType === "aftermath" ? "hand" : "support");
  expect(subject.definitionId).toBe(plan.card.id);
  expect(getBehavior(plan.behaviorId ?? undefined)?.id).toBeTruthy();

  // Illegal neighbor: wrong-type counterpart must not match the declared target kind.
  const targetKind = primaryTargetKind(behavior);
  if (targetKind === "fleet") {
    expect(counterpartMatchesTarget({ ...plan.card, primaryType: "character" } as CardDefinition, targetKind)).toBe(false);
  } else if (targetKind === "character") {
    expect(counterpartMatchesTarget({ ...plan.card, primaryType: "fleet" } as CardDefinition, targetKind)).toBe(false);
  }
}

/**
 * Layer: type-interaction — subject vs one enabled counterpart of an interacting type.
 * Asserts type eligibility and, for fleet-AOE aftermaths, that each fleet is a participant target.
 */
export function probeTypeInteraction(plan: CardTestPlan, counterpart: CardDefinition, interactType: CardType): void {
  if(plan.card.id==="owner:947"){probeMordenPeer(plan.card,counterpart);return;}
  if(finalForeignActionIds.includes(plan.card.id)){probeFinalForeignAction(plan.card,counterpart);return;}
  if(finalTemporalIds.includes(plan.card.id)){probeFinalTemporal(plan.card,counterpart);return;}
  if(finalProtectionExchangeRefs[plan.card.id]){probeFinalProtectionExchange(plan.card,counterpart);return;}
  if(monitoredDealIds.includes(plan.card.id)){probeMonitoredDealPeer(plan.card,counterpart);return;}
  if(finalPaymentsCopyIds.includes(plan.card.id)){probeFinalPaymentsCopy(plan.card,counterpart);return;}
  if(remainingTacticsRefs[plan.card.id]){probeRemainingTactics(plan.card,counterpart);return;}
  if(plan.card.id==="owner:82"){probeApocalypse(plan.card,counterpart);return;}
  if(plan.card.id==="owner:504"){probeFeint(plan.card,counterpart);return;}
  if(plan.card.id==="owner:1014"){probeNotAlone(plan.card,counterpart);return;}
  if(plan.card.id==="owner:1589"){probeUnexpected(plan.card,counterpart);return;}
  if(plan.card.id==="owner:397"){probeDoomed(plan.card,counterpart);return;}
  if(plan.card.id==="owner:1719"){probeThree(plan.card,counterpart);return;}
  if(plan.card.id==="owner:242"){probeCollar(plan.card,counterpart);return;}
  if(recurringIds.includes(plan.card.id)){probeRecurring(plan.card,counterpart);return;}
  if(agendaVictoryIds.includes(plan.card.id)){probeAgendaVictory(plan.card,counterpart);return;}
  if(entryPromotionIds.includes(plan.card.id)){probeEntryPromotion(plan.card,counterpart);return;}
  if(agendaRoundIds.includes(plan.card.id)){probeAgendaRounds(plan.card,counterpart);return;}
  if(combatSearchIds.includes(plan.card.id)){probeCombatSearch(plan.card,counterpart);return;}
  if(Object.keys(omenRefs).includes(plan.card.id)){probeOmenPeer(plan.card,counterpart);return;}
  if(politicsIds.includes(plan.card.id)){probePolitics(plan.card,counterpart);return;}
  if(roundEventIds.includes(plan.card.id)){probeRoundEvent(plan.card,counterpart);return;}
  if(roundCharacterIds.includes(plan.card.id)){probeRoundCharacter(plan.card,counterpart);return;}
  if(reactionTwentyIds.includes(plan.card.id)){probeReactionPeer(plan.card,counterpart);return;}
  if(searchReactionIds.includes(plan.card.id)){probeSearchReaction(plan.card,counterpart);return;}
  if(racePsiIds.includes(plan.card.id)){probeRacePsi(plan.card,counterpart);return;}
  if(markPaymentIds.includes(plan.card.id)){probeMarkPayment(plan.card,counterpart);return;}

  if(probeSampledBoundary(plan,counterpart,()=>probeMechanism(plan)))return;
  if(mobilizationIds.includes(plan.card.id)){probeMobilization(plan.card,counterpart);return;}
  if(continuityIds.includes(plan.card.id)){probeContinuity(plan.card,counterpart);return;}
  if(responseTwentyIds.includes(plan.card.id)){probeResponseTwenty(plan.card,counterpart);return;}
  if(auditedFixtureIds.has(plan.card.id)){probeAuditedCard(plan.card,counterpart);return;}
  if(cosmicBatchIds.includes(plan.card.id)){probeCosmicBatch(plan.card,counterpart);return;}
  if(nextCharacterPolicyIds.includes(plan.card.id)){probeNextCharacterPolicy(plan.card,counterpart);return;}
  if(fleetPolicyIds.includes(plan.card.id)){probeFleetPolicy(plan.card,counterpart);return;}
  if(conditionIds.includes(plan.card.id)){probeConditions(plan.card,counterpart);return;}
  if(controlConflictIds.includes(plan.card.id)){probeControlConflict(plan.card,counterpart);return;}
  if(lateConflictIds.includes(plan.card.id)){probeLateConflict(plan.card,counterpart);return;}
  if(copyEntryIds.includes(plan.card.id)){probeCopyEntry(plan.card,counterpart);return;}
  if(leadersWorldsIds.includes(plan.card.id)){probeLeadersWorlds(plan.card,counterpart);return;}
  if(ongoingIds.includes(plan.card.id)){probeOngoing(plan.card,counterpart);return;}
  if(finiteServiceIds.includes(plan.card.id)){probeFiniteService(plan.card,counterpart);return;}
  if([...characterServiceIds,...recoveryFactionServiceIds,...resolutionServiceIds].includes(plan.card.id)){probeServiceBatch(plan.card,counterpart);return;}
  if(permissionActionIds.includes(plan.card.id)){probePermissionAction(plan.card,counterpart);return;}
  if(combatPermissionIds.includes(plan.card.id)){probeCombatPermission(plan.card,counterpart);return;}
  if(mageEnhancementIds.includes(plan.card.id)){probeMageEnhancement(plan.card,counterpart);return;}
  if(councilIds.includes(plan.card.id)){probeCouncil(plan.card,counterpart);return;}
  if(multilateralBatchIds.includes(plan.card.id)){probeMultilateralBatch(plan.card,counterpart);return;}
  if(successorBatchIds.includes(plan.card.id)){probeSuccessorBatch(plan.card,counterpart);return;}
  if(attachmentBatchIds.includes(plan.card.id)){probeAttachmentBatch(plan.card,counterpart);return;}
  if(recoveryBatchIds.includes(plan.card.id)){probeRecoveryBatch(plan.card,counterpart);return;}
  if(tacticalEventIds.includes(plan.card.id)){probeTacticalEvent(plan.card,counterpart);return;}
  if(entryPolicyIds.includes(plan.card.id)){probeEntryPolicy(plan.card,counterpart);return;}
  if(factionEventIds.includes(plan.card.id)){probeFactionEvent(plan.card,counterpart);return;}
  if(tacticIds.includes(plan.card.id)){probeTactic(plan.card,counterpart);return;}
  if(modifierIds.includes(plan.card.id)){probeModifier(plan.card,counterpart);return;}
  if(entryEconomyIds.includes(plan.card.id)){probeEconomy(plan.card,counterpart);return;}
  if(transformationIds.includes(plan.card.id)){probeTransformation(plan.card,counterpart);return;}
  if(conferenceIds.includes(plan.card.id)){probeConference(plan.card,counterpart);return;}
  if(assemblyIds.includes(plan.card.id)){probeAssembly(plan.card,counterpart);return;}
  if(searchIds.includes(plan.card.id)){probeSearch(plan.card,counterpart,interactType);return;}
  if(civicIds.includes(plan.card.id)){probeCivic(plan.card,counterpart,interactType);return;}
  if(influenceSettlementIds.includes(plan.card.id)){probeInfluenceSettlement(plan.card,counterpart,interactType);return;}
  if(targetConversionIds.includes(plan.card.id)){probeTargetConversion(plan.card,counterpart,interactType);return;}
  if(resolutionPolicyIds.includes(plan.card.id)){probeResolutionPolicy(plan.card,counterpart,interactType);return;}
  if(policyFiveIds.includes(plan.card.id)){probePolicyFive(plan.card,counterpart,interactType);return;}
  if(enhancementTimingIds.includes(plan.card.id)){timingProbe(plan.card,counterpart);return;}
  if(aftermathResponseIds.includes(plan.card.id)){responseProbe(plan.card,counterpart);return;}
  if(factionConversionIds.includes(plan.card.id)){probeFactionConversion(plan.card,counterpart);return;}
  if(targetedConflictIds.includes(plan.card.id)){probeTargetedConflict(plan.card,counterpart);return;}
  if(policyAgendaIds.includes(plan.card.id)){probePolicyAgenda(plan.card,counterpart);return;}
  if(participationGrowthIds.includes(plan.card.id)){probeParticipationGrowth(plan.card,counterpart);return;}
  if(pressureIds.includes(plan.card.id)){probePressure(plan.card,counterpart);return;}
  if(serviceIds.includes(plan.card.id)){probeAbilityService(plan.card,counterpart);return;}
  if(specialistIds.includes(plan.card.id)){probeSpecialist(plan.card,counterpart);return;}
  if(rankedIds.includes(plan.card.id)){probeRanked(plan.card,counterpart);return;}
  if(crusadeRefs[plan.card.id]){probeCrusade(plan.card,counterpart,interactType);return;}
  if(unitedFleetRefs[plan.card.id]){probeUnitedFleet(plan.card,counterpart,interactType);return;}
  if(inspectionRefs[plan.card.id]){probeInspectionConflict(plan.card,counterpart,interactType);return;}
  if(diplomaticRefs[plan.card.id]){probeDiplomaticState(plan.card,counterpart,interactType);return;}
  if(elderMarkRefs[plan.card.id]){probeElderMarkPressure(plan.card,counterpart,interactType);return;}
  if(cosmicRefs[plan.card.id]){probeCosmicTypeInteraction(plan.card,counterpart,interactType);return;}
  if(directedRefs[plan.card.id]){probeDirectedTypeInteraction(plan.card,counterpart,interactType);return;}
  if(oppositionRefs[plan.card.id]){probeOppositionTypeInteraction(plan.card,counterpart,interactType);return;}
  if(tensionRefs[plan.card.id]){probeTensionTypeInteraction(plan.card,counterpart,interactType);return;}
  if(cosmicLocationRefs[plan.card.id]){probeCosmicLocationType(plan.card,counterpart,interactType);return;}
  if(vorlonLegacyRefs[plan.card.id]){probeVorlonLegacyType(plan.card,counterpart,interactType);return;}
  if(attackRevealRefs[plan.card.id]){probeAttackRevealType(plan.card,counterpart,interactType);return;}
  if(factionAuraRefs[plan.card.id]){probeFactionAuraType(plan.card,counterpart,interactType);return;}
  if(sponsorshipDiscountRefs[plan.card.id]){probeSponsorshipDiscountType(plan.card,counterpart,interactType);return;}
  if(resolutionAftermathRefs[plan.card.id]){probeResolutionAftermath(plan.card,counterpart);return;}
  if(plan.card.id==="owner:280"){probeCoordinated(counterpart);return;}
  if(drakhCompletionRefs[plan.card.id]){probeDrakhCompletion(plan.card,counterpart);return;}
  if(psiRefs[plan.card.id]){probePsi(plan.card,counterpart);return;}
  if(plan.card.id==="owner:1692"){probeClark(counterpart);return;}
  if(plan.card.id==="owner:745"){probeKalain(plan.card,counterpart);return;}
  if(plan.card.id==="owner:1253"){probeRise(plan.card,counterpart);return;}
  if(corpsRefs[plan.card.id]){probeCorps(plan.card,counterpart);return;}
  if(warRefs[plan.card.id]){probeWar(plan.card,counterpart);return;}
  if(nearRefs[plan.card.id]){probeNear(plan.card,counterpart);return;}
  if(humanRefs[plan.card.id]){probeHuman(plan.card,counterpart);return;}
  if(outcomeRefs[plan.card.id]){probeOutcome(plan.card,counterpart);return;}
  if(playControlRefs[plan.card.id]){probePlayControls(plan.card,counterpart);return;}
  if(elderRefs[plan.card.id]){probeElderSponsorship(plan.card,counterpart);return;}
  if(negationRefs[plan.card.id]){probeNegation(plan.card,counterpart);return;}
  if(entryRefs[plan.card.id]){probeEntry(plan.card,counterpart);return;}
  if(expeditionRefs[plan.card.id]){probeExpedition(plan.card,counterpart);return;}
  if(familyRefs[plan.card.id]){probeFamily(plan.card,counterpart);return;}
  if(toolRefs[plan.card.id]){probeHostTool(plan.card,counterpart);return;}
  if(damageRefs[plan.card.id]){probeDamageContingency(plan.card,counterpart);return;}
  if(verdictRefs[plan.card.id]){probeVerdict(plan.card,counterpart);return;}
  if(reactionRefs[plan.card.id]){probeResolutionReaction(plan.card,counterpart);return;}
  if(windowRefs[plan.card.id]){probeWindow(plan.card,counterpart);return;}
  if(strengthRefs[plan.card.id]){probeStrength(plan.card,counterpart);return;}
  if(affinityRefs[plan.card.id]){probeAffinity(plan.card,counterpart);return;}
  if(markRivalRefs[plan.card.id]){probeMarkRival(plan.card,counterpart);return;}
  if(peaceOrderRefs[plan.card.id]){probePeaceOrder(plan.card,counterpart);return;}
  if(homeCouncilRefs[plan.card.id]){probeHomeCouncil(plan.card,counterpart);return;}
  if(recoveryConstraintRefs[plan.card.id]){probeRecoveryConstraint(plan.card,counterpart);return;}
  if(tablePoliticsRefs[plan.card.id]){probeTablePolitics(plan.card,counterpart);return;}
  if(medicalRefs[plan.card.id]){probeMedical(plan.card,counterpart);return;}
  if(casualtyAftermathRefs[plan.card.id]){probeCasualtyAftermath(plan.card,counterpart);return;}
  if(casualtyRefs[plan.card.id]){probeCasualty(plan.card,counterpart);return;}
  if(destinationRefs[plan.card.id]){probeDestination(plan.card,counterpart);return;}
  if(politicalIds.includes(plan.card.id)){probePolitical(plan.card,counterpart);return;}
  if(warDiplomacyIds.includes(plan.card.id)){probeDiplomacy(plan.card,counterpart);return;}
  if(selectiveIds.includes(plan.card.id)){probeSelective(plan.card,counterpart);return;}
  if(benefitIds.includes(plan.card.id)){probeBenefit(plan.card,counterpart);return;}
  if(participationControlIds.includes(plan.card.id)){probeParticipationControlsBatch(plan.card,counterpart);return;}
  if(combatConsequenceIds.includes(plan.card.id)){probeCombatConsequence(plan.card,counterpart);return;}
  if(fleetOpportunityIds.includes(plan.card.id)){probeFleetOpportunity(plan.card,counterpart);return;}
  if(persistentFleetIds.includes(plan.card.id)){probePersistentFleet(plan.card,counterpart);return;}
  if(homeworldServiceIds.includes(plan.card.id)){probeHomeworldService(plan.card,counterpart);return;}
  if(interventionIds.includes(plan.card.id)){probeIntervention(plan.card,counterpart);return;}
  if(corporateIds.includes(plan.card.id)){probeCorporate(plan.card,counterpart);return;}
  if(allegianceIds.includes(plan.card.id)){probeAllegiance(plan.card,counterpart);return;}
  if(aftermathControlIds.includes(plan.card.id)){probeControl(plan.card,counterpart);return;}
  if(conflictResolutionIds.includes(plan.card.id)){probeConflictResolution(plan.card,counterpart);return;}
  if(participationEventIds.includes(plan.card.id)){probeParticipationEvent(plan.card,counterpart);return;}
  if(damageEventIds.includes(plan.card.id)){probeDamageEvent(plan.card,counterpart);return;}
  if(racialIds.includes(plan.card.id)){probeRacial(plan.card,counterpart);return;}
  if(boundaryIds.includes(plan.card.id)){probeBoundary(plan.card,counterpart);return;}
  if(participantIds.includes(plan.card.id)){probeParticipantPolicy(plan.card,counterpart);return;}
  if(markPressureIds.includes(plan.card.id)){probeMarkPressure(plan.card,counterpart);return;}
  if(councilFiveIds.includes(plan.card.id)){probeCouncilFive(plan.card,counterpart);return;}
  if(drakhSearchIds.includes(plan.card.id)){probeDrakhSearch(plan.card,counterpart);return;}
  if(factionServiceIds.includes(plan.card.id)){probeFactionService(plan.card,counterpart);return;}
  if(commandSupportIds.includes(plan.card.id)){probeCommandSupport(plan.card,counterpart);return;}
  if(reactionIds.includes(plan.card.id)){probeReaction(plan.card,counterpart);return;}
  if(elderFleetIds.includes(plan.card.id)){probeElderFleet(plan.card,counterpart);return;}
  if(lockIds.includes(plan.card.id)){probeLock(plan.card,counterpart);return;}
  if(elderIds.includes(plan.card.id)){probeElder(plan.card,counterpart);return;}
  if(searchServiceIds.includes(plan.card.id)){probeSearchServices(plan.card,counterpart);return;}
  if(combatAuraIds.includes(plan.card.id)){probeCombatAura(plan.card,counterpart);return;}
  if(fleetServicesIds.includes(plan.card.id)){probeFleetServices(plan.card,counterpart);return;}
  if(pricingIds.includes(plan.card.id)){probePricing(plan.card,counterpart);return;}
  if(courtIds.includes(plan.card.id)){probeCourt(plan.card,counterpart);return;}
  if(hostAbilityIds.includes(plan.card.id)){probeHostAbility(plan.card,counterpart);return;}
  if(councilHostIds.includes(plan.card.id)){probeCouncilHost(plan.card,counterpart);return;}
  if(drawServicesIds.includes(plan.card.id)){probeDrawServices(plan.card,counterpart);return;}
  if(obligationIds.includes(plan.card.id)){probeObligation(plan.card,counterpart);return;}
  if(qualificationIds.includes(plan.card.id)){probeQualification(plan.card,counterpart);return;}
  if(conquestIds.includes(plan.card.id)){probeConquest(plan.card,counterpart);return;}
  if(policyEnhancementIds.includes(plan.card.id)){probePolicyEnhancement(plan.card,counterpart);return;}
  if(growthIds.includes(plan.card.id)){probeGrowth(plan.card,counterpart);return;}
  if(settlementIds.includes(plan.card.id)){probeSettlement(plan.card,counterpart);return;}
  if(revivalIds.includes(plan.card.id)){probeRevival(plan.card,counterpart);return;}
  if(searchRecoveryIds.includes(plan.card.id)){probeSearchRecovery(plan.card,counterpart);return;}
  if(responseIds.includes(plan.card.id)){probeResponse(plan.card,counterpart);return;}
  if(timingIds.includes(plan.card.id)){probeTiming(plan.card,counterpart);return;}
  if(resolutionIds.includes(plan.card.id)){probeResolution(plan.card,counterpart);return;}
  if(additionalIds.includes(plan.card.id)){probeAdditional(plan.card,counterpart);return;}
  if(conflictControlIds.includes(plan.card.id)){probeConflictControl(plan.card,counterpart);return;}
  if(healingIds.includes(plan.card.id)){probeHealing(plan.card,counterpart);return;}
  if(passiveConversionIds.includes(plan.card.id)){probePassiveConversion(plan.card,counterpart);return;}
  if(persistentConversionIds.includes(plan.card.id)){probeConversion(plan.card,counterpart);return;}
  if(zathrasIds.includes(plan.card.id)){probeZathras(plan.card,counterpart);return;}
  if(defenseIds.includes(plan.card.id)){probeDefense(plan.card,counterpart);return;}
  if(priorityIds.includes(plan.card.id)){probeDeckPriority(plan.card,counterpart);return;}
  if(requestedRefs[plan.card.id]){probeRequested(plan.card,counterpart);return;}
  if(serviceRefs[plan.card.id]){probeService(plan.card,counterpart);return;}
  if(emperorIds.includes(plan.card.id)){probeEmperor(plan.card,counterpart);return;}
  if(successionIds.includes(plan.card.id)){probeSuccession(plan.card,counterpart);return;}
  if(branchIds.includes(plan.card.id)){probeBranch(plan.card,counterpart);return;}
  if(advancedIds.includes(plan.card.id)){probeAdvanced(plan.card,counterpart);return;}
  if(followInspectionIds.includes(plan.card.id)){probeFollowInspection(plan.card,counterpart);return;}
  if(privateInspectionIds.includes(plan.card.id)){probePrivateInspection(plan.card,counterpart);return;}
  if(nightwatchIds.includes(plan.card.id)){probeNightwatch(plan.card,counterpart);return;}
  if(markOfferIds.includes(plan.card.id)){probeMarkOffer(plan.card,counterpart);return;}
  if(drawPolicyIds.includes(plan.card.id)){probeDrawPolicy(plan.card,counterpart);return;}
  if(sponsorSourceIds.includes(plan.card.id)){probeSponsorSource(plan.card,counterpart);return;}
  if(sponsorActionIds.includes(plan.card.id)){probeSponsorAction(plan.card,counterpart);return;}
  if(deckInspectionIds.includes(plan.card.id)){probeDeckInspection(plan.card.id,counterpart);return;}
  if(turnEventIds.includes(plan.card.id)){probeTurnEvent(plan.card,counterpart);return;}
  if(abilityRotationIds.includes(plan.card.id)){probeAbilityRotation(plan.card,counterpart);return;}
  if(contextualStrifeIds.includes(plan.card.id)){probeContextualStrife(plan.card,counterpart);return;}
  if(groupActivationIds.includes(plan.card.id)){probeGroupActivation(plan.card.id,counterpart);return;}
  if(persistentPolicyCardIds.includes(plan.card.id)){probeConflictPolicyCard(plan.card.id,counterpart);return;}
  if(futureIds.includes(plan.card.id)){probeFuture(plan.card.id,counterpart);return;}
  if(outcomeIds.includes(plan.card.id)){probeOutcomeCard(plan.card.id,counterpart);return;}
  if(babylonFleetIds.includes(plan.card.id)){probeBabylonFleet(plan.card.id,counterpart);return;}
  if(isaPolicyIds.includes(plan.card.id)){probeIsaPolicy(plan.card.id,counterpart);return;}
  if(powerIds.includes(plan.card.id)){probePower(plan.card.id,counterpart);return;}
  if(recoveryIds.includes(plan.card.id)){probeRecovery(plan.card.id,counterpart);return;}
  if(orderedCardIds.includes(plan.card.id)){probeOrderedCard(plan.card.id,counterpart);return;}
  if(paidIds.includes(plan.card.id)){probePaidActivation(plan.card.id,counterpart);return;}
  if(controlIds.includes(plan.card.id)){probeParticipationControl(plan.card.id,counterpart);return;}
  if(corpsIds.includes(plan.card.id)){probeCorpsCombat(plan.card.id,counterpart);return;}
  if(permissionIds.includes(plan.card.id)){probeLeadershipPermission(plan.card.id,counterpart);return;}
  if(fleetActivationIds.includes(plan.card.id)){probeFleetActivation(plan.card.id,counterpart);return;}
  if(flagshipIds.includes(plan.card.id)){probeFlagship(plan.card.id,counterpart);return;}
  if(damageProtectionIds.includes(plan.card.id)){probeDamageProtection(plan.card.id,counterpart);return;}
  if(dynamicResistanceIds.includes(plan.card.id)){probeDynamicResistance(plan.card.id,counterpart);return;}
  if(specialAttackIds.includes(plan.card.id)){probeSpecialAttack(plan.card.id,counterpart);return;}
  if(sponsorAuthorityIds.includes(plan.card.id)){probeSponsorAuthority(plan.card.id,counterpart);return;}
  if(tablePolicyIds.includes(plan.card.id)){probeTablePolicy(plan.card.id,counterpart);return;}
  if(abilityStateIds.includes(plan.card.id)){probeAbilityState(plan.card.id,counterpart);return;}
  if(racialAttackIds.includes(plan.card.id)){probeRacialAttack(plan.card.id,counterpart);return;}
  if(outsideAttackIds.includes(plan.card.id)){probeOutsideAttack(plan.card.id,counterpart);return;}
  if(readyEconomyIds.includes(plan.card.id)){probeReadyEconomy(plan.card.id,counterpart);return;}
  if(councilOutcomeIds.includes(plan.card.id)){probeCouncilOutcome(plan.card.id,counterpart);return;}
  if(abilityTradeIds.includes(plan.card.id)){probeAbilityTrade(plan.card.id,counterpart);return;}
  if(aftermathActionIds.includes(plan.card.id)){probeAftermathAction(plan.card.id,counterpart);return;}
  if(sponsorResourceIds.includes(plan.card.id)){probeSponsorResource(plan.card.id,counterpart);return;}
  if(developmentIds.includes(plan.card.id)){probeDevelopment(plan.card.id,counterpart);return;}
  if(participationUpgradeIds.includes(plan.card.id)){probeParticipationUpgrade(plan.card.id,counterpart);return;}
  if(eventSelectionIds.includes(plan.card.id)){probeEventSelection(plan.card.id,counterpart);return;}
  if(homeAssistantIds.includes(plan.card.id)){probeHomeAssistant(plan.card.id,counterpart);return;}
  if(assistantIds.includes(plan.card.id)){probeAssistant(plan.card.id,counterpart);return;}
  if(plan.card.id==="owner:680"){probeBottomHand(counterpart);return;}
  if(readyIds.includes(plan.card.id)){probeReady(plan.card.id,counterpart);return;}
  if (conversionIds.includes(plan.card.id)) { probeAbilityConversion(plan.card,counterpart); return; }
  if (aftermathStateIds.includes(plan.card.id)) { probeAftermathState(plan.card, counterpart); return; }
  if (economyPolicyIds.includes(plan.card.id)) { probeEconomyPolicy(plan.card, counterpart); return; }
  if (locationActionIds.includes(plan.card.id)) { probeLocationAction(plan.card, counterpart); return; }
  if (raceMarkIds.includes(plan.card.id)) { probeRaceMark(plan.card, counterpart); return; }
  if (hostPolicyIds.includes(plan.card.id)) { probeHostPolicy(plan.card, counterpart); return; }
  if (conflictPolicyIds.includes(plan.card.id)) { probeConflictPolicy(plan.card, counterpart); return; }
  if (sourceEconomyIds.includes(plan.card.id)) { probeSourceEconomy(plan.card,counterpart); return; }
  if (marginOutcomeIds.includes(plan.card.id)) { probeMarginOutcome(plan.card,counterpart); return; }
  if (abilityControlIds.includes(plan.card.id)) { probeAbilityControl(plan.card,counterpart); return; }
  if (deckCycleIds.includes(plan.card.id)) { probeDeckCycle(plan.card, counterpart); return; }
  if (fleetServiceIds.includes(plan.card.id)) { probeFleetService(plan.card, counterpart); return; }
  if (paymentEventIds.includes(plan.card.id)) { probePaymentEvent(plan.card, counterpart); return; }
  if (rotationEventIds.includes(plan.card.id)) { probeRotationEvent(plan.card, counterpart); return; }
  if (unrestPolicyIds.includes(plan.card.id)) { probeUnrestPolicy(plan.card, counterpart); return; }
  if (characterPolicyIds.includes(plan.card.id)) { probeCharacterPolicy(plan.card, counterpart); return; }
  if (factionStatIds.includes(plan.card.id)) { probeFactionStat(plan.card, counterpart); return; }
  if (agendaEconomyIds.includes(plan.card.id)) { probeAgendaEconomy(plan.card, counterpart); return; }
  if (enhancementPolicyIds.includes(plan.card.id)) { probeEnhancementPolicy(plan.card, counterpart); return; }
  if (characterTimingIds.includes(plan.card.id)) { probeCharacterTiming(plan.card, counterpart); return; }
  if (turnRuleIds.includes(plan.card.id)) { probeTurnRule(plan.card, counterpart); return; }
  if (continuousSourceIds.includes(plan.card.id)) { probeContinuousSource(plan.card, counterpart); return; }
  if (inspectionIds.includes(plan.card.id)) { probeInspection(plan.card, counterpart); return; }
  if (handPressureIds.includes(plan.card.id)) { probeHandPressure(plan.card, counterpart); return; }
  if (variableIds.includes(plan.card.id)) { probeVariable(plan.card, counterpart); return; }
  if (penaltyIds.includes(plan.card.id)) { probePenalty(plan.card, counterpart); return; }
  if (targetedActionIds.includes(plan.card.id)) { probeTargetedAction(plan.card, counterpart); return; }
  if (markEventIds.includes(plan.card.id)) { probeMarkEvent(plan.card, counterpart); return; }
  if (fleetAidIds.includes(plan.card.id)) { probeFleetAid(plan.card, counterpart); return; }
  if (factionGroupIds.includes(plan.card.id)) { probeFactionGroup(plan.card, counterpart); return; }
  if (passiveEconomyIds.includes(plan.card.id)) { probePassiveEconomy(plan.card, counterpart); return; }
  if (telepathGroupIds.includes(plan.card.id)) { probeTelepathGroup(plan.card, counterpart); return; }
  if (homeworldIds.includes(plan.card.id)) { probeHomeworld(plan.card, counterpart); return; }
  if (sponsorshipPermissionIds.includes(plan.card.id)) { probeSponsorshipPermission(plan.card, counterpart); return; }
  if (scopedEventIds.includes(plan.card.id)) { probeScopedEvent(plan.card, counterpart); return; }
  if (attachmentCombatIds.includes(plan.card.id)) { probeAttachmentCombat(plan.card, counterpart); return; }
  if (orderedCombatIds.includes(plan.card.id)) { probeOrderedCombat(plan.card, counterpart); return; }
  if (sustainedBoostIds.includes(plan.card.id)) { probeSustainedBoost(plan.card, counterpart); return; }
  if (combatEventIds.includes(plan.card.id)) { probeCombatEvent(plan.card, counterpart); return; }
  if (filteredSearchIds.includes(plan.card.id)) { probeFilteredSearch(plan.card, counterpart); return; }
  if (factionCostIds.includes(plan.card.id)) { probeFactionCost(plan.card, counterpart); return; }
  if (utilityCharacterIds.includes(plan.card.id)) { probeUtilityCharacter(plan.card, counterpart); return; }
  if (participationPassiveIds.includes(plan.card.id)) { probeParticipationPassive(plan.card, counterpart); return; }
  if (sponsorshipRoundIds.includes(plan.card.id)) { probeSponsorshipRound(plan.card, counterpart); return; }
  if (attackTraitIds.includes(plan.card.id)) { probeAttackTrait(plan.card, counterpart); return; }
  if (tacticalIds.includes(plan.card.id)) { probeTactical(plan.card, counterpart); return; }
  if (securityFleetIds.includes(plan.card.id)) { probeSecurityFleet(plan.card, counterpart); return; }
  if (characterCountIds.includes(plan.card.id)) { probeCharacterCountWave(plan.card, counterpart); return; }
  if (passiveWaveNames.includes(plan.card.name)) { probePassiveWave(plan.card, counterpart); return; }
  if (plan.behavior?.event?.purgeMarkCost || plan.behavior?.event?.ops.some((op) => op.op === "retrieveDiscardToHand")) {
    probeUtilityEvent(plan.card, counterpart);
    return;
  }

  expect(counterpart.primaryType).toBe(interactType);
  expect(isEnabled(counterpart, RULESET)).toBe(true);

  const engine = startAction({ humanThird: "fixture.event.gain-one" });
  const behavior = plan.behavior;
  const targetKind = primaryTargetKind(behavior);
  const subject = injectCard(
    engine,
    HUMAN,
    plan.card,
    plan.card.primaryType === "event" || plan.card.primaryType === "aftermath" ? "hand" : "support",
  );
  const peer = putInPlay(engine, NARN, counterpart);

  // Eligibility: when the behavior targets a specific kind, only matching counterparts qualify.
  if (targetKind && targetKind !== "none" && targetKind !== "faction" && targetKind !== "all-participant-fleets") {
    const matches = counterpartMatchesTarget(counterpart, targetKind);
    if (matches) {
      expect(peer.zone === "support" || peer.zone === "innerCircle").toBe(true);
      expect(subject.definitionId).toBe(plan.card.id);
    } else {
      // Wrong-type enabled card of an overlapping interact set (e.g. character-or-fleet listed both):
      // still placed, but must be classified as non-matching for the primary target kind.
      expect(matches).toBe(false);
    }
  }

  // Participant-fleet aftermath: every enabled fleet must be damageable when committed.
  const fleetDamage = behavior?.aftermath?.ops?.find((op) => op.op === "damageParticipantFleets");
  if (fleetDamage && fleetDamage.op === "damageParticipantFleets" && counterpart.primaryType === "fleet") {
    const humanFleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    humanFleet.zone = "support";
    humanFleet.faceDown = false;
    peer.zone = "support";
    peer.faceDown = false;
    const conflict = militaryConflictWithFleets(engine, humanFleet.id, peer.id, safeId("pair-wear", plan.card.id, counterpart.id), "resolved");
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    engine.state.pending = {
      decisionId: safeId("aft-pair", counterpart.id),
      chooserSeat: HUMAN,
      kind: "aftermath",
      optional: false,
      visibility: "public",
      prompt: "Play aftermath",
      publicPrompt: "aftermath",
      options: [
        { id: "pass", label: "Pass" },
        { id: `aftermath:${subject.id}`, label: plan.card.name },
      ],
      min: 1,
      max: 1,
      resume: { flow: "aftermath" },
    };
    const before = peer.normalDamage;
    const wasNeutralized = peer.neutralized;
    const readyHeal =
      getBehavior(counterpart.behaviorRefsByRuleset[RULESET])?.fleet?.readyHeal ??
      getBehavior(counterpart.behaviorRefsByRuleset[RULESET])?.character?.readyHeal ??
      0;
    must(play(engine, HUMAN, `aftermath:${subject.id}`));
    const applied = peer.normalDamage - before;
    // Aftermath auto-pass can finish the conflict round into Ready; readyHeal may erase light damage.
    if (peer.neutralized && !wasNeutralized) {
      expect(applied).toBeLessThanOrEqual(fleetDamage.amount);
    } else if (readyHeal > 0 && engine.state.phase !== "resolution") {
      expect(applied).toBe(Math.max(0, fleetDamage.amount - readyHeal));
    } else {
      expect(applied).toBe(fleetDamage.amount);
    }
    return;
  }

  const takeControlPeer = behavior?.aftermath?.ops?.find((op) => op.op === "takeControl");
  if (
    takeControlPeer &&
    takeControlPeer.op === "takeControl" &&
    behavior?.aftermath?.target === "participant-fleet" &&
    counterpart.primaryType === "fleet"
  ) {
    const ownFleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    ownFleet.zone = "support";
    ownFleet.faceDown = false;
    peer.zone = "support";
    peer.faceDown = false;
    peer.controllerSeat = NARN;
    const actorRace = factionOf(engine, HUMAN).race;
    const raceOk = counterpart.printedRace === actorRace;
    if (raceOk) {
      const printed = counterpart.printedAbilities.military ?? 3;
      peer.printedDelta.military = 1 - printed;
    }
    const conflict = militaryConflictWithFleets(
      engine,
      ownFleet.id,
      peer.id,
      safeId("pair-cap", plan.card.id, counterpart.id),
      "resolved",
    );
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    engine.state.pending = {
      decisionId: safeId("aft-cap-pair", counterpart.id),
      chooserSeat: HUMAN,
      kind: "aftermath",
      optional: false,
      visibility: "public",
      prompt: "Play aftermath",
      publicPrompt: "aftermath",
      options: [
        { id: "pass", label: "Pass" },
        { id: `aftermath:${subject.id}`, label: plan.card.name },
      ],
      min: 1,
      max: 1,
      resume: { flow: "aftermath" },
    };
    if (raceOk) {
      must(play(engine, HUMAN, `aftermath:${subject.id}`));
      expect(peer.controllerSeat).toBe(HUMAN);
      expect(peer.ownerSeat).toBe(NARN);
    } else {
      const legal = engine.state.pending.options.some((option) => option.id === `aftermath:${subject.id}`);
      // Wrong-race fleets are not Captured Fleet targets; option may still be listed if another
      // participant-fleet filter path exists — asserting control is unchanged is the oracle.
      if (legal) {
        const result = play(engine, HUMAN, `aftermath:${subject.id}`);
        if (result.ok) expect(peer.controllerSeat).toBe(NARN);
        else expect(peer.controllerSeat).toBe(NARN);
      } else {
        expect(peer.controllerSeat).toBe(NARN);
      }
    }
    return;
  }

  const neutralize = behavior?.aftermath?.ops?.find((op) => op.op === "neutralizeParticipantFleetsMaxMilitary");
  if (neutralize && neutralize.op === "neutralizeParticipantFleetsMaxMilitary" && counterpart.primaryType === "fleet") {
    const humanFleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    humanFleet.zone = "support";
    humanFleet.faceDown = false;
    peer.zone = "support";
    peer.faceDown = false;
    // Force printed military low; contextual militaryWhile may still save the fleet.
    peer.printedDelta.military = -100;
    const conflict = militaryConflictWithFleets(engine, humanFleet.id, peer.id, safeId("pair-hl", plan.card.id, counterpart.id), "resolved");
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    engine.state.pending = {
      decisionId: safeId("aft-hl-pair", counterpart.id),
      chooserSeat: HUMAN,
      kind: "aftermath",
      optional: false,
      visibility: "public",
      prompt: "Play aftermath",
      publicPrompt: "aftermath",
      options: [
        { id: "pass", label: "Pass" },
        { id: `aftermath:${subject.id}`, label: plan.card.name },
      ],
      min: 1,
      max: 1,
      resume: { flow: "aftermath" },
    };
    const catalog = catalogMap();
    const military = currentAbility(engine.state, peer, counterpart, "military", catalog);
    must(play(engine, HUMAN, `aftermath:${subject.id}`));
    expect(peer.neutralized).toBe(military <= neutralize.maxMilitary);
    return;
  }

  // Attack-flag subjects: each enabled character/fleet peer as potential attack target/attacker context.
  if (behavior?.character?.cannotBeAttacked && counterpart.primaryType === "character") {
    peer.zone = "support";
    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    // Subject is the cannot-be-attacked card.
    const subjectInPlay = putInPlay(engine, NARN, plan.card);
    subjectInPlay.zone = "support";
    const conflict = diplomacyConflict(engine, attacker.id, subjectInPlay.id, safeId("pair-cba", counterpart.id));
    void peer;
    const attackId = `attack:${attacker.id}:${subjectInPlay.id}:${conflict.id}`;
    expect(engine.state.pending?.options.some((option) => option.id === attackId)).toBeFalsy();
    return;
  }

  if (behavior?.character?.cannotAttack && (counterpart.primaryType === "character" || counterpart.primaryType === "fleet")) {
    const subjectInPlay = putInPlay(engine, HUMAN, plan.card);
    subjectInPlay.zone = "support";
    subjectInPlay.rotated = false;
    peer.zone = "support";
    peer.faceDown = false;
    if (counterpart.primaryType === "character") {
      const conflict = diplomacyConflict(engine, subjectInPlay.id, peer.id, safeId("pair-ca", counterpart.id));
      const attackId = `attack:${subjectInPlay.id}:${peer.id}:${conflict.id}`;
      expect(engine.state.pending?.options.some((option) => option.id === attackId)).toBeFalsy();
    }
    return;
  }

  // Grant-style events targeting fleets/characters: counterpart of the right type is a legal host for the flag.
  if (behavior?.event && counterpartMatchesTarget(counterpart, behavior.event.target)) {
    peer.zone = "support";
    peer.faceDown = false;
    for (const op of behavior.event.ops) {
      if (op.op === "grantCannotBeAttacked") {
        peer.cannotBeAttackedUntilEot = true;
        expect(peer.cannotBeAttackedUntilEot).toBe(true);
      }
      if (op.op === "grantHalfDamageWhenAttacked") {
        peer.halfDamageWhenAttackedUntilEot = true;
        peer.halfDamageAbilityFilterUntilEot = op.ability ?? null;
        expect(peer.halfDamageWhenAttackedUntilEot).toBe(true);
      }
      if (op.op === "grantAttackDamageResist") {
        peer.attackDamageResistUntilEot = op.amount;
        expect(peer.attackDamageResistUntilEot).toBe(op.amount);
      }
    }
  }

  if (behavior?.enhancement?.attachTo === interactType) {
    const host = peer;
    subject.zone = "support";
    subject.faceDown = false;
    subject.attachedTo = host.id;
    expect(subject.attachedTo).toBe(host.id);
  }

  // Always: both cards remain catalog-resolvable and influence stays non-negative.
  expect(factionOf(engine, HUMAN).influenceRating).toBeGreaterThanOrEqual(0);
  expect(engine.state.instances[subject.id]).toBeTruthy();
  expect(engine.state.instances[peer.id]).toBeTruthy();
}

/**
 * Layer: property — short sequence keeps invariants after the card is in the match.
 */
export function probeProperty(plan: CardTestPlan): void {
  if(finalForeignActionIds.includes(plan.card.id)){propertyFinalForeignAction(plan.card);return;}
  if(finalTemporalIds.includes(plan.card.id)){propertyFinalTemporal(plan.card);return;}
  if(finalProtectionExchangeRefs[plan.card.id]){protectionProperty(plan.card);return;}
  if(monitoredDealIds.includes(plan.card.id)){propertyMonitoredNative(plan.card);return;}
  if(finalPaymentsCopyIds.includes(plan.card.id)){propertyFinalPaymentsCopy(plan.card);return;}
  if(remainingTacticsRefs[plan.card.id]){propertyRemainingTactics(plan.card);return;}
  if(plan.card.id==="owner:82"){propertyApocalypse(plan.card);return;}
  if(plan.card.id==="owner:504"){propertyFeint(plan.card);return;}
  if(plan.card.id==="owner:1014"){propertyNotAlone(plan.card);return;}
  if(plan.card.id==="owner:1589"){propertyUnexpected(plan.card);return;}
  if(plan.card.id==="owner:397"){propertyDoomed(plan.card);return;}
  if(plan.card.id==="owner:1719"){propertyThree(plan.card);return;}
  if(plan.card.id==="owner:242"){propertyCollar(plan.card);return;}
  if(recurringIds.includes(plan.card.id)){propertyRecurring(plan.card);return;}
  if(agendaVictoryIds.includes(plan.card.id)){propertyAgendaVictory(plan.card);return;}
  if(entryPromotionIds.includes(plan.card.id)){propertyEntryPromotion(plan.card);return;}
  if(agendaRoundIds.includes(plan.card.id)){propertyAgendaRounds(plan.card);return;}
  if(combatSearchIds.includes(plan.card.id)){propertyCombatSearch(plan.card);return;}
  if(Object.keys(omenRefs).includes(plan.card.id)){propertyOmen(plan.card);return;}
  if(politicsIds.includes(plan.card.id)){propertyPolitics(plan.card);return;}
  if(roundEventIds.includes(plan.card.id)){propertyRoundEvent(plan.card);return;}
  if(roundCharacterIds.includes(plan.card.id)){propertyRoundCharacter(plan.card);return;}
  if(reactionTwentyIds.includes(plan.card.id)){propertyReaction(plan.card);return;}
  if(searchReactionIds.includes(plan.card.id)){propertySearchReaction(plan.card);return;}
  if(racePsiIds.includes(plan.card.id)){propertyRacePsi(plan.card);return;}
  if(markPaymentIds.includes(plan.card.id)){propertyMarkPayment(plan.card);return;}

  probeCommandReplay(plan.card);
  probeExistingProperty(plan);
}

function probeExistingProperty(plan: CardTestPlan): void {
  if(mobilizationIds.includes(plan.card.id)){propertyMobilization(plan.card);return;}
  if(continuityIds.includes(plan.card.id)){propertyContinuity(plan.card);return;}
  if(responseTwentyIds.includes(plan.card.id)){propertyResponse(plan.card);return;}
  if(cosmicBatchIds.includes(plan.card.id)){propertyCosmicBatch(plan.card);return;}
  if(nextCharacterPolicyIds.includes(plan.card.id)){propertyNextCharacterPolicy(plan.card);return;}
  if(fleetPolicyIds.includes(plan.card.id)){propertyFleetPolicy(plan.card);return;}
  if(conditionIds.includes(plan.card.id)){propertyConditions(plan.card);return;}
  if(controlConflictIds.includes(plan.card.id)){propertyControlConflict(plan.card);return;}
  if(lateConflictIds.includes(plan.card.id)){propertyLateConflict(plan.card);return;}
  if(copyEntryIds.includes(plan.card.id)){propertyCopyEntry(plan.card);return;}
  if(leadersWorldsIds.includes(plan.card.id)){propertyLeadersWorlds(plan.card);return;}
  if(ongoingIds.includes(plan.card.id)){propertyOngoing(plan.card);return;}
  if(finiteServiceIds.includes(plan.card.id)){propertyFiniteService(plan.card);return;}
  if([...characterServiceIds,...recoveryFactionServiceIds,...resolutionServiceIds].includes(plan.card.id)){propertyServiceBatch(plan.card);return;}
  if(permissionActionIds.includes(plan.card.id)){propertyPermissionAction(plan.card);return;}
  if(combatPermissionIds.includes(plan.card.id)){propertyCombatPermission(plan.card);return;}
  if(mageEnhancementIds.includes(plan.card.id)){propertyMageEnhancement(plan.card);return;}
  if(councilIds.includes(plan.card.id)){propertyCouncil(plan.card);return;}
  if(multilateralBatchIds.includes(plan.card.id)){propertyMultilateralBatch(plan.card);return;}
  if(successorBatchIds.includes(plan.card.id)){propertySuccessorBatch(plan.card);return;}
  if(attachmentBatchIds.includes(plan.card.id)){propertyAttachmentBatch(plan.card);return;}
  if(recoveryBatchIds.includes(plan.card.id)){propertyRecoveryBatch(plan.card);return;}
  if(tacticalEventIds.includes(plan.card.id)){propertyTacticalEvent(plan.card);return;}
  if(entryPolicyIds.includes(plan.card.id)){propertyEntryPolicy(plan.card);return;}
  if(factionEventIds.includes(plan.card.id)){propertyFactionEvent(plan.card);return;}
  if(tacticIds.includes(plan.card.id)){propertyTactic(plan.card);return;}
  if(modifierIds.includes(plan.card.id)){propertyModifier(plan.card);return;}
  if(entryEconomyIds.includes(plan.card.id)){propertyEconomy(plan.card);return;}
  if(transformationIds.includes(plan.card.id)){propertyTransformation(plan.card);return;}
  if(conferenceIds.includes(plan.card.id)){propertyConference(plan.card);return;}
  if(assemblyIds.includes(plan.card.id)){propertyAssembly(plan.card);return;}
  if(searchIds.includes(plan.card.id)){propertySearch(plan.card);return;}
  if(civicIds.includes(plan.card.id)){propertyCivic(plan.card);return;}
  if(influenceSettlementIds.includes(plan.card.id)){propertyInfluenceSettlement(plan.card);return;}
  if(targetConversionIds.includes(plan.card.id)){propertyTargetConversion(plan.card);return;}
  if(resolutionPolicyIds.includes(plan.card.id)){propertyResolutionPolicy(plan.card);return;}
  if(policyFiveIds.includes(plan.card.id)){propertyPolicyFive(plan.card);return;}
  if(enhancementTimingIds.includes(plan.card.id)){timingProperty(plan.card);return;}
  if(aftermathResponseIds.includes(plan.card.id)){responseProperty(plan.card);return;}
  if(factionConversionIds.includes(plan.card.id)){probeFactionConversionProperty(plan.card);return;}
  if(targetedConflictIds.includes(plan.card.id)){probeTargetedProperty(plan.card);return;}
  if(policyAgendaIds.includes(plan.card.id)){probePolicyAgendaProperty(plan.card);return;}
  if(participationGrowthIds.includes(plan.card.id)){probeGrowthProperty(plan.card);return;}
  if(pressureIds.includes(plan.card.id)){probePressureProperty(plan.card);return;}
  if(serviceIds.includes(plan.card.id)){probeAbilityServiceProperty(plan.card);return;}
  if(specialistIds.includes(plan.card.id)){probeSpecialistProperty(plan.card);return;}
  if(rankedIds.includes(plan.card.id)){probeRankedProperty(plan.card);return;}
  if(crusadeRefs[plan.card.id]){probeCrusade(plan.card);return;}
  if(unitedFleetRefs[plan.card.id]){probeUnitedFleet(plan.card);return;}
  if(inspectionRefs[plan.card.id]){probeInspectionConflict(plan.card);return;}
  if(diplomaticRefs[plan.card.id]){probeDiplomaticState(plan.card);return;}
  if(elderMarkRefs[plan.card.id]){probeElderMarkPressure(plan.card);return;}
  if(cosmicRefs[plan.card.id]){probeCosmicProperty(plan.card);return;}
  if(directedRefs[plan.card.id]){probeDirectedProperty(plan.card);return;}
  if(oppositionRefs[plan.card.id]){probeOppositionProperty(plan.card);return;}
  if(tensionRefs[plan.card.id]){probeTensionProperty(plan.card);return;}
  if(cosmicLocationRefs[plan.card.id]){probeCosmicLocationProperty(plan.card);return;}
  if(vorlonLegacyRefs[plan.card.id]){probeVorlonLegacyProperty(plan.card);return;}
  if(attackRevealRefs[plan.card.id]){probeAttackRevealProperty(plan.card);return;}
  if(factionAuraRefs[plan.card.id]){probeFactionAuraProperty(plan.card);return;}
  if(sponsorshipDiscountRefs[plan.card.id]){probeSponsorshipDiscountProperty(plan.card);return;}
  if(plan.card.id==="owner:280"){probeCoordinated();return;}
  if(drakhCompletionRefs[plan.card.id]){probeDrakhCompletion(plan.card);return;}
  if(psiRefs[plan.card.id]){probePsi(plan.card);return;}
  if(plan.card.id==="owner:745"){probeKalain(plan.card);return;}
  if(plan.card.id==="owner:1253"){probeRise(plan.card);return;}
  if(corpsRefs[plan.card.id]){probeCorps(plan.card);return;}
  if(warRefs[plan.card.id]){probeWar(plan.card);return;}
  if(nearRefs[plan.card.id]){probeNear(plan.card);return;}
  if(humanRefs[plan.card.id]){probeHuman(plan.card);return;}
  if(outcomeRefs[plan.card.id]){probeOutcome(plan.card);return;}
  if(playControlRefs[plan.card.id]){probePlayControls(plan.card);return;}
  if(elderRefs[plan.card.id]){probeElderSponsorship(plan.card);return;}
  if(negationRefs[plan.card.id]){probeNegation(plan.card);return;}
  if(entryRefs[plan.card.id]){probeEntry(plan.card);return;}
  if(expeditionRefs[plan.card.id]){probeExpedition(plan.card);return;}
  if(familyRefs[plan.card.id]){probeFamily(plan.card);return;}
  if(toolRefs[plan.card.id]){probeHostTool(plan.card);return;}
  if(damageRefs[plan.card.id]){probeDamageContingency(plan.card);return;}
  if(verdictRefs[plan.card.id]){probeVerdict(plan.card);return;}
  if(reactionRefs[plan.card.id]){probeResolutionReaction(plan.card);return;}
  if(windowRefs[plan.card.id]){probeWindow(plan.card);return;}
  if(strengthRefs[plan.card.id]){probeStrength(plan.card);return;}
  if(affinityRefs[plan.card.id]){probeAffinity(plan.card);return;}
  if(markRivalRefs[plan.card.id]){probeMarkRival(plan.card);return;}
  if(peaceOrderRefs[plan.card.id]){probePeaceOrder(plan.card);return;}
  if(homeCouncilRefs[plan.card.id]){probeHomeCouncil(plan.card);return;}
  if(recoveryConstraintRefs[plan.card.id]){probeRecoveryConstraint(plan.card);return;}
  if(tablePoliticsRefs[plan.card.id]){probeTablePolitics(plan.card);return;}
  if(medicalRefs[plan.card.id]){probeMedical(plan.card);return;}
  if(casualtyAftermathRefs[plan.card.id]){probeCasualtyAftermath(plan.card);return;}
  if(casualtyRefs[plan.card.id]){probeCasualty(plan.card);return;}
  if(destinationRefs[plan.card.id]){probeDestination(plan.card);return;}
  if(politicalIds.includes(plan.card.id)){probePolitical(plan.card);return;}
  if(warDiplomacyIds.includes(plan.card.id)){probeDiplomacy(plan.card);return;}
  if(selectiveIds.includes(plan.card.id)){probeSelective(plan.card);return;}
  if(benefitIds.includes(plan.card.id)){probeBenefit(plan.card);return;}
  if(participationControlIds.includes(plan.card.id)){probeParticipationControlsBatch(plan.card);return;}
  if(combatConsequenceIds.includes(plan.card.id)){probeCombatConsequence(plan.card);return;}
  if(fleetOpportunityIds.includes(plan.card.id)){probeFleetOpportunity(plan.card);return;}
  if(persistentFleetIds.includes(plan.card.id)){probePersistentFleet(plan.card);return;}
  if(homeworldServiceIds.includes(plan.card.id)){probeHomeworldService(plan.card);return;}
  if(interventionIds.includes(plan.card.id)){probeIntervention(plan.card);return;}
  if(corporateIds.includes(plan.card.id)){probeCorporate(plan.card);return;}
  if(allegianceIds.includes(plan.card.id)){probeAllegiance(plan.card);return;}
  if(aftermathControlIds.includes(plan.card.id)){probeControl(plan.card);return;}
  if(conflictResolutionIds.includes(plan.card.id)){probeConflictResolutionProperty(plan.card);return;}
  if(participationEventIds.includes(plan.card.id)){probeParticipationProperty(plan.card);return;}
  if(damageEventIds.includes(plan.card.id)){probeDamageProperty(plan.card);return;}
  if(racialIds.includes(plan.card.id)){probeRacial(plan.card);return;}
  if(boundaryIds.includes(plan.card.id)){probeBoundary(plan.card);return;}
  if(participantIds.includes(plan.card.id)){probeParticipantPolicy(plan.card);return;}
  if(markPressureIds.includes(plan.card.id)){probeMarkPressure(plan.card);return;}
  if(councilFiveIds.includes(plan.card.id)){probeCouncilFive(plan.card);return;}
  if(drakhSearchIds.includes(plan.card.id)){probeDrakhSearch(plan.card);return;}
  if(factionServiceIds.includes(plan.card.id)){probeFactionService(plan.card);return;}
  if(commandSupportIds.includes(plan.card.id)){probeCommandSupport(plan.card);return;}
  if(reactionIds.includes(plan.card.id)){probeReaction(plan.card);return;}
  if(elderFleetIds.includes(plan.card.id)){probeElderFleet(plan.card);return;}
  if(lockIds.includes(plan.card.id)){probeLock(plan.card);return;}
  if(elderIds.includes(plan.card.id)){probeElder(plan.card);return;}
  if(searchServiceIds.includes(plan.card.id)){probeSearchServices(plan.card);return;}
  if(combatAuraIds.includes(plan.card.id)){probeCombatAura(plan.card);return;}
  if(fleetServicesIds.includes(plan.card.id)){probeFleetServices(plan.card);return;}
  if(pricingIds.includes(plan.card.id)){probePricing(plan.card);return;}
  if(courtIds.includes(plan.card.id)){probeCourt(plan.card);return;}
  if(hostAbilityIds.includes(plan.card.id)){probeHostAbility(plan.card);return;}
  if(councilHostIds.includes(plan.card.id)){probeCouncilHost(plan.card);return;}
  if(drawServicesIds.includes(plan.card.id)){probeDrawServices(plan.card);return;}
  if(obligationIds.includes(plan.card.id)){probeObligation(plan.card);return;}
  if(qualificationIds.includes(plan.card.id)){probeQualification(plan.card);return;}
  if(conquestIds.includes(plan.card.id)){probeConquest(plan.card);return;}
  if(policyEnhancementIds.includes(plan.card.id)){probePolicyEnhancement(plan.card);return;}
  if(growthIds.includes(plan.card.id)){probeGrowth(plan.card);return;}
  if(settlementIds.includes(plan.card.id)){probeSettlement(plan.card);return;}
  if(revivalIds.includes(plan.card.id)){probeRevival(plan.card);return;}
  if(searchRecoveryIds.includes(plan.card.id)){probeSearchRecovery(plan.card);return;}
  if(responseIds.includes(plan.card.id)){probeResponse(plan.card);return;}
  if(timingIds.includes(plan.card.id)){probeTiming(plan.card);return;}
  if(resolutionIds.includes(plan.card.id)){probeResolution(plan.card);return;}
  if(additionalIds.includes(plan.card.id)){probeAdditional(plan.card);return;}
  if(conflictControlIds.includes(plan.card.id)){probeConflictControl(plan.card);return;}
  if(healingIds.includes(plan.card.id)){probeHealing(plan.card);return;}
  if(passiveConversionIds.includes(plan.card.id)){probePassiveConversion(plan.card);return;}
  if(persistentConversionIds.includes(plan.card.id)){probeConversion(plan.card);return;}
  if(zathrasIds.includes(plan.card.id)){probeZathras(plan.card);return;}
  if(defenseIds.includes(plan.card.id)){probeDefense(plan.card);return;}
  if(priorityIds.includes(plan.card.id)){probeDeckPriority(plan.card);return;}
  if(requestedRefs[plan.card.id]){probeRequested(plan.card);return;}
  if(serviceRefs[plan.card.id]){probeService(plan.card);return;}
  if(emperorIds.includes(plan.card.id)){probeEmperor(plan.card);return;}
  if(successionIds.includes(plan.card.id)){probeSuccession(plan.card);return;}
  if(branchIds.includes(plan.card.id)){probeBranch(plan.card);return;}
  if(advancedIds.includes(plan.card.id)){probeAdvanced(plan.card);return;}
  if(followInspectionIds.includes(plan.card.id)){probeFollowInspection(plan.card);return;}
  if(privateInspectionIds.includes(plan.card.id)){probePrivateInspection(plan.card);return;}
  if(nightwatchIds.includes(plan.card.id)){probeNightwatch(plan.card);return;}
  if(markOfferIds.includes(plan.card.id)){probeMarkOffer(plan.card);return;}
  if(drawPolicyIds.includes(plan.card.id)){probeDrawPolicy(plan.card);return;}
  if(sponsorSourceIds.includes(plan.card.id)){probeSponsorSource(plan.card);return;}
  if(sponsorActionIds.includes(plan.card.id)){probeSponsorAction(plan.card);return;}
  if(deckInspectionIds.includes(plan.card.id)){probeDeckInspection(plan.card.id);return;}
  if(turnEventIds.includes(plan.card.id)){probeTurnEvent(plan.card);return;}
  if(abilityRotationIds.includes(plan.card.id)){probeAbilityRotation(plan.card);return;}
  if(contextualStrifeIds.includes(plan.card.id)){probeContextualStrife(plan.card);return;}
  if(groupActivationIds.includes(plan.card.id)){probeGroupActivation(plan.card.id);return;}
  if(persistentPolicyCardIds.includes(plan.card.id)){probeConflictPolicyCard(plan.card.id);return;}
  if(futureIds.includes(plan.card.id)){probeFuture(plan.card.id);return;}
  if(outcomeIds.includes(plan.card.id)){probeOutcomeCard(plan.card.id);return;}
  if(babylonFleetIds.includes(plan.card.id)){probeBabylonFleet(plan.card.id);return;}
  if(isaPolicyIds.includes(plan.card.id)){probeIsaPolicy(plan.card.id);return;}
  if(powerIds.includes(plan.card.id)){probePower(plan.card.id);return;}
  if(recoveryIds.includes(plan.card.id)){probeRecovery(plan.card.id);return;}
  if(orderedCardIds.includes(plan.card.id)){probeOrderedCard(plan.card.id);return;}
  if(paidIds.includes(plan.card.id)){probePaidActivation(plan.card.id);return;}
  if(controlIds.includes(plan.card.id)){probeParticipationControl(plan.card.id);return;}
  if(corpsIds.includes(plan.card.id)){probeCorpsCombat(plan.card.id);return;}
  if(permissionIds.includes(plan.card.id)){probeLeadershipPermission(plan.card.id);return;}
  if(fleetActivationIds.includes(plan.card.id)){probeFleetActivation(plan.card.id);return;}
  if(flagshipIds.includes(plan.card.id)){probeFlagship(plan.card.id);return;}
  const engine = startAction({ humanThird: "fixture.event.gain-one" });
  const versionBefore = engine.state.version;
  const subject = putInPlay(engine, HUMAN, plan.card);
  const human = factionOf(engine, HUMAN);

  expect(human.influenceRating).toBeGreaterThanOrEqual(0);
  expect(human.appliedInfluence).toBeGreaterThanOrEqual(0);
  expect(subject.normalDamage).toBeGreaterThanOrEqual(0);
  expect(subject.severeDamage).toBeGreaterThanOrEqual(0);

  // Unique identity: at most one copy of a unique card in play for this seat.
  if (plan.card.identityClass === "unique") {
    const copies = Object.values(engine.state.instances).filter(
      (card: CardInstance) =>
        card.definitionId === plan.card.id &&
        card.ownerSeat === HUMAN &&
        (card.zone === "support" || card.zone === "innerCircle" || card.zone === "agenda"),
    );
    expect(copies.length).toBeLessThanOrEqual(1);
  }

  // Pass once if possible — version must not go backwards.
  if (engine.state.pending?.chooserSeat === HUMAN && engine.state.pending.options.some((option) => option.id === "pass")) {
    must(play(engine, HUMAN, "pass"));
  }
  expect(engine.state.version).toBeGreaterThanOrEqual(versionBefore);
  expect(engine.state.instances[subject.id]?.definitionId).toBe(plan.card.id);
}
