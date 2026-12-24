/** Visual layout for the table preview. Pure math; no Babylon or Pixi types. */
import { pileDepth } from "../pile-depth";
import { cardSizeFactor as S } from "../card-size";

export type CameraPreset = "low" | "medium" | "high";

export type MotionKind = "draw" | "play" | "inspect-open" | "inspect-close";

export type DemoZone = "deck" | "hand" | "table" | "discard";

export type DemoSeat = "player" | "opponent";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface CardPose {
  position: Vec3;
  /** XYZ Euler radians. Flat face-up is zero. Face-down is a half-turn on X. */
  rotation: Vec3;
  /** Uniform size. Hands use this so the near fan is large and the far fan is small. */
  scale?: number;
}

export interface CameraFrame {
  alpha: number;
  beta: number;
  radius: number;
  target: Vec3;
  position: Vec3;
  elevationDeg: number;
  tanX: number;
  tanY: number;
}

/** Degrees above the table. ArcRotate beta is the angle from vertical. */
export const CAMERA_ELEVATION: Record<CameraPreset, number> = {
  low: 35,
  medium: 50,
  high: 65,
};

export const CAMERA_CYCLE: readonly CameraPreset[] = ["low", "medium", "high"];

/** Camera sits on +Z so the player's side is the near edge. */
export const CAMERA_ALPHA = Math.PI / 2;

export const DRAW_MS = 650;
export const PLAY_MS = 550;
export const INSPECT_MS = 250;

export const CARD_WIDTH = 1.15;
export const CARD_HEIGHT = CARD_WIDTH * (510 / 356);
export const CARD_THICKNESS = CARD_WIDTH * 0.02;

/** Equal height and depth keep external influence counters level at every camera angle. */
export const EXTERNAL_MARKER_ROW = { y: 0.98, z: 0.6 } as const;

const TABLE_COLS = 4;
const FOV_Y = 0.8;

/** One seat's area, matching the printed playing field. Each seat stays on its own half of the table. */
// The rows lie as far apart as the player's card size needs; the view then frames the deeper or shallower board.
const circleZ = () => CARD_HEIGHT * 1.45 * S();
const supportZ = () => circleZ() + CARD_HEIGHT * 1.05 * S();
/** Each seat's deck and discard pile lie along its own edge of the board, clear of the rows of cards and of the panel beside them. */
export const pileZ = () => supportZ() + CARD_HEIGHT * 1.15 * S();
const AGENDA_X = -CARD_WIDTH * 3.25;
/** The far-left corner of the other side's row: the first card that a list down the screen's left edge would reach. */
export const boardFarLeft = (): Vec3 => ({ x: CARD_WIDTH / 2 - AGENDA_X, y: 0, z: -circleZ() });
const AMBASSADOR_X = -CARD_WIDTH * 1.95;
const CIRCLE_X0 = -CARD_WIDTH * 0.2;
const CIRCLE_PITCH = CARD_WIDTH * 1.14;
const SUPPORT_X0 = CIRCLE_X0;
let sideColumnFree = true;
/** Far end of both rows of cards. The view already frames this much table on each side (see layoutCorners), so a crowded row spreads into it before any card covers another. A screen that stands its own readout in that column says so. */
export const rowRight = (): number => CARD_WIDTH * (sideColumnFree ? 5.6 : 4.3);
export function setSideColumnFree(free: boolean): void { sideColumnFree = free; }
const OVERLAP_X = CARD_WIDTH * 0.28;
const OVERLAP_Z = -CARD_HEIGHT * 0.05;
/** Outer edge of a seat's supporting row, toward that seat's hand. */
const boardEdgeZ = () => supportZ() + CARD_HEIGHT * 0.5 * S();
/** Screen band for the board. The near edge sits just above the player's hand. */
const BOARD_NEAR_Y = -0.52;
const BOARD_FAR_Y = 0.78;

export interface FieldCard {
  footprint?: { left: number; right: number; layers?: number };
  /** Exhausted: turned on its side. */
  rotated?: boolean;
  /** Stands for a whole pile of exhausted cards of one type; set by the layout only. */
  pile?: boolean;
  placementArea?: string;
  instanceId: string;
  name: string;
  primaryType: string;
  ambassador: boolean;
}

export function motionDuration(kind: MotionKind, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  if (kind === "draw") return DRAW_MS;
  if (kind === "play") return PLAY_MS;
  return INSPECT_MS;
}

export function cameraBeta(preset: CameraPreset): number {
  return Math.PI / 2 - (CAMERA_ELEVATION[preset] * Math.PI) / 180;
}

