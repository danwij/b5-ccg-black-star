export interface ContextualCard {
  printingId: number;
  name: string;
  opponentRace: string;
  fallbackPrintingId: number;
  fallbackName: string;
}
export interface ContextualDeck {
  cards: Array<{ printingId: number; count: number; name?: string }>;
  contextualCards?: ContextualCard[];
}
export function resolveContextualDeck<T extends ContextualDeck>(deck: T, opponentRaces: readonly string[]): T;
export function contextualDeckNotes(deck: ContextualDeck, opponentRaces: readonly string[]): string;
