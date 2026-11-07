import { expect } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition, CardType } from "@b5/rules-api";
import type { CardInstance, Engine } from "@b5/engine-kernel";
import type { ConflictState } from "../../engine-kernel/src/model";
import { injectCard } from "./card-matrix/inject";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";

const RULESET = "published-original-v1";

export const diplomaticRefs: Record<string, string> = {
  "owner:986": "conflict.neutrality-treaty",
  "owner:1008": "conflict.non-aggression-pact",
  "owner:1034": "conflict.officer-exchange",
};

export interface DiplomaticTable {
  engine: Engine;
  card: CardInstance;
}

export function diplomaticTable(cardId: string): DiplomaticTable {
  const engine = startAction();
  const catalog = engine["deps"].catalog;
  for (const [id, behaviorId] of Object.entries(diplomaticRefs)) {
    const printed = catalog.get(id);
    if (!printed) throw new Error(`Missing diplomatic conflict ${id}.`);
    catalog.set(id, {
      ...printed,
      coverageByRuleset: { ...printed.coverageByRuleset, [RULESET]: "enabled" },
      behaviorRefsByRuleset: { ...printed.behaviorRefsByRuleset, [RULESET]: behaviorId },
    });
  }
  const card = injectCard(engine, HUMAN, catalog.get(cardId)!, "hand");
  card.faceDown = true;
  return { engine, card };
}

export function declareDiplomatic(table: DiplomaticTable): void {
  const engine = table.engine;
  factionOf(engine, HUMAN).conflictDeclared = false;
  factionOf(engine, NARN).conflictDeclared = false;
  engine.state.phase = "conflict";
  engine.state.cursor = Math.max(0, engine["turnOrder"]().indexOf(HUMAN));
  engine.state.pending = null;
  engine["promptConflict"]();
  must(play(engine, HUMAN, `declare:${table.card.id}`));
}

export function scoreDiplomatic(engine: Engine, cardId: string): void {
  const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === cardId);
  if (!conflict) throw new Error("The diplomatic conflict was not declared.");
  engine.state.pending = null;
  conflict.status = "initiated";
  conflict.faceDown = false;
  conflict.strengthAdjustments = [{ id: `diplomatic-margin-${cardId}`, sourceInstanceId: cardId, amount: 5, role: "support" }];
  engine.state.phase = "resolution";
  engine["scoreConflict"](conflict);
}

export function menu(engine: Engine): { decisionId: string; options: Array<{ id: string }>; chooserSeat: string } | null {
  return engine.state.pending as { decisionId: string; options: Array<{ id: string }>; chooserSeat: string } | null;
}

export function offerConflict(engine: Engine, cardId: string): boolean {
  factionOf(engine, HUMAN).conflictDeclared = false;
  engine.state.phase = "conflict";
  engine.state.cursor = Math.max(0, engine["turnOrder"]().indexOf(HUMAN));
  engine.state.pending = null;
  engine["promptConflict"]();
  return menu(engine)?.options.some(option => option.id === `declare:${cardId}`) ?? false;
}

export function probeDiplomaticState(card: CardDefinition, _peer?: CardDefinition, _interactType?: CardType): void {
  const table = diplomaticTable(card.id);
  declareDiplomatic(table);
  const conflict = table.engine.state.conflicts.find(entry => entry.cardInstanceId === table.card.id);
  expect(conflict).toBeTruthy();
  scoreDiplomatic(table.engine, table.card.id);
  if (card.id === "owner:986") expect(table.engine.state.relations.some(relation => relation.kind === "neutrality")).toBe(true);
  if (card.id === "owner:1008") {
    expect(table.engine.state.babylon5Influence).toBeGreaterThan(0);
    expect(table.engine["blockedMilitary"](HUMAN, NARN)).toBe(true);
  }
  if (card.id === "owner:1034") expect(table.engine.state.relations.some(relation => relation.kind === "officer-exchange" && relation.parties.includes(HUMAN) && relation.parties.includes(NARN))).toBe(true);
  expect(getBehavior(diplomaticRefs[card.id])?.conflict).toBeTruthy();
}

export function attackConflict(attacker: CardInstance, target: CardInstance, type: "military" | "diplomacy"): ConflictState {
  return {
    id: `attack-${attacker.id}-${target.id}`,
    status: "initiated",
    type,
    initiatorSeat: attacker.controllerSeat,
    behaviorId: "",
    origin: "card",
    faceDown: false,
    declarationBlankedAtReveal: false,
    commitments: [
      { instanceId: attacker.id, seatId: attacker.controllerSeat, sideSeat: attacker.controllerSeat, role: "support", sourceAbility: type === "military" ? "military" : "diplomacy", asAbility: type === "military" ? "military" : "diplomacy", entryGeneration: attacker.entryGeneration },
      { instanceId: target.id, seatId: target.controllerSeat, sideSeat: target.controllerSeat, role: "oppose", sourceAbility: type === "military" ? "military" : "diplomacy", asAbility: type === "military" ? "military" : "diplomacy", entryGeneration: target.entryGeneration },
    ],
  } as ConflictState;
}
