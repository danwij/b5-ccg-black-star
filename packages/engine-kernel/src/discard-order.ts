import type { CardInstance, MatchState } from "./model";

type DiscardState = Pick<MatchState, "instances" | "discardOrder" | "discardUnknown">;

/** Serializable ordering work, prepared after a batch enters its owners' discard piles.
 * The caller must finish this work before continuing the enclosing game effect.
 */
export interface DiscardOrderBatch {
  owners: Array<{
    ownerSeat: string;
    previousTopToBottom: string[];
    cards: Array<{ instanceId: string; generation: number }>;
  }>;
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function checkedPile(state: DiscardState, ownerSeat: string, incoming: ReadonlySet<string>, allowUnknown = false): string[] {
  const pile = state.discardOrder?.[ownerSeat] ?? [];
  if (new Set(pile).size !== pile.length) throw new Error("Duplicate discard-order entry.");
  for (const id of pile) {
    const card = state.instances[id];
    if (!card || card.zone !== "discard" || card.ownerSeat !== ownerSeat || incoming.has(id)) {
      throw new Error("Discard order does not match the current owner and zone.");
    }
  }
  const actual = Object.values(state.instances).filter(card =>
    card.zone === "discard" && card.ownerSeat === ownerSeat && !incoming.has(card.id));
  const unknown = state.discardUnknown?.[ownerSeat] ?? [];
  if (new Set(unknown).size !== unknown.length || unknown.some(id => pile.includes(id) || !actual.some(card => card.id === id))) throw new Error("Invalid legacy discard tail.");
  if ((!allowUnknown && unknown.length) || actual.length !== pile.length + unknown.length || actual.some(card => !pile.includes(card.id) && !unknown.includes(card.id))) {
    throw new Error("Discard history is unavailable; do not infer order from instance enumeration.");
  }
  return [...pile];
}

/** Top first. Returns a copy; an unordered legacy pile fails closed. */
export function orderedDiscard(state: DiscardState, ownerSeat: string): string[] {
  return checkedPile(state, ownerSeat, new Set());
}

/** R1 p26: simultaneous discards are ordered separately by their original owners. */
export function prepareDiscardOrder(state: DiscardState, instanceIds: readonly string[]): DiscardOrderBatch {
  if (new Set(instanceIds).size !== instanceIds.length) throw new Error("A discard batch repeats a card.");
  const owners = new Map<string, DiscardOrderBatch["owners"][number]>();
  for (const id of instanceIds) {
    const card = state.instances[id];
    if (!card || card.zone !== "discard") throw new Error("Ordering requires a card in its discard pile.");
    let owner = owners.get(card.ownerSeat);
    if (!owner) {
      owner = { ownerSeat: card.ownerSeat, previousTopToBottom: [], cards: [] };
      owners.set(card.ownerSeat, owner);
    }
    owner.cards.push({ instanceId: id, generation: card.entryGeneration });
  }
  for (const owner of owners.values()) {
    owner.previousTopToBottom = checkedPile(state, owner.ownerSeat,
      new Set(owner.cards.map(card => card.instanceId)), true);
  }
  return { owners: [...owners.values()] };
}

/** Validate every owner's explicit top-to-bottom answer before changing any pile.
 * Single-card batches need no choice. Multi-card batches never pick an implicit order.
 */
export function finishDiscardOrder(
  state: DiscardState,
  batch: DiscardOrderBatch,
  answers: Readonly<Record<string, readonly string[]>>,
): void {
  if (new Set(batch.owners.map(owner => owner.ownerSeat)).size !== batch.owners.length) {
    throw new Error("A discard batch repeats an owner.");
  }
  if (Object.keys(answers).some(seat => !batch.owners.some(owner => owner.ownerSeat === seat))) {
    throw new Error("Only a discarded card's owner may order that pile.");
  }
  const next: Record<string, string[]> = {};
  for (const owner of batch.owners) {
    const ids = owner.cards.map(card => card.instanceId);
    if (!ids.length || new Set(ids).size !== ids.length) throw new Error("Invalid discard-order batch.");
    for (const ref of owner.cards) {
      const card = state.instances[ref.instanceId];
      if (!card || card.zone !== "discard" || card.ownerSeat !== owner.ownerSeat || card.entryGeneration !== ref.generation) {
        throw new Error("That discarded card's entry changed.");
      }
    }
    const previous = checkedPile(state, owner.ownerSeat, new Set(ids), true);
    if (!sameOrder(previous, owner.previousTopToBottom)) throw new Error("That discard pile changed while ordering.");
    const answer = answers[owner.ownerSeat] ?? (ids.length === 1 ? ids : undefined);
    if (!answer || answer.length !== ids.length || new Set(answer).size !== ids.length || answer.some(id => !ids.includes(id))) {
      throw new Error("Choose the exact order of all simultaneously discarded cards.");
    }
    next[owner.ownerSeat] = [...answer, ...previous];
  }
  state.discardOrder = { ...state.discardOrder, ...next };
}

/** Call inside the same transaction as the subsequent zone move. */
export function removeDiscardOrderEntry(state: DiscardState, instanceId: string): void {
  const card = state.instances[instanceId];
  if (!card || card.zone !== "discard") throw new Error("Choose a card in its discard pile.");
  const pile = checkedPile(state, card.ownerSeat, new Set(), true);
  const unknown = state.discardUnknown?.[card.ownerSeat] ?? [];
  if (!pile.includes(instanceId) && !unknown.includes(instanceId)) throw new Error("That card has no discard-order entry.");
  state.discardOrder = { ...state.discardOrder, [card.ownerSeat]: pile.filter(id => id !== instanceId) };
  if (unknown.includes(instanceId)) state.discardUnknown = { ...state.discardUnknown, [card.ownerSeat]: unknown.filter(id => id !== instanceId) };
}

export function discardEdge(state: DiscardState, ownerSeat: string, edge: "top" | "bottom"): CardInstance | undefined {
  const pile = orderedDiscard(state, ownerSeat);
  const id = edge === "top" ? pile[0] : pile[pile.length - 1];
  return id ? state.instances[id] : undefined;
}

/** "Top character" differs from "top card, if it is a character." */
export function firstMatchingDiscard(
  state: DiscardState,
  ownerSeat: string,
  matches: (card: CardInstance) => boolean,
): CardInstance | undefined {
  return orderedDiscard(state, ownerSeat).map(id => state.instances[id]).find(matches);
}
