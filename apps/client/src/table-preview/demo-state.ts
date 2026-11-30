/**
 * Demo card zones for the visual table. Commands commit immediately; motion is visual only.
 * Reset and snap cancel that motion without rolling the zone change back.
 */

import { nextCameraPreset, type CameraPreset, type MotionKind } from "./poses";
import type { CardPlacementPreview } from "@b5/rules-api";

export const HAND_CAP = 10;
export const TABLE_CAP = 12;
export const INITIAL_TABLE_COUNT = 3;
export const INITIAL_HAND_COUNT = 5;

export type DemoZone = "deck" | "hand" | "table" | "discard";

export interface DemoFace {
  id: string;
  name: string;
  primaryType?: string;
  ambassador?: boolean;
}

export type DemoSeat = "player" | "opponent";

export interface DemoCard {
  /** Number of cards represented by a stack mesh, including zero for an empty slot. */
  pileCount?: number;
  rotated?: boolean;
  attachedTo?: string;
  placementArea?: string;
  placementSeat?: DemoSeat;
  instanceId: string;
  definitionId: string;
  name: string;
  zone: DemoZone;
  order: number;
  seat: DemoSeat;
  primaryType: string;
  ambassador: boolean;
}

export interface DemoMotion {
  kind: MotionKind;
  cardId: string;
}

export interface DemoState {
  placement?: { sourceId: string; preview: CardPlacementPreview };
  /** Shared external influence values for the isolated preview, separate from either seat. */
  babylon5Influence: number;
  vorlonInfluence: number;
  shadowInfluence: number;
  faces: DemoFace[];
  opponentFaces: DemoFace[];
  cards: DemoCard[];
  presentField: boolean;
  selectedId: string | null;
  inspectingId: string | null;
  camera: CameraPreset;
  reducedMotion: boolean;
  motion: DemoMotion | null;
  reason: string;
}

export interface CommandResult {
  state: DemoState;
  ok: boolean;
}

export interface DemoOptions {
  reducedMotion?: boolean;
  camera?: CameraPreset;
  opponentFaces?: readonly DemoFace[];
  /** Lay each seat out as a playing field instead of the first three cards only. */
  presentField?: boolean;
}

const WAIT = "Wait for the current motion.";
const CLOSE_FIRST = "Close inspection first.";

export function createDemoState(faces: readonly DemoFace[], options?: DemoOptions): DemoState {
  const list = faces.map(rememberFace);
  const opponentList = (options?.opponentFaces ?? []).map(rememberFace);
  const cards = options?.presentField
    ? [...presentSeat(list, "player", "demo"), ...presentSeat(opponentList, "opponent", "opp")]
    : [...dealSeat(list, "player", "demo"), ...dealSeat(opponentList, "opponent", "opp")];
  return {
    // R1 v1.3b, p. 8, Set Influence Tokens: all three non-player forces start at four.
    babylon5Influence: 4,
    vorlonInfluence: 4,
    shadowInfluence: 4,
    faces: list,
    opponentFaces: opponentList,
    cards,
    presentField: options?.presentField ?? false,
    selectedId: null,
    inspectingId: null,
    camera: options?.camera ?? "medium",
    reducedMotion: options?.reducedMotion ?? false,
    motion: null,
    reason: "",
  };
}

export function zoneCounts(state: DemoState, seat: DemoSeat = "player"): { deck: number; hand: number; table: number } {
  let deck = 0;
  let hand = 0;
  let table = 0;
  for (const card of state.cards) {
    if (card.seat !== seat) continue;
    if (card.zone === "deck") deck += card.pileCount ?? 1;
    else if (card.zone === "hand") hand += 1;
    else if (card.zone !== "discard") table += 1;
  }
  return { deck, hand, table };
}

export function selectableCards(state: DemoState): DemoCard[] {
  const owned = state.cards.filter((card) => card.seat === "player");
  const hand = owned.filter((card) => card.zone === "hand").sort((a, b) => a.order - b.order);
  const table = owned.filter((card) => card.zone === "table").sort((a, b) => a.order - b.order);
  return [...hand, ...table];
}

