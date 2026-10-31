import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cpus, platform, release } from "node:os";

const seed = Number(process.argv[2] ?? 23), limit = Number(process.argv[3] ?? 400), seconds = Number(process.argv[4] ?? 120);
if (!Number.isInteger(seed) || !Number.isInteger(limit) || limit < 1 || !Number.isFinite(seconds) || seconds <= 0) throw new Error("Use integer seed/positive limit and positive timeout seconds.");
const opponentDeckId = process.argv[7] ?? "human-home-politics";
const reverse = process.argv[5] === "reverse";
const output = resolve(process.argv[6] ?? `tools/import/out/computer-diagnostics/profile-${seed}-${reverse ? "reverse" : "forward"}.json`);
mkdirSync(dirname(output), { recursive: true });
// A timed-out rerun must not leave a stale successful result at this path.
rmSync(output, { force: true });
rmSync(`${output}.timing.jsonl`, { force: true });
const log = openSync(`${output}.log`, "w"), started = performance.now();
const child = spawn(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./computer-player-diagnostics.ts", import.meta.url)), String(seed), String(limit), output, "heuristic", opponentDeckId, reverse ? "reverse" : "forward"], { stdio: ["ignore", log, log], windowsHide: true });
let timedOut = false;
const timer = setTimeout(() => { timedOut = true; child.kill(); }, seconds * 1000);
const result = await new Promise<{ code: number | null; signal: string | null; error?: string }>(resolve => {
  child.once("error", error => resolve({ code: null, signal: null, error: error.message }));
  child.once("close", (code, signal) => resolve({ code, signal }));
});
clearTimeout(timer); closeSync(log);
let events: Array<Record<string, unknown>> = [];
try { events = readFileSync(`${output}.timing.jsonl`, "utf8").split("\n").filter(Boolean).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } }); } catch {}
const latest = (phase: string) => [...events].reverse().find(event => event.phase === phase);
const timingSamples = new Map<string, number[]>();
for (const event of events) if (typeof event.durationMs === "number") {
  const phase = String(event.phase), samples = timingSamples.get(phase) ?? []; samples.push(event.durationMs); timingSamples.set(phase, samples);
}
const timings = Object.fromEntries([...timingSamples].map(([phase, samples]) => {
  samples.sort((a, b) => a - b);
  return [phase, { count: samples.length, totalMs: samples.reduce((a, b) => a + b, 0), medianMs: samples[Math.floor(samples.length / 2)], p95Ms: samples[Math.max(0, Math.ceil(samples.length * 0.95) - 1)], maxMs: samples.at(-1) }];
}));
const summary = { seed, limit, opponentDeckId, legacyProjection: process.env.B5_LEGACY_PROJECTION === "1", timings, timeoutSeconds: seconds, reverse, status: timedOut ? "wall-timeout" : result.code === 0 ? "completed-run" : "failed", ...result,
  elapsedMs: performance.now() - started, environment: { node: process.version, platform: platform(), release: release(), cpu: cpus()[0]?.model, logicalCpus: cpus().length },
  lastEvent: events.at(-1), lastCheckpoint: latest("checkpoint"), lastCommand: latest("apply-start"),
  interpretation: "completed-run means the diagnostic process exited normally; inspect its run reason for victory versus decision limit. A timeout is neither a draw nor a loss. Journals contain controller commands; keep them private.", output };
writeFileSync(`${output}.watchdog.json`, JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 2));
if (timedOut || result.code !== 0) process.exitCode = 1;
