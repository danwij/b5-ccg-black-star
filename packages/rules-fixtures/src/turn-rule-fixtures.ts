import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
export const turnRuleIds = ["owner:112", "owner:147", "owner:157", "owner:684", "owner:993"];
export const turnRuleCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
/** A won mercenary window: Telepath for Hire is the acting mercenary and a psi conflict it can support (R1 p. 22). */
export function mercenaryWindow(engine: ReturnType<typeof startAction>) {
  const hireling = injectCard(engine, HUMAN, turnRuleCard("owner:1462"), "support"); hireling.faceDown = false;
  const conflict = conflictFor(engine, hireling.id, "psi"); conflict.commitments = [];
  engine.state.substep = "mercenary"; engine.state.mercenaryServiceUses = [{ id: hireling.id, generation: hireling.entryGeneration, turn: engine.state.turn }];
  return hireling;
}
export function turnRuleSetup(id: string) {
  const engine = startAction(), definition = turnRuleCard(id); factionOf(engine, HUMAN).influenceRating = 50; factionOf(engine, HUMAN).appliedInfluence = 0;
  const ambassador = engine.state.instances[factionOf(engine, HUMAN).ambassadorInstanceId!]; ambassador.marks.shadow = 2;
  const subject = injectCard(engine, HUMAN, definition, "hand"); subject.marks = {};
  return { engine, definition, subject, ambassador };
}
export function beginTurnRule(s: ReturnType<typeof turnRuleSetup>) { must(chooseAction(s.engine, HUMAN, "play:" + s.subject.id)); }
export function ruleConflict(s: ReturnType<typeof turnRuleSetup>) {
  return { origin: "agenda" as const, initiatorSeat: HUMAN, type: "diplomacy", cardInstanceId: null, behaviorId: "agenda.generate", faceDown: false, resolveFirst: false, rewardMargin: null, multiSide: false, war: false, automaticOpposition: 0, alternateParticipationAbilities: [], locationsCapturedIds: [], locationsNeutralizedIds: [], revealedCardId: null };
}
export function probeTurnRule(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = turnRuleSetup(definition.id); beginTurnRule(s); expect(s.subject.zone).toBe("discard"); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(definition.printedCost ?? 0);
  const source = counterpart ? injectCard(s.engine, HUMAN, counterpart, counterpart.primaryType === "agenda" ? "agenda" : "support") : s.ambassador;
  if (definition.id === "owner:112") {
    s.engine["applyOps"](NARN, source, [{ op: "adjustTension", amount: 1 }], [s.ambassador.id]); expect(s.engine.state.tensions["Narn->Human"]).toBe(2);
    s.engine["applyOps"](HUMAN, source, [{ op: "adjustTension", amount: 1 }], [factionOf(s.engine, NARN).ambassadorInstanceId!]); expect(s.engine.state.tensions["Human->Narn"]).toBe(3);
  } else if (definition.id === "owner:147") {
    const before = factionOf(s.engine, HUMAN).influenceRating; s.engine["applyOps"](HUMAN, source, [{ op: "transferInfluence", amount: 1 }, { op: "gainInfluence", amount: 1 }], [factionOf(s.engine, NARN).ambassadorInstanceId!]); expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before + 1);
  } else if (definition.id === "owner:157") {
    must(chooseAction(s.engine, HUMAN, "pass")); expect(s.engine["actionOptions"](HUMAN).map(option => option.id)).toEqual(["pass"]); mercenaryWindow(s.engine); expect(s.engine["mercenaryOptions"](HUMAN).some(option => option.id !== "pass")).toBe(true);
  } else if (definition.id === "owner:684") {
    const aftermathDef = counterpart?.primaryType === "aftermath" ? counterpart : catalogMap().get("fixture.aftermath.won")!;
    const card = injectCard(s.engine, HUMAN, aftermathDef, "hand"), behavior = getBehavior(aftermathDef.behaviorRefsByRuleset["published-original-v1"])!.aftermath!;
    const conflict = conflictFor(s.engine, s.ambassador.id); conflict.status = "resolved"; conflict.won = behavior.needsWon ?? true;
    conflict.selectedFilter = { type: conflict.type, won: conflict.won }; s.engine.state.phase = "action";
    const expected = s.engine["aftermathLegal"](HUMAN, card, conflict); s.engine.state.phase = "resolution"; conflict.won = !conflict.won;
    expect(s.engine["aftermathLegal"](HUMAN, card, conflict)).toBe(expected);
  } else {
    expect(() => s.engine["addConflict"](ruleConflict(s))).not.toThrow(); s.engine.state.turn++;
    expect(() => s.engine["addConflict"](ruleConflict(s))).toThrow("No conflicts"); s.engine.state.turn++;
    expect(() => s.engine["addConflict"](ruleConflict(s))).not.toThrow();
  }
  return s;
}
