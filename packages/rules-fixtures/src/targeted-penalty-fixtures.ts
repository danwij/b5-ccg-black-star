import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { AbilityName, CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { characterCountSetup } from "./character-count-fixtures";
export const penaltyIds = ["owner:308", "owner:1607", "owner:333", "owner:1565", "owner:1493"];
export const penaltyCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export const penaltyAbilities: AbilityName[] = ["diplomacy", "intrigue", "psi", "leadership", "military"];
export function penaltySetup(id: string, counterpart?: CardDefinition) {
  const definition = penaltyCard(id);
  const base = definition.primaryType === "character" ? characterCountSetup(definition) : (() => { const engine = startAction(); return { engine, definition, subject: injectCard(engine, HUMAN, definition, "hand") }; })();
  const { engine, subject } = base;
  for (const seat of engine.state.factions) { seat.influenceRating = 40; seat.appliedInfluence = 0; }
  const targetDef = counterpart?.primaryType === "character" ? counterpart : catalogMap().get("fixture.narn.diplomat")!;
  const target = injectCard(engine, NARN, targetDef, "innerCircle"); target.marks = id === "owner:1607" ? { doom: 1 } : {};
  target.printedDelta.leadership = 30;
  const markSource = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support"); markSource.marks = { doom: 2 };
  if (id === "owner:333") factionOf(engine, NARN).ambassadorInstanceId = target.id;
  const aftermathDef = counterpart?.primaryType === "aftermath" ? counterpart : OWNER_POOL.find(card => card.primaryType === "aftermath" && card.subtypes.some(type => /lost/i.test(type)))!;
  const aftermath = injectCard(engine, NARN, aftermathDef, "support"); aftermath.attachedTo = target.id;
  return { ...base, engine, subject, target, targetDef, markSource, aftermath, aftermathDef };
}
export function penaltyRating(s: ReturnType<typeof penaltySetup>, ability: AbilityName) { const card = s.engine.state.instances[s.target.id]; return currentAbility(s.engine.state, card, s.targetDef, ability, catalogMap()); }
export function usePenalty(s: ReturnType<typeof penaltySetup>) {
  must(chooseAction(s.engine, HUMAN, (s.definition.primaryType === "event" ? "play:" : "activate:") + s.subject.id));
  if (["target", "activate-target"].includes(String(s.engine.state.pending?.resume.flow))) must(play(s.engine, HUMAN, s.definition.id === "owner:308" ? factionOf(s.engine, NARN).ambassadorInstanceId! : s.target.id));
}
export function probePenalty(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = penaltySetup(definition.id, counterpart);
  const before = penaltyAbilities.map(ability => penaltyRating(s, ability));
  const oldDamage = s.target.normalDamage;
  const targetMarks = s.engine["markTotal"](s.target, "doom");
  const factionMarks = s.engine["factionMarkTotal"](factionOf(s.engine, NARN), "doom");
  const legal = definition.id !== "owner:1493" || (!s.engine["markTotal"](s.target, "doom") && !s.engine["markTotal"](s.target, "shadow"));
  if (!legal) { must(chooseAction(s.engine, HUMAN, "play:" + s.subject.id)); expect(s.engine.state.pending?.options.some(option => option.id === s.target.id)).toBe(false); return s; }
  usePenalty(s);
  if (definition.id === "owner:308") { expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(3); expect(factionOf(s.engine, NARN).appliedInfluence).toBe(4); }
  if (definition.id === "owner:1607") expect(s.target.normalDamage).toBe(oldDamage + targetMarks + (s.aftermathDef.subtypes.some(type => /lost/i.test(type)) ? 1 : 0));
  if (definition.id === "owner:1493") expect(s.target.normalDamage).toBe(oldDamage + 3);
  if (definition.id === "owner:333" || definition.id === "owner:1565") penaltyAbilities.forEach((ability, index) => expect(penaltyRating(s, ability)).toBe(definition.id === "owner:333" ? Math.ceil(before[index] / 2) : Math.max(0, before[index] - factionMarks)));
  return s;
}
