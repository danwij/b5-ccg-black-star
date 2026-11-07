import {ignoresNormalDamage} from "../../engine-kernel/src/action-lifetime";
import { expect } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { characterCountSetup } from "./character-count-fixtures";

export const utilityCharacterIds = ["owner:70", "owner:672", "owner:747", "owner:828", "owner:930"];
export const utilityCard = (id: string) => OWNER_POOL.find((card) => card.id === id)!;
export function utilitySetup(id: string, counterpart?: CardDefinition) {
  const s = characterCountSetup(utilityCard(id));
  const peerDef = counterpart ?? catalogMap().get(id === "owner:747" ? "fixture.minbari.diplomat" : "fixture.human.diplomat")!;
  const peer = injectCard(s.engine, HUMAN, peerDef, "support");
  if (id === "owner:828") peer.marks = { shadow: 1, doom: 1 };
  return { ...s, peer, peerDef };
}
export function promoteUtility(s: ReturnType<typeof utilitySetup>) {
  s.sponsor.rotated = false;
  must(chooseAction(s.engine, HUMAN, `promote:${s.subject.id}`));
  if (s.engine.state.pending?.resume.flow === "promote-pick") must(play(s.engine, HUMAN, s.sponsor.id));
}
export function unrestIncrease(s: ReturnType<typeof utilitySetup>, actor = NARN, amount = 2) {
  factionOf(s.engine, actor).unrest = Math.min(5, factionOf(s.engine, actor).unrest + amount);
  s.engine.state.changeLog.push({ id: `utility-unrest-${s.engine.state.nextSerial++}`, kind: "unrest", unrestSeatId: actor, amount,
    turn: s.engine.state.turn, sequence: ++s.engine.state.sequence, reversed: false });
}
export function useUtility(s: ReturnType<typeof utilitySetup>, target = s.peer.id, mark = "shadow") {
  must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
  if (s.engine.state.pending?.resume.flow === "target" || s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, target));
  if (s.engine.state.pending?.resume.flow === "activate-purge-mark") must(play(s.engine, HUMAN, mark));
}
export function probeUtilityCharacter(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = utilitySetup(definition.id, counterpart);
  if (definition.id === "owner:70") {
    promoteUtility(s);
    const fleetDef = counterpart?.primaryType === "fleet" ? counterpart : catalogMap().get("fixture.human.cruiser")!;
    const fleet = injectCard(s.engine, HUMAN, fleetDef, "support");
    must(chooseAction(s.engine, HUMAN, `lead:${s.subject.id}:${fleet.id}`));
    fleet.normalDamage = 1;
    (s.engine as unknown as { beginReady(): void }).beginReady();
    expect(s.subject.rotated).toBe(false); expect(s.subject.sustainLeadership).toBe(false);
  } else if (definition.id === "owner:672") {
    unrestIncrease(s); const before = factionOf(s.engine, HUMAN).appliedInfluence;
    useUtility(s); expect(factionOf(s.engine, NARN).unrest).toBe(2);
    expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(7); expect(s.subject.rotated).toBe(true);
  } else if (definition.id === "owner:747") {
    if (s.peerDef.primaryType !== "character" || s.peerDef.printedRace !== "Minbari") {
      must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
      expect(s.engine.state.pending?.options.some((option) => option.id === s.peer.id) ?? false).toBe(false);
      return s;
    }
    useUtility(s);
    expect(ignoresNormalDamage(s.engine.state,s.peer)).toBe(true);
    s.peer.normalDamage = 100;
    must(chooseAction(s.engine, NARN, "pass"));
    expect(s.peer.neutralized).toBe(false);
    expect(currentAbility(s.engine.state, s.peer, s.peerDef, "diplomacy", catalogMap())).toBe(s.peerDef.printedAbilities.diplomacy ?? 0);
  } else if (definition.id === "owner:828") {
    useUtility(s); expect(s.subject.rotated).toBe(true); expect(s.peer.rotated).toBe(true);
    expect(s.peer.marks.shadow).toBe(0); expect(s.peer.marks.doom).toBe(1);
  } else {
    promoteUtility(s); factionOf(s.engine, HUMAN).influenceRating = 5; factionOf(s.engine, HUMAN).appliedInfluence = 0;
    s.sponsor.rotated = false;
    must(chooseAction(s.engine, HUMAN, "build"));
    if (s.engine.state.pending?.resume.flow === "build-pick") must(play(s.engine, HUMAN, s.subject.id));
    expect(factionOf(s.engine, HUMAN).influenceRating).toBe(7); expect(s.subject.rotated).toBe(true);
    if (counterpart?.primaryType === "contingency") {
      const contingency = injectCard(s.engine, HUMAN, counterpart, "hand");
      const result = chooseAction(s.engine, HUMAN, `place:${contingency.id}`);
      if (result.ok) expect(s.engine.state.pending?.options.some((option) => option.id === s.subject.id) ?? false).toBe(false);
      expect(s.engine.state.instances[contingency.id].attachedTo).not.toBe(s.subject.id);
    }
  }
  return s;
}
