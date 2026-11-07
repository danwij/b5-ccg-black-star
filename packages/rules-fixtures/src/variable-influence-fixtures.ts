import { expect } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { characterCountSetup } from "./character-count-fixtures";
export const variableIds = ["owner:443", "owner:1205", "owner:1310", "owner:390", "owner:899"];
export const variableCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function variableSetup(id: string, counterpart?: CardDefinition) {
  const definition = variableCard(id);
  const base = definition.primaryType === "character" ? characterCountSetup(definition) : (() => { const engine = startAction(); return { engine, definition, subject: injectCard(engine, HUMAN, definition, "hand") }; })();
  const { engine, subject } = base; factionOf(engine, HUMAN).influenceRating = 40; factionOf(engine, HUMAN).appliedInfluence = 0;
  const type = id === "owner:443" ? "fleet" : "character";
  const targetDef = id === "owner:899" ? definition : counterpart?.primaryType === type ? counterpart : catalogMap().get(id === "owner:443" ? "fixture.human.cruiser" : "fixture.narn.diplomat")!;
  const target = id === "owner:899" ? subject : injectCard(engine, id === "owner:443" ? HUMAN : NARN, targetDef, "innerCircle"); target.marks = {};
  if (id !== "owner:899") { target.normalDamage = id === "owner:390" ? 0 : 3; target.severeDamage = id === "owner:390" ? 3 : 1; target.printedDelta.leadership = 30; target.printedDelta.intrigue = 7; }
  if (id === "owner:390") target.neutralized = true;
  if (counterpart?.primaryType === "aftermath") { const aftermath = injectCard(engine, target.controllerSeat, counterpart, "support"); aftermath.attachedTo = target.id; }
  return { ...base, target, targetDef, engine, subject };
}
export function variableRating(s: ReturnType<typeof variableSetup>, ability: "diplomacy" | "intrigue") { return currentAbility(s.engine.state, s.engine.state.instances[s.target.id], s.targetDef, ability, catalogMap()); }
export function beginVariable(s: ReturnType<typeof variableSetup>) {
  must(chooseAction(s.engine, HUMAN, (s.definition.primaryType === "event" ? "play:" : "activate:") + s.subject.id));
  if (["target", "activate-target"].includes(String(s.engine.state.pending?.resume.flow))) must(play(s.engine, HUMAN, s.target.id));
  expect(s.engine.state.pending?.resume.flow).toBe("variable-influence");
}
export function useVariable(s: ReturnType<typeof variableSetup>, amount = s.definition.id === "owner:390" ? 7 : s.definition.id === "owner:443" || s.definition.id === "owner:899" ? 4 : 2) { beginVariable(s); must(play(s.engine, HUMAN, String(amount))); }
export function probeVariable(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = variableSetup(definition.id, counterpart); const before = variableRating(s, definition.id === "owner:1310" ? "intrigue" : "diplomacy");
  const repairCap = counterpart?.primaryType === "aftermath" ? getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.aftermath?.hostRepairMaxPerTurn : undefined;
  const blocked = counterpart?.primaryType === "aftermath" && getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.aftermath?.hostCannotIncreaseAbilitiesExceptHealing;
  const cost = definition.id === "owner:443" && repairCap ? 2 * Math.min(2, repairCap) : definition.id === "owner:390" ? 7 : definition.id === "owner:443" || definition.id === "owner:899" ? 4 : 2;
  useVariable(s, cost);
  expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(cost);
  if (definition.id === "owner:443") expect(s.target.normalDamage).toBe(3 - cost / 2);
  if (definition.id === "owner:1205") { expect(s.target.normalDamage).toBe(1); expect(s.target.severeDamage).toBe(1); }
  if (definition.id === "owner:390") { expect(s.target.severeDamage).toBe(1); expect(s.target.neutralized).toBe(true); expect(s.subject.rotated).toBe(true); }
  if (definition.id === "owner:1310") expect(variableRating(s, "intrigue")).toBe(Math.max(1, before - 2));
  if (definition.id === "owner:899") { expect(variableRating(s, "diplomacy")).toBe(before + (blocked ? 0 : 2)); expect(s.subject.rotated).toBe(false); }
  return s;
}
