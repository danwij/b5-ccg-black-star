import { describe, expect, it } from "vitest";
import {
  CAMERA_ALPHA,
  CARD_HEIGHT,
  CARD_WIDTH,
  DRAW_MS,
  INSPECT_MS,
  PLAY_MS,
  cameraBeta,
  deckPosition,
  distance,
  fieldPosition,
  frameCamera,
  handPosition,
  hoverPose,
  inspectPose,
  layoutPose,
  motionDuration,
  sampleCardMotion,
  tableDivider,
  tableSlotPosition,
  type FieldCard,
} from "./poses";

describe("table preview poses", () => {
  it("spaces the hand on X and keeps table slots in a stable grid", () => {
    expect(handPosition(0, 5).x).toBeLessThan(handPosition(1, 5).x);
    expect(handPosition(1, 5).z).toBeCloseTo(handPosition(4, 5).z);
    const slot0 = tableSlotPosition(0);
    const slot1 = tableSlotPosition(1);
    const slot4 = tableSlotPosition(4);
    expect(slot0.x).toBeLessThan(slot1.x);
    expect(slot0.z).toBeCloseTo(slot1.z);
    expect(slot0.z).toBeGreaterThan(slot4.z);
    expect(tableSlotPosition(3)).toEqual(layoutPose({ zone: "table", order: 3, handCount: 5, deckCount: 16 }).position);
  });

  it("groups supporting cards by type, sorts each type by name, and overlaps a type like aftermaths", () => {
    const cards: FieldCard[] = [
      { instanceId: "zeta", name: "Zeta Wing", primaryType: "Fleet", ambassador: false },
      { instanceId: "alpha", name: "Alpha Wing", primaryType: "Fleet", ambassador: false },
      { instanceId: "base", name: "Babylon 5", primaryType: "Location", ambassador: false },
      { instanceId: "ash", name: "Ash", primaryType: "Aftermath", ambassador: false },
      { instanceId: "chaos", name: "Chaos", primaryType: "Aftermath", ambassador: false },
      { instanceId: "delenn", name: "Delenn", primaryType: "Character", ambassador: true },
      { instanceId: "ivanova", name: "Ivanova", primaryType: "Character", ambassador: false },
    ];
    const alpha = fieldPosition(cards[1]!, cards);
    const zeta = fieldPosition(cards[0]!, cards);
    const base = fieldPosition(cards[2]!, cards);
    const ash = fieldPosition(cards[3]!, cards);
    const chaos = fieldPosition(cards[4]!, cards);
    const delenn = fieldPosition(cards[5]!, cards);
    const ivanova = fieldPosition(cards[6]!, cards);
    expect(alpha.x).toBeLessThan(zeta.x);
    expect(zeta.y).toBeGreaterThan(alpha.y);
    expect(zeta.x - alpha.x).toBeLessThan(CARD_WIDTH);
    expect(base.x).toBeGreaterThan(zeta.x);
    expect(ash.x).toBeLessThan(chaos.x);
    expect(ash.z).toBeGreaterThan(ivanova.z);
    expect(delenn.z).toBeCloseTo(ivanova.z);
    expect(ivanova.z).toBeLessThan(alpha.z);
  });

  it("turns the opponent's hand and table toward them, and their deck back toward them", () => {
    const playerHand = layoutPose({ zone: "hand", order: 0, handCount: 5, deckCount: 16 });
    const playerDeck = layoutPose({ zone: "deck", order: 0, handCount: 5, deckCount: 16 });
    const opponentHand = layoutPose({ zone: "hand", order: 0, handCount: 5, deckCount: 16, seat: "opponent" });
    const opponentTable = layoutPose({ zone: "table", order: 1, handCount: 5, deckCount: 16, seat: "opponent" });
    const opponentDeck = layoutPose({ zone: "deck", order: 0, handCount: 5, deckCount: 16, seat: "opponent" });
    expect(opponentHand.position.z).toBeLessThan(0);
    expect(playerHand.position.z).toBeGreaterThan(0);
    expect(opponentHand.position.z).toBeLessThan(opponentTable.position.z);
    expect(opponentHand.rotation.x).toBe(0);
    expect(opponentHand.rotation.y).toBeCloseTo(Math.PI);
    expect(opponentTable.rotation.y).toBeCloseTo(Math.PI);
    expect(opponentTable.rotation.x).toBe(0);
    expect(opponentDeck.rotation.x).toBeCloseTo(Math.PI);
    expect(opponentDeck.rotation.y).toBeCloseTo(Math.PI);
    expect(playerDeck.rotation.y).toBe(0);
    expect(opponentDeck.position.x).toBeLessThan(0);
  });

  it("stacks the next draw on top of the deck and lays those cards face down", () => {
    expect(deckPosition(0, 5).y).toBeGreaterThan(deckPosition(4, 5).y);
    const pose = layoutPose({ zone: "deck", order: 0, handCount: 5, deckCount: 16 });
    expect(pose.rotation.x).toBeCloseTo(Math.PI);
    expect(layoutPose({ zone: "hand", order: 0, handCount: 5, deckCount: 16 }).rotation.x).toBe(0);
  });

  it("frames three elevations with the player side near the camera", () => {
    const low = frameCamera("low", 16 / 9);
    const medium = frameCamera("medium", 1920 / 1080);
    const high = frameCamera("high", 1366 / 768);
    expect(low.beta).toBeCloseTo(cameraBeta("low"));
    expect(medium.beta).toBeCloseTo(Math.PI / 2 - (50 * Math.PI) / 180);
    expect(high.beta).toBeCloseTo(cameraBeta("high"));
    expect(low.beta).toBeGreaterThan(medium.beta);
    expect(medium.beta).toBeGreaterThan(high.beta);
    expect(medium.alpha).toBe(CAMERA_ALPHA);
    expect(medium.position.z).toBeGreaterThan(medium.target.z);
    expect(medium.position.y).toBeGreaterThan(medium.target.y);
    expect(medium.radius).toBeGreaterThan(0);
    expect(Number.isFinite(low.radius)).toBe(true);
    expect(Number.isFinite(high.radius)).toBe(true);
  });

  it("keeps the inner row clear of the single center divider", () => {
    const character: FieldCard = { instanceId: "ivanova", name: "Ivanova", primaryType: "Character", ambassador: false };
    const innerEdge = fieldPosition(character, [character]).z - CARD_HEIGHT / 2;
    const divider = tableDivider();
    expect(divider.position.z).toBe(0);
    expect(innerEdge).toBeGreaterThan(divider.depth / 2 + 0.8);
  });

  it("faces a hovered card toward the player, closer than the table", () => {
    const camera = frameCamera("medium", 16 / 9);
    const inspected = inspectPose(camera);
    const hovered = hoverPose(camera);
    const table = tableSlotPosition(0);
    expect(distance(inspected.position, camera.position)).toBeLessThan(distance(table, camera.position));
    expect(inspected.rotation.x).toBeCloseTo(camera.beta);
    expect(distance(hovered.position, camera.position)).toBeLessThan(distance(inspected.position, camera.position));
    expect(hovered.rotation.x).toBeCloseTo(camera.beta);
    expect(hovered.rotation.y).toBe(0);
  });

  it("uses the published durations and snaps reduced motion", () => {
    expect(motionDuration("draw", false)).toBe(DRAW_MS);
    expect(motionDuration("play", false)).toBe(PLAY_MS);
    expect(motionDuration("inspect-open", false)).toBe(INSPECT_MS);
    expect(motionDuration("inspect-close", false)).toBe(INSPECT_MS);
    expect(motionDuration("draw", true)).toBe(0);
  });

  it("arcs a draw and settles a play on the destination pose", () => {
    const from = layoutPose({ zone: "deck", order: 0, handCount: 5, deckCount: 16 });
    const to = layoutPose({ zone: "hand", order: 5, handCount: 6, deckCount: 15 });
    const start = sampleCardMotion("draw", from, to, 0);
    const mid = sampleCardMotion("draw", from, to, 0.5);
    const end = sampleCardMotion("draw", from, to, 1);
    expect(start.rotation.x).toBeCloseTo(from.rotation.x);
    expect(start.position.x).toBeCloseTo(from.position.x);
    expect(mid.position.y).toBeGreaterThan((from.position.y + to.position.y) / 2);
    expect(end.position.x).toBeCloseTo(to.position.x);
    expect(end.position.y).toBeCloseTo(to.position.y);
    expect(end.rotation.x).toBeCloseTo(to.rotation.x);

    const played = sampleCardMotion("play", to, layoutPose({ zone: "table", order: 3, handCount: 4, deckCount: 15 }), 1);
    expect(played.rotation.y).toBeCloseTo(0);
    expect(played.position.z).toBeCloseTo(tableSlotPosition(3).z);
  });
});
