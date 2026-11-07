import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, factionOf, must, play } from "./helpers";
import { reverseScoped } from "./scoped-event-fixtures";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import {
  finishHalfPsiEvent,
  halfPsiCard,
  halfPsiConflictType,
  halfPsiEventNames,
  halfPsiSetup,
  probeHalfPsiEvent,
  probeStrategicReassignment,
  probeUndergroundTelepath,
  strategicSetup,
  undergroundSetup,
} from "./half-psi-fixtures";

describe("Half-Psi opposition / Strategic Reassignment: R1 Used As / Participation; C17", () => {
  it.each(halfPsiEventNames)("%s grants half-Psi opposition on the matching conflict type", (name) => {
    probeHalfPsiEvent(halfPsiCard(name));
  });

  it.each(halfPsiEventNames)("%s rejects a wrong conflict type", (name) => {
    const setup = halfPsiSetup(halfPsiCard(name));
    const wrong = name === "Hidden Hand" ? "diplomacy" : name === "Say What They Want" ? "intrigue" : "intrigue";
    const target = cards(setup.engine.state, NARN, "fixture.narn.ambassador")[0];
    const conflict = conflictFor(setup.engine, target.id, wrong);
    conflict.initiatorSeat = NARN;
    expect(chooseAction(setup.engine, HUMAN, `play:${setup.subject.id}`).ok).toBe(false);
    expect(factionOf(setup.engine, HUMAN).appliedInfluence).toBe(0);
    expect(setup.engine.state.instances[setup.subject.id].zone).toBe("hand");
  });

  it.each(halfPsiEventNames)("%s does not allow half-Psi support, only opposition", (name) => {
    const setup = halfPsiSetup(halfPsiCard(name));
    const conflict = finishHalfPsiEvent(setup, halfPsiConflictType[name]);
    expect(chooseAction(setup.engine, HUMAN, `support:${setup.teep.id}:${conflict.id}`).ok).toBe(false);
    expect(setup.engine.state.instances[setup.teep.id].rotated).toBe(false);
  });

  it("Hidden Hand rounds half Psi up and keeps the committed ability for attacks", () => {
    const setup = halfPsiSetup(halfPsiCard("Hidden Hand"));
    setup.teep.printedDelta.psi = 5 - (catalogMap().get(setup.teep.definitionId)?.printedAbilities.psi ?? 0);
    const conflict = finishHalfPsiEvent(setup, "intrigue");
    must(chooseAction(setup.engine, HUMAN, `oppose:${setup.teep.id}:${conflict.id}`));
    const psi = currentAbility(setup.engine.state, setup.teep, catalogMap().get(setup.teep.definitionId)!, "psi", catalogMap());
    expect(psi % 2).toBe(1);
    (setup.engine as unknown as { scoreConflict(value: typeof conflict): void }).scoreConflict(conflict);
    expect(conflict.opposition).toBe(Math.ceil(psi / 2));
    // Half-Psi opposition commits Psi, so attacks use Psi (C17 Used As).
    const attacker = cards(setup.engine.state, NARN, "fixture.narn.ambassador")[0];
    attacker.rotated = false;
    attacker.printedDelta.psi = 20;
    must(chooseAction(setup.engine, NARN, `attack:${attacker.id}:${setup.teep.id}:${conflict.id}`));
    expect(setup.teep.normalDamage > 0 || setup.teep.neutralized).toBe(true);
  });

  it("blanked Underground Telepath loses half-Psi Intrigue and cannot oppose without Intrigue", () => {
    const s = undergroundSetup();
    s.subject.suppressed = true;
    const target = cards(s.engine.state, NARN, "fixture.narn.ambassador")[0];
    const conflict = conflictFor(s.engine, target.id, "intrigue");
    conflict.initiatorSeat = NARN;
    conflict.commitments = [];
    expect(chooseAction(s.engine, HUMAN, `oppose:${s.subject.id}:${conflict.id}`).ok).toBe(false);
  });

  it("Underground Telepath executes half-Psi as Intrigue through sponsorship", () => {
    probeUndergroundTelepath(halfPsiCard("Underground Telepath"));
  });

  it("Underground Telepath cannot use half Psi as Diplomacy", () => {
    const s = undergroundSetup();
    s.subject.printedDelta.diplomacy = -(s.definition.printedAbilities.diplomacy ?? 0);
    const target = cards(s.engine.state, NARN, "fixture.narn.ambassador")[0];
    const conflict = conflictFor(s.engine, target.id, "diplomacy");
    conflict.initiatorSeat = NARN;
    conflict.commitments = [];
    expect(chooseAction(s.engine, HUMAN, `oppose:${s.subject.id}:${conflict.id}`).ok).toBe(false);
  });

  it("Strategic Reassignment clears leadership without readying", () => {
    probeStrategicReassignment(halfPsiCard("Strategic Reassignment"));
  });

  it("Strategic Reassignment rejects a character who is not leading", () => {
    const s = strategicSetup();
    s.leader.leaderOf = null;
    expect(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`).ok).toBe(false);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });

  it("Strategic Reassignment rejects another player's leader", () => {
    const s = strategicSetup();
    s.leader.controllerSeat = NARN;
    s.leader.ownerSeat = NARN;
    expect(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`).ok).toBe(false);
  });

  it("Strategic Reassignment removes leader commitments from an open conflict", () => {
    const s = strategicSetup();
    const conflict = conflictFor(s.engine, s.fleet.id, "military");
    conflict.commitments = [
      { instanceId: s.fleet.id, seatId: HUMAN, sideSeat: HUMAN, role: "support", sourceAbility: "military", asAbility: "military" },
      { instanceId: s.leader.id, seatId: HUMAN, sideSeat: HUMAN, role: "leader", sourceAbility: "leadership", asAbility: "leadership" },
    ];
    const history={...structuredClone(conflict),id:"resolved-history",status:"resolved" as const,won:true};
    s.engine.state.conflicts.push(history);
    must(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`));
    if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, HUMAN, s.leader.id));
    expect(conflict.commitments.some((entry) => entry.instanceId === s.leader.id)).toBe(false);
    expect(conflict.commitments.some((entry) => entry.instanceId === s.fleet.id)).toBe(true);
    expect(history.commitments.some(entry => entry.instanceId === s.leader.id)).toBe(true);
  });

  it.each(halfPsiEventNames)("%s: Not Meant to Be removes permission and retains printed payment (R2 1999-07-30)", (name) => {
    const setup = halfPsiSetup(halfPsiCard(name));
    const conflict = finishHalfPsiEvent(setup, halfPsiConflictType[name]);
    const paid = factionOf(setup.engine, HUMAN).appliedInfluence;
    reverseScoped(setup);
    expect(conflict.alternateOppositionAbilities ?? []).not.toContain("psi");
    expect(conflict.halfAlternateOppositionAbilities ?? []).not.toContain("psi");
    expect(factionOf(setup.engine, HUMAN).appliedInfluence).toBe(paid);
    expect(factionOf(setup.engine, NARN).appliedInfluence).toBe(paid);
    expect(chooseAction(setup.engine, HUMAN, `oppose:${setup.teep.id}:${conflict.id}`).ok).toBe(false);
  });

  it("reversing one of two grants preserves the other across snapshot restore", () => {
    const setup = halfPsiSetup(halfPsiCard("Hidden Hand"));
    finishHalfPsiEvent(setup, "intrigue");
    const extra = injectCard(setup.engine, HUMAN, setup.definition, "hand");
    must(chooseAction(setup.engine, HUMAN, `play:${extra.id}`));
    const conflictId = setup.engine.state.conflicts[0].id;
    if (setup.engine.state.pending?.resume.flow === "target") must(play(setup.engine, HUMAN, conflictId));
    setup.engine.restore(JSON.parse(JSON.stringify(setup.engine.snapshot())));
    reverseScoped(setup);
    expect(setup.engine.state.conflicts[0].halfAlternateOppositionAbilities).toContain("psi");
    reverseScoped(setup);
    expect(setup.engine.state.conflicts[0].alternateOppositionAbilities).not.toContain("psi");
    expect(setup.engine.state.conflicts[0].halfAlternateOppositionAbilities).not.toContain("psi");
  });

  it("reversal preserves a preexisting full-Psi opposition permission", () => {
    const setup = halfPsiSetup(halfPsiCard("Hidden Hand"));
    const target = cards(setup.engine.state, NARN, "fixture.narn.ambassador")[0];
    const conflict = conflictFor(setup.engine, target.id, "intrigue");
    conflict.alternateOppositionAbilities = ["psi"];
    must(chooseAction(setup.engine, HUMAN, `play:${setup.subject.id}`));
    if (setup.engine.state.pending?.resume.flow === "target") must(play(setup.engine, HUMAN, conflict.id));
    reverseScoped(setup);
    expect(conflict.alternateOppositionAbilities).toContain("psi");
    expect(conflict.halfAlternateOppositionAbilities).not.toContain("psi");
  });

  it("Strategic Reassignment reversal restores leadership and open commitments, retaining rotation and cost", () => {
    const setup = strategicSetup();
    const conflict = conflictFor(setup.engine, setup.fleet.id, "military");
    conflict.commitments.push({ instanceId: setup.leader.id, seatId: HUMAN, sideSeat: HUMAN,
      role: "leader", sourceAbility: "leadership", asAbility: "leadership" });
    must(chooseAction(setup.engine, HUMAN, `play:${setup.subject.id}`));
    if (setup.engine.state.pending?.resume.flow === "target") must(play(setup.engine, HUMAN, setup.leader.id));
    setup.engine.restore(JSON.parse(JSON.stringify(setup.engine.snapshot())));
    reverseScoped(setup);
    const leader = setup.engine.state.instances[setup.leader.id];
    expect(leader.leaderOf).toBe(setup.fleet.id);
    expect(leader.sustainLeadership).toBe(true);
    expect(leader.rotated).toBe(true);
    expect(setup.engine.state.conflicts[0].commitments.some(value => value.instanceId === leader.id && value.role === "leader")).toBe(true);
    expect(factionOf(setup.engine, HUMAN).appliedInfluence).toBe(1);
  });

  it.each(["leader", "fleet"] as const)("Strategic Reassignment reversal cannot restore a departed/reentered %s", (recipient) => {
    const setup = probeStrategicReassignment(halfPsiCard("Strategic Reassignment"));
    setup[recipient].entryGeneration++;
    reverseScoped(setup);
    expect(setup.engine.state.instances[setup.leader.id].leaderOf).toBeNull();
  });

  it("half-Psi opposition resumes from a serialized snapshot", () => {
    const setup = halfPsiSetup(halfPsiCard("Hidden Hand"));
    const conflict = finishHalfPsiEvent(setup, "intrigue");
    const snapshot = JSON.parse(JSON.stringify(setup.engine.snapshot()));
    setup.engine.restore(snapshot);
    must(chooseAction(setup.engine, HUMAN, `oppose:${setup.teep.id}:${conflict.id}`));
    expect(setup.engine.state.conflicts[0].commitments.some((entry) => entry.halfContribution)).toBe(true);
  });
});
