import { describe, expect, it } from "vitest";
import { isEnabled, getCard } from "./cards";
import { PHASE2_HUMAN, PHASE2_NARN, phase2DeckDefinitionIds, phase2DuelDeck } from "./phase2-decks";

describe("Phase-2 duel decks", () => {
  it("only contains enabled fixture cards", () => {
    for (const race of ["Human", "Narn"] as const) {
      for (const id of phase2DeckDefinitionIds(race)) {
        const card = getCard(id);
        expect(card, id).toBeTruthy();
        expect(isEnabled(card!), id).toBe(true);
      }
    }
  });

  it("builds legal 45-card Human and Narn lists", () => {
    expect(PHASE2_HUMAN.cards.reduce((sum, entry) => sum + entry.count, 0)).toBe(45);
    expect(PHASE2_NARN.cards.reduce((sum, entry) => sum + entry.count, 0)).toBe(45);
    expect(PHASE2_HUMAN.factionRace).toBe("Human");
    expect(PHASE2_NARN.factionRace).toBe("Narn");
    for (const deck of [PHASE2_HUMAN, PHASE2_NARN]) {
      for (const entry of deck.cards) {
        expect(entry.count).toBeGreaterThan(0);
        expect(entry.count).toBeLessThanOrEqual(3);
        expect(isEnabled(getCard(entry.definitionId)!)).toBe(true);
      }
    }
  });

  it("rejects unsupported races", () => {
    expect(() => phase2DuelDeck("Minbari")).toThrow(/Phase-2/);
  });
});
