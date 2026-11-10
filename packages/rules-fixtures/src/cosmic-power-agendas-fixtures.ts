import { expect } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition, CardType } from "@b5/rules-api";
import type { CardInstance, Engine } from "@b5/engine-kernel";
import type { ConflictState } from "../../engine-kernel/src/model";
import { currentAbility, powerOf } from "../../engine-kernel/src/stats";
import { injectCard } from "./card-matrix/inject";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";

const RULESET = "published-original-v1";

export const cosmicRefs: Record<string, string> = {
  "owner:336": "agenda.defend-the-races",
  "owner:542": "agenda.forced-evolution",
  "owner:1044": "agenda.order-above-all",
  "owner:1105": "agenda.playing-both-sides",
};

export interface CosmicTable {
  engine: Engine;
  card: CardInstance;
}

export function cosmicTable(cardId: string, zone: "hand" | "agenda" = "agenda"): CosmicTable {
  const engine = startAction();
  const catalog = engine["deps"].catalog;
  for (const [id, behaviorId] of Object.entries(cosmicRefs)) {
    const printed = catalog.get(id);
    if (!printed) throw new Error(`Missing cosmic agenda ${id}.`);
    catalog.set(id, {
      ...printed,
      coverageByRuleset: { ...printed.coverageByRuleset, [RULESET]: "enabled" },
      behaviorRefsByRuleset: { ...printed.behaviorRefsByRuleset, [RULESET]: behaviorId },
    });
  }
  for (const seat of [HUMAN, NARN]) {
    const faction = factionOf(engine, seat);
    faction.influenceRating = 30;
    faction.appliedInfluence = 0;
  }
  for (const existing of Object.values(engine.state.instances)) {
    if (existing.zone === "agenda") engine["removeInstance"](existing, "removed");
  }
  engine.state.babylon5Influence = 0;
  engine.state.shadowInfluence = 0;
  engine.state.vorlonInfluence = 0;
  const card = injectCard(engine, HUMAN, catalog.get(cardId)!, zone);
  card.faceDown = false;
  card.marks = {};
  return { engine, card };
}

export function cosmicPower(engine: Engine, seat = HUMAN): number {
  return powerOf(factionOf(engine, seat), engine.state, engine["deps"].catalog);
}

export function markedSupport(engine: Engine, seat: string, mark: "destiny" | "shadow" | "vorlon", amount: number): CardInstance {
  const base = engine["deps"].catalog.get("owner:735");
  if (!base) throw new Error("Missing character base.");
  const id = `cosmic-${mark}-${engine.state.nextSerial++}`;
  const definition: CardDefinition = {
    ...base,
    id,
    printingIds: [id],
    name: id,
    primaryType: "character",
    printedRace: seat === HUMAN ? "Human" : "Narn",
    printedAbilities: { diplomacy: 1 },
    printedMarks: {},
    identityKey: id,
    identityClass: "multiple",
    boldTraits: [],
    behaviorRefsByRuleset: {},
    coverageByRuleset: { [RULESET]: "enabled" },
  };
  engine["deps"].catalog.set(id, definition);
  const card = injectCard(engine, seat, definition, "support");
  card.faceDown = false;
  card.marks = { [mark]: amount };
  return card;
}

export function cosmicFleet(engine: Engine, seat: string, military: number, printedCost: number | null, undefinedCost = false): CardInstance {
  const base = [...engine["deps"].catalog.values()].find(card => card.primaryType === "fleet");
  if (!base) throw new Error("Missing fleet base.");
  const id = `cosmic-fleet-${engine.state.nextSerial++}`;
  const definition: CardDefinition = {
    ...base,
    id,
    printingIds: [id],
    name: id,
    primaryType: "fleet",
    printedCost,
    undefinedInfluenceCost: undefinedCost,
    printedAbilities: { ...base.printedAbilities, military },
    printedMarks: {},
    identityKey: id,
    identityClass: "multiple",
    boldTraits: [],
    behaviorRefsByRuleset: {},
    coverageByRuleset: { [RULESET]: "enabled" },
  };
  engine["deps"].catalog.set(id, definition);
  const card = injectCard(engine, seat, definition, "support");
  card.faceDown = false;
  return card;
}

