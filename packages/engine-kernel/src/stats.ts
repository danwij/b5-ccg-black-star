import type { AbilityName, CardDefinition, MarkName } from "@b5/rules-api";
import { getBehavior, type AbilityWhileBonus, type MilitaryWhileBonus } from "@b5/card-behaviors";
import type { CardInstance, FactionState, MatchState } from "./model";

function conflictTargetsController(state: MatchState, conflict: MatchState["conflicts"][number], seatId: string): boolean {
  if (conflict.targetFactionSeat === seatId) return true;
  if (conflict.targetLocationId) {
    const location = state.instances[conflict.targetLocationId];
    if (location?.controllerSeat === seatId) return true;
  }
  return false;
}

function whileBonusApplies(
  state: MatchState,
  card: CardInstance,
  bonus: Pick<MilitaryWhileBonus, "role" | "conflictType" | "targetsController" | "targetsLocation" | "controllerTargetedWithoutParticipation">,
): boolean {
  const active = state.conflicts.filter(
    (conflict) => conflict.status === "initiated" || conflict.status === "resolved",
  );
  for (const conflict of active) {
    if (bonus.conflictType && conflict.type !== bonus.conflictType) continue;
    if (bonus.targetsController && !conflictTargetsController(state, conflict, card.controllerSeat)) continue;
    if (bonus.targetsLocation && !conflict.targetLocationId) continue;

    if (bonus.controllerTargetedWithoutParticipation) {
      if (conflictTargetsController(state, conflict, card.controllerSeat)) return true;
      continue;
    }

    const commitment = conflict.commitments.find(
      (entry) => entry.instanceId === card.id && entry.role !== "leader",
    );
    if (!commitment) continue;
    if (bonus.role === "support" && commitment.role !== "support") continue;
    if (bonus.role === "oppose" && commitment.role !== "oppose") continue;
    return true;
  }
  return false;
}

function militaryWhileBonus(state: MatchState, card: CardInstance, bonus: MilitaryWhileBonus): number {
  return whileBonusApplies(state, card, bonus) ? bonus.amount : 0;
}

function abilityWhileBonus(state: MatchState, card: CardInstance, bonus: AbilityWhileBonus, ability: AbilityName): number {
  if (bonus.ability !== ability) return 0;
  return whileBonusApplies(state, card, bonus) ? bonus.amount : 0;
}

export const ABILITIES: readonly AbilityName[] = ["diplomacy", "intrigue", "psi", "military", "leadership"];

export interface Rng {
  float(label: string): number;
  shuffle<T>(items: readonly T[], label: string): T[];
  state(): number;
}

export function makeRng(state: MatchState): Rng {
  return {
    float(label: string) {
      state.randomState = (Math.imul(1664525, state.randomState) + 1013904223) >>> 0;
      state.randomLog.push(`${label}:${state.randomState}`);
      return state.randomState / 4294967296;
    },
    shuffle(items, label) {
      const arr = [...items];
      for (let i = arr.length - 1; i > 0; i -= 1) {
        const j = Math.floor(this.float(label) * (i + 1));
        const swap = arr[i];
        arr[i] = arr[j];
        arr[j] = swap;
      }
      return arr;
    },
    state: () => state.randomState,
  };
}

export function faction(state: MatchState, seatId: string): FactionState {
  const found = state.factions.find((entry) => entry.seatId === seatId);
  if (!found) throw new Error(`Unknown seat ${seatId}`);
  return found;
}

export function instancesOf(state: MatchState, seatId: string, zone?: CardInstance["zone"]): CardInstance[] {
  return Object.values(state.instances).filter((card) => card.ownerSeat === seatId && (!zone || card.zone === zone));
}

export function controlled(state: MatchState, seatId: string, zone?: CardInstance["zone"]): CardInstance[] {
  return Object.values(state.instances).filter((card) => card.controllerSeat === seatId && (!zone || card.zone === zone));
}

export function availableOrdinary(entry: FactionState): number {
  return entry.influenceRating - entry.appliedInfluence;
}

export function spendable(entry: FactionState): number {
  return availableOrdinary(entry) + entry.temporaryInfluence;
}

export function applyInfluence(entry: FactionState, amount: number, payment?: { ordinary?: number; temporary?: number }): string | null {
  if (amount < 0) return "Influence costs cannot be negative.";
  if (amount === 0) return null;
  let ordinary = payment?.ordinary;
  let temporary = payment?.temporary;
  if (ordinary === undefined && temporary === undefined) {
    ordinary = Math.min(availableOrdinary(entry), amount);
    temporary = amount - ordinary;
  }
  ordinary ??= 0;
  temporary ??= 0;
  if (ordinary + temporary !== amount) return "Payment does not match the cost.";
  if (ordinary > availableOrdinary(entry) || temporary > entry.temporaryInfluence) return "Not enough influence.";
  entry.appliedInfluence += ordinary;
  entry.temporaryInfluence -= temporary;
  return null;
}

export function gainInfluence(state: MatchState, entry: FactionState, amount: number): void {
  entry.influenceRating += amount;
  state.operations.push({
    id: `op-${state.nextSerial++}`,
    kind: "gainInfluence",
    seatId: entry.seatId,
    amount,
    reversible: true,
    reversed: false,
  });
}

