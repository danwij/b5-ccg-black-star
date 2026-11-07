import type { CardDefinition, DeckList, PublicStateReconstruction, SeatObservation } from "@b5/rules-api";
import { Engine } from "./engine";
import { reconstructPublicState } from "./public-state-reconstruction";
import { publicStateFieldClassification } from "./public-state-reconstruction";
import { createMatchState } from "./model";

/** Offline experiment input: an observation plus redacted rule data, never authority or its RNG. */
export interface ContinuationPosition {
  schema: "b5.continuation-position.v1";
  observation: SeatObservation;
  publicState: PublicStateReconstruction;
  /** Experiment assumption: both curated deck compositions are disclosed to all seats. */
  publicDecks: Record<string, DeckList>;
}
/** Trusted collection gate: report unsupported private state without exporting its contents. */
export function continuationBoundaryProblem(engine: Engine, recipient: string): string | undefined {
  if (engine.state.turn > 4 || engine.state.phase !== "action" || engine.state.pending?.resume.flow !== "action") return "Only early ordinary action positions are certified in this pilot.";
  const state = engine.state, baseline = createMatchState(state.matchId, state.manifest, state.factions, 1);
  const reconstructed = new Set(["manifest", "factions", "instances", "conflicts", "pending", "events", "randomState", "randomLog", "usedUnique", "everEnteredNames", "receipts", "acknowledged", "decksSubmitted", "openingsSelected", "deckOrder", "nextSerial", "triggerSerial", "configFrozen", "currentArgs", "submittedDeckLists", "deckObservations", "observedMarkedPlays", "drawHistory", "drawRoundStart"]);
  // drawHistory is only read by first-free-draw handling in the Draw Round. The
  // next Draw Round advances turn first; drawRoundStart is overwritten there.
  // Marked-play deduplication is regenerated from redacted public play records.
  const empty = (value: unknown) => value === undefined || value === null || Array.isArray(value) && !value.length || typeof value === "object" && value !== null && !Object.keys(value).length;
  for (const [key, kind] of Object.entries(publicStateFieldClassification.MatchState)) if (kind === "boundary" && !reconstructed.has(key)) {
    if (["responseQueue", "responseIndex"].includes(key) && state.responseIndex >= state.responseQueue.length) continue;
    const current = state[key as keyof typeof state], initial = baseline[key as keyof typeof baseline];
    if (!(empty(current) && empty(initial)) && JSON.stringify(current) !== JSON.stringify(initial)) return `Unsupported private boundary: ${key}.`;
  }
  for (const [observer, decks] of Object.entries(state.deckObservations ?? {})) if (observer !== recipient && Object.values(decks).some(entries => entries.length)) return "Other-seat private deck observations are not reconstructed.";
  const visible = new Set([...engine.project(recipient).cards, ...engine.project(recipient).hand].filter(c => !c.hidden).map(c => c.viewRef));
  for (const card of Object.values(state.instances).filter(card => visible.has(card.id))) {
    for (const [key, kind] of Object.entries(publicStateFieldClassification.CardInstance)) if (kind === "boundary" && key !== "secretKey") {
      const value = card[key as keyof typeof card];
      if (!empty(value) && value !== false && value !== 0) return `Unsupported private card boundary: ${key}.`;
    }
    if (card.faceDown && card.zone === "agenda") return "Concealed agenda history is not certified.";
  }
}
export function continuationObservation(view: SeatObservation): unknown {
  // The baseline does not use event memory. Logs are excluded, not reconstructed from secret history.
  const { log: _log, ...rest } = structuredClone(view);
  return rest;
}
function firstDifference(a: unknown, b: unknown, path = "observation"): string | undefined {
  if (Object.is(a, b)) return;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return path;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const difference = firstDifference(left[key], right[key], `${path}.${key}`); if (difference) return difference;
  }
}
export function sampleContinuation(position: ContinuationPosition, definitions: Iterable<CardDefinition>, seed: number): Engine {
  const { observation: view, publicState: packet } = position;
  if (position.schema !== "b5.continuation-position.v1" || view.turn > 4 || packet.world.turn !== view.turn || packet.continuation !== "ordinary-action" || view.pending?.decision?.kind !== "action" ||
    packet.binding.recipient !== view.recipient || packet.binding.version !== view.version || packet.binding.decisionId !== view.pending.decisionId ||
    packet.binding.manifestHash !== view.manifest.manifestHash || packet.unknown.references || packet.unknown.concealedCards || Object.values(packet.unknown.stored).some(n => n !== 0)) throw new Error("Position has unsupported or unresolved private dependencies.");
  if (!Number.isInteger(seed) || seed < 1 || seed > 0xffffffff) throw new Error("Use a separate positive simulation seed.");
  const catalog = new Map([...definitions].map(card => [card.id, structuredClone(card)]));
  const reconstructed = reconstructPublicState(packet, packet.binding, catalog.values());
  const state = structuredClone(reconstructed.engine.state);
  // No actual hidden cards, histories, draw order, random state or continuation are accepted here.
  state.randomState = seed; state.randomLog = []; state.events = []; state.receipts = {};
  state.triggerSerial = Math.max(state.version, state.nextSerial) + 1;
  state.deckOrder = {}; state.deckObservations = {}; state.submittedDeckLists = structuredClone(position.publicDecks);
  if (view.ownDeckList) {
    const composition = (deck: DeckList) => JSON.stringify([...deck.cards].map(c => [c.definitionId, c.count]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
    if (!position.publicDecks[view.recipient] || composition(view.ownDeckList) !== composition(position.publicDecks[view.recipient])) throw new Error("Owner deck list contradicts the disclosed prior.");
    state.submittedDeckLists[view.recipient] = structuredClone(view.ownDeckList);
  }
  state.configFrozen = true;
  let random = seed;
  const next = () => { random = (Math.imul(random, 1664525) + 1013904223) >>> 0; return random / 4294967296; };
  const engine = new Engine(state.matchId, state.manifest, [], seed, { catalog }, state);
  if (state.pending && view.pending?.decision) {
    state.pending.publicPrompt = view.pending.publicPrompt;
    state.pending.options = structuredClone(view.pending.decision.options);
  }
  for (const faction of state.factions) {
    const seat = faction.seatId, deck = position.publicDecks[seat];
    if (!deck || deck.factionRace !== faction.race || faction.designations.includes("drakh")) throw new Error("This pilot requires disclosed ordinary preset decks.");
    state.acknowledged[seat] = true; state.decksSubmitted[seat] = true; state.openingsSelected[seat] = true;
    const counts = new Map<string, number>();
    for (const entry of deck.cards) {
      if (!catalog.has(entry.definitionId) || !Number.isInteger(entry.count) || entry.count < 1) throw new Error("Invalid public deck prior.");
      counts.set(entry.definitionId, (counts.get(entry.definitionId) ?? 0) + entry.count);
    }
    const known = Object.values(state.instances).filter(card => card.ownerSeat === seat);
    for (const card of known) {
      const n = counts.get(card.definitionId) ?? 0;
      if (n < 1 || card.zone === "deck") throw new Error("Visible position is incompatible with the public deck prior.");
      counts.set(card.definitionId, n - 1);
    }
    const hidden = [...counts].flatMap(([id, count]) => Array(count).fill(id) as string[]);
    const visibleHand = known.filter(card => card.zone === "hand").length;
    const totalHand = seat === view.recipient ? view.hand.length : view.opponentHandCounts[seat];
    const handCount = totalHand - visibleHand, deckCount = view.deckCounts[seat];
    if (!Number.isInteger(handCount) || handCount < 0 || !Number.isInteger(deckCount) || deckCount < 0 || hidden.length !== handCount + deckCount) throw new Error("Unaccounted hidden zone; sampling would guess missing rule state.");
    for (let i = hidden.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [hidden[i], hidden[j]] = [hidden[j], hidden[i]]; }
    const order: Array<string | undefined> = Array(deckCount);
    const fixed = view.deckKnowledge?.find(k => k.deckSeat === seat)?.knownPositions ?? [];
    for (const entry of fixed) {
      if (entry.position < 0 || entry.position >= deckCount || order[entry.position]) throw new Error("Invalid authorized deck observation.");
      const index = hidden.indexOf(entry.definitionId); if (index < 0) throw new Error("Authorized deck observation contradicts the public prior.");
      hidden.splice(index, 1); order[entry.position] = engine["makeInstance"](seat, entry.definitionId, "deck").id;
    }
    for (let i = 0; i < handCount; i++) engine["makeInstance"](seat, hidden.pop()!, "hand");
    for (let i = 0; i < deckCount; i++) if (!order[i]) order[i] = engine["makeInstance"](seat, hidden.pop()!, "deck").id;
    state.deckOrder[seat] = order as string[];
    if (fixed.length) (state.deckObservations[view.recipient] ??= {})[seat] = structuredClone(fixed);
  }
  const difference = firstDifference(continuationObservation(view), continuationObservation(engine.project(view.recipient)));
  if (difference) throw new Error(`Reconstructed view differs at ${difference}.`);
  return engine;
}
