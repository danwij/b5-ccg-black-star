import { viewPoint, type CameraFrame } from "./poses";

/** A scene-based right-hand column, leaving the neutral centre for conflicts. */
export function influenceColumnSlot(index: number, camera: CameraFrame, width: number, height: number) {
  const viewportWidth = Math.max(1, width);
  const viewportHeight = Math.max(1, height);
  const pixelWidth = Math.min(180, Math.max(120, viewportWidth * 0.14));
  const margin = 20;
  const x = 1 - (pixelWidth + margin * 2) / viewportWidth;
  // Reserve the top of this column for the race tension table (16 + 228px).
  const top = Math.min(260, viewportHeight * 0.58);
  const pitch = Math.min(120, Math.max(1, (viewportHeight - top - 20) / 3));
  const y = 1 - 2 * (top + pitch * (index + 0.5)) / viewportHeight;
  const depth = camera.radius * 0.7;
  const worldWidth = pixelWidth / viewportWidth * 2 * depth * camera.tanX;
  return { position: viewPoint(camera, x, y, depth), worldWidth,
    halfWidthNdc: pixelWidth / viewportWidth, halfHeightNdc: pitch * 0.85 / viewportHeight };
}
