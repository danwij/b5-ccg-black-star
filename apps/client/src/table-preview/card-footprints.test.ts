import { describe, expect, it } from "vitest";
import type { DemoCard, DemoState } from "./demo-state";
import { cardFootprints } from "./card-footprints";
import { visualCardPose, placementPose } from "./placement-geometry";
import { CARD_WIDTH, CARD_HEIGHT, frameCamera } from "./poses";

function card(id: string, extra: Partial<DemoCard> = {}): DemoCard {
  return { instanceId: id, definitionId: id, name: id, primaryType: "Character", ambassador: false,
    zone: "table", order: 0, seat: "player", placementArea: "support", ...extra };
}
const camera = frameCamera("medium", 16 / 9);
const state = (cards: DemoCard[]) => ({ cards } as DemoState);

describe("attachment-aware row spacing", () => {
  it("tucks attachments under their parent with a small exposed edge", () => {
    const host = card("parent"), child = card("child", { attachedTo: host.instanceId });
    const s = state([host, child]);
    const parent = visualCardPose(s, host.instanceId, camera), attached = visualCardPose(s, child.instanceId, camera);
    expect(attached.position.x - parent.position.x).toBeCloseTo(0.12);
    expect(attached.position.z - parent.position.z).toBeCloseTo(0.09);
    expect(attached.position.y).toBeLessThan(parent.position.y);
    expect(cardFootprints(s.cards).get(host.instanceId)!.right).toBeCloseTo(CARD_WIDTH / 2 + 0.12);
  });
  it.each(["player", "opponent"] as const)("keeps an entire stack clear of the next character for %s", seat => {
    for (const rotated of [false, true]) {
      const host = card("A", { seat, rotated }), next = card("B", { seat });
      const attachments = Array.from({ length: 3 }, (_, i) => card(`attachment-${i}`, { seat, attachedTo: "A" }));
      const s = state([host, next, ...attachments]);
      const sign = seat === "player" ? 1 : -1;
      const leftOfNext = visualCardPose(s, next.instanceId, camera).position.x * sign - CARD_WIDTH / 2;
      for (const entry of [host, ...attachments]) {
        const pose = visualCardPose(s, entry.instanceId, camera);
        const half = (CARD_WIDTH * Math.abs(Math.cos(pose.rotation.y)) + CARD_HEIGHT * Math.abs(Math.sin(pose.rotation.y))) / 2;
        expect(pose.position.x * sign + half).toBeLessThan(leftOfNext);
      }
    }
  });

  it("measures nested rotations and ignores cards in hand", () => {
    const host = card("A"), child = card("child", { attachedTo: "A", rotated: true });
    const grandchild = card("grandchild", { attachedTo: "child" });
    const footprint = cardFootprints([host, child, grandchild, card("hand", { zone: "hand", attachedTo: "A" })]).get("A")!;
    expect(footprint.right).toBeCloseTo(0.12 + 0.09 + CARD_HEIGHT / 2);
    expect(footprint.left).toBeCloseTo(Math.max(CARD_WIDTH / 2, CARD_HEIGHT / 2 - 0.12));
  });

  it("keeps crowded stacks within the row by compressing positions", () => {
    const roots = [card("A"), card("B"), card("C"), card("D"), card("E")];
    const cards = [...roots, ...roots.flatMap(root => Array.from({length: 6}, (_, i) => card(`${root.instanceId}-${i}`, { attachedTo: root.instanceId })))];
    const s = state(cards), footprints = cardFootprints(cards);
    const first = visualCardPose(s, "A", camera).position.x - footprints.get("A")!.left;
    const last = visualCardPose(s, "E", camera).position.x + footprints.get("E")!.right;
    expect(last - first).toBeLessThanOrEqual(CARD_WIDTH * 9.351); // the row runs from the agenda's outer edge to rowRight()
    expect(visualCardPose(s, "B", camera).position.x).toBeGreaterThan(visualCardPose(s, "A", camera).position.x);
  });

  it("gathers exhausted cards of one type into one pile and keeps each one's attachments beside it", () => {
    const ready = [card("Alpha"), card("Zulu"), card("Fleet", { primaryType: "Fleet" })];
    const spent = [card("Bravo", { rotated: true }), card("Yankee", { rotated: true }), card("Tired Fleet", { primaryType: "Fleet", rotated: true })];
    const attached = [card("b-1", { attachedTo: "Bravo" }), card("b-2", { attachedTo: "Bravo" })];
    const s = state([...ready, ...spent, ...attached]);
    const at = (id: string) => visualCardPose(s, id, camera).position;
    // Ready characters by name, then the pile; the lone exhausted fleet stays a card of its own among the fleets.
    expect(at("Alpha").x).toBeLessThan(at("Zulu").x);
    expect(at("Zulu").x + CARD_WIDTH / 2).toBeLessThan(at("Bravo").x - CARD_HEIGHT / 2);
    expect(at("Yankee").x - at("Bravo").x).toBeLessThan(CARD_HEIGHT * 0.75); // overlapping: one place, not two
    expect(at("Yankee").y).toBeGreaterThan(at("Bravo").y);
    expect(at("Tired Fleet").x - CARD_HEIGHT / 2).toBeGreaterThan(at("Yankee").x + CARD_HEIGHT / 2);
    // Bravo's attachments stay with it, and the card piled on top starts past them.
    for (const [index, child] of attached.entries()) {
      const pose = at(child.instanceId);
      expect(pose.x - at("Bravo").x).toBeCloseTo(0.09 * (index + 1)); // under a turned card the step runs along its short side
      expect(pose.y).toBeLessThan(at("Bravo").y);
      expect(at("Yankee").x - pose.x).toBeGreaterThanOrEqual(CARD_WIDTH * 0.28 - 1e-9); // a strip of it shows before the next card
    }
    expect(at("Yankee").x - at("Bravo").x).toBeCloseTo(CARD_WIDTH * 0.28 + 0.18);
  });

  it("reserves room for the ambassador's attachments before the inner circle", () => {
    const cards = [card("Ambassador", { ambassador: true, placementArea: undefined }), card("A", {placementArea: undefined}),
      ...Array.from({length: 4}, (_, i) => card(`attach-${i}`, {attachedTo: "Ambassador"}))];
    const s = state(cards), host = visualCardPose(s, "Ambassador", camera), next = visualCardPose(s, "A", camera);
    expect(next.position.x - CARD_WIDTH / 2).toBeGreaterThan(host.position.x + cardFootprints(cards).get("Ambassador")!.right);
  });

  it("uses the new stack footprint for placement previews and committed reflow", () => {
    const host = card("A"), next = card("B"), source = card("Attachment", { zone: "hand" });
    const before = state([host, next, source]);
    const target = {id: host.instanceId, kind: "card" as const, label: "Attach to A"};
    const preview = placementPose(before, source, target, camera);
    source.zone = "table"; source.attachedTo = host.instanceId;
    expect(visualCardPose(before, source.instanceId, camera)).toEqual(preview);
    const withAttachment = visualCardPose(before, next.instanceId, camera).position.x;
    source.zone = "discard";
    expect(visualCardPose(before, next.instanceId, camera).position.x).toBeLessThan(withAttachment);
  });
});
