import { describe, expect, it } from "vitest";
import { NullEngine, Scene } from "@babylonjs/core";
import { buildBabylonStation } from "./babylon-station";
import { TablePreviewScreen } from "./table-preview-screen";
import { createDemoState, resetDemo } from "./demo-state";

describe("shared Babylon 5 marker", () => {
  it("occupies the neutral gap without intercepting card picking", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const { root, anchor } = buildBabylonStation(scene);
      expect(anchor.parent).toBe(root);
      for (const mesh of root.getChildMeshes()) {
        expect(mesh.isPickable).toBe(false);
        mesh.computeWorldMatrix(true);
        const bounds = mesh.getBoundingInfo().boundingBox;
        expect(bounds.minimumWorld.y).toBeGreaterThan(0);
        expect(bounds.minimumWorld.z).toBeGreaterThan(-1);
        expect(bounds.maximumWorld.z).toBeLessThan(1);
      }
    } finally { scene.dispose(); engine.dispose(); }
  });

  it("announces the shared preview value and resets it with the demo", () => {
    const state = createDemoState([]);
    expect(state.babylon5Influence).toBe(4);
    state.babylon5Influence = 7;
    const screen = new TablePreviewScreen({} as HTMLCanvasElement, {
      onExit() {}, onAccessibility() {}, onContextLost() {},
    });
    Reflect.set(screen, "state", state);
    expect(screen.getStatusText()).toContain("Babylon 5 influence 7 (preview)");
    expect(resetDemo(state).state.babylon5Influence).toBe(4);
  });
});
