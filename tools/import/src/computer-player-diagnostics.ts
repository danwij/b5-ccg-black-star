import { realpathSync as cliRealpath } from "node:fs";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { catalogMap } from "@b5/card-catalog";
import { HeuristicAgent, LegalPassAgent, runSeatAgents, type ScoredAgentOption } from "@b5/engine-kernel";
import type { DecisionAgent, SeatObservation } from "@b5/rules-api";
import { createComputerSmokeMatch, type ComputerMatchOptions } from "./computer-player-smoke";

export interface DecisionTrace {
  index: number;
  turn: number;
  version: number;
  decisionId: string;
  kind: string;
  prompt: string;
  selected: string[];
  selectionMode: "ranked" | "fallback";
  ranked: Array<ScoredAgentOption & { label: string }>;
  accepted: boolean | null;
  error?: string;
  position: {
    influence: number; power: number; availableInfluence: number; handCount: number; deckCount: number;
    hand: SeatObservation["hand"]; board: SeatObservation["cards"];
    conflicts: SeatObservation["conflicts"]; globals: SeatObservation["globals"];
  };
}

/** Descriptive signals only: a legal offered alternative is not proof of a missed win. */
export function summarizeTrace(rows: DecisionTrace[]) {
  const turns = new Map<number, { turn: number; influence: number; power: number; handCount: number; deckCount: number }>();
  const ignored = new Map<string, { label: string; reason: string; count: number; firstTurn: number; lastTurn: number; exampleDecision: number }>();
  const actions: Record<string, number> = {};
  let fallback = 0;
  for (const row of rows) {
    if (row.accepted !== true) continue;
    turns.set(row.turn, { turn: row.turn, influence: row.position.influence, power: row.position.power, handCount: row.position.handCount, deckCount: row.position.deckCount });
    if (row.selectionMode === "fallback") fallback++;
    for (const id of row.selected) actions[id.split(":")[0]] = (actions[id.split(":")[0]] ?? 0) + 1;
    if (!row.selected.some(id => ["pass", "decline", "none"].includes(id))) continue;
    for (const option of row.ranked) {
      if (row.selected.includes(option.id) || !option.reason.startsWith("Unmodeled")) continue;
      const key = `${option.label}|${option.reason}`;
      const entry = ignored.get(key) ?? { label: option.label, reason: option.reason, count: 0, firstTurn: row.turn, lastTurn: row.turn, exampleDecision: row.index };
      entry.count++; entry.lastTurn = row.turn; ignored.set(key, entry);
    }
  }
  const samples = [...turns.values()];
  const stalls: Array<{ fromTurn: number; throughTurn: number; sampledTurns: number; influenceHigh: number; powerHigh: number }> = [];
  let influenceHigh = -Infinity, powerHigh = -Infinity, start = 0;
  const close = (end: number) => {
    if (end - start >= 5) stalls.push({ fromTurn: samples[start].turn, throughTurn: samples[end - 1].turn, sampledTurns: end - start, influenceHigh, powerHigh });
  };
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    if (sample.influence > influenceHigh || sample.power > powerHigh) {
      close(i); start = i + 1;
      influenceHigh = Math.max(influenceHigh, sample.influence); powerHigh = Math.max(powerHigh, sample.power);
    }
  }
  close(samples.length);
  return { acceptedHumanDecisions: rows.filter(row => row.accepted === true).length, rejectedHumanDecisions: rows.filter(row => row.accepted === false).length, fallbackDecisions: fallback, actions, samples, stalls, ignoredAlternatives: [...ignored.values()].sort((a, b) => b.count - a.count), interpretation: "Samples are the last pre-decision observation per observed turn, not settled victory checkpoints. Stalls mean five or more sampled turns without a new influence or power high. Ignored alternatives are investigation candidates, not proven missed wins." };
}

