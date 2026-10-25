import { describe, expect, it } from "vitest";
import { buildDemoDeck, demoDeckForPreview, opponentDeckForPreview, type DemoDeckFace } from "./demo-deck";
import {
  HAND_CAP,
  TABLE_CAP,
  actionAvailability,
  closeInspect,
  createDemoState,
  cycleCamera,
  draw,
  inspectCard,
  inspectSelected,
  playSelected,
  resetDemo,
  selectCard,
  selectStep,
  snapMotion,
  standingReason,
  toggleReducedMotion,
  zoneCounts,
  type DemoFace,
  type DemoState,
} from "./demo-state";
import { motionDuration } from "./poses";

function faces(count: number): DemoFace[] {
  return Array.from({ length: count }, (_, index) => ({ id: `card-${index}`, name: `Card ${index}` }));
}

function deal(count = 24, reducedMotion = false): DemoState {
  return createDemoState(faces(count), { reducedMotion });
}

function counts(state: DemoState): { deck: number; hand: number; table: number } {
  return zoneCounts(state);
}

describe("demo deal", () => {
  it("starts as 3 table, 5 hand, and 16 deck", () => {
    const state = deal();
    expect(counts(state)).toEqual({ deck: 16, hand: 5, table: 3 });
    expect(state.camera).toBe("medium");
    expect(state.selectedId).toBeNull();
    expect(state.motion).toBeNull();
    const deckTop = state.cards.find((card) => card.zone === "deck" && card.order === 0);
    expect(deckTop?.definitionId).toBe("card-8");
  });

  it("lays a playing field and overlaps one supporting type", () => {
    const typed: DemoFace[] = [
      { id: "agenda", name: "Border", primaryType: "Agenda" },
      { id: "amb", name: "Delenn", primaryType: "Character", ambassador: true },
      { id: "c1", name: "Ivanova", primaryType: "Character" },
      { id: "c2", name: "Garibaldi", primaryType: "Character" },
      { id: "a1", name: "Chaos", primaryType: "Aftermath" },
      { id: "a2", name: "Ash", primaryType: "Aftermath" },
      { id: "f1", name: "Zeta Wing", primaryType: "Fleet" },
      { id: "f2", name: "Alpha Wing", primaryType: "Fleet" },
      { id: "loc", name: "Babylon 5", primaryType: "Location" },
      ...faces(15).map((face) => ({ ...face, primaryType: "Event" })),
    ];
    const state = createDemoState(typed, { presentField: true });
    expect(zoneCounts(state).hand).toBe(5);
    const table = state.cards.filter((card) => card.seat === "player" && card.zone === "table");
    expect(table.filter((card) => card.primaryType === "Fleet").map((card) => card.name).sort()).toEqual(["Alpha Wing", "Zeta Wing"]);
    expect(table.some((card) => card.primaryType === "Agenda")).toBe(true);
    expect(table.some((card) => card.ambassador)).toBe(true);
    expect(table.filter((card) => card.primaryType === "Aftermath")).toHaveLength(2);
    const reset = resetDemo(state).state;
    expect(reset.presentField).toBe(true);
    expect(zoneCounts(reset).hand).toBe(5);
    expect(zoneCounts(reset, "player").table).toBe(zoneCounts(state).table);
  });

  it("keeps an opposite opponent while the player draws", () => {
    const opponent = faces(24).map((face) => ({ id: `opp-${face.id}`, name: `Far ${face.name}` }));
    let state = createDemoState(faces(24), { opponentFaces: opponent });
    expect(zoneCounts(state, "opponent")).toEqual({ deck: 16, hand: 5, table: 3 });
    state = snapMotion(draw(state).state);
    expect(zoneCounts(state)).toEqual({ deck: 15, hand: 6, table: 3 });
    expect(zoneCounts(state, "opponent")).toEqual({ deck: 16, hand: 5, table: 3 });
    expect(state.cards.filter((card) => card.seat === "opponent")).toHaveLength(24);
    const opened = inspectCard(state, "opp-3");
    expect(opened.ok).toBe(true);
    expect(opened.state.inspectingId).toBe("opp-3");
    state = resetDemo(state).state;
    expect(zoneCounts(state, "opponent").hand).toBe(5);
  });
});

