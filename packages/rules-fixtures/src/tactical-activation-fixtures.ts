import { expect } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { CardDefinition, AbilityName } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { characterCountSetup } from "./character-count-fixtures";

export const tacticalIds = ["owner:250", "owner:830", "owner:913", "owner:1258", "owner:159"];
export const tacticalCard = (id: string) => OWNER_POOL.find((card) => card.id === id)!;
export const abilities = ["diplomacy", "intrigue", "psi", "military", "leadership"] as const;
export function tacticalSetup(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = definition.primaryType === "event" ? (() => {
    const engine = startAction(); factionOf(engine, HUMAN).influenceRating = 50; factionOf(engine, HUMAN).appliedInfluence = 0;
    return { engine, subject: injectCard(engine, HUMAN, definition, "hand"), definition };
  })() : characterCountSetup(definition);
  const peerDef = counterpart ?? catalogMap().get(definition.id === "owner:250" || definition.id === "owner:1258" || definition.id === "owner:159" ? "fixture.human.cruiser" : "fixture.human.diplomat")!;
  const peer = injectCard(s.engine, definition.id === "owner:913" || definition.id === "owner:159" || definition.id === "owner:250" ? NARN : HUMAN, peerDef, "support");
  if (definition.id === "owner:1258") { peer.normalDamage = 3; peer.severeDamage = 2; peer.printedDelta.military = 20; }
  if (definition.id === "owner:159") {
    const locationDef = [...catalogMap().values()].find((card) => card.primaryType === "location")!;
    const location = injectCard(s.engine, NARN, locationDef, "support");
    const conflict = conflictFor(s.engine, peer.id, "military"); conflict.commitments[0].role = "support"; conflict.targetLocationId = location.id;
  }
  return { ...s, peer, peerDef };
}
export function tacticalRating(s: ReturnType<typeof tacticalSetup>, ability: AbilityName) {
  return currentAbility(s.engine.state, s.engine.state.instances[s.peer.id], s.peerDef, ability, catalogMap());
}
export function useTactical(s: ReturnType<typeof tacticalSetup>) {
  const action = `${s.definition.primaryType === "event" ? "play" : "activate"}:${s.subject.id}`;
  must(chooseAction(s.engine, HUMAN, action));
  if (s.engine.state.pending?.resume.flow === "activate-target" || s.engine.state.pending?.resume.flow === "target") must(play(s.engine, HUMAN, s.peer.id));
}
export function probeTactical(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = tacticalSetup(definition, counterpart);
  const compatible = !counterpart || ((definition.id === "owner:250" || definition.id === "owner:159") ? counterpart.primaryType === "fleet"
    : definition.id === "owner:1258" ? counterpart.primaryType === "fleet" || counterpart.primaryType === "location" : counterpart.primaryType === "character");
  if (!compatible) {
    const action = `${definition.primaryType === "event" ? "play" : "activate"}:${s.subject.id}`;
    const result = chooseAction(s.engine, HUMAN, action);
    if (result.ok) expect(s.engine.state.pending?.options.some((option) => option.id === s.peer.id)).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
    return;
  }
  const before = abilities.map((ability) => tacticalRating(s, ability));
  useTactical(s);
  const target = s.engine.state.instances[s.peer.id];
  if (definition.id === "owner:250" || definition.id === "owner:830") {
    expect(s.engine["attackOutgoingBonus"](target)).toBe(2); expect(s.subject.rotated).toBe(true);
  } else if (definition.id === "owner:913") {
    expect(abilities.map((ability) => tacticalRating(s, ability))).toEqual(before.map((value) => Math.max(0, value - 2)));
    expect(s.subject.rotated).toBe(true);
  } else if (definition.id === "owner:1258") {
    expect(target.normalDamage).toBe(1); expect(target.severeDamage).toBe(2); expect(s.subject.rotated).toBe(true);
  } else {
    expect(tacticalRating(s, "military")).toBe(before[3]! + 5); expect(s.subject.zone).toBe("discard");
  }
}
