import { expect } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition, CardType } from "@b5/rules-api";
import type { CardInstance, Engine } from "@b5/engine-kernel";
import { injectCard } from "./card-matrix/inject";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";

const RULESET = "published-original-v1";

export const inspectionRefs: Record<string, string> = {
  "owner:327": "conflict.deep-scan",
  "owner:482": "conflict.exposed",
  "owner:1006": "conflict.no-surprises",
  "owner:1103": "conflict.plans-revealed",
  "owner:1395": "conflict.statement-of-position",
};

export interface InspectionTable {
  engine: Engine;
  card: CardInstance;
}

export function inspectionTable(cardId: string): InspectionTable {
  const engine = startAction();
  const catalog = engine["deps"].catalog;
  for (const [id, behaviorId] of Object.entries(inspectionRefs)) {
    const printed = catalog.get(id);
    if (!printed) throw new Error(`Missing inspection conflict ${id}.`);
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

let serial = 1;

function cloneDefinition(engine: Engine, base: CardDefinition, name = base.name): CardDefinition {
  const id = `fixture-inspection-${serial++}`;
  const definition: CardDefinition = {
    ...base,
    id,
    printingIds: [id],
    name,
    identityKey: id,
    identityClass: "multiple",
  };
  engine["deps"].catalog.set(id, definition);
  return definition;
}

function sampleAgenda(engine: Engine, major: boolean): CardDefinition {
  const found = [...engine["deps"].catalog.values()].find(definition => {
    if (definition.primaryType !== "agenda" || definition.coverageByRuleset[RULESET] !== "enabled") return false;
    const agenda = getBehavior(definition.behaviorRefsByRuleset[RULESET])?.agenda;
    return Boolean(agenda?.major) === major && !agenda?.requireMark && !agenda?.onReveal;
  });
  if (!found) throw new Error(`Missing a ${major ? "major" : "non-major"} agenda.`);
  return found;
}

export function placeAgenda(engine: Engine, seat: string, major: boolean, faceDown: boolean): CardInstance {
  const card = injectCard(engine, seat, cloneDefinition(engine, sampleAgenda(engine, major)), "agenda");
  card.faceDown = faceDown;
  return card;
}

export function placeContingency(engine: Engine, seat: string): CardInstance {
  const found = [...engine["deps"].catalog.values()].find(definition => definition.primaryType === "contingency" && definition.coverageByRuleset[RULESET] === "enabled");
  if (!found) throw new Error("Missing a contingency.");
  const card = injectCard(engine, seat, cloneDefinition(engine, found, found.name), "support");
  card.faceDown = true;
  return card;
}

export function clearContingencies(engine: Engine): void {
  for (const card of Object.values(engine.state.instances)) {
    if (engine["def"](card).primaryType === "contingency" && (card.zone === "support" || card.zone === "innerCircle")) card.zone = "discard";
  }
}

export function declareInspection(table: InspectionTable): void {
  const engine = table.engine;
  factionOf(engine, HUMAN).conflictDeclared = false;
  factionOf(engine, NARN).conflictDeclared = false;
  engine.state.phase = "conflict";
  engine.state.cursor = Math.max(0, engine["turnOrder"]().indexOf(HUMAN));
  engine.state.pending = null;
  engine["promptConflict"]();
  must(play(engine, HUMAN, `declare:${table.card.id}`));
}

export function scoreMargin(engine: Engine, cardId: string, amount: number): CardInstance {
  const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === cardId);
  if (!conflict) throw new Error("The inspection conflict was not declared.");
  engine.state.pending = null;
  conflict.status = "initiated";
  conflict.strengthAdjustments = [{ id: `inspection-margin-${amount}`, sourceInstanceId: cardId, amount, role: "support" }];
  engine["scoreConflict"](conflict);
  return engine.state.instances[cardId];
}

export function finishReview(engine: Engine): void {
  expect(engine.state.pending?.resume.flow).toBe("hand-inspection");
  must(play(engine, HUMAN, "done"));
}

export function probeInspectionConflict(card: CardDefinition, _peer?: CardDefinition, _interactType?: CardType): void {
  const table = inspectionTable(card.id);
  if (card.id === "owner:1006") {
    clearContingencies(table.engine);
    placeContingency(table.engine, NARN);
  }
  if (card.id === "owner:1103" || card.id === "owner:1395") placeAgenda(table.engine, NARN, false, card.id === "owner:1103");
  if (card.id === "owner:482") placeAgenda(table.engine, NARN, true, false);
  declareInspection(table);
  const targetFlow = table.engine.state.pending?.resume.flow;
  if (targetFlow === "faction-conflict-target") must(play(table.engine, HUMAN, table.engine.state.pending!.options.find(option => option.id === `faction-target:${NARN}`)?.id ?? table.engine.state.pending!.options[0].id));
  if (targetFlow === "agenda-conflict-target") must(play(table.engine, HUMAN, table.engine.state.pending!.options[0].id));
  scoreMargin(table.engine, table.card.id, card.id === "owner:327" || card.id === "owner:1006" ? 10 : 1);
  if (table.engine.state.pending?.resume.flow === "hand-inspection") finishReview(table.engine);
  if (card.id === "owner:327") {
    const choice = table.engine.state.pending?.options.find(option => option.id !== "done");
    expect(choice).toBeTruthy();
    must(play(table.engine, HUMAN, choice!.id));
    expect(table.engine.state.instances[choice!.id].zone).toBe("deck");
  }
  if (card.id === "owner:1006") {
    const choice = table.engine.state.pending?.options.find(option => option.id !== "done" && option.id !== "decline");
    expect(choice).toBeTruthy();
    must(play(table.engine, HUMAN, choice!.id));
    expect(table.engine.state.instances[choice!.id].zone).toBe("discard");
  }
  if (card.id === "owner:1103") {
    const wrong = table.engine.state.pending?.options.find(option => option.label !== table.engine["def"](Object.values(table.engine.state.instances).find(entry => entry.zone === "agenda")!).name);
    expect(wrong).toBeTruthy();
    must(play(table.engine, HUMAN, wrong!.id));
    expect(Object.values(table.engine.state.instances).some(entry => entry.zone === "agenda" && entry.faceDown === false)).toBe(true);
  }
  if (card.id === "owner:1395") {
    must(play(table.engine, NARN, "lock"));
    expect(table.engine.state.instances[table.card.id].convertedCardType).toBe("aftermath");
  }
  if (card.id === "owner:482") expect(table.engine.state.exposedDeadlines?.some(entry => entry.seatId === NARN)).toBe(true);
}