describe("demo commands", () => {
  it("draws the top deck card into the hand and can snap the motion", () => {
    const drawn = draw(deal());
    expect(drawn.ok).toBe(true);
    expect(counts(drawn.state)).toEqual({ deck: 15, hand: 6, table: 3 });
    const card = drawn.state.cards.find((entry) => entry.instanceId === "demo-8");
    expect(card).toMatchObject({ zone: "hand", order: 5 });
    expect(drawn.state.motion).toEqual({ kind: "draw", cardId: "demo-8" });
    const snapped = snapMotion(drawn.state);
    expect(snapped.motion).toBeNull();
    expect(snapped.cards.find((entry) => entry.instanceId === "demo-8")?.zone).toBe("hand");
  });

  it("refuses a draw at ten cards and when the deck is empty", () => {
    let state = deal();
    for (let step = 0; step < 5; step += 1) state = snapMotion(draw(state).state);
    expect(counts(state).hand).toBe(HAND_CAP);
    const full = draw(state);
    expect(full.ok).toBe(false);
    expect(full.state.reason).toBe("Hand is full (10).");
    expect(standingReason(full.state)).toBe("Hand is full (10).");
    expect(counts(full.state).hand).toBe(10);

    const empty = draw(deal(8));
    expect(empty.ok).toBe(false);
    expect(empty.state.reason).toBe("Deck is empty.");
  });

  it("plays the selected hand card into the next table slot", () => {
    let state = selectCard(deal(), "demo-3").state;
    const played = playSelected(state);
    expect(played.ok).toBe(true);
    expect(played.state.cards.find((card) => card.instanceId === "demo-3")).toMatchObject({ zone: "table", order: 3 });
    expect(played.state.motion?.kind).toBe("play");
    const hand = played.state.cards.filter((card) => card.zone === "hand").sort((a, b) => a.order - b.order);
    expect(hand.map((card) => card.order)).toEqual([0, 1, 2, 3]);
    state = snapMotion(played.state);
    expect(state.motion).toBeNull();
    expect(state.cards.find((card) => card.instanceId === "demo-3")?.zone).toBe("table");
  });

  it("refuses play without a hand selection and when the table is full", () => {
    const missing = playSelected(deal());
    expect(missing.ok).toBe(false);
    expect(missing.state.reason).toBe("Select a card in hand.");

    const tableCard = selectCard(deal(), "demo-0").state;
    expect(playSelected(tableCard).state.reason).toBe("Select a card in hand.");

    let state = deal();
    const fill = () => {
      const hand = state.cards.filter((card) => card.zone === "hand").sort((a, b) => a.order - b.order)[0];
      if (!hand) throw new Error("expected a hand card");
      state = snapMotion(playSelected(selectCard(state, hand.instanceId).state).state);
    };
    for (let step = 0; step < 5; step += 1) fill();
    for (let step = 0; step < 5; step += 1) state = snapMotion(draw(state).state);
    for (let step = 0; step < 4; step += 1) fill();
    expect(counts(state).table).toBe(TABLE_CAP);
    const hand = state.cards.find((card) => card.zone === "hand");
    expect(hand).toBeTruthy();
    const full = playSelected(selectCard(state, hand!.instanceId).state);
    expect(full.ok).toBe(false);
    expect(full.state.reason).toBe("Table is full (12).");
    expect(counts(full.state).table).toBe(12);
  });

  it("inspects a hand or table card and refuses a deck card", () => {
    const opened = inspectCard(deal(), "demo-4");
    expect(opened.ok).toBe(true);
    expect(opened.state.inspectingId).toBe("demo-4");
    expect(opened.state.selectedId).toBe("demo-4");
    expect(opened.state.motion).toEqual({ kind: "inspect-open", cardId: "demo-4" });
    const closed = closeInspect(snapMotion(opened.state));
    expect(closed.state.inspectingId).toBeNull();
    expect(closed.state.motion?.kind).toBe("inspect-close");
    const snapped = snapMotion(closed.state);
    expect(snapped.motion).toBeNull();
    expect(snapped.cards.find((card) => card.instanceId === "demo-4")?.zone).toBe("hand");

    const deck = inspectCard(deal(), "demo-8");
    expect(deck.ok).toBe(false);
    expect(deck.state.reason).toBe("Deck cards stay face down.");
    expect(deck.state.inspectingId).toBeNull();

    expect(inspectSelected(deal()).state.reason).toBe("Select a hand or table card.");
  });

  it("resets the deal and clears selection, inspection, and motion", () => {
    let state = inspectCard(selectCard(draw(deal()).state, "demo-3").state, "demo-3").state;
    expect(state.motion).not.toBeNull();
    state = resetDemo(state).state;
    expect(counts(state)).toEqual({ deck: 16, hand: 5, table: 3 });
    expect(state.selectedId).toBeNull();
    expect(state.inspectingId).toBeNull();
    expect(state.motion).toBeNull();
  });

  it("walks selection from hand to table and wraps", () => {
    let state = deal();
    state = selectStep(state, 1).state;
    expect(state.selectedId).toBe("demo-3");
    for (let step = 0; step < 4; step += 1) state = selectStep(state, 1).state;
    expect(state.selectedId).toBe("demo-7");
    state = selectStep(state, 1).state;
    expect(state.selectedId).toBe("demo-0");
    state = selectStep(state, 1).state;
    expect(state.selectedId).toBe("demo-1");
    state = selectStep(state, -1).state;
    expect(state.selectedId).toBe("demo-0");
    state = selectStep(state, -1).state;
    expect(state.selectedId).toBe("demo-7");
  });

  it("does not select deck cards", () => {
    const state = deal();
    const selected = selectCard(state, "demo-8");
    expect(selected.ok).toBe(false);
    expect(selected.state.selectedId).toBeNull();
  });

  it("blocks draw, play, inspect, and camera during motion and while inspecting", () => {
    const moving = draw(deal()).state;
    expect(actionAvailability(moving)).toEqual({ draw: false, play: false, inspect: false, camera: false });
    expect(actionAvailability(deal()).draw).toBe(true);
    expect(draw(moving).state.reason).toBe("Wait for the current motion.");
    expect(cycleCamera(moving).ok).toBe(false);
    expect(playSelected(selectCard(moving, "demo-3").state).ok).toBe(false);

    const open = snapMotion(inspectCard(deal(), "demo-0").state);
    expect(open.inspectingId).toBe("demo-0");
    expect(draw(open).state.reason).toBe("Close inspection first.");
    expect(cycleCamera(open).state.reason).toBe("Close inspection first.");
    expect(cycleCamera(open).state.camera).toBe("medium");
  });

  it("cycles the camera when idle and snaps when reduced motion is turned on", () => {
    let state = deal();
    state = cycleCamera(state).state;
    expect(state.camera).toBe("high");
    state = cycleCamera(state).state;
    expect(state.camera).toBe("low");
    state = cycleCamera(state).state;
    expect(state.camera).toBe("medium");

    const moving = draw(state).state;
    const reduced = toggleReducedMotion(moving).state;
    expect(reduced.reducedMotion).toBe(true);
    expect(reduced.motion).toBeNull();
    expect(reduced.cards.find((card) => card.instanceId === "demo-8")?.zone).toBe("hand");
    const instant = draw(reduced).state;
    expect(instant.motion).toBeNull();
    expect(zoneCounts(instant).hand).toBe(7);
    expect(motionDuration("draw", true)).toBe(0);
    expect(motionDuration("play", true)).toBe(0);
    expect(motionDuration("inspect-open", true)).toBe(0);
  });
});

