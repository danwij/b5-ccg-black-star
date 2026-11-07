import { describe, expect, it } from "vitest";
import { auditComputerDecks } from "./computer-player-readiness";

describe("computer deck readiness", () => {
  it("validates complete setups and groups shared single-card blockers without substituting cards", () => {
    const audit = auditComputerDecks();
    expect(audit.decks.filter(deck => deck.status === "ready").map(deck => deck.deckId)).toEqual(expect.arrayContaining(["human-diplomacy", "minbari-fleets", "non-aligned-coalition", "human-home-politics", "narn-home-peace"]));
    expect(audit.decks.filter(deck => deck.status === "ready").map(deck => deck.deckId)).toEqual(expect.arrayContaining(["centauri-home-intrigue", "centauri-shadows", "minbari-home-warriors"]));
    expect(audit.singleCardCandidates.some(card => card.cardId === "owner:1253")).toBe(false);
    expect(audit.decks.find(deck => deck.deckId === "narn-war")?.status).toBe("ready");
    expect(audit.decks.filter(deck=>deck.status==="ready")).toHaveLength(11);
    expect(audit.singleCardCandidates).toEqual([]);
    expect(audit.decks.find(deck => deck.deckId === "psi-corps-control")?.status).toBe("ready");
    expect(audit.decks.filter(deck => deck.status === "ready").every(deck => !deck.missing.length && !deck.setupError)).toBe(true);
  });
});
