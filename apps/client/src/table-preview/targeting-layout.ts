import type { DemoCard } from "./demo-state";
import { CARD_HEIGHT, CARD_WIDTH, viewPoint, type CameraFrame, type CardPose } from "./poses";

/** Temporary presentation only; the acknowledged zones, attachments and order stay intact. */
export function targetingLayout(cards: readonly DemoCard[], refs: ReadonlySet<string> | undefined,
  camera: CameraFrame, left = -0.92): Map<string, CardPose> {
  const poses = new Map<string, CardPose>();
  const targets = cards.filter(card => refs?.has(card.instanceId) && card.definitionId !== "hidden" && card.zone !== "deck");
  if (!targets.length) return poses;
  const right = 0.94, top = 0.58, bottom = -0.5;
  const depth = camera.radius * 0.34;
  const dimensions = (card: DemoCard) => card.rotated ? [CARD_HEIGHT, CARD_WIDTH] : [CARD_WIDTH, CARD_HEIGHT];
  let columns = 1, size = 0;
  for (let cols = 1; cols <= targets.length; cols++) {
    const rows = Math.ceil(targets.length / cols);
    const candidate = Math.min(...targets.map(card => {
      const [w, h] = dimensions(card);
      return Math.min((right - left) / cols * 0.88 * depth * camera.tanX / w,
        (top - bottom) / rows * 0.86 * depth * camera.tanY / h,
        0.64 * depth * camera.tanY / h);
    }));
    if (candidate > size) { size = candidate; columns = cols; }
  }
  const pose = (card: DemoCard, x: number, y: number, scale: number, atDepth = depth): CardPose => {
    // Preserve the visible exhausted quarter-turn in the camera-facing card plane.
    const roll = card.rotated ? Math.PI / 2 : 0, beta = camera.beta;
    return { position: viewPoint(camera, x, y, atDepth), scale, rotation: {
      x: Math.asin(Math.sin(beta) * Math.cos(roll)),
      y: Math.atan2(Math.sin(roll), Math.cos(beta) * Math.cos(roll)),
      z: Math.atan2(Math.sin(beta) * Math.sin(roll), Math.cos(beta)),
    } };
  };
  const rows = Math.ceil(targets.length / columns);
  targets.forEach((card, index) => {
    const row = Math.floor(index / columns), rowCount = Math.min(columns, targets.length - row * columns);
    const x = (left + right) / 2 + (index % columns - (rowCount - 1) / 2) * (right - left) / columns;
    const y = top - (row + 0.5) * (top - bottom) / rows;
    poses.set(card.instanceId, pose(card, x, y, size));
  });
  // Keep other public table cards inspectable in a compact shelf above the targets.
  // Hands and hidden cards retain their usual presentation and privacy.
  const context = cards.filter(card => card.zone === "table" && card.definitionId !== "hidden" && !refs?.has(card.instanceId));
  const contextDepth = depth * 1.3;
  context.forEach((card, index) => {
    const [w, h] = dimensions(card);
    const scale = Math.min(0.14 * contextDepth * camera.tanX / w, 0.14 * contextDepth * camera.tanY / h);
    const pitch = Math.min(0.17, (right - left - 0.16) / Math.max(1, context.length - 1));
    poses.set(card.instanceId, pose(card, (left + right) / 2 + (index - (context.length - 1) / 2) * pitch, 0.79, scale, contextDepth - index * 0.0001));
  });
  return poses;
}
