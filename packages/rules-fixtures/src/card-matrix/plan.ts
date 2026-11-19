import { getBehavior, type Behavior, type EffectOp } from "@b5/card-behaviors";
import type { CardDefinition, CardType } from "@b5/rules-api";
import { CARD_TEST_LAYERS, type CardTestLayer } from "./layers";

const RULESET = "published-original-v1";

/** Target-ish strings from event / aftermath / activated behaviors. */
type BehaviorTarget =
  | NonNullable<Behavior["event"]>["target"]
  | NonNullable<Behavior["aftermath"]>["target"]
  | "state"
  | "initiator-agenda"
  | "initiator-faction"
  | "none"
  | "enhancement"
  | "character"
  | "controlled-character"
  | "character-or-fleet"
  | "fleet"
  | "faction"
  | "conflict"
  | "location"
  | "group"
  | "discard-location-other"
  | "captured-non-homeworld-location"
  | "any-in-play"
  | "discard-character"
  | "discard-event"
  | "discard-fleet"
  | "fleet-or-location"
  | "reversible-event"
  | "own-ambassador"
  | "participant"
  | "damaged-fleet"
  | "all-participant-fleets"
  | "participant-fleet"
  | "supporting-character"
  | "aftermath-on-controlled"
  | "aftermath-on-other"
  | "any-ambassador"
  | "any-participant"
  | "any-faction"
  | "other-faction"
  | "own-supporting-with-mark";

export interface CardTestPlan {
  card: CardDefinition;
  behaviorId: string | null;
  behavior: Behavior | undefined;
  layers: readonly CardTestLayer[];
  /** Card types this printing interacts with; type-interaction samples enabled printings of each. */
  interactsWith: readonly CardType[];
  /** Mechanism families derived from ops / flags (for reporting). */
  mechanismKeys: readonly string[];
  /** True when the card only has vanilla body stats (no behavior ref). */
  vanilla: boolean;
}

function addType(into: Set<CardType>, type: CardType): void {
  into.add(type);
}

function typesFromTarget(target: BehaviorTarget | undefined, into: Set<CardType>): void {
  if(target==="initiator-agenda"){into.add("agenda");return;}
  switch (target) {
    case "enhancement":
      addType(into, "enhancement");
      break;
    case "character":
    case "controlled-character":
    case "discard-character":
    case "own-ambassador":
    case "any-inner-circle":
    case "participant":
      addType(into, "character");
      break;
    case "discard-event":
      addType(into, "event");
      break;
    case "fleet":
    case "discard-fleet":
    case "damaged-fleet":
    case "all-participant-fleets":
    case "participant-fleet":
      addType(into, "fleet");
      break;
    case "supporting-character":
      addType(into, "character");
      break;
    case "fleet-or-location":
      addType(into, "fleet"); addType(into, "location");
      break;
    case "character-or-fleet":
      addType(into, "character");
      addType(into, "fleet");
      break;
    case "group":
      addType(into, "group");
      break;
    case "discard-location-other":
    case "captured-non-homeworld-location":
    case "location":
      addType(into, "location");
      break;
    case "conflict":
      addType(into, "conflict");
      break;
    case "reversible-event":
      addType(into, "event");
      break;
    case "any-in-play":
      addType(into, "character");
      addType(into, "fleet");
      addType(into, "group");
      addType(into, "enhancement");
      addType(into, "agenda");
      addType(into, "location");
      break;
    case "aftermath-on-controlled":
    case "aftermath-on-other":
      addType(into, "aftermath");
      break;
    case "any-ambassador":
    case "any-participant":
    case "own-supporting-with-mark":
      addType(into, "character");
      break;
    case "any-faction":
    case "other-faction":
      break;
    default:
      break;
  }
}

function typesFromOps(ops: readonly EffectOp[] | undefined, into: Set<CardType>): void {
  if (!ops) return;
  for (const op of ops) {
    switch (op.op) {
      case "grantSpecialAttack": addType(into,"character");break;
      case "bankSponsorshipDiscount": for(const type of ["character","fleet","group","enhancement","agenda","location"] as const)addType(into,type);break;
      case "addMarksPerOutcomeMargin": case "neutralizeWithSevereFromMarks": addType(into,"character"); break;
      case "rotateSpecies": for (const type of ["character","fleet","group","location","enhancement","agenda","aftermath","contingency","conflict","event"] as const) addType(into,type); break;
      case "snapshotAbilityPenalty": case "setCurrentAbility": addType(into,"character"); break;
      case "conflictStrength": addType(into, "conflict"); break;
      case "damagePerActorTension": addType(into, "character"); break;
      case "boostAllFleetsPerAmbassadorDestiny": addType(into, "fleet"); addType(into, "character"); break;
      case "boostConflictParticipantCharacters": addType(into, "character"); addType(into, "conflict"); break;
      case "temporaryMark":
        for (const type of ["character", "fleet", "group", "conflict", "enhancement", "aftermath", "agenda", "contingency", "location"] as const) addType(into, type);
        break;
      case "repeatAmbassadorShadowVorlonMarks": addType(into, "character"); break;
      case "discardConflictCard": addType(into, "conflict"); break;
      case "grantCombatRestriction":
        addType(into, "character"); addType(into, "fleet");
        break;
      case "filteredDeckSearch":
        if (op.filter === "location" || op.filter === "contingency" || op.filter === "character") addType(into, op.filter);
        else if (op.filter === "character-enhancement") addType(into, "enhancement");
        else if (op.filter === "brakiri-ambassador") addType(into, "character");
        else if (op.filter === "brakiri-character-or-fleet") { addType(into, "character"); addType(into, "fleet"); }
        else for (const type of ["character", "fleet", "group", "event", "conflict", "enhancement", "aftermath", "agenda", "contingency", "location"] as const) addType(into, type);
        break;
      case "damageParticipantFleets":
      case "neutralizeParticipantFleetsMaxMilitary":
      case "returnTopFleetToHand":
      case "takeControl":
        addType(into, "fleet");
        break;
      case "dealSevereDamage":
      case "dealSevereDamagePerTargetDoomMarks":
      case "damageParticipantCharactersPerDoomMarks":
      case "dealDamagePerOwnNonNeutralizedInnerCircle":
      case "dealDamagePerTargetFactionDoomMarks":
      case "neutralizeAttackerIfReady":
      case "neutralizeTarget":
      case "removeFromGame":
        addType(into, "character");
        break;
      case "purgeFactionMark":
      case "purgeAllFactionMarks":
      case "purgeChosenMarkFromTarget":
      case "purgeAllMarksFromTarget":
      case "printedAllAbilitiesPerTargetMarks":
      case "loseInfluencePerFactionDoomMarks":
      case "loseInfluencePerFactionMarks":
      case "adjustUnrestPerFactionMarks":
      case "halveMutualTensionWithTarget":
      case "discardOtherSupportingCharacterOfActorRace":
      case "discardTargetControlledGroup":
        break;
      case "discardEnhancementReversibly":
        addType(into, "enhancement");
        break;
      case "discardTargetAgenda":
      case "transferInfluenceFromTarget":
      case "loseInfluenceExceptActor":
      case "powerBonusExceptActorAndTarget":
      case "discardOtherPlayersCardsWithTrait":
      case "grantDoomEqualToConspiracyOnTargetFactionCharacters":
        break;
      case "returnConflictTargetToOwnerDeck":
      case "blankConflictTargetExtendedByMargin":
        addType(into, "agenda");
        break;
      case "revealHiddenAgendasExceptActor":
        addType(into, "agenda");
        break;
      case "takeConflictTargetFromDiscardToSupportIfMarginGeCost":
        addType(into, "character");
        break;
      case "attachSelfAsEnhancementOnConflictTarget":
        addType(into, "character");
        addType(into, "agenda");
        addType(into, "enhancement");
        break;
      case "attachSelfAsFactionEnhancement":
        addType(into, "character");
        break;
      case "reduceAmbassadorPrintedAbilityChosen":
        addType(into, "character");
        addType(into, "fleet");
        break;
      case "dealDamageEqualToWinMargin":
        addType(into, "character");
        addType(into, "location");
        break;
      case "promoteTargetToInnerCircle":
        addType(into, "character");
        break;
      case "takeOutsideIntoHand":
      case "emptyAllDiscardsToRemoved":
      case "reverseLastTensionChange":
      case "reverseLastUnrestChange":
      case "captureConflictTargetLocation":
      case "stealInitiatorConflictInfluenceGains":
      case "stealInitiatorNonInfluenceBenefits":
      case "spotlightReplayAftermaths":
      case "babylon4RebuildOffers":
      case "loseShadowInfluence":
      case "loseVorlonInfluence":
      case "initiatorLoseInfluenceIfSupportZero":
      case "initiatorLoseInfluence":
      case "drawPerOwnSupportingCharacters":
      case "returnConflictToHand":
        break;
      case "damageInitiatorSupportingCharactersPerFailureMargin":
        addType(into, "character");
        break;
      case "discardSupportingFleetLeadersOnePerSeat":
        addType(into, "character");
        addType(into, "fleet");
        break;
      case "initiatorPowerBonusRotatingMedia":
        addType(into, "character");
        break;
      case "captureTargetFleetIfMarginExceedsMilitary":
        addType(into, "fleet");
        break;
      case "discardTopOfDeck":
      case "endShadowWar":
      case "offerDiscardCardsRequiringShadowVorlonMarks":
      case "shadowAssaultWinChoice":
      case "removeRetrievingCardFromGame":
        break;
      case "removeConflictTargetFromGame":
      case "removeNamedFromTargetDiscard":
      case "sponsorTargetFromDiscardToSupport":
      case "clearSuppressionUntilEot":
        addType(into, "location");
        break;
      case "removeNamedFromPlay":
        addType(into, "character");
        break;
      case "takeNamedOutsideIntoSupport":
        addType(into, "character");
        break;
      case "adjustMutualTensionWithRace":
        break;
      case "playerVoteTakeOutsideIntoHand":
        break;
      case "becomePsiCorps":
        addType(into, "character");
        break;
      case "denshaWin":
      case "denshaLose":
        addType(into, "character");
        break;
      case "grantOtherConflictParticipantsCannotBeAttacked":
        addType(into, "character");
        addType(into, "fleet");
        break;
      case "grantCannotBeAttacked":
      case "grantHalfDamageWhenAttacked":
      case "grantAttackOutgoingBonus":
      case "grantAttackDamageResist":
      case "dealDamage":
      case "addMark":
      case "purgeMark":
      case "grantAbilityConversion":
      case "continuousAbility":
      case "printedAbility":
      case "swapAbilitiesFocusEfforts":
      case "demoteTargetToSupport":
        addType(into, "character");
        break;
      case "zeroAbilityNoDamage":
      case "resolutionDouble":
      case "paidDeckCycle":
      case "drawThenBottomHand":
      case "refreshShadowHands":
      case "blindDiscardToDeck":
        for (const type of ["character","fleet","location","group","enhancement","agenda","event","contingency","conflict","aftermath"] as const) addType(into,type);
        break;
      case "repairPerBaseMilitary":
        addType(into, "fleet");
        break;
      case "scheduleTemporaryInfluence":
      case "grantChaos":
      case "blankText":
        // Target type comes from the enclosing target field; ops that always hit fleets already handled.
        break;
      case "removeAgenda":
        addType(into, "agenda");
        break;
      case "cancelConflict":
      case "generateConflict":
      case "addConflictSupport":
      case "selectAftermathFilter":
      case "grantAlternateParticipation":
      case "grantAlternateOpposition":
      case "grantParticipantHalfDamage":
      case "grantParticipantsAttackDamageResist":
        addType(into, "conflict");
        break;
      case "clearLeadership":
        addType(into, "character");
        addType(into, "fleet");
        break;
      case "declareWarState":
      case "rotateAmbassador":
      case "neutralizeAmbassador":
      case "promoteReversibly":
      case "discardTarget":
      case "boostNonZeroAbilities":
        addType(into, "character");
        break;
      case "freeTrade":
        break;
      case "adjustTension":
      case "adjustTensionFromTargetRace":
      case "adjustTensionBetweenFactions":
      case "adjustUnrest":
      case "rotateTarget":
        addType(into, "character");
        break;
      case "grantControlledFleetsAttackOutgoingBonus":
        addType(into, "fleet");
        break;
      default:
        break;
    }
  }
}

/**
 * Derive which card types this printing meaningfully interacts with.
 * Type-interaction tests expand against every enabled owner card of each type.
 */
