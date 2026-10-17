import type { AbilityName, MarkName } from "@b5/rules-api";

export type EffectOp =
  | { op: "gainInfluence"; amount: number }
  | { op: "loseInfluence"; amount: number }
  | { op: "transferInfluence"; amount: number }
  | { op: "dealDamage"; amount: number; attack: boolean }
  | { op: "addMark"; mark: MarkName; amount: number; ongoing?: boolean }
  | { op: "purgeMark"; mark: MarkName; amount: number }
  | { op: "continuousAbility"; ability: AbilityName; amount: number; until: "endOfTurn" | "whileSourceInPlay"; createsPsi?: boolean }
  | { op: "printedAbility"; ability: AbilityName; amount: number }
  | { op: "zeroAbilityNoDamage" }
  | { op: "resolutionDouble" }
  | { op: "cancelConflict" }
  | { op: "generateConflict"; conflictType: string; resolveFirst?: boolean; rewardMargin?: number }
  | { op: "reverseLastGain" }
  | { op: "tryReverseBuild" }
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
  | { op: "blankText" };

export interface EventBehavior {
  influenceCost: number;
  target: "none" | "character" | "faction" | "conflict" | "location" | "any-in-play";
  ops: EffectOp[];
}

export interface ConflictBehavior {
  conflictType: string;
  resolveFirst: boolean;
  rewardMargin: number | null;
  multiSide: boolean;
  war: boolean;
  automaticOpposition: number;
}

export interface AftermathBehavior {
  needsWon: boolean | null;
  needsParticipant: boolean;
  needsSupported: boolean;
  conflictTypes: string[];
  immediate: boolean;
  useSelectedFilter: boolean;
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
}

function behavior(entry: Behavior): Behavior {
  return entry;
}

export const BEHAVIORS: readonly Behavior[] = [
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
];

const byId = new Map(BEHAVIORS.map((entry) => [entry.id, entry]));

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
