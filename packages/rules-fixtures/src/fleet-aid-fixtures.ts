import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { characterCountSetup } from "./character-count-fixtures";
export const fleetAidIds = ["owner:1426", "owner:1427", "owner:1428", "owner:1429", "owner:405"];
export const fleetAidCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function fleetAidSetup(id: string, counterpart?: CardDefinition) {
  const s = characterCountSetup(fleetAidCard(id));
  const peerDef = counterpart?.primaryType === "fleet" ? counterpart : OWNER_POOL.find(card =>
    card.primaryType === "fleet" && card.printedRace === s.definition.printedRace && card.id !== id &&
    card.coverageByRuleset["published-original-v1"] === "enabled")!;
  const peer = id === "owner:405" ? s.subject : injectCard(s.engine, NARN, peerDef, "support");
  const conflict = conflictFor(s.engine, peer.id, "military");
  if (counterpart?.primaryType === "conflict") {
    const card = injectCard(s.engine, HUMAN, counterpart, "support");
    conflict.cardInstanceId = card.id;
    conflict.revealedCardId = card.id;
    conflict.behaviorId = counterpart.behaviorRefsByRuleset["published-original-v1"];
  }
  return { ...s, peer, conflict, peerDef: id === "owner:405" ? s.definition : peerDef };
}
export function fleetMilitary(s: ReturnType<typeof fleetAidSetup>) {
  return currentAbility(s.engine.state, s.engine.state.instances[s.peer.id], s.peerDef, "military", catalogMap());
}
export function useFleetAid(s: ReturnType<typeof fleetAidSetup>) {
  must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
  if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, s.peer.id));
}
export function probeFleetAid(definition: CardDefinition, counterpart?: CardDefinition) {
  if (definition.id === "owner:405") {
    const engine = startAction(); const seat = factionOf(engine, HUMAN); seat.race = "Drakh"; seat.influenceRating = 50;
    // Printed bold trait only: no unsupported ambassador effect is executed.
    const ambassadorDef = counterpart?.primaryType === "character" ? counterpart : fleetAidCard("owner:1348");
    const ambassador = injectCard(engine, HUMAN, ambassadorDef, "support"); ambassador.marks = {};
    const subject = injectCard(engine, HUMAN, definition, "hand");
    const sponsor = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]; sponsor.rotated = false; seat.drakh=true; sponsor.loyaltyRace="Drakh";
    must(chooseAction(engine, HUMAN, `sponsor:${subject.id}`));
    if (engine.state.pending?.resume.flow === "sponsor-pick") must(play(engine, HUMAN, sponsor.id));
    const matches = ambassadorDef.boldTraits.some(trait => /^Drakh Ambassador\.?$/i.test(trait));
    expect(seat.appliedInfluence).toBe(definition.printedCost! - (matches ? 2 : 0));
    subject.normalDamage = 3;
    (engine as unknown as { beginReady(): void }).beginReady();
    expect(subject.normalDamage).toBe(2);
    return;
  }
  const s = fleetAidSetup(definition.id, counterpart); const before = fleetMilitary(s);
  const leader = counterpart?.primaryType === "character" && (counterpart.printedAbilities.leadership ?? 0) > 0
    ? injectCard(s.engine, HUMAN, counterpart, "support") : undefined;
  if (leader) must(chooseAction(s.engine, HUMAN, `lead:${leader.id}:${s.subject.id}`));
  const matches = s.peerDef.printedRace === definition.printedRace;
  const result = chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`);
  if (!matches) {
    if (result.ok && s.engine.state.pending?.resume.flow === "activate-target") expect(s.engine.state.pending.options.some(option => option.id === s.peer.id)).toBe(false);
    expect(fleetMilitary(s)).toBe(before); return;
  }
  must(result); if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, s.peer.id));
  expect(fleetMilitary(s)).toBe(before + 2);
  expect(s.subject.rotated).toBe(true);
  expect(s.engine.state.conflicts.some(conflict => conflict.commitments.some(value => value.instanceId === s.subject.id))).toBe(false);
  if (leader) {
    (s.engine as unknown as { markNeutralized(card: typeof s.peer): void }).markNeutralized(s.peer);
    expect(s.subject.neutralized).toBe(true);
    expect(leader.neutralized).toBe(true);
  }
}
