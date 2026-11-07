import type { PublicCard, SeatObservation } from "@b5/rules-api";

/**
 * R1 p.14 (Psi Corps v1.3b): discards are face-up beside the draw deck, and
 * players may examine each other's discard piles at any time.
 * A confirmed top prefix may sit above an unordered legacy tail.
 * Cards the projection marks hidden stay out of the list.
 */
export interface PublicDiscardPile {
  seatId: string;
  count: number;
  ordered: boolean;
  knownTopCount?: number;
  /** Known top cards first, then any unordered remainder by name. */
  cards: PublicCard[];
}

export interface DiscardPileView {
  seatId: string;
  title: string;
  examineLabel: string;
  ordered: boolean;
  knownTopCount?: number;
  count: number;
  cards: Array<{ viewRef: string; name: string }>;
}

export function publicDiscardPile(observation: SeatObservation, seatId: string): PublicDiscardPile {
  const inPile = observation.cards.filter((card) => card.zone === "discard" && card.ownerSeat === seatId);
  const visible = inPile.filter((card) => !card.hidden);
  const concealed = inPile.length - visible.length;
  const count = observation.discardCounts?.[seatId] ?? visible.length + concealed;
  const byRef = new Map(visible.map((card) => [card.viewRef, card]));
  const ledger = observation.discardPiles?.[seatId];
  const ordered = Boolean(
    ledger?.complete
    && concealed === 0
    && count === visible.length
    && ledger.topToBottom.length === visible.length
    && new Set(ledger.topToBottom).size === visible.length
    && ledger.topToBottom.every((id) => byRef.has(id)),
  );
  if (ordered && ledger) return { seatId, count, ordered: true, cards: ledger.topToBottom.map((id) => byRef.get(id)!) };
  const knownTop: PublicCard[] = [];
  for (const id of ledger?.knownTopToBottom ?? []) {
    const card = byRef.get(id);
    if (!card || knownTop.some(entry => entry.viewRef === id)) break;
    knownTop.push(card);
  }
  const knownRefs = new Set(knownTop.map(card => card.viewRef));
  const cards = visible.filter(card => !knownRefs.has(card.viewRef))
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "") || a.viewRef.localeCompare(b.viewRef));
  return { seatId, count, ordered: false, knownTopCount: knownTop.length, cards: [...knownTop, ...cards] };
}

export function discardPileViews(observation: SeatObservation): DiscardPileView[] {
  return observation.factions.map((seat) => {
    const pile = publicDiscardPile(observation, seat.seatId);
    const yours = seat.seatId === observation.recipient;
    return {
      seatId: seat.seatId,
      title: yours ? "Your discard pile" : `${seat.displayName}'s discard pile`,
      examineLabel: yours ? `Examine your discard (${pile.count})` : `Examine ${seat.displayName}'s discard (${pile.count})`,
      ordered: pile.ordered,
      knownTopCount: pile.knownTopCount,
      count: pile.count,
      cards: pile.cards.map((card) => ({ viewRef: card.viewRef, name: card.name ?? "Card" })),
    };
  });
}

export function discardCardLabel(pile: { ordered: boolean; knownTopCount?: number; cards: Array<{ name?: string }> }, index: number): string {
  const name = pile.cards[index]?.name ?? "Card";
  if (!pile.ordered && !(index === 0 && pile.knownTopCount)) return name;
  if (index === 0) return `Top: ${name}`;
  if (pile.cards.length > 1 && index === pile.cards.length - 1) return `Bottom: ${name}`;
  return name;
}

export function discardPileNote(pile: { ordered: boolean; knownTopCount?: number; count: number; cards: readonly unknown[] }): string {
  if (pile.count === 0) return "This discard pile is empty.";
  if (!pile.ordered) {
    if (pile.knownTopCount) return "Known top cards first. The remaining cards are listed by name; their order is unknown.";
    return pile.count > pile.cards.length
      ? "Some cards in this pile are not visible. Listed cards are names only, not pile order."
      : "These cards are in the discard pile. Their order is not fully known, so this list is not top to bottom.";
  }
  return "Top to bottom. Either player may examine this pile.";
}

export interface DiscardBrowserControl {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  viewRef?: string;
}

export function layoutDiscardBrowser(
  width: number,
  height: number,
  pile: PublicDiscardPile,
  title: string,
  page = 0,
): {
  panel: { x: number; y: number; w: number; h: number };
  title: string;
  note: string;
  page: number;
  pages: number;
  close: DiscardBrowserControl;
  rows: DiscardBrowserControl[];
  previous?: DiscardBrowserControl;
  next?: DiscardBrowserControl;
} {
  const panelW = Math.min(440, Math.max(280, width - 24));
  const panelH = Math.min(640, Math.max(280, height - 24));
  const panel = {
    x: Math.round((width - panelW) / 2),
    y: Math.round((height - panelH) / 2),
    w: panelW,
    h: panelH,
  };
  const close: DiscardBrowserControl = {
    id: "discard:close",
    label: "Close discard pile",
    x: panel.x + 12,
    y: panel.y + panelH - 56,
    w: panelW - 24,
    h: 40,
  };
  const listTop = panel.y + 132;
  const listBottom = close.y - 8;
  const rowH = 44;
  const rowGap = 6;
  const navH = pile.cards.length > 0 ? 40 : 0;
  const capacity = Math.max(1, Math.floor((listBottom - listTop - navH) / (rowH + rowGap)));
  const pages = Math.max(1, Math.ceil(pile.cards.length / capacity) || 1);
  const safePage = Math.max(0, Math.min(pages - 1, Math.floor(page)));
  const slice = pile.cards.slice(safePage * capacity, (safePage + 1) * capacity);
  const rows = slice.map((card, index) => {
    const absolute = safePage * capacity + index;
    return {
      id: `discard-card:${card.viewRef}`,
      label: discardCardLabel(pile, absolute),
      viewRef: card.viewRef,
      x: panel.x + 12,
      y: listTop + index * (rowH + rowGap),
      w: panelW - 24,
      h: rowH,
    };
  });
  const navY = listTop + capacity * (rowH + rowGap);
  const navW = Math.floor((panelW - 36) / 2);
  const previous = safePage > 0
    ? { id: "discard:page:prev", label: "Previous cards", x: panel.x + 12, y: navY, w: navW, h: 36 }
    : undefined;
  const next = safePage + 1 < pages
    ? { id: "discard:page:next", label: "Next cards", x: panel.x + panelW - 12 - navW, y: navY, w: navW, h: 36 }
    : undefined;
  return { panel, title, note: discardPileNote(pile), page: safePage, pages, close, rows, previous, next };
}
