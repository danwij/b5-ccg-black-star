import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, command, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { reverseScoped } from "./scoped-event-fixtures";
import { targetedActionIds, targetedCard, targetedSetup, useTargeted, intrigue, probeTargetedAction } from "./targeted-action-fixtures";
describe("targeted actions / R1 participants, marks, costs and effect duration", () => {
  it.each(targetedActionIds)("%s complete printed mechanism after paid entry/play", id => { probeTargetedAction(targetedCard(id)); });
  it.each(targetedActionIds)("%s snapshot replay retains settled state", id => {
    const s = targetedSetup(id); const snapshot = s.engine.snapshot();
    useTargeted(s); const outcome = () => { const { receipts, ...state } = s.engine.snapshot(); return state; }; const first = outcome();
    s.engine.restore(snapshot); useTargeted(s); expect(outcome()).toEqual(first);
  });
  it.each(targetedActionIds.filter(id => id !== "owner:1308"))("%s rejects rotated, blanked, neutralized or departed source", id => {
    for (const variant of ["rotated", "blanked", "neutralized", "departed"]) {
      const s = targetedSetup(id);
      if (variant === "rotated") s.subject.rotated = true;
      if (variant === "blanked") s.subject.suppressed = true;
      if (variant === "neutralized") s.subject.neutralized = true;
      if (variant === "departed") s.subject.zone = "discard";
      expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false);
    }
  });
  it("Lurkers targets a participant in any active Intrigue conflict, including a leader", () => {
    const s = targetedSetup("owner:843"); s.conflict.commitments[0].role = "leader";
    useTargeted(s); expect(s.peer.normalDamage).toBe(1);
  });
  it("Lurkers rejects nonparticipants, a wrong conflict type or a resolved conflict", () => {
    for (const variant of ["nonparticipant", "wrong", "resolved"]) {
      const s = targetedSetup("owner:843");
      if (variant === "nonparticipant") s.conflict.commitments = [];
      if (variant === "wrong") s.conflict.type = "diplomacy";
      if (variant === "resolved") s.conflict.status = "resolved";
      expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false);
    }
  });
  it("Na'Mel cancels a cardless Intrigue conflict but does not cancel another conflict", () => {
    const s = targetedSetup("owner:963"); const other = { ...s.conflict, id: "other-intrigue", commitments: [] }; s.engine.state.conflicts.push(other);
    useTargeted(s); expect(s.conflict.status).toBe("canceled"); expect(other.status).toBe("initiated"); expect(s.subject.zone).toBe("discard");
  });
  it("Na'Mel rejects non-Intrigue or resolved conflicts without discard", () => {
    const s = targetedSetup("owner:963"); s.conflict.type = "diplomacy";
    expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].zone).toBe("support");
  });
  it("Star Chamber bestows exactly one Conspiracy on the current ambassador and counts it once", () => {
    const s = targetedSetup("owner:1391"); const ambassador = s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!];
    expect(s.engine["markTotal"](ambassador, "conspiracy")).toBe(1);
    expect(s.engine["factionMarkTotal"](factionOf(s.engine, HUMAN), "conspiracy")).toBe(1);
    expect(s.engine["markTotal"](s.subject, "conspiracy")).toBe(0);
    s.subject.neutralized = true; expect(s.engine["markTotal"](ambassador, "conspiracy")).toBe(1);
    s.subject.suppressed = true; expect(s.engine["markTotal"](ambassador, "conspiracy")).toBe(0);
  });
  it("Star Chamber snapshots its target's current Conspiracy marks and expires at EOT", () => {
    const s = targetedSetup("owner:1391"); const before = intrigue(s); useTargeted(s);
    s.peer.marks.conspiracy = 5; expect(intrigue(s)).toBe(before + 2);
    s.engine["expireEndOfTurn"](); expect(intrigue(s)).toBe(before + 2);
    must(command(s.engine, HUMAN, "setPreference", { autoDeclineOptional: false }));
    s.engine["beginReady"](); must(play(s.engine, HUMAN, "sustain:none")); expect(intrigue(s)).toBe(before);
  });
  it("Star Chamber does not offer an unmarked character", () => {
    const s = targetedSetup("owner:1391"); s.peer.marks = {};
    const result = chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`);
    if (result.ok && s.engine.state.pending?.resume.flow === "activate-target") expect(s.engine.state.pending.options.some(value => value.id === s.peer.id)).toBe(false);
    else if (result.ok) expect(s.subject.sustainedAbility?.targets.some(value => value.id === s.peer.id)).toBe(false);
  });
  it("Voice pays three and blanks already-rotated or neutralized Media without requiring readiness", () => {
    for (const variant of ["rotated", "neutralized"]) {
      const s = targetedSetup("owner:1630"); const paid = factionOf(s.engine, HUMAN).appliedInfluence;
      if (variant === "rotated") s.peer.rotated = true; else s.peer.neutralized = true;
      useTargeted(s); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(paid + 3); expect(s.peer.textSuppressions).toHaveLength(1);
    }
  });
  it("Voice rejects insufficient payment before source or target rotation", () => {
    const s = targetedSetup("owner:1630"); factionOf(s.engine, HUMAN).influenceRating = 2;
    expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false); expect(s.engine.state.instances[s.peer.id].rotated).toBe(false);
  });
  it("Voice expires its blanking without readying the target", () => {
    const s = targetedSetup("owner:1630"); useTargeted(s); s.engine["expireEndOfTurn"]();
    expect(s.peer.textSuppressions).toHaveLength(0); expect(s.peer.rotated).toBe(true);
  });
  it.each(["support", "oppose"] as const)("Security Override lets the player choose %s characters only", role => {
    const s = targetedSetup("owner:1308"); const peerBefore = intrigue(s); const supporterBefore = intrigue(s, s.supporter.id);
    useTargeted(s, role);
    expect(intrigue(s)).toBe(peerBefore + (role === "oppose" ? 1 : 0)); expect(intrigue(s, s.supporter.id)).toBe(supporterBefore + (role === "support" ? 1 : 0));
  });
  it("Security Override's role choice serializes before payment and rechecks conflict status", () => {
    const s = targetedSetup("owner:1308"); must(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`));
    expect(s.engine.state.pending?.resume.flow).toBe("event-participant-role"); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
    const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())); s.engine.restore(snapshot); s.engine.state.conflicts[0].status = "canceled";
    expect(play(s.engine, HUMAN, "support").ok).toBe(false); expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");
    s.engine.restore(snapshot); must(play(s.engine, HUMAN, "support")); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(2);
  });
  it("Security Override reverses the chosen characters' grants, leaving printed payment", () => {
    const s = targetedSetup("owner:1308"); const before = intrigue(s); useTargeted(s); reverseScoped(s);
    expect(intrigue(s)).toBe(before); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(2);
  });
  it.each(["owner:843", "owner:963", "owner:1391", "owner:1630"])("%s activation is not an event for reversal", id => {
    const s = targetedSetup(id); useTargeted(s); expect(s.engine.state.eventPlays).toHaveLength(0);
    const reversal = injectCard(s.engine, NARN, catalogMap().get("published.not-meant-to-be")!, "hand");
    expect(chooseAction(s.engine, NARN, `play:${reversal.id}`).ok).toBe(false);
  });
  it("Star Chamber marks participate in purge accounting, current ambassador control, and the global Agents bonus", () => {
    const s = targetedSetup("owner:1391"); s.peer.marks = {};
    const ambassador = s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!]; ambassador.marks = { conspiracy: 1 };
    const agents = injectCard(s.engine, HUMAN, targetedCard("owner:46"), "support"); agents.marks = {};
    expect(intrigue(s, agents.id)).toBe(4);
    s.engine["applyOps"](HUMAN, s.subject, [{ op: "purgeMark", mark: "conspiracy", amount: 2 }], [ambassador.id]);
    expect(s.engine["markTotal"](ambassador, "conspiracy")).toBe(0); expect(intrigue(s, agents.id)).toBe(3);
    s.subject.suppressed = true; must(chooseAction(s.engine, HUMAN, "pass"));
    const source = s.engine.state.instances[s.subject.id]; source.suppressed = false;
    expect(s.engine["markTotal"](ambassador, "conspiracy")).toBe(1);
    source.controllerSeat = NARN;
    expect(s.engine["markTotal"](ambassador, "conspiracy")).toBe(0);
    expect(s.engine["markTotal"](s.engine.state.instances[factionOf(s.engine, NARN).ambassadorInstanceId!], "conspiracy")).toBe(1);
  });
  it("Star Chamber includes a character's printed Conspiracy marks in its fixed grant", () => {
    const s = targetedSetup("owner:1391", targetedCard("owner:127"));
    const before = intrigue(s); const expected = 2 + (s.peerDef.printedMarks.conspiracy ?? 0);
    useTargeted(s); expect(intrigue(s)).toBe(before + expected);
  });
  it("Voice target choice survives serialization and rejects departure before paying or rotating", () => {
    const s = targetedSetup("owner:1630"); injectCard(s.engine, NARN, targetedCard("owner:1548"), "support");
    const paid = factionOf(s.engine, HUMAN).appliedInfluence;
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`)); expect(s.engine.state.pending?.resume.flow).toBe("activate-target");
    const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())); s.engine.restore(snapshot); s.engine.state.instances[s.peer.id].zone = "discard";
    expect(play(s.engine, HUMAN, s.peer.id).ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(paid);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
    s.engine.restore(snapshot); must(play(s.engine, HUMAN, s.peer.id)); expect(s.engine["hostTextBlanked"](s.engine.state.instances[s.peer.id])).toBe(true);
  });
  it("Na'Mel rechecks a chosen conflict before its discard cost", () => {
    const s = targetedSetup("owner:963"); s.engine.state.conflicts.push({ ...s.conflict, id: "other-active", commitments: [] });
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`)); const snapshot = s.engine.snapshot();
    s.engine.restore(snapshot); s.engine.state.conflicts[0].status = "canceled";
    expect(play(s.engine, HUMAN, s.conflict.id).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].zone).toBe("support");
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
  });
  it("Security Override excludes leaders, attackers, fleets and later joiners; its grant persists after participation ends", () => {
    const s = targetedSetup("owner:1308");
    const leader = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.ambassador")!, "support");
    const attacker = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    const fleet = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    s.conflict.commitments.push(
      { instanceId: leader.id, seatId: NARN, sideSeat: NARN, role: "leader", sourceAbility: "leadership", asAbility: "leadership" },
      { instanceId: attacker.id, seatId: NARN, sideSeat: NARN, role: "attack", sourceAbility: "intrigue", asAbility: "intrigue" },
      { instanceId: fleet.id, seatId: NARN, sideSeat: NARN, role: "oppose", sourceAbility: "military", asAbility: "military" });
    const leaderBefore = intrigue(s, leader.id); const attackerBefore = intrigue(s, attacker.id); const before = intrigue(s);
    useTargeted(s);
    expect(intrigue(s, leader.id)).toBe(leaderBefore); expect(intrigue(s, attacker.id)).toBe(attackerBefore); expect(fleet.continuous).toHaveLength(0);
    const later = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    must(chooseAction(s.engine, NARN, `oppose:${later.id}:${s.conflict.id}`)); expect(later.continuous).toHaveLength(0);
    s.conflict.commitments = []; expect(intrigue(s)).toBe(before + 1); s.engine["expireEndOfTurn"](); expect(intrigue(s)).toBe(before);
  });
  it("Security Override reversal cannot remove a new entry's independent grant", () => {
    const s = targetedSetup("owner:1308"); useTargeted(s); s.peer.entryGeneration++; s.peer.continuous = [{ ability: "intrigue", amount: 1, until: "endOfTurn", sourceId: s.subject.id, createsPsi: false }];
    const before = intrigue(s); reverseScoped(s); expect(intrigue(s)).toBe(before);
  });
  it("Security Override rejects a non-Intrigue conflict before payment", () => {
    const s = targetedSetup("owner:1308"); s.conflict.type = "military";
    expect(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`).ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });

  it.each(["owner:1391", "owner:1630"])("%s EOT grant survives source departure, then expires", id => {
    const s = targetedSetup(id); const before = intrigue(s); useTargeted(s);
    s.engine["removeInstance"](s.subject, "discard");
    if (id === "owner:1391") expect(intrigue(s)).toBe(before + 2);
    else expect(s.engine["hostTextBlanked"](s.peer)).toBe(true);
    s.engine["expireEndOfTurn"]();
    if (id === "owner:1391") expect(intrigue(s)).toBe(before);
    else expect(s.engine["hostTextBlanked"](s.peer)).toBe(false);
  });
  it("Star Chamber cannot sustain a grant onto a departed and reentered target", () => {
    const s = targetedSetup("owner:1391"); const before = intrigue(s); useTargeted(s);
    s.engine["removeInstance"](s.peer, "discard"); s.engine["enterPlay"](s.peer, "support", NARN);
    expect(intrigue(s)).toBe(before); expect(s.engine["canSustainAbility"](s.subject)).toBe(false);
  });

});
