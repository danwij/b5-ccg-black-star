import { describe, expect, it } from "vitest";
import { NullEngine, Scene, Vector3, type AbstractMesh } from "@babylonjs/core";
import { buildBabylonStation, STATION_ROTATION_PERIOD_MS } from "./babylon-station";
import { TablePreviewScreen } from "./table-preview-screen";
import { createDemoState, resetDemo } from "./demo-state";

describe("shared Babylon 5 marker", () => {
  it("turns only the centrifuge once per minute, leaving the frame and influence anchor fixed", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const station = buildBabylonStation(scene);
      expect(STATION_ROTATION_PERIOD_MS).toBe(60_000);
      const fixed = station.root.getChildMeshes().filter(mesh => mesh.parent === station.root);
      const matrices = fixed.map(mesh => Array.from(mesh.computeWorldMatrix(true).asArray()));
      station.anchor.computeWorldMatrix(true);
      const anchorPosition = station.anchor.getAbsolutePosition().clone();
      const moving = station.carousel.getChildMeshes()[0]!;
      const positions = moving.getVerticesData("position")!;
      let offset = 0;
      while (offset < positions.length && Math.hypot(positions[offset + 1]!, positions[offset + 2]!) < 0.1) offset += 3;
      const vertex = Vector3.FromArray(positions, offset);
      const before = Vector3.TransformCoordinates(vertex, moving.computeWorldMatrix(true));
      for (let elapsed = 0; elapsed < 15_000; elapsed += 250) station.update(250, false);
      expect(station.carousel.rotation.x).toBeCloseTo(Math.PI / 2);
      expect(Vector3.Distance(before, Vector3.TransformCoordinates(vertex, moving.computeWorldMatrix(true)))).toBeGreaterThan(0.01);
      expect(fixed.map(mesh => Array.from(mesh.computeWorldMatrix(true).asArray()))).toEqual(matrices);
      station.anchor.computeWorldMatrix(true);
      expect(station.anchor.getAbsolutePosition().asArray()).toEqual(anchorPosition.asArray());
      for (let elapsed = 15_000; elapsed < 60_000; elapsed += 250) station.update(250, false);
      expect(station.carousel.rotation.x).toBeCloseTo(0);
    } finally { scene.dispose(); engine.dispose(); }
  });

  it("pauses for reduced motion and avoids fast-forwarding after a suspended tab", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const station = buildBabylonStation(scene);
      station.update(100, false);
      const angle = station.carousel.rotation.x;
      station.update(250, true);
      station.update(-1, false);
      station.update(Number.NaN, false);
      expect(station.carousel.rotation.x).toBe(angle);
      station.update(60_000, false);
      expect(station.carousel.rotation.x).toBeCloseTo(350 / 60_000 * Math.PI * 2);
    } finally { scene.dispose(); engine.dispose(); }
  });

  it("occupies the neutral gap without intercepting card picking", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const { root, anchor } = buildBabylonStation(scene);
      expect(anchor.parent).toBe(root);
      // Custom fin faces must wind outward like Babylon's built-in hull, or
      // their blue outer surfaces disappear behind the silver frames.
      const panels = root.getChildMeshes().find(mesh => mesh.material?.name === "station-radiator-panels")!;
      expect(Math.abs(signedVolume(panels))).toBeGreaterThan(0);
      expect(Math.sign(signedVolume(panels))).toBe(Math.sign(signedVolume(anchor)));
      // Every panel's long edge is vertical in the station's local space.
      const positions = panels.getVerticesData("position")!;
      for (let offset = 0; offset < positions.length; offset += 24) {
        expect(positions[offset + 11]).toBeCloseTo(positions[offset + 2]!, 5);
        expect(Math.abs(positions[offset + 10]! - positions[offset + 1]!)).toBeGreaterThan(0.3);
      }
      for (const mesh of root.getChildMeshes()) {
        expect(mesh.isPickable).toBe(false);
        mesh.computeWorldMatrix(true);
        const bounds = mesh.getBoundingInfo().boundingBox;
        expect(bounds.minimumWorld.y).toBeGreaterThan(0);
        expect(bounds.minimumWorld.z).toBeGreaterThan(-1.5);
        expect(bounds.maximumWorld.z).toBeLessThan(1.5);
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
