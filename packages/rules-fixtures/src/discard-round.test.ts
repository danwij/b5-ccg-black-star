import {describe, expect, it} from "vitest";
import {startAction, HUMAN, NARN, command, factionOf, must, play} from "./helpers";

function setup() {
  const engine = startAction();
  engine.state.preferences[HUMAN].autoDeclineOptional = false;
  factionOf(engine, HUMAN).influenceRating = 10;
  factionOf(engine, HUMAN).appliedInfluence = 0;
  engine.state.phase = "draw";
  engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
  engine["promptDiscard"]();
  const hand = () => Object.values(engine.state.instances).filter(c => c.ownerSeat === HUMAN && c.zone === "hand");
  return {engine, hand};
}

describe("R1 p14: voluntary discards precede the one free draw", () => {
  it("allows multiple discards without replacement cards, then draws once when finished", () => {
    const {engine, hand} = setup(), cards = hand(), deck = [...engine.state.deckOrder[HUMAN]];
    expect(cards.length).toBeGreaterThanOrEqual(2);
    for (const [index, card] of cards.slice(0, 2).entries()) {
      must(play(engine, HUMAN, `discard:${card.id}`));
      expect(hand()).toHaveLength(cards.length - index - 1);
      expect(engine.state.deckOrder[HUMAN]).toEqual(deck);
      expect(engine.state.pending?.resume.flow).toBe("discard");
      expect(engine.state.pending?.chooserSeat).toBe(HUMAN);
      expect(engine.state.pending?.options.some(o => o.id === `discard:${card.id}`)).toBe(false);
    }
    const saved = engine.snapshot(); engine.restore(saved);
    expect(engine.state.pending!.options.find(o => o.id === "none")!.label).toBe("Done discarding");
    must(play(engine, HUMAN, "none"));
    expect(hand()).toHaveLength(cards.length - 1);
    expect(engine.state.deckOrder[HUMAN]).toHaveLength(deck.length - 1);
    expect(engine.state.pending?.resume.flow).toBe("buy");
    expect(engine.state.drawHistory?.filter(d => d.seatId === HUMAN && d.turn === engine.state.turn && d.kind === "free")).toHaveLength(1);
  });

  it("gives the same free draw when no cards were discarded", () => {
    const {engine, hand} = setup(), count = hand().length, deckCount = engine.state.deckOrder[HUMAN].length;
    must(play(engine, HUMAN, "none"));
    expect(hand()).toHaveLength(count + 1);
    expect(engine.state.deckOrder[HUMAN]).toHaveLength(deckCount - 1);
  });

  it("can discard the entire hand before choosing to draw", () => {
    const {engine, hand} = setup(), deck = [...engine.state.deckOrder[HUMAN]];
    for (const card of hand()) must(play(engine, HUMAN, `discard:${card.id}`));
    expect(hand()).toHaveLength(0);
    expect(engine.state.deckOrder[HUMAN]).toEqual(deck);
    expect(engine.state.pending?.resume.flow).toBe("discard");
    must(play(engine, HUMAN, "none"));
    expect(hand()).toHaveLength(1);
  });

  it("rejects a stale hand choice without discarding or drawing anything else", () => {
    const {engine, hand} = setup(), card = hand()[0]; card.zone = "removed";
    const before = engine.snapshot();
    expect(play(engine, HUMAN, `discard:${card.id}`).ok).toBe(false);
    expect({...engine.snapshot(), receipts: before.receipts}).toEqual(before);
  });

  // Implementation spec §5.5 / R1 p14: no generic hand cap or discard-to-seven.
  it("keeps a hand above seven intact and allows repeated three-influence purchases", () => {
    const {engine, hand} = setup();
    engine.state.preferences[NARN].autoDeclineOptional = false;
    while (hand().length < 12) engine["drawOne"](HUMAN, engine["deck"](HUMAN));
    engine["promptDiscard"]();
    const retained = hand().map(card => card.id);
    const deckCount = engine.state.deckOrder[HUMAN].length;
    must(play(engine, HUMAN, "none"));
    must(play(engine, NARN, "none"));
    expect(hand()).toHaveLength(13);
    for (let purchase = 1; purchase <= 3; purchase++) {
      must(play(engine, HUMAN, "buy"));
      expect(hand()).toHaveLength(13 + purchase);
      expect(factionOf(engine, HUMAN).appliedInfluence).toBe(3 * purchase);
    }
    expect(engine.state.deckOrder[HUMAN]).toHaveLength(deckCount - 4);
    expect(engine.state.pending?.chooserSeat).toBe(NARN);
    expect(hand()).toHaveLength(16);
    expect(retained.every(id => engine.state.instances[id].zone === "hand")).toBe(true);
  });

  it("reveals a discarded card face up to opponents while keeping remaining hand cards private", () => {
    const {engine, hand} = setup(), [discarded, retained] = hand();
    const before = engine.project(NARN);
    expect(before.cards.some(card => card.viewRef === discarded.id)).toBe(false);
    expect(before.pending?.decision).toBeNull();
    must(play(engine, HUMAN, `discard:${discarded.id}`));
    expect(engine.state.instances[discarded.id]).toMatchObject({zone: "discard", faceDown: false, discardedFromPlay: false});
    const after = engine.project(NARN);
    expect(after.cards.find(card => card.viewRef === discarded.id)).toMatchObject({definitionId: discarded.definitionId, zone: "discard"});
    expect(after.cards.some(card => card.viewRef === retained.id)).toBe(false);
    expect(after.opponentHandCounts[HUMAN]).toBe(hand().length);
  });

  // R2:p88:e10 (Plague) also distinguishes the discard step from later draws.
  it("does not allow discarding a newly drawn card during the purchase step", () => {
    const {engine} = setup(), drawnId = engine.state.deckOrder[HUMAN][0];
    must(play(engine, HUMAN, "none"));
    expect(engine.state.pending?.resume.flow).toBe("buy");
    const before = engine.snapshot();
    expect(play(engine, HUMAN, `discard:${drawnId}`).ok).toBe(false);
    expect({...engine.snapshot(), receipts: before.receipts}).toEqual(before);
  });

  it("rejects another player's submission and another player's hand card without mutations", () => {
    const {engine} = setup(), pending = engine.state.pending!;
    const foreignCard = engine["hand"](NARN)[0];
    for (const [actor, option] of [[NARN, "none"], [HUMAN, `discard:${foreignCard.id}`]]) {
      const before = engine.snapshot();
      expect(command(engine, actor, "submitChoice", {decisionId: pending.decisionId, optionIds: [option]}).ok).toBe(false);
      expect({...engine.snapshot(), receipts: before.receipts}).toEqual(before);
    }
  });
});