export interface ActionAvailability {
  draw: boolean;
  play: boolean;
  inspect: boolean;
  camera: boolean;
}

export function actionAvailability(state: DemoState): ActionAvailability {
  const locked = Boolean(state.motion || state.inspectingId);
  const counts = zoneCounts(state);
  const selected = state.cards.find((card) => card.instanceId === state.selectedId);
  return {
    draw: !locked && counts.hand < HAND_CAP && counts.deck > 0,
    play: !locked && selected?.zone === "hand" && counts.table < TABLE_CAP &&
      (!state.placement || (state.placement.sourceId === selected.instanceId && state.placement.preview.targets.length > 0)),
    inspect: !locked && (selected?.zone === "hand" || selected?.zone === "table"),
    camera: !locked,
  };
}

export function standingReason(state: DemoState): string {
  if (state.reason) return state.reason;
  if (state.motion) return WAIT;
  if (state.inspectingId) return "";
  const counts = zoneCounts(state);
  if (counts.hand >= HAND_CAP) return "Hand is full (10).";
  if (counts.deck === 0) return "Deck is empty.";
  const selected = state.cards.find((card) => card.instanceId === state.selectedId);
  if (selected?.zone === "hand" && counts.table >= TABLE_CAP) return "Table is full (12).";
  if (selected?.zone === "hand" && state.placement?.sourceId === selected.instanceId) return state.placement.preview.reason;
  return "";
}

export function draw(state: DemoState): CommandResult {
  const block = movementBlock(state);
  if (block) return refuse(state, block);
  const counts = zoneCounts(state);
  if (counts.hand >= HAND_CAP) return refuse(state, "Hand is full (10).");
  const top = state.cards
    .filter((card) => card.seat === "player" && card.zone === "deck")
    .sort((a, b) => a.order - b.order)[0];
  if (!top) return refuse(state, "Deck is empty.");
  const cards = state.cards.map((card) => {
    if (card.instanceId === top.instanceId) return { ...card, zone: "hand" as const, order: counts.hand };
    if (card.seat === "player" && card.zone === "deck" && card.order > top.order) return { ...card, order: card.order - 1 };
    return card;
  });
  return accept(state, cards, motionPatch(state, "draw", top.instanceId));
}

export function playSelected(state: DemoState, targetId?: string): CommandResult {
  const block = movementBlock(state);
  if (block) return refuse(state, block);
  const selected = state.cards.find((card) => card.instanceId === state.selectedId);
  if (!selected || selected.seat !== "player" || selected.zone !== "hand") return refuse(state, "Select a card in hand.");
  const placement = state.placement;
  const target = placement?.sourceId === selected.instanceId ? placement.preview.targets.find(entry => entry.id === targetId) : undefined;
  if (placement && !target) return refuse(state, placement.preview.targets.length ? "Choose a highlighted destination." : placement.preview.reason);
  const slot = nextTableSlot(state.cards);
  if (slot === null) return refuse(state, "Table is full (12).");
  const cards = compactHand(state.cards.map((card) => {
    if (card.instanceId !== selected.instanceId) return card;
    return { ...card, zone: "table" as const, order: slot,
      attachedTo: target?.kind === "card" ? target.id : undefined,
      placementArea: target?.kind === "area" ? target.id : undefined,
      placementSeat: target?.seat };
  }));
  return accept(state, cards, { ...motionPatch(state, "play", selected.instanceId), placement: undefined });
}

export function inspectSelected(state: DemoState): CommandResult {
  if (!state.selectedId) return refuse(state, "Select a hand or table card.");
  return inspectCard(state, state.selectedId);
}

export function inspectCard(state: DemoState, instanceId: string): CommandResult {
  const block = movementBlock(state);
  if (block) return refuse(state, block);
  const card = state.cards.find((entry) => entry.instanceId === instanceId);
  if (!card) return refuse(state, "Select a hand or table card.");
  if (card.zone === "deck") return refuse(state, "Deck cards stay face down.");
  return accept(state, state.cards, {
    selectedId: card.instanceId,
    inspectingId: card.instanceId,
    ...motionPatch(state, "inspect-open", card.instanceId),
  });
}

