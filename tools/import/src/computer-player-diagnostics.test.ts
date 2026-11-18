import { describe, expect, it } from "vitest";
import { diagnoseComputerPlayer, summarizeTrace, type DecisionTrace } from "./computer-player-diagnostics";
import { runComputerSmoke } from "./computer-player-smoke";

function row(turn: number, influence = 10, power = 10): DecisionTrace {
  return { index: turn, turn, version: turn, decisionId: `d-${turn}`, kind: "action", prompt: "Act", selected: ["pass"], selectionMode: "fallback", accepted: true,
    ranked: [{ id: "pass", label: "Pass", score: 0, reason: "Preserve resources" }, { id: "activate:a", label: "Use a useful ability", score: -20, reason: "Unmodeled action: prefer passing" }],
    position: { influence, power, availableInfluence: 5, handCount: 4, deckCount: 20, hand: [], board: [], conflicts: [], globals: { babylon5Influence: 0, shadowInfluence: 0, vorlonInfluence: 0, shadowWar: false, isaExists: false, isaFounder: null, isaMembers: [] } },
  };
}

describe("computer-player diagnostics", () => {
  it.each([{seed:43,limit:240,seat:"narn"},{seed:234,limit:160,seat:"human"}])("captures $seat fleet and scored tactical options without changing Minbari play, seed=$seed", async ({seed,limit,seat}) => {
    const options = { opponentDeckId: "minbari-fleets" };
    // Seed v11 changes draw/tempo. These two profiled fixtures jointly exercise
    // fleet telemetry from both authorized seats; neither assumes a fixed draw.
    const plain = await runComputerSmoke(seed, limit, "heuristic", "heuristic", options);
    const traced = await diagnoseComputerPlayer(seed, limit, "heuristic", options);
    expect(traced.failure).toBeUndefined();
    expect(traced.tacticalDecisions.every(row => ["human", "narn"].includes(row.seat))).toBe(true);
    expect(new Set(traced.tacticalDecisions.filter(row => row.options.some(option => option.sourceType === "fleet")).map(row => row.seat))).toContain(seat);
    expect(traced.tacticalDecisions.every(row => row.options.every(option => option.factors?.reachableReward !== undefined || option.id.startsWith("attack:") || option.id.startsWith("sponsor:") && option.sourceType === "fleet"))).toBe(true);
    expect(traced.run).toMatchObject({ decisions: plain.decisions, decisionKinds: plain.decisionKinds, reason: plain.reason });
    expect(traced.final.factions.map(faction => ({ seat: faction.seatId, influence: faction.influenceRating, power: faction.power }))).toEqual(plain.factions);
    // This case runs two complete matches. Seed43 profiling (2026-11-18)
    // measured31.5s isolated and64.7s with shared replay storage; allow suite contention.
    // Evidence: remaining-twenty-20261118b/seed43-profile-summary.json.
  }, 120000);

  it("counts stalled turns rather than repeated choices within a turn", () => {
    const rows = [row(1), ...Array.from({ length: 10 }, () => row(2)), row(3), row(4), row(5)];
    expect(summarizeTrace(rows).stalls).toEqual([]);
    rows.push(row(6));
    expect(summarizeTrace(rows).stalls).toEqual([{ fromTurn: 2, throughTurn: 6, sampledTurns: 5, influenceHigh: 10, powerHigh: 10 }]);
    rows.push(row(7, 11, 11));
    expect(summarizeTrace(rows).stalls).toHaveLength(1);
  });

  it("distinguishes rejected and unsubmitted decisions from accepted evidence", () => {
    const rejected = { ...row(7), accepted: false }, unsubmitted = { ...row(8), accepted: null };
    const summary = summarizeTrace([row(1), rejected, unsubmitted]);
    expect(summary.acceptedHumanDecisions).toBe(1);
    expect(summary.rejectedHumanDecisions).toBe(1);
    expect(summary.samples).toHaveLength(1);
    expect(summary.ignoredAlternatives[0].count).toBe(1);
  });

  it("records only ignored unmodeled alternatives when passing, not invented wins", () => {
    const chosen = row(1); chosen.selected = ["activate:a"];
    const summary = summarizeTrace([chosen, row(2), row(3)]);
    expect(summary.ignoredAlternatives[0]).toMatchObject({ count: 2, firstTurn: 2, lastTurn: 3, exampleDecision: 2 });
    expect(summary.interpretation).toContain("not proven missed wins");
  });

  it.each(["pass", "heuristic"] as const)("traces the real policy against %s without changing the seeded match", async (opponentPolicy) => {
    const plain = await runComputerSmoke(7, 24, "heuristic", opponentPolicy);
    const timingEvents: Array<Record<string, unknown>> = [];
    const traced = await diagnoseComputerPlayer(7, 24, opponentPolicy, { onTiming: event => timingEvents.push(event) });
    expect(timingEvents.filter(event => event.phase === "apply-start")).toHaveLength(24);
    expect(traced.performance.timings.project.count).toBe(24);
    expect(traced.performance.timings.apply.count).toBe(24);
    expect(traced.failure).toBeUndefined();
    expect(traced.opponentPolicy).toBe(opponentPolicy);
    expect(traced.commandCounts.human.rejected + traced.commandCounts.narn.rejected).toBe(0);
    expect(traced.commandCounts.human.accepted + traced.commandCounts.narn.accepted).toBe(24);
    if (opponentPolicy === "heuristic") expect(traced.final.factions.find(faction => faction.seatId === "narn")!.influenceRating).toBeGreaterThan(4);
    expect(traced.run).toMatchObject({ decisions: plain.decisions, decisionKinds: plain.decisionKinds, reason: plain.reason });
    expect(traced.final.turn).toBe(plain.turn);
    expect(traced.final.factions.map(faction => ({ seat: faction.seatId, influence: faction.influenceRating, power: faction.power }))).toEqual(plain.factions);
    expect(traced.decisions.length).toBeGreaterThan(0);
    expect(traced.decisions.every(row => row.accepted && row.selected.every(id => row.ranked.some(option => option.id === id)))).toBe(true);
    expect(traced.decisions.every(row => row.position.hand.every(card => card.ownerSeat === "human"))).toBe(true);
    expect(traced.provenance.sourceHashes["packages/engine-kernel/src/heuristic-agent.ts"]).toMatch(/^[a-f0-9]{64}$/);
  });
});
