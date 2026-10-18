import { expect } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { currentAbility } from "@b5/engine-kernel";
import type { CardDefinition, AbilityName } from "@b5/rules-api";
import { HUMAN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { characterCountSetup } from "./character-count-fixtures";
export const telepathGroupIds = ["owner:77", "owner:253", "owner:869", "owner:905", "owner:1294"];
export const telepathCard = (id: string) => OWNER_POOL.find(c => c.id === id)!;
export function telepathSetup(id: string, counterpart?: CardDefinition) {
  const s = characterCountSetup(telepathCard(id));
  const peerDef = counterpart?.primaryType === "character" ? counterpart : telepathCard(id === "owner:77" || id === "owner:869" ? "owner:1197" : "owner:1228");
  const peer = injectCard(s.engine, HUMAN, peerDef, "support"); peer.marks = {};
  if (counterpart?.primaryType === "aftermath") { const attachment = injectCard(s.engine, HUMAN, counterpart, "support"); attachment.attachedTo = peer.id; }
  return { ...s, peerDef, peer };
}
export function telepathRating(s: ReturnType<typeof telepathSetup>, ability: AbilityName) { return currentAbility(s.engine.state, s.engine.state.instances[s.peer.id], s.peerDef, ability, catalogMap()); }
export function useTelepath(s: ReturnType<typeof telepathSetup>) { must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`)); if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, s.peer.id)); }
export function probeTelepathGroup(card: CardDefinition, counterpart?: CardDefinition) {
  const s = telepathSetup(card.id, counterpart);
  if (counterpart && counterpart.primaryType !== "character" && counterpart.primaryType !== "aftermath") {
    const price = () => s.engine["sponsorCost"](factionOf(s.engine, HUMAN), counterpart);
    const discounted = price(); s.subject.suppressed = true; const ordinary = price(); s.subject.suppressed = false;
    if (typeof ordinary === "number") expect(discounted).toBe(Math.max(0, ordinary - (counterpart.boldTraits.some(t => /Ranger/i.test(t)) ? 2 : 0)));
    else expect(discounted).toBe("illegal");
  }
  const ability: AbilityName = card.id === "owner:905" ? "leadership" : card.id === "owner:1294" ? "intrigue" : "diplomacy";
  const before = telepathRating(s, ability), psi = telepathRating(s, "psi");
  const qualifies = card.id !== "owner:77" || s.peerDef.boldTraits.some(t => /Ranger/i.test(t));
  const result = chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`);
  if (!qualifies) {
    if (result.ok && s.engine.state.pending?.resume.flow === "activate-target") expect(s.engine.state.pending.options.some(o => o.id === s.peer.id)).toBe(false);
    expect(telepathRating(s, ability)).toBe(before); return s;
  }
  must(result); if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, s.peer.id));
  const blocked = counterpart?.primaryType === "aftermath" && getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.aftermath?.hostCannotIncreaseAbilitiesExceptHealing;
  expect(telepathRating(s, ability)).toBe(before + (blocked ? 0 : card.id === "owner:77" || card.id === "owner:869" ? 2 : Math.ceil(psi / 2)));
  expect(s.engine.state.instances[s.subject.id].rotated).toBe(true);
  return s;
}
