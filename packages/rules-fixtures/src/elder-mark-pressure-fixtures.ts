import { expect } from "vitest";
import type { AbilityName, CardDefinition, CardType } from "@b5/rules-api";
import type { CardInstance, Engine } from "@b5/engine-kernel";
import type { ConflictState } from "../../engine-kernel/src/model";
import { injectCard } from "./card-matrix/inject";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";

const RULESET = "published-original-v1";

export const elderMarkRefs: Record<string, string> = {
  "owner:256": "event.competing-interests",
  "owner:261": "event.conflicting-desires",
  "owner:108": "conflict.attack-the-shadows",
  "owner:1242": "conflict.resist-the-vorlons",
};

const eventMark: Record<string, "vorlon" | "shadow"> = {
  "owner:256": "vorlon",
  "owner:261": "shadow",
};

const conflictMark: Record<string, "shadow" | "vorlon"> = {
  "owner:108": "shadow",
  "owner:1242": "vorlon",
};

export interface PressureTable {
  engine: Engine;
  card: CardInstance;
}

export function pressureTable(cardId: string, zone: "hand" | "support" = "hand"): PressureTable {
  const engine = startAction();
  const catalog = engine["deps"].catalog;
  for (const [id, behaviorId] of Object.entries(elderMarkRefs)) {
    const printed = catalog.get(id);
    if (!printed) throw new Error(`Missing elder-mark card ${id}.`);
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
  const card = injectCard(engine, HUMAN, catalog.get(cardId)!, zone);
  return { engine, card };
}

let serial = 1;

export function markedCharacter(
  engine: Engine,
  seat: string,
  mark: "vorlon" | "shadow",
  amount: number,
  abilities: Partial<Record<AbilityName, number>> = { diplomacy: 1 },
): CardInstance {
  const id = `elder-mark-character-${serial++}`;
  const base = engine["deps"].catalog.get("owner:735");
  if (!base) throw new Error("Missing character base.");
  const definition: CardDefinition = {
    ...base,
    id,
    printingIds: [id],
    name: id,
    primaryType: "character",
    printedRace: seat === HUMAN ? "Human" : "Narn",
    printedAbilities: abilities,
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

export function playPressure(cardId: string): {
  engine: Engine;
  ready: CardInstance;
  already: CardInstance;
  neutralized: CardInstance;
  plain: CardInstance;
  foreign: CardInstance;
} {
  const table = pressureTable(cardId);
  const mark = eventMark[cardId];
  const ready = markedCharacter(table.engine, HUMAN, mark, 1);
  const already = markedCharacter(table.engine, HUMAN, mark, 1);
  already.rotated = true;
  const neutralized = markedCharacter(table.engine, HUMAN, mark, 1);
  neutralized.neutralized = true;
  const plain = markedCharacter(table.engine, HUMAN, mark, 0, { diplomacy: 2 });
  plain.marks = {};
  const foreign = markedCharacter(table.engine, NARN, mark, 1);
  must(chooseAction(table.engine, HUMAN, `play:${table.card.id}`));
  return { engine: table.engine, ready, already, neutralized, plain, foreign };
}

export function declarePressure(table: PressureTable): ConflictState {
  const engine = table.engine;
  factionOf(engine, HUMAN).conflictDeclared = false;
  factionOf(engine, NARN).conflictDeclared = false;
  engine.state.phase = "conflict";
  engine.state.cursor = Math.max(0, engine["turnOrder"]().indexOf(HUMAN));
  engine.state.pending = null;
  engine["promptConflict"]();
  must(play(engine, HUMAN, `declare:${table.card.id}`));
  const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === table.card.id);
  if (!conflict) throw new Error("The mark conflict was not declared.");
  return conflict;
}

export function scorePressure(engine: Engine, cardId: string, role: "support" | "oppose"): ConflictState {
  const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === cardId);
  if (!conflict) throw new Error("The mark conflict was not declared.");
  engine.state.pending = null;
  conflict.status = "initiated";
  conflict.faceDown = false;
  conflict.strengthAdjustments = [{ id: `elder-mark-${cardId}`, sourceInstanceId: cardId, amount: 6, role }];
  engine.state.phase = "resolution";
  engine["scoreConflict"](conflict);
  engine["cleanupConflict"](conflict);
  return conflict;
}

export function offerPressure(engine: Engine, cardId: string): boolean {
  factionOf(engine, HUMAN).conflictDeclared = false;
  engine.state.phase = "conflict";
  engine.state.cursor = Math.max(0, engine["turnOrder"]().indexOf(HUMAN));
  engine.state.pending = null;
  engine["promptConflict"]();
  const pending = engine.state.pending as { options: Array<{ id: string }> } | null;
  return pending?.options.some(option => option.id === `declare:${cardId}`) ?? false;
}

export function marks(engine: Engine, seat: string, mark: "vorlon" | "shadow"): number {
  return engine["factionMarkTotal"](factionOf(engine, seat), mark);
}

export function probeElderMarkPressure(card: CardDefinition, peer?: CardDefinition, interactType?: CardType): void {
  void peer;
  void interactType;
  if (card.primaryType === "event") {
    const played = playPressure(card.id);
    expect(played.ready.rotated).toBe(true);
    return;
  }
  const table = pressureTable(card.id);
  markedCharacter(table.engine, NARN, conflictMark[card.id], 2);
  declarePressure(table);
  scorePressure(table.engine, table.card.id, "support");
  expect(table.card.zone).toBe("hand");
}
