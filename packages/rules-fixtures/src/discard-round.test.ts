import {describe, expect, it} from "vitest";
import {startAction, HUMAN, factionOf, must, play} from "./helpers";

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
});
