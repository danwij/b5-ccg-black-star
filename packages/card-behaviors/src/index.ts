import type { AbilityName, MarkName } from "@b5/rules-api";

export type EffectOp =
  | { op: "gainInfluence"; amount: number }
  | { op: "loseInfluence"; amount: number }
  | { op: "transferInfluence"; amount: number }
  | { op: "dealDamage"; amount: number; attack: boolean }
  | { op: "addMark"; mark: MarkName; amount: number; ongoing?: boolean }
  | { op: "purgeMark"; mark: MarkName; amount: number }
  | {
      op: "continuousAbility";
      ability: AbilityName;
      amount: number;
      until: "endOfTurn" | "whileSourceInPlay" | "whileSourceRotated";
      createsPsi?: boolean;
    }
  | { op: "printedAbility"; ability: AbilityName; amount: number }
  | { op: "zeroAbilityNoDamage" }
  | { op: "resolutionDouble" }
  | { op: "cancelConflict" }
  | { op: "generateConflict"; conflictType: string; resolveFirst?: boolean; rewardMargin?: number }
  | { op: "reverseLastGain" }
  | { op: "tryReverseBuild" }
  | { op: "reverseEventPlay" }
  | { op: "powerBonus"; amount: number }
  | { op: "searchDeck"; count: number }
  | { op: "callVote" }
  | { op: "foundIsa" }
  | { op: "joinIsa" }
  | { op: "beginCivilWar" }
  | { op: "endCivilWar" }
  | { op: "declareWarState" }
  | { op: "freeTrade" }
  | { op: "startShadowWar" }
  | { op: "setBabylonInfluence"; amount: number }
  | { op: "sponsorDiscount"; amount: number }
  | { op: "replaceLimited" }
  | { op: "costProbe" }
  | { op: "fractionProbe" }
  | { op: "removeAgenda" }
  | { op: "grantChaos"; amount: number }
  | { op: "forceWarByOther" }
  | { op: "thresholdReduction"; amount: number }
  | { op: "blankText" }
  | { op: "returnToPlayFromDiscard" }
  | { op: "dustBoost" }
  | { op: "selectAftermathFilter" }
  | { op: "clearSevereDamage" }
  | { op: "consultantsDeploy" }
  | { op: "returnTopFleetToHand"; race: string }
  | { op: "addConflictSupport"; amount: number }
  | { op: "drawCards"; amount: number }
  | { op: "gainShadowInfluence"; amount: number }
  | { op: "gainVorlonInfluence"; amount: number }
  | { op: "gainBabylonInfluence"; amount: number }
  | { op: "adjustUnrest"; amount: number }
  | { op: "grantCannotBeAttacked"; until: "endOfTurn" }
  | { op: "grantHalfDamageWhenAttacked"; until: "endOfTurn"; ability?: AbilityName }
  | { op: "grantAttackOutgoingBonus"; amount: number; until: "endOfTurn" }
  | { op: "grantAttackDamageResist"; amount: number; until: "endOfTurn" }
  | { op: "damageParticipantFleets"; amount: number }
  | { op: "neutralizeParticipantFleetsMaxMilitary"; maxMilitary: number };

export interface EventBehavior {
  influenceCost: number;
  /** Marks required to play this event (feeds Not Meant to Be cost). */
  marksRequired?: number;
  target:
    | "none"
    | "character"
    | "controlled-character"
    | "character-or-fleet"
    | "fleet"
    | "faction"
    | "conflict"
    | "location"
    | "any-in-play"
    | "discard-character"
    | "reversible-event";
  ops: EffectOp[];
}

/** Activated character or enhancement ability (rotate + optional payments). */
export interface ActivatedBehavior {
  rotate: boolean;
  /** Flat influence payment before the ability resolves (Wastelands). */
  influenceCost?: number;
  /** Payment: reduce printed ability by amount (D03 Non-Aligned payments). */
  printedPayment?: { ability: AbilityName; amount: number };
  target: "none" | "character" | "controlled-character" | "fleet" | "conflict" | "discard-fleet";
  /** Target must have current Intrigue >= this (Non-Aligned Agent). */
  minTargetIntrigue?: number;
  /** Conflict type gate (Non-Aligned Aide). */
  conflictType?: string;
  ops: EffectOp[];
}

export interface CharacterBehavior {
  /** Fires when the character enters by put-into-play / sponsorship (not return-to-play). */
  onPutIntoPlay?: "choose-keep-ability";
  /** Ops applied once when this character enters by ordinary sponsorship. */
  onSponsored?: EffectOp[];
  activated?: ActivatedBehavior;
  /** Consultants: characters stored for special deployment. */
  consultantsStore?: boolean;
  /** Cannot enter by ordinary sponsorship (Sheridan Reborn). */
  cannotSponsor?: boolean;
  /** Add Destiny marks to Diplomacy and Leadership (Sheridan Reborn). */
  destinyToDiplomacyLeadership?: boolean;
  /** Rotate to initiate an additional conflict this Action Round. */
  initiateConflictExtra?: boolean;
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
}

export interface GroupBehavior {
  consultants?: boolean;
  activated?: ActivatedBehavior;
}

/** Enhancement continuous / activated effects. */
export interface EnhancementBehavior {
  activated?: ActivatedBehavior;
  /** Wastelands: attack bonus equal to Conspiracy marks; one copy controlled. */
  wastelands?: boolean;
  /** Squadron enhancement: attaches to a fleet. */
  squadron?: boolean;
  /** Host type required when sponsored (prompts attach). */
  attachTo?: "fleet" | "character";
  /** Permanent ability granted to the attached host while this enhancement remains. */
  hostAbility?: { ability: AbilityName; amount: number };
  /** Reduce attack damage the host suffers by this amount. */
  hostAttackDamageReduction?: number;
}

