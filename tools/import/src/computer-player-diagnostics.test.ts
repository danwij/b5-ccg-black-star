import { catalogMap } from "@b5/card-catalog";
import { Engine, HeuristicAgent, LegalPassAgent, runSeatAgents } from "@b5/engine-kernel";
import type { MatchCommand } from "@b5/rules-api";
import { DEFAULT_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import { describe, expect, it, vi } from "vitest";
import { diagnoseComputerPlayer, summarizeTrace, type DecisionTrace } from "./computer-player-diagnostics";

vi.mock("./computer-player-smoke", () => ({
  createComputerSmokeMatch: (seed: number) => createDiagnosticMatch(seed),
}));

const seats = [
  { seatId: "human", race: "Human", factionId: "human-faction", displayName: "Human", designations: [] },
  { seatId: "narn", race: "Narn", factionId: "narn-faction", displayName: "Narn", designations: [] },
];

function createDiagnosticMatch(seed: number): Engine {
  const manifest = resolvePackages(DEFAULT_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "diagnostics-test" });
  const engine = new Engine("diagnostics-test", manifest, seats, seed, { catalog: catalogMap() });
  const shared = [
    "fixture.event.gain-one", "fixture.event.power", "fixture.event.boost", "fixture.event.spend-three",
    "fixture.event.strife", "fixture.event.cancel", "fixture.event.search", "fixture.event.babylon",
    "fixture.conflict.diplomacy", "fixture.conflict.military", "fixture.conflict.first",
    "fixture.aftermath.won", "fixture.aftermath.immediate",
  ];
  let serial = 0;
  const apply = (seat: string, kind: string, args: MatchCommand["args"] = {}) => {
    const result = engine.apply(seat, {
      matchId: engine.state.matchId, commandId: `setup-${++serial}`, expectedVersion: engine.state.version, kind, args,
    });
    if (!result.ok) throw new Error(result.error?.message ?? "Diagnostics fixture setup failed.");
  };
  const opening = seats.map(({ seatId, race }) => {
    const prefix = `fixture.${seatId}`;
    const ambassador = `${prefix}.ambassador`;
    const diplomat = `${prefix}.diplomat`;
    const fleet = `${prefix}.cruiser`;
    apply(seatId, "acknowledge");
    apply(seatId, "submitDeck", { deck: { factionRace: race, cards: [
      { definitionId: ambassador, count: 1 },
      ...[diplomat, fleet, ...shared].map(definitionId => ({ definitionId, count: 3 })),
    ] } });
    return { seatId, ambassador, otherCards: [diplomat, fleet, "fixture.event.gain-one"] };
  });
  for (const { seatId, ambassador, otherCards } of opening) {
    const hand = engine.project(seatId).hand;
    const ref = (id: string) => hand.find(card => card.definitionId === id)!.viewRef;
    apply(seatId, "selectOpening", { ambassadorId: ref(ambassador), otherIds: otherCards.map(ref) });
  }
  return engine;
}

async function runPlain(seed: number, limit: number, opponentPolicy: "pass" | "heuristic") {
  const engine = createDiagnosticMatch(seed);
  const policy = () => new HeuristicAgent(catalogMap().values());
  const run = await runSeatAgents(engine, {
    human: policy(), narn: opponentPolicy === "heuristic" ? policy() : new LegalPassAgent(),
  }, { maxSteps: 1, deadlineMs: 1000 }, limit);
  return { run, final: engine.project("human") };
}

function row(turn: number, influence = 10, power = 10): DecisionTrace {
  return { index: turn, turn, version: turn, decisionId: `d-${turn}`, kind: "action", prompt: "Act", selected: ["pass"], selectionMode: "fallback", accepted: true,
    ranked: [{ id: "pass", label: "Pass", score: 0, reason: "Preserve resources" }, { id: "activate:a", label: "Use a useful ability", score: -20, reason: "Unmodeled action: prefer passing" }],
    position: { influence, power, availableInfluence: 5, handCount: 4, deckCount: 20, hand: [], board: [], conflicts: [], globals: { babylon5Influence: 0, shadowInfluence: 0, vorlonInfluence: 0, shadowWar: false, isaExists: false, isaFounder: null, isaMembers: [] } },
  };
}

describe("computer-player diagnostics", () => {
  it("captures both seats' opening fleet options without changing play", async () => {
    const plain = await runPlain(7, 24, "heuristic");
    const traced = await diagnoseComputerPlayer(7, 24, "heuristic");
    expect(traced.failure).toBeUndefined();
    expect(traced.tacticalDecisions.every(row => ["human", "narn"].includes(row.seat))).toBe(true);
    const fleetSeats = traced.tacticalDecisions.filter(row =>
      row.options.some(option => option.id.startsWith("sponsor:") && option.sourceType === "fleet" && Number.isFinite(option.score)),
    ).map(row => row.seat);
    expect(new Set(fleetSeats)).toEqual(new Set(["human", "narn"]));
    expect(traced.tacticalDecisions.every(row => row.options.every(option => option.factors?.reachableReward !== undefined || option.id.startsWith("attack:") || option.id.startsWith("sponsor:") && option.sourceType === "fleet"))).toBe(true);
    expect(traced.run).toEqual(plain.run);
    expect(traced.final.factions).toEqual(plain.final.factions);
  });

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
    const plain = await runPlain(7, 24, opponentPolicy);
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
    expect(traced.run).toEqual(plain.run);
    expect(traced.final.turn).toBe(plain.final.turn);
    expect(traced.final.factions).toEqual(plain.final.factions);
    expect(traced.decisions.length).toBeGreaterThan(0);
    expect(traced.decisions.every(row => row.accepted && row.selected.every(id => row.ranked.some(option => option.id === id)))).toBe(true);
    expect(traced.decisions.every(row => row.position.hand.every(card => card.ownerSeat === "human"))).toBe(true);
    expect(traced.provenance.sourceHashes["packages/engine-kernel/src/heuristic-agent.ts"]).toMatch(/^[a-f0-9]{64}$/);
  });
});
