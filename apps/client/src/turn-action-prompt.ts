import type { SeatObservation } from "@b5/rules-api";

export interface TurnActionPrompt {
  key: string;
  actions: Array<{ id: string; label: string }>;
}

/** Only offer actions already authorized by the current recipient's projection. */
export function turnActionPrompt(observation: SeatObservation): TurnActionPrompt | null {
  const actions = observation.legalActions.filter(action => /^(continue|pass)\b/i.test(action.label))
    .map(({ id, label }) => ({ id, label }));
  if (!actions.length) return null;
  return { key: JSON.stringify([observation.recipient, observation.version, actions]), actions };
}

export interface PromptRect { x: number; y: number; w: number; h: number }

/** Prefer open board space. The prompt has no full-screen input shield. */
export function layoutTurnActionPrompt(board: PromptRect, count: number, obstacles: readonly PromptRect[] = []): PromptRect {
  const w = Math.min(360, Math.max(1, board.w - 24));
  const h = 100 + Math.ceil(count / 2) * 52;
  const left = board.x + 12, right = board.x + board.w - w - 12;
  const top = board.y + 12, bottom = Math.max(top, board.y + board.h - h - 12);
  const candidates = [
    { x: right, y: top, w, h }, { x: left, y: top, w, h },
    { x: right, y: bottom, w, h }, { x: left, y: bottom, w, h },
  ];
  const overlap = (rect: PromptRect) => obstacles.reduce((sum, other) => sum
    + Math.max(0, Math.min(rect.x + rect.w, other.x + other.w) - Math.max(rect.x, other.x))
    * Math.max(0, Math.min(rect.y + rect.h, other.y + other.h) - Math.max(rect.y, other.y)), 0);
  return candidates.reduce((best, rect) => overlap(rect) < overlap(best) ? rect : best);
}
