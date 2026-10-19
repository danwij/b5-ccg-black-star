import { describe, expect, it } from "vitest";
import { HUMAN, NARN, command, factionOf, must, play } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import { reverseScoped } from "./scoped-event-fixtures";
import { inspectionIds, inspectionCard, inspectionSetup, beginInspection, probeInspection } from "./inspection-fixtures";
describe("Private inspection batch / R1 deck order, R2 Reducing Risk, REV03", () => {
  it.each(inspectionIds)("%s legal printed effect", id => { probeInspection(inspectionCard(id)); });
  it.each(inspectionIds)("%s rejects unaffordable play without mutation", id => {
    const s = inspectionSetup(id); factionOf(s.engine, HUMAN).influenceRating = 0;
    if (id === "owner:1577") s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!].marks = {};
    expect(() => beginInspection(s)).toThrow(); expect(s.subject.zone).toBe("hand"); expect(s.payer.rotated).toBe(false);
  });
  it.each(inspectionIds)("%s continuation survives JSON snapshot with identical result", id => {
    const s = inspectionSetup(id); beginInspection(s); const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
    const answer = () => { const p = s.engine.state.pending!; must(play(s.engine, p.chooserSeat, p.options[0].id)); };
    answer(); const { receipts, ...first } = s.engine.snapshot(); s.engine.restore(snapshot); answer(); const { receipts: ignored, ...second } = s.engine.snapshot(); expect(second).toEqual(first);
  });
  it.each(["owner:1498", "owner:1525"])("%s rotation is a cost and accepts current Psi / Seeress only", id => {
    const s = inspectionSetup(id); s.payer.rotated = true; s.payer2.neutralized = true;
    expect(chooseAction(s.engine, HUMAN, "play:" + s.subject.id).ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it.each(["owner:1498", "owner:1525"])("%s authorized page is private and ends explicitly", id => {
    const s = inspectionSetup(id); beginInspection(s); const shown = id === "owner:1498" ? s.peer : s.deck[0];
    for (const recipient of [NARN, "spectator"]) expect(s.engine.project(recipient).cards.some(card => card.viewRef === shown.id)).toBe(false);
    expect(s.engine.state.eventPlays.at(-1)?.irreversibleReason).toBeTruthy(); expect(s.engine["eligibleReversiblePlays"](HUMAN).some(entry => entry.sourceInstanceId === s.subject.id)).toBe(false);
    expect(command(s.engine, NARN, "submitChoice", { decisionId: s.engine.state.pending!.decisionId, optionIds: ["done"] }).ok).toBe(false);
    must(play(s.engine, HUMAN, "done")); expect(s.engine.project(HUMAN).cards.some(card => card.viewRef === shown.id)).toBe(false);
  });
  it("Things to Come preserves every deck position and reveals only its current page", () => {
    const s = inspectionSetup("owner:1525"), order = [...s.engine.state.deckOrder[HUMAN]]; beginInspection(s);
    expect(s.engine.project(HUMAN).cards.filter(card => card.zone === "deck")).toHaveLength(3);
    for (const page of [1, 2, 3]) must(play(s.engine, HUMAN, "page:" + page)); expect(s.engine.project(HUMAN).cards.filter(card => card.zone === "deck").map(card => card.viewRef)).toEqual([s.deck[9].id]);
    must(play(s.engine, HUMAN, "done")); expect(s.engine.state.deckOrder[HUMAN]).toEqual(order); expect(s.deck.every(card => card.zone === "deck")).toBe(true);
  });
  it("Conspiracy! decline preserves RNG and permits reversal of the mark", () => {
    const s = inspectionSetup("owner:269"); beginInspection(s); const rng = JSON.stringify(s.engine.state.randomState);
    must(play(s.engine, HUMAN, "decline")); expect(JSON.stringify(s.engine.state.randomState)).toBe(rng); expect(s.payer.marks.conspiracy).toBe(1); expect(s.engine.state.eventPlays.at(-1)?.irreversibleReason).toBeUndefined();
    reverseScoped(s); expect(s.payer.marks.conspiracy ?? 0).toBe(0);
  });
  it("Conspiracy! accepting exposes exactly one random card and makes the whole event irreversible", () => {
    const s = inspectionSetup("owner:269"); beginInspection(s); must(play(s.engine, HUMAN, NARN));
    expect(s.engine.project(HUMAN).cards.filter(card => card.zone === "hand")).toHaveLength(1); expect(s.engine.state.eventPlays.at(-1)?.irreversibleReason).toBeTruthy();
    expect(s.engine.project("spectator").pending?.decision).toBeNull();
  });
  it("Buy New Resources cannot discard a preexisting hand card", () => {
    const s = inspectionSetup("owner:184"); const old = s.engine.project(HUMAN).hand.find(card => card.viewRef !== s.subject.id)!; beginInspection(s);
    expect(play(s.engine, HUMAN, old.viewRef).ok).toBe(false); expect(s.engine.state.deckOrder[HUMAN]).toEqual(s.deck.slice(5).map(card => card.id));
    expect(s.engine.project(NARN).pending?.decision).toBeNull(); expect(s.engine.state.eventPlays.at(-1)?.irreversibleReason).toBeTruthy();
  });
  it("Buy New Resources failed draw offers actual non-ambassador sacrifice then discards only drawn cards", () => {
    const s = inspectionSetup("owner:184"); s.engine.state.deckOrder[HUMAN] = s.deck.slice(0, 1).map(card => card.id); s.payer.zone = "innerCircle"; s.payer2.zone = "innerCircle"; beginInspection(s);
    expect(s.engine.state.pending?.resume.flow).toBe("event-draw-exhaustion"); expect(s.engine.state.pending?.options.some(option => option.id === factionOf(s.engine, HUMAN).ambassadorInstanceId)).toBe(false);
    must(play(s.engine, HUMAN, s.payer2.id)); expect(s.payer2.zone).toBe("discard"); expect(s.engine.state.instances[s.deck[0].id].zone).toBe("discard");
  });
  it("Uncertain Futures discards available aftermaths before revealing a shortage; remainder influence is paid", () => {
    const s = inspectionSetup("owner:1577"); s.peer2.zone = "deck"; s.peerDef = inspectionCard("owner:184");
    const other = s.engine.state.instances[Object.keys(s.engine.state.instances).find(id => s.engine.state.instances[id].ownerSeat === NARN && s.engine.state.instances[id].zone === "deck")!]; other.zone = "hand";
    beginInspection(s, 9); if (s.engine.state.pending?.resume.flow === "typed-hand-discard") must(play(s.engine, NARN, s.peer.id));
    expect(s.peer.zone).toBe("discard"); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(9); expect(s.engine.state.pending?.resume.flow).toBe("hand-inspection");
  });
  it("Things to Come displays shuffled deck order rather than instance insertion order", () => {
    const s = inspectionSetup("owner:1525"); s.engine.state.deckOrder[HUMAN].reverse(); beginInspection(s);
    expect(s.engine.project(HUMAN).cards.filter(card => card.zone === "deck").map(card => card.viewRef)).toEqual(s.deck.slice(9).reverse().map(card => card.id));
  });
  it.each(["owner:1498", "owner:1525"])("%s rechecks stale rotation costs before spending", id => {
    const s = inspectionSetup(id); must(chooseAction(s.engine, HUMAN, "play:" + s.subject.id));
    if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, HUMAN, factionOf(s.engine, NARN).ambassadorInstanceId!));
    expect(s.engine.state.pending?.resume.flow).toBe("event-rotation-cost"); s.payer.rotated = true;
    expect(play(s.engine, HUMAN, s.payer.id).ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); expect(s.subject.zone).toBe("hand");
  });
  it("The Mind's Eye accepts current bonus Psi but refuses a mundane after that bonus expires", () => {
    const s = inspectionSetup("owner:1498"); const payerDef = s.engine["deps"].catalog.get(s.payer.definitionId)!; s.engine["deps"].catalog.set(payerDef.id, { ...payerDef, printedAbilities: { ...payerDef.printedAbilities, psi: 3 } });
    s.payer2.rotated = true; expect(chooseAction(s.engine, HUMAN, "play:" + s.subject.id).ok).toBe(false); s.engine.state.instances[s.payer.id].printedDelta.psi = 1; beginInspection(s); expect(s.engine.state.instances[s.payer.id].rotated).toBe(true);
  });
  it.each(["owner:1498", "owner:1525"])("%s does not disclose a departed or rekeyed entry", id => {
    const s = inspectionSetup(id); beginInspection(s); const card = id === "owner:1498" ? s.peer : s.deck[0]; card.secretKey += "-new";
    expect(s.engine.project(HUMAN).cards.some(shown => shown.viewRef === card.id)).toBe(false);
    card.entryGeneration++; expect(s.engine.project(HUMAN).cards.some(shown => shown.viewRef === card.id)).toBe(false);
  });
  it("Uncertain Futures zero payment leaves all aftermaths and hidden cards untouched", () => {
    const s = inspectionSetup("owner:1577"); beginInspection(s, 0); expect(s.peer.zone).toBe("hand"); expect(s.engine.state.pending?.resume.flow).not.toBe("hand-inspection"); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it("Uncertain Futures reversal returns the chosen aftermath and effect-text influence", () => {
    const s = inspectionSetup("owner:1577"); beginInspection(s, 4); must(play(s.engine, NARN, s.peer2.id)); reverseScoped(s);
    expect(s.engine.state.instances[s.peer2.id].zone).toBe("hand"); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); expect(factionOf(s.engine, NARN).appliedInfluence).toBe(6);
  });
  it("Conspiracy! private random pick and recipient projection replay identically", () => {
    const s = inspectionSetup("owner:269"); beginInspection(s); const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())); must(play(s.engine, HUMAN, NARN));
    const first = s.engine.project(HUMAN), random = [...s.engine.state.randomLog]; s.engine.restore(snapshot); must(play(s.engine, HUMAN, NARN)); expect(s.engine.project(HUMAN)).toEqual(first); expect(s.engine.state.randomLog).toEqual(random);
  });
  it("Buy New Resources protects against stale discard entries", () => {
    const s = inspectionSetup("owner:184"); beginInspection(s); s.deck[0].zone = "discard";
    expect(play(s.engine, HUMAN, s.deck[0].id).ok).toBe(false); expect(s.deck[1].zone).toBe("hand");
  });
  it("Buy New Resources exhaustion without an eligible Inner Circle character forfeits without discarding the ambassador", () => {
    const s = inspectionSetup("owner:184"); s.engine.state.deckOrder[HUMAN] = []; beginInspection(s);
    expect(factionOf(s.engine, HUMAN).forfeitCause).toBe("deck-exhaustion"); expect(s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!].zone).toBe("innerCircle"); expect(s.engine.state.winners).toEqual([]);
  });

  it("Buy New Resources rejects a reentered copy even when it is back in hand", () => {
    const s = inspectionSetup("owner:184"); beginInspection(s); s.deck[0].entryGeneration++;
    expect(play(s.engine, HUMAN, s.deck[0].id).ok).toBe(false); expect(s.deck[0].zone).toBe("hand");
  });

  it("Buy New Resources exhaustion continuation survives a JSON restart", () => {
    const s = inspectionSetup("owner:184"); s.engine.state.deckOrder[HUMAN] = [s.deck[0].id]; s.payer.zone = "innerCircle"; s.payer2.zone = "innerCircle"; beginInspection(s);
    const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())); must(play(s.engine, HUMAN, s.payer.id)); const { receipts, ...first } = s.engine.snapshot();
    s.engine.restore(snapshot); must(play(s.engine, HUMAN, s.payer.id)); const { receipts: ignored, ...second } = s.engine.snapshot(); expect(second).toEqual(first);
  });
  it.each(["owner:1498", "owner:1525"])("%s inspection persists after the event and rotation payer leave", id => {
    const s = inspectionSetup(id); beginInspection(s); s.engine.state.instances[s.subject.id].zone = "removed"; s.engine.state.instances[s.payer.id].zone = "discard";
    const card = id === "owner:1498" ? s.peer : s.deck[0]; expect(s.engine.project(HUMAN).cards.some(shown => shown.viewRef === card.id)).toBe(true); must(play(s.engine, HUMAN, "done"));
  });
  it("Things to Come's private card identities do not affect another seat's observation", () => {
    const s = inspectionSetup("owner:1525"); beginInspection(s); const view = s.engine.project(NARN); s.deck[0].definitionId = s.definition.id;
    expect(s.engine.project(NARN)).toEqual(view); expect(JSON.stringify(s.engine.exportReplay("public"))).not.toContain("Shown cards:");
  });

});
