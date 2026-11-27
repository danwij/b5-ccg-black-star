import type { SeatObservation } from "@b5/rules-api";
import { orderedHand } from "./hand-order";

export interface HitBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  kind: "action" | "card" | "menu";
}

export function hitTest(boxes: readonly HitBox[], x: number, y: number): HitBox | null {
  for (let index = boxes.length - 1; index >= 0; index -= 1) {
    const box = boxes[index];
    if (x >= box.x && y >= box.y && x <= box.x + box.w && y <= box.y + box.h) return box;
  }
  return null;
}

export function layoutScreen(width: number, height: number, observation: SeatObservation | null, mode: "lobby" | "table" | "decks"): HitBox[] {
  const phone = width < 800;
  const boxes: HitBox[] = [];
  if (mode === "lobby" || !observation || observation.status === "setup") {
    boxes.push({ id: "menu:practice", x: 24, y: 24, w: phone ? width - 48 : 280, h: 48, label: "Practice versus scripted seat", kind: "menu" });
    boxes.push({ id: "menu:decks", x: 24, y: 84, w: phone ? width - 48 : 280, h: 48, label: "Deck builder", kind: "menu" });
    if (observation?.status === "setup") {
      boxes.push({ id: "menu:ready", x: 24, y: 156, w: phone ? width - 48 : 280, h: 44, label: "Acknowledge and submit starter deck", kind: "menu" });
      boxes.push({ id: "menu:opening", x: 24, y: 208, w: phone ? width - 48 : 280, h: 44, label: "Select opening cards", kind: "menu" });
    }
    return boxes;
  }
  if (mode === "decks") {
    boxes.push({ id: "menu:back", x: 24, y: 24, w: 160, h: 40, label: "Back to table", kind: "menu" });
    return boxes;
  }
  const hand = orderedHand(observation.hand);
  const handY = height - (phone ? 120 : 150);
  hand.forEach((card, index) => {
    const cardW = phone ? 96 : 120;
    boxes.push({
      id: `card:${card.viewRef}`,
      x: 16 + index * (cardW + 8),
      y: handY,
      w: cardW,
      h: phone ? 88 : 110,
      label: card.name ?? "Card",
      kind: "card",
    });
  });
  const actions = observation.legalActions.slice(0, phone ? 4 : 8);
  actions.forEach((action, index) => {
    boxes.push({
      id: `action:${action.id}`,
      x: phone ? 16 : width - 340,
      y: 80 + index * 48,
      w: phone ? width - 32 : 310,
      h: 40,
      label: action.label,
      kind: "action",
    });
  });
  boxes.push({ id: "menu:export", x: width - 180, y: 16, w: 160, h: 36, label: "Export public log", kind: "menu" });
  return boxes;
}
