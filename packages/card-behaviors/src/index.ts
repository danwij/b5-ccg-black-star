import type { AbilityName, MarkName, CardType } from "@b5/rules-api";
import { behaviorRegistry as byId, cardRulePack } from "./rule-pack";

/** Reviewed interaction metadata only; this does not enable Permanent Wound. R2:p134:e10. */
export const ORIGINAL_HOST_DAMAGE_PRINTINGS:ReadonlySet<string>=new Set(cardRulePack.originalHostDamagePrintings);

/** Reviewed predicates for a filtered main-deck search. */
export {directMilitaryLeadershipEvent,characterAbilityIncreasingEvent} from "./ability-search";
export type DeckSearchFilter = "military-leadership-event" | "wife-text" | "ranger-text" | "shadow-requirement" | "location" | "contingency" | "vorlon-requirement-or-picture" | "conspiracy-requirement" | "brakiri-ambassador" | "brakiri-character-or-fleet" | "character" | "character-enhancement" | "fleet-enhancement";

export type CombatRestriction = "no-attacks-on-actor-characters" | "no-psi-attacks" | "no-attack" | "no-being-attacked" | "no-attack-damage" | "no-damage-when-attacked" | "no-large-fleet-attackers" | "ignore-leader-military";

export type ConflictPolicyKind = "forbid-lost-aftermaths" | "stakes-marks" | "no-conflict-gains" | "dangerous-game" | "protect-aftermath" | "exclude-neutral" | "insufficient-support" | "intrigue-opposition" | "neutral-sponsor-cost";

export type TurnRuleKind = "final-action"|"temporary-aid"|"meddling-fleet-tax" | "influence-gain-ban" | "allies-income-ban" | "agenda-lock" | "growing-distrust" | "liquidation-resolution" | "good-press" | "opposition-sponsor-discount" | "elder-gain-limit" | "automatic-conflict-support" | "protect-babylon-loss" | "next-card-saving" | "ban-shadow-plays" | "ban-vorlon-plays" | "ban-own-shadow-plays" | "ban-own-vorlon-plays" | "discard-enhancement-eot" | "ignore-character-strife" | "no-conflict-income" | "open-conflict-declarations" | "no-victory-checks" | "event-cost-surcharge" | "no-free-draws" | "relaxation" | "doom-rotation-damage" | "same-race-attack-damage" | "fleet-severe-to-leader" | "unrest-play-surcharge" | "halve-sponsored-abilities" | "location-sponsorship" | "extra-card-conflict" | "catchup-draw" | "ignore-player-power" | "avert-tension" | "block-transfers" | "bogged-down" | "ignore-aftermath-outcome" | "no-conflicts" | "open-season" | "military-elder-fleets-only" | "no-draws" | "balance";


export interface AbilityConversion { source: AbilityName; as: AbilityName; whenTrait?:string; }

export interface ReadyActionSpec {
  preserve: boolean;
  withdraw?: boolean;
  own?: boolean;
  innerCircle?: boolean;
  otherController?: boolean;
  withdrawOnlyConflict?: string;
  noRepeatOnlyConflict?: string;
  noRepeatConflict?: boolean;
  banPreviousAction?: boolean;
  cost?: "highestAbility" | "halfPrintedCost";
}

export type CouncilVoteAction =
  | {kind:"isaAdmission";seat:string}
  | {kind:"warCrimes";conflictId:string}
  | {kind:"activateLastHope"}
  | {kind:"activateHeavyResistance"}
  | {kind:"continuityCompensation";conflictId:string}
  | {kind:"endTargetWarUnderBabylon"}
  | {kind:"militaryOpposition";amount:"babylon"|number;perYes?:boolean;stationLossOnSuccess?:boolean}
  | {kind:"recognizeLocation"}
  | {kind:"yesVoterAllowance";perYes:number}
  | {kind:"stopNewParticipants"}
  | {kind:"discardVoteSource"}
  | {kind:"activateHostPenalty"}
  | {kind:"abstainNoAmbassadors"}
  | { kind:"forceInfluence"; amount:number; perYes?:boolean }
  | { kind:"readyPayment"; who:"actor"|"target"; amount:number; timing:"ready"|"endReady" }
  | { kind:"babylon"; amount:number; perVote?:"yes"|"no" }
  | { kind:"conflictStrength"; role:"support"|"oppose"; amount:"babylon"|"no" }
  | { kind:"tensions"; amount:number; minimum:number }
  | { kind:"ambassadorMark"; mark:MarkName; amount:number }
  | { kind:"drawYesVoters"; amount:number }
  | { kind:"discardActor"; amount:number }
  | { kind:"actorInfluence"|"targetInfluence"; amount:number };
export interface CouncilVoteSpec { pass:CouncilVoteAction[]; fail:CouncilVoteAction[]; always?:CouncilVoteAction[] }

export type ParticipationPolicyKind = "mage-military"|"media-diplomacy"|"leadership-risk"|"racial-fleet-bonus"|"highest"|"full-ability"|"own-conflicts"|"above-it-all"|"abyss"|"sacrifice-play"|"fight-legends"|"vip";

export type RecoveryEventKind = "heroic"|"not-dead"|"position"|"ideals"|"triple";
export type TacticalEventKind = "breach"|"hostile"|"rampage"|"lashing"|"dragon"|"shot-dark";
export type CombatSearchPolicy="first-one"|"shot-dark"|"main-gun"|"trauma"|"valen";
export type OngoingCardPolicy = "galen"|"galen-ship"|"exodus"|"mothership"|"lobbyists"|"lochley"|"ceo"|"kosh"|"regent"|"jump-gate"|"gear"|"irrelevant"|"worth"|"portrait"|"master-all"|"bureaucratic"|"taunts"|"manifest"|"monopoly";

export type ResponseCardPolicy = "confrontation"|"tactical-error"|"protected"|"getaway"|"gathering"|"priorities"|"recalled"|"prohibited"|"round-table"|"toast"|"lorien"|"why-here"|"first-one"|"kulan"|"grey-council"|"ivanova"|"power-supreme"|"terror"|"hope"|"steal-b4";

export type ContinuityCardPolicy = "people-first"|"people-first-conflict"|"feast"|"onslaught"|"onslaught-conflict"|"search-home"|"war-crimes"|"pacification"|"subtle"|"taking-sides"|"path-conquest"|"colony"|"colony-conflict"|"nexus-win"|"contest-president"|"master-plan"|"misdirection"|"nuclear-bluff"|"surprising"|"mindwalkers"|"morden"|"magic-rock"|"meddle-unknown"|"no-return"|"implants"|"signs"|"strike-back"|"nexus"|"temporary-aid"|"thomas"|"under-protection"|"unity"|"unsung"|"pak"|"mindwipe"|"overwhelmed"|"master-manipulation"|"master-rotate"|"martial"|"oqm"|"defuse"|"maintain"|"maintain-create"|"demonstrative"|"destroy-babylon"|"mistaken"|"meddle"|"meddle-win"|"shadowwatch"|"isa-president"|"syria"|"gather"|"cyborg"|"fast-transport"|"higher-calling"|"shadow-war-fleet"|"shambah"|"balance"|"ancient"|"ranger-lennier"|"government"|"observers"|"injury"|"legend"|"culture"|"inertia"|"heavy"|"incarnate"|"incarnate-entry"|"quadrant"|"within"|"compensation"|"legacy"|"not-one"|"connections"|"shady"|"stops"|"carnage"|"begins"|"outfoxed"|"zog"|"tunnel"|"inevitable";

