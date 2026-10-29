import { describe, expect, it } from "vitest";
import { ArcRotateCamera, Matrix, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { Rectangle } from "@babylonjs/gui";
import { buildBabylonStation } from "./babylon-station";
import { buildElderShipMarkers } from "./elder-ships";
import { createDemoState, resetDemo } from "./demo-state";
import { frameCamera } from "./poses";
import { TablePreviewScreen } from "./table-preview-screen";

describe("elder influence markers", () => {
  it("keeps the cruiser left and Shadow ship right of B5 in every camera view", () => {
    const engine = new NullEngine({ renderWidth: 1280, renderHeight: 720, textureSize: 512,
      deterministicLockstep: false, lockstepMaxSteps: 4 });
    const scene = new Scene(engine);
    try {
      const station = buildBabylonStation(scene);
      station.root.position.x = -1.4;
      const { vorlon, shadow } = buildElderShipMarkers(scene);
      for (const model of [station, vorlon, shadow]) for (const mesh of model.root.getChildMeshes()) {
        expect(mesh.isPickable).toBe(false);
        mesh.computeWorldMatrix(true);
        const bounds = mesh.getBoundingInfo().boundingBox;
        expect(bounds.minimumWorld.y).toBeGreaterThan(0);
        expect(bounds.minimumWorld.z).toBeGreaterThan(-1.2);
        expect(bounds.maximumWorld.z).toBeLessThan(1.2);
      }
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

  it.each(["hover", "inspection", "inspect-open", "inspect-close"] as const)(
    "keeps influence counters visible during %s previews", mode => {
      const state = createDemoState([]);
      const screen = new TablePreviewScreen({} as HTMLCanvasElement, {
        onExit() {}, onAccessibility() {}, onContextLost() {},
      });
      Reflect.set(screen, "state", state);
      Reflect.set(screen, "engine", { getDeltaTime: () => 16 });
      Reflect.set(screen, "scene", { textures: [], render() {} });
      if (mode === "hover") Reflect.set(screen, "hoverCopy", {});
      else if (mode === "inspection") state.inspectingId = "preview-card";
      else state.motion = { kind: mode, cardId: "preview-card" };
      const labels = Reflect.get(screen, "influenceLabels") as Rectangle[];
      labels.push(new Rectangle("B5"), new Rectangle("Vorlon"), new Rectangle("Shadow"));
      try {
        Reflect.get(screen, "frame").call(screen);
        expect(labels.map(label => label.isVisible)).toEqual([true, true, true]);
        expect([state.babylon5Influence, state.vorlonInfluence, state.shadowInfluence]).toEqual([0, 0, 0]);
      } finally { for (const label of labels) label.dispose(); }
    },
  );
});
