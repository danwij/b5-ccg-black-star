import type { AbilityName, MarkName, CardType } from "@b5/rules-api";

/** Reviewed interaction metadata only; this does not enable Permanent Wound. R2:p134:e10. */
export const ORIGINAL_HOST_DAMAGE_PRINTINGS:ReadonlySet<string>=new Set(["owner:1081"]);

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
  /** Gain this much influence when this fleet rotates (Ipsha Battleglobe). */
  gainInfluenceWhenRotated?: number;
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
  /** Dynamic automatic opposition (Shadow Assault / Beyond the Rim). */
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

function behavior(entry: Behavior): Behavior {
  return entry;
}

const BASE_BEHAVIORS: readonly Behavior[] = [
  behavior({id:"character.draal-the-caretaker",character:{
    foreignAction:"draal",activated:{rotate:true,target:"conflict",validateTargets:true,requireConflictIsBabylon4:true,chosenConflictStrength:{amount:5},ops:[]},canReplaceNamed:["Draal"],mustReplaceNamed:["Draal"],
    transferReplacementAttachments:true
  }}),
  behavior({id:"event.puppeteer",event:{
    foreignAction:"puppeteer",influenceCost:0,target:"character",requireNotAmbassador:true,
    requireFactionMarks:{mark:"shadow",amount:7},marksRequired:7,
    targetPrintedCostPayment:{multiplier:1},recordEffects:true,
    ops:[{op:"foreignCharacterAction",kind:"puppeteer"}]
  }}),
  behavior({id:"enhancement.racial-ties",enhancement:{
    foreignAction:"racial",attachTo:"character",hostControl:"any",allowNeutralizedHost:true
  }}),
  behavior({id:"enhancement.sworn-to-shadows",enhancement:{
    foreignAction:"sworn",attachTo:"character",hostControl:"any",allowNeutralizedHost:true,
    forbidAmbassador:true,requireHostMark:"shadow",hostGrantsPrintedMarks:true,
    hostAbility:{ability:"intrigue",amount:2}
  }}),
  behavior({id:"enhancement.the-messiah-effect",enhancement:{
    foreignAction:"messiah",irrevocable:true,attachTo:"character",hostControl:"any",
    allowNeutralizedHost:true,requireHostAmbassador:true
  }}),
  behavior({id:"enhancement.changeling-net",copyEntryKind:"changeling",enhancement:{attachTo:"character",forbidAmbassador:true,uniquePerHost:true}}),
  behavior({id:"fleet.drone-fleet",copyEntryKind:"drone",fleet:{}}),
  behavior({id:"event.monitored-deal",event:{monitoredDeal:true,influenceCost:0,target:"none",rotateControlledMinPsi:5,recordEffects:true,ops:[{op:"monitoredDealContext"}]}}),
  behavior({id:"group.psi-arbitrators",group:{psiArbitrators:true,activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"retrieveTopNamedDiscard",name:"Monitored Deal"}]}}}),
  behavior({id:"event.coincidence",finalEventCopyKind:"coincidence",event:{influenceCost:0,target:"none",recordEffects:true,ops:[]}}),
  behavior({id:"enhancement.premonition",finalEventCopyKind:"premonition",enhancement:{targetFaction:true,targetSelfFaction:true}}),
  behavior({id:"enhancement.credit-chip",finalPaymentKind:"chip",enhancement:{attachTo:"character"}}),
  behavior({id:"group.interstellar-corporation",finalPaymentKind:"corporation",group:{}}),
  behavior({id:"conflict.reverse-engineering",copyEntryKind:"reverse",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:10,validateTargetEntries:true,targetAnyInPlay:true,targetAssetTypes:["enhancement"],onWin:[]}}),
  behavior({id:"conflict.we-think-alike",copyEntryKind:"agenda",conflict:{conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,allowAlternateOpposition:["diplomacy"],validateTargetEntries:false,targetAgenda:{},onWin:[]}}),
  behavior({id:"enhancement.shadow-of-a-shadow",copyEntryKind:"shadow",enhancement:{targetFaction:true,targetSelfFaction:true}}),
  behavior({id:"enhancement.mutual-defense",copyEntryKind:"mutual",enhancement:{global:true,requireIsaSponsor:true,cannotBeBlanked:true}}),
  behavior({id:"fixture.control.cannot-promote",character:{cannotPromote:true}}),
  behavior({id:"event.conflicting-loyalties",event:{loyaltyContest:true,influenceCost:10,target:"none",recordEffects:true,ops:[{op:"loyaltyContest"}]}}),
  behavior({"id":"conflict.alien-takeover","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"discardUnlessConverted":true,"conflictControl":"alien","conflictType":"leadership","allowAlternateParticipation":["intrigue"],"allowAlternateOpposition":["intrigue"],"chooseAlternateParticipation":true,"targetFaction":{"otherFaction":true}},"aftermath":{"conflictControl":"alien","conflictConversionOnly":true,"needsWon":null,"needsParticipant":false,"needsSupported":false,"conflictTypes":[],"immediate":false,"useSelectedFilter":false,"ops":[]}}),
  behavior({"id":"conflict.anarchy","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"discardUnlessConverted":true,"conflictControl":"anarchy","conflictType":"diplomacy","targetFaction":{"otherFaction":true}}}),
  behavior({"id":"conflict.learn-their-weakness","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"discardUnlessConverted":true,"conflictControl":"weakness","conflictType":"untyped","allowAlternateParticipation":["military","psi"],"allowAlternateOpposition":["military","psi"],"chooseAlternateParticipation":true},"enhancement":{"conflictControl":"weakness"}}),
  behavior({"id":"conflict.psychedelic-program","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"discardUnlessConverted":true,"conflictControl":"psychedelic","conflictType":"psi","requireFactionMarks":{"mark":"conspiracy","amount":3},"validateTargetEntries":true,"targetCharacter":{"supporting":false,"notAmbassador":true,"otherController":true}},"aftermath":{"conflictControl":"psychedelic","conflictConversionOnly":true,"needsWon":null,"needsParticipant":false,"needsSupported":false,"conflictTypes":[],"immediate":false,"useSelectedFilter":false,"ops":[]}}),
  behavior({"id":"conflict.strike-at-the-heart","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"discardUnlessConverted":true,"conflictControl":"heart","conflictType":"diplomacy","allowAlternateParticipation":["intrigue"],"allowAlternateOpposition":["intrigue"],"chooseAlternateParticipation":true,"requiresShadowWar":true}}),
  behavior({"id":"conflict.defense-treaty","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"discardUnlessConverted":true,"conflictControl":"treaty","conflictType":"diplomacy","targetFaction":{"otherFaction":true,"otherRace":true}},"enhancement":{"conflictControl":"treaty"}}),
  behavior({"id":"conflict.acknowledge-legitimacy","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"lateConflictKind":"legitimacy","conflictType":"diplomacy","validateTargetEntries":true,"targetCharacter":{"supporting":false}}}),
  behavior({"id":"conflict.errand-of-mercy","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"lateConflictKind":"mercy","conflictType":"untyped","chooseAlternateParticipation":true,"allowAlternateParticipation":["diplomacy","intrigue","leadership","military","psi"]}}),
  behavior({"id":"conflict.raid-shipping","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"lateConflictKind":"raid","conflictType":"military","dualConflictType":"intrigue"}}),
  behavior({"id":"conflict.sleeper-personality","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"lateConflictKind":"sleeper","conflictType":"intrigue","dualConflictType":"psi","validateTargetEntries":true,"targetCharacter":{"supporting":false,"innerCircle":true,"notAmbassador":true}}}),
  behavior({"id":"conflict.the-great-machine","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":true,"war":false,"automaticOpposition":0,"onWin":[],"lateConflictKind":"machine","conflictType":"diplomacy","dualConflictType":"military","chooseSupportedSide":true}}),
  behavior({"id":"conflict.tyranny-enthroned","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"lateConflictKind":"tyranny","conflictType":"untyped","chooseAlternateParticipation":true,"allowAlternateParticipation":["diplomacy","intrigue","military"]}}),
  behavior({"id":"conflict.shadow-cloud","conflict":{"requiresShadowWar":true,"recurringKind":"cloud","conflictType":"military","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"initiationCost":0,"requireFactionMarks":{"mark":"shadow","amount":1},"targetLocation":{"otherController":false},"validateTargetEntries":true}}),
  behavior({"id":"conflict.vorlon-planet-killer","conflict":{"requiresShadowWar":true,"recurringKind":"killer","conflictType":"military","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"initiationCost":0,"requireFactionMarks":{"mark":"vorlon","amount":1},"targetLocation":{"otherController":false},"validateTargetEntries":true}}),
  behavior({"id":"conflict.thirdspace","conflict":{"recurringKind":"thirdspace","chooseAlternateParticipation":true,"allowAlternateParticipation":["intrigue","military"],"allowAlternateOpposition":["intrigue","military"],"conflictType":"untyped","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"initiationCost":10}}),
  behavior({"id":"conflict.nanotech-plague","conflict":{"recurringKind":"plague","conflictType":"military","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"initiationCost":11,"requireFactionMarks":{"mark":"shadow","amount":5},"targetFaction":{"otherFaction":true},"validateTargetEntries":true}}),
  behavior({id:"enhancement.apocalypse-box",enhancement:{apocalypseBox:true,attachTo:"character",permanentHostMarksOnEntry:{doom:1}}}),
  behavior({id:"aftermath.collar-gun",aftermath:{collarGun:true,remainsInPlay:true,needsWon:null,needsParticipant:true,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"character",requireNotAmbassador:true,requireTargetNeutralized:true,ops:[]}}),
  behavior({id:"conflict.time-jump",conflict:{conflictType:"intrigue",timeJump:true,resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"timeJumpWin"}]}}),
  behavior({id:"event.coordinated-fire",event:{target:"none",selection:"coordinated-fire",influenceCost:0,ops:[]}}),
  behavior({id:"conflict.elections",conflict:{multilateralOutcome:"elections",participationRequireInitiatorRace:true,conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:true,war:false,automaticOpposition:0,chooseSupportedSide:true}}),
  behavior({id:"conflict.internecine-struggle",conflict:{targetlessMilitary:true,multilateralOutcome:"internecine",participationRequireInitiatorRace:true,conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:true,war:false,automaticOpposition:0,chooseSupportedSide:true}}),
  behavior({id:"conflict.explore-vorlon-space",conflict:{uniqueIfWon:true,targetlessMilitary:true,multilateralOutcome:"explore",conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:true,war:false,automaticOpposition:0,chooseSupportedSide:true}}),
  behavior({id:"conflict.immortality-serum",conflict:{multilateralOutcome:"serum",allowAlternateParticipation:["military"],chooseAlternateParticipation:true,conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:true,war:false,automaticOpposition:0,chooseSupportedSide:true}}),
  behavior({id:"conflict.let-them-fight",conflict:{multilateralOutcome:"fight",allowAlternateParticipation:["military"],chooseAlternateParticipation:true,conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:true,war:false,automaticOpposition:0,chooseSupportedSide:true}}),
  behavior({id:"conflict.attack-babylon-five",conflict:{cosmicOutcome:"attack-babylon",targetlessMilitary:true,conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"cosmicConflict",kind:"attack-babylon"}]}}),
  behavior({id:"conflict.giant-fusion-bomb",conflict:{cosmicOutcome:"fusion",targetlessMilitary:true,discardUnlessConverted:true,automaticOppositionFrom:"shadowInfluence",conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"cosmicConflict",kind:"fusion-win"},{op:"convertConflict",cardType:"aftermath",target:"faction",subtypes:["Won"]}],onLose:[{op:"cosmicConflict",kind:"fusion-loss"}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[]}}),
  behavior({id:"conflict.medical-database",conflict:{cosmicOutcome:"database",forbidConvertedNameInPlay:"Medical Database",discardUnlessConverted:true,conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"cosmicConflict",kind:"database"},{op:"convertConflict",cardType:"enhancement",target:"global",subtypes:["Global"]}]},enhancement:{global:true,cosmicPolicy:"database"}}),
  behavior({id:"conflict.coup-de-grace",conflict:{cosmicOutcome:"coup",initiationCost:10,conflictType:"untyped",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,chooseAlternateParticipation:true,allowAlternateParticipation:["diplomacy","intrigue","psi","leadership","military"],targetFaction:{otherFaction:true},onWin:[{op:"cosmicConflict",kind:"coup"}]}}),
  behavior({id:"conflict.secret-and-arrogant",conflict:{cosmicOutcome:"arrogant",conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"cosmicConflict",kind:"arrogant"}]}}),
  behavior({id:"conflict.open-aggression",conflict:{conflictPolicy:"open-aggression",targetlessMilitary:true,conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"gainInfluence",amount:1},{op:"loseInfluenceExceptActor",amount:1},{op:"returnConflictToHand"}]}}),
  behavior({id:"conflict.opportunism",conflict:{conflictPolicy:"opportunism",firstActionOnly:true,resolveLast:true,printedInfluenceOnly:true,conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,chooseAlternateParticipation:true,allowAlternateParticipation:["diplomacy"],onWin:[{op:"opportunismTransfers"}]}}),
  behavior({id:"enhancement.mass-drivers",enhancement:{attachTo:"fleet",hostControl:"any",fleetPolicy:"mass-drivers"}}),
  behavior({id:"enhancement.shadow-tech-upgrade",playedMarkRequirements:["shadow"],enhancement:{attachTo:"fleet",fleetPolicy:"shadow-tech"}}),
  behavior({id:"character.hyach-patriarch",character:{characterPolicy:"hyach"}}),
  behavior({"id":"contingency.confrontation","contingency":{"responsePolicy":"confrontation","trigger":"hostAboutToBeAttacked","attachTo":"conflict","requiresConflictCard":true,"ops":[]}}),
  behavior({"id":"contingency.tactical-error","contingency":{"responsePolicy":"tactical-error","trigger":"hostSupports","attachTo":"conflict","requiresConflictCard":true,"ops":[]}}),
  behavior({"id":"contingency.protected","contingency":{"responsePolicy":"protected","cardPlayNegation":"protected","trigger":"hostAboutToBeAttacked","attachTo":"any","requiresConflictCard":false,"ops":[]}}),
  behavior({"id":"contingency.hyperspace-getaway","contingency":{"responsePolicy":"getaway","trigger":"hostAboutToBeAttacked","attachTo":"fleet","requiresConflictCard":false,"ops":[]}}),
  behavior({"id":"contingency.intelligence-gathering","contingency":{"responsePolicy":"gathering","trigger":"hostAboutToBeAttacked","attachTo":"character","requireHostAbility":{"ability":"intrigue","minimum":2},"requiresConflictCard":false,"ops":[]}}),
  behavior({"id":"event.new-priorities","event":{"responsePolicy":"priorities","influenceCost":1,"target":"none","irreversibleEffectReason":"Private deck search and shuffle.","ops":[{"op":"responseCard","kind":"priorities"}]}}),
  behavior({"id":"enhancement.recalled","enhancement":{"responsePolicy":"recalled","attachTo":"fleet","hostControl":"any","allowNeutralizedHost":true,"onSponsored":[{"op":"responseCard","kind":"recalled"}]}}),
  behavior({"id":"conflict.prohibited-area","conflict":{"conflictType":"military","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"responsePolicy":"prohibited","targetLocation":{"otherController":false},"validateTargetEntries":true,"discardUnlessConverted":true,"onWin":[{"op":"convertConflict","cardType":"aftermath","target":"conflict-target","subtypes":[]},{"op":"responseCard","kind":"prohibited"}]},"aftermath":{"responsePolicy":"prohibited","needsWon":null,"needsParticipant":false,"needsSupported":false,"conflictTypes":[],"immediate":false,"useSelectedFilter":false,"ops":[],"conflictConversionOnly":true,"generatedDiscardConflict":{"type":"military","automaticOpposition":0,"hostMilitary":true},"blankHostWhileAttached":true}}),
  behavior({"id":"event.round-table","event":{"responsePolicy":"round-table","influenceCost":0,"target":"none","recordEffects":true,"ops":[{"op":"responseCard","kind":"round-table"}]}}),
  behavior({"id":"aftermath.toast-to-victory","aftermath":{"responsePolicy":"toast","needsWon":true,"needsParticipant":true,"needsSupported":false,"conflictTypes":[],"immediate":true,"useSelectedFilter":false,"ops":[{"op":"responseCard","kind":"toast"}],"immediatePerTarget":false}}),
  behavior({"id":"character.lorien","character":{"responsePolicy":"lorien","cannotBeEnhanced":true}}),
  behavior({"id":"enhancement.why-are-you-here","enhancement":{"responsePolicy":"why-here","attachTo":"character","requireHostAmbassador":true,"activated":{"rotate":true,"target":"none","validateTargets":true,"ops":[{"op":"responseCard","kind":"why-here"}]}}}),
  behavior({"id":"aftermath.the-first-one","aftermath":{"responsePolicy":"first-one","needsWon":true,"needsParticipant":false,"needsSupported":false,"conflictTypes":[],"immediate":false,"useSelectedFilter":false,"ops":[],"factionAftermath":true,"remainsInPlay":true}}),
  behavior({"id":"character.kulan","character":{"responsePolicy":"kulan","activated":{"rotate":true,"target":"none","validateTargets":true,"ops":[{"op":"responseCard","kind":"kulan"}]}}}),
  behavior({"id":"fleet.grey-council","fleet":{"responsePolicy":"grey-council"}}),
  behavior({"id":"character.general-ivanova","character":{"responsePolicy":"ivanova","canReplaceNamed":["Captain Ivanova"],"mustReplaceNamed":["Captain Ivanova"],"transferAllReplacementAttachments":true,"transferReplacementMarks":true,"activated":{"rotate":true,"target":"none","validateTargets":true,"ops":[{"op":"responseCard","kind":"ivanova"}]}}}),
  behavior({"id":"agenda.power-supreme","agenda":{"responsePolicy":"power-supreme","hidden":false,"major":true,"blocksStandardVictory":true,"activated":{"rotate":false,"allowRotated":true,"target":"none","validateTargets":true,"ops":[{"op":"responseCard","kind":"power-supreme"}]}}}),
  behavior({"id":"agenda.terror-tactics","agenda":{"responsePolicy":"terror","hidden":false,"major":false,"blocksStandardVictory":false,"activated":{"rotate":true,"target":"conflict","validateTargets":true,"ops":[{"op":"responseCard","kind":"terror"}]}}}),
  behavior({"id":"enhancement.our-last-best-hope","enhancement":{"responsePolicy":"hope","global":true,"onSponsored":[{"op":"responseCard","kind":"hope"}],"activated":{"rotate":false,"allowRotated":true,"anyPlayer":true,"target":"none","validateTargets":true,"ops":[{"op":"responseCard","kind":"hope"}]}}}),
  behavior({"id":"agenda.steal-babylon4","agenda":{"responsePolicy":"steal-b4","hidden":false,"major":false,"blocksStandardVictory":false,"activated":{"rotate":true,"target":"none","validateTargets":true,"ops":[{"op":"responseCard","kind":"steal-b4"}]}}}),
  behavior({id:"fixture.responses.loss",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true},onWin:[{op:"loseInfluence",amount:1,who:"target"}]}}),
  behavior({id:"fixture.responses.any",conflict:{conflictType:"special",chooseAlternateParticipation:true,allowAlternateParticipation:["diplomacy","intrigue","psi","leadership","military"],resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0}}),
  behavior({id:"conflict.psionic-pacification",conflict:{continuityPolicy:"pacification",conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"continuityCard",kind:"pacification"}]}}),
  behavior({id:"conflict.subtle-influences",conflict:{continuityPolicy:"subtle",conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true},chooseAlternateParticipation:true,allowAlternateParticipation:["intrigue"],onWin:[{op:"continuityCard",kind:"subtle"}]}}),
  behavior({id:"aftermath.taking-sides",aftermath:{continuityPolicy:"taking-sides",needsWon:null,needsParticipant:true,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"own-ambassador",ambassadorOnlyAttachment:true,remainsInPlay:true,ops:[{op:"continuityCard",kind:"taking-sides"}]}}),
  behavior({id:"agenda.path-of-conquest",agenda:{continuityPolicy:"path-conquest",hidden:false,major:true,blocksStandardVictory:true,sponsorMinimumInfluence:10}}),
  behavior({id:"agenda.telepath-colony",agenda:{continuityPolicy:"colony",hidden:false,major:false,blocksStandardVictory:false,activated:{rotate:true,target:"location",validateTargets:true,ops:[{op:"continuityCard",kind:"colony"}]}}}),
  behavior({id:"conflict.telepath-colony",conflict:{continuityPolicy:"colony-conflict",conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetLocation:{otherController:true},onWin:[{op:"continuityCard",kind:"colony-conflict"}]}}),
  behavior({"id":"enhancement.isa-president","enhancement":{"continuityPolicy":"isa-president","attachTo":"character","hostControl":"any","requireHostAmbassador":true,"hostBoldTraits":["ISA President"],"hostAbilities":[{"ability":"diplomacy","amount":4},{"ability":"intrigue","amount":2},{"ability":"leadership","amount":2}]}}),
  behavior({"id":"location.syria-planum","location":{"continuityPolicy":"syria","activated":{"rotate":true,"target":"conflict","conflictType":"military","conflictMustTargetController":true,"validateTargets":true,"ops":[{"op":"continuityCard","kind":"syria"}]}}}),
  behavior({"id":"agenda.gather-rebels","agenda":{"continuityPolicy":"gather","hidden":false,"major":false,"blocksStandardVictory":false,"sponsorMarksRequired":{"mark":"shadow","amount":2},"ambassadorMarks":{"shadow":1}}}),
  behavior({"id":"agenda.meddling-with-others","agenda":{"continuityPolicy":"meddle","hidden":false,"major":false,"blocksStandardVictory":false,"ambassadorMarks":{"doom":1},"declarationConflict":{"type":"intrigue","cost":5,"behaviorId":"conflict.meddling-intrigue","targeted":true}}}),
  behavior({"id":"enhancement.shadowwatch","enhancement":{"continuityPolicy":"shadowwatch","global":true,"requireSponsorTrait":"Ranger"}}),
  behavior({"id":"conflict.meddling-intrigue","conflict":{"continuityPolicy":"meddle-win","conflictType":"intrigue","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[{"op":"continuityCard","kind":"meddle-win"}]}}),
  behavior({"id":"conflict.meddling-diplomacy","conflict":{"continuityPolicy":"meddle-win","conflictType":"diplomacy","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[{"op":"continuityCard","kind":"meddle-win"}]}}),
  behavior({"id":"conflict.meddling-military","conflict":{"continuityPolicy":"meddle-win","conflictType":"military","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[{"op":"continuityCard","kind":"meddle-win"}]}}),
  behavior({id:"fixture.omen.gain",event:{influenceCost:1,target:"none",recordEffects:true,ops:[{op:"gainInfluence",amount:3}]}}),
  behavior({id:"fixture.omen.discard",event:{influenceCost:1,target:"character",recordEffects:true,ops:[{op:"discardTarget"}]}}),
  behavior({id:"fixture.omen.elder",event:{influenceCost:2,requireFactionMarks:{mark:"shadow",amount:1},target:"none",recordEffects:true,ops:[{op:"gainInfluence",amount:3}]}}),
  behavior({id:"fixture.omen.boost",aftermath:{remainsInPlay:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"own-ambassador",ops:[{op:"continuousAbility",ability:"intrigue",amount:2,until:"whileSourceInPlay"}]}}),
  behavior({id:"fixture.mobilization.gain-three",event:{influenceCost:0,target:"none",recordEffects:true,ops:[{op:"gainInfluence",amount:3}]}}),
  behavior({id:"fixture.mobilization.character-target",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetCharacter:{supporting:false,otherController:true},validateTargetEntries:true,onWin:[]}}),
  behavior({"id":"fixture.mobilization.race-conflict","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"conflictType":"intrigue","participationRequireInitiatorRace":true}}),
  behavior({"id":"fixture.mobilization.faction-conflict","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"conflictType":"diplomacy","targetFaction":{"otherFaction":true}}}),
  behavior({id:"fixture.mobilization.shadow",event:{influenceCost:0,target:"controlled-character",recordEffects:true,ops:[{op:"addMark",mark:"shadow",amount:1}]}}),
  behavior({"id":"conflict.defuse-the-situation","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"continuityPolicy":"defuse","conflictType":"diplomacy","firstActionOnly":true,"onWin":[],"winMarginOps":{"atLeast":20,"ops":[{"op":"returnConflictToHand"}]}}}),
  behavior({"id":"agenda.maintain-the-peace","agenda":{"continuityPolicy":"maintain","hidden":false,"major":false,"blocksStandardVictory":false,"activated":{"rotate":true,"target":"conflict","conflictType":"military","validateTargets":true,"ops":[{"op":"continuityCard","kind":"maintain-create"}]}}}),
  behavior({"id":"conflict.maintain-peace","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"continuityPolicy":"maintain","conflictType":"military","onWin":[]}}),
  behavior({"id":"conflict.demonstrative-victory","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":true,"war":false,"automaticOpposition":0,"continuityPolicy":"demonstrative","conflictType":"diplomacy","chooseSupportedSide":true,"onWin":[]}}),
  behavior({"id":"conflict.destroy-babylon-five","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"continuityPolicy":"destroy-babylon","conflictType":"military","onWin":[{"op":"continuityCard","kind":"destroy-babylon"}]}}),
  behavior({"id":"contingency.mistaken-identity","contingency":{"continuityPolicy":"mistaken","attachTo":"character","requireHostTeep":true,"trigger":"resolutionBegins","requiresConflictCard":false,"ops":[{"op":"continuityCard","kind":"mistaken"}]}}),
  behavior({"id":"enhancement.martial-law","enhancement":{"continuityPolicy":"martial","targetFaction":true,"targetSelfFaction":true,"onSponsored":[{"op":"continuityCard","kind":"martial"}]}}),
  behavior({"id":"location.oqmrritkz","location":{"continuityPolicy":"oqm"}}),
  behavior({"id":"enhancement.master-manipulation","enhancement":{"continuityPolicy":"master-manipulation","attachTo":"character","requireHostAmbassador":true,"hostMarks":{"conspiracy":1},"activated":{"rotate":false,"allowRotated":true,"target":"character","validateTargets":true,"purgeFactionMarkCost":{"mark":"conspiracy","amount":1},"ops":[{"op":"continuityCard","kind":"master-rotate"}]}}}),
  behavior({"id":"enhancement.shadow-implants","enhancement":{"continuityPolicy":"implants","attachTo":"character","allowNeutralizedHost":true,"uniquePerHost":true,"sponsorMarksRequired":{"mark":"shadow","amount":3},"hostRace":"Shadow","hostGrantsPrintedMarks":true,"hostImplantsPsiWard":true}}),
  behavior({"id":"enhancement.whos-your-pak","enhancement":{"continuityPolicy":"pak","attachTo":"character","hostControl":"any","allowNeutralizedHost":true,"uniquePerHost":true,"hostEntrySpecies":"Pak'ma'ra","hostLoyalties":["Centauri","Human","Minbari","Narn"],"hostGrantsPrintedMarks":true,"hostBoldTraits":["Media"],"activated":{"rotate":false,"allowRotated":true,"target":"faction","discardSelf":true,"validateTargets":true,"ops":[{"op":"continuityCard","kind":"pak"}]}}}),
  behavior({"id":"aftermath.galens-magic-rock","aftermath":{"continuityPolicy":"magic-rock","needsWon":null,"needsParticipant":true,"needsSupported":false,"conflictTypes":[],"immediate":false,"useSelectedFilter":false,"remainsInPlay":true,"target":"any-participant","participantTypes":["character"],"allowParticipantLeaders":true,"requireBoldTrait":"Techno-mage","requireTargetOwnController":true,"validateTargetEntries":true,"ops":[]}}),
  behavior({"id":"contingency.meddling-unknown","contingency":{"continuityPolicy":"meddle-unknown","trigger":"actionReveal","attachTo":"character","requiresConflictCard":false,"ops":[]}}),
  behavior({"id":"contingency.signs-portents","contingency":{"continuityPolicy":"signs","trigger":"cardPlay","attachTo":"character","requiresConflictCard":false,"ops":[]}}),
  behavior({"id":"enhancement.unsung-hero","enhancement":{"continuityPolicy":"unsung","attachTo":"character","hostControl":"any"}}),
  behavior({id:"event.a-final-statement",event:{influenceCost:3,target:"none",rotateControlledTrait:"Techno-Mage",recordEffects:true,ops:[{op:"turnRule",kind:"final-action"}]}}),
  behavior({id:"event.confusion-in-chaos",event:{roundEvent:"confusion",influenceCost:0,target:"none",requireFactionMarks:{mark:"shadow",amount:2},chooseInfluence:"confusion",recordEffects:true,ops:[{op:"roundEvent",kind:"confusion"}]}}),
  behavior({id:"event.sneak-attack",event:{roundEvent:"sneak",influenceCost:0,target:"fleet",targetPrintedCostPayment:{multiplier:1},recordEffects:true,ops:[{op:"rotateTargetIfReady",record:true}]}}),
  behavior({id:"character.londo-mollari-gambler",character:{roundCharacter:"gambler",openingExtraCards:-3,startingInfluence:7}}),
  behavior({id:"character.gkar-forsaken",character:{roundCharacter:"forsaken",mustReplaceNamed:["G'Kar"],canReplaceNamed:["G'Kar"],transferAllReplacementAttachments:true,transferReplacementMarks:true}}),
  behavior({"id":"event.temporary-aid","event":{"continuityPolicy":"temporary-aid","influenceCost":0,"target":"none","forbidActorMarks":["shadow","vorlon"],"recordEffects":true,"ops":[{"op":"turnRule","kind":"temporary-aid"}]}}),
  behavior({"id":"contingency.no-one-returns","contingency":{"continuityPolicy":"no-return","trigger":"hostAboutToBeAttacked","attachTo":"location","requiresConflictCard":false,"ops":[]}}),
  behavior({"id":"contingency.unity","contingency":{"continuityPolicy":"unity","trigger":"actionReveal","attachTo":"character","requiresConflictCard":false,"ops":[]}}),
  behavior({"id":"contingency.under-protection","contingency":{"continuityPolicy":"under-protection","trigger":"hostAboutToBeAttacked","attachTo":"fleet","requiresConflictCard":false,"ops":[{"op":"continuityCard","kind":"under-protection"}]}}),
  behavior({"id":"event.strike-back","event":{"continuityPolicy":"strike-back","conflictControl":"strike-back","influenceCost":2,"target":"conflict","requireFactionMarks":{"mark":"conspiracy","amount":3},"recordEffects":true,"ops":[{"op":"continuityCard","kind":"strike-back"}]}}),
  behavior({"id":"agenda.subvert-nexus","agenda":{"continuityPolicy":"nexus","hidden":false,"major":true,"blocksStandardVictory":false,"activated":{"rotate":true,"target":"character","requireTargetMark":"destiny","validateTargets":true,"ops":[{"op":"continuityCard","kind":"nexus"}]}}}),
  behavior({"id":"conflict.subvert-nexus","conflict":{"conflictType":"intrigue","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"targetCharacter":{"supporting":false},"validateTargetEntries":true}}),
  behavior({"id":"enhancement.mindwalkers","enhancement":{"continuityPolicy":"mindwalkers","global":true}}),
  behavior({id:"character.mr-morden",character:{continuityPolicy:"morden",mustReplaceNamed:["Morden"],canReplaceNamed:["Morden"],replaceEntryOnly:true,transferReplacementAttachments:true,replacementAttachmentTypes:["enhancement","aftermath"],abilityPerOwnMark:{ability:"intrigue",mark:"shadow",amount:1}}}),
  behavior({"id":"character.thomas","character":{"continuityPolicy":"thomas"}}),
  behavior({"id":"conflict.contest-presidency","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"validateTargetEntries":false,"continuityPolicy":"contest-president","conflictType":"diplomacy","targetAnyInPlay":true,"targetAssetTypes":["enhancement"],"onWin":[{"op":"continuityCard","kind":"contest-president"}]}}),
  behavior({"id":"enhancement.master-plan","enhancement":{"continuityPolicy":"master-plan","targetFaction":true,"targetSelfFaction":true}}),
  behavior({"id":"aftermath.misdirection","aftermath":{"continuityPolicy":"misdirection","remainsInPlay":true,"needsWon":true,"needsParticipant":false,"needsSupported":false,"conflictTypes":[],"immediate":false,"useSelectedFilter":false,"target":"character","requireTargetOwnController":true,"ops":[]}}),
  behavior({"id":"conflict.nuclear-bluff","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"validateTargetEntries":true,"continuityPolicy":"nuclear-bluff","conflictType":"intrigue","targetAnyInPlay":true,"targetAssetTypes":["group"],"psiAttackSustain":true,"onWin":[{"op":"continuityCard","kind":"nuclear-bluff"}]}}),
  behavior({"id":"enhancement.surprising-allies","enhancement":{"continuityPolicy":"surprising","attachTo":"character","hostControl":"any"}}),
  behavior({"id":"contingency.overwhelmed","contingency":{"continuityPolicy":"overwhelmed","attachTo":"agenda","trigger":"conflictInitiated","requiresConflictCard":false,"ops":[{"op":"continuityCard","kind":"overwhelmed"}]}}),
  behavior({"id":"conflict.mindwipe","conflict":{"continuityPolicy":"mindwipe","conflictType":"diplomacy","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"chooseAlternateParticipation":true,"allowAlternateParticipation":["psi"],"targetCharacter":{"supporting":false,"notAmbassador":true},"validateTargetEntries":true,"onWin":[{"op":"continuityCard","kind":"mindwipe"}]}}),
  behavior({"id":"enhancement.cyborg-reconstruction","enhancement":{"continuityPolicy":"cyborg","attachTo":"character","forbidAmbassador":true,"untargetableByEvents":true}}),
  behavior({"id":"enhancement.fast-transport","enhancement":{"continuityPolicy":"fast-transport","attachTo":"fleet","activated":{"rotate":true,"target":"none","validateTargets":true,"ops":[{"op":"continuityCard","kind":"fast-transport"}]}}}),
  behavior({"id":"agenda.higher-calling","agenda":{"continuityPolicy":"higher-calling","hidden":false,"major":false,"blocksStandardVictory":false}}),
  behavior({"id":"fleet.shadow-war-fleet","fleet":{"continuityPolicy":"shadow-war-fleet","sponsorDuringShadowWar":true,"sponsorMarksRequired":{"mark":"shadow","amount":6},"sponsorAnyFaction":true,"attackDamageResist":4,"enhancementRace":"Shadow","leaderRace":"Shadow","rotationOnlyAttackRepairOrMarkedSupport":true,"supportMilitaryMark":"shadow"}}),
  behavior({"id":"location.shambah-iii","location":{"continuityPolicy":"shambah"},"discardResponse":{"kind":"shambah"}}),
  behavior({"id":"event.balance","event":{"continuityPolicy":"balance","influenceCost":0,"target":"none","recordEffects":true,"ops":[{"op":"continuityCard","kind":"balance"}]}}),
  behavior({"id":"enhancement.ancient-enemies","enhancement":{"continuityPolicy":"ancient","global":true}}),
  behavior({"id":"character.ranger-lennier","character":{"continuityPolicy":"ranger-lennier","mustReplaceNamed":["Lennier"],"canReplaceNamed":["Lennier"],"transferAllReplacementAttachments":true,"transferReplacementMarks":true,"damageProtection":{"kind":"redirect-to-self","targetNames":["Delenn","Delenn Transformed","Delenn the Legend","Entil'zha Delenn"],"rotateOnRedirect":true}}}),
  behavior({"id":"enhancement.government-aid","enhancement":{"continuityPolicy":"government","targetFaction":true,"targetSelfFaction":true}}),
  behavior({"id":"group.observers","group":{"continuityPolicy":"observers"}}),
  behavior({"id":"aftermath.paralyzing-injury","aftermath":{"continuityPolicy":"injury","needsWon":null,"needsParticipant":true,"needsSupported":false,"conflictTypes":[],"immediate":false,"useSelectedFilter":false,"ops":[],"target":"any-participant","participantTypes":["character"],"requireTargetNeutralized":true,"remainsInPlay":true,"validateTargetEntries":true}}),
  behavior({"id":"character.delenn-the-legend","character":{"continuityPolicy":"legend","mustReplaceNamed":["Delenn","Delenn Transformed","Entil'zha Delenn"],"canReplaceNamed":["Delenn","Delenn Transformed","Entil'zha Delenn"],"replacementTerms":{"cost":0,"targetAbility":{"ability":"diplomacy","above":7}},"transferReplacementAttachments":true,"transferReplacementMarks":true,"activated":{"rotate":true,"target":"none","validateTargets":true,"ops":[{"op":"continuityCard","kind":"legend"}]}}}),
  behavior({"id":"aftermath.death-of-culture","aftermath":{"continuityPolicy":"culture","needsWon":true,"needsParticipant":false,"needsSupported":false,"conflictTypes":[],"immediate":false,"useSelectedFilter":false,"ops":[],"target":"initiator-faction","remainsInPlay":true,"factionAftermath":true}}),
  behavior({"id":"enhancement.factional-inertia","enhancement":{"continuityPolicy":"inertia","global":true}}),
  behavior({"id":"enhancement.heavy-resistance","enhancement":{"continuityPolicy":"heavy","global":true,"onSponsored":[{"op":"continuityCard","kind":"heavy"}]}}),
  behavior({"id":"enhancement.death-incarnate","enhancement":{"continuityPolicy":"incarnate","attachTo":"character","hostControl":"any","protectHostFromOtherEvents":true,"onSponsored":[{"op":"continuityCard","kind":"incarnate-entry"}],"activated":{"rotate":true,"target":"none","validateTargets":true,"ops":[{"op":"continuityCard","kind":"incarnate"}]}}}),
  behavior({"id":"location.quadrant-37","location":{"continuityPolicy":"quadrant","activated":{"rotate":true,"target":"none","validateTargets":true,"ops":[{"op":"continuityCard","kind":"quadrant"}],"influenceCost":10}}}),
  behavior({"id":"aftermath.destroy-them-from-within","aftermath":{"continuityPolicy":"within","needsWon":true,"needsParticipant":true,"needsSupported":false,"conflictTypes":[],"immediate":false,"useSelectedFilter":false,"ops":[],"target":"any-participant","participantTypes":["character"],"requireTargetOwnController":true,"remainsInPlay":true,"activatedChoices":[{"rotate":true,"target":"none","validateTargets":true,"ops":[{"op":"continuityCard","kind":"within"}],"choiceId":"accident","influenceCost":5},{"rotate":false,"target":"none","validateTargets":true,"ops":[{"op":"continuityCard","kind":"within"}],"choiceId":"ability-one","allowRotated":true,"discardSelf":true}]}}),
  behavior({id:"conflict.compensation",conflict:{continuityPolicy:"compensation",conflictType:"untyped",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,allowAlternateParticipation:["diplomacy","intrigue","leadership","psi","military"],chooseAlternateParticipation:true,targetAgenda:{otherController:true},validateTargetEntries:true,onWin:[{op:"continuityCard",kind:"compensation"}]}}),
  behavior({"id":"aftermath.legacy-of-power","aftermath":{"continuityPolicy":"legacy","needsWon":true,"needsParticipant":false,"needsSupported":false,"conflictTypes":[],"immediate":false,"useSelectedFilter":false,"ops":[],"factionAftermath":true,"remainsInPlay":true,"activatedChoices":[{"rotate":true,"target":"none","validateTargets":true,"ops":[{"op":"continuityCard","kind":"legacy"}],"choiceId":"search"},{"rotate":true,"target":"conflict","validateTargets":true,"ops":[{"op":"continuityCard","kind":"legacy"}],"choiceId":"support"}]}}),
  behavior({"id":"event.not-the-one","event":{"continuityPolicy":"not-one","influenceCost":0,"target":"none","recordEffects":true,"ops":[{"op":"continuityCard","kind":"not-one"}]}}),
  behavior({"id":"group.high-level-connections","group":{"continuityPolicy":"connections"}}),
  behavior({id:"contingency.shady-dealings",contingency:{continuityPolicy:"shady",trigger:"hostConflictResolved",attachTo:"conflict",requiresConflictCard:true,ops:[{op:"continuityCard",kind:"shady"}]}}),
  behavior({"id":"aftermath.it-stops-here","aftermath":{"continuityPolicy":"stops","needsWon":true,"needsParticipant":false,"needsSupported":false,"conflictTypes":[],"immediate":false,"useSelectedFilter":false,"ops":[{"op":"continuityCard","kind":"stops"}],"target":"any-ambassador","remainsInPlay":true}}),
  behavior({"id":"aftermath.mass-carnage","aftermath":{"continuityPolicy":"carnage","needsWon":null,"needsParticipant":false,"needsSupported":false,"conflictTypes":[],"immediate":true,"useSelectedFilter":false,"ops":[{"op":"continuityCard","kind":"carnage"}]}}),
  behavior({id:"event.first-one-involvement",event:{combatSearchPolicy:"first-one",influenceCost:0,target:"none",chooseInfluence:"first-one",recordEffects:true,ops:[{op:"combatSearch",kind:"first-one"}]}}),
  behavior({id:"event.a-shot-in-the-dark",event:{combatSearchPolicy:"shot-dark",influenceCost:0,target:"none",tacticalEvent:"shot-dark",recordEffects:true,ops:[{op:"tacticalEvent",kind:"shot-dark"}]}}),
  behavior({id:"character.captain-sheridan-combat",character:{captainContingencySearch:true,assumesSinclairReplacement:true,namedSuccessor:{name:"John Sheridan",cost:10,transferAllAttachments:true,transferMarks:true}}}),
  behavior({id:"aftermath.hidden-agent",aftermath:{hiddenAgent:true,needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"own-ambassador",ambassadorOnlyAttachment:true,validateTargetEntries:true,remainsInPlay:true,ops:[{op:"hiddenAgent"}]}}),
  behavior({id:"agenda.come-join-us",agenda:{comeJoinUs:true,hidden:false,major:false,blocksStandardVictory:false,activated:{rotate:true,target:"any-in-play",joinUsConflict:true,validateTargets:true,ops:[{op:"joinUsConflict"}]}}}),
  behavior({id:"conflict.come-join-us",conflict:{conflictType:"psi",allowAlternateOpposition:["intrigue"],resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,onWin:[{op:"joinUsMark"}]}}),
  behavior({id:"event.a-world-gone-mad",event:{remainingTactics:"world",influenceCost:5,target:"character",recordEffects:true,ops:[{op:"remainingTactics",kind:"world"}]}}),
  behavior({id:"event.you-are-expendable",event:{remainingTactics:"expendable",influenceCost:0,target:"none",irrevocable:true,recordEffects:true,ops:[{op:"remainingTactics",kind:"expendable"}]}}),
  behavior({id:"event.prolonged-talks",event:{finalTemporal:"talks",influenceCost:3,target:"conflict",conflictType:"diplomacy",recordEffects:true,ops:[{op:"finalTemporal",kind:"talks"}]}}),
  behavior({id:"event.the-third-age",event:{finalTemporal:"third-age",influenceCost:0,target:"none",recordEffects:true,ops:[{op:"finalTemporal",kind:"third-age"}]}}),
  behavior({id:"event.interstellar-alliance",event:{remainingTactics:"isa",influenceCost:0,target:"none",irrevocable:true,recordEffects:true,ops:[{op:"remainingTactics",kind:"isa"}]},aftermath:{ops:[],needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,remainsInPlay:true,activated:{rotate:false,allowRotated:true,anyPlayer:true,isaAdmission:true,influenceCost:5,target:"none",ops:[{op:"isaAdmissionVote"}]}}}),
  behavior({id:"enhancement.fate-awaits",enhancement:{global:true,fateAwaits:true,activated:{rotate:false,allowRotated:true,anyPlayer:true,influenceCost:5,target:"none",ops:[{op:"ignoreFateAwaits"}]}}}),
  behavior({id:"enhancement.main-gun",enhancement:{combatSearchPolicy:"main-gun",attachTo:"fleet",uniquePerHost:true}}),
  behavior({id:"contingency.psychic-trauma",contingency:{combatSearchPolicy:"trauma",attachTo:"character",requireHostTeep:true,requiresConflictCard:false,trigger:"hostOpposesUsingPsi",ops:[]}}),
  behavior({id:"conflict.muddy-the-waters",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,discardUnlessConverted:true,onWin:[{op:"convertConflict",cardType:"enhancement",target:"faction",subtypes:["Faction"]}]},enhancement:{muddyWaters:true}}),
  behavior({id:"enhancement.valarius",enhancement:{attachTo:"fleet",requireHostRace:"Centauri",flagshipTransfer:"ready",allowNeutralizedHost:true,valarius:true}}),
  behavior({id:"aftermath.abandoned",aftermath:{abandoned:true,needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-participant",participantTypes:["character","fleet","location","group","enhancement","agenda","event","contingency","conflict","aftermath"],allowParticipantLeaders:true,validateTargetEntries:true,remainsInPlay:true,ops:[{op:"protectionExchange",kind:"abandoned"}]}}),
  behavior({id:"aftermath.unstuck-in-time",aftermath:{unstuckInTime:true,needsWon:null,needsParticipant:true,anyPlayerMayPlay:true,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-participant",participantTypes:["character","fleet"],allowParticipantLeaders:true,requireNotAmbassador:true,requireBabylon4Conflict:true,validateTargetEntries:true,remainsInPlay:true,ops:[{op:"protectionExchange",kind:"unstuck"}]}}),
  behavior({id:"aftermath.valen",aftermath:{combatSearchPolicy:"valen",needsWon:true,needsParticipant:true,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"none",requireBabylon4Conflict:true,validateTargetEntries:true,ops:[{op:"combatSearch",kind:"valen"}]}}),
  behavior({id:"fixture.services.pause-aftermath",aftermath:{needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,target:"none",ops:[]}}),
  behavior({id:"fixture.late-conflict.cancel-other",aftermath:{needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"none",ops:[{op:"cancelConflict"}]}}),
  behavior({id:"fixture.late-conflict.return-source",event:{target:"none",influenceCost:0,ops:[{op:"returnConflictToHand"}]}}),
  behavior({id:"fixture.services.shadow-discard",event:{target:"fleet",influenceCost:0,requireFactionMarks:{mark:"shadow",amount:1},recordEffects:true,ops:[{op:"discardTarget"}]}}),
  behavior({id:"fixture.services.finite-event",event:{target:"none",influenceCost:0,recordEffects:true,ops:[{op:"scheduleTemporaryInfluence",amount:5}]}}),
  behavior({id:"fixture.services.involved-group",group:{activated:{target:"conflict",rotate:true,validateTargets:true,ops:[{op:"conflictStrength",role:"support",amount:5}]}}}),
  behavior({id:"fixture.ongoing.character-enhancement",enhancement:{attachTo:"character",allowNeutralizedHost:true}}),
  behavior({id:"fixture.ongoing.foreign-enhancement",enhancement:{attachTo:"fleet",hostControl:"any",allowNeutralizedHost:true}}),
  behavior({id:"fixture.ongoing.fleet-target-conflict",conflict:{conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFleet:{otherController:true,ownRaceOtherController:false},validateTargetEntries:true}}),
  behavior({id:"fixture.ongoing.fleet-aftermath",aftermath:{remainsInPlay:true,target:"participant-fleet",needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[{op:"continuousAbility",ability:"military",amount:-1,until:"endOfTurn"}]}}),
  behavior({"id":"character.galen","character":{"ongoingPolicy":"galen","activated":{"rotate":false,"allowRotated":true,"target":"none","validateTargets":true,"ops":[{"op":"ongoingCard","kind":"galen"}]}}}),
  behavior({"id":"fleet.galens-ship","fleet":{"ongoingPolicy":"galen-ship"}}),
  behavior({"id":"fleet.exodus","fleet":{"ongoingPolicy":"exodus","militaryPerControlledCharacterTrait":"Techno-mage"}}),
  behavior({"id":"fleet.drakh-mothership","fleet":{"ongoingPolicy":"mothership","activated":{"rotate":true,"target":"fleet","requireTargetControlled":true,"validateTargets":true,"ops":[{"op":"ongoingCard","kind":"mothership"}]}}}),
  behavior({"id":"group.lobbyists","group":{"ongoingPolicy":"lobbyists"}}),
  behavior({"id":"character.elizabeth-lochley-crusade","character":{"ongoingPolicy":"lochley","activated":{"rotate":false,"allowRotated":true,"target":"none","validateTargets":true,"ops":[{"op":"ongoingCard","kind":"lochley"}]}}}),
  behavior({"id":"character.garibaldi-ceo","character":{"ongoingPolicy":"ceo","chooseReplacementTransfers":true,"canReplaceNamed":["Michael Garibaldi","Disillusioned Garibaldi","Mr. Garibaldi","Garibaldi"],"transferAllReplacementAttachments":true,"transferReplacementMarks":true,"activated":{"rotate":true,"target":"none","validateTargets":true,"ops":[{"op":"ongoingCard","kind":"ceo"}]}}}),
  behavior({"id":"group.kosh-naranek","symbolicMarks":true,"group":{"ongoingPolicy":"kosh","activated":{"rotate":false,"allowRotated":true,"target":"none","validateTargets":true,"ops":[{"op":"ongoingCard","kind":"kosh"}],"anyPlayer":true}}}),
  behavior({"id":"character.the-regent","character":{"ongoingPolicy":"regent","personalityNames":["Minister Verano","The Regent"],"removeNamedOnEntry":["Minister Verano"],"removeNamedPersonalityException":true,"drakhSponsorPermission":true,"activated":{"rotate":true,"target":"none","validateTargets":true,"ops":[{"op":"ongoingCard","kind":"regent"}]}}}),
  behavior({"id":"conflict.blow-the-jump-gate","conflict":{"conflictType":"military","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"ongoingPolicy":"jump-gate","targetLocation":{"otherController":true},"validateTargetEntries":true,"discardUnlessConverted":true,"onWin":[{"op":"convertConflict","cardType":"aftermath","target":"conflict-target","subtypes":["Lost"]}]},"aftermath":{"conflictConversionOnly":true,"needsWon":null,"needsParticipant":false,"needsSupported":false,"conflictTypes":[],"immediate":false,"useSelectedFilter":false,"ops":[],"ongoingPolicy":"jump-gate","blankHostWhileAttached":true,"activated":{"rotate":false,"allowRotated":true,"target":"none","validateTargets":true,"ops":[{"op":"ongoingCard","kind":"jump-gate"}],"anyPlayer":true}}}),
  behavior({"id":"enhancement.gear-up-for-war","enhancement":{"ongoingPolicy":"gear","targetFaction":true,"targetSelfFaction":true,"onSponsored":[{"op":"ongoingCard","kind":"gear"}],"activated":{"rotate":false,"allowRotated":true,"target":"none","validateTargets":true,"ops":[{"op":"ongoingCard","kind":"gear"}],"influenceCost":7}}}),
  behavior({"id":"enhancement.irrelevant","enhancement":{"ongoingPolicy":"irrelevant","targetFaction":true,"sponsorMarksRequired":{"mark":"vorlon","amount":4}}}),
  behavior({"id":"enhancement.prove-your-worth","enhancement":{"ongoingPolicy":"worth","global":true,"activated":{"rotate":false,"allowRotated":true,"target":"none","validateTargets":true,"ops":[{"op":"ongoingCard","kind":"worth"}],"anyPlayer":true,"influenceCost":5},"generatedDiscardConflict":{"type":"any","automaticOpposition":10}}}),
  behavior({"id":"event.portrait-of-the-past","event":{"ongoingPolicy":"portrait","target":"none","influenceCost":6,"irreversibleEffectReason":"Shuffling the new Crusade pile is irreversible.","ops":[{"op":"ongoingCard","kind":"portrait"}]}}),
  behavior({"id":"agenda.master-of-all","agenda":{"ongoingPolicy":"master-all","hidden":false,"major":true,"blocksStandardVictory":true,"declarationConflict":{"type":"special","cost":0,"behaviorId":"generated.master-of-all"}}}),
  behavior({"id":"generated.master-of-all","conflict":{"conflictType":"special","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"chooseAlternateParticipation":true,"ongoingPolicy":"master-all","onWin":[{"op":"ongoingCard","kind":"master-all"}]}}),
  behavior({"id":"event.bureaucratic-infighting","event":{"ongoingPolicy":"bureaucratic","target":"none","influenceCost":0,"rotateControlledCharacter":{"abilityAbove":{"ability":"diplomacy","value":4}},"recordEffects":true,"ops":[{"op":"ongoingCard","kind":"bureaucratic"}]}}),
  behavior({"id":"event.taunts-and-games","event":{"ongoingPolicy":"taunts","target":"any-in-play","influenceCost":0,"recordEffects":true,"ops":[{"op":"ongoingCard","kind":"taunts"}]}}),
  behavior({"id":"agenda.manifest-destiny","agenda":{"ongoingPolicy":"manifest","hidden":false,"major":false,"blocksStandardVictory":false}}),
  behavior({"id":"conflict.monopoly","conflict":{"conflictType":"diplomacy","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"ongoingPolicy":"monopoly","forbidConvertedNameInPlay":"Monopoly","discardUnlessConverted":true,"onWin":[{"op":"drawCards","amount":4},{"op":"convertConflict","cardType":"enhancement","target":"faction","subtypes":["Faction"]}]},"enhancement":{"ongoingPolicy":"monopoly","targetFaction":true,"targetSelfFaction":true}}),
  behavior({id:"event.broken-allegiance",event:{conditionEvent:"allegiance",target:"character",influenceCost:5,firstActionOnly:true,rotateControlledCharacter:{ambassador:true},recordEffects:true,ops:[{op:"conditionEffect",kind:"allegiance"}]}}),
  behavior({id:"event.everything-has-a-price",event:{conditionEvent:"price",target:"character-or-fleet",influenceCost:0,targetPrintedCostPayment:{multiplier:1},rotateControlledCharacter:{trait:"Corporate",innerCircle:true},recordEffects:true,ops:[{op:"discardTarget"}]}}),
  behavior({id:"event.schism",event:{conditionEvent:"schism",target:"none",influenceCost:5,irreversibleEffectReason:"Deck shuffling is irreversible (REV01).",ops:[{op:"conditionEffect",kind:"schism"}]}}),
  behavior({id:"event.sanctity-of-the-mind",event:{conditionEvent:"sanctity",target:"conflict",conflictType:"psi",influenceCost:1,recordEffects:true,ops:[{op:"conditionEffect",kind:"sanctity"}]}}),
  behavior({id:"event.with-us-or-against-us",event:{influenceCost:0,target:"none",ops:[],modes:[{id:"draw",label:"Apply 2 influence to draw a card",event:{influenceCost:2,target:"none",ops:[{op:"drawCards",amount:1}]}},{id:"purge",label:"Discard a Nightwatch faction’s foreign characters and fleets during Draw",event:{conditionEvent:"nightwatch-purge",influenceCost:0,target:"faction",allowSelfFactionTarget:true,recordEffects:true,ops:[{op:"conditionEffect",kind:"nightwatch-purge"}]}}]}}),
  behavior({id:"event.retributive-strike",event:{recoveryService:"retribution",target:"none",influenceCost:0,recordEffects:true,modes:[{id:"participation",label:"Apply 4: Techno-mages use any ability in Military conflicts",event:{target:"none",influenceCost:4,ops:[{op:"participationPolicy",kind:"mage-military"}]}},{id:"damage",label:"Damage a Techno-mage and a fleet",event:{recoveryService:"retribution",chooseInfluence:"retributive",target:"none",influenceCost:0,ops:[{op:"recoveryService",kind:"retribution"}]}}],ops:[]}}),
  behavior({id:"enhancement.fixed-in-their-ways",enhancement:{recoveryService:"fixed",targetFaction:true,targetSelfFaction:true,sponsorMarksRequired:{mark:"vorlon",amount:1},onSponsored:[{op:"addMark",mark:"vorlon",amount:1}]}}),
  behavior({id:"aftermath.develop-relationship",aftermath:{recoveryService:"relationship",needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-participant",validateTargetEntries:true,remainsInPlay:true,hostAbilityBonuses:{diplomacy:1,intrigue:1,psi:1,leadership:1},ops:[]}}),
  behavior({id:"contingency.and-so-it-begins",contingency:{continuityPolicy:"begins",attachTo:"character",ambassadorHostOnly:true,trigger:"cardPlay",requiresConflictCard:false,ops:[]}}),
  behavior({id:"contingency.outfoxed",contingency:{continuityPolicy:"outfoxed",attachTo:"character",trigger:"cardPlay",requiresConflictCard:false,ops:[]}}),
  behavior({id:"contingency.zog",contingency:{continuityPolicy:"zog",attachTo:"character",trigger:"resolutionBegins",requiresConflictCard:false,ops:[]}}),
  behavior({id:"contingency.tunnel-life-death",contingency:{continuityPolicy:"tunnel",attachTo:"character",requireEffectiveTeep:true,trigger:"hostDiscarded",requiresConflictCard:false,ops:[]}}),
  behavior({id:"aftermath.inevitable-destiny",aftermath:{continuityPolicy:"inevitable",needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,target:"none",ops:[{op:"continuityCard",kind:"inevitable"}]}}),
  behavior({id:"aftermath.refusal-to-yield",aftermath:{recoveryService:"refusal",needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-faction",factionAftermath:true,remainsInPlay:true,ops:[]}}),
  behavior({id:"aftermath.isabelles-quest",aftermath:{conditionAftermath:"quest",needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"initiator-faction",factionAftermath:true,validateTargetEntries:true,remainsInPlay:true,ops:[],activated:{conditionAction:"quest",rotate:true,target:"controlled-character",validateTargets:true,ops:[{op:"neutralizeTarget"},{op:"grantTrait",trait:"Techno-mage"}]}}}),
  behavior({id:"aftermath.consumed-by-shadows",aftermath:{conditionAftermath:"consumed",needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,target:"initiator-faction",validateTargetEntries:true,requireTargetFactionMark:{mark:"shadow",amount:5},ops:[{op:"conditionAftermath",kind:"consumed"}]}}),
  behavior({id:"aftermath.universal-enemy",aftermath:{conditionAftermath:"universal",needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-participant",participantTypes:["character","fleet"],validateTargetEntries:true,remainsInPlay:true,ops:[]}}),
  behavior({id:"aftermath.the-trap-is-sprung",aftermath:{conditionAftermath:"trap",needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:["military"],immediate:true,useSelectedFilter:false,target:"none",anyPlayerMayPlay:true,requireConflictTargetsActor:true,validateTargetEntries:true,ops:[{op:"conditionAftermath",kind:"trap"}]}}),
  behavior({id:"aftermath.reparations",aftermath:{recoveryService:"reparations",needsWon:false,anyPlayerMayPlay:true,requireConflictTargetsActor:true,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"initiator-faction",factionAftermath:true,remainsInPlay:true,ops:[]}}),
  behavior({id:"contingency.homunculus",contingency:{recoveryService:"homunculus",trigger:"hostSupports",requiresConflictCard:false,attachTo:"character",requireHostTrait:"Techno-mage",ops:[]}}),
  behavior({id:"character.trace-miller",character:{conditionCharacter:"trace",activated:{conditionAction:"trace",rotate:false,allowRotated:true,target:"fleet",requireTargetControlled:true,requireReadyTarget:true,rotateTargetCost:true,validateTargets:true,ops:[{op:"conditionAction",kind:"trace"}]}}}),
  behavior({id:"character.psychopath",character:{onSponsoredLoyaltyToController:true,selfTraitAbilityBonus:{trait:"Nightwatch",ability:"intrigue",amount:2},activatedChoices:[{choiceId:"damage",label:"Inflict 2 severe damage",conditionAction:"psychopath-damage",rotate:true,target:"character",requireSourceTrait:"Nightwatch",validateTargets:true,ops:[{op:"dealSevereDamage",amount:2}]},{choiceId:"pay",label:"Force the controller to apply the printed cost",conditionAction:"psychopath-pay",rotate:true,target:"character",requireSourceTrait:"Nightwatch",validateTargets:true,ops:[{op:"conditionAction",kind:"psychopath-pay"}]}]}}),
  behavior({id:"character.isabelle",character:{discardWithFactionMarks:["shadow"],activatedChoices:[{choiceId:"draw",label:"Rotate to draw a card",conditionAction:"isabelle-draw",rotate:true,target:"none",validateTargets:true,ops:[{op:"drawCards",amount:1}]},{choiceId:"deck",label:"Discard Isabelle to search your deck for Galen and/or Galen’s Ship",conditionAction:"isabelle-deck",rotate:false,allowRotated:true,discardSelf:true,target:"none",validateTargets:true,ops:[{op:"conditionAction",kind:"isabelle-deck"}]},{choiceId:"crusade",label:"Discard Isabelle to search your Crusade pile for Galen and/or Galen’s Ship",conditionAction:"isabelle-crusade",rotate:false,allowRotated:true,discardSelf:true,requireCrusadePile:true,target:"none",validateTargets:true,ops:[{op:"conditionAction",kind:"isabelle-crusade"}]}]}}),
  behavior({id:"character.major-krantz",character:{conditionCharacter:"krantz",activatedChoices:[{choiceId:"return",label:"Return a Zathras to its owner’s hand",conditionAction:"krantz-return",rotate:true,target:"character",validateTargets:true,ops:[{op:"conditionAction",kind:"krantz-return"}]},{choiceId:"damage",label:"Inflict 1 damage on a Zathras",conditionAction:"krantz-damage",rotate:true,target:"character",validateTargets:true,ops:[{op:"dealDamage",amount:1,attack:false}]}]}}),
  behavior({id:"character.major-lianna-kemmer",character:{activated:{conditionAction:"kemmer",rotate:false,allowRotated:true,discardSelf:true,target:"conflict",validateTargets:true,ops:[{op:"conditionAction",kind:"kemmer"}]}}}),
  behavior({id:"character.natchok-var",character:{recoveryService:"natchok"}}),
  behavior({id:"enhancement.luxuries-of-homeworld",enhancement:{recoveryService:"luxuries",attachTo:"character",allowNeutralizedHost:true}}),
  behavior({id:"enhancement.fighter-base",enhancement:{recoveryService:"fighter-base",attachTo:"location",allowNeutralizedHost:true}}),
  behavior({id:"aftermath.cult-of-personality",aftermath:{recoveryService:"cult",needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-participant",requireTargetOwnController:true,requireTargetMark:"destiny",validateTargetEntries:true,remainsInPlay:true,ops:[]}}),
  behavior({id:"fixture.agenda-round.conflict",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"gainInfluence",amount:2}]}}),
  behavior({id:"fixture.agenda-round.loss-conflict",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true},onWin:[{op:"loseInfluence",amount:1}]}}),
  behavior({id:"fixture.agenda-round.foreign-af",aftermath:{needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"character",anyCharacterTarget:true,validateTargetEntries:true,ops:[{op:"continuousAbility",ability:"intrigue",amount:1,until:"permanent"}]}}),
  behavior({id:"fixture.agenda-round.military",conflict:{conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"gainInfluence",amount:2}]}}),
  behavior({id:"fixture.agenda-round.doom",event:{target:"character",influenceCost:0,recordEffects:true,ops:[{op:"addMark",mark:"doom",amount:1}]}}),
  behavior({id:"fixture.agenda-round.discard",event:{target:"character",influenceCost:0,recordEffects:true,ops:[{op:"discardTarget"}]}}),
  behavior({id:"fixture.agenda-round.cost-conflict",conflict:{initiationCost:3,conflictType:"intrigue",resolveFirst:false,rewardMargin:1,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"gainInfluence",amount:2}]}}),
  behavior({id:"fixture.agenda-round.foreign-unrest",event:{target:"faction",influenceCost:0,recordEffects:true,ops:[{op:"adjustUnrest",amount:1}]}}),
  behavior({id:"fixture.agenda-round.doom-unrest",event:{target:"none",influenceCost:0,recordEffects:true,ops:[{op:"addMark",mark:"doom",amount:1,toActorAmbassador:true},{op:"adjustUnrest",who:"actor",amount:1}]}}),
  behavior({id:"fixture.agenda-round.event",event:{target:"none",influenceCost:0,recordEffects:true,ops:[]}}),
  behavior({id:"agenda.our-own-people-first",agenda:{continuityPolicy:"people-first",hidden:false,major:false,blocksStandardVictory:false,sponsorWithoutRotation:true}}),
  behavior({id:"conflict.people-first-diplomacy",conflict:{continuityPolicy:"people-first-conflict",conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetAssetTypes:["character","fleet"],validateTargetEntries:true,onWin:[]}}),
  behavior({id:"conflict.people-first-intrigue",conflict:{continuityPolicy:"people-first-conflict",conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetAssetTypes:["character","fleet"],validateTargetEntries:true,onWin:[]}}),
  behavior({id:"agenda.feast-of-strife",agenda:{continuityPolicy:"feast",hidden:false,major:false,blocksStandardVictory:false,sponsorMarksRequired:{mark:"shadow",amount:1},activated:{rotate:true,influenceCost:10,target:"none",validateTargets:true,ops:[{op:"continuityCard",kind:"feast"}]}}}),
  behavior({id:"agenda.onslaught",agenda:{continuityPolicy:"onslaught",hidden:false,major:false,blocksStandardVictory:false}}),
  behavior({id:"conflict.onslaught",conflict:{continuityPolicy:"onslaught-conflict",conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[]}}),
  behavior({id:"agenda.search-for-a-home",agenda:{continuityPolicy:"search-home",hidden:false,major:false,blocksStandardVictory:true,cannotBeBlanked:true,cannotBeDiscarded:true,activated:{rotate:true,target:"location",validateTargets:true,ops:[{op:"continuityCard",kind:"search-home"}]}}}),
  behavior({id:"conflict.war-crimes-trial",conflict:{continuityPolicy:"war-crimes",conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"gainInfluence",amount:1}]}}),
  behavior({id:"agenda.chosen-of-god",agenda:{hidden:false,major:false,blocksStandardVictory:false,agendaRoundPolicy:"chosen"}}),
  behavior({id:"agenda.forging-alliances",agenda:{hidden:false,major:false,blocksStandardVictory:false,agendaRoundPolicy:"forging"}}),
  behavior({id:"agenda.full-mobilization",agenda:{hidden:false,major:true,blocksStandardVictory:true,agendaRoundPolicy:"mobilization",characterEntryWithoutRotation:true}}),
  behavior({id:"agenda.seeds-of-destruction",agenda:{hidden:false,major:false,blocksStandardVictory:false,agendaRoundPolicy:"seeds",activatedChoices:[{choiceId:"unrest",label:"Increase recent unrest",rotate:true,target:"faction",allowSelfFactionTarget:true,requireRecentUnrestIncrease:true,validateTargets:true,ops:[{op:"adjustUnrest",amount:1}]},{choiceId:"neutralize",label:"Neutralize a character with five Doom/Shadow/Vorlon Marks",rotate:true,target:"character",validateTargets:true,ops:[{op:"agendaRoundNeutralize"}]}]}}),
  behavior({id:"agenda.seizing-advantage",agenda:{hidden:false,major:false,blocksStandardVictory:false,agendaRoundPolicy:"seizing"}}),
  behavior({id:"agenda.hunting-the-blips",agenda:{hidden:false,major:false,blocksStandardVictory:false,factionService:"blips",declarationConflict:{type:"psi",cost:0,behaviorId:"generated.hunting-the-blips",actionOnly:true}}}),
  behavior({id:"generated.hunting-the-blips",conflict:{factionService:"blips",conflictType:"psi",resolveFirst:false,rewardMargin:5,multiSide:false,war:false,automaticOpposition:0,allowAlternateOpposition:["diplomacy"],chooseAlternateParticipation:true,onWin:[]}}),
  behavior({id:"agenda.infiltrate-and-exploit",agenda:{hidden:false,major:false,blocksStandardVictory:false,factionService:"infiltrate",declarationConflict:{type:"intrigue",cost:5,behaviorId:"generated.infiltrate-and-exploit",actionOnly:true}}}),
  behavior({id:"generated.infiltrate-and-exploit",conflict:{factionService:"infiltrate",conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[]}}),
  behavior({id:"conflict.starfire-wheel",conflict:{factionService:"starfire",conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetCharacter:{supporting:false,ownController:true,notAmbassador:true,innerCircle:true},onWin:[{op:"adjustUnrest",amount:-1,who:"actor"},{op:"recoveryService",kind:"starfire"}],onLose:[{op:"adjustUnrest",amount:-1,who:"actor"},{op:"recoveryService",kind:"starfire"}]}}),
  behavior({"id":"conflict.blockade","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"conflictType":"military","conditionConflict":"blockade","validateTargetEntries":true,"targetFaction":{"otherFaction":true,"minTension":4},"onWin":[{"op":"conditionConflict","kind":"blockade"},{"op":"returnConflictToHand"}]}}),
  behavior({"id":"conflict.anti-telepath-virus","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"conflictType":"intrigue","conditionConflict":"virus","discardUnlessConverted":true,"onWin":[{"op":"conditionConflict","kind":"virus"},{"op":"convertConflict","cardType":"aftermath","target":"global","subtypes":[]}]},"aftermath":{"conflictConversionOnly":true,"needsWon":null,"needsParticipant":false,"needsSupported":false,"conflictTypes":[],"immediate":false,"useSelectedFilter":false,"ops":[],"teepSponsorMultiplier":2,"generatedDiscardConflict":{"type":"diplomacy","automaticOpposition":0}}}),
  behavior({"id":"conflict.out-of-my-sky","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"conflictType":"military","conditionConflict":"out-sky","initiationCost":10,"validateTargetEntries":true,"targetFaction":{"otherFaction":true},"chooseAlternateParticipation":true,"allowAlternateParticipation":["diplomacy"],"onWin":[{"op":"gainInfluence","amount":1},{"op":"conditionConflict","kind":"out-sky"}]}}),
  behavior({"id":"conflict.force-them-back","conflict":{"requiresShadowWar":true,"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"conflictType":"untyped","conditionConflict":"force-back","onWin":[{"op":"conditionConflict","kind":"force-back"}]}}),
  behavior({"id":"agenda.eyes-and-ears","agenda":{"conditionAgenda":"eyes","hidden":false,"major":false,"blocksStandardVictory":false,"declarationConflict":{"type":"intrigue","cost":6,"behaviorId":"generated.eyes-and-ears"}}}),
  behavior({"id":"generated.eyes-and-ears","conflict":{"resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"conflictType":"intrigue","conditionConflict":"eyes","onWin":[{"op":"powerBonus","amount":1}]}}),
  behavior({"id":"agenda.local-supremacy","agenda":{"conditionAgenda":"supremacy","hidden":false,"major":false,"blocksStandardVictory":false,"activatedChoices":[{"choiceId":"tension","label":"Lose 1 influence: increase tension","conditionAction":"supremacy-tension","rotate":false,"allowRotated":true,"loseInfluenceCost":1,"target":"faction","allowSelfFactionTarget":false,"validateTargets":true,"ops":[{"op":"conditionAction","kind":"supremacy-tension"}]},{"choiceId":"unrest","label":"Lose 1 influence: increase unrest","conditionAction":"supremacy-unrest","rotate":false,"allowRotated":true,"loseInfluenceCost":1,"target":"faction","allowSelfFactionTarget":true,"validateTargets":true,"ops":[{"op":"conditionAction","kind":"supremacy-unrest"}]}]}}),
  behavior({id:"conflict.buy-favor",conflict:{factionService:"favor",conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true},onWin:[]}}),
  behavior({id:"group.rabble-rousers",group:{recoveryService:"rabble",chooseEffectRaceOnEntry:true}}),
  behavior({id:"character.ngrath",character:{recoveryService:"n-grath",cannotPromote:true}}),
  behavior({id:"location.brakir",location:{finiteInfluenceExtension:1}}),
  behavior({id:"event.facing-oblivion",event:{recoveryService:"oblivion",target:"none",influenceCost:5,recordEffects:true,ops:[{op:"recoveryService",kind:"oblivion"}]},enhancement:{global:true}}),
  behavior({id:"agenda.eye-of-the-storm",agenda:{hidden:false,major:false,blocksStandardVictory:false,factionService:"eye"}}),
  behavior({id:"aftermath.reprisal",aftermath:{recoveryService:"reprisal",needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,target:"none",validateTargetEntries:true,ops:[{op:"recoveryService",kind:"reprisal"}]}}),
  behavior({id:"conflict.but-were-your-allies",conflict:{councilPolicy:"allies",conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true},onWin:[{op:"councilOutcome",kind:"allies"}]}}),
  behavior({id:"conflict.expelled",conflict:{councilPolicy:"expelled",discardUnlessConverted:true,conflictType:"untyped",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,chooseAlternateParticipation:true,allowAlternateParticipation:["intrigue"],targetFaction:{otherFaction:false},onWin:[{op:"councilOutcome",kind:"expelled"}]},aftermath:{conflictConversionOnly:true,blocksIsaMembership:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[]}}),
  behavior({id:"conflict.non-aligned-support",conflict:{councilPolicy:"league",requireFactionMarks:{mark:"destiny",amount:1},conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"councilOutcome",kind:"league"}]}}),
  behavior({id:"conflict.is-that-the-whole-truth",conflict:{targetFaction:{otherFaction:true},settlement:"trust",conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"loseInfluence",amount:1}],printedInfluenceOnly:true}}),
  behavior({id:"conflict.plague",conflict:{councilPolicy:"plague",conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"councilOutcome",kind:"plague"}]}}),
  behavior({id:"conflict.deep-scan",conflict:{conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,discardUnlessConverted:true,targetFaction:{otherFaction:true},inspectionVerdict:"deep-scan"}}),
  behavior({id:"conflict.no-surprises",conflict:{conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,discardUnlessConverted:true,targetFaction:{otherFaction:false,requireContingency:true},allowAlternateOpposition:["intrigue"],inspectionVerdict:"no-surprises"}}),
  behavior({id:"conflict.plans-revealed",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,discardUnlessConverted:true,validateTargetEntries:true,targetAgenda:{requireHidden:true},inspectionVerdict:"plans"}}),
  behavior({id:"conflict.exposed",conflict:{conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,discardUnlessConverted:true,targetFaction:{otherFaction:true},allowAlternateOpposition:["diplomacy","intrigue"],exposedDeadline:true}}),
  behavior({id:"conflict.statement-of-position",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,discardUnlessConverted:true,validateTargetEntries:true,targetAgenda:{requireNonMajor:true},inspectionVerdict:"statement"},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[],hostAgendaMajorOnlyReplacement:true}}),
  behavior({id:"conflict.a-brighter-future",conflict:{discardUnlessConverted:true,conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"convertConflict",cardType:"enhancement",target:"global",subtypes:["Babylon 5"],minimumMargin:10}]},enhancement:{global:true,peaceBabylonIncome:true}}),
  behavior({id:"conflict.free-the-souls",conflict:{discardUnlessConverted:true,conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"discardAllSoulHunters"},{op:"atLeastOutcomeMargin",minimum:5,ops:[{op:"addMark",mark:"destiny",amount:1,toActorAmbassador:true},{op:"convertConflict",cardType:"aftermath",target:"global",subtypes:[]}]}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[],globalSoulHunterSponsorBan:true}}),
  behavior({id:"conflict.divide-and-conquer",conflict:{discardUnlessConverted:true,conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetFaction:{otherFaction:true},allowAlternateOpposition:["diplomacy"],onWin:[{op:"scheduleMarginInfluence",per:5,readyPayment:true}]}}),
  behavior({id:"conflict.first-contact-protocols",conflict:{discardUnlessConverted:true,conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetFaction:{otherFaction:true},oncePerPlayerGame:true,onWin:[{op:"transferInfluenceFromTarget",amount:1},{op:"turnRule",kind:"automatic-conflict-support",nextTurn:true}]}}),
  behavior({id:"conflict.evacuation",conflict:{discardUnlessConverted:true,conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetFleet:{ownRaceOtherController:false},onWin:[{op:"returnConflictFleet",banNextTurn:true},{op:"convertConflict",cardType:"aftermath",target:"faction",subtypes:["Won"]}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[]}}),
  behavior({id:"event.merchandising-b5",event:{influenceCost:1,target:"none",recordEffects:true,ops:[{op:"turnRule",kind:"protect-babylon-loss"},{op:"turnRule",kind:"next-card-saving"}]}}),
  behavior({id:"event.their-own-destiny",event:{influenceCost:2,target:"none",recordEffects:true,ops:[{op:"conditionalElderPlayBans"}]}}),
  behavior({id:"event.tenuous-control",event:{influenceCost:3,target:"any-in-play",targetForeignEnhancement:true,recordEffects:true,ops:[{op:"enhancementUltimatum"}]}}),
  behavior({id:"enhancement.vorlon-order",enhancement:{global:true,sponsorMarksRequired:{mark:"vorlon",amount:7},nameNonShadowEventOnSponsor:true}}),
  behavior({id:"aftermath.disarray",aftermath:{needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-ambassador",simpleAmbassadorTarget:true,validateTargetEntries:true,remainsInPlay:true,disruptHostFactionAgenda:true,ops:[]}}),
  behavior({id:"character.refa-home-ambassador",character:{startingHomeFaction:true}}),
  behavior({id:"agenda.defend-the-races",agenda:{hidden:false,major:true,blocksStandardVictory:true,sponsorMarksRequired:{mark:"destiny",amount:3},forbidSponsorFactionMarks:["shadow","vorlon"],forbidGainingMarks:["shadow","vorlon"],elderPower:"babylon-minus-average",activated:{rotate:false,allowRotated:true,oncePerTurn:true,loseInfluenceCost:2,target:"none",validateTargets:true,ops:[{op:"gainBabylonInfluence",amount:1}]}}}),
  behavior({id:"agenda.forced-evolution",agenda:{hidden:false,major:true,blocksStandardVictory:true,sponsorMarksRequired:{mark:"shadow",amount:5},elderPower:"shadow-minus-vorlon",activatedChoices:[{choiceId:"transfer-shadow",label:"Transfer 1 influence to the Shadows",rotate:false,allowRotated:true,oncePerTurn:true,oncePerTurnGroup:"transfer",loseInfluenceCost:1,target:"none",validateTargets:true,ops:[{op:"gainShadowInfluence",amount:1}]},{choiceId:"neutralize",label:"Rotate, pay a fleet's cost, and neutralize it",rotate:true,target:"fleet",fleetTargetAnyFaction:true,militaryBelowShadowInfluence:true,requireDefinedPrintedCost:true,payTargetPrintedCost:true,payTargetPrintedCostWithoutDiscount:true,purgeFactionMarkCost:{mark:"shadow",amount:1},validateTargets:true,ops:[{op:"neutralizeTarget"}]}]}}),
  behavior({id:"agenda.order-above-all",agenda:{hidden:false,major:true,blocksStandardVictory:true,sponsorMarksRequired:{mark:"vorlon",amount:5},elderPower:"vorlon-minus-shadow",activatedChoices:[{choiceId:"transfer-vorlon",label:"Transfer 1 influence to the Vorlons",rotate:false,allowRotated:true,oncePerTurn:true,oncePerTurnGroup:"transfer",loseInfluenceCost:1,target:"none",validateTargets:true,ops:[{op:"gainVorlonInfluence",amount:1}]},{choiceId:"cancel",label:"Rotate and purge a Vorlon Mark to cancel a conflict",rotate:true,oncePerTurn:true,target:"none",purgeFactionMarkCost:{mark:"vorlon",amount:1},validateTargets:true,cancelWarOrCardConflict:true,ops:[{op:"cancelWarOrCardConflict"}]}]}}),
  behavior({id:"agenda.playing-both-sides",symbolicMarks:true,agenda:{hidden:false,major:false,blocksStandardVictory:false,forbidSponsorFactionMarks:["shadow","vorlon"],ambassadorMarks:{shadow:1,vorlon:1},unpurgeableAmbassadorMarks:true,forbidGainingMarks:["shadow","vorlon"],retainVorlonMarkIfUlkesh:true,elderPower:"lower-minus-half-higher",activatedChoices:[{choiceId:"transfer-shadow",label:"Transfer 1 influence to the Shadows",rotate:false,allowRotated:true,oncePerTurn:true,oncePerTurnGroup:"transfer",loseInfluenceCost:1,target:"none",validateTargets:true,ops:[{op:"gainShadowInfluence",amount:1}]},{choiceId:"transfer-vorlon",label:"Transfer 1 influence to the Vorlons",rotate:false,allowRotated:true,oncePerTurn:true,oncePerTurnGroup:"transfer",loseInfluenceCost:1,target:"none",validateTargets:true,ops:[{op:"gainVorlonInfluence",amount:1}]}]}}),
  behavior({id:"event.a-call-for-help",event:{influenceCost:1,target:"faction",allowSelfFactionTarget:true,recordEffects:true,callForHelp:true,ops:[]}}),
  behavior({id:"event.hidden-pressures",event:{influenceCost:5,target:"character",recordEffects:true,hiddenPressures:true,ops:[]}}),
  behavior({id:"event.racial-command",event:{influenceCost:1,target:"none",recordEffects:true,racialCommand:true,ops:[]}}),
  behavior({id:"conflict.the-upper-hand",conflict:{discardUnlessConverted:true,conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetCharacter:{supporting:false,otherController:true},onWin:[{op:"convertConflict",cardType:"enhancement",target:"conflict-target",subtypes:["Character"]}]},enhancement:{attachTo:"character",activated:{requireConvertedType:"enhancement",rotate:false,discardSelf:true,directHostParticipation:true,target:"conflict",validateTargets:true,ops:[]}}}),
  behavior({id:"event.solo-flight",event:{influenceCost:0,target:"conflict",recordEffects:true,soloFlight:true,rotateControlledCharacter:{},conflictStrength:{mode:"oppose",amount:"rotated-ability"},ops:[]}}),
  behavior({id:"event.anti-psi-training",event:{influenceCost:0,target:"conflict",conflictType:"psi",recordEffects:true,antiPsiTraining:true,effectTextCost:"player-count",ops:[]}}),
  behavior({id:"character.brakiri-priest",character:{activated:{rotate:true,target:"none",validateTargets:true,brakiriStrength:true,ops:[]}}}),
  behavior({id:"conflict.attack-outpost",conflict:{conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetLocation:{otherController:true,nonHomeworld:true,minTension:3},onInitiateMutualTensionWar:true,onWin:[{op:"discardTarget"}]}}),
  behavior({id:"conflict.condemn-deportations",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetFaction:{otherFaction:true,otherRace:true,raceWide:true},onWin:[{op:"raiseIncomingTensions"}]}}),
  behavior({id:"conflict.punitive-sanctions",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetFaction:{otherFaction:true,minTension:3,tensionBasis:"faction"},onWin:[{op:"damageControlledFleetsAndLocations",base:1,perFreeTrade:1}],winMarginOps:{atLeast:5,ops:[{op:"loseInfluence",amount:1}]}}}),
  behavior({id:"agenda.challenge-psi-corps",agenda:{hidden:false,major:false,blocksStandardVictory:false,discardPsiCorps:true,factionRecruitDiscount:{amount:2,types:["character"],teep:true},teepResistancePerInnerCircleTeep:true,powerPerReadyCharacterAbilityTotal:{ability:"psi",per:10}}}),
  behavior({id:"agenda.hand-of-valen",agenda:{hidden:false,major:false,blocksStandardVictory:false,factionRecruitDiscount:{amount:2,types:["character"],trait:"Ranger"},protectedGroupTrait:"Ranger",rangerPrintedLeadership:1,characterTraitNonzeroBonus:{trait:"Ranger",amount:1}}}),
  behavior({id:"agenda.media-mogul",agenda:{hidden:false,major:false,blocksStandardVictory:false,factionRecruitDiscount:{amount:2,types:["character","group"],trait:"Media"},protectedGroupTrait:"Media",characterTraitNonzeroBonus:{trait:"Media",amount:1},immuneSuppressMedia:true,powerPerReadyInnerCircleTrait:{trait:"Media",per:2}}}),
  behavior({id:"agenda.force-majeure",agenda:{hidden:false,major:true,blocksStandardVictory:true,sponsorMinimumPower:20,forceMajeure:true}}),
  behavior({id:"agenda.foment-discord",agenda:{hidden:false,major:false,blocksStandardVictory:false,fomentDiscord:true,activatedChoices:[{choiceId:"power",label:"Spend five Discord Tokens to reduce a player's power",rotate:false,allowRotated:true,target:"faction",allowSelfFactionTarget:true,counterPayment:{counter:"discord",amount:5},validateTargets:true,ops:[{op:"powerBonus",who:"target",amount:-1}]},{choiceId:"unrest",label:"Spend five Discord Tokens to increase a player's unrest",rotate:false,allowRotated:true,target:"faction",allowSelfFactionTarget:true,counterPayment:{counter:"discord",amount:5},validateTargets:true,ops:[{op:"adjustUnrest",amount:1}]}]}}),
  behavior({id:"agenda.rise-of-the-republic",agenda:{hidden:false,major:false,blocksStandardVictory:false,controlledFleetMilitary:1,powerFromHighestOwnTension:true,activated:{rotate:false,allowRotated:true,oncePerTurn:true,target:"none",validateTargets:true,pickOwnTensionRace:true,rotateAbilityCost:{ability:"diplomacy",amount:15},ops:[{op:"adjustTensionFromTargetRace",amount:1}]}}}),
  behavior({id:"agenda.transcendence",agenda:{hidden:false,major:true,blocksStandardVictory:true,sponsorMinimumInfluence:20,powerFromFactionMarks:["destiny","shadow","vorlon"],ignoreInfluenceOnlyPower:true,victoryUniqueHighestPower:true,activated:{rotate:true,target:"any-in-play",targetNonIrrevocableEnhancement:true,validateTargets:true,ops:[{op:"discardEnhancementReversibly"}]}}}),

  behavior({id:"enhancement.elder-races-triumph",enhancement:{global:true,elderMarkVictoryThreshold:50}}),
  behavior({id:"agenda.disciple-of-light",symbolicMarks:true,agenda:{hidden:false,major:false,blocksStandardVictory:false,ambassadorMarks:{vorlon:1},activatedChoices:[{choiceId:"mark",label:"Apply 7 influence to give a character a Vorlon Mark",rotate:false,allowRotated:true,influenceCost:7,target:"controlled-character",validateTargets:true,ops:[{op:"addMark",mark:"vorlon",amount:1}]},{choiceId:"strength",label:"Apply 4 influence for one support or opposition",rotate:false,allowRotated:true,influenceCost:4,target:"conflict",validateTargets:true,chosenConflictStrength:{amount:1},ops:[]}]}}),
  behavior({id:"agenda.the-lure-of-shadow",symbolicMarks:true,agenda:{hidden:false,major:false,blocksStandardVictory:false,ambassadorMarks:{shadow:1},activatedChoices:[{choiceId:"mark",label:"Apply 7 influence to give a character a Shadow Mark",rotate:false,allowRotated:true,influenceCost:7,target:"controlled-character",validateTargets:true,ops:[{op:"addMark",mark:"shadow",amount:1}]},...(["diplomacy","intrigue","psi","leadership","military"] as const).map(ability=>({choiceId:ability,label:`Apply 5 influence to reduce participant ${ability}`,rotate:false as const,allowRotated:true,influenceCost:5,target:"character" as const,targetParticipantUsing:ability,validateTargets:true,ops:[{op:"continuousAbility" as const,ability,amount:-1,until:"endOfTurn" as const}]}))]}}),
  behavior({id:"agenda.growth-in-chaos",symbolicMarks:true,agenda:{hidden:false,major:false,blocksStandardVictory:false,ambassadorMarks:{shadow:1},shadowRequiredPlayDiscount:true,powerPerFactionMark:{mark:"shadow",per:2},activated:{rotate:true,target:"character",validateTargets:true,sustainedBoost:{kind:"ability",ability:"leadership",sourceFactionMarkAmount:"shadow"},ops:[]}}}),
  behavior({id:"agenda.secure-the-home-front",agenda:{hidden:false,major:false,blocksStandardVictory:false,powerFromSameRaceInfluenceGap:true,sameRaceForeignConflictOpposition:2}}),
  behavior({id:"agenda.finish-the-war",agenda:{hidden:false,major:false,blocksStandardVictory:false,warConflictRaceAtFive:"Human",activated:{rotate:false,allowRotated:true,oncePerTurn:true,loseInfluenceCost:1,raiseTensionRace:"Human",target:"none",validateTargets:true,ops:[]}}}),
  behavior({id:"agenda.not-without-a-fight",agenda:{hidden:false,major:false,blocksStandardVictory:false,powerPerForeignLostAftermath:2,activated:{rotate:true,target:"conflict",requireForeignConflictTargetingActor:true,validateTargets:true,ops:[{op:"conflictStrength",role:"oppose",amount:5}]}}}),
  behavior({id:"agenda.servants-of-order",symbolicMarks:true,agenda:{hidden:false,major:false,blocksStandardVictory:false,ambassadorMarks:{vorlon:1},powerPerFactionMark:{mark:"vorlon",per:2},activated:{rotate:false,allowRotated:true,target:"none",purgeFactionMarkCost:{mark:"vorlon",amount:1},validateTargets:true,ops:[{op:"filteredDeckSearch",filter:"vorlon-requirement-or-picture",selection:"first",count:1}]}}}),
  behavior({id:"agenda.to-make-a-stand",agenda:{hidden:false,major:true,blocksStandardVictory:true,powerPerBabylonInfluence:3,activatedChoices:[{choiceId:"babylon",label:"Rotate to give Babylon 5 one influence",rotate:true,target:"none",requireElderAboveBabylon:true,validateTargets:true,ops:[{op:"gainBabylonInfluence",amount:1}]},{choiceId:"leadership",label:"Rotate to give a character Leadership equal to Destiny",rotate:true,target:"character",sustainedBoost:{kind:"ability",ability:"leadership",targetMarkAmount:"destiny"},validateTargets:true,ops:[]}]}}),

  behavior({id:"agenda.courtly-intrigue",agenda:{hidden:false,major:false,blocksStandardVictory:false,homeAmbassadorSponsorOnly:true,vacantCouncilVote:true,sponsorOwnRaceFactionCount:2,homeCouncil:{member:{ability:"intrigue",amount:1,traits:["Lord","Lady"]},ambassador:{traits:["Prime Minister","Emperor"],ability:"diplomacy",amount:3,marks:{destiny:1}}}}}),
  behavior({id:"agenda.the-conspiracy-deepens",agenda:{hidden:false,major:false,blocksStandardVictory:false,homeAmbassadorSponsorOnly:true,vacantCouncilVote:true,sponsorOwnRaceFactionCount:2,homeCouncil:{member:{ability:"intrigue",amount:1,traits:["Senator"]},ambassador:{traits:["Earth Alliance President"],ability:"intrigue",amount:3,marks:{strife:1}}}}}),
  behavior({id:"agenda.the-path-to-peace",agenda:{hidden:false,major:false,blocksStandardVictory:false,homeAmbassadorSponsorOnly:true,vacantCouncilVote:true,sponsorOwnRaceFactionCount:2,homeCouncil:{member:{ability:"diplomacy",amount:1,race:"Narn",innerCircleOnly:true},ambassador:{names:["Councilor Na'Far"],ability:"diplomacy",amount:2,resistance:3}}}}),
  behavior({id:"agenda.warriors-council",agenda:{hidden:false,major:false,blocksStandardVictory:false,homeAmbassadorSponsorOnly:true,vacantCouncilVote:true,sponsorOwnRaceFactionCount:2,homeCouncil:{member:{ability:"diplomacy",amount:1,traits:["Warrior Caste"]},ambassador:{names:["Alyt Neroon","Shai Alyt Neroon"],marks:{destiny:1,strife:1}}}}}),
  behavior({id:"agenda.defense-in-depth",agenda:{hidden:false,major:false,blocksStandardVictory:false,fleetMilitaryWhenControllerTargeted:{conflictType:"military",amount:2},controlledLocationMilitary:5,directRatingPerOwnRaceLocation:1}}),

  behavior({id:"enhancement.information-overload",enhancement:{global:true,informationOverload:true}}),
  behavior({id:"enhancement.insurrection",enhancement:{global:true,insurrection:true}}),
  behavior({id:"enhancement.isolationism",enhancement:{targetFaction:true,targetSelfFaction:true,isolationism:true}}),
  behavior({id:"enhancement.nowhere-to-hide",symbolicMarks:true,enhancement:{targetFaction:true,tensionDiscard:true,ambassadorAllAbilities:2,ambassadorGrantedMarks:{destiny:1}}}),
  behavior({id:"enhancement.power-block",enhancement:{targetFaction:true,targetSelfFaction:true,capturedHomeworldIncome:true}}),
  behavior({id:"enhancement.gerontocracy",enhancement:{targetFaction:true,targetSelfFaction:true,sponsorCountSpecies:"Hyach",activatedChoices:[{choiceId:"wisdom",label:"Rotate to collect Wisdom Tokens",rotate:true,target:"none",ops:[{op:"addWisdomTokens"}]},...(["diplomacy","intrigue","leadership"] as const).map(ability=>({choiceId:ability,label:`Spend 5 Wisdom: permanently give +1 ${ability}`,rotate:false,allowRotated:true,target:"character" as const,requireTargetSpecies:"Hyach",counterPayment:{counter:"wisdom",amount:5},validateTargets:true,ops:[{op:"continuousAbility" as const,ability,amount:1,until:"permanent" as const}]}))]}}),
  behavior({id:"enhancement.pakmaras-hump",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,hostEntrySpecies:"Pak'ma'ra",hostEntryMaxPrinted:5,activatedChoices:[{choiceId:"abilities",label:"Give the host +1 Diplomacy, Intrigue and Leadership while rotated",rotate:true,target:"character",targetAttachedHost:true,validateTargets:true,sustainedBoost:{kind:"all",amount:1,abilityAmounts:{diplomacy:1,intrigue:1,leadership:1,psi:0},whileRotated:true,worksWhileNeutralized:true},ops:[]},{choiceId:"discount",label:"The host may sponsor a card for 1 less this turn",rotate:true,target:"character",targetAttachedHost:true,validateTargets:true,targetSponsorshipAllowance:1,ops:[]}]}}),
  behavior({id:"enhancement.yellow-journalism",enhancement:{targetFaction:true,targetSelfFaction:true,activatedChoices:[{choiceId:"diplomacy",label:"A Media character may use Diplomacy in one conflict this turn",rotate:true,target:"character",requireTargetTrait:"Media",validateTargets:true,ops:[{op:"participationPolicy",kind:"media-diplomacy",oneConflict:true}]},{choiceId:"restore",label:"Rotate one of your Media characters to restore 1 spent influence",rotate:false,allowRotated:true,target:"controlled-character",requireTargetTrait:"Media",requireReadyTarget:true,rotateTargetCost:true,validateTargets:true,ops:[{op:"restoreAppliedInfluence",amount:1}]}]}}),
  behavior({id:"character.disillusioned-garibaldi",character:{personalityNames:["Michael Garibaldi","M. Garibaldi, CEO","Disillusioned Garibaldi"],canReplaceNamed:["Michael Garibaldi"],disillusionedReplacement:true,transferAllReplacementAttachments:true,attackingConspiracy:true}}),
  behavior({id:"character.elizabeth-lochley",character:{ambassadorSponsorPromotion:true,babylonFleetLeadership:true,assistantWithoutIvanova:true}}),
  behavior({id:"character.jonathan-harris",character:{characterPolicy:"harris"}}),
  behavior({id:"character.juphar-trkider",character:{characterPolicy:"juphar",canReplaceNamed:["Vizak"],mustReplaceNamed:["Vizak"],replaceEntryOnly:true}}),
  behavior({id:"character.kevin-sprach",character:{characterPolicy:"sprach"}}),
  behavior({id:"character.talia-winters",character:{characterPolicy:"talia",cannotAttack:true}}),
  behavior({id:"character.william-edgars",character:{characterPolicy:"edgars",activatedChoices:[{choiceId:"bid",label:"Rotate to add four influence to a mercenary bid",rotate:true,target:"any-in-play",requireTargetTrait:"Mercenary",validateTargets:true,ops:[{op:"mercenaryBidBonus",amount:4}]},{choiceId:"discount",label:"Rotate to reduce the next enhancement sponsorship by four",rotate:true,target:"none",validateTargets:true,ops:[{op:"bankSponsorshipDiscount",amount:4,cardType:"enhancement"}]}]}}),
  behavior({id:"character.lise-hampton-edgars",character:{personalityNames:["Lise Hampton","Lise Hampton Edgars","Lise Hampton Edgars Garibaldi"],canReplaceNamed:["Lise Hampton"],mustReplaceNamed:["Lise Hampton"],transferAllReplacementAttachments:true,transferReplacementMarks:true,cannotAttack:true,targetedMarkRequirementIncrease:{mark:"conspiracy",amount:2},activatedChoices:[{choiceId:"bid",label:"Rotate to add two influence to a mercenary bid",rotate:true,target:"any-in-play",requireTargetTrait:"Mercenary",validateTargets:true,ops:[{op:"mercenaryBidBonus",amount:2}]},{choiceId:"discount",label:"Rotate to reduce the next enhancement sponsorship by two",rotate:true,target:"none",validateTargets:true,ops:[{op:"bankSponsorshipDiscount",amount:2,cardType:"enhancement"}]}]}}),
  behavior({id:"character.lise-hampton-edgars-garibaldi",character:{personalityNames:["Lise Hampton","Lise Hampton Edgars","Lise Hampton Edgars Garibaldi"],canReplaceNamed:["Lise Hampton Edgars"],mustReplaceNamed:["Lise Hampton Edgars"],transferAllReplacementAttachments:true,transferReplacementMarks:true,factionMercenariesLoseText:true,forbidConspiracyFactionTarget:true}}),
  behavior({id:"character.wushmeshkeshlep-fo",character:{afterAttackedPurgeMark:true,optionalDrawIfSupported:true}}),
  behavior({id:"enhancement.independence",enhancement:{attachTo:"location",hostControl:"any",allowNeutralizedHost:true,attachmentPolicy:"independence",generatedDiscardConflict:{type:"military",automaticOpposition:0,controllerOfHostOnly:true,hostMilitary:true}}}),
  behavior({id:"enhancement.knowledge-then-action",enhancement:{attachTo:"character",hostControl:"any",requireHostPsiGreaterThan:0,attachmentPolicy:"knowledge"}}),
  behavior({id:"enhancement.man-for-all-seasons",enhancement:{targetFaction:true,targetSelfFaction:true,attachmentPolicy:"seasons"}}),
  behavior({id:"enhancement.preeminence",enhancement:{attachTo:"any-in-play",requireHostType:"agenda",attachmentPolicy:"preeminence"}}),
  behavior({id:"enhancement.quarantine",enhancement:{attachTo:"any-in-play",hostControl:"any",allowNeutralizedHost:true,requireHostTypes:["character","fleet"],attachmentPolicy:"quarantine",maxCopiesInPlay:3}}),
  behavior({id:"event.heroic-aid",event:{influenceCost:0,target:"none",recoveryEvent:"heroic",recordEffects:true,ops:[{op:"recoveryEvent",kind:"heroic"}]}}),
  behavior({id:"event.not-dead-yet",event:{influenceCost:5,target:"none",recoveryEvent:"not-dead",recordEffects:true,ops:[{op:"recoveryEvent",kind:"not-dead"}]}}),
  behavior({id:"event.offer-a-position",event:{influenceCost:0,target:"none",recoveryEvent:"position",recordEffects:true,ops:[{op:"recoveryEvent",kind:"position"}]}}),
  behavior({id:"event.return-to-ideals",event:{influenceCost:0,target:"none",recoveryEvent:"ideals",rotateControlledCharacter:{ambassador:true},recordEffects:true,ops:[{op:"recoveryEvent",kind:"ideals"}]}}),
  behavior({id:"event.triple-cross",event:{influenceCost:0,target:"none",recoveryEvent:"triple",recordEffects:true,ops:[{op:"recoveryEvent",kind:"triple"}]}}),
  behavior({id:"event.breaching-pod",event:{influenceCost:2,target:"none",tacticalEvent:"breach",recordEffects:true,ops:[{op:"tacticalEvent",kind:"breach"}]}}),
  behavior({id:"event.hostile-reaction",event:{influenceCost:1,target:"none",tacticalEvent:"hostile",recordEffects:true,ops:[{op:"tacticalEvent",kind:"hostile"}]}}),
  behavior({id:"event.rampage",event:{influenceCost:3,target:"none",tacticalEvent:"rampage",recordEffects:true,ops:[{op:"tacticalEvent",kind:"rampage"}]}}),
  behavior({id:"event.lashing-out",event:{influenceCost:7,target:"none",tacticalEvent:"lashing",recordEffects:true,ops:[{op:"tacticalEvent",kind:"lashing"}]}}),
  behavior({id:"event.holo-dragon",event:{influenceCost:4,target:"none",tacticalEvent:"dragon",rotateControlledCharacter:{trait:"Techno-mage"},recordEffects:true,ops:[{op:"tacticalEvent",kind:"dragon"}]}}),
  behavior({id:"event.knowledge-of-shadows",event:{influenceCost:1,target:"none",marksRequired:1,requireFactionMarks:{mark:"shadow",amount:1},ops:[{op:"filteredDeckSearch",filter:"military-leadership-event",selection:"choose",count:1,reveal:true}]}}),
  behavior({id:"event.pestilence-famine-death",event:{influenceCost:3,target:"none",ops:[],modes:[{id:"search",label:"Retrieve the first card with Wife of Londo in its text",event:{influenceCost:3,target:"none",ops:[{op:"filteredDeckSearch",filter:"wife-text",selection:"first",count:1}]}},{id:"boost",label:"Boost a Wife of Londo for this turn",event:{influenceCost:3,target:"character",requireTargetTrait:"Wife of Londo",recordEffects:true,ops:[{op:"wifeDestinyBoost"}]}}]}}),
  behavior({id:"character.jacob-redway",character:{activated:{specialistAction:"jacob",rotate:true,requireSourceTrait:"Senator",rotateNamedCost:{trait:"Senator",type:"character"},target:"controlled-character",targetPrintedRace:"Human",validateTargets:true,ops:[]}}}),
  behavior({id:"character.blaylock",character:{readyMageAfterAction:true}}),
  behavior({id:"character.dagool",character:{activated:{specialistAction:"dagool",rotate:true,target:"controlled-character",validateTargets:true,ops:[]}}}),
  behavior({id:"character.soldier-of-darkness",character:{cannotInnerCircle:true,specialAttack:{ability:"target-highest",targetFleets:true,discardHand:3}}}),
  behavior({id:"enhancement.doomsday-weapon",enhancement:{attachTo:"character",hostControl:"any",hostPrintedPsiMinimum:15,hostRaces:["Neutral","Vorlon"],hostTool:"doomsday"}}),
  behavior({id:"character.anna-sheridan",character:{sponsorMarksRequired:{mark:"shadow",amount:3},leadOnlyFleetRace:"Shadow",targetSheridan:true,activated:{rotate:true,target:"character",validateTargets:true,sustainedBoost:{kind:"sheridan-marks",whileRotated:true},ops:[]}}}),
  behavior({id:"character.lyta-released",character:{mustReplaceNamed:["Lyta Empowered"],canReplaceNamed:["Lyta Empowered"],transferAllReplacementAttachments:true,protectNeutralPsiSupporters:true,doubleAttachedPsiBonuses:true}}),
  behavior({id:"character.sheridan-starkiller",character:{namedSuccessor:{name:"John Sheridan",cost:10,transferAllAttachments:true,transferMarks:true},starkillerRetaliation:true}}),
  behavior({id:"enhancement.defensive-tactics",enhancement:{attachTo:"character",hostControl:"any",defensiveLeadership:true}}),
  behavior({id:"enhancement.quick-to-anger",enhancement:{targetFaction:true,targetSelfFaction:true,magePolicy:"quick-anger"}}),
  behavior({id:"character.alwyn",character:{demoteAboveUnrestOne:true,activated:{specialistAction:"alwyn",rotate:true,target:"fleet",fleetTargetAnyFaction:true,validateTargets:true,ops:[]}}}),
  behavior({id:"character.justin",character:{sponsorMarksRequired:{mark:"shadow",amount:8},forbidLostAftermathsOnOwnConflicts:true,activated:{specialistAction:"justin",rotate:true,target:"any-in-play",validateTargets:true,ops:[]}}}),
  behavior({id:"character.master-darkness",maxControlledCopies:1,character:{activated:{specialistAction:"darkness",rotate:true,target:"any-in-play",validateTargets:true,ops:[]}}}),
  behavior({id:"character.nug-ulg",character:{destinyOnBabylon4Win:true,retrievalAction:{from:"deck",filter:"babylon4-text",selection:"first"}}}),
  behavior({id:"character.suarez",character:{activated:{specialistAction:"suarez",rotate:true,target:"group",validateTargets:true,ops:[]}}}),
  behavior({id:"conflict.campaign-support",conflict:{rankedResolution:"campaign",conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,war:false,automaticOpposition:0,multiSide:true,chooseSupportedSide:true,onWin:[]}}),
  behavior({id:"conflict.forced-down",conflict:{rankedResolution:"forced-down",conflictType:"military",resolveFirst:false,rewardMargin:null,war:false,automaticOpposition:0,multiSide:true,chooseSupportedSide:true,onWin:[],targetlessMilitary:true}}),
  behavior({id:"conflict.feeder",conflict:{rankedResolution:"feeder",conflictType:"intrigue",resolveFirst:false,rewardMargin:null,war:false,automaticOpposition:0,multiSide:true,chooseSupportedSide:true,onWin:[]}}),
  behavior({id:"conflict.terrorist-bombings",conflict:{rankedResolution:"bombings",conflictType:"intrigue",resolveFirst:false,rewardMargin:null,war:false,automaticOpposition:0,multiSide:true,chooseSupportedSide:true,onWin:[]}}),
  behavior({id:"conflict.wheel-fire",conflict:{rankedResolution:"wheel",conflictType:"untyped",resolveFirst:false,rewardMargin:null,war:false,automaticOpposition:0,multiSide:true,chooseSupportedSide:true,onWin:[],chooseAlternateParticipation:true,allowAlternateParticipation:["diplomacy","intrigue","psi","leadership","military"]}}),
  behavior({"id":"event.change-of-plans","event":{"influenceCost":0,"target":"conflict","recordEffects":true,"ops":[{"op":"conflictModifier","kind":"change"}],"conflictModifier":"change"}}),
  behavior({"id":"event.we-cant-allow-that","event":{"influenceCost":2,"target":"conflict","recordEffects":true,"ops":[{"op":"conflictModifier","kind":"allow"}],"conflictModifier":"allow"}}),
  behavior({"id":"event.at-any-cost","event":{"influenceCost":6,"target":"none","recordEffects":true,"ops":[{"op":"participantTactic","kind":"cost"}],"participantTactic":"cost"}}),
  behavior({"id":"event.marked-out","event":{"influenceCost":5,"target":"none","recordEffects":true,"ops":[{"op":"participantTactic","kind":"marked"}],"participantTactic":"marked"}}),
  behavior({"id":"event.predestination","event":{"influenceCost":0,"target":"none","recordEffects":true,"ops":[{"op":"participantTactic","kind":"predest"}],"participantTactic":"predest"}}),
  behavior({"id":"event.aint-i-a-stinker","event":{"influenceCost":3,"target":"faction","recordEffects":true,"factionEvent":"stinker","ops":[{"op":"factionEvent","kind":"stinker"}],"irreversibleEffectReason":"Ain't I a Stinker? cannot be reversed (printed text).","allowSelfFactionTarget":true}}),
  behavior({"id":"event.all-in-the-cards","event":{"influenceCost":5,"target":"none","recordEffects":true,"factionEvent":"all-cards","ops":[{"op":"factionEvent","kind":"all-cards"}],"forbidOpening":true}}),
  behavior({"id":"event.delegate-authority","event":{"influenceCost":0,"target":"none","recordEffects":true,"factionEvent":"delegate","ops":[{"op":"factionEvent","kind":"delegate"}],"rotateControlledCharacter":{"ambassador":true},"effectTextCost":"delegate"}}),
  behavior({"id":"event.resigned-to-his-fate","event":{"influenceCost":1,"target":"character","recordEffects":true,"factionEvent":"resigned","ops":[{"op":"factionEvent","kind":"resigned"}],"rotateControlledCharacter":{"ambassador":true},"effectTextCost":"resigned"}}),
  behavior({"id":"event.destiny-fulfilled","event":{"influenceCost":1,"target":"none","recordEffects":true,"factionEvent":"destiny","ops":[{"op":"factionEvent","kind":"destiny"}],"modes":[{"id":"0","label":"Ambassador bonus (1 influence)","event":{"influenceCost":1,"target":"none","recordEffects":true,"factionEvent":"destiny","ops":[{"op":"factionEvent","kind":"destiny"}],"destinyMode":0,"effectTextCost":"destiny"}},{"id":"5","label":"All characters this turn (6 influence)","event":{"influenceCost":1,"target":"none","recordEffects":true,"factionEvent":"destiny","ops":[{"op":"factionEvent","kind":"destiny"}],"destinyMode":5,"effectTextCost":"destiny"}},{"id":"10","label":"Permanent ambassador enhancement (11 influence)","event":{"influenceCost":1,"target":"none","recordEffects":true,"factionEvent":"destiny","ops":[{"op":"factionEvent","kind":"destiny"}],"destinyMode":10,"effectTextCost":"destiny"}}]},"enhancement":{"attachTo":"character","hostAllAbilitiesPerMark":{"mark":"destiny","amount":1}}}),
  behavior({"id":"event.charting-the-course","event":{"influenceCost":6,"target":"none","recordEffects":true,"entryPolicyEvent":"chart","ops":[{"op":"entryPolicyEvent","kind":"chart"}],"rotateControlledCharacter":{"ambassador":true},"irreversibleEffectReason":"The deck search and shuffle cannot be reversed (REV01)."}}),
  behavior({"id":"event.working-together","event":{"influenceCost":0,"target":"none","recordEffects":true,"entryPolicyEvent":"working","ops":[{"op":"entryPolicyEvent","kind":"working"}]}}),
  behavior({"id":"event.circle-is-joined","event":{"influenceCost":13,"target":"none","recordEffects":true,"entryPolicyEvent":"circle","ops":[{"op":"entryPolicyEvent","kind":"circle"}]}}),
  behavior({"id":"event.duel-to-the-death","event":{"influenceCost":0,"target":"conflict","recordEffects":true,"conflictModifier":"duel","ops":[{"op":"conflictModifier","kind":"duel"}]}}),
  behavior({"id":"character.captain-sheridan-opening","character":{"openingExtraCards":1,"assumesSinclairReplacement":true,"namedSuccessor":{"name":"John Sheridan","cost":10,"transferAllAttachments":true,"transferMarks":true}}}),
  behavior({"id":"event.accommodations","event":{"influenceCost":3,"target":"conflict","conflictModifier":"accommodations","ops":[{"op":"conflictModifier","kind":"accommodations"}],"recordEffects":true,"firstActionOnly":true}}),
  behavior({"id":"event.battle-momentum","event":{"influenceCost":1,"target":"conflict","conflictModifier":"momentum","ops":[{"op":"conflictModifier","kind":"momentum"}],"recordEffects":true}}),
  behavior({"id":"event.holo-demons","event":{"influenceCost":4,"target":"conflict","conflictModifier":"demons","ops":[{"op":"conflictModifier","kind":"demons"}],"recordEffects":true,"rotateControlledCharacter":{"trait":"Techno-mage"}}}),
  behavior({"id":"event.right-makes-might","event":{"influenceCost":4,"target":"conflict","conflictModifier":"right","ops":[{"op":"conflictModifier","kind":"right"}],"recordEffects":true}}),
  behavior({"id":"event.strange-happenings","event":{"influenceCost":0,"target":"conflict","conflictModifier":"strange","ops":[{"op":"conflictModifier","kind":"strange"}],"recordEffects":true,"irreversibleEffectReason":"Strange Happenings cannot be reversed (printed text)."}}),
  behavior({"id":"event.for-good-of-all","event":{"entryEconomy":"good","influenceCost":0,"target":"none","recordEffects":true,"ops":[{"op":"entryEconomy","kind":"good"}]}}),
  behavior({"id":"event.liberating-resources","event":{"entryEconomy":"liberating","influenceCost":0,"target":"faction","recordEffects":true,"ops":[{"op":"entryEconomy","kind":"liberating"}],"allowSelfFactionTarget":true}}),
  behavior({"id":"event.business-success","event":{"entryEconomy":"business","influenceCost":0,"target":"none","recordEffects":true,"ops":[{"op":"entryEconomy","kind":"business"}]}}),
  behavior({"id":"event.important-visitor","event":{"entryEconomy":"visitor","influenceCost":5,"target":"none","recordEffects":true,"ops":[{"op":"entryEconomy","kind":"visitor"}]}}),
  behavior({"id":"event.knowledge-soul","event":{"entryEconomy":"soul","influenceCost":0,"target":"none","recordEffects":true,"ops":[{"op":"entryEconomy","kind":"soul"}],"rotateControlledCharacter":{"soulHunter":true}}}),
  behavior({"id":"character.delenn-transformer","character":{"transformerSearch":true,"chrysalisWaiver":true,"activated":{"rotate":true,"target":"none","validateTargets":true,"ops":[{"op":"transformerSearch"}]}}}),
  behavior({"id":"character.delenn-transformed","character":{"chrysalisRequired":true,"canReplaceNamed":["Delenn"],"transferReplacementAttachments":true,"replacementAttachmentTypes":["enhancement","aftermath"],"foreignCharacterSponsorDiscount":2}}),
  behavior({"id":"event.chrysalis","event":{"chrysalis":true,"influenceCost":0,"target":"none","requireFactionMarks":{"mark":"vorlon","amount":2},"rotateControlledCharacter":{"name":"Delenn"},"irreversibleEffectReason":"Chrysalis replaces and removes a character (R2:p19:e2,p81:e12).","ops":[{"op":"chrysalis"}]}}),
  behavior({"id":"character.gkar-four-cards","character":{"openingExtraCards":1,"replacementDiscardCost":4}}),
  behavior({"id":"character.apriori-flentak-nix","character":{"resistancePerControlledFleetName":"Marata Fleet","aftermathEntry":{"trait":"Explorer","minimumInfluence":10}}}),
  behavior({id:"fixture.economy.return-marks",character:{replaceEntryOnly:true,sponsorMarksRequired:{mark:"shadow",amount:3},entryFactionMarksRequired:{mark:"shadow",amount:3}}}),
  behavior({id:"fixture.assembly.replacement-marks",character:{mustReplaceNamed:["Prototype"],replaceEntryOnly:true,sponsorMarksRequired:{mark:"shadow",amount:3},entryFactionMarksRequired:{mark:"shadow",amount:3}}}),
  behavior({"id":"event.convene-grey-council","event":{"assembly":"council","influenceCost":1,"target":"none","recordEffects":true,"ops":[{"op":"assemblyEvent","kind":"council"}]}}),
  behavior({"id":"event.desperate-measures","event":{"assembly":"desperate","influenceCost":8,"target":"none","recordEffects":true,"ops":[{"op":"assemblyEvent","kind":"desperate"}],"irreversibleEffectReason":"Removing a card from the game cannot be reversed (R2:p2:e2)."}}),
  behavior({"id":"event.liquidating-assets","event":{"assembly":"assets","influenceCost":0,"target":"none","recordEffects":true,"ops":[{"op":"assemblyEvent","kind":"assets"}]}}),
  behavior({"id":"event.rebirth-ceremony","event":{"assembly":"rebirth","influenceCost":3,"target":"none","recordEffects":true,"ops":[{"op":"assemblyEvent","kind":"rebirth"}]}}),
  behavior({"id":"event.unexpected-return","event":{"assembly":"return","influenceCost":5,"target":"none","recordEffects":true,"ops":[{"op":"assemblyEvent","kind":"return"}],"irrevocable":true}}),
  behavior({"id":"conflict.call-their-bluff","conflict":{"conference":"bluff","conflictType":"intrigue","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"discardUnlessConverted":true}}),
  behavior({"id":"conflict.grassroots-support","conflict":{"conference":"grassroots","conflictType":"diplomacy","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"discardUnlessConverted":true,"targetLocation":{"otherController":true,"loyaltyRaceMatchActor":true,"sameRaceController":true},"validateTargetEntries":true}}),
  behavior({"id":"conflict.mars-conference","conflict":{"conference":"mars","conflictType":"diplomacy","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"discardUnlessConverted":true,"allowAlternateOpposition":["intrigue"]}}),
  behavior({"id":"event.growing-distrust","event":{"influenceCost":4,"target":"conflict","recordEffects":true,"requireOpposableConflict":true,"ops":[{"op":"growingDistrust"}]}}),
  behavior({"id":"event.pushed-to-war","event":{"influenceCost":4,"target":"faction","recordEffects":true,"pushedToWar":true,"ops":[{"op":"pushedWar"}]}}),
  behavior({"id":"conflict.hello-old-friend","conflict":{"searchOutcome":"friend","oncePerPlayerGame":true,"conflictType":"diplomacy","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[{"op":"convertConflict","cardType":"aftermath","target":"faction","subtypes":["Won"]}]}}),
  behavior({"id":"conflict.illegal-raid","conflict":{"searchOutcome":"raid","conflictType":"intrigue","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[]}}),
  behavior({"id":"conflict.ulterior-motives","conflict":{"searchOutcome":"motives","conflictType":"intrigue","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"targetFaction":{"otherFaction":true,"excludeDrakh":true}}}),
  behavior({"id":"conflict.planet-wide-unrest","conflict":{"searchOutcome":"unrest","conflictType":"intrigue","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"targetLocation":{"otherController":true},"validateTargetEntries":true}}),
  behavior({"id":"conflict.good-press","conflict":{"searchOutcome":"press","conflictType":"diplomacy","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[]}}),
  behavior({"id":"conflict.agitation","conflict":{"civicOutcome":"agitation","conflictType":"diplomacy","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[]}}),
  behavior({"id":"conflict.destroy-the-opposition","conflict":{"civicOutcome":"opposition","conflictType":"diplomacy","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[]}}),
  behavior({"id":"conflict.euphrates-treaty","conflict":{"civicOutcome":"euphrates","conflictType":"diplomacy","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[]}}),
  behavior({"id":"conflict.proof-of-genocide","conflict":{"civicOutcome":"genocide","conflictType":"diplomacy","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"chooseAlternateParticipation":true,"allowAlternateParticipation":["intrigue"]}}),
  behavior({"id":"conflict.tomorrows-children","conflict":{"civicOutcome":"children","conflictType":"diplomacy","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[]}}),
  behavior({"id":"conflict.carve-up-the-galaxy","conflict":{"targetlessMilitary":true,"settlement":"carve","conflictType":"military","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"printedInfluenceOnly":true}}),
  behavior({"id":"conflict.dont-you-trust-me","conflict":{"settlement":"trust","conflictType":"diplomacy","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"printedInfluenceOnly":true}}),
  behavior({"id":"conflict.partnership-for-peace","conflict":{"settlement":"partnership","conflictType":"diplomacy","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"targetFaction":{"otherFaction":true},"validateTargetEntries":true}}),
  behavior({"id":"conflict.delay-the-war","conflict":{"settlement":"delay","conflictType":"untyped","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"chooseAlternateParticipation":true,"allowAlternateParticipation":["diplomacy","intrigue","psi","leadership","military"]}}),
  behavior({"id":"conflict.final-destiny","conflict":{"settlement":"destiny","conflictType":"untyped","resolveFirst":false,"rewardMargin":null,"multiSide":false,"war":false,"automaticOpposition":0,"onWin":[],"chooseAlternateParticipation":true,"allowAlternateParticipation":["diplomacy","intrigue","psi","leadership","military"],"participantResolutionCap":5}}),
  behavior({id:"conflict.hole-in-your-mind",conflict:{targetConversion:"hole",discardUnlessConverted:true,conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetCharacter:{supporting:false},onWin:[{op:"convertConflict",cardType:"aftermath",target:"conflict-target",subtypes:[],minimumMargin:5}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[]}}),
  behavior({id:"conflict.penultimate-revenge",conflict:{targetConversion:"revenge",discardUnlessConverted:true,conflictType:"untyped",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetCharacter:{supporting:false,notAmbassador:true,limited:true},chooseAlternateParticipation:true,onWin:[{op:"convertConflict",cardType:"aftermath",target:"conflict-target",subtypes:[]}]},aftermath:{conflictConversionOnly:true,removeHostWhenNeutralized:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[]}}),
  behavior({id:"conflict.psi-suppressors",conflict:{targetConversion:"suppressors",discardUnlessConverted:true,conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetCharacter:{supporting:false,positivePsi:true},onWin:[{op:"convertConflict",cardType:"aftermath",target:"conflict-target",subtypes:[]}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[],activated:{hostPsiSuppression:true,requireConvertedType:"aftermath",rotate:false,allowRotated:true,target:"conflict",validateTargets:true,ops:[]}}}),
  behavior({id:"conflict.temptations",conflict:{targetConversion:"temptations",discardUnlessConverted:true,conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetCharacter:{supporting:true},onWin:[{op:"convertConflict",cardType:"enhancement",target:"conflict-target",subtypes:["Character"],minimumMargin:5}]},enhancement:{attachTo:"character",hostControl:"any",hostPrintedCostUpkeep:true,discardOnHostPromotion:true}}),
  behavior({id:"conflict.theyre-killing-us",conflict:{discardUnlessConverted:true,conflictType:"military",targetlessMilitary:true,resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"convertConflict",cardType:"aftermath",target:"faction",subtypes:["Won"]}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[],activated:{sponsorShadowWarCard:true,requireConvertedType:"aftermath",requireFactionEnhancement:true,rotate:false,allowRotated:true,target:"none",validateTargets:true,ops:[]}}}),
  behavior({id:"aftermath.led-astray-no-more",aftermath:{ledAstray:true,needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"initiator-agenda",validateTargetEntries:true,remainsInPlay:true,uniquePerHost:true,ops:[]}}),
  behavior({id:"aftermath.cultural-connections",aftermath:{culturalConnections:true,needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"own-ambassador",validateTargetEntries:true,remainsInPlay:true,uniquePerHost:true,ops:[]}}),
  behavior({id:"aftermath.friendless-forgotten",aftermath:{friendlessForgotten:true,needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"initiator-agenda",validateTargetEntries:true,remainsInPlay:true,uniquePerHost:true,ops:[]}}),
  behavior({id:"aftermath.valens-war",aftermath:{valensWar:true,needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"initiator-faction",factionAftermath:true,requireConflictIsBabylon4:true,validateTargetEntries:true,remainsInPlay:true,ops:[]}}),
  behavior({id:"conflict.extreme-sanction",conflict:{resolutionPolicy:"sanction",conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onInitiateAmbassadorMarks:{mark:"doom",amount:1},targetCharacter:{supporting:true,otherController:true,notAmbassador:true},validateTargetEntries:true,onWin:[]}}),
  behavior({id:"fixture.character.shadow-war-sponsor",character:{sponsorDuringShadowWar:true,cannotPromote:true}}),
  behavior({id:"fixture.agenda.blank-protected",agenda:{hidden:false,major:false,blocksStandardVictory:false,cannotBeBlanked:true}}),
  behavior({id:"enhancement.ranger-training",enhancement:{inherentTraits:["Ranger"],attachTo:"location",nonHomeworldHost:true,activated:{policyAction:"ranger-training",rotate:false,allowRotated:true,influenceCost:10,target:"controlled-character",rotateTargetCost:true,validateTargets:true,ops:[{op:"addMark",mark:"vorlon",amount:1},{op:"grantTrait",trait:"Ranger"}]}}}),
  behavior({id:"enhancement.you-have-a-destiny",enhancement:{activated:{policyAction:"destiny",rotate:true,target:"character-or-fleet",fleetTargetAnyFaction:true,validateTargets:true,ops:[]}}}),
  behavior({id:"enhancement.racial-cooperation",enhancement:{targetFaction:true,targetSelfFaction:true,activated:{policyAction:"racial-cooperation",anyPlayer:true,rotate:false,allowRotated:true,target:"faction",validateTargets:true,ops:[]}}}),
  behavior({id:"enhancement.underground-resistance",enhancement:{attachTo:"location",hostControl:"any",undergroundResistance:true}}),
  behavior({id:"group.ranger-strike-team",group:{activated:{policyAction:"ranger-strike",rotate:false,allowRotated:true,target:"fleet",rotateTargetCost:true,validateTargets:true,ops:[]}}}),
  behavior({id:"enhancement.calling-the-shots",enhancement:{targetFaction:true,callingShots:true}}),
  behavior({id:"enhancement.corporations-go-on",enhancement:{targetFaction:true,targetSelfFaction:true,corporationsGoOn:true}}),
  behavior({id:"enhancement.incentives",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,uniquePerHost:true,incentives:true}}),
  behavior({id:"enhancement.personal-crusade",enhancement:{attachTo:"character",hostControl:"any",uniquePerHost:true,personalCrusade:true}}),
  behavior({id:"enhancement.propaganda",enhancement:{targetFaction:true,targetSelfFaction:true,propaganda:true}}),
  behavior({id:"aftermath.black-rose-killer",aftermath:{needsWon:true,needsParticipant:true,anyPlayerMayPlay:true,needsSupported:false,conflictTypes:["psi"],immediate:false,useSelectedFilter:false,validateTargetEntries:true,ops:[],target:"any-participant",participantTypes:["character"],allowParticipantLeaders:true,requireTargetOwnController:true,remainsInPlay:true,uniquePerHost:true,roseKiller:true}}),
  behavior({id:"aftermath.left-vulnerable",aftermath:{needsWon:false,anyPlayerMayPlay:true,needsSupported:false,conflictTypes:["diplomacy"],immediate:false,useSelectedFilter:false,validateTargetEntries:true,ops:[],needsParticipant:false,target:"any-ambassador",simpleAmbassadorTarget:true,remainsInPlay:true,uniquePerHost:true,vulnerableAmbassador:true}}),
  behavior({id:"aftermath.red-tape",aftermath:{anyPlayerMayPlay:true,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,validateTargetEntries:true,needsWon:false,needsParticipant:false,target:"initiator-faction",immediatePerTarget:true,redTape:true,ops:[{op:"turnRule",kind:"no-draws"}]}}),
  behavior({id:"aftermath.sanctuary",aftermath:{needsParticipant:true,anyPlayerMayPlay:true,needsSupported:false,immediate:false,useSelectedFilter:false,validateTargetEntries:true,ops:[],needsWon:true,conflictTypes:["military"],requireWar:true,requireConflictTargetsActor:true,target:"own-ambassador",remainsInPlay:true,uniquePerHost:true,sanctuary:true}}),
  behavior({id:"aftermath.unauthorized-scan",aftermath:{needsWon:null,needsParticipant:true,anyPlayerMayPlay:true,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,validateTargetEntries:true,ops:[],target:"any-participant",participantTypes:["character"],allowParticipantLeaders:true,immediatePerTarget:true,unauthorizedScan:true}}),
  behavior({id:"conflict.consolidated-position",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,discardUnlessConverted:true,participationRequireInitiatorRace:true,chooseAlternateParticipation:true,onWin:[{op:"convertConflict",cardType:"aftermath",target:"ambassador",subtypes:[],uncontested:true,supportPerUnrest:5}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[],ambassadorOnlyAttachment:true,blocksOtherPlayersAftermaths:true}}),
  behavior({id:"conflict.far-reaching-schemes",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,discardUnlessConverted:true,requireControlledCharacters:{trait:"Techno-mage",minimum:3},supportOnlyTrait:"Techno-mage",onWin:[{op:"convertConflict",cardType:"enhancement",target:"faction",subtypes:["Faction"]}]},enhancement:{activated:{requireConvertedType:"enhancement",requireFactionEnhancement:true,rotate:false,allowRotated:true,discardSelf:true,target:"faction",validateTargets:true,ops:[{op:"discardHalfTargetHand"}]}}}),
  behavior({id:"conflict.perpetual-conflict",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,discardUnlessConverted:true,requireFactionMarks:{mark:"shadow",amount:2},onWin:[{op:"convertConflict",cardType:"enhancement",target:"faction",subtypes:["Faction"]}]},enhancement:{extraWarAfterCardConflict:true}}),
  behavior({id:"conflict.record-returns",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,discardUnlessConverted:true,rotateCharacterToInitiate:"Corporate",forbidConvertedNameInPlay:"Record Returns",supportOnlyTrait:"Corporate",supportOnlyCharacters:true,onWin:[{op:"convertConflict",cardType:"enhancement",target:"faction",subtypes:["Faction"]}]},enhancement:{beginningRatingAllowance:2}}),
  behavior({id:"conflict.reign-of-terror",conflict:{conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,discardUnlessConverted:true,onWin:[{op:"drawCards",amount:2},{op:"convertConflict",cardType:"aftermath",target:"faction",subtypes:[]}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[],expulsionImmunity:true,generatedDiscardConflict:{type:"military",automaticOpposition:0}}}),
  behavior({id:"conflict.death-of-kosh",conflict:{unrestrictedParticipation:true,conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,deathOfKosh:true,chooseAlternateParticipation:true,allowAlternateParticipation:["psi"],validateTargetEntries:true,targetAnyInPlay:true,targetAssetTypes:["character","group"],onWin:[{op:"removeFromGame"}]}}),
  behavior({id:"conflict.dogfight",conflict:{unrestrictedParticipation:true,conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetedResolution:"dogfight",discardUnlessConverted:true},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[]}}),
  behavior({id:"conflict.seeing-shadows",conflict:{unrestrictedParticipation:true,conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetedResolution:"seeing-shadows",chooseAlternateParticipation:true,allowAlternateParticipation:["psi"],validateTargetEntries:true,targetFaction:{otherFaction:true,requireFactionMarks:{mark:"shadow",amount:1}},onWin:[{op:"loseShadowInfluence",amount:1}]}}),
  behavior({id:"conflict.serendipity",conflict:{unrestrictedParticipation:true,conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetedResolution:"serendipity",validateTargetEntries:true,targetCharacter:{supporting:false,notAmbassador:true,otherController:true},onWin:[{op:"drawCards",amount:2}]}}),
  behavior({id:"conflict.trial-by-fire",conflict:{unrestrictedParticipation:true,conflictType:"leadership",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetedResolution:"trial-fire",validateTargetEntries:true,targetAgenda:{otherController:true,requireNonMajor:true,excludeDrakh:true}}}),
  behavior({id:"conflict.arrest-dissidents",conflict:{resolutionPackage:"arrest-dissidents",conflictType:"military",resolveFirst:false,rewardMargin:null,war:false,automaticOpposition:0,multiSide:false,targetlessMilitary:true,onWin:[]}}),
  behavior({id:"conflict.complete-support",conflict:{resolutionPackage:"complete-support",conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,war:false,automaticOpposition:0,multiSide:false,onWin:[]}}),
  behavior({id:"conflict.micro-helper",conflict:{resolutionPackage:"micro-helper",conflictType:"untyped",resolveFirst:false,rewardMargin:null,war:false,automaticOpposition:0,multiSide:true,chooseSupportedSide:true,allowAlternateParticipation:["diplomacy","intrigue"],chooseAlternateParticipation:true,onWin:[]}}),
  behavior({id:"conflict.make-angry",conflict:{resolutionPackage:"make-angry",conflictType:"psi",resolveFirst:false,rewardMargin:null,war:false,automaticOpposition:0,multiSide:false,targetAnyRace:true,onWin:[]}}),
  behavior({id:"conflict.stop-hostilities",conflict:{resolutionPackage:"stop-hostilities",conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,war:false,automaticOpposition:0,multiSide:false,pairTarget:"war",onWin:[]}}),
  behavior({id:"event.above-it-all",event:{participationEvent:"above-it-all",selection:"above-it-all",influenceCost:0,target:"none",staysUntilEndOfTurn:true,recordEffects:true,ops:[]}}),
  behavior({id:"event.between-you-and-the-abyss",event:{participationEvent:"abyss",effectTextCost:"nightwatch-corps",influenceCost:0,target:"none",staysUntilEndOfTurn:true,recordEffects:true,ops:[]}}),
  behavior({id:"event.sacrifice-play",event:{participationEvent:"sacrifice-play",influenceCost:1,target:"character",staysUntilEndOfTurn:true,recordEffects:true,ops:[]}}),
  behavior({id:"event.to-fight-legends",event:{participationEvent:"fight-legends",influenceCost:0,target:"controlled-character",purgeMarkCost:"destiny",staysUntilEndOfTurn:true,recordEffects:true,ops:[]}}),
  behavior({id:"event.vip-involvement",event:{participationEvent:"vip",influenceCost:9,target:"conflict",requireOpposableConflict:true,staysUntilEndOfTurn:true,recordEffects:true,ops:[]}}),
  behavior({id:"event.fireball",event:{damageEvent:"fireball",influenceCost:0,target:"character",chooseInfluence:"fireball",recordEffects:true,ops:[]}}),
  behavior({id:"event.junk-food",event:{damageEvent:"junk-food",staysUntilEndOfTurn:true,influenceCost:1,target:"character",recordEffects:true,ops:[]}}),
  behavior({id:"event.tactical-nuke",event:{damageEvent:"tactical-nuke",influenceCost:5,target:"fleet",forbidActorRace:"Minbari",recordEffects:true,ops:[]}}),
  behavior({id:"event.kill-them-all",event:{damageEvent:"kill-them-all",influenceCost:0,target:"fleet",rotateControlledCharacter:{},rotationSelectionOnly:true,recordEffects:true,ops:[]}}),
  behavior({id:"event.chosen-ones",event:{damageEvent:"chosen-ones",influenceCost:5,target:"character",forbidActorRace:"Narn",rotateControlledCharacter:{},rotationSelectionOnly:true,recordEffects:true,ops:[]}}),
  behavior({id:"event.brevari",event:{influenceCost:5,target:"character",recordEffects:true,ops:[{op:"raceDrink",boostRace:"Centauri",damageRace:"Narn",nonzeroOnly:true}]}}),
  behavior({id:"event.flarn",event:{influenceCost:5,target:"character",recordEffects:true,ops:[{op:"raceDrink",boostRace:"Minbari",damageRace:"Narn",additionalDamageRace:"Centauri",humanRotate:true}]}}),
  behavior({id:"event.power-play",event:{influenceCost:0,target:"controlled-character",racialChoice:"power-play",recordEffects:true,ops:[{op:"racialEvent",kind:"power-play"}]}}),
  behavior({id:"event.you-know-my-reputation",event:{influenceCost:1,target:"none",racialChoice:"reputation",recordEffects:true,ops:[{op:"racialEvent",kind:"reputation"}]}}),
  behavior({id:"event.wisdom-of-gquan",event:{influenceCost:4,target:"none",forbidActorMarks:["shadow"],recordEffects:true,ops:[{op:"racialEvent",kind:"wisdom"}]}}),
  behavior({id:"event.my-hands-are-tied",event:{influenceCost:5,target:"faction",allowSelfFactionTarget:true,recordEffects:true,ops:[{op:"participationPolicy",kind:"own-conflicts",requireInitiated:true}]}}),
  behavior({id:"conflict.blackmail",conflict:{conflictType:"psi",resolveFirst:false,rewardMargin:5,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetCharacter:{supporting:false,notAmbassador:true},allowAlternateOpposition:["intrigue"],chooseAlternateParticipation:true,verdict:"blackmail"}}),
  behavior({id:"conflict.disinformation",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,requireFactionMarks:{mark:"conspiracy",amount:2},validateTargetEntries:true,targetFaction:{otherFaction:false},offerTargetTension:true,verdict:"disinformation"}}),
  behavior({id:"conflict.question-authority",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetCharacter:{supporting:false,notAmbassador:true,innerCircle:true},targetHighestBaseAbility:true,onWin:[{op:"demoteReversibly"}]}}),
  behavior({id:"conflict.rally-the-people",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,requireFactionMarks:{mark:"destiny",amount:1},oncePerPlayerGame:true,originalRaceCharactersOnly:true,verdict:"rally"}}),
  behavior({id:"conflict.saber-rattling",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetFaction:{otherFaction:false},allowAlternateParticipation:["military"],chooseAlternateParticipation:true,verdict:"saber-rattling"}}),
  behavior({id:"conflict.order-maintained",conflict:{conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,requireFactionMarks:{mark:"vorlon",amount:3},gainVorlonInfluencePerWinMargin:10,onWin:[{op:"turnRule",kind:"military-elder-fleets-only",nextTurn:true}]}}),
  behavior({id:"conflict.prey-on-the-weak",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:true,war:false,automaticOpposition:0,chooseSupportedSide:true,rewardSupportExtremes:{gain:1,loss:1}}}),
  behavior({id:"conflict.pull-from-behind",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,requireUniqueLowestInfluenceAndPower:10,participationRequireInitiatorRace:true,onWin:[{op:"powerBonus",amount:1}]}}),
  behavior({id:"conflict.show-the-colors",conflict:{conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:true,war:false,automaticOpposition:0,chooseSupportedSide:true,attacksOnlyByWarFleets:true,rewardUniqueLeadingSideInfluence:2}}),
  behavior({id:"event.all-or-nothing",event:{influenceCost:1,target:"conflict",conflictType:"military",recordEffects:true,ops:[{op:"participationPolicy",kind:"leadership-risk"}]}}),
  behavior({id:"event.know-your-enemy",event:{influenceCost:1,target:"conflict",conflictType:"military",recordEffects:true,ops:[{op:"participationPolicy",kind:"racial-fleet-bonus"}]}}),
  behavior({id:"event.level-the-playing-field",event:{influenceCost:1,target:"character-or-fleet",recordEffects:true,ops:[{op:"participationPolicy",kind:"highest"}]}}),
  behavior({id:"event.not-our-concern",event:{influenceCost:5,target:"faction",allowSelfFactionTarget:true,minTargetUnrest:3,recordEffects:true,ops:[{op:"participationPolicy",kind:"own-conflicts"}]}}),
  behavior({id:"event.not-in-vain",event:{influenceCost:4,target:"character",recordEffects:true,ops:[{op:"participationPolicy",kind:"full-ability"}]}}),
  behavior({id:"character.shakat",character:{healingInfluencePerDamage:1}}),
  behavior({id:"event.medical-assistance",event:{influenceCost:1,target:"character",medicalAssistance:true,recordEffects:true,ops:[{op:"medicalAssistance"}]}}),
  behavior({id:"aftermath.futility",aftermath:{recoveryConstraint:"futility",uniquePerHost:true,requireTargetInitiatorFaction:true,needsWon:false,failedMarginAtLeast:10,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-participant",participantTypes:["character"],requireNotAmbassador:true,allowParticipantLeaders:true,validateTargetEntries:true,remainsInPlay:true,ops:[]}}),
  behavior({id:"aftermath.the-price-of-fame",aftermath:{recoveryConstraint:"fame",uniquePerHost:true,requireTargetInitiatorFaction:true,needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-participant",participantTypes:["character"],allowParticipantLeaders:true,validateTargetEntries:true,remainsInPlay:true,ops:[]}}),
  behavior({id:"aftermath.electron-incantation",aftermath:{recoveryConstraint:"incantation",uniquePerHost:true,settlement:"incantation",participantTypes:["character","fleet","location"],needsWon:null,needsParticipant:true,anyPlayerMayPlay:true,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-participant",allowParticipantLeaders:true,validateTargetEntries:true,remainsInPlay:true,ops:[]}}),
  behavior({id:"enhancement.babylon-5-unrest",enhancement:{global:true,babylonDrawLoss:1,generatedDiscardConflict:{type:"diplomacy",automaticOpposition:5}}}),
  behavior({id:"enhancement.commerce-raiding",enhancement:{global:true,suspendAllFreeTrade:true,directSponsorRatingBonus:1,generatedDiscardConflict:{type:"military",automaticOpposition:10}}}),
  behavior({id:"agenda.peace-in-our-time",agenda:{hidden:false,major:false,blocksStandardVictory:false,powerPerBabylonInfluence:3,activated:{rotate:false,allowRotated:true,target:"none",influenceCost:10,validateTargets:true,peaceTension:true,ops:[{op:"peaceTension"}]}}}),
  behavior({id:"agenda.power-politics",agenda:{hidden:false,major:false,blocksStandardVictory:false,ambassadorAbilityBonus:{ability:"diplomacy",amount:1},declarationConflict:{type:"diplomacy",cost:9,behaviorId:"conflict.power-politics-generated"}}}),
  behavior({id:"conflict.power-politics-generated",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:true,war:false,automaticOpposition:0,chooseSupportedSide:true,rewardUniqueLeadingSideInfluence:2,onWin:[]}}),
  behavior({id:"enhancement.seeking-knowledge",enhancement:{targetFaction:true,additionalConflictSource:"knowledge"}}),
  behavior({id:"conflict.printed-knowledge",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[]}}),
  behavior({id:"event.bloodied-but-unbowed",event:{influenceCost:0,target:"fleet",effectTextCost:"fleet-recovery",recordEffects:true,ops:[{op:"fleetRecovery"}]}}),
  behavior({id:"enhancement.fleet-support-base",enhancement:{attachTo:"location",activated:{rotate:true,target:"none",validateTargets:true,medicalService:"repair",ops:[{op:"medicalService",kind:"repair"}]}}}),
  behavior({id:"enhancement.healing-artifact",enhancement:{global:true,activated:{rotate:true,target:"none",validateTargets:true,medicalService:"artifact",ops:[{op:"medicalService",kind:"artifact"}]}}}),
  behavior({id:"character.lazarenn",character:{activated:{rotate:true,anyPlayer:true,otherPlayerInfluenceCost:5,target:"none",validateTargets:true,medicalService:"lazarenn",ops:[{op:"medicalService",kind:"lazarenn"}]}}}),
  behavior({id:"character.nhuk-vrek",character:{activated:{rotate:false,allowRotated:true,target:"none",validateTargets:true,medicalService:"nhuk",ops:[{op:"medicalService",kind:"nhuk"}]}}}),
  behavior({id:"aftermath.harvest-souls",aftermath:{...{needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,anyPlayerMayPlay:true,validateTargetEntries:true,ops:[]},immediatePerTarget:true,casualtySettlement:"harvest",target:"own-ambassador",needsParticipant:true,anyPlayerMayPlay:false}}),
  behavior({id:"aftermath.martyr",aftermath:{...{needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,anyPlayerMayPlay:true,validateTargetEntries:true,ops:[]},immediatePerTarget:true,casualtySettlement:"martyr",target:"none"}}),
  behavior({id:"aftermath.overwhelming-emotions",aftermath:{...{needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,anyPlayerMayPlay:true,validateTargetEntries:true,ops:[]},immediatePerTarget:true,casualtySettlement:"emotions",target:"any-participant",allowParticipantLeaders:true,participantTypes:["character"]}}),
  behavior({id:"aftermath.racial-hatred",aftermath:{...{needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,anyPlayerMayPlay:true,validateTargetEntries:true,ops:[]},casualtySettlement:"hatred",target:"any-faction",immediate:false,remainsInPlay:true,factionAftermath:true}}),
  behavior({id:"aftermath.renowned-victory",aftermath:{...{needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,anyPlayerMayPlay:true,validateTargetEntries:true,ops:[]},uniquePerHost:true,casualtySettlement:"renowned",target:"any-ambassador",hostGrantsPrintedMarks:true,needsWon:true,conflictTypes:["military"],immediate:false,remainsInPlay:true,anyPlayerMayPlay:true}}),
  behavior({id:"event.expendable",event:{influenceCost:1,target:"character",casualtyTreatment:"expendable",recordEffects:true,ops:[{op:"casualtyTreatment",kind:"expendable"}]}}),
  behavior({id:"event.subversion",event:{influenceCost:7,target:"none",casualtyTreatment:"subversion",recordEffects:true,ops:[{op:"casualtyTreatment",kind:"subversion"}]}}),
  behavior({id:"event.suicide-run",event:{influenceCost:0,target:"character",casualtyTreatment:"suicide",recordEffects:true,ops:[{op:"casualtyTreatment",kind:"suicide"}]}}),
  behavior({id:"event.they-are-not-for-you",event:{influenceCost:8,target:"character",casualtyTreatment:"not-for-you",recordEffects:true,ops:[{op:"casualtyTreatment",kind:"not-for-you"}]}}),
  behavior({id:"aftermath.permanent-wound",aftermath:{needsWon:null,needsParticipant:true,anyPlayerMayPlay:true,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-participant",participantTypes:["character"],validateTargetEntries:true,allowParticipantLeaders:true,requireTargetDamagedThisTurn:true,remainsInPlay:true,hostNormalDamageFloor:1,ops:[]}}),
  behavior({id:"group.civil-servants",group:{},discardResponse:{kind:"civil-servants"}}),
  behavior({id:"group.pakmara-lurkers",group:{},discardResponse:{kind:"lurkers"}}),
  behavior({id:"enhancement.salvage-yard",enhancement:{attachTo:"location"},discardResponse:{kind:"salvage"}}),
  behavior({id:"character.venlesh",character:{},discardResponse:{kind:"venlesh"}}),
  behavior({id:"aftermath.in-the-line-of-duty",aftermath:{lineOfDuty:true,needsWon:null,needsParticipant:true,anyPlayerMayPlay:true,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,target:"any-participant",validateTargetEntries:true,ops:[{op:"lineOfDutyRemoval"}]}}),
  behavior({id:"conflict.call-in-a-marker",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true},onWin:[{op:"controlNextCouncilVotes"}],winMarginOps:{atLeast:10,ops:[{op:"gainInfluence",amount:1}]}}}),
  behavior({id:"event.armistice",event:{influenceCost:0,target:"none",rotateAmbassadorCost:true,recordEffects:true,politicalIntervention:"armistice",ops:[{op:"politicalEvent",kind:"armistice"}]}}),
  behavior({id:"event.truce",event:{influenceCost:0,target:"none",recordEffects:true,politicalIntervention:"truce",ops:[{op:"politicalEvent",kind:"truce"}]}}),
  behavior({id:"event.war-by-popular-decree",event:{influenceCost:5,target:"none",recordEffects:true,politicalIntervention:"popular-war",ops:[{op:"politicalEvent",kind:"popular-war"}]}}),
  behavior({id:"event.fray-at-the-edges",event:{influenceCost:8,target:"none",requireFactionMarks:{mark:"shadow",amount:4},recordEffects:true,politicalIntervention:"skip-ready",ops:[{op:"politicalEvent",kind:"skip-ready"}]}}),
  behavior({id:"conflict.cease-fire",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true},onWin:[{op:"warDiplomacy",kind:"cease-fire"}]}}),
  behavior({id:"conflict.severed-ties",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,requireFactionMarks:{mark:"shadow",amount:3},pairTarget:"any",onWin:[{op:"warDiplomacy",kind:"sever"}]}}),
  behavior({id:"conflict.war-protesters",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,pairTarget:"war",onWin:[{op:"warDiplomacy",kind:"war-cost"}]}}),
  behavior({id:"conflict.peacekeeping",conflict:{conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,pairTarget:"end-war",supportBabylonHalf:true,onWin:[{op:"warDiplomacy",kind:"peace-win"}],onLose:[{op:"loseInfluence",amount:2},{op:"loseBabylonInfluence",amount:2}]}}),
  behavior({id:"aftermath.negotiated-surrender",aftermath:{warSurrender:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:["military"],immediate:true,useSelectedFilter:false,target:"none",anyPlayerMayPlay:true,validateTargetEntries:true,ops:[{op:"warDiplomacy",kind:"surrender"}]}}),
  behavior({id:"conflict.annex-neutral-world",conflict:{conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetlessMilitary:true,participantTensionOffer:true,onWin:[{op:"gainInfluence",amount:1}],winMarginOps:{atLeast:10,ops:[{op:"gainInfluence",amount:1}]}}}),
  behavior({id:"conflict.blind-the-watchers",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,requireFactionMarks:{mark:"shadow",amount:1},chooseAlternateParticipation:true,allowAlternateParticipation:["military"],targetAnyInPlay:true,targetAssetTypes:["character","group","fleet"],targetAssetTrait:"Ranger",validateTargetEntries:true,onWin:[{op:"selectiveConflictBenefit",kind:"blind"}]}}),
  behavior({id:"conflict.corrupted-destiny",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetCharacter:{supporting:false},validateTargetEntries:true,onWin:[{op:"selectiveConflictBenefit",kind:"corrupt"}]}}),
  behavior({id:"conflict.ghost-ship",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,chooseAlternateParticipation:true,allowAlternateOpposition:["psi"],targetFaction:{otherFaction:true},benefitChoice:"ghost",onWin:[{op:"conflictBenefit",kind:"ghost"}],winMarginOps:{atLeast:10,ops:[{op:"powerBonus",amount:1}]}}}),
  behavior({id:"conflict.surgical-strike",conflict:{conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetAnyInPlay:true,targetAssetTypes:["location","agenda","group"],targetAssetWarFaction:true,targetAssetNonMajor:true,validateTargetEntries:true,onWin:[{op:"selectiveConflictBenefit",kind:"strike"}]}}),
  behavior({id:"conflict.humanitarian-aid",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:false,priorWonWarRace:true,raceWide:true},benefitChoice:"aid",onWin:[{op:"conflictBenefit",kind:"aid"}]}}),
  behavior({id:"conflict.night-of-the-long-knives",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:false,minUnrest:4},benefitChoice:"night",onWin:[{op:"conflictBenefit",kind:"night"}]}}),
  behavior({id:"conflict.put-on-the-squeeze",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetAnyInPlay:true,targetAssetTypes:["aftermath","group","enhancement"],targetAssetOtherFaction:true,validateTargetEntries:true,benefitChoice:"squeeze",onWin:[{op:"conflictBenefit",kind:"squeeze"}]}}),
  behavior({id:"aftermath.opportunity-knocks",aftermath:{benefitSettlement:"opportunity",needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,target:"initiator-faction",anyPlayerMayPlay:true,validateTargetEntries:true,ops:[]}}),
  behavior({id:"aftermath.rise-to-power",aftermath:{benefitSettlement:"rise",needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:["military"],immediate:false,useSelectedFilter:false,target:"initiator-faction",factionAftermath:true,remainsInPlay:true,validateTargetEntries:true,ops:[]}}),
  behavior({id:"event.additional-force",event:{influenceCost:3,target:"character-or-fleet",afterAttackParticipation:true,recordEffects:true,ops:[{op:"afterAttackParticipation"}]}}),
  behavior({id:"event.eyes-on-the-border",event:{influenceCost:1,target:"conflict",requireWarOrShadowMilitary:true,rotateControlledTrait:"Ranger",recordEffects:true,ops:[{op:"halfNextFleetSupport"}]}}),
  behavior({id:"event.from-the-sidelines",event:{influenceCost:2,target:"character",recordEffects:true,ops:[{op:"supplyWithoutParticipation"}]}}),
  behavior({id:"event.null-field",event:{influenceCost:4,target:"none",ops:[],modes:[{id:"protect",label:"Protect up to four controlled fleets",event:{influenceCost:4,target:"none",selectOwnFleetsUpTo:4,recordEffects:true,ops:[{op:"grantCombatRestriction",restriction:"no-attack",recipients:"selected"},{op:"grantCombatRestriction",restriction:"no-being-attacked",recipients:"selected"}]}},{id:"opposition",label:"Suppress a leaderless fleet opposing your conflict",event:{influenceCost:4,target:"fleet",targetLeaderlessOpposingFleet:true,recordEffects:true,ops:[{op:"suppressOppositionAtResolution"}]}}]}}),
  behavior({id:"event.withdrawal",event:{influenceCost:4,target:"fleet",targetOwnParticipantFleet:true,recordEffects:true,ops:[{op:"withdrawParticipation",fleet:true,clearContest:true,rotate:false}]}}),
  behavior({id:"event.act-of-war",event:{influenceCost:0,target:"faction",combatHistory:"act-war",recordEffects:true,ops:[{op:"combatHistoryEvent",kind:"act-war"}]}}),
  behavior({id:"event.ramming",event:{influenceCost:0,target:"fleet",combatHistory:"ramming",recordEffects:true,purgeMarkCost:"destiny",ops:[{op:"combatHistoryEvent",kind:"ramming"}]}}),
  behavior({id:"aftermath.intolerable-interference",aftermath:{combatConsequence:"interference",needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,target:"any-faction",anyPlayerMayPlay:true,validateTargetEntries:true,ops:[]}}),
  behavior({id:"aftermath.public-apology",aftermath:{combatConsequence:"apology",needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:["military"],immediate:true,useSelectedFilter:false,target:"any-faction",anyPlayerMayPlay:true,validateTargetEntries:true,ops:[]}}),
  behavior({id:"aftermath.survivors-guilt",aftermath:{combatConsequence:"guilt",needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,target:"any-faction",anyPlayerMayPlay:true,validateTargetEntries:true,ops:[]}}),
  behavior({id:"fleet.automated-fleet",fleet:{aftermathEntry:{trait:"Crusade",minimumInfluence:10},resolutionSupport:{traits:["Crusade"],amount:15,optional:true,discardAtEnd:true,tensionTowardController:2}}}),
  behavior({id:"fleet.marata-fleet",fleet:{aftermathEntry:{trait:"Explorer",minimumInfluence:10},damageRemovalBlocked:true}}),
  behavior({id:"fleet.conquest-fleet",fleet:{chaosPerNeutralizedPrintedMilitary:2,activated:{rotate:false,allowRotated:true,target:"state",negateFreeTradeChaos:1,validateTargets:true,ops:[]}}}),
  behavior({id:"fleet.excalibur",fleet:{promotionRotationDiscount:{traits:["Crusade","Explorer"],amount:4},attackResistanceAgainstFleetRaces:{races:["Drakh"],amount:3},militaryPerControlledCharacterTrait:"Crusade",resolutionSupport:{traits:["Crusade","Explorer"],amount:7}}}),
  behavior({id:"event.stirring-rebuke",event:{influenceCost:3,target:"character-or-fleet",ambassadorAttackRebuke:true,recordEffects:true,ops:[{op:"ambassadorAttackDamage"}]}}),
  behavior({id:"conflict.aggressive-action",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true},chooseAlternateParticipation:true,allowAlternateParticipation:["diplomacy"],onWin:[{op:"returnConflictToHand"},{op:"conflictInfluenceChoice"}]}}),
  behavior({id:"event.covering-weaknesses",playedMarkRequirements:["vorlon"],event:{influenceCost:3,target:"enhancement",marksRequired:1,requireFactionMarks:{mark:"vorlon",amount:1},moveAttachedEnhancement:true,recordEffects:true,ops:[{op:"moveEnhancement"}]}}),
  behavior({id:"conflict.detailed-data-analysis",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,allowAlternateOpposition:["intrigue"],babylonExcaliburMilitarySupport:true,onWin:[{op:"convertConflict",cardType:"enhancement",target:"agenda",subtypes:["Agenda"]}]},enhancement:{attachTo:"any-in-play",requireHostType:"agenda",powerWhileInPlay:1}}),
  behavior({id:"conflict.high-tech-weapons",conflict:{conflictType:"leadership",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetFleet:{ownRaceOtherController:false,ownController:true},onWin:[{op:"filteredDeckSearch",filter:"fleet-enhancement",selection:"first",count:1},{op:"convertConflict",cardType:"enhancement",target:"conflict-target",subtypes:["Fleet"]}]},enhancement:{attachTo:"fleet",hostAbility:{ability:"military",amount:3},uniquePerHost:true}}),
  behavior({id:"conflict.shadow-aid",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"convertConflict",cardType:"enhancement",target:"faction",subtypes:["Faction"]}]},enhancement:{activated:{requireConvertedType:"enhancement",requireFactionEnhancement:true,rotate:false,allowRotated:true,target:"fleet",fleetTargetAnyFaction:true,targetSupportingWarLocation:true,purgeFactionMarkCost:{mark:"shadow",amount:2},halfElderFleetBoost:"shadow",validateTargets:true,ops:[]}}}),
  behavior({id:"location.barren-worlds",location:{multipleHomeworld:true,loyaltyToControllerOnEntry:true,readyHeal:1,activated:{rotate:true,target:"none",selfDamageRestoreFloor:5,validateTargets:true,ops:[]}}}),
  behavior({id:"location.cosmopolis",location:{multipleHomeworld:true,loyaltyToControllerOnEntry:true,activated:{rotate:true,target:"none",drawKeepOrder:{draw:5,keep:1},validateTargets:true,ops:[]}}}),
  behavior({id:"location.megalopolis",location:{multipleHomeworld:true,loyaltyToControllerOnEntry:true,activated:{rotate:true,target:"character-or-fleet",targetActorRace:true,targetNonAmbassadorCharacter:true,validateTargets:true,ops:[{op:"participationPolicy",kind:"highest",oneConflict:true}]}}}),
  behavior({id:"location.taralenn-ii",location:{activated:{rotate:true,target:"character",targetTypes:["character"],targetPrintedRace:"Minbari",casteConversions:[{source:"leadership",as:"intrigue",whenTrait:"Warrior Caste"},{source:"diplomacy",as:"psi",whenTrait:"Religious Caste"},{source:"intrigue",as:"diplomacy",whenTrait:"Worker Caste"}],validateTargets:true,ops:[]}}}),
  behavior({id:"enhancement.bio-adaptive-shielding",enhancement:{attachTo:"fleet",uniquePerHost:true,cannotBecomeFactionEnhancement:true,namedHostSponsorDiscount:{names:["Excalibur","Victory"],amount:12},hostResistancePerPrintedMilitary:{per:5,amount:2},hostReadyHeal:2,activated:{rotate:false,allowRotated:true,target:"fleet",targetAttachedHost:true,fleetTargetAnyFaction:true,discardSelf:true,validateTargets:true,ops:[{op:"removeDamage",kind:"normal",amount:Number.MAX_SAFE_INTEGER}]}}}),
  behavior({id:"event.id-die-first",event:{influenceCost:2,target:"none",forbidActorPsiCorps:true,ops:[],modes:[{id:"draw",label:"Draw one card",event:{influenceCost:2,target:"none",forbidActorPsiCorps:true,recordEffects:true,ops:[{op:"drawCards",amount:1}]}},{id:"recruit",label:"Take a Neutral teep from a faction with a Psi Cop",event:{influenceCost:2,target:"character",forbidActorPsiCorps:true,targetNeutralTeepWithFactionTrait:"Psi Cop",recordEffects:true,ops:[{op:"takeSupportingControl"}]}}]}}),
  behavior({id:"event.internal-opposition",event:{influenceCost:3,target:"faction",allowSelfFactionTarget:true,requireFactionEnhancement:true,recordEffects:true,ops:[{op:"playerIntervention",kind:"discard-enhancement"}]}}),
  behavior({id:"event.moral-quandary",event:{influenceCost:1,target:"character",recordEffects:true,ops:[{op:"playerIntervention",kind:"rotate-character"}]}}),
  behavior({id:"event.the-price-of-power",event:{influenceCost:7,target:"faction",allowSelfFactionTarget:true,recordEffects:true,ops:[{op:"playerIntervention",kind:"discard-or-no-income"}]}}),
  behavior({id:"event.trivial-gains",event:{influenceCost:0,target:"faction",allowSelfFactionTarget:true,targetTurnGainCost:3,recordEffects:true,ops:[{op:"loseTurnGains"}]}}),
  behavior({id:"group.guilds",group:{onSponsored:[{op:"drawCards",amount:1}],sponsorPromotionUnionDiscount:{trait:"Merchant",species:["Vree","Brakiri"],amount:1},additionalInfluencePerCharacterTrait:"Merchant"}}),
  behavior({id:"group.pro-zeta-corporation",group:{requireSponsorTrait:"Corporate",activated:{rotate:true,target:"none",readyCharacterSelection:{trait:"Corporate",costEach:3},validateTargets:true,ops:[]}}}),
  behavior({id:"group.resupply-network",group:{activatedChoices:[{choiceId:"remove-damage",label:"Rotate to remove 2 normal damage from a fleet of your race",rotate:true,target:"any-in-play",targetFleetOfActorRace:true,validateTargets:true,ops:[{op:"removeDamage",kind:"normal",amount:2}]},{choiceId:"recover-support",label:"Rotate and apply 3 influence to recover a Support Fleet",rotate:true,influenceCost:3,target:"none",recoverNamedDiscard:{name:"Support Fleet",forbidWonWarTargetLastTurn:true},validateTargets:true,ops:[]}]}}),
  behavior({id:"group.security-detail",group:{activated:{rotate:false,allowRotated:true,influenceCost:6,target:"conflict",blankParticipantWeapons:true,validateTargets:true,ops:[]}}}),
  behavior({id:"group.thieves-guild",group:{ambassadorGrantsPrintedMarks:true,ambassadorAbilityBonus:{ability:"intrigue",amount:2},activated:{rotate:true,target:"faction",allowSelfFactionTarget:true,targetPassedSinceLastAction:true,optionalRestoreUpTo:3,validateTargets:true,ops:[{op:"forceApplyInfluence",basis:"fixed",amount:3}]}}}),
  behavior({id:"enhancement.assault-troops",enhancement:{targetFaction:true,activated:{rotate:false,allowRotated:true,anyPlayer:true,beneficiaryOnly:true,target:"conflict",conflictType:"military",conflictTargetsLocation:true,validateTargets:true,paidConflictStrength:{perPoint:1,multiplier:2,supportOnly:true},ops:[]}}}),
  behavior({id:"enhancement.no-compromises",enhancement:{global:true,forbidOpposedElderSupport:true}}),
  behavior({id:"enhancement.the-dreaming",enhancement:{targetFaction:true,targetSelfFaction:true,conflictWinCounter:"dreaming",activated:{rotate:false,allowRotated:true,target:"conflict",validateTargets:true,chosenConflictStrength:{token:"dreaming",spendAll:true,discardWhenEmpty:false},ops:[]}}}),
  behavior({id:"enhancement.vorlon-allies",enhancement:{attachTo:"location",sponsorMarksRequired:{mark:"vorlon",amount:3},hostGrantsPrintedMarks:true,hostAbility:{ability:"military",amount:5},hostBonusWhenShadowTargeted:{ability:"military",amount:10}}}),
  behavior({id:"enhancement.war-fever",enhancement:{targetFaction:true,targetSelfFaction:true,factionCharacterAbility:{ability:"diplomacy",amount:-1},activated:{rotate:true,target:"conflict",conflictType:"military",supportFromTargetTension:true,validateTargets:true,ops:[]}}}),
  behavior({id:"enhancement.do-as-you-are-told",enhancement:{global:true,beginTurnUnrestPerCombinedElderMarks:3}}),
  behavior({id:"character.shadow-contact",character:{sponsorMarksRequired:{mark:"shadow",amount:1},readyVorlonRequirementIncrease:1}}),
  behavior({id:"character.sogayu",character:{freePromotionOnCorporateNeutralization:true}}),
  behavior({id:"enhancement.stasis",enhancement:{global:true,sponsorMinimumVorlonInfluence:10,endReadyApplyPerFactionMark:"vorlon"}}),
  behavior({id:"character.techno-mage",character:{inherentTraits:["Techno-mage"],discardWithFactionMarks:["shadow","vorlon"],damageOnElderMarkedPlay:1}}),
  behavior({id:"enhancement.a-new-era",enhancement:{global:true,councilAction:"new-era"}}),
  behavior({id:"event.a-time-for-peace",event:{influenceCost:3,target:"none",recordEffects:true,ops:[{op:"councilVote",spec:{pass:[{kind:"militaryOpposition",amount:"babylon",stationLossOnSuccess:true}],fail:[]}}]}}),
  behavior({id:"enhancement.diplomatic-recognition",enhancement:{global:true,councilAction:"recognition"}}),
  behavior({id:"event.mutual-understanding",event:{influenceCost:6,target:"none",recordEffects:true,ops:[{op:"councilVote",spec:{always:[{kind:"yesVoterAllowance",perYes:2}],pass:[{kind:"stopNewParticipants"}],fail:[]}}]}}),
  behavior({id:"enhancement.point-of-no-return",enhancement:{global:true,allPlayersMinimumInfluence:10,globalBuildBan:true,untargetableByEvents:true,onSponsored:[{op:"drawCards",amount:1}],councilAction:"point-of-no-return"}}),
  behavior({id:"enhancement.censure",enhancement:{attachTo:"fleet",hostControl:"any",allowNeutralizedHost:true,uniquePerHost:true,ambassadorOnlySponsor:true,councilHostPenalty:{ability:"military",per:2,minimum:1}}}),
  behavior({id:"enhancement.isolated",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,uniquePerHost:true,ambassadorOnlySponsor:true,councilHostPenalty:{ability:"intrigue",per:2,minimum:1}}}),
  behavior({id:"enhancement.shunned",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,uniquePerHost:true,ambassadorOnlySponsor:true,councilHostPenalty:{ability:"diplomacy",per:2,minimum:1}}}),
  behavior({id:"event.machiavellian-politics",event:{influenceCost:1,target:"none",recordEffects:true,ops:[{op:"councilVote",spec:{pass:[{kind:"babylon",amount:2},{kind:"abstainNoAmbassadors"}],fail:[]}}]}}),
  behavior({id:"aftermath.ostracized",aftermath:{needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-faction",factionAftermath:true,validateTargetEntries:true,remainsInPlay:true,nextCouncilRaceAbstention:true,outcomesByType:[{type:"military",won:null},{type:"intrigue",won:false}],ops:[]}}),
  behavior({id:"aftermath.master-of-deception",aftermath:{needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:["intrigue"],immediate:false,useSelectedFilter:false,validateTargetEntries:true,remainsInPlay:true,uniquePerHost:true,target:"any-participant",requireTargetOwnController:true,discardOnHostAttack:true,activated:{rotate:true,target:"conflict",conflictType:"intrigue",withdrawHostConflictType:"intrigue",validateTargets:true,ops:[{op:"readyWithdrawHost"}]},ops:[]}}),
  behavior({id:"aftermath.no-mercy",symbolicMarks:true,aftermath:{needsWon:null,needsParticipant:true,needsSupported:false,conflictTypes:["military"],immediate:false,useSelectedFilter:false,validateTargetEntries:true,remainsInPlay:true,uniquePerHost:true,target:"own-ambassador",simpleAmbassadorTarget:true,requireTargetOwnController:true,attackMark:"fleet-attacker-player",ops:[]}}),
  behavior({id:"aftermath.public-resentment",aftermath:{needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:["military"],immediate:false,useSelectedFilter:false,validateTargetEntries:true,remainsInPlay:true,uniquePerHost:true,target:"any-ambassador",requireTargetInitiatorFaction:true,simpleAmbassadorTarget:true,unrestUpkeep:true,discardWhenHostFactionWinsConflictType:"military",discardOnWinMargin:10,ops:[]}}),
  behavior({id:"aftermath.there-is-danger-remember",aftermath:{needsWon:null,needsParticipant:true,needsSupported:false,conflictTypes:["diplomacy","intrigue","psi","leadership","military"],immediate:false,useSelectedFilter:false,validateTargetEntries:true,remainsInPlay:true,uniquePerHost:true,target:"any-participant",requireTargetOwnController:true,requireSupportOrOppose:true,learnedParticipation:true,ops:[]}}),
  behavior({id:"aftermath.walkabout",aftermath:{needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,validateTargetEntries:true,remainsInPlay:true,uniquePerHost:true,target:"any-participant",requireNotAmbassador:true,allowParticipantLeaders:true,walkabout:true,ops:[]}}),
  behavior({id:"aftermath.defeated",aftermath:{needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-ambassador",simpleAmbassadorTarget:true,validateTargetEntries:true,remainsInPlay:true,requireTargetConflictInfluenceLoss:true,hostFactionDiscardsFreeDraws:true,discardWhenHostFactionWinsConflictType:"any",ops:[]}}),
  behavior({id:"fleet.drazi-sunhawk",fleet:{sponsorAnyRaceAtDoubleCost:true,discardAtDrawWhenDamaged:true}}),
  behavior({id:"enhancement.efficiency",enhancement:{targetFaction:true,drawRotationCycle:true}}),
  behavior({id:"character.elizabeth-trent",character:{randomDiscardAtDrawUnlessInnerCircle:true,activated:{rotate:true,target:"conflict",validateTargets:true,paidConflictStrength:{perPoint:1,supportOnly:true},ops:[]}}}),
  behavior({id:"character.ipx-official",character:{drawCrusadeServiceCost:2}}),
  behavior({id:"event.continued-progress",event:{influenceCost:5,target:"none",recordEffects:true,ops:[{op:"scheduleDrawObligation",kind:"unique-conflict-winner",amount:1}]}}),
  behavior({id:"event.force-the-issue",event:{influenceCost:6,marksRequired:1,requireFactionMarks:{mark:"shadow",amount:1},target:"faction",allowSelfFactionTarget:true,recordEffects:true,ops:[{op:"scheduleDrawObligation",kind:"initiate-conflict",amount:1}]}}),
  behavior({id:"aftermath.despair",aftermath:{needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-faction",validateTargetEntries:true,factionAftermath:true,remainsInPlay:true,requireTargetFactionMark:{mark:"doom",amount:1},nextTurnCharacterPenaltyOnLoss:1,ops:[]}}),
  behavior({id:"aftermath.enrage",aftermath:{needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:["diplomacy"],immediate:false,useSelectedFilter:false,target:"any-ambassador",simpleAmbassadorTarget:true,validateTargetEntries:true,remainsInPlay:true,hostActionStartPayment:{cost:1,otherwiseZero:"diplomacy"},ops:[]}}),
  behavior({id:"enhancement.stagnation",enhancement:{targetFaction:true,actionInfluenceDutyCost:1}}),
  behavior({id:"enhancement.dissent",enhancement:{attachTo:"any-in-play",requireHostType:"agenda",hostControl:"any",allowNeutralizedHost:true,agendaUnrestUpkeep:true}}),
  behavior({id:"character.neroon-aftermath",character:{personalityNames:["Neroon","Alyt Neroon","Shai Alyt Neroon"],redirectOwnAmbassadorAftermath:true}}),
  behavior({id:"enhancement.quality-leadership",enhancement:{targetFaction:true,targetSelfFaction:true,redirectSimpleAmbassadorAftermath:true}}),
  behavior({id:"enhancement.reservations",enhancement:{global:true,checkAgendaSponsorAtEndReady:true}}),
  behavior({id:"enhancement.rogue",enhancement:{attachTo:"character",requireHostRace:"Neutral",requireHostTeep:true,allowNeutralizedHost:true,hostCannotBePsiCorps:true,hostFactionForbidSponsorTraits:["Psi Cop"],hostPsiOpposingCorpsFaction:2}}),
  behavior({id:"conflict.armed-resistance",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:10,multiSide:false,war:false,automaticOpposition:0,onWin:[],onLose:[]}}),
  behavior({id:"contingency.age-of-conquest",contingency:{trigger:"conquerLocation",attachTo:"agenda",forbiddenHostBehavior:"agenda.imperialism",requiresConflictCard:false,conquestReward:{influence:2,draw:3},ops:[]}}),
  behavior({id:"enhancement.armed-resistance",enhancement:{attachTo:"location",hostControl:"any",allowNeutralizedHost:true,requireHostSponsoredAndCaptured:true,recaptureLocationConflict:true,hostControllerUnrestOnEntry:1}}),
  behavior({id:"contingency.ground-forces",contingency:{trigger:"hostConquestThreat",attachTo:"location",requiresConflictCard:false,convertToHostMilitary:10,ops:[]},enhancement:{attachTo:"location",hostAbility:{ability:"military",amount:10}}}),
  behavior({id:"agenda.revenge",agenda:{hidden:false,major:false,blocksStandardVictory:false,fleetMilitaryWhenAttackingRace:{race:"Centauri",amount:2},powerFromTensionToward:"Centauri",onCaptureRaceGain:{race:"Centauri",amount:2}}}),
  behavior({id:"agenda.terra-firma",agenda:{hidden:false,major:true,blocksStandardVictory:false,onCaptureHomeworldGain:2,victoryAllFactionHomeworlds:true}}),
  behavior({id:"enhancement.damaged-from-within",enhancement:{global:true,lostAftermathAtMaxUnrest:true}}),
  behavior({id:"enhancement.independent-support",enhancement:{attachTo:"any-in-play",requireHostType:"agenda",allowNeutralizedHost:true,uniquePerHost:true,additionalInfluencePerRating:5,discardIfFactionMarks:["shadow","vorlon"]}}),
  behavior({id:"enhancement.reeling-from-the-blows",enhancement:{global:true,conflictLossBlocksNextBuild:true}}),
  behavior({id:"enhancement.vital-interests",enhancement:{targetFaction:true,targetSelfFaction:true,wonWarTargetLoss:1,drawUpkeepCost:5}}),
  behavior({id:"enhancement.vorlon-enhancement",enhancement:{attachTo:"character",hostControl:"any",uniquePerHost:true,sponsorMarksRequired:{mark:"vorlon",amount:4},requireHostPsiGreaterThan:0,hostAbilityFloor:{ability:"psi",value:15}}}),

  behavior({id:"character.captain-daniels",character:{resolutionOppositionPerLocation:true}}),
  behavior({id:"character.gkar-enlightened",character:{canReplaceNamed:["G'Kar"],mustReplaceNamed:["G'Kar"],replacementTerms:{cost:0,targetAbility:{ability:"psi",above:0}},transferReplacementAttachments:true,replacementAttachmentTypes:["enhancement","aftermath"],transferReplacementMarks:true,rotateNeutralizeOnReplace:true,ignoresDamageAbilityReduction:true,ignoredMarks:["strife"]}}),
  behavior({id:"character.jason-ironheart",character:{cannotPromote:true,cannotInnerCircle:true,readyPsiGrowth:2,resolutionDiscardAtRestingPsi:20}}),
  behavior({id:"character.lord-mollari",character:{canReplaceNamed:["Londo Mollari"],mustReplaceNamed:["Londo Mollari"],replacementTerms:{cost:0,targetMarks:[{name:"Londo Mollari",mark:"shadow",minimum:3}]},transferReplacementAttachments:true,transferReplacementMarks:true,abilityPerOwnMark:{ability:"leadership",mark:"shadow",amount:1}}}),
  behavior({id:"character.mister-allan",character:{canReplaceNamed:["Zack Allan"],mustReplaceNamed:["Zack Allan"],transferReplacementAttachments:true,replacementAttachmentTypes:["enhancement"],transferReplacementMarks:true,selfCountedBonuses:[{ability:"diplomacy",amount:1,race:"Human",trait:"Nightwatch",innerCircle:true},{ability:"intrigue",amount:1,race:"Human",trait:"Nightwatch",innerCircle:true},{ability:"intrigue",amount:-3,notRace:"Human"}]}}),

  behavior({id:"aftermath.front-page-exposure",aftermath:{settlement:"front-page",target:"initiator-faction",needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,validateTargetEntries:true,ops:[]}}),
  behavior({id:"aftermath.rivalry",aftermath:{settlement:"rivalry",target:"initiator-faction",needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,validateTargetEntries:true,ops:[]}}),
  behavior({id:"aftermath.techno-virus",aftermath:{settlement:"techno-virus",target:"none",needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,validateTargetEntries:true,ops:[]}}),
  behavior({id:"aftermath.vicious-rumors",aftermath:{settlement:"rumors",target:"any-participant",anyPlayerMayPlay:true,allowParticipantLeaders:true,needsWon:null,needsParticipant:true,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,validateTargetEntries:true,requireTargetMark:"doom",ops:[]}}),
  behavior({id:"aftermath.we-are-both-damned",aftermath:{settlement:"damned",target:"initiator-faction",anyPlayerMayPlay:true,needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:["intrigue","military"],immediate:false,useSelectedFilter:false,validateTargetEntries:true,ops:[]}}),
  behavior({id:"event.burnt-from-both-ends",event:{influenceCost:0,target:"controlled-character",stateTreatment:"burnt",recordEffects:true,ops:[{op:"eventStateTreatment",kind:"burnt"}]}}),
  behavior({id:"event.recover-and-regroup",event:{influenceCost:1,target:"character",stateTreatment:"regroup",purgeMarkCost:"destiny",purgeSourceType:"character",recordEffects:true,ops:[{op:"eventStateTreatment",kind:"regroup"}]}}),
  behavior({id:"event.scapegoats",event:{influenceCost:5,target:"none",stateTreatment:"scapegoats",recordEffects:true,ops:[{op:"eventStateTreatment",kind:"scapegoats"}]}}),
  behavior({id:"event.shadow-strike",event:{influenceCost:0,target:"fleet",stateTreatment:"shadow-strike",requireFactionMarks:{mark:"shadow",amount:2},marksRequired:2,targetCurrentAbilityPayment:"military",recordEffects:true,ops:[{op:"eventStateTreatment",kind:"shadow-strike"}]}}),
  behavior({id:"event.vorlon-rescue",playedMarkRequirements:["vorlon"],event:{influenceCost:2,target:"character",stateTreatment:"vorlon-rescue",marksRequired:2,recordEffects:true,ops:[{op:"eventStateTreatment",kind:"vorlon-rescue"}]}}),
  behavior({id:"event.50-credits-a-week",event:{influenceCost:3,target:"none",rotateControlledCharacter:{trait:"Nightwatch"},irreversibleEffectReason:"Search and shuffle are irreversible (R2:p82:e4).",ops:[{op:"orderedDistinctTraitSearch",trait:"Nightwatch",count:2}]}}),
  behavior({id:"aftermath.ancient-data-crystal",aftermath:{needsWon:null,needsParticipant:true,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"none",anyPlayerMayPlay:true,recovery:"enhancements",validateTargetEntries:true,requireConflictTraitsAny:["Crusade","Explorer","Legacy"],ops:[]}}),
  behavior({id:"aftermath.eva-salvaging",aftermath:{needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:["military"],immediate:false,useSelectedFilter:false,target:"none",recovery:"conflict-casualties",validateTargetEntries:true,ops:[]}}),
  behavior({id:"aftermath.new-uniforms",aftermath:{needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"none",recovery:"loyal-character",validateTargetEntries:true,ops:[]}}),
  behavior({id:"aftermath.personal-growth",aftermath:{needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"participant",recovery:"replacement-character",requireTargetOwnController:true,requireTargetInitiatorFaction:true,immediatePerTarget:true,validateTargetEntries:true,allowParticipantLeaders:true,ops:[]}}),
  behavior({id:"event.a-dying-people",event:{firstActionCount:2,target:"conflict",influenceCost:0,conflictControl:"early-racial-cancel",irrevocableIfInitiatorMarked:true,recordEffects:true,ops:[{op:"controlConflict",mode:"cancel"}]}}),
  behavior({id:"event.a-warning",event:{target:"conflict",influenceCost:0,oncePerPlayerPerTurn:true,conflictControl:"targeted-warning",conflictStrength:{mode:"support-or-oppose",amount:"techno-mages"},recordEffects:true,ops:[]}}),
  behavior({id:"event.minds-that-matter",event:{target:"conflict",influenceCost:1,conflictControl:"psi-diplomacy",recordEffects:true,ops:[{op:"compareDiplomacyOpposition",amount:20}]}}),
  behavior({id:"event.the-spiders-web",event:{target:"character",influenceCost:4,purgeMarkCost:"conspiracy",requireOpposingOwnConflict:true,recordEffects:true,ops:[{op:"suppressOppositionAtResolution"}]}}),
  behavior({id:"event.you-didnt-mean-that",event:{target:"conflict",influenceCost:2,conflictControl:"empty-mutual-peace",recordEffects:true,ops:[{op:"controlConflict",mode:"cancel"}]}}),
  behavior({id:"event.secret-strike",event:{target:"none",influenceCost:5,immediateConflictDeclaration:true,rotateControlledCharacter:{abilityAbove:{ability:"intrigue",value:0}},recordEffects:true,ops:[{op:"immediateConflictDeclaration"}]}}),
  behavior({id:"fixture.conflict.first-action",conflict:{firstActionOnly:true,conflictType:"intrigue",resolveFirst:true,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0}}),
  behavior({id:"event.opportunity-for-chaos",event:{target:"none",influenceCost:1,marksRequired:5,requireFactionMarks:{mark:"shadow",amount:5},recordEffects:true,ops:[{op:"turnRule",kind:"open-conflict-declarations",nextTurn:true}]}}),
  behavior({id:"character.king-arthur",character:{additionalConflictSource:"arthur"}}),
  behavior({id:"character.sebastian",character:{sponsorMarksRequired:{mark:"vorlon",amount:3},additionalConflictSource:"sebastian"}}),
  behavior({id:"group.media-circus",group:{additionalConflictSource:"media-circus"}}),
  behavior({id:"conflict.printed-arthur",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0}}),
  behavior({id:"conflict.printed-sebastian",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0}}),
  behavior({id:"conflict.printed-media-circus",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0}}),
  behavior({id:"contingency.further-gains",contingency:{firstActionOnly:true,resolutionOutcome:"margin-influence",requireUnrestrictedConflict:true,attachTo:"conflict",trigger:"hostConflictResolved",requiresConflictCard:true,ops:[]}}),
  behavior({id:"contingency.parlay-gains",contingency:{firstActionOnly:true,resolutionOutcome:"participant-enhancement",requireUnrestrictedConflict:true,attachTo:"conflict",trigger:"hostConflictResolved",requiresConflictCard:true,ops:[]},enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,nonzeroAbilityBonus:1}}),
  behavior({id:"contingency.peace-dividend",contingency:{firstActionOnly:true,resolutionOutcome:"peace-babylon",requireUnrestrictedConflict:true,attachTo:"conflict",trigger:"hostConflictResolved",requiresConflictCard:true,ops:[]}}),
  behavior({id:"contingency.power-in-consensus",contingency:{firstActionOnly:true,resolutionOutcome:"consensus-influence",requireOpposableConflict:true,attachTo:"conflict",trigger:"hostConflictResolved",requiresConflictCard:true,ops:[]}}),
  behavior({id:"conflict.affirmation-of-peace",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"adjustAllTensions",amount:-1},{op:"councilVote",spec:{pass:[{kind:"actorInfluence",amount:2},{kind:"babylon",amount:2}],fail:[]}}]}}),
  behavior({id:"contingency.centauri-festival",contingency:{attachTo:"character",requireHostRace:"Centauri",trigger:"councilVotePassed",requiresConflictCard:false,voteResponse:"centauri-festival",ops:[{op:"adjustAllTensions",amount:-1,towardRace:"Centauri"}]}}),
  behavior({id:"contingency.diplomatic-payoff",contingency:{attachTo:"character",requireHostAmbassador:true,trigger:"duringCouncilVote",requiresConflictCard:false,voteResponse:"cancel-payoff",ops:[]}}),
  behavior({id:"enhancement.nay-sayer",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,requireHostAmbassador:true,hostDiplomacyPerCouncilNo:true}}),
  behavior({id:"enhancement.pulling-strings",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,discardUnlessHostMark:"destiny",hostBoost:{abilities:["diplomacy"],amount:2,influenceCost:2,rotateSource:true}}}),
  behavior({id:"aftermath.pushing-limits",aftermath:{needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,validateTargetEntries:true,remainsInPlay:true,uniquePerHost:true,target:"any-participant",participantTypes:["character"],allowParticipantLeaders:true,ops:[],hostBoost:{abilities:["diplomacy","intrigue","psi","leadership"],amount:2,hostActs:true,oncePerTurn:true,endDamage:2}}}),
  behavior({id:"character.sycophant",character:{readyControlToHighestInfluence:true,activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"boostNonZeroAbilities",amount:1,until:"endOfTurn",toActorAmbassador:true}]}}}),
  behavior({id:"character.disaffected-centauri",maxControlledCopies:1,character:{disaffectedSponsorRace:"Centauri"}}),
  behavior({id:"character.disaffected-human",maxControlledCopies:1,character:{disaffectedSponsorRace:"Human"}}),
  behavior({id:"character.disaffected-minbari",maxControlledCopies:1,character:{disaffectedSponsorRace:"Minbari"}}),
  behavior({id:"character.disaffected-narn",maxControlledCopies:1,character:{disaffectedSponsorRace:"Narn"}}),
  behavior({id:"character.reprogrammer",character:{fixedPromotionWithPsiCopAmbassador:10,promoteCorpsDiscountPerInnerCirclePsiCop:true}}),
  behavior({id:"character.emperor-cartagia",character:{discardNamedAndBanOnEntry:["Emperor Turhan"],onSponsored:[{op:"adjustUnrest",amount:1,race:"Centauri"}],selfCountedBonuses:[{ability:"diplomacy",amount:2,race:"Centauri",innerCircle:true,neutralized:true}]}}),
  behavior({id:"contingency.bluff",contingency:{trigger:"actionReveal",attachTo:"any",allowForeignHost:true,requiresConflictCard:false,actionReveal:"return-self",ops:[]}}),
  behavior({id:"contingency.bolstered-defenses",contingency:{trigger:"actionReveal",attachTo:"location",requiresConflictCard:false,actionReveal:"location-fleet-damage",ops:[{op:"dealDamage",amount:5,attack:false}]}}),
  behavior({id:"contingency.fate-favors",contingency:{trigger:"hostConflictResolved",attachTo:"conflict",requiresConflictCard:true,allowForeignConflictHost:true,resolutionEffect:"forbid-lost",ops:[]}}),
  behavior({id:"contingency.direct-link",contingency:{trigger:"hostAttacked",attachTo:"character",requiresConflictCard:false,requireEffectiveTeep:true,damageResponse:"direct-link",ops:[]}}),
  behavior({id:"contingency.first-one-protection",contingency:{trigger:"hostAttacked",attachTo:"character",requiresConflictCard:false,requireHostAmbassador:true,requireShadowWarPlacement:true,damageResponse:"first-one",ops:[]}}),
  behavior({id:"contingency.purple-files",contingency:{trigger:"hostAttacked",attachTo:"character",requiresConflictCard:false,requireHostAbility:{ability:"intrigue",minimum:4},damageResponse:"purple-files",ops:[]}}),
  behavior({id:"contingency.screened",contingency:{trigger:"hostAttacked",attachTo:"fleet",requiresConflictCard:false,damageResponse:"screened",ops:[]}}),
  behavior({id:"contingency.we-die-for-the-one",contingency:{trigger:"hostAttacked",attachTo:"character",requiresConflictCard:false,requireHostExactTrait:"Ranger",damageResponse:"ranger-one",ops:[]}}),
  behavior({id:"contingency.corporate-connections",contingency:{trigger:"buildInfluence",openingTypeExempt:true,attachTo:"character",requiresConflictCard:false,ops:[{op:"gainInfluence",amount:1}]}}),
  behavior({id:"contingency.dire-consequences",contingency:{trigger:"hostConflictResolved",resolutionReaction:"dire-consequences",requireHostTrait:"Techno-mage",attachTo:"character",requiresConflictCard:false,ops:[]}}),
  behavior({id:"contingency.last-ditch-effort",contingency:{trigger:"hostConflictResolving",resolutionReaction:"last-ditch",attachTo:"conflict",requiresConflictCard:true,ops:[]}}),
  behavior({id:"contingency.something-always-happens",contingency:{trigger:"hostConflictResolving",resolutionReaction:"join-conflict",requireHostTrait:"Techno-mage",attachTo:"character",requiresConflictCard:false,ops:[]}}),
  behavior({id:"contingency.treachery",contingency:{trigger:"hostConflictResolving",resolutionReaction:"treachery",attachTo:"character",requiresConflictCard:false,ops:[]}}),
  behavior({id:"contingency.hidden-treasury",contingency:{trigger:"loseInfluenceNotYourAction",attachTo:"agenda",requiresConflictCard:false,ops:[{op:"gainInfluence",amount:1}]}}),
  behavior({id:"contingency.steal-skills",contingency:{trigger:"hostConflictResolving",attachTo:"character",requiresConflictCard:false,resolutionEffect:"use-psi",ops:[]}}),
  behavior({id:"character.cynthia-torqueman",character:{activated:{rotate:true,target:"none",multiConflictParticipation:true,validateTargets:true,ops:[]}}}),
  behavior({id:"character.number-one",character:{activated:{rotate:true,influenceCost:5,target:"conflict",suppliedParticipation:true,validateTargets:true,ops:[{op:"skipNextReady"}]}}}),
  behavior({id:"character.byron",character:{cannotBePsiCorps:true,sponsorForbidFactionTraits:["Psi Cop"],factionForbidSponsorTraits:["Psi Cop"],protectSameRoleCharacters:true}}),
  behavior({id:"enhancement.fast-learner",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,fastLearner:true}}),
  behavior({id:"enhancement.forced-commitment",enhancement:{targetFaction:true,targetSelfFaction:true,warNeedsTwoSupportingFleets:true,drawUpkeepCost:5}}),
  behavior({id:"character.vorlon",character:{sponsorMarksRequired:{mark:"vorlon",amount:5},sponsorNormalAtVorlonMarks:8,useHalfAbilityAs:{source:"psi",as:["diplomacy","intrigue","military"]},snapshotHalfPsi:true,cannotBeBlanked:true,readyHealing:{normal:2,severe:2},participationMarks:{either:true}}}),
  behavior({id:"character.vorlon-renegade",character:{sponsorMarksRequired:{mark:"vorlon",amount:10},promoteDiscountPerVorlonMark:true,cannotBeEnhanced:true,useHalfAbilityAs:{source:"psi",as:["diplomacy","intrigue","military"]},snapshotHalfPsi:true,readyHealing:{normal:2,severe:2},participationMarks:{support:"vorlon",oppose:"shadow"}}}),
  behavior({id:"character.underground-leader",character:{cannotBePsiCorps:true,sponsorForbidFactionTraits:["Psi Cop"],factionForbidSponsorTraits:["Psi Cop"],activated:{rotate:true,target:"conflict",conflictTargetsNonCorpsTeep:true,oppositionOnly:true,chosenConflictStrength:{amount:7},validateTargets:true,ops:[]}}}),
  behavior({id:"agenda.strength-in-adversity",agenda:{hidden:false,major:false,blocksStandardVictory:false,powerMatchLeaderWithin:4,activated:{rotate:true,target:"conflict",chosenConflictStrength:{amount:"influence-gap"},validateTargets:true,ops:[]}}}),
  behavior({id:"agenda.altruism",agenda:{hidden:false,major:false,blocksStandardVictory:false,foreignCharacterSupport:2,homeworldRewardWhenMoreSupport:true}}),
  behavior({id:"character.alisa-beldon",character:{psiCorpsFactionIdentity:true,doubleAbilitiesWhenTargetParticipant:true}}),
  behavior({id:"character.korrinine",character:{sponsorByRaceTraitDiscount:{race:"Centauri",trait:"Emperor",amount:3},selfCountedBonuses:[{ability:"diplomacy",amount:1,trait:"Seeress",race:"Centauri",allFactions:true},{ability:"psi",amount:2,trait:"Imperial Telepath",allFactions:true}],psiWhileForeignEmperorTargeted:4}}),
  behavior({id:"character.lady-mariel",character:{normalSponsorBy:"ambassador",countedAbilityModifiers:[{ability:"intrigue",amount:1,trait:"Wife of Londo"},{ability:"intrigue",amount:-1,trait:"Wife of Londo",otherFaction:true}],markPerOtherControlledTrait:{trait:"Wife of Londo",minimum:2,mark:"strife",amount:1}}}),
  behavior({id:"character.lieutenant-carr",character:{freePromotionByLocation:"Mars Colony",activated:{rotate:true,target:"none",opsTargetSelf:true,validateTargets:true,ops:[{op:"turnRule",kind:"ignore-character-strife"}]}}}),
  behavior({id:"character.trulann",character:{normalSponsorBy:{trait:"Crusade"},supportAffinity:{trait:"Crusade",isaInitiator:true,support:3,resistance:1}}}),
  behavior({id:"character.isdrell",character:{sponsorByRaceTraitDiscount:{race:"Centauri",trait:"Emperor",amount:3},selfCountedBonuses:[{ability:"diplomacy",amount:1,trait:"Imperial Telepath",allFactions:true},{ability:"intrigue",amount:1,trait:"Imperial Telepath",allFactions:true},{ability:"psi",amount:1,trait:"Imperial Telepath",allFactions:true}],psiWhileForeignEmperorTargeted:4}}),
  behavior({id:"character.jecinda",character:{sponsorByRaceTraitDiscount:{race:"Centauri",trait:"Emperor",amount:3},selfCountedBonuses:[{ability:"psi",amount:1,trait:"Seeress",race:"Centauri",allFactions:true}],psiWhileForeignEmperorTargeted:4}}),
  behavior({id:"character.lady-timov",character:{selfCountedBonuses:[{ability:"diplomacy",amount:1,trait:"Wife of Londo"}],ambassadorTraitBonuses:[{trait:"Lord",ability:"diplomacy",amount:2},{trait:"Prime Minister",ability:"diplomacy",amount:4},{trait:"Emperor",ability:"diplomacy",amount:8}]}}),
  behavior({id:"character.lavindra",character:{psiWhileForeignEmperorTargeted:4,activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"grantTraitAttackResistance",amount:2,selectors:[{trait:"Imperial Telepath"},{trait:"Emperor",race:"Centauri"}]}]}}}),
  behavior({id:"character.thug",character:{onSponsoredLoyaltyToController:true,selfTraitAbilityBonus:{trait:"Nightwatch",ability:"intrigue",amount:1},selfTraitMark:{trait:"Nightwatch",mark:"strife",amount:1},activated:{rotate:true,target:"character",requireSourceTrait:"Nightwatch",requireTargetTrait:"Nightwatch",targetLoyalToActor:true,validateTargets:true,ops:[{op:"temporaryMark",mark:"strife",amount:1}]}}}),
  behavior({id:"enhancement.elder-statesman",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,hostDiplomacyPerCouncilYes:true}}),
  behavior({id:"aftermath.political-pull",aftermath:{needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:["diplomacy"],immediate:false,useSelectedFilter:false,target:"none",anyPlayerMayPlay:true,factionAftermath:true,remainsInPlay:true,cancelCouncilVoteOnBallot:true,ops:[]}}),
  behavior({id:"event.raising-the-stakes",event:{firstActionOnly:true,target:"conflict",influenceCost:5,recordEffects:true,ops:[{op:"conflictPolicy",kind:"stakes-marks"}]}}),
  behavior({id:"event.hollow-victory",event:{target:"conflict",influenceCost:0,conflictControl:"agenda-no-gain",recordEffects:true,ops:[{op:"conflictPolicy",kind:"no-conflict-gains"}]}}),
  behavior({id:"event.too-predictable",event:{target:"conflict",influenceCost:0,conflictControl:"generated-cancel",recordEffects:true,ops:[{op:"controlConflict",mode:"cancel"}]}}),
  behavior({id:"event.pointing-fingers",event:{target:"conflict",influenceCost:5,conflictControl:"retarget-faction",recordEffects:true,ops:[{op:"controlConflict",mode:"retarget"}]}}),
  behavior({id:"event.this-was-a-mistake",event:{target:"conflict",influenceCost:2,conflictControl:"discard-own-empty",recordEffects:true,ops:[{op:"controlConflict",mode:"discard-empty"}]}}),
  behavior({id:"event.directing-events",event:{target:"none",influenceCost:1,marksRequired:1,requireFactionMarks:{mark:"vorlon",amount:1},reorderConflicts:true,recordEffects:true,ops:[{op:"reorderConflicts"}]}}),
  behavior({id:"conflict.precision-strike",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,requireFactionMarks:{mark:"shadow",amount:3},targetFaction:{otherFaction:false},inspectionReward:"margin-hand-discard"}}),
  behavior({id:"conflict.telepathic-scan",conflict:{conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true},inspectionReward:"first-psi-hand-discard"}}),
  behavior({id:"conflict.visions-in-time",conflict:{unrestrictedParticipation:true,conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true},highestTraitParticipation:["Seeress","Techno-mage"],inspectionReward:"supporter-deck-discard"}}),
  behavior({id:"enhancement.fifth-column",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,hostTool:"paired-purge"}}),
  behavior({id:"enhancement.past-victories",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,hostTool:"past-victories"}}),
  behavior({id:"enhancement.personal-quest",enhancement:{attachTo:"character",hostChosenNonzeroAbilityBonus:2,hostIntrigueAttackNextTurn:true}}),
  behavior({id:"enhancement.planetary-defenses",enhancement:{attachTo:"location",hostTool:"planetary-defenses"}}),
  behavior({id:"enhancement.the-growing-conspiracy",enhancement:{attachTo:"character",hostGrantsPrintedMarks:true,sponsoredElderLossChoice:true,shadowWarThresholdAdjustment:-1}}),
  behavior({id:"enhancement.the-truth-is-out",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,requireOwnAssistant:true,hostAbilityAction:{effect:"inspect-hand-event-top",influenceCost:4,sourceControllerActs:true}}}),
  behavior({id:"enhancement.underutilized-resources",enhancement:{additionalHandInspectionConflict:true}}),
  behavior({id:"conflict.underutilized-resources",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true},inspectionReward:"matching-inplay-hand-discard"}}),
  behavior({id:"event.inflexible-plans",event:{influenceCost:1,target:"faction",allowSelfFactionTarget:true,targetFactionMark:"doom",recordEffects:true,ops:[{op:"reduceDuplicateEvents"}]}}),
  behavior({id:"event.hidden-knowledge",event:{target:"none",influenceCost:0,marksRequired:2,requireFactionMarks:{mark:"vorlon",amount:2},chooseInfluence:"per-player-inspection",recordEffects:true,ops:[{op:"inspectPaidDecks"}]}}),
  behavior({id:"character.centauri-telepath",character:{activated:{rotate:true,target:"faction",allowSelfFactionTarget:true,validateTargets:true,ops:[{op:"inspectRandomHandAndTop",amount:3}]}}}),
  behavior({id:"group.the-family-zathras",group:{familyZathras:true,activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"recoverZathras"}]}}}),
  behavior({id:"character.zathras-who-was",character:{zathrasReplacement:true,entryDestinyTransfer:true,activated:{rotate:true,influenceCost:3,target:"faction",validateTargets:true,ops:[{op:"turnRule",kind:"no-free-draws"}]}}}),
  behavior({id:"character.morden",character:{sponsorMarksRequired:{mark:"shadow",amount:3},abilityPerOwnMark:{ability:"intrigue",mark:"shadow",amount:1},activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"globalShadowPlayDiscount"}]}}}),
  behavior({id:"enhancement.shadow-medallion",enhancement:{targetFaction:true,sponsorMarksRequired:{mark:"shadow",amount:2},shadowRequiredPlayDiscount:1,activated:{anyPlayer:true,beneficiaryOnly:true,rotate:false,allowRotated:true,discardSelf:true,target:"none",validateTargets:true,ops:[{op:"filteredDeckSearch",filter:"shadow-requirement",selection:"choose",count:1}]}}}),
  behavior({id:"character.entilzha-delenn",character:{canReplaceNamed:["Delenn Transformed"],mustReplaceNamed:["Delenn Transformed"],transferReplacementAttachments:true,transferReplacementMarks:true,replacementAttachmentTypes:["enhancement","contingency","aftermath"],chooseReplacementAftermaths:true,sponsorUnionDiscount:{characterRaces:[],characterAmount:0,trait:"Ranger",traitAmount:4},activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"filteredDeckSearch",filter:"ranger-text",selection:"first",count:1}]}}}),
  behavior({id:"character.entilzha",character:{sponsorMarksRequired:{mark:"vorlon",amount:3},entilzhaEntryGate:true,inherentTraits:["Ranger One"],sponsorUnionDiscount:{characterRaces:["Human","Minbari"],characterAmount:2,trait:"Ranger",traitAmount:4}}}),
  behavior({id:"character.samuel-drake",character:{drakhSponsorPermission:true,isaFleetSponsorChaos:true,babylonSponsorSavingPerRemainingChaos:4}}),
  behavior({id:"character.jadoc",character:{eventNegation:"jadoc"}}),
  behavior({id:"character.senator-young",character:{eventNegation:"senator"}}),
  behavior({id:"character.sharrukin",character:{eventNegation:"sharrukin"}}),
  behavior({id:"contingency.manipulate-masters",contingency:{trigger:"cardPlay",attachTo:"character",ambassadorHostOnly:true,cardPlayNegation:"masters",requiresConflictCard:false,ops:[]}}),
  behavior({id:"contingency.unfounded-rumors",contingency:{trigger:"cardPlay",attachTo:"character",ambassadorHostOnly:true,cardPlayNegation:"rumors",requiresConflictCard:false,ops:[]}}),
  behavior({id:"event.gravity-well",event:{influenceCost:3,target:"conflict",conflictType:"military",recordEffects:true,ops:[{op:"conflictEntryPolicy",kind:"gravity"}]}}),
  behavior({id:"event.eye-for-eye",event:{influenceCost:1,target:"none",recordEffects:true,ops:[{op:"conflictEntryPolicy",kind:"retaliation"}]}}),
  behavior({id:"event.unpopular-intervention",event:{influenceCost:1,target:"none",recordEffects:true,ops:[{op:"conflictEntryPolicy",kind:"intervention"}]}}),
  behavior({id:"event.sortie",event:{influenceCost:0,target:"location",sortie:true,recordEffects:true,ops:[{op:"sortieGrant"}]}}),
  behavior({id:"enhancement.mines",enhancement:{targetFaction:true,targetSelfFaction:true,mines:true}}),
  behavior({id:"event.aiding-shadows",event:{influenceCost:0,target:"none",requireFactionMarks:{mark:"shadow",amount:1},marksRequired:1,chooseInfluence:"aid-shadow",recordEffects:true,ops:[]}}),
  behavior({id:"event.aiding-vorlons",event:{influenceCost:0,target:"none",requireFactionMarks:{mark:"vorlon",amount:1},marksRequired:1,chooseInfluence:"aid-vorlon",recordEffects:true,ops:[]}}),
  behavior({id:"event.over-brink",event:{influenceCost:0,target:"none",chooseInfluence:"over-brink",recordEffects:true,ops:[]}}),
  behavior({id:"event.exploration",event:{influenceCost:0,target:"fleet",requireReadyOwnFleet:true,targetPrintedMilitaryPayment:true,recordEffects:true,ops:[{op:"discardEnhancementReversibly"}]}}),
  behavior({id:"event.hire-raiders",event:{influenceCost:0,target:"fleet",rotateControlledCharacter:{abilityAbove:{ability:"intrigue",value:0}},chooseInfluence:"hire-raiders",recordEffects:true,ops:[]}}),
  behavior({id:"character.za-thras",character:{zathrasReplacement:true,activated:{rotate:true,target:"faction",allowSelfFactionTarget:true,validateTargets:true,ops:[{op:"zathrasEffect",kind:"next-card-cost"}]}}}),
  behavior({id:"character.zathras-restorer",character:{zathrasReplacement:true,activated:{rotate:true,target:"enhancement",validateTargets:true,ops:[{op:"zathrasEffect",kind:"restore-text"}]}}}),
  behavior({id:"character.zathras-interceptor",character:{zathrasReplacement:true,activated:{rotate:true,target:"faction",allowSelfFactionTarget:true,validateTargets:true,ops:[{op:"zathrasEffect",kind:"intercept-influence"}]}}}),
  behavior({id:"character.z-prime-athras",character:{zathrasReplacement:true,activated:{rotate:true,target:"character",excludeSelf:true,targetOtherZathras:true,validateTargets:true,ops:[{op:"rotateTarget"}]}}}),
  behavior({id:"character.zat-hras",character:{zathrasReplacement:true,activated:{rotate:true,target:"conflict",validateTargets:true,ops:[{op:"reduceConflictCharacterContribution",amount:1}]}}}),
  behavior({id:"character.zath-ras",character:{zathrasReplacement:true,activated:{rotate:true,influenceCost:3,target:"faction",allowSelfFactionTarget:true,validateTargets:true,ops:[{op:"shuffleDeck",who:"target"}]}}}),
  behavior({id:"character.zathra-s",character:{zathrasReplacement:true,activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"turnRule",kind:"event-cost-surcharge"}]}}}),
  behavior({id:"character.zathr-as",character:{zathrasReplacement:true,activated:{rotate:true,target:"character",excludeSelf:true,validateTargets:true,ops:[{op:"grantCombatRestriction",restriction:"no-attacks-on-actor-characters"}]}}}),
  behavior({id:"character.captain-lochley",character:{personalityNames:["Captain Lochley","Elizabeth Lochley"],canReplaceNamed:["Elizabeth Lochley"],mustReplaceNamed:["Elizabeth Lochley"],transferAllReplacementAttachments:true,transferReplacementMarks:true,babylonInfluenceWhileInPlay:1,resolutionOppositionForOwnCharacter:true,activated:{rotate:true,target:"conflict",requireConflictTrait:"Crusade",babylonSupport:true,validateTargets:true,ops:[]}}}),
  behavior({id:"character.chief-allan",character:{requiredControllerRace:"Human",canReplaceNamed:["Zack Allan","Mister Allan"],mustReplaceNamed:["Zack Allan","Mister Allan"],transferAllReplacementAttachments:true,transferReplacementMarks:true,excludedReplacementMarks:["conspiracy"],promoteOnEntry:true,abilitiesPerBabylonInfluence:[{ability:"intrigue",per:2},{ability:"diplomacy",per:4}],attackResistancePerBabylonInfluence:5}}),
  behavior({id:"character.coplann",character:{personalityNames:["Hedronn"],canReplaceNamed:["Hedronn"],removeNamedOnEntry:["Hedronn"],onReplaceBanTarget:true,transferAllReplacementAttachments:true,transferReplacementMarks:true,purgeMarkOnEntry:"vorlon",attackedResistancePerInnerCircleTrait:"Warrior Caste"}}),
  behavior({id:"character.dodger",character:{canReplaceNamed:["Private Durman"],removeNamedOnEntry:["Private Durman"],onReplaceBanTarget:true,activated:{rotate:true,discardSelf:true,target:"any-in-play",targetLostAftermathOnControlledCharacter:true,validateTargets:true,ops:[{op:"discardTarget"}]}}}),
  behavior({id:"character.prime-minister-refa",character:{canReplaceNamed:["Lord Refa"],mustReplaceNamed:["Lord Refa"],replacementTerms:{cost:15,ambassadorOnly:true,discountTraits:["Lord","Lady","Minister"]},transferAllReplacementAttachments:true,transferReplacementMarks:true,bonusTransferredMarkTypes:true,traitCostDiscountPerMark:{traits:["Lord","Lady","Minister"],mark:"destiny"}}}),
  behavior({id:"enhancement.greed",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,requireHostRace:"Neutral",forbidHostMark:"destiny",hostBoldTraits:["Mercenary"],hostCannotAttack:true,discardWhenHostInnerCircle:true}}),
  behavior({id:"enhancement.no-alternatives",enhancement:{targetFaction:true,factionUnrestEntry:{min:4,max:5},discardAtUnrestAtMost:2,agendaMajorReplacementOnly:true}}),
  behavior({id:"enhancement.overworked",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,requireHostAmbassador:true,requireHostAssistantAbsent:true,discardOnAssistantEntry:true,hostReadyRoundCost:1}}),
  behavior({id:"enhancement.ties-to-the-mighty",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,requireHostPromotionRestriction:true,hostMayPromote:true,sponsorCostFromHost:true}}),
  behavior({id:"enhancement.unrelenting-pressure",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,forbidAmbassador:true,requireHostRotated:true,hostCannotReady:true,variableSponsorApplication:true,removeForInvestment:true}}),
  behavior({id:"aftermath.ancient-rivals",aftermath:{needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"none",requireBothElderMarkPlays:true,oncePerTurnGlobal:true,ops:[{op:"loseBabylonInfluence",amount:2}]}}),
  behavior({id:"aftermath.associates-revealed",aftermath:{needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-ambassador",simpleAmbassadorTarget:true,validateTargetEntries:true,requireTargetMark:"shadow",requireTargetFactionPlayedMark:"shadow",remainsInPlay:true,ops:[{op:"continuousAbility",ability:"diplomacy",amount:-2,until:"whileSourceInPlay"},{op:"loseInfluence",amount:1},{op:"loseShadowInfluence",amount:1}]}}),
  behavior({id:"aftermath.blessings",aftermath:{needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"none",requireEventDuringConflict:"event.vorlon-rescue",ops:[{op:"gainBabylonInfluence",amount:3}]}}),
  behavior({id:"aftermath.burnt-out",aftermath:{hostGrantsPrintedMarks:true,needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:["psi"],immediate:false,useSelectedFilter:false,target:"any-participant",participantTypes:["character"],requireNotAmbassador:true,allowParticipantLeaders:true,validateTargetEntries:true,remainsInPlay:true,hostCannotAct:true,discardWithoutHostMark:"doom",ops:[]}}),
  behavior({id:"aftermath.contact-first-ones",aftermath:{needsWon:null,needsParticipant:true,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"character",anyCharacterTarget:true,requireTargetMark:"shadow",validateTargetEntries:true,requireConflictNamedInfluenceGain:"The Great Machine",ops:[{op:"convertMark",from:"destiny",to:"doom",amount:Number.MAX_SAFE_INTEGER}]}}),
  behavior({id:"character.leonard-anderson",character:{normalSponsorWithBabylonFleet:true,retrievalAction:{from:"deck",filter:"babylon-fleet",selection:"choose",discardHandType:"fleet"}}}),
  behavior({id:"character.lord-kiro",character:{retrievalAction:{from:"deck",filter:"named",name:"The Eye",selection:"choose",discardSource:true,attachAmbassador:true}}}),
  behavior({id:"character.luis-santiago",character:{cannotInnerCircle:true,restoreRaceTurnStats:"Human"}}),
  behavior({id:"character.minister-chorlini",character:{retrievalAction:{from:"deck",filter:"home-defense-fleet",selection:"first",influence:2},abilityWhile:{ability:"leadership",amount:3,whileLeading:true,leadingFleetRole:"oppose",targetsController:true},promotionDiscountWithRacialLocation:{race:"Centauri",amount:3,nonHomeworld:true}}}),
  behavior({id:"character.minister-durano",character:{cannotGainMarks:["strife"],ignoredMarks:["strife"],retrievalAction:{from:"discard",filter:"contingency",selection:"choose",loseInfluence:1}}}),
  behavior({id:"enhancement.biased-reporting",enhancement:{targetFaction:true,targetSelfFaction:true,activated:{rotate:true,target:"conflict",validateTargets:true,requireFactionEnhancement:true,ops:[{op:"damageAttackingParticipantCharactersBeforeExchange",amount:1}]}}}),
  behavior({id:"enhancement.cocksure",enhancement:{targetFaction:true,resolutionParticipantNonzeroBonus:{trait:"Nightwatch",amount:1,perMark:"conspiracy"}}}),
  behavior({id:"enhancement.minbari-fighting-pike",enhancement:{attachTo:"character",exclusiveWeapon:true,hostControl:"any",hostGrantsPrintedMarks:true,entryHostAnyOf:{races:["Minbari"],traits:["Ranger"],names:["Marcus Cole"]},hostMarkWhileConflictType:{type:"intrigue",mark:"strife",amount:1}}}),
  behavior({id:"fleet.munitions-convoy",fleet:{sameSideFleetAura:{race:"Non-Aligned",conflictType:"military",amount:1,protectSource:true}}}),
  behavior({id:"enhancement.university-complex",enhancement:{attachTo:"location",hostControl:"any",entryHostLoyalToController:true,racialSingleAbilityRoles:{roles:["Aide","Agent","Captain"],amount:1}}}),
  behavior({id:"fleet.security-fleet",fleet:{sponsorMinRaceFactions:{race:"Non-Aligned",count:2},outsideAttackRaceReciprocal:"Non-Aligned"}}),
  behavior({id:"fleet.vree-saucers",fleet:{sponsorAnyFaction:true,sponsorCostMultiplier:2,readyFleetAttackRetaliation:1}}),
  behavior({id:"fleet.nova-dreadnoughts",fleet:{neutralizedFleetRecovery:{rotateTrait:"General",requireWar:true,targetName:"Nova Dreadnoughts"}}}),
  behavior({id:"enhancement.babylon-5-war-council",enhancement:{sponsorForbidFactionMarks:["shadow","vorlon"],unmarkedFleetServices:{discount:1,repairPerInfluence:2}}}),
  behavior({id:"enhancement.arsenal-of-yesterdays",enhancement:{targetFaction:true,targetSelfFaction:true,characterEnhancementSponsor:true,ownCharacterEnhancementDiscount:{normal:1,traits:["Corporate","Explorer"],special:4}}}),
  behavior({id:"character.alyt-neroon",character:{canReplaceNamed:["Neroon"],mustReplaceNamed:["Neroon"],replacementTerms:{cost:10,ambassadorOnly:true},transferAllReplacementAttachments:true,transferReplacementMarks:true,sponsorDiscountWhileLeading:{fleetRace:"Minbari",characterTrait:"Warrior Caste",normal:1,leading:2}}}),
  behavior({id:"character.attache-cotto",character:{canReplaceNamed:["Vir Cotto"],mustReplaceNamed:["Vir Cotto"],transferAllReplacementAttachments:true,transferReplacementMarks:true,assistantExtra:1,attackedResistancePerAbility:{ability:"diplomacy",per:2}}}),
  behavior({id:"character.captain-ivanova",character:{canReplaceNamed:["Susan Ivanova","Commander Ivanova"],mustReplaceNamed:["Susan Ivanova","Commander Ivanova"],replacementTerms:{cost:0,targetMarks:[{name:"Susan Ivanova",mark:"destiny",minimum:2}]},transferAllReplacementAttachments:true,transferReplacementMarks:true,requireAmbassadorRaceInPlay:"Human",conflictOutcomeReward:"war-win-or-targeted-military-loss"}}),
  behavior({id:"character.captain-sinclair",character:{canReplaceNamed:["Jeffrey Sinclair"],mustReplaceNamed:["Jeffrey Sinclair"],replacementTerms:{cost:11},transferAllReplacementAttachments:true,transferReplacementMarks:true,attackResistancePerMarks:["destiny","vorlon"],forbidReplacementNames:["Captain Sinclair","John Sheridan","Captain Sheridan","President Sheridan","Sheridan Reborn","Sheridan Starkiller","Entil'Zha Sheridan"],activated:{rotate:true,target:"conflict",validateTargets:true,targetOtherPlayerConflict:true,ops:[{op:"opposeConflictWithBabylon"}]}}}),
  behavior({id:"event.change-of-direction",event:{influenceCost:5,target:"faction",allowSelfFactionTarget:true,minTargetUnrest:3,marksRequired:4,requireFactionMarks:{mark:"shadow",amount:4},recordEffects:true,ops:[{op:"inspectHandForEntry",entry:"agenda"}]}}),
  behavior({id:"conflict.survey-in-force",conflict:{conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetFaction:{otherFaction:true},inspectionReward:"free-location"}}),
  behavior({id:"conflict.well-of-forever",conflict:{conflictType:"special",resolveFirst:false,rewardMargin:null,multiSide:true,war:false,automaticOpposition:0,requireFactionMarks:{mark:"destiny",amount:2},participantAnyTraits:["Legacy","Crusade"],singleHighestParticipation:true,rewardUniqueLeadingSideInfluence:1,uniqueLeadingHandDiscard:true,chooseSupportedSide:true}}),
  behavior({id:"event.my-good-friend",event:{influenceCost:0,target:"none",recordEffects:true,irreversibleEffectReason:"Cannot be reversed (printed text); public knowledge cannot be unrevealed (REV03).",ops:[{op:"revealUntilCharacterRestore"}]}}),
  behavior({id:"conflict.stealing-secrets",conflict:{conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetFaction:{otherFaction:false},onWin:[{op:"revealCardType",cardType:"agenda",who:"target",zones:["hand","deck"],shuffleDeck:true}]}}),
  behavior({id:"conflict.undercover-investigation",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetFaction:{otherFaction:true,otherRace:true},opposeOnlyTargetRace:true,ignoreParticipantAttackDamageReductions:true,inspectionReward:"race-hands",winMarginOps:{atLeast:15,ops:[{op:"gainInfluence",amount:1}]}}}),
  behavior({id:"character.prime-minister-mollari",character:{personalityGroup:"londo-mollari",personalityNames:["Emperor Mollari","Emperor Mollari II","Prime Minister Mollari","Londo Mollari","Lord Mollari"],canReplaceNamed:["Londo Mollari","Lord Mollari"],mustReplaceNamed:["Londo Mollari","Lord Mollari"],replacementTerms:{cost:14,ambassadorOnly:true},requiredControllerRace:"Centauri",transferReplacementAttachments:true,replacementAttachmentTypes:["enhancement","aftermath"],transferReplacementMarks:true,entryPurgeFactionMark:"shadow",forbidFactionMarkGain:"shadow"}}),
  behavior({id:"character.gkar-the-prophet",character:{personalityGroup:"gkar",personalityNames:["G'Kar","G'Kar Enlightened","G'Kar the Prophet","G'Kar Forsaken"],canReplaceNamed:["G'Kar Enlightened"],mustReplaceNamed:["G'Kar Enlightened"],transferAllReplacementAttachments:true,transferReplacementMarks:true,chooseReplacementTransfers:true,activated:{rotate:true,target:"none",validateTargets:true,factionAttackWardRace:"Narn",ops:[]}}}),
  behavior({id:"character.lieutenant-corwin",character:{personalityGroup:"david-corwin",personalityNames:["Lt. David Corwin","Lieutenant Corwin"],canReplaceNamed:["Lt. David Corwin"],transferAllReplacementAttachments:true,transferReplacementMarks:true,activatedChoices:[{choiceId:"abilities",label:"Give an Inner Circle character +1 Diplomacy, Intrigue and Leadership",rotate:true,target:"controlled-character",requireTargetInnerCircle:true,validateTargets:true,sustainedBoost:{kind:"all",amount:1,abilityAmounts:{diplomacy:1,intrigue:1,leadership:1,psi:0},whileRotated:true,worksWhileNeutralized:true},ops:[]},{choiceId:"discount",label:"Let an Inner Circle character sponsor a card for 1 less this turn",rotate:true,target:"controlled-character",requireTargetInnerCircle:true,validateTargets:true,targetSponsorshipAllowance:1,ops:[]}]}}),
  behavior({id:"character.emperor-mollari",character:{personalityGroup:"londo-mollari",personalityNames:["Emperor Mollari","Emperor Mollari II","Prime Minister Mollari","Londo Mollari","Lord Mollari"],cannotBeBlanked:true,canReplaceNamed:["Prime Minister Mollari"],mustReplaceNamed:["Prime Minister Mollari"],transferAllReplacementAttachments:true,transferReplacementMarks:true,chooseReplacementTransfers:true,blocksStandardVictory:true,activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"powerBonus",amount:1}]}}}),
  behavior({id:"character.emperor-mollari-ii",character:{personalityGroup:"londo-mollari",personalityNames:["Emperor Mollari","Emperor Mollari II","Prime Minister Mollari","Londo Mollari","Lord Mollari"],canReplaceNamed:["Prime Minister Mollari"],mustReplaceNamed:["Prime Minister Mollari"],replaceForeignNamed:true,transferAllReplacementAttachments:true,transferReplacementMarks:true,freeSponsorPromoteTrait:"Minister",standardVictoryBecomesMajor:true}}),
  behavior({id:"character.emperor-refa",character:{canReplaceNamed:["Prime Minister Refa"],mustReplaceNamed:["Prime Minister Refa"],transferAllReplacementAttachments:true,transferReplacementMarks:true,victoryThresholds:{standard:19,major:19,margin:9},activated:{rotate:true,target:"any-in-play",validateTargets:true,hiddenCardAction:"return-contingency",ops:[]}}}),
  behavior({id:"character.lethke-zum-bartrado",character:{activated:{rotate:true,target:"none",validateTargets:true,hiddenCardAction:"retain-deck-top",ops:[]}}}),
  behavior({id:"character.trakis",character:{activated:{rotate:true,influenceCost:4,target:"any-in-play",validateTargets:true,hiddenCardAction:"guess-contingency",ops:[]}}}),
  behavior({id:"enhancement.psi-spies",enhancement:{activated:{rotate:true,target:"any-in-play",validateTargets:true,contingencyInspectionTeeps:true,ops:[]}}}),
  behavior({id:"enhancement.snoop",enhancement:{attachTo:"character",requireHostMark:"conspiracy",allowNeutralizedHost:true,hostAbilityAction:{effect:"inspect-contingency"}}}),
  behavior({id:"character.dr-sarah-chambers",character:{personalityGroup:"sarah-chambers",sponsorAtNormalCostIfIsa:true,activatedChoices:[{choiceId:"protect",label:"Protect your participants in a conflict",rotate:true,target:"conflict",validateTargets:true,ops:[{op:"protectFactionParticipantsWhenAttacked",amount:1}]},{choiceId:"normal",label:"Remove all normal damage",rotate:true,target:"character",healing:"normal",validateTargets:true,ops:[]},{choiceId:"severe",label:"Remove one severe damage",rotate:true,target:"character",healing:"severe",validateTargets:true,ops:[]},{choiceId:"unneutralize",label:"Unneutralize a character with no severe damage",rotate:true,target:"character",healing:"unneutralize",validateTargets:true,ops:[]}]}}),
  behavior({id:"character.stephen-franklin",character:{activatedChoices:[{choiceId:"heal",label:"Heal a character",rotate:true,target:"character",healing:"stephen",validateTargets:true,ops:[]},{choiceId:"ambassador",label:"Heal your injured ambassador",anyPlayer:true,rotate:true,target:"character",healing:"stephen",targetActorAmbassadorInjured:true,validateTargets:true,ops:[]}]}}),
  behavior({id:"enhancement.med-lab",enhancement:{global:true,activatedChoices:[{choiceId:"severe",label:"Apply 6 to remove one severe damage",anyPlayer:true,rotate:false,allowRotated:true,influenceCost:6,target:"character",healing:"severe",healingNoElderMarks:true,validateTargets:true,ops:[]},{choiceId:"normal",label:"Apply 6 to remove all normal damage from a ready character",anyPlayer:true,rotate:false,allowRotated:true,influenceCost:6,target:"character",healing:"normal",healingReadyTarget:true,healingNoElderMarks:true,validateTargets:true,ops:[]}]}}),
  behavior({id:"aftermath.touched-by-vorlons",symbolicMarks:true,aftermath:{needsWon:null,needsParticipant:true,anyPlayerMayPlay:true,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-participant",participantTypes:["character"],requireTargetOwnController:false,requireTargetInitiatorFaction:false,allowParticipantLeaders:true,targetBaseAbility:{ability:"psi",minimum:13},targetFactionWithoutMark:"shadow",validateTargetEntries:true,remainsInPlay:true,uniquePerHost:true,readyHealing:{normal:5,severe:2},ops:[{op:"addMark",mark:"vorlon",amount:1},{op:"addMark",mark:"strife",amount:1}]}}),
  behavior({id:"conflict.asimov-laws",conflict:{conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetCharacter:{supporting:false},onWin:[{op:"convertConflict",cardType:"enhancement",target:"conflict-target",subtypes:["Character"]}]},enhancement:{hostCannotAttackControllerCharacters:true,hostCannotOpposeControllerAtMargin:10}}),
  behavior({id:"conflict.bio-weapon-discovery",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetFleet:{ownRaceOtherController:false,ownController:true},onWin:[{op:"convertConflict",cardType:"enhancement",target:"conflict-target",subtypes:["Fleet"],minimumMargin:5}],onLose:[{op:"discardControlledCharacterOnFailure",margin:5}]},enhancement:{readyHostCounter:{name:"bio-weapon",ability:"military",maximum:5}}}),
  behavior({id:"conflict.compatible-goals",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"convertConflict",cardType:"aftermath",target:"ambassador",subtypes:[],minimumMargin:5}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[],ambassadorOnlyAttachment:true,hostSponsorAbsentRaceDiscount:2}}),
  behavior({id:"conflict.dishonor",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetCharacter:{supporting:false,otherController:true,ambassador:true},chooseAlternateParticipation:true,allowAlternateParticipation:["diplomacy"],onWin:[{op:"convertConflict",cardType:"aftermath",target:"conflict-target",subtypes:[]}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[],hostAbilityPenaltyPerMargin:5}}),
  behavior({id:"conflict.shining-beacon-in-space",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"addMark",mark:"vorlon",amount:1,toActorAmbassador:true},{op:"gainBabylonInfluence",amount:1},{op:"gainVorlonInfluence",amount:1},{op:"convertConflict",cardType:"aftermath",target:"global",subtypes:["Global"]}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[],shadowMarkConflictOpposition:true}}),
  behavior({id:"conflict.cannot-run-out-of-time",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"convertConflict",cardType:"aftermath",target:"faction",subtypes:["Won"]}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[],activated:{requireConvertedType:"aftermath",requireFactionEnhancement:true,rotate:false,allowRotated:true,discardSelf:true,target:"none",validateTargets:true,ops:[{op:"turnRule",kind:"no-victory-checks"}]}}}),
  behavior({id:"conflict.hunter-prey",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"convertConflict",cardType:"enhancement",target:"faction",subtypes:["Faction"]}]},enhancement:{activated:{requireConvertedType:"enhancement",requireFactionEnhancement:true,rotate:true,target:"conflict",conflictType:"intrigue",chosenConflictStrength:{amount:2},validateTargets:true,ops:[]}}}),
  behavior({id:"conflict.probes",conflict:{conflictType:"leadership",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"convertConflict",cardType:"enhancement",target:"faction",subtypes:["Faction"],marginTokens:"probe"}]},enhancement:{activated:{requireConvertedType:"enhancement",requireFactionEnhancement:true,rotate:true,target:"conflict",chosenConflictStrength:{token:"probe"},validateTargets:true,ops:[]}}}),
  behavior({id:"conflict.slow-poison",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetCharacter:{supporting:false},onWin:[{op:"convertConflict",cardType:"aftermath",target:"conflict-target",subtypes:[]}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[],resolutionEndDamage:1}}),
  behavior({id:"conflict.watch-your-back",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"convertConflict",cardType:"aftermath",target:"faction",subtypes:["Won"]}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[],activated:{requireConvertedType:"aftermath",requireFactionEnhancement:true,rotate:false,allowRotated:true,discardSelf:true,target:"character",requireTargetControlled:true,restoreCharacter:true,validateTargets:true,ops:[]}}}),
  behavior({id:"conflict.looking-ahead",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"attachSelfAsFactionEnhancement"}]},enhancement:{activated:{requireFactionEnhancement:true,rotate:false,allowRotated:true,oncePerTurn:true,target:"none",validateTargets:true,ops:[{op:"inspectDeckAndBottom",amount:1,who:"actor"}]}}}),
  behavior({id:"event.xenophobia",event:{influenceCost:3,target:"controlled-character",forbidActorRace:"Human",targetOwnLoyalCharacter:true,recordEffects:true,ops:[{op:"grantTrait",trait:"Nightwatch"}]}}),
  behavior({id:"contingency.newtons-third-law",contingency:{trigger:"hostAttacksForeignCharacter",attachTo:"character",requiresConflictCard:false,requireHostOwnLoyalty:true,ops:[{op:"grantTrait",trait:"Nightwatch"}]}}),
  behavior({id:"character.malcontent",character:{onSponsoredLoyaltyToController:true,selfTraitAbilityBonuses:[{trait:"Nightwatch",ability:"diplomacy",amount:1},{trait:"Nightwatch",ability:"intrigue",amount:1}],attackModifiers:{requireTrait:"Nightwatch",opponentNotControllerRace:true,attackerOnly:true,outgoing:3}}}),
  behavior({id:"group.nightwatch-collaborators",maxControlledCopies:1,group:{acquiredTraitBenefit:"Nightwatch"}}),
  behavior({id:"character.sniper",character:{onSponsoredLoyaltyToController:true,selfTraitAbilityBonus:{trait:"Nightwatch",ability:"intrigue",amount:1},selfTraitMark:{trait:"Nightwatch",mark:"strife",amount:1},activated:{rotate:true,influenceCost:4,targetRaceDiscount:{foreign:1,war:1},target:"character",requireSourceTrait:"Nightwatch",validateTargets:true,ops:[{op:"dealDamage",amount:1,attack:false}]}}}),
  behavior({id:"fixture.event.grant-nightwatch",event:{influenceCost:0,target:"controlled-character",recordEffects:true,ops:[{op:"grantTrait",trait:"Nightwatch"}]}}),
  behavior({id:"event.cheat-fate",event:{influenceCost:0,target:"none",selection:"cheat-fate",recordEffects:true,ops:[]}}),
  behavior({id:"event.mass-rioting",event:{influenceCost:7,target:"none",ops:[],modes:(["influence","power"] as const).map(loss=>({id:loss,label:`All affected players lose ${loss}`,event:{influenceCost:7,target:"none",recordEffects:true,ops:[{op:"massRioting",loss}]}}))}}),
  behavior({id:"event.spread-unrest",event:{influenceCost:5,target:"none",marksRequired:3,requireFactionMarks:{mark:"shadow",amount:3},recordEffects:true,ops:[{op:"spreadUnrestFromShadowInfluence"}]}}),
  behavior({id:"event.what-do-you-want",event:{influenceCost:0,target:"none",selection:"ambassador-offers",ambassadorMarkOffer:"shadow",recordEffects:true,ops:[]}}),
  behavior({id:"event.who-are-you",event:{influenceCost:0,target:"none",selection:"ambassador-offers",ambassadorMarkOffer:"vorlon",recordEffects:true,ops:[]}}),
  behavior({id:"character.archaeologist-d-taylor",character:{assistantIfAmbassadorTrait:"Corporate",allAbilitiesWhileConflictTrait:{trait:"Explorer",amount:2}}}),
  behavior({id:"character.captain-pierce",character:{activated:{rotate:true,target:"character",targetPrintedRace:"Human",validateTargets:true,ops:[{op:"protectFleetLeader"}]}}}),
  behavior({id:"character.gneb",character:{blockNarnFleetLeaders:true}}),
  behavior({id:"character.gobel",character:{countedAbilityModifiers:[{ability:"diplomacy",amount:1,zone:"innerCircle",trait:"Member of the Kha'Ri"},{ability:"diplomacy",amount:1,zone:"innerCircle",trait:"Member of the Kha'Ri",otherFaction:true}],activated:{rotate:true,target:"conflict",conflictMustTargetController:true,validateTargets:true,ops:[{op:"grantAlternateOpposition",ability:"leadership"}]}}}),
  behavior({id:"enhancement.psi-bodyguard",enhancement:{attachTo:"character",allowNeutralizedHost:true,uniquePerHost:true,requireHostPsiGreaterThan:0,halfPsiOppositionForCharacterTarget:"intrigue"}}),

  // Fleet activation batch: mappings remain gated by complete printing worksheets.
  behavior({id:"enhancement.the-katai",enhancement:{attachTo:"fleet",allowNeutralizedHost:true,flagshipTransfer:"ready",activated:{rotate:false,allowRotated:true,target:"fleet",targetAttachedHost:true,readyAction:{preserve:true,own:true,noRepeatConflict:true},influenceCost:5,validateTargets:true,ops:[{op:"readyAction",spec:{preserve:true,own:true,noRepeatConflict:true}}]}}}),
  behavior({id:"enhancement.repeating-lasers",enhancement:{attachTo:"fleet",allowNeutralizedHost:true,uniquePerHost:true,cannotBecomeFactionEnhancement:true,namedHostSponsorDiscount:{names:["Excalibur","Victory"],amount:12},activated:{rotate:true,target:"fleet",targetAttachedHost:true,requireHostAttackThisTurn:true,readyAction:{preserve:true,own:true,noRepeatConflict:true,withdraw:true},validateTargets:true,ops:[{op:"readyAction",spec:{preserve:true,own:true,noRepeatConflict:true,withdraw:true}}]}}}),
  behavior({id:"character.deeron",character:{enhancementOnSelfDiscount:3,activated:{rotate:true,influenceCost:5,target:"none",validateTargets:true,ops:[{op:"filteredDeckSearch",filter:"character-enhancement",selection:"first",count:1}]}}}),
  behavior({id:"character.forell",character:{sponsorAtNormalCostIfDrakh:true,activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"grantChaosPerRaceInfluence",race:"Minbari",per:6}]}}}),
  behavior({id:"character.nejokk",character:{activated:{rotate:true,influenceCost:3,target:"conflict",validateTargets:true,conflictInitiatorMarks:{mark:"conspiracy",minimum:3},ops:[{op:"oppositionPerInitiatorMarks",mark:"conspiracy"}]}}}),
  behavior({id:"character.kullenbrak",character:{activated:{rotate:false,allowRotated:true,influenceCost:5,target:"faction",validateTargets:true,requireTargetEventInfluenceGain:true,oncePerTargetPerTurn:true,ops:[{op:"loseInfluence",amount:1},{op:"gainInfluence",amount:1}]}}}),
  behavior({id:"enhancement.crystal-cities",enhancement:{attachTo:"location",hostControl:"any",allowNeutralizedHost:true,uniquePerHost:true,requireHostRace:"Minbari",requireSponsorRace:"Minbari",activated:{rotate:true,target:"conflict",conflictType:"diplomacy",validateTargets:true,paidConflictStrength:{perPoint:3},ops:[]}}}),
  behavior({id:"event.exhaustion",event:{influenceCost:0,target:"controlled-character",recordEffects:true,ops:[{op:"withdrawParticipation"}]}}),
  behavior({id:"event.obey",event:{influenceCost:4,target:"character",requireConflictTargetCharacter:true,rotateControlledMinPsi:5,recordEffects:true,ops:[{op:"blockTargetConflictParticipation"}]}}),
  behavior({id:"event.negotiation-deadline",event:{influenceCost:4,target:"conflict",conflictType:"diplomacy",recordEffects:true,ops:[{op:"banParticipationAbilityNextAction",ability:"diplomacy"}]}}),
  behavior({id:"character.milashi-voktal",character:{activated:{rotate:true,target:"character",validateTargets:true,requireOpposingOwnConflict:"diplomacy",ops:[{op:"suppressOppositionAtResolution"}]}}}),
  behavior({id:"enhancement.internal-disruptions",enhancement:{global:true,participantCapAtUnrest:{unrest:4,cap:3}}}),
  behavior({id:"enhancement.assassination-device",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,uniquePerHost:true,exclusiveWeapon:true,hostAttackOutgoingBonus:1,opponentCharacterDamageBeforeAttack:1}}),
  behavior({id:"enhancement.join-the-corps",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,uniquePerHost:true,requireHostRaces:["Neutral","Human"],requireHostPsiGreaterThan:0,hostRace:"Human",hostBoldTraits:["Psi Corps"]}}),
  behavior({id:"enhancement.the-eye",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,uniquePerHost:true,requireHostRace:"Centauri",requireSponsorRace:"Centauri",hostGrantsPrintedMarks:true,hostControllerInfluence:1}}),
  behavior({id:"character.miss-constance",character:{participationAvoidPsiCorps:true}}),
  behavior({id:"character.telepath-hunter",character:{combatConversionAgainstTeep:{source:"intrigue",as:"psi"}}}),
  behavior({id:"enhancement.black-omega-squadron",enhancement:{attachTo:"fleet",hostControl:"any",allowNeutralizedHost:true,squadron:true,uniquePerHost:true,psiCorpsCard:true,hostAbility:{ability:"military",amount:1},hostAbilityRequiresReadySource:true,activated:{rotate:true,target:"fleet",fleetTargetAnyFaction:true,targetAttachedHost:true,validateTargets:true,ops:[{op:"grantActionAttackResistance",amount:2}]}}}),
  behavior({id:"enhancement.first-squadron",enhancement:{attachTo:"fleet",hostControl:"any",allowNeutralizedHost:true,squadron:true,uniquePerHost:true,hostAbility:{ability:"military",amount:1},hostAbilityRequiresReadySource:true,activated:{rotate:true,target:"fleet",fleetTargetAnyFaction:true,targetSharesHostConflict:true,forbidOwnTarget:true,validateTargets:true,ops:[{op:"dealDamage",amount:1,attack:false}]}}}),
  behavior({id:"enhancement.second-squadron",enhancement:{attachTo:"fleet",hostControl:"any",allowNeutralizedHost:true,squadron:true,uniquePerHost:true,hostAbility:{ability:"military",amount:1},hostAbilityRequiresReadySource:true,activated:{rotate:true,target:"any-in-play",targetLocationOfHostConflict:true,forbidOwnTarget:true,validateTargets:true,ops:[{op:"dealDamage",amount:3,attack:false}]}}}),

  // Published Flagships: shared control/Ready-transfer rules plus source-dependent host effects.
  behavior({id:"enhancement.agamemnon",enhancement:{attachTo:"fleet",flagshipTransfer:"ready",allowNeutralizedHost:true,maxFleetLeaders:2}}),
  behavior({id:"enhancement.alexander",enhancement:{attachTo:"fleet",allowNeutralizedHost:true,flagshipTransfer:"endReady",hostFirstStrikeWhenLedByHigherLeadership:true}}),
  behavior({id:"enhancement.pride-of-the-khari",enhancement:{attachTo:"fleet",allowNeutralizedHost:true,flagshipTransfer:"ready",hostAbility:{ability:"military",amount:2}}}),
  behavior({id:"enhancement.emfeeli",enhancement:{attachTo:"fleet",flagshipTransfer:"ready",allowNeutralizedHost:true,hostRepairsWithoutInfluence:true}}),
  behavior({id:"enhancement.besters-black-omega",enhancement:{attachTo:"fleet",flagshipTransfer:"endReady",allowNeutralizedHost:true,requireHostPsiCorps:true,hostAllowsTeepLeader:true,hostLeaderHalfPsiBonus:true}}),
  // Trusted fixture programs exercise suspension before later operations; no owner printing maps to these.
  behavior({id:"fixture.damage-sequence",event:{influenceCost:1,recordEffects:true,target:"character",ops:[{op:"dealDamage",amount:5,attack:false},{op:"gainInfluence",amount:1},{op:"drawCards",amount:1}]}}),
  behavior({id:"fixture.severe-sequence",event:{influenceCost:1,recordEffects:true,target:"character",ops:[{op:"dealSevereDamage",amount:5},{op:"gainInfluence",amount:1}]}}),

  behavior({id:"enhancement.build-bridges",enhancement:{targetFaction:true,targetSelfFaction:true,sponsorPsiCorpsWithDestiny:true}}),
  behavior({id:"enhancement.secondary-control",enhancement:{targetFaction:true,targetSelfFaction:true,sponsorForeignGroups:true}}),
  behavior({id:"enhancement.working-relationship",enhancement:{attachTo:"character",allowNeutralizedHost:true,ambassadorRaceSponsorship:{discount:2}}}),
  behavior({id:"group.telepath-recruiters",group:{sponsorAsInnerCircle:true,psiCorpsCard:true}}),
  behavior({id:"character.khamak",character:{cannotPromote:true,directInfluenceRatingBonus:1,activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"bankSponsorshipDiscount",amount:2,race:"Narn"}]}}}),
  behavior({id:"enhancement.khari-citadel",enhancement:{global:true,characterTraitAura:{trait:"Kha'Ri",abilities:["diplomacy","intrigue","leadership"],amount:1,resistMembers:{trait:"Member of the Kha'Ri",per:2}}}}),
  behavior({id:"enhancement.popular-tariffs",enhancement:{global:true,suspendFreeTradeAtTension:4}}),
  behavior({id:"enhancement.young-races-rise",enhancement:{global:true,shadowWarThresholdPerBabylon:5}}),
  behavior({id:"enhancement.zero-sum-game",enhancement:{global:true,suppressDuplicateAgendaPower:true}}),
  behavior({id:"enhancement.obstacles-to-victory",enhancement:{attachTo:"any-in-play",requireHostType:"agenda",hostControl:"any",allowNeutralizedHost:true,uniquePerHost:true,halveHostAgendaPower:true}}),
  behavior({id:"event.diplomatic-blunder",event:{influenceCost:1,target:"character",readyTarget:{ability:"diplomacy",above:1},recordEffects:true,ops:[{op:"setCurrentAbility",ability:"diplomacy",value:1}]}}),
  behavior({id:"event.lack-of-subtlety",event:{influenceCost:1,target:"character",readyTarget:{ability:"intrigue",above:1},recordEffects:true,ops:[{op:"setCurrentAbility",ability:"intrigue",value:1}]}}),
  behavior({id:"event.the-fen",event:{influenceCost:1,target:"fleet",staysUntilEndOfTurn:true,readyTarget:{},recordEffects:true,ops:[{op:"printedAbility",ability:"military",amount:-5,floor:0,until:"endOfTurn"},{op:"grantCombatRestriction",restriction:"ignore-leader-military"}]}}),
  behavior({id:"enhancement.covert-allies",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,uniquePerHost:true,initiativeAbilitySnapshot:{ability:"intrigue",from:"diplomacy",excludeBehavior:"enhancement.power-posturing"}}}),
  behavior({id:"enhancement.power-posturing",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,uniquePerHost:true,initiativeAbilitySnapshot:{ability:"diplomacy",from:"intrigue",excludeBehavior:"enhancement.covert-allies"}}}),
  // Reviewed damage-protection batch; exact-text owner mappings guard these behaviors.
  behavior({id:"character.lennier",character:{abilityUseOnlyToOppose:{ability:"intrigue",conflictType:"intrigue"},damageProtection:{kind:"redirect-to-self",targetNames:["Delenn","Delenn Transformed","Delenn the Legend","Entil'zha Delenn"]}}}),
  behavior({id:"character.gdrog",character:{damageProtection:{kind:"redirect-to-led-fleet",targetRace:"Narn"}}}),
  behavior({id:"character.nafar-starting",character:{damageProtection:{kind:"reduce",amount:3,targetRace:"Narn",scope:"all-damage"}}}),
  behavior({id:"character.nafar-supporting",character:{damageProtection:{kind:"reduce",amount:3,targetRace:"Narn",scope:"attacked"}}}),
  behavior({id:"character.caliban",character:{attackResistPerOpponentMark:{mark:"strife",amount:2},activated:{rotate:true,target:"character",validateTargets:true,sustainedBoost:{kind:"suppressStrife"},ops:[]}}}),
  behavior({id:"event.dangerous-game",event:{influenceCost:4,target:"conflict",recordEffects:true,ops:[{op:"conflictPolicy",kind:"dangerous-game"}]}}),
  behavior({id:"fleet.elite-black-omega",fleet:{psiCorpsCard:true,leaderMustBeTeep:true,attackResistPerLeaderMark:"conspiracy",participationUsingMilitary:["psi","intrigue"]}}),
  behavior({id:"character.general-natok",character:{canReplaceNamed:["Na'Kal"],removeNamedOnEntry:["Na'Kal"],transferAllReplacementAttachments:true,transferReplacementMarks:true,onReplaceBanTarget:true,ledFleetResistPerMark:"strife"}}),
  behavior({id:"character.lady-natoth",character:{canReplaceNamed:["Na'Toth"],mustReplaceNamed:["Na'Toth"],transferAllReplacementAttachments:true,transferReplacementMarks:true,inherentTraits:["Lady"],attackResistMaxTensionTowardRace:"Narn"}}),
  behavior({id:"enhancement.time-stabilizer",enhancement:{attachTo:"any-in-play",requireHostTypes:["character","fleet"],hostControl:"any",allowNeutralizedHost:true,uniquePerHost:true,hostResistPerFactionCopyInBabylon4:true}}),
  behavior({id:"character.laurel-takashima",character:{activated:{rotate:true,target:"character",forbidAmbassadorTarget:true,validateTargets:true,ops:[{op:"grantSpecialAttack",spec:{ability:"target-highest",discardAfterAttack:true}}]}}}),
  behavior({id:"character.bloodhound",character:{cannotAttackPsiCorps:true,specialAttack:{ability:"psi",cost:5,targetRaces:["Human","Neutral"],targetTeep:true,retaliation:"target-faction"}}}),
  behavior({id:"character.gyor",character:{attackDamageResist:2,specialAttack:{ability:"diplomacy",targetMark:"doom",retaliation:"any"}}}),
  behavior({id:"character.tupari",character:{specialAttack:{ability:"target-highest",cost:8,retaliation:"target-faction"}}}),
  behavior({id:"character.lovell",character:{specialAttack:{ability:"intrigue",targetRaces:["Human"],discardAfterAttack:true}}}),
  behavior({id:"character.centauri-fanatic",character:{sponsorMinRaceFactions:{race:"Centauri",count:2},outsideAttackRace:{race:"Centauri",ability:"intrigue",requireTargetPositiveAbility:true}}}),
  behavior({id:"character.human-fanatic",character:{sponsorMinRaceFactions:{race:"Human",count:2},outsideAttackRace:{race:"Human",ability:"diplomacy",requireTargetPositiveAbility:true}}}),
  behavior({id:"character.minbari-fanatic",character:{sponsorMinRaceFactions:{race:"Minbari",count:2},outsideAttackRace:{race:"Minbari",ability:"diplomacy",requireTargetPositiveAbility:true}}}),
  behavior({id:"character.narn-fanatic",character:{sponsorMinRaceFactions:{race:"Narn",count:2},outsideAttackRace:{race:"Narn",ability:"leadership",requireTargetPositiveAbility:true}}}),
  behavior({id:"event.cloud-of-doom",event:{influenceCost:1,target:"none",recordEffects:true,ops:[{op:"turnRule",kind:"doom-rotation-damage"}]}}),
  behavior({id:"event.mob-violence",event:{influenceCost:1,target:"none",recordEffects:true,ops:[{op:"turnRule",kind:"same-race-attack-damage"}]}}),
  behavior({id:"event.precise-targeting",event:{influenceCost:3,target:"none",recordEffects:true,ops:[{op:"turnRule",kind:"fleet-severe-to-leader"}]}}),
  behavior({id:"event.the-opposition-rises",event:{influenceCost:1,target:"faction",allowSelfFactionTarget:true,recordEffects:true,ops:[{op:"turnRule",kind:"unrest-play-surcharge"}]}}),
  behavior({id:"event.behind-the-curve",event:{influenceCost:1,target:"none",recordEffects:true,ops:[{op:"turnRule",kind:"halve-sponsored-abilities"}]}}),
  behavior({id:"event.open-season",event:{influenceCost:6,target:"none",recordEffects:true,ops:[{op:"turnRule",kind:"open-season"}]}}),
  behavior({id:"fleet.expeditionary",fleet:{outsideAttackAtTension:5}}),
  behavior({id:"character.neroon-home-ambassador",character:{startingHomeFaction:true}}),
  behavior({id:"character.kalain",character:{cannotLeadFleetNames:["Homeworld Fleet","Picket Fleet","Colonial Fleet"],ledFleetReciprocalAttack:{race:"Human",tensionRaces:["Human","Minbari"]},discardWhenLedFleetNeutralized:true}}),
  behavior({id:"character.jha-dur",character:{ledFleetsMayBeAttackedOutsideConflict:true}}),
  behavior({id:"event.age-of-exploration",event:{influenceCost:2,target:"none",recordEffects:true,ops:[{op:"scheduleEconomy",kind:"locations"}]}}),
  behavior({id:"event.concentrated-effort",event:{influenceCost:5,target:"none",recordEffects:true,ops:[{op:"scheduleEconomy",kind:"second-conflict"}]}}),
  behavior({id:"event.mu-tai-exhibition",event:{influenceCost:1,target:"none",recordEffects:true,ops:[{op:"scheduleEconomy",kind:"strife-sponsors"}]}}),
  behavior({id:"event.reap-the-whirlwind",event:{influenceCost:1,target:"none",recordEffects:true,ops:[{op:"scheduleEconomy",kind:"marks"}]}}),
  behavior({id:"event.rebuilding-effort",event:{influenceCost:0,target:"faction",allowSelfFactionTarget:true,recordEffects:true,ops:[{op:"scheduleEconomy",kind:"catchup-draw"}]}}),
  behavior({id:"event.a-moment-of-beauty",event:{influenceCost:1,target:"none",oncePerTurn:true,recordEffects:true,ops:[{op:"scheduleFactionAllowances",eligibility:"vorlon",amount:3}]}}),
  behavior({id:"event.cooperative-measure",event:{influenceCost:2,target:"none",oncePerTurn:true,recordEffects:true,ops:[{op:"scheduleFactionAllowances",eligibility:"isa",amount:2,perRecipient:true}]}}),
  behavior({id:"event.invent-the-future",event:{influenceCost:0,target:"none",recordEffects:true,ops:[{op:"councilVote",spec:{pass:[{kind:"forceInfluence",amount:-1,perYes:true},{kind:"babylon",amount:1}],fail:[{kind:"readyPayment",who:"actor",amount:4,timing:"ready"}]}}]}}),
  behavior({id:"event.trade-sanctions",event:{influenceCost:0,target:"faction",allowSelfFactionTarget:true,recordEffects:true,ops:[{op:"councilVote",spec:{pass:[{kind:"babylon",amount:1},{kind:"readyPayment",who:"target",amount:4,timing:"endReady"}],fail:[]}}]}}),
  behavior({id:"event.trade-war",event:{influenceCost:2,target:"none",recordEffects:true,ops:[{op:"scheduleReadyPayment",amount:2,timing:"endReady",perFreeTrade:true}]}}),
  behavior({"id": "event.affirmation-of-support", "event": {"influenceCost": 1, "target": "conflict", "recordEffects": true, "ops": [{"op": "councilVote", "spec": {"pass": [{"kind": "conflictStrength", "role": "support", "amount": "babylon"}], "fail": [{"kind": "conflictStrength", "role": "oppose", "amount": "no"}]}}], "requireOpposableConflict": true}}),
  behavior({"id": "event.peace-accord", "event": {"influenceCost": 1, "target": "none", "recordEffects": true, "ops": [{"op": "councilVote", "spec": {"pass": [{"kind": "tensions", "amount": -1, "minimum": 1}], "fail": [{"kind": "babylon", "amount": -2}]}}]}}),
  behavior({"id": "event.spirit-of-cooperation", "event": {"influenceCost": 0, "target": "none", "recordEffects": true, "ops": [{"op": "councilVote", "spec": {"pass": [{"kind": "ambassadorMark", "mark": "destiny", "amount": 1}, {"kind": "drawYesVoters", "amount": 2}], "fail": [{"kind": "discardActor", "amount": 2}]}}]}}),
  behavior({"id": "event.support-babylon-5", "event": {"influenceCost": 0, "target": "none", "recordEffects": true, "ops": [{"op": "councilVote", "spec": {"always": [{"kind": "babylon", "amount": 1, "perVote": "yes"}], "pass": [{"kind": "babylon", "amount": 1}], "fail": []}}], "rotateControlledCharacter": {"ambassador": true}}}),
  behavior({"id": "aftermath.grievance", "aftermath": {"needsWon": true, "needsParticipant": false, "needsSupported": false, "conflictTypes": [], "immediate": true, "immediatePerTarget": true, "useSelectedFilter": false, "target": "initiator-faction", "anyPlayerMayPlay": true, "ops": [{"op": "councilVote", "spec": {"pass": [{"kind": "targetInfluence", "amount": -1}, {"kind": "actorInfluence", "amount": 1}, {"kind": "babylon", "amount": 1}], "fail": [{"kind": "actorInfluence", "amount": -1}]}}]}}),
  behavior({"id": "event.a-time-for-heroes", "event": {"influenceCost": 0, "target": "none", "recordEffects": true, "abilityTrade": {"ability": "leadership", "penalties": ["intrigue", "diplomacy"]}, "ops": []}}),
  behavior({"id": "event.cloak-and-dagger", "event": {"influenceCost": 0, "target": "none", "recordEffects": true, "abilityTrade": {"ability": "intrigue", "penalties": ["diplomacy", "leadership"]}, "ops": []}}),
  behavior({"id": "event.silver-tongue", "event": {"influenceCost": 0, "target": "none", "recordEffects": true, "abilityTrade": {"ability": "diplomacy", "penalties": ["intrigue", "leadership"]}, "ops": []}}),
  behavior({"id": "event.war-of-information", "event": { psiSpecificModifier:true,"influenceCost": 0, "target": "none", "recordEffects": true, "abilityTrade": {"ability": "psi", "penalties": ["diplomacy", "intrigue", "leadership"], "teeps": true}, "ops": []}}),
  behavior({"id": "event.a-meeting-of-minds", "event": {"influenceCost": 1, "target": "character", "recordEffects": true, "rotateControlledMinPsi": 1, "requireTargetPositivePsi": true, "rotationSourceDifferentFromTarget": true, "ops": [{"op": "boostNonzeroFromRotationPsi"}]}}),
  behavior({"id": "aftermath.a-good-lead", "aftermath": {"needsWon": true, "needsParticipant": false, "needsSupported": false, "conflictTypes": [], "immediate": false, "useSelectedFilter": false, "validateTargetEntries": true, "remainsInPlay": true, "uniquePerHost": true, "target": "any-participant", "requireTargetOwnController": true, "requireTargetInitiatorFaction": true, "allowParticipantLeaders": true, "ops": [], "requireTargetTraitsAny": ["Crusade", "Explorer", "Legacy"], "requireConflictTraitsAny": ["Crusade", "Explorer", "Legacy"], "requireTargetSupporting": true, "activatedChoices": [{"rotate": false, "allowRotated": true, "validateTargets": true, "target": "none", "choiceId": "main-deck", "label": "Discard to draw 2 from your deck", "discardSelf": true, "ops": [{"op": "drawCards", "amount": 2}]}, {"rotate": false, "allowRotated": true, "validateTargets": true, "target": "none", "choiceId": "crusade-pile", "label": "Discard to draw 2 from your Crusade pile", "discardSelf": true, "requireCrusadePile": true, "ops": [{"op": "drawCrusadeCards", "amount": 2}]}]}}),
  behavior({"id": "aftermath.a-show-of-guile", "aftermath": {"needsWon": true, "needsParticipant": false, "needsSupported": false, "conflictTypes": ["intrigue"], "immediate": false, "useSelectedFilter": false, "validateTargetEntries": true, "remainsInPlay": true, "uniquePerHost": true, "target": "own-ambassador", "requireTargetOwnController": true, "requireTargetInitiatorFaction": true, "allowParticipantLeaders": true, "ops": [], "requireOpposingCharacterNeutralized": true, "hostParticipation": {"conflictType": "intrigue", "ability": "diplomacy"}, "discardWhenHostFactionLosesConflictType": "intrigue"}}),
  behavior({"id": "aftermath.pieces-of-the-puzzle", "aftermath": {"needsWon": true, "needsParticipant": false, "needsSupported": false, "conflictTypes": [], "immediate": false, "useSelectedFilter": false, "validateTargetEntries": true, "remainsInPlay": true, "uniquePerHost": true, "target": "any-participant", "participantTypes": ["character", "fleet", "location"], "requireTargetOwnController": true, "requireTargetInitiatorFaction": true, "allowParticipantLeaders": true, "ops": [], "activated": {"rotate": false, "allowRotated": true, "validateTargets": true, "target": "none", "discardMatchingAftermaths": 3, "ops": [{"op": "gainInfluence", "amount": 1}]}}}),
  behavior({"id": "aftermath.refuge", "aftermath": {"needsWon": true, "needsParticipant": false, "needsSupported": false, "conflictTypes": [], "immediate": false, "useSelectedFilter": false, "validateTargetEntries": true, "remainsInPlay": true, "uniquePerHost": true, "target": "none", "requireTargetOwnController": true, "requireTargetInitiatorFaction": true, "allowParticipantLeaders": true, "ops": [], "factionAftermath": true, "requireConflictTraitsAny": ["Explorer"], "activated": {"rotate": true, "validateTargets": true, "target": "controlled-character", "requireTargetTrait": "Explorer", "ops": [{"op": "grantCombatRestriction", "restriction": "no-being-attacked"}]}}}),
  behavior({"id": "aftermath.the-one", "aftermath": {"needsWon": true, "needsParticipant": false, "needsSupported": false, "conflictTypes": [], "immediate": false, "useSelectedFilter": false, "validateTargetEntries": true, "remainsInPlay": true, "uniquePerHost": true, "target": "any-participant", "participantTypes": ["character", "fleet", "location"], "requireTargetOwnController": false, "requireTargetInitiatorFaction": true, "allowParticipantLeaders": true, "ops": [], "requireTargetMarksAmong": {"marks": ["destiny"], "amount": 3}, "requireConflictIsBabylon4": true, "activatedChoices": [{"rotate": false, "allowRotated": true, "validateTargets": true, "target": "none", "choiceId": "shadow", "label": "Discard to reduce Shadow influence", "discardSelf": true, "ops": [{"op": "reduceInfluencePerAttachedHostDestiny", "pool": "shadow"}]}, {"rotate": false, "allowRotated": true, "validateTargets": true, "target": "none", "choiceId": "vorlon", "label": "Discard to reduce Vorlon influence", "discardSelf": true, "ops": [{"op": "reduceInfluencePerAttachedHostDestiny", "pool": "vorlon"}]}, {"rotate": false, "allowRotated": true, "validateTargets": true, "target": "none", "choiceId": "babylon", "label": "Discard to reduce Babylon 5 influence", "discardSelf": true, "ops": [{"op": "reduceInfluencePerAttachedHostDestiny", "pool": "babylon"}]}]}}),

  behavior({"id": "character.administrator-drake", "character": {"sponsorMarksRequired": {"mark": "conspiracy", "amount": 4}, "abilityWhile": {"ability": "diplomacy", "amount": 4, "role": "oppose", "conflictType": "diplomacy", "targetsController": true, "targetsFactionOnly": true}, "activated": {"validateTargets": true,"rotate": true, "target": "none", "ops": [{"op": "bankSponsorshipDiscount", "amount": 2, "trait": "Psi Corps"}]}}}),
  behavior({"id": "group.efficiency-engineers", "group": {"sponsorWithoutRotation": true, "sponsorEnhancements": true}}),
  behavior({"id": "character.general-hague", "constructionDiscount": {"amount": 2, "fleetsOnly": true}, "character": {"activated": {"validateTargets": true,"rotate": true, "target": "none", "ops": [{"op": "addConstructionToken"}]}}}),
  behavior({"id": "location.quadrant-14", "constructionDiscount": {"amount": 2, "fleetsOnly": true}, "location": {"activated": {"validateTargets": true,"rotate": true, "target": "none", "ops": [{"op": "addConstructionToken"}]}}}),
  behavior({"id": "location.ragesh-iii", "constructionDiscount": {"amount": 1, "fleetsOnly": false}, "location": {"activated": {"validateTargets": true,"rotate": true, "target": "none", "ops": [{"op": "addConstructionToken"}]}}}),

  behavior({"id": "aftermath.crisis-of-self", "aftermath": {"uniquePerHost": true,"requireTargetInitiatorFaction": true,"needsParticipant": false, "needsSupported": false, "conflictTypes": [], "immediate": false, "useSelectedFilter": false, "validateTargetEntries": true, "needsWon": false, "target": "any-participant", "requireNotAmbassador": true, "allowParticipantLeaders": true, "remainsInPlay": true, "hostReadyDoublePrintedCostAndDiscard": true, "ops": [{"op": "rotateTargetIfReady"}]}}),
  behavior({"id": "aftermath.disenchantment", "aftermath": {"requireTargetInitiatorFaction": true,"needsParticipant": false, "needsSupported": false, "conflictTypes": [], "immediate": false, "useSelectedFilter": false, "validateTargetEntries": true, "needsWon": false, "target": "any-participant", "requireNotAmbassador": true, "requireTargetInnerCircle": true, "allowParticipantLeaders": true, "ops": [{"op": "demoteTargetToSupport"}, {"op": "skipNextReady"}]}}),
  behavior({"id": "aftermath.first-one-intervention", "aftermath": {"anyPlayerMayPlay": true,"needsParticipant": true, "needsSupported": false, "conflictTypes": [], "immediate": false, "useSelectedFilter": false, "validateTargetEntries": true, "needsWon": false, "target": "participant-fleet", "requireShadowWarAndNoElderMarks": true, "requireTargetSupportedElderConflict": true, "ops": [{"op": "neutralizeTarget"}]}}),
  behavior({"id": "aftermath.battle-tested", "aftermath": {"anyPlayerMayPlay": true,"needsParticipant": true, "needsSupported": false, "conflictTypes": ["military"], "immediate": false, "useSelectedFilter": false, "validateTargetEntries": true, "needsWon": null, "target": "any-participant", "allowParticipantLeaders": true, "requireTargetOwnController": false, "requireTargetInitiatorFaction": false, "ops": [], "requireLedParticipantFleet": true, "losingLedFleetThresholdReduction": 2, "remainsInPlay": true, "uniquePerHost": true, "hostAbilityBonus": {"ability": "leadership", "amount": 1}}}),
  behavior({"id": "aftermath.breaking-news", "aftermath": {"immediatePerTarget": true,"needsParticipant": false, "needsSupported": false, "conflictTypes": ["diplomacy"], "immediate": true, "useSelectedFilter": false, "validateTargetEntries": true, "needsWon": true, "target": "any-participant", "allowParticipantLeaders": true, "requireTargetOwnController": true, "requireTargetInitiatorFaction": true, "ops": [{"op": "promoteReversibly"}, {"op": "removeDamage", "kind": "normal", "amount": 9007199254740991}, {"op": "removeDamage", "kind": "severe", "amount": 9007199254740991}], "requireBoldTrait": "Media", "requireTargetSupportingRow": true}}),
  behavior({"id": "aftermath.natural-born-leader", "aftermath": {"needsParticipant": false, "needsSupported": false, "conflictTypes": [], "immediate": false, "useSelectedFilter": false, "validateTargetEntries": true, "needsWon": true, "target": "own-ambassador", "allowParticipantLeaders": true, "requireTargetOwnController": true, "requireTargetInitiatorFaction": true, "ops": [], "requireTargetDestiny": 2, "requireOpposable": true, "chooseAbilityPerSupportingFaction": true, "remainsInPlay": true, "uniquePerHost": true}}),
  behavior({"id": "aftermath.new-team", "aftermath": {"immediatePerTarget": true,"needsParticipant": false, "needsSupported": false, "conflictTypes": [], "immediate": true, "useSelectedFilter": false, "validateTargetEntries": true, "needsWon": null, "target": "any-participant", "allowParticipantLeaders": true, "requireTargetOwnController": true, "requireTargetInitiatorFaction": true, "ops": [{"op": "promoteReversibly"}], "requireTargetSupporting": true, "requireTargetSupportingRow": true, "requireMatchingSupportedTraits": ["Crusade", "Explorer", "Legacy"]}}),
  behavior({"id": "aftermath.personal-sacrifice", "aftermath": {"needsParticipant": false, "needsSupported": false, "conflictTypes": [], "immediate": false, "useSelectedFilter": false, "validateTargetEntries": true, "needsWon": true, "target": "any-participant", "allowParticipantLeaders": true, "requireTargetOwnController": true, "requireTargetInitiatorFaction": true, "ops": [], "requireTargetAmbassador": true, "remainsInPlay": true, "uniquePerHost": true, "hostNeutralizationReduction": 2, "hostDiplomacySupport": 2}}),
  behavior({"id": "aftermath.with-a-sacrifice", "aftermath": {"needsParticipant": false, "needsSupported": false, "conflictTypes": [], "immediate": false, "useSelectedFilter": false, "validateTargetEntries": true, "needsWon": true, "target": "character", "targetAllControlledCharacters": true, "requireTitleWords": ["Lord", "Lady"], "requireTargetSupportingRow": true, "forbidTargetNeutralized": true, "requireOwnMultipleNeutralizedInConflict": true, "ops": [{"op": "promoteTargetToInnerCircle"}]}}),
  behavior({"id": "aftermath.flashback", "aftermath": {"needsParticipant": false, "needsSupported": false, "conflictTypes": [], "immediate": false, "useSelectedFilter": false, "validateTargetEntries": true, "needsWon": null, "target": "none", "requireBabylon4Conflict": true, "ops": [{"op": "offerDiscardedConflict"}]}}),
  behavior({ id: "enhancement.afraid-of-the-dark", enhancement: { global: true, shadowRequirementUnrestSurcharge: true } }),
  behavior({ id: "enhancement.bureaucracy", enhancement: { paidDrawCost: "hand-groups-of-four" } }),
  behavior({ id: "enhancement.domestic-concerns", enhancement: { global: true, paidDrawCost: "unrest-minus-one", onSponsored: [{ op: "drawCards", amount: 1 }] } }),
  behavior({ id: "enhancement.guerillas", enhancement: { global: true, sponsorCostPerPlayer: true, globalPowerPenaltyUnrestMinusOne: true } }),
  behavior({ id: "enhancement.test-of-merit", enhancement: { requiresConflictWinToCheckVictory: true } }),
  behavior({ id: "character.bester-free-draw", character: { cannotPromote: true, mandatoryFreeDrawCount: 2 } }),
  behavior({ id: "character.drigo", character: { enhancementOnSelfDiscount: 2 } }),
  behavior({ id: "character.sandra-hiroshi", character: { ownEventOnSelfDiscount: 3 } }),
  behavior({ id: "character.max-eilerson", character: { enhancementUniversalRace: true } }),
  behavior({ id: "location.racial-homeworld", location: { racialHomeworld: true, rotateForConflictInfluenceBonus: 1 } }),
  behavior({ id: "group.lurkers", group: { activated: { rotate: true, target: "any-in-play", targetParticipatingConflictType: "intrigue", validateTargets: true, ops: [{ op: "dealDamage", amount: 1, attack: false }] } } }),
  behavior({id:"fixture.conflict.raises-tensions",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"adjustTension",amount:1}]}}),
  behavior({id:"conflict.psi-corps-inspection",conflict:{conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0}}),
  behavior({id:"event.portents",event:{influenceCost:1,target:"none",recordEffects:true,rotationInspectionTrait:"Seeress",ops:[{op:"inspectHandsFromRotations"}]}}),
  behavior({id:"group.psi-corps-intelligence-original",group:{additionalPsiInspection:true,psiCorpsCard:true,sponsorOutsideCorpsQuota:true,activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"inspectDeckAndBottom",amount:2,who:"actor"}]}}}),
  behavior({id:"group.psi-corps-intelligence",group:{additionalPsiInspection:true,psiCorpsCard:true,sponsorOutsideCorpsQuota:true,halfCostWithPsiCopAmbassador:true,activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"inspectDeckAndBottom",amount:2,who:"actor"}]}}}),
  behavior({id:"group.ranger-operations",group:{activated:{rotate:true,influenceCost:5,target:"faction",validateTargets:true,ops:[{op:"revealSponsorTopCharacter"}]}}}),
  behavior({id:"character.abbut",character:{activatedChoices:[{choiceId:"inspect",label:"Rotate to inspect a deck's bottom ten",rotate:true,target:"faction",allowSelfFactionTarget:true,validateTargets:true,ops:[{op:"inspectCards",zone:"deck",amount:10,deckEnd:"bottom",deckOwner:"target"}]},{choiceId:"conversion",label:"Pay half current Intrigue to use Intrigue as Psi this turn",rotate:false,allowRotated:true,target:"none",currentAbilityCost:{ability:"intrigue",divisor:2},opsTargetSelf:true,validateTargets:true,ops:[{op:"grantAbilityConversion",conversion:{source:"intrigue",as:"psi"}}]}]}}),
  behavior({id:"group.government-opposition",group:{chooseEffectRaceOnEntry:true,activated:{rotate:true,target:"group",targetChosenEffectRace:true,payTargetPrintedCost:true,payTargetPrintedCostWithoutDiscount:true,validateTargets:true,ops:[{op:"suppressTextUntilEot",anyCard:true}]}}}),
  behavior({id:"group.heralds-of-the-grey",group:{activated:{rotate:true,target:"none",rotateNamedCost:{name:"Grey Council Fleet",type:"fleet"},validateTargets:true,ops:[{op:"boostRaceCharacters",race:"Minbari",excludeTrait:"Grey Council Member",abilities:["diplomacy","leadership"],amount:1}]}}}),
  behavior({id:"group.influential-lords",group:{activatedChoices:[{choiceId:"diplomacy",label:"Provide +5 Diplomacy support",rotate:true,target:"conflict",requireInfluenceRewardRace:"Centauri",supportStrengthAbility:"diplomacy",fixedRewardSupport:5,validateTargets:true,ops:[]},{choiceId:"intrigue",label:"Provide +3 Intrigue support",rotate:true,target:"conflict",requireInfluenceRewardRace:"Centauri",supportStrengthAbility:"intrigue",fixedRewardSupport:3,validateTargets:true,ops:[]}]}}),
  behavior({id:"group.nightwatch-enforcers",group:{activated:{rotate:false,allowRotated:true,target:"none",pickOwnTensionRace:true,signedDelta:true,validateTargets:true,ops:[{op:"adjustTensionFromTargetRace",amount:2},{op:"adjustUnrest",who:"actor",amount:1}]}}}),
  behavior({id:"group.saboteurs",group:{sponsorLimitPerSeat:1,activated:{rotate:true,target:"conflict",oppositionPerInitiatorUnrest:3,validateTargets:true,ops:[]}}}),
  behavior({id:"character.frederick-lantz",character:{mustOpposeTensionRaisingConflict:true}}),
  behavior({id:"character.lou-welch",character:{activated:{rotate:true,discardSelf:true,target:"conflict",conflictTypes:["diplomacy","intrigue"],requireConflictBabylonLoss:true,validateTargets:true,ops:[{op:"cancelConflict"}]}}}),
  behavior({id:"enhancement.momentum",enhancement:{targetFaction:true,extraCardConflict:true,discardWhenTargetLosesConflict:true}}),
  behavior({id:"enhancement.peaceful-solutions",enhancement:{warInitiationPaymentUnlessAboveBabylon:5}}),
  behavior({id:"enhancement.win-win-schemes",enhancement:{targetFaction:true,requireSponsorRace:"Drakh",drakhSponsorshipOnly:true,chaosOnOtherLoyalSponsor:1}}),
  behavior({ id: "character.na-mel", character: { activated: { rotate: true, discardSelf: true, target: "conflict", conflictType: "intrigue", validateTargets: true, ops: [{ op: "cancelConflict" }] } } }),
  behavior({ id: "character.jeffrey-sinclair", character: { activated: { rotate: true, target: "none", validateTargets: true, ops: [{ op: "turnRule", kind: "avert-tension", race: "Human", fromRace: "Minbari" }] } } }),
  behavior({ id: "character.lennan", character: { activated: { rotate: false, allowRotated: true, discardSelf: true, target: "none", requireLeadingFleet: true, validateTargets: true, ops: [{ op: "repairLedFleet", leadershipMultiplier: 2 }] } } }),
  behavior({ id: "character.lyndisty", character: { activated: { rotate: true, target: "character", targetPrintedRace: "Narn", forbidOwnTarget: true, requireDamagedNotNeutralizedThisTurn: true, validateTargets: true, ops: [{ op: "dealDamage", amount: 3, attack: false }] } } }),
  behavior({ id: "character.luhf-syhf", character: { innerCircleAbilityAura: { ability: "diplomacy", amount: -1, excludeTrait: "Pak'ma'ra" } } }),
  behavior({ id: "character.llort-bodyguard", character: { sponsorAsRaceFactionCount: { race: "Non-Aligned", count: 2 } } }),
  behavior({ id: "location.balus", location: { removeWhenNeutralized: true, activated: { rotate: true, target: "none", validateTargets: true, ops: [{ op: "drawCards", amount: 1 }] } } }),
  behavior({ id: "location.immolan-v", location: { activated: { rotate: true, target: "none", requireAmbassadorSupporting: true, validateTargets: true, sustainedBoost: { kind: "ability", ability: "intrigue", amount: 3, actorAmbassador: true }, ops: [] } } }),
  behavior({ id: "location.centauri-beta-i", location: { activated: { rotate: true, target: "character", targetPrintedRace: "Centauri", requireTargetCurrentAbility: { ability: "leadership", equals: 0 }, validateTargets: true, sustainedBoost: { kind: "ability", ability: "leadership", amount: 3 }, ops: [] } } }),
  behavior({ id: "location.tolonius-vii", location: { halveEnhancementSponsorCost: true } }),
  behavior({ id: "location.border-world", location: { controlledFleetMilitaryOnDefense: { printedRace: "Minbari", amount: 1 } } }),
  behavior({ id: "character.acolyte", character: { optionalSponsorDiscount: { amount: 2, race: "Minbari", actions: ["sponsor", "promote"] } } }),
  behavior({id:"event.arms-race",event:{influenceCost:0,target:"none",fleetSponsorByRace:true,recordEffects:true,ops:[]}}),
  behavior({ id: "event.affirm-alliance", event: { influenceCost: 0, target: "none", sponsorAction: "affirm-alliance", recordEffects: true, ops: [] } }),
  behavior({ id: "event.crawling-chaos", event: { influenceCost: 0, target: "none", sponsorAction: "crawling-chaos", requireDrakhFaction: true, recordEffects: true, ops: [] } }),
  behavior({ id: "event.hindsight", event: { influenceCost: 0, target: "none", sponsorAction: "hindsight", recordEffects: true, ops: [] } }),
  behavior({ id: "event.seductive-arguments", event: { influenceCost: 0, target: "none", sponsorAction: "seductive", recordEffects: true, ops: [] } }),
  behavior({ id: "event.dedicated-follower", event: { influenceCost: 4, target: "none", ambassadorDestinyConversion: true, recordEffects: true, ops: [] } }),
  behavior({ id: "event.taree", event: { influenceCost: 5, target: "character", recordEffects: true, ops: [{ op: "raceDrink", boostRace: "Narn", damageRace: "Centauri" }] } }),
  behavior({ id: "event.living-legends", event: { influenceCost: 3, target: "none", recordEffects: true, ops: [{ op: "boostCharactersPerDestiny" }] } }),
  behavior({ id: "event.time-of-decision", event: { influenceCost: 3, target: "character", requireTargetMarksAll: ["doom", "destiny"], chooseDoomDestinyConversion: true, recordEffects: true, ops: [] } }),
  behavior({ id: "event.power-of-darkness", event: { influenceCost: 3, target: "controlled-character", targetPrintedRace: "Drakh", requireDrakhFaction: true, recordEffects: true, irreversibleEffectReason: "A drawn card cannot be unrevealed (REV03).", ops: [{ op: "grantChaosPerTargetMarks", mark: "shadow", base: 1 }, { op: "drawCards", amount: 1 }] } }),
  behavior({ id: "event.avert-incident", event: { influenceCost: 4, target: "none", recordEffects: true, ops: [{ op: "turnRule", kind: "avert-tension" }] } }),
  behavior({ id: "event.block-progress", event: { influenceCost: 1, target: "none", recordEffects: true, ops: [{ op: "turnRule", kind: "block-transfers" }] } }),
  behavior({ id: "event.bogged-down", event: { influenceCost: 3, target: "none", recordEffects: true, ops: [{ op: "turnRule", kind: "bogged-down" }] } }),
  behavior({ id: "event.in-chaos-uncertainty", event: { influenceCost: 8, target: "none", recordEffects: true, marksRequired: 2, requireFactionMarks: { mark: "shadow", amount: 2 }, ops: [{ op: "turnRule", kind: "ignore-aftermath-outcome" }] } }),
  behavior({ id: "event.status-quo", event: { influenceCost: 4, target: "none", marksRequired: 1, requireFactionMarks: { mark: "vorlon", amount: 1 }, recordEffects: true, ops: [{ op: "conflictPolicy", kind: "protect-aftermath" }] } }),
  behavior({ id: "event.tense-situation", event: { influenceCost: 0, target: "conflict", effectTextCost: "ready-neutral-characters", recordEffects: true, ops: [{ op: "conflictPolicy", kind: "exclude-neutral" }] } }),
  behavior({ id: "event.insufficient-support", event: { influenceCost: 4, target: "conflict", recordEffects: true, ops: [{ op: "conflictPolicy", kind: "insufficient-support" }] } }),
  behavior({ id: "event.lockdown", event: { influenceCost: 0, target: "none", effectTextCost: "intrigue-conflicts", recordEffects: true, ops: [{ op: "conflictPolicy", kind: "intrigue-opposition" }] } }),
  behavior({ id: "event.uncertain-times", event: { influenceCost: 0, target: "none", recordEffects: true, ops: [{ op: "conflictPolicy", kind: "neutral-sponsor-cost", throughNextTurn: true }] } }),
  behavior({ id: "event.news-of-galactic-import", event: { influenceCost: 1, target: "none", recordEffects: true, ops: [{ op: "turnRule", kind: "no-conflicts", nextTurn: true }] } }),
  behavior({ id: "enhancement.held-back", enhancement: { blocksStandardVictoryAtUnrest: 5 } }),
  behavior({ id: "enhancement.government-hostility", enhancement: { targetFaction: true, oppositionPerTargetUnrest: true, discardAtTargetUnrestAtMost: 1 } }),
  behavior({ id: "enhancement.ivory-towers", enhancement: { global: true, onSponsored: [{ op: "drawCards", amount: 1 }], forbidOwnLocationRotationAtUnrest: 3 } }),
  behavior({ id: "enhancement.judgement-success", enhancement: { targetFaction: true, unrestOnTargetConflictOutcome: { win: -1, loss: 1 } } }),
  behavior({ id: "enhancement.prejudice-grows", enhancement: { targetFaction: true, unrestOnTargetForeignCharacterSponsor: 1 } }),
  behavior({ id: "enhancement.hacker", enhancement: { attachTo: "character", uniquePerHost: true, hostControl: "any", allowNeutralizedHost: true, hostAbilityWhenFactionTargeted: { conflictType: "intrigue", ability: "intrigue", amount: 2, faction: "source" }, hostMarkWhileParticipatingUsing: { ability: "intrigue", mark: "strife", amount: 1 } } }),
  behavior({ id: "enhancement.egyptian-god", enhancement: { attachTo: "any-in-play", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, forbidAmbassador: true, protectHostFromOtherEvents: true } }),
  behavior({ id: "enhancement.exploitation", enhancement: { attachTo: "location", allowNeutralizedHost: true, uniquePerHost: true, requireForeignRaceLocation: true, restoreCapturedLocationText: true } }),
  behavior({id:"event.find-focus",event:{influenceCost:8,target:"none",findFocus:true,irreversibleEffectReason:"Search and shuffle cannot be reversed (REV01).",ops:[{op:"findFocusAgenda"}]}}),
  behavior({id:"aftermath.foiled-scheme",aftermath:{needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"initiator-agenda",failedMarginAtLeast:25,suppressHostAgendaPower:true,transferOnAgendaReplacement:true,remainsInPlay:true,validateTargetEntries:true,ops:[]}}),
  behavior({id:"character.deep-agent",character:{onSponsoredLoyaltyToController:true,selfTraitAbilityBonus:{trait:"Nightwatch",ability:"intrigue",amount:2},activated:{rotate:true,influenceCost:4,target:"faction",requireSourceTrait:"Nightwatch",targetForeignFactionRace:true,validateTargets:true,ops:[{op:"turnRule",kind:"no-free-draws"}]}}}),
  behavior({id:"enhancement.new-opportunities",enhancement:{global:true,globalPaidDrawAction:{cost:5}}}),
  behavior({id:"group.the-right-contacts",group:{firstFreeDrawTypeGuess:true}}),
  behavior({id:"event.relaxation",event:{influenceCost:0,target:"faction",recordEffects:true,staysUntilEndOfTurn:true,ops:[{op:"turnRule",kind:"relaxation"}]}}),
  behavior({id:"event.state-visit",event:{influenceCost:0,target:"none",forbidActorIsa:true,ops:[],modes:[
    {id:"draw",label:"Rotate your ambassador to draw a card",event:{influenceCost:0,target:"none",forbidActorIsa:true,rotateAmbassadorCost:true,requiredDrawCards:1,irreversibleEffectReason:"A drawn card cannot be unrevealed (REV03).",ops:[]}},
    ...(["diplomacy","intrigue","psi","leadership"] as const).map(ability=>({id:ability,label:`Give a character +2 ${ability}`,event:{influenceCost:0,target:"character" as const,forbidActorIsa:true,recordEffects:true,ops:[{op:"continuousAbility" as const,ability,amount:2,until:"endOfTurn" as const,requiresExistingPsi:ability==="psi"}]}})),
    {id:"heal",label:"Remove all severe damage from one of your Inner Circle characters",event:{influenceCost:0,target:"character",forbidActorIsa:true,targetOwnInnerCircle:true,recordEffects:true,ops:[{op:"removeDamage",kind:"severe",amount:Number.MAX_SAFE_INTEGER}]}}
  ]}}),
  behavior({id:"location.transfer-point-io",location:{optionalSponsorDiscountPerNamedCard:"Trade Pact"}}),
  behavior({id:"character.wade",character:{costDiscountFromHighestRacePsi:true}}),
  behavior({id:"group.underground-railroad",group:{discardIfControllerHasCharacterTrait:"Psi Cop",readyNeutralTeepDiscount:2,activated:{rotate:true,target:"character",requireNeutralTeep:true,validateTargets:true,ops:[{op:"grantCombatRestriction",restriction:"no-psi-attacks"}]}}}),
  behavior({id:"character.surgeon-of-darkness",character:{sponsoredCharacterEnhancementsIrrevocable:true,ownChaosEnhancementDiscount:true,activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"grantChaos",amount:1}]}}}),
  behavior({id:"fixture.character.irrevocable-sponsor",character:{sponsoredCharacterEnhancementsIrrevocable:true}}),
  behavior({id:"fixture.enhancement.faction-self-only",enhancement:{targetFaction:true,targetSelfFaction:true}}),
  behavior({id:"fixture.enhancement.faction-race-only",enhancement:{targetFaction:true,targetFactionRace:"Narn"}}),
  behavior({id:"enhancement.declaration-of-principles",enhancement:{global:true,irrevocable:true,declarationOfPrinciples:true}}),
  behavior({id:"enhancement.the-rangers",enhancement:{global:true,rangersIsaPolicy:true,requireIsaSponsor:true,irrevocableAtIsaMembers:3}}),
  behavior({id:"conflict.universal-policeman",isaAftermathPolicy:"universal-policeman",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"becomeIsaGlobalAftermath"}]}}),
  behavior({id:"fixture.fleet.isa-admission",fleet:{sponsorAnyFaction:true,sponsorRequireIsaMember:true}}),
  behavior({id:"fixture.fleet.shadow-history-admission",fleet:{sponsorAnyFaction:true,sponsorAfterShadowWarAndNamedEntry:"The White Star"}}),
  behavior({id:"fixture.fleet.elder-admission",fleet:{sponsorAnyFaction:true,sponsorMarksRequired:{mark:"vorlon",amount:2}}}),
  behavior({id:"fixture.fleet.marked-leadership",fleet:{militaryWhileLedByMark:{mark:"destiny",amount:3}}}),
  behavior({id:"fixture.fleet.isa-custody",fleet:{requireIsaControllerOrTransferDiscard:true}}),
  behavior({id:"fixture.fleet.unenhanceable",fleet:{cannotBeEnhanced:true}}),
  behavior({id:"fixture.conflict.drakh-only",conflict:{requireDrakhFaction:true,conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[]}}),
  behavior({id:"fixture.conflict.vorlon-mark",conflict:{requireFactionMarks:{mark:"vorlon",amount:1},conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[]}}),
  behavior({id:"fixture.conflict.elder-mark",conflict:{requireFactionMarks:{mark:"shadow",amount:1},conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[]}}),
  behavior({id:"fleet.babylon-five-fighters",fleet:{sponsorAnyFaction:true,militaryForBabylonOutcome:3,anyPlayerSupportLowerTension:true}}),
  behavior({id:"fleet.alliance-superfleet",fleet:{sponsorAnyFaction:true,sponsorRequireIsaMember:true,sponsorOtherBabylonFleets:3,militaryPerIsaMember:3,discardUnlessIsaMember:true,discardBelowBabylonInfluence:6,overrideIsaMilitaryDeclarations:true}}),
  behavior({id:"agenda.against-the-first-ones",agenda:{hidden:false,major:false,blocksStandardVictory:false,declareAgainstFirstOnes:true,fleetOutgoingAgainstRaces:{races:["Shadow","Vorlon"],amount:3}}}),
  behavior({id:"conflict.against-the-first-ones",conflict:{conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,elderTargetReward:{gain:1,loss:1}}}),
  behavior({id:"agenda.alliance-of-races",agenda:{hidden:false,major:false,blocksStandardVictory:false,transferInfluenceToBabylonPerTurn:1,babylonPowerAfterPrewarTwenty:true}}),
  behavior({id:"agenda.a-rising-power",agenda:{hidden:false,major:false,blocksStandardVictory:false,powerPerReadyCharacterAbilityTotal:{ability:"diplomacy",per:10},activated:{rotate:true,target:"conflict",conflictType:"diplomacy",requireFactionInfluenceReward:true,fixedRewardSupport:5,validateTargets:true,ops:[]}}}),
  behavior({id:"fixture.agenda.ready-diplomacy",agenda:{hidden:false,major:false,blocksStandardVictory:false,powerPerReadyCharacterAbilityTotal:{ability:"diplomacy",per:10}}}),
  behavior({id:"fleet.alliance-fleet",fleet:{sponsorAnyFaction:true,sponsorRequireIsaMember:true,requireIsaControllerOrTransferDiscard:true,attackDamageResist:3,militaryWhileLedByMark:{mark:"destiny",amount:3}}}),
  behavior({id:"fleet.intervention-force",fleet:{sponsorAnyFaction:true,sponsorAfterShadowWarAndNamedEntry:"The White Star",attackDamageResist:1,mustOpposeMilitaryLocation:true,cannotSupportOrAttackInfluenceLoss:true}}),
  behavior({id:"fixture.event.targeted-conspiracy",event:{target:"character",influenceCost:1,marksRequired:1,requireFactionMarks:{mark:"conspiracy",amount:1},recordEffects:true,ops:[{op:"dealDamage",amount:1,attack:false}]}}),
  behavior({id:"character.councilor-lashan",character:{drakhAmbassador:true,onSponsorDrakhSearch:"any",duplicateDrakhHandSearch:true,ignoreLedFleetNeutralization:true}}),
  behavior({id:"character.rimush",character:{drakhAmbassador:true,onSponsorDrakhSearch:"any",duplicateDrakhHandSearch:true,activated:{rotate:false,allowRotated:true,target:"fleet",requireLeadingFleet:true,validateTargets:true,printedPayment:{ability:"leadership",amount:1},ops:[{op:"continuousAbility",ability:"military",amount:3,until:"endOfTurn"}]}}}),
  behavior({id:"character.sharkali",character:{drakhAmbassador:true,onSponsorDrakhSearch:"group",duplicateDrakhHandSearch:true,attackedResistancePerAbility:{ability:"psi",per:2,attackAbility:"psi",roundUp:true}}}),
  behavior({id:"character.shivkala",character:{drakhAmbassador:true,onSponsorDrakhSearch:"non-ambassador",duplicateDrakhHandSearch:true,activated:{rotate:true,anyPlayer:true,requireActorDrakh:true,requireActorUnrestAbove:1,target:"none",validateTargets:true,ops:[{op:"adjustUnrest",amount:-1,who:"actor"}]}}}),
  behavior({id:"character.shsak",character:{searchRetainedAftermathCopies:true}}),
  behavior({id:"character.lindstrom",character:{retrievalAction:{from:"deck",filter:"psi-bonus-event",selection:"first",discardSource:true}}}),
  behavior({id:"character.mr-adams",character:{activatedChoices:(["diplomacy","intrigue","psi","leadership"] as const).map(ability=>({choiceId:ability,label:`Give +2 ${ability}`,rotate:true as const,target:"controlled-character" as const,targetParticipantInInfluenceTransfer:true,requireTeep:ability==="psi",validateTargets:true,ops:[{op:"continuousAbility" as const,ability,amount:2,until:"endOfTurn" as const}]}))}}),
  behavior({id:"character.lise-hampton",character:{cannotAttack:true,targetedMarkRequirementIncrease:{mark:"conspiracy",amount:1}}}),
  behavior({id:"character.mr-chase",character:{sponsorEnhancementTraitDiscount:{traits:["Weapon","Armor"],amount:2},additionalInfluencePerWarPair:true}}),
  behavior({id:"character.doctor-franklin",character:{discardWhileNamedInPlay:"Stephen Franklin",activated:{rotate:true,anyPlayer:true,target:"character",healing:"standard",validateTargets:true,ops:[]}}}),
  behavior({id:"character.john-matheson",character:{doubleOppositionWhenControllerTargeted:"psi",activatedChoices:[...(["diplomacy","intrigue","psi","leadership"] as const).map(ability=>({choiceId:ability,label:`Give +2 ${ability} while rotated`,rotate:true as const,target:"character" as const,requireTargetTrait:"Crusade",requireTeep:ability==="psi",validateTargets:true,sustainedBoost:{kind:"ability" as const,ability,amount:2,targetTrait:"Crusade",whileRotated:true},ops:[]})),{choiceId:"heal",label:"Remove up to 3 normal damage",rotate:true,target:"character",requireTargetTrait:"Crusade",healing:"normal",chooseNormalHealing:3,validateTargets:true,ops:[]}]}}),
  behavior({id:"character.matthew-gideon",character:{sponsorFleetDiscount:{race:"Human",forbidPsiCorps:true,amount:9},promotionDiscountWithNamedAttachment:{name:"Apocalypse Box",amount:9},cannotReadyIfLedFleetWouldNeutralize:true}}),
  behavior({id:"character.kirrin",character:{assistantIfAmbassadorTrait:"Hyach",assistantFactionRace:"Non-Aligned",automaticOppositionToControllerTarget:1}}),
  behavior({id:"character.calenn",character:{lossPerSponsoredRace:{race:"Minbari",ability:"diplomacy",amount:1},activated:{rotate:true,target:"none",validateTargets:true,opsTargetSelf:true,ops:[{op:"neutralizeTarget"},{op:"continuousAbility",ability:"diplomacy",amount:1,until:"permanent"}]}}}),
  behavior({id:"character.du-rog",character:{discardDamage:{race:"Narn",amount:4}}}),
  behavior({id:"character.lemm-uh-ekim",character:{cannotBeBlanked:true,readyOnlyDuringReady:true,activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"powerBonus",amount:1},{op:"schedulePowerBonus",amount:-2}]}}}),
  behavior({id:"character.vizak",character:{participationDamage:1}}),
  behavior({id:"fleet.vorlon-war-fleet",fleet:{sponsorAnyFaction:true,sponsorMarksRequired:{mark:"vorlon",amount:6},sponsorDuringShadowWar:true,attackDamageResist:5,enhancementRace:"Vorlon",leaderRace:"Vorlon",supportMilitaryMark:"vorlon",markedSupportPriority:true,opposeMilitaryMark:"shadow"}}),
  behavior({id:"fleet.shadow-scouts",fleet:{sponsorAnyFaction:true,sponsorMarksRequired:{mark:"shadow",amount:3},attackDamageResist:1,enhancementRace:"Shadow",leaderRace:"Shadow",readyFleetAura:{race:"Shadow",amount:1}}}),
  behavior({id:"fleet.shadow-ship",fleet:{sponsorAnyFaction:true,sponsorMarksRequired:{mark:"shadow",amount:3},sponsorLocation:{names:["Sleeping Z'ha'dum","Z'ha'dum Awakened"]},cannotBeLed:true,enhancementRace:"Shadow",ignoreAttackDamagePoints:2,activated:{rotate:true,target:"fleet",fleetTargetAnyFaction:true,excludeSelf:true,targetPrintedRace:"Shadow",validateTargets:true,sustainedBoost:{kind:"sourceMilitary",whileRotated:true,neutralizeSourceWithTarget:true},ops:[]}}}),
  behavior({id:"fleet.shadow-strike-fleet",fleet:{sponsorAnyFaction:true,sponsorMarksRequired:{mark:"shadow",amount:4},sponsorDuringShadowWar:true,attackDamageResist:3,enhancementRace:"Shadow",leaderRace:"Shadow",supportMilitaryMark:"shadow",rotationOnlyAttackRepairOrMarkedSupport:true}}),
  behavior({id:"fleet.vorlon-cruiser",fleet:{sponsorAnyFaction:true,sponsorMarksRequired:{mark:"vorlon",amount:3},sponsorLocation:{race:"Vorlon"},cannotBeLed:true,enhancementRace:"Vorlon",ignoreAttackDamagePoints:3,activated:{rotate:true,target:"fleet",fleetTargetAnyFaction:true,excludeSelf:true,targetPrintedRace:"Vorlon",validateTargets:true,sustainedBoost:{kind:"sourceMilitary",damageResist:1,whileRotated:true,neutralizeSourceWithTarget:true},ops:[]}}}),
  behavior({id:"fleet.vorlon-strike-fleet",fleet:{sponsorAnyFaction:true,sponsorMarksRequired:{mark:"vorlon",amount:4},sponsorDuringShadowWar:true,attackDamageResist:4,enhancementRace:"Vorlon",leaderRace:"Vorlon",supportMilitaryMark:"vorlon",markedSupportPriority:true}}),
  behavior({id:"fleet.the-white-star",fleet:{sponsorAnyFaction:true,sponsorMarksRequired:{mark:"vorlon",amount:2},cannotBeEnhanced:true,ignoreAttackDamagePoints:1,activated:{rotate:true,target:"fleet",excludeSelf:true,validateTargets:true,sustainedBoost:{kind:"sourceMilitary",whileRotated:true,neutralizeSourceWithTarget:true},ops:[]}}}),
  behavior({id:"fleet.victory",fleet:{sponsorAnyFaction:true,sponsorRequireIsaMember:true,attackResistanceAgainstFleetRaces:{races:["Drakh","Shadow","Vorlon"],amount:3},isaAmbassadorRepair:5,elderConflictOpposition:7}}),
  behavior({id:"fleet.white-star-fleet",fleet:{sponsorAnyFaction:true,sponsorAfterShadowWarAndNamedEntry:"The White Star",attackDamageResist:2,elderFleetAssault:true,cannotSupportDuringShadowWar:true}}),
  behavior({id:"fleet.first-united-fleet",fleet:{unitedFleet:"block-elder-participation"}}),
  behavior({id:"fleet.second-united-fleet",fleet:{unitedFleet:"ambassador-diplomacy-lead"}}),
  behavior({id:"fleet.third-united-fleet",fleet:{unitedFleet:"elder-mark-attack-damage"}}),
  behavior({id:"fixture.fleet.elder-resistance",fleet:{attackResistanceAgainstFleetRaces:{races:["Drakh","Shadow","Vorlon"],amount:3}}}),
  behavior({id:"enhancement.we-are-one",enhancement:{global:true,shareFactionEnhancementsWithIsa:true,sponsorApplicationPerIsaMember:1}}),
  behavior({id:"conflict.isa-free-trade",isaAftermathPolicy:"free-trade",conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,requireFreeTradeBetweenIsaMembers:true,onWin:[{op:"becomeIsaGlobalAftermath"}]}}),
  behavior({id:"fixture.enhancement.isa-relay-host",enhancement:{global:true,shareFactionEnhancementsWithIsa:true}}),
  behavior({id:"enhancement.to-stand-alone",enhancement:{targetFaction:true,influenceOnlyPower:"target",discardForUnrestMultiple:5}}),
  behavior({id:"agenda.vorlon-universe",agenda:{hidden:false,major:true,blocksStandardVictory:true,sponsorMinimumPower:20,victoryAllFactionMarkAndHighestInfluence:"vorlon"}}),
  behavior({id:"enhancement.we-are-not-impressed",enhancement:{global:true,influenceOnlyPower:"global",untargetableByEvents:true,generatedDiscardConflict:true}}),
  behavior({id:"agenda.as-it-was-meant-to-be",agenda:{hidden:false,major:true,blocksStandardVictory:true,powerPerCharacterWithMark:"destiny",initiatedWinAmbassadorMark:"destiny"},discardRecoveryActions:[{id:"recover",label:"Purge a Destiny mark to recover the top eligible discard",kind:"recover",selection:"top",types:["character","enhancement","group","fleet"],purge:{from:"faction",mark:"destiny"}}]}),
  behavior({id:"agenda.empire-builder",agenda:{hidden:false,major:false,blocksStandardVictory:false,forbidSponsorFactionMark:"vorlon",innerCircleAbilityBonus:{ability:"leadership",amount:1}},discardRecoveryActions:[{id:"recover",label:"Rotate and apply 7 influence to recover the top unrestricted Military conflict",kind:"recover",selection:"top",types:["conflict"],filter:"unrestricted-military-conflict",rotate:true,influence:7},{id:"war",label:"Rotate your ambassador to declare war at tension 5",kind:"declare-war",rotateAmbassador:true}]}),
  behavior({id:"fleet.mother-ship-alpha",fleet:{sponsorMarksRequired:{mark:"conspiracy",amount:4}},discardRecoveryActions:[{id:"recover",label:"Rotate and reduce printed Military by 1 to recover the top Black Omega fleet",kind:"recover",selection:"top",types:["fleet"],filter:"black-omega-fleet",rotate:true,printedMilitary:1},{id:"grow",label:"Rotate and discard 5 hand cards for +1 printed Military",kind:"grow-military",rotate:true,discardHand:5}]}),
  behavior({id:"character.shai-alyt-neroon",character:{transferNativeReplacementMarks:true,forbidReplaceFactionMark:"shadow",canReplaceNamed:["Alyt Neroon"],mustReplaceNamed:["Alyt Neroon"],transferAllReplacementAttachments:true,transferReplacementMarks:true,sponsorDiscountWhileLeading:{fleetRace:"Minbari",characterTrait:"Warrior Caste",normal:1,leading:2,namedLeading:{names:["Warleader's Fleet","Grey Council Fleet"],amount:4}}},discardRecoveryActions:[{id:"recover",label:"Purge a non-Doom mark to recover the top fleet",kind:"recover",selection:"first-matching",types:["fleet"],purge:{from:"source",mark:"non-doom"}}]}),
  behavior({id:"event.you-have-no-power-here",event:{influenceCost:15,target:"faction",allowSelfFactionTarget:true,recordEffects:true,staysUntilEndOfTurn:true,irrevocableWhileTargetDrakh:true,ops:[{op:"turnRule",kind:"ignore-player-power"}]},discardRecoveryActions:[{id:"recover",label:"Lose 2 influence to recover this top discard",kind:"recover",selection:"top",fromDiscard:true,loseInfluence:2}]}),
  behavior({ id: "character.blue-narn", character: { sponsorAsNeutral: true, activated: { target: "none", rotate: true, validateTargets: true, orderedDiscard: "top-to-deck", endReadyInfluenceCost: 7, ops: [] } } }),
  behavior({ id: "enhancement.galens-crystal-ball", enhancement: { attachTo: "character", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, requireHostTrait: "Techno-mage", activated: { target: "none", rotate: true, validateTargets: true, orderedDiscard: "bottom-to-deck", ops: [] } } }),
  behavior({ id: "character.lhim-dram", character: { activated: { target: "none", rotate: false, allowRotated: true, allowNeutralized: true, validateTargets: true, orderedDiscard: "play-event", ops: [] } } }),
  behavior({ id: "character.rogue-soul-hunter", character: { soulHunter:true, forbidSponsorRaces: ["Minbari"], activated: { target: "none", rotate: true, validateTargets: true, orderedDiscard: "borrow-character", ops: [] } } }),
  behavior({ id: "character.soul-hunter", character: { soulHunter:true, forbidSponsorRaces: ["Minbari"], activated: { target: "none", rotate: true, validateTargets: true, orderedDiscard: "borrow-character", ops: [] } } }),
  behavior({ id: "enhancement.badge-gloves", enhancement: { attachTo: "character", allowNeutralizedHost: true, uniquePerHost: true, requireHostTrait: "Psi Corps", hostGrantsPrintedMarks: true, hostAttackResistPerInnerCircleTrait: "Psi Cop" } }),
  behavior({ id: "enhancement.triluminary", enhancement: { attachTo: "character", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, requireHostAmbassadorRace: "Minbari", hostGrantsPrintedMarks: true, hostAbility: { ability: "diplomacy", amount: 2 }, tensionCap: { from: "Minbari", toward: "Human", max: 4 } } }),
  behavior({ id: "enhancement.dwindling-resources", enhancement: { blockFleetRepair: { sponsorBelowLocations: 3, discardAtLoyalLocations: 3 } } }),
  behavior({ id: "enhancement.ethnocentric", enhancement: { attachTo: "character", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, hostCannotAttackOwnRaceInConflict: true } }),
  behavior({id:"enhancement.galens-staff",enhancement:{attachTo:"character",requireHostTrait:"Techno-mage",hostGrantsPrintedMarks:true,hostParticipation:{conflictType:"psi",ability:"intrigue"},activated:{specialistAction:"staff",rotate:false,allowRotated:true,target:"any-in-play",validateTargets:true,ops:[]}}}),
  behavior({id:"enhancement.the-tech",enhancement:{targetFaction:true,targetSelfFaction:true,requireSponsorTrait:"Techno-mage",magePolicy:"tech",activated:{rotate:true,target:"none",deckService:"mage-recovery",validateTargets:true,ops:[]}}}),
  behavior({id:"enhancement.well-take-over",enhancement:{targetFaction:true,targetSelfFaction:true,magePolicy:"take-over",activated:{rotate:true,target:"controlled-character",specialistAction:"mage-promotion",validateTargets:true,ops:[]}}}),
  behavior({id:"enhancement.organelle-transfer",enhancement:{attachTo:"character",hostControl:"any",requireHostTrait:"Techno-mage",hostTool:"organelle"}}),
  behavior({id:"enhancement.vorlon-proxy",enhancement:{targetFaction:true,targetSelfFaction:true,vorlonProxy:true}}),
  behavior({ id: "enhancement.invisibility", enhancement: { attachTo: "character", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, requireSponsorTrait: "Techno-mage", requireHostTrait: "Techno-mage", hostCannotBeAttackedExceptPsiParticipation: true } }),
  behavior({ id: "enhancement.research-station", enhancement: { attachTo: "location", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, researchStationDiscount: true } }),
  behavior({ id: "enhancement.shadow-base", enhancement: { attachTo: "location", allowNeutralizedHost: true, uniquePerHost: true, sponsorMarksRequired: { mark: "shadow", amount: 3 }, hostGrantsPrintedMarks: true, hostAbility: { ability: "military", amount: 10 } } }),
  behavior({ id: "enhancement.prophecy", enhancement: { attachTo: "character", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, requireSponsorTrait: "Seeress", hostGrantsPrintedMarks: true } }),
  behavior({ id: "enhancement.bureaucratic-controls", enhancement: { sponsorMarksRequired: { mark: "shadow", amount: 1 }, factionBuildLimit: 9 } }),
  behavior({ id: "enhancement.spoo", enhancement: { attachTo: "character", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, hostHighestAbilityBonus: 1 } }),
  behavior({ id: "group.oversight-committee", group: { characterAbilityAuras: [{ scope: "all", abilities: ["diplomacy"], amount: 2, traitsAny: ["Senator"] }, { scope: "all", abilities: ["intrigue"], amount: 1, traitsAny: ["Senator"] }], senatorAttackDamageResist: 1 } }),
  behavior({ id: "agenda.leading-the-races", agenda: { hidden: false, major: false, blocksStandardVictory: false, characterDiscountPerAmbassadorMark: "destiny", powerPerInnerCircleRace: true } }),
  behavior({ id: "agenda.never-again", agenda: { hidden: false, major: false, blocksStandardVictory: false, fleetMilitaryWhenControllerTargeted: { conflictType: "military", amount: 2 }, powerPerReadyFleetUnmodifiedAbove: 4 } }),
  behavior({ id: "character.mister-welles", character: { countedAbilityModifiers: [{ ability: "diplomacy", amount: 1, zone: "innerCircle", race: "Human", trait: "Nightwatch" }, { ability: "intrigue", amount: 1, zone: "innerCircle", race: "Human", trait: "Nightwatch" }, { ability: "diplomacy", amount: -3, notRace: "Human" }] } }),
  behavior({ id: "character.delenn-lennier", character: { sponsorNamedWithoutRotation: { name: "Lennier", discount: 4 } } }),
  behavior({ id: "character.lady-daggair", character: { countedAbilityModifiers: [
    { ability: "diplomacy", amount: 1, trait: "Wife of Londo" }, { ability: "intrigue", amount: 1, trait: "Wife of Londo" },
    { ability: "diplomacy", amount: -1, trait: "Wife of Londo", otherFaction: true }, { ability: "intrigue", amount: -1, trait: "Wife of Londo", otherFaction: true }
  ] } }),
  behavior({ id: "character.londo-diplomat", character: { cannotGainMarks: ["shadow"], abilityPerBabylonInfluence: { ability: "diplomacy", per: 2 } } }),
  behavior({ id: "character.londo-weapon", character: { onFirstWeaponGainStrife: true } }),
  behavior({ id: "character.pierce-macabee", character: { doubleContributionWhileSupportingTraitAtResolution: "Nightwatch" } }),
  behavior({ id: "character.non-aligned-fanatic", character: { sponsorMinRaceFactions: { race: "Non-Aligned", count: 2 }, attackModifiers: { opponentRace: "Non-Aligned", opponentType: "character", attackerOnly: true, outgoing: 2 } } }),
  behavior({ id: "character.mr-jones", character: { sponsorAtNormalCostIfIsa: true, attackModifiers: { ability: "psi", outgoing: 2, resist: 2 } } }),
  behavior({ id: "agenda.build-infrastructure", agenda: { hidden: false, major: false, blocksStandardVictory: false, sponsorWithoutRotation: true, characterEntryWithoutRotation: true } }),
  behavior({ id: "agenda.managed-growth", agenda: { hidden: false, major: false, blocksStandardVictory: false, sponsorWithoutRotation: true, cycleHandCard: true } }),
  behavior({ id: "agenda.military-buildup", agenda: { hidden: false, major: false, blocksStandardVictory: false, sponsorWithoutRotation: true, fleetDiscountWhenNone: 4 } }),
  behavior({ id: "agenda.muster-support", agenda: { hidden: false, major: false, blocksStandardVictory: false, sponsorWithoutRotation: true, characterDiscountAtMost: { count: 4, amount: 2 } } }),
  behavior({ id: "agenda.support-of-the-mighty", agenda: { hidden: false, major: false, blocksStandardVictory: false, sponsorCharacterAbilityThreshold: { ability: 6, amount: 2 }, powerPerReadyCharacterAbilityThreshold: 6 } }),
  behavior({ id: "agenda.hope-of-peace", agenda: { hidden: false, major: false, blocksStandardVictory: false, controlledCharactersAbilityBonus: { ability: "diplomacy", amount: 1 }, powerPerBabylonInfluence: 4 } }),
  behavior({ id: "event.uncertain-futures", event: { influenceCost: 0, target: "faction", allowSelfFactionTarget: true, recordEffects: true, marksRequired: 1, requireFactionMarks: { mark: "vorlon", amount: 1 }, variableInfluence: { kind: "discardHand", cardType: "aftermath", perPoint: 4 }, ops: [] } }),
  behavior({ id: "event.minds-eye", event: { influenceCost: 4, target: "faction", recordEffects: true, rotateControlledMinPsi: 4, ops: [{ op: "inspectCards", zone: "hand" }] } }),
  behavior({ id: "event.redeemed", event: { influenceCost: 7, target: "character", targetMarkRequired: "conspiracy", rotateControlledCharacter: { mark: "destiny", marks: 1 }, recordEffects: true, ops: [{ op: "purgeMark", mark: "conspiracy", amount: 1 }] } }),
  behavior({ id: "event.secret-vorlon-aid", event: { influenceCost: 0, target: "conflict", conflictType: "intrigue", rotateControlledCharacter: { mark: "vorlon", marks: 2 }, conflictStrength: { mode: "support-or-oppose", amount: 5 }, recordEffects: true, ops: [] } }),
  behavior({ id: "event.early-warning", event: { influenceCost: 0, target: "conflict", conflictType: "intrigue", rotateControlledCharacter: { mark: "vorlon", marks: 2 }, conflictStrength: { mode: "oppose", amount: "vorlon-influence" }, recordEffects: true, ops: [{ op: "gainVorlonInfluence", amount: 1 }] } }),
  behavior({ id: "event.chaos-reigns", event: {influenceCost:1,target:"none",marksRequired:2,requireFactionMarks:{mark:"shadow",amount:2},irreversibleEffectReason:"Hand replacement and shuffle are irreversible (REV01/REV03).",ops:[{op:"refreshShadowHands"}]} }),
  behavior({ id: "event.different-perspectives", event: {influenceCost:0,target:"none",requireActorRace:"Non-Aligned",chooseInfluence:"draw-return",irreversibleEffectReason:"Drawing and shuffling are irreversible (REV01/REV03).",ops:[]} }),
  behavior({ id: "event.for-the-future", event: {influenceCost:0,target:"none",chooseInfluence:"return-half",irreversibleEffectReason:"Shuffle is irreversible (REV01).",ops:[]} }),
  behavior({ id: "event.search-for-direction", event: {influenceCost:0,target:"none",chooseInfluence:"reveal-agendas",irreversibleEffectReason:"Revealing and shuffling are irreversible (REV01/REV03).",ops:[]} }),
  behavior({ id: "event.you-do-not-understand", event: {influenceCost:1,target:"none",marksRequired:1,requireFactionMarks:{mark:"vorlon",amount:1},requireDiscardCount:2,irreversibleEffectReason:"R2 You Do Not Understand: shuffle cannot be reversed (REV01).",ops:[{op:"blindDiscardToDeck",amount:2}]} }),
  behavior({id:"character.marcus-cole",character:{sponsorBaseCostForRaces:{races:["Human","Minbari"],cost:7},sponsorGroupTraitDiscount:{trait:"Ranger",amount:2}}}),
  behavior({id:"group.londos-wives",group:{sponsorByTraitDiscount:{trait:"Wife of Londo",amount:7},countedCharacterAuras:[{countTrait:"Wife of Londo",recipientNames:["Londo Mollari","Lord Mollari","Prime Minister Mollari","Emperor Mollari","Emperor Mollari II"],amount:-1},{countTrait:"Wife of Londo",recipientTrait:"Wife of Londo",amount:1,nonzeroOnly:true}]}}),
  behavior({id:"group.followers-of-gquan",group:{opposingCharacterBonusAgainstMarkedSupporter:{race:"Narn",mark:"shadow",amount:1},discardIfControllerHasMark:"shadow"}}),
  behavior({id:"group.espers",group:{psiPerMarkAura:{race:"Drakh",mark:"shadow",ambassadorTrait:"Drakh Ambassador",ambassadorBonus:3},readyDamageOtherRaceWithBasePsi:{exceptRace:"Drakh",amount:4}}}),
  behavior({id:"location.conquered-holding",location:{usableTextWhileCaptured:true,activated:{rotate:true,target:"none",validateTargets:true,ops:[{op:"bankSponsorshipDiscount",amount:1}]}}}),
  behavior({ id:"conflict.affirmation-of-power", conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,onWin:[{op:"gainInfluence",amount:1},{op:"gainBabylonInfluence",amount:1}],onLose:[{op:"loseInfluence",amount:1},{op:"loseBabylonInfluence",amount:1}],winMarginOps:{atLeast:10,ops:[{op:"gainInfluence",amount:1},{op:"gainBabylonInfluence",amount:1}]}} }),
  behavior({ id:"conflict.extermination", conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetCharacter:{supporting:false},automaticSupportMarks:{actor:"shadow",target:"doom"},onWin:[{op:"neutralizeWithSevereFromMarks",actorMark:"shadow",targetMark:"doom"}]}}),
  behavior({ id:"conflict.fate-calls", conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetCharacter:{supporting:false,ownController:true},onWin:[{op:"addMarksPerOutcomeMargin",mark:"destiny",base:1,per:10}],onLose:[{op:"addMarksPerOutcomeMargin",mark:"doom",base:1,per:10}]}}),
  behavior({ id:"conflict.sabotage", conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetFleet:{ownRaceOtherController:false,otherController:true},addTargetCurrentMilitaryToOpposition:true,onWin:[{op:"dealDamageEqualToWinMargin",attack:false}]}}),
  behavior({ id:"conflict.unpopular-goals", conflict:{conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,validateTargetEntries:true,targetFaction:{otherFaction:false,requireMajorAgenda:true},onWin:[{op:"loseInfluence",amount:1},{op:"gainInfluenceOtherFactionsOfTargetRace",amount:1}],winMarginOps:{atLeast:10,ops:[{op:"gainInfluence",amount:1}]}}}),
  behavior({ id: "character.hyach-matriarch", character: { activated: { rotate: true, target: "character", currentAbilityTarget: {source:"psi",target:"highest",ready:true,nonAmbassador:true}, validateTargets: true, ops: [{op:"rotateTargetIfReady"}] } } }),
  behavior({ id: "character.movekk", character: { activated: { rotate: true, target: "any-in-play", targetTypes:["character","fleet"], targetPrintedRace:"Shadow", currentAbilityTarget: {source:"psi",target:"highest"}, validateTargets:true, ops:[{op:"rotateTargetIfReady"}] } } }),
  behavior({ id: "character.shelah", character: { activated: { rotate:true, target:"character", excludeSelf:true, validateTargets:true, ops:[{op:"snapshotAbilityPenalty",abilities:["diplomacy","intrigue"],family:"shelah"}] } } }),
  behavior({ id: "event.good-to-go", event: { influenceCost: 1, target: "fleet", rotateControlledLocation: true, readyAction: { preserve: true, own: true, noRepeatConflict: true }, recordEffects: true, ops: [{ op: "readyAction", spec: { preserve: true, own: true, noRepeatConflict: true } }] } }),
  behavior({ id: "event.hour-of-the-wolf", event: { influenceCost: 3, target: "character", readyAction: { preserve: true, innerCircle: true, noRepeatConflict: true }, recordEffects: true, ops: [{ op: "readyAction", spec: { preserve: true, innerCircle: true, noRepeatConflict: true } }] } }),
  behavior({ id: "event.interference", event: { influenceCost: 0, target: "character", readyAction: { preserve: false, otherController: true, banPreviousAction: true, cost: "highestAbility" }, recordEffects: true, ops: [{ op: "readyAction", spec: { preserve: false, otherController: true, banPreviousAction: true } }] } }),
  behavior({ id: "character.shal-mayan", character: { activated: { rotate: true, influenceCost: 5, target: "character", validateTargets: true, readyAction: { preserve: true, innerCircle: true, noRepeatConflict: true }, ops: [{ op: "readyAction", spec: { preserve: true, innerCircle: true, noRepeatConflict: true } }] } } }),
  behavior({ id: "location.sector-90", location: { activated: { rotate: true, target: "group", validateTargets: true, readyAction: { preserve: false, own: true, cost: "halfPrintedCost" }, ops: [{ op: "readyAction", spec: { preserve: false, own: true } }] } } }),
  behavior({ id: "event.psychic-blunder", event: { psiSpecificModifier:true, influenceCost:1, target:"character", requireReadyPositivePsiTarget:true, recordEffects:true, ops:[{op:"setCurrentAbility",ability:"psi",value:1}] } }),
  behavior({ id: "event.religious-festival", event: { influenceCost:6, target:"none", chooseSpecies:true, recordEffects:true, ops:[{op:"rotateSpecies"}] } }),
  behavior({ id: "fleet.drakh-raiders", fleet: { activated: { rotate: true, target: "fleet", fleetTargetAnyFaction: true, forbidOwnTarget: true, requireReadyLowerMilitaryTarget: true, validateTargets: true, ops: [{op:"rotateTargetIfReady"},{op:"dealDamage",amount:1,attack:false}] } } }),
  behavior({ id: "fleet.flying-fortress", fleet: { freeSmallDrakhRepair: { printedMaximum: 5, amount: 2 } } }),
  behavior({ id: "fleet.rag-tag", fleet: { discountPerInnerCircleSpecies: 2 } }),
  behavior({ id: "enhancement.organic-technology", enhancement: { targetFaction: true, targetFactionRace: "Drakh", requireSponsorRace: "Drakh", activated: { rotate: true, target: "fleet", fleetTargetAnyFaction: true, targetEnhancedFactionFleet: true, targetFleetRaces: ["Drakh","Shadow"], validateTargets: true, ops: [{op:"repairPerBaseMilitary",per:5,amount:2}] } } }),
  behavior({ id: "enhancement.paparazzi", enhancement: { attachTo: "character", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, requireHostTrait: "Media", hostAbility: {ability:"intrigue",amount:1}, hostMarks: {doom:1}, additionalInfluencePerTurn: 1 } }),
  behavior({ id: "event.attack-formation", event: { influenceCost: 2, target: "none", selection: "same-conflict-fleets", recordEffects: true, ops: [] } }),
  behavior({ id: "event.out-of-the-loop", event: { influenceCost: 0, target: "none", selection: "newly-sponsored", recordEffects: true, ops: [] } }),
  behavior({ id: "event.rally-to-the-cause", event: { influenceCost: 0, target: "none", selection: "severe-damage", recordEffects: true, ops: [] } }),
  behavior({ id: "event.security-crackdown", event: { influenceCost: 0, target: "none", selection: "weapons", recordEffects: true, ops: [] } }),
  behavior({ id: "event.subliminal-influence", event: { influenceCost: 9, target: "none", selection: "diplomatic-adjustments", recordEffects: true, ops: [] } }),
  behavior({ id: "event.eliminate-threats", event: { influenceCost: 0, target: "enhancement", targetPrintedCostPayment: { multiplier: 2, minimum: 4 }, recordEffects: true, ops: [{ op: "discardEnhancementReversibly" }] } }),
  behavior({ id: "event.forces-collide", event: { influenceCost: 0, target: "enhancement", targetPrintedCostPayment: { multiplier: 1, vorlonRequirement: true }, marksRequired: 3, requireFactionMarks: { mark: "shadow", amount: 3 }, recordEffects: true, ops: [{ op: "discardEnhancementReversibly" }] } }),
  behavior({ id: "event.expanded-network", event: { influenceCost: 0, target: "controlled-character", targetPrintedCostPayment: { multiplier: 1 }, promoteOwnLoyalConspiracy: true, recordEffects: true, ops: [{ op: "promoteReversibly" }] } }),
  behavior({ id: "event.emergency-military-aid", event: { influenceCost: 0, target: "conflict", chooseInfluence: "military-strength", conflictStrength: { mode: "support-or-oppose", amount: "paid-half" }, recordEffects: true, ops: [] } }),
  behavior({ id: "event.short-term-investment", event: { influenceCost: 0, target: "none", chooseInfluence: "next-turn-investment", recordEffects: true, ops: [] } }),
  behavior({ id: "event.alien-scum", event: { influenceCost: 4, target: "character", targetForeignRace: true, rotateControlledCharacter: { trait: "Nightwatch" }, recordEffects: true, ops: [{ op: "damagePerActorTension" }] } }),
  behavior({ id: "event.victory-in-my-grasp", event: { influenceCost: 0, target: "none", rotateControlledCharacter: { ambassador: true }, recordEffects: true, ops: [{ op: "boostAllFleetsPerAmbassadorDestiny" }] } }),
  behavior({ id: "event.things-to-come", event: { influenceCost: 1, target: "none", recordEffects: true, rotateControlledTrait: "Seeress", ops: [{ op: "inspectCards", zone: "deck", amount: 10 }] } }),
  behavior({ id: "event.conspiracy", event: { influenceCost: 1, target: "controlled-character", recordEffects: true, ops: [{ op: "addMark", mark: "conspiracy", amount: 1 }, { op: "inspectCards", zone: "hand", amount: 1, optionalOtherPlayer: true }] } }),
  behavior({ id: "event.buy-new-resources", event: { influenceCost: 6, target: "none", recordEffects: true, irreversibleEffectReason: "Drawing hidden cards cannot be reversed (REV03).", ops: [{ op: "drawThenDiscardDrawn", draw: 5, discard: 2 }] } }),
  behavior({ id: "event.hidden-corruption", event: { influenceCost: 5, target: "faction", allowSelfFactionTarget: true, recordEffects: true, marksRequired: 1, requireFactionMarks: { mark: "shadow", amount: 1 }, ops: [{ op: "discardHandTypeOrShow", cardType: "group", amount: 1 }] } }),
  behavior({ id: "event.lost-in-shadows", event: { influenceCost: 6, target: "faction", allowSelfFactionTarget: true, recordEffects: true, marksRequired: 1, requireFactionMarks: { mark: "shadow", amount: 1 }, ops: [{ op: "discardHandTypeOrShow", cardType: "fleet", amount: 1 }] } }),
  behavior({ id: "event.unheralded-losses", event: { influenceCost: 6, target: "faction", allowSelfFactionTarget: true, recordEffects: true, marksRequired: 1, requireFactionMarks: { mark: "shadow", amount: 1 }, ops: [{ op: "discardHandTypeOrShow", cardType: "character", amount: 1 }] } }),
  behavior({ id: "event.reducing-risk", event: { influenceCost: 0, target: "faction", allowSelfFactionTarget: true, recordEffects: true, marksRequired: 1, requireFactionMarks: { mark: "vorlon", amount: 1 }, variableInfluence: { kind: "discardHand", cardType: "event", perPoint: 3 }, ops: [] } }),
  behavior({ id: "event.stripped-bare", event: { influenceCost: 0, target: "faction", allowSelfFactionTarget: true, recordEffects: true, marksRequired: 1, requireFactionMarks: { mark: "vorlon", amount: 1 }, variableInfluence: { kind: "discardHand", cardType: "enhancement", perPoint: 5 }, ops: [] } }),
  behavior({ id: "event.emergency-repairs", event: { influenceCost: 0, target: "fleet", recordEffects: true, variableInfluence: { kind: "repair", perPoint: 2 }, ops: [] } }),
  behavior({ id: "event.rapid-recovery", event: { influenceCost: 0, target: "character", recordEffects: true, variableInfluence: { kind: "healNormal", perPoint: 1 }, ops: [] } }),
  behavior({ id: "event.seduction", event: { influenceCost: 0, target: "character", recordEffects: true, variableInfluence: { kind: "ability", ability: "intrigue", perPoint: 1, direction: -1, floor: 1 }, ops: [] } }),
  behavior({ id: "character.lilian-hobbs", character: { activated: { rotate: true, target: "character", validateTargets: true, variableInfluence: { kind: "removeSevere", perPoint: 3 }, ops: [] } } }),
  behavior({ id: "character.miagi-hidoshi", character: { activated: { rotate: false, allowRotated: true, target: "none", validateTargets: true, variableInfluence: { kind: "ability", ability: "diplomacy", perPoint: 2, direction: 1, cap: 10 }, ops: [] } } }),
  behavior({ id: "character.dan-randall", character: { activated: { rotate: true, influenceCost: 3, target: "faction", validateTargets: true, ops: [{ op: "forceApplyInfluence", basis: "fixed", amount: 4 }] } } }),
  behavior({ id: "character.urnammu", character: { activated: { rotate: true, target: "character", forbidOwnTarget: true, validateTargets: true, ops: [{ op: "damagePerTargetDoomAndLostAftermath" }] } } }),
  behavior({ id: "event.defame-ambassador", event: { influenceCost: 1, recordEffects: true, target: "character", requireTargetAmbassador: true, ops: [{ op: "halveTargetAbilities" }] } }),
  behavior({ id: "event.troubles-brewing", event: { influenceCost: 3, recordEffects: true, target: "character", ops: [{ op: "reduceAllAbilities", amount: 1, perTargetFactionMark: "doom", until: "endOfTurn" }] } }),
  behavior({ id: "event.the-just-suffer", event: { influenceCost: 2, recordEffects: true, target: "character", requireUnmarkedTargetInMarkedFaction: ["shadow", "doom"], ops: [{ op: "dealDamage", amount: 3, attack: false }] } }),
  behavior({ id: "group.star-chamber", group: { ambassadorGrantsPrintedMarks: true, activated: { rotate: true, target: "character", requireTargetMark: "conspiracy", validateTargets: true, sustainedBoost: { kind: "ability", ability: "intrigue", targetMarkAmount: "conspiracy" }, ops: [] } } }),
  behavior({ id: "group.voice-of-the-resistance", group: { activated: { rotate: true, influenceCost: 3, target: "any-in-play", requireTargetTrait: "Media", validateTargets: true, ops: [{ op: "rotateTargetIfReady" }, { op: "suppressTextUntilEot", anyCard: true }] } } }),
  behavior({ id: "event.security-override", event: { influenceCost: 2, recordEffects: true, target: "conflict", conflictType: "intrigue", chooseParticipantRole: true, ops: [{ op: "boostConflictParticipantCharacters", role: "support", ability: "intrigue", amount: 1 }] } }),
  behavior({id:"event.block",event:{influenceCost:3,target:"character",requireSourcePsiParticipation:true,rotationSelectionOnly:true,rotateControlledMinPsi:0,recordEffects:true,ops:[{op:"reduceAllFromSelectedPsi"}]}}),
  behavior({id:"event.falsified-orders",event:{influenceCost:0,target:"fleet",requireFactionMarks:{mark:"shadow",amount:1},rotateControlledCharacter:{abilityAbove:{ability:"intrigue",value:0}},rotationTargetComparison:{source:"intrigue",target:"military"},recordEffects:true,ops:[{op:"rotateTargetIfReady",record:true}]}}),
  behavior({id:"event.pain",event:{influenceCost:0,target:"none",recordEffects:true,ops:[{op:"grantAbilityAction",spec:{effect:"rotate",teepPayer:true,compare:{source:"psi",target:"highest"}}}]}}),
  behavior({id:"event.psychic-projection",event:{influenceCost:0,target:"character",requireMundaneTarget:true,recordEffects:true,ops:[{op:"grantAbilityAction",spec:{effect:"damage",teepPayer:true},fixedTarget:true}]}}),
  behavior({id:"enhancement.telepath-block",enhancement:{attachTo:"character",hostControl:"any",allowNeutralizedHost:true,requireHostPsiGreaterThan:0,hostAbilityAction:{effect:"rotate",compare:{source:"psi",target:"psi",targetPositive:true}}}}),
  behavior({id:"aftermath.blood-oath",symbolicMarks:true,aftermath:{attackMark:"opposing-player",needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-participant",allowParticipantLeaders:true,anyPlayerMayPlay:true,validateTargetEntries:true,remainsInPlay:true,ops:[]}}),
  behavior({id:"aftermath.vendetta",symbolicMarks:true,aftermath:{attackMark:"neutralizing-attacker",needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"character",requireTargetOwnController:true,anyPlayerMayPlay:true,validateTargetEntries:true,remainsInPlay:true,ops:[]}}),
  behavior({id:"group.thenta-makur",symbolicMarks:true,group:{entryCharacterMarks:{race:"Narn",mark:"strife",amount:1}}}),
  behavior({id:"event.play-for-keeps",event:{influenceCost:1,target:"conflict",recordEffects:true,ops:[{op:"conflictParticipationMark",mark:"strife",amount:1}]}}),
  behavior({id:"enhancement.silent-majority",enhancement:{activated:{rotate:false,allowRotated:true,target:"character",requireTargetControlled:true,requireTargetMultiple:true,requireTargetTrait:"Nightwatch",rotateNamedCost:{trait:"Nightwatch",type:"character"},validateTargets:true,ops:[{op:"temporaryMark",mark:"strife",amount:1}]}}}),
  behavior({ id: "event.big-guns", event: { influenceCost: 1, recordEffects: true, target: "any-in-play", targetMarkRequired: "strife", ops: [{ op: "temporaryMark", mark: "strife", amount: 1 }] } }),
  behavior({ id: "event.evidence-of-shadows", event: { influenceCost: 5, recordEffects: true, target: "none", ops: [{ op: "repeatAmbassadorShadowVorlonMarks" }, { op: "gainShadowInfluence", amount: 1 }] } }),
  behavior({ id: "event.like-unto-the-gods", event: { influenceCost: 1, target: "none", requireAllMajorAgendasBeforeShadowWar: true, irreversibleEffectReason: "The Shadow War ends only when an effect specifically says so (R2 1999-12-09).", ops: [{ op: "startShadowWar" }] } }),
  behavior({ id: "event.you-are-not-ready", event: { influenceCost: 1, marksRequired: 3, requireFactionMarks: { mark: "vorlon", amount: 3 }, requireConflictCard: true, target: "conflict", recordEffects: true, ops: [{ op: "discardConflictCard" }, { op: "gainVorlonInfluence", amount: 2 }] } }),
  behavior({ id: "event.garrison-duty", event: { influenceCost: 0, recordEffects: true, target: "fleet", controlledFleetMilitaryPerUnrest: 2, ops: [{ op: "garrisonDuty" }] } }),
  behavior({ id: "event.airlock-mishap", event: { influenceCost: 1, recordEffects: true, target: "none", ops: [{ op: "damageCharactersWithTrait", trait: "Ambassador's Assistant", amount: 2 }, { op: "gainInfluenceIfRatingBelow", below: 10, amount: 1 }] } }),
  behavior({ id: "event.labor-strike", event: { influenceCost: 1, recordEffects: true, target: "faction", allowSelfFactionTarget: true, ops: [{ op: "forceApplyInfluence", basis: "twiceUnrest" }] } }),
  behavior({ id: "event.squandered-chances", event: { influenceCost: 1, recordEffects: true, target: "faction", allowSelfFactionTarget: true, ops: [{ op: "forceApplyInfluence", basis: "handThirds" }] } }),
  behavior({ id: "event.glitch", event: { influenceCost: 6, recordEffects: true, target: "enhancement", ops: [{ op: "suppressTextUntilEot" }] } }),
  behavior({ id: "event.misdirected-force", event: { influenceCost: 6, recordEffects: true, target: "character", ops: [{ op: "purgeOneOfEachRepeatedMark" }] } }),
  behavior({ id: "enhancement.book-of-gquan", enhancement: { hostGrantsPrintedMarks: true, attachTo: "character", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, requireHostRace: "Narn", requireSponsorRace: "Narn", hostAbilities: [{ ability: "diplomacy", amount: 2 }, { ability: "leadership", amount: 1 }] } }),
  behavior({ id: "enhancement.energy-mines", enhancement: { attachTo: "fleet", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, requireHostRace: "Narn", requireSponsorRace: "Narn", opponentFleetDamageBeforeAttack: 1 } }),
  behavior({ id: "enhancement.ppg-rifle", enhancement: { hostGrantsPrintedMarks: true, attachTo: "character", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, exclusiveWeapon: true, hostAttackOutgoingBonus: 1 } }),
  behavior({ id: "enhancement.third-squadron", enhancement: { attachTo: "fleet", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, hostAbility: { ability: "military", amount: 1 }, hostMayReturnToOwnerHand: true } }),
  behavior({ id: "character.sara", character: { attackBonusPerTeepNeutralizedThisTurn: 2, extraSevereOnNeutralization: 1 } }),
  behavior({ id: "event.spend-three", event: { influenceCost: 3, target: "none", ops: [] } }),
  behavior({ id: "event.gain-one", event: { influenceCost: 0, target: "none", ops: [{ op: "gainInfluence", amount: 1 }] } }),
  behavior({ id: "event.lose-two", event: { influenceCost: 0, target: "none", ops: [{ op: "loseInfluence", amount: 2 }] } }),
  behavior({ id: "event.transfer-one", event: { influenceCost: 0, target: "faction", ops: [{ op: "transferInfluence", amount: 1 }] } }),
  behavior({ id: "event.direct-damage", event: { influenceCost: 0, target: "character", ops: [{ op: "dealDamage", amount: 3, attack: false }] } }),
  behavior({ id: "event.direct-damage-five", event: { influenceCost: 0, target: "character", ops: [{ op: "dealDamage", amount: 5, attack: false }] } }),
  behavior({ id: "event.attack-damage", event: { influenceCost: 0, target: "character", ops: [{ op: "dealDamage", amount: 3, attack: true }] } }),
  behavior({ id: "event.cancel-conflict", event: { influenceCost: 0, target: "conflict", ops: [{ op: "cancelConflict" }] } }),
  behavior({ id: "event.call-vote", event: { influenceCost: 0, target: "none", ops: [{ op: "callVote" }] } }),
  behavior({ id: "event.grant-shadow", event: { influenceCost: 0, target: "none", ops: [{ op: "addMark", mark: "shadow", amount: 1 }] } }),
  behavior({ id: "event.grant-strife-ongoing", event: { influenceCost: 0, target: "character", ops: [{ op: "addMark", mark: "strife", amount: 1, ongoing: true }] } }),
  behavior({ id: "fleet.command-ship", fleet: { activated: { rotate: true, target: "fleet", fleetTargetAnyFaction: true, excludeSelf: true, validateTargets: true, ops: [{ op: "grantAttackOutgoingBonus", amount: 2, until: "endOfTurn" }] } } }),
  behavior({ id: "character.lorkans", character: { activated: { rotate: true, target: "controlled-character", validateTargets: true, ops: [{ op: "grantAttackOutgoingBonus", amount: 2, until: "endOfTurn" }] } } }),
  behavior({ id: "character.minbari-telepath", character: { activated: { rotate: true, target: "character", validateTargets: true, ops: [{ op: "reduceAllAbilities", amount: 2, until: "endOfTurn" }] } } }),
  behavior({ id: "character.robert-conner", character: { activated: { rotate: true, target: "fleet-or-location", validateTargets: true, ops: [{ op: "removeNormalDamage", amount: 2 }] } } }),
  behavior({ id: "event.bombing-run", event: { influenceCost: 1, target: "fleet", requireSupportingLocationConflict: true, recordEffects: true, ops: [{ op: "continuousAbility", ability: "military", amount: 5, until: "endOfTurn" }] } }),
  behavior({ id: "fleet.security-centauri", fleet: { sponsorMinSameRaceFactions: 2, participationUsingMilitary: ["intrigue"] } }),
  behavior({ id: "fleet.security-human", fleet: { sponsorMinSameRaceFactions: 2, activated: { rotate: true, target: "character", targetPrintedRace: "Human", ops: [{ op: "dealDamage", amount: 1, attack: false }] } } }),
  behavior({ id: "fleet.security-minbari", fleet: { sponsorMinSameRaceFactions: 2, militaryIfNamedInPlay: { name: "Grey Council Fleet", amount: 2 } } }),
  behavior({ id: "fleet.security-narn", fleet: { sponsorMinSameRaceFactions: 2, participationUsingMilitary: ["diplomacy"] } }),
  behavior({ id: "fleet.warlock-destroyers", fleet: { sponsorRequireIsaOrVorlonMarks: 3 } }),
  behavior({ id: "character.julie-musante", character: { ignoresDamageAbilityReduction: true } }),
  behavior({ id: "character.agents-durkani-and-lyssa", character: { ignoresDamageAbilityReduction: true, abilityPerMarksInPlay: { ability: "intrigue", mark: "conspiracy", per: 2 } } }),
  behavior({ id: "character.grey-council-servitor", character: { abilityPerInnerCircle: { ability: "diplomacy", trait: "Grey Council Member" } } }),
  behavior({ id: "character.zack-allan", character: { abilityPerInnerCircle: { ability: "intrigue", race: "Human" } } }),
  behavior({ id: "enhancement.attache", enhancement: { attachTo: "character", allowNeutralizedHost: true, uniquePerHost: true, requireHostRace: "Narn", forbidAmbassador: true, hostBoldTraits: ["Narn Home Faction Ambassador's Assistant"], hostCannotBecomeAmbassador: true } }),
  behavior({ id: "enhancement.executive-aide", enhancement: { attachTo: "character", allowNeutralizedHost: true, uniquePerHost: true, requireHostAnyTraits: ["Senator", "General"], hostBoldTraits: ["Human Home Faction Ambassador's Assistant"], hostCannotBecomeAmbassador: true } }),
  behavior({ id: "enhancement.quartermaster", enhancement: { attachTo: "character", allowNeutralizedHost: true, uniquePerHost: true, requireHostTrait: "Warrior Caste", forbidAmbassador: true, hostBoldTraits: ["Minbari Home Faction Ambassador's Assistant"], hostCannotBecomeAmbassador: true } }),
  behavior({ id: "enhancement.rising-star", enhancement: { attachTo: "character", allowNeutralizedHost: true, uniquePerHost: true, requireHostAnyTraits: ["Lord", "Lady", "Minister"], forbidAmbassador: true, hostBoldTraits: ["Centauri Home Faction Ambassador's Assistant"], hostCannotBecomeAmbassador: true } }),
  behavior({ id: "aftermath.dedicated-assistant", aftermath: { needsWon: true, needsParticipant: false, needsSupported: false, conflictTypes: [], immediate: false, useSelectedFilter: false, target: "character", validateTargetEntries: true, requireAssistedParticipatingAmbassador: true, assistantAmount: 2, remainsInPlay: true, uniquePerHost: true, ops: [] } }),
  behavior({ id: "character.fashar", character: { cannotAttack: true, assistantDiplomacyBonus: 2 } }),
  behavior({ id: "character.natoth", character: { canReplaceNamed: ["Ko'Dath"] } }),
  behavior({ id: "character.natoth-strife", character: { canReplaceNamed: ["Ko'Dath"], ledFleetMark: { mark: "strife", amount: 1 } } }),
  behavior({ id: "character.naparishu", character: { inherentTraits: ["Drakh Ambassador's Assistant"], activated: { rotate: true, target: "none", ops: [{ op: "grantChaos", amount: 1 }] } } }),
  behavior({id:"group.drakh-entire",group:{drakhEntire:true,activated:{rotate:true,target:"character",targetPrintedRace:"Drakh",validateTargets:true,sustainedBoost:{kind:"all",amount:2,whileRotated:true,existingAbilitiesOnly:true},ops:[]}}}),
  behavior({id:"character.manishtushu",character:{interruptOwnedCharacterAttack:true}}),
  behavior({id:"conflict.taking-credit",conflict:{firstActionOnly:true,targetConflictIncome:true,conflictType:"diplomacy",resolveFirst:true,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"redirectConflictIncome"}]}}),
  behavior({id:"agenda.the-secret-masters",agenda:{hidden:false,major:true,blocksStandardVictory:true,secretMasters:true}}),
  behavior({id:"conflict.secret-masters-pawn",conflict:{pawnConflict:true,chooseAlternateParticipation:true,conflictType:"untyped",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,allowAlternateParticipation:["psi"],targetCharacter:{supporting:false,notAmbassador:true,otherController:true},validateTargetEntries:true,onWin:[{op:"grantPawn"}]}}),
  behavior({id:"conflict.work-of-the-wicked",conflict:{requireDrakhFaction:true,chooseParticipationAbilities:true,chooseAlternateParticipation:true,unrestrictedParticipation:true,participationChaos:true,conflictType:"untyped",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,onWin:[{op:"returnConflictToHand"}]}}),
  behavior({id:"character.alfred-bester",character:{canReplaceNamed:["Bester"],mustReplaceNamed:["Bester"],replaceEntryOnly:true,entryFactionMarksRequired:{mark:"conspiracy",amount:5},transferAllReplacementAttachments:true,transferReplacementMarks:true,deckConflictInsteadOfDeclaration:true}}),
  behavior({id:"aftermath.be-seeing-you",symbolicMarks:true,aftermath:{ongoingHostMarks:{conspiracy:1},needsWon:true,needsParticipant:true,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,remainsInPlay:true,target:"any-participant",participantTypes:["character"],validateTargetEntries:true,requireTargetOwnController:true,ops:[],conflictIncomeVeto:true}}),
  behavior({id:"conflict.empathy",conflict:{conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,discardUnlessConverted:true,validateTargetEntries:true,targetCharacter:{supporting:false,notAmbassador:true},empathyCounters:true,onWin:[{op:"convertConflict",cardType:"aftermath",target:"conflict-target",subtypes:[]}]},aftermath:{conflictConversionOnly:true,needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,ops:[],activated:{rotate:false,allowRotated:true,target:"character",targetAttachedHost:true,requireConvertedType:"aftermath",validateTargets:true,counterPayment:{counter:"empathy",amount:1},discardWhenCounterEmpty:"empathy",requireReadyTarget:true,ops:[{op:"rotateTarget"}]}}}),
  behavior({id:"event.unexpected-activity",event:{influenceCost:5,target:"faction",unexpectedActivity:true,recordEffects:true,ops:[{op:"unexpectedActivity"}]}}),
  behavior({id:"event.feint",event:{influenceCost:0,target:"none",feint:true,recordEffects:true,ops:[{op:"feint"}]}}),
  behavior({id:"event.not-alone",event:{influenceCost:4,target:"none",notAlone:true,recordEffects:true,ops:[{op:"notAlone"}]}}),
  behavior({id:"event.doomed-expedition",event:{influenceCost:3,target:"faction",allowSelfFactionTarget:true,doomedExpedition:true,recordEffects:true,ops:[{op:"doomedExpedition"}]}}),
  behavior({id:"event.you-three-are-one",event:{influenceCost:0,target:"none",selection:"three-are-one",staysUntilEndOfTurn:true,recordEffects:true,ops:[]}}),
  behavior({id:"event.gestalt",event:{influenceCost:1,target:"conflict",staysUntilEndOfTurn:true,recordEffects:true,ops:[{op:"gestalt"}]}}),
  behavior({id:"conflict.psi-attack",conflict:{conflictType:"psi",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,discardUnlessConverted:true,validateTargetEntries:true,targetCharacter:{supporting:false,notAmbassador:true,otherController:true},psiAttackSustain:true,onWin:[{op:"rotateTargetIfReady",record:true}]}}),
  behavior({id:"conflict.sponsor-rebels",conflict:{discardUnlessConverted:true,conflictType:"intrigue",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetLocation:{otherController:false},rebellionLocation:true}}),
  behavior({id:"character.dark-talia",character:{sponsorMarksRequired:{mark:"conspiracy",amount:3},canReplaceNamed:["Talia Winters"],removeNamedOnEntry:["Talia Winters"],onReplaceBanTarget:true,entryFactionMarksRequired:{mark:"conspiracy",amount:3},doubleStrifeAgainstFormerControllerOf:"Talia Winters"}}),
  behavior({id:"agenda.nobody-can-stop-us",symbolicMarks:true,agenda:{hidden:false,major:false,blocksStandardVictory:false,psiCorpsCard:true,allCharactersAndFleetsStrife:1,psiWinCounter:"psi-win",activated:{rotate:false,allowRotated:true,target:"none",validateTargets:true,counterPayment:{counter:"psi-win",amount:3},ops:[{op:"gainInfluence",amount:1}]}}}),
  behavior({id:"enhancement.the-corps-is-father",enhancement:{attachTo:"any-in-play",requireHostType:"agenda",requiredHostName:"The Corps is Mother",hostControl:"any",uniquePerHost:true,freeSponsorWithoutRotation:true,psiCorpsCard:true,activated:{rotate:false,allowRotated:true,target:"none",validateTargets:true,anyPlayer:true,beneficiaryOnly:true,attachedHostBeneficiary:true,corpsFatherSearch:true,ops:[]}}}),
  behavior({id:"agenda.the-corps-is-mother",agenda:{hidden:false,major:false,blocksStandardVictory:false,psiCorpsCard:true,sponsorWithoutRotation:true,replaceWithoutRotation:true,sponsorCorpsIncomeBelow:10}}),
  behavior({id:"agenda.thought-police",agenda:{hidden:false,major:false,blocksStandardVictory:false,promotionIgnoreAllInnerCircleTrait:"Psi Cop",oppositionLossPermanentPower:true}}),
  behavior({id:"event.conscription",event:{influenceCost:0,target:"none",recordEffects:true,irreversibleEffectReason:"Searching and shuffling cannot be reversed (REV01).",ops:[{op:"powerBonus",amount:-1},{op:"adjustUnrest",amount:1},{op:"conscriptFirstOwnRace"}]}}),
  behavior({id:"conflict.limited-strike",conflict:{discardUnlessConverted:true,conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true,minTension:3,raceWide:true},limitedStrike:true}}),
  behavior({id:"conflict.gunboat-diplomacy",conflict:{discardUnlessConverted:true,conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true,otherRace:true,raceWide:true},gunboatDiplomacy:true}}),
  behavior({id:"agenda.safety-in-numbers",agenda:{hidden:false,major:false,blocksStandardVictory:false,safetyInNumbers:{ambassadorTrait:"Species Ambassador"}}}),
  behavior({id:"agenda.knowledge-is-power",agenda:{hidden:false,major:false,blocksStandardVictory:false,ambassadorAbilityBonus:{ability:"intrigue",amount:2},declarationConflict:{type:"intrigue",cost:7,behaviorId:"conflict.knowledge-is-power",targeted:true}}}),
  behavior({id:"conflict.knowledge-is-power",conflict:{conflictType:"intrigue",resolveFirst:false,rewardMargin:5,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true},knowledgePowerChoice:true}}),
  behavior({id:"conflict.border-raid",conflict:{discardUnlessConverted:true,conflictType:"military",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true},racialFleetSkirmish:true}}),
  behavior({id:"agenda.war-footing",agenda:{hidden:false,major:false,blocksStandardVictory:false,limitedFleetCopies:2,warWinMarginInfluence:{minimum:10,amount:1}}}),
  behavior({id:"character.nakal",character:{withdrawAttackedFleetRace:"Narn"}}),
  behavior({id:"contingency.guarded-resource",contingency:{attachTo:"enhancement",trigger:"hostDiscarded",requiresConflictCard:false,ops:[],preventHostDiscard:true}}),
  behavior({id:"character.councilor-nafar",character:{canReplaceNamed:["Na'Far"],mustReplaceNamed:["Na'Far"],replacementTerms:{cost:0,ambassadorOnly:true},incomingTensionReplacementMaximum:3,transferAllReplacementAttachments:true,transferReplacementMarks:true,factionCharacterLoyalty:"Narn",resistancePerFriendlyPlayer:2,powerPerMutualOneRace:true,forbidRacialAgendaPower:true}}),
  behavior({id:"character.vakal",character:{aftermathPermanentDiplomacyToIntrigue:true}}),
  behavior({id:"agenda.fulcrum-of-power",agenda:{hidden:false,major:false,blocksStandardVictory:false,neutralNonAlignedSponsorDiscount:1,speciesInnerCircleAllowance:true,leagueTiePower:1}}),
  behavior({id:"agenda.peaceful-unification",agenda:{hidden:false,major:false,blocksStandardVictory:false,ambassadorOppositionDiplomacy:3,neutralUniqueHighestAbility:1,powerPerIncomingOneRace:true,powerPerAlliance:true}}),
  behavior({id:"agenda.total-war",symbolicMarks:true,agenda:{hidden:false,major:false,blocksStandardVictory:false,ambassadorAbilityBonus:{ability:"diplomacy",amount:-2},ambassadorMarks:{doom:1},totalWar:true}}),
  behavior({id:"character.clark-home-ambassador",character:{startingUnrest:2,startingHomeFaction:true,sponsorInnerCircleMinimum:{cardName:"Presidential Coup",minimum:4}}}),
  behavior({ id: "character.commander-ivanova", character: { canReplaceNamed: ["Susan Ivanova"], mustReplaceNamed: ["Susan Ivanova"], transferReplacementAttachments: true, activated: { rotate: true, target: "character", targetPrintedRace: "Human", validateTargets: true, ops: [{ op: "continuousAbility", ability: "leadership", amount: 1, until: "endOfTurn" }] } } }),
  behavior({ id: "character.kelsey", character: { cannotAttackMundaneRace: "Human" } }),
  behavior({ id: "character.ambitious-captain", character: { cannotSustainLeadingDamagedFleet: true } }),
  behavior({ id: "character.isn-reporter", character: { activated: { rotate: true, influenceCost: 7, target: "faction", allowSelfFactionTarget: true, requireRecentUnrestIncrease: true, recentUnrestThisTurn: true, ops: [{ op: "lowerRecentUnrest" }] } } }),
  behavior({ id: "character.katz", character: { activated: { rotate: true, target: "character", targetPrintedRace: "Minbari", validateTargets: true, requireUndamagedTarget: true, ops: [{ op: "ignoreNormalDamageUntilEot" }] } } }),
  behavior({ id: "character.lord-valo", character: { activated: { rotate: true, target: "controlled-character", validateTargets: true, excludeSelf: true, rotateTargetAndPurgeMark: true, ops: [] } } }),
  behavior({ id: "character.miziri-tal", character: { cannotHostContingency: true, buildInfluenceBonusAtMost: 5 } }),
  behavior({ id: "character.bester-prior-participant", character: { supportOwnConflictRequiresPriorCharacter: true } }),
  behavior({ id: "character.gordon", character: { onlyAttackedByTrait: "Psi Corps", bonusWhileTargetingNonCorpsTeep: { abilities: ["diplomacy", "psi"], amount: 2 } } }),
  behavior({ id: "character.harriman-gray", character: { opposingMilitaryWithPsi: true } }),
  behavior({ id: "enhancement.mobilize-reserves", enhancement: { attachTo: "fleet", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, liftHomeDefenseRestriction: true } }),
  behavior({ id: "fleet.combined", fleet: { sponsorModeChoice: true } }),
  behavior({ id: "fleet.supply-convoy", fleet: { cannotAttack: true, cannotBeAttacked: true, doesNotContest: true, coParticipantFleetResistance: { race: "Non-Aligned", conflictType: "military", amount: 1 } } }),
  behavior({ id: "fleet.third-battle", fleet: { participationRequiresPriorFleetSameRole: true } }),
  behavior({ id: "character.telepath-recruit", character: { onInitiateAutomaticSupport: { conflictType: "psi", amount: 1 } } }),
  behavior({ id: "character.minister-virini", character: { readyCharacterAbilityAura: { ability: "intrigue", amount: -1, printedRace: "Centauri", zone: "support" } } }),
  behavior({ id: "character.urza-jaddo", character: { racePowerPenaltyPerFactionMarks: { race: "Centauri", mark: "shadow", per: 3 } } }),
  behavior({ id: "character.andre-sabbat", character: { cannotBeAttackedByDoomCharacters: true, noReturnDamageWhenAttackingDoomCharacter: true } }),
  behavior({ id: "character.chen-hikaru", character: { onParticipateAmbassadorDamagePerDoom: true } }),
  behavior({ id: "character.draal-first-strike", character: { firstStrike: true } }),
  behavior({ id: "fleet.vree-scouts", fleet: { firstStrike: true } }),
  behavior({ id: "fleet.vengeance", fleet: { attackBonusPerOtherFleetNeutralizedThisTurn: 2 } }),
  behavior({ id: "fixture.enhancement.alexander-combat", enhancement: { attachTo: "fleet", hostFirstStrikeWhenLedByHigherLeadership: true } }),
  behavior({ id: "group.loyal-guardsmen", group: { automaticOppositionWhenControllerTargeted: { conflictType: "intrigue", amount: 3 } } }),
  behavior({ id: "group.motivated-leaders", group: { characterAbilityAuras: [{ abilities: ["leadership"], amount: 1, whileControllerTargetOfWar: true }] } }),
  behavior({ id: "group.religious-caste", group: { onSponsored: [{ op: "adjustUnrest", amount: 1 }], characterAbilityAuras: [
    { abilities: ["diplomacy", "intrigue", "psi", "leadership"], amount: -1, printedRace: "Minbari", traitsAny: ["Worker Caste", "Warrior Caste"] },
    { abilities: ["diplomacy", "leadership"], amount: 1, printedRace: "Minbari", traitsAny: ["Religious Caste"] }] } }),
  behavior({ id: "group.warrior-caste", group: { onSponsored: [{ op: "adjustUnrest", amount: 1 }], characterAbilityAuras: [
    { abilities: ["diplomacy", "intrigue", "psi", "leadership"], amount: -1, printedRace: "Minbari", traitsAny: ["Religious Caste", "Worker Caste"] },
    { abilities: ["intrigue", "leadership"], amount: 1, printedRace: "Minbari", traitsAny: ["Warrior Caste"] }] } }),
  behavior({ id: "group.wind-swords", group: { onSponsored: [{ op: "adjustUnrest", amount: 1, race: "Minbari" }], sponsorDiscountRaceFleetOrLeader: { race: "Minbari", amount: 2 } } }),
  behavior({ id: "location.melat", location: { characterSponsorDiscount: { amount: 1, usableWhileCaptured: true } } }),
  behavior({ id: "location.minbari-protectorate", location: { characterSponsorDiscount: { amount: 2, unlessRaceAmbassadorInPlay: true } } }),
  behavior({ id: "location.proxima-iii", location: { promotionDiscount: 2 } }),
  behavior({ id: "location.observation-post", location: { uncontrolled: true, autoOpposeWhenTargeted: true, discardIfCaptured: true, fleetStrifeWhileInPlay: "Vorlon", sponsorMarksRequired: { mark: "vorlon", amount: 2 } } }),
  behavior({ id: "location.sigma-957", location: { uncontrolled: true, autoOpposeWhenTargeted: true, discardIfCaptured: true, shadowWarThresholdAdjustment: 5 } }),
  behavior({ id: "location.vorlon-space", location: { uncontrolled: true, effectUntargetable: true, elderPlayInfluence: "vorlon", sponsorMarksRequired: { mark: "vorlon", amount: 3 }, activated: { rotate: true, anyPlayer: true, target: "none", label: "Rotate so a Vorlon-mark card gives the Vorlons 1 influence", ops: [] } } }),
  behavior({ id: "location.zhadum-awakened", location: { uncontrolled: true, effectUntargetable: true, readyElderInfluence: "shadow", sponsorMinMarksInPlay: { mark: "shadow", amount: 2 }, replaceNamedLocation: { name: "Sleeping Z'ha'dum", discardControllerHand: true, banReentry: true }, purgeMarkReturnNamed: { mark: "shadow", name: "Shadow Ship" }, activated: { rotate: false, allowRotated: true, anyPlayer: true, target: "none", validateTargets: true, label: "Purge a Shadow Mark and return a Shadow Ship", ops: [] } } }),
  behavior({ id: "location.sleeping-zhadum", location: { elderPlayInfluence: "shadow", onEntryAmbassadorMark: "doom", activated: { rotate: true, anyPlayer: true, target: "none", label: "Rotate so a Shadow-mark card gives the Shadows 1 influence", ops: [] } } }),
  behavior({ id: "group.nest-of-vipers", group: { promotionIgnoreInnerCircleTrait: "Nightwatch" } }),
  behavior({ id: "group.rangers-surveillance", group: { sponsorMarksRequired: { mark: "vorlon", amount: 1 }, initiativeInfluenceBonus: 10 } }),
  behavior({ id: "group.commercial-telepaths", group: { activated: { rotate: true, target: "character", validateTargets: true, sustainedBoost: { kind: "ability", ability: "diplomacy", targetHalfPsi: true, exclusiveTargetKey: "commercial-telepaths", whileRotated: true }, ops: [] } } }),
  behavior({ id: "group.military-telepaths", group: { activated: { rotate: true, target: "character", validateTargets: true, sustainedBoost: { kind: "ability", ability: "leadership", targetHalfPsi: true, exclusiveTargetKey: "military-telepaths", whileRotated: true }, ops: [] } } }),
  behavior({ id: "group.secret-police", group: { activated: { rotate: true, target: "character", validateTargets: true, sustainedBoost: { kind: "ability", ability: "intrigue", targetHalfPsi: true, exclusiveTargetKey: "secret-police", whileRotated: true }, ops: [] } } }),
  behavior({ id: "location.mars-colony", location: { activated: { rotate: true, target: "controlled-character", validateTargets: true, sustainedBoost: { kind: "ability", ability: "diplomacy", amount: 2, whileRotated: true }, ops: [] } } }),
  behavior({ id: "group.anlashok", group: { sponsorDiscountTrait: { trait: "Ranger", amount: 2 }, activated: { rotate: true, target: "character", validateTargets: true, sustainedBoost: { kind: "all", amount: 2, targetTrait: "Ranger", whileRotated: true }, ops: [] } } }),
  behavior({ id: "character.gaim-merchant", character: { activated: { rotate: true, target: "character", excludeSelf: true, validateTargets: true, sustainedBoost: { kind: "nonzero", amount: 1, targetTrait: "Gaim" }, ops: [] } } }),
  behavior({ id: "character.narn-agitator", character: { activated: { rotate: true, target: "none", validateTargets: true, sustainedBoost: { kind: "nonzero", amount: 1, allNamed: "Narn Agitator" }, ops: [] } } }),
  behavior({ id: "group.network-support", group: { activated: { rotate: true, target: "character", validateTargets: true, sustainedBoost: { kind: "nonzero", amount: 3, targetTrait: "Media", whileRotated: true }, ops: [] } } }),
  behavior({ id: "group.imperial-telepaths", group: { activated: { rotate: true, target: "none", validateTargets: true, ops: [{ op: "drawThenBottomHand", draw: 2, bottom: 3 }] } } }),
  behavior({ id: "character.renegade-telepath", character: { activated: { rotate: true, target: "controlled-character", excludeSelf: true, validateTargets: true, sustainedBoost: { kind: "sourcePsi" }, ops: [] } } }),
  behavior({ id: "character.talon", character: { activated: { rotate: true, target: "controlled-character", validateTargets: true, sustainedBoost: { kind: "intrigue", amount: 4, requireIntrigueTarget: true }, ops: [] } } }),
  behavior({ id: "event.diplomatic-immunity", event: { influenceCost: 1, target: "faction", recordEffects: true, ops: [{ op: "grantCombatRestriction", restriction: "no-being-attacked", recipients: "target-faction-diplomats" }] } }),
  behavior({ id: "event.inconclusive-strike", event: { influenceCost: 5, target: "character-or-fleet", recordEffects: true, ops: [{ op: "grantCombatRestriction", restriction: "no-attack-damage" }] } }),
  behavior({ id: "event.mysterious-protections", event: { influenceCost: 2, target: "character", rotateControlledTrait: "Techno-mage", recordEffects: true, ops: [{ op: "grantCombatRestriction", restriction: "no-damage-when-attacked" }] } }),
  behavior({ id: "event.skirmish", event: { influenceCost: 0, target: "fleet", maxTargetPrintedMilitary: 4, recordEffects: true, ops: [{ op: "grantCombatRestriction", restriction: "no-large-fleet-attackers" }] } }),
  behavior({ id: "event.written-in-stars", event: { influenceCost: 6, target: "none", recordEffects: true, ops: [{ op: "grantCombatRestriction", restriction: "no-attack", recipients: "controlled-destiny-characters" }, { op: "grantCombatRestriction", restriction: "no-being-attacked", recipients: "controlled-destiny-characters" }] } }),
  behavior({ id: "character.catherine-sakai", character: { activated: { rotate: true, influenceCost: 5, target: "none", validateTargets: true, ops: [{ op: "filteredDeckSearch", filter: "location", selection: "first", count: 1 }] } } }),
  behavior({ id: "character.special-agent-kendarr", character: { activated: { rotate: true, target: "none", validateTargets: true, ops: [{ op: "filteredDeckSearch", filter: "conspiracy-requirement", selection: "choose", count: 1 }] } } }),
  behavior({ id: "group.tacticians", group: { activated: { rotate: true, influenceCost: 3, target: "none", validateTargets: true, ops: [{ op: "filteredDeckSearch", filter: "contingency", selection: "first", count: 1 }] } } }),
  behavior({ id: "character.yabc-ftoba", character: { activatedChoices: [
    { choiceId: "ambassador", label: "Apply 4 influence: search for a Brakiri Ambassador", rotate: true, influenceCost: 4, target: "none", validateTargets: true, ops: [{ op: "filteredDeckSearch", filter: "brakiri-ambassador", selection: "choose", count: 1 }] },
    { choiceId: "character-or-fleet", label: "Apply 8 influence: search for a Brakiri character or fleet", rotate: true, influenceCost: 8, target: "none", validateTargets: true, ops: [{ op: "filteredDeckSearch", filter: "brakiri-character-or-fleet", selection: "choose", count: 1 }] }
  ] } }),
  behavior({ id: "event.faces-in-stone", event: { influenceCost: 5, target: "none", rotateAmbassadorAndTrait: "Techno-mage", ops: [{ op: "filteredDeckSearch", filter: "character", selection: "first", count: 3 }] } }),
  behavior({ id: "enhancement.draft", enhancement: { factionCost: { scope: "target", cardType: "fleet-or-leader", amount: -1, atWar: true } } }),
  behavior({ id: "enhancement.growing-skepticism", enhancement: { factionCost: { scope: "target", cardType: "group", ownRace: true, perUnrest: true } } }),
  behavior({ id: "enhancement.low-morale", enhancement: { factionCost: { scope: "target", cardType: "fleet", amount: 1, minUnrest: 3 } } }),
  behavior({ id: "enhancement.uncertain-followers", enhancement: { factionCost: { scope: "target", cardType: "character", amount: 1, minUnrest: 3, promotion: true } } }),
  behavior({ id: "enhancement.reluctant-allies", enhancement: { factionCost: { scope: "global", cardType: "group", neutralOnly: true, perFactionMarks: ["shadow", "vorlon"] } } }),
  behavior({ id: "character.lyta-vorlon-discount", character: { sponsorDiscountPerFactionMark: "vorlon" } }),
  behavior({ id: "character.sarah", character: { cannotAttack: true, sponsorDiscountOwnUnrestRace: "Human" } }),
  behavior({ id: "character.clark-unrest", character: { cannotPromote: true, onSponsored: [{ op: "adjustUnrest", amount: 1, race: "Human" }] } }),
  behavior({ id: "fleet.brakiri-war", fleet: { attackDamageResist: 1, readyDamageIfDamaged: 1 } }),
  behavior({ id: "fleet.black-omega-fighters", fleet: { participationUsingMilitary: ["intrigue"] } }),
  behavior({ id: "character.adira-tyree", character: { afterSurvivingAttackAbility: { ability: "intrigue", amount: 1 } } }),
  behavior({ id: "character.dhaliri", character: { extraSevereOnNeutralization: 1 } }),
  behavior({ id: "character.kalika", character: { attackerUnrestOnAttacked: 1 } }),
  behavior({ id: "character.matthew-stoner", character: { maxDamageWhenAttackedExceptPsi: 1 } }),
  behavior({ id: "fleet.support-centauri", fleet: { cannotAttack: true, cannotSupport: false, activated: { rotate: true, target: "fleet", fleetTargetAnyFaction: true, excludeSelf: true, targetPrintedRace: "Centauri", validateTargets: true, sustainedBoost: { kind: "ability", ability: "military", amount: 2, whileRotated: true, neutralizeSourceWithTarget: true }, ops: [] } } }),
  behavior({ id: "fleet.support-human", fleet: { cannotAttack: true, cannotSupport: true, activated: { rotate: true, target: "fleet", fleetTargetAnyFaction: true, excludeSelf: true, targetPrintedRace: "Human", validateTargets: true, sustainedBoost: { kind: "ability", ability: "military", amount: 2, whileRotated: true, neutralizeSourceWithTarget: true }, ops: [] } } }),
  behavior({ id: "fleet.support-minbari", fleet: { cannotAttack: true, cannotSupport: true, activated: { rotate: true, target: "fleet", fleetTargetAnyFaction: true, excludeSelf: true, targetPrintedRace: "Minbari", validateTargets: true, sustainedBoost: { kind: "ability", ability: "military", amount: 2, whileRotated: true, neutralizeSourceWithTarget: true }, ops: [] } } }),
  behavior({ id: "fleet.support-narn", fleet: { cannotAttack: false, cannotSupport: true, activated: { rotate: true, target: "fleet", fleetTargetAnyFaction: true, excludeSelf: true, targetPrintedRace: "Narn", validateTargets: true, sustainedBoost: { kind: "ability", ability: "military", amount: 2, whileRotated: true, neutralizeSourceWithTarget: true }, ops: [] } } }),
  behavior({ id: "fleet.drakh-armada", fleet: { readyHeal: 1, sponsorDiscountPerControlledTrait: { trait: "Drakh Ambassador", amount: 2 } } }),
  behavior({ id: "fleet.main-battlefleet", fleet: { extraDamageWhenAttackedPerLeaderMarks: ["destiny", "vorlon"] } }),
  behavior({ id: "enhancement.diplomatic-channels", enhancement: { attachTo: "character", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, hostAbilityPerBabylonInfluence: { ability: "diplomacy", base: 1, per: 7 } } }),
  behavior({ id: "enhancement.merciless", enhancement: { attachTo: "character", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, hostAttackOutgoingPerMark: { mark: "shadow", amount: 1 } } }),
  behavior({ id: "enhancement.life-pods", enhancement: { attachTo: "fleet", hostControl: "any", allowNeutralizedHost: true, uniquePerHost: true, protectsFleetLeaders: true } }),
  behavior({ id: "character.cynthia-and-rosa", character: { ignoresDamageAbilityReduction: true } }),
  behavior({ id: "character.david", character: { participationRequiresOwnOrTargetedConflict: true } }),
  behavior({ id: "character.lieutenant-tewart", character: { onSponsoredLoyaltyToController: true, ledFleetParticipationUsingMilitary: ["diplomacy"] } }),
  behavior({ id: "character.navigator-robertson", character: { onSponsoredLoyaltyToController: true, ledFleetParticipationUsingMilitary: ["leadership"] } }),
  behavior({ id: "character.michael-garibaldi", character: { abilityConversions: [{ source: "intrigue", as: "diplomacy" }], doubleAbilityWhile: { ability: "intrigue", opposingConflictType: "intrigue", attacked: true } } }),
  behavior({ id: "character.elric", character: { inherentTraits: ["Techno-mage", "Seeress"], discardIfShadowWarOrControllerMarks: true } }),
  behavior({ id: "character.black-ops-consultant", character: { activated: { rotate: true, target: "character", validateTargets: true, ops: [{ op: "grantAbilityConversion", conversion: { source: "leadership", as: "intrigue" } }] } } }),
  behavior({ id: "character.underground-telepath", character: { useHalfAbilityAs: { source: "psi", as: ["intrigue"] } } }),
  behavior({
    id: "event.hidden-hand",
    event: {
      recordEffects: true,
      influenceCost: 1,
      target: "conflict",
      conflictType: "intrigue",
      ops: [{ op: "grantAlternateOpposition", ability: "psi", half: true }],
    },
  }),
  behavior({
    id: "event.psionic-sabotage",
    event: {
      recordEffects: true,
      influenceCost: 1,
      target: "conflict",
      conflictType: "military",
      ops: [{ op: "grantAlternateOpposition", ability: "psi", half: true }],
    },
  }),
  behavior({
    id: "event.say-what-they-want",
    event: {
      recordEffects: true,
      influenceCost: 1,
      target: "conflict",
      conflictType: "diplomacy",
      ops: [{ op: "grantAlternateOpposition", ability: "psi", half: true }],
    },
  }),
  behavior({
    id: "event.strategic-reassignment",
    event: {
      recordEffects: true,
      influenceCost: 1,
      target: "controlled-character",
      requireLeadingFleet: true,
      ops: [{ op: "clearLeadership" }],
    },
  }),
  behavior({ id: "event.carpe-diem", event: { influenceCost: 5, target: "discard-event", ops: [{ op: "retrieveDiscardToHand" }] } }),
  behavior({ id: "event.recalled-to-service", event: { influenceCost: 5, target: "discard-character", ops: [{ op: "retrieveDiscardToHand" }] } }),
  behavior({ id: "event.light-shines", event: { influenceCost: 3, target: "character", purgeMarkCost: "vorlon", ops: [{ op: "purgeMark", mark: "shadow", amount: 1 }, { op: "gainVorlonInfluence", amount: 1 }] } }),
  behavior({ id: "event.shadows-fall", event: { influenceCost: 3, target: "character", purgeMarkCost: "shadow", ops: [{ op: "purgeMark", mark: "vorlon", amount: 1 }, { op: "gainShadowInfluence", amount: 1 }] } }),
  behavior({ id: "event.competing-interests", event: { influenceCost: 5, target: "none", recordEffects: true, ops: [{ op: "rotateOwnMarkedCharacters", mark: "vorlon" }, { op: "turnRule", kind: "ban-own-vorlon-plays" }, { op: "purgeEachFactionMarkHalfActor", mark: "vorlon" }] } }),
  behavior({ id: "event.conflicting-desires", event: { influenceCost: 5, target: "none", recordEffects: true, ops: [{ op: "rotateOwnMarkedCharacters", mark: "shadow" }, { op: "turnRule", kind: "ban-own-shadow-plays" }, { op: "purgeEachFactionMarkHalfActor", mark: "shadow" }] } }),
  behavior({ id: "conflict.attack-the-shadows", conflict: { conflictType: "untyped", resolveFirst: false, rewardMargin: null, multiSide: false, war: false, automaticOpposition: 0, chooseAlternateParticipation: true, allowAlternateParticipation: ["diplomacy", "intrigue", "psi", "leadership", "military"], forbidOwnFactionMarks: { mark: "shadow" }, validateTargetEntries: true, targetFaction: { otherFaction: true, requireFactionMarks: { mark: "shadow", amount: 1 } }, onWin: [{ op: "transferInfluenceFromTarget", amount: 1 }, { op: "purgeFactionMark", mark: "shadow", amount: 2, who: "target", upTo: true }, { op: "returnConflictToHand" }], onLose: [{ op: "powerBonus", amount: -1 }, { op: "loseInfluence", amount: 1, who: "actor" }, { op: "gainShadowInfluence", amount: 1 }] } }),
  behavior({ id: "conflict.resist-the-vorlons", conflict: { conflictType: "untyped", resolveFirst: false, rewardMargin: null, multiSide: false, war: false, automaticOpposition: 0, chooseAlternateParticipation: true, allowAlternateParticipation: ["diplomacy", "intrigue", "psi", "leadership", "military"], forbidOwnFactionMarks: { mark: "vorlon" }, validateTargetEntries: true, targetFaction: { otherFaction: false, requireFactionMarks: { mark: "vorlon", amount: 1 } }, onWin: [{ op: "transferInfluenceFromTarget", amount: 1 }, { op: "purgeFactionMark", mark: "vorlon", amount: 2, who: "target", upTo: true }, { op: "returnConflictToHand" }], onLose: [{ op: "powerBonus", amount: -1 }, { op: "loseInfluence", amount: 1, who: "actor" }, { op: "gainVorlonInfluence", amount: 1 }] } }),
  behavior({ id: "event.the-greater-good", event: { influenceCost: 0, target: "none", purgeMarkCost: "destiny", ops: [{ op: "gainBabylonInfluence", amount: 1 }, { op: "loseShadowInfluence", amount: 1 }, { op: "loseVorlonInfluence", amount: 1 }] } }),
  behavior({ id: "event.purge-strife", event: { influenceCost: 0, target: "character", ops: [{ op: "purgeMark", mark: "strife", amount: 1 }] } }),
  behavior({ id: "event.boost-diplomacy", event: { influenceCost: 0, target: "character", ops: [{ op: "continuousAbility", ability: "diplomacy", amount: 2, until: "endOfTurn" }] } }),
  behavior({ id: "event.boost-psi", event: { influenceCost: 0, target: "character", ops: [{ op: "continuousAbility", ability: "psi", amount: 1, until: "endOfTurn" }] } }),
  behavior({ id: "event.zero-ability", event: { influenceCost: 0, target: "character", ops: [{ op: "zeroAbilityNoDamage" }] } }),
  behavior({ id: "event.resolution-double", event: { influenceCost: 0, target: "character", ops: [{ op: "resolutionDouble" }] } }),
  behavior({ id: "event.printed-plus", event: { influenceCost: 0, target: "character", ops: [{ op: "printedAbility", ability: "diplomacy", amount: 2 }] } }),
  behavior({ id: "event.reverse-gain", event: { influenceCost: 0, target: "none", ops: [{ op: "reverseLastGain" }] } }),
  behavior({ id: "event.try-reverse-build", event: { influenceCost: 0, target: "none", ops: [{ op: "tryReverseBuild" }] } }),
  behavior({ id: "event.power-bonus", event: { influenceCost: 0, target: "none", ops: [{ op: "powerBonus", amount: 3 }] } }),
  behavior({ id: "event.search", event: { influenceCost: 0, target: "none", ops: [{ op: "searchDeck", count: 3 }] } }),
  behavior({ id: "event.found-isa", event: { influenceCost: 0, target: "none", ops: [{ op: "foundIsa" }] } }),
  behavior({ id: "event.join-isa", event: { influenceCost: 0, target: "none", ops: [{ op: "joinIsa" }] } }),
  behavior({ id: "event.civil-war", event: { influenceCost: 0, target: "none", ops: [{ op: "beginCivilWar" }] } }),
  behavior({ id: "event.end-civil-war", event: { influenceCost: 0, target: "none", ops: [{ op: "endCivilWar" }] } }),
  behavior({ id: "event.declare-war", event: { influenceCost: 0, target: "faction", ops: [{ op: "declareWarState" }] } }),
  behavior({ id: "event.free-trade", event: { influenceCost: 0, target: "faction", ops: [{ op: "freeTrade" }] } }),
  behavior({ id: "event.shadow-war", event: { influenceCost: 0, target: "none", ops: [{ op: "startShadowWar" }] } }),
  behavior({ id: "event.babylon-twenty", event: { influenceCost: 0, target: "none", ops: [{ op: "setBabylonInfluence", amount: 20 }] } }),
  behavior({ id: "event.sponsor-discount", event: { influenceCost: 0, target: "none", ops: [{ op: "sponsorDiscount", amount: 2 }] } }),
  behavior({ id: "event.replace", event: { influenceCost: 0, target: "character", ops: [{ op: "replaceLimited" }] } }),
  behavior({ id: "event.cost-probe", event: { influenceCost: 0, target: "any-in-play", ops: [{ op: "costProbe" }] } }),
  behavior({ id: "event.fraction-probe", event: { influenceCost: 0, target: "none", ops: [{ op: "fractionProbe" }] } }),
  behavior({ id: "event.remove-agenda", event: { influenceCost: 0, target: "none", ops: [{ op: "removeAgenda" }] } }),
  behavior({ id: "event.chaos", event: { influenceCost: 0, target: "character", ops: [{ op: "grantChaos", amount: 1 }] } }),
  behavior({ id: "event.force-war", event: { influenceCost: 0, target: "faction", ops: [{ op: "forceWarByOther" }] } }),
  behavior({ id: "event.threshold", event: { influenceCost: 0, target: "none", ops: [{ op: "thresholdReduction", amount: 5 }] } }),
  behavior({ id: "event.add-strife-mark", event: { influenceCost: 0, target: "character", ops: [{ op: "addMark", mark: "strife", amount: 1 }] } }),
  behavior({
    id: "conflict.diplomacy",
    conflict: { conflictType: "diplomacy", resolveFirst: false, rewardMargin: null, multiSide: false, war: false, automaticOpposition: 0 },
  }),
  behavior({
    id: "conflict.military",
    conflict: { conflictType: "military", resolveFirst: false, rewardMargin: 5, multiSide: false, war: false, automaticOpposition: 0 },
  }),
  behavior({
    id: "conflict.resolve-first",
    conflict: { conflictType: "intrigue", resolveFirst: true, rewardMargin: null, multiSide: false, war: false, automaticOpposition: 0 },
  }),
  behavior({
    id: "conflict.dip-win-inf-1",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [{ op: "gainInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "conflict.mil-win-inf-1",
    conflict: {
      conflictType: "military",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [{ op: "gainInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "conflict.lead-win-power-1",
    conflict: {
      conflictType: "leadership",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [{ op: "powerBonus", amount: 1 }],
      onLose: [{ op: "loseInfluence", amount: 2 }],
    },
  }),
  behavior({
    id: "conflict.psi",
    conflict: { conflictType: "psi", resolveFirst: false, rewardMargin: null, multiSide: false, war: false, automaticOpposition: 0 },
  }),
  behavior({
    id: "conflict.leadership",
    conflict: { conflictType: "leadership", resolveFirst: false, rewardMargin: null, multiSide: false, war: false, automaticOpposition: 0 },
  }),
  behavior({
    id: "conflict.multi",
    conflict: { conflictType: "diplomacy", resolveFirst: false, rewardMargin: null, multiSide: true, war: false, automaticOpposition: 0 },
  }),
  behavior({
    id: "conflict.war",
    conflict: { conflictType: "military", resolveFirst: false, rewardMargin: null, multiSide: false, war: true, automaticOpposition: 0 },
  }),
  behavior({
    id: "conflict.auto-oppose",
    conflict: { conflictType: "military", resolveFirst: false, rewardMargin: null, multiSide: false, war: true, automaticOpposition: 3 },
  }),
  behavior({id:"aftermath.a-better-place",aftermath:{resolutionChange:"better-place",needsWon:true,needsParticipant:true,needsSupported:false,conflictTypes:["psi"],immediate:true,useSelectedFilter:false,target:"none",ops:[]}}),
  behavior({id:"aftermath.all-alone-in-the-night",aftermath:{resolutionChange:"alone",needsWon:null,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,target:"none",ops:[]}}),
  behavior({id:"aftermath.pundits",aftermath:{resolutionChange:"pundits",needsWon:false,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:true,useSelectedFilter:false,target:"none",ops:[]}}),
  behavior({id:"aftermath.diplomatic-advantage",aftermath:{needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:["diplomacy"],immediate:false,useSelectedFilter:false,target:"own-ambassador",remainsInPlay:true,wonMarginAtLeast:10,optionalFreeDrawCount:2,ops:[]}}),
  behavior({
    id: "aftermath.won",
    aftermath: { needsWon: true, needsParticipant: false, needsSupported: false, conflictTypes: [], immediate: false, useSelectedFilter: false, ops: [{ op: "gainInfluence", amount: 1 }] },
  }),
  behavior({
    id: "aftermath.supported",
    aftermath: { needsWon: true, needsParticipant: true, needsSupported: true, conflictTypes: [], immediate: false, useSelectedFilter: false, ops: [{ op: "gainInfluence", amount: 1 }] },
  }),
  behavior({
    id: "aftermath.immediate",
    aftermath: { needsWon: true, needsParticipant: false, needsSupported: false, conflictTypes: [], immediate: true, useSelectedFilter: false, ops: [{ op: "gainInfluence", amount: 1 }] },
  }),
  behavior({
    id: "aftermath.destined",
    aftermath: {
      needsWon: null,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: true,
      ops: [{ op: "gainInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "contingency.a",
    contingency: {
      trigger: "characterSponsored",
      requiresConflictCard: false,
      attachTo: "any",
      ops: [{ op: "gainInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "contingency.b",
    contingency: {
      trigger: "characterSponsored",
      requiresConflictCard: false,
      attachTo: "any",
      ops: [{ op: "gainInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "contingency.needs-conflict",
    contingency: {
      trigger: "characterSponsored",
      requiresConflictCard: true,
      attachTo: "conflict",
      ops: [],
    },
  }),
  behavior({
    id: "contingency.danger-sense",
    contingency: { trigger: "hostAboutToBeAttacked", requiresConflictCard: false, attachTo: "character", requireHostTeep: true,
      ops: [{ op: "modifyPendingAttack", effect: "preventDamage" }] },
  }),
  behavior({
    id: "contingency.why-are-you-hitting-me",
    contingency: { trigger: "hostAboutToBeAttacked", requiresConflictCard: false, attachTo: "character", requireAttackerRaceTensionAtMost: 2,
      ops: [{ op: "modifyPendingAttack", effect: "preventDamage" }] },
  }),
  behavior({
    id: "contingency.improvised-weapon",
    contingency: { trigger: "hostAboutToAttack", requiresConflictCard: false, attachTo: "character", requireHostWithoutWeapon: true,
      ops: [{ op: "modifyPendingAttack", effect: "improvisedWeapon" }] },
  }),
  behavior({
    id: "contingency.entrap",
    contingency: { trigger: "hostAboutToBeAttacked", requiresConflictCard: false, attachTo: "fleet",
      ops: [{ op: "modifyPendingAttack", effect: "entrap" }] },
  }),
  behavior({
    id: "contingency.telepathic-revenge",
    contingency: { trigger: "hostAboutToBeAttacked", requiresConflictCard: false, attachTo: "character", requireHostTeep: true, requireAttackAbilityNotPsi: true,
      ops: [{ op: "modifyPendingAttack", effect: "telepathicRevenge" }] },
  }),
  behavior({
    id: "contingency.how-dare-you",
    contingency: { trigger: "hostAboutToBeAttacked", requiresConflictCard: false, attachTo: "character", attackFollowup: "destiny-discard", ops: [] },
  }),
  behavior({
    id: "contingency.judgement",
    contingency: { trigger: "hostAboutToBeAttacked", requiresConflictCard: false, attachTo: "character", requireHostLoyalRace: true, attackFollowup: "discard-supporting-attacker", ops: [] },
  }),
  behavior({
    id: "contingency.double-cross",
    contingency: { trigger: "hostAboutToAttack", requiresConflictCard: false, attachTo: "character", attackFollowup: "half-damage-mark", ops: [] },
  }),
  behavior({
    id: "contingency.hard-lessons",
    contingency: {
      trigger: "hostAttackedAndNeutralized",
      requiresConflictCard: false,
      attachTo: "character",
      ops: [{ op: "addMark", mark: "strife", amount: 1 }],
    },
  }),
  behavior({
    id: "contingency.vicious-blow",
    contingency: {
      trigger: "hostNeutralizesAttackTarget",
      requiresConflictCard: false,
      attachTo: "character",
      ops: [{ op: "dealSevereDamage", amount: 2 }],
    },
  }),
  behavior({
    id: "contingency.front-man",
    contingency: {
      trigger: "hostAttacked",
      requiresConflictCard: false,
      attachTo: "character",
      ops: [{ op: "grantOtherConflictParticipantsCannotBeAttacked", peerType: "character" }],
    },
  }),
  behavior({
    id: "contingency.picket-duty",
    contingency: {
      trigger: "hostAttacked",
      requiresConflictCard: false,
      attachTo: "fleet",
      ops: [{ op: "grantOtherConflictParticipantsCannotBeAttacked", peerType: "fleet" }],
    },
  }),
  behavior({
    id: "contingency.revenge-is-sweet",
    contingency: {
      trigger: "hostAttackedAndNeutralized",
      requiresConflictCard: false,
      attachTo: "character",
      requireAttackerNotNeutralized: true,
      ops: [{ op: "neutralizeAttackerIfReady" }],
    },
  }),
  behavior({
    id: "agenda.generate",
    agenda: { hidden: false, major: false, blocksStandardVictory: false, onReveal: [{ op: "generateConflict", conflictType: "military" }] },
  }),
  behavior({
    id: "agenda.hidden-major",
    agenda: { hidden: true, major: true, blocksStandardVictory: false },
  }),
  behavior({
    id: "agenda.invalid-reveal",
    agenda: { hidden: true, major: false, blocksStandardVictory: false, requireMark: "destiny" },
  }),
  // Phase-4 published behaviors (errata-correlated).
  behavior({
    id: "event.day-of-the-dead",
    event: { influenceCost: 7, target: "none", ops: [{ op: "returnToPlayFromDiscard" }] },
  }),
  behavior({
    id: "event.dust",
    event: { influenceCost: 10, target: "controlled-character", ops: [{ op: "dustBoost" }] },
  }),
  behavior({
    id: "event.destined-to-be",
    event: { influenceCost: 1, target: "conflict", ops: [{ op: "selectAftermathFilter" }] },
  }),
  behavior({
    id: "character.non-aligned-agent",
    character: {
      activated: {
        rotate: true,
        printedPayment: { ability: "intrigue", amount: 1 },
        target: "character",
        minTargetIntrigue: 4,
        ops: [{ op: "clearSevereDamage" }],
      },
    },
  }),
  behavior({
    id: "character.non-aligned-aide",
    character: {
      activated: {
        rotate: true,
        printedPayment: { ability: "diplomacy", amount: 1 },
        target: "conflict",
        conflictType: "diplomacy",
        requireCanParticipate: "support",
        validateTargets: true,
        ops: [{ op: "addConflictSupport", amount: 10 }],
      },
    },
  }),
  behavior({
    id: "character.non-aligned-captain",
    character: {
      activated: {
        rotate: true,
        printedPayment: { ability: "leadership", amount: 1 },
        target: "none",
        ops: [{ op: "returnTopFleetToHand", race: "Non-Aligned" }],
      },
    },
  }),
  behavior({
    id: "character.tualakh-vitlokh",
    character: { onPutIntoPlay: "choose-keep-ability" },
  }),
  behavior({
    id: "group.consultants",
    group: { consultants: true },
  }),
  behavior({
    id: "enhancement.a-crusade",
    crusade: { pileTrait: "Crusade" },
  }),
  behavior({
    id: "enhancement.a-crusade-legacy",
    crusade: { pileTrait: "Legacy" },
  }),
  behavior({
    id: "enhancement.a-crusade-explorer",
    crusade: { pileTrait: "Explorer" },
  }),
  behavior({
    id: "enhancement.a-crusade-corporate",
    crusade: { pileTrait: "Corporate" },
  }),
  behavior({
    id: "enhancement.wastelands",
    enhancement: {
      wastelands: true,
      activated: {
        rotate: true,
        influenceCost: 7,
        target: "controlled-character",
        ops: [{ op: "addMark", mark: "conspiracy", amount: 1 }],
      },
    },
  }),
  behavior({
    id: "enhancement.personal-protection",
    enhancement: { attachTo: "character", personalProtection: true },
  }),
  behavior({id:"enhancement.security-training",enhancement:{attachTo:"character",personalProtection:true,personalProtectionConflictType:"intrigue"}}),
  behavior({id:"enhancement.dark-legacy",enhancement:{targetFaction:true,targetSelfFaction:true,darkLegacy:true}}),
  behavior({id:"enhancement.we-have-always-been-here",enhancement:{targetFaction:true,targetSelfFaction:true,vorlonLegacy:true}}),
  behavior({id:"enhancement.presidential-coup",enhancement:{global:true,presidentialCoup:true,sponsorMarksRequired:{mark:"shadow",amount:3}}}),
  behavior({id:"enhancement.team-player",enhancement:{attachTo:"any-in-play",requireHostType:"agenda",teamPlayer:true}}),
  behavior({id:"enhancement.something-in-the-air",enhancement:{attachTo:"character",requireHostAmbassador:true,somethingInAir:true,onSponsored:[{op:"drawCards",amount:1}]}}),
  behavior({id:"enhancement.league-spokesbeing",enhancement:{attachTo:"character",leagueSpokesbeing:true,ambassadorOnlySponsor:true,allowNeutralizedHost:true,flagshipTransfer:"endReady",hostAbilities:[{ability:"diplomacy",amount:2},{ability:"intrigue",amount:2}]}}),
  behavior({id:"event.goods-and-services",event:{influenceCost:0,target:"none",chooseInfluence:"restore-services",recordEffects:true,ops:[]}}),
  behavior({id:"enhancement.alyt",enhancement:{attachTo:"character",hostControl:"any",requireHostTrait:"Warrior Caste",alyt:true}}),
  behavior({id:"group.power-brokers",group:{activated:{rotate:true,anyPlayer:true,powerBroker:true,target:"character",validateTargets:true,ops:[{op:"participationPolicy",kind:"highest",oneConflict:true}]}}}),
  behavior({id:"group.reprogramming-team",group:{psiCorpsCard:true,activated:{rotate:true,influenceCost:8,target:"any-in-play",validateTargets:true,deckService:"reprogram",ops:[]}}}),
  behavior({id:"enhancement.drop-your-barriers",enhancement:{targetFaction:true,targetSelfFaction:true,activated:{rotate:true,target:"controlled-character",requireTeep:true,minimumTargetPsi:7,validateTargets:true,sustainedBoost:{kind:"ability",ability:"psi",amount:0,psiContribution:4,psiAttackedPenalty:2},ops:[]}}}),
  behavior({id:"agenda.rule-by-the-masses",agenda:{hidden:false,major:false,blocksStandardVictory:false,sponsorWithoutRotation:true,activatedChoices:[
    {choiceId:"promote",label:"Promote a Species Ambassador for free",rotate:true,target:"controlled-character",validateTargets:true,deckService:"species-promotion",ops:[{op:"promoteTargetToInnerCircle"}]},
    {choiceId:"draw",label:"Remove this agenda to draw for your species",rotate:true,target:"none",validateTargets:true,deckService:"species-draw",ops:[]}
  ]}}),
  behavior({id:"aftermath.now-hes-ready",aftermath:{allowParticipantLeaders:true,needsWon:true,needsParticipant:true,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"any-participant",requireTargetOwnController:true,requireTargetSupportingRow:true,validateTargetEntries:true,uniquePerHost:true,remainsInPlay:true,ongoingPromotion:true,promotionBuyout:true,ops:[{op:"promoteTargetToInnerCircle"}],activated:{rotate:false,allowRotated:true,target:"none",validateTargets:true,deckService:"promotion-buyout",ops:[]}}}),
  behavior({id:"aftermath.united-we-stand",aftermath:{needsWon:true,needsParticipant:false,needsSupported:false,conflictTypes:[],immediate:false,useSelectedFilter:false,target:"initiator-faction",remainsInPlay:true,factionAftermath:true,unityTokens:true,ops:[],activated:{rotate:true,target:"conflict",validateTargets:true,conflictMustTargetController:true,oppositionOnly:true,deckService:"unity-opposition",ops:[]}}}),
  behavior({
    id: "conflict.test-their-mettle",
    conflict:{discardUnlessConverted:true,conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true,otherRace:true},targetChoosesMilitary:true,doubleRacialDiplomacyAtResolution:true,exchangeOutcomeInfluence:true},
  }),
  behavior({
    id: "conflict.alliance",
    conflict:{discardUnlessConverted:true,conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true,otherRace:true,raceWide:true},racialTreaty:"alliance"},
  }),
  behavior({
    id: "conflict.trade-pact",
    conflict:{discardUnlessConverted:true,conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true,otherRace:true,raceWide:true},racialTreaty:"free-trade",doubleRacialDiplomacyAtResolution:true},
  }),
  behavior({
    id: "conflict.neutrality-treaty",
    conflict:{discardUnlessConverted:true,conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true,otherRace:true,raceWide:true},racialTreaty:"neutrality",doubleRacialDiplomacyAtResolution:true},
  }),
  behavior({
    id: "conflict.non-aggression-pact",
    conflict:{discardUnlessConverted:true,conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,pairTarget:"non-aggression",onWin:[{op:"gainBabylonInfluence",amount:1}]},
  }),
  behavior({
    id: "conflict.officer-exchange",
    conflict:{discardUnlessConverted:true,conflictType:"diplomacy",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,targetFaction:{otherFaction:true},racialTreaty:"officer-exchange"},
  }),
  behavior({
    id: "enhancement.squadron",
    enhancement: { squadron: true },
  }),
  behavior({
    id: "fleet.carrier-group",
    fleet: { carrierGroup: true },
  }),
  behavior({id:"character.ambassador-kosh",character:{leadersWorldCharacter:"kosh",sponsorAnyFaction:true,sponsorMarksRequired:{mark:"vorlon",amount:3}}}),
  behavior({id:"character.brother-theo",character:{leadersWorldCharacter:"theo"}}),
  behavior({id:"character.citizen-gkar",character:{leadersWorldCharacter:"citizen",mustReplaceNamed:["G'Kar"],canReplaceNamed:["G'Kar"],replaceForeignNamed:true,transferAllReplacementAttachments:true}}),
  behavior({id:"enhancement.backroom-dealing",enhancement:{leadersWorldBackroom:true,attachTo:"character",requireHostAmbassador:true}}),
  behavior({id:"agenda.let-the-galaxy-burn",agenda:{leadersWorldBurn:true,hidden:false,major:false,blocksStandardVictory:false,cannotBeBlanked:true,cannotBeDiscarded:true}}),
  behavior({id:"location.roam-the-stars",location:{leadersWorldRoam:true,multipleHomeworld:true,loyaltyToControllerOnEntry:true}}),
  behavior({id:"group.the-hive",group:{leadersWorldHive:true}}),
  behavior({id:"group.rumor-mongers",group:{entryPromotionRumors:true}}),
  behavior({id:"event.change-of-heart",event:{entryPromotionEvent:"heart",influenceCost:0,target:"none",recordEffects:true,ops:[{op:"entryPromotionEvent"}]}}),
  behavior({id:"event.defector-revealed",event:{entryPromotionEvent:"defector",influenceCost:0,target:"none",recordEffects:true,irreversibleEffectReason:"The Disaffected character was removed by replacement (R2:p29:e2-e4).",ops:[{op:"entryPromotionEvent"}]}}),
  behavior({id:"character.president-sheridan",character:{entryPromotionPresident:true,mustReplaceNamed:["John Sheridan","Sheridan Reborn"],canReplaceNamed:["John Sheridan","Sheridan Reborn"],replacementTerms:{cost:0},transferAllReplacementAttachments:true,transferReplacementMarks:true,activated:{rotate:true,target:"none",validateTargets:true,ops:[]}}}),
  behavior({id:"character.delenn-installments",character:{entryPromotionDelenn:true}}),
  behavior({
    id: "character.john-sheridan",
    character: { canReplaceNamed: ["Jeffrey Sinclair"], replaceForeignNamed:true, firstNewMarkExtra: 1, initiateHandConflictExtra: true, activated: { rotate: true, target: "none", validateTargets:true, ops: [] } },
  }),
  behavior({
    id: "character.sheridan-reborn",
    character: {
      cannotSponsor: true,
      destinyToDiplomacyLeadership: true,
      initiateConflictExtra: true,
      activated: { rotate: true, target: "none", ops: [] },
    },
  }),
  behavior({
    id: "character.lorien-sheridan-replace",
    character: {
      replaceSheridanReborn: true,
      activated: { rotate: true, target: "none", ops: [] },
    },
  }),
  behavior({
    id: "event.not-meant-to-be",
    event: {
      influenceCost: 0,
      marksRequired: 0,
      target: "reversible-event",
      ops: [{ op: "reverseEventPlay" }],
    },
  }),
  behavior({ id: "event.noop-identity", event: { influenceCost: 0, target: "none", ops: [] } }),
  behavior({ id: "event.gain-two", event: { influenceCost: 0, target: "none", ops: [{ op: "gainInfluence", amount: 2 }] } }),
  behavior({ id: "event.lose-one", event: { influenceCost: 0, target: "none", ops: [{ op: "loseInfluence", amount: 1 }] } }),
  // Owner-pool compiled templates (shared mechanics).
  behavior({
    id: "event.damage-1",
    event: { influenceCost: 0, recordEffects: true, target: "character-or-fleet", ops: [{ op: "dealDamage", amount: 1, attack: false }] },
  }),
  behavior({
    id: "event.damage-2",
    event: { influenceCost: 0, recordEffects: true, target: "character-or-fleet", ops: [{ op: "dealDamage", amount: 2, attack: false }] },
  }),
  behavior({
    id: "event.damage-3",
    event: { influenceCost: 0, recordEffects: true, target: "character-or-fleet", ops: [{ op: "dealDamage", amount: 3, attack: false }] },
  }),
  behavior({
    id: "event.mark-conspiracy",
    event: { influenceCost: 0, target: "character", ops: [{ op: "addMark", mark: "conspiracy", amount: 1 }] },
  }),
  behavior({
    id: "event.mark-destiny",
    event: { influenceCost: 0, target: "character", ops: [{ op: "addMark", mark: "destiny", amount: 1 }] },
  }),
  behavior({
    id: "event.mark-doom",
    event: { influenceCost: 0, target: "character", ops: [{ op: "addMark", mark: "doom", amount: 1 }] },
  }),
  behavior({
    id: "event.mark-strife",
    event: { influenceCost: 0, target: "character", ops: [{ op: "addMark", mark: "strife", amount: 1 }] },
  }),
  behavior({
    id: "event.mark-shadow",
    event: { influenceCost: 0, target: "character", ops: [{ op: "addMark", mark: "shadow", amount: 1 }] },
  }),
  behavior({
    id: "event.mark-vorlon",
    event: { influenceCost: 0, target: "character", ops: [{ op: "addMark", mark: "vorlon", amount: 1 }] },
  }),
  behavior({
    id: "event.shadow-inf-1",
    event: {
      influenceCost: 0,
      recordEffects: true,
      target: "controlled-character",
      ops: [
        { op: "gainShadowInfluence", amount: 1 },
        { op: "addMark", mark: "shadow", amount: 1 },
      ],
    },
  }),
  behavior({
    id: "event.vorlon-inf-1",
    event: {
      influenceCost: 0,
      recordEffects: true,
      target: "controlled-character",
      ops: [
        { op: "gainVorlonInfluence", amount: 1 },
        { op: "addMark", mark: "vorlon", amount: 1 },
      ],
    },
  }),
  behavior({
    id: "aftermath.amb-dip-1",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "own-ambassador",
      ops: [{ op: "printedAbility", ability: "diplomacy", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.amb-dip-2",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "own-ambassador",
      ops: [{ op: "printedAbility", ability: "diplomacy", amount: 2 }],
    },
  }),
  behavior({
    id: "aftermath.amb-int-1",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "own-ambassador",
      ops: [{ op: "printedAbility", ability: "intrigue", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.amb-int-2",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: ["intrigue"],
      immediate: false,
      useSelectedFilter: false,
      target: "own-ambassador",
      remainsInPlay: true,
      uniquePerHost: true,
      hostAbilityBonus: {ability:"intrigue",amount:2},
      ops: [],
    },
  }),
  behavior({
    id: "aftermath.amb-lead-1",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "own-ambassador",
      ops: [{ op: "printedAbility", ability: "leadership", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.amb-lead-2",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "own-ambassador",
      ops: [{ op: "printedAbility", ability: "leadership", amount: 2 }],
    },
  }),
  behavior({
    id: "aftermath.amb-destiny",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "own-ambassador",
      ops: [{ op: "addMark", mark: "destiny", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.part-dip-1",
    aftermath: {
      needsWon: true,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "participant",
      ops: [{ op: "printedAbility", ability: "diplomacy", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.part-int-1",
    aftermath: {
      needsWon: true,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "participant",
      ops: [{ op: "printedAbility", ability: "intrigue", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.part-lead-1",
    aftermath: {
      needsWon: true,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: ["military"],
      immediate: false,
      useSelectedFilter: false,
      target: "participant",
      ops: [{ op: "printedAbility", ability: "leadership", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.part-doom",
    aftermath: {
      needsWon: true,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "participant",
      ops: [{ op: "addMark", mark: "doom", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.amb-lose-dip-2",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "character",
      ops: [{ op: "printedAbility", ability: "diplomacy", amount: -2 }],
    },
  }),
  behavior({
    id: "aftermath.amb-int-dip-1",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: ["intrigue"],
      immediate: false,
      useSelectedFilter: false,
      target: "own-ambassador",
      remainsInPlay: true,
      uniquePerHost: true,
      hostAbilityBonuses: {intrigue:1,diplomacy:1},
      ops: [],
    },
  }),
  behavior({
    id: "aftermath.part-psi-2",
    aftermath: {
      needsWon: true,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "participant",
      ops: [{ op: "printedAbility", ability: "psi", amount: 2 }],
    },
  }),
  behavior({
    id: "aftermath.part-destiny",
    aftermath: {
      needsWon: true,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "participant",
      ops: [{ op: "addMark", mark: "destiny", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.unrest-plus-1",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: true,
      useSelectedFilter: false,
      target: "character",
      ops: [{ op: "adjustUnrest", amount: 1 }],
    },
  }),
  behavior({
    id: "character.rotate-gain-1",
    character: { activated: { rotate: true, target: "none", ops: [{ op: "gainInfluence", amount: 1 }] } },
  }),
  behavior({
    id: "character.rotate-draw-1",
    character: { activated: { rotate: true, target: "none", ops: [{ op: "drawCards", amount: 1 }] } },
  }),
  behavior({
    id: "character.cannot-attack",
    character: { cannotAttack: true },
  }),
  behavior({
    id: "character.rotate-boost-lead-1",
    character: {
      activated: {
        rotate: true,
        target: "character",
        ops: [{ op: "continuousAbility", ability: "leadership", amount: 1, until: "endOfTurn" }],
      },
    },
  }),
  behavior({
    id: "character.rotate-boost-dip-1",
    character: {
      activated: {
        rotate: true,
        target: "character",
        ops: [{ op: "continuousAbility", ability: "diplomacy", amount: 1, until: "endOfTurn" }],
      },
    },
  }),
  behavior({
    id: "character.rotate-boost-int-1",
    character: {
      activated: {
        rotate: true,
        target: "character",
        ops: [{ op: "continuousAbility", ability: "intrigue", amount: 1, until: "endOfTurn" }],
      },
    },
  }),
  behavior({
    id: "character.on-sponsor-b5-1",
    character: { onSponsored: [{ op: "gainBabylonInfluence", amount: 1 }] },
  }),
  behavior({
    id: "character.on-sponsor-unrest-1",
    character: { onSponsored: [{ op: "adjustUnrest", amount: 1 }] },
  }),
  behavior({
    id: "character.extra-apply-1",
    character: { extraApplyPerTurn: 1 },
  }),
  behavior({
    id: "character.sponsor-conspiracy-4",
    character: { sponsorMarksRequired: { mark: "conspiracy", amount: 4 } },
  }),
  behavior({
    id: "event.purge-destiny-gain-1",
    event: {
      influenceCost: 0,
      target: "character",
      ops: [
        { op: "purgeMark", mark: "destiny", amount: 1 },
        { op: "gainInfluence", amount: 1 },
      ],
    },
  }),
  behavior({
    id: "event.perm-dip-1",
    event: { influenceCost: 0, target: "character", ops: [{ op: "printedAbility", ability: "diplomacy", amount: 1 }] },
  }),
  behavior({
    id: "event.perm-dip-2",
    event: { influenceCost: 0, target: "character", ops: [{ op: "printedAbility", ability: "diplomacy", amount: 2 }] },
  }),
  behavior({
    id: "event.perm-int-1",
    event: { influenceCost: 0, target: "character", ops: [{ op: "printedAbility", ability: "intrigue", amount: 1 }] },
  }),
  behavior({
    id: "event.perm-int-2",
    event: { influenceCost: 0, target: "character", ops: [{ op: "printedAbility", ability: "intrigue", amount: 2 }] },
  }),
  behavior({
    id: "event.perm-lead-1",
    event: { influenceCost: 0, target: "character", ops: [{ op: "printedAbility", ability: "leadership", amount: 1 }] },
  }),
  behavior({
    id: "event.perm-lead-2",
    event: { influenceCost: 0, target: "character", ops: [{ op: "printedAbility", ability: "leadership", amount: 2 }] },
  }),
  behavior({
    id: "event.power-plus-1",
    event: { influenceCost: 0, target: "none", ops: [{ op: "powerBonus", amount: 1 }] },
  }),
  behavior({
    id: "event.power-minus-1",
    event: { influenceCost: 0, target: "none", ops: [{ op: "powerBonus", amount: -1 }] },
  }),
  behavior({
    id: "aftermath.fleet-mil-2",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "damaged-fleet",
      ops: [{ op: "printedAbility", ability: "military", amount: 2 }],
    },
  }),
  behavior({
    id: "aftermath.part-dip-2",
    aftermath: {
      needsWon: true,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "participant",
      ops: [{ op: "printedAbility", ability: "diplomacy", amount: 2 }],
    },
  }),
  behavior({
    id: "aftermath.part-assistant-dip-2",
    aftermath: {
      needsWon: true,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "participant",
      requireBoldTrait: "Ambassador's Assistant",
      ops: [{ op: "printedAbility", ability: "diplomacy", amount: 2 }],
    },
  }),
  behavior({
    id: "event.unrest-plus-1",
    event: { influenceCost: 0, target: "character", ops: [{ op: "adjustUnrest", amount: 1 }] },
  }),
  behavior({
    id: "event.temp-dip-1",
    event: {
      influenceCost: 0,
      target: "character",
      ops: [{ op: "continuousAbility", ability: "diplomacy", amount: 1, until: "endOfTurn" }],
    },
  }),
  behavior({
    id: "event.temp-dip-2",
    event: {
      influenceCost: 0,
      target: "character",
      ops: [{ op: "continuousAbility", ability: "diplomacy", amount: 2, until: "endOfTurn" }],
    },
  }),
  behavior({
    id: "event.temp-int-1",
    event: {
      influenceCost: 0,
      target: "character",
      ops: [{ op: "continuousAbility", ability: "intrigue", amount: 1, until: "endOfTurn" }],
    },
  }),
  behavior({
    id: "event.temp-int-2",
    event: {
      influenceCost: 0,
      target: "character",
      ops: [{ op: "continuousAbility", ability: "intrigue", amount: 2, until: "endOfTurn" }],
    },
  }),
  behavior({
    id: "event.temp-lead-1",
    event: {
      influenceCost: 0,
      target: "character",
      ops: [{ op: "continuousAbility", ability: "leadership", amount: 1, until: "endOfTurn" }],
    },
  }),
  behavior({
    id: "event.temp-lead-2",
    event: {
      influenceCost: 0,
      target: "character",
      ops: [{ op: "continuousAbility", ability: "leadership", amount: 2, until: "endOfTurn" }],
    },
  }),
  behavior({
    id: "event.temp-psi-1",
    event: {
      influenceCost: 0,
      target: "character",
      ops: [{ op: "continuousAbility", ability: "psi", amount: 1, until: "endOfTurn" }],
    },
  }),
  behavior({
    id: "event.temp-psi-2",
    event: {
      influenceCost: 0,
      target: "character",
      ops: [{ op: "continuousAbility", ability: "psi", amount: 2, until: "endOfTurn" }],
    },
  }),
  behavior({
    id: "conflict.dip-b5-1",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [{ op: "gainBabylonInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "conflict.mil-b5-1",
    conflict: {
      conflictType: "military",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [{ op: "gainBabylonInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "conflict.int-b5-1",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [{ op: "gainBabylonInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "conflict.psi-b5-1",
    conflict: {
      conflictType: "psi",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [{ op: "gainBabylonInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "conflict.lead-b5-1",
    conflict: {
      conflictType: "leadership",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [{ op: "gainBabylonInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "group.rotate-boost-dip-2",
    group: {
      activated: {
        rotate: true,
        target: "character",
        ops: [{ op: "continuousAbility", ability: "diplomacy", amount: 2, until: "whileSourceRotated" }],
      },
    },
  }),
  behavior({
    id: "group.rotate-boost-int-2",
    group: {
      activated: {
        rotate: true,
        target: "character",
        ops: [{ op: "continuousAbility", ability: "intrigue", amount: 2, until: "whileSourceRotated" }],
      },
    },
  }),
  behavior({
    id: "group.rotate-boost-lead-2",
    group: {
      activated: {
        rotate: true,
        target: "character",
        ops: [{ op: "continuousAbility", ability: "leadership", amount: 2, until: "whileSourceRotated" }],
      },
    },
  }),
  behavior({
    id: "group.rotate-boost-psi-2",
    group: {
      activated: {
        rotate: true,
        target: "character",
        requireTeep: true,
        ops: [{ op: "continuousAbility", ability: "psi", amount: 2, until: "whileSourceRotated" }],
      },
    },
  }),
  behavior({
    id: "enhancement.fleets-mil-while-location-2",
    enhancement: {
      controlledFleetsMilitaryWhile: { amount: 2, role: "any", targetsLocation: true },
    },
  }),
  behavior({
    id: "location.oppose-controller-faction",
    location: { opposeControllerFactionOrCards: true },
  }),
  behavior({
    id: "character.dip-while-at-war-2",
    character: {
      abilityWhile: { ability: "diplomacy", amount: 2, whileAtWar: true },
    },
  }),
  behavior({
    id: "character.int-while-self-targeted-2",
    character: {
      abilityWhile: {
        ability: "intrigue",
        amount: 2,
        conflictType: "intrigue",
        selfIsConflictTarget: true,
      },
    },
  }),
  behavior({
    id: "enhancement.fleet-mil-1",
    enhancement: {
      attachTo: "fleet",
      hostAbility: { ability: "military", amount: 1 },
    },
  }),
  behavior({
    id: "enhancement.armor-1",
    enhancement: {
      attachTo: "character",
      hostAttackDamageReduction: 1,
    },
  }),
  behavior({
    id: "enhancement.refit-1",
    enhancement: {
      attachTo: "fleet",
      hostAttackDamageReduction: 1,
    },
  }),
  behavior({
    id: "character.cannot-attack-or-be-attacked",
    character: { cannotAttack: true, cannotBeAttacked: true },
  }),
  behavior({
    id: "fleet.cannot-attack",
    fleet: { cannotAttack: true },
  }),
  behavior({
    id: "event.half-damage-attack-fleet",
    event: {
      influenceCost: 0,
      target: "fleet",
      ops: [{ op: "grantHalfDamageWhenAttacked", until: "endOfTurn" }],
    },
  }),
  behavior({
    id: "event.half-damage-diplomacy",
    event: {
      influenceCost: 0,
      target: "character",
      ops: [{ op: "grantHalfDamageWhenAttacked", until: "endOfTurn", ability: "diplomacy" }],
    },
  }),
  behavior({
    id: "event.half-damage-intrigue",
    event: {
      influenceCost: 0,
      target: "character",
      ops: [{ op: "grantHalfDamageWhenAttacked", until: "endOfTurn", ability: "intrigue" }],
    },
  }),
  behavior({
    id: "event.cannot-be-attacked-fleet",
    event: {
      influenceCost: 0,
      target: "fleet",
      ops: [{ op: "grantCannotBeAttacked", until: "endOfTurn" }],
    },
  }),
  behavior({
    id: "aftermath.wear-and-tear",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: true,
      useSelectedFilter: false,
      target: "none",
      ops: [{ op: "damageParticipantFleets", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.heavy-losses",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: true,
      useSelectedFilter: false,
      target: "none",
      ops: [{ op: "neutralizeParticipantFleetsMaxMilitary", maxMilitary: 2 }],
    },
  }),
  behavior({
    id: "aftermath.captured-fleet",
    aftermath: {
      needsWon: null,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "participant-fleet",
      requireOwnNonNeutralizedParticipantFleet: true,
      requireTargetRaceMatchActor: true,
      requireTargetMilitaryExact: 1,
      requireTargetOtherController: true,
      ops: [{ op: "takeControl" }],
    },
  }),
  behavior({
    id: "group.half-damage-fleet-eot",
    group: {
      activated: {
        rotate: true,
        target: "fleet",
        ops: [{ op: "grantHalfDamageWhenAttacked", until: "endOfTurn" }],
      },
    },
  }),
  behavior({
    id: "fleet.mil-while-oppose-mil-3",
    fleet: { militaryWhile: { amount: 3, role: "oppose", conflictType: "military" } },
  }),
  behavior({
    id: "fleet.mil-while-oppose-location-5",
    fleet: { militaryWhile: { amount: 5, role: "oppose", targetsLocation: true } },
  }),
  behavior({
    id: "fleet.mil-while-part-mil-targeted-4",
    fleet: {
      militaryWhile: { amount: 4, role: "any", conflictType: "military", targetsController: true },
    },
  }),
  behavior({
    id: "fleet.cannot-attack-mil-support-3",
    fleet: {
      cannotAttack: true,
      militaryWhile: { amount: 3, role: "support", conflictType: "military" },
    },
  }),
  behavior({
    id: "fleet.mil-while-controller-targeted-mil-4",
    fleet: {
      militaryWhile: {
        amount: 4,
        conflictType: "military",
        controllerTargetedWithoutParticipation: true,
      },
    },
  }),
  behavior({
    id: "fleet.half-attack-damage",
    fleet: { halfDamageWhenAttacked: true },
  }),
  behavior({
    id: "fleet.ready-heal-1",
    fleet: { readyHeal: 1 },
  }),
  behavior({
    id: "fleet.home-defense",
    fleet: { homeDefenseOnly: true },
  }),
  behavior({
    id: "fleet.home-defense-unless-war",
    fleet: { homeDefenseOnly: true, homeDefenseUnlessAtWar: true },
  }),
  behavior({
    id: "character.ready-heal-1",
    character: { readyHeal: 1 },
  }),
  behavior({
    id: "character.int-while-oppose-targeted-2",
    character: {
      abilityWhile: { ability: "intrigue", amount: 2, role: "oppose", targetsController: true },
    },
  }),
  behavior({
    id: "event.ability-as-dip-on-int",
    event: {
      influenceCost: 1,
      target: "conflict",
      conflictType: "intrigue",
      ops: [{ op: "grantAlternateParticipation", ability: "diplomacy" }],
    },
  }),
  behavior({
    id: "event.ability-as-int-on-mil",
    event: {
      influenceCost: 1,
      target: "conflict",
      conflictType: "military",
      ops: [{ op: "grantAlternateParticipation", ability: "intrigue" }],
    },
  }),
  behavior({
    id: "event.ability-as-int-on-dip",
    event: {
      influenceCost: 1,
      target: "conflict",
      conflictType: "diplomacy",
      ops: [{ op: "grantAlternateParticipation", ability: "intrigue" }],
    },
  }),
  behavior({
    id: "event.ability-as-dip-on-mil",
    event: {
      influenceCost: 1,
      target: "conflict",
      conflictType: "military",
      ops: [{ op: "grantAlternateParticipation", ability: "diplomacy" }],
    },
  }),
  behavior({
    id: "event.ability-as-mil-on-int",
    event: {
      influenceCost: 1,
      target: "conflict",
      conflictType: "intrigue",
      ops: [{ op: "grantAlternateParticipation", ability: "military" }],
    },
  }),
  behavior({
    id: "event.ability-as-lead-on-dip",
    event: {
      influenceCost: 1,
      target: "conflict",
      conflictType: "diplomacy",
      ops: [{ op: "grantAlternateParticipation", ability: "leadership" }],
    },
  }),
  behavior({
    id: "event.ability-as-mil-on-dip",
    event: {
      influenceCost: 1,
      target: "conflict",
      conflictType: "diplomacy",
      ops: [{ op: "grantAlternateParticipation", ability: "military" }],
    },
  }),
  behavior({
    id: "event.trade-windfall",
    event: {
      influenceCost: 7,
      target: "none",
      requireFreeTrade: true,
      ops: [{ op: "gainInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "event.declaration-of-war",
    event: {
      influenceCost: 0,
      target: "faction",
      requireTensionTowardTarget: 5,
      ops: [{ op: "rotateAmbassador" }, { op: "declareWarState" }],
    },
  }),
  behavior({
    id: "event.participants-attack-resist-2",
    event: {
      influenceCost: 1,
      target: "conflict",
      ops: [{ op: "grantParticipantsAttackDamageResist", amount: 2, until: "endOfTurn" }],
    },
  }),
  behavior({
    id: "character.tension-signed-1",
    character: {
      activated: {
        rotate: true,
        target: "faction",
        signedDelta: true,
        ops: [{ op: "adjustTension", amount: 1, mutual: false }],
      },
    },
  }),
  behavior({
    id: "character.player-tension-signed-1",
    character: {
      activated: {
        rotate: true,
        target: "faction",
        allowSelfFactionTarget: true,
        pickTensionDestinationFaction: true,
        signedDelta: true,
        ops: [{ op: "adjustTensionBetweenFactions", amount: 1 }],
      },
    },
  }),
  behavior({
    id: "character.cannot-promote",
    character: { cannotPromote: true },
  }),
  behavior({
    id: "character.attack-resist-3",
    character: { attackDamageResist: 3 },
  }),
  behavior({
    id: "event.lose-1-power-plus-1",
    event: {
      influenceCost: 8,
      target: "none",
      ops: [
        { op: "loseInfluence", amount: 1 },
        { op: "powerBonus", amount: 1 },
      ],
    },
  }),
  behavior({
    id: "event.rotate-amb-lose-1-b5-2",
    event: {
      influenceCost: 0,
      target: "none",
      ops: [
        { op: "rotateAmbassador" },
        { op: "loseInfluence", amount: 1 },
        { op: "gainBabylonInfluence", amount: 2 },
      ],
    },
  }),
  behavior({
    id: "event.rotate-supporting",
    event: {
      influenceCost: 1,
      target: "supporting-character",
      ops: [{ op: "rotateTarget" }],
    },
  }),
  behavior({
    id: "event.gain-1-if-below-10",
    event: {
      influenceCost: 1,
      target: "none",
      ops: [{ op: "gainInfluenceIfRatingBelow", amount: 1, below: 10 }],
    },
  }),
  behavior({
    id: "event.fleets-outgoing-1",
    event: {
      influenceCost: 1,
      target: "none",
      ops: [{ op: "grantControlledFleetsAttackOutgoingBonus", amount: 1, until: "endOfTurn" }],
    },
  }),
  behavior({
    id: "fleet.markab-any-double-resist-2",
    fleet: { sponsorAnyRaceAtDoubleCost: true, attackDamageResist: 2 },
  }),
  behavior({
    id: "character.led-fleet-resist-1",
    character: { ledFleetAttackDamageResist: 1 },
  }),
  behavior({
    id: "enhancement.b5-inf-4",
    enhancement: { babylonInfluenceWhileInPlay: 4 },
  }),
  behavior({
    id: "character.rotate-minbari-target",
    character: {
      activated: {
        rotate: true,
        target: "character",
        targetPrintedRace: "Minbari",
        ops: [{ op: "rotateTarget" }],
      },
    },
  }),
  behavior({
    id: "character.restore-applied-1",
    character: {
      activated: {
        rotate: true,
        target: "none",
        ops: [{ op: "restoreAppliedInfluence", amount: 1 }],
      },
    },
  }),
  behavior({
    id: "enhancement.weapon-strife",
    enhancement: {
      attachTo: "character",
      exclusiveWeapon: true,
      hostGrantsPrintedMarks: true,
    },
  }),
  behavior({
    id: "enhancement.telekinesis-strife",
    enhancement: {
      attachTo: "character",
      requireHostPsiGreaterThan: 3,
    },
  }),
  behavior({
    id: "character.on-sponsor-b5-1-if-na",
    character: {
      onSponsored: [{ op: "gainBabylonInfluence", amount: 1 }],
      onSponsoredRequireControllerRace: "Non-Aligned",
    },
  }),
  behavior({
    id: "event.boost-nonzero-2",
    event: {
      influenceCost: 2,
      target: "character",
      ops: [{ op: "boostNonZeroAbilities", amount: 2, until: "endOfTurn" }],
    },
  }),
  behavior({
    id: "event.rotate-neutralize-amb-destiny",
    event: {
      influenceCost: 0,
      target: "none",
      ops: [
        { op: "rotateAmbassador" },
        { op: "neutralizeAmbassador" },
        { op: "addMark", mark: "destiny", amount: 1 },
      ],
    },
  }),
  behavior({
    id: "event.discard-doom-3",
    event: {
      influenceCost: 1,
      target: "character",
      requireNotAmbassador: true,
      minTargetDoomMarks: 3,
      ops: [{ op: "discardTarget" }],
    },
  }),
  behavior({
    id: "group.rotate-weak-character",
    group: {
      activated: {
        rotate: true,
        target: "character",
        maxTargetHighestAbility: 4,
        ops: [{ op: "rotateTarget" }],
      },
    },
  }),
  behavior({
    id: "group.war-college",
    group: { sponsorDiscountLeadershipCharacters: 2 },
  }),
  behavior({
    id: "enhancement.ranger-int-lead-1",
    enhancement: {
      attachTo: "character",
      requireHostTrait: "Ranger",
      hostAbilities: [
        { ability: "intrigue", amount: 1 },
        { ability: "leadership", amount: 1 },
      ],
    },
  }),
  behavior({
    id: "fleet.sponsor-tension-5",
    fleet: { sponsorRequireTensionTowardOtherRace: 5 },
  }),
  behavior({
    id: "group.monks-resist-1",
    group: {
      controlledCharactersAttackDamageResist: { amount: 1, requireNoMark: "strife" },
    },
  }),
  behavior({
    id: "enhancement.latent-telepath",
    enhancement: {
      attachTo: "character",
      requireHostPrintedPsi: 0,
      hostAbilityRequirePrintedPsi: 0,
      forbidAmbassador: true,
      forbidHostRace: "Narn",
      hostAbility: { ability: "psi", amount: 3 },
    },
  }),
  behavior({
    id: "character.cannot-promote-tension-signed-1",
    character: {
      cannotPromote: true,
      activated: {
        rotate: true,
        target: "faction",
        signedDelta: true,
        ops: [{ op: "adjustTension", amount: 1, mutual: false }],
      },
    },
  }),
  behavior({
    id: "fleet.resist-per-enhancement-1",
    fleet: { attackDamageResistPerEnhancement: 1 },
  }),
  behavior({
    id: "character.lead-while-drazi-na-1",
    character: {
      abilityWhile: {
        ability: "leadership",
        amount: 1,
        whileLeading: true,
        leadingFleetRace: "Non-Aligned",
        leadingFleetTrait: "Drazi",
      },
    },
  }),
  behavior({
    id: "character.lead-while-warleader-fleet-1",
    character: {
      abilityWhile: {
        ability: "leadership",
        amount: 1,
        whileLeading: true,
        leadingFleetName: "Warleader's Fleet",
      },
    },
  }),
  behavior({
    id: "character.lead-while-fleet-support-mil-location-5",
    character: {
      abilityWhile: {
        ability: "leadership",
        amount: 5,
        whileLeading: true,
        leadingFleetRole: "support",
        conflictType: "military",
        targetsLocation: true,
      },
    },
  }),
  behavior({
    id: "character.optional-half-narn-fleet",
    character: { optionalHalfDamageAttackedFleetRace: "Narn" },
  }),
  behavior({
    id: "group.human-int-aura-1",
    group: {
      abilityAura: {
        ability: "intrigue",
        amount: 1,
        printedRace: "Human",
        minPrintedAbility: 2,
      },
    },
  }),
  behavior({
    id: "aftermath.united-front",
    aftermath: {
      needsWon: null,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "own-ambassador",
      remainsInPlay: true,
      hostAbilityWhile: {
        ability: "diplomacy",
        amount: 3,
        role: "support",
        whileInitiatorIsController: true,
      },
      ops: [],
    },
  }),
  behavior({
    id: "aftermath.tip-top-shape",
    aftermath: {
      needsWon: null,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "participant",
      remainsInPlay: true,
      boostAbilityUsedInConflict: 1,
      hostAttackDamageResist: 1,
      hostPromoteDiscount: 2,
      ops: [],
    },
  }),
  behavior({
    id: "fleet.warleader-ready-lock",
    fleet: {
      whileReadyBlocksOtherRacialFleets: {
        race: "Minbari",
        exceptNames: ["Warleader's Fleet", "Grey Council Fleet"],
      },
    },
  }),
  behavior({
    id: "event.universe-today-feature",
    event: {
      influenceCost: 1,
      target: "faction",
      signedDelta: true,
      pickTensionDestinationRace: true,
      ops: [{ op: "adjustTensionFromTargetRace", amount: 1 }],
    },
  }),
  behavior({
    id: "character.dip-while-media-part-2",
    character: {
      abilityWhile: {
        ability: "diplomacy",
        amount: 2,
        anyParticipationRole: true,
        conflictBoldTrait: "Media",
      },
    },
  }),
  behavior({
    id: "event.tension-mutual-plus-1",
    event: {
      influenceCost: 1,
      target: "faction",
      ops: [{ op: "adjustTension", amount: 1, mutual: true }],
    },
  }),
  behavior({
    id: "event.tension-own-signed-1",
    event: {
      influenceCost: 1,
      target: "faction",
      signedDelta: true,
      ops: [{ op: "adjustTension", amount: 1, mutual: false }],
    },
  }),
  behavior({
    id: "event.unrest-signed-1",
    event: {
      influenceCost: 5,
      target: "faction",
      signedDelta: true,
      ops: [{ op: "adjustUnrest", amount: 1 }],
    },
  }),
  behavior({
    id: "group.half-damage-chars-in-conflict",
    group: {
      activated: {
        rotate: true,
        target: "conflict",
        ops: [{ op: "grantParticipantHalfDamage" }],
      },
    },
  }),
  behavior({
    id: "group.half-damage-chars-in-int-conflict",
    group: {
      activated: {
        validateTargets: true,
        rotate: true,
        target: "conflict",
        conflictType: "intrigue",
        ops: [{ op: "grantParticipantHalfDamage" }],
      },
    },
  }),
  behavior({
    id: "group.half-damage-chars-in-dip-conflict",
    group: {
      activated: {
        rotate: true,
        target: "conflict",
        conflictType: "diplomacy",
        ops: [{ op: "grantParticipantHalfDamage" }],
      },
    },
  }),
  behavior({
    id: "enhancement.stealth-half-no-doom",
    enhancement: {
      attachTo: "fleet",
      hostHalfDamageWhenAttacked: true,
      hostHalfDamageRequiresNoFactionDoom: true,
    },
  }),
  behavior({
    id: "event.temp-lead-2-per-destiny",
    event: {
      influenceCost: 0,
      target: "character",
      ops: [
        {
          op: "continuousAbility",
          ability: "leadership",
          amount: 2,
          until: "endOfTurn",
          perMark: "destiny",
          perMarkAmount: 1,
        },
      ],
    },
  }),
  behavior({
    id: "event.temp-psi-2-per-conspiracy",
    event: { psiSpecificModifier:true,
      influenceCost: 0,
      target: "character",
      ops: [
        {
          op: "continuousAbility",
          ability: "psi",
          amount: 2,
          until: "endOfTurn",
          createsPsi: true,
          perMark: "conspiracy",
          perMarkAmount: 1,
        },
      ],
    },
  }),
  behavior({
    id: "event.temp-dip-2-per-destiny",
    event: {
      influenceCost: 0,
      target: "character",
      ops: [
        {
          op: "continuousAbility",
          ability: "diplomacy",
          amount: 2,
          until: "endOfTurn",
          perMark: "destiny",
          perMarkAmount: 1,
        },
      ],
    },
  }),
  behavior({
    id: "event.temp-int-2-per-doom",
    event: {
      influenceCost: 0,
      target: "character",
      ops: [
        {
          op: "continuousAbility",
          ability: "intrigue",
          amount: 2,
          until: "endOfTurn",
          perMark: "doom",
          perMarkAmount: 1,
        },
      ],
    },
  }),
  behavior({
    id: "conflict.leaving-the-past",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [{ op: "emptyAllDiscardsToRemoved" }],
    },
  }),
  behavior({
    id: "group.isn-reverse-tension",
    group: {
      activated: {
        rotate: true,
        target: "none",
        ops: [{ op: "reverseLastTensionChange" }],
      },
    },
  }),
  behavior({
    id: "character.nightwatch-reverse-human-unrest",
    character: {
      activated: {
        rotate: true,
        discardSelf: true,
        target: "none",
        ops: [{ op: "reverseLastUnrestChange", race: "Human" }],
      },
    },
  }),
  behavior({
    id: "aftermath.war-hero",
    aftermath: {
      needsWon: null,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "own-ambassador",
      requireLocationCapturedThisConflict: true,
      ops: [
        { op: "printedAbility", ability: "diplomacy", amount: 2 },
        { op: "printedAbility", ability: "leadership", amount: 2 },
      ],
    },
  }),
  behavior({
    id: "enhancement.protecting-your-race",
    enhancement: {
      locationCaptureUnrest: { onLoseControl: 1, onRegainControl: -1 },
    },
  }),
  behavior({
    id: "character.bruder",
    character: { removeNeutralizedNeutralTeepFromGame: true },
  }),
  behavior({
    id: "agenda.imperialism",
    agenda: {
      hidden: false,
      major: false,
      blocksStandardVictory: false,
      ambassadorAbilityBonus: { ability: "leadership", amount: 2 },
      onCaptureGainInfluence: 2,
      onLoseCaptureLoseInfluence: 2,
      treatCapturedLocationsAsOwn: true,
    },
  }),
  behavior({
    id: "group.moles",
    group: {
      activated: {
        rotate: true,
        influenceCost: 5,
        target: "group",
        requireOtherControllerRaceRestrictedGroup: true,
        ops: [{ op: "takeControl", until: "endOfTurn" }],
      },
    },
  }),
  behavior({
    id: "event.great-maker",
    event: {
      influenceCost: 5,
      target: "outside",
      oncePerPlayerPerGame: true,
      ops: [{ op: "takeOutsideIntoHand" }],
    },
  }),
  behavior({
    id: "aftermath.wrong-place-and-time",
    aftermath: {
      needsWon: null,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "character",
      requireLocationCapturedOrNeutralizedThisConflict: true,
      requireTargetInLocationVictimFaction: true,
      ops: [
        { op: "neutralizeTarget" },
        { op: "dealSevereDamage", amount: 5 },
      ],
    },
  }),
  behavior({
    id: "location.pakmara-spacelanes",
    location: {
      discardIfCaptured: true,
      controllerInfluenceWhileFreeTrade: 1,
    },
  }),
  behavior({
    id: "character.genius-loci",
    character: {
      damagePeersOnParticipate: 1,
      removeFromGameWhenLeavingPlay: true,
    },
  }),
  behavior({
    id: "aftermath.stolen-spoils",
    aftermath: {
      needsWon: null,
      needsParticipant: true,
      needsSupported: true,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "none",
      requireFactionMarks: { mark: "shadow", amount: 2 },
      requireMoreSupportThanInitiator: true,
      ops: [{ op: "stealInitiatorConflictInfluenceGains" }],
    },
  }),
  behavior({
    id: "conflict.mutiny",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetFleet: {
        ownRaceOtherController: true,
        requireControllerUnrest: [4, 5],
      },
      onWin: [{ op: "captureTargetFleetIfMarginExceedsMilitary" }],
    },
  }),
  behavior({
    id: "event.who-do-you-serve",
    event: {
      influenceCost: 10,
      target: "none",
      requireInfluenceAboveShadowVorlon: true,
      irrevocable: true,
      ops: [
        { op: "discardTopOfDeck", amount: "shadowPlusVorlon" },
        {
          op: "endShadowWar",
          purgeMarksExceptDrakh: true,
          chaosOnDrakh: 1,
          includeNamed: ["Kosh Naranek", "Ambassador Kosh"],
        },
      ],
    },
  }),
  behavior({
    id: "conflict.shadow-assault",
    conflict: { unrestrictedParticipation: true,
      conflictType: "military",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      automaticOppositionFrom: "shadowInfluence",
      requireFactionMarks: { mark: "shadow", amount: 3 },
      targetLocation: { otherController: true, otherRace: true },
      onWin: [{ op: "shadowAssaultWinChoice" }],
    },
  }),
  behavior({
    id: "conflict.death-of-a-planet",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      requireControlledTrait: "Techno-mage",
      onInitiateAmbassadorMarks: { mark: "doom", amount: 1 },
      targetLocation: { otherController: true },
      addTargetPrintedMilitaryToOpposition: true,
      damageParticipantsWithoutTrait: { trait: "Techno-mage", amount: 3 },
      onWin: [{ op: "powerBonus", amount: 1 }, { op: "removeConflictTargetFromGame" }],
    },
  }),
  behavior({
    id: "fleet.ipsha-battleglobe",
    fleet: {
      sponsorAnyFaction: true,
      openControlBid: { cost: 2 },
      gainInfluenceWhenRotated: 2,
    },
  }),
  behavior({
    id: "contingency.lost-opportunities",
    contingency: {
      trigger: "discardRetrieve",
      requiresConflictCard: false,
      attachTo: "character",
      requireHostAmbassador: true,
      requireRetrieverHasDoomMark: true,
      ops: [{ op: "removeRetrievingCardFromGame" }],
    },
  }),
  behavior({
    id: "conflict.we-say-its-over",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      requireIsaInfluenceTwiceShadowVorlon: true,
      allowAlternateParticipation: ["military"],
      uniqueIfWon: true,
      onWin: [
        {
          op: "endShadowWar",
          includeNamed: ["Kosh Naranek", "Ambassador Kosh", "Vorlon Space", "Z'ha'dum Awakened"],
          excludeNamed: ["Lyta Empowered"],
          purgeMarksExceptDrakh: false,
        },
      ],
    },
  }),
  behavior({
    id: "conflict.beyond-the-rim",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      automaticOppositionFrom: "maxShadowVorlon",
      requireNamedCardInPlay: "Lorien",
      requireFactionMarks: { mark: "destiny", amount: 3 },
      onWin: [
        {
          op: "endShadowWar",
          includeNamed: ["Lorien"],
          includeNameIncludes: ["kosh"],
          removeShadowVorlonCharacters: false,
          removeShadowVorlonLocations: true,
          fleetDestination: "removed",
          banRemovedFromReentry: true,
          purgeMarksExceptDrakh: false,
        },
        { op: "gainInfluence", amount: 3 },
        { op: "offerDiscardCardsRequiringShadowVorlonMarks" },
      ],
    },
  }),
  behavior({
    id: "character.dureena-nafeel",
    character: {
      cannotBeBlanked: true,
      openControlBid: {
        influenceCost: 10,
        discardCopyFromHand: true,
        until: "endOfTurn",
      },
      activated: {
        rotate: true,
        target: "faction",
        requireTargetDiscardNamed: ["Hidden Treasury", "Short Term Goals", "Trade Windfall"],
        ops: [
          {
            op: "removeNamedFromTargetDiscard",
            names: ["Hidden Treasury", "Short Term Goals", "Trade Windfall"],
            loseInfluence: 3,
          },
        ],
      },
    },
  }),
  behavior({
    id: "character.doctor-sheridan",
    character: {
      replaceableByNames: ["Anna Sheridan"],
      activatedChoices: [
        {
          choiceId: "sponsor-discard-location",
          label: "Sponsor a location from another discard",
          rotate: true,
          target: "discard-location-other",
          payTargetPrintedCost: true,
          ops: [{ op: "sponsorTargetFromDiscardToSupport" }],
        },
        {
          choiceId: "use-captured-location",
          label: "Use a captured location's effect text",
          rotate: true,
          target: "captured-non-homeworld-location",
          ops: [{ op: "clearSuppressionUntilEot" }],
        },
      ],
    },
  }),
  behavior({
    id: "conflict.shadow-symbiont",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetCharacter: { supporting: true, requireNoMark: "vorlon" },
      automaticOppositionFromTargetFactionMarks: { mark: "vorlon", multiplier: 4 },
      onWin: [{ op: "attachSelfAsEnhancementOnConflictTarget" }],
    },
    enhancement: {
      attachTo: "character",
      openControlByPurgeMark: { mark: "shadow", amount: 1, until: "endOfTurn" },
    },
  }),
  behavior({
    id: "character.ulkesh-kosh",
    character: {
      sponsorAnyFaction: true,
      sponsorIntoFactionWithMarks: { mark: "vorlon" },
      blockPurgeMarksWhileInPlay: ["vorlon"],
      cannotDiscardWhileNeutralized: true,
      onSponsored: [
        { op: "removeNamedFromPlay", names: ["Kosh Naranek", "Ambassador Kosh"], banFromReentry: true },
        { op: "gainBabylonInfluence", amount: -4 },
      ],
    },
  }),
  behavior({
    id: "enhancement.seat-of-power",
    enhancement: {
      attachTo: "character",
      forbidAmbassador: true,
      requireLinkedLocation: true,
      hostCannotLeadFleets: true,
      opposeConflictTargetingHostWithLinkedMilitary: true,
      discardHostWhenLinkedLocationLeaves: true,
    },
  }),
  behavior({
    id: "conflict.honored-position",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      forbidNameIncludesInPlay: ["Sinclair"],
      forbidEverEnteredNames: ["Entil'zha"],
      onWin: [
        {
          op: "takeNamedOutsideIntoSupport",
          name: "Jeffrey Sinclair",
          grantFreeReplaceWith: "Entil'zha",
        },
        { op: "adjustMutualTensionWithRace", race: "Human", amount: -1 },
      ],
    },
  }),
  behavior({
    id: "character.lyta-empowered",
    character: {
      sponsorMarksRequired: { mark: "vorlon", amount: 3 },
      canReplaceNamed: ["Lyta Alexander"],
      onReplaceBanTarget: true,
      openPsiInfluenceBid: { evenOnly: true },
    },
  }),
  behavior({
    id: "event.secrets-of-success",
    event: {
      influenceCost: 0,
      irrevocable: true,
      target: "outside",
      ops: [{ op: "playerVoteTakeOutsideIntoHand" }],
    },
  }),
  behavior({
    id: "event.psi-world",
    event: {
      influenceCost: 12,
      irrevocable: true,
      marksRequired: 1,
      requireFactionMarks: { mark: "conspiracy", amount: 1 },
      forbidPsiCorpsFaction: true,
      target: "none",
      ops: [{ op: "becomePsiCorps" }],
    },
  }),
  behavior({
    id: "conflict.densha",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      requireBoldTraitInPlay: "Ranger One",
      requireRevealHandBoldTrait: "Ranger One",
      participationRequireBoldTrait: "Ranger",
      onWin: [{ op: "denshaWin" }],
      onLose: [{ op: "denshaLose" }],
    },
  }),
  behavior({
    id: "conflict.babylon-4",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [{ op: "babylon4RebuildOffers" }],
    },
  }),
  behavior({
    id: "conflict.divert-blame",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetFaction: { otherFaction: true, sameRace: true },
      onWin: [
        { op: "adjustUnrest", amount: -1, who: "actor" },
        { op: "adjustUnrest", amount: 1, who: "target" },
      ],
    },
  }),
  behavior({
    id: "aftermath.refugees",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      requireWar: true,
      target: "other-faction",
      ops: [
        { op: "loseInfluence", amount: 1 },
        { op: "gainBabylonInfluence", amount: 1 },
      ],
    },
  }),
  behavior({
    id: "aftermath.the-long-night",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "own-supporting-with-mark",
      requireTargetMark: "shadow",
      ops: [
        { op: "gainShadowInfluence", amount: 1 },
        { op: "addMark", mark: "shadow", amount: 1 },
      ],
    },
  }),
  behavior({
    id: "aftermath.vorlons-ascendent",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "own-supporting-with-mark",
      requireTargetMark: "vorlon",
      ops: [
        { op: "gainVorlonInfluence", amount: 1 },
        { op: "addMark", mark: "vorlon", amount: 1 },
      ],
    },
  }),
  behavior({
    id: "aftermath.shadow-retribution",
    aftermath: {
      needsWon: null,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      requireFactionMarks: { mark: "shadow", amount: 1 },
      requireConflictParticipantHasMark: "vorlon",
      target: "none",
      ops: [{ op: "loseVorlonInfluence", amount: 2 }],
    },
  }),
  behavior({
    id: "aftermath.the-vorlons-respond",
    aftermath: {
      needsWon: null,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      requireFactionMarks: { mark: "vorlon", amount: 1 },
      requireConflictParticipantHasMark: "shadow",
      target: "none",
      ops: [{ op: "loseShadowInfluence", amount: 2 }],
    },
  }),
  behavior({
    id: "aftermath.loss-of-face",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "none",
      ops: [{ op: "initiatorLoseInfluenceIfSupportZero", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.what-were-you-thinking",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      requireNonInitiatorGainedInfluenceFromConflict: true,
      target: "none",
      ops: [{ op: "initiatorLoseInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.twisting-the-knife",
    aftermath: {
      needsWon: true,
      needsParticipant: true,
      needsSupported: true,
      conflictTypes: ["intrigue"],
      immediate: false,
      useSelectedFilter: false,
      requireConflictTargetLostInfluence: true,
      target: "none",
      ops: [{ op: "gainInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.freedom-of-choice",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      requireInitiatorPlayedSvMarkCardThisTurn: true,
      target: "none",
      ops: [{ op: "gainBabylonInfluence", amount: 2 }],
    },
  }),
  behavior({
    id: "aftermath.feast-of-lights",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "none",
      ops: [
        { op: "adjustUnrest", amount: -1, who: "actor" },
        { op: "drawPerOwnSupportingCharacters", divisor: 2, onlyIfNoParticipationRestrictions: true },
      ],
    },
  }),
  behavior({
    id: "aftermath.secondary-experience",
    aftermath: {
      needsWon: true,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "participant",
      requireAbilityUsedNotHighest: true,
      boostAbilityUsedInConflict: 2,
      ops: [],
    },
  }),
  behavior({
    id: "conflict.crusade",
    conflict: { unrestrictedParticipation: true,
      conflictType: "military",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [
        { op: "gainBabylonInfluence", amount: 1 },
        { op: "returnConflictToHand" },
      ],
    },
  }),
  behavior({
    id: "conflict.undermine-trust",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [
        { op: "gainBabylonInfluence", amount: -1 },
        { op: "returnConflictToHand" },
      ],
    },
  }),
  behavior({
    id: "aftermath.personal-involvement",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireTargetNeutralized: true,
      requireTargetInnerCircle: true,
      requireNotAmbassador: true,
      ops: [{ op: "discardTarget" }],
    },
  }),
  behavior({
    id: "aftermath.wounded",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: ["intrigue", "military"],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      ops: [{ op: "neutralizeTarget" }, { op: "dealSevereDamagePerTargetDoomMarks" }],
    },
  }),
  behavior({
    id: "aftermath.backlash",
    aftermath: {
      needsWon: null,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "none",
      ops: [{ op: "damageParticipantCharactersPerDoomMarks" }],
    },
  }),
  behavior({
    id: "aftermath.jasons-gift",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: ["psi"],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireTargetPrintedPsi: true,
      requireAbilityUsed: "psi",
      requireActorFactionMarks: { mark: "destiny", amount: 1 },
      remainsInPlay: true,
      ops: [
        { op: "purgeFactionMark", mark: "destiny", amount: 1, who: "actor" },
        { op: "continuousAbility", ability: "psi", amount: 3, until: "whileSourceInPlay", createsPsi: true },
      ],
    },
  }),
  behavior({
    id: "aftermath.it-will-be-his-undoing",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-faction",
      ops: [
        { op: "loseInfluencePerFactionDoomMarks", who: "target" },
        { op: "purgeAllFactionMarks", mark: "doom", who: "target" },
      ],
    },
  }),
  behavior({
    id: "aftermath.retribution",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      ops: [{ op: "dealDamagePerOwnNonNeutralizedInnerCircle" }],
    },
  }),
  behavior({
    id: "aftermath.casualties",
    aftermath: {
      needsWon: false,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireTargetSupporting: true,
      ops: [{ op: "dealDamagePerTargetFactionDoomMarks" }],
    },
  }),
  behavior({
    id: "aftermath.rapid-aging",
    aftermath: {
      needsWon: null,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireConflictIsBabylon4: true,
      requireTargetNeutralized: true,
      requireNotAmbassador: true,
      ops: [{ op: "discardTarget" }],
    },
  }),
  behavior({
    id: "aftermath.debt-of-gratitude",
    aftermath: {
      needsWon: true,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireTargetOwnController: true,
      requireTargetSupportingRow: true,
      allowParticipantLeaders: true,
      validateTargetEntries: true,
      uniquePerHost: true,
      remainsInPlay: true,
      hostPromoteDiscount: 4,
      ops: [],
    },
  }),
  behavior({
    id: "aftermath.journalistic-integrity",
    aftermath: {
      needsWon: true,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireBoldTrait: "Media",
      remainsInPlay: true,
      hostCannotAttack: true,
      ops: [{ op: "continuousAbility", ability: "diplomacy", amount: 2, until: "whileSourceInPlay" }],
    },
  }),
  behavior({
    id: "aftermath.lack-of-direction",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireTargetSupporting: true,
      requireTargetDamaged: true,
      remainsInPlay: true,
      hostCannotPromote: true,
      ops: [],
    },
  }),
  behavior({
    id: "conflict.suppress-the-media",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [{ op: "discardOtherPlayersCardsWithTrait", trait: "Media" }],
    },
  }),
  behavior({
    id: "aftermath.permanent-losses",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireTargetOtherController: true,
      ops: [{ op: "purgeChosenMarkFromTarget" }],
    },
  }),
  behavior({
    id: "conflict.informant",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetFaction: { otherFaction: true },
      onWin: [{ op: "loseInfluencePerFactionMarks", marks: ["conspiracy", "doom"], divisor: 2, who: "target" }],
    },
  }),
  behavior({
    id: "aftermath.stim-addiction",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      remainsInPlay: true,
      hostDamageWhenRotated: 1,
      ops: [],
    },
  }),
  behavior({
    id: "aftermath.pariah",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireNotAmbassador: true,
      remainsInPlay: true,
      hostCannotParticipateInControllerInitiated: true,
      ops: [],
    },
  }),
  behavior({
    id: "aftermath.under-pressure",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: ["intrigue"],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      remainsInPlay: true,
      discardWhenHostFactionWinsConflictType: "intrigue",
      ops: [{ op: "printedAbility", ability: "intrigue", amount: -3, floor: 1 }],
    },
  }),
  behavior({
    id: "aftermath.approval-of-the-grey",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "character",
      targetAllControlledCharacters: true,
      requireActorRace: "Minbari",
      remainsInPlay: true,
      uniquePerHost: true,
      ongoingPromotion: true,
      validateTargetEntries: true,
      requireTargetOwnController: true,
      requireTargetSupportingRow: true,
      requireBoldTrait: "Grey Council",
      ops: [{ op: "promoteTargetToInnerCircle" }],
    },
  }),
  behavior({
    id: "conflict.ill-fated-reverses",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetFaction: { otherFaction: true },
      automaticSupportFromTargetFactionMarks: { mark: "doom", multiplier: 1 },
      onWin: [{ op: "loseInfluence", amount: 2 }],
    },
  }),
  behavior({
    id: "conflict.sowing-unrest",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetFaction: { otherFaction: true },
      onWin: [
        { op: "adjustUnrest", amount: 1, who: "target" },
        {
          op: "adjustUnrestPerFactionMarks",
          mark: "shadow",
          divisor: 4,
          marksWho: "actor",
          who: "target",
        },
      ],
    },
  }),
  behavior({
    id: "aftermath.skeletons-in-the-closet",
    aftermath: {
      needsWon: null,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      ops: [
        { op: "printedAllAbilitiesPerTargetMarks", mark: "doom", amountPer: 1, floor: 1 },
        { op: "purgeAllMarksFromTarget", mark: "doom" },
      ],
    },
  }),
  behavior({
    id: "aftermath.acclaim",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: ["diplomacy"],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      remainsInPlay: true,
      hostAutomaticOppositionWhenTargeted: 5,
      ops: [],
    },
  }),
  behavior({
    id: "aftermath.repairing-the-past",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "aftermath-on-controlled",
      ops: [{ op: "discardTarget" }],
    },
  }),
  behavior({
    id: "aftermath.personal-enemies",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-ambassador",
      remainsInPlay: true,
      hostRotateInfluenceCost: 1,
      ops: [],
    },
  }),
  behavior({
    id: "aftermath.nowhere-but-down",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      remainsInPlay: true,
      hostCannotIncreaseAbilitiesExceptHealing: true,
      ops: [],
    },
  }),
  behavior({
    id: "aftermath.slow-recovery",
    aftermath: {
      needsWon: null,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireTargetDamaged: true,
      remainsInPlay: true,
      hostCannotHealNextTurn: true,
      ops: [],
    },
  }),
  behavior({
    id: "conflict.strange-bedfellows",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetFaction: { otherFaction: true },
      onWin: [{ op: "halveMutualTensionWithTarget" }],
    },
  }),
  behavior({
    id: "conflict.purge-the-disloyal",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [
        { op: "adjustUnrest", amount: -1, who: "actor" },
        { op: "discardOtherSupportingCharacterOfActorRace" },
      ],
    },
  }),
  behavior({
    id: "conflict.collaboration",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetFaction: { otherFaction: true },
      onWin: [
        { op: "powerBonus", amount: 1, who: "target" },
        { op: "gainInfluence", amount: 1 },
        { op: "powerBonusExceptActorAndTarget", amount: -1 },
      ],
    },
  }),
  behavior({
    id: "conflict.loss-of-support",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetFaction: { otherFaction: true, minUnrest: 3 },
      onWin: [{ op: "discardTargetControlledGroup" }],
    },
  }),
  behavior({
    id: "conflict.wargames",
    conflict: {
      conflictType: "leadership",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: true,
      war: false,
      automaticOpposition: 0,
      rewardUniqueLeadingSideInfluence: 1,
    },
  }),
  behavior({
    id: "aftermath.lamentations",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-ambassador",
      remainsInPlay: true,
      hostCannotParticipate: true,
      discardAtStartOfNextAftermathRound: true,
      ops: [],
    },
  }),
  behavior({
    id: "aftermath.reverse-advances",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "aftermath-on-other",
      ops: [{ op: "discardTarget" }],
    },
  }),
  behavior({
    id: "aftermath.paying-for-sins",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: ["intrigue"],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireTargetInnerCircle: true,
      requireNotAmbassador: true,
      requireTargetMark: "doom",
      ops: [{ op: "discardTarget" }],
    },
  }),
  behavior({
    id: "aftermath.focus-your-efforts",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireTargetOwnController: true,
      ops: [{ op: "swapAbilitiesFocusEfforts" }],
    },
  }),
  behavior({
    id: "aftermath.guilt",
    aftermath: {
      needsWon: true,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: ["military"],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireTargetLedAttackingFleet: true,
      remainsInPlay: true,
      hostLedFleetsCannotAttack: true,
      ops: [],
    },
  }),
  behavior({
    id: "aftermath.hunted",
    aftermath: {
      needsWon: null,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: ["intrigue"],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      remainsInPlay: true,
      hostReadyInfluenceCost: 2,
      ops: [],
    },
  }),
  behavior({
    id: "conflict.impasse",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: 5,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      skipActionRoundIfWon: true,
      onWin: [{ op: "gainInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "conflict.disruption",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: true,
      rewardMargin: 5,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      forbidSustainIfWon: true,
      onWin: [{ op: "gainInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.head-on-a-pike",
    aftermath: {
      needsWon: null,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireTargetNeutralized: true,
      requireNotAmbassador: true,
      requireTargetMarksAmong: { marks: ["shadow", "vorlon", "doom"], amount: 3 },
      ops: [{ op: "discardTarget" }],
    },
  }),
  behavior({
    id: "aftermath.what-are-you",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-inner-circle",
      requireTargetOtherRaceThanFaction: true,
      ops: [{ op: "demoteTargetToSupport" }],
    },
  }),
  behavior({
    id: "aftermath.disgrace",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: ["military"],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireTargetSupporting: true,
      remainsInPlay: true,
      hostLedFleetsBlockedInControllerInitiated: true,
      ops: [],
    },
  }),
  behavior({
    id: "aftermath.theyre-just-mundanes",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-participant",
      requireActorPsiCorps: true,
      requireTargetOwnController: true,
      requireTargetInnerCircle: true,
      requireTargetPrintedRace: "Human",
      requireTargetMundane: true,
      ops: [{ op: "discardTarget" }, { op: "gainInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.rescue",
    aftermath: {
      needsWon: null,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: ["military"],
      immediate: false,
      useSelectedFilter: false,
      target: "participant-fleet",
      requireTargetNeutralized: true,
      ops: [{ op: "rescueNeutralizedFleetLeader" }],
    },
  }),
  behavior({
    id: "aftermath.no-escape",
    aftermath: {
      needsWon: null,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: ["military"],
      immediate: false,
      useSelectedFilter: false,
      target: "participant-fleet",
      requireTargetDamageAtLeastHalfMilitary: true,
      ops: [{ op: "discardTarget" }],
    },
  }),
  behavior({
    id: "aftermath.catastrophic-damage",
    aftermath: {
      needsWon: null,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "damaged-fleet",
      remainsInPlay: true,
      hostRepairMaxPerTurn: 1,
      discardWhenHostFullyRepaired: true,
      ops: [],
    },
  }),
  behavior({
    id: "conflict.removed-from-power",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: true,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetFaction: { otherFaction: true, minUnrest: 3 },
      onWin: [
        { op: "shuffleHandIntoDeck", who: "target" },
        { op: "drawCards", amount: 4, who: "target" },
      ],
    },
  }),
  behavior({
    id: "conflict.seeds-of-anarchy",
    conflict: {
      chooseSupportedSide:true,
      conflictType: "intrigue",
      resolveFirst: true,
      rewardMargin: null,
      multiSide: true,
      war: false,
      automaticOpposition: 0,
      requireFactionMarks: { mark: "shadow", amount: 2 },
      rewardNonLeadingSidesLoseInfluence: 2,
    },
  }),
  behavior({
    id: "aftermath.political-firestorm",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: ["diplomacy"],
      immediate: false,
      useSelectedFilter: false,
      target: "none",
      ops: [{ op: "damageInitiatorSupportingCharactersPerFailureMargin", per: 5 }],
    },
  }),
  behavior({
    id: "aftermath.protests",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-ambassador",
      requireTargetFactionUnrest: { min: 4, max: 5 },
      remainsInPlay: true,
      hostZeroHighestAbility: true,
      discardWhenHostFactionUnrestBelow: 4,
      ops: [],
    },
  }),
  behavior({
    id: "aftermath.bread-and-circuses",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-ambassador",
      requireTargetHomeFactionAmbassador: true,
      remainsInPlay: true,
      hostExtraApplyPerLoyalLocation: 1,
      ops: [],
    },
  }),
  behavior({
    id: "conflict.mind-games",
    conflict: {
      conflictType: "psi",
      resolveFirst: false,
      rewardMargin: 30,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      allowAlternateOpposition: ["intrigue"],
      offerReturnConflictToHandIfMargin: 60,
      onWin: [{ op: "gainInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "conflict.maintain-control",
    conflict: {
      conflictType: "psi",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      forbidEventsIfWonBy: 5,
      forbidCharacterSponsorIfWonBy: 10,
    },
  }),
  behavior({
    id: "conflict.parliament-of-dreams",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      cannotAttackTurnsPerMargin: 10,
      onWin: [{ op: "gainBabylonInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "conflict.shine-in-the-night",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetFaction: { otherFaction: true },
      forbidOthersInitiateIfWon: true,
      bonusGainInfluenceIfWonBy: 10,
      onWin: [{ op: "loseInfluence", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.casualty-reports",
    aftermath: {
      needsWon: null,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: ["military"],
      immediate: false,
      useSelectedFilter: false,
      target: "none",
      ops: [{ op: "discardSupportingFleetLeadersOnePerSeat" }],
    },
  }),
  behavior({
    id: "aftermath.at-a-standstill",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "any-ambassador",
      remainsInPlay: true,
      hostFactionMustRotateIcToInitiate: true,
      ops: [],
    },
  }),
  behavior({
    id: "aftermath.well-publicized",
    aftermath: {
      needsWon: true,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "none",
      requireInitiatorGainedInfluenceFromConflict: true,
      ops: [{ op: "initiatorPowerBonusRotatingMedia", amount: 1 }],
    },
  }),
  behavior({
    id: "conflict.attack-the-underlings",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      forbidOwnFactionMarks: { mark: "shadow" },
      targetFaction: {
        otherFaction: true,
        requireFactionMarks: { mark: "shadow", amount: 1 },
      },
      onWin: [
        { op: "transferInfluenceFromTarget", amount: 1 },
        { op: "purgeFactionMark", mark: "shadow", amount: 1, who: "target" },
      ],
    },
  }),
  behavior({
    id: "conflict.resist-control",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      forbidOwnFactionMarks: { mark: "vorlon" },
      targetFaction: {
        otherFaction: true,
        requireFactionMarks: { mark: "vorlon", amount: 1 },
      },
      onWin: [
        { op: "transferInfluenceFromTarget", amount: 1 },
        { op: "purgeFactionMark",
          upTo: true, mark: "vorlon", amount: 1, who: "target" },
      ],
    },
  }),
  behavior({
    id: "conflict.kidnapping",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetCharacter: { supporting: false },
      onWin: [{ op: "dealDamageEqualToWinMargin", attack: false }],
      onLose: [{ op: "addMark", mark: "doom", amount: 1, toActorAmbassador: true }],
    },
  }),
  behavior({
    id: "aftermath.failed-goals",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "other-faction",
      requireTargetFactionUnrest: { min: 4, max: 5 },
      requireTargetNonMajorAgenda: true,
      ops: [
        { op: "discardTargetAgenda", requireNonMajor: true },
        { op: "adjustUnrest", amount: -1, who: "target" },
      ],
    },
  }),
  behavior({
    id: "conflict.attacking-pawns",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onInitiateAmbassadorMarks: { mark: "doom", amount: 1 },
      targetCharacter: { supporting: true, otherController: true },
      discardConflictTargetIfWonBy: 5,
      bonusGainInfluenceIfWonBy: 10,
    },
  }),
  behavior({
    id: "conflict.establish-base",
    conflict: {
      conflictType: "military",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetlessMilitary: true,
      babylonLossIfFleetAttack: 2,
      onWin: [{ op: "convertConflict", cardType: "enhancement", target: "faction", subtypes: ["Faction"] }],
    },
    enhancement: { factionMilitaryAura: { recipients: "fleet", amount: 1, extraWhileMilitaryTarget: 1 } },
  }),
  behavior({
    id: "conflict.vorlon-protection",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      requireFactionMarks: { mark: "vorlon", amount: 5 },
      onWin: [{ op: "convertConflict", cardType: "enhancement", target: "faction", subtypes: ["Faction"] }],
    },
    enhancement: { factionMilitaryAura: { recipients: "location", halfVorlonInfluence: true } },
  }),
  behavior({
    id: "conflict.technological-espionage",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetAnyRace: true,
      onePerDesignatedRace: true,
      bonusGainInfluenceIfWonBy: 10,
      onWin: [{ op: "convertConflict", cardType: "enhancement", target: "faction", subtypes: ["Faction"] }],
    },
    enhancement: { raceFleetDamage: 1 },
  }),
  behavior({
    id: "conflict.black-market",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onInitiateAmbassadorMarks: { mark: "doom", amount: 1 },
      onWin: [{ op: "convertConflict", cardType: "enhancement", target: "faction", subtypes: ["Faction"] }],
    },
    enhancement: { sponsorshipDiscount: { perRotatedInnerCircle: 1 } },
  }),
  behavior({
    id: "conflict.court-the-rebellious",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [{ op: "convertConflict", cardType: "enhancement", target: "faction", subtypes: ["Faction"], minimumMargin: 5 }],
    },
    enhancement: { sponsorshipDiscount: { otherRaceUnrest: true } },
  }),
  behavior({
    id: "conflict.information-control",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      requireFactionMarks: { mark: "conspiracy", amount: 2 },
      onWin: [{ op: "convertConflict", cardType: "enhancement", target: "faction", subtypes: ["Faction"] }],
    },
    enhancement: { sponsorshipDiscount: { mediaTraitAmount: 2, mediaParticipationPermission: true } },
  }),
  behavior({
    id: "conflict.vorlon-dreams",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      requireFactionMarks: { mark: "vorlon", amount: 4 },
      onWin: [{ op: "convertConflict", cardType: "enhancement", target: "faction", subtypes: ["Faction"] }],
    },
    enhancement: { sponsorshipDiscount: { vorlonMarkPurge: true } },
  }),
  behavior({
    id: "conflict.hate-crime",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetCharacter: { supporting: true, otherController: true },
      loseBabylonInfluencePerWinMargin: 5,
      discardConflictTargetIfWonBy: 10,
    },
  }),
  behavior({
    id: "conflict.on-all-fronts",
    conflict: { unrestrictedParticipation: true,
      conflictType: "military",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      requireFactionMarks: { mark: "shadow", amount: 3 },
      gainShadowInfluencePerWinMargin: 10,
      onWin: [
        { op: "gainInfluence", amount: 1 },
        { op: "loseInfluenceExceptActor", amount: 1 },
      ],
    },
  }),
  behavior({
    id: "conflict.doomed-conspiracy",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetFaction: {
        otherFaction: true,
        requireFactionMarks: { mark: "conspiracy", amount: 1 },
      },
      onWin: [{ op: "grantDoomEqualToConspiracyOnTargetFactionCharacters" }],
    },
  }),
  behavior({
    id: "conflict.terrorist-strike",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocation: {
        otherController: true,
        printedRaceMatchActor: true,
        sameRaceController: true,
      },
      onWin: [{ op: "dealDamageEqualToWinMargin", attack: false }],
    },
  }),
  behavior({
    id: "conflict.with-an-iron-fist",
    conflict: {
      conflictType: "military",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      participationRequireActorRaceFleets: true,
      onInitiateSetUnrest: 5,
      reduceUnrestPerWinMargin: 20,
    },
  }),
  behavior({
    id: "conflict.forget-something",
    conflict: {
      conflictType: "psi",
      resolveFirst: false,
      rewardMargin: 5,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetAgenda: { otherController: true, requireNonMajor: true },
      onWin: [{ op: "returnConflictTargetToOwnerDeck" }],
    },
  }),
  behavior({
    id: "aftermath.chain-of-command",
    aftermath: {
      needsWon: false,
      needsParticipant: false,
      needsSupported: false,
      conflictTypes: ["military"],
      immediate: false,
      useSelectedFilter: false,
      target: "any-ambassador",
      remainsInPlay: true,
      hostFactionLeadRequiresHighestReadyLeadership: true,
      ops: [],
    },
  }),
  behavior({
    id: "conflict.diplomatic-intrusion",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetAgenda: {},
      onWin: [{ op: "blankConflictTargetExtendedByMargin", perMargin: 5 }],
    },
  }),
  behavior({
    id: "conflict.psi-interrogation",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      allowAlternateParticipation: ["psi"],
      failUnlessInitiatorSupportedWithPsi: true,
      onWin: [{ op: "revealHiddenAgendasExceptActor" }],
    },
  }),
  behavior({
    id: "conflict.witness-protection",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetDiscardCharacter: { otherOwner: true },
      onWin: [{ op: "takeConflictTargetFromDiscardToSupportIfMarginGeCost" }],
    },
  }),
  behavior({
    id: "conflict.forced-impairment",
    conflict: {
      conflictType: "intrigue",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetAnyInPlay: true,
      onWin: [{ op: "attachSelfAsEnhancementOnConflictTarget" }],
    },
    enhancement: {
      blankHostWhileAttached: true,
    },
  }),
  behavior({
    id: "conflict.supplement-security",
    conflict: {
      conflictType: "diplomacy",
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      onWin: [{ op: "attachSelfAsFactionEnhancement" }],
    },
    enhancement: {
      controlledCharactersAttackDamageResist: { amount: 2, duringConflictType: "intrigue" },
    },
  }),
  behavior({
    id: "aftermath.news-of-defeat",
    aftermath: {
      needsWon: null,
      needsParticipant: true,
      needsSupported: false,
      conflictTypes: ["military"],
      immediate: false,
      useSelectedFilter: false,
      target: "other-faction",
      requireTargetLostFleetInConflict: true,
      ops: [{ op: "reduceAmbassadorPrintedAbilityChosen", amount: 1 }],
    },
  }),
  behavior({
    id: "aftermath.in-the-spotlight",
    aftermath: {
      needsWon: null,
      needsParticipant: true,
      needsSupported: true,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "none",
      requireFactionMarks: { mark: "vorlon", amount: 3 },
      requireMoreSupportThanInitiator: true,
      ops: [{ op: "spotlightReplayAftermaths" }],
    },
  }),
  behavior({
    id: "aftermath.to-the-victor",
    aftermath: {
      needsWon: null,
      needsParticipant: true,
      needsSupported: true,
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "none",
      requireFactionMarks: { mark: "shadow", amount: 3 },
      requireMoreSupportThanInitiator: true,
      ops: [{ op: "stealInitiatorNonInfluenceBenefits" }],
    },
  }),
];

const EXISTING_IDS = new Set(BASE_BEHAVIORS.map((entry) => entry.id));
const AMOUNT_BEHAVIORS: Behavior[] = [];
for (let amount = 1; amount <= 12; amount += 1) {
  const drawId = `event.draw-${amount}`;
  if (!EXISTING_IDS.has(drawId)) {
    AMOUNT_BEHAVIORS.push(
      behavior({ id: drawId, event: { influenceCost: 0, target: "none", ops: [{ op: "drawCards", amount }] } }),
    );
  }
  const gainId = `event.gain-${amount}`;
  if (!EXISTING_IDS.has(gainId) && gainId !== "event.gain-1") {
    AMOUNT_BEHAVIORS.push(
      behavior({ id: gainId, event: { influenceCost: 0, target: "none", ops: [{ op: "gainInfluence", amount }] } }),
    );
  }
  const loseId = `event.lose-${amount}`;
  if (!EXISTING_IDS.has(loseId) && loseId !== "event.lose-2") {
    AMOUNT_BEHAVIORS.push(
      behavior({ id: loseId, event: { influenceCost: 0, target: "none", ops: [{ op: "loseInfluence", amount }] } }),
    );
  }
  const transferId = `event.transfer-${amount}`;
  if (!EXISTING_IDS.has(transferId) && transferId !== "event.transfer-1") {
    AMOUNT_BEHAVIORS.push(
      behavior({ id: transferId, event: { influenceCost: 0, target: "faction", ops: [{ op: "transferInfluence", amount }] } }),
    );
  }
}

const SIMPLE_AMBASSADOR_AFTERMATHS=new Set(["aftermath.amb-lose-dip-2", "aftermath.a-show-of-guile", "aftermath.amb-dip-1", "aftermath.amb-dip-2", "aftermath.amb-int-1", "aftermath.amb-int-2", "aftermath.amb-lead-1", "aftermath.amb-lead-2", "aftermath.amb-destiny", "aftermath.amb-int-dip-1", "aftermath.united-front", "aftermath.war-hero", "aftermath.personal-enemies", "aftermath.lamentations", "aftermath.at-a-standstill", "aftermath.chain-of-command"]);
export const BEHAVIORS: readonly Behavior[] = [...BASE_BEHAVIORS, ...AMOUNT_BEHAVIORS].map(b=>SIMPLE_AMBASSADOR_AFTERMATHS.has(b.id)&&b.aftermath?{...b,aftermath:{...b.aftermath,simpleAmbassadorTarget:true}}:b);

const byId = new Map(BEHAVIORS.map((entry) => [entry.id, entry]));
byId.set("event.gain-1", byId.get("event.gain-one")!);
byId.set("event.lose-2", byId.get("event.lose-two")!);
byId.set("event.transfer-1", byId.get("event.transfer-one")!);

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
