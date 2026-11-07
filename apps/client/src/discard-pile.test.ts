import { describe, expect, it } from "vitest";
import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { discardCardLabel, layoutDiscardBrowser, publicDiscardPile } from "./discard-pile";

function card(viewRef: string, ownerSeat: string, name: string, extra: Partial<PublicCard> = {}): PublicCard {
  return {
    viewRef, ownerSeat, controllerSeat: ownerSeat, name, zone: "discard", primaryType: "character",
    marks: {}, rotated: false, neutralized: false, normalDamage: 0, severeDamage: 0, hidden: false, ...extra,
  };
}

function observation(cards: PublicCard[], piles?: SeatObservation["discardPiles"], counts?: Record<string, number>): SeatObservation {
  return {
    recipient: "seat-1",
    cards,
    factions: [
      { seatId: "seat-1", displayName: "You" },
      { seatId: "seat-2", displayName: "Narn" },
    ],
    discardCounts: counts ?? { "seat-1": cards.filter(entry => entry.ownerSeat === "seat-1" && !entry.hidden).length },
    discardPiles: piles,
  } as SeatObservation;
}

describe("public discard piles", () => {
  it("keeps a complete pile top to bottom", () => {
    const pile = publicDiscardPile(observation(
      [card("bottom", "seat-1", "Older"), card("top", "seat-1", "Newer")],
      { "seat-1": { topToBottom: ["top", "bottom"], complete: true } },
      { "seat-1": 2 },
    ), "seat-1");
    expect(pile.ordered).toBe(true);
    expect(pile.cards.map(entry => entry.viewRef)).toEqual(["top", "bottom"]);
    expect(discardCardLabel(pile, 0)).toBe("Top: Newer");
    expect(discardCardLabel(pile, 1)).toBe("Bottom: Older");
  });

  it("lists an incomplete pile by name and does not claim a top card", () => {
    const pile = publicDiscardPile(observation(
      [card("b", "seat-1", "Bravo"), card("a", "seat-1", "Alpha")],
      { "seat-1": { topToBottom: ["b"], complete: false } },
      { "seat-1": 2 },
    ), "seat-1");
    expect(pile.ordered).toBe(false);
    expect(pile.cards.map(entry => entry.name)).toEqual(["Alpha", "Bravo"]);
    expect(discardCardLabel(pile, 0)).toBe("Alpha");
    const browser = layoutDiscardBrowser(1200, 800, pile, "Your discard pile");
    expect(browser.note).toMatch(/not fully known/);
    expect(browser.rows.map(row => row.label)).toEqual(["Alpha", "Bravo"]);
    expect(browser.rows.every(row => row.y + row.h < browser.close.y)).toBe(true);
  });

  it("omits a hidden discard card", () => {
    const pile = publicDiscardPile(observation(
      [card("open", "seat-1", "Open"), card("secret", "seat-1", "Secret", { hidden: true })],
      { "seat-1": { topToBottom: ["open", "secret"], complete: true } },
      { "seat-1": 2 },
    ), "seat-1");
    expect(pile.ordered).toBe(false);
    expect(pile.cards.map(entry => entry.viewRef)).toEqual(["open"]);
    expect(pile.count).toBe(2);
  });

  it("shows a confirmed top above an unordered tail after a reconnect snapshot", () => {
    const saved = observation(
      [card("old", "seat-1", "Alpha"), card("new", "seat-1", "Zulu")],
      { "seat-1": { topToBottom: ["new"], complete: false, knownTopToBottom: ["new"] } },
      { "seat-1": 2 },
    );
    const pile = publicDiscardPile(JSON.parse(JSON.stringify(saved)), "seat-1");
    expect(pile.ordered).toBe(false);
    expect(pile.knownTopCount).toBe(1);
    expect(pile.cards.map(card => card.viewRef)).toEqual(["new", "old"]);
    const browser = layoutDiscardBrowser(1200, 800, pile, "Your discard pile");
    expect(browser.rows.map(row => row.label)).toEqual(["Top: Zulu", "Alpha"]);
    expect(browser.note).toContain("remaining cards");
    expect(browser.rows.every(row => !row.label.startsWith("Bottom:"))).toBe(true);
  });

  it("does not promote a card below a hidden or missing top to the top", () => {
    for (const first of ["hidden", "missing"]) {
      const pile = publicDiscardPile(observation(
        [card("hidden", "seat-1", "Secret", { hidden: true }), card("open", "seat-1", "Open")],
        { "seat-1": { topToBottom: [first, "open"], complete: false, knownTopToBottom: [first, "open"] } },
        { "seat-1": 2 },
      ), "seat-1");
      expect(pile.knownTopCount).toBe(0);
      expect(pile.cards.map(card => card.viewRef)).toEqual(["open"]);
      expect(discardCardLabel(pile, 0)).toBe("Open");
    }
  });

  it("pages a long pile without dropping cards", () => {
    const cards = Array.from({ length: 30 }, (_, index) => card(`c${index}`, "seat-1", `Card ${index}`));
    const pile = publicDiscardPile(observation(cards, {
      "seat-1": { topToBottom: cards.map(entry => entry.viewRef), complete: true },
    }, { "seat-1": 30 }), "seat-1");
    const first = layoutDiscardBrowser(390, 700, pile, "Your discard pile", 0);
    const last = layoutDiscardBrowser(390, 700, pile, "Your discard pile", 99);
    const seen = new Set<string>();
    for (let page = 0; page < first.pages; page += 1) {
      for (const row of layoutDiscardBrowser(390, 700, pile, "Your discard pile", page).rows) seen.add(row.viewRef ?? "");
    }
    expect(seen).toEqual(new Set(cards.map(entry => entry.viewRef)));
    expect(last.page).toBe(first.pages - 1);
    expect(first.rows[0]?.label).toBe("Top: Card 0");
    expect(last.rows.at(-1)?.label).toBe("Bottom: Card 29");
    expect(first.next).toBeDefined();
    expect(last.previous).toBeDefined();
  });
});