export function interactionTypesFor(card: CardDefinition, behavior: Behavior | undefined): CardType[] {
  if(behavior?.event?.monitoredDeal||behavior?.group?.psiArbitrators)return ["character","fleet","location","group","enhancement","aftermath","agenda","contingency","conflict","event"];
  if(behavior?.character?.foreignAction==="draal")return ["character","conflict","group"];
  if(behavior?.event?.foreignAction||behavior?.enhancement?.foreignAction)return ["character"];
  if(behavior?.finalPaymentKind||behavior?.finalEventCopyKind)return ["character","fleet","location","group","enhancement","aftermath","agenda","contingency","conflict","event"];
  if(card.id==="owner:1138")return ["conflict"];
  if(card.id==="owner:1511")return ["character","fleet","enhancement","agenda","event","conflict","contingency","aftermath","location","group"];
  if(["owner:56","owner:71","owner:1414","owner:262"].includes(card.id)) return ["character"];
  if(card.id === "owner:1159") return ["character","conflict"];
  if(card.id === "owner:784") return ["character","fleet"];
  if(card.id === "owner:337") return ["fleet"];
  if(card.id==="owner:226")return ["character"];
  if(card.id==="owner:414")return ["fleet"];
  if(card.id==="owner:1250")return ["enhancement","character","fleet","location","agenda","group"];
  if(card.id==="owner:1675")return ["agenda"];
  if(card.id==="owner:1340")return ["character","fleet","conflict","enhancement"];
  if(card.id==="owner:953")return ["fleet","character","conflict"];
  if(card.id==="owner:69")return ["character","conflict"];
  if(card.id==="owner:173")return ["character"];
  if(card.id==="owner:235")return ["character","fleet","conflict","enhancement","aftermath","contingency"];
  if(card.id==="owner:795")return ["location","character","agenda"];
  if(card.id==="owner:1257")return ["conflict","location","agenda","character","fleet","group","enhancement","aftermath","contingency"];
  if(card.id==="owner:1491")return ["character","enhancement","aftermath","conflict"];
  if(card.id==="owner:118")return ["character","event","conflict","enhancement"];
  if(card.id==="owner:397"||card.id==="owner:82")return ["character","fleet","group","location","enhancement","agenda","event","conflict","aftermath","contingency"];
  if(card.id==="owner:1589")return ["conflict"];
  if(card.id==="owner:504")return ["character","fleet","group","conflict"];
  if(card.id==="owner:1014")return ["character"];
  if(["owner:22","owner:499","owner:633","owner:1712"].includes(card.id))return ["character"];
  if(card.id==="owner:199")return ["character","fleet","contingency"];
  if(card.id==="owner:249")return ["agenda"];
  if(card.id==="owner:706")return ["conflict"];
  if(card.id==="owner:1719"||card.id==="owner:242")return ["character"];
  if(card.id==="owner:1050")return ["character","fleet"];
  if(card.id==="owner:503")return ["character","fleet","location"];
  if(card.id==="owner:1037")return ["fleet","conflict"];
  if(card.id==="owner:1652")return ["character"];
  if(card.id==="owner:1283")return ["location"];
  if(card.id==="owner:17")return ["character","conflict"];
  if(card.id==="owner:517")return ["fleet","conflict"];
  if(card.id==="owner:853")return ["character","fleet","group","location","enhancement","agenda","event","conflict","aftermath","contingency"];
  if(card.id==="owner:1162")return ["character","conflict"];
  if(card.id==="owner:1615")return ["character","fleet","conflict"];
  if(card.id==="owner:75")return ["character"];
  if(card.id==="owner:1053")return ["character", "event", "agenda", "contingency"];
  if(card.id==="owner:1733")return ["character", "event", "conflict"];
  if(card.id==="owner:691")return ["aftermath"];
  if(card.id==="owner:1570")return ["character", "enhancement", "aftermath"];
  if(card.id==="owner:233")return ["character", "location", "fleet"];
  if(card.id==="owner:547")return ["character"];
  if(card.id==="owner:558")return ["character", "fleet", "group", "location", "enhancement", "agenda", "event", "conflict", "aftermath", "contingency"];
  if(card.id==="owner:1313")return ["character", "event"];
  if(card.id==="owner:1316")return ["character", "conflict"];
  if(card.id==="owner:1157")return ["character"];
  if(card.id==="owner:1418")return ["character"];
  if(card.id==="owner:1446")return ["character", "conflict"];
  if(card.id==="owner:1501")return ["character", "conflict"];
  if(card.id==="owner:1458")return ["character", "location"];
  if(card.id==="owner:10")return ["character"];
  if(card.id==="owner:264")return ["character"];
  if(card.id==="owner:1370")return ["fleet"];
  if(card.id==="owner:819")return ["character", "fleet", "group", "location", "enhancement", "agenda", "event", "conflict", "aftermath", "contingency"];
  if(card.id==="owner:563")return ["character", "fleet", "group", "location", "enhancement", "agenda", "event", "conflict", "aftermath", "contingency"];
  if(card.id==="owner:275")return ["character", "enhancement"];
  if(card.id==="owner:574")return ["character", "conflict"];
  if(card.id==="owner:878")return ["character", "conflict"];
  if(card.id==="owner:888")return ["character", "event", "conflict"];
  if(card.id==="owner:916")return ["character"];
  if(card.id==="owner:925")return ["character", "conflict"];
  if(card.id==="owner:947")return ["character", "fleet", "location", "group", "event", "aftermath", "enhancement", "agenda", "contingency", "conflict"];
  if(card.id==="owner:1005")return ["location", "fleet"];
  if(card.id==="owner:1025")return ["group", "character"];
  if(card.id==="owner:1330")return ["character", "fleet"];
  if(card.id==="owner:1361")return ["character", "fleet", "location", "group", "event", "aftermath", "enhancement", "agenda", "contingency", "conflict"];
  if(card.id==="owner:1412")return ["character"];
  if(card.id==="owner:1420")return ["character"];
  if(card.id==="owner:1434")return ["character"];
  if(card.id==="owner:1465")return ["character", "event", "conflict", "enhancement", "aftermath", "agenda", "fleet", "group", "location"];
  if(card.id==="owner:1533")return ["character"];
  if(card.id==="owner:1579")return ["fleet"];
  if(card.id==="owner:1595")return ["character"];
  if(card.id==="owner:1605")return ["character"];
  if(card.id==="owner:1688")return ["character", "conflict"];

  if(card.id==="owner:302")return ["character"];
  if(card.id==="owner:498")return ["character", "fleet"];
  if(card.id==="owner:642")return ["character", "conflict"];
  if(card.id==="owner:1339")return ["character", "enhancement", "conflict"];
  if(card.id==="owner:1347")return ["character", "fleet", "location"];
  if(card.id==="owner:579")return ["character", "fleet"];
  if(card.id==="owner:671")return ["character", "conflict"];
  if(card.id==="owner:889")return ["fleet"];
  if(card.id==="owner:1342")return ["character"];
  if(card.id==="owner:1440")return ["character", "conflict"];
  if(card.id==="owner:340")return ["conflict"];
  if(card.id==="owner:855")return ["fleet", "conflict"];
  if(card.id==="owner:349")return ["location"];
  if(card.id==="owner:355")return ["aftermath", "enhancement", "fleet"];
  if(card.id==="owner:927")return ["character", "conflict"];
  if(card.id==="owner:871")return ["fleet"];
  if(card.id==="owner:1043")return ["character", "fleet", "location", "group", "enhancement", "agenda"];
  if(card.id==="owner:877")return ["character", "fleet", "aftermath", "conflict"];
  if(card.id==="owner:1056")return ["character", "fleet", "conflict", "agenda"];
  if(card.id==="owner:917")return ["character"];
  if(card.id==="owner:119")return [];
  if(card.id==="owner:73")return ["event", "enhancement"];
  if(card.id==="owner:1198")return ["character", "conflict"];
  if(card.id==="owner:596")return ["fleet"];
  if(card.id==="owner:1031")return ["aftermath"];
  if(["owner:224","owner:335","owner:343","owner:1264"].includes(card.id))return ["character"];
  if(card.id==="owner:1129")return ["character","fleet","location","group","enhancement","agenda"];
  if(card.id==="owner:1065")return ["character"];
  if(card.id==="owner:346")return ["enhancement", "aftermath", "contingency"];
  if(card.id==="owner:316")return ["character"];
  if(card.id==="owner:492")return ["agenda"];
  if(card.id==="owner:627")return ["agenda", "conflict"];
  if(card.id==="owner:315")return ["character"];
  if(card.id==="owner:1178")return ["fleet"];
  if(card.id==="owner:356")return ["event"];
  if(card.id==="owner:255")return ["agenda"];
  if(card.id==="owner:789")return ["aftermath","character","conflict"];
  if(card.id==="owner:1018")return ["character"];
  if(card.id==="owner:640")return ["event"];
  if(card.id==="owner:1343")return ["character","conflict"];
  if(card.id==="owner:722")return ["character","conflict"];
  if(card.id==="owner:874")return ["character", "fleet"];
  if(card.id==="owner:263")return ["fleet", "conflict"];
  if(card.id==="owner:1442")return ["fleet", "conflict"];
  if(card.id==="owner:1142")return ["character", "fleet", "event", "aftermath"];
  if(card.id==="owner:669")return ["fleet"];
  if(card.id==="owner:700")return ["character", "event"];
  if(card.id==="owner:989")return ["character", "fleet", "location", "group", "enhancement"];
  if(card.id==="owner:1212")return ["fleet"];
  if(card.id==="owner:1137")return ["location"];
  if(card.id==="owner:1262")return ["character"];
  if(card.id==="owner:1545")return ["character"];
  if(card.id==="owner:829")return ["character", "conflict", "enhancement"];
  if(card.id==="owner:1689")return ["character", "event", "aftermath", "conflict"];
  if(card.id==="owner:1486")return ["character"];
  if(card.id==="owner:764")return ["fleet"];
  if(card.id==="owner:602")return ["character", "conflict"];
  if(card.id==="owner:583")return ["character", "fleet", "conflict"];
  if(card.id==="owner:1120")return ["character", "fleet", "location", "conflict"];
  if(card.id==="owner:1470")return ["character", "conflict"];
  if(card.id==="owner:1049")return ["agenda", "character"];
  if(card.id==="owner:1397")return ["conflict", "aftermath"];
  if(["owner:571","owner:572","owner:1114"].includes(card.id))return ["character","fleet","location","group","enhancement","aftermath","agenda","contingency","conflict","event"];
  if(["owner:575","owner:470"].includes(card.id))return ["character","fleet"];
  if(card.id==="owner:407")return ["fleet","character","group","location","enhancement","agenda"];
  if(card.id==="owner:438")return ["fleet","enhancement","character"];
  if(["owner:850","owner:763","owner:1506","owner:715","owner:179","owner:879"].includes(card.id))return ["character"];
  if(["owner:153","owner:862"].includes(card.id))return ["location"];
  if(card.id==="owner:580")return ["fleet"];
  if(card.id==="owner:1145")return ["event","conflict"];
  if(card.id==="owner:1451")return ["character","fleet","location","group","enhancement","agenda"];
  if(card.id==="owner:938")return ["event","conflict"];
  if(card.id==="owner:815")return [];
  if (behavior?.event?.target === "outside") return ["character", "fleet", "location", "group", "enhancement", "aftermath", "agenda", "contingency", "conflict", "event"];
  if (behavior?.id === "group.half-damage-chars-in-dip-conflict") return ["character", "conflict"];
  if (behavior?.id === "fleet.mil-while-oppose-location-5") return ["location"];
  // These events change faction endpoints/unrest, rather than targeting cards.
  if(["owner:958","owner:491","owner:844","owner:299","owner:653","owner:666","owner:1392","owner:1184","owner:359","owner:1221"].includes(card.id))return ["character"];
  if(card.id==="owner:487"||card.id==="owner:1231")return ["conflict"];
  if(card.id==="owner:172")return ["character"];
  if(card.id==="owner:464")return ["character", "fleet"];
  if(card.id==="owner:1280")return ["character"];
  if(card.id==="owner:1273")return ["character", "conflict"];
  if(card.id==="owner:1698")return ["character", "fleet"];
  if(card.id==="owner:1552")return ["fleet"];
  if(card.id==="owner:1163")return ["character"];
  if(card.id==="owner:717")return ["character", "fleet"];
  if(card.id==="owner:856")return ["character"];
  if(card.id==="owner:857")return ["location", "conflict"];
  if(card.id==="owner:718")return ["character"];
  if(card.id==="owner:271")return ["character", "fleet", "location"];
  if(card.id==="owner:1596")return ["character", "fleet"];
  if(card.id==="owner:1512")return ["fleet"];
  if(card.id==="owner:149")return [];
  if(card.id==="owner:81")return ["character"];
  if(card.id==="owner:1051")return [];
  if(card.id==="owner:538")return [];
  if(card.id==="owner:488")return ["character"];
  if(card.id==="owner:816")return [];
  if(card.id==="owner:163")return []; // Changes a faction allowance, without targeting a card.
  if(card.id==="owner:975")return ["event"];
  if(card.id==="owner:1233")return ["group"];
  if(card.id==="owner:506")return ["fleet","location"];
  if(card.id==="owner:1245")return ["character","fleet"];
  if(card.id==="owner:521")return ["fleet"];
  if(card.id==="owner:183"||card.id==="owner:692")return [];
  if (["event.tension-own-signed-1", "event.tension-mutual-plus-1", "event.unrest-signed-1"].includes(behavior?.id ?? "")) return [];
  if(behavior?.conflict?.cosmicOutcome)return ["character","fleet"];
  if(behavior?.character?.characterPolicy==="hyach"||behavior?.enhancement?.fleetPolicy)return ["fleet"];
  if(behavior?.conflict?.conflictPolicy)return ["character","fleet"];
  if(behavior?.character?.characterPolicy)return ["character"];
  if(["owner:726","owner:144","owner:305","owner:398"].includes(card.id))return ["character"];
  if(card.id==="owner:1374")return ["character","fleet"];
  if(["owner:78","owner:849","owner:339"].includes(card.id))return ["character"];
  if(card.id==="owner:1352")return ["fleet"];
  if(card.id==="owner:1183")return ["character","fleet"];
  if(["owner:1678","owner:1046","owner:1638"].includes(card.id))return ["character"];
  if(card.id==="owner:576")return ["aftermath","enhancement"];
  if(card.id==="owner:1510")return ["character","fleet","event","contingency"];
  if(behavior?.conflict?.councilPolicy||["owner:716"].includes(card.id))return ["character","fleet"];
  if(behavior?.conflict?.multilateralOutcome)return ["character","fleet"];
  if(["owner:382","owner:439","owner:811","owner:810","owner:1708"].includes(card.id))return card.id==="owner:439"?["character","fleet"]:["owner:382","owner:811","owner:810"].includes(card.id)?["character","enhancement","aftermath","contingency"]:["character"];
  if(behavior?.enhancement?.attachmentPolicy)return behavior.enhancement.attachmentPolicy==="independence"?["location","conflict"]:behavior.enhancement.attachmentPolicy==="preeminence"?["agenda"]:behavior.enhancement.attachmentPolicy==="quarantine"?["character","fleet"]:behavior.enhancement.attachmentPolicy==="knowledge"?["character"]:["character","conflict"];
  if(behavior?.event?.recoveryEvent)return behavior.event.recoveryEvent==="ideals"?["agenda"]:behavior.event.recoveryEvent==="position"?["character"]:behavior.event.recoveryEvent==="not-dead"?["character","aftermath"]:behavior.event.recoveryEvent==="heroic"?["character","fleet","conflict"]:["character","conflict"];
  if(behavior?.event?.tacticalEvent)return ["character","fleet","conflict"];
  if(behavior?.event?.entryPolicyEvent)return ["agenda","fleet","character"];
  if(behavior?.character?.assumesSinclairReplacement)return ["character","enhancement","contingency","aftermath"];
  if(behavior?.event?.factionEvent)return ["character","fleet","agenda","enhancement","event"];
  if(behavior?.event?.participantTactic)return ["character","fleet","conflict","aftermath"];
  if(behavior?.event?.conflictModifier)return ["conflict","character","fleet","event"];
  if(card.id==="owner:535")return ["character","fleet"];
  if(card.id==="owner:800")return ["event","agenda"];
  if(card.id==="owner:658")return ["character","fleet","location","group","agenda","enhancement","aftermath","event","conflict","contingency"];
  if(["owner:682","owner:760"].includes(card.id))return ["character"];
  if(card.id==="owner:345")return ["character","enhancement","event"];
  if(["owner:347","owner:234"].includes(card.id))return ["character","enhancement","aftermath","contingency","event"];
  if(card.id==="owner:565")return ["character","fleet","location","group","agenda","enhancement","aftermath","event","conflict","contingency"];
  if(card.id==="owner:84")return ["fleet","conflict"];
  if(card.id==="owner:189")return ["contingency","character"];
  if(card.id==="owner:599")return ["location"];
  if(card.id==="owner:870")return ["character","fleet","location","group","agenda","enhancement","aftermath","event","conflict","contingency"];
  if(card.id==="owner:606")return ["conflict"];
  if(card.id==="owner:1174")return [];
  if(card.id==="owner:1209")return ["aftermath"];
  if(["owner:277","owner:1590"].includes(card.id))return ["character"];
  if(card.id==="owner:352")return ["location"];
  if(card.id==="owner:809")return [];
  if(card.id==="owner:630")return ["character"];
  if(card.id==="owner:676")return ["fleet"];
  if(card.id==="owner:1574")return ["agenda"];
  if(card.id==="owner:1102")return ["location"];
  if(card.id==="owner:592")return ["character"];
  if(["owner:48","owner:357","owner:462","owner:1139"].includes(card.id))return ["character"];
  if(card.id==="owner:1547")return ["character","fleet"];
  if(["owner:341","owner:507"].includes(card.id))return ["character","fleet"];
  if(["owner:645","owner:1155","owner:1466"].includes(card.id))return ["character"];
  if(card.id==="owner:1079")return ["character","fleet"];
  if(card.id==="owner:1523")return ["character","fleet"];
  if(card.id==="owner:300" || card.id==="owner:485")return ["character"];
  if(card.id==="owner:553")return ["agenda"];
  if(card.id==="owner:1616")return [];
  if(card.id==="owner:787")return ["agenda"];
  if(card.id==="owner:1201")return ["location","character"];
  if(card.id==="owner:1717")return ["character","fleet"];
  if(card.id==="owner:1186")return [];
  if(card.id==="owner:1200")return ["fleet"];
  if(card.id==="owner:1584")return ["location","conflict"];
  if(card.id==="owner:268")return ["character","aftermath"];
  if(["owner:495","owner:1213"].includes(card.id))return ["character"];
  if(["owner:1082","owner:1222"].includes(card.id))return ["fleet"];
  if(card.id==="owner:317")return ["character","group"];
  if(card.id==="owner:1321")return ["character"];
  if(card.id==="owner:393")return ["fleet"];
  if(card.id==="owner:1314")return ["character"];
  if(card.id==="owner:1561")return ["agenda","character"];
  if(card.id==="owner:222")return ["character","group","enhancement","fleet","agenda","location"];
  if(card.id==="owner:616")return ["character","group"];
  if(card.id==="owner:891")return ["character","group","conflict"];
  if(card.id==="owner:536")return ["fleet","conflict"];
  if(card.id==="owner:531")return ["conflict"];
  if(card.id==="owner:185")return ["character","conflict"];
  if(card.id==="owner:497")return ["character","fleet","conflict"];
  if(card.id==="owner:540")return ["fleet","conflict"];
  if(card.id==="owner:1645")return ["conflict","character","fleet"];
  if(card.id==="owner:1639")return ["conflict","enhancement","character","fleet"];
  if(["owner:697","owner:1024"].includes(card.id))return ["character","fleet","location","group","enhancement","agenda","event","conflict","aftermath","contingency"];
  if(card.id==="owner:721")return ["character"];
  if(card.id==="owner:1115")return ["location"];
  if(card.id==="owner:586")return ["character","fleet","location","group","enhancement","agenda","aftermath","contingency"];
  if(["owner:1063","owner:1711"].includes(card.id))return ["character"];
  if(card.id==="owner:759")return ["event"];
  if(card.id==="owner:1091")return ["character","fleet","location","group","enhancement","agenda","event","conflict","aftermath","contingency"];
  if(card.id==="owner:66")return ["fleet"];
  if(card.id==="owner:744")return ["character","aftermath"];
  if(card.id==="owner:880")return ["character"];
  if(card.id==="owner:1416")return ["group"];
  if(card.id==="owner:1026")return ["character","fleet","location","group","enhancement","agenda","event","conflict","aftermath","contingency"];
  if(card.id==="owner:1683")return ["character","location"];
  if(["owner:191","owner:541","owner:961","owner:1471"].includes(card.id))return ["character"];
  if(card.id==="owner:89")return ["character","fleet"];
  if(["owner:257","owner:617"].includes(card.id))return ["character"];
  if(["owner:858","owner:1405"].includes(card.id))return [];
  if(["owner:25","owner:1612"].includes(card.id))return ["character","conflict"];
  if(["owner:1268","owner:1541"].includes(card.id))return ["character","fleet"];
  if(card.id==="owner:130")return ["character"];
  const priorities:Record<string,CardType[]>={"owner:1309":["character"],"owner:415":["character","conflict"],"owner:311":["event","conflict","agenda"],"owner:1263":["character","fleet","group","location"],"owner:783":["character","enhancement","aftermath"],"owner:68":["character","fleet"],"owner:594":["character","fleet"],"owner:1022":["character","aftermath"],"owner:1594":["character","fleet","location","conflict"],"owner:1377":["character","fleet","location"],"owner:1116":["character","conflict"],"owner:1235":["aftermath","character"],"owner:1130":["character","enhancement","event"],"owner:1452":["agenda","character","conflict"]};
  if(priorities[card.id])return priorities[card.id];
  if(["owner:327","owner:482","owner:1006","owner:1103","owner:1395"].includes(card.id))return ["agenda","contingency"];
  if(["owner:986","owner:1008","owner:1034"].includes(card.id))return ["character","fleet"];
  if(["owner:256","owner:261"].includes(card.id))return ["character","fleet","location"];
  if(["owner:108","owner:1242"].includes(card.id))return ["character","fleet"];
  if(["owner:336","owner:1105"].includes(card.id))return ["character","fleet","location"];
  if(card.id==="owner:542")return ["character","fleet"];
  if(card.id==="owner:1044")return ["character","conflict"];
  if(["owner:4","owner:637","owner:1185","owner:1514"].includes(card.id))return ["character","conflict"];
  if(["owner:1375","owner:80","owner:166"].includes(card.id))return ["character","conflict"];
  if(card.id==="owner:107")return ["location"];
  if(card.id==="owner:1170")return ["fleet","location"];
  if(card.id==="owner:260")return [];
  if(card.id==="owner:1030")return ["fleet","conflict"];
  if(card.id==="owner:1360")return ["conflict"];
  if(card.id==="owner:1641")return ["event","conflict"];
  if(card.id==="owner:1732")return ["fleet","location"];
  if(card.id==="owner:1367")return ["character","event"];
  if(["owner:520","owner:1291","owner:1529"].includes(card.id))return ["fleet","character"];
  if(["owner:6","owner:7","owner:8"].includes(card.id))return ["event","conflict","aftermath","enhancement","contingency"];
  if(card.id==="owner:2")return ["character","conflict"];
  if(card.id==="owner:58")return ["character","fleet"];
  if(card.id==="owner:1169")return ["character","group","aftermath"];
  if(card.id==="owner:1481")return ["agenda","character","group"];
  if(card.id==="owner:1269")return ["character"];
  if(card.id==="owner:758")return ["character","conflict"];
  if(card.id==="owner:807")return ["character","fleet","location"];
  if(card.id==="owner:613")return ["character","fleet","conflict"];
  if(card.id==="owner:1133")return ["character","fleet","location","group","enhancement","aftermath","contingency","agenda"];
  if(card.id==="owner:564" || card.id==="owner:802")return ["character","fleet","enhancement","aftermath","contingency"];
  if (["owner:447","owner:448","owner:449"].includes(card.id)) return ["character","enhancement","aftermath","contingency","agenda"];
  if(["owner:406","owner:864","owner:1508"].includes(card.id))return ["character"];
  if(card.id==="owner:1445")return ["conflict"];
  if(card.id==="owner:280")return ["fleet","conflict"];
  if(card.id==="owner:1702")return ["character","fleet"];
  if(card.id==="owner:54")return ["character","enhancement","contingency","aftermath","conflict"];
  if(card.id==="owner:125")return ["character","conflict"];
  if(card.id==="owner:445"||card.id==="owner:1149")return ["character"];
  if(card.id==="owner:587")return ["character","conflict"];
  if(card.id==="owner:745")return ["fleet"];
  if(card.id==="owner:1253")return ["character","fleet"];
  if(card.id==="owner:1386")return ["location"];
  if(card.id==="owner:312")return ["character"];
  if(card.id==="owner:1007")return ["character","fleet","conflict"];
  if(card.id==="owner:1534")return ["character","conflict"];
  if(card.id==="owner:1480")return ["character","fleet","group","location","enhancement","agenda"];
  if(card.id==="owner:161")return ["fleet","character"];
  if(card.id==="owner:267")return ["character","fleet","group","location","agenda","enhancement"];
  if(card.id==="owner:1654")return ["fleet"];
  if(card.id==="owner:962")return ["fleet"];
  if(card.id==="owner:609")return ["enhancement"];
  if(card.id==="owner:287")return ["character","agenda"];
  if(["owner:557","owner:1077"].includes(card.id))return ["character"];
  if(card.id==="owner:1613")return ["aftermath"];
  if(card.id==="owner:1550")return ["fleet"];
  if(card.id==="owner:1692")return ["character","enhancement"];
  if(card.id==="owner:735")return ["conflict","character","event","agenda","enhancement"];
  if(["owner:1088","owner:1473","owner:1553"].includes(card.id))return ["character"];
  if(card.id==="owner:64")return ["location","event","conflict"];
  if(["owner:940","owner:1331"].includes(card.id))return ["event","character","fleet","group","location","enhancement","agenda","aftermath","contingency","conflict"];
  if(card.id==="owner:3")return ["conflict"];
  if(card.id==="owner:551")return ["character"];
  if(card.id==="owner:387")return ["character","fleet"];
  if(card.id==="owner:515")return ["conflict"];
  if(card.id==="owner:463")return ["fleet","enhancement","aftermath","character"];
  if(["owner:897","owner:1518"].includes(card.id))return ["character","fleet","group","location","enhancement","agenda","event","conflict","aftermath","contingency"];
  if(card.id==="owner:1635")return ["event"];
  if(card.id==="owner:377")return ["character","agenda"];
  if(card.id==="owner:1468")return ["enhancement","character","agenda","aftermath"];
  if(card.id==="owner:455")return ["character","fleet","group","location","enhancement","agenda","aftermath","contingency"];
  if(card.id==="owner:456")return ["character","fleet","group","location","enhancement","agenda"];
  if(card.id==="owner:1271")return ["character","fleet"];
  if(["owner:725","owner:863","owner:1320","owner:1349"].includes(card.id))return ["event"];
  if(card.id==="owner:1591")return ["aftermath","character","fleet","location","group","agenda","enhancement","conflict","contingency"];
  if(["owner:600","owner:918"].includes(card.id))return ["fleet","conflict"];
  if(card.id==="owner:486")return ["character","fleet"];
  if(card.id==="owner:1378")return ["location","conflict"];
  if(card.id==="owner:1601")return ["character","fleet","conflict"];
  if(["owner:49","owner:50","owner:1054"].includes(card.id))return [];
  if(card.id==="owner:480")return ["fleet"];
  if(card.id==="owner:644")return ["fleet","character"];
  if(card.id==="owner:1484")return ["character","group"];
  if(card.id==="owner:1721")return ["character"];
  if(card.id==="owner:1726")return ["character","fleet","location","group","agenda","enhancement","aftermath","conflict","contingency","event"];
  if(card.id==="owner:1727")return ["enhancement","conflict","contingency"];
  if(card.id==="owner:1729")return [];

  if(["owner:505","owner:1089","owner:1490"].includes(card.id))return ["character"];
  if(card.id==="owner:1070")return ["character","enhancement","aftermath"];
  if(card.id==="owner:1101")return ["location","fleet","conflict"];
  if(["owner:371","owner:1173","owner:1672"].includes(card.id))return ["character"];
  if(card.id==="owner:518")return ["character","fleet","location"];
  if(card.id==="owner:1281")return ["fleet"];
  if(["owner:143","owner:1182","owner:1193","owner:1265"].includes(card.id))return ["character","fleet"];
  if(card.id==="owner:282")return ["character"];
  if(["owner:370","owner:777","owner:1376"].includes(card.id))return ["character","conflict"];
  if(card.id==="owner:1560")return ["character","fleet","conflict"];
  if(card.id==="owner:155")return ["character","fleet","location","group","agenda","enhancement","aftermath","conflict","contingency"];
  if(card.id==="owner:158")return ["location","fleet","conflict"];
  if(card.id==="owner:501")return ["character","conflict","aftermath"];
  if(card.id==="owner:639")return ["agenda"];
  if(card.id==="owner:1398")return ["character","conflict"];
  if(card.id==="owner:65")return ["character","location","conflict"];
  if(["owner:304","owner:1028","owner:1411"].includes(card.id))return ["conflict"];
  if(card.id==="owner:1582")return ["character","conflict","enhancement"];
  if(card.id==="owner:57")return ["character","conflict","enhancement"];
  if(card.id==="owner:762")return ["character","conflict"];
  if(card.id==="owner:771")return ["character"];
  if(card.id==="owner:801")return ["character","fleet","location"];
  if(card.id==="owner:1567")return ["character","fleet","conflict"];
  if(["owner:378","owner:1496"].includes(card.id))return ["character","conflict"];
  if(card.id==="owner:608")return ["character","fleet","location","group","enhancement","agenda","event","conflict","aftermath","contingency"];
  if(card.id==="owner:1300")return ["character","fleet","location","conflict"];
  if(card.id==="owner:509")return ["conflict"];
  if(card.id==="owner:1322")return ["character","fleet","location","group","enhancement","agenda","aftermath","contingency","conflict","event"];
  if(card.id==="owner:432")return ["character","fleet","location"];
  if(card.id==="owner:1019")return ["conflict","aftermath","character","fleet","location"];
  if(card.id==="owner:1542")return ["character"];
  if(card.id==="owner:1558")return ["enhancement"];
  if(["owner:291","owner:1479","owner:1502","owner:1665"].includes(card.id))return ["character","fleet"];
  if(card.id==="owner:338")return ["fleet","location"];
  if(card.id==="owner:1345")return [];
  if(card.id==="owner:435")return ["character","fleet","location"];
  if(["owner:560","owner:892","owner:1503"].includes(card.id))return ["character"];
  if(["owner:252","owner:1075"].includes(card.id))return ["fleet"];
  if(["owner:115","owner:1118","owner:1315"].includes(card.id))return ["character"];
  if(["owner:152","owner:524"].includes(card.id))return ["fleet"];
  if(["owner:624","owner:781","owner:995"].includes(card.id))return ["character"];
  if(["owner:621","owner:872","owner:1057","owner:1187","owner:1229"].includes(card.id))return ["character"];
  if(["owner:477","owner:1081","owner:1419","owner:1422","owner:1521"].includes(card.id))return ["character"];
  if(["owner:236","owner:685","owner:1061"].includes(card.id))return ["character"];
  if(card.id==="owner:1270")return ["fleet","location"];
  if(card.id==="owner:1619")return [];
  if(card.id==="owner:87")return ["character"];
  if(card.id==="owner:548")return ["character","fleet","location","group","enhancement","agenda","aftermath","contingency"];
  if(["owner:188","owner:1566","owner:1657"].includes(card.id))return [];
  if(card.id==="owner:1323" || card.id==="owner:1078")return [];
  if(card.id==="owner:210")return ["conflict","location"];
  if(card.id==="owner:1656" || behavior?.aftermath?.warSurrender)return ["conflict"];
  if(card.id==="owner:79")return ["fleet"];
  if(card.id==="owner:284")return ["character"];
  if(behavior?.conflict?.benefitChoice==="ghost")return ["character","fleet"];
  if(behavior?.conflict?.targetAssetTypes)return behavior.conflict.targetAssetTypes;
  if(behavior?.conflict?.benefitChoice==="night" || behavior?.aftermath?.benefitSettlement)return ["character"];

  if(card.id==="owner:32")return ["character","fleet"];
  if(card.id==="owner:489")return ["conflict","fleet"];
  if(card.id==="owner:554")return ["character"];
  if(["owner:1027","owner:1700"].includes(card.id))return ["fleet"];
  if(["owner:31","owner:1164","owner:1195"].includes(card.id))return ["fleet"];
  if(card.id==="owner:710")return ["character"];
  if(card.id==="owner:1436")return ["character","fleet"];
  if(card.id==="owner:111" || card.id==="owner:865")return ["conflict"];
  if(card.id==="owner:266")return ["fleet"];
  if(card.id==="owner:466")return ["character","fleet","conflict"];
  if(card.id==="owner:1403")return ["character","fleet"];
  if(card.id==="owner:47")return [];
  if(card.id==="owner:292")return ["enhancement"];
  if(card.id==="owner:358")return ["fleet","agenda"];
  if(card.id==="owner:641")return ["fleet","enhancement"];
  if(card.id==="owner:1325")return ["fleet"];
  if(card.id==="owner:134")return ["fleet"];
  if(card.id==="owner:1449")return ["character"];
  if(card.id==="owner:895")return ["character","fleet"];
  if(card.id==="owner:121" || card.id==="owner:285")return ["location","enhancement"];
  if(["owner:674","owner:939","owner:1504"].includes(card.id))return ["character"];
  if(card.id==="owner:703")return ["enhancement"];
  if(card.id==="owner:1564")return [];
  if(card.id==="owner:611")return ["character","fleet","group","location","enhancement"];
  if(card.id==="owner:1135" || card.id==="owner:1524")return ["character"];
  if(card.id==="owner:1243")return ["fleet","conflict"];
  if(card.id==="owner:1302")return ["character","enhancement","conflict"];
  if(card.id==="owner:95")return ["location","conflict"];
  if(card.id==="owner:1002")return ["character","fleet","conflict"];
  if(card.id==="owner:1482")return ["conflict"];
  if(card.id==="owner:1631")return ["location","conflict"];
  if(card.id==="owner:1653")return ["character","conflict"];
  if(card.id==="owner:1004")return ["character","fleet","conflict"];
  if(["owner:881","owner:1166","owner:1520","owner:1650"].includes(card.id))return ["character","conflict"];
  if(["owner:171","owner:522","owner:1117","owner:1696"].includes(card.id))return ["character"];
  if(card.id==="owner:1718")return ["character","fleet"];
  if(["owner:956","owner:1045","owner:1167","owner:1358"].includes(card.id))return ["character","fleet"];
  if(card.id==="owner:1131")return ["character"];
  if(card.id==="owner:60")return ["character","fleet","conflict"];
  if(card.id==="owner:756")return ["fleet","conflict"];
  if(card.id==="owner:797")return ["character","fleet"];
  if(card.id==="owner:1017")return ["character","fleet"];
  if(card.id==="owner:1020")return ["character"];
  if(["owner:1329","owner:1454"].includes(card.id))return ["character","fleet","group","event","conflict","enhancement","aftermath","agenda","contingency","location"];
  if(card.id==="owner:1373")return ["character"];
  if(["owner:15","owner:20"].includes(card.id))return ["conflict"];
  if(card.id==="owner:369")return ["location"];
  if(card.id==="owner:954")return ["character","fleet","location","group"];
  if(card.id==="owner:1106")return ["event"];
  if(["owner:286","owner:1252","owner:1355"].includes(card.id))return ["character","fleet","group","event","conflict","enhancement","aftermath","agenda","contingency","location"];
  if(card.id==="owner:1348")return ["group","character"];
  if(card.id==="owner:1324")return ["aftermath"];
  if(card.id==="owner:808")return ["event"];
  if(card.id==="owner:944")return ["character","conflict"];
  if(card.id==="owner:389")return ["character","fleet"];
  if(card.id==="owner:945")return ["enhancement"];
  if(card.id==="owner:812")return ["event","conflict","enhancement","aftermath"];
  if(["owner:733","owner:734","owner:755"].includes(card.id))return ["character","conflict"];
  if(["owner:882","owner:883"].includes(card.id))return ["fleet","enhancement"];
  if(["owner:186","owner:417","owner:1628"].includes(card.id))return ["character"];
  if(card.id==="owner:1644")return ["character","fleet","enhancement","conflict"];
  if(card.id==="owner:790")return [];
  if(["owner:1333","owner:1334","owner:1335","owner:1632","owner:1642"].includes(card.id))return ["fleet","character","enhancement",...(["owner:1334","owner:1632"].includes(card.id)?["location" as const]:[]),...(["owner:1335","owner:1642"].includes(card.id)?["conflict" as const]:[])];
  if(card.id==="owner:1673")return ["event","conflict","enhancement"];
  if(["owner:601","owner:1058","owner:1536","owner:1603"].includes(card.id))return ["character"];
  if(card.id==="owner:1001")return ["agenda"];
  if(card.id==="owner:74" || card.id==="owner:145")return ["event"];
  if(card.id==="owner:97")return ["character","event"];
  if(card.id==="owner:181")return ["character"];
  if(card.id==="owner:272")return ["character","conflict"];
  if(card.id==="owner:793")return ["fleet"];
  if(card.id==="owner:824")return ["enhancement","character"];
  if(card.id==="owner:919")return ["fleet","location"];
  if(card.id==="owner:920")return ["contingency","enhancement"];
  if(["owner:132","owner:239","owner:911"].includes(card.id))return ["character"];
  if(card.id==="owner:950")return ["fleet"];
  if(card.id==="owner:1599")return ["character","location"];
  if(card.id==="owner:1021")return ["character","fleet"];
  if(["owner:116","owner:1307","owner:1647"].includes(card.id))return ["fleet"];
  if(card.id==="owner:90")return ["character","enhancement"];
  if(card.id==="owner:211")return ["fleet"];
  if(["owner:373","owner:374","owner:375","owner:376","owner:1234"].includes(card.id))return ["character"];
  if(["owner:446","owner:719","owner:730","owner:774","owner:780"].includes(card.id))return ["character"];
  if(["owner:978","owner:1168","owner:1175","owner:1439","owner:1535"].includes(card.id))return ["character"];
  if(["owner:720","owner:1359","owner:851","owner:1048"].includes(card.id))return ["character"];
  if(card.id==="owner:334")return ["character","event"];
  if(card.id==="owner:411")return ["fleet"];
  if(card.id==="owner:429")return ["character","event"];
  if(card.id==="owner:440")return ["conflict"];
  if(card.id==="owner:670")return ["character","fleet","group","location","enhancement","event","aftermath","conflict","contingency","agenda"];
  if(card.id==="owner:276")return ["conflict","event"];
  if(card.id==="owner:351")return ["character","aftermath","conflict"];
  if(card.id==="owner:454")return ["character","aftermath","enhancement"];
  if(card.id==="owner:539")return ["conflict","event","character"];
  if(card.id==="owner:1390")return ["character","enhancement","event"];
  if(card.id==="owner:385")return ["agenda","enhancement"];
  if(["owner:983","owner:1179"].includes(card.id))return ["aftermath","character","enhancement"];
  if(card.id==="owner:1238")return ["agenda","character","enhancement"];
  if(card.id==="owner:1261")return ["character","enhancement","conflict"];
  if(card.id==="owner:44")return ["agenda","location"];
  if(["owner:86","owner:605"].includes(card.id))return ["location","conflict","enhancement"];
  if(card.id==="owner:1248")return ["fleet","location","agenda"];
  if(card.id==="owner:1469")return ["location","agenda"];
  if(card.id==="owner:307")return ["aftermath","enhancement"];
  if(card.id==="owner:690")return ["agenda","character","enhancement"];
  if(["owner:1218","owner:1627"].includes(card.id))return ["conflict","location","enhancement"];
  if(card.id==="owner:1634")return ["character","enhancement","aftermath","event"];
  if(["owner:562","owner:825","owner:928"].includes(card.id))return ["character","enhancement","aftermath","contingency"];
  if(card.id==="owner:193")return ["character","fleet","location","group","enhancement","aftermath","agenda"];
  if(card.id==="owner:728")return ["character","enhancement","aftermath"];
  if(["owner:1256","owner:1622","owner:1668"].includes(card.id))return ["character"];
  if(card.id==="owner:1453")return ["character","fleet","location"];
  if(card.id==="owner:556")return ["character","fleet","location","group","enhancement","aftermath","contingency","event","conflict","agenda"];
  if(["owner:180","owner:1214","owner:1279"].includes(card.id))return ["character"];
  if(card.id==="owner:1336")return ["fleet","character"];
  if(card.id==="owner:1640")return ["character","enhancement","aftermath"];
  if(card.id==="owner:1")return ["character","fleet","location","group","enhancement","aftermath","contingency","event","conflict","agenda"];
  if(card.id==="owner:72")return ["enhancement"];
  if(card.id==="owner:425")return ["character","fleet"];
  if(["owner:991","owner:1085"].includes(card.id))return ["character"];
  if(["owner:9","owner:1509"].includes(card.id))return ["conflict","character"];
  if(["owner:21","owner:915"].includes(card.id))return ["conflict","character","fleet"];
  if(card.id==="owner:1714")return ["conflict"];
  if(["owner:38","owner:218","owner:368"].includes(card.id))return ["character"];
  if(card.id==="owner:433")return ["character","enhancement"];
  if(card.id==="owner:1109")return ["conflict"];
  if(card.id==="owner:559")return ["conflict"];
  if(card.id==="owner:1067")return ["conflict","character","enhancement"];
  if(["owner:1074","owner:1121"].includes(card.id))return ["conflict","character","fleet"];
  if(card.id==="owner:1192")return ["conflict","character"];
  if(["owner:754","owner:890","owner:1285"].includes(card.id))return ["character"];
  if(card.id==="owner:1295")return ["character","conflict","agenda","enhancement"];
  if(card.id==="owner:1042")return ["character","group","agenda","enhancement","conflict"];
  if(["owner:372","owner:646","owner:1107","owner:1532","owner:1549"].includes(card.id))return ["conflict"];
  if(["owner:400","owner:401"].includes(card.id))return ["character","fleet","conflict","enhancement","aftermath"];
  if(["owner:887","owner:1401","owner:1551"].includes(card.id))return ["character","enhancement","aftermath"];
  if(card.id==="owner:93")return ["character","conflict","enhancement","aftermath"];
  if(card.id==="owner:135")return ["fleet","character","enhancement","aftermath"];
  if(["owner:254","owner:381"].includes(card.id))return ["character","enhancement","aftermath"];
  if(card.id==="owner:1354")return ["character","conflict"];
  if(card.id==="owner:192")return ["agenda"];
  if(["owner:665","owner:1136"].includes(card.id))return ["conflict"];
  if(["owner:1368","owner:1667"].includes(card.id))return ["character","enhancement","aftermath"];
  if(card.id==="owner:1723")return ["character","fleet","location","group","enhancement","aftermath","contingency","event","conflict","agenda"];
  if(card.id==="owner:1722")return ["character","fleet","conflict","enhancement","aftermath","contingency"];
  if(card.id==="owner:1724")return ["event","enhancement","aftermath","contingency"];
  if(["owner:1725","owner:1728"].includes(card.id))return ["character","enhancement","aftermath","contingency"];
  if(["owner:195","owner:196"].includes(card.id))return ["character","conflict","enhancement","aftermath","contingency"];
  if(["owner:232","owner:281"].includes(card.id))return ["character","enhancement","aftermath","contingency"];
  if(card.id==="owner:392")return ["character","aftermath","enhancement","contingency"];
  if(["owner:1134","owner:103"].includes(card.id))return ["character","enhancement","aftermath","contingency"];
  if(card.id==="owner:67")return ["character","fleet","enhancement","aftermath","contingency"];
  if(["owner:194","owner:200"].includes(card.id))return ["character","conflict","enhancement","aftermath","contingency"];
  if(["owner:223","owner:955","owner:1399","owner:1435","owner:1679"].includes(card.id))return ["character","fleet","location","group","enhancement","aftermath","contingency","event","conflict","agenda"];
  if(["owner:796","owner:1581"].includes(card.id))return ["character","fleet","location","group","enhancement","aftermath","contingency","event","conflict","agenda"];
  if(card.id==="owner:450")return ["character","enhancement","aftermath","contingency"];
  if(["owner:1154","owner:1557"].includes(card.id))return ["character","contingency"];
  const into = new Set<CardType>();
  if(["owner:1709","owner:994","owner:859","owner:999","owner:1371"].includes(card.id))addType(into,"character");
  if(card.id==="owner:999")addType(into,"group");
  if(["owner:230","owner:876","owner:1388","owner:1681","owner:1686"].includes(card.id))addType(into,"character");
  if(["owner:988","owner:1223","owner:1507"].includes(card.id))for(const type of ["character","fleet","location","enhancement","group","agenda","event","conflict","aftermath","contingency"] as CardType[])addType(into,type);
  if(card.id==="owner:1394")addType(into,"character");
  if(card.id==="owner:88"){addType(into,"fleet");addType(into,"character");}
  if(card.id==="owner:1432")addType(into,"enhancement");
  if(card.id==="owner:1559")for(const type of ["character","fleet","location","enhancement","agenda","group","conflict"] as CardType[])addType(into,type);
  if(["owner:1583","owner:1649"].includes(card.id))addType(into,"character");
  if (["owner:30","owner:37","owner:294","owner:643","owner:1311"].includes(card.id)) addType(into,"character");
  if (["owner:126","owner:238","owner:931","owner:1123"].includes(card.id)) { addType(into,"character"); addType(into,"fleet"); }
  if (card.id === "owner:126") addType(into,"location");
  if (card.id === "owner:1500") for (const type of ["character","fleet","location","agenda","enhancement","group","conflict","contingency","event"] as CardType[]) addType(into,type);

  if(["owner:148","owner:494","owner:1060","owner:1161","owner:1457"].includes(card.id))addType(into,"character");
  if(card.id==="owner:494")addType(into,"fleet");
  if(card.id==="owner:148")addType(into,"conflict");
  if(["owner:1519","owner:1104","owner:1362","owner:150","owner:1617"].includes(card.id))addType(into,"character");
  if(card.id==="owner:1104")addType(into,"conflict");
  if(card.id==="owner:1617")addType(into,"fleet");
  if(["owner:220","owner:636","owner:693","owner:823"].includes(card.id))for(const type of ["character","group","fleet","location","enhancement","event","agenda","conflict","aftermath","contingency"]as CardType[])addType(into,type);
  if(card.id==="owner:1372"){addType(into,"character");addType(into,"contingency");}
  if(["owner:1124","owner:1464","owner:1513","owner:1587","owner:1626"].includes(card.id))for(const type of ["character","group","fleet","location","enhancement","event","agenda","conflict","aftermath","contingency"]as CardType[])addType(into,type);
  const inspectionOps=[...(behavior?.event?.ops??[]),...(behavior?.group?.activated?.ops??[]),...(behavior?.character?.activatedChoices??[]).flatMap(c=>c.ops)];
  if(inspectionOps.some(op=>op.op==="inspectDeckAndBottom" || op.op==="revealSponsorTopCharacter" || op.op==="inspectHandsFromRotations" || (op.op==="inspectCards" && op.deckEnd==="bottom")))for(const type of ["character","group","fleet","location","enhancement","event","agenda","conflict","aftermath","contingency"]as CardType[])addType(into,type);
  if(behavior?.group?.activatedChoices?.some(choice=>choice.target==="conflict"))addType(into,"conflict");
  if(behavior?.group?.activated?.rotateNamedCost)addType(into,"fleet");
  if(behavior?.group?.activated?.ops.some(op=>op.op==="boostRaceCharacters"))addType(into,"character");
  for(const op of behavior?.event?.ops??[])if(op.op==="scheduleEconomy"){
    if(op.kind==="locations")addType(into,"location");
    if(op.kind==="strife-sponsors"||op.kind==="marks")addType(into,"character");
    if(op.kind==="second-conflict")addType(into,"conflict");
  }
  if(behavior?.character?.mustOpposeTensionRaisingConflict || behavior?.enhancement?.extraCardConflict || behavior?.enhancement?.warInitiationPaymentUnlessAboveBabylon || behavior?.character?.activated?.requireConflictBabylonLoss)addType(into,"conflict");
  if(behavior?.enhancement?.chaosOnOtherLoyalSponsor){addType(into,"character");addType(into,"fleet");}
  if(behavior?.agenda?.powerPerReadyCharacterAbilityTotal)addType(into,"character");
  if(behavior?.agenda?.activated?.target==="conflict")addType(into,"conflict");
  if(behavior?.agenda?.fleetOutgoingAgainstRaces)addType(into,"fleet");
  if(behavior?.fleet?.sponsorOtherBabylonFleets)addType(into,"fleet");
  if(behavior?.fleet?.overrideIsaMilitaryDeclarations || behavior?.fleet?.militaryForBabylonOutcome || behavior?.fleet?.anyPlayerSupportLowerTension)addType(into,"conflict");
  if(behavior?.fleet?.militaryWhileLedByMark)addType(into,"character");
  if(behavior?.fleet?.cannotBeEnhanced)addType(into,"enhancement");
  if(behavior?.fleet?.elderFleetAssault || behavior?.fleet?.attackResistanceAgainstFleetRaces)addType(into,"fleet");
  if(behavior?.fleet?.isaAmbassadorRepair)addType(into,"character");
  if(behavior?.fleet?.cannotSupportOrAttackInfluenceLoss || behavior?.fleet?.elderConflictOpposition)addType(into,"conflict");
  if(behavior?.fleet?.mustOpposeMilitaryLocation)addType(into,"location");

  if(card.id==="owner:321"){addType(into,"agenda");addType(into,"conflict");}
  if(card.id==="owner:1505"){addType(into,"fleet");addType(into,"character");}
  if(card.id==="owner:1597"){addType(into,"fleet");addType(into,"conflict");}
  if(card.id==="owner:1670")addType(into,"enhancement");
  if(card.id==="owner:508")addType(into,"agenda");
  if(card.id==="owner:529"){addType(into,"agenda");addType(into,"aftermath");}
  if(card.id==="owner:1643"){addType(into,"agenda");addType(into,"character");}
  if(card.id==="owner:1543" || card.id==="owner:1669")for(const type of ["agenda","enhancement","event","character","fleet","conflict","aftermath","group","location","contingency"] as CardType[])addType(into,type);

  if(behavior?.discardRecoveryActions) {
    if(card.id==="owner:91")for(const type of ["character","enhancement","group","fleet","conflict"] as CardType[])addType(into,type);
    if(card.id==="owner:452"){addType(into,"character");addType(into,"conflict");}
    if(card.id==="owner:941" || card.id==="owner:1344")for(const type of ["character","enhancement","group","fleet","conflict","event","aftermath","agenda","location","contingency"] as CardType[])addType(into,type);
    if(card.id==="owner:1716")addType(into,"event");
  }

  const discard = behavior?.character?.activated?.orderedDiscard ?? behavior?.enhancement?.activated?.orderedDiscard;
  if (discard === "play-event") addType(into,"event");
  else if (discard === "borrow-character") addType(into,"character");
  else if (discard) for (const type of ["character","fleet","group","location","enhancement","agenda","event","conflict","aftermath","contingency"] as CardType[]) addType(into,type);
  if(behavior?.character?.ledFleetResistPerMark || behavior?.fleet?.attackResistPerLeaderMark){addType(into,"character");addType(into,"fleet");}
  if(behavior?.character?.attackResistMaxTensionTowardRace)addType(into,"character");
  if(behavior?.event?.ops.some(op=>op.op==="conflictPolicy" && op.kind==="dangerous-game")){addType(into,"character");addType(into,"fleet");}
  for(const type of behavior?.enhancement?.requireHostTypes??[])addType(into,type);
  if(behavior?.enhancement?.hostResistPerFactionCopyInBabylon4){addType(into,"enhancement");addType(into,"conflict");}
  if (behavior?.constructionDiscount) for (const type of (behavior.constructionDiscount.fleetsOnly ? ["fleet"] : ["character","fleet","group","enhancement","location","agenda"]) as CardType[]) addType(into,type);
  if (behavior?.group?.sponsorEnhancements) for (const type of ["enhancement","character","fleet","group"] as CardType[]) addType(into,type);
  if (["owner:40","owner:604"].includes(card.id)) addType(into,"conflict");
  if (["owner:363","owner:768","owner:293","owner:1119"].includes(card.id)) addType(into,"character");
  if(behavior?.enhancement?.sponsorPsiCorpsWithDestiny || behavior?.group?.sponsorAsInnerCircle)for(const type of ["character","fleet","group","location","enhancement","agenda"] as CardType[])addType(into,type);
  if(behavior?.enhancement?.sponsorForeignGroups)addType(into,"group");
  if(behavior?.enhancement?.ambassadorRaceSponsorship || behavior?.character?.directInfluenceRatingBonus)addType(into,"character");
  if(behavior?.enhancement?.characterTraitAura)addType(into,"character");
  if(behavior?.enhancement?.suppressDuplicateAgendaPower || behavior?.enhancement?.halveHostAgendaPower)addType(into,"agenda");
  if(behavior?.enhancement?.suspendFreeTradeAtTension!==undefined){addType(into,"location");addType(into,"event");}
  if(behavior?.enhancement?.shadowWarThresholdPerBabylon)addType(into,"enhancement");
  if (card.id==="owner:1485") addType(into,"fleet");
  if (["owner:217","owner:662","owner:910","owner:972"].includes(card.id)) addType(into,"character");
  if (card.id==="owner:1039") addType(into,"fleet");
  if (["owner:472","owner:473","owner:474","owner:475","owner:732"].includes(card.id)) addType(into,"fleet");
  if (card.id==="owner:14") addType(into,"character");
  if (card.id==="owner:1425") addType(into,"character");
  if (card.id==="owner:1385") for(const type of ["character","fleet","group","location","enhancement","event","aftermath","conflict","contingency","agenda"] as CardType[])addType(into,type);
  if (["owner:13","owner:19","owner:237","owner:1363","owner:1658"].includes(card.id)) {addType(into,"character");addType(into,"fleet");}
  if(["owner:29","owner:458","owner:1191","owner:1366","owner:1487","owner:1572"].includes(card.id))return ["character","fleet"];
  if(card.id==="owner:190")return [];
  if(card.id==="owner:283")return ["location","agenda","conflict"];
  if(card.id==="owner:687")return ["character","contingency","conflict"];
  if(card.id==="owner:1083")return ["character","conflict"];
  if(card.id==="owner:1140")return ["fleet"];
  if(card.id==="owner:142")return ["character","fleet"];
  if(["owner:788","owner:1215","owner:1274","owner:1575"].includes(card.id))return ["character"];
  if (["owner:12","owner:18","owner:1097","owner:1219","owner:1499"].includes(card.id)) { addType(into,"character"); addType(into,"conflict"); }
  if (["owner:1097","owner:1499"].includes(card.id)) { addType(into,"fleet"); addType(into,"location"); }
  if (card.id === "owner:12") for (const type of ["agenda","aftermath","enhancement","event","fleet","group","location","contingency"] as CardType[]) addType(into,type);
  if (card.id === "owner:34") { addType(into,"character"); addType(into,"conflict"); }
  if (["owner:124","owner:170","owner:976","owner:990","owner:1090"].includes(card.id)) { addType(into,"character"); addType(into,"conflict"); if(card.id==="owner:124")addType(into,"fleet"); }
  if (["owner:248", "owner:595", "owner:620", "owner:932", "owner:1424"].includes(card.id)) { addType(into, "fleet"); addType(into, "conflict"); if (["owner:248", "owner:595", "owner:620"].includes(card.id)) addType(into, "character"); }

  const selection = behavior?.event?.selection;
  if (selection === "same-conflict-fleets") { addType(into, "fleet"); addType(into, "conflict"); }
  if (selection === "weapons") addType(into, "enhancement");
  if (selection === "newly-sponsored" || selection === "severe-damage") for (const type of ["character", "fleet", "location", "group", "enhancement", "agenda", "aftermath", "conflict", "contingency"] as const) addType(into, type);

  if (["owner:104","owner:467","owner:1181","owner:1255","owner:324"].includes(card.id)) { for(const type of ["character","fleet","enhancement","group","location","agenda"] as const) addType(into,type); if(card.id==="owner:324")addType(into,"conflict"); }
  if (["owner:496","owner:964","owner:965","owner:967","owner:251"].includes(card.id)) { addType(into,"character"); addType(into,"fleet"); for (const type of ["enhancement","group","location","agenda"] as const) addType(into,type); }
  if(card.id === "owner:251") addType(into,"aftermath");
  const ready=behavior?.event?.readyAction ?? behavior?.character?.activated?.readyAction ?? behavior?.location?.activated?.readyAction;
  if(ready){
    if(card.id==="owner:593"){addType(into,"fleet");addType(into,"location");}
    else if(card.id==="owner:1299")addType(into,"group");
    else {addType(into,"character");addType(into,"fleet");addType(into,"aftermath");}
  }
  if (behavior?.event?.chooseInfluence && ["draw-return","return-half","reveal-agendas"].includes(behavior.event.chooseInfluence)) for (const type of ["character","fleet","location","group","enhancement","agenda","event","contingency","conflict","aftermath"] as const) addType(into,type);
  if (!behavior) {
    // Vanilla bodies still sit in attack/participation pipelines for their own type.
    if (card.primaryType === "character" || card.primaryType === "fleet") {
      // No cross-type expansion required for pure vanilla.
      return [];
    }
    return [];
  }

  if(behavior.character?.damageProtection){addType(into,behavior.character.damageProtection.kind==="redirect-to-led-fleet"?"fleet":"character");}
  if(behavior.character?.sponsorGroupTraitDiscount)addType(into,"group");
  if(behavior.group?.countedCharacterAuras || behavior.group?.psiPerMarkAura || behavior.group?.readyDamageOtherRaceWithBasePsi || behavior.group?.sponsorByTraitDiscount || behavior.group?.opposingCharacterBonusAgainstMarkedSupporter)addType(into,"character");
  if(behavior.group?.opposingCharacterBonusAgainstMarkedSupporter)addType(into,"conflict");
  if (behavior.character?.activated?.ops.some(op => op.op === "damagePerTargetDoomAndLostAftermath")) addType(into, "aftermath");
  if (behavior.event?.variableInfluence || behavior.character?.activated?.variableInfluence) addType(into, "aftermath");
  if (behavior.event?.ops.some(op => op.op === "inspectCards" || op.op === "drawThenDiscardDrawn")) for (const type of ["character", "fleet", "group", "event", "enhancement", "aftermath", "agenda", "contingency", "conflict", "location"] as CardType[]) addType(into, type);
  if(behavior.character?.specialAttack || behavior.character?.cannotAttackPsiCorps)addType(into,"character");
  if (behavior.character?.innerCircleAbilityAura) addType(into, "character");
  if (behavior.character?.sponsorAsRaceFactionCount || behavior.character?.activated?.requireLeadingFleet) addType(into, "fleet");
  if (behavior.character?.activated?.ops.some(op => op.op === "turnRule")) addType(into, "character");
  if (behavior.event?.ops.some(op => op.op === "raceDrink" || op.op === "boostCharactersPerDestiny" || op.op === "grantChaosPerTargetMarks") || behavior.event?.chooseDoomDestinyConversion || behavior.event?.ambassadorDestinyConversion) addType(into, "character");
  if (behavior.location?.activated) { typesFromTarget(behavior.location.activated.target, into); typesFromOps(behavior.location.activated.ops, into); }
  if (behavior.aftermath?.requireOwnMultipleNeutralizedInConflict || behavior.aftermath?.requireBabylon4Conflict || behavior.aftermath?.requireTargetSupportedElderConflict) addType(into, "conflict");
  if (behavior.aftermath?.requireShadowWarAndNoElderMarks) for (const type of ["character", "fleet", "group", "enhancement", "agenda"] as CardType[]) addType(into, type);
  if (behavior.enhancement?.shadowRequirementUnrestSurcharge || behavior.enhancement?.paidDrawCost === "hand-groups-of-four") for (const type of ["character", "fleet", "group", "event", "enhancement", "aftermath", "agenda", "contingency", "conflict", "location"] as CardType[]) addType(into, type);
  if (behavior.enhancement?.globalPowerPenaltyUnrestMinusOne) addType(into, "agenda");
  if (behavior.enhancement?.requiresConflictWinToCheckVictory) addType(into, "conflict");
  typesFromOps(behavior.enhancement?.onSponsored, into);
  if (behavior.location?.halveEnhancementSponsorCost) addType(into, "enhancement");
  if (behavior.location?.controlledFleetMilitaryOnDefense) { addType(into, "fleet"); addType(into, "conflict"); }
  if (behavior.location?.activated?.requireAmbassadorSupporting) addType(into, "character");
  const turnRule = behavior.event?.ops.find(op => op.op === "turnRule");
  if (turnRule?.op === "turnRule") {
    if (turnRule.kind === "ignore-aftermath-outcome") addType(into, "aftermath");
    else for (const type of ["event", "character", "fleet", "group", "agenda", "conflict", "enhancement"] as const) addType(into, type);
  }
  const handOp = behavior.event?.ops.find(op => op.op === "discardHandTypeOrShow");
  if (handOp?.op === "discardHandTypeOrShow") addType(into, handOp.cardType);
  if (behavior.event?.variableInfluence?.kind === "discardHand") addType(into, behavior.event.variableInfluence.cardType);
  if (behavior.event?.rotateAmbassadorAndTrait || behavior.event?.rotateControlledTrait) addType(into, "character");
  if (behavior.event?.ops.some(op => op.op === "suppressTextUntilEot")) addType(into, "conflict");
  if (behavior.event?.ops.some(op => op.op === "damageCharactersWithTrait")) addType(into, "character");
  if (behavior.event) {
    typesFromTarget(behavior.event.target, into);
    typesFromOps(behavior.event.ops, into);
  }
  if (behavior.aftermath) {
    typesFromTarget(behavior.aftermath.target, into);
    typesFromOps(behavior.aftermath.ops, into);
    if (behavior.aftermath.needsParticipant) {
      addType(into, "character");
      addType(into, "fleet");
    }
  }
  if (behavior.character?.enhancementUniversalRace || behavior.character?.enhancementOnSelfDiscount) addType(into, "enhancement");
  if (behavior.character?.ownEventOnSelfDiscount) addType(into, "event");
  if (behavior.character?.attackBonusPerTeepNeutralizedThisTurn) addType(into, "character");
  if (behavior.character?.firstStrike || behavior.character?.cannotBeAttackedByDoomCharacters || behavior.character?.onParticipateAmbassadorDamagePerDoom) addType(into, "character");
  if (behavior.character?.onParticipateAmbassadorDamagePerDoom) addType(into, "fleet");
  if (behavior.fleet?.firstStrike || behavior.fleet?.attackBonusPerOtherFleetNeutralizedThisTurn) { addType(into, "fleet"); addType(into, "character"); addType(into, "enhancement"); }
  if (behavior.enhancement?.requireSponsorTrait || behavior.enhancement?.factionBuildLimit !== undefined || behavior.agenda?.controlledCharactersAbilityBonus) addType(into, "character");
  if (behavior.enhancement?.sponsorMarksRequired) for (const type of ["character", "fleet", "group", "location", "enhancement", "agenda"] as const) addType(into, type);
  if (behavior.agenda?.powerPerBabylonInfluence) addType(into, "enhancement");
  if (behavior.group?.ambassadorGrantsPrintedMarks) addType(into, "character");
  const activated = behavior.group?.activated ?? behavior.character?.activated ?? behavior.location?.activated;
  if (activated?.targetParticipatingConflictType) addType(into, "conflict");
  if (activated?.target === "any-in-play") for (const type of ["character", "fleet", "group", "enhancement", "aftermath", "agenda", "contingency", "conflict", "location"] as const) addType(into, type);
  if (behavior.fleet?.activated?.sustainedBoost) { addType(into, "fleet"); addType(into, "conflict"); addType(into, "character"); }
  if (behavior.fleet?.sponsorDiscountPerControlledTrait) addType(into, "character");
  if (behavior.fleet?.discountPerInnerCircleSpecies) addType(into, "character");
  if (behavior.fleet?.freeSmallDrakhRepair) addType(into, "fleet");
  if (behavior.event?.requireAllMajorAgendasBeforeShadowWar) addType(into, "agenda");
  if (behavior.event?.controlledFleetMilitaryPerUnrest !== undefined) { addType(into, "fleet"); addType(into, "character"); }
  if(behavior.character?.activated?.sustainedBoost?.kind==="suppressStrife")addType(into,"character");
  else if (behavior.character?.activated?.sustainedBoost || behavior.group?.activated?.sustainedBoost || behavior.location?.activated?.sustainedBoost) { addType(into, "character"); addType(into, "aftermath"); }
  if (behavior.character) {
    const activatedList = [
      ...(behavior.character.activated ? [behavior.character.activated] : []),
      ...(behavior.character.activatedChoices ?? []),
    ];
    for (const activated of activatedList) {
      typesFromTarget(activated.target, into);
      typesFromOps(activated.ops, into);
    }
    if (behavior.character.openControlBid) addType(into, "character");
    typesFromOps(behavior.character.onSponsored, into);
    if (behavior.character.cannotAttack || behavior.character.cannotBeAttacked) {
      // Attack pipeline peers: other characters and fleets that can be conflict participants.
      addType(into, "character");
      addType(into, "fleet");
    }
  }
  typesFromOps(behavior.group?.onSponsored, into);
  if (behavior.group?.activated) {
    typesFromTarget(behavior.group.activated.target, into);
    typesFromOps(behavior.group.activated.ops, into);
  }
  if (behavior.enhancement?.factionCost) {
    const effect = behavior.enhancement.factionCost;
    if (effect.cardType === "fleet-or-leader") { addType(into, "fleet"); addType(into, "character"); }
    else addType(into, effect.cardType);
    if (effect.perFactionMarks) for (const type of ["character", "fleet", "group", "enhancement", "location", "agenda"] as const) addType(into, type);
  }
  if (behavior.enhancement) {
    if (behavior.enhancement.attachTo === "fleet") addType(into, "fleet");
    if (behavior.enhancement.attachTo === "character") addType(into, "character");
    if (behavior.enhancement.attachTo === "location") addType(into, "location");
    if (behavior.enhancement.researchStationDiscount) addType(into, "enhancement");
    if (behavior.enhancement.blocksStandardVictoryAtUnrest !== undefined) addType(into, "agenda");
    if (behavior.enhancement.activated) {
      typesFromTarget(behavior.enhancement.activated.target, into);
      typesFromOps(behavior.enhancement.activated.ops, into);
    }
    if (behavior.enhancement.squadron) addType(into, "fleet");
  }
  if (behavior.fleet?.activated) {
    typesFromTarget(behavior.fleet.activated.target, into);
    typesFromOps(behavior.fleet.activated.ops, into);
  }
  if (behavior.fleet?.participationUsingMilitary || behavior.fleet?.militaryIfNamedInPlay) addType(into, "fleet");
  if (behavior.fleet?.sponsorRequireIsaOrVorlonMarks) addType(into, "character");
  if (behavior.fleet?.cannotAttack || behavior.fleet?.homeDefenseOnly) {
    addType(into, "character");
    addType(into, "fleet");
  }
  if (behavior.character?.afterSurvivingAttackAbility || behavior.character?.extraSevereOnNeutralization || behavior.character?.attackerUnrestOnAttacked || behavior.character?.maxDamageWhenAttackedExceptPsi) addType(into, "character");
  if (behavior.fleet?.extraDamageWhenAttackedPerLeaderMarks) { addType(into, "fleet"); addType(into, "character"); }
  if (behavior.character?.sponsorDiscountPerFactionMark) {
    for (const type of ["character", "fleet", "group", "location", "enhancement", "agenda"] as const) addType(into, type);
  }
  if (behavior.fleet?.readyDamageIfDamaged) addType(into, "fleet");
  if (behavior.character?.supportOwnConflictRequiresPriorCharacter || behavior.character?.onInitiateAutomaticSupport || behavior.character?.readyCharacterAbilityAura) addType(into, "character");
  if (behavior.character?.onInitiateAutomaticSupport) addType(into, "conflict");
  if (behavior.fleet?.participationRequiresPriorFleetSameRole) addType(into, "fleet");
  if (behavior.character?.racePowerPenaltyPerFactionMarks) for (const type of ["character", "fleet", "location", "group", "enhancement", "agenda", "event", "conflict", "contingency", "aftermath"] as const) addType(into, type);
  if (behavior.character?.cannotSustainLeadingDamagedFleet) addType(into, "fleet");
  if (behavior.character?.cannotHostContingency) addType(into, "contingency");
  if (behavior.character?.ignoresDamageAbilityReduction || behavior.character?.participationRequiresOwnOrTargetedConflict) {
    addType(into, "character");
  }
  if (behavior.character?.abilityConversions || behavior.character?.doubleAbilityWhile || behavior.character?.activated?.ops.some(op => op.op === "grantAbilityConversion")) { addType(into, "character"); addType(into, "conflict"); }
  if (behavior.character?.onSponsoredLoyaltyToController || behavior.character?.ledFleetParticipationUsingMilitary) { addType(into, "character"); addType(into, "fleet"); addType(into, "conflict"); }
  if (behavior.character?.discardIfShadowWarOrControllerMarks) for (const type of ["character","fleet","location","group","enhancement","agenda","aftermath","contingency","event","conflict"] as const) addType(into,type);
  if (behavior.character?.useHalfAbilityAs) {
    addType(into, "character");
    addType(into, "conflict");
  }
  if (behavior.event?.requireLeadingFleet) {
    addType(into, "character");
    addType(into, "fleet");
  }
  if (behavior.character?.abilityPerInnerCircle || behavior.character?.cannotAttackMundaneRace) addType(into, "character");
  if (behavior.character?.abilityPerMarksInPlay) {
    for (const type of ["character", "fleet", "group", "enhancement", "agenda", "location"] as const) addType(into, type);
  }
  if (behavior.character?.abilityWhile) {
    addType(into, "character");
    addType(into, "fleet");
  }
  if (behavior.character?.optionalHalfDamageAttackedFleetRace) {
    addType(into, "fleet");
  }
  if (behavior.group?.abilityAura) {
    addType(into, "character");
  }
  if (behavior.group?.sponsorDiscountLeadershipCharacters || behavior.group?.controlledCharactersAttackDamageResist) {
    addType(into, "character");
  }
  if (behavior.fleet?.sponsorRequireTensionTowardOtherRace !== undefined) {
    addType(into, "fleet");
  }
  if (behavior.aftermath?.hostAbilityWhile || behavior.aftermath?.remainsInPlay) {
    addType(into, "character");
  }
  if (behavior.fleet?.attackDamageResistPerEnhancement) {
    addType(into, "enhancement");
  }
  if (behavior.fleet?.whileReadyBlocksOtherRacialFleets) {
    addType(into, "fleet");
  }
  if (behavior.aftermath?.boostAbilityUsedInConflict || behavior.aftermath?.hostPromoteDiscount) {
    addType(into, "character");
  }
  if (behavior.aftermath?.hostLedFleetsCannotAttack || behavior.aftermath?.hostLedFleetsBlockedInControllerInitiated) {
    addType(into, "fleet");
    addType(into, "character");
  }
  if (behavior.aftermath?.hostReadyInfluenceCost) {
    addType(into, "character");
  }
  if (
    behavior.aftermath?.hostZeroHighestAbility ||
    behavior.aftermath?.hostExtraApplyPerLoyalLocation ||
    behavior.aftermath?.requireTargetHomeFactionAmbassador ||
    behavior.aftermath?.requireTargetFactionUnrest ||
    behavior.aftermath?.hostFactionMustRotateIcToInitiate ||
    behavior.aftermath?.requireInitiatorGainedInfluenceFromConflict
  ) {
    addType(into, "character");
    if (behavior.aftermath?.hostExtraApplyPerLoyalLocation) addType(into, "location");
  }
  if (behavior.aftermath?.hostRepairMaxPerTurn || behavior.aftermath?.requireTargetDamageAtLeastHalfMilitary) {
    addType(into, "fleet");
  }
  if (behavior.aftermath?.ops.some((op) => op.op === "rescueNeutralizedFleetLeader")) {
    addType(into, "fleet");
    addType(into, "character");
  }
  if (behavior.aftermath?.target === "any-inner-circle") {
    addType(into, "character");
  }
  if (behavior.enhancement?.hostHalfDamageWhenAttacked || behavior.enhancement?.controlledFleetsMilitaryWhile) {
    addType(into, "fleet");
  }
  if (behavior.location?.characterSponsorDiscount || behavior.location?.promotionDiscount || behavior.group?.promotionIgnoreInnerCircleTrait) addType(into, "character");
  if (behavior.group?.sponsorMarksRequired) for (const type of ["character", "fleet", "group", "location", "enhancement", "agenda"] as const) addType(into, type);
  if (behavior.group?.characterAbilityAuras) { addType(into, "character"); if (behavior.group.characterAbilityAuras.some(aura => aura.whileControllerTargetOfWar)) addType(into, "conflict"); }
  if (behavior.group?.sponsorDiscountRaceFleetOrLeader) { addType(into, "fleet"); addType(into, "character"); }
  if (behavior.group?.automaticOppositionWhenControllerTargeted) for (const type of ["character", "fleet", "group", "enhancement", "agenda", "location", "conflict", "aftermath", "contingency"] as const) addType(into, type);
  if (behavior.group?.sponsorDiscountTrait) for (const type of ["character", "fleet", "group", "enhancement", "agenda", "location"] as const) addType(into, type);
  if (behavior.location?.rotateForConflictInfluenceBonus) addType(into, "conflict");
  if (behavior.location?.opposeControllerFactionOrCards) {
    addType(into, "fleet");
    addType(into, "character");
  }
  if (behavior.enhancement?.sponsorshipDiscount?.perRotatedInnerCircle || behavior.enhancement?.sponsorshipDiscount?.mediaTraitAmount) for (const type of ["character","fleet","location","enhancement","agenda","group"] as const) addType(into,type);
  if (behavior.conflict) {
    if(behavior.conflict.timeJump)addType(into,"conflict");
    addType(into, "character");
    addType(into, "fleet");
    if (behavior.conflict.targetLocation || behavior.enhancement?.factionMilitaryAura?.recipients === "location") addType(into, "location");
    if (behavior.enhancement?.factionMilitaryAura?.recipients === "fleet" || behavior.enhancement?.raceFleetDamage) addType(into, "fleet");
    if (behavior.conflict.targetFleet) addType(into, "fleet");
    if (behavior.conflict.targetCharacter) addType(into, "character");
    if (behavior.conflict.targetAgenda || behavior.conflict.targetFaction?.requireMajorAgenda) addType(into, "agenda");
    if (behavior.conflict.targetDiscardCharacter) addType(into, "character");
    if (behavior.conflict.targetAnyInPlay) {
      addType(into, "character");
      addType(into, "agenda");
      addType(into, "fleet");
    }
  }
  if (behavior.aftermath?.hostFactionLeadRequiresHighestReadyLeadership) {
    addType(into, "character");
    addType(into, "fleet");
  }
  if (behavior.aftermath?.requireTargetLostFleetInConflict) {
    addType(into, "fleet");
    addType(into, "character");
  }
  if (behavior.enhancement?.controlledCharactersAttackDamageResist) {
    addType(into, "character");
  }
  if (behavior.enhancement?.blankHostWhileAttached) {
    addType(into, "character");
    addType(into, "agenda");
  }
  if (behavior.fleet?.openControlBid || behavior.fleet?.sponsorAnyFaction) {
    addType(into, "fleet");
  }
  if (behavior.contingency) {
    typesFromOps(behavior.contingency.ops, into);
    addType(into, behavior.contingency.attachTo === "fleet" ? "fleet" : "character");
    if (behavior.contingency.requireHostWithoutWeapon) addType(into, "enhancement");
  }
  if ((behavior.enhancement?.attachTo === "any-in-play" && !behavior.enhancement.requireHostType && !behavior.enhancement.requireHostTypes) || behavior.enhancement?.protectHostFromOtherEvents) for (const type of ["character", "fleet", "group", "location", "enhancement", "agenda", "conflict", "event"] as CardType[]) addType(into, type);
  if (behavior.enhancement?.hostAttackResistPerInnerCircleTrait || behavior.enhancement?.requireHostAmbassadorRace) addType(into, "character");
  if (behavior.enhancement?.restoreCapturedLocationText) addType(into, "location");
  if(behavior.character?.activated?.conflictInitiatorMarks){for(const type of ["character","agenda","enhancement","conflict"] as CardType[])addType(into,type);}
  if(behavior.character?.activated?.requireTargetEventInfluenceGain){addType(into,"event");addType(into,"character");}
  if(behavior.character?.activated?.ops.some(op=>op.op==="grantChaosPerRaceInfluence")){for(const type of ["character","location","group"] as CardType[])addType(into,type);}
  if(behavior.enhancement?.participantCapAtUnrest || behavior.event?.requireConflictTargetCharacter || behavior.event?.ops.some(op=>["withdrawParticipation","banParticipationAbilityNextAction"].includes(op.op)) || behavior.character?.activated?.requireOpposingOwnConflict){for(const type of ["character","fleet","conflict","enhancement"] as CardType[])addType(into,type);}
  if(behavior.character?.participationAvoidPsiCorps || behavior.character?.combatConversionAgainstTeep || behavior.enhancement?.hostRace || behavior.enhancement?.hostControllerInfluence || behavior.enhancement?.opponentCharacterDamageBeforeAttack){for(const type of ["character","fleet","enhancement","conflict","group"] as CardType[])addType(into,type);}
  if (behavior.character?.assistantIfAmbassadorTrait || behavior.character?.blockNarnFleetLeaders || behavior.character?.allAbilitiesWhileConflictTrait || behavior.character?.activated?.conflictMustTargetController || behavior.character?.activated?.ops.some(op=>op.op==="protectFleetLeader")) {addType(into,"character");addType(into,"fleet");addType(into,"conflict");}
  if(behavior.enhancement?.halfPsiOppositionForCharacterTarget){for(const type of ["character","fleet","conflict","enhancement","event","group"] as CardType[])addType(into,type);}
  if (behavior.enhancement?.hostAbilityRequiresReadySource || behavior.enhancement?.namedHostSponsorDiscount || behavior.enhancement?.activated?.targetAttachedHost) { addType(into,"fleet");addType(into,"character");addType(into,"enhancement");addType(into,"location"); }
  if (behavior.enhancement?.flagshipTransfer) { addType(into,"fleet"); addType(into,"character"); addType(into,"enhancement"); }
  if (behavior.enhancement?.blockFleetRepair) { addType(into, "fleet"); addType(into, "location"); }
  if (behavior.event?.ops.some(op => op.op === "conflictPolicy" && op.kind === "protect-aftermath")) { addType(into, "aftermath"); addType(into, "character"); addType(into, "fleet"); }
  if (behavior.event?.ops.some(op => op.op === "conflictPolicy" && ["exclude-neutral", "insufficient-support", "intrigue-opposition"].includes(op.kind))) { addType(into, "conflict"); addType(into, "character"); addType(into, "fleet"); }
  if (behavior.event?.ops.some(op => op.op === "conflictPolicy" && op.kind === "neutral-sponsor-cost")) addType(into, "character");
  if (behavior.enhancement?.oppositionPerTargetUnrest || behavior.enhancement?.unrestOnTargetConflictOutcome) addType(into, "conflict");
  if (behavior.enhancement?.unrestOnTargetForeignCharacterSponsor || behavior.enhancement?.hostMarkWhileParticipatingUsing || behavior.enhancement?.hostAbilityWhenFactionTargeted) addType(into, "character");
  if (behavior.enhancement?.hostMarkWhileParticipatingUsing || behavior.enhancement?.hostAbilityWhenFactionTargeted) addType(into, "conflict");
  if (behavior.enhancement?.forbidOwnLocationRotationAtUnrest !== undefined) addType(into, "location");
  if (behavior.event?.rotateControlledCharacter) addType(into, "character");
  if(behavior.event?.damageEvent==="fireball")addType(into,"fleet");
  if(behavior.event?.damageEvent==="tactical-nuke")addType(into,"character");
  if (behavior.character?.sponsorNamedWithoutRotation) addType(into, "character");
  if (behavior.character?.onFirstWeaponGainStrife || behavior.character?.cannotGainMarks) { addType(into, "enhancement"); addType(into, "event"); }
  if (behavior.character?.doubleContributionWhileSupportingTraitAtResolution) { addType(into, "conflict"); addType(into, "character"); addType(into, "agenda"); }
  if (behavior.character?.abilityPerBabylonInfluence) addType(into, "enhancement");
  if (behavior.character?.countedAbilityModifiers?.length || behavior.character?.attackModifiers) addType(into, "character");
  if (behavior.character?.attackModifiers?.ability) addType(into, "fleet");
  if (behavior.agenda?.characterDiscountPerAmbassadorMark || behavior.agenda?.powerPerInnerCircleRace) addType(into, "character");
  if (behavior.agenda?.powerPerReadyFleetUnmodifiedAbove !== undefined || behavior.agenda?.fleetMilitaryWhenControllerTargeted) addType(into, "fleet");
  if (behavior.agenda?.fleetMilitaryWhenControllerTargeted) addType(into, "conflict");
  if (behavior.agenda) {
    if (behavior.agenda.characterEntryWithoutRotation || behavior.agenda.characterDiscountAtMost || behavior.agenda.sponsorCharacterAbilityThreshold || behavior.agenda.powerPerReadyCharacterAbilityThreshold) addType(into, "character");
    if (behavior.agenda.fleetDiscountWhenNone) addType(into, "fleet");
    if (behavior.agenda.sponsorWithoutRotation) addType(into, "agenda");
    if (behavior.agenda.cycleHandCard) for (const type of ["character", "fleet", "group", "event", "enhancement", "aftermath", "agenda", "contingency", "conflict", "location"] as CardType[]) addType(into, type);
    typesFromOps(behavior.agenda.onReveal, into);
  }

  // Do not expand against the card's own type solely because it is that type â€”
  // only when the mechanic targets or modifies peers of that type.
  return [...into].sort();
}

