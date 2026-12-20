import type { CardPose } from "./poses";

/** An automatic switch of the opponent shown across the table, while following the acting player. */
export interface OpponentHandoff {
  /** 1 when the new opponent sits after the old one in seat order, -1 when before. */
  direction: 1 | -1;
  name: string;
  race: string | null;
}

export const HANDOFF_LEAVE_MS = 180;
export const HANDOFF_ARRIVE_MS = 270;
export const HANDOFF_BANNER_MS = 1400;
/** Far enough sideways that the cards clear the opponent's rows; positive x is the viewer's left. */
export const HANDOFF_SHIFT = 7;
const HANDOFF_SCALE = 0.85;

/** The shorter way round the table from one seat to another; ties go forward. */
export function handoffDirection(seats: readonly string[], from: string, to: string): 1 | -1 {
  const a = seats.indexOf(from), b = seats.indexOf(to), n = seats.length;
  if (a < 0 || b < 0) return 1;
  return ((b - a + n) % n) * 2 <= n ? 1 : -1;
}

/** Where a card stands off to one side of the table during the handoff. */
export function handoffAside(pose: CardPose, side: number): CardPose {
  return { ...pose, position: { ...pose.position, x: pose.position.x + side * HANDOFF_SHIFT }, scale: (pose.scale ?? 1) * HANDOFF_SCALE };
}