export function cosmicConflict(engine: Engine, patch: Partial<ConflictState> & Pick<ConflictState, "id">): ConflictState {
  const conflict: ConflictState = {
    revealedCardId: null,
    origin: "card",
    initiatorSeat: NARN,
    type: "military",
    cardInstanceId: null,
    behaviorId: "conflict.military",
    faceDown: false,
    status: "initiated",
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
    ...patch,
  };
  engine.state.conflicts.push(conflict);
  return conflict;
}

export function sponsorCosmic(engine: Engine, card: CardInstance) {
  let result = chooseAction(engine, HUMAN, `sponsor:${engine.state.instances[card.id]?.id ?? card.id}`);
  for (let step = 0; step < 6 && result.ok && engine.state.instances[card.id]?.zone === "hand" && engine.state.pending?.chooserSeat === HUMAN; step += 1) {
    const option = engine.state.pending.options.find(entry => entry.id === "faction") ?? engine.state.pending.options.find(entry => entry.id === ambassadorOf(engine).id) ?? engine.state.pending.options[0];
    result = play(engine, HUMAN, option.id);
  }
  return result;
}

export function useAgendaChoice(engine: Engine, card: CardInstance, choiceId?: string): void {
  must(chooseAction(engine, HUMAN, `activate:${card.id}`));
  if (choiceId && engine.state.pending?.resume.flow === "activate-choice") must(play(engine, HUMAN, choiceId));
}

export function ambassadorOf(engine: Engine, seat = HUMAN): CardInstance {
  const ambassador = engine.state.instances[factionOf(engine, seat).ambassadorInstanceId ?? ""];
  if (!ambassador) throw new Error("Missing ambassador.");
  return ambassador;
}

function transferCosmic(table: CosmicTable): void {
  useAgendaChoice(table.engine, table.card, table.card.definitionId === "owner:1044" ? "transfer-vorlon" : table.card.definitionId === "owner:336" ? undefined : "transfer-shadow");
}

export function probeCosmicCore(card: CardDefinition): void {
  const table = cosmicTable(card.id);
  const saved = table.engine.snapshot();
  factionOf(table.engine, HUMAN).influenceRating = card.id === "owner:336" ? 4 : 3;
  expect(chooseAction(table.engine, HUMAN, `activate:${table.card.id}`).ok).toBe(false);
  table.engine.restore(saved);
  table.card = table.engine.state.instances[table.card.id];
  transferCosmic(table);
  expect(factionOf(table.engine, HUMAN).influenceRating).toBe(card.id === "owner:336" ? 28 : 29);
  expect(table.engine.state.babylon5Influence).toBe(card.id === "owner:336" ? 1 : 0);
  expect(table.engine.state.vorlonInfluence).toBe(card.id === "owner:1044" ? 1 : 0);
  expect(table.engine.state.shadowInfluence).toBe(["owner:542", "owner:1105"].includes(card.id) ? 1 : 0);
  expect(table.card.rotated).toBe(false);
  expect(chooseAction(table.engine, HUMAN, `activate:${table.card.id}`).ok).toBe(false);
}

function payCosmicMark(table: CosmicTable, holder?: CardInstance): void {
  expect(table.engine.state.pending?.resume.flow).toBe("activated-mark-payment");
  const options = table.engine.state.pending!.options;
  const payment = holder ? options.find(option => option.id.startsWith(`${holder.id}|`)) : options[0];
  expect(payment, "a removable mark must be offered").toBeTruthy();
  const saved = table.engine.snapshot();
  table.engine.restore(saved);
  must(play(table.engine, HUMAN, payment!.id));
}

function neutralizeCosmicFleet(table: CosmicTable, target: CardInstance, holder?: CardInstance): void {
  useAgendaChoice(table.engine, table.card, "neutralize");
  if (table.engine.state.pending?.resume.flow === "activate-target") must(play(table.engine, HUMAN, target.id));
  payCosmicMark(table, holder);
  expect(table.engine.state.instances[target.id].neutralized).toBe(true);
  expect(table.engine.state.instances[target.id].zone).toBe("support");
  expect(table.engine.state.instances[table.card.id].rotated).toBe(true);
}

