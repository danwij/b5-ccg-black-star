import { expect } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { currentAbility } from "@b5/engine-kernel";
import type { AbilityName, CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { characterCountSetup } from "./character-count-fixtures";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
export const factionGroupIds = ["owner:839", "owner:942", "owner:1224", "owner:1664", "owner:1695"];
export const factionGroupCard = (id: string) => OWNER_POOL.find(c => c.id === id)!;
export function factionGroupSetup(id: string, counterpart?: CardDefinition) {
  const s = characterCountSetup(factionGroupCard(id));
  const peerDef = counterpart?.primaryType === "character" ? counterpart : factionGroupCard(id === "owner:1224" ? "owner:908" : "owner:909");
  const peer = injectCard(s.engine, HUMAN, peerDef, "support"); peer.marks = {};
  return { ...s, peerDef, peer };
}
export function factionGroupRating(s: ReturnType<typeof factionGroupSetup>, ability: AbilityName) { return currentAbility(s.engine.state, s.engine.state.instances[s.peer.id], s.peerDef, ability, s.engine["deps"].catalog); }
export function groupConflict(s: ReturnType<typeof factionGroupSetup>, targetId?: string) {
  const c = conflictFor(s.engine, s.peer.id, "intrigue"); c.initiatorSeat = NARN; if (s.definition.id === "owner:942") c.type = "military"; c.commitments = []; c.targetFactionSeat = targetId ? null : HUMAN; c.targetCardId = targetId ?? null; c.initiationAutomaticSupport = 2; return c;
}
export function resolveGroupConflict(s: ReturnType<typeof factionGroupSetup>) {
  s.engine.state.pending = null; s.engine.state.passMarks = []; s.engine.state.resumeStack = []; s.engine.state.cursor = 0;
  must(chooseAction(s.engine, HUMAN, "pass")); must(play(s.engine, NARN, "pass"));
}
export function probeFactionGroup(card: CardDefinition, counterpart?: CardDefinition) {
  const s = factionGroupSetup(card.id, counterpart); expect(s.subject.zone).toBe("support");
  if (card.id === "owner:839") {
    const target = counterpart ? counterpart.id === card.id ? s.subject : injectCard(s.engine, HUMAN, counterpart, counterpart.primaryType === "agenda" ? "agenda" : "support") : s.peer;
    const c = groupConflict(s, target.id); resolveGroupConflict(s); expect(c.opposition).toBe(3); expect(c.won).toBe(false); expect(c.commitments).toHaveLength(0); expect(c.contested).toBe(false);
  } else if (card.id === "owner:942") {
    const before = factionGroupRating(s, "leadership"), c = groupConflict(s); c.war = true;
    if (counterpart?.primaryType === "conflict") { const effect = getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])!.conflict!; c.war = effect.war; c.type = effect.conflictType; }
    expect(factionGroupRating(s, "leadership")).toBe(before + (c.war ? 1 : 0)); c.status = "canceled"; expect(factionGroupRating(s, "leadership")).toBe(before);
  } else if (card.id === "owner:1695") {
    expect(factionOf(s.engine, HUMAN).unrest).toBe(2);
    const targetDef = counterpart ?? s.peerDef, price = () => s.engine["sponsorCost"](factionOf(s.engine, HUMAN), targetDef), discounted = price(); s.subject.suppressed = true; const base = price(); s.subject.suppressed = false;
    const qualifies = targetDef.printedRace === "Minbari" && (targetDef.primaryType === "fleet" || (targetDef.primaryType === "character" && (targetDef.printedAbilities.leadership ?? 0) > 0));
    expect(discounted).toBe(typeof base === "number" ? Math.max(0, base - (qualifies ? 2 : 0)) : "illegal");
    if (!counterpart) { s.peer.zone = "discard"; const target = injectCard(s.engine, HUMAN, targetDef, "hand"); s.sponsor.rotated = false; const before = factionOf(s.engine, HUMAN).appliedInfluence; must(chooseAction(s.engine, HUMAN, `sponsor:${target.id}`)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(Math.max(0, targetDef.printedCost! - 2)); expect(target.zone).toBe("support"); expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(true); }
  } else {
    expect(factionOf(s.engine, HUMAN).unrest).toBe(2); s.subject.suppressed = true; const abilities = ["diplomacy", "intrigue", "psi", "leadership"] as const, base = Object.fromEntries(abilities.map(a => [a, factionGroupRating(s, a)])); s.subject.suppressed = false;
    const religious = s.peerDef.boldTraits.some(t => /Religious Caste/i.test(t)), warrior = s.peerDef.boldTraits.some(t => /Warrior Caste/i.test(t)), worker = s.peerDef.boldTraits.some(t => /Worker Caste/i.test(t));
    for (const ability of abilities) {
      let delta = 0;
      if (s.peerDef.printedRace === "Minbari") {
        if (card.id === "owner:1224") delta = worker || warrior ? -1 : religious && (ability === "diplomacy" || ability === "leadership") ? 1 : 0;
        else delta = worker || religious ? -1 : warrior && (ability === "intrigue" || ability === "leadership") ? 1 : 0;
      }
      expect(factionGroupRating(s, ability)).toBe(Math.max(0, base[ability] + delta));
    }
  }
  return s;
}
