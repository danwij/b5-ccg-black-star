import { describe, expect, it } from "vitest";
import { ArcRotateCamera, Mesh, MeshBuilder, NullEngine, Ray, Scene, Vector3 } from "@babylonjs/core";
import { createInfluenceSurface, positionInfluenceSurface } from "./influence-counter";
import { frameCamera } from "./poses";

describe("influence counter occlusion", () => {
  it.each(["low", "medium", "high"] as const)("puts foreground cards ahead of the number at %s elevation", preset => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const frame = frameCamera(preset, 1280 / 720, 292 / 1280);
      const camera = new ArcRotateCamera("camera", frame.alpha, frame.beta, frame.radius,
        new Vector3(frame.target.x, frame.target.y, frame.target.z), scene);
      camera.fov = 0.8;
      scene.activeCamera = camera;
      const hull = MeshBuilder.CreateSphere("hull", { diameter: 0.5 }, scene);
      hull.position.set(-1.4, 0.58, 0.2);
      const surface = createInfluenceSurface("influence", scene);
      positionInfluenceSurface(surface, hull, camera, 720);
      scene.render();
      const ray = new Ray(camera.globalPosition.clone(), surface.position.subtract(camera.globalPosition).normalize());
      const pick = () => scene.pickWithRay(ray, mesh => mesh === surface || mesh.name === "card");
      expect(pick()?.pickedMesh).toBe(surface);
      expect(surface.isPickable).toBe(false);
      expect(surface.renderingGroupId).toBe(0);
      expect(surface.isVisible).toBe(true);

      const card = MeshBuilder.CreatePlane("card", { width: 2, height: 3 }, scene);
      card.billboardMode = Mesh.BILLBOARDMODE_ALL;
      card.renderingGroupId = 2;
      card.position.copyFrom(Vector3.Lerp(camera.globalPosition, surface.position, 0.5));
      scene.render();
      expect(pick()?.pickedMesh).toBe(card);
      // Other counters stay enabled; only real geometry covers this one.
      expect(surface.isVisible).toBe(true);
      card.dispose();
      scene.render();
      expect(pick()?.pickedMesh).toBe(surface);
    } finally { scene.dispose(); engine.dispose(); }
  });
});
