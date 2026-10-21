import { getBehavior } from "@b5/card-behaviors";
import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { AbilityName, CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { characterCountSetup } from "./character-count-fixtures";

export const attackTraitIds = ["owner:33", "owner:360", "owner:746", "owner:884", "owner:852"];
export const attackTraitCard = (id: string) => OWNER_POOL.find((card) => card.id === id)!;
export function attackTraitSetup(id: string, counterpart?: CardDefinition) {
  const definition = attackTraitCard(id);
  const s = characterCountSetup(definition);
  const ability: AbilityName = definition.primaryType === "fleet" ? "military" : "intrigue";
  const peerDef = counterpart?.primaryType === definition.primaryType ? counterpart : catalogMap().get(definition.primaryType === "fleet" ? "fixture.narn.cruiser" : "fixture.narn.diplomat")!;
  const peer = injectCard(s.engine, NARN, peerDef, "support");
  peer.marks = {}; // Printed marks are counted from the definition by the authority.
  // A sufficiently large, explicit capacity keeps ordinary attack effects distinguishable.
  s.subject.printedDelta[ability] = 20;
  peer.printedDelta[ability] = 2 - (peerDef.printedAbilities[ability] ?? 0);
  const conflict = conflictFor(s.engine, s.subject.id, ability);
  const leader = id === "owner:852" ? injectCard(s.engine, NARN, counterpart?.primaryType === "character" ? counterpart : catalogMap().get("fixture.narn.ambassador")!, "innerCircle") : undefined;
  if (leader) { leader.leaderOf = peer.id; leader.zeroed = true; leader.marks.destiny = 2; leader.marks.vorlon = 1; }
  // David participates only in conflicts his controller initiates or is targeted by.
  // Keep sampled combat legal while preserving that restriction.
  if ([peer, leader].some(card => card && getBehavior(catalogMap().get(card.definitionId)!.behaviorRefsByRuleset["published-original-v1"])?.character?.participationRequiresOwnOrTargetedConflict)) conflict.targetFactionSeat = NARN;
  return { ...s, peer, leader, conflict, ability };
}
export function attackSubject(s: ReturnType<typeof attackTraitSetup>) {
  return chooseAction(s.engine, s.peer.controllerSeat, `attack:${s.peer.id}:${s.subject.id}:${s.conflict.id}`);
}
export function traitRating(s: ReturnType<typeof attackTraitSetup>) {
  return currentAbility(s.engine.state, s.engine.state.instances[s.subject.id], s.definition, s.ability, catalogMap());
}
export function probeAttackTrait(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = attackTraitSetup(definition.id, counterpart);
  if (definition.id === "owner:360") {
    s.peer.printedDelta[s.ability] = 100;
    must(attackSubject(s));
    const outgoing = (catalogMap().get(s.peer.definitionId)!.printedAbilities[s.ability] ?? 0) + 100 + 2 * (catalogMap().get(s.peer.definitionId)!.printedMarks.strife ?? 0);
    const threshold = (definition.printedAbilities[s.ability] ?? 0) + 20;
    expect(s.subject.neutralized).toBe(true);
    expect(s.subject.severeDamage).toBe(outgoing - threshold + 1);
  } else {
    const before = traitRating(s);
    const attackStrength = currentAbility(s.engine.state, s.peer, catalogMap().get(s.peer.definitionId)!, s.ability, catalogMap()) + 2 * ((s.peer.marks.strife ?? 0) + (catalogMap().get(s.peer.definitionId)!.printedMarks.strife ?? 0));
    const unrest = factionOf(s.engine, NARN).unrest;
    const result = attackSubject(s);
    must(result);
    if (definition.id === "owner:33") expect(traitRating(s)).toBe(before - attackStrength + 1);
    if (definition.id === "owner:746") expect(factionOf(s.engine, NARN).unrest).toBe(Math.min(5, unrest + 1));
    if (definition.id === "owner:884") expect(s.subject.normalDamage).toBe(1);
    if (definition.id === "owner:852") expect(s.subject.normalDamage).toBe(attackStrength + 3 + (catalogMap().get(s.leader!.definitionId)!.printedMarks.destiny ?? 0) + (catalogMap().get(s.leader!.definitionId)!.printedMarks.vorlon ?? 0));
  }
  return s;
}
