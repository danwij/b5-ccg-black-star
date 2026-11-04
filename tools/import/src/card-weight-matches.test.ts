import type { PublicCard } from "@b5/rules-api";
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cardActionSource, unmodeledScore, collectCardMatch, summarizeCardMatches, unplayedCardInvestigations, type CardMatchResult } from "./card-weight-matches";

describe("card evidence collection", () => {
  it("counts explicit and legacy unsupported scoring without mistaking modeled declines",()=>{
    expect(unmodeledScore({reason:"Preserve agendas with unmodeled effects or victory conditions"})).toBe(true);
    expect(unmodeledScore({reason:"Generic event decline",coverage:"unmodeled"})).toBe(true);
    expect(unmodeledScore({reason:"Unmodeled legacy text",coverage:"modeled"})).toBe(false);
    expect(unmodeledScore({reason:"No useful legal native plan"})).toBe(false);
  });
  it("attributes replacements to the incoming hand card, never a selected victim", () => {
    const old = { viewRef: "old", definitionId: "old-definition", zone: "innerCircle" } as PublicCard;
    const incoming = { viewRef: "new", definitionId: "new-definition", zone: "hand" } as PublicCard;
    const visible = new Map([[old.viewRef, old], [incoming.viewRef, incoming]]);
    expect(cardActionSource("replace:old:new", visible)).toBe(incoming);
    expect(cardActionSource("sponsor:new", visible)).toBe(incoming);
    expect(cardActionSource("declare-inspection:new:2", visible)).toBe(incoming);
    expect(cardActionSource("char-target:old", visible)).toBeUndefined();
    expect(cardActionSource("replace:old:missing", visible)).toBeUndefined();
  });

  it("counts direct entries as use without confusing searched-to-hand acquisitions with play", () => {
    const row = { seat: "seat-1", deck: "test", definitionId: "direct", name: "Direct", seenInHand: false,
      firstSeenTurn: 1, offeredDecisions: 0, selectedDecisions: 0, unmodeledDecisions: 0, positiveDecisions: 0,
      actions: { "search-play": 1 }, searchOfferedDecisions: 2, searchSelectedDecisions: 1, directPlayEntries: 1 };
    const game: CardMatchResult = { spec: {seed: 1, decks: ["test"], rotation: 0}, status: "finished", turn: 2,
      commands: 10, rejected: 0, winners: [], elapsedMs: 1, traceHash: "test", cards: [row,
        {...row, definitionId: "acquired", actions: {"search-hand": 1}, directPlayEntries: 0}] };
    const summary = summarizeCardMatches([game, game]);
    expect(summary.cards.find(c => c.definitionId === "direct")).toMatchObject({gamesUsed: 2, directPlayEntries: 2, searchSelectedDecisions: 2, seenInHand: false, handSelectedDecisions: undefined});
    expect(summary.cards.find(c => c.definitionId === "acquired")).toMatchObject({gamesUsed: 0, directPlayEntries: 0});
  });

  it("collects accepted card decisions from every seat without counting caps as outcomes", async () => {
    const spec = { seed: 1103, decks: ["human-diplomacy", "narn-war"], rotation: 0 };
    const result = await collectCardMatch(spec, 100);
    expect(result.status).toBe("decision-limit");
    expect(result.rejected).toBe(0);
    expect(new Set(result.cards.map(c => c.seat)).size).toBe(2);
    expect(result.cards.some(c => c.selectedDecisions > 0)).toBe(true);
    expect(result.cards.every(c => c.selectedDecisions <= c.offeredDecisions)).toBe(true);
    expect(result.cards.every(c => c.handTurns! <= result.turn)).toBe(true);
    expect(result.cards.some(c => c.handTurns! > 1)).toBe(true);
    const summary = summarizeCardMatches([result]);
    expect(summary.cards.every(c => c.completedGamesSeen === 0 && c.gamesWon === 0)).toBe(true);
    const completed: CardMatchResult = { ...result, status: "finished", winners: ["seat-1"] };
    const paired = summarizeCardMatches([result, completed]);
    expect(paired.cards.every(c => c.gamesSeen === 2 && c.completedGamesSeen === 1)).toBe(true);
    expect(paired.cards.filter(c => c.deck === "human-diplomacy").every(c => c.gamesWon === 1)).toBe(true);
    expect(paired.cards.filter(c => c.deck === "narn-war").every(c => c.gamesWon === 0)).toBe(true);
    expect(paired.cards.every(c => c.handMeasurementGames === 2)).toBe(true);
    for (const row of result.cards) expect(paired.cards.find(c => c.deck === row.deck && c.definitionId === row.definitionId)!.handTurns).toBe(row.handTurns! * 2);
  }, 30000);

  it("separates absent opportunities from unmodeled offers and avoids flagging recent draws", () => {
    const card = { seat: "seat-1", deck: "test", definitionId: "held", name: "Held", seenInHand: true, firstSeenTurn: 1,
      offeredDecisions: 10, selectedDecisions: 0, positiveDecisions: 0, unmodeledDecisions: 10, actions: {},
      handTurns: 6, handOfferedDecisions: 10, handSelectedDecisions: 0, handUnmodeledDecisions: 10 };
    const game: CardMatchResult = { spec: {seed: 1, decks: ["test"], rotation: 0}, status: "finished", turn: 6,
      commands: 10, rejected: 0, winners: [], elapsedMs: 1, traceHash: "test", cards: [card,
        {...card, definitionId: "blocked", handOfferedDecisions: 0, handUnmodeledDecisions: 0},
        {...card, definitionId: "recent", handTurns: 1}, {...card, definitionId: "played", handSelectedDecisions: 1}] };
    const flags = unplayedCardInvestigations([game]);
    expect(flags).toHaveLength(2);
    expect(flags.find(c => c.definitionId === "held")!.unmodeledOffers).toBe(10);
    expect(flags.find(c => c.definitionId === "blocked")!.gamesWithoutObservedOffer).toBe(1);
  });

  it("profiles by default, saves CPU samples, and preserves the unprofiled command trace", async () => {
    const folder = mkdtempSync(join(tmpdir(), "b5-card-profile-"));
    try {
      const spec = { seed: 1109, decks: ["human-diplomacy", "narn-war"], rotation: 0 };
      const rawProfilePath = join(folder, "match.cpuprofile");
      const profiled = await collectCardMatch(spec, 80, { rawProfilePath });
      const plain = await collectCardMatch(spec, 80, { profiling: false });
      expect(profiled.profile?.status).toBe("complete");
      expect(plain.profile).toBeUndefined();
      expect(profiled.traceHash).toBe(plain.traceHash);
      expect(profiled.cards).toEqual(plain.cards);
      expect(profiled.profile!.slowCommands).toHaveLength(20);
      expect(profiled.profile!.slowCommands![0].durationMs).toBe(profiled.profile!.phases.apply.maxMs);
      expect(profiled.profile!.slowCommands!.every(c => c.ordinal > 0 && c.ordinal <= profiled.commands)).toBe(true);
      expect(profiled.profile!.cpuProfileStartedMs).toBeGreaterThanOrEqual(0);
      expect(profiled.profile!.phases.apply.calls).toBe(profiled.commands);
      expect(profiled.profile!.phases.telemetryRank.calls).toBe(80);
      expect(profiled.profile!.phases.decide.calls).toBe(80);
      expect(profiled.profile!.cpuMs).toBeGreaterThan(0);
      expect(profiled.profile!.sampledPeakHeapBytes).toBeGreaterThan(0);
      expect(profiled.profile!.hotspots!.length).toBeGreaterThan(0);
      expect(JSON.parse(readFileSync(rawProfilePath, "utf8")).samples.length).toBeGreaterThan(0);
      const summary = summarizeCardMatches([profiled, plain, { ...plain, profile: { ...profiled.profile!, status: "partial" } }]);
      expect(summary.performance).toMatchObject({ measuredMatches: 2, unprofiledMatches: 1, complete: 1, partial: 1, failed: 0 });
    } finally { rmSync(folder, { recursive: true, force: true }); }
  }, 30000);
});
