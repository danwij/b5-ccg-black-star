import { describe, expect, it } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { Engine } from "@b5/engine-kernel";
import {
  discardEdge, finishDiscardOrder, firstMatchingDiscard, orderedDiscard,
  prepareDiscardOrder, removeDiscardOrderEntry,
} from "../../engine-kernel/src/discard-order";
import { HUMAN, NARN, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";

function setup() {
  const engine = startAction(), catalog = catalogMap();
  // This foundation fixture owns its zone state; constructs unregistered history explicitly.
  engine.state.instances = {};delete engine.state.discardOrder;
  const card = (seat = HUMAN, type: "character" | "event" = "character") => {const entry=injectCard(engine, seat, catalog.get(type === "event" ? "fixture.event.gain-one" : "fixture.human.diplomat")!, "hand");entry.zone="discard";return entry;};
  return { engine, state: engine.state, catalog, card };
}

describe("Ordered-discard foundation / R1 p26 Discarding", () => {
  it("enables exactly the five reviewed ordered-discard printings", () => {
    for (const id of [154, 573, 799, 1259, 1379]) {
      expect(OWNER_POOL.find(card => card.id === `owner:${id}`)!.coverageByRuleset["published-original-v1"]).toBe("enabled");
    }
  });
  it("reads an empty pile without manufacturing historical order", () => {
    const s = setup();
    expect(orderedDiscard(s.state, HUMAN)).toEqual([]);
    expect(discardEdge(s.state, HUMAN, "bottom")).toBeUndefined();
    expect(s.state.discardOrder).toBeUndefined();
  });
  it("requires the owner's order for simultaneous cards rather than instance insertion order", () => {
    const s = setup(), a = s.card(), b = s.card();
    const batch = prepareDiscardOrder(s.state, [a.id, b.id]);
    expect(() => finishDiscardOrder(s.state, batch, {})).toThrow(/exact order/);
    expect(s.state.discardOrder).toBeUndefined();
    finishDiscardOrder(s.state, batch, { [HUMAN]: [b.id, a.id] });
    expect(discardEdge(s.state, HUMAN, "top")!.id).toBe(b.id);
    expect(discardEdge(s.state, HUMAN, "bottom")!.id).toBe(a.id);
  });
  it("prepends new discards without reversing the existing bottom", () => {
    const s = setup(), old = s.card();
    finishDiscardOrder(s.state, prepareDiscardOrder(s.state, [old.id]), {});
    const a = s.card(), b = s.card();
    finishDiscardOrder(s.state, prepareDiscardOrder(s.state, [a.id, b.id]), { [HUMAN]: [a.id, b.id] });
    expect(orderedDiscard(s.state, HUMAN)).toEqual([a.id, b.id, old.id]);
  });
  it("uses original owners, including cards controlled by another faction", () => {
    const s = setup(), h = s.card(), n1 = s.card(NARN), n2 = s.card(NARN);
    n1.controllerSeat = HUMAN;
    const batch = prepareDiscardOrder(s.state, [n1.id, h.id, n2.id]);
    expect(batch.owners.map(owner => owner.ownerSeat)).toEqual([NARN, HUMAN]);
    finishDiscardOrder(s.state, batch, { [NARN]: [n2.id, n1.id] });
    expect(orderedDiscard(s.state, HUMAN)).toEqual([h.id]);
    expect(orderedDiscard(s.state, NARN)).toEqual([n2.id, n1.id]);
  });
  it("validates all owners before changing any pile", () => {
    const s = setup(), h = s.card(), n1 = s.card(NARN), n2 = s.card(NARN);
    const batch = prepareDiscardOrder(s.state, [h.id, n1.id, n2.id]);
    expect(() => finishDiscardOrder(s.state, batch, { [NARN]: [n1.id] })).toThrow(/exact order/);
    expect(s.state.discardOrder).toBeUndefined();
  });
  for (const kind of ["duplicate", "missing", "foreign", "extra-owner"]) {
    it(`rejects a ${kind} ordering answer without mutation`, () => {
      const s = setup(), a = s.card(), b = s.card(), batch = prepareDiscardOrder(s.state, [a.id, b.id]);
      const answers: Record<string, string[]> = { [HUMAN]: kind === "duplicate" ? [a.id, a.id] : kind === "missing" ? [a.id] : kind === "foreign" ? [a.id, "unknown"] : [a.id, b.id] };
      if (kind === "extra-owner") answers[NARN] = [];
      const before = JSON.stringify(s.state);
      expect(() => finishDiscardOrder(s.state, batch, answers)).toThrow();
      expect(JSON.stringify(s.state)).toBe(before);
    });
  }
  for (const change of ["generation", "owner", "zone", "missing"]) {
    it(`rechecks ${change} after saving ordering work`, () => {
      const s = setup(), a = s.card(), batch = JSON.parse(JSON.stringify(prepareDiscardOrder(s.state, [a.id])));
      if (change === "generation") a.entryGeneration++;
      if (change === "owner") a.ownerSeat = NARN;
      if (change === "zone") a.zone = "hand";
      if (change === "missing") delete s.state.instances[a.id];
      expect(() => finishDiscardOrder(s.state, batch, {})).toThrow(/entry changed/);
      expect(s.state.discardOrder).toBeUndefined();
    });
  }
  it("rejects an intervening reorder of the old pile", () => {
    const s = setup(), a = s.card(), b = s.card();
    finishDiscardOrder(s.state, prepareDiscardOrder(s.state, [a.id, b.id]), { [HUMAN]: [a.id, b.id] });
    const c = s.card(), batch = prepareDiscardOrder(s.state, [c.id]);
    s.state.discardOrder![HUMAN] = [b.id, a.id];
    expect(() => finishDiscardOrder(s.state, batch, {})).toThrow(/pile changed/);
    expect(s.state.discardOrder![HUMAN]).toEqual([b.id, a.id]);
  });
  it("removes a retrieved card, then records a fresh discard at the top", () => {
    const s = setup(), a = s.card(), b = s.card();
    finishDiscardOrder(s.state, prepareDiscardOrder(s.state, [a.id, b.id]), { [HUMAN]: [a.id, b.id] });
    removeDiscardOrderEntry(s.state, b.id); b.zone = "hand";
    expect(orderedDiscard(s.state, HUMAN)).toEqual([a.id]);
    b.zone = "discard"; b.entryGeneration++;
    finishDiscardOrder(s.state, prepareDiscardOrder(s.state, [b.id]), {});
    expect(orderedDiscard(s.state, HUMAN)).toEqual([b.id, a.id]);
  });
  it("distinguishes top character from top card when an event covers the character", () => {
    const s = setup(), character = s.card(), event = s.card(HUMAN, "event");
    finishDiscardOrder(s.state, prepareDiscardOrder(s.state, [character.id, event.id]), { [HUMAN]: [event.id, character.id] });
    expect(discardEdge(s.state, HUMAN, "top")!.id).toBe(event.id);
    expect(firstMatchingDiscard(s.state, HUMAN, card => s.catalog.get(card.definitionId)?.primaryType === "character")!.id).toBe(character.id);
  });
  it("fails closed on legacy or unrecorded discards and cannot append over unknown history", () => {
    const s = setup(); s.card();
    expect(() => orderedDiscard(s.state, HUMAN)).toThrow(/history is unavailable/);
    const incoming = s.card();
    expect(() => prepareDiscardOrder(s.state, [incoming.id])).toThrow(/history is unavailable/);
  });
  it("rejects duplicate placement and stale zone entries", () => {
    const s = setup(), a = s.card();
    expect(() => prepareDiscardOrder(s.state, [a.id, a.id])).toThrow(/repeats/);
    finishDiscardOrder(s.state, prepareDiscardOrder(s.state, [a.id]), {});
    expect(() => prepareDiscardOrder(s.state, [a.id])).toThrow(/current owner and zone/);
    a.zone = "hand";
    expect(() => orderedDiscard(s.state, HUMAN)).toThrow(/current owner and zone/);
  });
  it("returns a copy of order so an inspection cannot reorder the pile", () => {
    const s = setup(), a = s.card();
    finishDiscardOrder(s.state, prepareDiscardOrder(s.state, [a.id]), {});
    orderedDiscard(s.state, HUMAN).length = 0;
    expect(orderedDiscard(s.state, HUMAN)).toEqual([a.id]);
  });
  it("serializes pending ordering work and settled order through a fresh Engine", () => {
    const s = setup(), a = s.card(), b = s.card();
    const batch = JSON.parse(JSON.stringify(prepareDiscardOrder(s.state, [a.id, b.id])));
    s.state.discardOrder={};
    const saved = JSON.parse(JSON.stringify(s.engine.snapshot()));
    const clone = new Engine(saved.matchId, saved.manifest, [], 1, s.engine["deps"], saved);
    finishDiscardOrder(clone.state, batch, { [HUMAN]: [b.id, a.id] });
    finishDiscardOrder(s.state, batch, { [HUMAN]: [b.id, a.id] });
    expect(JSON.parse(JSON.stringify(clone.snapshot()))).toEqual(JSON.parse(JSON.stringify(s.engine.snapshot())));
    const restored = new Engine(saved.matchId, saved.manifest, [], 1, s.engine["deps"], JSON.parse(JSON.stringify(clone.snapshot())));
    expect(orderedDiscard(restored.state, HUMAN)).toEqual([b.id, a.id]);
  });
});
