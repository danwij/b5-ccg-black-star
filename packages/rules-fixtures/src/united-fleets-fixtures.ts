import { expect } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import type { CardDefinition, CardType, MarkName } from "@b5/rules-api";
import type { CardInstance, Engine } from "@b5/engine-kernel";
import { currentAbility } from "@b5/engine-kernel";
import { injectCard } from "./card-matrix/inject";
import { HUMAN, NARN, command, factionOf, must, play, startAction } from "./helpers";

const RULESET = "published-original-v1";

export const unitedFleetRefs: Record<string, string> = {
  "owner:520": "fleet.first-united-fleet",
  "owner:1291": "fleet.second-united-fleet",
  "owner:1529": "fleet.third-united-fleet",
};

export interface UnitedTable {
  engine: Engine;
  card: CardInstance;
}

export function unitedTable(cardId = "owner:520"): UnitedTable {
  const engine = startAction();
  const catalog = engine["deps"].catalog;
  for (const [id, behaviorId] of Object.entries(unitedFleetRefs)) {
    const printed = catalog.get(id);
    if (!printed) throw new Error(`Missing United Fleet printing ${id}.`);
    catalog.set(id, {
      ...printed,
      undefinedInfluenceCost: true,
      coverageByRuleset: { ...printed.coverageByRuleset, [RULESET]: "enabled" },
      behaviorRefsByRuleset: { ...printed.behaviorRefsByRuleset, [RULESET]: behaviorId },
    });
  }
  const printed = catalog.get(cardId)!;
  const card = injectCard(engine, HUMAN, printed, "hand");
  card.faceDown = true;
  return { engine, card };
}

let fleetSerial = 1;

export function fleetPiece(
  engine: Engine,
  seat: string,
  race: string | null,
  military: number,
  species: string[] = [],
  subtypes: string[] = [],
  name = `Fleet ${race ?? "open"} ${military}`,
): CardInstance {
  const base = engine["deps"].catalog.get("owner:1189");
  if (!base) throw new Error("Missing Rag-Tag Fleet.");
  const id = `fixture-united-fleet-${fleetSerial++}`;
  const definition: CardDefinition = {
    ...base,
    id,
    printingIds: [id],
    name,
    printedRace: race,
    species,
    subtypes,
    printedCost: 4,
    undefinedInfluenceCost: false,
    printedAbilities: { military },
    identityKey: id,
    identityClass: "multiple",
    boldTraits: [],
    behaviorRefsByRuleset: {},
    coverageByRuleset: { [RULESET]: "enabled" },
  };
  engine["deps"].catalog.set(id, definition);
  const card = injectCard(engine, seat, definition, "support");
  card.faceDown = false;
  card.marks = {};
  return card;
}

export function submitFleets(engine: Engine, seat: string, ids: string[]): void {
  const pending = engine.state.pending;
  if (!pending || pending.chooserSeat !== seat) throw new Error(`Expected ${seat} to choose fleets.`);
  must(command(engine, seat, "submitChoice", { decisionId: pending.decisionId, optionIds: ids }));
}

export function offer(table: UnitedTable): void {
  table.engine.state.phase = "action";
  table.engine.state.substep = "actions";
  const seats = table.engine["turnOrder"]();
  table.engine.state.cursor = Math.max(0, seats.indexOf(HUMAN));
  table.engine.state.passMarks = table.engine.state.passMarks.filter(seat => seat !== HUMAN);
  table.engine["promptAction"](false);
}

export function sponsorUnited(table: UnitedTable, ids: string[]): void {
  offer(table);
  must(play(table.engine, HUMAN, `united-fleet:${table.card.id}`));
  submitFleets(table.engine, HUMAN, ids);
}

export function refresh(table: UnitedTable): CardInstance {
  const card = table.engine.state.instances[table.card.id];
  if (!card) throw new Error("Missing United Fleet.");
  table.card = card;
  return card;
}

