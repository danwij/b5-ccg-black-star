import { randomUUID } from "node:crypto";
import library from "../../../tools/default-decks/seed.json";
import { catalogMap } from "@b5/card-catalog";
import { Engine } from "@b5/engine-kernel";
import { resolveContextualDeck } from "@b5/protocol";
import type { DeckRecipe, PracticeDeckSummary } from "@b5/protocol";
import type { CardDefinition, DeckList, MatchCommand } from "@b5/rules-api";
import { DEFAULT_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";

const catalog = catalogMap();
const publishedPrintings = new Map<string, CardDefinition>();
for (const entry of catalog.values()) {
  if (!entry.id.startsWith("published.")) continue;
  for (const printing of entry.printingIds) if (!publishedPrintings.has(printing)) publishedPrintings.set(printing, entry);
}
export type PublishedDeck = DeckRecipe & { id: string; ambassador: number; opening: number[] };
export interface DeckSource {
  get(id: string, pinned?: boolean): PublishedDeck | undefined;
  list(): PublishedDeck[];
  unavailableReason?(deck: PublishedDeck): string | null;
}
export const bundledDecks: DeckSource = {
  get: id => library.decks.find(deck => deck.id === id),
  list: () => library.decks,
};

/** Resolve only exact printing aliases. Unsupported cards are never replaced. */
export function practicePrinting(printingId: number): string {
  const id = `owner:${printingId}`;
  let card = catalog.get(id);
  if (card?.coverageByRuleset["published-original-v1"] === "normalized")
    card = publishedPrintings.get(id);
  if (!card || card.coverageByRuleset["published-original-v1"] !== "enabled")
    throw new Error(`Unsupported card: ${catalog.get(id)?.name ?? id}.`);
  return card.id;
}

export function loadDeck(id: string, opponentRaces: string[], source = bundledDecks, pinned = false) {
  const original = source.get(id, pinned);
  const saved = original ? resolveContextualDeck(original, opponentRaces) : undefined;
  if (!saved) throw new Error("This deck is no longer available. Refresh the deck choices and choose again.");
  const quantities = new Map<string, number>();
  for (const card of saved.cards) {
    const definitionId = practicePrinting(card.printingId);
    quantities.set(definitionId, (quantities.get(definitionId) ?? 0) + card.count);
  }
  const deck: DeckList = { factionRace: saved.race, cards: [...quantities].map(([definitionId, count]) => ({ definitionId, count })) };
  return { saved, deck, ambassador: practicePrinting(saved.ambassador), opening: saved.opening.map(practicePrinting),
    secondary: saved.secondaryAmbassador ? practicePrinting(saved.secondaryAmbassador) : undefined };
}

export function savedOpening(engine: Engine, seat: string, selected: ReturnType<typeof loadDeck>) {
  const cards = Object.values(engine.state.instances).filter(card => card.ownerSeat === seat && card.zone === "submitted");
  const used = new Set<string>();
  function pick(id: string) {
    const card = cards.find(card => card.definitionId === id && !used.has(card.id));
    if (!card) throw new Error(`An opening card is missing from ${selected.saved.title}.`);
    used.add(card.id);
    return card.id;
  }
  return { ambassadorId: pick(selected.ambassador), otherIds: selected.opening.map(pick),
    ...(selected.secondary ? { secondaryAmbassadorId: pick(selected.secondary) } : {}) };
}

export function createPracticeEngine(playerDeckId: string, computerDeckId: string, playerName = "Player", seed = 11,
  onCreate?: (engine: Engine, decks: ReturnType<typeof loadDeck>[]) => void, source = bundledDecks) {
  const race = (id: string) => source.get(id)?.race ?? "";
  const decks = [loadDeck(playerDeckId, [race(computerDeckId)], source), loadDeck(computerDeckId, [race(playerDeckId)], source)];
  if (decks[0]!.saved.race === decks[1]!.saved.race)
    throw new Error("Players must use different factions. Choose a deck from another faction.");
  const manifest = resolvePackages([...new Set([...DEFAULT_SELECTION, ...decks.flatMap(deck => deck.saved.requiredPackages)])], PRODUCT_REGISTRY,
    { cardSemanticsHash: "curated-practice-v1" });
  const setups = decks.map((deck, index) => ({ seatId: `seat-${index + 1}`, factionId: `practice-${index + 1}`, race: deck.saved.race,
    designations: deck.saved.designations, displayName: index === 0 ? playerName : `Computer · ${deck.saved.title}` }));
  const engine = new Engine(randomUUID(), manifest, setups, seed, { catalog });
  // Check the complete recipe before recording setup. Recording attaches before the real commands.
  if (onCreate && decks.some(deck => !bundledDecks.get(deck.saved.id))) {
    createPracticeEngine(playerDeckId, computerDeckId, playerName, seed, undefined, source);
  }
  onCreate?.(engine, decks);
  let serial = 0;
  const apply = (seat: string, kind: string, args: MatchCommand["args"] = {}) => {
    const result = engine.apply(seat, { matchId: engine.state.matchId, commandId: `practice-setup-${++serial}`, expectedVersion: engine.project(seat).version, kind, args });
    if (!result.ok) throw new Error(result.error?.message ?? "Could not set up this deck pairing.");
  };
  for (const [index, deck] of decks.entries()) {
    const error = engine.validateDeck(setups[index]!.seatId, deck.deck);
    if (error) throw new Error(`${deck.saved.title}: ${error}`);
  }
  for (const [index, deck] of decks.entries()) {
    const seat = setups[index]!.seatId;
    apply(seat, "acknowledge"); apply(seat, "submitDeck", { deck: deck.deck });
  }
  for (const [index, deck] of decks.entries()) {
    const seat = setups[index]!.seatId;
    const hand = engine.project(seat).hand;
    const used = new Set<string>();
    const select = (id: string) => {
      const card = hand.find(card => card.definitionId === id && !used.has(card.viewRef));
      if (!card) throw new Error(`The saved opening is unavailable for ${deck.saved.title}.`);
      used.add(card.viewRef); return card.viewRef;
    };
    apply(seat, "selectOpening", { ambassadorId: select(deck.ambassador), otherIds: deck.opening.map(select),
      ...(deck.secondary ? { secondaryAmbassadorId: select(deck.secondary) } : {}) });
  }
  return { engine, decks, setups };
}

let summaries: PracticeDeckSummary[] | undefined;
export function practiceDeckSummaries(source = bundledDecks): PracticeDeckSummary[] {
  if (source !== bundledDecks) return [...practiceDeckSummaries(),
    ...source.list().filter(deck => !bundledDecks.get(deck.id)).map(deck => ({
      ...summarizeDeck(deck), unavailableReason: source.unavailableReason?.(deck) ?? null,
    }))];
  return summaries ??= bundledDecks.list().map(deck => summarizeDeck(deck, true));
}

export function summarizeDeck(deck: PublishedDeck, checkPairing = false): PracticeDeckSummary {
    let unavailableReason: string | null = null;
    try { if (checkPairing) createPracticeEngine(deck.id, deck.race === "Human" ? "narn-war" : "human-diplomacy"); }
    catch (error) { unavailableReason = error instanceof Error ? error.message : "Deck unavailable."; }
    return { id: deck.id, title: deck.title, race: deck.race, description: deck.description,
      ambassadorPrintingId: deck.ambassador,
      secondaryAmbassadorPrintingId: deck.secondaryAmbassador,
      openingPrintingIds: [...deck.opening],
      contextualCards: deck.contextualCards,
      cards: deck.cards.map(card => ({ printingId: card.printingId, count: card.count })),
      cardCount: deck.cards.reduce((sum, card) => sum + card.count, 0),
      opening: [deck.ambassador, ...(deck.secondaryAmbassador ? [deck.secondaryAmbassador] : []), ...deck.opening]
        .map(id => catalog.get(`owner:${id}`)?.name ?? `Card ${id}`), unavailableReason };
}