export type EffectOp =
  | {op:"monitoredDealContext"}
  | {op:"retrieveTopNamedDiscard";name:string}
  | {op:"foreignCharacterAction";kind:"puppeteer"}
  | {op:"finalTemporal";kind:"talks"|"third-age"}
  | {op:"protectionExchange";kind:"abandoned"|"unstuck"}
  | {op:"doomedExpedition"}
  | {op:"notAlone"}
  | {op:"feint"}
  | {op:"unexpectedActivity"}
  | {op:"timeJumpWin"}
  | {op:"roundEvent";kind:"confusion";amount?:number}
  | {op:"continuityCard";kind:ContinuityCardPolicy}
  | {op:"responseCard";kind:ResponseCardPolicy}
  | {op:"ongoingCard";kind:OngoingCardPolicy}
  | {op:"conditionConflict";kind:"blockade"|"virus"|"out-sky"|"force-back"}
  | {op:"conditionAftermath";kind:"consumed"|"trap"}
  | {op:"conditionAction";kind:NonNullable<ActivatedBehavior["conditionAction"]>}
  | {op:"conditionEffect";kind:"allegiance"|"schism"|"sanctity"|"nightwatch-purge"}
  | {op:"recoveryService";kind:"oblivion"|"retribution"|"starfire"|"reprisal"}
  | {op:"councilOutcome";kind:"allies"|"expelled"|"league"|"plague"}
  | {op:"opportunismTransfers"}
  | {op:"cosmicConflict";kind:"attack-babylon"|"fusion-win"|"fusion-loss"|"database"|"coup"|"arrogant"}
  | {op:"recoveryEvent";kind:RecoveryEventKind}
  | {op:"tacticalEvent";kind:TacticalEventKind}
  | {op:"combatSearch";kind:CombatSearchPolicy}
  | {op:"entryEconomy";kind:"good"|"liberating"|"business"|"visitor"|"soul"}
  | {op:"transformerSearch"}
  | {op:"chrysalis"}
  | {op:"growingDistrust"}
  | {op:"pushedWar"}
  | {op:"assemblyEvent";kind:"rebirth"|"council"|"desperate"|"return"|"assets"}
  | {op:"aftermathResolution";kind:"better-place"|"alone"|"pundits";conflictId:string;payments:Array<{id:string;generation:number}>}
  | {op:"discardHalfTargetHand"}
  | {op:"redirectConflictIncome"}
  | {op:"grantPawn"}
  | {op:"gestalt"}
  | {op:"casualtyTreatment";kind:CasualtyTreatmentKind}
  | {op:"lineOfDutyRemoval"}
  | {op:"controlNextCouncilVotes"}
  | {op:"politicalEvent";kind:"armistice"|"truce"|"popular-war"|"skip-ready"}
  | {op:"warDiplomacy";kind:"cease-fire"|"sever"|"war-cost"|"peace-win"|"surrender"}
  | {op:"selectiveConflictBenefit";kind:"blind"|"corrupt"|"strike"}
  | {op:"conflictBenefit";kind:"aid"|"night"|"squeeze"|"ghost"}
  | {op:"aftermathBenefit";kind:"opportunity"|"rise";conflictId:string;payerId:string;amount:number}
  | {op:"supplyWithoutParticipation"}
  | {op:"halfNextFleetSupport"}
  | {op:"afterAttackParticipation"}
  | {op:"combatHistoryEvent";kind:"act-war"|"ramming"}
  | {op:"combatAftermath";kind:"interference"|"apology"|"guilt";conflictId:string}
  | {op:"ambassadorAttackDamage"}
  | {op:"conflictInfluenceChoice"}
  | {op:"moveEnhancement"}
  | {op:"racialEvent";kind:"power-play"|"reputation"|"wisdom"}
  | {op:"participationPolicy";kind:ParticipationPolicyKind;requireInitiated?:boolean;oneConflict?:boolean}
  | {op:"scheduleDrawObligation";kind:"unique-conflict-winner"|"initiate-conflict";amount:number}
  | {op:"loyaltyContest"}
  | {op:"demoteReversibly"}
  | {op:"neutralizeReversibly"}
  | {op:"eventStateTreatment";kind:"burnt"|"regroup"|"scapegoats"|"shadow-strike"|"vorlon-rescue"}
  | {op:"orderedDistinctTraitSearch";trait:string;count:number}
  | {op:"recoverSelectedCards";from:"deck"|"discard";entries:Array<{id:string;generation:number}>}
  | {op:"compareDiplomacyOpposition";amount:number}
  | {op:"adjustAllTensions";amount:number;towardRace?:string}
  /** Condemn Deportations: +1 incoming tension toward the conflict's target race, then one influence loss if any was already 5. */
  | {op:"raiseIncomingTensions"}
  /** Punitive Sanctions: non-attack damage to the target's fleets and locations, plus one per active Free Trade state. */
  | {op:"damageControlledFleetsAndLocations";base:number;perFreeTrade:number}
  | {op:"shuffleDeck";who:"actor"|"target"}
  | {op:"reduceConflictCharacterContribution";amount:number}
  /** Entry-local acquired bold text; independent of the granting source after resolution. */
  | {op:"grantTrait";trait:string;allowFleet?:boolean}
  | {op:"massRioting"; loss:"influence"|"power"}
  | {op:"spreadUnrestFromShadowInfluence"}
  | {op:"conflictEntryPolicy";kind:"gravity"|"retaliation"|"intervention"}
  | {op:"sortieGrant"}
  | {op:"zathrasEffect";kind:"next-card-cost"|"restore-text"|"intercept-influence"}
  | {op:"recoverZathras"}
  | {op:"inspectDeckAndBottom";amount:number;who:"actor"|"target"}
  | {op:"inspectDeckAndReorder";amount:number;who:"actor"|"target"}
  | {op:"inspectRandomHandAndTop";amount:number}
  | {op:"inspectPaidDecks"}
  | {op:"reduceDuplicateEvents"}
  | {op:"opposeConflictWithBabylon"}
  | {op:"inspectHandForEntry";entry:"agenda"|"location"}
  | {op:"revealUntilCharacterRestore"}
  | {op:"revealSponsorTopCharacter"}
  | {op:"revealCardType";cardType:CardType;who:"actor"|"target";zones:Array<"hand"|"deck">;shuffleDeck?:boolean}
  | {op:"inspectHandsFromRotations"}
  | {op:"boostRaceCharacters";race:string;excludeTrait?:string;abilities:AbilityName[];amount:number}
  | {op:"scheduleEconomy";kind:"locations"|"second-conflict"|"strife-sponsors"|"marks"|"catchup-draw"}
  | {op:"becomeIsaGlobalAftermath"}
  | {op:"findFocusAgenda"}
  | {op:"grantChaosPerRaceInfluence";race:string;per:number}
  | {op:"oppositionPerInitiatorMarks";mark:MarkName}
  | {op:"readyWithdrawHost"}
  | {op:"withdrawParticipation";anyController?:boolean;fleet?:boolean;clearContest?:boolean;rotate?:boolean;conflictId?:string}
  | {op:"blockTargetConflictParticipation"}
  | {op:"suppressOppositionAtResolution"}
  | {op:"banParticipationAbilityNextAction";ability:AbilityName}
  | {op:"protectFleetLeader"}
  | { op:"grantTraitAttackResistance";amount:number;selectors:Array<{trait:string;race?:string}> }
  | { op:"grantActionAttackResistance"; amount:number }
  | { op:"entryPolicyEvent";kind:EntryPolicyEventKind }
  | { op:"factionEvent"; kind:FactionEventKind }
  | { op:"participantTactic"; kind:ParticipantTacticKind }
  | { op:"conflictModifier"; kind:ConflictModifierKind }
  | { op:"grantSpecialAttack"; spec:SpecialAttackSpec }
  | { op:"scheduleReadyPayment"; amount:number; timing:"ready"|"endReady"; perFreeTrade?:boolean }
  | { op:"scheduleFactionAllowances"; eligibility:"vorlon"|"isa"; amount:number; perRecipient?:boolean }
  | { op:"councilVote"; spec:CouncilVoteSpec }
  | { op: "boostNonzeroFromRotationPsi" }
  | { op: "drawCrusadeCards"; amount: number }
  | { op: "reduceInfluencePerAttachedHostDestiny"; pool: "shadow" | "vorlon" | "babylon" }
  | { op: "readyAction"; spec: ReadyActionSpec }
  | { op: "grantAbilityConversion"; conversion: AbilityConversion }
  | { op:"bankSponsorshipDiscount"; amount:number; trait?:string; race?:string; cardType?:"enhancement" }
  | {op:"mercenaryBidBonus";amount:number}
  | { op:"addConstructionToken" }
  | { op: "loseBabylonInfluence"; amount: number }
  | { op:"medicalAssistance" }
  | { op: "addMarksPerOutcomeMargin"; mark: MarkName; base: number; per: number }
  | { op: "neutralizeWithSevereFromMarks"; actorMark: MarkName; targetMark: MarkName }
  | { op: "gainInfluenceOtherFactionsOfTargetRace"; amount: number }
  | { op: "rotateSpecies" }
  | { op: "snapshotAbilityPenalty"; abilities: AbilityName[]; family: string }
  | { op: "setCurrentAbility"; ability: AbilityName; value: number }
  | { op: "conflictStrength"; amount: number; role: "support" | "oppose"; sideSeat?: string }
  | { op: "damagePerActorTension" }
  | { op: "paidDeckCycle"; kind: "draw-return" | "return-half" | "reveal-agendas"; amount: number }
  | { op: "refreshShadowHands" }
  | { op: "blindDiscardToDeck"; amount: number }
  | { op: "repairPerBaseMilitary"; per: number; amount: number }
  | { op: "boostAllFleetsPerAmbassadorDestiny" }
  | { op: "scheduleTemporaryInfluence"; amount: number; countsForInitiative?:boolean }
  | {op:"scheduleMarginInfluence";per:number;readyPayment?:boolean}
  | {op:"discardAllSoulHunters"}
  | {op:"returnConflictFleet";banNextTurn:boolean}
  | {op:"atLeastOutcomeMargin";minimum:number;ops:EffectOp[]}
  | { op: "discardEnhancementReversibly" }
  | { op: "promoteReversibly" }
  | { op: "conflictPolicy"; kind: ConflictPolicyKind; throughNextTurn?: boolean }
  | { op: "convertMark"; from: MarkName; to: MarkName; amount: number }
  | { op: "raceDrink"; boostRace: "Centauri" | "Narn" | "Minbari"; damageRace: "Centauri" | "Narn"; additionalDamageRace?:"Centauri"; humanRotate?:boolean; nonzeroOnly?:boolean }
  | { op: "boostCharactersPerDestiny" }
  | { op: "grantChaosPerTargetMarks"; mark: MarkName; base: number }
  | { op: "turnRule"; kind: TurnRuleKind; nextTurn?: boolean; race?: string; fromRace?: string }
  | { op: "inspectCards"; zone: "hand" | "deck"; amount?: number; optionalOtherPlayer?: boolean; deckEnd?: "top" | "bottom"; deckOwner?: "actor" | "target" }
  | { op: "drawThenDiscardDrawn"; draw: number; discard: number }
  | { op: "drawThenBottomHand"; draw: number; bottom: number }
  | { op: "discardHandTypeOrShow"; cardType: "character" | "fleet" | "group" | "event" | "enhancement" | "aftermath"; amount: number }
  | { op: "repairLedFleet"; leadershipMultiplier: number }
  | { op:"casualtyAftermath";kind:CasualtyAftermathKind;conflictId:string;payerId?:string;victims?:Array<{id:string;generation:number}>;marks?:Array<{id:string;generation:number;count:number}> }
  | { op:"peaceTension" }
  | { op:"medicalService";kind:MedicalServiceKind }
  | { op:"fleetRecovery" }
  | { op: "removeDamage"; amount: number; kind: "normal" | "severe"; repair?: boolean; withoutHealing?:boolean }
  | { op: "halveTargetAbilities" }
  | { op: "damagePerTargetDoomAndLostAftermath" }
  | { op: "skipNextReady" }
  | { op: "offerDiscardedConflict" }
  | { op: "rotateTargetIfReady"; record?: boolean }
  | { op: "boostConflictParticipantCharacters"; role: "support" | "oppose"; ability: AbilityName; amount: number }
  | { op: "temporaryMark"; mark: MarkName; amount: number }
  | {op:"grantAbilityAction";spec:AbilityActionSpec;fixedTarget?:boolean}
  | {op:"reduceAllFromSelectedPsi"}
  | { op: "conflictParticipationMark"; mark: MarkName; amount: number }
  | { op: "contextualAttackMark"; attacking: ({kind:"seat";seatId:string}|{kind:"card";entry:{id:string;generation:number}}) & {characterOnly?:boolean} }
  | { op: "repeatAmbassadorShadowVorlonMarks" }
  | { op: "discardConflictCard" }
  | { op: "garrisonDuty" }
  | { op: "forceApplyInfluence"; basis: "twiceUnrest" | "handThirds" }
  | { op: "forceApplyInfluence"; basis: "fixed"; amount: number }
  | { op: "damageCharactersWithTrait"; trait: string; amount: number }
  | { op: "suppressTextUntilEot"; anyCard?: boolean }
  | {op:"conditionalElderPlayBans"}
  | {op:"enhancementUltimatum"}
  | { op: "purgeOneOfEachRepeatedMark" }
  | { op: "reduceAllAbilities"; amount: number; perTargetFactionMark?: MarkName; until: "endOfTurn" }
  | { op: "removeNormalDamage"; amount: number }
  | { op: "retrieveDiscardToHand" }
  /** R1 contingencies: modify only the pending attack, before its simultaneous damage exchange. */
  | { op: "modifyPendingAttack"; effect: "preventDamage" | "improvisedWeapon" | "entrap" | "telepathicRevenge" }
  | { op: "gainInfluence"; amount: number }
  | { op: "loseInfluence"; amount: number; who?: "actor" | "target" }
  | { op: "transferInfluence"; amount: number }
  /** Attack the Underlings / Resist Control: target transfers influence to the actor. */
  | { op: "transferInfluenceFromTarget"; amount: number }
  | { op: "dealDamage"; amount: number; attack: boolean }
  /** Kidnapping: deal (support − opposition) normal damage to targets[0]. */
  | { op: "dealDamageEqualToWinMargin"; attack?: boolean }
  | { op: "addMark"; mark: MarkName; amount: number; ongoing?: boolean; toActorAmbassador?: boolean; suppressFirstNewBonus?: boolean }
  /** Failed Goals: discard the targeted seat's agenda (optionally non-major only). */
  | { op: "discardTargetAgenda"; requireNonMajor?: boolean }
  /** Forget Something?: return conflict target card to its owner's deck and reshuffle. */
  | { op: "returnConflictTargetToOwnerDeck" }
  /** Doomed Conspiracy: each of the target faction's characters gains Doom equal to its Conspiracy. */
  | { op: "grantDoomEqualToConspiracyOnTargetFactionCharacters" }
  /** Diplomatic Intrusion: blank target; duration is rest of turn + 1 turn per `perMargin` win margin. */
  | { op: "blankConflictTargetExtendedByMargin"; perMargin: number }
  /** Psi Interrogation: reveal face-down agendas controlled by other seats. */
  | { op: "revealHiddenAgendasExceptActor" }
  /** Witness Protection: if margin ≥ printed cost, put conflict discard target into your support. */
  | { op: "takeConflictTargetFromDiscardToSupportIfMarginGeCost" }
  | { op: "removeMark"; mark: MarkName; amount: number }
  | { op: "purgeMark"; mark: MarkName; amount: number; exactQuantity?: boolean; upTo?:boolean }
  | { op: "ignoreFateAwaits" }
  | {op:"remainingTactics";kind:"world"|"expendable"|"isa"}
  | {op:"isaAdmissionVote"}
  | {op:"joinUsConflict"}
  | {op:"joinUsMark"}
  | {op:"hiddenAgent"}
  | {
      op: "continuousAbility";
      afterModifiers?: boolean;
      family?: string;
      ability: AbilityName;
      amount: number;
      until: "endOfTurn" | "whileSourceInPlay" | "whileSourceRotated" | "permanent";
      createsPsi?: boolean;
      requiresExistingPsi?: boolean;
      /** Extra ability equal to perMarkAmount × current marks of this type on the target. */
      perMark?: MarkName;
      perMarkAmount?: number;
    }
  | { op: "printedAbility"; ability: AbilityName; amount: number; floor?: number; until?:"endOfTurn" }
  /** Approval of the Grey: move targets[0] from support into the Inner Circle for free. */
  | { op: "promoteTargetToInnerCircle" }
  /** What Are You?: move an Inner Circle character to the supporting row. */
  | { op: "demoteTargetToSupport" }
  /**
   * Rescue: clear damage/neutralization on a fleet leader; leave rotated; grant Doom.
   */
  | { op: "rescueNeutralizedFleetLeader" }
  /** Removed from Power: shuffle a seat's hand into their deck. */
  | { op: "shuffleHandIntoDeck"; who?: "actor" | "target" }
  /** Informant: targeted seat loses floor(sum of listed marks / divisor) influence. */
  | { op: "loseInfluencePerFactionMarks"; marks: MarkName[]; divisor: number; who?: "actor" | "target" }
  | { op: "zeroAbilityNoDamage" }
  | { op: "resolutionDouble" }
  | { op: "cancelConflict" }
  | { op: "reorderConflicts" }
  | { op: "immediateConflictDeclaration" }
  | { op: "controlConflict"; mode:"cancel"|"retarget"|"discard-empty" }
  | { op: "generateConflict"; conflictType: string; resolveFirst?: boolean; rewardMargin?: number; initiationCost?:number; behaviorId?:string; multiSide?:boolean; automaticOpposition?:number }
  | { op: "reverseLastGain" }
  | { op: "tryReverseBuild" }
  | { op: "reverseEventPlay" }
  /** Power change; `who` defaults to actor (Collaboration can target). */
  | { op: "powerBonus"; amount: number; who?: "actor" | "target" }
  | { op: "schedulePowerBonus"; amount: number }
  /** Collaboration: every active seat except actor and target gains this power delta. */
  | { op: "powerBonusExceptActorAndTarget"; amount: number }
  /** On All Fronts: every active seat except the actor loses this much influence. */
  | { op: "loseInfluenceExceptActor"; amount: number }
  /** Loss of Support: initiator chooses a group controlled by the conflict target and discards it. */
  | { op: "discardTargetControlledGroup" }
  /**
   * Focus Your Efforts: reduce one ability (≥2) by 2 and raise another by 2 (choice prompt).
   */
  | { op: "swapAbilitiesFocusEfforts" }
  | { op: "grantCombatRestriction"; restriction: CombatRestriction; recipients?: "selected" | "controlled-destiny-characters" | "target-faction-diplomats" }
  | { op: "searchDeck"; count: number }
  | { op: "conscriptFirstOwnRace" }
  | { op: "filteredDeckSearch"; filter: DeckSearchFilter; selection: "first" | "choose"; count: number; reveal?:boolean }
  | {op:"addWisdomTokens"}
  | {op:"wifeDestinyBoost"}
  | { op: "callVote" }
  | { op: "foundIsa" }
  | { op: "joinIsa" }
  | { op: "beginCivilWar" }
  | { op: "endCivilWar" }
  | { op: "declareWarState" }
  /** Rotate the actor's ambassador (Declaration of War cost). */
  | { op: "rotateAmbassador" }
  | { op: "freeTrade" }
  /** Flat attack damage resist for every current participant of the targeted conflict. */
  | { op: "grantParticipantsAttackDamageResist"; amount: number; until: "endOfTurn" }
  | { op: "startShadowWar" }
  | { op: "setBabylonInfluence"; amount: number }
  | { op: "sponsorDiscount"; amount: number }
  | { op: "globalShadowPlayDiscount" }
  | { op: "replaceLimited" }
  | {op:"entryPromotionEvent"}
  | { op: "costProbe" }
  | { op: "fractionProbe" }
  | { op: "removeAgenda" }
  | { op: "grantChaos"; amount: number }
  | { op: "forceWarByOther" }
  | { op: "thresholdReduction"; amount: number }
  | { op: "blankText" }
  | { op: "ignoreNormalDamageUntilEot" }
  | { op: "lowerRecentUnrest" }
  | { op: "returnToPlayFromDiscard" }
  | { op: "dustBoost" }
  | { op: "selectAftermathFilter" }
  | { op: "clearSevereDamage" }
  | { op: "consultantsDeploy" }
  | { op: "returnTopFleetToHand"; race: string }
  | { op: "addConflictSupport"; amount: number }
  | { op: "drawCards"; amount: number; who?: "actor" | "target" }
  | { op: "gainShadowInfluence"; amount: number }
  | { op: "gainVorlonInfluence"; amount: number }
  | { op: "agendaRoundNeutralize" }
  | { op: "gainBabylonInfluence"; amount: number }
  /** Order Above All: cancel one initiated war conflict or conflict card unless the table pays current Vorlon influence. */
  | { op: "cancelWarOrCardConflict" }
  /** Unrest change; `who` selects actor vs conflict/aftermath target (default: target if present, else actor). */
  | { op: "adjustUnrest"; amount: number; who?: "actor" | "target"; race?: string; record?:boolean }
  | { op: "loseShadowInfluence"; amount: number }
  | { op: "loseVorlonInfluence"; amount: number }
  /** Loss of Face: initiator loses influence when conflict support was 0. */
  | { op: "initiatorLoseInfluenceIfSupportZero"; amount: number }
  /** What Were You Thinking?: initiator loses influence. */
  | { op: "initiatorLoseInfluence"; amount: number }
  /**
   * Feast of Lights: draw floor(own supporting characters / divisor).
   * When `onlyIfNoParticipationRestrictions`, skip the draw if the conflict gated participation.
   */
  | { op: "drawPerOwnSupportingCharacters"; divisor: number; onlyIfNoParticipationRestrictions?: boolean }
  /** Crusade / Undermine Trust: return the resolving conflict card to the initiator's hand. */
  | { op: "returnConflictToHand" }
  /** Backlash: each participant character takes normal damage equal to its Doom marks. */
  | { op: "damageParticipantCharactersPerDoomMarks" }
  /** Wounded: severe damage on targets[0] equal to its current Doom marks. */
  | { op: "dealSevereDamagePerTargetDoomMarks" }
  /** Jason's Gift / Permanent Losses: purge marks from the actor or targeted seat's cards. `upTo` purges fewer when the seat has fewer. */
  | { op: "purgeFactionMark"; mark: MarkName; amount: number; who?: "actor" | "target"; upTo?: boolean }
  /** Competing Interests / Conflicting Desires: rotate every ready character the actor controls who has this mark. */
  | { op: "rotateOwnMarkedCharacters"; mark: MarkName }
  /** Competing Interests / Conflicting Desires: every faction purges up to half the actor's marks of this type, rounded up. */
  | { op: "purgeEachFactionMarkHalfActor"; mark: MarkName }
  /** It Will Be His Undoing: purge every mark of this type from the targeted seat's cards. */
  | { op: "purgeAllFactionMarks"; mark: MarkName; who?: "actor" | "target" }
  /** It Will Be His Undoing: targeted seat loses 1 influence per Doom mark they possess. */
  | { op: "loseInfluencePerFactionDoomMarks"; who?: "actor" | "target" }
  /** Retribution: targets[0] takes 1 damage per non-neutralized Inner Circle character you control. */
  | { op: "dealDamagePerOwnNonNeutralizedInnerCircle" }
  /** Casualties: targets[0] takes damage equal to Doom marks in its controller's faction. */
  | { op: "dealDamagePerTargetFactionDoomMarks" }
  /** Suppress the Media: discard in-play cards with this boldface trait controlled by other seats. */
  | { op: "discardOtherPlayersCardsWithTrait"; trait: string }
  /** Permanent Losses: open a mark-type choice, then purge 1 of that mark from targets[0]. */
  | { op: "purgeChosenMarkFromTarget" }
  /** Skeletons: drop every positive printed ability by amountPer × marks, floor per ability. */
  | { op: "printedAllAbilitiesPerTargetMarks"; mark: MarkName; amountPer: number; floor: number }
  /** Skeletons: purge every mark of this type from targets[0]. */
  | { op: "purgeAllMarksFromTarget"; mark: MarkName }
  /**
   * Sowing Unrest: adjust unrest by floor(marks / divisor).
   * `marksWho` selects whose faction marks to count; `who` selects whose unrest changes.
   */
  | {
      op: "adjustUnrestPerFactionMarks";
      mark: MarkName;
      divisor: number;
      marksWho: "actor" | "target";
      who?: "actor" | "target";
    }
  /** Directed tension change; mutual adjusts both directions between actor and target races. */
  | { op: "adjustTension"; amount: number; mutual?: boolean }
  /**
   * Directed tension change from the targeted faction's race toward a destination race
   * named in `targets[1]` as `race:<RaceName>` (or an ambassador id of that race).
   */
  | { op: "adjustTensionFromTargetRace"; amount: number }
  /**
   * Directed tension between two factions (C50 / spec §3): from `targets[0]`'s factionId
   * toward `targets[1]`'s factionId. Survives multiple factions of the same race.
   */
  | { op: "adjustTensionBetweenFactions"; amount: number }
  /** Allow using `ability` to support/oppose the targeted conflict (conflict-scoped). */
  | { op: "grantAlternateParticipation"; ability: AbilityName }
  /**
   * Allow using `ability` only to oppose the targeted conflict.
   * When `half` is set, opposition strength is ceil(current ability / 2).
   */
  | { op: "grantAlternateOpposition"; ability: AbilityName; half?: boolean }
  /** End leadership of the targeted character without readying them (Strategic Reassignment). */
  | { op: "clearLeadership" }
  /** Your characters participating in the targeted conflict take half attack damage. */
  | { op: "grantParticipantHalfDamage" }
  | { op: "grantCannotBeAttacked"; until: "endOfTurn" }
  | { op: "grantHalfDamageWhenAttacked"; until: "endOfTurn"; ability?: AbilityName }
  | { op: "grantAttackOutgoingBonus"; amount: number; until: "endOfTurn" }
  | { op: "grantAttackDamageResist"; amount: number; until: "endOfTurn" }
  /** All fleets you control gain +N outgoing attack damage until end of turn (Strafing Run). */
  | { op: "grantControlledFleetsAttackOutgoingBonus"; amount: number; until: "endOfTurn" }
  /** Rotate the targeted card for no other effect (Self Doubt / Hedronn). */
  | { op: "rotateTarget" }
  /** Restore spent (applied) influence to available without changing rating (Drazi Merchant). */
  | { op: "restoreAppliedInfluence"; amount: number }
  /** Gain influence only while the actor's influence rating is strictly below `below`. */
  | { op: "gainInfluenceIfRatingBelow"; amount: number; below: number }
  /** Neutralize the actor's ambassador (For My People). */
  | { op: "neutralizeAmbassador" }
  /** Discard the targeted in-play card (Reaping Iniquity). */
  | { op: "discardTarget" }
  /**
   * Casualty Reports: each seat discards one supporting participant who led a fleet
   * (prompt when a seat has more than one).
   */
  | { op: "discardSupportingFleetLeadersOnePerSeat" }
  /** Well Publicized: initiator gains +N power; actor must rotate a controlled Media character. */
  | { op: "initiatorPowerBonusRotatingMedia"; amount: number }
  /** +N to each currently non-zero ability until end of turn (That's the Spirit). */
  | { op: "boostNonZeroAbilities"; amount: number; until: "endOfTurn"; toActorAmbassador?:boolean }
  | { op: "damageParticipantFleets"; amount: number }
  /**
   * Political Firestorm: initiator's supporting characters take 1 damage per
   * `per` points of failure margin (opposition − support).
   */
  | { op: "damageInitiatorSupportingCharactersPerFailureMargin"; per: number }
  | { op: "neutralizeParticipantFleetsMaxMilitary"; maxMilitary: number }
  /**
   * Transfer controller of `targets[0]` to the effect actor. Owner (discard destination) is unchanged.
   * Location capture (R1 p. 25): set history, discard enhancements, suppress foreign inherent text.
   * `until: "endOfTurn"` restores the prior controller at discard-round expiry.
   */
  | { op: "takeSupportingControl" }
  | { op: "playerIntervention"; kind:"discard-enhancement"|"rotate-character"|"discard-or-no-income" }
  | { op: "loseTurnGains" }
  | { op: "takeControl"; until?: "permanent" | "endOfTurn"; asLocationCapture?: boolean }
  /** Add severe damage to `targets[0]` (Vicious Blow). Does not by itself neutralize. */
  | { op: "dealSevereDamage"; amount: number }
  /**
   * Front Man / Picket Duty: other same-controller conflict participants of `peerType`
   * (excluding the contingency host) cannot be attacked for the rest of the turn.
   */
  | { op: "grantOtherConflictParticipantsCannotBeAttacked"; peerType: "character" | "fleet" }
  /** Revenge is Sweet: neutralize the attacker from `attackContext` if still un-neutralized. */
  | { op: "neutralizeAttackerIfReady" }
  /** Neutralize `targets[0]` immediately (Wrong Place and Time). */
  | { op: "neutralizeTarget" }
  /** Move `targets[0]` to the removed-from-game zone (R1 glossary; Limited cannot re-enter). */
  | { op: "removeFromGame" }
  /** Leave the Past: every discard-pile card is removed from the game. */
  | { op: "emptyAllDiscardsToRemoved" }
  /** ISN: reverse one tension change since the actor's last substantive action. */
  | { op: "reverseLastTensionChange" }
  /** Nightwatch Agent: reverse one unrest change since the actor's last substantive action. */
  | { op: "reverseLastUnrestChange"; race?: string }
  /** Capture the resolving conflict's `targetLocationId` (Shadow Assault / location conflicts). */
  | { op: "captureConflictTargetLocation" }
  /** Move one owned card from the outside zone into hand (The Great Maker). */
  | { op: "takeOutsideIntoHand" }
  /**
   * Stolen Spoils: reverse initiator influence gains tagged to this conflict and grant that
   * total to the effect actor instead.
   */
  | { op: "stealInitiatorConflictInfluenceGains" }
  /**
   * Mutiny: if support−opposition exceeds the target fleet's Military, take control and deal
   * damage equal to its leader's Leadership (0 if none).
   */
  | { op: "captureTargetFleetIfMarginExceedsMilitary" }
  /**
   * End the Shadow War: RFG / discard Shadow/Vorlon material (card-specific options),
   * purge marks (optionally spare Drakh), zero S/V influence and lock further increases,
   * optional Chaos on every Drakh card.
   */
  | {
      op: "endShadowWar";
      purgeMarksExceptDrakh?: boolean;
      chaosOnDrakh?: number;
      /** Exact definition names always removed from the game (in-play). */
      includeNamed?: string[];
      /** Exact names never removed (We Say It's Over → Lyta Empowered). */
      excludeNamed?: string[];
      /** Substring match on definition name (Beyond the Rim → "kosh"). */
      includeNameIncludes?: string[];
      /** Default true (Who Do You Serve? / We Say It's Over). Beyond the Rim sets false. */
      removeShadowVorlonCharacters?: boolean;
      /** Default true. */
      removeShadowVorlonLocations?: boolean;
      /** Default "discard". Beyond the Rim uses "removed". */
      fleetDestination?: "discard" | "removed";
      /** Banned identity keys cannot re-enter play (Beyond the Rim). */
      banRemovedFromReentry?: boolean;
    }
  /**
   * Beyond the Rim: each seat may discard controlled cards that require Shadow/Vorlon marks.
   * Opens sequential optional multi-select prompts.
   */
  | { op: "offerDiscardCardsRequiringShadowVorlonMarks" }
  /** Discard the top N cards of the actor's deck (N = Shadow+Vorlon influence when `shadowPlusVorlon`). */
  | { op: "discardTopOfDeck"; amount: number | "shadowPlusVorlon" }
  /** Shadow Assault win: choose discard target location, or rotate a fleet + declare war + capture. */
  | { op: "shadowAssaultWinChoice" }
  /** Remove a named card from the targeted faction's discard (Dureena); then that faction loses influence. */
  | { op: "removeNamedFromTargetDiscard"; names: string[]; loseInfluence: number }
  /** Contingency: remove the card currently being retrieved from discard (Lost Opportunities). */
  | { op: "removeRetrievingCardFromGame" }
  /** Death of a Planet: remove the resolving conflict's location target from the game. */
  | { op: "removeConflictTargetFromGame" }
  /** Doctor Sheridan: pay printed cost and put `targets[0]` (discard location) into support. */
  | { op: "sponsorTargetFromDiscardToSupport" }
  /** Doctor Sheridan: clear suppression on `targets[0]` until end of turn. */
  | { op: "clearSuppressionUntilEot" }
  /** Shadow Symbiont / Forced Impairment: attach this conflict card to the conflict target as an enhancement. */
  | { op: "attachSelfAsEnhancementOnConflictTarget" }
  /** Supplement Security: leave this conflict card in support as an unattached faction enhancement. */
  | { op: "attachSelfAsFactionEnhancement" }
  | { op: "convertConflict"; cardType:"enhancement"|"aftermath"; target:"faction"|"target-faction"|"conflict-target"|"ambassador"|"agenda"|"global"; subtypes:string[]; minimumMargin?:number; marginTokens?:string; uncontested?:boolean; supportPerUnrest?:number }
  | { op: "fullyHealCharacter"; recordUnneutralize?:boolean }
  | { op: "protectFactionParticipantsWhenAttacked"; amount:number }
  | { op:"damageAttackingParticipantCharactersBeforeExchange";amount:number }
  | { op: "discardControlledCharacterOnFailure"; margin:number }
  /**
   * News of Defeat: rewritten in finishAftermathPlay after the actor picks an ability —
   * reduce the target faction ambassador's chosen printed ability by `amount`.
   */
  | { op: "reduceAmbassadorPrintedAbilityChosen"; amount: number }
  /** Ulkesh: remove named in-play cards from the game (optionally ban re-entry). */
  | { op: "removeNamedFromPlay"; names: string[]; banFromReentry?: boolean }
  /**
   * Honored Position: move a named outside-game card into support (spawn from catalog if needed).
   * Optional `grantFreeReplaceWith` stamps the instance for a free future replace.
   */
  | { op: "takeNamedOutsideIntoSupport"; name: string; grantFreeReplaceWith?: string }
  /** Honored Position: mutual directed tension change with a named race (both directions). */
  | { op: "adjustMutualTensionWithRace"; race: string; amount: number }
  /**
   * Secrets of Success: hold a one-vote-each player vote; on pass, move `targets[0]`
   * (outside card) into the actor's hand.
   */
  | { op: "playerVoteTakeOutsideIntoHand" }
  /**
   * Psi World: replace ambassador with Alfred Bester (outside), replace any Ambassador's
   * Assistant with a Psi Corps Ambassador's Assistant (outside), set psiCorps designation.
   */
  | { op: "becomePsiCorps" }
  /** Den'sha win: strip Ranger One boldface from the in-play Ranger One; free-play the revealed hand card. */
  | { op: "denshaWin" }
  /** Den'sha loss: discard the revealed Ranger One hand card. */
  | { op: "denshaLose" }
  /**
   * To the Victor: reverse non-influence conflict benefits the initiator gained; grant them
   * to the effect actor instead.
   */
  | { op: "stealInitiatorNonInfluenceBenefits" }
  /**
   * In the Spotlight: reverse aftermath effects this round on the initiator's faction, then
   * replay those aftermaths onto the effect actor's faction when possible.
   */
  | { op: "spotlightReplayAftermaths" }
  /**
   * Babylon 4: each non-opposing seat may rebuild hand/deck from outside (queued prompts).
   */
  | { op: "babylon4RebuildOffers" }
  /** Strange Bedfellows: halve mutual directed tensions between actor and target factions. */
  | { op: "halveMutualTensionWithTarget" }
  /**
   * Purge the Disloyal: initiator chooses another seat's supporting character of the
   * initiator's race and discards it (prompt when multiple).
   */
  | { op: "discardOtherSupportingCharacterOfActorRace" };

