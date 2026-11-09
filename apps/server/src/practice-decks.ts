import { randomUUID } from "node:crypto";
import library from "../../../tools/default-decks/seed.json";
import { catalogMap } from "@b5/card-catalog";
import { Engine } from "@b5/engine-kernel";
import { resolveContextualDeck } from "@b5/protocol";
import type { ContextualCard, PracticeDeckSummary } from "@b5/protocol";
import type { DeckList, MatchCommand } from "@b5/rules-api";
import { DEFAULT_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";

const catalog = catalogMap();
type SavedDeck = (typeof library.decks)[number] & { contextualCards?: ContextualCard[] };

/** Resolve only exact printing aliases. Unsupported cards are never replaced. */
export function practicePrinting(printingId: number): string {
  const id = `owner:${printingId}`;
  let card = catalog.get(id);
  if (card?.coverageByRuleset["published-original-v1"] === "normalized")
    card = [...catalog.values()].find(entry => entry.id.startsWith("published.") && entry.printingIds.includes(id));
  if (!card || card.coverageByRuleset["published-original-v1"] !== "enabled")
    throw new Error(`Unsupported card: ${catalog.get(id)?.name ?? id}.`);
  return card.id;
}

export function loadDeck(id: string, opponentRaces: string[]) {
  const original = library.decks.find(deck => deck.id === id);
  const saved = original ? resolveContextualDeck(original, opponentRaces) : undefined;
  if (!saved) throw new Error("Choose a deck from the practice library.");
  const deck: DeckList = { factionRace: saved.race, cards: saved.cards.map(card => ({ definitionId: practicePrinting(card.printingId), count: card.count })) };
  return { saved, deck, ambassador: practicePrinting(saved.ambassador), opening: saved.opening.map(practicePrinting),
    secondary: saved.secondaryAmbassador ? practicePrinting(saved.secondaryAmbassador) : undefined };
}

export function createPracticeEngine(playerDeckId: string, computerDeckId: string, playerName = "Player", seed = 11,
  onCreate?: (engine: Engine, decks: ReturnType<typeof loadDeck>[]) => void) {
  const race = (id: string) => library.decks.find(deck => deck.id === id)?.race ?? "";
  const decks = [loadDeck(playerDeckId, [race(computerDeckId)]), loadDeck(computerDeckId, [race(playerDeckId)])];
  if (decks[0]!.saved.race === decks[1]!.saved.race)
    throw new Error("Players must use different factions. Choose a deck from another faction.");
  const manifest = resolvePackages([...new Set([...DEFAULT_SELECTION, ...decks.flatMap(deck => deck.saved.requiredPackages)])], PRODUCT_REGISTRY,
    { cardSemanticsHash: "curated-practice-v1" });
  const setups = decks.map((deck, index) => ({ seatId: `seat-${index + 1}`, factionId: `practice-${index + 1}`, race: deck.saved.race,
    designations: deck.saved.designations, displayName: index === 0 ? playerName : `Computer · ${deck.saved.title}` }));
  const engine = new Engine(randomUUID(), manifest, setups, seed, { catalog });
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
export function practiceDeckSummaries(): PracticeDeckSummary[] {
  return summaries ??= library.decks.map((deck: SavedDeck) => {
    let unavailableReason: string | null = null;
    try { createPracticeEngine(deck.id, deck.race === "Human" ? "narn-war" : "human-diplomacy"); }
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
  });
}
