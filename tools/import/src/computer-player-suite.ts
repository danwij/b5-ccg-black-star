import { realpathSync as cliRealpath } from "node:fs";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { diagnoseComputerPlayer } from "./computer-player-diagnostics";

type Diagnostic = Awaited<ReturnType<typeof diagnoseComputerPlayer>>;
interface TerminalReport { run?: { reason: string }; failure?: string; final: { status: string } }
export function classifyRun(supervisor: string, report?: TerminalReport) {
  // Never count a stale or partial result as a completed game after a timeout/failure.
  if (supervisor === "wall-timeout") return "wall-timeout";
  if (supervisor !== "completed-run" || !report || report.failure) return "failed";
  if (report.run?.reason === "finished" && report.final.status === "finished") return "finished";
  if (report.run?.reason === "decision-limit") return "decision-limit";
  return "incomplete";
}

interface SuiteGame {
  seed: number; order: string; output: string; status: ReturnType<typeof classifyRun>;
  elapsedMs?: number; execution: { code: number | null; error?: string }; artifactError?: string;
  provenance?: Diagnostic["provenance"]; agent?: Diagnostic["agent"]; opponent?: Diagnostic["opponent"];
  seatOrder?: string[]; manifest?: Diagnostic["manifest"]; run?: Diagnostic["run"];
  turn?: number; winners?: Diagnostic["final"]["winners"];
  factions?: Array<{ seat: string; power: number; influence: number }>;
  commandCounts?: Diagnostic["commandCounts"]; humanFallbacks: number | null;
  failure?: string; lastCheckpoint?: unknown;
}

export async function runSuite(seeds: number[], limit: number, seconds: number, directory: string, opponentDeckId = "human-home-politics") {
  if (!seeds.length || seeds.some(seed => !Number.isInteger(seed)) || new Set(seeds).size !== seeds.length ||
      !Number.isInteger(limit) || limit < 1 || !Number.isFinite(seconds) || seconds <= 0) {
    throw new Error("Use distinct integer seeds, a positive decision limit and positive timeout seconds.");
  }
  mkdirSync(directory, { recursive: true });
  const games: SuiteGame[] = [];
  const persist = () => {
    const hashes = games.map(game => game.provenance?.sourceHashes).filter(Boolean);
    const summary = {
      seeds, limit, timeoutSeconds: seconds, opponentDeckId, plannedGames: seeds.length * 2,
      completedEvaluations: games.length,
      sameRecordedSources: hashes.length === games.length && hashes.length > 0 && hashes.every(hash => JSON.stringify(hash) === JSON.stringify(hashes[0])),
      statuses: Object.fromEntries(["finished", "decision-limit", "wall-timeout", "failed", "incomplete"].map(status => [status, games.filter(game => game.status === status).length])),
      interpretation: "Sequential games, both faction orders per seed, normal initiative unchanged. Timeouts and decision-limit stops are not draws or losses. One deck matchup does not calibrate difficulty. Human fallback counts cover only that seat; null means unavailable.",
      games,
    };
    writeFileSync(resolve(directory, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
    return summary;
  };
  persist();
  for (const seed of seeds) for (const order of ["forward", "reverse"]) {
    const output = resolve(directory, `${seed}-${order}.json`);
    rmSync(`${output}.watchdog.json`, { force: true });
    console.error(`Starting seed ${seed}, ${order}`);
    const execution = await new Promise<{ code: number | null; error?: string }>(done => {
      const child = spawn(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./computer-player-profile.ts", import.meta.url)), String(seed), String(limit), String(seconds), order, output, opponentDeckId], {
        windowsHide: true, stdio: ["ignore", "ignore", "inherit"],
      });
      child.once("error", error => done({ code: null, error: error.message }));
      child.once("close", code => done({ code }));
    });
    let watchdog: { status: string; elapsedMs?: number; lastCheckpoint?: unknown } | undefined;
    let report: Diagnostic | undefined;
    let artifactError: string | undefined;
    try {
      watchdog = JSON.parse(readFileSync(`${output}.watchdog.json`, "utf8"));
      if (watchdog?.status === "completed-run" && execution.code === 0) report = JSON.parse(readFileSync(output, "utf8"));
    } catch (error) { artifactError = String(error); }
    const status = classifyRun(watchdog?.status === "wall-timeout" ? "wall-timeout" : execution.code === 0 ? watchdog?.status ?? "failed" : "failed", report);
    games.push({
      seed, order, output, status, elapsedMs: watchdog?.elapsedMs, execution, artifactError,
      provenance: report?.provenance, agent: report?.agent, opponent: report?.opponent,
      seatOrder: report?.seatOrder, manifest: report?.manifest, run: report?.run,
      turn: report?.final.turn, winners: status === "finished" ? report?.final.winners : undefined,
      factions: report?.final.factions.map(faction => ({ seat: faction.seatId, power: faction.power, influence: faction.influenceRating })),
      commandCounts: report?.commandCounts, humanFallbacks: report?.summary.fallbackDecisions ?? null,
      failure: report?.failure, lastCheckpoint: watchdog?.lastCheckpoint,
    });
    persist();
    console.error(JSON.stringify({ seed, order, status, turn: report?.final.turn, decisions: report?.run?.decisions, winners: status === "finished" ? report?.final.winners : undefined }));
  }
  return persist();
}

if (process.argv[1] && cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))) {
  const seeds = (process.argv[2] ?? "37,41").split(",").map(Number);
  const result = await runSuite(seeds, Number(process.argv[3] ?? 800), Number(process.argv[4] ?? 180), resolve(process.argv[5] ?? "tools/import/out/computer-diagnostics/suite-37-41"), process.argv[6]);
  console.log(JSON.stringify({ completedEvaluations: result.completedEvaluations, statuses: result.statuses, sameRecordedSources: result.sameRecordedSources }));
  if (result.statuses.failed || result.statuses.incomplete || result.statuses["wall-timeout"]) process.exitCode = 1;
}