describe("demo deck", () => {
  const catalog: DemoDeckFace[] = [
    { id: "b", printingId: 2, name: "B", imageFile: "b.webp" },
    { id: "a", printingId: 1, name: "A", imageFile: null },
    { id: "c", printingId: 3, name: "C", imageFile: "c.webp" },
    { id: "a", printingId: 4, name: "A2", imageFile: "a.webp" },
  ];

  it("sorts illustrated faces and cycles to 24", () => {
    const deck = buildDemoDeck(catalog);
    expect(deck).toHaveLength(24);
    expect(deck[0]).toMatchObject({ id: "a", name: "A2" });
    expect(deck[1]).toMatchObject({ id: "b" });
    expect(deck[2]).toMatchObject({ id: "c" });
    expect(deck[3]).toMatchObject({ name: "A2" });
    expect(deck.every((face) => face.imageFile)).toBe(true);
  });

  it("uses one faceless entry in the preview deck when the catalog has one", () => {
    const deck = demoDeckForPreview(catalog);
    expect(deck[23]).toMatchObject({ name: "A", imageFile: null });
    expect(deck.slice(0, 23).every((face) => face.imageFile)).toBe(true);
  });

  it("shifts the opponent deck off the player's sequence", () => {
    const player = buildDemoDeck(catalog);
    const opponent = opponentDeckForPreview(catalog);
    expect(opponent).toHaveLength(24);
    expect(opponent[0]?.id).toBe(player[7]?.id);
  });
});
