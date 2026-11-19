import { realpathSync as cliRealpath } from "node:fs";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, renameSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogMap } from "@b5/card-catalog";
import { BASELINE_PLAYER_ID, BUILTIN_COMPUTER_PLAYERS, createComputerPlayer, LearnedActionAgent, PLAYER_FEATURES, PLAYER_FEATURE_SCHEMA, runSeatAgents, validateComputerPlayer, type ActionTrainingSample, type ComputerPlayerDefinition } from "@b5/engine-kernel";
import type { DecisionAgent } from "@b5/rules-api";
import { createMultiplayerMatch, type MultiplayerCase } from "./computer-player-multiplayer";
import { CardMatchProfiler } from "./card-match-profile";
import { withNodeBudgetClock } from "./node-budget-clock";
// @ts-expect-error Standalone launcher deliberately has no TypeScript runtime dependency.
import { freezeComputerRun } from "./freeze-computer-run.mjs";

export interface TrainingConfig {
  schema: "b5.player-training.v1";
  trainSeeds: number[]; validationSeeds: number[]; heldOutSeeds: number[];
  lineups: string[][]; rotations: number[] | "all";
  limit: number; timeoutSeconds: number; exploration: number;
  budget: { maxSteps: number; deadlineMs: number };
  minimumCompletion?: number;
  /** Explicit built-in comparison/opponent policy; defaults to the preserved original. */
  baselinePlayerId?: string;
  /** Offline controlled-work equivalence only; production comparisons use wall time. */
  decisionClock?: "wall" | "node-budget";
}
interface Job { key: string; spec: MultiplayerCase; subject: string; split: "train" | "validation" | "held-out"; variant: "exploration" | "baseline" | "candidate" }
interface Run { schema: "b5.player-training-run.v1"; mode: "collect" | "evaluate"; config: TrainingConfig; player?: ComputerPlayerDefinition; sourceHash: string; frozenManifestHash: string; createdAt: string; jobs: Job[] }
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
function atomic(path: string, value: unknown) { const temp = path + ".tmp"; writeFileSync(temp, JSON.stringify(value, null, 2) + "\n"); renameSync(temp, path); }
export function validateTrainingConfig(c: TrainingConfig) {
  if (c.baselinePlayerId !== undefined && !BUILTIN_COMPUTER_PLAYERS.some(p=>p.id === c.baselinePlayerId)) throw new Error("Choose an installed built-in baseline player.");
  if (c.decisionClock !== undefined && !["wall","node-budget"].includes(c.decisionClock)) throw new Error("Invalid decision clock.");
  const seeds = [...c.trainSeeds ?? [], ...c.validationSeeds ?? [], ...c.heldOutSeeds ?? []];
  if (c.schema !== "b5.player-training.v1" || !c.trainSeeds?.length || !c.validationSeeds?.length || !c.heldOutSeeds?.length || seeds.some(s => !Number.isSafeInteger(s) || s < 1 || s > 0xffffffff) || new Set(seeds).size !== seeds.length) throw new Error("Use nonempty, unique, disjoint train/validation/held-out seeds.");
  if (!Array.isArray(c.lineups) || !c.lineups.length || c.lineups.some(l => !Array.isArray(l) || l.length < 2 || l.length > 8 || l.some(d => typeof d !== "string" || !d.trim()))) throw new Error("Use deck lineups of 2 through 8 players.");
  if (c.rotations !== "all" && (!Array.isArray(c.rotations) || !c.rotations.length || new Set(c.rotations).size !== c.rotations.length || c.rotations.some(r => !Number.isInteger(r) || r < 0 || c.lineups.some(l => r >= l.length)))) throw new Error('Use distinct rotations valid for every lineup, or "all" for every lineup-specific order.');
  if (!Number.isInteger(c.limit) || c.limit < 1 || c.limit > 10000 || !Number.isFinite(c.timeoutSeconds) || c.timeoutSeconds <= 0 || c.timeoutSeconds > 3600 || !Number.isFinite(c.exploration) || c.exploration <= 0 || c.exploration >= 1 || !Number.isInteger(c.budget?.maxSteps) || c.budget.maxSteps < 1 || !Number.isFinite(c.budget?.deadlineMs) || c.budget.deadlineMs <= 0) throw new Error("Invalid training bounds.");
  if (!Number.isFinite(c.minimumCompletion ?? .9) || (c.minimumCompletion ?? .9) <= 0 || (c.minimumCompletion ?? .9) > 1) throw new Error("Invalid minimum completion fraction.");
}
export function trainingJobs(c: TrainingConfig, mode: Run["mode"]): Job[] {
  validateTrainingConfig(c);
  const splits = mode === "collect" ? ["train", "validation"] as const : ["held-out"] as const;
  const jobs: Job[] = [];
  const maxPlayers = Math.max(...c.lineups.map(decks => decks.length));
  // Visit each lineup before advancing seats/orders, so a bounded run samples mixed table sizes early.
  for (const split of splits) for (const seed of split === "train" ? c.trainSeeds : split === "validation" ? c.validationSeeds : c.heldOutSeeds)
    for (let order = 0; order < (c.rotations === "all" ? maxPlayers : c.rotations.length); order++)
      for (let seat = 0; seat < maxPlayers; seat++) c.lineups.forEach((decks, lineup) => {
        const rotation = c.rotations === "all" ? order : c.rotations[order], subject = `seat-${seat + 1}`;
        if (rotation >= decks.length || seat >= decks.length) return;
        for (const variant of mode === "collect" ? ["exploration"] as const : ["baseline", "candidate"] as const)
          jobs.push({ key: `${split}-${seed}-${lineup}-${rotation}-${subject}-${variant}`, spec: { seed, decks, rotation }, subject, split, variant });
      });
  if (jobs.length > 10000) throw new Error("At most 10000 matches per run.");
  return jobs;
}
export function trainingLabel(finished: boolean, rejected: number, winners: readonly string[], seat: string): number | null {
  return !finished || rejected ? null : winners.length === 0 ? 0.5 : winners.includes(seat) ? winners.length > 1 ? 0.5 : 1 : 0;
}
export async function collectTrainingGame(job: Job, config: TrainingConfig, directory: string, run: Pick<Run, "player" | "sourceHash" | "frozenManifestHash">) {
  const profiler = new CardMatchProfiler(); await profiler.start();
  let engine: ReturnType<typeof createMultiplayerMatch> | undefined;
  const samples: ActionTrainingSample[] = [], trace = createHash("sha256");
  let accepted = 0, rejected = 0, changed = 0, eligible = 0;
  const checkpoint = () => process.send?.({ kind: "checkpoint", value: { accepted, rejected, memory: process.memoryUsage(), profile: profiler.checkpoint() } });
  const latencies: number[] = [], subjectLatencies:number[] = [], opponentLatencies:number[] = [];
  let status = "failed", error: string | undefined;
  try {
    const start = performance.now(); engine = createMultiplayerMatch(job.spec); profiler.record("setup", start);
    const project = engine.project.bind(engine), apply = engine.apply.bind(engine);
    engine.project = seat => { const t = performance.now(); try { return project(seat); } finally { profiler.record("project", t); } };
    engine.apply = (seat, command) => {
      const t = performance.now(), result = apply(seat, command);
      profiler.record("apply", t); result.ok ? accepted++ : rejected++;
      trace.update(JSON.stringify({ seat, command, ok: result.ok }));
      if ((accepted + rejected) % 25 === 0) checkpoint();
      return result;
    };
    const definitions = [...catalogMap().values()];
    const agents: Record<string, DecisionAgent> = {};
    for (const seat of engine.state.factions.map(f => f.seatId)) {
      let agent: DecisionAgent;
      if (seat === job.subject && job.variant === "exploration") agent = new LearnedActionAgent(definitions, {
        exploration: config.exploration, seed: Number.parseInt(hash(`${job.spec.seed}:${seat}:exploration`).slice(0, 8), 16), onSample: sample => samples.push(sample),
      });
      else if (seat === job.subject && job.variant === "candidate") agent = run.player!.policy === "learned-action-v1"
        ? new LearnedActionAgent(definitions, { model: run.player!.model, onSample: sample => { eligible++; if (sample.selected !== 0) changed++; } })
        : createComputerPlayer(run.player!, definitions);
      else agent = createComputerPlayer(BUILTIN_COMPUTER_PLAYERS.find(p=>p.id === (config.baselinePlayerId ?? BASELINE_PLAYER_ID))!, definitions);
      agents[seat] = { agentType: agent.agentType, agentVersion: agent.agentVersion, async decide(input) {
        const t = performance.now(); try { return await (config.decisionClock === "node-budget" ? withNodeBudgetClock(()=>agent.decide(input)) : agent.decide(input)); } finally { const elapsed = performance.now() - t; latencies.push(elapsed); (seat===job.subject?subjectLatencies:opponentLatencies).push(elapsed); profiler.record("decide", t); profiler.record(seat===job.subject?"decide-subject":"decide-opponent",t); }
      } };
    }
    status = (await runSeatAgents(engine, agents, config.budget, config.limit)).reason;
  } catch (cause) { error = String(cause); }
  const finished = engine?.state.status === "finished", winners = engine?.state.winners.map(w => w.seatId) ?? [];
  const label = trainingLabel(!!finished && status === "finished", rejected, winners, job.subject);
  const rows = label === null ? [] : samples.map(sample => ({ schema: "b5.action-training-row.v1", featureSchema: PLAYER_FEATURE_SCHEMA,
    match: job.key, seed: job.spec.seed, split: job.split, seat: sample.seat, version: sample.version,
    playerCount: job.spec.decks.length, decks: job.spec.decks, rotation: job.spec.rotation,
    features: sample.candidates[sample.selected].features, selected: sample.selected, propensity: sample.propensity, label }));
  const data = rows.map(row => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : "");
  writeFileSync(join(directory, job.key + ".jsonl"), data, { flag: "wx" });
  const verifyStart=performance.now();
  const stateHash=engine?hash(JSON.stringify(engine.snapshot())):undefined;
  const observationHashes=engine?Object.fromEntries(engine.state.factions.map(f=>[f.seatId,hash(JSON.stringify(engine!.project(f.seatId)))])):undefined;
  profiler.record("verify",verifyStart);
  const profile = await profiler.finish(join(directory, job.key + ".cpuprofile"));
  latencies.sort((a, b) => a - b);
  return { job, status, error, finished, winners, label, accepted, rejected, rows: rows.length, excludedSamples: label === null ? samples.length : 0,
    changed, eligible, stateHash, observationHashes, decisionTimings:{subjectMs:subjectLatencies,opponentMs:opponentLatencies}, commandHash: trace.digest("hex"), dataHash: hash(data), profile,
    latency: { calls: latencies.length, p50Ms: latencies[Math.max(0, Math.ceil(latencies.length * .5) - 1)] ?? 0, p95Ms: latencies[Math.max(0, Math.ceil(latencies.length * .95) - 1)] ?? 0, maxMs: latencies.at(-1) ?? 0 },
    provenance: { sourceHash: run.sourceHash, frozenManifestHash: run.frozenManifestHash, manifest: engine?.state.manifest, baseline: config.baselinePlayerId ?? BASELINE_PLAYER_ID } };
}
export function summarizeTrainingGames(games: any[]) {
  const counts = [...new Set<number>(games.flatMap(g => Array.isArray(g.job.spec?.decks) ? [g.job.spec.decks.length] : []))].sort((a, b) => a - b);
  return { ...summarizeTrainingGroup(games), byPlayerCount: Object.fromEntries(counts.map(count => [count,
    summarizeTrainingGroup(games.filter(g => g.job.spec?.decks?.length === count))])) };
}
function summarizeTrainingGroup(games: any[]) {
  const pairs: number[] = [];
  const blocks = new Map<number, number[]>();
  for (const candidate of games.filter(g => g.job.variant === "candidate")) {
    const baseline = games.find(g => g.job.key === candidate.job.key.replace(/candidate$/, "baseline"));
    if (candidate.label !== null && candidate.label !== undefined && baseline?.label !== null && baseline?.label !== undefined) {
      const gain = candidate.label - baseline.label; pairs.push(gain);
      const seed = candidate.job.spec?.seed ?? 0, block = blocks.get(seed) ?? []; block.push(gain); blocks.set(seed, block);
    }
  }
  const blockMeans = [...blocks.values()].map(values => values.reduce((n, x) => n + x, 0) / values.length);
  const mean = blockMeans.length ? blockMeans.reduce((n, x) => n + x, 0) / blockMeans.length : null;
  const se = blockMeans.length > 1 ? Math.sqrt(blockMeans.reduce((n, x) => n + (x - mean!) ** 2, 0) / (blockMeans.length - 1) / blockMeans.length) : null;
  return { evaluated: games.length, finished: games.filter(g => g.status === "finished").length,
    timeouts: games.filter(g => g.status === "wall-timeout").length, failures: games.filter(g => g.status === "failed").length,
    incomplete: games.filter(g => !["finished", "wall-timeout", "failed"].includes(g.status)).length,
    rejected: games.reduce((n, g) => n + (g.rejected ?? 0), 0), rows: games.reduce((n, g) => n + (g.rows ?? 0), 0),
    profiles: { complete: games.filter(g => g.profile?.status === "complete").length, partial: games.filter(g => g.profile?.status === "partial").length, failed: games.filter(g => g.profile?.status === "failed").length, missing: games.filter(g => !g.profile).length },
    completePairs: pairs.length, meanPairedOutcomeGain: pairs.length ? pairs.reduce((n, x) => n + x, 0) / pairs.length : null,
    seedBlocks: blockMeans.length, meanSeedBlockGain: mean, approximate95PercentInterval: se === null ? null : [mean! - 1.96 * se, mean! + 1.96 * se],
    variants: Object.fromEntries(["exploration", "baseline", "candidate"].map(variant => {
      const rows = games.filter(g => g.job.variant === variant), completed = rows.filter(g => g.label !== null && g.label !== undefined);
      return [variant, { games: rows.length, completed: completed.length, wins: completed.filter(g => g.label === 1).length, losses: completed.filter(g => g.label === 0).length, drawsOrShared: completed.filter(g => g.label === .5).length }];
    })),
    interpretation: "No automatic difficulty or promotion. Incomplete games/timeouts are not losses. Paired gains are descriptive; seed-group uncertainty and broader opponents are needed for a strength claim." };
}
async function supervise(directory: string, run: Run, source: string) {
  const deadline = process.env.B5_TRAINING_STOP_AT ? Date.parse(process.env.B5_TRAINING_STOP_AT) : Infinity;
  if (Number.isNaN(deadline)) throw new Error("Invalid B5_TRAINING_STOP_AT deadline.");
  const lock = join(directory, "run.lock");
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, "utf8"));
    let alive = true; try { process.kill(pid, 0); } catch (cause) { if ((cause as NodeJS.ErrnoException).code === "ESRCH") alive = false; }
    if (alive) throw new Error("Another training supervisor holds this directory lock.");
    unlinkSync(lock);
  }
  writeFileSync(lock, String(process.pid), { flag: "wx" });
  try {
  const games: any[] = [];
  let budgetStop: unknown;
  const persist = () => atomic(join(directory, "summary.json"), { schema: "b5.player-training-summary.v1", ...summarizeTrainingGames(games), planned: run.jobs.length, sourceHash: run.sourceHash, invocationDeadline: Number.isFinite(deadline) ? new Date(deadline).toISOString() : undefined, budgetStop, games });
  for (const job of run.jobs) {
    const resultPath = join(directory, job.key + ".json");
    if (existsSync(resultPath)) { games.push(JSON.parse(readFileSync(resultPath, "utf8"))); persist(); continue; }
    if (Date.now() >= deadline) { budgetStop = { status: "budget-stop", pendingJob: job.key }; persist(); process.exitCode = 2; return; }
    // An interrupted worker may have written its data/profile before its result. Retain it under a new attempt directory.
    const attempts = join(directory, job.key); mkdirSync(attempts, { recursive: true });
    const attempt = join(attempts, `attempt-${Date.now()}`); mkdirSync(attempt);
    const payload = join(attempt, "request.json"); atomic(payload, { job, config: run.config, run: { player: run.player, sourceHash: run.sourceHash, frozenManifestHash: run.frozenManifestHash } });
    let checkpoint: any, result: any, timedOut = false, stderr = "";
    const child = spawn(process.execPath, ["--max-old-space-size=1536", "--import", "tsx", join(source, "tools/import/src/train-computer-player.ts"), "--worker", payload, attempt], {
      cwd: source, windowsHide: true, stdio: ["ignore", "ignore", "pipe", "ipc"], env: { ...process.env, REPLAY_DB_PATH: join(directory, "replays.sqlite") },
    });
    let interrupted = false;
    const stop = () => { interrupted = true; child.kill(); }; process.once("SIGINT", stop); process.once("SIGTERM", stop);
    child.stderr?.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-8192); });
    child.on("message", (message: any) => { if (message.kind === "checkpoint") { checkpoint = message.value; appendFileSync(join(attempt,"resources.jsonl"), JSON.stringify(checkpoint)+"\n"); atomic(join(attempt, "checkpoint.json"), checkpoint); } else if (message.kind === "result") result = message.value; });
    const remaining = deadline - Date.now(), cappedByBudget = remaining <= run.config.timeoutSeconds * 1000;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, Math.max(1, Math.min(run.config.timeoutSeconds * 1000, remaining)));
    const code = await new Promise<number | null>(done => { child.once("error", cause => { stderr += String(cause); done(null); }); child.once("close", done); });
    clearTimeout(timer); process.removeListener("SIGINT", stop); process.removeListener("SIGTERM", stop);
    if (timedOut || code !== 0 || !result) result = { job, status: timedOut ? "wall-timeout" : "failed", label: null, finished: false, rows: 0, rejected: checkpoint?.rejected ?? 0, accepted: checkpoint?.accepted ?? 0, profile: checkpoint?.profile, stderr, interpretation: "No finalized CPU profile is guaranteed for a terminated worker; inspect its last resource checkpoint." };
    result.attempt = attempt;
    if (timedOut && cappedByBudget) {
      budgetStop = { ...result, status: "budget-stop", interpretation: "Time budget exhausted. The interrupted match is unlabeled and retryable; its CPU profile may be partial or missing." };
      atomic(join(attempt, "budget-stop.json"), budgetStop); persist(); process.exitCode = 2; return;
    }
    if (interrupted) { atomic(join(attempt, "interrupted.json"), result); throw new Error("Collection interrupted. Resume to retry this match; attempt artifacts are retained."); }
    atomic(resultPath, result); games.push(result); persist();
    console.log(JSON.stringify({ completed: games.length, planned: run.jobs.length, key: job.key, status: result.status, rows: result.rows }));
    if (code === null && !timedOut) throw new Error("Worker interrupted or failed; results retained. Resume to continue subsequent jobs.");
  }
  persist();
  } finally { unlinkSync(lock); }
}
async function start(mode: Run["mode"], configPath: string, output: string, playerPath?: string) {
  const config = JSON.parse(readFileSync(configPath, "utf8")) as TrainingConfig;
  const jobs = trainingJobs(config, mode), directory = resolve(output);
  const player = playerPath ? validateComputerPlayer(BUILTIN_COMPUTER_PLAYERS.find(p => p.id === playerPath) ?? JSON.parse(readFileSync(playerPath, "utf8"))) : undefined;
  if (mode === "evaluate" && !player) throw new Error("Evaluation needs a player ID or trained definition.");
  const used = player?.provenance?.fitSeeds as number[] | undefined;
  if (mode === "evaluate" && player?.policy === "learned-action-v1" && (!Array.isArray(used) || config.heldOutSeeds.some(seed => used.includes(seed)))) throw new Error("Held-out seeds overlap training/validation or model lineage is missing.");
  if (existsSync(directory)) throw new Error("Use a fresh output directory; resume explicitly to continue an existing run.");
  const source = freezeComputerRun(process.cwd(), join(directory, "source"));
  const frozenBytes = readFileSync(join(source, "frozen-run.json")), manifest = JSON.parse(frozenBytes.toString());
  const sourceHash = hash(JSON.stringify(manifest.files.map((f: any) => [f.path.replaceAll("\\", "/"), f.hash]).sort()));
  if (mode === "evaluate" && player?.policy === "learned-action-v1" && player.provenance?.sourceHash !== sourceHash) throw new Error("Candidate was fitted against different sources. Evaluate from its original frozen collection source or collect a compatible dataset.");
  const run: Run = { schema: "b5.player-training-run.v1", mode, config, player, jobs, sourceHash, frozenManifestHash: hash(frozenBytes), createdAt: new Date().toISOString() };
  atomic(join(directory, "run.json"), run);
  atomic(join(directory, "config.json"), config);
  writeFileSync(join(directory, "run.sha256"), hash(readFileSync(join(directory, "run.json"))));
  atomic(join(directory, "features.json"), { schema: PLAYER_FEATURE_SCHEMA, features: PLAYER_FEATURES });
  await supervise(directory, run, source);
}
if (process.argv[1] && cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))) {
  const [command, a, b, c] = process.argv.slice(2);
  if (command === "--worker") {
    const { job, config, run } = JSON.parse(readFileSync(a, "utf8"));
    const result = await collectTrainingGame(job, config, b, run);
    if (!process.send) throw new Error("Training worker requires IPC.");
    process.send({ kind: "result", value: result }, () => process.disconnect());
  } else if (command === "collect") await start("collect", a, b);
  else if (command === "evaluate") await start("evaluate", a, c, b);
  else if (command === "resume") {
    const directory = resolve(a), run = JSON.parse(readFileSync(join(directory, "run.json"), "utf8")) as Run;
    if (hash(readFileSync(join(directory, "run.json"))) !== readFileSync(join(directory, "run.sha256"), "utf8")) throw new Error("Run configuration changed. Use a new output directory.");
    const source = freezeComputerRun(process.cwd(), join(directory, "source"));
    await supervise(directory, run, source);
  } else throw new Error("Usage: collect config.json fresh-directory | evaluate config.json player.json fresh-directory | resume directory");
}
