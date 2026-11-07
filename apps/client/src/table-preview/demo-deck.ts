import library from "../../../../tools/default-decks/seed.json";

/** Catalog-only fixtures remain available for deterministic visual benchmarks. */

export interface DemoDeckFace {
  id: string;
  printingId: number;
  name: string;
  imageFile: string | null;
}

export const DEMO_DECK_SIZE = 24;

export interface ExistingPreviewDeck {
  id: string;
  title: string;
  race: string;
  ambassador: number;
  cards: readonly { printingId: number; count: number }[];
}

export interface SelectedPreviewDeck<T> {
  id: string;
  title: string;
  ambassador: number;
  faces: T[];
}

/** Choose distinct curated lists from different starting factions. */
export function randomPreviewDecks<T extends DemoDeckFace>(
  catalog: readonly T[],
  random: () => number = Math.random,
  decks: readonly ExistingPreviewDeck[] = library.decks,
): [SelectedPreviewDeck<T>, SelectedPreviewDeck<T>] {
  const faces = new Map(catalog.map(face => [face.printingId, face]));
  const available = decks.filter(deck => faces.has(deck.ambassador) && deck.cards.length > 0
    && deck.cards.every(card => Number.isInteger(card.count) && card.count > 0 && faces.has(card.printingId)));
  if (new Set(available.map(deck => deck.race)).size < 2) throw new Error("The 3D preview needs two existing decks from different factions with all their cards available in the catalog.");
  const first = available.splice(Math.floor(random() * available.length), 1)[0]!;
  const opponents = available.filter(deck => deck.race !== first.race);
  const second = opponents[Math.floor(random() * opponents.length)]!;
  const expand = (deck: ExistingPreviewDeck): SelectedPreviewDeck<T> => {
    const cards = deck.cards.flatMap(card => Array.from({ length: card.count }, () => faces.get(card.printingId)!));
    for (let index = cards.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [cards[index], cards[other]] = [cards[other]!, cards[index]!];
    }
    return { id: deck.id, title: deck.title, ambassador: deck.ambassador, faces: cards };
  };
  return [expand(first), expand(second)];
}

function byIdentity(a: DemoDeckFace, b: DemoDeckFace): number {
  const id = a.id.localeCompare(b.id);
  if (id !== 0) return id;
  return a.printingId - b.printingId;
}

/** Illustrated faces, stable-sorted. Cycles when fewer than `size` have artwork. */
export function buildDemoDeck<T extends DemoDeckFace>(faces: readonly T[], size = DEMO_DECK_SIZE): T[] {
  const illustrated = faces.filter((face) => face.imageFile).slice().sort(byIdentity);
  const source = illustrated.length > 0 ? illustrated : faces.slice().sort(byIdentity);
  if (source.length === 0 || size <= 0) return [];
  const deck: T[] = [];
  for (let index = 0; index < size; index += 1) {
    const face = source[index % source.length];
    if (face) deck.push(face);
  }
  return deck;
}

/**
 * Same deck as `buildDemoDeck`, with the last slot replaced by the first faceless
 * catalog entry when one exists, so the preview can show the missing-artwork face.
 */
export function demoDeckForPreview<T extends DemoDeckFace>(faces: readonly T[], size = DEMO_DECK_SIZE): T[] {
  const deck = buildDemoDeck(faces, size);
  const missing = faces.filter((face) => !face.imageFile).slice().sort(byIdentity)[0];
  if (deck.length > 0 && missing) deck[deck.length - 1] = missing;
  return deck;
}

/** A shifted copy of the illustrated deck so the far seat is not the same sequence. */
export function opponentDeckForPreview<T extends DemoDeckFace>(faces: readonly T[], size = DEMO_DECK_SIZE): T[] {
  const deck = buildDemoDeck(faces, size);
  if (deck.length === 0) return [];
  const shift = Math.min(7, deck.length - 1);
  return deck.map((_, index) => deck[(index + shift) % deck.length]!);
}