function cancelCosmicConflict(table: CosmicTable, conflict: ConflictState, holder?: CardInstance): void {
  useAgendaChoice(table.engine, table.card, "cancel");
  payCosmicMark(table, holder);
  if (table.engine.state.pending?.resume.flow === "elder-cancel-target") must(play(table.engine, HUMAN, conflict.id));
  while (table.engine.state.pending?.resume.flow === "elder-cancel-pay") {
    const saved = table.engine.snapshot();
    table.engine.restore(saved);
    must(play(table.engine, table.engine.state.pending!.chooserSeat, "pay:0"));
  }
  expect(table.engine.state.conflicts.find(entry => entry.id === conflict.id)?.status).toBe("canceled");
}

export function probeCosmicMechanism(card: CardDefinition): void {
  const table = cosmicTable(card.id);
  table.engine.state.babylon5Influence = 6;
  table.engine.state.shadowInfluence = 4;
  table.engine.state.vorlonInfluence = 1;
  const before = cosmicPower(table.engine);
  table.card.suppressed = true;
  const expected = { "owner:336": 3, "owner:542": 3, "owner:1044": -3, "owner:1105": -1 }[card.id];
  expect(before - cosmicPower(table.engine)).toBe(expected);
  table.card.suppressed = false;
  if (card.id === "owner:542") {
    markedSupport(table.engine, HUMAN, "shadow", 5);
    const target = cosmicFleet(table.engine, NARN, 3, 4);
    const illegal = cosmicFleet(table.engine, NARN, 4, 4);
    const ability = table.engine["activationChoices"](table.card).find(choice => choice.choiceId === "neutralize")!;
    expect(table.engine["activatedTargetLegal"](HUMAN, table.card, ability, illegal)).toBe(false);
    factionOf(table.engine, HUMAN).bankedSponsorshipDiscount = 2;
    neutralizeCosmicFleet(table, target);
    expect(factionOf(table.engine, HUMAN).appliedInfluence).toBe(4);
  } else if (card.id === "owner:1044") {
    markedSupport(table.engine, HUMAN, "vorlon", 5);
    const war = cosmicConflict(table.engine, { id: "matrix-cosmic-war", war: true, origin: "war" });
    const generated = cosmicConflict(table.engine, { id: "matrix-cosmic-generated", origin: "agenda" });
    expect(table.engine["elderCancelConflicts"]().map(entry => entry.id)).not.toContain(generated.id);
    cancelCosmicConflict(table, war);
  } else {
    const ambassador = ambassadorOf(table.engine);
    if (card.id === "owner:1105") {
      expect(table.engine["markTotal"](ambassador, "shadow")).toBe(1);
      expect(table.engine["markTotal"](ambassador, "vorlon")).toBe(1);
      expect(() => table.engine["applyOps"](HUMAN, table.card, [{ op: "purgeFactionMark", mark: "shadow", amount: 1 }], [])).toThrow();
      expect(table.engine["markTotal"](ambassador, "shadow")).toBe(1);
    }
    for (const mark of ["shadow", "vorlon"] as const) {
      const before = table.engine["markTotal"](ambassador, mark);
      table.engine["applyOps"](HUMAN, table.card, [{ op: "addMark", mark, amount: 1 }], [ambassador.id]);
      expect(table.engine["markTotal"](ambassador, mark)).toBe(before);
    }
  }
}

export function probeCosmicProperty(card: CardDefinition): void {
  const table = cosmicTable(card.id);
  const initial = table.engine.snapshot();
  const settled = () => ({ rating: factionOf(table.engine, HUMAN).influenceRating, applied: factionOf(table.engine, HUMAN).appliedInfluence,
    shadow: table.engine.state.shadowInfluence, vorlon: table.engine.state.vorlonInfluence, babylon: table.engine.state.babylon5Influence,
    cards: Object.values(table.engine.state.instances).map(entry => ({ id: entry.id, zone: entry.zone, owner: entry.ownerSeat, generation: entry.entryGeneration })) });
  transferCosmic(table);
  const expected = settled();
  table.engine.restore(initial);
  table.card = table.engine.state.instances[table.card.id];
  transferCosmic(table);
  expect(settled()).toEqual(expected);
  expect(expected.rating).toBeGreaterThanOrEqual(3);
  expect(expected.applied).toBeLessThanOrEqual(expected.rating);
  const saved = table.engine.snapshot();
  table.engine.restore(saved);
  expect(chooseAction(table.engine, HUMAN, `activate:${table.card.id}`).ok).toBe(false);
  expect(settled()).toEqual(expected);
}

