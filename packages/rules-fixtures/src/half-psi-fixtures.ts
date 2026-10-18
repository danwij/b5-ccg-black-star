import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";

export const halfPsiEventNames = ["Hidden Hand", "Psionic Sabotage", "Say What They Want"] as const;
export const halfPsiConflictType: Record<(typeof halfPsiEventNames)[number], "intrigue" | "military" | "diplomacy"> = {
  "Hidden Hand": "intrigue",
  "Psionic Sabotage": "military",
  "Say What They Want": "diplomacy",
};

export const halfPsiCard = (name: string) => OWNER_POOL.find((card) => card.name === name)!;

export function halfPsiSetup(definition: CardDefinition) {
  const engine = startAction();
  factionOf(engine, HUMAN).influenceRating = 30;
  factionOf(engine, HUMAN).appliedInfluence = 0;
  const subject = injectCard(engine, HUMAN, definition, "hand");
  const teep = injectCard(engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
  teep.printedDelta.psi = 5 - (catalogMap().get(teep.definitionId)?.printedAbilities.psi ?? 0);
  teep.printedDelta.intrigue = -(catalogMap().get(teep.definitionId)?.printedAbilities.intrigue ?? 0);
  teep.printedDelta.diplomacy = -(catalogMap().get(teep.definitionId)?.printedAbilities.diplomacy ?? 0);
  teep.rotated = false;
  return { engine, subject, teep, definition };
}

export function finishHalfPsiEvent(setup: ReturnType<typeof halfPsiSetup>, conflictType: "intrigue" | "military" | "diplomacy") {
  const target = cards(setup.engine.state, NARN, "fixture.narn.ambassador")[0];
  const conflict = conflictFor(setup.engine, target.id, conflictType === "military" ? "diplomacy" : conflictType);
  conflict.type = conflictType;
  conflict.initiatorSeat = NARN;
  conflict.commitments = [];
  must(chooseAction(setup.engine, HUMAN, `play:${setup.subject.id}`));
  if (setup.engine.state.pending?.resume.flow === "target") must(play(setup.engine, HUMAN, conflict.id));
  expect((conflict.alternateOppositionAbilities ?? []).includes("psi")).toBe(true);
  expect((conflict.halfAlternateOppositionAbilities ?? []).includes("psi")).toBe(true);
  return conflict;
}

export function probeHalfPsiEvent(card: CardDefinition) {
  const setup = halfPsiSetup(card);
  const conflict = finishHalfPsiEvent(setup, halfPsiConflictType[card.name as (typeof halfPsiEventNames)[number]]);
  must(chooseAction(setup.engine, HUMAN, `oppose:${setup.teep.id}:${conflict.id}`));
  const commitment = conflict.commitments.find((entry) => entry.instanceId === setup.teep.id)!;
  expect(commitment.sourceAbility).toBe("psi");
  expect(commitment.halfContribution).toBe(true);
  const psi = currentAbility(setup.engine.state, setup.teep, catalogMap().get(setup.teep.definitionId)!, "psi", catalogMap());
  (setup.engine as unknown as { scoreConflict(value: typeof conflict): void }).scoreConflict(conflict);
  expect(conflict.opposition).toBe(Math.ceil(psi / 2));
  return setup;
}

export function undergroundSetup() {
  const definition = halfPsiCard("Underground Telepath");
  const engine = startAction();
  factionOf(engine, HUMAN).influenceRating = 40;
  factionOf(engine, HUMAN).appliedInfluence = 0;
  const subject = injectCard(engine, HUMAN, definition, "hand");
  const sponsor = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
  sponsor.rotated = false;
  must(chooseAction(engine, HUMAN, `sponsor:${subject.id}`));
  while (engine.state.pending?.resume.flow === "sponsor-pick") must(play(engine, HUMAN, sponsor.id));
  subject.printedDelta.intrigue = -(definition.printedAbilities.intrigue ?? 0);
  subject.rotated = false;
  return { engine, subject, sponsor, definition };
}

export function probeUndergroundTelepath(card: CardDefinition) {
  const s = undergroundSetup();
  expect(s.subject.zone).toBe("support");
  const target = cards(s.engine.state, NARN, "fixture.narn.ambassador")[0];
  const conflict = conflictFor(s.engine, target.id, "intrigue");
  conflict.initiatorSeat = NARN;
  conflict.commitments = [];
  must(chooseAction(s.engine, HUMAN, `oppose:${s.subject.id}:${conflict.id}`));
  const commitment = conflict.commitments.find((entry) => entry.instanceId === s.subject.id)!;
  expect(commitment.sourceAbility).toBe("psi");
  expect(commitment.asAbility).toBe("intrigue");
  expect(commitment.halfContribution).toBe(true);
  void card;
  return s;
}

export function strategicSetup() {
  const definition = halfPsiCard("Strategic Reassignment");
  const engine = startAction();
  factionOf(engine, HUMAN).influenceRating = 20;
  factionOf(engine, HUMAN).appliedInfluence = 0;
  const subject = injectCard(engine, HUMAN, definition, "hand");
  const leader = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
  const fleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
  fleet.zone = "support";
  leader.zone = "innerCircle";
  leader.rotated = true;
  leader.leaderOf = fleet.id;
  leader.sustainLeadership = true;
  return { engine, subject, leader, fleet, definition };
}

export function probeStrategicReassignment(card: CardDefinition) {
  const s = strategicSetup();
  must(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`));
  if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, HUMAN, s.leader.id));
  expect(s.leader.leaderOf).toBeNull();
  expect(s.leader.rotated).toBe(true);
  expect(s.leader.sustainLeadership).toBe(false);
  expect(s.subject.zone).toBe("discard");
  void card;
  return s;
}