/** Player-selected influence, compiled to typed effects after final validation. */
export type VariableInfluenceSpec =
  | { kind: "discardHand"; cardType: "event" | "enhancement" | "aftermath"; perPoint: number }
  | { kind: "repair" | "healNormal" | "removeSevere"; perPoint: number }
  | { kind: "ability"; ability: AbilityName; perPoint: number; direction: 1 | -1; floor?: number; cap?: number };

export interface CharacterAbilityTrade {
  ability: AbilityName;
  penalties: AbilityName[];
  /** Teep tests fully-healed Psi, including a neutralized teep. Otherwise test current positive ability. */
  teeps?: boolean;
}

export interface AbilityActionSpec {
  effect: "rotate" | "damage" | "inspect-contingency" | "inspect-hand-event-top";
  influenceCost?: number;
  sourceControllerActs?: boolean;
  teepPayer?: boolean;
  compare?: {source:AbilityName;target:AbilityName|"highest";targetPositive?:boolean};
}

export type CasualtyTreatmentKind="expendable"|"subversion"|"suicide"|"not-for-you";

export type ConflictModifierKind="accommodations"|"momentum"|"demons"|"right"|"strange"|"allow"|"change"|"cost"|"duel";
export type ParticipantTacticKind="marked"|"predest"|"cost";
export type FactionEventKind="stinker"|"all-cards"|"delegate"|"resigned"|"destiny";
export type EntryPolicyEventKind="chart"|"working"|"circle";
export interface EventBehavior {
  monitoredDeal?:boolean;
  foreignAction?: "puppeteer";
  finalTemporal?: "talks" | "third-age";
  loyaltyContest?: boolean;
  remainingTactics?: "world" | "expendable" | "isa";
  doomedExpedition?:boolean;
  notAlone?:boolean;
  feint?:boolean;
  unexpectedActivity?:boolean;
  entryPromotionEvent?:"heart"|"defector";

  combatSearchPolicy?:CombatSearchPolicy;
  roundEvent?:"confusion"|"sneak";
  continuityPolicy?:ContinuityCardPolicy;
  responsePolicy?:ResponseCardPolicy;
  ongoingPolicy?:OngoingCardPolicy;
  conditionEvent?:"allegiance"|"price"|"schism"|"sanctity"|"nightwatch-purge";
  recoveryService?:"oblivion"|"retribution";
  recoveryEvent?:RecoveryEventKind;
  tacticalEvent?:TacticalEventKind;
  entryPolicyEvent?:EntryPolicyEventKind;
  factionEvent?:FactionEventKind;
  destinyMode?:0|5|10;
  forbidOpening?:boolean;
  conflictModifier?:ConflictModifierKind;
  participantTactic?:ParticipantTacticKind;
  entryEconomy?:"good"|"liberating"|"business"|"visitor"|"soul";
  chrysalis?:boolean;
  pushedToWar?:boolean;
  assembly?:"rebirth"|"council"|"desperate"|"return"|"assets";
  requireTargetTrait?:string;
  participationEvent?: "above-it-all"|"abyss"|"sacrifice-play"|"fight-legends"|"vip";
  /** Reviewed direct-damage events; selections use the serialized event payment flow. */
  damageEvent?: "fireball" | "junk-food" | "tactical-nuke" | "kill-them-all" | "chosen-ones";
  medicalAssistance?:boolean;
  casualtyTreatment?:CasualtyTreatmentKind;
  politicalIntervention?:"armistice"|"truce"|"popular-war"|"skip-ready";
  afterAttackParticipation?:boolean;
  targetOwnParticipantFleet?:boolean;
  targetLeaderlessOpposingFleet?:boolean;
  selectOwnFleetsUpTo?:number;
  requireWarOrShadowMilitary?:boolean;
  combatHistory?:"act-war"|"ramming";
  ambassadorAttackRebuke?:boolean;
  moveAttachedEnhancement?:boolean;
  forbidActorPsiCorps?:boolean;
  targetNeutralTeepWithFactionTrait?:string;
  targetTurnGainCost?:number;
  requireFactionEnhancement?:boolean;
  racialChoice?:"power-play"|"reputation";
  forbidActorMarks?:MarkName[];
  psiSpecificModifier?: boolean;
  stateTreatment?:"burnt"|"regroup"|"scapegoats"|"shadow-strike"|"vorlon-rescue";
  sortie?:boolean;
  targetPrintedMilitaryPayment?:boolean;
  requireReadyOwnFleet?:boolean;
  targetCurrentAbilityPayment?:AbilityName;
  purgeSourceType?:CardType;
  firstActionCount?:number;
  requireOpposingOwnConflict?:boolean;
  irrevocableIfInitiatorMarked?:boolean;
  firstActionOnly?:boolean;
  immediateConflictDeclaration?:boolean;
  conflictControl?:"strike-back"|"agenda-no-gain"|"generated-cancel"|"retarget-faction"|"discard-own-empty"|"early-racial-cancel"|"empty-mutual-peace"|"targeted-warning"|"psi-diplomacy";
  reorderConflicts?:boolean;
  minTargetUnrest?: number;
  targetFactionMark?: MarkName;
  forbidActorRace?: string;
  targetOwnLoyalCharacter?: boolean;
  ambassadorMarkOffer?: "shadow" | "vorlon";
  requiredDrawCards?: number;
  modes?: Array<{id:string;label:string;event:EventBehavior}>;
  forbidActorIsa?: boolean;
  rotateAmbassadorCost?: boolean;
  targetOwnInnerCircle?: boolean;
  rotationSelectionOnly?: boolean;
  requireSourcePsiParticipation?: boolean;
  requireMundaneTarget?: boolean;
  rotationTargetComparison?: {source:AbilityName;target:AbilityName};
  rotationInspectionTrait?: string;
  findFocus?: boolean;
  irrevocableWhileTargetDrakh?: boolean;
  requireConflictTargetCharacter?: boolean;
  readyTarget?: {ability?:AbilityName;above?:number};
  staysUntilEndOfTurn?: boolean;
  requireOpposableConflict?: boolean;
  abilityTrade?: CharacterAbilityTrade;
  requireTargetPositivePsi?: boolean;
  rotationSourceDifferentFromTarget?: boolean;
  /** Public, simultaneous selections; costs remain separate from event effects. */
  selection?: "three-are-one" | "above-it-all" | "coordinated-fire" | "same-conflict-fleets" | "newly-sponsored" | "severe-damage" | "weapons" | "diplomatic-adjustments" | "cheat-fate" | "ambassador-offers";
  readyAction?: ReadyActionSpec;
  rotateControlledLocation?: boolean;
  chooseSpecies?: boolean;
  requireReadyPositivePsiTarget?: boolean;
  requireActorRace?: string;
  requireDiscardCount?: number;
  targetPrintedCostPayment?: { multiplier: number; minimum?: number; vorlonRequirement?: boolean };
  promoteOwnLoyalConspiracy?: boolean;
  chooseInfluence?: "first-one" | "confusion" | "retributive" | "fireball" | "restore-services" | "military-strength" | "next-turn-investment" | "draw-return" | "return-half" | "reveal-agendas" | "per-player-inspection" | "aid-shadow" | "aid-vorlon" | "over-brink" | "hire-raiders";
  effectTextCost?: "delegate"|"resigned"|"destiny"|"nightwatch-corps" | "ready-neutral-characters" | "intrigue-conflicts" | "fleet-recovery" | "player-count";
  variableInfluence?: VariableInfluenceSpec;
  requireTargetAmbassador?: boolean;
  requireUnmarkedTargetInMarkedFaction?: MarkName[];
  chooseParticipantRole?: boolean;
  /** A Call For Help: optional immediate participation by the unique fewest Inner Circle, ignoring race and faction gates. */
  callForHelp?: boolean;
  /** Hidden Pressures: rotate a higher-ability character and choose the target's existing support or opposition. */
  hiddenPressures?: boolean;
  /** Racial Command: for the rest of this turn, any player may pay 5 and participate with a supporting character of their race. */
  racialCommand?: boolean;
  /** Solo Flight: rotate a character and apply one current ability, or half Psi, as opposition. */
  soloFlight?: boolean;
  /** Anti-Psi Training: pay one influence per player, then characters may rotate for +2 opposition without participating. */
  antiPsiTraining?: boolean;
  chooseDoomDestinyConversion?: boolean;
  ambassadorDestinyConversion?: boolean;
  requireTargetMarksAll?: MarkName[];
  targetPrintedRace?: string;
  requireDrakhFaction?: boolean;
  targetMarkRequired?: MarkName;
  controlledFleetMilitaryPerUnrest?: number;
  requireConflictCard?: boolean;
  requireAllMajorAgendasBeforeShadowWar?: boolean;
  irreversibleEffectReason?: string;
  allowSelfFactionTarget?: boolean;
  rotateControlledCharacter?: { soulHunter?:boolean; name?:string; trait?: string; mark?: MarkName; marks?: number; ambassador?: boolean; innerCircle?:boolean; abilityAbove?:{ability:AbilityName;value:number} };
  conflictStrength?: { mode: "support-or-oppose" | "oppose"; amount: number | "vorlon-influence" | "paid-half" | "techno-mages" | "rotated-ability" };
  targetForeignRace?: boolean;
  rotateControlledMinPsi?: number;
  rotateControlledTrait?: string;
  maxTargetPrintedMilitary?: number;
  /** Rotate the ambassador and a separate controlled character with this trait. */
  rotateAmbassadorAndTrait?: string;
  requireSupportingLocationConflict?: boolean;
  recordEffects?: boolean;
  targetForeignEnhancement?:boolean;
  /** Mandatory printed-text purge; player chooses a controlled in-play source. */
  purgeMarkCost?: MarkName;
  influenceCost: number;
  /**
   * The event is a sponsor/promote action or a turn policy for that action.
   * Affirm Alliance and Seductive Arguments commit the character in the same action.
   */
  fleetSponsorByRace?: boolean;
  sponsorAction?: "affirm-alliance" | "seductive" | "crawling-chaos" | "hindsight";
  /** Marks required to play this event (feeds Not Meant to Be cost). */
  marksRequired?: number;
  target:
    | "none"
    | "character"
    | "controlled-character"
    | "character-or-fleet"
    | "enhancement"
    | "fleet"
    | "faction"
    | "conflict"
    | "location"
    | "any-in-play"
    | "discard-character"
    | "discard-event"
    | "supporting-character"
    | "reversible-event"
    | "outside";
  /** When targeting a conflict, require this conflict type. */
  conflictType?: string;
  /** After target selection, choose +amount or −amount for the single adjustUnrest/adjustTension op. */
  signedDelta?: boolean;
  /** Play only while the actor has a Free Trade relation with another seat (R1 States / Trade Windfall). */
  requireFreeTrade?: boolean;
  /** Play only when the actor's race tension toward the target race is at least this (Declaration of War). */
  requireTensionTowardTarget?: number;
  /** Each player may play this card only once per match (The Great Maker). */
  oncePerPlayerPerGame?: boolean;
  oncePerPlayerPerTurn?:boolean;
  /** Global printed limit, including a reversed play. */
  oncePerTurn?: boolean;
  /** Who Do You Serve?: actor influence rating must exceed Shadow+Vorlon influence. */
  requireInfluenceAboveShadowVorlon?: boolean;
  /** Faction must possess at least this many marks among controlled cards (Psi World). */
  requireFactionMarks?: { mark: MarkName; amount: number };
  /** Illegal while any seat has the Psi Corps designation (Psi World). */
  forbidPsiCorpsFaction?: boolean;
  /** Event play cannot be reversed (Irrevocable). */
  irrevocable?: boolean;
  /**
   * After choosing the source faction (other race), choose a destination race for a directed
   * tension change (Universe Today Feature).
   */
  pickTensionDestinationRace?: boolean;
  /** Character target may not be a starting ambassador (Reaping Iniquity). */
  requireNotAmbassador?: boolean;
  /** Character target must have at least this many Doom marks (Reaping Iniquity). */
  minTargetDoomMarks?: number;
  /** Character target must currently lead a fleet (Strategic Reassignment). */
  requireLeadingFleet?: boolean;
  ops: EffectOp[];
}

/** Activated character or enhancement ability (rotate + optional payments). */
export interface SustainedBoostSpec {
  pacification?:{race:string;conflictId:string;limit:number};
  blankText?:boolean;
  mindwalkers?:boolean;
  permissionSourceId?:string;
  permissionSourceGeneration?:number;
  psiContribution?: number;
  psiAttackedPenalty?: number;
  /** A fixed ongoing bonus is not interrupted by neutralization (R1). */
  worksWhileNeutralized?: boolean;
  existingAbilitiesOnly?:boolean;
  readyLock?:boolean;
  damageResist?: number;
  /** Standard R1 ambassador assistance, independent of printed activated text. */
  assistant?: boolean;
  assistantPrintedBonus?: boolean;
  assistantPrintedExtra?: number;
  abilityAmounts?: Partial<Record<AbilityName, number>>;
  actorAmbassador?: boolean;
  kind: "nonzero" | "sourceMilitary" | "sourcePsi" | "intrigue" | "ability" | "all" | "suppressStrife" | "readyLock" | "sheridan-marks" | "pacification";
  ability?: AbilityName;
  targetHalfPsi?: boolean;
  targetMarkAmount?: MarkName;
  sourceFactionMarkAmount?: MarkName;
  /** Only one active source of this family may target a character. */
  exclusiveTargetKey?: string;
  amount?: number;
  targetTrait?: string;
  requireIntrigueTarget?: boolean;
  allNamed?: string;
  whileRotated?: boolean;
  /** Fleet aid ends with source rotation; neutralizing recipient also neutralizes source. */
  neutralizeSourceWithTarget?: boolean;
}

/** Complete action-side recovery/payment semantics. Selection receipts live in the kernel. */
export interface DiscardRecoveryAction {
  id: string;
  label: string;
  kind: "recover" | "grow-military" | "declare-war";
  selection?: "top" | "first-matching";
  types?: import("@b5/rules-api").CardType[];
  names?: string[];
  filter?: "black-omega-fleet" | "unrestricted-military-conflict";
  fromDiscard?: boolean;
  rotate?: boolean;
  rotateAmbassador?: boolean;
  influence?: number;
  loseInfluence?: number;
  printedMilitary?: number;
  discardHand?: number;
  purge?: {from:"faction" | "source";mark:"destiny" | "non-doom"};
}

export type MedicalServiceKind="repair"|"artifact"|"lazarenn"|"nhuk";
export interface ActivatedBehavior {
  conditionAction?:"trace"|"psychopath-damage"|"psychopath-pay"|"isabelle-draw"|"isabelle-deck"|"isabelle-crusade"|"krantz-return"|"krantz-damage"|"kemmer"|"quest"|"supremacy-tension"|"supremacy-unrest";
  hostPsiSuppression?:boolean;
  sponsorShadowWarCard?:boolean;
  policyAction?:"ranger-training"|"destiny"|"racial-cooperation"|"ranger-strike";
  requireTargetSpecies?:string;
  rotateTargetCost?:boolean;
  specialistAction?:"alwyn"|"justin"|"darkness"|"suarez"|"jacob"|"dagool"|"staff"|"mage-promotion";
  deckService?: "species-promotion" | "species-draw" | "promotion-buyout" | "unity-opposition" | "reprogram" | "mage-recovery";
  powerBroker?: boolean;
  minimumTargetPsi?: number;
  attachedHostBeneficiary?:boolean;
  corpsFatherSearch?:boolean;
  factionAttackWardRace?: string;
  requireTargetInnerCircle?: boolean;
  targetSponsorshipAllowance?: number;
  discardWhenCounterEmpty?:string;
  requireReadyTarget?:boolean;
  counterPayment?:{counter:string;amount:number};
  multiConflictParticipation?:boolean;
  suppliedParticipation?:boolean;
  oppositionOnly?:boolean;
  conflictTargetsNonCorpsTeep?:boolean;

  targetNonIrrevocableEnhancement?:boolean;

  requireElderAboveBabylon?:boolean;
  requireForeignConflictTargetingActor?:boolean;

