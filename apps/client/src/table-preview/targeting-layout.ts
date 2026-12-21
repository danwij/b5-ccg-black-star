import type { DemoCard } from "./demo-state";
import { createVisualCardPoseResolver } from "./placement-geometry";
import { CARD_HEIGHT, CARD_WIDTH, CARD_THICKNESS, projectNdc, tableDivider, viewPoint, type CameraFrame, type CardPose } from "./poses";

/** As the cards lie on the table: the row furthest from the viewer first, each row from left to right. */
function tableOrder(cards: readonly DemoCard[], resting: (id: string) => CardPose, camera: CameraFrame): DemoCard[] {
  const placed = cards.map(card => ({ card, at: resting(card.instanceId).position })).sort((a, b) => a.at.z - b.at.z);
  // Fanned and attached cards lie slightly off their row, so a new row starts only at a clear gap.
  let row = 0;
  return placed.map((entry, index) => {
    if (index && entry.at.z - placed[index - 1]!.at.z > CARD_HEIGHT * 0.3) row++;
    return { card: entry.card, row, x: projectNdc(entry.at, camera).x };
  }).sort((a, b) => a.row - b.row || a.x - b.x).map(entry => entry.card);
}

/** Spread selectable board cards on their own side; hands and piles stay put. */
export function targetingLayout(cards: readonly DemoCard[], refs: ReadonlySet<string> | undefined,
  camera: CameraFrame, left = -0.92, right = 0.94): Map<string, CardPose> {
  const poses = new Map<string, CardPose>();
  const publicTable = cards.filter(card => card.zone === "table" && card.definitionId !== "hidden");
  const divider = projectNdc(tableDivider().position, camera).y;
  const height = CARD_THICKNESS + 0.025;
  // Intersect a screen ray with the tabletop, preserving its perspective.
  const positionAt = (x: number, y: number) => {
    const ray = viewPoint(camera, x, y, 1);
    const depth = (height - camera.position.y) / (ray.y - camera.position.y);
    return viewPoint(camera, x, y, depth);
  };
  const fit = (card: DemoCard, x: number, y: number, width: number, height: number): CardPose => {
    const position = positionAt(x, y);
    const angle = ((card.placementSeat ?? card.seat) === "opponent" ? Math.PI : 0) + (card.rotated ? Math.PI / 2 : 0);
    const fits = (scale: number) => [-1, 1].every(a => [-1, 1].every(b => {
      const dx = a * CARD_WIDTH / 2 * scale, dz = b * CARD_HEIGHT / 2 * scale;
      const point = projectNdc({ x: position.x + dx * Math.cos(angle) + dz * Math.sin(angle),
        y: position.y, z: position.z - dx * Math.sin(angle) + dz * Math.cos(angle) }, camera);
      return Math.abs(point.x - x) <= width * 0.44 && Math.abs(point.y - y) <= height * 0.43;
    }));
    let lo = 0, hi = 8;
    for (let step = 0; step < 20; step++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid; else hi = mid;
    }
    return { position, rotation: { x: 0, y: angle, z: 0 }, scale: lo };
  };
  const grid = (entries: DemoCard[], bottom: number, top: number) => {
    if (!entries.length) return;
    let best: CardPose[] = [], bestSize = -1;
    for (let columns = 1; columns <= entries.length; columns++) {
      const rows = Math.ceil(entries.length / columns);
      const candidates = entries.map((card, index) => {
        const row = Math.floor(index / columns), count = Math.min(columns, entries.length - row * columns);
        const x = (left + right) / 2 + (index % columns - (count - 1) / 2) * (right - left) / columns;
        const y = top - (row + 0.5) * (top - bottom) / rows;
        return fit(card, x, y, (right - left) / columns, (top - bottom) / rows);
      });
      const size = Math.min(...candidates.map(pose => pose.scale!));
      if (size > bestSize) { bestSize = size; best = candidates; }
    }
    entries.forEach((card, index) => poses.set(card.instanceId, { ...best[index]!, scale: bestSize }));
  };
  if (!refs?.size) return poses;
  const resting = createVisualCardPoseResolver(cards, camera);
  for (const seat of ["player", "opponent"] as const) {
    const seated = publicTable.filter(card => (card.placementSeat ?? card.seat) === seat);
    if (!seated.some(card => refs.has(card.instanceId))) continue;
    const own = tableOrder(seated, resting, camera);
    const targets = own.filter(card => refs.has(card.instanceId));
    const context = own.filter(card => !refs.has(card.instanceId));
    const bottom = seat === "player" ? -0.5 : divider + 0.06;
    const top = seat === "player" ? divider - 0.06 : 0.76;
    const shelf = context.length ? (top - bottom) * 0.22 : 0;
    // Context stays along this owner's outside edge; targets get most of the field.
    if (seat === "player") {
      grid(context, bottom, bottom + shelf);
      grid(targets, bottom + shelf, top);
    } else {
      grid(targets, bottom, top - shelf);
      grid(context, top - shelf, top);
    }
  }
  return poses;
}
