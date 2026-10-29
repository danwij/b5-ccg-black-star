import type { CardPlacementPreview } from "@b5/rules-api";
import type { DemoCard, DemoState } from "./demo-state";
import { CARD_THICKNESS, layoutPose, type CameraFrame, type CardPose } from "./poses";

export function placementPose(state: DemoState, source: DemoCard, target: CardPlacementPreview["targets"][number], camera: CameraFrame): CardPose {
  return visualCardPose({ ...state, cards: state.cards.map(card => card.instanceId === source.instanceId ? {
    ...source, zone: "table", attachedTo: target.kind === "card" ? target.id : undefined,
    placementArea: target.kind === "area" ? target.id : undefined, placementSeat: target.seat,
  } : card) }, source.instanceId, camera);
}

/** Placement and committed poses share geometry, so the highlighted area is the landing point. */
export function visualCardPose(state: DemoState, id: string, camera: CameraFrame): CardPose {
  const card = state.cards.find(entry => entry.instanceId === id)!;
  if (card.zone === "table" && card.attachedTo) {
    const host = state.cards.find(entry => entry.instanceId === card.attachedTo && entry.zone === "table");
    if (host) {
      const pose = visualCardPose(state, host.instanceId, camera);
      const attachments = state.cards.filter(entry => entry.attachedTo === host.instanceId && entry.zone === "table");
      const index = Math.max(0, attachments.findIndex(entry => entry.instanceId === id));
      return { ...pose, position: { x: pose.position.x + 0.3 * (index + 1), y: pose.position.y + (CARD_THICKNESS + 0.02) * (index + 1), z: pose.position.z + 0.14 * (index + 1) } };
    }
  }
  if (card.zone === "table" && ["event", "conflict"].includes(card.placementArea ?? ""))
    return { position: { x: card.placementArea === "event" ? 2 : -2, y: CARD_THICKNESS, z: 0 }, rotation: { x: 0, y: 0, z: 0 } };
  const seat = card.placementSeat ?? card.seat;
  const tableCards = state.cards.filter(entry => entry.zone === "table" && (entry.placementSeat ?? entry.seat) === seat && !entry.attachedTo);
  return layoutPose({ zone: card.zone, order: card.order,
    handCount: state.cards.filter(entry => entry.seat === card.seat && entry.zone === "hand").length,
    deckCount: state.cards.filter(entry => entry.seat === card.seat && entry.zone === "deck").length,
    seat, instanceId: card.instanceId, tableCards, camera });
}
