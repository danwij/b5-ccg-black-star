import { expect, it } from "vitest";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { PracticeDeckSummary } from "@b5/protocol";
import { PracticeSetupScreen } from "./practice-setup-screen";

it("updates the full-deck preview, condition text and inspector when the opponent changes", () => {
  const base: PracticeDeckSummary = { id: "synthetic", title: "Conditional test deck", race: "Centauri", description: "Court",
    cardCount: 60, ambassadorPrintingId: 826, openingPrintingIds: [], opening: [], unavailableReason: null,
    cards: [{ printingId: 1303, count: 1 }], contextualCards: [{ printingId: 1303, name: "Security Fleet",
      opponentRace: "Centauri", fallbackPrintingId: 1071, fallbackName: "Patrol Fleet" }] };
  const screen = new PracticeSetupScreen({ onStart() {}, onBack() {}, onChange() {} });
  screen.setDecks([base, { ...base, id: "human-diplomacy", race: "Human", contextualCards: [] },
    { ...base, id: "londo", contextualCards: [] }]);
  Reflect.set(screen, "selected", [0, 1]);
  Reflect.set(screen, "deckBrowser", { side: 0, page: 0 });
  const patrol = { printingId: 1071, name: "Patrol Fleet" } as OwnerCardFace;
  const security = { printingId: 1303, name: "Security Fleet" } as OwnerCardFace;
  Reflect.set(screen, "catalog", [patrol, security]);
  expect(screen.contextualDeck(0)!.cards).toEqual([{ printingId: 1071, count: 1 }]);
  expect(screen.selectionDescription()).toContain("another Centauri starting faction");
  expect(screen.selectionDescription()).toContain("Using Patrol Fleet instead");
  Reflect.set(screen, "selected", [0, 2]);
  expect(screen.contextualDeck(0)!.cards).toEqual([{ printingId: 1303, count: 1 }]);
  expect(screen.selectionDescription()).toContain("Using Security Fleet.");
  expect(screen.inspectorNavigation(patrol)).toBeUndefined();
  expect(base.cards).toEqual([{ printingId: 1303, count: 1 }]);
});
