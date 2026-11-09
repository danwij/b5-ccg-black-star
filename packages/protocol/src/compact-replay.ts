import type { PublicCard, SeatObservation } from "@b5/rules-api";
import type { ReplayFrame, ReplaySummary } from "./index";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type ReplayPatch = { value: Json } | { fields?: Record<string, ReplayPatch>; removed?: string[] };
export interface CompactReplayFrame {
  sequence: number;
  recordedAt: string;
  actor?: string;
  command?: ReplayFrame["command"];
  /** A checkpoint, or changes relative to the preceding frame. */
  state?: Json;
  changes?: ReplayPatch;
}
const object = (v: Json): v is Record<string, Json> => v !== null && typeof v === "object" && !Array.isArray(v);
const cardDefaults: Record<string, Json> = { rotated: false, neutralized: false, normalDamage: 0, severeDamage: 0, hidden: false, marks: {}, effectiveTraits: [] };
const viewDefaults: Record<string, Json> = { version: 0, activeSeat: null, initiative: [], factions: [], cards: [], hand: [],
  conflicts: [], states: [], tensions: [], winners: [], deckKnowledge: [], politicalEffects: [], diplomaticRules: [], civilWarRaces: [] };
const factionDefaults: Record<string, Json> = { appliedInfluence: 0, temporaryInfluence: 0, unrest: 0, crusadePile: 0,
  ambassadorViewRef: null, innerCircle: 0, eliminated: false, forfeitCause: null, designations: [], scheduledInfluence: [], powerBreakdown: [] };
const globalDefaults: Record<string, Json> = { babylon5Influence: 0, shadowInfluence: 0, vorlonInfluence: 0,
  shadowWar: false, isaExists: false, isaFounder: null, isaMembers: [] };
const sparse = (value: Record<string, Json>, defaults: Record<string, Json>) => Object.fromEntries(Object.entries(value)
  .filter(([key, entry]) => !Object.hasOwn(defaults, key) || JSON.stringify(entry) !== JSON.stringify(defaults[key])));

function difference(before: Json, after: Json): ReplayPatch | undefined {
  if (before === after) return;
  if (object(before) && object(after)) {
    const fields: Record<string, ReplayPatch> = Object.create(null);
    const removed = Object.keys(before).filter(key => !Object.hasOwn(after, key));
    for (const [key, value] of Object.entries(after)) {
      const change = Object.hasOwn(before, key) ? difference(before[key], value) : { value };
      if (change) fields[key] = change;
    }
    return removed.length || Object.keys(fields).length ? {
      ...(Object.keys(fields).length ? { fields } : {}), ...(removed.length ? { removed } : {}) } : undefined;
  }
  if (Array.isArray(before) && Array.isArray(after) && JSON.stringify(before) === JSON.stringify(after)) return;
  return { value: after };
}

function apply(before: Json, patch: ReplayPatch): Json {
  if ("value" in patch) return patch.value;
  if (!object(before)) throw new Error("Invalid replay delta base.");
  const result = Object.assign(Object.create(null), before) as Record<string, Json>;
  for (const key of patch.removed ?? []) delete result[key];
  for (const [key, change] of Object.entries(patch.fields ?? {})) result[key] = apply(result[key] ?? null, change);
  return result;
}

/** Store identity and changing state, never printed card data or accumulated prose logs. */
export function compactReplayState(frame: ReplayFrame): Json {
  const cards: Record<string, Json> = Object.create(null);
  const factions: Record<string, Json> = Object.create(null);
  const visit = (value: Json): Json => {
    if (Array.isArray(value)) return value.map(visit);
    if (!object(value)) return value;
    if (typeof value.viewRef === "string" && typeof value.definitionId === "string") {
      const { name, text, primaryType, printedCost, errata, ...state } = value;
      const data = sparse(state, cardDefaults);
      let key = value.viewRef, variant = 0;
      while (cards[key] && JSON.stringify(cards[key]) !== JSON.stringify(data)) key = `${value.viewRef}~${++variant}`;
      cards[key] = data;
      return { $card: key };
    }
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, visit(child)]));
  };
  const { manifest, log, legalActions, pending, ...view } = frame.observation;
  const canonical = JSON.parse(JSON.stringify(view)) as Record<string, Json>;
  canonical.factions = (canonical.factions as Record<string, Json>[]).map(seat => {
    factions[String(seat.seatId)] = sparse(seat, factionDefaults);
    return { $seat: seat.seatId };
  });
  canonical.globals = sparse(canonical.globals as Record<string, Json>, globalDefaults);
  return { view: visit(sparse(canonical, viewDefaults)), cards, factions };
}

export function encodeReplayFrame(frame: ReplayFrame, previous?: Json): { frame: CompactReplayFrame; state: Json } {
  const state = compactReplayState(frame);
  const metadata = { sequence: frame.sequence, recordedAt: frame.recordedAt, actor: frame.actor, command: frame.command };
  return { state, frame: previous === undefined ? { ...metadata, state }
    : { ...metadata, changes: difference(previous, state) ?? {} } };
}

export type ReplayCardResolver = (definitionId: string, rulesetId: string) => Partial<PublicCard>;
/** Catalog lookup supplies printed details for the UI; it is unnecessary for decoding state. */
export function decodeReplayFrame(frame: CompactReplayFrame, summary: ReplaySummary, previous?: Json,
  resolveCard?: ReplayCardResolver): { frame: ReplayFrame; state: Json } {
  const state = frame.state ?? (previous !== undefined && frame.changes ? apply(previous, frame.changes) : undefined);
  if (!state || !object(state) || !object(state.cards)) throw new Error("Recording is missing its replay checkpoint.");
  const cards = state.cards;
  const visit = (value: Json): Json => {
    if (Array.isArray(value)) return value.map(visit);
    if (!object(value)) return value;
    if (typeof value.$seat === "string") {
      if (!object(state.factions) || !object(state.factions[value.$seat])) throw new Error("Recording is missing a faction reference.");
      return visit(state.factions[value.$seat]);
    }
    if (typeof value.$card === "string") {
      const card = cards[value.$card];
      if (!card || !object(card)) throw new Error("Recording is missing a card reference.");
      return { ...structuredClone(cardDefaults), ...resolveCard?.(String(card.definitionId), summary.manifest.rulesetId), ...visit(card) as object } as Json;
    }
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, visit(child)]));
  };
  const view = { ...structuredClone(viewDefaults), ...visit(state.view) as Record<string, Json> };
  view.factions = (view.factions as Record<string, Json>[]).map(seat => ({ ...structuredClone(factionDefaults), ...seat }));
  view.globals = { ...structuredClone(globalDefaults), ...view.globals as object };
  const observation = { ...view, manifest: summary.manifest, log: [], legalActions: [], pending: null } as unknown as SeatObservation;
  const { state: checkpoint, changes, ...metadata } = frame;
  return { state, frame: { ...metadata, observation } };
}

export function decodeReplayFrames(frames: CompactReplayFrame[], summary: ReplaySummary, resolveCard?: ReplayCardResolver): ReplayFrame[] {
  let previous: Json | undefined;
  return frames.map(frame => {
    const decoded = decodeReplayFrame(frame, summary, previous, resolveCard);
    previous = decoded.state;
    return decoded.frame;
  });
}
