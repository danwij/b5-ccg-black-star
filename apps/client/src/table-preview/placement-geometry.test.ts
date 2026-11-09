import { describe, expect, it } from "vitest";
import { createDemoState, playSelected, selectCard, snapMotion } from "./demo-state";
import { placementPose, visualCardPose } from "./placement-geometry";
import { CARD_HEIGHT, frameCamera, layoutPose, projectNdc } from "./poses";

function state() {
  return selectCard(createDemoState(Array.from({ length: 8 }, (_, index) => ({ id: `def-${index}`, name: `Card ${index}`, primaryType: index < 3 ? "Character" : "Fleet" }))), "demo-3").state;
}

describe("visual card placement", () => {
  it("rejects an unhighlighted drop without moving or spending anything", () => {
    const initial = state();
    initial.placement = { sourceId: "demo-3", preview: { targets: [{ id: "demo-0", kind: "card", label: "Host" }], reason: "Choose a target" } };
    const result = playSelected(initial, "demo-1");
    expect(result.ok).toBe(false);
    expect(result.state.cards).toBe(initial.cards);
    expect(result.state.motion).toBeNull();
    expect(result.state.selectedId).toBe(initial.selectedId);
  });

  it("does not play when targets are loading or the response belongs to a different source", () => {
    const initial = state();
    initial.placement = { sourceId: "demo-3", preview: { targets: [], reason: "Checking destinations…" } };
    expect(playSelected(initial, "support").ok).toBe(false);
    initial.placement = { sourceId: "demo-4", preview: { targets: [{ id: "support", kind: "area", label: "Support" }], reason: "" } };
    expect(playSelected(initial, "support").ok).toBe(false);
  });

  it("lands on the same destination shown at every camera elevation and aspect", () => {
    for (const preset of ["low", "medium", "high"] as const) for (const aspect of [0.6, 16 / 9, 2.4]) {
      const initial = state(), source = initial.cards.find(card => card.instanceId === initial.selectedId)!;
      const camera = frameCamera(preset, aspect);
      const target = { id: "support", kind: "area" as const, label: "Supporting area", seat: "player" as const };
      initial.placement = { sourceId: source.instanceId, preview: { targets: [target], reason: "" } };
      const preview = placementPose(initial, source, target, camera);
      const committed = snapMotion(playSelected(initial, target.id).state);
      expect(visualCardPose(committed, source.instanceId, camera)).toEqual(preview);
      expect(projectNdc(preview.position, camera).depth).toBeGreaterThan(0);
    }
  });

  it("lines conflict cards up in the center, including an opponent's conflict", () => {
    const cards = [
      { instanceId: "a", definitionId: "a", name: "Alpha", zone: "table" as const, order: 0, seat: "player" as const, primaryType: "Conflict", ambassador: false, placementArea: "conflict" },
      { instanceId: "b", definitionId: "b", name: "Beta", zone: "table" as const, order: 1, seat: "opponent" as const, primaryType: "Conflict", ambassador: false, placementArea: "conflict" },
    ];
    const state = { cards } as unknown as Parameters<typeof visualCardPose>[0];
    for (const preset of ["low", "medium", "high"] as const) for (const aspect of [0.6, 16 / 9, 2.4]) {
      const camera = frameCamera(preset, aspect, 0.23);
      const alpha = visualCardPose(state, "a", camera);
      const beta = visualCardPose(state, "b", camera);
      const a = projectNdc(alpha.position, camera), b = projectNdc(beta.position, camera);
      const ambassador = { instanceId: "ambassador", name: "Ambassador", primaryType: "Character", ambassador: true };
      const ownCircle = layoutPose({ zone: "table", order: 0, handCount: 0, deckCount: 0,
        instanceId: ambassador.instanceId, tableCards: [ambassador], camera }).position;
      const otherCircle = layoutPose({ zone: "table", order: 0, handCount: 0, deckCount: 0,
        instanceId: ambassador.instanceId, tableCards: [ambassador], seat: "opponent", camera }).position;
      expect(alpha.position.z).toBe((ownCircle.z + otherCircle.z) / 2);
      expect(ownCircle.z - alpha.position.z).toBeGreaterThan(CARD_HEIGHT);
      expect(alpha.position.z - otherCircle.z).toBeGreaterThan(CARD_HEIGHT);
      expect(a.y).toBeGreaterThan(projectNdc(ownCircle, camera).y);
      expect(a.y).toBeLessThan(projectNdc(otherCircle, camera).y);
      expect((a.x + b.x) / 2).toBeCloseTo(0.23, 2);
      expect(alpha.position.x).not.toBe(beta.position.x);
      expect(alpha.position.z).toBe(beta.position.z);
    }
  });

  it("keeps a targeted card attached to the chosen host after motion ends", () => {
    const initial = state();
    initial.placement = { sourceId: "demo-3", preview: { targets: [{ id: "demo-0", kind: "card", label: "Host" }], reason: "" } };
    const committed = snapMotion(playSelected(initial, "demo-0").state);
    expect(committed.cards.find(card => card.instanceId === "demo-3")?.attachedTo).toBe("demo-0");
    const camera = frameCamera("medium", 16 / 9), host = visualCardPose(committed, "demo-0", camera), attachment = visualCardPose(committed, "demo-3", camera);
    expect(attachment.position.y).toBeLessThan(host.position.y);
    expect(attachment.position.y).toBeGreaterThanOrEqual(0);
    expect(Math.abs(attachment.position.x - host.position.x)).toBeLessThan(0.5);
    expect(committed.placement).toBeUndefined();
  });
});

