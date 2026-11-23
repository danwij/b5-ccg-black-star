import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { verifyValidationDependencies } from "../import/src/create-validation-workspace.mjs";
import { resolve, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
if (existsSync(resolve(root, "validation-workspace.json"))) verifyValidationDependencies(root);
const [mode, ...args] = process.argv.slice(2);
const usage = "Usage: npm run test:batch -- --cards owner:280,owner:566 --files path/to/regression.test.ts [more files] [--workers 4]\n       npm run test:validate -- [--workers 4]";
function fail(message) { console.error(`${message}\n${usage}`); process.exit(1); }
if (!["batch", "full"].includes(mode)) fail("Choose batch or full validation.");
let cards;
let workers;
const files = [];
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--cards") {
    cards = args[++i];
    if (!cards || !/^owner:\d+(,owner:\d+)*$/.test(cards)) fail("Supply comma-separated owner IDs.");
  } else if (arg === "--workers") {
    workers = args[++i];
    if (!workers || !/^[1-9]\d*$/.test(workers)) fail("Workers must be a positive integer.");
  } else if (arg === "--files") {
    while (i + 1 < args.length && !args[i + 1].startsWith("--")) files.push(args[++i]);
  } else fail(`Unknown argument: ${arg}`);
}
if (mode === "batch" && (!cards || !files.length)) fail("Batch validation requires cards and explicit regression files.");
if (mode === "full" && (cards || files.length)) fail("Full validation cannot be filtered.");
for (const file of files) {
  const local = relative(root, resolve(root, file));
  if (local.startsWith("..") || !file.endsWith(".test.ts")) fail(`Invalid regression file: ${file}`);
  try { readFileSync(resolve(root, file)); } catch { fail(`Missing regression file: ${file}`); }
}
// Full validation must never inherit an accidental focused subject filter.
const env = { ...process.env };
delete env.B5_MATRIX_CARD_IDS;
if (mode === "batch") env.B5_MATRIX_CARD_IDS = cards;
// Retain full-sweep requests, and never let a lower inherited sample weaken the default gate.
if (!(Number(env.B5_MATRIX_TYPE_SAMPLE) >= 5)) delete env.B5_MATRIX_TYPE_SAMPLE;
const runId = new Date().toISOString().replace(/[:.]/g, "-");
const output = resolve(root, ".test-results", `${runId}-${mode}-${process.pid}`);
mkdirSync(output, { recursive: true });
if (existsSync(resolve(root, "validation-workspace.json"))) {
  const temporary = resolve(output, "temp"); mkdirSync(temporary);
  env.TEMP = temporary; env.TMP = temporary; env.TMPDIR = temporary;
  // Keep recorded test matches with this validation run.
  env.REPLAY_DB_PATH = resolve(output, "replays.sqlite");
}
const stages = [];
function run(name, commandArgs) {
  const start = performance.now();
  const result = spawnSync(process.execPath, commandArgs, { cwd: root, env, stdio: "inherit" });
  stages.push({ name, durationMs: Math.round(performance.now() - start), exitCode: result.status, signal: result.signal, error: result.error?.message });
  return result.status === 0 && !result.error;
}
const start = performance.now();
let ok = true;
if (mode === "full") {
  ok = run("typecheck", ["node_modules/typescript/bin/tsc", "-p", "tsconfig.json", "--noEmit"]);
  if (ok) ok = run("deck-library", ["--test", "tools/default-decks/library.test.mjs"]);
}
// These tests time real child processes, so they run after the parallel suite instead of competing with it.
const isolatedFiles = [
  "apps/server/src/access-control.test.ts",
  "tools/import/src/benchmark-computer-workers.test.ts",
  "tools/import/src/tune-computer-weights.test.ts",
];
const vitest = (name, report, selection) => run(name, ["node_modules/vitest/vitest.mjs", "run", ...selection,
  "--reporter=default", "--reporter=json", `--outputFile=${report}`]);
const reports = [];
if (ok) {
  const report = resolve(output, "vitest.json");
  reports.push(report);
  const selection = mode === "batch" ? ["packages/rules-fixtures/src/card-matrix", ...files]
    : isolatedFiles.flatMap((file) => ["--exclude", file]);
  ok = vitest("vitest", report, [...selection, ...(workers ? [`--maxWorkers=${workers}`] : [])]);
  if (mode === "full") {
    const isolated = resolve(output, "vitest-isolated.json");
    reports.push(isolated);
    ok = vitest("vitest-isolated", isolated, [...isolatedFiles, "--maxWorkers=1"]) && ok;
  }
}
let tests;
let slowFiles = [];
try {
  const results = reports.map((report) => JSON.parse(readFileSync(report, "utf8")));
  const sum = (key) => results.reduce((total, data) => total + data[key], 0);
  if (results.length) tests = { total: sum("numTotalTests"), passed: sum("numPassedTests"), failed: sum("numFailedTests"), pending: sum("numPendingTests") };
  slowFiles = results.flatMap((data) => data.testResults).map((file) => ({
    file: relative(root, file.name), durationMs: file.endTime - file.startTime, status: file.status,
  })).sort((a, b) => b.durationMs - a.durationMs);
} catch {
  if (stages.some((stage) => stage.name.startsWith("vitest"))) ok = false;
}
const summary = { mode, status: ok ? "passed" : "failed", focusedCards: cards?.split(","),
  workers: workers ? Number(workers) : "vitest-default", node: process.version, platform: process.platform,
  durationMs: Math.round(performance.now() - start), stages, tests, slowFiles };
writeFileSync(resolve(output, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(`Validation ${summary.status}. Timing report: ${relative(root, resolve(output, "summary.json"))}`);
for (const file of slowFiles.slice(0, 10)) console.log(`${file.durationMs} ms  ${file.file}`);
process.exitCode = ok ? 0 : 1;
