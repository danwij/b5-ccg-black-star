import type { CardPlacementPreview } from "@b5/rules-api";
import type { DemoCard, DemoState } from "./demo-state";
import { CARD_WIDTH, CARD_HEIGHT, CARD_THICKNESS, layoutPose, tableDivider, type CameraFrame, type CardPose } from "./poses";
import { ATTACHMENT_STEP_X, ATTACHMENT_STEP_Z, cardFootprints } from "./card-footprints";

/** Shared table space halfway between the two seats, independent of the camera. */
export function conflictRowCenter() {
  return tableDivider().position;
}

export function placementPose(state: DemoState, source: DemoCard, target: CardPlacementPreview["targets"][number], camera: CameraFrame): CardPose {
  return visualCardPose({ ...state, cards: state.cards.map(card => card.instanceId === source.instanceId ? {
    ...source, zone: "table", attachedTo: target.kind === "card" ? target.id : undefined,
    placementArea: target.kind === "area" ? target.id : undefined, placementSeat: target.seat,
  } : card) }, source.instanceId, camera);
}

/** Area drops use a whole field band; the final landing pose remains unchanged. */
export function placementTargetGeometry(state: DemoState, source: DemoCard, target: CardPlacementPreview["targets"][number], camera: CameraFrame) {
  const pose = target.kind === "card" ? visualCardPose(state, target.id, camera) : placementPose(state, source, target, camera);
  if (target.kind === "card") return {pose, width: CARD_WIDTH * 1.2, height: CARD_HEIGHT * 1.15};
  // Leave the deck/discard column clear on the supporting row. Other rows may
  // use the agenda side too. Both seats mirror the same local field bounds.
  const left = CARD_WIDTH * (target.id === "support" ? -2.55 : -3.85), right = CARD_WIDTH * 4.4;
  const sign = (target.seat ?? source.seat) === "opponent" ? -1 : 1;
  return {pose: {...pose, position: {...pose.position, x: sign * (left + right) / 2}},
    width: right - left, height: CARD_HEIGHT * 1.15};
}

/** Placement and committed poses share geometry, so the highlighted area is the landing point. */
export function visualCardPose(state: DemoState, id: string, camera: CameraFrame): CardPose {
  const pose = unrotatedCardPose(state, id, camera);
  const card = state.cards.find(entry => entry.instanceId === id)!;
  return card.rotated ? {...pose, rotation:{...pose.rotation,y:pose.rotation.y+Math.PI/2}} : pose;
}

function unrotatedCardPose(state:DemoState,id:string,camera:CameraFrame):CardPose {
  const card = state.cards.find(entry => entry.instanceId === id)!;
  if (card.zone === "table" && card.attachedTo) {
    const host = state.cards.find(entry => entry.instanceId === card.attachedTo && entry.zone === "table");
    if (host) {
      const pose = visualCardPose(state, host.instanceId, camera);
      const attachments = state.cards.filter(entry => entry.attachedTo === host.instanceId && entry.zone === "table");
      const index = Math.max(0, attachments.findIndex(entry => entry.instanceId === id));
      const x=ATTACHMENT_STEP_X*(index+1),z=ATTACHMENT_STEP_Z*(index+1),angle=pose.rotation.y;
      return { ...pose, position: { x: pose.position.x+x*Math.cos(angle)+z*Math.sin(angle), y: pose.position.y-(CARD_THICKNESS+0.02)*(index+1), z: pose.position.z-x*Math.sin(angle)+z*Math.cos(angle) } };
    }
  }
  const footprints = cardFootprints(state.cards);
  const raised = (pose: CardPose): CardPose => ({...pose, position: {...pose.position,
    y: pose.position.y + (footprints.get(card.instanceId)?.layers ?? 0) * (CARD_THICKNESS + 0.02)}});
  if (card.zone === "table" && card.placementArea === "event")
    return raised({ position: { x: 2, y: CARD_THICKNESS, z: 0 }, rotation: { x: 0, y: 0, z: 0 } });
  if (card.zone === "table" && card.placementArea === "conflict") {
    const row = state.cards.filter(entry => entry.zone === "table" && entry.placementArea === "conflict")
      .sort((left, right) => left.name.localeCompare(right.name) || left.instanceId.localeCompare(right.instanceId));
    const index = Math.max(0, row.findIndex(entry => entry.instanceId === id));
    const span = 1.35;
    const origin = -((row.length - 1) * span) / 2;
    const center = conflictRowCenter();
    return raised({ position: { x: center.x + origin + index * span, y: CARD_THICKNESS, z: center.z }, rotation: { x: 0, y: 0, z: 0 } });
  }
  const seat = card.placementSeat ?? card.seat;
  const tableCards = state.cards.filter(entry => entry.zone === "table" && entry.placementArea !== "conflict" && (entry.placementSeat ?? entry.seat) === seat && !entry.attachedTo)
    .map(entry => ({ ...entry, footprint: footprints.get(entry.instanceId) }));
  return raised(layoutPose({ zone: card.zone, order: card.order,
    handCount: state.cards.filter(entry => entry.seat === card.seat && entry.zone === "hand").length,
    deckCount: state.cards.filter(entry => entry.seat === card.seat && entry.zone === "deck").length,
    discardCount: state.cards.filter(entry => entry.seat === card.seat && entry.zone === "discard").length,
    seat, instanceId: card.instanceId, tableCards, camera }));
}