export function nextCameraPreset(preset: CameraPreset): CameraPreset {
  const index = CAMERA_CYCLE.indexOf(preset);
  return CAMERA_CYCLE[(index + 1) % CAMERA_CYCLE.length] ?? "medium";
}

export function tableSlotPosition(slot: number): Vec3 {
  const col = slot % TABLE_COLS;
  const row = Math.floor(slot / TABLE_COLS);
  const pitchX = CARD_WIDTH * 1.08;
  const pitchZ = CARD_HEIGHT * 1.06;
  return {
    x: (col - (TABLE_COLS - 1) / 2) * pitchX,
    y: CARD_THICKNESS / 2,
    // Row 0 is the row nearest the player, so the cards in play fill the foreground.
    z: CARD_HEIGHT * 0.2 - row * pitchZ,
  };
}

export function handPosition(index: number, count: number): Vec3 {
  return playerHandPose(index, count, frameCamera("medium", 16 / 9)).position;
}

/** Camera-facing fan anchored to the viewport, independent of table perspective. */
function playerHandPose(index: number, count: number, camera: CameraFrame): CardPose {
  const safeCount = Math.max(count, 1);
  const center = (safeCount - 1) / 2;
  const offset = index - center;
  const width = Math.min(0.22, 0.32 / (camera.tanX / camera.tanY)) * S(); // the fan's spacing follows from this width
  const sizeDepth = CARD_WIDTH / (width * camera.tanX);
  // Screen anchoring alone can put a hand below the table, especially at low
  // elevation. Keep it in the foreground and scale to preserve its screen size.
  const depth = Math.min(sizeDepth, camera.radius * 0.38);
  // A full hand stops short of your deck: it moves aside toward the free side first, and only then packs tighter.
  const deckEdge = projectNdc({ x: AGENDA_X + CARD_WIDTH / 2, y: 0, z: pileZ() + CARD_HEIGHT * S() / 2 }, camera).x;
  const most = deckEdge - 0.02 - width / 2, least = -1 + 0.02 + width / 2;
  const pitch = safeCount <= 1 ? 0 : Math.min(width * 0.62, 0.94 / (safeCount - 1), Math.max(0.02, most - least) / (safeCount - 1));
  const normalized = center > 0 ? offset / center : 0;
  const anchor = Math.max(least + center * pitch, Math.min(projectNdc({ x: 0, y: 0, z: 0 }, camera).x, most - center * pitch));
  const layerGap = (CARD_THICKNESS + 0.012) * depth / sizeDepth + 0.002;
  const cardDepth = depth - index * layerGap;
  // Compose pitch followed by a LOCAL Y turn: this fans the printed face in
  // its own plane. World Y yaw would tilt adjacent cards through each other.
  // Tilt the tops away from the center of the hand.
  const roll = normalized * 0.13;
  const beta = camera.beta;
  const rotation = {
    x: Math.asin(Math.sin(beta) * Math.cos(roll)),
    y: Math.atan2(Math.sin(roll), Math.cos(beta) * Math.cos(roll)),
    z: Math.atan2(Math.sin(beta) * Math.sin(roll), Math.cos(beta)),
  };
  return {
    position: viewPoint(camera, anchor + offset * pitch, -0.87 - normalized * normalized * 0.075, cardDepth),
    rotation,
    scale: cardDepth / sizeDepth,
  };
}

export function handFocusPose(base: CardPose, camera: CameraFrame): CardPose {
  return hoverPose(base, camera);
}

export function handDragPose(x: number, y: number, base: CardPose, camera: CameraFrame): CardPose {
  return { position: viewPoint(camera, x, y, projectNdc(base.position, camera).depth * 0.72), rotation: { x: camera.beta, y: 0, z: 0 }, scale: base.scale ?? 1 };
}