  peaceTension?:boolean;
  medicalService?:MedicalServiceKind;
  otherPlayerInfluenceCost?:number;
  negateFreeTradeChaos?:number;
  joinUsConflict?:boolean;
  isaAdmission?:boolean;
  purgeFactionMarkCost?:{mark:MarkName;amount:number};
  targetSupportingWarLocation?:boolean;
  halfElderFleetBoost?:"shadow"|"vorlon";
  selfDamageRestoreFloor?:number;
  drawKeepOrder?:{draw:number;keep:number};
  targetActorRace?:boolean;
  targetNonAmbassadorCharacter?:boolean;
  casteConversions?:AbilityConversion[];
  readyCharacterSelection?: {trait:string;costEach:number};
  recoverNamedDiscard?: {name:string;forbidWonWarTargetLastTurn?:boolean};
  blankParticipantWeapons?: boolean;
  targetFleetOfActorRace?: boolean;
  targetPassedSinceLastAction?: boolean;
  optionalRestoreUpTo?: number;
  requireActorDrakh?: boolean;
  requireActorUnrestAbove?: number;
  targetParticipantInInfluenceTransfer?: boolean;
  chooseNormalHealing?: number;
  anyPlayer?:boolean;
  healing?: "normal"|"severe"|"unneutralize"|"stephen"|"standard";
  targetActorAmbassadorInjured?:boolean;
  healingReadyTarget?:boolean;
  healingNoElderMarks?:boolean;
  requireConvertedType?: "enhancement"|"aftermath";
  /** Fixed strength or a chosen quantity of counters, with an explicit conflict side. */
  chosenConflictStrength?: {amount:number|"influence-gap"}|{token:string;spendAll?:boolean;discardWhenEmpty?:boolean};
  requireConflictIsBabylon4?:boolean;
  restoreCharacter?:boolean;
  targetOtherZathras?:boolean;
  babylonSupport?:boolean;
  requireConflictTrait?:string;
  targetLostAftermathOnControlledCharacter?:boolean;
  targetOtherPlayerConflict?: boolean;
  beneficiaryOnly?: boolean;
  conflictTargetsLocation?: boolean;
  supportFromTargetTension?: boolean;
  hiddenCardAction?: "return-contingency" | "guess-contingency" | "retain-deck-top";
  /** Rotate a selected pool of teeps; current Psi must exceed both target-faction maxima. */
  contingencyInspectionTeeps?: boolean;
  requireFactionEnhancement?: boolean;
  oncePerTurn?: boolean;
  /** Choices that share this prefix spend one once-per-turn use together. */
  oncePerTurnGroup?: string;
  loseInfluenceCost?:number;
  raiseTensionRace?:string;
  targetParticipantUsing?:AbilityName;
  requireSourceTrait?: string;
  targetForeignFactionRace?: boolean;
  requireTargetControlled?: boolean;
  requireTargetMultiple?: boolean;
  currentAbilityCost?: {ability:AbilityName;divisor:number};
  opsTargetSelf?: boolean;
  /** Ordered, original-owner discard access; never infer chronology from enumeration. */
  orderedDiscard?: "top-to-deck" | "bottom-to-deck" | "borrow-character" | "play-event";
  allowNeutralized?: boolean;
  endReadyInfluenceCost?: number;
  paidConflictStrength?: {perPoint:number;supportOnly?:boolean;multiplier?:number};
  requireFactionInfluenceReward?: boolean;
  fixedRewardSupport?: number;
  requireInfluenceRewardRace?: string;
  supportStrengthAbility?: AbilityName;
  oppositionPerInitiatorUnrest?: number;
  targetChosenEffectRace?: boolean;
  payTargetPrintedCostWithoutDiscount?: boolean;
  rotateNamedCost?: {name?:string;trait?:string;type:CardType};
  rotateAbilityCost?: { ability: AbilityName; amount: number };
  pickOwnTensionRace?: boolean;
  conflictInitiatorMarks?: {mark:MarkName;minimum:number};
  requireTargetEventInfluenceGain?: boolean;
  oncePerTargetPerTurn?: boolean;
  requireOpposingOwnConflict?: string;
  conflictMustTargetController?: boolean;
  withdrawHostConflictType?: string;
  targetAttachedHost?: boolean;
  requireHostAttackThisTurn?: boolean;
  targetSharesHostConflict?: boolean;
  targetLocationOfHostConflict?: boolean;
  requireCrusadePile?: boolean;
  discardMatchingAftermaths?: number;
  readyAction?: ReadyActionSpec;
  forbidAmbassadorTarget?: boolean;
  currentAbilityTarget?: { source: AbilityName; target: "highest" | AbilityName; ready?: boolean; nonAmbassador?: boolean };
  targetTypes?: ("character" | "group" | "fleet")[];
  requireReadyLowerMilitaryTarget?: boolean;
  targetFleetRaces?: string[];
  targetEnhancedFactionFleet?: boolean;
  requireAmbassadorSupporting?: boolean;
  requireTargetCurrentAbility?: { ability: AbilityName; equals: number };
  requireLeadingFleet?: boolean;
  requireDamagedNotNeutralizedThisTurn?: boolean;
  variableInfluence?: VariableInfluenceSpec;
  allowRotated?: boolean;
  forbidOwnTarget?: boolean;
  requireTargetTrait?: string;
  targetLoyalToActor?:boolean;
  requireTargetMark?: MarkName;
  targetParticipatingConflictType?: string;
  sustainedBoost?: SustainedBoostSpec;
  requireUndamagedTarget?: boolean;
  rotateTargetAndPurgeMark?: boolean;
  requireRecentUnrestIncrease?: boolean;
  recentUnrestThisTurn?: boolean;
  validateTargets?: boolean;
  excludeSelf?: boolean;
  fleetTargetAnyFaction?: boolean;
  rotate: boolean;
  /** Flat influence payment before the ability resolves (Wastelands). */
  influenceCost?: number;
  targetRaceDiscount?: {foreign:number;war:number};
  /** Discard this card as part of activating (Nightwatch Agent). */
  discardSelf?: boolean;
  /** The Upper Hand: discard this enhancement and participate with its ready host as if the actor controlled that host. */
  directHostParticipation?: boolean;
  /** Brakiri Priest: discard a Non-Aligned character card and apply one printed ability that card could have used. */
  brakiriStrength?: boolean;
  /** Payment: reduce printed ability by amount (D03 Non-Aligned payments). */
  printedPayment?: { ability: AbilityName; amount: number };
  target:
    | "state"
    | "none"
    | "any-in-play"
    | "character-or-fleet"
    | "enhancement" | "character"
    | "controlled-character"
    | "fleet"
    | "location"
    | "fleet-or-location"
    | "conflict"
    | "faction"
    | "discard-fleet"
    | "discard-location-other"
    | "captured-non-homeworld-location"
    | "group";
  /** Target must have current Intrigue >= this (Non-Aligned Agent). */
  minTargetIntrigue?: number;
  /** Faction target must have one of these names in their discard (Dureena). */
  requireTargetDiscardNamed?: string[];
  /** Pay the target's printed cost as influence (Doctor Sheridan discard-location sponsor). */
  payTargetPrintedCost?: boolean;
  /** Forced Evolution: current Military must be strictly less than Shadow influence, and the printed cost must be defined. */
  militaryBelowShadowInfluence?: boolean;
  requireDefinedPrintedCost?: boolean;
  /** Order Above All offers a war conflict or conflict card after its costs are paid. */
  cancelWarOrCardConflict?: boolean;
  /** Menu label when this ability is one of several `activatedChoices`. */
  label?: string;
  /** Stable id when this ability is one of several `activatedChoices`. */
  choiceId?: string;
  /**
   * Group target must be race-restricted to the activating seat's race and controlled by another
   * seat (Moles).
   */
  requireOtherControllerRaceRestrictedGroup?: boolean;
  /** Conflict type gate (Non-Aligned Aide). */
  conflictTypes?: string[];
  requireConflictBabylonLoss?: boolean;
  conflictType?: string;
  /** Supplied strength requires this source's ordinary participation permission. */
  requireCanParticipate?: "support" | "oppose";
  /** Target must be a teep (printed Psi > 0 if fully healed). */
  requireTeep?: boolean;
  requireNeutralTeep?: boolean;
  /** After target selection, choose +amount or −amount for the single adjustUnrest/adjustTension op. */
  signedDelta?: boolean;
  /** Character target must match this printed race (Hedronn → Minbari). */
  targetPrintedRace?: string;
  /** Character target's greatest pre-damage ability must be ≤ this (Narn Rabble). */
  maxTargetHighestAbility?: number;
  /** Faction target may include the activating seat (Mary Ann Cramer "any player"). */
  allowSelfFactionTarget?: boolean;
  /**
   * After choosing the subject faction, choose another faction as the tension destination
   * (faction→faction directed tension; not race-collapsed).
   */
  pickTensionDestinationFaction?: boolean;
  ops: EffectOp[];
}

/** Contextual ability bonus while a participation/targeting condition holds (characters). */
export interface AbilityWhileBonus {
  ability: AbilityName;
  amount: number;
  role?: "support" | "oppose" | "any";
  conflictType?: string;
  /** Conflict must target this character's controlling faction (or a card they control). */
  targetsController?: boolean;
  targetsFactionOnly?: boolean;
  /** Conflict must name this card as its target (e.g. G'Kar while targeted by Intrigue). */
  selfIsConflictTarget?: boolean;
  /** Controller must be at war with at least one faction. */
  whileAtWar?: boolean;
  /** Conflict must target a location. */
  targetsLocation?: boolean;
  /** Bonus applies while this character leads a fleet. */
  whileLeading?: boolean;
  /** Led fleet must have this printedRace. */
  leadingFleetRace?: string;
  /** Led fleet boldTraits must include this substring (e.g. Drazi). */
  leadingFleetTrait?: string;
  /** Led fleet definition name must match exactly. */
  leadingFleetName?: string;
  /** Led fleet must be participating with this role (not the leader commitment). */
  leadingFleetRole?: "support" | "oppose" | "any";
  /** Conflict initiator must be this card's controller (United Front). */
  whileInitiatorIsController?: boolean;
  /** Conflict card (or generated conflict) must carry this boldface trait substring (e.g. Media). */
  conflictBoldTrait?: string;
  /**
   * When true with role omitted/"any", any commitment counts as participating
   * (support / oppose / attack / leader) per R1 Participants.
   */
  anyParticipationRole?: boolean;
}

export interface SpecialAttackSpec { ability: AbilityName | "target-highest"; cost?: number; targetRaces?: string[]; targetTeep?: boolean; targetMark?: MarkName; retaliation?: "target-faction" | "any"; discardAfterAttack?: boolean; discardHand?:number; targetFleets?:boolean }


export type DamageProtectionSpec =
  | { kind: "redirect-to-self"; targetNames: string[]; rotateOnRedirect?:boolean }
  | { kind: "redirect-to-led-fleet"; targetRace: string }
  | { kind: "reduce"; amount: number; targetRace: string; scope: "all-damage" | "attacked" };

export interface CharacterBehavior {
  foreignAction?: "draal";
  captainContingencySearch?: boolean;
  leadersWorldCharacter?:"kosh"|"theo"|"citizen";
  entryPromotionPresident?:boolean;
  entryPromotionDelenn?:boolean;
  roundCharacter?:"gambler"|"forsaken";
  startingInfluence?:number;
  continuityPolicy?:ContinuityCardPolicy;
  responsePolicy?:ResponseCardPolicy;
  ongoingPolicy?:OngoingCardPolicy;
  recoveryService?:"natchok"|"n-grath";
  conditionCharacter?:"trace"|"krantz";
  leadOnlyFleetRace?:string;
  targetSheridan?:boolean;
  protectNeutralPsiSupporters?:boolean;
  doubleAttachedPsiBonuses?:boolean;
  starkillerRetaliation?:boolean;
  readyMageAfterAction?:boolean;
  characterPolicy?:"harris"|"juphar"|"sprach"|"talia"|"edgars"|"hyach";
  disillusionedReplacement?:boolean;
  attackingConspiracy?:boolean;
  ambassadorSponsorPromotion?:boolean;
  babylonFleetLeadership?:boolean;
  assistantWithoutIvanova?:boolean;
  factionMercenariesLoseText?:boolean;
  forbidConspiracyFactionTarget?:boolean;
  afterAttackedPurgeMark?:boolean;
  optionalDrawIfSupported?:boolean;
  aftermathEntry?:{trait:string;minimumInfluence:number};
  transformerSearch?:boolean;
  chrysalisWaiver?:boolean;
  chrysalisRequired?:boolean;
  foreignCharacterSponsorDiscount?:number;
  openingExtraCards?:number;
  replacementDiscardCost?:number;
  assumesSinclairReplacement?:boolean;
  namedSuccessor?:{name:string;cost:number;transferAllAttachments:boolean;transferMarks:boolean};
  resistancePerControlledFleetName?:string;
  sponsorDuringShadowWar?:boolean;
  demoteAboveUnrestOne?:boolean;
  forbidLostAftermathsOnOwnConflicts?:boolean;
  destinyOnBabylon4Win?:boolean;
  entryPurgeFactionMark?: MarkName;
  forbidFactionMarkGain?: MarkName;
  interruptOwnedCharacterAttack?:boolean;
  deckConflictInsteadOfDeclaration?:boolean;
  replaceEntryOnly?:boolean;
  doubleStrifeAgainstFormerControllerOf?:string;
  entryFactionMarksRequired?:{mark:MarkName;amount:number};
  withdrawAttackedFleetRace?:string;
  factionCharacterLoyalty?:string;
  incomingTensionReplacementMaximum?:number;
  resistancePerFriendlyPlayer?:number;
  powerPerMutualOneRace?:boolean;
  forbidRacialAgendaPower?:boolean;
  aftermathPermanentDiplomacyToIntrigue?:boolean;
  startingUnrest?: number;
  startingHomeFaction?: boolean;
  sponsorInnerCircleMinimum?: { cardName: string; minimum: number };
  entilzhaEntryGate?:boolean;
  chooseReplacementAftermaths?:boolean;
  chooseReplacementTransfers?: boolean;
  freeSponsorPromoteTrait?: string;
  blocksStandardVictory?: boolean;
  standardVictoryBecomesMajor?: boolean;
  sponsorUnionDiscount?:{characterRaces:string[];characterAmount:number;trait:string;traitAmount:number};
  drakhSponsorPermission?:boolean;
  isaFleetSponsorChaos?:boolean;
  babylonSponsorSavingPerRemainingChaos?:number;
  eventNegation?:"jadoc"|"senator"|"sharrukin";
  cannotBePsiCorps?:boolean;
  factionForbidSponsorTraits?:string[];
  sponsorForbidFactionTraits?:string[];

  healingInfluencePerDamage?:number;
  soulHunter?:boolean;
  readyVorlonRequirementIncrease?:number;
  discardWithFactionMarks?:MarkName[];
  damageOnElderMarkedPlay?:number;
  freePromotionOnCorporateNeutralization?:boolean;
  drakhAmbassador?: boolean;
  onSponsorDrakhSearch?: "any"|"group"|"non-ambassador";
  duplicateDrakhHandSearch?: boolean;
  ignoreLedFleetNeutralization?: boolean;
  searchRetainedAftermathCopies?: boolean;
  targetedMarkRequirementIncrease?: {mark:MarkName;amount:number};
  sponsorEnhancementTraitDiscount?: {traits:string[];amount:number};
  additionalInfluencePerWarPair?: boolean;
  discardWhileNamedInPlay?: string;
  sponsorFleetDiscount?: {race:string;forbidPsiCorps:boolean;amount:number};
  promotionDiscountWithNamedAttachment?: {name:string;amount:number};
  cannotReadyIfLedFleetWouldNeutralize?: boolean;
  doubleOppositionWhenControllerTargeted?: string;
  automaticOppositionToControllerTarget?: number;
  assistantFactionRace?: string;
  readyOnlyDuringReady?: boolean;
  lossPerSponsoredRace?: {race:string;ability:AbilityName;amount:number};
  participationDamage?: number;
  discardDamage?: {race:string;amount:number};
  retrievalAction?: {from:"deck"|"discard";filter:"babylon-fleet"|"named"|"home-defense-fleet"|"contingency"|"psi-bonus-event"|"babylon4-text";name?:string;selection:"first"|"choose";discardSource?:boolean;discardHandType?:CardType;influence?:number;loseInfluence?:number;attachAmbassador?:boolean};
  restoreRaceTurnStats?: string;
  normalSponsorWithBabylonFleet?: boolean;
  promotionDiscountWithRacialLocation?: {race:string;amount:number;nonHomeworld:boolean};
  disaffectedSponsorRace?:string;
  fixedPromotionWithPsiCopAmbassador?:number;
  promoteCorpsDiscountPerInnerCirclePsiCop?:boolean;
  discardNamedAndBanOnEntry?:string[];
  psiCorpsFactionIdentity?:boolean;
  doubleAbilitiesWhenTargetParticipant?:boolean;
  normalSponsorBy?:"ambassador"|{trait:string};
  markPerOtherControlledTrait?:{trait:string;minimum:number;mark:MarkName;amount:number};
  supportAffinity?:{trait:string;isaInitiator:boolean;support:number;resistance:number};
  freePromotionByLocation?:string;
  sponsorByRaceTraitDiscount?:{race:string;trait:string;amount:number};
  psiWhileForeignEmperorTargeted?:number;
  ambassadorTraitBonuses?:Array<{trait:string;ability:AbilityName;amount:number}>;
  readyControlToHighestInfluence?:boolean;
  drawCrusadeServiceCost?:number;
  randomDiscardAtDrawUnlessInnerCircle?:boolean;
  redirectOwnAmbassadorAftermath?:boolean;
  resolutionOppositionPerLocation?:boolean;
  readyPsiGrowth?:number;
  resolutionDiscardAtRestingPsi?:number;
  cannotInnerCircle?:boolean;
  ignoredMarks?:MarkName[];
  replacementAttachmentTypes?:CardType[];
  rotateNeutralizeOnReplace?:boolean;
  abilityPerOwnMark?:{ability:AbilityName;mark:MarkName;amount:number};
  selfCountedBonuses?:Array<{ability:AbilityName;amount:number;race?:string;notRace?:string;trait?:string;innerCircle?:boolean;allFactions?:boolean;neutralized?:boolean}>;
  additionalConflictSource?:"arthur"|"sebastian";
  /** Effective personality shared by equivalent printings; imported keys remain immutable. */
  personalityGroup?:string;
  zathrasReplacement?:boolean;
  entryDestinyTransfer?:boolean;
  personalityNames?:string[];
  requiredControllerRace?:string;
  promoteOnEntry?:boolean;
  excludedReplacementMarks?:MarkName[];
  purgeMarkOnEntry?:MarkName;
  babylonInfluenceWhileInPlay?:number;
  resolutionOppositionForOwnCharacter?:boolean;
  abilitiesPerBabylonInfluence?:Array<{ability:AbilityName;per:number}>;
  attackResistancePerBabylonInfluence?:number;
  attackedResistancePerInnerCircleTrait?:string;
  replacementTerms?: {targetAbility?:{ability:AbilityName;above:number};cost:number;ambassadorOnly?:boolean;discountTraits?:string[];targetMarks?:Array<{name:string;mark:MarkName;minimum:number}>};
  bonusTransferredMarkTypes?: boolean;
  traitCostDiscountPerMark?: {traits:string[];mark:MarkName};
  assistantExtra?: number;
  attackResistancePerMarks?: MarkName[];
  attackedResistancePerAbility?: {ability:AbilityName;per:number;attackAbility?:AbilityName;roundUp?:boolean};
  requireAmbassadorRaceInPlay?: string;
  conflictOutcomeReward?: "war-win-or-targeted-military-loss";
  forbidReplacementNames?: string[];
  selfTraitAbilityBonuses?: Array<{trait:string;ability:AbilityName;amount:number}>;
  selfTraitMark?: {trait:string;mark:MarkName;amount:number};
  selfTraitAbilityBonus?: {trait:string;ability:AbilityName;amount:number};
  mustOpposeTensionRaisingConflict?: boolean;
  transferNativeReplacementMarks?: boolean;
  forbidReplaceFactionMark?: MarkName;
  sponsorDiscountWhileLeading?: {fleetRace:string;characterTrait:string;normal:number;leading:number;namedLeading?:{names:string[];amount:number}};
  assistantIfAmbassadorTrait?: string;
  allAbilitiesWhileConflictTrait?: {trait:string;amount:number};
  blockNarnFleetLeaders?: boolean;
  damageProtection?: DamageProtectionSpec;
  /** Restricts use of this source or effective ability, including conversion and alternate participation. */
  abilityUseOnlyToOppose?: { ability: AbilityName; conflictType: string };
  directInfluenceRatingBonus?:number;
  outsideAttackRace?: {race:string;ability:AbilityName;requireTargetPositiveAbility?:boolean};
  /** Explicit non-conflict declaration; ordinary participant attacks remain separate. */
  specialAttack?: SpecialAttackSpec;
  cannotAttackPsiCorps?: boolean;
  participationAvoidPsiCorps?: boolean;
  combatConversionAgainstTeep?: {source: AbilityName; as: AbilityName};
  ledFleetsMayBeAttackedOutsideConflict?: boolean;
  ledFleetReciprocalAttack?: { race: string; tensionRaces: [string, string] };
  cannotLeadFleetNames?: string[];
  discardWhenLedFleetNeutralized?: boolean;
  onlyAttackedByTrait?: string;
  opposingMilitaryWithPsi?: boolean;
  bonusWhileTargetingNonCorpsTeep?: { abilities: AbilityName[]; amount: number };
  inherentTraits?: string[];
  discardIfShadowWarOrControllerMarks?: boolean;
  doubleAbilityWhile?: { ability: AbilityName; opposingConflictType?: string; attacked?: boolean };
  onSponsoredLoyaltyToController?: boolean;
  ledFleetParticipationUsingMilitary?: string[];
  abilityConversions?: AbilityConversion[];
  sponsorBaseCostForRaces?: {races:string[];cost:number};
  sponsorGroupTraitDiscount?: {trait:string;amount:number};
  sponsorNamedWithoutRotation?: { name: string; discount: number };
  abilityPerBabylonInfluence?: { ability: AbilityName; per: number };
  cannotGainMarks?: MarkName[];
  onFirstWeaponGainStrife?: boolean;
  doubleContributionWhileSupportingTraitAtResolution?: string;
  sponsorAtNormalCostIfIsa?: boolean;
  sponsorAtNormalCostIfDrakh?: boolean;
  sponsorMinRaceFactions?: { race: string; count: number };
  countedAbilityModifiers?: Array<{ ability: AbilityName; amount: number; zone?: "innerCircle"; race?: string; notRace?: string; trait?: string; otherFaction?: boolean }>;
  attackModifiers?: { requireTrait?:string; opponentNotControllerRace?:boolean; ability?: AbilityName; opponentRace?: string; opponentType?: "character" | "fleet"; attackerOnly?: boolean; outgoing?: number; resist?: number };
  sponsorAsRaceFactionCount?: { race: string; count: number };
  innerCircleAbilityAura?: { ability: AbilityName; amount: number; excludeTrait: string };
  enhancementUniversalRace?: boolean;
  enhancementOnSelfDiscount?: number;
  ownEventOnSelfDiscount?: number;
  mandatoryFreeDrawCount?: number;
  attackBonusPerTeepNeutralizedThisTurn?: number;
  firstStrike?: boolean;
  cannotBeAttackedByDoomCharacters?: boolean;
  noReturnDamageWhenAttackingDoomCharacter?: boolean;
  onParticipateAmbassadorDamagePerDoom?: boolean;
  cannotSustainLeadingDamagedFleet?: boolean;
  cannotHostContingency?: boolean;
  buildInfluenceBonusAtMost?: number;
  supportOwnConflictRequiresPriorCharacter?: boolean;
  onInitiateAutomaticSupport?: { conflictType: string; amount: number };
  readyCharacterAbilityAura?: { ability: AbilityName; amount: number; printedRace: string; zone: "support" };
  racePowerPenaltyPerFactionMarks?: { race: string; mark: MarkName; per: number };