export function loseInfluence(entry: FactionState, amount: number, floor: number): number {
  const actual = Math.min(amount, Math.max(0, entry.influenceRating - floor));
  const fromApplied = Math.min(entry.appliedInfluence, actual);
  entry.appliedInfluence -= fromApplied;
  entry.influenceRating -= actual;
  return actual;
}

export function loseNonPlayer(current: number, amount: number): number {
  return Math.max(0, current - amount);
}

export function transferInfluence(from: FactionState, to: FactionState, amount: number): string | null {
  if (from.influenceRating - amount < 3) return "That transfer would drop the donor below 3 influence.";
  loseInfluence(from, amount, 3);
  to.influenceRating += amount;
  return null;
}

function continuousActive(state: MatchState | undefined, mod: CardInstance["continuous"][number]): boolean {
  if (!state || mod.until === "endOfTurn") return true;
  const source = state.instances[mod.sourceId];
  if (!source || source.neutralized) return false;
  if (mod.until === "whileSourceRotated") return source.rotated;
  if (mod.until === "whileSourceInPlay") {
    return source.zone === "support" || source.zone === "innerCircle" || source.zone === "agenda";
  }
  return true;
}

export function baseAbility(
  card: CardInstance,
  definition: CardDefinition,
  ability: AbilityName,
  state?: MatchState,
): number {
  if (card.zeroed) return 0;
  const printed = (definition.printedAbilities[ability] ?? 0) + (card.printedDelta[ability] ?? 0);
  const continuousAmount = (mod: CardInstance["continuous"][number]): number => {
    const scaled =
      mod.perMark && mod.perMarkAmount
        ? (card.marks[mod.perMark] ?? 0) * mod.perMarkAmount
        : 0;
    return mod.amount + scaled;
  };
  const continuous = card.continuous
    .filter((mod) => mod.ability === ability && continuousActive(state, mod))
    .reduce((sum, mod) => sum + continuousAmount(mod), 0);
  if (ability === "psi" && (definition.printedAbilities.psi ?? 0) <= 0) {
    const allowed = card.continuous
      .filter((mod) => mod.ability === "psi" && mod.createsPsi && continuousActive(state, mod))
      .reduce((sum, mod) => sum + continuousAmount(mod), 0);
    return Math.max(0, printed + allowed);
  }
  return Math.max(0, printed + continuous);
}

export function preDamageAbility(state: MatchState, card: CardInstance, definition: CardDefinition, ability: AbilityName, catalog: Map<string, CardDefinition>): number {
  let total = baseAbility(card, definition, ability, state);
  const behaviorId =
    definition.behaviorRefsByRuleset[state.manifest.rulesetId] ??
    Object.values(definition.behaviorRefsByRuleset)[0];
  const behavior = getBehavior(behaviorId);
  if (behavior?.character?.destinyToDiplomacyLeadership && (ability === "diplomacy" || ability === "leadership")) {
    total += card.marks.destiny ?? 0;
  }
  if (behavior?.character?.abilityWhile) {
    total += abilityWhileBonus(state, card, behavior.character.abilityWhile, ability);
  }
  if (ability === "military" && definition.primaryType === "fleet") {
    const leader = Object.values(state.instances).find((other) => other.leaderOf === card.id);
    if (leader && !leader.neutralized) {
      const leaderDef = catalog.get(leader.definitionId);
      if (leaderDef) total += baseAbility(leader, leaderDef, "leadership", state);
    }
    const militaryWhile = behavior?.fleet?.militaryWhile;
    if (militaryWhile) total += militaryWhileBonus(state, card, militaryWhile);
  }
  for (const attached of Object.values(state.instances)) {
    if (attached.attachedTo !== card.id) continue;
    if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) continue;
    const attachedDef = catalog.get(attached.definitionId);
    if (!attachedDef) continue;
    const attachedBehaviorId =
      attachedDef.behaviorRefsByRuleset[state.manifest.rulesetId] ??
      Object.values(attachedDef.behaviorRefsByRuleset)[0];
    const hostAbility = getBehavior(attachedBehaviorId)?.enhancement?.hostAbility;
    if (hostAbility && hostAbility.ability === ability) total += hostAbility.amount;
  }
  return total;
}

export function currentAbility(state: MatchState, card: CardInstance, definition: CardDefinition, ability: AbilityName, catalog: Map<string, CardDefinition>): number {
  if (card.neutralized || card.zeroed) return 0;
  return Math.max(0, preDamageAbility(state, card, definition, ability, catalog) - card.normalDamage);
}

export function greatestPreDamage(state: MatchState, card: CardInstance, definition: CardDefinition, catalog: Map<string, CardDefinition>): number {
  return Math.max(0, ...ABILITIES.map((ability) => preDamageAbility(state, card, definition, ability, catalog)));
}

export function possessedMarks(card: CardInstance, definition: CardDefinition): Partial<Record<MarkName, number>> {
  return { ...card.marks };
}

export function picturedMarks(definition: CardDefinition): Partial<Record<MarkName, number>> {
  return definition.picturedMarksOnly ? { ...definition.printedMarks } : {};
}

export function clampTension(value: number): number {
  return Math.max(1, Math.min(5, value));
}

export function powerOf(entry: FactionState): number {
  return entry.influenceRating + entry.powerBonus;
}

export function roundUpFraction(numerator: number, denominator: number): number {
  return Math.ceil(numerator / denominator);
}

export function completedGroups(total: number, size: number): number {
  return Math.floor(total / size);
}
