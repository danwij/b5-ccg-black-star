import { describe, expect, it } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, command, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { reverseScoped } from "./scoped-event-fixtures";
import { handPressureIds, handPressureCard, handPressureSetup, beginPressure, finishPressure, probeHandPressure } from "./hand-pressure-fixtures";
describe("Hand pressure / R2 Reducing Risk 19 March 1999, REV03 privacy", () => {
  it.each(handPressureIds)("%s implements paid play with target-owned discard choice", id => { probeHandPressure(handPressureCard(id)); });
  it.each(handPressureIds)("%s rejects missing required mark without payment", id => {
    const s = handPressureSetup(id); s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!].marks = {};
    expect(chooseAction(s.engine, HUMAN, "play:" + s.subject.id).ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it.each(handPressureIds)("%s saved discard decision is private and deterministic", id => {
    const s = handPressureSetup(id); beginPressure(s); const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
    expect(s.engine.project(HUMAN).pending?.decision).toBeNull(); expect(s.engine.project("spectator").pending?.decision).toBeNull();
    expect(s.engine.project(NARN).pending?.decision?.options.map(option => option.id)).toContain(s.peer.id);
    must(play(s.engine, NARN, s.peer2.id)); const { receipts, ...first } = s.engine.snapshot(); s.engine.restore(snapshot); must(play(s.engine, NARN, s.peer2.id)); const { receipts: ignored, ...second } = s.engine.snapshot(); expect(second).toEqual(first);
  });
  it.each(handPressureIds)("%s rejects a nonmatching hand card and wrong chooser", id => {
    const s = handPressureSetup(id); beginPressure(s); expect(play(s.engine, NARN, s.other.id).ok).toBe(false); expect(command(s.engine, HUMAN, "submitChoice", { decisionId: s.engine.state.pending!.decisionId, optionIds: [s.peer.id] }).ok).toBe(false); expect(s.engine.state.instances[s.peer.id].zone).toBe("hand");
  });
  it.each(handPressureIds)("%s preserves recipient choices rather than choosing for the event player", id => {
    const s = handPressureSetup(id); beginPressure(s); expect(s.engine.state.pending?.chooserSeat).toBe(NARN); must(play(s.engine, NARN, s.peer2.id)); expect(s.peer.zone).toBe("hand"); expect(s.peer2.zone).toBe("discard");
  });
  it.each(handPressureIds)("%s no-match inspection is private, serializable and closes", id => {
    const s = handPressureSetup(id); s.peer.zone = "deck"; s.peer2.zone = "deck"; beginPressure(s);
    expect(s.engine.state.pending?.resume.flow).toBe("hand-inspection"); const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())); s.engine.restore(snapshot);
    expect(s.engine.project(HUMAN).cards.find(card => card.viewRef === s.other.id)?.name).toBe(s.otherDef.name);
    for (const recipient of [NARN, "spectator", "seat-unrelated"]) expect(s.engine.project(recipient).cards.some(card => card.viewRef === s.other.id)).toBe(false);
    expect(JSON.stringify(s.engine.exportReplay("public"))).not.toContain(s.otherDef.name);
    must(play(s.engine, HUMAN, "done")); expect(s.engine.project(HUMAN).cards.some(card => card.viewRef === s.other.id)).toBe(false);
  });
  it.each(["owner:1217", "owner:1415"])("%s discards every available match before revealing when short", id => {
    const s = handPressureSetup(id); beginPressure(s, id === "owner:1217" ? 10 : 16); finishPressure(s);
    expect(s.peer.zone).toBe("discard"); expect(s.peer2.zone).toBe("discard"); expect(s.other.zone).toBe("hand");
    expect(s.engine.state.eventPlays.at(-1)?.irreversibleReason).toMatch(/information/); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(id === "owner:1217" ? 10 : 16);
  });
  it.each(["owner:1217", "owner:1415"])("%s completes integer groups and allows zero without reveal", id => {
    const s = handPressureSetup(id); beginPressure(s, id === "owner:1217" ? 2 : 4); expect(s.engine.state.pending?.resume.flow).not.toBe("hand-inspection"); expect(s.peer.zone).toBe("hand"); expect(s.peer2.zone).toBe("hand");
    const next = handPressureSetup(id); beginPressure(next, 0); expect(factionOf(next.engine, HUMAN).appliedInfluence).toBe(0); expect(next.peer.zone).toBe("hand");
  });
  it.each(handPressureIds)("%s normal discard reversal restores hand and distinguishes printed payment", id => {
    const s = handPressureSetup(id); beginPressure(s); must(play(s.engine, NARN, s.peer.id)); reverseScoped(s);
    expect(s.peer.zone).toBe("hand"); expect(s.peer.faceDown).toBe(true); expect(s.engine.project("spectator").cards.some(card => card.viewRef === s.peer.id)).toBe(false);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(id === "owner:1217" || id === "owner:1415" ? 0 : s.definition.printedCost!);
  });
  it("Inspection paginates without exposing other pages or leaking contents to observers", () => {
    const s = handPressureSetup("owner:634"); s.peer.zone = "deck"; s.peer2.zone = "deck";
    const extras = Array.from({ length: 7 }, () => injectCard(s.engine, NARN, s.otherDef, "hand")); beginPressure(s);
    expect(s.engine.project(HUMAN).cards.filter(card => card.zone === "hand")).toHaveLength(3);
    expect(s.engine.project("spectator").cards.filter(card => card.zone === "hand")).toHaveLength(0);
    must(play(s.engine, HUMAN, "page:1")); expect(s.engine.project(HUMAN).cards.some(card => card.viewRef === extras[3].id)).toBe(true);
    const snapshot = s.engine.snapshot(); s.engine.restore(snapshot); must(play(s.engine, HUMAN, "page:2")); expect(s.engine.project(HUMAN).cards.filter(card => card.zone === "hand")).toHaveLength(2); must(play(s.engine, HUMAN, "done"));
  });
  it("Showing hidden cards blocks Not Meant to Be for the whole event", () => {
    const s = handPressureSetup("owner:634"); s.peer.zone = "deck"; s.peer2.zone = "deck"; beginPressure(s); finishPressure(s);
    const reversal = injectCard(s.engine, NARN, catalogMap().get("published.not-meant-to-be")!, "hand"); s.engine.state.lastChanceSequence[NARN] = -1;
    expect(chooseAction(s.engine, NARN, "play:" + reversal.id).ok).toBe(false);
  });
  it("The event being played is not an eligible self-targeted hand card", () => {
    const s = handPressureSetup("owner:1217"); beginPressure(s, 3, HUMAN);
    if (s.engine.state.pending?.resume.flow === "typed-hand-discard") expect(s.engine.state.pending.options.some(option => option.id === s.subject.id)).toBe(false);
    expect(s.subject.zone).toBe("discard");
  });
  it("Private discard options do not change the event player's observation with different hidden names", () => {
    const s = handPressureSetup("owner:834"); beginPressure(s); const first = s.engine.project(HUMAN); s.peer.definitionId = OWNER_POOL.find(card => card.primaryType === "fleet" && card.id !== s.peerDef.id)!.id;
    expect(s.engine.project(HUMAN)).toEqual(first);
  });
  it("Reversal does not retrieve a discarded card's later in-play entry", () => {
    const s = handPressureSetup("owner:834"); beginPressure(s); must(play(s.engine, NARN, s.peer.id)); s.peer.entryGeneration++; s.peer.zone = "support"; reverseScoped(s); expect(s.peer.zone).toBe("support");
  });
  it.each(["owner:634", "owner:834", "owner:1592"])("%s rejects unaffordable printed payment", id => {
    const s = handPressureSetup(id); factionOf(s.engine, HUMAN).appliedInfluence = 40;
    let result = chooseAction(s.engine, HUMAN, "play:" + s.subject.id);
    if (result.ok && s.engine.state.pending?.resume.flow === "target") result = play(s.engine, HUMAN, factionOf(s.engine, NARN).ambassadorInstanceId!);
    expect(result.ok).toBe(false); expect(s.engine.state.instances[s.peer.id].zone).toBe("hand");
  });
  it.each(["owner:1217", "owner:1415"])("%s rechecks marks and payment before starting discard effects", id => {
    const s = handPressureSetup(id); must(chooseAction(s.engine, HUMAN, "play:" + s.subject.id));
    must(play(s.engine, HUMAN, factionOf(s.engine, NARN).ambassadorInstanceId!)); s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!].marks = {};
    expect(play(s.engine, HUMAN, "10").ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); expect(s.engine.state.instances[s.peer.id].zone).toBe("hand");
  });
  it("A selected hand card that entered play cannot be discarded through a stale saved decision", () => {
    const s = handPressureSetup("owner:834"); beginPressure(s); s.peer.zone = "support"; s.peer.entryGeneration++;
    expect(play(s.engine, NARN, s.peer.id).ok).toBe(false); expect(s.engine.state.instances[s.peer.id].zone).toBe("support");
  });
  it("The resolved event's effects finish after its source leaves discard", () => {
    const s = handPressureSetup("owner:834"); beginPressure(s); s.subject.zone = "removed"; must(play(s.engine, NARN, s.peer.id)); expect(s.peer.zone).toBe("discard");
  });
  it("Shown-card permission does not survive a changed concealed reference", () => {
    const s = handPressureSetup("owner:634"); s.peer.zone = "deck"; s.peer2.zone = "deck"; beginPressure(s);
    expect(s.engine.project(HUMAN).cards.some(card => card.viewRef === s.other.id)).toBe(true); s.other.secretKey += "-new";
    expect(s.engine.project(HUMAN).cards.some(card => card.viewRef === s.other.id)).toBe(false);
  });
  it("Required Shadow marks are possessed, not purged, and add the reversal surcharge", () => {
    const s = handPressureSetup("owner:634"); beginPressure(s); must(play(s.engine, NARN, s.peer.id));
    const ambassador = s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!]; expect(ambassador.marks.shadow).toBe(1);
    reverseScoped(s); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(5); expect(factionOf(s.engine, NARN).appliedInfluence).toBe(7);
  });
  it("Variable reversal price uses all influence actually applied, including a remainder", () => {
    const s = handPressureSetup("owner:1217"); beginPressure(s, 4); must(play(s.engine, NARN, s.peer.id)); reverseScoped(s);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); expect(factionOf(s.engine, NARN).appliedInfluence).toBe(6);
  });
});
