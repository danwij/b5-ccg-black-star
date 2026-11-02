import { projectNdc, viewPoint, type CameraFrame } from "./poses";

/** A scene-based right-hand column, leaving the neutral centre for conflicts. */
export function influenceColumnSlot(index: number, camera: CameraFrame, width: number, height: number) {
  const viewportWidth = Math.max(1, width);
  const viewportHeight = Math.max(1, height);
  const pixelWidth = Math.min(180, Math.max(120, viewportWidth * 0.14));
  const margin = 20;
  const x = 1 - (pixelWidth + margin * 2) / viewportWidth;
  const centreY = projectNdc({ x: 0, y: 0, z: 0 }, camera).y;
  const pitch = Math.min(120, Math.max(75, viewportHeight * 0.13));
  const y = centreY + (1 - index) * pitch * 2 / viewportHeight;
  const depth = camera.radius * 0.7;
  const worldWidth = pixelWidth / viewportWidth * 2 * depth * camera.tanX;
  return { position: viewPoint(camera, x, y, depth), worldWidth,
    halfWidthNdc: pixelWidth / viewportWidth, halfHeightNdc: pitch * 0.85 / viewportHeight };
}
