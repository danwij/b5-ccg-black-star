import { viewPoint, type CameraFrame } from "./poses";

/** A scene-based right-hand column, leaving the neutral centre for conflicts. */
/** `floor` is the lowest pixel row the column may reach; your deck and discard pile lie under it. With `left` the column stands at the left instead, that many pixels in. */
export function influenceColumnSlot(index: number, camera: CameraFrame, width: number, height: number, tableWidth = 279, tableHeight = 192, floor = height - 20, left?: number) {
  const viewportWidth = Math.max(1, width);
  const viewportHeight = Math.max(1, height);
  const pixelWidth = Math.min(tableWidth, 180, Math.max(120, viewportWidth * 0.14));
  const margin = 20;
  const fromEdge = (tableWidth + margin * 2) / viewportWidth;
  const x = left === undefined ? 1 - fromEdge : -1 + fromEdge + 2 * left / viewportWidth;
  // Share the chart's centre line, with a clear gap before evenly spaced markers.
  const top = Math.min(16 + tableHeight + 16, Math.max(16, viewportHeight - 32));
  const pitch = Math.min(120, Math.max(1, (Math.min(floor, viewportHeight - 20) - top) / 3));
  const y = 1 - 2 * (top + pitch * (index + 0.5)) / viewportHeight;
  // Keep the information column in front of the table's raised deck stacks.
  const depth = camera.radius * 0.25;
  const worldWidth = pixelWidth / viewportWidth * 2 * depth * camera.tanX;
  return { position: viewPoint(camera, x, y, depth), worldWidth,
    halfWidthNdc: pixelWidth / viewportWidth, halfHeightNdc: pitch * 0.85 / viewportHeight };
}
