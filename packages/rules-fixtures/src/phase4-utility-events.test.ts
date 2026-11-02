import { describe, expect, it } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, cards, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { utilitySetup, finishUtility, probeUtilityEvent } from "./utility-event-fixtures";

const names = ["Carpe Diem", "Recalled to Service", "Light Shines", "Shadows Fall", "The Greater Good"];
const owner = (name: string) => OWNER_POOL.find((card) => card.name === name)!;
function start(name: string) { return utilitySetup(owner(name)); }
function responses(engine: ReturnType<typeof start>["engine"], reveal: boolean) {
  for (let i = 0; i < 20 && engine.state.pending?.kind === "response"; i++) {
    const pending = engine.state.pending!;
    const option = reveal ? pending.options.find((entry) => entry.id.startsWith("reveal:"))?.id : undefined;
    must(play(engine, pending.chooserSeat, option ?? "decline"));
  }
}
function reverse(setup: ReturnType<typeof start>) {
  const { engine } = setup;
  const def = [...catalogMap().values()].find((card) => card.name.toLowerCase() === "not meant to be")!;
  const reversal = injectCard(engine, NARN, def, "hand");
  factionOf(engine, NARN).influenceRating = 30;
  factionOf(engine, NARN).appliedInfluence = 0;
  engine.state.pending = { decisionId: "reverse-utility", chooserSeat: NARN, kind: "action", optional: false,
    visibility: "public", prompt: "Reverse", publicPrompt: "Reverse", options: [{ id: `play:${reversal.id}`, label: "Reverse" }],
    min: 1, max: 1, resume: { flow: "action" } };
  must(play(engine, NARN, `play:${reversal.id}`));
}

