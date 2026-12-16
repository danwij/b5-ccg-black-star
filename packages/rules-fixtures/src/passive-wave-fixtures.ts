import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { currentAbility, type Engine, type MatchState } from "@b5/engine-kernel";
import type { CardDefinition, AbilityName } from "@b5/rules-api";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";

export const passiveWaveNames = ["Diplomatic Channels", "Merciless", "Life Pods", "Cynthia & Rosa", "David"];
export function waveCard(name: string) { return OWNER_POOL.find((card) => card.name === name)!; }
export function chooseAction(engine: Engine, actor: string, option: string) {
  engine.state.pending = { decisionId: `wave-action-${engine.state.nextSerial++}`, chooserSeat: actor, kind: "action", optional: false,
    visibility: "public", prompt: "Action", publicPrompt: "Action", options: [{ id: option, label: option }],
    min: 1, max: 1, resume: { flow: "action" } };
  return play(engine, actor, option);
}
export function conflictFor(engine: Engine, targetId: string, ability: AbilityName = "diplomacy") {
  const target = engine.state.instances[targetId];
  const conflict: MatchState["conflicts"][number] = {
    id: `wave-conflict-${engine.state.nextSerial++}`, origin: "card", initiatorSeat: HUMAN, type: ability,
    cardInstanceId: null, revealedCardId: null, behaviorId: `conflict.${ability}`, faceDown: false, status: "initiated",
    resolveFirst: false, rewardMargin: null, multiSide: false, war: false, automaticOpposition: 0,
    targetLocationId: null, targetFactionSeat: null, targetCardId: null, alternateParticipationAbilities: [], participantHalfDamageSeats: [],
    commitments: [{ instanceId: targetId, seatId: target.controllerSeat, sideSeat: target.controllerSeat, role: "oppose", sourceAbility: ability, asAbility: ability }],
    won: null, rewardThresholdMet: null, contested: null, support: 0, opposition: 0, sides: {}, declarationOrder: 0,
    immediateAftermaths: [], selectedFilter: null, locationsCapturedIds: [], locationsNeutralizedIds: [],
  };
  engine.state.conflicts = [conflict]; return conflict;
}
export function passiveSetup(definition: CardDefinition, counterpart?: CardDefinition) {
  const engine = startAction();
  factionOf(engine, HUMAN).influenceRating = 50; factionOf(engine, HUMAN).appliedInfluence = 0;
  const subject = injectCard(engine, HUMAN, definition, "hand");
  const host = counterpart && definition.primaryType === "enhancement"
    ? injectCard(engine, HUMAN, counterpart, counterpart.primaryType === "fleet" ? "support" : "innerCircle")
    : cards(engine.state, HUMAN, definition.name === "Life Pods" ? "fixture.human.cruiser" : "fixture.human.ambassador")[0];
  if (counterpart && definition.primaryType === "enhancement") host.marks = {}; // Printed marks are read from the definition, not duplicated as placed marks.
  host.zone = definition.name === "Life Pods" ? "support" : "innerCircle"; host.faceDown = false;
  const sponsor = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]; sponsor.rotated = false;
  if (definition.primaryType === "enhancement" && definition.raceRestricted) sponsor.loyaltyRace = definition.printedRace!;
  must(chooseAction(engine, HUMAN, `sponsor:${subject.id}`));
  for (let i = 0; i < 20 && engine.state.pending; i++) {
    const pending = engine.state.pending;
    if (pending.resume.flow === "action") break;
    const option = pending.resume.flow === "sponsor-pick" ? sponsor.id : pending.kind === "response" ? "decline" : host.id;
    must(play(engine, pending.chooserSeat, option));
  }
  return { engine, subject, host, sponsor };
}
export function probePassiveWave(definition: CardDefinition, counterpart?: CardDefinition) {
  const setup = passiveSetup(definition, counterpart);
  const { engine, subject, host } = setup;
  expect(subject.zone).toBe("support");
  if (definition.primaryType === "enhancement") expect(subject.attachedTo).toBe(host.id);
  if (definition.name === "Diplomatic Channels") {
    engine.state.babylon5Influence = 14;
    const boosted = currentAbility(engine.state, host, catalogMap().get(host.definitionId)!, "diplomacy", catalogMap());
    subject.zone = "discard";
    expect(boosted - currentAbility(engine.state, host, catalogMap().get(host.definitionId)!, "diplomacy", catalogMap())).toBe(3);
  } else if (definition.name === "Merciless") {
    host.rotated = false; host.neutralized = false; host.neutralizedAtTurn = null;
    host.printedDelta.diplomacy = 4; host.printedDelta.leadership = 20; host.marks.shadow = 2;
    const target = cards(engine.state, NARN, "fixture.narn.ambassador")[0]; target.printedDelta.leadership = 30;
    const conflict = conflictFor(engine, target.id);
    const expected = currentAbility(engine.state, host, catalogMap().get(host.definitionId)!, "diplomacy", catalogMap()) + 2 + 2 * (catalogMap().get(host.definitionId)!.printedMarks.strife ?? 0);
    must(chooseAction(engine, HUMAN, `attack:${host.id}:${target.id}:${conflict.id}`));
    expect(target.normalDamage).toBe(expected);
  } else if (definition.name === "Life Pods") {
    const leader = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]; leader.rotated = false;
    must(chooseAction(engine, HUMAN, `lead:${leader.id}:${host.id}`));
    const attacker = injectCard(engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    attacker.printedDelta.military = 50;
    const conflict = conflictFor(engine, host.id, "military");
    must(chooseAction(engine, NARN, `attack:${attacker.id}:${host.id}:${conflict.id}`));
    expect(host.neutralized).toBe(true); expect(leader.neutralized).toBe(false);
  } else if (definition.name === "Cynthia & Rosa") {
    subject.normalDamage = 2;
    expect(currentAbility(engine.state, subject, definition, "psi", catalogMap())).toBe(5);
    const attacker = cards(engine.state, NARN, "fixture.narn.ambassador")[0]; attacker.printedDelta.diplomacy = 0; attacker.rotated = false;
    const conflict = conflictFor(engine, subject.id);
    must(chooseAction(engine, NARN, `attack:${attacker.id}:${subject.id}:${conflict.id}`));
    expect(subject.neutralized).toBe(true);
    expect(currentAbility(engine.state, subject, definition, "psi", catalogMap())).toBe(0);
  } else if (definition.name === "David") {
    const target = counterpart ? injectCard(engine, NARN, counterpart, "support") : cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    const conflict = conflictFor(engine, target.id); conflict.initiatorSeat = NARN;
    expect(chooseAction(engine, HUMAN, `support:${subject.id}:${conflict.id}`).ok).toBe(false);
    engine.state.conflicts[0].targetFactionSeat = HUMAN;
    must(chooseAction(engine, HUMAN, `support:${subject.id}:${conflict.id}`));
    expect(engine.state.instances[subject.id].rotated).toBe(true);
  }
  return setup;
}
