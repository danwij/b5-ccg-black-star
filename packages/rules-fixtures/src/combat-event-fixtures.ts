import { expect } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
export const combatEventIds = ["owner:366", "owner:688", "owner:957", "owner:1365", "owner:1706"];
export const combatCard = (id: string) => OWNER_POOL.find(c => c.id === id)!;
export function combatEventSetup(id: string, counterpart?: CardDefinition) {
  const engine = startAction(); for (const seat of engine.state.factions) { seat.influenceRating = 50; seat.appliedInfluence = 0; }
  const definition = combatCard(id); const source = injectCard(engine, HUMAN, definition, "hand");
  const recipientSeat = id === "owner:1706" ? HUMAN : NARN;
  const type = id === "owner:1365" ? "fleet" : "character";
  const peerDef = counterpart?.primaryType === type ? counterpart : id === "owner:1365" ? combatCard("owner:164") : catalogMap().get("fixture.narn.diplomat")!;
  const victim = id === "owner:366" ? engine.state.instances[factionOf(engine, NARN).ambassadorInstanceId!] : injectCard(engine, recipientSeat, peerDef, "support");
  victim.marks = { destiny: 1 }; const ability = type === "fleet" ? "military" as const : "diplomacy" as const;
  victim.printedDelta[ability] = 12;
  const attacker = injectCard(engine, recipientSeat === HUMAN ? NARN : HUMAN, catalogMap().get(type === "fleet" ? "fixture.human.cruiser" : "fixture.human.diplomat")!, "support");
  attacker.printedDelta[ability] = 12;
  if (type === "character") { victim.printedDelta.leadership = 100; attacker.printedDelta.leadership = 100; }
  const mage = id === "owner:957" ? injectCard(engine, HUMAN, combatCard("owner:585"), "support") : undefined;
  const conflict = conflictFor(engine, victim.id, ability);
  return { engine, definition, source, victim, attacker, mage, conflict, ability, peerDef };
}
export function useCombatEvent(s: ReturnType<typeof combatEventSetup>) {
  must(chooseAction(s.engine, HUMAN, `play:${s.source.id}`));
  if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, HUMAN, s.victim.id));
  if (s.engine.state.pending?.resume.flow === "event-rotation-cost") must(play(s.engine, HUMAN, s.mage!.id));
}
export function attackCombatVictim(s: ReturnType<typeof combatEventSetup>) {
  return chooseAction(s.engine, s.attacker.controllerSeat, `attack:${s.attacker.id}:${s.victim.id}:${s.conflict.id}`);
}
export function probeCombatEvent(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = combatEventSetup(definition.id, counterpart);
  if (definition.id === "owner:1365" && (s.peerDef.printedAbilities.military ?? 0) > 4) {
    const result = chooseAction(s.engine, HUMAN, `play:${s.source.id}`);
    if (result.ok && s.engine.state.pending?.resume.flow === "target") {
      expect(s.engine.state.pending.options.some(option => option.id === s.victim.id)).toBe(false);
      expect(play(s.engine, HUMAN, s.victim.id).ok).toBe(false);
    }
    expect(s.engine.state.instances[s.victim.id].combatRestrictions ?? []).toHaveLength(0); return s;
  }
  useCombatEvent(s);
  expect(s.engine.state.instances[s.source.id].zone).toBe("discard");
  expect((s.engine.state.instances[s.victim.id].combatRestrictions ?? []).length).toBeGreaterThan(0);
  expect(s.engine.state.eventPlays.at(-1)?.operationIds.length).toBeGreaterThan(0);
  if (definition.id === "owner:366" || definition.id === "owner:1706") expect(attackCombatVictim(s).ok).toBe(false);
  return s;
}
export function expireCombat(s: ReturnType<typeof combatEventSetup>) {
  (s.engine as unknown as { expireEndOfTurn(): void }).expireEndOfTurn();
}
export function reverseCombat(s: ReturnType<typeof combatEventSetup>, actor = NARN) {
  factionOf(s.engine, actor).influenceRating = 50; factionOf(s.engine, actor).appliedInfluence = 0;
  s.engine.state.lastChanceSequence[actor] = -1;
  const reversal = injectCard(s.engine, actor, catalogMap().get("published.not-meant-to-be")!, "hand");
  must(chooseAction(s.engine, actor, `play:${reversal.id}`));
  if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, actor, s.engine.state.eventPlays.find(p => p.definitionId === s.definition.id && !p.reversed)!.id));
}