  sponsorDiscountPerFactionMark?: MarkName;
  sponsorDiscountOwnUnrestRace?: string;
  afterSurvivingAttackAbility?: { ability: AbilityName; amount: number };
  extraSevereOnNeutralization?: number;
  attackerUnrestOnAttacked?: number;
  maxDamageWhenAttackedExceptPsi?: number;
  /** Live count of controlled Inner Circle characters matching the printed race / effective trait. */
  abilityPerInnerCircle?: { ability: AbilityName; race?: string; trait?: string };
  /** Live marks across all factions' in-play cards; completed groups, not fractional rounding. */
  abilityPerMarksInPlay?: { ability: AbilityName; mark: MarkName; per: number };
  cannotAttackMundaneRace?: string;
  ignoresDamageAbilityReduction?: boolean;
  participationRequiresOwnOrTargetedConflict?: boolean;
  /**
   * May use half of `source` (ceil) as any listed ability for participation
   * (Underground Telepath → half Psi as Intrigue).
   */
  snapshotHalfPsi?: boolean;
  participationMarks?: {support?: "shadow"|"vorlon";oppose?: "shadow"|"vorlon";either?: true};
  sponsorNormalAtVorlonMarks?: number;
  promoteDiscountPerVorlonMark?: boolean;
  cannotBeEnhanced?: boolean;
  protectSameRoleCharacters?: boolean;
  readyHealing?: {normal:number;severe:number};
  useHalfAbilityAs?: { source: AbilityName; as: AbilityName[] };
  /** Fires when the character enters by put-into-play / sponsorship (not return-to-play). */
  onPutIntoPlay?: "choose-keep-ability";
  /** Ops applied once when this character enters by ordinary sponsorship. */
  onSponsored?: EffectOp[];
  /** Only fire onSponsored when the controller's race matches (Brakiri Merchant → Non-Aligned). */
  onSponsoredRequireControllerRace?: string;
  activated?: ActivatedBehavior;
  /** Multiple mutually exclusive activated abilities (Doctor Sheridan). */
  activatedChoices?: ActivatedBehavior[];
  /**
   * Any seat may pay `influenceCost` (and/or discard a hand copy of this name) to take
   * end-of-turn control (Dureena Nafeel).
   */
  openControlBid?: {
    influenceCost?: number;
    discardCopyFromHand?: boolean;
    until: "endOfTurn";
  };
  /** Ordinary replace may only use a character whose name is in this list (Doctor Sheridan → Anna). */
  replaceableByNames?: string[];
  /**
   * This hand character may replace an in-play character whose name is in the list
   * (Lyta Empowered → Lyta Alexander).
   */
  canReplaceNamed?: string[];
  mustReplaceNamed?: string[];
  victoryThresholds?: {standard:number;major:number;margin:number};
  transferReplacementAttachments?: boolean;
  transferAllReplacementAttachments?: boolean;
  transferReplacementMarks?: boolean;
  removeNamedOnEntry?: string[];
  removeNamedPersonalityException?:boolean;
  assistantDiplomacyBonus?: number;
  ledFleetMark?: { mark: MarkName; amount: number };
  /** When this card replaces a target, ban the target's identity from re-entry (Lyta Empowered). */
  onReplaceBanTarget?: boolean;
  /**
   * Any faction may sponsor this character at printed cost, ignoring race restriction
   * (Ulkesh Kosh).
   */
  sponsorAsNeutral?: boolean;
  forbidSponsorRaces?: string[];
  sponsorAnyFaction?: boolean;
  /**
   * When sponsoring, choose a destination controller among factions that have this mark
   * (Ulkesh → Vorlon marks).
   */
  sponsorIntoFactionWithMarks?: { mark: MarkName };
  /** While this character is in play, these marks cannot be purged (Ulkesh → Vorlon). */
  blockPurgeMarksWhileInPlay?: MarkName[];
  /** Discard effects fail while this character is neutralized (Ulkesh). */
  /** Ordinary neutralized supporting cleanup only; explicit discards still apply (R2:p128:e5). */
  cannotDiscardWhileNeutralized?: boolean;
  /**
   * Any seat may spend an even amount of influence to give this character ±half that
   * amount of Psi until end of turn (Lyta Empowered).
   */
  openPsiInfluenceBid?: { evenOnly: true };
  /** Consultants: characters stored for special deployment. */
  consultantsStore?: boolean;
  /** Cannot enter by ordinary sponsorship (Sheridan Reborn). */
  cannotSponsor?: boolean;
  /** Add Destiny marks to Diplomacy and Leadership (Sheridan Reborn). */
  destinyToDiplomacyLeadership?: boolean;
  /** Rotate to initiate an additional conflict this Action Round. */
  initiateConflictExtra?: boolean;
  firstNewMarkExtra?: number;
  initiateHandConflictExtra?: boolean;
  replaceForeignNamed?:boolean;
  /** Lorien: replace John Sheridan ambassador with Sheridan Reborn from hand. */
  replaceSheridanReborn?: boolean;
  /** Character may not declare ordinary conflict-participant attacks. */
  cannotAttack?: boolean;
  /** Character may not be targeted by ordinary conflict-participant attacks. */
  cannotBeAttacked?: boolean;
  /** Extra influence that may be applied each turn while this card is in play. */
  extraApplyPerTurn?: number;
  /** Faction must possess at least this many marks among controlled characters to sponsor. */
  sponsorMarksRequired?: { mark: MarkName; amount: number };

  /** Optional discard-and-rotate discount while sponsoring or promoting a matching character (Acolyte). */
  optionalSponsorDiscount?: { amount: number; race: string; actions: Array<"sponsor" | "promote"> };
  /** Character Enhancements this character actually sponsors acquire Irrevocable for that entry. */
  sponsoredCharacterEnhancementsIrrevocable?: boolean;
  ownChaosEnhancementDiscount?: boolean;
  costDiscountFromHighestRacePsi?: boolean;
  /** Remove this many normal damage during each Ready round while not neutralized. */
  readyHeal?: number;
  /** Ability bonus while a conflict participation/targeting condition holds. */
  abilityWhile?: AbilityWhileBonus;
  /** Character may not be promoted to the Inner Circle (Emperor Turhan). */
  cannotPromote?: boolean;
  /** Flat attack damage ignored when this character is attacked (Rogue Telepath). */
  attackDamageResist?: number;
  /** While leading a fleet, that fleet ignores this much attack damage (Warren Keffer). */
  ledFleetAttackDamageResist?: number;
  ledFleetResistPerMark?: MarkName;
  attackResistMaxTensionTowardRace?: string;
  attackResistPerOpponentMark?: {mark:MarkName;amount:number};
  /**
   * While ready, controller may halve attack damage to a fleet of this printedRace
   * (G'Sten); applying the effect rotates this character.
   */
  optionalHalfDamageAttackedFleetRace?: string;
  /**
   * When this character attacks and neutralizes a Neutral printedRace teep, remove that teep
   * from the game (Bruder).
   */
  removeNeutralizedNeutralTeepFromGame?: boolean;
  /**
   * Genius Loci: while unneutralized and participating, other characters/fleets take this much
   * damage when they rotate to participate in the same conflict.
   */
  damagePeersOnParticipate?: number;
  /** Genius Loci: leaving play to discard removes from the game instead. */
  removeFromGameWhenLeavingPlay?: boolean;
  /** Dureena: blankText / suppress cannot affect this character. */
  cannotBeBlanked?: boolean;
}

export interface GroupBehavior {
  psiArbitrators?:boolean;
  leadersWorldHive?:boolean;
  entryPromotionRumors?:boolean;
  continuityPolicy?:ContinuityCardPolicy;
  ongoingPolicy?:OngoingCardPolicy;
  recoveryService?:"rabble";
  drakhEntire?:boolean;
  requireSponsorTrait?: string;
  sponsorPromotionUnionDiscount?: {trait:string;species:string[];amount:number};
  additionalInfluencePerCharacterTrait?: string;
  ambassadorAbilityBonus?: {ability:AbilityName;amount:number};
  additionalConflictSource?:"media-circus";
  acquiredTraitBenefit?: string;
  firstFreeDrawTypeGuess?: boolean;
  entryCharacterMarks?: {race:string;mark:MarkName;amount:number};
  additionalPsiInspection?: boolean;
  sponsorOutsideCorpsQuota?: boolean;
  halfCostWithPsiCopAmbassador?: boolean;
  chooseEffectRaceOnEntry?: boolean;
  sponsorLimitPerSeat?: number;
  activatedChoices?: ActivatedBehavior[];
  sponsorAsInnerCircle?:boolean;
  psiCorpsCard?:boolean;
  sponsorWithoutRotation?: boolean;
  sponsorEnhancements?: boolean;
  sponsorByTraitDiscount?: {trait:string;amount:number};
  familyZathras?:boolean;
  countedCharacterAuras?: Array<{countTrait:string;recipientTrait?:string;recipientNames?:string[];amount:number;nonzeroOnly?:boolean}>;
  psiPerMarkAura?: {race:string;mark:MarkName;ambassadorTrait:string;ambassadorBonus:number};
  readyDamageOtherRaceWithBasePsi?: {exceptRace:string;amount:number};
  opposingCharacterBonusAgainstMarkedSupporter?: {race:string;mark:MarkName;amount:number};
  discardIfControllerHasMark?: MarkName;
  discardIfControllerHasCharacterTrait?: string;
  readyNeutralTeepDiscount?: number;
  senatorAttackDamageResist?: number;
  ambassadorGrantsPrintedMarks?: boolean;
  onSponsored?: EffectOp[];
  characterAbilityAuras?: Array<{ scope?: "all"; abilities: AbilityName[]; amount: number; printedRace?: string; traitsAny?: string[]; whileControllerTargetOfWar?: boolean }>;
  sponsorDiscountRaceFleetOrLeader?: { race: string; amount: number };
  automaticOppositionWhenControllerTargeted?: { conflictType: string; amount: number };
  sponsorMarksRequired?: { mark: MarkName; amount: number };
  initiativeInfluenceBonus?: number;
  promotionIgnoreInnerCircleTrait?: string;
  sponsorDiscountTrait?: { trait: string; amount: number };
  consultants?: boolean;
  activated?: ActivatedBehavior;
  /**
   * Continuous ability aura while this group is in play (Special Intelligence).
   * `minPrintedAbility` gates on printed ability of the same name (avoids aura recursion).
   */
  abilityAura?: {
    ability: AbilityName;
    amount: number;
    printedRace?: string;
    minPrintedAbility?: number;
  };
  /** Reduce sponsorship cost of characters with printed Leadership > 0 (War College). */
  sponsorDiscountLeadershipCharacters?: number;
  /**
   * Controlled characters without the named mark ignore this much attack damage (Monks).
   */
  controlledCharactersAttackDamageResist?: {
    amount: number;
    requireNoMark: MarkName;
    duringConflictType?: "diplomacy" | "intrigue" | "military" | "psi";
  };
}

/** Enhancement continuous / activated effects. */
export interface HostBoostSpec { abilities: AbilityName[]; amount:number; influenceCost?:number; rotateSource?:boolean; hostActs?:boolean; oncePerTurn?:boolean; endDamage?:number; }
export interface EnhancementBehavior {
  valarius?: boolean;
  muddyWaters?: boolean;
  foreignAction?: "racial" | "sworn" | "messiah";
  cannotBeBlanked?: boolean;
  conflictControl?: "weakness" | "treaty";
  fateAwaits?: boolean;
  leadersWorldBackroom?:boolean;
  apocalypseBox?:boolean;
  permanentHostMarksOnEntry?:Partial<Record<MarkName,number>>;
  combatSearchPolicy?:CombatSearchPolicy;
  continuityPolicy?:ContinuityCardPolicy;
  responsePolicy?:ResponseCardPolicy;
  ongoingPolicy?:OngoingCardPolicy;
  recoveryService?:"luxuries"|"fighter-base"|"fixed";
  hostParticipation?:{conflictType:string;ability:AbilityName};
  vorlonProxy?:boolean;
  defensiveLeadership?:boolean;
  magePolicy?:"quick-anger"|"take-over"|"tech";
  hostPrintedPsiMinimum?:number;
  hostRaces?:string[];
  fleetPolicy?:"mass-drivers"|"shadow-tech";
  cosmicPolicy?:"database";
  attachmentPolicy?:"independence"|"knowledge"|"seasons"|"preeminence"|"quarantine";
  maxCopiesInPlay?:number;
  hostPrintedCostUpkeep?:boolean;
  discardOnHostPromotion?:boolean;
  inherentTraits?:string[];
  nonHomeworldHost?:boolean;
  undergroundResistance?:boolean;
  callingShots?:boolean;
  corporationsGoOn?:boolean;
  incentives?:boolean;
  personalCrusade?:boolean;
  propaganda?:boolean;
  informationOverload?:boolean;
  insurrection?:boolean;
  isolationism?:boolean;
  tensionDiscard?:boolean;
  ambassadorAllAbilities?:number;
  ambassadorGrantedMarks?:Partial<Record<MarkName,number>>;
  capturedHomeworldIncome?:boolean;

  sponsorCountSpecies?:string;
  hostEntrySpecies?:string;
  hostEntryMaxPrinted?:number;
  teamPlayer?:boolean;
  somethingInAir?:boolean;
  presidentialCoup?: boolean;
  darkLegacy?: boolean;
  vorlonLegacy?: boolean;
  leagueSpokesbeing?: boolean;
  alyt?: boolean;
  personalProtectionConflictType?: string;
  freeSponsorWithoutRotation?:boolean;
  requiredHostName?:string;
  peaceBabylonIncome?:boolean;
  nameNonShadowEventOnSponsor?:boolean;
  shadowRequiredPlayDiscount?:number;

  mines?:boolean;
  hostTool?:"paired-purge"|"past-victories"|"planetary-defenses"|"doomsday"|"organelle";
  hostChosenNonzeroAbilityBonus?:number;
  hostIntrigueAttackNextTurn?:boolean;
  sponsoredElderLossChoice?:boolean;
  shadowWarThresholdAdjustment?:number;
  elderMarkVictoryThreshold?:number;

  powerWhileInPlay?:number;
  conflictWinCounter?: string;
  forbidOpposedElderSupport?: boolean;
  factionCharacterAbility?: {ability:AbilityName;amount:number};
  hostBonusWhenShadowTargeted?: {ability:AbilityName;amount:number};
  forbidHostMark?:MarkName;
  requireHostRotated?:boolean;
  requireHostPromotionRestriction?:boolean;
  requireHostAssistantAbsent?:boolean;
  hostCannotAttack?:boolean;
  hostCannotReady?:boolean;
  hostReadyRoundCost?:number;
  hostMayPromote?:boolean;
  discardWhenHostInnerCircle?:boolean;
  discardOnAssistantEntry?:boolean;
  factionUnrestEntry?:{min:number;max:number};
  discardAtUnrestAtMost?:number;
  agendaMajorReplacementOnly?:boolean;
  sponsorCostFromHost?:boolean;
  variableSponsorApplication?:boolean;
  removeForInvestment?:boolean;
  entryHostAnyOf?: {races:string[];traits:string[];names:string[]};
  entryHostLoyalToController?: boolean;
  hostMarkWhileConflictType?: {type:string;mark:MarkName;amount:number};
  resolutionParticipantNonzeroBonus?: {trait:string;amount:number;perMark:MarkName};
  racialSingleAbilityRoles?: {roles:string[];amount:number};
  sponsorForbidFactionMarks?: MarkName[];
  unmarkedFleetServices?: {discount:number;repairPerInfluence:number};
  characterEnhancementSponsor?: boolean;
  ownCharacterEnhancementDiscount?: {normal:number;traits:string[];special:number};
  hostBoost?:HostBoostSpec;
  discardUnlessHostMark?:MarkName;
  requireHostAmbassador?:boolean;
  hostDiplomacyPerCouncilNo?:boolean;
  ambassadorOnlySponsor?:boolean;
  beginTurnUnrestPerCombinedElderMarks?:number;
  endReadyApplyPerFactionMark?:MarkName;
  sponsorMinimumVorlonInfluence?:number;
  councilAction?: "new-era"|"recognition"|"point-of-no-return";
  allPlayersMinimumInfluence?:number;
  globalBuildBan?:boolean;
  councilHostPenalty?:{ability:AbilityName;per:number;minimum:number};
  drawRotationCycle?:boolean;
  actionInfluenceDutyCost?:number;
  redirectSimpleAmbassadorAftermath?:boolean;
  agendaUnrestUpkeep?:boolean;
  checkAgendaSponsorAtEndReady?:boolean;
  requireHostTeep?:boolean;
  hostCannotBePsiCorps?:boolean;
  hostFactionForbidSponsorTraits?:string[];
  hostPsiOpposingCorpsFaction?:number;
  recaptureLocationConflict?:boolean;
  requireHostSponsoredAndCaptured?:boolean;
  hostControllerUnrestOnEntry?:number;
  lostAftermathAtMaxUnrest?:boolean;
  additionalInfluencePerRating?:number;
  discardIfFactionMarks?:MarkName[];
  conflictLossBlocksNextBuild?:boolean;
  wonWarTargetLoss?:number;
  drawUpkeepCost?:number;
  warNeedsTwoSupportingFleets?: boolean;
  fastLearner?: boolean;
  hostAbilityFloor?:{ability:AbilityName;value:number};
  /** Faction enhancement: Military for each controlled fleet or location. Half Vorlon influence rounds up. */
  factionMilitaryAura?: { recipients: "fleet" | "location"; amount?: number; halfVorlonInfluence?: boolean; extraWhileMilitaryTarget?: number };
  /** Faction enhancement: +damage when your card attacks or is attacked by a fleet of the stored race. */
  raceFleetDamage?: number;
  hostDiplomacyPerCouncilYes?:boolean;
  nonzeroAbilityBonus?:number;
  activatedChoices?:ActivatedBehavior[];
  hostCannotAttackControllerCharacters?:boolean;
  hostCannotOpposeControllerAtMargin?:number;
  readyHostCounter?:{name:string;ability:AbilityName;maximum:number};
  additionalHandInspectionConflict?: boolean;
  requireOwnAssistant?: boolean;
  requireHostMark?: MarkName;
  globalPaidDrawAction?: {cost:number};
  hostAbilityAction?: AbilityActionSpec;
  extraWarAfterCardConflict?:boolean;
  beginningRatingAllowance?:number;
  extraCardConflict?: boolean;
  discardWhenTargetLosesConflict?: boolean;
  warInitiationPaymentUnlessAboveBabylon?: number;
  chaosOnOtherLoyalSponsor?: number;
  drakhSponsorshipOnly?: boolean;
  declarationOfPrinciples?: boolean;
  rangersIsaPolicy?: boolean;
  requireIsaSponsor?: boolean;
  irrevocable?: boolean;
  irrevocableAtIsaMembers?: number;
  shareFactionEnhancementsWithIsa?: boolean;
  sponsorApplicationPerIsaMember?: number;
  influenceOnlyPower?: "target" | "global";
  discardForUnrestMultiple?: number;
  untargetableByEvents?: boolean;
  generatedDiscardConflict?: boolean|{type:string;automaticOpposition:number;controllerOfHostOnly?:boolean;hostMilitary?:boolean};
  additionalConflictSource?:"knowledge";
  suspendAllFreeTrade?:boolean;
  directSponsorRatingBonus?:number;
  babylonDrawLoss?:number;
  participantCapAtUnrest?: {unrest:number;cap:number};
  hostRace?: string;
  hostLoyalties?:string[];
  hostImplantsPsiWard?:boolean;
  requireHostRaces?: string[];
  hostControllerInfluence?: number;
  opponentCharacterDamageBeforeAttack?: number;
  halfPsiOppositionForCharacterTarget?: string;
  psiCorpsCard?: boolean;
  hostAbilityRequiresReadySource?: boolean;
  hostResistancePerPrintedMilitary?:{per:number;amount:number};
  hostReadyHeal?:number;
  namedHostSponsorDiscount?: {names:string[];amount:number};
  cannotBecomeFactionEnhancement?: boolean;
  /** Transfer an existing attachment without sponsorship or a new entry. */
  flagshipTransfer?: "ready" | "endReady";
  /** Admission limit only: losing this permission does not cancel already completed leading actions. */
  maxFleetLeaders?: number;
  /** Ordinary repair action still rotates and obeys repair limits and prohibitions. */
  hostRepairsWithoutInfluence?: boolean;
  requireHostPsiCorps?: boolean;
  hostAllowsTeepLeader?: boolean;
  hostLeaderHalfPsiBonus?: boolean;
  sponsorPsiCorpsWithDestiny?:boolean;
  sponsorForeignGroups?:boolean;
  targetSelfFaction?:boolean;
  ambassadorRaceSponsorship?:{discount:number};
  /** Source-dependent table policies, recomputed from the live board. */
  suspendFreeTradeAtTension?: number;
  shadowWarThresholdPerBabylon?: number;
  suppressDuplicateAgendaPower?: boolean;
  halveHostAgendaPower?: boolean;
  requireHostTypes?: CardType[];
  requireHostType?: "agenda";
  characterTraitAura?: { trait: string; abilities: AbilityName[]; amount: number; resistMembers?: {trait:string;per:number} };
  liftHomeDefenseRestriction?: boolean;
  hostBoldTraits?: string[];
  hostCannotBecomeAmbassador?: boolean;
  requireHostAnyTraits?: string[];
  hostMarks?: Partial<Record<MarkName, number>>;
  additionalInfluencePerTurn?: number;
  targetFaction?: boolean;
  targetFactionRace?: string;
  oppositionPerTargetUnrest?: boolean;
  discardAtTargetUnrestAtMost?: number;
  unrestOnTargetConflictOutcome?: { win: number; loss: number };
  unrestOnTargetForeignCharacterSponsor?: number;
  forbidOwnLocationRotationAtUnrest?: number;
  hostAbilityWhenFactionTargeted?: { conflictType: string; ability: AbilityName; amount: number; faction: "source" | "host" };
  hostMarkWhileParticipatingUsing?: { ability: AbilityName; mark: MarkName; amount: number };
  protectHostFromOtherEvents?: boolean;
  restoreCapturedLocationText?: boolean;
  requireForeignRaceLocation?: boolean;
  requireHostAmbassadorRace?: string;
  hostAttackResistPerInnerCircleTrait?: string;
  tensionCap?: { from: string; toward: string; max: number };
  blockFleetRepair?: { sponsorBelowLocations: number; discardAtLoyalLocations: number };
  global?: boolean;
  shadowRequirementUnrestSurcharge?: boolean;
  paidDrawCost?: "hand-groups-of-four" | "unrest-minus-one";
  sponsorCostPerPlayer?: boolean;
  globalPowerPenaltyUnrestMinusOne?: boolean;
  requiresConflictWinToCheckVictory?: boolean;
  onSponsored?: EffectOp[];
  blocksStandardVictoryAtUnrest?: number;
  hostCannotAttackOwnRaceInConflict?: boolean;
  hostCannotBeAttackedExceptPsiParticipation?: boolean;
  researchStationDiscount?: boolean;
  /** Host-controller action; no rotation or cost. */
  hostHighestAbilityBonus?: number;
  requireSponsorTrait?: string;
  sponsorMarksRequired?: { mark: MarkName; amount: number };
  factionBuildLimit?: number;
  hostMayReturnToOwnerHand?: boolean;
  /** The printed mark is bestowed by active enhancement text, not printed on the recipient. */
  hostGrantsPrintedMarks?: boolean;
  hostAttackOutgoingBonus?: number;
  opponentFleetDamageBeforeAttack?: number;
  requireHostRace?: string;
  requireSponsorRace?: string;
  hostFirstStrikeWhenLedByHigherLeadership?: boolean;
  /**
   * Faction-enhancement sponsorship discounts from a successful conflict.
   * Amounts are derived at payment and end when the enhancement is blanked or leaves play.
   */
  sponsorshipDiscount?: {
    /** One per Inner Circle character this sponsorship will rotate, including chosen assistants. */
    perRotatedInnerCircle?: number;
    /** Sponsor a character of another real race: subtract that race's unrest. */
    otherRaceUnrest?: boolean;
    /** Sponsor a card with the Media bold trait. */
    mediaTraitAmount?: number;
    /** Media characters need the initiating faction's permission to participate. */
    mediaParticipationPermission?: boolean;
    /** Once per turn, purge one Vorlon mark as part of one character sponsorship or promotion payment. */
    vorlonMarkPurge?: boolean;
  };
  /** Live faction/global sponsorship and promotion cost modifier. */
  factionCost?: {
    scope: "target" | "global";
    cardType: "character" | "fleet" | "group" | "fleet-or-leader";
    amount?: number;
    minUnrest?: number;
    atWar?: boolean;
    ownRace?: boolean;
    neutralOnly?: boolean;
    perUnrest?: boolean;
    perFactionMarks?: MarkName[];
    promotion?: boolean;
  };
  hostControl?: "any";
  allowNeutralizedHost?: boolean;
  uniquePerHost?: boolean;
  /** Diplomatic Channels: completed groups of effective Babylon 5 influence. */
  hostAbilityPerBabylonInfluence?: { ability: AbilityName; base: number; per: number };
  hostAttackOutgoingPerMark?: { mark: MarkName; amount: number };
  protectsFleetLeaders?: boolean;
  activated?: ActivatedBehavior;
  /** Wastelands: attack bonus equal to Conspiracy marks; one copy controlled. */
  wastelands?: boolean;
  /** Squadron enhancement: attaches to a fleet. */
  squadron?: boolean;
  /** Host type required when sponsored (prompts attach). */
  attachTo?: "fleet" | "character" | "location" | "any-in-play";
  personalProtection?: boolean;
  /** Forced Impairment: host effect text is blank while this enhancement remains attached. */
  blankHostWhileAttached?: boolean;
  /**
   * Supplement Security: controlled characters ignore this much attack damage
   * (optionally only during a conflict type).
   */
  controlledCharactersAttackDamageResist?: {
    amount: number;
    requireNoMark?: MarkName;
    duringConflictType?: "diplomacy" | "intrigue" | "military" | "psi";
  };
  /** Permanent ability granted to the attached host while this enhancement remains. */
  hostAllAbilitiesPerMark?:{mark:MarkName;amount:number};
  hostAbility?: { ability: AbilityName; amount: number };
  initiativeAbilitySnapshot?: {ability:AbilityName;from:AbilityName;excludeBehavior:string};
  /** Multiple permanent abilities on the host (Advanced Training). */
  hostAbilities?: Array<{ ability: AbilityName; amount: number }>;
  /** Host boldTraits must include this substring (Advanced Training → Ranger). */
  requireHostTrait?: string;
  /** Host printed Psi must equal this (Latent Telepath → 0). */
  requireHostPrintedPsi?: number;
  /** Continuous applicability, distinct from the attachment-time restriction. */
  hostAbilityRequirePrintedPsi?: number;
  /** Host must not be a starting ambassador (Latent Telepath). */
  forbidAmbassador?: boolean;
  /** Host printed race must not be this (Latent Telepath → Narn). */
  forbidHostRace?: string;
  /** Reduce attack damage the host suffers by this amount. */
  hostAttackDamageReduction?: number;
  hostResistPerFactionCopyInBabylon4?: boolean;
  /** Host takes half attack damage (rounded up) while attached. */
  hostHalfDamageWhenAttacked?: boolean;
  /** Host half-damage only while the controller's faction has no Doom marks. */
  hostHalfDamageRequiresNoFactionDoom?: boolean;
  /** All fleets you control gain this Military-while bonus while the enhancement remains in play. */
  controlledFleetsMilitaryWhile?: MilitaryWhileBonus;
  /** Continuous Babylon 5 influence while this enhancement remains in play (Upgraded Defenses). */
  babylonInfluenceWhileInPlay?: number;
  /** Host must have current Psi strictly greater than this (Telekinesis). */
  requireHostPsiGreaterThan?: number;
  /** May not attach if the host already has another Weapon enhancement (Concealed Weapon). */
  exclusiveWeapon?: boolean;
  /**
   * Protecting Your Race: unrest +lose when a race-loyal location leaves control;
   * unrest +regain (usually −1) when regained by a faction of that race.
   */
  locationCaptureUnrest?: { onLoseControl: number; onRegainControl: number };
  /** Shadow Symbiont: purge marks as an action to take EOT control of the host. */
  openControlByPurgeMark?: EnhancementOpenControlByPurge;
  /** Seat of Power: after attaching to a character, also choose a controlled location. */
  requireLinkedLocation?: boolean;
  /** Seat of Power: the host character cannot lead fleets. */
  hostCannotLeadFleets?: boolean;
  /**
   * Seat of Power: as an action, add the linked location's Military to opposition of a
   * conflict that targets the host (rotates this enhancement).
   */
  opposeConflictTargetingHostWithLinkedMilitary?: boolean;
  /** Seat of Power: discard the host if the linked location is captured or leaves play. */
  discardHostWhenLinkedLocationLeaves?: boolean;
}

