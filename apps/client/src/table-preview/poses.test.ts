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
  projectNdc,
  sampleCardMotion,
  sampleHoverMotion,
  HOVER_SCALE,
  tableDivider,
  tableSlotPosition,
  type FieldCard,
} from "./poses";

describe("table preview poses", () => {
  it("spaces the hand on X and keeps table slots in a stable grid", () => {
    const camera = frameCamera("medium", 16 / 9);
    const left = projectNdc(handPosition(0, 5), camera);
    const middle = projectNdc(handPosition(2, 5), camera);
    const right = projectNdc(handPosition(4, 5), camera);
    expect(left.x).toBeLessThan(right.x);
    expect(middle.y).toBeGreaterThan(left.y);
    expect(middle.y).toBeGreaterThan(right.y);
    const cameraDistance = (index: number) => distance(handPosition(index, 5), camera.position);
    expect(cameraDistance(0)).toBeLessThan(cameraDistance(1));
    expect(cameraDistance(1)).toBeLessThan(cameraDistance(2));
    expect(cameraDistance(2)).toBeLessThan(cameraDistance(3));
    expect(cameraDistance(3)).toBeLessThan(cameraDistance(4));
    expect(left.y).toBeLessThan(-0.55);
    expect(right.y).toBeLessThan(-0.55);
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
    const camera = frameCamera("medium", 16 / 9);
    const playerHand = layoutPose({ zone: "hand", order: 2, handCount: 5, deckCount: 16, camera });
    const playerDeck = layoutPose({ zone: "deck", order: 0, handCount: 5, deckCount: 16, camera });
    const opponentHand = layoutPose({ zone: "hand", order: 2, handCount: 5, deckCount: 16, seat: "opponent", camera });
    const opponentTable = layoutPose({ zone: "table", order: 1, handCount: 5, deckCount: 16, seat: "opponent", camera });
    const opponentDeck = layoutPose({ zone: "deck", order: 0, handCount: 5, deckCount: 16, seat: "opponent", camera });
    const support: FieldCard = { instanceId: "wing", name: "Wing", primaryType: "Fleet", ambassador: false };
    const supportEdge = projectNdc({ x: 0, y: 0, z: fieldPosition(support, [support]).z + CARD_HEIGHT / 2 }, camera);
    const handY = projectNdc(playerHand.position, camera).y;
    expect(playerHand.position.y).toBeGreaterThan(0);
    expect(playerHand.position.z).toBeGreaterThan(fieldPosition(support, [support]).z + CARD_HEIGHT / 2);
    expect(handY).toBeLessThan(supportEdge.y - 0.08);
    expect(supportEdge.y - handY).toBeLessThan(0.34);
    expect(projectNdc({ x: playerHand.position.x, y: 0, z: playerHand.position.z + CARD_HEIGHT / 2 }, camera).y).toBeGreaterThan(-1);
    expect(projectNdc(opponentHand.position, camera).y).toBeGreaterThan(0.7);
    expect(projectNdc(opponentHand.position, camera).y).toBeGreaterThan(-supportEdge.y);
    expect(opponentHand.rotation.x).toBeCloseTo(Math.PI);
    expect(opponentHand.scale ?? 1).toBe(1);
    expect(playerHand.rotation.x).toBe(0);
    expect(playerHand.rotation.z).toBeCloseTo(0);
    const playerEdge = layoutPose({ zone: "hand", order: 0, handCount: 5, deckCount: 16, camera });
    const opponentEdge = layoutPose({ zone: "hand", order: 0, handCount: 5, deckCount: 16, seat: "opponent", camera });
    expect(Math.abs(playerEdge.rotation.z)).toBeCloseTo(Math.abs(opponentEdge.rotation.z));
    expect(Math.abs(handPosition(1, 5).x - handPosition(0, 5).x)).toBeLessThan(CARD_WIDTH);
    expect(Math.abs(projectNdc(layoutPose({ zone: "hand", order: 0, handCount: 5, deckCount: 16, seat: "opponent", camera }).position, camera).x
      - projectNdc(layoutPose({ zone: "hand", order: 4, handCount: 5, deckCount: 16, seat: "opponent", camera }).position, camera).x)).toBeGreaterThan(0.2);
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
    const inset = 292 / 1586;
    const shifted = frameCamera("medium", 1586 / 628, inset);
    expect(Math.abs(projectNdc({ x: 0, y: 0, z: 0 }, shifted).x - inset)).toBeLessThan(0.04);
    expect(Math.abs(projectNdc({ x: 0, y: 0, z: 0 }, medium).x)).toBeLessThan(0.04);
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

  it("turns a hovered card toward the player in place without scaling it", () => {
    const camera = frameCamera("medium", 16 / 9);
    const inspected = inspectPose(camera);
    const table = tableSlotPosition(0);
    expect(distance(inspected.position, camera.position)).toBeLessThan(distance(table, camera.position));
    expect(inspected.rotation.x).toBeCloseTo(camera.beta);
    const near = layoutPose({ zone: "table", order: 0, handCount: 5, deckCount: 16 });
    const far = layoutPose({ zone: "table", order: 1, handCount: 5, deckCount: 16, seat: "opponent" });
    const nearHover = hoverPose(near, camera);
    const farHover = hoverPose(far, camera);
    expect(nearHover.scale).toBe(HOVER_SCALE);
    expect(farHover.scale).toBe(HOVER_SCALE);
    expect(nearHover.rotation.x).toBeCloseTo(camera.beta);
    expect(farHover.rotation.x).toBeCloseTo(camera.beta);
    expect(farHover.rotation.y).toBe(0);
    expect(nearHover.position.x).toBeCloseTo(near.position.x);
    expect(nearHover.position.z).toBeCloseTo(near.position.z);
    expect(farHover.position.x).toBeCloseTo(far.position.x);
    expect(farHover.position.z).toBeCloseTo(far.position.z);
    expect(nearHover.position.y - near.position.y).toBeGreaterThan(0.4);
    expect(nearHover.position.y - near.position.y).toBeLessThan(CARD_HEIGHT);
    expect(distance(nearHover.position, near.position)).toBeLessThan(CARD_HEIGHT);
    const mid = sampleHoverMotion(near, nearHover, 0.2);
    expect(sampleHoverMotion(near, nearHover, 0).scale).toBe(1);
    expect(sampleHoverMotion(near, nearHover, 1).scale).toBe(HOVER_SCALE);
    expect(mid.scale ?? 0).toBeGreaterThan(1);
    expect(mid.scale ?? 0).toBeLessThan(HOVER_SCALE);
    expect(sampleHoverMotion(near, nearHover, 1).position.x).toBeCloseTo(near.position.x);
    expect(sampleHoverMotion(far, farHover, 0).rotation.y).toBeCloseTo(far.rotation.y);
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
