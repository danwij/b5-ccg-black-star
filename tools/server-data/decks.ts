import library from "../default-decks/seed.json";
import { catalogMap, ORDINARY_RACES } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import type { DeckRecipe, PracticeDeckSummary } from "@b5/protocol";
import type { CardDefinition } from "@b5/rules-api";
import { PHASE3_SELECTION, PRODUCT_REGISTRY } from "@b5/rules-original";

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

/** The server sets `unavailableReason` at startup, when it sets each deck up (`check_bundled_decks` in gateway.rs). */
export function summarizeDeck(deck: PublishedDeck): PracticeDeckSummary {
    return { id: deck.id, title: deck.title, race: deck.race, description: deck.description,
      ambassadorPrintingId: deck.ambassador,
      secondaryAmbassadorPrintingId: deck.secondaryAmbassador,
      openingPrintingIds: [...deck.opening],
      contextualCards: deck.contextualCards,
      cards: deck.cards.map(card => ({ printingId: card.printingId, count: card.count })),
      cardCount: deck.cards.reduce((sum, card) => sum + card.count, 0),
      opening: [deck.ambassador, ...(deck.secondaryAmbassador ? [deck.secondaryAmbassador] : []), ...deck.opening]
        .map(id => catalog.get(`owner:${id}`)?.name ?? `Card ${id}`), unavailableReason: null };
}

/** The printings a saved deck may use, and what the deck editor needs to know of each. */
export function deckCardOptions(knownPrintings: ReadonlySet<number>) {
  const cards: Array<{ printingId: number; race?: string; slots?: number; openingForbidden?: boolean; typeExempt?: boolean }> = [];
  for (const printingId of knownPrintings) {
    try {
      const definition = catalog.get(practicePrinting(printingId))!;
      const behavior = getBehavior(definition.behaviorRefsByRuleset["published-original-v1"]);
      cards.push({ printingId, ...(definition.startingAmbassador && {
        race: definition.printedRace ?? undefined, slots: 3 + (behavior?.character?.openingExtraCards ?? 0),
      }), openingForbidden: behavior?.event?.forbidOpening || behavior?.character?.characterPolicy === "sprach" || undefined,
      typeExempt: behavior?.contingency?.openingTypeExempt || undefined });
    } catch { /* Unsupported printings remain visible through the catalog. */ }
  }
  return { cards, races: ORDINARY_RACES, modules: PRODUCT_REGISTRY.filter(pkg => pkg.kind === "module" &&
    (PHASE3_SELECTION as readonly string[]).includes(pkg.id)).map(({ id, title }) => ({ id, title })) };
}
