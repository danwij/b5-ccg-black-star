import { realpathSync as cliRealpath } from "node:fs";
import {spawn} from "node:child_process";
import {mkdirSync, writeFileSync, renameSync, readFileSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {multiplayerCases} from "./computer-player-multiplayer";
import type {MultiplayerCase, MultiplayerProgress, runMultiplayerCase} from "./computer-player-multiplayer";

type Result = Awaited<ReturnType<typeof runMultiplayerCase>>;
export interface MultiplayerSuiteConfig {
  seeds: number[]; counts: number[]; limit: number; timeoutSeconds?: number;
  rotations?: number[]; variants?: "both" | "ordinary" | "drakh";
}
export function multiplayerTimeoutSeconds(players: number, override?: number) {
  if (!Number.isInteger(players) || players < 2 || players > 11 ||
      override !== undefined && (!Number.isFinite(override) || override <= 0 || override > 3600))
    throw new Error("Invalid player count or timeout (maximum 3600 seconds).");
  return override ?? Math.max(300, players * 120);
}
export function suiteCases(config: MultiplayerSuiteConfig) {
  if (!Number.isInteger(config.limit) || config.limit < 1 || config.limit > 10000 ||
      config.timeoutSeconds !== undefined && (!Number.isFinite(config.timeoutSeconds) || config.timeoutSeconds <= 0 || config.timeoutSeconds > 3600) ||
      config.variants && !["both", "ordinary", "drakh"].includes(config.variants) ||
      config.rotations && (!config.rotations.length || new Set(config.rotations).size !== config.rotations.length || config.rotations.some(r => !Number.isInteger(r) || r < 0 || config.counts.some(c => r >= c))))
    throw new Error("Invalid multiplayer suite limits, variants or rotations.");
  const cases = multiplayerCases(config.seeds, config.counts).filter(c =>
    (!config.rotations || config.rotations.includes(c.rotation)) &&
    (!config.variants || config.variants === "both" || c.decks.includes("drakh-pawns") === (config.variants === "drakh")));
  if (cases.length > 1000) throw new Error("At most 1000 matches per suite.");
  return cases;
}
export function classifyMultiplayerResult(timedOut: boolean, code: number | null, result?: Result) {
  if (timedOut) return "wall-timeout";
  if (code !== 0 || !result || result.rejected) return "failed";
  return ["finished", "decision-limit", "blocked-setup"].includes(result.status) ? result.status : "failed";
}
export async function superviseMultiplayerCase(spec: MultiplayerCase, limit: number, timeoutSeconds = multiplayerTimeoutSeconds(spec.decks.length)) {
  multiplayerTimeoutSeconds(spec.decks.length, timeoutSeconds);
  const start = performance.now();
  const child = spawn(process.execPath, ["--max-old-space-size=1536", "--import", "tsx",
    fileURLToPath(new URL("./computer-player-multiplayer.ts", import.meta.url)), "--worker", JSON.stringify(spec), String(limit)],
    {windowsHide: true, stdio: ["ignore", "ignore", "pipe", "ipc"]});
  let lastCheckpoint: MultiplayerProgress | undefined;
  let timedOut = false, result: Result | undefined, stderr = "";
  child.stderr?.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-8192); });
  child.on("message", message => {
    const envelope = message as {kind: string; value: Result | MultiplayerProgress};
    if (envelope.kind === "progress") lastCheckpoint = envelope.value as MultiplayerProgress;
    else if (envelope.kind === "result") result = envelope.value as Result;
  });
  const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutSeconds * 1000);
  const exit = await new Promise<{code: number | null; error?: string}>(done => {
    child.once("error", error => done({code: null, error: String(error)}));
    child.once("close", code => done({code}));
  });
  clearTimeout(timer);
  return {spec, status: classifyMultiplayerResult(timedOut, exit.code, result), elapsedMs: performance.now() - start,
    ...exit, stderr, timeoutSeconds, lastCheckpoint, ...(timedOut ? {} : {result})};
}
export async function runMultiplayerSuite(config: MultiplayerSuiteConfig, directory: string) {
  const cases = suiteCases(config);
  // A fresh directory prevents accidental overwrite or mixing old results with a rerun.
  mkdirSync(directory, {recursive: false});
  const sourceFiles = ["./computer-player-multiplayer.ts", "./computer-player-multiplayer-suite.ts"];
  const sourceHashes = Object.fromEntries(sourceFiles.map(file => [file, createHash("sha256").update(readFileSync(new URL(file, import.meta.url))).digest("hex")]));
  const games: Awaited<ReturnType<typeof superviseMultiplayerCase>>[] = [];
  const persist = () => {
    const summary = {config, planned: cases.length, evaluated: games.length, sourceHashes, node: process.version,
      statuses: Object.fromEntries(["finished", "decision-limit", "blocked-setup", "wall-timeout", "failed"].map(status => [status, games.filter(g => g.status === status).length])),
      interpretation: "Sequential bounded multiplayer legality/completion checks. Caps and timeouts are not draws/losses. Source hashes identify the harness only; use a frozen checkout for controlled comparisons. No strategy-strength claim.", games};
    writeFileSync(resolve(directory, "summary.tmp"), JSON.stringify(summary, null, 2) + "\n");
    renameSync(resolve(directory, "summary.tmp"), resolve(directory, "summary.json"));
    return summary;
  };
  persist();
  for (const spec of cases) {
    games.push(await superviseMultiplayerCase(spec, config.limit, multiplayerTimeoutSeconds(spec.decks.length, config.timeoutSeconds)));
    persist();
    console.error(`${games.length}/${cases.length}: ${games.at(-1)!.status} (${spec.decks.length} seats, seed ${spec.seed}, rotation ${spec.rotation})`);
  }
  return persist();
}
if (process.argv[1] && cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))) {
  if (!process.argv[2] || !process.argv[3]) throw new Error("Usage: config.json fresh-output-directory");
  const result = await runMultiplayerSuite(JSON.parse(readFileSync(process.argv[2], "utf8")), resolve(process.argv[3]));
  console.log(JSON.stringify(result.statuses));
  if (result.statuses.failed || result.statuses["wall-timeout"]) process.exitCode = 1;
}