/** Fleet continuous effects. */
export interface FleetBehavior {
  /** Carrier Group: unlimited squadron copies; optional transfer on co-participating neutralize. */
  carrierGroup?: boolean;
  /** Fleet may not declare ordinary conflict-participant attacks. */
  cannotAttack?: boolean;
}

/** A Crusade... setup enhancement (D04). */
export interface CrusadeBehavior {
  /** Boldface trait required for pile eligibility (Crusade / Legacy / Explorer / Corporate). */
  pileTrait: string;
}

export interface ConflictBehavior {
  conflictType: string;
  resolveFirst: boolean;
  rewardMargin: number | null;
  multiSide: boolean;
  war: boolean;
  automaticOpposition: number;
  /** Applied to initiator when the conflict is won (rewardThresholdMet). */
  onWin?: EffectOp[];
  /** Applied to initiator when the conflict is lost. */
  onLose?: EffectOp[];
}

export interface AftermathBehavior {
  needsWon: boolean | null;
  needsParticipant: boolean;
  needsSupported: boolean;
  conflictTypes: string[];
  immediate: boolean;
  useSelectedFilter: boolean;
  /** Who receives aftermath ops (D02 faction default → own-ambassador when unspecified). */
  target?: "none" | "own-ambassador" | "participant" | "character" | "damaged-fleet" | "all-participant-fleets";
  /** Require a boldface trait substring on the chosen target (e.g. Ambassador's Assistant). */
  requireBoldTrait?: string;
  ops: EffectOp[];
}

export interface ContingencyBehavior {
  trigger: "characterSponsored";
  requiresConflictCard: boolean;
  ops: EffectOp[];
}

export interface AgendaBehavior {
  hidden: boolean;
  major: boolean;
  blocksStandardVictory: boolean;
  requireMark?: MarkName;
  onReveal?: EffectOp[];
}

export interface Behavior {
  id: string;
  event?: EventBehavior;
  conflict?: ConflictBehavior;
  aftermath?: AftermathBehavior;
  contingency?: ContingencyBehavior;
  agenda?: AgendaBehavior;
  character?: CharacterBehavior;
  group?: GroupBehavior;
  enhancement?: EnhancementBehavior;
  fleet?: FleetBehavior;
  crusade?: CrusadeBehavior;
}

/** Activated ability from character, enhancement, or group behavior. */
export function activatedOf(behavior: Behavior | undefined): ActivatedBehavior | undefined {
  return behavior?.character?.activated ?? behavior?.enhancement?.activated ?? behavior?.group?.activated;
}

function behavior(entry: Behavior): Behavior {
  return entry;
}

const BASE_BEHAVIORS: readonly Behavior[] = [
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
    contingency: { trigger: "characterSponsored", requiresConflictCard: false, ops: [{ op: "gainInfluence", amount: 1 }] },
  }),
  behavior({
    id: "contingency.b",
    contingency: { trigger: "characterSponsored", requiresConflictCard: false, ops: [{ op: "gainInfluence", amount: 1 }] },
  }),
  behavior({
    id: "contingency.needs-conflict",
    contingency: { trigger: "characterSponsored", requiresConflictCard: true, ops: [] },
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
    id: "enhancement.squadron",
    enhancement: { squadron: true },
  }),
  behavior({
    id: "fleet.carrier-group",
    fleet: { carrierGroup: true },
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
    event: { influenceCost: 0, target: "character-or-fleet", ops: [{ op: "dealDamage", amount: 1, attack: false }] },
  }),
  behavior({
    id: "event.damage-2",
    event: { influenceCost: 0, target: "character-or-fleet", ops: [{ op: "dealDamage", amount: 2, attack: false }] },
  }),
  behavior({
    id: "event.damage-3",
    event: { influenceCost: 0, target: "character-or-fleet", ops: [{ op: "dealDamage", amount: 3, attack: false }] },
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
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "own-ambassador",
      ops: [{ op: "printedAbility", ability: "intrigue", amount: 2 }],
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
      conflictTypes: [],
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
      conflictTypes: [],
      immediate: false,
      useSelectedFilter: false,
      target: "own-ambassador",
      ops: [
        { op: "printedAbility", ability: "intrigue", amount: 1 },
        { op: "printedAbility", ability: "diplomacy", amount: 1 },
      ],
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
    id: "group.half-damage-fleet-eot",
    group: {
      activated: {
        rotate: true,
        target: "fleet",
        ops: [{ op: "grantHalfDamageWhenAttacked", until: "endOfTurn" }],
      },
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

export const BEHAVIORS: readonly Behavior[] = [...BASE_BEHAVIORS, ...AMOUNT_BEHAVIORS];

const byId = new Map(BEHAVIORS.map((entry) => [entry.id, entry]));
byId.set("event.gain-1", byId.get("event.gain-one")!);
byId.set("event.lose-2", byId.get("event.lose-two")!);
byId.set("event.transfer-1", byId.get("event.transfer-one")!);

export function getBehavior(id: string | undefined): Behavior | undefined {
  if (!id) return undefined;
  return byId.get(id);
}

export function roundUpFraction(numerator: number, denominator: number): number {
  return Math.ceil(numerator / denominator);
}

export function completedGroups(total: number, size: number): number {
  return Math.floor(total / size);
}
