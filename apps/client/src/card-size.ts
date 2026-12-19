/** How large cards are drawn on the table and in hands, as a change in percent from the standard size; the player's own setting. */
export const CARD_SIZE_KEY = "b5.cards.size.v1";
export const CARD_SIZE_STEP = 10, CARD_SIZE_LIMIT = 50;

const valid = (value: number): number => Number.isFinite(value) ? Math.max(-CARD_SIZE_LIMIT, Math.min(CARD_SIZE_LIMIT, Math.round(value))) : 0;
function load(): number {
  try { return valid(Number(localStorage.getItem(CARD_SIZE_KEY) ?? 0)); } catch { return 0; } // no storage (tests, a blocked browser): the standard size
}
let current = load();
export function getCardSize(): number { return current; }
export function setCardSize(value: number): void {
  current = valid(value);
  try { localStorage.setItem(CARD_SIZE_KEY, String(current)); } catch { /* The current visit still keeps the choice. */ }
}
/** One step larger; after the largest it starts again from the smallest. */
export const nextCardSize = (value: number): number => value >= CARD_SIZE_LIMIT ? -CARD_SIZE_LIMIT : valid(value + CARD_SIZE_STEP);
export const cardSizeLabel = (value: number): string => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value)}%`;
export const cardSizeFactor = (): number => 1 + current / 100;
