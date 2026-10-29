import { describe, expect, it } from "vitest";
import { ArcRotateCamera, Matrix, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { buildBabylonStation } from "./babylon-station";
import { buildElderShipMarkers } from "./elder-ships";
import { createDemoState, resetDemo } from "./demo-state";
import { frameCamera } from "./poses";
import { TablePreviewScreen } from "./table-preview-screen";
import { createInfluenceSurface, positionInfluenceSurface } from "./influence-counter";

describe("elder influence markers", () => {
  it("keeps ships ordered and their influence numbers level in every camera view", () => {
    const engine = new NullEngine({ renderWidth: 1280, renderHeight: 720, textureSize: 512,
      deterministicLockstep: false, lockstepMaxSteps: 4 });
    const scene = new Scene(engine);
    try {
      const station = buildBabylonStation(scene);
      const { vorlon, shadow } = buildElderShipMarkers(scene);
      const counters = [vorlon.anchor, station.anchor, shadow.anchor].map((anchor, index) => ({
        anchor, surface: createInfluenceSurface(`counter-${index}`, scene),
      }));
      for (const model of [station, vorlon, shadow]) for (const mesh of model.root.getChildMeshes()) {
        expect(mesh.isPickable).toBe(false);
        mesh.computeWorldMatrix(true);
        const bounds = mesh.getBoundingInfo().boundingBox;
        expect(bounds.minimumWorld.y).toBeGreaterThan(0);
        expect(bounds.minimumWorld.z).toBeGreaterThan(-1.2);
        expect(bounds.maximumWorld.z).toBeLessThan(1.2);
      }
      // Center the visible silhouettes on the board divider, including the
      // asymmetric tendrils and station docking structure.
      const bounds = [vorlon, station, shadow].map(model => model.root.getHierarchyBoundingVectors());
      const left = Math.min(...bounds.map(bound => bound.min.x));
      const right = Math.max(...bounds.map(bound => bound.max.x));
      expect(Math.abs((left + right) / 2)).toBeLessThan(0.1);
      for (const preset of ["low", "medium", "high"] as const) {
        const frame = frameCamera(preset, 1280 / 720, 292 / 1280);
        const camera = new ArcRotateCamera(preset, frame.alpha, frame.beta, frame.radius,
          new Vector3(frame.target.x, frame.target.y, frame.target.z), scene);
        camera.fov = 0.8;
        scene.activeCamera = camera;
        scene.render();
        const x = (anchor: typeof station.anchor) => Vector3.Project(anchor.getAbsolutePosition(),
          Matrix.Identity(), scene.getTransformMatrix(), camera.viewport.toGlobal(1280, 720)).x;
        expect(x(vorlon.anchor)).toBeLessThan(x(station.anchor));
        expect(x(shadow.anchor)).toBeGreaterThan(x(station.anchor));
        // Counter centers remain clear of the control panel and viewport edge.
        expect(x(vorlon.anchor)).toBeGreaterThan(310);
        expect(x(shadow.anchor)).toBeLessThan(1250);
        for (const counter of counters) positionInfluenceSurface(counter.surface, counter.anchor, camera, 720);
        scene.render();
        const heights = counters.map(counter => Vector3.Project(counter.surface.position, Matrix.Identity(),
          scene.getTransformMatrix(), camera.viewport.toGlobal(1280, 720)).y);
        expect(heights[0]).toBeCloseTo(heights[1]!, 3);
        expect(heights[2]).toBeCloseTo(heights[1]!, 3);
        camera.dispose();
      }
    } finally { scene.dispose(); engine.dispose(); }
  });

  it("announces three independent influence values and resets them together", () => {
    const state = createDemoState([]);
    expect([state.babylon5Influence, state.vorlonInfluence, state.shadowInfluence]).toEqual([0, 0, 0]);
    state.babylon5Influence = 7;
    state.vorlonInfluence = 6;
    state.shadowInfluence = 9;
    const screen = new TablePreviewScreen({} as HTMLCanvasElement, {
      onExit() {}, onAccessibility() {}, onContextLost() {},
    });
    Reflect.set(screen, "state", state);
    expect(screen.getStatusText()).toContain("Babylon 5 influence 7");
    expect(screen.getStatusText()).toContain("Vorlon influence 6");
    expect(screen.getStatusText()).toContain("Shadow influence 9");
    const reset = resetDemo(state).state;
    expect([reset.babylon5Influence, reset.vorlonInfluence, reset.shadowInfluence]).toEqual([0, 0, 0]);
  });

});