function mechanismKeysFor(behavior: Behavior | undefined, vanilla: boolean): string[] {
  if (vanilla || !behavior) return ["vanilla-body"];
  const keys = new Set<string>([`behavior:${behavior.id}`]);
  if(behavior.finalPaymentKind)keys.add(`final-payment:${behavior.finalPaymentKind}`);
  if(behavior.finalEventCopyKind)keys.add(`final-event-copy:${behavior.finalEventCopyKind}`);
  if(behavior.character?.foreignAction)keys.add(`foreign-character:${behavior.character.foreignAction}`);
  if(behavior.event?.foreignAction)keys.add(`foreign-character:${behavior.event.foreignAction}`);
  if(behavior.enhancement?.foreignAction)keys.add(`foreign-character:${behavior.enhancement.foreignAction}`);
  if(behavior.event?.finalTemporal)keys.add(`final-temporal:${behavior.event.finalTemporal}`);
  if(behavior.copyEntryKind)keys.add(`copy-entry:${behavior.copyEntryKind}`);
  if(behavior.character?.leadersWorldCharacter)keys.add(`leaders-worlds:${behavior.character.leadersWorldCharacter}`);
  if(behavior.group?.leadersWorldHive)keys.add("leaders-worlds:hive");
  if(behavior.agenda?.leadersWorldBurn)keys.add("leaders-worlds:burn");
  if(behavior.location?.leadersWorldRoam)keys.add("leaders-worlds:roam");
  if(behavior.enhancement?.leadersWorldBackroom)keys.add("leaders-worlds:backroom");
  if(behavior.event?.roundEvent)keys.add(`round-event:${behavior.event.roundEvent}`);
  if(behavior.character?.roundCharacter)keys.add(`round-character:${behavior.character.roundCharacter}`);
  if(behavior.event?.entryPromotionEvent)keys.add(`entry-promotion:${behavior.event.entryPromotionEvent}`);
  if(behavior.character?.entryPromotionPresident)keys.add("entry-promotion:president");
  if(behavior.character?.entryPromotionDelenn)keys.add("entry-promotion:delenn");
  if(behavior.group?.entryPromotionRumors)keys.add("entry-promotion:rumor");
  if(behavior.agenda?.agendaRoundPolicy)keys.add(`agenda-round:${behavior.agenda.agendaRoundPolicy}`);
  if(behavior.conflict?.recurringKind)keys.add(`recurring:${behavior.conflict.recurringKind}`);
  if(behavior.event?.selection==="three-are-one")keys.add("selection:three-are-one");
  if(behavior.conflict?.timeJump)keys.add("flag:timeJump");
  if(behavior.crusade)keys.add("flag:crusadeSetup");
  if(behavior.conflict?.inspectionVerdict || behavior.conflict?.exposedDeadline)keys.add("flag:inspectionVerdict");
  if(behavior.fleet?.unitedFleet)keys.add("flag:unitedFleet");
  if(behavior.group?.familyZathras)keys.add("flag:familyZathras");
  if(behavior.character?.entryDestinyTransfer)keys.add("flag:entryDestinyTransfer");

  if(behavior.enhancement?.hostTool)keys.add(`host-tool:${behavior.enhancement.hostTool}`);
  if(behavior.enhancement?.hostChosenNonzeroAbilityBonus)keys.add("flag:hostChosenNonzeroAbilityBonus");
  if(behavior.enhancement?.hostIntrigueAttackNextTurn)keys.add("flag:hostIntrigueAttackNextTurn");
  if(behavior.enhancement?.sponsoredElderLossChoice)keys.add("flag:sponsoredElderLossChoice");
  if(behavior.enhancement?.shadowWarThresholdAdjustment)keys.add("flag:shadowWarThresholdAdjustment");
  if(behavior.character?.damageProtection)keys.add("flag:damageProtection");
  if(behavior.character?.abilityUseOnlyToOppose)keys.add("flag:abilityUseOnlyToOppose");
  if (behavior?.event?.variableInfluence || behavior?.character?.activated?.variableInfluence) keys.add("flag:variableInfluence");
  const collect = (ops: readonly EffectOp[] | undefined) => {
    for (const op of ops ?? []) keys.add(`op:${op.op}`);
  };
  if (behavior.fleet?.activated?.sustainedBoost) keys.add("flag:fleetAid");
  if (behavior.fleet?.sponsorDiscountPerControlledTrait) keys.add("flag:sponsorDiscountPerControlledTrait");
  if (behavior.enhancement?.factionCost) keys.add("flag:factionCost");
  if (behavior.character?.activated?.sustainedBoost || behavior.group?.activated?.sustainedBoost || behavior.location?.activated?.sustainedBoost) keys.add("flag:sustainedBoost");
  if (behavior.event?.abilityTrade) keys.add("flag:abilityTrade");
  collect(behavior.event?.ops);
  collect(behavior.aftermath?.ops);
  collect(behavior.aftermath?.activated?.ops);
  for (const choice of behavior.aftermath?.activatedChoices ?? []) collect(choice.ops);
  collect(behavior.character?.onSponsored);
  collect(behavior.group?.onSponsored);
  collect(behavior.character?.activated?.ops);
  collect(behavior.fleet?.activated?.ops);
  collect(behavior.group?.activated?.ops);
  collect(behavior.enhancement?.activated?.ops);
  collect(behavior.agenda?.onReveal);
  collect(behavior.contingency?.ops);
  collect(behavior.conflict?.onWin);
  collect(behavior.conflict?.onLose);
  collect(behavior.conflict?.winMarginOps?.ops);
  if (behavior.conflict?.automaticSupportMarks) keys.add("flag:automaticSupportMarks");
  if (behavior.fleet?.sponsorModeChoice || behavior.character?.opposingMilitaryWithPsi || behavior.character?.onlyAttackedByTrait || behavior.fleet?.coParticipantFleetResistance || behavior.enhancement?.liftHomeDefenseRestriction) keys.add("contextual-participation");
  if (behavior.event?.selection) keys.add(`event-selection:${behavior.event.selection}`);
  if (behavior.conflict?.addTargetCurrentMilitaryToOpposition) keys.add("flag:targetCurrentMilitaryOpposition");
  if (behavior.character?.afterSurvivingAttackAbility) keys.add("flag:afterSurvivingAttackAbility");
  if (behavior.character?.extraSevereOnNeutralization) keys.add("flag:extraSevereOnNeutralization");
  if (behavior.character?.attackerUnrestOnAttacked) keys.add("flag:attackerUnrestOnAttacked");
  if (behavior.character?.maxDamageWhenAttackedExceptPsi) keys.add("flag:maxDamageWhenAttackedExceptPsi");
  if (behavior.fleet?.extraDamageWhenAttackedPerLeaderMarks) keys.add("flag:extraDamageWhenAttackedPerLeaderMarks");
  if (behavior.character?.sponsorDiscountPerFactionMark) keys.add("flag:sponsorDiscountPerFactionMark");
  if (behavior.character?.optionalSponsorDiscount) keys.add("flag:optionalSponsorDiscount");
  if(behavior.event?.modes)keys.add("flag:eventModes");
  if(behavior.event?.requiredDrawCards)keys.add("flag:requiredDrawCards");
  if(behavior.character?.selfTraitAbilityBonus)keys.add("flag:selfTraitAbilityBonus");
  if(behavior.enhancement?.globalPaidDrawAction)keys.add("flag:globalPaidDrawAction");
  if(behavior.group?.firstFreeDrawTypeGuess)keys.add("flag:firstFreeDrawTypeGuess");
  if(behavior.event?.fleetSponsorByRace)keys.add("flag:fleetSponsorByRace");
  if(behavior.character?.ownChaosEnhancementDiscount)keys.add("flag:ownChaosEnhancementDiscount");
  if(behavior.character?.sponsoredCharacterEnhancementsIrrevocable)keys.add("flag:sponsoredIrrevocable");
  if(behavior.character?.costDiscountFromHighestRacePsi)keys.add("flag:highestRacePsiCost");
  if(behavior.group?.readyNeutralTeepDiscount)keys.add("flag:readyNeutralTeepCost");
  if(behavior.group?.discardIfControllerHasCharacterTrait)keys.add("flag:continuousTraitDiscard");
  if(behavior.location?.optionalSponsorDiscountPerNamedCard)keys.add("flag:jointLocationSponsorDiscount");
  if (behavior.event?.sponsorAction) keys.add(`flag:sponsorAction:${behavior.event.sponsorAction}`);
  if (behavior.character?.sponsorDiscountOwnUnrestRace) keys.add("flag:sponsorDiscountOwnUnrestRace");
  if (behavior.fleet?.readyDamageIfDamaged) keys.add("flag:readyDamageIfDamaged");
  if (behavior.character?.supportOwnConflictRequiresPriorCharacter) keys.add("flag:priorCharacterSupport");
  if (behavior.character?.onInitiateAutomaticSupport) keys.add("flag:initiationAutomaticSupport");
  if (behavior.character?.readyCharacterAbilityAura) keys.add("flag:readyCharacterAbilityAura");
  if (behavior.character?.racePowerPenaltyPerFactionMarks) keys.add("flag:racePowerPenaltyPerFactionMarks");
  if (behavior.fleet?.participationRequiresPriorFleetSameRole) keys.add("flag:priorFleetSameRole");
  if (behavior.character?.cannotSustainLeadingDamagedFleet) keys.add("flag:cannotSustainLeadingDamagedFleet");
  if (behavior.character?.cannotHostContingency) keys.add("flag:cannotHostContingency");
  if (behavior.character?.buildInfluenceBonusAtMost !== undefined) keys.add("flag:buildInfluenceBonusAtMost");
  if (behavior.character?.activated?.rotateTargetAndPurgeMark) keys.add("flag:rotateTargetAndPurgeMark");
  if (behavior.character?.activated?.requireRecentUnrestIncrease) keys.add("flag:recentUnrestIncrease");
  if (behavior.character?.cannotAttack) keys.add("flag:cannotAttack");
  if (behavior.character?.cannotBeAttacked) keys.add("flag:cannotBeAttacked");
  if (behavior.character?.cannotPromote) keys.add("flag:cannotPromote");
  if (behavior.character?.attackDamageResist) keys.add("flag:attackDamageResist");
  if (behavior.character?.ledFleetAttackDamageResist) keys.add("flag:ledFleetAttackDamageResist");
  if (behavior.fleet?.cannotAttack) keys.add("flag:fleetCannotAttack");
  if (behavior.fleet?.homeDefenseOnly) keys.add("flag:homeDefenseOnly");
  if (behavior.fleet?.halfDamageWhenAttacked) keys.add("flag:fleetHalfDamage");
  if (behavior.fleet?.attackDamageResist) keys.add("flag:fleetAttackDamageResist");
  if (behavior.fleet?.sponsorAnyRaceAtDoubleCost) keys.add("flag:sponsorAnyRaceAtDoubleCost");
  if (behavior.character?.abilityWhile) keys.add("flag:abilityWhile");
  if (behavior.enhancement?.hostAttackDamageReduction) keys.add("flag:hostAttackDamageReduction");
  if (behavior.enhancement?.hostAbility) keys.add("flag:hostAbility");
  if (behavior.enhancement?.hostHalfDamageWhenAttacked) keys.add("flag:hostHalfDamage");
  if (behavior.enhancement?.controlledFleetsMilitaryWhile) keys.add("flag:controlledFleetsMilitaryWhile");
  if (behavior.enhancement?.babylonInfluenceWhileInPlay) keys.add("flag:babylonInfluenceWhileInPlay");
  if (behavior.enhancement?.exclusiveWeapon) keys.add("flag:exclusiveWeapon");
  if (behavior.enhancement?.requireHostPsiGreaterThan !== undefined) keys.add("flag:requireHostPsiGreaterThan");
  if (behavior.enhancement?.requireLinkedLocation) keys.add("flag:requireLinkedLocation");
  if (behavior.enhancement?.hostCannotLeadFleets) keys.add("flag:hostCannotLeadFleets");
  if (behavior.location?.characterSponsorDiscount) keys.add("flag:locationCharacterCost");
  if (behavior.location?.promotionDiscount) keys.add("flag:locationPromotionCost");
  if (behavior.group?.promotionIgnoreInnerCircleTrait) keys.add("flag:traitPromotionCount");
  if (behavior.group?.initiativeInfluenceBonus) keys.add("flag:initiativeInfluence");
  if (behavior.group?.characterAbilityAuras) keys.add("flag:groupCharacterAuras");
  if (behavior.group?.onSponsored) keys.add("flag:groupOnSponsored");
  if(behavior.group?.sponsorPromotionUnionDiscount)keys.add("flag:sponsorPromotionUnionDiscount");
  if(behavior.group?.additionalInfluencePerCharacterTrait)keys.add("flag:populationAllowance");
  if(behavior.group?.requireSponsorTrait)keys.add("flag:groupSponsorTrait");
  if(behavior.group?.ambassadorAbilityBonus)keys.add("flag:groupAmbassadorAbility");
  for(const activation of [behavior.group?.activated,...(behavior.group?.activatedChoices??[])]){if(activation?.readyCharacterSelection)keys.add("flag:paidCharacterSelection");if(activation?.recoverNamedDiscard)keys.add("flag:namedDiscardService");if(activation?.blankParticipantWeapons)keys.add("flag:participantWeaponSnapshot");if(activation?.targetPassedSinceLastAction)keys.add("flag:passHistoryService");}
  if (behavior.group?.automaticOppositionWhenControllerTargeted) keys.add("flag:controllerAutomaticOpposition");
  if (behavior.group?.sponsorDiscountRaceFleetOrLeader) keys.add("flag:raceFleetOrLeaderCost");
  if (behavior.group?.sponsorDiscountTrait) keys.add("flag:sponsorDiscountTrait");
  if (behavior.location?.rotateForConflictInfluenceBonus) keys.add("flag:homeworldConflictInfluence");
  if (behavior.location?.opposeControllerFactionOrCards) keys.add("flag:locationOpposeController");
  if (behavior.character?.abilityWhile?.whileAtWar) keys.add("flag:abilityWhileAtWar");
  if (behavior.character?.abilityWhile?.selfIsConflictTarget) keys.add("flag:abilityWhileSelfTarget");
  if(behavior.discardRecoveryActions)keys.add("flag:discardRecoveryActions");
  if (behavior.character?.sponsorAsNeutral) keys.add("flag:sponsorAsNeutral");
  if (behavior.character?.forbidSponsorRaces) keys.add("flag:forbidSponsorRaces");
  if(behavior.character?.healingInfluencePerDamage)keys.add("flag:healingInfluencePerDamage");
  if(behavior.enhancement?.elderMarkVictoryThreshold)keys.add("flag:elderMarkVictory");
  if(behavior.agenda?.ambassadorMarks)keys.add("flag:agendaBestowedMarks");
  if(behavior.agenda?.powerFromFactionMarks)keys.add("flag:transcendentMarkPower");
  if(behavior.agenda?.ignoreInfluenceOnlyPower)keys.add("flag:ignoreInfluenceOnlyPower");
  if(behavior.agenda?.victoryUniqueHighestPower)keys.add("flag:uniqueHighestMajorVictory");
  if(behavior.agenda?.sponsorMinimumInfluence)keys.add("flag:agendaInfluenceAdmission");
  if(behavior.agenda?.powerPerFactionMark)keys.add("flag:factionMarkPower");
  if(behavior.agenda?.powerPerForeignLostAftermath)keys.add("flag:foreignLostPower");
  if(behavior.agenda?.activatedChoices)keys.add("flag:agendaActivatedChoices");
  if(behavior.agenda?.shadowRequiredPlayDiscount)keys.add("flag:markRequiredPlayDiscount");
  if(behavior.agenda?.powerFromSameRaceInfluenceGap)keys.add("flag:racialInfluenceGapPower");
  if(behavior.agenda?.sameRaceForeignConflictOpposition)keys.add("flag:racialOpposition");
  if(behavior.agenda?.warConflictRaceAtFive)keys.add("flag:reciprocalWarConflictPermission");
  if(behavior.character?.psiCorpsFactionIdentity)keys.add("flag:contextualCorpsIdentity");
  if(behavior.character?.doubleAbilitiesWhenTargetParticipant)keys.add("flag:targetParticipantDoubling");
  if(behavior.character?.normalSponsorBy)keys.add("flag:normalSponsorBy");
  if(behavior.character?.markPerOtherControlledTrait)keys.add("flag:countedTraitMark");
  if(behavior.character?.freePromotionByLocation)keys.add("flag:locationPaidPromotion");
  if(behavior.contingency?.attackFollowup)keys.add("flag:attackFollowup:"+behavior.contingency.attackFollowup);
  if(behavior.contingency?.actionReveal)keys.add("flag:contingencyAction:"+behavior.contingency.actionReveal);
  if(behavior.contingency?.damageResponse)keys.add("flag:damageContingency:"+behavior.contingency.damageResponse);
  if(behavior.conflict?.verdict)keys.add("flag:conflictVerdict:"+behavior.conflict.verdict);
  if(behavior.conflict?.babylonLossIfFleetAttack)keys.add("flag:babylonLossIfFleetAttack");
  if(behavior.conflict?.targetAnyRace)keys.add("flag:targetAnyRace");
  if(behavior.enhancement?.factionMilitaryAura)keys.add("flag:factionMilitaryAura:"+behavior.enhancement.factionMilitaryAura.recipients);
  if(behavior.enhancement?.raceFleetDamage)keys.add("flag:raceFleetDamage");
  if(behavior.conflict?.targetHighestBaseAbility)keys.add("flag:targetHighestBaseAbility");
  if(behavior.conflict?.oncePerPlayerGame)keys.add("flag:conflictOncePerPlayerGame");
  if(behavior.contingency?.resolutionReaction)keys.add("flag:contingencyReaction:"+behavior.contingency.resolutionReaction);
  if(behavior.contingency?.openingTypeExempt)keys.add("flag:openingTypeExempt");
  if(behavior.contingency?.resolutionEffect)keys.add("flag:contingencyResolution:"+behavior.contingency.resolutionEffect);
  if(behavior.character?.cannotBePsiCorps)keys.add("flag:cannotBePsiCorps");
  if(behavior.character?.activated?.multiConflictParticipation)keys.add("flag:multiConflictParticipation");
  if(behavior.character?.activated?.suppliedParticipation)keys.add("flag:suppliedParticipation");
  if(behavior.agenda?.foreignCharacterSupport)keys.add("flag:foreignCharacterSupport");
  if(behavior.agenda?.homeworldRewardWhenMoreSupport)keys.add("flag:homeworldSupportReward");
  if(behavior.agenda?.powerMatchLeaderWithin)keys.add("flag:powerMatchLeaderWithin");
  if(behavior.character?.supportAffinity)keys.add("flag:supportAffinity");
  if(behavior.agenda?.homeCouncil)keys.add("flag:homeCouncil");
  if(behavior.agenda?.vacantCouncilVote)keys.add("flag:vacantCouncilVote");
  if(behavior.agenda?.sponsorOwnRaceFactionCount)keys.add("flag:virtualRacialFactionCount");
  if(behavior.agenda?.directRatingPerOwnRaceLocation)keys.add("flag:directLocationRating");
  if(behavior.aftermath?.recoveryConstraint)keys.add(`flag:recoveryConstraint:${behavior.aftermath.recoveryConstraint}`);
  if(behavior.event?.medicalAssistance)keys.add("flag:medicalAssistance");
  if(behavior.character?.activated?.medicalService || behavior.enhancement?.activated?.medicalService)keys.add(`flag:medicalService:${behavior.character?.activated?.medicalService??behavior.enhancement?.activated?.medicalService}`);
  if(behavior.aftermath?.casualtySettlement)keys.add(`flag:casualtySettlement:${behavior.aftermath.casualtySettlement}`);
  if(behavior.event?.casualtyTreatment)keys.add(`flag:casualtyTreatment:${behavior.event.casualtyTreatment}`);
  if(behavior.aftermath?.hostNormalDamageFloor)keys.add("flag:hostNormalDamageFloor");
  if(behavior.discardResponse)keys.add(`flag:discardResponse:${behavior.discardResponse.kind}`);
  if(behavior.aftermath?.lineOfDuty)keys.add("flag:lineOfDuty");
  if(behavior.event?.politicalIntervention)keys.add(`flag:politicalIntervention:${behavior.event.politicalIntervention}`);
  if(behavior.conflict?.pairTarget)keys.add(`flag:factionPair:${behavior.conflict.pairTarget}`);
  if(behavior.conflict?.racialTreaty)keys.add(`flag:racialTreaty:${behavior.conflict.racialTreaty}`);
  if(behavior.id==="event.competing-interests"||behavior.id==="event.conflicting-desires")keys.add("flag:elderMarkPressure");
  if(behavior.agenda?.elderPower)keys.add("flag:elderInfluencePower");
  if(behavior.agenda?.unpurgeableAmbassadorMarks)keys.add("flag:unpurgeableAmbassadorMarks");
  if(behavior.agenda?.activatedChoices?.some(choice=>choice.cancelWarOrCardConflict))keys.add("flag:elderConflictCancel");
  if(behavior.id==="conflict.attack-the-shadows"||behavior.id==="conflict.resist-the-vorlons")keys.add("flag:anyAbilityElderConflict");
  if(behavior.event?.callForHelp||behavior.event?.hiddenPressures||behavior.event?.racialCommand||behavior.enhancement?.activated?.directHostParticipation)keys.add("flag:directedParticipation");
  if(behavior.event?.soloFlight||behavior.event?.antiPsiTraining||behavior.character?.activated?.brakiriStrength)keys.add("flag:appliedOpposition");
  if(behavior.conflict?.onInitiateMutualTensionWar||behavior.conflict?.onWin?.some(op=>op.op==="raiseIncomingTensions"||op.op==="damageControlledFleetsAndLocations"))keys.add("flag:tensionConflict");
  if(behavior.location?.uncontrolled||behavior.location?.autoOpposeWhenTargeted||behavior.location?.effectUntargetable||behavior.location?.elderPlayInfluence||behavior.location?.readyElderInfluence)keys.add("flag:cosmicLocation");
  if(behavior.enhancement?.vorlonLegacy)keys.add("flag:vorlonLegacy");
  if(behavior.conflict?.supportBabylonHalf)keys.add("flag:halfBabylonSupport");
  if(behavior.aftermath?.warSurrender)keys.add("flag:warSurrender");
  if(behavior.conflict?.targetlessMilitary)keys.add("flag:targetlessMilitary");
  if(behavior.conflict?.participantTensionOffer)keys.add("flag:participantTensionOffer");
  if(behavior.conflict?.targetAssetTrait)keys.add("flag:assetTrait");
  if(behavior.conflict?.targetAssetWarFaction)keys.add("flag:assetWarFaction");
  if(behavior.conflict?.targetAssetTypes)for(const type of behavior.conflict.targetAssetTypes)keys.add(`flag:assetTarget:${type}`);
  if(behavior.conflict?.benefitChoice)keys.add(`flag:conflictBenefit:${behavior.conflict.benefitChoice}`);
  if(behavior.aftermath?.benefitSettlement)keys.add(`flag:aftermathBenefit:${behavior.aftermath.benefitSettlement}`);
  if (behavior.character?.activated?.orderedDiscard || behavior.enhancement?.activated?.orderedDiscard) keys.add("flag:orderedDiscard");
  if (behavior.character?.sponsorAnyFaction) keys.add("flag:characterSponsorAnyFaction");
  if (behavior.character?.sponsorIntoFactionWithMarks) keys.add("flag:sponsorIntoFactionWithMarks");
  if (behavior.character?.blockPurgeMarksWhileInPlay) keys.add("flag:blockPurgeMarksWhileInPlay");
  if (behavior.character?.openPsiInfluenceBid) keys.add("flag:openPsiInfluenceBid");
  if (behavior.character?.canReplaceNamed) keys.add("flag:canReplaceNamed");
  if (behavior.conflict?.forbidNameIncludesInPlay) keys.add("flag:forbidNameIncludesInPlay");
  if (behavior.conflict?.forbidEverEnteredNames) keys.add("flag:forbidEverEnteredNames");
  if (behavior.character?.abilityPerInnerCircle) keys.add("flag:abilityPerInnerCircle");
  if (behavior.character?.abilityPerMarksInPlay) keys.add("flag:abilityPerMarksInPlay");
  if (behavior.character?.cannotAttackMundaneRace) keys.add("flag:cannotAttackMundaneRace");
  if (behavior.character?.abilityConversions) keys.add("flag:abilityConversions");
  if (behavior.character?.doubleAbilityWhile) keys.add("flag:contextualAbilityDouble");
  if (behavior.character?.onSponsoredLoyaltyToController) keys.add("flag:sponsorshipLoyalty");
  if (behavior.character?.ledFleetParticipationUsingMilitary) keys.add("flag:leaderParticipationPermission");
  if (behavior.character?.inherentTraits) keys.add("flag:inherentTraits");
  if (behavior.character?.discardIfShadowWarOrControllerMarks) keys.add("flag:continuousDiscardCondition");
  if (behavior.character?.useHalfAbilityAs) keys.add("flag:useHalfAbilityAs");
  if (behavior.event?.requireLeadingFleet) keys.add("flag:requireLeadingFleet");
  if (behavior.fleet?.activated) keys.add("flag:fleetActivated");
  if (behavior.fleet?.sponsorMinSameRaceFactions) keys.add("flag:sponsorMinSameRaceFactions");
  if (behavior.fleet?.sponsorRequireIsaOrVorlonMarks) keys.add("flag:sponsorRequireIsaOrVorlonMarks");
  if (behavior.fleet?.participationUsingMilitary) keys.add("flag:participationUsingMilitary");
  if (behavior.fleet?.militaryIfNamedInPlay) keys.add("flag:militaryIfNamedInPlay");
  return [...keys].sort();
}

export function buildCardTestPlan(card: CardDefinition): CardTestPlan {
  const behaviorId = card.behaviorRefsByRuleset[RULESET] ?? null;
  const behavior = getBehavior(behaviorId ?? undefined);
  const vanilla = !behaviorId;
  return {
    card,
    behaviorId,
    behavior,
    layers: CARD_TEST_LAYERS,
    interactsWith: interactionTypesFor(card, behavior),
    mechanismKeys: mechanismKeysFor(behavior, vanilla),
    vanilla,
  };
}

export function behaviorIdOf(card: CardDefinition): string | null {
  return card.behaviorRefsByRuleset[RULESET] ?? null;
}
