import { describe, expect, it } from "vitest";
import { starterDeck } from "./decks";
import { ORDINARY_RACES, assertPlayableRace, normalizeDesignations } from "./races";

const PHASE3_PACKAGES = [
  "published-original-v1",
  "original-constructed",
  "sample-card-pool",
  "module-isa",
  "module-home-factions",
  "module-psi-corps",
  "module-drakh",
];

describe("Phase 3 ordinary races", () => {
  it("gates every ordinary race with a legal starter deck", () => {
    for (const race of ORDINARY_RACES) {
      expect(assertPlayableRace(race)).toBe(race);
      const deck = starterDeck(race);
      expect(deck.factionRace).toBe(race);
      expect(deck.cards.reduce((sum, card) => sum + card.count, 0)).toBeGreaterThanOrEqual(45);
    }
  });

  it("rejects non-ordinary races", () => {
    expect(() => assertPlayableRace("Shadow")).toThrow(/ordinary Phase-3/);
    expect(() => starterDeck("Shadow")).toThrow(/ordinary Phase-3/);
  });

  it("requires politics modules for designations", () => {
    expect(normalizeDesignations(["psi-corps", "home-faction"], PHASE3_PACKAGES)).toEqual(["psi-corps", "home-faction"]);
    expect(() => normalizeDesignations(["psi-corps"], ["published-original-v1"])).toThrow(/module-psi-corps/);
    expect(() => normalizeDesignations(["unknown"], PHASE3_PACKAGES)).toThrow(/Unknown designation/);
  });
});