export function militaryConflict(engine: Engine, participantId: string): string {
  const id = "united-military";
  engine.state.conflicts = [{
    revealedCardId: null,
    id,
    origin: "card",
    initiatorSeat: HUMAN,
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
    commitments: [{
      instanceId: participantId,
      seatId: HUMAN,
      sideSeat: HUMAN,
      role: "support",
      sourceAbility: "military",
      asAbility: "military",
      entryGeneration: engine.state.instances[participantId]?.entryGeneration,
    }],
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
  }];
  return id;
}

export function markFaction(engine: Engine, seat: string, mark: MarkName, amount: number): void {
  const host = Object.values(engine.state.instances).find(card => card.controllerSeat === seat && (card.zone === "support" || card.zone === "innerCircle") && engine["def"](card).primaryType === "character");
  if (!host) throw new Error("Missing a character to hold marks.");
  host.marks = { ...host.marks, [mark]: amount };
}

export function probeUnitedFleet(card: CardDefinition, peer?: CardDefinition, interactType?: CardType): void {
  const table = unitedTable(card.id);
  const left = fleetPiece(table.engine, HUMAN, "Human", 8);
  const right = fleetPiece(table.engine, HUMAN, "Narn", 8);
  const influence = factionOf(table.engine, HUMAN).appliedInfluence;
  const rotated = new Set(Object.values(table.engine.state.instances).filter(entry => entry.rotated).map(entry => entry.id));
  const snap = table.engine.snapshot();
  sponsorUnited(table, [left.id, right.id]);
  const hosted = refresh(table);
  expect(hosted.zone).toBe("support");
  expect(hosted.rotated).toBe(false);
  expect(table.engine.state.instances[left.id].zone).toBe("discard");
  expect(table.engine.state.instances[right.id].zone).toBe("discard");
  expect(factionOf(table.engine, HUMAN).appliedInfluence).toBe(influence);
  expect(Object.values(table.engine.state.instances).filter(entry => entry.rotated && !rotated.has(entry.id))).toHaveLength(0);
  table.engine.restore(snap);
  expect(table.engine.state.instances[table.card.id].zone).toBe("hand");
  expect(table.engine.state.instances[left.id].zone).toBe("support");
  if (peer && interactType === "fleet") {
    const sample = injectCard(table.engine, NARN, peer, "support");
    sample.faceDown = false;
    sponsorUnited(table, [left.id, right.id]);
    expect(table.engine.state.instances[sample.id].zone).toBe("support");
    if (card.id === "owner:520" && (peer.printedRace === "Shadow" || peer.printedRace === "Vorlon")) {
      militaryConflict(table.engine, refresh(table).id);
      expect(table.engine["canParticipate"](table.engine.state.instances[sample.id], table.engine.state.conflicts[0], "oppose")).toBe(false);
    }
  }
  if (peer && interactType === "character" && card.id === "owner:1291") {
    // Sponsor while unmarked; a later marked character does not repeat the fleet entry gate.
    sponsorUnited(table, [left.id, right.id]);
    const sample = injectCard(table.engine, HUMAN, peer, "support");
    sample.faceDown = false;
    sample.printedDelta = { ...(sample.printedDelta ?? {}), diplomacy: 6, leadership: -100 };
    if (sample.id !== factionOf(table.engine, HUMAN).ambassadorInstanceId) {
      expect(table.engine["fleetLeaderAdmissionAllowed"](sample, refresh(table))).toBe(false);
    }
  }
  if (!peer && card.id === "owner:1529") {
    sponsorUnited(table, [left.id, right.id]);
    const target = fleetPiece(table.engine, NARN, "Human", 20);
    markFaction(table.engine, NARN, "shadow", 2);
    expect(table.engine["unitedFleetAttackBonus"](refresh(table), target)).toBe(2);
    expect(currentAbility(table.engine.state, refresh(table), table.engine["def"](refresh(table)), "military", table.engine["deps"].catalog)).toBeGreaterThan(0);
  }
}
