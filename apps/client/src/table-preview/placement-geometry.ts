import type { CardPlacementPreview } from "@b5/rules-api";
import type { DemoCard, DemoState } from "./demo-state";
import { CARD_WIDTH, CARD_HEIGHT, CARD_THICKNESS, rowRight, layoutPose, pileExtraHeight, tableDivider, type CameraFrame, type CardPose } from "./poses";
import { cardSizeFactor } from "../card-size";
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
  const left = CARD_WIDTH * (target.id === "support" ? -2.55 : -3.85), right = rowRight();
  const sign = (target.seat ?? source.seat) === "opponent" ? -1 : 1;
  return {pose: {...pose, position: {...pose.position, x: sign * (left + right) / 2}},
    width: right - left, height: CARD_HEIGHT * 1.15};
}

/** Placement and committed poses share geometry, so the highlighted area is the landing point. */
export function visualCardPose(state: DemoState, id: string, camera: CameraFrame): CardPose {
  return createVisualCardPoseResolver(state.cards, camera)(id);
}

/** One board generation shares footprints, seat lists and resolved host poses. */
export function createVisualCardPoseResolver(cards: readonly DemoCard[], camera: CameraFrame): (id: string) => CardPose {
  const byId = new Map(cards.map(card => [card.instanceId, card]));
  const footprints = cardFootprints(cards);
  const attachments = new Map<string, DemoCard[]>();
  const counts = new Map<string, number>();
  const discardBaseHeight = new Map<DemoCard["seat"], number>();
  for (const card of cards) {
    const key = `${card.seat}:${card.zone}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (card.zone === "discard" && card.pileCount !== undefined) {
      discardBaseHeight.set(card.seat, pileExtraHeight(card));
    }
    if (card.zone === "table" && card.attachedTo) {
      const list = attachments.get(card.attachedTo) ?? [];
      list.push(card); attachments.set(card.attachedTo, list);
    }
  }
  const tableBySeat = new Map(["player", "opponent"].map(seat => [seat, cards
    .filter(entry => entry.zone === "table" && entry.placementArea !== "conflict" && (entry.placementSeat ?? entry.seat) === seat && !entry.attachedTo)
    .map(entry => ({ ...entry, footprint: footprints.get(entry.instanceId) }))]));
  const conflicts = cards.filter(entry => entry.zone === "table" && entry.placementArea === "conflict")
    .sort((left, right) => left.name.localeCompare(right.name) || left.instanceId.localeCompare(right.instanceId));
  const poses = new Map<string, CardPose>();
  const resolve = (id: string): CardPose => {
    const cached = poses.get(id);
    if (cached) return cached;
    const card = byId.get(id)!;
    const pose = unrotated(card);
    const result = card.rotated ? {...pose, rotation:{...pose.rotation,y:pose.rotation.y+Math.PI/2}} : pose;
    poses.set(id, result);
    return result;
  };
  const unrotated = (card: DemoCard): CardPose => {
  if (card.zone === "table" && card.attachedTo) {
    const host = byId.get(card.attachedTo);
    if (host?.zone === "table") {
      const pose = resolve(host.instanceId);
      const index = Math.max(0, attachments.get(host.instanceId)!.findIndex(entry => entry.instanceId === card.instanceId));
      const x=ATTACHMENT_STEP_X*(index+1)*cardSizeFactor(),z=ATTACHMENT_STEP_Z*(index+1)*cardSizeFactor(),angle=pose.rotation.y;
      return { ...pose, position: { x: pose.position.x+x*Math.cos(angle)+z*Math.sin(angle), y: pose.position.y-(CARD_THICKNESS+0.02)*(index+1), z: pose.position.z-x*Math.sin(angle)+z*Math.cos(angle) } };
    }
  }
  const lift = card.zone === "discard" && card.pileCount === undefined ? discardBaseHeight.get(card.seat) ?? 0 : 0;
  // The player's card size changes how large a card is drawn where it lies; the places themselves stay.
  const size = cardSizeFactor();
  // Hands take their size from the screen and already follow it.
  const raised = (pose: CardPose): CardPose => ({...pose, ...(size === 1 || card.zone === "hand" ? {} : { scale: (pose.scale ?? 1) * size }), position: {...pose.position,
    y: pose.position.y + lift + (footprints.get(card.instanceId)?.layers ?? 0) * (CARD_THICKNESS + 0.02)}});
  if (card.zone === "table" && card.placementArea === "event")
    return raised({ position: { x: 2, y: CARD_THICKNESS, z: 0 }, rotation: { x: 0, y: 0, z: 0 } });
  if (card.zone === "table" && card.placementArea === "conflict") {
    const index = Math.max(0, conflicts.findIndex(entry => entry.instanceId === card.instanceId));
    const span = 1.35 * size;
    const origin = -((conflicts.length - 1) * span) / 2;
    const center = conflictRowCenter();
    return raised({ position: { x: center.x + origin + index * span, y: CARD_THICKNESS, z: center.z }, rotation: { x: 0, y: 0, z: 0 } });
  }
  const seat = card.placementSeat ?? card.seat;
  const tableCards = tableBySeat.get(seat)!;
  return raised(layoutPose({ zone: card.zone, order: card.order,
    handCount: counts.get(`${card.seat}:hand`) ?? 0,
    deckCount: counts.get(`${card.seat}:deck`) ?? 0,
    discardCount: counts.get(`${card.seat}:discard`) ?? 0,
    seat, instanceId: card.instanceId, tableCards, camera }));
  };
  return resolve;
}