/** Contextual Military bonus while a participation/targeting condition holds. */
export interface MilitaryWhileBonus {
  amount: number;
  /** Participation role required; omit when the bonus is not participation-gated. */
  role?: "support" | "oppose" | "any";
  conflictType?: string;
  /** Conflict must target this fleet's controlling faction. */
  targetsController?: boolean;
  /** Conflict must target a location. */
  targetsLocation?: boolean;
  /**
   * When true, bonus applies if the controller is the conflict target even if this fleet
   * is not a participant (Black Omega Auxiliary).
   */
  controllerTargetedWithoutParticipation?: boolean;
}

/** Fleet continuous effects. */
export interface FleetBehavior {
  continuityPolicy?:ContinuityCardPolicy;
  responsePolicy?:ResponseCardPolicy;
  ongoingPolicy?:OngoingCardPolicy;
  aftermathEntry?:{trait:string;minimumInfluence:number};
  resolutionSupport?:{traits:string[];amount:number;optional?:boolean;discardAtEnd?:boolean;tensionTowardController?:number};
  chaosPerNeutralizedPrintedMilitary?:number;
  damageRemovalBlocked?:boolean;
  militaryPerControlledCharacterTrait?:string;
  promotionRotationDiscount?:{traits:string[];amount:number};
  opposeMilitaryMark?: MarkName;
  sponsorDuringShadowWar?: boolean;
  sponsorLocation?: { race?: string; names?: string[] };
  cannotBeLed?: boolean;
  leaderRace?: string;
  enhancementRace?: string;
  readyFleetAura?: { race: string; amount: number };
  supportMilitaryMark?: MarkName;
  rotationOnlyAttackRepairOrMarkedSupport?: boolean;
  markedSupportPriority?: boolean;
  sameSideFleetAura?: {race:string;conflictType:string;amount:number;protectSource:boolean};
  sponsorMinRaceFactions?: {race:string;count:number};
  outsideAttackRaceReciprocal?: string;
  sponsorCostMultiplier?: number;
  readyFleetAttackRetaliation?: number;
  neutralizedFleetRecovery?: {rotateTrait:string;requireWar:boolean;targetName?:string};
  discardAtDrawWhenDamaged?:boolean;
  sponsorRequireIsaMember?: boolean;
  sponsorOtherBabylonFleets?: number;
  militaryPerIsaMember?: number;
  discardUnlessIsaMember?: boolean;
  discardBelowBabylonInfluence?: number;
  overrideIsaMilitaryDeclarations?: boolean;
  sponsorAfterShadowWarAndNamedEntry?: string;
  sponsorMarksRequired?: {mark:MarkName;amount:number};
  outsideAttackAtTension?: number;
  leaderMustBeTeep?: boolean;
  psiCorpsCard?: boolean;
  attackResistPerLeaderMark?: MarkName;
  sponsorModeChoice?: boolean;
  cannotBeAttacked?: boolean;
  doesNotContest?: boolean;
  coParticipantFleetResistance?: { race: string; conflictType: string; amount: number };
  freeSmallDrakhRepair?: { printedMaximum: number; amount: number };
  discountPerInnerCircleSpecies?: number;
  cannotSupport?: boolean;
  sponsorDiscountPerControlledTrait?: { trait: string; amount: number };
  firstStrike?: boolean;
  attackBonusPerOtherFleetNeutralizedThisTurn?: number;
  participationRequiresPriorFleetSameRole?: boolean;
  readyDamageIfDamaged?: number;
  extraDamageWhenAttackedPerLeaderMarks?: MarkName[];
  activated?: ActivatedBehavior;
  sponsorMinSameRaceFactions?: number;
  sponsorRequireIsaOrVorlonMarks?: number;
  participationUsingMilitary?: string[];
  militaryIfNamedInPlay?: { name: string; amount: number };
  /** Live bonus once while at least one active leader possesses this mark. */
  militaryWhileLedByMark?: { mark: MarkName; amount: number };
  /** A nonmember controller transfers this fleet to an ISA member, or discards it. */
  requireIsaControllerOrTransferDiscard?: boolean;
  /** Reject direct enhancements while text is active; global/faction effects still apply. */
  cannotBeEnhanced?: boolean;
  militaryForBabylonOutcome?: number;
  anyPlayerSupportLowerTension?: boolean;
  ignoreAttackDamagePoints?: number;
  elderFleetAssault?: boolean;
  cannotSupportDuringShadowWar?: boolean;
  cannotSupportOrAttackInfluenceLoss?: boolean;
  mustOpposeMilitaryLocation?: boolean;
  isaAmbassadorRepair?: number;
  elderConflictOpposition?: number;
  /** Flat attack resistance when the opposing card is a fleet of a listed race. */
  attackResistanceAgainstFleetRaces?: { races: string[]; amount: number };
  /** Carrier Group: unlimited squadron copies; optional transfer on co-participating neutralize. */
  carrierGroup?: boolean;
  /** Fleet may not declare ordinary conflict-participant attacks. */
  cannotAttack?: boolean;
  /** Halve attack damage against this fleet (permanent; before flat resist). */
  halfDamageWhenAttacked?: boolean;
  /** Remove this many normal damage during each Ready round while not neutralized. */
  readyHeal?: number;
  /** Military bonus while a conflict participation/targeting condition holds. */
  militaryWhile?: MilitaryWhileBonus;
  /**
   * Home-defense: may only participate in conflicts targeting the controller
   * (R1 glossary You/Your / C49), unless `homeDefenseUnlessAtWar` and the controller is at war.
   */
  homeDefenseOnly?: boolean;
  /** When true with homeDefenseOnly, restriction lifts while the controller is at war with anyone. */
  homeDefenseUnlessAtWar?: boolean;
  /** Flat attack damage resist per enhancement currently attached to this fleet (Force Omega). */
  attackDamageResistPerEnhancement?: number;
  /** Flat attack damage ignored when this fleet is attacked (Markab Fleet). */
  attackDamageResist?: number;
  /**
   * Any race may sponsor this fleet; off-race (and always, when printed race differs) pays double
   * printed cost (Markab Fleet).
   */
  sponsorAnyRaceAtDoubleCost?: boolean;
  /** Any faction may sponsor this fleet at printed cost (Ipsha Battleglobe). */
  sponsorAnyFaction?: boolean;
  /**
   * Any seat may pay `cost` as an action to take control (first such payment each turn).
   * Ipsha Battleglobe.
   */
  openControlBid?: { cost: number };
  /** Retired by bug 16: no binding sets it. Kept because the frozen 0.65 player's source still reads it. */
  gainInfluenceWhenRotated?: number;
  /** Influence the rotating player applies each time this fleet rotates (Ipsha Battleglobe). */
  rotateInfluenceCost?: number;
  /** Sponsor only if controller has race tension ≥ this toward some other race (Reserve Fleet). */
  sponsorRequireTensionTowardOtherRace?: number;
  /**
   * While this fleet is ready, other fleets you control of `race` may not participate,
   * except fleets whose definition name is in `exceptNames` (Warleader's Fleet).
   */
  whileReadyBlocksOtherRacialFleets?: { race: string; exceptNames: string[] };
  /**
   * United Fleet alternate sponsorship, plus one printed result.
   * Sponsorship itself is shared; the value is the ongoing clause.
   */
  unitedFleet?: "block-elder-participation" | "ambassador-diplomacy-lead" | "elder-mark-attack-damage";
}

/** A Crusade... setup enhancement (D04). */
export interface CrusadeBehavior {
  /** Boldface trait required for pile eligibility (Crusade / Legacy / Explorer / Corporate). */
  pileTrait: string;
}

export interface ConflictBehavior {
  conflictControl?: "alien" | "anarchy" | "weakness" | "psychedelic" | "heart" | "treaty";
  requiresShadowWar?: boolean;
  lateConflictKind?: "legitimacy" | "mercy" | "raid" | "sleeper" | "machine" | "tyranny";
  dualConflictType?: string;
  timeJump?:boolean;
  recurringKind?: "cloud"|"killer"|"thirdspace"|"plague";
  continuityPolicy?:ContinuityCardPolicy;
  responsePolicy?:ResponseCardPolicy;
  ongoingPolicy?:OngoingCardPolicy;
  conditionConflict?:"blockade"|"virus"|"out-sky"|"force-back"|"eyes";
  factionService?:"favor"|"starfire"|"blips"|"infiltrate";
  councilPolicy?:"allies"|"expelled"|"league"|"plague";
  conflictPolicy?:"open-aggression"|"opportunism";
  cosmicOutcome?:"attack-babylon"|"fusion"|"database"|"coup"|"arrogant";
  initiationCost?:number;
  multilateralOutcome?:"elections"|"internecine"|"explore"|"serum"|"fight";
  conference?:"bluff"|"grassroots"|"mars";
  searchOutcome?:"friend"|"raid"|"motives"|"unrest"|"press";
  civicOutcome?:"agitation"|"opposition"|"euphrates"|"genocide"|"children";
  settlement?:"carve"|"trust"|"partnership"|"delay"|"destiny";
  printedInfluenceOnly?:boolean;
  participantResolutionCap?:number;
  targetConversion?:"hole"|"revenge"|"suppressors"|"temptations";
  resolutionPolicy?:"sanction";

