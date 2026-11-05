import { describe, expect, it } from "vitest";
import { createDemoState, playSelected, selectCard, snapMotion } from "./demo-state";
import { placementPose, visualCardPose } from "./placement-geometry";
import { frameCamera, projectNdc } from "./poses";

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
    const camera = frameCamera("medium", 16 / 9);
    const cards = [
      { instanceId: "a", definitionId: "a", name: "Alpha", zone: "table" as const, order: 0, seat: "player" as const, primaryType: "Conflict", ambassador: false, placementArea: "conflict" },
      { instanceId: "b", definitionId: "b", name: "Beta", zone: "table" as const, order: 1, seat: "opponent" as const, primaryType: "Conflict", ambassador: false, placementArea: "conflict" },
    ];
    const state = { cards } as unknown as Parameters<typeof visualCardPose>[0];
    const alpha = visualCardPose(state, "a", camera);
    const beta = visualCardPose(state, "b", camera);
    expect(alpha.position.z).toBe(0);
    expect(beta.position.z).toBe(0);
    expect(alpha.position.x).not.toBe(beta.position.x);
    expect(Math.abs(alpha.position.x)).toBeLessThan(2);
    expect(Math.abs(beta.position.x)).toBeLessThan(2);
  });

  it("keeps a targeted card attached to the chosen host after motion ends", () => {
    const initial = state();
    initial.placement = { sourceId: "demo-3", preview: { targets: [{ id: "demo-0", kind: "card", label: "Host" }], reason: "" } };
    const committed = snapMotion(playSelected(initial, "demo-0").state);
    expect(committed.cards.find(card => card.instanceId === "demo-3")?.attachedTo).toBe("demo-0");
    const camera = frameCamera("medium", 16 / 9), host = visualCardPose(committed, "demo-0", camera), attachment = visualCardPose(committed, "demo-3", camera);
    expect(attachment.position.y).toBeGreaterThan(host.position.y);
    expect(Math.abs(attachment.position.x - host.position.x)).toBeLessThan(0.5);
    expect(committed.placement).toBeUndefined();
  });
});