export async function diagnoseComputerPlayer(seed: number, limit: number, opponentPolicy: "pass" | "heuristic" = "pass", options: ComputerMatchOptions & { legacyProjection?: boolean; onTiming?: (event: Record<string, unknown>) => void; onProgress?: (progress: { decisions: number; turn: number; seat: string }) => void } = {}) {
  if (!Number.isInteger(seed) || !Number.isInteger(limit) || limit < 1) throw new Error("Use an integer seed and positive decision limit.");
  if (!["pass", "heuristic"].includes(opponentPolicy)) throw new Error("Opponent policy must be pass or heuristic.");
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const files = ["packages/rules-api/src/index.ts", "packages/engine-kernel/src/heuristic-agent.ts", "packages/engine-kernel/src/agents.ts", "packages/engine-kernel/src/engine.ts", "packages/engine-kernel/src/stats.ts", "packages/card-behaviors/src/index.ts", "packages/card-catalog/src/generated/owner-pool.json", "tools/default-decks/seed.json", "tools/import/src/computer-player-smoke.ts", "tools/import/src/computer-player-diagnostics.ts"];
  files.push("packages/card-behaviors/src/card-rules.v1.json");
  const provenance = { gitHead: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(), sourceHashes: Object.fromEntries(files.map(file => [file, createHash("sha256").update(readFileSync(resolve(root, file))).digest("hex")])) };
  const started = performance.now();
  options.onTiming?.({ phase: "setup-start", seed, limit, opponentPolicy, matchOptions: { opponentDeckId: options.opponentDeckId, reverseSeats: Boolean(options.reverseSeats) }, legacyProjection: Boolean(options.legacyProjection), provenance });
  const engine = createComputerSmokeMatch(seed, options);
  options.onTiming?.({ phase: "setup-end", durationMs: performance.now() - started, manifest: engine.state.manifest });
  const timings: Record<string, number[]> = { project: [], apply: [], controller: [] };
  const recordTiming = (phase: string, began: number, extra: Record<string, unknown> = {}) => {
    const durationMs = performance.now() - began;
    timings[phase].push(durationMs);
    options.onTiming?.({ phase, durationMs, turn: engine.state.turn, ...extra });
  };
  const policy = new HeuristicAgent(catalogMap().values());
  const opponent = opponentPolicy === "heuristic" ? new HeuristicAgent(catalogMap().values()) : new LegalPassAgent();
  const commandCounts: Record<string, { accepted: number; rejected: number }> = { human: { accepted: 0, rejected: 0 }, narn: { accepted: 0, rejected: 0 } };
  const rows: DecisionTrace[] = [];
  let pending: DecisionTrace | undefined;
  const agent: DecisionAgent = {
    agentType: policy.agentType, agentVersion: policy.agentVersion,
    async decide(input) {
      const ranked = policy.rank(input);
      const result = await policy.decide(input);
      const view = input.observation, own = view.factions.find(faction => faction.seatId === view.recipient)!;
      pending = {
        index: rows.length, turn: view.turn, version: view.version, decisionId: input.decision!.decisionId, kind: input.decision!.kind, prompt: input.decision!.prompt,
        selected: [...result.command.args.optionIds as string[]], selectionMode: ranked.some(option => option.score > 0) ? "ranked" : "fallback", accepted: null,
        ranked: ranked.map(option => ({ ...option, label: input.decision!.options.find(entry => entry.id === option.id)!.label })),
        position: structuredClone({ influence: own.influenceRating, power: own.power, availableInfluence: own.availableInfluence, handCount: view.hand.length, deckCount: view.deckCounts[view.recipient], hand: view.hand, board: view.cards.filter(card => card.controllerSeat === view.recipient), conflicts: view.conflicts, globals: view.globals }),
      };
      rows.push(pending);
      return result;
    },
  };
  const port = {
    get state() { return engine.state; },
    ...(options.legacyProjection ? {} : { decisionStamp: () => engine.decisionStamp(), projectEvents: (seat: string) => engine.projectEvents(seat) }),
    project: (seat: string) => { const began = performance.now(); try { return engine.project(seat); } finally { recordTiming("project", began, { seat }); } },
    apply: (seat: string, command: Parameters<typeof engine.apply>[1]) => {
      options.onTiming?.({ phase: "apply-start", seat, turn: engine.state.turn, version: engine.state.version, command });
      const began = performance.now();
      const result = engine.apply(seat, command);
      recordTiming("apply", began, { seat, version: engine.state.version, ok: result.ok });
      commandCounts[seat][result.ok ? "accepted" : "rejected"]++;
      const accepted = commandCounts.human.accepted + commandCounts.narn.accepted;
      if (result.ok && accepted % 25 === 0) {
        options.onProgress?.({ decisions: accepted, turn: engine.state.turn, seat });
        options.onTiming?.({ phase: "checkpoint", decisions: accepted, turn: engine.state.turn, elapsedMs: performance.now() - started, commandCounts: structuredClone(commandCounts), instances: Object.keys(engine.state.instances).length, conflicts: engine.state.conflicts.length, memory: process.memoryUsage() });
      }
      if (seat === "human" && pending) { pending.accepted = result.ok; pending.error = result.error?.message; pending = undefined; }
      return result;
    },
  };
  let run: Awaited<ReturnType<typeof runSeatAgents>> | undefined, failure: string | undefined;
  const tacticalDecisions: Array<{ seat: string; version: number; turn: number; selected: string[]; options: Array<ScoredAgentOption & { sourceType?: string; targetType?: string }> }> = [];
  const timedAgent = (agent: DecisionAgent): DecisionAgent => ({
    agentType: agent.agentType, agentVersion: agent.agentVersion,
    async decide(input) {
      const began = performance.now();
      try {
        const result = await agent.decide(input);
        const view = input.observation, cards = new Map([...view.cards, ...view.hand].map(card => [card.viewRef, card]));
        const ranked = (view.recipient === "human" ? policy : opponent instanceof HeuristicAgent ? opponent : undefined)?.rank(input) ?? [];
        const tactical = ranked.filter(option => option.factors?.reachableReward !== undefined || option.id.startsWith("attack:") ||
          option.id.startsWith("sponsor:") && cards.get(option.id.split(":")[1])?.primaryType === "fleet")
          .map(option => ({ ...option, sourceType: cards.get(option.id.split(":")[1])?.primaryType, targetType: cards.get(option.id.split(":")[2])?.primaryType }));
        if (tactical.length) {
          const row = { seat: view.recipient, version: view.version, turn: view.turn, selected: [...result.command.args.optionIds as string[]], options: tactical };
          tacticalDecisions.push(row);
          options.onTiming?.({ phase: "tactics", ...row });
        }
        return result;
      } finally { recordTiming("controller", began, { seat: input.observation.recipient }); }
    },
  });
  try { run = await runSeatAgents(port, { human: timedAgent(agent), narn: timedAgent(opponent) }, { maxSteps: 1, deadlineMs: 1000 }, limit); }
  catch (error) { failure = error instanceof Error ? error.message : String(error); }
  const final = engine.project("human");
  return {
    schemaVersion: 1, performance: { elapsedMs: performance.now() - started, timings: Object.fromEntries(Object.entries(timings).map(([phase, values]) => { const sorted = [...values].sort((a, b) => a - b); return [phase, { count: values.length, totalMs: values.reduce((a, b) => a + b, 0), medianMs: sorted[Math.floor(sorted.length / 2)] ?? 0, p95Ms: sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? 0, maxMs: sorted.at(-1) ?? 0 }]; })) }, opponentPolicy, opponent: { type: opponent.agentType, version: opponent.agentVersion }, commandCounts, privacy: "Private diagnostic artifact; full Human trace plus seat-authorized tactical choices from both seats. Never supply this combined artifact to a controller.", seed, limit, agent: { type: policy.agentType, version: policy.agentVersion },
    provenance,
    manifest: final.manifest, seatOrder: engine.state.factions.map(faction => faction.seatId), decks: ["human-diplomacy", options.opponentDeckId ?? `${opponentPolicy} synthetic Phase-2 Narn`], run, failure,
    final: { turn: final.turn, status: final.status, winners: final.winners, factions: final.factions, hand: final.hand, board: final.cards.filter(card => card.controllerSeat === "human"), log: final.log },
    summary: summarizeTrace(rows), decisions: rows, tacticalDecisions,
  };
}

if (process.argv[1] && cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))) {
  const seed = Number(process.argv[2] ?? 7), limit = Number(process.argv[3] ?? 200);
  const opponentPolicy = (process.argv[5] ?? "pass") as "pass" | "heuristic";
  const output = resolve(process.argv[4] ?? `tools/import/out/computer-diagnostics/seed-${seed}${opponentPolicy === "pass" ? "" : "-active"}.json`);
  mkdirSync(dirname(output), { recursive: true });
  const journal = `${output}.timing.jsonl`;
  writeFileSync(journal, "");
  const result = await diagnoseComputerPlayer(seed, limit, opponentPolicy, { legacyProjection: process.env.B5_LEGACY_PROJECTION === "1", onTiming: event => appendFileSync(journal, JSON.stringify(event) + "\n"), opponentDeckId: process.argv[6], reverseSeats: process.argv[7] === "reverse", onProgress: progress => console.error(JSON.stringify(progress)) });
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify({ output, run: result.run, failure: result.failure, finalTurn: result.final.turn, winners: result.final.winners, summary: result.summary }, null, 2));
  if (result.failure) process.exitCode = 1;
}