describe("Utility events: R1 Requirements / Marks / Discard; C20; REV", () => {
  it.each(names)("%s executes its complete printed effect", (name) => probeUtilityEvent(owner(name)));

  it.each(["Light Shines", "Shadows Fall", "The Greater Good"])("%s cannot play without a controlled in-play mark to pay", (name) => {
    const setup = start(name);
    setup.firstSource.marks = {}; setup.secondSource.marks = {};
    const result = play(setup.engine, HUMAN, `play:${setup.subject.id}`);
    expect(result.ok).toBe(false);
    expect(setup.engine.state.instances[setup.subject.id].zone).toBe("hand");
    expect(factionOf(setup.engine, HUMAN).appliedInfluence).toBe(0);
  });

  it("Light Shines obeys Ulkesh's prohibition on purging Vorlon marks", () => {
    const setup = start("Light Shines");
    injectCard(setup.engine, NARN, owner("Ulkesh Kosh"), "support");
    expect(play(setup.engine, HUMAN, `play:${setup.subject.id}`).ok).toBe(false);
    expect(factionOf(setup.engine, HUMAN).appliedInfluence).toBe(0);
  });

  it("neutralized cards may supply a purge cost; marks remain meaningful (C20)", () => {
    const setup = start("Shadows Fall");
    setup.secondSource.neutralized = true;
    finishUtility(setup);
    expect(setup.secondSource.marks.shadow).toBe(0);
    expect(setup.firstSource.marks.shadow).toBe(1);
  });

  it("The Greater Good floors elder influence at zero", () => {
    const setup = start("The Greater Good");
    setup.engine.state.shadowInfluence = setup.engine.state.vorlonInfluence = 0;
    finishUtility(setup);
    expect([setup.engine.state.shadowInfluence, setup.engine.state.vorlonInfluence]).toEqual([0, 0]);
  });

  it("a character without the opposing mark is still a legal Light Shines target", () => {
    const setup = start("Light Shines");
    setup.target.marks.shadow = 0;
    finishUtility(setup);
    expect(setup.target.marks.shadow).toBe(0);
    expect(setup.engine.state.vorlonInfluence).toBe(4);
  });

  it.each(["Carpe Diem", "Recalled to Service"])("%s rejects another player's discard", (name) => {
    const setup = start(name);
    setup.target.ownerSeat = NARN;
    // Empty our matching discard: the event must not target itself from hand.
    expect(play(setup.engine, HUMAN, `play:${setup.subject.id}`).ok).toBe(false);
    expect(factionOf(setup.engine, HUMAN).appliedInfluence).toBe(0);
  });

  it.each(["Carpe Diem", "Recalled to Service"])("%s rejects a wrong-type card in your discard pile", (name) => {
    const setup = start(name);
    setup.target.definitionId = "fixture.human.cruiser";
    expect(play(setup.engine, HUMAN, `play:${setup.subject.id}`).ok).toBe(false);
    expect(factionOf(setup.engine, HUMAN).appliedInfluence).toBe(0);
  });

  it("a departed target is rejected before paying the chosen mark or influence", () => {
    const setup = start("Light Shines");
    must(play(setup.engine, HUMAN, `play:${setup.subject.id}`));
    if (setup.engine.state.pending?.kind === "target") must(play(setup.engine, HUMAN, setup.target.id));
    expect(setup.engine.state.pending?.kind).toBe("event-mark-cost");
    setup.target.zone = "discard";
    expect(play(setup.engine, HUMAN, setup.secondSource.id).ok).toBe(false);
    expect(setup.engine.state.instances[setup.secondSource.id].marks.vorlon).toBe(1);
    expect(factionOf(setup.engine, HUMAN).appliedInfluence).toBe(0);
  });

  it("insufficient influence does not consume the chosen mark", () => {
    const setup = start("Light Shines");
    must(play(setup.engine, HUMAN, `play:${setup.subject.id}`));
    if (setup.engine.state.pending?.kind === "target") must(play(setup.engine, HUMAN, setup.target.id));
    // The action menu now excludes unaffordable events; also recheck payment
    // if available influence changes after the mark-cost choice was opened.
    factionOf(setup.engine, HUMAN).appliedInfluence = 29;
    expect(play(setup.engine, HUMAN, setup.secondSource.id).ok).toBe(false);
    expect(setup.engine.state.instances[setup.secondSource.id].marks.vorlon).toBe(1);
  });

  it("mark source selection persists across snapshots and rechecks a departed source", () => {
    const setup = start("The Greater Good");
    must(play(setup.engine, HUMAN, `play:${setup.subject.id}`));
    expect(setup.engine.state.pending?.kind).toBe("event-mark-cost");
    const snapshot = setup.engine.snapshot();
    setup.engine.state.instances[setup.secondSource.id].zone = "discard";
    expect(play(setup.engine, HUMAN, setup.secondSource.id).ok).toBe(false);
    expect(factionOf(setup.engine, HUMAN).appliedInfluence).toBe(0);
    setup.engine.restore(JSON.parse(JSON.stringify(snapshot)));
    must(play(setup.engine, HUMAN, setup.secondSource.id));
    expect(setup.engine.state.babylon5Influence).toBe(5);
  });

  it.each([false, true])("Lost Opportunities retrieval reveal is optional: reveal=%s", (reveal) => {
    const setup = start("Recalled to Service");
    setup.firstSource.marks.doom = 1;
    const host = cards(setup.engine.state, NARN, "fixture.narn.ambassador")[0];
    const contingency = injectCard(setup.engine, NARN, owner("Lost Opportunities"), "support");
    contingency.faceDown = true; contingency.attachedTo = host.id;
    must(play(setup.engine, HUMAN, `play:${setup.subject.id}`));
    if (setup.engine.state.pending?.kind === "target") must(play(setup.engine, HUMAN, setup.target.id));
    expect(setup.engine.state.pendingDiscardRetrieval?.cardId).toBe(setup.target.id);
    const snapshot = setup.engine.snapshot();
    setup.engine.restore(JSON.parse(JSON.stringify(snapshot)));
    responses(setup.engine, reveal);
    expect(setup.engine.state.instances[setup.target.id].zone).toBe(reveal ? "removed" : "hand");
    expect(setup.engine.state.instances[contingency.id].faceDown).toBe(!reveal);
    expect(setup.engine.state.pendingDiscardRetrieval).toBeUndefined();
  });

  it.each(["Light Shines", "Shadows Fall", "The Greater Good"])("%s reverses actual mark and influence changes without refunding printed influence", (name) => {
    const setup = start(name);
    finishUtility(setup);
    reverse(setup);
    expect(setup.secondSource.marks[setup.event.purgeMarkCost!]).toBe(1);
    expect([setup.engine.state.babylon5Influence, setup.engine.state.shadowInfluence, setup.engine.state.vorlonInfluence]).toEqual([4, 2, 3]);
    const purge = setup.event.ops.find((op) => op.op === "purgeMark");
    if (purge?.op === "purgeMark") expect(setup.target.marks[purge.mark]).toBe(2);
    expect(factionOf(setup.engine, HUMAN).appliedInfluence).toBe(setup.event.influenceCost);
  });

  it("reversal restores only the elder influence actually removed at the zero floor", () => {
    const setup = start("The Greater Good");
    setup.engine.state.shadowInfluence = setup.engine.state.vorlonInfluence = 0;
    finishUtility(setup); reverse(setup);
    expect([setup.engine.state.babylon5Influence, setup.engine.state.shadowInfluence, setup.engine.state.vorlonInfluence]).toEqual([4, 0, 0]);
  });

  it("reversing retrieval returns the known card from hand to discard", () => {
    const setup = start("Carpe Diem"); finishUtility(setup); reverse(setup);
    expect(setup.target.zone).toBe("discard");
    expect(setup.target.faceDown).toBe(false);
  });
});
