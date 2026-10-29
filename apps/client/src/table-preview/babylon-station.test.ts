import { describe, expect, it } from "vitest";
import { NullEngine, Scene, Vector3, type AbstractMesh } from "@babylonjs/core";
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
      // Custom fin faces must wind outward like Babylon's built-in hull, or
      // their blue outer surfaces disappear behind the silver frames.
      const panels = root.getChildMeshes().find(mesh => mesh.material?.name === "station-solar-panels")!;
      expect(Math.abs(signedVolume(panels))).toBeGreaterThan(0);
      expect(Math.sign(signedVolume(panels))).toBe(Math.sign(signedVolume(anchor)));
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

function signedVolume(mesh: AbstractMesh): number {
  const positions = mesh.getVerticesData("position")!;
  const indices = mesh.getIndices()!;
  let volume = 0;
  for (let index = 0; index < indices.length; index += 3) {
    const a = Vector3.FromArray(positions, indices[index]! * 3);
    const b = Vector3.FromArray(positions, indices[index + 1]! * 3);
    const c = Vector3.FromArray(positions, indices[index + 2]! * 3);
    volume += Vector3.Dot(a, Vector3.Cross(b, c)) / 6;
  }
  return volume;
}
