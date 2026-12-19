import { describe, expect, it } from "vitest";
import { influenceColumnSlot } from "./influence-layout";
import { CARD_HEIGHT, frameCamera, pileZ, projectNdc } from "./poses";
import { NullEngine, Scene } from "@babylonjs/core";
import { buildBabylonStation } from "./babylon-station";
import { buildElderShipMarkers } from "./elder-ships";
import { TablePreviewScreen } from "./table-preview-screen";

describe("right-hand influence column", () => {
  it("stands at the left, the same distance in, when the status panel is there", () => {
    const camera = frameCamera("medium", 1280 / 720);
    for (const index of [0, 1, 2]) {
      const right = projectNdc(influenceColumnSlot(index, camera, 1280, 720).position, camera);
      const left = projectNdc(influenceColumnSlot(index, camera, 1280, 720, undefined, undefined, undefined, 0).position, camera);
      expect(left.x).toBeCloseTo(-right.x, 6);
      expect(left.y).toBeCloseTo(right.y, 6);
      // The administrator's menu tab pushes it in by its own width.
      expect(projectNdc(influenceColumnSlot(index, camera, 1280, 720, undefined, undefined, undefined, 64).position, camera).x).toBeCloseTo(left.x + 2 * 64 / 1280, 6);
    }
  });
  it("keeps the column aligned, inside the right edge and clear of the central conflict area", () => {
    for (const [width, height] of [[1920,1080],[1280,720],[1024,768],[720,960]]) {
      for (const preset of ["low", "medium", "high"] as const) {
        const camera = frameCamera(preset, width / height, Math.min(.36, 292 / width));
        const points = [0,1,2].map(index => {
          const slot = influenceColumnSlot(index, camera, width, height);
          const point = projectNdc(slot.position, camera);
          const halfWidth = slot.worldWidth / (2 * point.depth * camera.tanX);
          const halfHeight = slot.worldWidth * (.62 / 1.65) / (2 * point.depth * camera.tanY);
          expect(point.x - halfWidth).toBeGreaterThan(width < 900 ? .35 : .5);
          expect(point.x + halfWidth).toBeLessThan(1);
          expect(point.y + halfHeight).toBeLessThan(1);
          expect(point.y - halfHeight).toBeGreaterThan(-1);
          return { ...point, halfHeight };
        });
        expect(points[0]!.x).toBeCloseTo(points[1]!.x);
        expect(points[1]!.x).toBeCloseTo(points[2]!.x);
        expect(points[0]!.y - points[0]!.halfHeight).toBeGreaterThan(points[1]!.y + points[1]!.halfHeight);
        expect(points[1]!.y - points[1]!.halfHeight).toBeGreaterThan(points[2]!.y + points[2]!.halfHeight);
      }
    }
  });

  it("fits complete model silhouettes inside the column at wide and narrow aspects", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const canvas = { clientWidth: 1280, clientHeight: 720 };
    const screen = new TablePreviewScreen(canvas as HTMLCanvasElement, { onExit() {}, onAccessibility() {}, onContextLost() {} });
    try {
      const station = buildBabylonStation(scene);
      const ships = buildElderShipMarkers(scene);
      const markers = [["vorlonInfluence", ships.vorlon], ["shadowInfluence", ships.shadow], ["babylon5Influence", station]] as const;
      Reflect.set(screen, "engine", engine);
      for (const [key, marker] of markers) {
        Reflect.get(screen, "influenceAnchors").set(key, marker.anchor);
        const bounds = marker.root.getHierarchyBoundingVectors();
        Reflect.get(screen, "influenceModelWidths").set(key, bounds.max.x - bounds.min.x);
      }
      for (const [width, height] of [[2545,690],[1280,720],[720,960]]) for (const preset of ["low", "medium", "high"] as const) {
        canvas.clientWidth = width; canvas.clientHeight = height;
        const camera = frameCamera(preset, width / height, Math.min(.36, 292 / width));
        Reflect.set(screen, "cameraFrame", camera);
        Reflect.get(screen, "layoutInfluenceColumn").call(screen);
        for (const [index, [, marker]] of markers.entries()) {
          // Your deck and discard pile lie under the column, so it ends 8px above them.
          const piles = (1 - projectNdc({ x: 0, y: 0, z: pileZ() - CARD_HEIGHT / 2 }, camera).y) / 2 * height;
          const slot = influenceColumnSlot(index, camera, width, height, undefined, undefined, piles - 8);
          const centre = projectNdc(slot.position, camera);
          expect((1 - (centre.y - slot.halfHeightNdc)) / 2 * height).toBeLessThanOrEqual(Math.min(piles - 8, height - 20) + 0.5);
          for (const mesh of marker.root.getChildMeshes()) {
            mesh.computeWorldMatrix(true);
            for (const point of mesh.getBoundingInfo().boundingBox.vectorsWorld) {
              const projected = projectNdc(point, camera);
              expect(Math.abs(projected.x - centre.x)).toBeLessThanOrEqual(slot.halfWidthNdc + .001);
              expect(Math.abs(projected.y - centre.y)).toBeLessThanOrEqual(slot.halfHeightNdc + .001);
            }
          }
        }
      }
    } finally { scene.dispose(); engine.dispose(); }
  });
});