  targetedResolution?: "dogfight"|"seeing-shadows"|"serendipity"|"trial-fire";
  deathOfKosh?:boolean;
  rankedResolution?: "campaign"|"forced-down"|"feeder"|"bombings"|"wheel";
  resolutionPackage?: "arrest-dissidents"|"complete-support"|"micro-helper"|"make-angry"|"stop-hostilities";
  limitedStrike?:boolean;
  gunboatDiplomacy?:boolean;
  knowledgePowerChoice?:boolean;
  targetConflictIncome?:boolean;
  chooseParticipationAbilities?:boolean;
  participationChaos?:boolean;
  pawnConflict?:boolean;
  empathyCounters?:boolean;
  psiAttackSustain?:boolean;
  rebellionLocation?:boolean;
  racialFleetSkirmish?:boolean;
  inspectionVerdict?:"deep-scan"|"no-surprises"|"plans"|"statement";
  exposedDeadline?:boolean;
  discardUnlessConverted?:boolean;
  verdict?:"blackmail"|"disinformation"|"saber-rattling"|"rally";
  oncePerPlayerGame?:boolean;
  originalRaceCharactersOnly?:boolean;
  targetHighestBaseAbility?:boolean;
  offerTargetTension?:boolean;
  targetChoosesMilitary?:boolean;
  doubleRacialDiplomacyAtResolution?:boolean;
  exchangeOutcomeInfluence?:boolean;
  racialTreaty?:"alliance"|"free-trade"|"neutrality"|"officer-exchange";
  pairTarget?:"any"|"war"|"end-war"|"non-aggression";
  supportBabylonHalf?:boolean;
  /** The Shadows support with their influence (Shadow Assault). */
  supportShadowInfluence?:boolean;
  targetlessMilitary?:boolean;
  participantTensionOffer?:boolean;
  benefitChoice?:"aid"|"night"|"squeeze"|"ghost";
  targetAssetTrait?:string;
  targetAssetWarFaction?:boolean;
  targetAssetNonMajor?:boolean;
  targetAssetTypes?:CardType[];
  targetAssetOtherFaction?:boolean;
  babylonExcaliburMilitarySupport?:boolean;
  firstActionOnly?:boolean;
  resolveLast?:boolean;
  /** Offer the allowed native, alternate and converted abilities before rotating. */
  chooseAlternateParticipation?:boolean;
  participantAnyTraits?: string[];
  singleHighestParticipation?: boolean;
  uniqueLeadingHandDiscard?: boolean;
  chooseSupportedSide?: boolean;
  ignoreParticipantAttackDamageReductions?: boolean;
  opposeOnlyTargetRace?: boolean;
  inspectionReward?: "free-location" | "race-hands" | "margin-hand-discard" | "first-psi-hand-discard" | "matching-inplay-hand-discard" | "supporter-deck-discard";
  highestTraitParticipation?: string[];
  elderTargetReward?: {gain:number;loss:number};
  /** Explicit Drakh-only initiation, independent of the initiator currently being Drakh. */
  requireDrakhFaction?: boolean;
  requireFreeTradeBetweenIsaMembers?: boolean;
  /** Reviewed Empire Builder admission; absent is not certified unrestricted. */
  unrestrictedParticipation?: boolean;
  validateTargetEntries?: boolean;
  automaticSupportMarks?: { actor: MarkName; target: MarkName };
  addTargetCurrentMilitaryToOpposition?: boolean;
  winMarginOps?: { atLeast: number; ops: EffectOp[] };
  conflictType: string;
  resolveFirst: boolean;
  rewardMargin: number | null;
  multiSide: boolean;
  war: boolean;
  automaticOpposition: number;
  /** Dynamic automatic opposition (Giant Fusion Bomb / Beyond the Rim). */
  automaticOppositionFrom?: "shadowInfluence" | "maxShadowVorlon";
  /** Faction mark gate to initiate (Shadow Assault). */
  requireFactionMarks?: { mark: MarkName; amount: number };
  /** Initiator must control a card with this boldface trait (Death of a Planet → Techno-mage). */
  requireControlledCharacters?:{trait:string;minimum:number};
  rotateCharacterToInitiate?:string;
  forbidConvertedNameInPlay?:string;
  supportOnlyTrait?:string;
  supportOnlyCharacters?:boolean;
  requireControlledTrait?: string;
  /** A card with this exact definition name must be in play (Beyond the Rim → Lorien). */
  requireNamedCardInPlay?: string;
  /**
   * Combined influence of ISA members must be ≥ twice Shadow+Vorlon influence
   * (We Say It's Over).
   */
  requireIsaInfluenceTwiceShadowVorlon?: boolean;
  /** Abilities usable as participation sources in addition to the conflict type. */
  allowAlternateParticipation?: AbilityName[];
  /** Abilities usable only to oppose (Mind Games → Intrigue). */
  allowAlternateOpposition?: AbilityName[];
  /** Consume Unique only when the conflict is won (We Say It's Over). */
  uniqueIfWon?: boolean;
  /** On declare, grant these marks to the initiator's ambassador. */
  onInitiateAmbassadorMarks?: { mark: MarkName; amount: number };
  /**
   * Mutiny: on declare, choose a fleet of the initiator's race controlled by another seat
   * whose unrest is in `requireControllerUnrest`.
   */
  targetFleet?: {
    ownController?:boolean;
    ownRaceOtherController: boolean;
    otherController?: boolean;
    requireControllerUnrest?: readonly number[];
  };
  /** Target a location controlled by another seat (optionally other race). */
  targetLocation?: {
    otherController: boolean;
    otherRace?: boolean;
    /** Terrorist Strike: location printed race must match the initiator's race. */
    printedRaceMatchActor?: boolean;
    loyaltyRaceMatchActor?:boolean;
    /** Terrorist Strike: controlling faction's race must match the initiator's race. */
    sameRaceController?: boolean;
    /** Attack Outpost: a homeworld is not a legal location. */
    nonHomeworld?: boolean;
    /** Attack Outpost: tension toward the location's controller. */
    minTension?: number;
  };
  /** Forget Something? / Diplomatic Intrusion: target an agenda. */
  targetAgenda?: { excludeDrakh?:boolean; otherController?: boolean; requireNonMajor?: boolean; requireHidden?:boolean };
  /** Witness Protection: target a character in another seat's discard. */
  targetDiscardCharacter?: { otherOwner: boolean };
  /** Forced Impairment: target any in-play card (not in hand/deck/discard). */
  targetAnyInPlay?: boolean;
  /** Target a supporting character (Shadow Symbiont). */
  targetCharacter?: {
    limited?:boolean;
    positivePsi?:boolean;
    notAmbassador?:boolean;
    innerCircle?:boolean;
    ambassador?:boolean;
    supporting: boolean;
    ownController?: boolean;
    requireNoMark?: MarkName;
    /** Attacking Pawns / Hate Crime: target must be controlled by another seat. */
    otherController?: boolean;
  };
  /** Target another faction (Divert Blame / Loss of Support). */
  targetFaction?: {


    excludeDrakh?:boolean;
    requireContingency?:boolean;
    priorWonWarRace?:boolean;
    raceWide?:boolean;
    otherFaction: boolean;
    requireMajorAgenda?: boolean;
    sameRace?: boolean;
    otherRace?: boolean;
    /** Loss of Support: target unrest must be at least this high. */
    minTension?: number;
    /** Punitive Sanctions measures tension toward that faction, including a same-race faction. */
    tensionBasis?: "faction";
    minUnrest?: number;
    /** Attack the Underlings / Resist Control: target faction must possess these marks. */
    requireFactionMarks?: { mark: MarkName; amount: number };
  };
  /** Attack the Underlings / Resist Control: cannot initiate while actor has these marks. */
  forbidOwnFactionMarks?: { mark: MarkName };
  /**
   * Wargames: after multi-side scoring, the unique leading side gains this much influence
   * (initiator onWin is skipped).
   */
  rewardUniqueLeadingSideInfluence?: number;
  /** Prey on the Weak: all maxima gain, then all minima lose, including zero-support sides. */
  rewardSupportExtremes?:{gain:number;loss:number};
  requireUniqueLowestInfluenceAndPower?:number;
  participationRequireInitiatorRace?:boolean;
  attacksOnlyByWarFleets?:boolean;
  gainVorlonInfluencePerWinMargin?:number;
  /**
   * Seeds of Anarchy: after multi-side scoring, every seat except the unique leader
   * loses this much influence (initiator onWin is skipped).
   */
  rewardNonLeadingSidesLoseInfluence?: number;
  /** Auto-opposition = multiplier × mark total among the target character's controller. */
  automaticOppositionFromTargetFactionMarks?: { mark: MarkName; multiplier: number };
  /** Ill Fated Reverses: auto-support = multiplier × mark total among the target faction. */
  automaticSupportFromTargetFactionMarks?: { mark: MarkName; multiplier: number };
  /**
   * At resolution scoring, add the target location's printed Military to opposition
   * (Death of a Planet).
   */
  addTargetPrintedMilitaryToOpposition?: boolean;
  /**
   * Characters/fleets without this boldface trait take damage when they participate
   * (Death of a Planet → non-Techno-mages).
   */
  damageParticipantsWithoutTrait?: { trait: string; amount: number };
  /**
   * Cannot initiate while any in-play card's name includes one of these substrings
   * (Honored Position → Sinclair).
   */
  forbidNameIncludesInPlay?: string[];
  /** Cannot initiate while a card with this exact name has ever entered play. */
  forbidEverEnteredNames?: string[];
  /** A card with this boldface trait substring must be in play (Den'sha → Ranger One). */
  requireBoldTraitInPlay?: string;
  /**
   * On declare, reveal a hand character with this boldface trait that could enter if the
   * in-play trait holder were removed (Den'sha).
   */
  requireRevealHandBoldTrait?: string;
  /** Only characters whose boldTraits include this substring may participate (Den'sha → Ranger). */
  participationRequireBoldTrait?: string;
  /** With an Iron Fist: only fleets whose printed race matches the initiator's race may participate. */
  participationRequireActorRaceFleets?: boolean;
  /** With an Iron Fist: set the initiator's unrest to this value on declare. */
  onInitiateSetUnrest?: number;
  /**
   * Attack Outpost: when the location is chosen, raise both tensions by 1.
   * If either was already 5, enter war before the increase.
   */
  onInitiateMutualTensionWar?: boolean;
  /** With an Iron Fist: on win, reduce unrest by floor(margin / per). */
  reduceUnrestPerWinMargin?: number;
  /**
   * Psi Interrogation: if the initiator did not support with a character whose Psi &gt; 0,
   * the conflict fails regardless of totals.
   */
  failUnlessInitiatorSupportedWithPsi?: boolean;
  /** Applied to initiator when the conflict is won (rewardThresholdMet). */
  onWin?: EffectOp[];
  /** Applied to initiator when the conflict is lost. */
  onLose?: EffectOp[];
  /** Impasse: on any win, skip the Action round on the following turn. */
  skipActionRoundIfWon?: boolean;
  /** Disruption: on any win, forbid sustain until the end of the following turn. */
  forbidSustainIfWon?: boolean;
  /** Mind Games: optional return-to-hand when win margin meets this threshold. */
  offerReturnConflictToHandIfMargin?: number;
  /** Maintain Control: forbid event plays next turn after a win of at least this margin. */
  forbidEventsIfWonBy?: number;
  /** Maintain Control: forbid character sponsorship next turn after a win of at least this margin. */
  forbidCharacterSponsorIfWonBy?: number;
  /**
   * Parliament of Dreams: on win, characters/fleets cannot attack for
   * floor(margin / perMargin) turns.
   */
  cannotAttackTurnsPerMargin?: number;
  /** Shine in the Night: on any win, only the initiator may declare conflicts next turn. */
  forbidOthersInitiateIfWon?: boolean;
  /** Shine in the Night: extra +1 influence when win margin meets this threshold. */
  bonusGainInfluenceIfWonBy?: number;
  /** Attacking Pawns / Hate Crime: discard conflict character target when margin meets this. */
  discardConflictTargetIfWonBy?: number;
  /** Hate Crime: Babylon 5 loses 1 influence per this many points of win margin. */
  loseBabylonInfluencePerWinMargin?: number;
  /** On All Fronts: Shadow influence gains 1 per this many points of win margin. */
  gainShadowInfluencePerWinMargin?: number;
  /** Establish Base: Babylon 5 loses this much when any fleet attack occurred, win or loss. */
  babylonLossIfFleetAttack?: number;
  /** Technological Espionage: the initiator chooses one race in play. */
  targetAnyRace?: boolean;
  /** One converted copy for each stored race, not one copy for the faction. */
  onePerDesignatedRace?: boolean;
}

export interface EnhancementOpenControlByPurge {
  mark: MarkName;
  amount: number;
  until: "endOfTurn";
}

export type CasualtyAftermathKind = "harvest"|"martyr"|"emotions"|"hatred"|"renowned";
export interface AftermathBehavior {
  abandoned?:boolean;
  unstuckInTime?:boolean;
  conflictControl?: "alien" | "psychedelic";
  hiddenAgent?: boolean;
  collarGun?: boolean;
  combatSearchPolicy?:CombatSearchPolicy;
  continuityPolicy?:ContinuityCardPolicy;
  responsePolicy?:ResponseCardPolicy;
  blankHostWhileAttached?:boolean;
  ongoingPolicy?:OngoingCardPolicy;
  teepSponsorMultiplier?:number;
  conditionAftermath?:"quest"|"consumed"|"universal"|"trap";
  recoveryService?:"cult"|"relationship"|"reparations"|"refusal"|"reprisal";
  blocksIsaMembership?:boolean;
  removeHostWhenNeutralized?:boolean;
  ledAstray?:boolean;
  culturalConnections?:boolean;
  friendlessForgotten?:boolean;
  valensWar?:boolean;
  roseKiller?:boolean;
  vulnerableAmbassador?:boolean;
  redTape?:boolean;
  sanctuary?:boolean;
  requireConflictTargetsActor?:boolean;
  unauthorizedScan?:boolean;
  promotionBuyout?: boolean;
  unityTokens?: boolean;
  resolutionChange?: "better-place" | "alone" | "pundits";
  optionalFreeDrawCount?: number;
  wonMarginAtLeast?: number;
  ongoingHostMarks?:Partial<Record<MarkName,number>>;
  conflictIncomeVeto?:boolean;
  hostAgendaMajorOnlyReplacement?:boolean;
  globalSoulHunterSponsorBan?:boolean;
  negationPrintingName?:string;
  recoveryConstraint?:"incantation"|"futility"|"fame";
  casualtySettlement?:CasualtyAftermathKind;
  lineOfDuty?:boolean;
  warSurrender?:boolean;
  benefitSettlement?:"opportunity"|"rise";
  combatConsequence?:"interference"|"apology"|"guilt";
  anyCharacterTarget?:boolean;
  oncePerTurnGlobal?:boolean;
  requireBothElderMarkPlays?:boolean;
  requireEventDuringConflict?:string;
  requireConflictNamedInfluenceGain?:string;
  requireTargetFactionPlayedMark?:MarkName;
  hostCannotAct?:boolean;
  hostGrantsPrintedMarks?:boolean;
  discardWithoutHostMark?:MarkName;
  hostBoost?:HostBoostSpec;
  nextCouncilRaceAbstention?:boolean;
  outcomesByType?:Array<{type:string;won:boolean|null}>;
  requireTargetConflictInfluenceLoss?:boolean;
  hostFactionDiscardsFreeDraws?:boolean;
  requireTargetFactionMark?:{mark:MarkName;amount:number};
  nextTurnCharacterPenaltyOnLoss?:number;
  hostActionStartPayment?:{cost:number;otherwiseZero:AbilityName};
  simpleAmbassadorTarget?:boolean;
  settlement?:"front-page"|"rivalry"|"techno-virus"|"rumors"|"damned"|"incantation";
  recovery?:"enhancements"|"conflict-casualties"|"loyal-character"|"replacement-character";
  cancelCouncilVoteOnBallot?:boolean;
  readyHealing?:{normal:number;severe:number};
  targetBaseAbility?:{ability:AbilityName;minimum:number};
  targetFactionWithoutMark?:MarkName;
  /** Role-bound attachment follows a change of faction ambassador without re-entry. */
  blocksOtherPlayersAftermaths?:boolean;
  expulsionImmunity?:boolean;
  generatedDiscardConflict?:{type:string;automaticOpposition:number;controllerOfHostOnly?:boolean;hostMilitary?:boolean};
  ambassadorOnlyAttachment?:boolean;
  hostAbilityPenaltyPerMargin?:number;
  hostSponsorAbsentRaceDiscount?:number;
  shadowMarkConflictOpposition?:boolean;
  conflictConversionOnly?:boolean;
  resolutionEndDamage?:number;
  attackMark?: "opposing-player" | "neutralizing-attacker" | "fleet-attacker-player";
  failedMarginAtLeast?: number;
  suppressHostAgendaPower?: boolean;
  transferOnAgendaReplacement?: boolean;
  activated?: ActivatedBehavior;
  activatedChoices?: ActivatedBehavior[];
  factionAftermath?: boolean;
  participantTypes?: CardType[];
  requireTargetTraitsAny?: string[];
  requireConflictTraitsAny?: string[];
  requireOpposingCharacterNeutralized?: boolean;
  learnedParticipation?: boolean;
  requireSupportOrOppose?: boolean;
  walkabout?: boolean;
  unrestUpkeep?: boolean;
  discardOnHostAttack?: boolean;
  discardOnWinMargin?: number;
  hostParticipation?: { conflictType: string; ability: AbilityName };
  discardWhenHostFactionLosesConflictType?: string;
  /** Historical leader/fleet commitments, not the character's own support. */
  requireLedParticipantFleet?: boolean;
  losingLedFleetThresholdReduction?: number;
  requireTargetAmbassador?: boolean;
  requireTargetDestiny?: number;
  requireOpposable?: boolean;
  requireMatchingSupportedTraits?: string[];
  chooseAbilityPerSupportingFaction?: boolean;
  hostNeutralizationReduction?: number;
  hostAbilityBonus?: { ability: AbilityName; amount: number };
  /** Supplied Diplomacy strength; never changes the host's ability. */
  hostDiplomacySupport?: number;
  immediatePerTarget?: boolean;
  requireAssistedParticipatingAmbassador?: boolean;
  assistantAmount?: number;
  uniquePerHost?: boolean;
  anyPlayerMayPlay?: boolean;
  requireTargetInitiatorFaction?: boolean;
  validateTargetEntries?: boolean;
  allowParticipantLeaders?: boolean;
  requireTargetSupportingRow?: boolean;
  forbidTargetNeutralized?: boolean;
  targetAllControlledCharacters?: boolean;
  requireActorRace?: string;
  hostAbilityBonuses?: Partial<Record<AbilityName,number>>;
  ongoingPromotion?: boolean;
  requireTitleWords?: string[];
  requireOwnMultipleNeutralizedInConflict?: boolean;
  requireShadowWarAndNoElderMarks?: boolean;
  requireTargetSupportedElderConflict?: boolean;
  requireBabylon4Conflict?: boolean;
  hostReadyDoublePrintedCostAndDiscard?: boolean;
  needsWon: boolean | null;
  needsParticipant: boolean;
  needsSupported: boolean;
  conflictTypes: string[];
  immediate: boolean;
  useSelectedFilter: boolean;
  /** Who receives aftermath ops (D02 faction default → own-ambassador when unspecified). */
  target?:
    | "initiator-agenda"
    | "initiator-faction"
    | "none"
    | "own-ambassador"
    | "participant"
    | "character"
    | "damaged-fleet"
    | "all-participant-fleets"
    | "participant-fleet"
    /** Pick another faction (Refugees); options are `seat:<id>`. */
    | "other-faction"
    /** Own character who supported the conflict and has `requireTargetMark`. */
    | "own-supporting-with-mark"
    /** Any seat's participant character (Personal Involvement / Wounded). */
    | "any-participant"
    /** Any active seat including the actor (`seat:<id>`). */
    | "any-faction"
    /** Repairing the Past: in-play aftermath attached to a card the actor controls. */
    | "aftermath-on-controlled"
    /** Reverse Advances: in-play aftermath attached to a card another seat controls. */
    | "aftermath-on-other"
    /** Personal Enemies: any seat's current ambassador. */
    | "any-ambassador"
    /** What Are You?: any Inner Circle character in play. */
    | "any-inner-circle";
  /** Require a boldface trait substring on the chosen target (e.g. Ambassador's Assistant). */
  requireBoldTrait?: string;
  /** any-participant / character target must be neutralized. */
  requireTargetNeutralized?: boolean;
  /** any-participant target must be in the Inner Circle zone. */
  requireTargetInnerCircle?: boolean;
  /** What Are You?: printed race must differ from the controlling faction's race. */
  requireTargetOtherRaceThanFaction?: boolean;
  /** They're Just Mundanes: actor must have the psi-corps designation. */
  requireActorPsiCorps?: boolean;
  /** They're Just Mundanes: target printed race must match. */
  requireTargetPrintedRace?: string;
  /** Mundane = printed Psi 0 (R1 teep/mundane split). */
  requireTargetMundane?: boolean;
  /**
   * Head on a Pike: sum of listed mark totals on the target must be at least `amount`.
   */
  requireTargetMarksAmong?: { marks: MarkName[]; amount: number };
  /** any-participant target must not be an ambassador. */
  requireNotAmbassador?: boolean;
  /** any-participant commitment role must be support (Casualties). */
  requireTargetSupporting?: boolean;
  /** any-participant must have printed Psi &gt; 0 (teep). */
  requireTargetPrintedPsi?: boolean;
  /** any-participant must have used this ability in the conflict. */
  requireAbilityUsed?: AbilityName;
  /** any-participant must currently have normal or severe damage. */
  requireTargetDamagedThisTurn?:boolean;
  hostNormalDamageFloor?:number;
  requireTargetDamaged?: boolean;
  /** any-participant must be controlled by the aftermath actor. */
  requireTargetOwnController?: boolean;
  /** Actor faction must have at least this many marks (Jason's Gift Destiny cost gate). */
  requireActorFactionMarks?: { mark: MarkName; amount: number };
  /** Resolving conflict must be a Babylon 4 Conflict (Rapid Aging). */
  requireConflictIsBabylon4?: boolean;
  /** Attached host cannot declare attacks while this aftermath remains. */
  hostCannotAttack?: boolean;
  /** Attached host cannot be promoted to the Inner Circle while this aftermath remains. */
  hostCannotPromote?: boolean;
  /** Stim Addiction: host takes this much normal damage each time it rotates. */
  hostDamageWhenRotated?: number;
  /** Pariah: host cannot participate in conflicts initiated by its controller. */
  hostCannotParticipateInControllerInitiated?: boolean;
  /** Under Pressure: discard this aftermath when the host's faction wins a conflict of this type. */
  discardWhenHostFactionWinsConflictType?: string;
  /**
   * Acclaim: while attached, conflicts that target the host gain this much automatic opposition.
   */
  hostAutomaticOppositionWhenTargeted?: number;
  /** Personal Enemies: controller must pay this much influence each time the host rotates. */
  hostRotateInfluenceCost?: number;
  /**
   * Nowhere But Down: host printed/continuous ability increases are blocked (healing still works).
   */
  hostCannotIncreaseAbilitiesExceptHealing?: boolean;
  /**
   * Slow Recovery: host cannot heal on the turn after this aftermath is played;
   * discard this aftermath at the end of that turn.
   */
  hostCannotHealNextTurn?: boolean;
  disruptHostFactionAgenda?:boolean;
  /** Lamentations: host cannot participate in any conflict while attached. */
  hostCannotParticipate?: boolean;
  /** Lamentations: discard this aftermath when the next aftermath round opens. */
  discardAtStartOfNextAftermathRound?: boolean;
  /** Guilt: fleets led by the host may not declare attacks. */
  hostLedFleetsCannotAttack?: boolean;
  /**
   * Disgrace: fleets led by the host may not support or attack in conflicts
   * initiated by the host's controller.
   */
  hostLedFleetsBlockedInControllerInitiated?: boolean;
  /** Hunted: pay this much influence to ready the host, or it stays rotated. */
  hostReadyInfluenceCost?: number;
  /** Catastrophic Damage: host may repair at most this many damage points per turn. */
  hostRepairMaxPerTurn?: number;
  /** Catastrophic Damage: discard this aftermath when the host has no remaining damage. */
  discardWhenHostFullyRepaired?: boolean;
  /** Protests: host's highest ability value(s) read as 0 while attached. */
  hostZeroHighestAbility?: boolean;
  /** Protests: discard when the host faction's unrest drops below this. */
  discardWhenHostFactionUnrestBelow?: number;
  /** Play only if the target's controller has unrest in [min, max]. */
  requireTargetFactionUnrest?: { min: number; max: number };
  /** Failed Goals: targeted faction must control a non-major agenda. */
  requireTargetNonMajorAgenda?: boolean;
  /**
   * News of Defeat: targeted faction must have a fleet participant that is neutralized
   * or no longer in play.
   */
  requireTargetLostFleetInConflict?: boolean;
  /**
   * Chain of Command: characters in the host's faction may lead a fleet only if no ready
   * character in that faction has strictly higher Leadership.
   */
  hostFactionLeadRequiresHighestReadyLeadership?: boolean;
  /** Bread and Circuses: target must be a home-faction ambassador (printed race = controller race). */
  requireTargetHomeFactionAmbassador?: boolean;
  /**
   * Bread and Circuses: host's controller gains this much temporary influence per
   * controlled location loyal to their race, each ready round.
   */
  hostExtraApplyPerLoyalLocation?: number;
  /** At a Standstill: host's faction must rotate an IC character when declaring a conflict. */
  hostFactionMustRotateIcToInitiate?: boolean;
  /** Well Publicized: initiator must have gained influence from this conflict. */
  requireInitiatorGainedInfluenceFromConflict?: boolean;
  /**
   * No Escape: participant-fleet target received normal damage this turn >= half base Military (R2:p80:e6).
   */
  requireTargetDamageAtLeastHalfMilitary?: boolean;
  /**
   * Guilt: target must have led a fleet that made an attack commitment in the conflict.
   */
  requireTargetLedAttackingFleet?: boolean;
  /** Own-supporting-with-mark / any-participant target must have at least one of this mark. */
  requireTargetMark?: MarkName;
  /** Conflict must be a war conflict (`conflict.war`). */
  requireWar?: boolean;
  /** Some commitment in the conflict must be a character with this mark (Shadow Retribution). */
  requireConflictParticipantHasMark?: MarkName;
  /** Play only with a non-neutralized participant fleet under the aftermath player (Captured Fleet). */
  requireOwnNonNeutralizedParticipantFleet?: boolean;
  /** Participant-fleet target must match the aftermath player's race. */
  requireTargetRaceMatchActor?: boolean;
  /** Participant-fleet target must have this exact current Military. */
  requireTargetMilitaryExact?: number;
  /** Participant-fleet target must be controlled by another seat. */
  requireTargetOtherController?: boolean;
  /** War Hero: conflict must have captured a location this resolution. */
  requireLocationCapturedThisConflict?: boolean;
  /** Wrong Place and Time: a location was captured or neutralized during this conflict. */
  requireLocationCapturedOrNeutralizedThisConflict?: boolean;
  /**
   * Wrong Place: character target must be controlled by a seat that lost a location this conflict
   * (capturedFromSeat) or that controlled a location neutralized this conflict.
   */
  requireTargetInLocationVictimFaction?: boolean;
  /** Stolen Spoils / To the Victor: actor's support to the conflict exceeds the initiator's. */
  requireMoreSupportThanInitiator?: boolean;
  /** Faction must possess at least this many marks among controlled cards. */
  requireFactionMarks?: { mark: MarkName; amount: number };
  /** Permanent aftermath: remain in play attached to the target (R1 Aftermath). */
  remainsInPlay?: boolean;
  /** Continuous ability-while bonus granted to the attached host while this aftermath remains. */
  hostAbilityWhile?: AbilityWhileBonus;
  /** Flat attack damage resist granted to the host while this aftermath remains (Tip-Top Shape). */
  hostAttackDamageResist?: number;
  /** Reduce the controller's cost to promote the host by this amount while attached. */
  hostPromoteDiscount?: number;
  /**
   * On play: grant +amount continuous ability equal to the ability the participant used
   * in the resolving conflict (whileSourceInPlay).
   */
  boostAbilityUsedInConflict?: number;
  /** Secondary Experience: participant's used ability must not be their highest. */
  requireAbilityUsedNotHighest?: boolean;
  /** What Were You Thinking?: a non-initiator seat gained influence tagged to this conflict. */
  requireNonInitiatorGainedInfluenceFromConflict?: boolean;
  /** Twisting the Knife: conflict target seat lost influence tagged to this conflict. */
  requireConflictTargetLostInfluence?: boolean;
  /** Freedom of Choice: initiator played a Shadow/Vorlon-mark-requiring card this turn. */
  requireInitiatorPlayedSvMarkCardThisTurn?: boolean;
  ops: EffectOp[];
}

