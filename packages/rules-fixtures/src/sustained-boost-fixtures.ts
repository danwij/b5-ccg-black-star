import { getBehavior } from "@b5/card-behaviors";
import { expect } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { AbilityName, CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { characterCountSetup } from "./character-count-fixtures";
export const sustainedBoostIds = ["owner:570", "owner:969", "owner:985", "owner:1228", "owner:1441"];
export const sustainCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function boostSetup(id: string, counterpart?: CardDefinition) {
  const s = characterCountSetup(sustainCard(id));
  const definition = counterpart?.primaryType === "character" ? counterpart : id === "owner:570" ? sustainCard("owner:1010") : id === "owner:969" ? sustainCard("owner:969") : id === "owner:985" ? sustainCard("owner:1228") : id === "owner:1228" ? sustainCard("owner:139") : catalogMap().get("fixture.human.diplomat")!;
  const peer = injectCard(s.engine, id === "owner:969" ? NARN : HUMAN, definition, "support"); peer.marks = {};
  if (counterpart?.primaryType === "aftermath") { const attached = injectCard(s.engine, HUMAN, counterpart, "support"); attached.attachedTo = peer.id; }
  const conflict = conflictFor(s.engine, peer.id, "intrigue"); conflict.targetCardId = peer.id;
  return { ...s, peer, peerDef: definition, conflict };
}
export function rating(s: ReturnType<typeof boostSetup>, ability: AbilityName) { return currentAbility(s.engine.state, s.engine.state.instances[s.peer.id], s.peerDef, ability, catalogMap()); }
export function useBoost(s: ReturnType<typeof boostSetup>) {
  must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
  if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, s.peer.id));
}
export function boostReady(s: ReturnType<typeof boostSetup>) { (s.engine as unknown as { beginReady(): void }).beginReady(); }
export function boostExpire(s: ReturnType<typeof boostSetup>) { (s.engine as unknown as { expireEndOfTurn(): void }).expireEndOfTurn(); }
export function probeSustainedBoost(card: CardDefinition, counterpart?: CardDefinition) {
  const s = boostSetup(card.id, counterpart); const before = Object.fromEntries((["diplomacy", "intrigue", "psi", "leadership"] as const).map(ability => [ability, rating(s, ability)]));
  const qualifies = card.id === "owner:570" ? s.peerDef.boldTraits.some(trait => /Gaim/i.test(trait)) : card.id === "owner:985" ? s.peerDef.boldTraits.some(trait => /Media/i.test(trait)) : card.id === "owner:1228" ? (s.peerDef.printedAbilities.psi ?? 0) > 0 : true;
  const result = chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`);
  if (!qualifies) {
    if (result.ok && s.engine.state.pending?.resume.flow === "activate-target") expect(s.engine.state.pending.options.some(o => o.id === s.peer.id)).toBe(false);
    expect(rating(s, "diplomacy")).toBe(before.diplomacy); return s;
  }
  must(result); if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, s.peer.id));
  expect(s.engine.state.instances[s.subject.id].rotated).toBe(true); expect(s.subject.sustainedAbility).toBeDefined();
  if (counterpart?.primaryType === "aftermath" && getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.aftermath?.hostCannotIncreaseAbilitiesExceptHealing) {
    for (const ability of ["diplomacy", "intrigue", "psi", "leadership"] as const) expect(rating(s, ability)).toBe(before[ability]);
    return s;
  }
  if (card.id === "owner:969" && s.peerDef.name !== "Narn Agitator") expect(rating(s, "diplomacy")).toBe(before.diplomacy);
  else if (card.id === "owner:1228") expect(rating(s, "psi")).toBe(before.psi + 5);
  else if (card.id === "owner:1441") expect(rating(s, "intrigue")).toBe(before.intrigue + 4);
  else {
    const amount = card.id === "owner:985" ? 3 : 1;
    for (const ability of ["diplomacy", "intrigue", "psi", "leadership"] as const) expect(rating(s, ability)).toBe(before[ability] + (before[ability] > 0 ? amount : 0));
  }
  return s;
}