/** World z on the table that projects to a screen y. Larger z is closer to this seat. */
function zAtScreenY(camera: CameraFrame, ndcY: number): number {
  let lo = -2;
  let hi = 16;
  for (let step = 0; step < 18; step += 1) {
    const mid = (lo + hi) / 2;
    if (projectNdc({ x: 0, y: 0, z: mid }, camera).y > ndcY) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** In-plane fan, radians per step from the center. Both seats use the same angle. */
const HAND_FAN_ROLL = 0.035;

/**
 * The other seat's hand is a short row of backs along the top of the view.
 * Cards lie flat so the back faces this seat, the same way the reference board does.
 */
function opponentHandPose(index: number, count: number, camera: CameraFrame): CardPose {
  const safeCount = Math.max(count, 1);
  const center = (safeCount - 1) / 2;
  const offset = index - center;
  const ndcWidth = 0.105 * S();
  const elev = (camera.elevationDeg * Math.PI) / 180;
  const sizeDepth = CARD_WIDTH / (ndcWidth * camera.tanX);
  const depth = Math.min(sizeDepth, camera.radius * 0.38);
  const ndcHeight = (CARD_HEIGHT * Math.sin(elev)) / (sizeDepth * camera.tanY);
  const stride = safeCount <= 1 ? 0 : Math.min(ndcWidth * 0.7, 0.72 / (safeCount - 1));
  const anchor = projectNdc({ x: 0, y: 0, z: 0 }, camera).x;
  // Larger cards reach past the top of the view rather than down over the row of cards in play; the near edge looks taller in perspective.
  const nearHalf = ndcHeight / 2 / (1 - (CARD_HEIGHT / 2) * Math.cos(elev) / sizeDepth);
  const clearY = projectNdc({ x: 0, y: 0, z: -boardEdgeZ() }, camera).y + nearHalf;
  return {
    position: viewPoint(
      camera,
      anchor - offset * stride,
      Math.max(0.97 - ndcHeight / 2, clearY) + offset * offset * 0.008,
      depth - index * 0.08,
    ),
    rotation: { x: Math.PI, y: 0, z: offset * HAND_FAN_ROLL },
    scale: depth / sizeDepth,
  };
}

/** Extra height of a stack mesh above a single card, allowing for any separate faces above it. */
export function pileExtraHeight(card: { zone: DemoZone; order: number; pileCount?: number }): number {
  if (card.pileCount === undefined) return 0;
  if (card.pileCount === 0) return -CARD_THICKNESS * 0.9;
  const facesAbove = card.zone === "discard" ? card.order : 0;
  return CARD_WIDTH * (pileDepth(card.pileCount + facesAbove) - pileDepth(facesAbove + 1));
}

/** Face-up pile beside the draw deck. `order` 0 is the top card. */
export function discardPosition(order: number, shown: number): Vec3 {
  const deck = deckPosition(0, 1);
  const depth = Math.max(1, shown);
  const stacked = Math.max(depth - 1 - Math.max(0, order), 0);
  return {
    x: deck.x - CARD_WIDTH * 1.2 * S(),
    y: CARD_THICKNESS / 2 + CARD_WIDTH * pileDepth(stacked + 1),
    z: deck.z,
  };
}

/** `order` 0 is the top of the deck (next draw), so it sits highest. */
export function deckPosition(order: number, deckCount: number): Vec3 {
  const right = AGENDA_X; // the discard pile lies on its outer side; further out would run off a narrow screen
  const stacked = Math.max(deckCount - 1 - order, 0);
  return {
    x: right,
    y: CARD_THICKNESS / 2 + stacked * (CARD_THICKNESS + 0.004),
    z: pileZ(),
  };
}

export function layoutPose(input: {
  zone: DemoZone;
  order: number;
  handCount: number;
  deckCount: number;
  discardCount?: number;
  seat?: DemoSeat;
  instanceId?: string;
  tableCards?: readonly FieldCard[];
  camera?: CameraFrame;
}): CardPose {
  const camera = input.camera ?? frameCamera("medium", 16 / 9);
  if (input.zone === "hand" && input.seat === "opponent") return opponentHandPose(input.order, input.handCount, camera);
  const player = playerPose(input, camera);
  if (input.seat !== "opponent") return player;
  const position = {
    x: input.zone === "deck" || input.zone === "discard" ? player.position.x : -player.position.x,
    y: player.position.y,
    z: -player.position.z,
  };
  return { position, rotation: opponentRotation(input.zone) };
}

function playerPose(
  input: {
    zone: DemoZone;
    order: number;
    handCount: number;
    deckCount: number;
    discardCount?: number;
    instanceId?: string;
    tableCards?: readonly FieldCard[];
  },
  camera: CameraFrame,
): CardPose {
  if (input.zone === "deck") {
    return {
      position: deckPosition(input.order, input.deckCount),
      rotation: { x: Math.PI, y: 0, z: 0 },
    };
  }
  if (input.zone === "discard") {
    return {
      position: discardPosition(input.order, input.discardCount ?? 1),
      rotation: { x: 0, y: 0, z: 0 },
    };
  }
  if (input.zone === "hand") return playerHandPose(input.order, input.handCount, camera);
  const placed = input.tableCards?.find((card) => card.instanceId === input.instanceId);
  if (placed && input.tableCards) {
    return { position: fieldPosition(placed, input.tableCards), rotation: { x: 0, y: 0, z: 0 } };
  }
  return {
    position: tableSlotPosition(input.order),
    rotation: { x: 0, y: 0, z: 0 },
  };
}

export type FieldRegion = "agenda" | "ambassador" | "inner-circle" | "aftermath" | "supporting";

export function fieldRegion(card: FieldCard): FieldRegion {
  if (card.placementArea === "support") return "supporting";
  if (card.ambassador) return "ambassador";
  if (card.primaryType === "Agenda") return "agenda";
  if (card.primaryType === "Aftermath") return "aftermath";
  if (card.primaryType === "Character") return "inner-circle";
  return "supporting";
}

/** Playing-field position for one card already in play. Supporting cards share a column per type. */
export function fieldPosition(card: FieldCard, tableCards: readonly FieldCard[]): Vec3 {
  const { row, members } = withExhaustedPiles(tableCards);
  const member = members.get(card.instanceId);
  if (!member) return rowPosition(card, row);
  const base = rowPosition(member.pile, row);
  return { x: base.x + member.x, y: base.y + member.y, z: base.z + member.z };
}

/**
 * Exhausted cards of one type in a row gather into one pile at the end of that type, so they take one place between them.
 * Each steps past the one below by a strip plus that card's own attachments, which stay beside it and uncovered.
 */
function withExhaustedPiles(tableCards: readonly FieldCard[]) {
  const piles = new Map<string, FieldCard[]>();
  for (const card of tableCards) {
    const region = fieldRegion(card);
    if (!card.rotated || (region !== "inner-circle" && region !== "supporting")) continue;
    const key = `${region}:${card.primaryType}`;
    piles.set(key, [...(piles.get(key) ?? []), card]);
  }
  const members = new Map<string, { pile: FieldCard; x: number; y: number; z: number }>();
  const row = [...tableCards];
  for (const cards of piles.values()) {
    if (cards.length < 2) continue;
    cards.sort(byFieldName);
    let x = 0, y = 0, left = 0, right = 0;
    const offsets = cards.map((card, index) => {
      const offset = { x, y, z: index * OVERLAP_Z * S() };
      left = Math.max(left, leftExtent(card) - x); right = Math.max(right, x + rightExtent(card));
      x += OVERLAP_X * S() + Math.max(0, rightExtent(card) - leftExtent(card));
      y += ((card.footprint?.layers ?? 0) + 1) * (CARD_THICKNESS + 0.02);
      return offset;
    });
    // A footprint is in standard-size units.
    const pile: FieldCard = { ...cards[0]!, pile: true, footprint: { left: left / S(), right: right / S() } };
    cards.forEach((card, index) => members.set(card.instanceId, { pile, ...offsets[index]! }));
    row.splice(row.indexOf(cards[0]!), 1, pile);
  }
  return { row: row.filter(card => card.pile || !members.has(card.instanceId)), members };
}

function rowPosition(card: FieldCard, tableCards: readonly FieldCard[]): Vec3 {
  const region = fieldRegion(card);
  if (region === "agenda") return pilePosition(card, tableCards, region, AGENDA_X, circleZ());
  if (region === "ambassador") return pilePosition(card, tableCards, region, ambassadorX(), circleZ());
  if (region === "aftermath") return pilePosition(card, tableCards, region, ambassadorX(), supportZ());
  if (region === "inner-circle") {
    const row = sortedRegion(tableCards, "inner-circle");
    const index = Math.max(0, row.findIndex((entry) => entry.instanceId === card.instanceId));
    const ambassador = sortedRegion(tableCards, "ambassador");
    const left = Math.max(CIRCLE_X0 - CARD_WIDTH / 2, ...ambassador.map((entry, i) =>
      ambassadorX() + i * OVERLAP_X * S() + rightExtent(entry) + CARD_WIDTH * 0.22 * S()));
    const layout = spreadFieldRow(row, left, rowRight(), CARD_WIDTH * 0.5);
    return {
      x: layout.x[index]!,
      y: CARD_THICKNESS / 2 + (layout.compressed ? index * (CARD_THICKNESS + 0.012) : 0),
      z: circleZ(),
    };
  }
  return supportingPosition(card, tableCards);
}

function supportingPosition(card: FieldCard, tableCards: readonly FieldCard[]): Vec3 {
  const groups = new Map<string, FieldCard[]>();
  for (const entry of tableCards) {
    if (fieldRegion(entry) !== "supporting") continue;
    const list = groups.get(entry.primaryType) ?? [];
    list.push(entry);
    groups.set(entry.primaryType, list);
  }
  for (const list of groups.values()) list.sort(byFieldName);
  const row = [...groups.keys()].sort((a, b) => a.localeCompare(b)).flatMap(type => groups.get(type)!);
  // Use the empty agenda/ambassador-side space on this row. Reserve only the
  // footprint actually occupied by aftermaths, including their attachments.
  const aftermaths = sortedRegion(tableCards, "aftermath");
  const left = Math.max(AGENDA_X - CARD_WIDTH / 2, ...aftermaths.map((entry, index) =>
    ambassadorX() + index * OVERLAP_X * S() + rightExtent(entry) + CARD_WIDTH * 0.22 * S()));
  const layout = spreadFieldRow(row, left, rowRight(), CARD_WIDTH * 0.22, CARD_WIDTH * 0.4);
  if (layout.compressed) {
    // A long type-wide staircase hides nearly every face. Break it into short
    // fans so a dozen characters produce three distinct, inspectable piles.
    const chunks = (size:number) => {
      const result:FieldCard[][]=[];
      for (const type of [...groups.keys()].sort((a,b)=>a.localeCompare(b))) {
        const entries=groups.get(type)!;
        for(let start=0;start<entries.length;start+=size)result.push(entries.slice(start,start+size));
      }
      return result;
    };
    const baseWidth = (entries:FieldCard[]) => Math.max(...entries.map(leftExtent))+Math.max(...entries.map(rightExtent));
    const gaps = (piles:FieldCard[][]) => piles.slice(1).reduce((sum,entries,index)=>sum+CARD_WIDTH*S()*(entries[0].primaryType===piles[index][0].primaryType?0.14:0.22),0);
    const available=rowRight()-left;
    let piles=chunks(4);
    if(piles.reduce((sum,entries)=>sum+baseWidth(entries),0)+gaps(piles)>available)piles=chunks(6);
    const fanSteps=piles.reduce((sum,entries)=>sum+entries.length-1,0);
    const fanStep=Math.min(CARD_WIDTH*0.12*S(),Math.max(0,(available-piles.reduce((sum,entries)=>sum+baseWidth(entries),0)-gaps(piles))/Math.max(1,fanSteps)));
    const footprints = piles.map(entries => ({ ...entries[0], footprint: {
      left: Math.max(...entries.map((entry,index)=>leftExtent(entry)-index*fanStep)) / S(), // a footprint is in standard-size units
      right: Math.max(...entries.map((entry,index)=>rightExtent(entry)+index*fanStep)) / S(),
    } }));
    const packed = spreadFieldRow(footprints,left,rowRight(),CARD_WIDTH*0.14,CARD_WIDTH*0.22);
    const pileIndex = piles.findIndex(entries=>entries.some(entry=>entry.instanceId===card.instanceId));
    if (pileIndex >= 0) {
      const index = piles[pileIndex].findIndex(entry=>entry.instanceId===card.instanceId);
      return { x:packed.x[pileIndex]+index*fanStep,
        y:CARD_THICKNESS/2+index*(CARD_THICKNESS+0.012),z:supportZ()+index*OVERLAP_Z*S() };
    }
  }
  for (const type of [...groups.keys()].sort((a, b) => a.localeCompare(b))) {
    const list = groups.get(type) ?? [];
    const index = list.findIndex((entry) => entry.instanceId === card.instanceId);
    if (index >= 0) return {
      x: layout.x[row.indexOf(card)]!,
      y: CARD_THICKNESS / 2 + (layout.compressed ? index * (CARD_THICKNESS + 0.012) : 0),
      z: supportZ() + (layout.compressed ? index * OVERLAP_Z * S() : 0),
    };
  }
  return overlapped(SUPPORT_X0, supportZ(), 0);
}

// The player's card size: cards and their stacks take that much more or less room, inside the same edges of the board.
const leftExtent = (card: FieldCard) => (card.footprint?.left ?? CARD_WIDTH / 2) * S();
const rightExtent = (card: FieldCard) => (card.footprint?.right ?? CARD_WIDTH / 2) * S();
/** Larger cards push the ambassador's pile aside so it clears the agenda beside it. */
const ambassadorX = () => Math.max(AMBASSADOR_X, AGENDA_X + CARD_WIDTH * 1.13 * S());

/** Compress distances only after the full stacks and their preferred gaps no longer fit. */
function spreadFieldRow(row: readonly FieldCard[], left: number, right: number, standardGap: number, standardTypeGap = 0) {
  const gap = standardGap * S(), typeGap = standardTypeGap * S();
  const steps = row.slice(1).map((card, i) => {
    const boundary = typeGap > 0 && card.primaryType !== row[i]!.primaryType;
    return { boundary, width: rightExtent(row[i]!) + (boundary ? typeGap : gap) + leftExtent(card) };
  });
  const fixed = steps.filter(step => step.boundary).reduce((sum, step) => sum + step.width, 0);
  const flexible = steps.filter(step => !step.boundary).reduce((sum, step) => sum + step.width, 0);
  const available = right - left - (row.length ? leftExtent(row[0]!) + rightExtent(row[row.length - 1]!) : 0);
  // Pack cards within a type first, preserving the visible break between types.
  const fixedScale = fixed ? Math.min(1, Math.max(0, available) / fixed) : 1;
  const scale = flexible ? Math.min(1, Math.max(0, available - fixed) / flexible) : 1;
  let x = left + (row.length ? leftExtent(row[0]!) : 0);
  return { compressed: scale < 1 || fixedScale < 1, x: row.map((_, i) => {
    if (i) { const step = steps[i - 1]!; x += step.width * (step.boundary ? fixedScale : scale); }
    return x;
  }) };
}

function pilePosition(card: FieldCard, tableCards: readonly FieldCard[], region: FieldRegion, x: number, z: number): Vec3 {
  const row = sortedRegion(tableCards, region);
  const index = Math.max(0, row.findIndex((entry) => entry.instanceId === card.instanceId));
  return overlapped(x, z, index);
}

function sortedRegion(tableCards: readonly FieldCard[], region: FieldRegion): FieldCard[] {
  return tableCards.filter((entry) => fieldRegion(entry) === region).sort(byFieldName);
}

/** Same-type cards step right and slightly away, with the later name on top, like the aftermath fan. */
function overlapped(x: number, z: number, index: number): Vec3 {
  return {
    x: x + index * OVERLAP_X * S(),
    y: CARD_THICKNESS / 2 + index * (CARD_THICKNESS + 0.012),
    z: z + index * OVERLAP_Z * S(),
  };
}

function byFieldName(a: FieldCard, b: FieldCard): number {
  if (!a.pile !== !b.pile) return a.pile ? 1 : -1;
  const name = a.name.localeCompare(b.name);
  if (name !== 0) return name;
  return a.instanceId.localeCompare(b.instanceId);
}

export interface TableDivider {
  position: Vec3;
  width: number;
  depth: number;
}

/** One line between the two seats. Card faces stay clear of it. */
export function tableDivider(): TableDivider {
  return {
    position: { x: 0, y: 0.012, z: 0 },
    width: CARD_WIDTH * 10,
    depth: 0.08,
  };
}

/** All previews occupy the same viewport height, regardless of source depth/scale. */
export const PREVIEW_HEIGHT_NDC = 0.78;

export function hoverPose(base: CardPose, camera: CameraFrame): CardPose {
  const center = projectNdc(base.position, camera);
  const depth = camera.radius * 0.3;
  const size = PREVIEW_HEIGHT_NDC * depth * camera.tanY / CARD_HEIGHT;
  const halfWidth = CARD_WIDTH * size / (2 * depth * camera.tanX);
  const halfHeight = PREVIEW_HEIGHT_NDC / 2;
  const margin = 0.05;
  return {
    position: viewPoint(camera,
      clamp(center.x, -1 + margin + halfWidth, 1 - margin - halfWidth),
      clamp(center.y, -1 + margin + halfHeight, 1 - margin - halfHeight), depth),
    rotation: { x: camera.beta, y: 0, z: 0 },
    scale: size,
  };
}

/** Rise in place, then turn. Scale stays uniform for the whole move. */
export function sampleHoverMotion(from: CardPose, to: CardPose, t: number): CardPose {
  const clamped = clamp01(t);
  const rise = smoothstep(clamp01(clamped / 0.45));
  const turn = smoothstep(clamp01((clamped - 0.28) / 0.72));
  const fromScale = from.scale ?? 1;
  const toScale = to.scale ?? 1;
  return {
    position: lerpVec(from.position, to.position, rise),
    rotation: lerpVec(from.rotation, to.rotation, turn),
    scale: fromScale + (toScale - fromScale) * rise,
  };
}

/** The deck back is turned toward its owner. Played cards face that owner. */
function opponentRotation(zone: DemoZone): Vec3 {
  if (zone === "deck") return { x: Math.PI, y: Math.PI, z: 0 };
  return { x: 0, y: Math.PI, z: 0 };
}

export function projectNdc(point: Vec3, camera: CameraFrame): { x: number; y: number; depth: number } {
  const { forward, right, up } = cameraAxes(camera.elevationDeg);
  const offset = sub(point, camera.position);
  const depth = dot(offset, forward);
  const safe = Math.abs(depth) < 1e-4 ? 1e-4 : depth;
  return {
    x: dot(offset, right) / (safe * camera.tanX),
    y: dot(offset, up) / (safe * camera.tanY),
    depth,
  };
}

export function viewPoint(camera: CameraFrame, ndcX: number, ndcY: number, depth: number): Vec3 {
  const { forward, right, up } = cameraAxes(camera.elevationDeg);
  return add(
    camera.position,
    add(scale(forward, depth), add(scale(right, ndcX * depth * camera.tanX), scale(up, ndcY * depth * camera.tanY))),
  );
}

function cameraAxes(elevationDeg: number): { dir: Vec3; forward: Vec3; right: Vec3; up: Vec3 } {
  const elev = (elevationDeg * Math.PI) / 180;
  const dir = { x: 0, y: Math.sin(elev), z: Math.cos(elev) };
  const forward = { x: -dir.x, y: -dir.y, z: -dir.z };
  return {
    dir,
    forward,
    // Babylon's left-handed camera looks from +Z toward the table: screen
    // right is up cross forward, which points along world -X.
    right: { x: -1, y: 0, z: 0 },
    up: { x: 0, y: Math.cos(elev), z: -Math.sin(elev) },
  };
}

function assembleCamera(preset: CameraPreset, target: Vec3, radius: number, tanX: number, tanY: number): CameraFrame {
  const elevationDeg = CAMERA_ELEVATION[preset];
  const { dir } = cameraAxes(elevationDeg);
  return {
    alpha: CAMERA_ALPHA,
    beta: cameraBeta(preset),
    radius,
    target,
    position: add(target, scale(dir, radius)),
    elevationDeg,
    tanX,
    tanY,
  };
}

export function frameCamera(preset: CameraPreset, aspect: number, leftInsetFraction = 0): CameraFrame {
  const aspectSafe = Math.max(aspect, 0.2);
  const tanY = Math.tan(FOV_Y / 2);
  const tanX = tanY * aspectSafe;
  const corners = layoutCorners();
  const center = boundsCenter(corners);
  const inset = Math.min(0.45, Math.max(0, leftInsetFraction));
  const focus = { x: center.x, y: 0, z: 0 };
  let radius = 8;
  let targetZ = 0;
  let targetX = center.x;
  const aimX = (atRadius: number, atZ: number): number => {
    let x = center.x - atRadius * tanX * inset;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const frame = assembleCamera(preset, { x, y: 0, z: atZ }, atRadius, tanX, tanY);
      const current = projectNdc(focus, frame).x;
      const nudged = assembleCamera(preset, { x: x - 0.25, y: 0, z: atZ }, atRadius, tanX, tanY);
      const slope = (projectNdc(focus, nudged).x - current) / -0.25;
      if (Math.abs(slope) < 1e-5) break;
      const next = x + (inset - current) / slope;
      if (!Number.isFinite(next)) break;
      if (Math.abs(next - x) < 0.01) return next;
      x = next;
    }
    return x;
  };
  for (let step = 0; step < 24; step += 1) {
    targetX = aimX(radius, targetZ);
    const target = { x: targetX, y: 0, z: targetZ };
    const frame = assembleCamera(preset, target, radius, tanX, tanY);
    const nearY = projectNdc({ x: 0, y: 0, z: boardEdgeZ() }, frame).y;
    const farY = projectNdc({ x: 0, y: 0, z: -boardEdgeZ() }, frame).y;
    const span = farY - nearY;
    const desiredSpan = BOARD_FAR_Y - BOARD_NEAR_Y;
    const mid = (nearY + farY) / 2;
    const desiredMid = (BOARD_NEAR_Y + BOARD_FAR_Y) / 2;
    let maxAbsX = 0;
    for (const corner of corners) maxAbsX = Math.max(maxAbsX, Math.abs(projectNdc(corner, frame).x));
    const radiusScale = Math.max(span / Math.max(desiredSpan, 0.05), maxAbsX / 0.9);
    const probe = assembleCamera(preset, { x: targetX, y: 0, z: targetZ + 0.25 }, radius, tanX, tanY);
    const probeMid =
      (projectNdc({ x: 0, y: 0, z: boardEdgeZ() }, probe).y + projectNdc({ x: 0, y: 0, z: -boardEdgeZ() }, probe).y) / 2;
    const slope = (probeMid - mid) / 0.25;
    const nextRadius = clamp(radius * (Number.isFinite(radiusScale) && radiusScale > 0 ? radiusScale : 1), 4, 80);
    const nextZ = Math.abs(slope) > 1e-4 ? targetZ + (desiredMid - mid) / slope : targetZ;
    if (Math.abs(nextRadius - radius) < 0.03 && Math.abs(nextZ - targetZ) < 0.03) {
      radius = nextRadius;
      targetZ = nextZ;
      break;
    }
    radius = nextRadius;
    targetZ = nextZ;
  }
  targetX = aimX(radius, targetZ);
  return assembleCamera(preset, { x: targetX, y: 0, z: targetZ }, radius, tanX, tanY);
}

/** Card between the table center and the camera, turned to face the viewer. */
export function inspectPose(camera: CameraFrame): CardPose {
  const dir = normalize(sub(camera.position, camera.target));
  return {
    position: add(camera.target, scale(dir, camera.radius * 0.46)),
    rotation: { x: camera.beta, y: 0, z: 0 },
  };
}

export function sampleCardMotion(kind: MotionKind, from: CardPose, to: CardPose, t: number): CardPose {
  const clamped = clamp01(t);
  const s = smoothstep(clamped);
  if (kind === "draw") {
    const position = lerpVec(from.position, to.position, s);
    position.y = lerp(from.position.y, to.position.y, s) + Math.sin(Math.PI * clamped) * 1.35;
    const reveal = clamp01((s - 0.42) / 0.58);
    return withScale({ position, rotation: lerpVec(from.rotation, to.rotation, reveal) }, from, to, s);
  }
  if (kind === "play") {
    const position = lerpVec(from.position, to.position, s);
    position.y = lerp(from.position.y, to.position.y, s) + Math.sin(Math.PI * clamped) * 0.95;
    const rotation = lerpVec(from.rotation, to.rotation, s);
    rotation.y = Math.sin(Math.PI * clamped) * 0.35;
    return withScale({ position, rotation }, from, to, s);
  }
  return withScale({
    position: lerpVec(from.position, to.position, s),
    rotation: lerpVec(from.rotation, to.rotation, s),
  }, from, to, s);
}

function withScale(pose: CardPose, from: CardPose, to: CardPose, s: number): CardPose {
  pose.scale = (from.scale ?? 1) + ((to.scale ?? 1) - (from.scale ?? 1)) * s;
  return pose;
}

export function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function layoutCorners(): Vec3[] {
  const centers: Vec3[] = [
    { x: AGENDA_X, y: 0, z: circleZ() },
    { x: CIRCLE_X0 + 3 * CIRCLE_PITCH, y: 0, z: circleZ() },
    { x: SUPPORT_X0, y: 0, z: supportZ() },
    { x: SUPPORT_X0 + 4 * CARD_WIDTH, y: 0, z: supportZ() },
    tableDivider().position,
    // The view still frames the two columns beside the supporting row where the piles used to lie,
    // so moving the piles to the board's edge did not change the table's size on screen.
    { x: AGENDA_X - CARD_WIDTH * 1.2, y: 0, z: supportZ() },
    { x: AGENDA_X - CARD_WIDTH * 2.4, y: 0, z: supportZ() },
  ];
  for (const center of [...centers]) centers.push({ x: -center.x, y: center.y, z: -center.z });
  const corners: Vec3[] = [];
  for (const center of centers) {
    corners.push(
      { x: center.x - CARD_WIDTH / 2, y: 0, z: center.z - CARD_HEIGHT * S() / 2 },
      { x: center.x + CARD_WIDTH / 2, y: 0, z: center.z - CARD_HEIGHT * S() / 2 },
      { x: center.x - CARD_WIDTH / 2, y: 0, z: center.z + CARD_HEIGHT * S() / 2 },
      { x: center.x + CARD_WIDTH / 2, y: 0, z: center.z + CARD_HEIGHT * S() / 2 },
    );
  }
  return corners;
}

function boundsCenter(points: readonly Vec3[]): Vec3 {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z);
    maxZ = Math.max(maxZ, point.z);
  }
  return { x: (minX + maxX) / 2, y: 0, z: (minZ + maxZ) / 2 };
}

function clamp01(t: number): number {
  return Math.min(1, Math.max(0, t));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec(a: Vec3, b: Vec3, t: number): Vec3 {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
}

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function scale(a: Vec3, factor: number): Vec3 {
  return { x: a.x * factor, y: a.y * factor, z: a.z * factor };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function normalize(a: Vec3): Vec3 {
  const length = Math.hypot(a.x, a.y, a.z) || 1;
  return scale(a, 1 / length);
}
