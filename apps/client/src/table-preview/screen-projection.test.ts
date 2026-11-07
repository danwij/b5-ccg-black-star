import { expect, it } from "vitest";
import { ArcRotateCamera, NullEngine, Scene, Vector3, Viewport } from "@babylonjs/core";
import { projectToCanvas } from "./screen-projection";

it("anchors annotations to the rendered camera viewport, including the replay strip", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new ArcRotateCamera("camera", Math.PI / 2, Math.PI / 4, 10, Vector3.Zero(), scene);
  try {
    const full = projectToCanvas(Vector3.Zero(), camera, 1280, 800);
    expect(full.x).toBeCloseTo(640); expect(full.y).toBeCloseTo(400);
    camera.viewport = new Viewport(0, .125, 1, .875);
    const replay = projectToCanvas(Vector3.Zero(), camera, 1280, 800);
    expect(replay.x).toBeCloseTo(640); expect(replay.y).toBeCloseTo(350);
    camera.viewport = new Viewport(.25, .25, .5, .5);
    const inset = projectToCanvas(Vector3.Zero(), camera, 1280, 800);
    expect(inset.x).toBeCloseTo(640); expect(inset.y).toBeCloseTo(400);
  } finally { scene.dispose(); engine.dispose(); }
});
