import { describe, expect, it, vi } from "vitest";
import { resolveContextualDeck } from "@b5/protocol";
import library from "../../../tools/default-decks/seed.json";
import { createPracticeEngine, practiceDeckSummaries, practicePrinting } from "./practice-decks";
import { GameGateway } from "./gateway";
import { MemoryMatchStore } from "./store";
import { LegalPassAgent } from "@b5/engine-kernel";

// Board-development assertions require a reproducible shuffle, including after reconnect.
// Keep real session/match IDs; only the practice-game seed is fixed in this test module.
vi.mock("node:crypto", async importOriginal => ({
  ...await importOriginal<typeof import("node:crypto")>(),
  randomInt: () => 11,
}));

describe("real-deck practice", () => {
  it("rejects the same faction even with different saved decks before recording a match", async () => {
    const first = library.decks.find(deck => library.decks.some(other => other.id !== deck.id && other.race === deck.race))!;
    const second = library.decks.find(deck => deck.id !== first.id && deck.race === first.race)!;
    for (const computerDeckId of [first.id, second.id]) {
      const store = new MemoryMatchStore(), record = vi.fn(), gateway = new GameGateway(store, record);
      const { token } = gateway.openSession("Player");
      const result = await gateway.handle(token, { type: "createPractice", displayName: "Player", playerDeckId: first.id, computerDeckId });
      expect(result.direct).toContainEqual(expect.objectContaining({ type: "error", code: "practice", message: expect.stringContaining("different factions") }));
      expect(gateway.engineForSeat(token)).toBeNull();
      expect(store.matches.size).toBe(0);
      expect(record).not.toHaveBeenCalled();
    }
  });
  it("offers all saved decks and uses their exact lists and openings", () => {
    const summaries = practiceDeckSummaries();
    expect(summaries).toHaveLength(library.decks.length);
    expect(summaries.every(deck => deck.unavailableReason === null)).toBe(true);
    for (const saved of library.decks) {
      const summary = summaries.find(deck => deck.id === saved.id)!;
      expect(summary.ambassadorPrintingId).toBe(saved.ambassador);
      expect(summary.secondaryAmbassadorPrintingId).toBe(saved.secondaryAmbassador);
      expect(summary.openingPrintingIds).toEqual(saved.opening);
      expect(summary.cards).toEqual(saved.cards.map(({ printingId, count }) => ({ printingId, count })));
      expect(summary.cards.reduce((sum, card) => sum + card.count, 0)).toBe(summary.cardCount);
      const { engine } = createPracticeEngine(saved.id, saved.race === "Human" ? "narn-war" : "human-diplomacy");
      const cards = Object.values(engine.state.instances).filter(card => card.ownerSeat === "seat-1");
      expect(engine.state.status).toBe("playing");
      expect(cards).toHaveLength(saved.cards.reduce((sum, card) => sum + card.count, 0));
      for (const entry of resolveContextualDeck(saved, [saved.race === "Human" ? "Narn" : "Human"]).cards) expect(cards.filter(card => card.definitionId === practicePrinting(entry.printingId))).toHaveLength(entry.count);
      expect(cards.some(card => card.definitionId.startsWith("fixture."))).toBe(false);
      const own = engine.project("seat-1");
      // R1 v1.3b p. 8, Set Influence Tokens: players and all non-player forces start at four.
      expect(own.globals).toMatchObject({ babylon5Influence: 4, shadowInfluence: 4, vorlonInfluence: 4 });
      expect(own.factions.map(seat => seat.influenceRating)).toEqual([4, 4]);
      expect(own.cards.find(card => card.viewRef === own.factions[0]!.ambassadorViewRef)?.definitionId).toBe(practicePrinting(saved.ambassador));
      for (const id of saved.opening) expect(own.hand.some(card => card.definitionId === practicePrinting(id))).toBe(true);
    }
  });

  it("rejects unknown deck IDs without creating a partial match", async () => {
    const store = new MemoryMatchStore(), gateway = new GameGateway(store), { token } = gateway.openSession("Player");
    const result = await gateway.handle(token, { type: "createPractice", displayName: "Player", playerDeckId: "missing", computerDeckId: "narn-war" });
    expect(result.direct).toContainEqual(expect.objectContaining({ type: "error", code: "practice" }));
    expect(gateway.engineForSeat(token)).toBeNull(); expect(store.matches.size).toBe(0);
  });

  it.each([["human-diplomacy", "minbari-fleets"], ["narn-war", "human-diplomacy"]])("plays %s against the chosen %s computer deck and resumes", async (playerDeckId, computerDeckId) => {
    const store = new MemoryMatchStore();
    let gateway = new GameGateway(store);
    const { token } = gateway.openSession("Player");
    const created = await gateway.handle(token, { type: "createPractice", displayName: "Player", playerDeckId, computerDeckId });
    expect(created.direct.filter(message => message.type === "error")).toEqual([]);
    let engine = gateway.engineForSeat(token)!;
    const computer = library.decks.find(deck => deck.id === computerDeckId)!;
    expect(Object.values(engine.state.instances).filter(card => card.ownerSeat === "seat-2")).toHaveLength(60);
    expect(engine.project("seat-2").cards.some(card => card.definitionId === practicePrinting(computer.ambassador))).toBe(true);
    const manifest = engine.state.manifest.manifestHash;
    const agent = new LegalPassAgent();
    for (let step = 0; step < 45 && engine.state.status !== "finished"; step++) {
      const observation = engine.project("seat-1");
      expect(observation.pending?.youAreChooser).toBe(true);
      const choice = await agent.decide({ observation, decision: observation.pending?.decision ?? null, rememberedEvents: observation.log, budget: { maxSteps: 1, deadlineMs: 1000 } });
      const result = await gateway.handle(token, { type: "submitCommand", command: { ...choice.command, commandId: `human-${step}` } });
      expect(result.direct.filter(message => message.type === "error" || message.type === "commandResult" && !message.ok)).toEqual([]);
      const projection = result.projections.find(entry => entry.token === token)?.message;
      if (projection?.type !== "projection") throw new Error("Missing human projection");
      expect(projection.observation.cards.filter(card => card.controllerSeat === "seat-2" && card.zone === "hand").every(card => card.hidden && !card.definitionId)).toBe(true);
      if (step === 12) {
        const matchId = engine.state.matchId;
        gateway = new GameGateway(store);
        gateway.ensureSession(token, "Player");
        const resumed = await gateway.handle(token, { type: "requestSnapshot", matchId });
        expect(resumed.direct.filter(message => message.type === "error")).toEqual([]);
        engine = gateway.engineForSeat(token)!;
        expect(engine.state.manifest.manifestHash).toBe(manifest);
        expect((await store.load(matchId))?.seats?.find(seat => seat.controller === "computer")?.computerPolicy).toBe("heuristic");
      }
    }
    const computerBoard = engine.project("seat-2").cards.filter(card => card.controllerSeat === "seat-2" && ["support", "innerCircle", "agenda"].includes(card.zone));
    expect(computerBoard.length).toBeGreaterThan(1);
    expect(engine.state.turn).toBeGreaterThan(1);
  });
});
