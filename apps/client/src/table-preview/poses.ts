/** Visual layout for the table preview. Pure math; no Babylon or Pixi types. */

export type CameraPreset = "low" | "medium" | "high";

export type MotionKind = "draw" | "play" | "inspect-open" | "inspect-close";

export type DemoZone = "deck" | "hand" | "table";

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
}

export interface CameraFrame {
  alpha: number;
  beta: number;
  radius: number;
  target: Vec3;
  position: Vec3;
  elevationDeg: number;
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

const TABLE_COLS = 4;
const HAND_GAP = CARD_WIDTH + 0.1;
const FOV_Y = 0.8;
const FRAME_PADDING = 1.14;

/** One seat's area, matching the printed playing field. Each seat stays on its own half of the table. */
const CIRCLE_Z = CARD_HEIGHT * 1.45;
const SUPPORT_Z = CIRCLE_Z + CARD_HEIGHT * 1.05;
const AGENDA_X = -CARD_WIDTH * 3.25;
const AMBASSADOR_X = -CARD_WIDTH * 1.95;
const CIRCLE_X0 = -CARD_WIDTH * 0.2;
const CIRCLE_PITCH = CARD_WIDTH * 1.14;
const SUPPORT_X0 = CIRCLE_X0;
const OVERLAP_X = CARD_WIDTH * 0.28;
const OVERLAP_Z = -CARD_HEIGHT * 0.05;

export interface FieldCard {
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

/** Five cards use a full gap. A larger hand compresses into that same width so the camera can stay close. */
function handPitch(count: number): number {
  if (count <= 5) return HAND_GAP;
  return (4 * HAND_GAP) / Math.max(count - 1, 1);
}

export function handPosition(index: number, count: number): Vec3 {
  const pitch = handPitch(count);
  const safeCount = Math.max(count, 1);
  return {
    x: (index - (safeCount - 1) / 2) * pitch,
    y: CARD_THICKNESS / 2,
    z: SUPPORT_Z + CARD_HEIGHT * 0.95,
  };
}

/** `order` 0 is the top of the deck (next draw), so it sits highest. */
export function deckPosition(order: number, deckCount: number): Vec3 {
  const right = AGENDA_X - CARD_WIDTH * 1.2;
  const stacked = Math.max(deckCount - 1 - order, 0);
  return {
    x: right,
    y: CARD_THICKNESS / 2 + stacked * (CARD_THICKNESS + 0.004),
    z: handPosition(0, 1).z,
  };
}

export function layoutPose(input: {
  zone: DemoZone;
  order: number;
  handCount: number;
  deckCount: number;
  seat?: DemoSeat;
  instanceId?: string;
  tableCards?: readonly FieldCard[];
}): CardPose {
  const player = playerPose(input);
  if (input.seat !== "opponent") return player;
  return {
    // Keep both decks on the visible side of the table. Hands and played cards mirror across.
    position: {
      x: input.zone === "deck" ? player.position.x : -player.position.x,
      y: player.position.y,
      z: -player.position.z,
    },
    rotation: opponentRotation(input.zone),
  };
}

function playerPose(input: {
  zone: DemoZone;
  order: number;
  handCount: number;
  deckCount: number;
  instanceId?: string;
  tableCards?: readonly FieldCard[];
}): CardPose {
  if (input.zone === "deck") {
    return {
      position: deckPosition(input.order, input.deckCount),
      rotation: { x: Math.PI, y: 0, z: 0 },
    };
  }
  if (input.zone === "hand") {
    return {
      position: handPosition(input.order, input.handCount),
      rotation: { x: 0, y: 0, z: 0 },
    };
  }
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
  if (card.ambassador) return "ambassador";
  if (card.primaryType === "Agenda") return "agenda";
  if (card.primaryType === "Aftermath") return "aftermath";
  if (card.primaryType === "Character") return "inner-circle";
  return "supporting";
}

/** Playing-field position for one card already in play. Supporting cards share a column per type. */
export function fieldPosition(card: FieldCard, tableCards: readonly FieldCard[]): Vec3 {
  const region = fieldRegion(card);
  if (region === "agenda") return pilePosition(card, tableCards, region, AGENDA_X, CIRCLE_Z);
  if (region === "ambassador") return pilePosition(card, tableCards, region, AMBASSADOR_X, CIRCLE_Z);
  if (region === "aftermath") return pilePosition(card, tableCards, region, AMBASSADOR_X, SUPPORT_Z);
  if (region === "inner-circle") {
    const row = sortedRegion(tableCards, "inner-circle");
    const index = Math.max(0, row.findIndex((entry) => entry.instanceId === card.instanceId));
    return {
      x: CIRCLE_X0 + index * CIRCLE_PITCH,
      y: CARD_THICKNESS / 2,
      z: CIRCLE_Z,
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
  let x = SUPPORT_X0;
  for (const type of [...groups.keys()].sort((a, b) => a.localeCompare(b))) {
    const list = groups.get(type) ?? [];
    const index = list.findIndex((entry) => entry.instanceId === card.instanceId);
    if (index >= 0) return overlapped(x, SUPPORT_Z, index);
    const span = CARD_WIDTH + Math.max(0, list.length - 1) * OVERLAP_X;
    x += span + CARD_WIDTH * 0.22;
  }
  return overlapped(x, SUPPORT_Z, 0);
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
    x: x + index * OVERLAP_X,
    y: CARD_THICKNESS / 2 + index * (CARD_THICKNESS + 0.012),
    z: z + index * OVERLAP_Z,
  };
}

function byFieldName(a: FieldCard, b: FieldCard): number {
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

/** Readable popup in front of the camera, turned to face the player. */
export function hoverPose(camera: CameraFrame): CardPose {
  const towardCamera = normalize(sub(camera.position, camera.target));
  return {
    position: add(camera.target, scale(towardCamera, camera.radius * 0.62)),
    rotation: { x: camera.beta, y: 0, z: 0 },
  };
}

/** Played cards and the hand face their owner. Only the deck is face down, with the back turned toward that owner. */
function opponentRotation(zone: DemoZone): Vec3 {
  if (zone === "deck") return { x: Math.PI, y: Math.PI, z: 0 };
  return { x: 0, y: Math.PI, z: 0 };
}

export function frameCamera(preset: CameraPreset, aspect: number, leftInsetFraction = 0): CameraFrame {
  const elevationDeg = CAMERA_ELEVATION[preset];
  const beta = cameraBeta(preset);
  const aspectSafe = Math.max(aspect, 0.2);
  const tanY = Math.tan(FOV_Y / 2);
  const tanX = tanY * aspectSafe;
  const elev = (elevationDeg * Math.PI) / 180;
  const dir = { x: 0, y: Math.sin(elev), z: Math.cos(elev) };
  const forward = { x: 0, y: -dir.y, z: -dir.z };
  const rightRaw = cross(forward, { x: 0, y: 1, z: 0 });
  const right = normalize(rightRaw);
  const up = normalize(cross(right, forward));
  const corners = layoutCorners();
  const target = boundsCenter(corners);
  let radius = 0.5;
  for (const corner of corners) {
    const offset = sub(corner, target);
    const vx = Math.abs(dot(offset, right));
    const vy = Math.abs(dot(offset, up));
    const along = dot(offset, dir);
    const need = Math.max(vx / tanX, vy / tanY) + along;
    radius = Math.max(radius, need);
  }
  radius *= FRAME_PADDING;
  const inset = Math.min(0.45, Math.max(0, leftInsetFraction));
  // Look slightly left so the table sits in the area beside the control column.
  target.x -= radius * tanX * inset;
  return {
    alpha: CAMERA_ALPHA,
    beta,
    radius,
    target,
    position: add(target, scale(dir, radius)),
    elevationDeg,
  };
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
    return { position, rotation: lerpVec(from.rotation, to.rotation, reveal) };
  }
  if (kind === "play") {
    const position = lerpVec(from.position, to.position, s);
    position.y = lerp(from.position.y, to.position.y, s) + Math.sin(Math.PI * clamped) * 0.95;
    const rotation = lerpVec(from.rotation, to.rotation, s);
    rotation.y = Math.sin(Math.PI * clamped) * 0.35;
    return { position, rotation };
  }
  return {
    position: lerpVec(from.position, to.position, s),
    rotation: lerpVec(from.rotation, to.rotation, s),
  };
}

export function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function layoutCorners(): Vec3[] {
  const centers: Vec3[] = [
    { x: AGENDA_X, y: 0, z: CIRCLE_Z },
    { x: CIRCLE_X0 + 3 * CIRCLE_PITCH, y: 0, z: CIRCLE_Z },
    { x: SUPPORT_X0, y: 0, z: SUPPORT_Z },
    { x: SUPPORT_X0 + 4 * CARD_WIDTH, y: 0, z: SUPPORT_Z },
    tableDivider().position,
    handPosition(0, 5),
    handPosition(4, 5),
    deckPosition(0, 8),
  ];
  for (const center of [...centers]) centers.push({ x: -center.x, y: center.y, z: -center.z });
  const corners: Vec3[] = [];
  for (const center of centers) {
    corners.push(
      { x: center.x - CARD_WIDTH / 2, y: 0, z: center.z - CARD_HEIGHT / 2 },
      { x: center.x + CARD_WIDTH / 2, y: 0, z: center.z - CARD_HEIGHT / 2 },
      { x: center.x - CARD_WIDTH / 2, y: 0, z: center.z + CARD_HEIGHT / 2 },
      { x: center.x + CARD_WIDTH / 2, y: 0, z: center.z + CARD_HEIGHT / 2 },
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

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function normalize(a: Vec3): Vec3 {
  const length = Math.hypot(a.x, a.y, a.z) || 1;
  return scale(a, 1 / length);
}