export function closeInspect(state: DemoState): CommandResult {
  const opening = state.motion?.kind === "inspect-open";
  if (!state.inspectingId && !opening) return { state, ok: true };
  if (state.motion?.kind === "inspect-close") return { state, ok: true };
  const cardId = state.inspectingId ?? state.motion?.cardId;
  if (!cardId) return { state: { ...state, inspectingId: null, motion: null, reason: "" }, ok: true };
  return accept(state, state.cards, {
    inspectingId: null,
    ...motionPatch(state, "inspect-close", cardId),
  });
}

export function resetDemo(state: DemoState): CommandResult {
  return {
    state: createDemoState(state.faces, {
      reducedMotion: state.reducedMotion,
      camera: state.camera,
      opponentFaces: state.opponentFaces,
      presentField: state.presentField,
    }),
    ok: true,
  };
}

export function cycleCamera(state: DemoState): CommandResult {
  const block = movementBlock(state);
  if (block) return refuse(state, block);
  return accept(state, state.cards, { camera: nextCameraPreset(state.camera) });
}

export function toggleReducedMotion(state: DemoState): CommandResult {
  const reducedMotion = !state.reducedMotion;
  return accept(state, state.cards, {
    reducedMotion,
    motion: reducedMotion ? null : state.motion,
  });
}

export function selectCard(state: DemoState, instanceId: string): CommandResult {
  const block = movementBlock(state);
  if (block) return refuse(state, block);
  const card = state.cards.find((entry) => entry.instanceId === instanceId);
  if (!card || card.zone === "deck") return { state, ok: false };
  return accept(state, state.cards, { selectedId: card.instanceId });
}

export function selectStep(state: DemoState, direction: 1 | -1): CommandResult {
  const block = movementBlock(state);
  if (block) return refuse(state, block);
  const list = selectableCards(state);
  if (list.length === 0) return refuse(state, "Select a hand or table card.");
  const index = list.findIndex((card) => card.instanceId === state.selectedId);
  const next = index < 0
    ? (direction === 1 ? 0 : list.length - 1)
    : (index + direction + list.length) % list.length;
  return accept(state, state.cards, { selectedId: list[next]?.instanceId ?? null });
}

/** Drop in-flight motion. Zones stay at the committed destination. */
export function snapMotion(state: DemoState): DemoState {
  if (!state.motion) return state;
  return { ...state, motion: null };
}

function movementBlock(state: DemoState): string | null {
  if (state.motion) return WAIT;
  if (state.inspectingId) return CLOSE_FIRST;
  return null;
}

function nextTableSlot(cards: readonly DemoCard[]): number | null {
  const used = new Set(cards.filter((card) => card.seat === "player" && card.zone === "table").map((card) => card.order));
  for (let slot = 0; slot < TABLE_CAP; slot += 1) {
    if (!used.has(slot)) return slot;
  }
  return null;
}

function dealSeat(faces: readonly DemoFace[], seat: DemoSeat, idPrefix: string): DemoCard[] {
  const tableCount = Math.min(INITIAL_TABLE_COUNT, faces.length);
  const handCount = Math.min(INITIAL_HAND_COUNT, Math.max(0, faces.length - tableCount));
  return faces.map((face, index) => {
    const instanceId = `${idPrefix}-${index}`;
    const typed = { primaryType: face.primaryType ?? "Event", ambassador: face.ambassador ?? false };
    if (index < tableCount) return { instanceId, definitionId: face.id, name: face.name, zone: "table" as const, order: index, seat, ...typed };
    if (index < tableCount + handCount) {
      return { instanceId, definitionId: face.id, name: face.name, zone: "hand" as const, order: index - tableCount, seat, ...typed };
    }
    return {
      instanceId,
      definitionId: face.id,
      name: face.name,
      zone: "deck" as const,
      order: index - tableCount - handCount,
      seat,
      ...typed,
    };
  });
}

