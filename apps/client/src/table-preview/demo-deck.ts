/** Fixed, unshuffled slice of catalog faces for the visual demo. */

export interface DemoDeckFace {
  id: string;
  printingId: number;
  name: string;
  imageFile: string | null;
}

export const DEMO_DECK_SIZE = 24;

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