/** Contingency reveal timing (R1 Contingency Cards; C28 one copy per occurrence). */
export type ContingencyTrigger = "conflictInitiated" | "resolutionBegins"
  | "hostSupports"
  | "hostDiscarded"
  | "cardPlay"
  | "actionReveal" | "hostConflictResolving" | "buildInfluence"
  | "conquerLocation" | "hostConquestThreat"
  | "duringCouncilVote" | "councilVotePassed"
  | "hostConflictResolved"
  | "hostAboutToBeAttacked"
  | "hostAboutToAttack"
  | "hostOpposesUsingPsi"
  | "characterSponsored"
  | /** After the host is the target of an ordinary conflict attack. */
    "hostAttacked"
  | /** After the host is attacked and is neutralized by that attack. */
    "hostAttackedAndNeutralized"
  | /** After the host, as attacker, neutralizes its attack target. */
    "hostAttacksForeignCharacter"
  | "hostNeutralizesAttackTarget"
  | /** After losing influence while it is not your action (Hidden Treasury). */
    "loseInfluenceNotYourAction"
  | /** When a Doom-marked faction retrieves a card from discard (Lost Opportunities). */
    "discardRetrieve";

export type ContingencyAttachTo =
  | "character"
  | "fleet"
  | "location"
  | "conflict"
  | "enhancement"
  | "agenda"
  | "any";

export interface ContingencyBehavior {
  combatSearchPolicy?:CombatSearchPolicy;
  continuityPolicy?:ContinuityCardPolicy;
  responsePolicy?:ResponseCardPolicy;
  recoveryService?:"homunculus";
  preventHostDiscard?:boolean;
  cardPlayNegation?:"masters"|"rumors"|"protected";
  ambassadorHostOnly?:boolean;
  damageResponse?:"direct-link"|"first-one"|"purple-files"|"screened"|"ranger-one";
  requireShadowWarPlacement?:boolean;
  requireEffectiveTeep?:boolean;
  requireHostExactTrait?:string;
  requireHostAbility?:{ability:AbilityName;minimum:number};
  openingTypeExempt?:boolean;
  resolutionReaction?:"dire-consequences"|"last-ditch"|"join-conflict"|"treachery";
  actionReveal?:"return-self"|"location-fleet-damage";
  resolutionEffect?:"forbid-lost"|"use-psi";
  allowForeignConflictHost?:boolean;
  allowForeignHost?:boolean;

  forbiddenHostBehavior?:string;
  conquestReward?:{influence:number;draw:number};
  convertToHostMilitary?:number;
  requireHostRace?:string;
  voteResponse?:"cancel-payoff"|"centauri-festival";
  firstActionOnly?:boolean;
  resolutionOutcome?:"margin-influence"|"participant-enhancement"|"peace-babylon"|"consensus-influence";
  requireUnrestrictedConflict?:boolean;
  requireOpposableConflict?:boolean;
  requireHostOwnLoyalty?: boolean;
  requireAttackAbilityNotPsi?: boolean;
  requireAttackerRaceTensionAtMost?: number;
  requireHostWithoutWeapon?: boolean;
  /** Host must be loyal to a race. Neutral is not a race. */
  requireHostLoyalRace?: boolean;
  /**
   * How Dare You discards from the attacker's hand before damage.
   * Judgement discards a same-race supporting attacker after the exchange.
   * Double-cross halves the attacker's incoming damage, then adds one chosen mark.
   */
  attackFollowup?: "destiny-discard" | "discard-supporting-attacker" | "half-damage-mark";
  trigger: ContingencyTrigger;
  requiresConflictCard: boolean;
  /** Legal host type when placing face-down (R1: subtype / race restrictions). */
  attachTo?: ContingencyAttachTo;
  /** Host must have printed Psi &gt; 0 (teep). */
  requireHostTeep?: boolean;
  /** Host must be the controller's ambassador. */
  requireHostAmbassador?: boolean;
  /** Host boldface trait substring. */
  requireHostTrait?: string;
  /** Revenge is Sweet: attacker must still be un-neutralized. */
  requireAttackerNotNeutralized?: boolean;
  /** Lost Opportunities: retrieving faction must have a Doom mark. */
  requireRetrieverHasDoomMark?: boolean;
  ops: EffectOp[];
}

export interface AgendaBehavior {
  comeJoinUs?:boolean;
  leadersWorldBurn?:boolean;
  agendaRoundPolicy?:"chosen"|"forging"|"mobilization"|"seeds"|"seizing";
  cannotBeDiscarded?:boolean;
  continuityPolicy?:ContinuityCardPolicy;
  responsePolicy?:ResponseCardPolicy;
  ongoingPolicy?:OngoingCardPolicy;
  conditionAgenda?:"eyes"|"supremacy";
  factionService?:"eye"|"blips"|"infiltrate";
  cannotBeBlanked?:boolean;
  factionRecruitDiscount?:{amount:number;types:Array<"character"|"group">;trait?:string;teep?:boolean};
  protectedGroupTrait?:string;
  characterTraitNonzeroBonus?:{trait:string;amount:number};
  rangerPrintedLeadership?:number;
  discardPsiCorps?:boolean;
  teepResistancePerInnerCircleTeep?:boolean;
  immuneSuppressMedia?:boolean;
  powerPerReadyInnerCircleTrait?:{trait:string;per:number};
  forceMajeure?:boolean;
  fomentDiscord?:boolean;
  safetyInNumbers?:{ambassadorTrait:string};
  secretMasters?:boolean;
  allCharactersAndFleetsStrife?:number;
  psiCorpsCard?:boolean;
  psiWinCounter?:string;
  promotionIgnoreAllInnerCircleTrait?:string;
  oppositionLossPermanentPower?:boolean;
  sponsorCorpsIncomeBelow?:number;
  replaceWithoutRotation?:boolean;
  limitedFleetCopies?:number;
  warWinMarginInfluence?:{minimum:number;amount:number};
  speciesInnerCircleAllowance?:boolean;
  neutralNonAlignedSponsorDiscount?:number;
  leagueTiePower?:number;
  ambassadorOppositionDiplomacy?:number;
  neutralUniqueHighestAbility?:number;
  powerPerIncomingOneRace?:boolean;
  powerPerAlliance?:boolean;
  totalWar?:boolean;
  powerMatchLeaderWithin?:number;
  foreignCharacterSupport?:number;
  homeworldRewardWhenMoreSupport?:boolean;

  shadowRequiredPlayDiscount?:boolean;
  powerFromSameRaceInfluenceGap?:boolean;
  sameRaceForeignConflictOpposition?:number;
  warConflictRaceAtFive?:string;
  sponsorMinimumInfluence?:number;
  powerFromFactionMarks?:MarkName[];
  ignoreInfluenceOnlyPower?:boolean;
  victoryUniqueHighestPower?:boolean;

  activatedChoices?:ActivatedBehavior[];
  ambassadorMarks?:Partial<Record<MarkName,number>>;
  powerPerFactionMark?:{mark:MarkName;per:number};
  powerPerForeignLostAftermath?:number;

  homeAmbassadorSponsorOnly?:boolean;
  vacantCouncilVote?:boolean;
  sponsorOwnRaceFactionCount?:number;
  homeCouncil?:{
    member:{ability:AbilityName;amount:number;traits?:string[];race?:string;innerCircleOnly?:boolean};
    ambassador:{traits?:string[];names?:string[];ability?:AbilityName;amount?:number;marks?:Partial<Record<MarkName,number>>;resistance?:number};
  };
  controlledLocationMilitary?:number;
  directRatingPerOwnRaceLocation?:number;

  declarationConflict?:{type:string;cost:number;behaviorId:string;targeted?:boolean;actionOnly?:boolean};
  fleetMilitaryWhenAttackingRace?:{race:string;amount:number};
  powerFromHighestOwnTension?: boolean;
  controlledFleetMilitary?: number;
  powerFromTensionToward?:string;
  onCaptureRaceGain?:{race:string;amount:number};
  onCaptureHomeworldGain?:number;
  victoryAllFactionHomeworlds?:boolean;
  activated?: ActivatedBehavior;
  sponsorMinimumPower?: number;
  transferInfluenceToBabylonPerTurn?: number;
  declareAgainstFirstOnes?: boolean;
  fleetOutgoingAgainstRaces?: {races:string[];amount:number};
  babylonPowerAfterPrewarTwenty?: boolean;
  victoryAllFactionMarkAndHighestInfluence?: MarkName;
  forbidSponsorFactionMark?: MarkName;
  forbidSponsorFactionMarks?: MarkName[];
  sponsorMarksRequired?: { mark: MarkName; amount: number };
  /** Shadow/Vorlon/Babylon influence counted as power. Fractions round up; a negative result stays negative. */
  elderPower?: "shadow-minus-vorlon" | "vorlon-minus-shadow" | "babylon-minus-average" | "lower-minus-half-higher";
  forbidGainingMarks?: MarkName[];
  /** Ambassador marks bestowed by this agenda cannot be spent by a purge. */
  unpurgeableAmbassadorMarks?: boolean;
  /** Leaving play while Ulkesh blocks Vorlon purges leaves one Vorlon mark on the ambassador. */
  retainVorlonMarkIfUlkesh?: boolean;
  innerCircleAbilityBonus?: {ability:AbilityName;amount:number};
  powerPerCharacterWithMark?: MarkName;
  initiatedWinAmbassadorMark?: MarkName;
  characterDiscountPerAmbassadorMark?: MarkName;
  powerPerInnerCircleRace?: boolean;
  powerPerReadyFleetUnmodifiedAbove?: number;
  fleetMilitaryWhenControllerTargeted?: { conflictType: string; amount: number };
  sponsorWithoutRotation?: boolean;
  characterEntryWithoutRotation?: boolean;
  cycleHandCard?: boolean;
  fleetDiscountWhenNone?: number;
  characterDiscountAtMost?: { count: number; amount: number };
  sponsorCharacterAbilityThreshold?: { ability: number; amount: number };
  powerPerReadyCharacterAbilityThreshold?: number;
  /** Sum current ability across ready controlled characters, then count whole groups. */
  powerPerReadyCharacterAbilityTotal?: {ability:AbilityName;per:number};
  controlledCharactersAbilityBonus?: { ability: AbilityName; amount: number };
  powerPerBabylonInfluence?: number;
  hidden: boolean;
  major: boolean;
  blocksStandardVictory: boolean;
  requireMark?: MarkName;
  onReveal?: EffectOp[];
  /** Continuous ability bonus on the controller's ambassador while this agenda remains. */
  ambassadorAbilityBonus?: { ability: AbilityName; amount: number };
  /** Imperialism: gain this much influence when you capture a location. */
  onCaptureGainInfluence?: number;
  /** Imperialism: lose this much influence when a location you control is captured. */
  onLoseCaptureLoseInfluence?: number;
  /** Imperialism: do not suppress inherent text on locations you capture. */
  treatCapturedLocationsAsOwn?: boolean;
}

/** Location continuous effects. */
export interface LocationBehavior {
  leadersWorldRoam?:boolean;
  continuityPolicy?:ContinuityCardPolicy;
  finiteInfluenceExtension?:number;
  multipleHomeworld?:boolean;
  loyaltyToControllerOnEntry?:boolean;
  readyHeal?:number;
  optionalSponsorDiscountPerNamedCard?: string;
  usableTextWhileCaptured?: boolean;
  removeWhenNeutralized?: boolean;
  halveEnhancementSponsorCost?: boolean;
  controlledFleetMilitaryOnDefense?: { printedRace: string; amount: number };
  characterSponsorDiscount?: { amount: number; unlessRaceAmbassadorInPlay?: boolean; usableWhileCaptured?: boolean };
  promotionDiscount?: number;
  activated?: ActivatedBehavior;
  /** Limited racial homeworld: one per printed race, regardless of controller. */
  racialHomeworld?: boolean;
  /** Optional rotation immediately after a conflict grants controller influence. */
  rotateForConflictInfluenceBonus?: number;
  /**
   * May oppose conflicts targeting the controller's faction or any card they control (C49),
   * instead of only conflicts that name this location.
   */
  opposeControllerFactionOrCards?: boolean;
  /** Pak'ma'ra Spacelanes: discard this location when it is captured. */
  discardIfCaptured?: boolean;
  /** While controller has Free Trade, add this to effective influence rating. */
  controllerInfluenceWhileFreeTrade?: number;
  /** Sponsor only when the acting faction has these marks. */
  sponsorMarksRequired?: { mark: MarkName; amount: number };
  /** Sponsor only when this many marks are already in play, on any faction. */
  sponsorMinMarksInPlay?: { mark: MarkName; amount: number };
  /** Enters outside every faction. The sponsor remains the discard owner. */
  uncontrolled?: boolean;
  /** Military automatically opposes a conflict that targets this location, and that commitment can be attacked. */
  autoOpposeWhenTargeted?: boolean;
  /** No effect can target this location unless that effect specifically permits it. */
  effectUntargetable?: boolean;
  /** Each in-play fleet of this race has one extra Strife Mark while this location is in play. */
  fleetStrifeWhileInPlay?: string;
  /** Added to the influence both sides need to begin the Shadow War. */
  shadowWarThresholdAdjustment?: number;
  /** While rotated, a card that provides or requires this mark gives that side one influence. */
  elderPlayInfluence?: "shadow" | "vorlon";
  /** One influence for this side at the start of each Ready round. */
  readyElderInfluence?: "shadow" | "vorlon";
  /** The sponsor's ambassador gains this mark when the location enters. */
  onEntryAmbassadorMark?: MarkName;
  /** Each in-play location of this name is discarded, and its identity can be banned. */
  replaceNamedLocation?: { name: string; discardControllerHand: boolean; banReentry: boolean };
  /** Any player may purge one mark to return one named card from that player's discard to hand. */
  purgeMarkReturnNamed?: { mark: MarkName; name: string };
}

export interface Behavior {
  finalPaymentKind?:"chip"|"corporation";
  finalEventCopyKind?:"coincidence"|"premonition";
  copyEntryKind?: "changeling" | "drone" | "reverse" | "shadow" | "agenda" | "mutual";
  discardResponse?:{kind:"civil-servants"|"lurkers"|"salvage"|"venlesh"|"shambah"};
  playedMarkRequirements?:MarkName[];
  maxControlledCopies?: number;
  symbolicMarks?: boolean;
  isaAftermathPolicy?: "free-trade" | "universal-policeman";
  discardRecoveryActions?: DiscardRecoveryAction[];
  constructionDiscount?: { amount: number; fleetsOnly?: boolean };
  id: string;
  event?: EventBehavior;
  conflict?: ConflictBehavior;
  aftermath?: AftermathBehavior;
  contingency?: ContingencyBehavior;
  agenda?: AgendaBehavior;
  character?: CharacterBehavior;
  group?: GroupBehavior;
  enhancement?: EnhancementBehavior;
  location?: LocationBehavior;
  fleet?: FleetBehavior;
  crusade?: CrusadeBehavior;
}

/** Activated ability from character, enhancement, or group behavior. */
export function activatedOf(behavior: Behavior | undefined): ActivatedBehavior | undefined {
  return behavior?.agenda?.activated ?? behavior?.character?.activated ?? behavior?.enhancement?.activated ?? behavior?.group?.activated ?? behavior?.fleet?.activated ?? behavior?.location?.activated ?? behavior?.aftermath?.activated;
}

/** Activated options on characters, groups and aftermaths. */
export function characterActivatedChoices(behavior: Behavior | undefined): ActivatedBehavior[] {
  if (behavior?.agenda?.activatedChoices?.length) return [...behavior.agenda.activatedChoices];
  if (behavior?.aftermath?.activatedChoices?.length) return [...behavior.aftermath.activatedChoices];
  if (behavior?.enhancement?.activatedChoices?.length) return [...behavior.enhancement.activatedChoices];
  if (behavior?.group?.activatedChoices?.length) return [...behavior.group.activatedChoices];
  if (!behavior?.character) return [];
  if (behavior.character.activatedChoices?.length) return [...behavior.character.activatedChoices];
  if (behavior.character.activated) return [behavior.character.activated];
  return [];
}

export const BEHAVIORS: readonly Behavior[] = cardRulePack.behaviors;

/** Self-contained references survive save/replay without a mutable runtime registry. */
export function copiedTextBehaviorRef(donor:string,original:string|undefined,donorName:string,recipientName:string,text:string):string {
  const upstream=donor.startsWith("copied-text:")?JSON.parse(donor.slice("copied-text:".length)) as {donor:string;costName?:string}:undefined;
  const costName=upstream?.costName??donorName;
  const escaped=costName.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const namedRotation=costName!==recipientName && new RegExp(`\\bRotate\\s+${escaped}\\b[^.!?]*\\bto\\b`,"i").test(text);
  return "copied-text:"+JSON.stringify({donor:upstream?.donor??donor,original,namedRotation,costName});
}
export function getBehavior(id: string | undefined): Behavior | undefined {
  if (!id) return undefined;
  if(id.startsWith("copied-text:")) {
    const spec=JSON.parse(id.slice("copied-text:".length)) as {donor:string;original?:string;namedRotation:boolean};
    const donor=getBehavior(spec.donor),original=getBehavior(spec.original);
    if(!donor?.character)return donor;
    const character={...donor.character,inherentTraits:original?.character?.inherentTraits,personalityGroup:original?.character?.personalityGroup,personalityNames:original?.character?.personalityNames,drakhAmbassador:original?.character?.drakhAmbassador};
    if(spec.namedRotation) {
      if(character.activated?.rotate)delete character.activated;
      character.activatedChoices=character.activatedChoices?.filter(action=>!action.rotate);
      delete character.additionalConflictSource;
    }
    return {...donor,character};
  }
  const priced = id.match(/^(event\.[\w-]+)@cost=(\d+)$/);
  if (priced && genericEventBehavior(priced[1]!)) {
    const base = byId.get(priced[1]!);
    const cost = Number(priced[2]);
    if (base?.event && Number.isSafeInteger(cost)) return { ...base, event: { ...base.event, influenceCost: cost } };
    return undefined;
  }
  return byId.get(id);
}

/** Pure shared templates need the printing's price, independently of effect amounts. */
export function genericEventBehavior(id: string): boolean {
  return /^event\.(?:(?:draw|damage|gain|lose|transfer)-\d+|mark-(?:conspiracy|destiny|doom|strife|shadow|vorlon)|temp-(?:dip|int|lead|psi)-[12](?:-per-(?:destiny|conspiracy|doom))?|perm-(?:dip|int|lead)-[12]|(?:shadow|vorlon)-inf-1|power-(?:plus|minus)-1|unrest-plus-1|boost-(?:diplomacy|psi)|half-damage-(?:attack-fleet|diplomacy|intrigue)|cannot-be-attacked-fleet)$/.test(id);
}

/** Undefined printed costs cannot silently become zero through a generic template. */
export function bindPrintedEventCost(id: string, cost: number | null): string | undefined {
  if (!genericEventBehavior(id)) return id;
  if (cost === null || !Number.isSafeInteger(cost) || cost < 0) return undefined;
  return byId.get(id)?.event?.influenceCost === cost ? id : `${id}@cost=${cost}`;
}

export function roundUpFraction(numerator: number, denominator: number): number {
  return Math.ceil(numerator / denominator);
}

export function completedGroups(total: number, size: number): number {
  return Math.floor(total / size);
}