function rememberFace(face: DemoFace): DemoFace {
  return { id: face.id, name: face.name, primaryType: face.primaryType, ambassador: face.ambassador };
}

/** Keep five cards in hand and lay a playing field from the rest. */
function presentSeat(faces: readonly DemoFace[], seat: DemoSeat, idPrefix: string): DemoCard[] {
  if (faces.length < 8) return dealSeat(faces, seat, idPrefix);
  const pool = faces.map((face, index) => cardFromFace(face, `${idPrefix}-${index}`, seat, "deck", index));
  const chosen = new Set<string>();
  const characters = new Set<string>();
  const take = (match: (card: DemoCard) => boolean, limit: number) => {
    const found = pool.filter((card) => !chosen.has(card.instanceId) && match(card)).sort(byCardName);
    let count = 0;
    for (const card of found) {
      if (count >= limit) break;
      if (card.primaryType === "Character" && characters.has(card.definitionId)) continue;
      chosen.add(card.instanceId);
      if (card.primaryType === "Character") characters.add(card.definitionId);
      count++;
    }
  };
  take((card) => card.primaryType === "Agenda", 1);
  take((card) => card.ambassador, 1);
  take((card) => card.primaryType === "Aftermath", 2);
  take((card) => card.primaryType === "Character" && !card.ambassador, 3);
  const supportingTypes = [...new Set(pool.filter((card) => isSupporting(card) && !chosen.has(card.instanceId)).map((card) => card.primaryType))].sort();
  for (const type of supportingTypes) {
    if (chosen.size >= 11) break;
    take((card) => card.primaryType === type, Math.min(2, 11 - chosen.size));
  }
  let tableOrder = 0;
  let deckOrder = 0;
  let handOrder = 0;
  const rest = pool.filter((card) => !chosen.has(card.instanceId));
  return pool.map((card) => {
    if (chosen.has(card.instanceId)) return { ...card, zone: "table", order: tableOrder++ };
    const restIndex = rest.findIndex((entry) => entry.instanceId === card.instanceId);
    if (restIndex >= 0 && restIndex < INITIAL_HAND_COUNT) return { ...card, zone: "hand", order: handOrder++ };
    return { ...card, zone: "deck", order: deckOrder++ };
  });
}

function cardFromFace(face: DemoFace, instanceId: string, seat: DemoSeat, zone: DemoZone, order: number): DemoCard {
  return {
    instanceId,
    definitionId: face.id,
    name: face.name,
    zone,
    order,
    seat,
    primaryType: face.primaryType ?? "Event",
    ambassador: face.ambassador ?? false,
  };
}

function isSupporting(card: DemoCard): boolean {
  return card.primaryType !== "Agenda" && card.primaryType !== "Aftermath" && card.primaryType !== "Character" && !card.ambassador;
}

function byCardName(a: DemoCard, b: DemoCard): number {
  const name = a.name.localeCompare(b.name);
  if (name !== 0) return name;
  return a.instanceId.localeCompare(b.instanceId);
}

function compactHand(cards: readonly DemoCard[]): DemoCard[] {
  const hand = cards.filter((card) => card.seat === "player" && card.zone === "hand").sort((a, b) => a.order - b.order);
  const orderOf = new Map(hand.map((card, index) => [card.instanceId, index]));
  return cards.map((card) => {
    const order = orderOf.get(card.instanceId);
    if (order === undefined) return card;
    return order === card.order ? card : { ...card, order };
  });
}

function motionPatch(state: DemoState, kind: MotionKind, cardId: string): Pick<DemoState, "motion"> {
  if (state.reducedMotion) return { motion: null };
  return { motion: { kind, cardId } };
}

function accept(state: DemoState, cards: DemoCard[], patch: Partial<DemoState>): CommandResult {
  return {
    state: { ...state, ...patch, cards, reason: patch.reason ?? "" },
    ok: true,
  };
}

function refuse(state: DemoState, reason: string): CommandResult {
  return { state: { ...state, reason }, ok: false };
}
