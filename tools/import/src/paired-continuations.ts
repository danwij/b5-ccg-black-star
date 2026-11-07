import { resolveContextualDeck } from "@b5/protocol";
import { realpathSync as cliRealpath } from "node:fs";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, unlinkSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { catalogMap } from "@b5/card-catalog";
import { actionCandidates, continuationBoundaryProblem, sampleContinuation, runSeatAgents, createComputerPlayer, BUILTIN_COMPUTER_PLAYERS, checkInvariants, PLAYER_FEATURES, PLAYER_FEATURE_SCHEMA, type ContinuationPosition } from "@b5/engine-kernel";
import { HeuristicAgent } from "../../../packages/engine-kernel/src/player-versions/heuristic-0.65.0/heuristic-agent";
import type { DeckList, DecisionAgent } from "@b5/rules-api";
import { createMultiplayerMatch } from "./computer-player-multiplayer";
import { playablePrinting } from "./computer-player-smoke";
import { CardMatchProfiler } from "./card-match-profile";
// @ts-expect-error Standalone freezer has no TS dependency.
import { freezeComputerRun } from "./freeze-computer-run.mjs";

export interface PairedConfig {
  schema: "b5.paired-continuations.v1"; trainSeeds: number[]; validationSeeds: number[]; heldOutSeeds: number[];
  lineups: string[][]; trainPositions: number; validationPositions: number; positionsPerGame: number;
  samples: number; rolloutLimit: number; timeoutSeconds: number; minutes: number; id: string;
}
interface Position extends ContinuationPosition { key: string; seed: number; split: "train" | "validation"; candidates: Array<{ id: string; features: number[] }> }
const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const put = (path: string, value: unknown) => {
  writeFileSync(path + ".tmp", JSON.stringify(value, null, 2) + "\n");
  // Windows readers/indexers can briefly hold the destination without delete sharing.
  for (let attempt = 0; ; attempt++) {
    try { renameSync(path + ".tmp", path); return; }
    catch (cause) {
      if (attempt >= 40 || !["EPERM", "EACCES", "EBUSY"].includes((cause as NodeJS.ErrnoException).code ?? "")) throw cause;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
};
export function validatePairedConfig(c: PairedConfig) {
  const seeds = [...c.trainSeeds, ...c.validationSeeds, ...c.heldOutSeeds];
  if (c.schema !== "b5.paired-continuations.v1" || !c.trainSeeds.length || !c.validationSeeds.length || !c.heldOutSeeds.length || new Set(seeds).size !== seeds.length || seeds.some(s => !Number.isInteger(s) || s < 1 || s > 0xffffffff)) throw new Error("Use fresh disjoint seed groups.");
  if (!c.lineups.length || c.lineups.some(l => l.length !== 2) || ![c.trainPositions, c.validationPositions, c.positionsPerGame, c.samples, c.rolloutLimit].every(n => Number.isInteger(n) && n > 0) || c.trainPositions > 100 || c.validationPositions > 40 || c.samples > 8 || c.rolloutLimit > 10000 || !(c.timeoutSeconds > 0 && c.timeoutSeconds <= 600) || !(c.minutes > 0 && c.minutes <= 240) || !/^[a-z0-9][a-z0-9._-]{0,58}$/.test(c.id)) throw new Error("Invalid bounded paired experiment.");
}
function publicDecks(decks: string[]): Record<string, DeckList> {
  const library = json(fileURLToPath(new URL("../../default-decks/seed.json", import.meta.url)));
  return Object.fromEntries(decks.map((id, index) => {
    const original = library.decks.find((d: { id: string }) => d.id === id);
    const saved = original ? resolveContextualDeck(original, decks.filter((_, other) => other !== index).map(other => library.decks.find((d: { id: string }) => d.id === other)?.race ?? "")) : undefined; if (!saved) throw new Error("Unknown disclosed preset.");
    return [`seat-${index + 1}`, { factionRace: saved.race, cards: saved.cards.map((c: { printingId: number; count: number }) => ({ definitionId: playablePrinting(`owner:${c.printingId}`), count: c.count })) }];
  }));
}
async function worker(payload: any, directory: string) {
  const profile = new CardMatchProfiler(); await profile.start();
  const catalog = catalogMap(), traces = createHash("sha256");
  let accepted = 0, rejected = 0, status = "failed", error: string | undefined, winners: string[] = [];
  const selected: string[] = [], skipped: Record<string, number> = {};
  const attach = (engine: import("@b5/engine-kernel").Engine) => {
    const project = engine.project.bind(engine), apply = engine.apply.bind(engine);
    engine.project = seat => { const t = performance.now(); try { return project(seat); } finally { profile.record("project", t); } };
    engine.apply = (seat, command) => {
      const t = performance.now(); const result = apply(seat, command); profile.record("apply", t);
      result.ok ? accepted++ : rejected++; traces.update(JSON.stringify({ seat, command, ok: result.ok }));
      if ((accepted + rejected) % 25 === 0) process.send?.({ kind: "checkpoint", value: { accepted, rejected, profile: profile.checkpoint() } });
      return result;
    };
  };
  try {
    if (payload.kind === "collect") {
      const { config: c, seed, decks, split } = payload, priors = publicDecks(decks), t = performance.now();
      const engine = createMultiplayerMatch({ seed, decks, rotation: 0 }); profile.record("setup", t); attach(engine);
      let last = -10; const perSeat: Record<string, number> = {};
      const agents = Object.fromEntries(engine.state.factions.map(f => {
        const policy = new HeuristicAgent(catalog.values());
        const agent: DecisionAgent = { agentType: policy.agentType, agentVersion: policy.agentVersion, async decide(input) {
          if (selected.length >= c.positionsPerGame || engine.state.turn > 4) throw new Error("collection-boundary");
          const start = performance.now();
          try {
            const { original, candidates } = await actionCandidates(policy, input);
            if (candidates.length === 2 && accepted - last >= 2 && (perSeat[f.seatId] ?? 0) < Math.ceil(c.positionsPerGame / 2)) {
              try {
                const issue = continuationBoundaryProblem(engine, f.seatId); if (issue) throw new Error(issue);
                const key = `${split}-${seed}-${f.seatId}-${input.observation.version}`;
                const position: Position = { schema: "b5.continuation-position.v1", key, seed, split, observation: { ...input.observation, log: [] }, publicState: engine.exportPublicReconstruction(f.seatId), publicDecks: priors, candidates };
                const sample = sampleContinuation(position, catalog.values(), 1234567);
                const problems = checkInvariants(sample.state); if (problems.length) throw new Error(`Sample invariant: ${problems[0]}`);
                put(join(directory, key + ".position.json"), position); selected.push(key); last = accepted; perSeat[f.seatId] = (perSeat[f.seatId] ?? 0) + 1;
              } catch (cause) { const reason = String(cause); skipped[reason] = (skipped[reason] ?? 0) + 1; }
            }
            return original;
          } finally { profile.record("decide-and-capture", start); }
        } };
        return [f.seatId, agent];
      }));
      try { status = (await runSeatAgents(engine, agents, { maxSteps: 1, deadlineMs: 10000 }, 150)).reason; }
      catch (cause) { if (String(cause).includes("collection-boundary")) status = "collection-boundary"; else throw cause; }
    } else {
      const position = json(payload.position) as Position, start = performance.now();
      const engine = sampleContinuation(position, catalog.values(), payload.sampleSeed); profile.record("sample", start); attach(engine);
      const rootHash = hash(JSON.stringify(engine.snapshot()));
      const seat = position.observation.recipient, option = position.candidates[payload.branch].id;
      const result = engine.apply(seat, { matchId: engine.state.matchId, commandId: "paired-first-action", expectedVersion: engine.state.version, kind: "submitChoice", args: { decisionId: engine.state.pending!.decisionId, optionIds: [option] } });
      if (!result.ok) throw new Error(`Forced action rejected: ${result.error?.message}`);
      const agents = Object.fromEntries(engine.state.factions.map(f => [f.seatId, createComputerPlayer(BUILTIN_COMPUTER_PLAYERS[0], catalog.values())]));
      status = (await runSeatAgents(engine, agents, { maxSteps: 1, deadlineMs: 10000 }, payload.config.rolloutLimit)).reason;
      winners = engine.state.winners.map(w => w.seatId);
      const value = status === "finished" && !rejected ? winners.length === 0 ? .5 : winners.includes(seat) ? winners.length > 1 ? .5 : 1 : 0 : null;
      const finishedProfile = await profile.finish(join(directory, "cpu.cpuprofile"));
      return { status, accepted, rejected, winners, value, rootHash, position: position.key, branch: payload.branch, sampleSeed: payload.sampleSeed, profile: finishedProfile, traceHash: traces.digest("hex") };
    }
  } catch (cause) { error = String(cause); }
  return { status, error, accepted, rejected, selected, skipped, profile: await profile.finish(join(directory, "cpu.cpuprofile")), traceHash: traces.digest("hex") };
}
export async function execute(source: string, output: string, key: string, payload: unknown, timeoutSeconds: number, deadline: number) {
  const container = join(output, key), resultPath = join(container, "result.json");
  if (existsSync(resultPath)) {
    const result = json(resultPath);
    if (!(process.argv.includes("--retry-timeouts") && result.status === "wall-timeout")) return { ...result, directory: result.directory ?? container };
    if (Date.now() >= deadline) throw new Error("Experiment time budget exhausted.");
    // Preserve the original result and partial profile; retry in a fresh attempt directory.
    renameSync(resultPath, join(container, `result-before-retry-${Date.now()}.json`));
  }
  if (Date.now() >= deadline) throw new Error("Experiment time budget exhausted.");
  mkdirSync(container, { recursive: true }); const directory = join(container, `attempt-${Date.now()}`); mkdirSync(directory); put(join(directory, "request.json"), payload);
  let checkpoint: any, result: any, stderr = "", timedOut = false;
  const child = spawn(process.execPath, ["--max-old-space-size=1536", "--import", "tsx", join(source, "tools/import/src/paired-continuations.ts"), "--worker", join(directory, "request.json"), directory], { cwd: source, windowsHide: true, stdio: ["ignore", "ignore", "pipe", "ipc"], env: { ...process.env, REPLAY_DB_PATH: join(output, "replays.sqlite") } });
  let interrupted = false;
  const stop = () => { interrupted = true; child.kill(); }; process.once("SIGINT", stop); process.once("SIGTERM", stop);
  child.stderr?.on("data", data => { stderr = (stderr + data.toString()).slice(-8192); });
  child.on("message", (message: any) => { if (message.kind === "checkpoint") { checkpoint = message.value; put(join(directory, "checkpoint.json"), checkpoint); } else if (message.kind === "result") result = message.value; });
  const timer = setTimeout(() => { timedOut = true; child.kill(); }, Math.max(1, Math.min(timeoutSeconds * 1000, deadline - Date.now())));
  const code = await new Promise<number | null>(done => { child.once("error", error => { stderr += String(error); done(null); }); child.once("close", done); }); clearTimeout(timer); process.removeListener("SIGINT", stop); process.removeListener("SIGTERM", stop);
  if (timedOut || code !== 0 || !result) result = { status: timedOut ? "wall-timeout" : "failed", value: null, profile: checkpoint?.profile, checkpoint, stderr, interpretation: "A terminated worker may have only partial timing/resource checkpoints, not a finalized CPU profile." };
  if (interrupted) { put(join(directory, "interrupted.json"), result); throw new Error("Interrupted; resume to retry this worker. Original attempt retained."); }
  result.directory = directory; put(resultPath, result); return result;
}
async function run(configPath: string, output: string, resume = false, collectOnly = false) {
  const directory = resolve(output), config = json(configPath) as PairedConfig; validatePairedConfig(config);
  if (!resume && existsSync(directory)) throw new Error("Use a fresh experiment directory.");
  if (!existsSync(directory)) mkdirSync(directory, { recursive: true });
  const lock = join(directory, "run.lock");
  if (existsSync(lock)) { const pid = Number(readFileSync(lock, "utf8")); let alive = true; try { process.kill(pid, 0); } catch (cause) { if ((cause as NodeJS.ErrnoException).code === "ESRCH") alive = false; } if (alive) throw new Error("Another paired experiment holds this directory lock."); unlinkSync(lock); }
  writeFileSync(lock, String(process.pid), { flag: "wx" });
  try {
  const source = freezeComputerRun(process.cwd(), join(directory, "source"));
  const manifest = readFileSync(join(source, "frozen-run.json")), frozen = JSON.parse(manifest.toString());
  const sourceHash = hash(JSON.stringify(frozen.files.map((f: any) => [f.path.replaceAll("\\", "/"), f.hash]).sort()));
  const runPath = join(directory, "run.json"), configHash = hash(JSON.stringify(config));
  const record = existsSync(runPath) ? json(runPath) : { schema: "b5.paired-experiment.v1", config, configHash, sourceHash, frozenManifestHash: hash(manifest), startedAt: new Date().toISOString(), stopAt: new Date(Date.now() + config.minutes * 60000).toISOString() };
  if (record.configHash !== configHash || record.sourceHash !== sourceHash) throw new Error("Experiment sources or configuration changed.");
  put(runPath, record);
  put(join(directory, "features.json"), { schema: PLAYER_FEATURE_SCHEMA, features: PLAYER_FEATURES });
  const deadline = Date.parse(process.env.B5_TRAINING_STOP_AT ?? record.stopAt);
  if (!Number.isFinite(deadline) || deadline <= Date.now()) throw new Error("Supply a future B5_TRAINING_STOP_AT deadline to resume an expired experiment.");
  const invocation = join(directory, `invocation-${Date.now()}`); mkdirSync(invocation);
  for (const name of ["summary.json", "pairs.json"]) if (existsSync(join(directory, name))) writeFileSync(join(invocation, name), readFileSync(join(directory, name)));
  put(join(invocation, "resume.json"), { startedAt: new Date().toISOString(), originalStopAt: record.stopAt, stopAt: new Date(deadline).toISOString(), retryTimeouts: process.argv.includes("--retry-timeouts"), supervisorHash: hash(readFileSync(fileURLToPath(import.meta.url))), sourceHash, configHash });
  writeFileSync(join(invocation, "paired-continuations.ts"), readFileSync(fileURLToPath(import.meta.url)));
  const positions: any[] = [], results: any[] = [], signatures = new Set<string>();
  const persist = (status = "running", error?: string) => put(join(directory, "summary.json"), { schema: "b5.paired-summary.v1", status, error, sourceHash, config, positions, results, profiles: { complete: results.filter(r => r.profile?.status === "complete").length, partial: results.filter(r => r.profile?.status === "partial").length, missing: results.filter(r => !r.profile).length, failed: results.filter(r => r.profile?.status === "failed").length }, updatedAt: new Date().toISOString() });
  try {
    for (const split of ["train", "validation"] as const) {
      const target = split === "train" ? config.trainPositions : config.validationPositions;
      for (const [index, seed] of (split === "train" ? config.trainSeeds : config.validationSeeds).entries()) {
        if (positions.filter(p => p.split === split).length >= target) break;
        const result = await execute(source, directory, `collect-${split}-${seed}`, { kind: "collect", seed, split, decks: config.lineups[index % config.lineups.length], config }, config.timeoutSeconds, deadline); results.push(result);
        for (const key of result.selected ?? []) if (positions.filter(p => p.split === split).length < target) {
          const path = join(result.directory, key + ".position.json"), packet = json(path) as Position, v = packet.observation;
          const signature = hash(JSON.stringify({ features: packet.candidates.map(c => c.features), races: v.factions.map(f => f.race), hand: v.hand.map(c => c.definitionId).sort(), board: v.cards.filter(c => !c.hidden).map(c => [c.definitionId, c.ownerSeat, c.controllerSeat, c.zone, c.rotated, c.normalDamage, c.severeDamage]).sort() }));
          if (!signatures.has(signature)) { signatures.add(signature); positions.push({ key, split, seed, path, signature }); }
        }
        persist(); console.log(JSON.stringify({ phase: "collect", split, positions: positions.filter(p => p.split === split).length, target, skipped: result.skipped }));
      }
      if (positions.filter(p => p.split === split).length < target) throw new Error(`Insufficient certified ${split} positions; inspect reconstruction rejection reasons.`);
    }
    if (collectOnly) { persist("collected"); return; }
    const rows: unknown[] = [];
    for (const position of positions) {
      const outcome: number[][] = [[], []]; let usable = true;
      for (let sample = 0; sample < config.samples; sample++) {
        const sampleSeed = Number.parseInt(hash(`${position.key}:${sample}:simulation`).slice(0, 8), 16) || 1;
        const branches: any[] = [];
        for (const branch of [0, 1]) { const result = await execute(source, directory, `rollout-${position.key}-${sample}-${branch}`, { kind: "rollout", position: position.path, branch, sampleSeed, config }, config.timeoutSeconds, deadline); results.push(result); branches.push(result); persist(); }
        if (branches.some(b => b.value === null || b.value === undefined) || branches[0].rootHash !== branches[1].rootHash) usable = false;
        else branches.forEach((b, branch) => outcome[branch].push(b.value));
      }
      if (usable) {
        const packet = json(position.path) as Position, values = outcome.map(v => v.reduce((n, x) => n + x, 0) / v.length);
        rows.push({ key: position.key, seed: position.seed, split: position.split, candidates: packet.candidates, values, samples: config.samples });
      }
      put(join(directory, "pairs.json"), { schema: "b5.paired-training.v1", sourceHash, frozenManifestHash: record.frozenManifestHash, config, rows });
      console.log(JSON.stringify({ phase: "rollout", completedPositions: rows.length, key: position.key, usable }));
    }
    persist("complete");
  } catch (cause) { persist("stopped", String(cause)); throw cause; }
  } finally { unlinkSync(lock); }
}
if (process.argv[1] && cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))) {
  if (process.argv[2] === "--worker") {
    const result = await worker(json(process.argv[3]), process.argv[4]); if (!process.send) throw new Error("Worker needs IPC."); process.send({ kind: "result", value: result }, () => process.disconnect());
  } else await run(process.argv[2], process.argv[3], process.argv.includes("--resume"), process.argv.includes("--collect-only"));
}
