import { afterEach, expect, it } from "vitest";
import { cardSizeFactor, cardSizeLabel, getCardSize, nextCardSize, setCardSize } from "./card-size";
import { CARD_HEIGHT, CARD_WIDTH, fieldPosition, frameCamera, layoutPose, projectNdc, type FieldCard } from "./table-preview/poses";

afterEach(() => setCardSize(0));

it("steps the card size from -50% to +50% and starts at today's size", () => {
  expect(getCardSize()).toBe(0); expect(cardSizeFactor()).toBe(1); expect(cardSizeLabel(0)).toBe("0%");
  const seen = [0]; for (let i = 0; i < 11; i++) seen.push(nextCardSize(seen[seen.length - 1]!));
  expect(seen).toEqual([0, 10, 20, 30, 40, 50, -50, -40, -30, -20, -10, 0]);
  setCardSize(400); expect(getCardSize()).toBe(50); expect(cardSizeLabel(50)).toBe("+50%");
  setCardSize(-30); expect(cardSizeFactor()).toBeCloseTo(0.7); expect(cardSizeLabel(-30)).toBe("−30%");
  setCardSize(Number.NaN); expect(getCardSize()).toBe(0);
});

it("gives cards of another size places to match: no gap between small ones, no overlap between large ones that fit", () => {
  const row: FieldCard[] = ["a", "b"].map(id => ({ instanceId: id, name: id, primaryType: "Character", ambassador: false }));
  const between = () => fieldPosition(row[1]!, row).x - fieldPosition(row[0]!, row).x, start = () => fieldPosition(row[0]!, row).x;
  const standard = between(), edge = start() - CARD_WIDTH / 2;
  for (const size of [-50, 50]) {
    setCardSize(size);
    expect(between()).toBeCloseTo(standard * cardSizeFactor()); // the step from card to card grows and shrinks with the cards
    expect(start() - CARD_WIDTH * cardSizeFactor() / 2).toBeCloseTo(edge); // and the row still starts at the same edge of the board
  }
  // A row too long for the board packs tighter instead of running past its far edge.
  const many: FieldCard[] = Array.from({ length: 7 }, (_, i) => ({ instanceId: `c${i}`, name: `c${i}`, primaryType: "Character", ambassador: false }));
  const end = () => fieldPosition(many[6]!, many).x + CARD_WIDTH * cardSizeFactor() / 2;
  setCardSize(0); const far = end();
  setCardSize(50); expect(end()).toBeLessThanOrEqual(far + 1e-9);
});

it("keeps the other side's hand partly in view and off their cards in play at every card size", () => {
  const support: FieldCard = { instanceId: "wing", name: "Wing", primaryType: "Fleet", ambassador: false };
  for (const size of [-50, 0, 50]) for (const preset of ["low", "medium", "high"] as const) for (const aspect of [4 / 3, 16 / 9, 2.4]) {
    setCardSize(size);
    const camera = frameCamera(preset, aspect);
    const farRow = projectNdc({ x: 0, y: 0, z: -fieldPosition(support, [support]).z - CARD_HEIGHT * cardSizeFactor() / 2 }, camera).y;
    for (let order = 0; order < 5; order++) {
      const pose = layoutPose({ zone: "hand", order, handCount: 5, deckCount: 16, seat: "opponent", camera });
      const near = projectNdc({ ...pose.position, z: pose.position.z + CARD_HEIGHT * pose.scale! / 2 }, camera).y;
      expect(near, `${size}% ${preset} ${aspect} card ${order}`).toBeGreaterThan(farRow - 0.03);
      expect(near).toBeLessThan(size < 0 ? 1 : 0.95); // small cards are short enough to lie whole along the very top
    }
  }
});
