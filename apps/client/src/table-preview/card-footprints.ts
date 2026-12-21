import type { DemoCard } from "./demo-state";
import { CARD_WIDTH, CARD_HEIGHT } from "./poses";

export const ATTACHMENT_STEP_X = 0.12; // a strip wide enough to pick out and click, no wider: a long stack takes its host row's room
export const ATTACHMENT_STEP_Z = 0.09;
export interface CardFootprint { left: number; right: number; layers: number }

/** Bounds in the seat's local X axis, including nested and rotated attachments. */
export function cardFootprints(cards: readonly DemoCard[]): Map<string, CardFootprint> {
  const children = new Map<string, DemoCard[]>();
  for (const card of cards) if (card.zone === "table" && card.attachedTo) {
    const list = children.get(card.attachedTo) ?? [];
    list.push(card); children.set(card.attachedTo, list);
  }
  const result = new Map<string, CardFootprint>();
  for (const root of cards) {
    if (root.zone !== "table" || root.attachedTo) continue;
    let min = Infinity, max = -Infinity, layers = 0;
    const visited = new Set<string>();
    const visit = (card: DemoCard, x: number, angle: number, layer: number): void => {
      if (visited.has(card.instanceId)) return;
      visited.add(card.instanceId);
      layers = Math.max(layers, layer);
      const half = (CARD_WIDTH * Math.abs(Math.cos(angle)) + CARD_HEIGHT * Math.abs(Math.sin(angle))) / 2;
      min = Math.min(min, x - half); max = Math.max(max, x + half);
      for (const [index, child] of (children.get(card.instanceId) ?? []).entries()) {
        const offset = (index + 1) * (ATTACHMENT_STEP_X * Math.cos(angle) + ATTACHMENT_STEP_Z * Math.sin(angle));
        visit(child, x + offset, angle + (child.rotated ? Math.PI / 2 : 0), layer + index + 1);
      }
    };
    visit(root, 0, root.rotated ? Math.PI / 2 : 0, 0);
    result.set(root.instanceId, { left: -min, right: max, layers });
  }
  return result;
}