export function probeCosmicTypeInteraction(card: CardDefinition, peer: CardDefinition, interactType: CardType): void {
  expect(peer.primaryType).toBe(interactType);
  const table = cosmicTable(card.id);
  if (["owner:336", "owner:1105"].includes(card.id)) {
    const target = injectCard(table.engine, HUMAN, peer, "support");
    target.marks = {};
    for (const mark of ["shadow", "vorlon"] as const) {
      const before = table.engine["markTotal"](target, mark);
      expect(table.engine["markGainAllowed"](target, mark)).toBe(false);
      table.engine["applyOps"](HUMAN, table.card, [{ op: "addMark", mark, amount: 1 }], [target.id]);
      expect(table.engine["markTotal"](target, mark)).toBe(before);
    }
    const hasPrintedElderMark = !getBehavior(peer.behaviorRefsByRuleset[RULESET])?.symbolicMarks && !!(peer.printedMarks.shadow || peer.printedMarks.vorlon);
    expect(table.engine["entryMarkGainProhibited"](peer, HUMAN)).toBe(hasPrintedElderMark);
    if (hasPrintedElderMark) {
      const incoming = injectCard(table.engine, HUMAN, peer, "hand");
      expect(chooseAction(table.engine, HUMAN, `sponsor:${incoming.id}`).ok).toBe(false);
    }
    return;
  }
  if (card.id === "owner:542" && interactType === "fleet") {
    markedSupport(table.engine, HUMAN, "shadow", 5);
    const target = injectCard(table.engine, NARN, peer, "support");
    target.marks = {};
    table.engine.state.shadowInfluence = Math.max(1, currentAbility(table.engine.state, target, peer, "military", table.engine["deps"].catalog) + 1);
    const cost = peer.printedCost;
    factionOf(table.engine, HUMAN).influenceRating = Math.max(30, (cost ?? 0) + 3);
    const ability = table.engine["activationChoices"](table.card).find(choice => choice.choiceId === "neutralize")!;
    const defined = cost !== null && !peer.undefinedInfluenceCost;
    expect(table.engine["activatedTargetLegal"](HUMAN, table.card, ability, target)).toBe(defined);
    if (defined) {
      neutralizeCosmicFleet(table, target);
      expect(factionOf(table.engine, HUMAN).appliedInfluence).toBe(cost);
    }
    return;
  }
  if (card.id === "owner:1044" && interactType === "conflict") {
    markedSupport(table.engine, HUMAN, "vorlon", 5);
    table.engine.state.vorlonInfluence = 1;
    const physical = injectCard(table.engine, NARN, peer, "support");
    const conflict = cosmicConflict(table.engine, { id: `matrix-${physical.id}`, cardInstanceId: physical.id, behaviorId: peer.behaviorRefsByRuleset[RULESET] });
    cancelCosmicConflict(table, conflict);
    return;
  }
  expect(interactType).toBe("character");
  const mark = card.id === "owner:542" ? "shadow" : "vorlon";
  const holder = injectCard(table.engine, HUMAN, peer, "support");
  holder.marks = { [mark]: 5 };
  const removable = table.engine["purgeableMarkTotal"](holder, mark);
  const blocked = table.engine["purgeMarkBlocked"](mark);
  if (blocked || removable === 0) {
    const ability = table.engine["activationChoices"](table.card).find(choice => choice.choiceId === (card.id === "owner:542" ? "neutralize" : "cancel"))!;
    const target = cosmicFleet(table.engine, NARN, 1, 1);
    table.engine.state.shadowInfluence = 3;
    cosmicConflict(table.engine, { id: "matrix-payment-war", war: true });
    expect(table.engine["activatedTargetLegal"](HUMAN, table.card, ability, ability.target === "fleet" ? target : undefined)).toBe(false);
    return;
  }
  if (card.id === "owner:542") {
    table.engine.state.shadowInfluence = 3;
    neutralizeCosmicFleet(table, cosmicFleet(table.engine, NARN, 1, 1), holder);
  } else {
    table.engine.state.vorlonInfluence = 1;
    cancelCosmicConflict(table, cosmicConflict(table.engine, { id: "matrix-holder-war", war: true }), holder);
  }
  expect(table.engine["purgeableMarkTotal"](table.engine.state.instances[holder.id], mark)).toBe(removable - 1);
}
