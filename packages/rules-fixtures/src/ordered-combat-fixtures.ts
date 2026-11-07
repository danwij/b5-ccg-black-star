import { expect } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { characterCountSetup } from "./character-count-fixtures";
export const orderedCombatIds = ["owner:76", "owner:231", "owner:403", "owner:1618", "owner:1648"];
export const orderedCard = (id: string) => OWNER_POOL.find(c => c.id === id)!;
export function orderedSetup(id: string, counterpart?: CardDefinition) {
  const s = characterCountSetup(orderedCard(id));
  s.subject.marks = {};
  s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!].printedDelta.leadership = 50;
  const ability = s.definition.primaryType === "fleet" ? "military" as const : id === "owner:231" ? "psi" as const : "diplomacy" as const;
  const peerDef = counterpart?.primaryType === s.definition.primaryType ? counterpart : catalogMap().get(s.definition.primaryType === "fleet" ? "fixture.narn.cruiser" : "fixture.narn.diplomat")!;
  const peer = injectCard(s.engine, NARN, peerDef, "support"); peer.marks = {};
  s.subject.printedDelta[ability] = 4 - (s.definition.printedAbilities[ability] ?? 0);
  peer.printedDelta[ability] = 6 - (peerDef.printedAbilities[ability] ?? 0);
  if (counterpart?.primaryType === "enhancement" && s.definition.primaryType === "fleet") {
    const attachment = injectCard(s.engine, NARN, counterpart, "support"); attachment.attachedTo = peer.id;
  }
  if (counterpart?.primaryType === "character" && s.definition.primaryType === "fleet") {
    const leader = injectCard(s.engine, NARN, counterpart, "innerCircle"); leader.leaderOf = peer.id;
  }
  const conflict = conflictFor(s.engine, peer.id, ability);
  return { ...s, peer, peerDef, conflict, ability };
}
export function orderedAttack(s: ReturnType<typeof orderedSetup>, reverse = false) {
  if (reverse) { s.conflict = conflictFor(s.engine, s.subject.id, s.ability); return chooseAction(s.engine, NARN, `attack:${s.peer.id}:${s.subject.id}:${s.conflict.id}`); }
  return chooseAction(s.engine, HUMAN, `attack:${s.subject.id}:${s.peer.id}:${s.conflict.id}`);
}
export function probeOrderedCombat(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = orderedSetup(definition.id, counterpart);
  if (definition.id === "owner:231") {
    s.subject.marks.doom = 2; const ambassador = s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!];
    ambassador.printedDelta.leadership = 50; const before = ambassador.normalDamage;
    if (counterpart?.primaryType === "fleet") {
      const fleet = injectCard(s.engine, HUMAN, counterpart, "support");
      s.subject.printedDelta.leadership = 20; s.conflict = conflictFor(s.engine, fleet.id, "military");
      must(chooseAction(s.engine, HUMAN, `lead:${s.subject.id}:${fleet.id}`));
    } else must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${s.conflict.id}`));
    expect(ambassador.normalDamage).toBe(before + 2 + (s.definition.printedMarks.doom ?? 0)); return s;
  }
  if (definition.id === "owner:76") {
    s.peer.marks.doom = 1; expect(orderedAttack(s, true).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].normalDamage).toBe(0); return s;
  }
  if (definition.id === "owner:1618") {
    const lost = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support");
    lost.neutralized = true; lost.neutralizedAtTurn = s.engine.state.turn; lost.neutralizedAtGeneration = lost.entryGeneration;
    const before = (s.engine as unknown as { outgoingDamage(card: typeof s.subject, ability: typeof s.ability): number }).outgoingDamage(s.subject, s.ability);
    expect(before).toBe(currentAbility(s.engine.state, s.subject, s.definition, s.ability, catalogMap()) + 2);
    lost.zone = "discard"; expect((s.engine as unknown as { outgoingDamage(card: typeof s.subject, ability: typeof s.ability): number }).outgoingDamage(s.subject, s.ability)).toBe(before - 2);
  }
  // The sampled printing's own immunity/participation restriction remains authoritative.
  const result = orderedAttack(s);
  must(result); expect(s.engine.state.instances[s.subject.id].rotated).toBe(true);
  return s;
}