describe("attachment stack rotation",()=>{
 it("keeps nested attachments below their hosts and above the table",()=>{
  const initial=state(),[host,child,grandchild]=initial.cards;
  for(const card of [host!,child!,grandchild!])card.zone="table";
  child!.attachedTo=host!.instanceId;grandchild!.attachedTo=child!.instanceId;
  const camera=frameCamera("medium",16/9),poses=[host!,child!,grandchild!].map(c=>visualCardPose(initial,c.instanceId,camera));
  expect(poses[0]!.position.y).toBeGreaterThan(poses[1]!.position.y);
  expect(poses[1]!.position.y).toBeGreaterThan(poses[2]!.position.y);
  expect(poses[2]!.position.y).toBeGreaterThanOrEqual(0);
 });
 it("turns every attached card and its fan offset with the parent on either side",()=>{
  for(const seat of ["player","opponent"] as const){
   const initial=state();const host=initial.cards[0]!;host.zone="table";host.seat=seat;
   const children=initial.cards.slice(1,4);for(const child of children){child.zone="table";child.seat=seat;child.attachedTo=host.instanceId;}
   const camera=frameCamera("medium",16/9),before=children.map(c=>visualCardPose(initial,c.instanceId,camera)),origin=visualCardPose(initial,host.instanceId,camera);
   host.rotated=true;const turned=visualCardPose(initial,host.instanceId,camera);
   for(const [i,child]of children.entries()){
    const pose=visualCardPose(initial,child.instanceId,camera),old=before[i]!;
    expect(pose.rotation.y).toBeCloseTo(turned.rotation.y);
    expect(pose.position.x-turned.position.x).toBeCloseTo(old.position.z-origin.position.z);
    expect(pose.position.z-turned.position.z).toBeCloseTo(-(old.position.x-origin.position.x));
    expect(pose.position.y).toBe(old.position.y);expect(child.rotated).toBeUndefined();
   }
   host.rotated=false;expect(children.map(c=>visualCardPose(initial,c.instanceId,camera))).toEqual(before);
  }
 });
 it("inherits nested parent rotations while preserving a child's independent rotation",()=>{
  const initial=state(),[host,child,grandchild]=initial.cards;for(const card of [host!,child!,grandchild!])card.zone="table";
  host!.rotated=true;child!.attachedTo=host!.instanceId;child!.rotated=true;grandchild!.attachedTo=child!.instanceId;
  const camera=frameCamera("high",16/9),parent=visualCardPose(initial,host!.instanceId,camera),nested=visualCardPose(initial,grandchild!.instanceId,camera);
  expect(nested.rotation.y-parent.rotation.y).toBeCloseTo(Math.PI/2);expect(child!.rotated).toBe(true);
 });
});
