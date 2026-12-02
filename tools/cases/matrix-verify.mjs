#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const [manifestArg, resultsArg, ...selected] = process.argv.slice(2);
if (!manifestArg || !resultsArg) {
  throw new Error("Usage: node tools/cases/matrix-verify.mjs <manifest directory> <fresh results directory> [module.json ...]");
}
const manifests = resolve(manifestArg);
const results = resolve(resultsArg);
const matrix = process.env.CASES_MATRIX_DIR ? resolve(process.env.CASES_MATRIX_DIR)
  : join(root, "packages", "rules-fixtures", "cases", "matrix");
const coverage = join(manifests, "coverage.json");
const files = selected.length ? selected : readdirSync(manifests).filter(name => name !== "coverage.json" && name !== "queue.json").sort();
if (!files.length) throw new Error("No case manifests to verify");
for (const name of files) {
  if (name !== basename(name) || !name.endsWith(".json") || !existsSync(join(manifests, name)) || !existsSync(join(matrix, name))) {
    throw new Error("No case and manifest pair for " + name);
  }
}
mkdirSync(results);
const packagePath = fileURLToPath(import.meta.resolve("vitest/package.json"));
const vitest = join(dirname(packagePath), JSON.parse(readFileSync(packagePath, "utf8")).bin.vitest);

function run(file, env, log) {
  const descriptor = openSync(log, "wx");
  try {
    const child = spawnSync(process.execPath, [vitest, "run", "--config", "tools/cases/vitest.config.ts", "--reporter=dot", file], {
      cwd: root, env: { ...process.env, CASES_MAKE_BASES: "", CASES_BASES_FOR: "", CASES_GATES: "", CASES_CAPTURE_OUT: "", CASES_MATRIX_CAPTURE: "", CASES_MATRIX_BATCH: "", ...env },
      stdio: ["ignore", descriptor, descriptor],
    });
    if (child.error) throw child.error;
    return child.status === 0;
  } finally {
    closeSync(descriptor);
  }
}
const summary = { coverage: JSON.parse(readFileSync(coverage, "utf8")), modules: [] };
const started = Date.now();
const jobFile = join(results, "jobs.json");
const jobs = files.map(name => ({
  file: join(matrix, name), manifest: join(manifests, name), report: join(results, name),
}));
writeFileSync(jobFile, JSON.stringify(jobs, null, 2) + "\n");
const built = run("tools/cases/make-bases.test.ts", { CASES_MATRIX_BATCH: jobFile }, join(results, "bases.log"));
const finished = built && run("tools/cases/cases.test.ts", { CASES_MATRIX_BATCH: jobFile }, join(results, "gates.log"));
let failed = !finished;
for (const name of files) {
  const out = join(results, name);
  const ran = built && existsSync(out);
  const gates = {};
  let issue;
  if (ran) {
    const required = new Map();
    const seen = new Set();
    const { entries } = JSON.parse(readFileSync(join(manifests, name), "utf8"));
    for (const entry of entries) {
      const expected = entry.fullGates ? ["1-runs", "2-same", "3-can-fail", "4-complete"] : ["1-runs", "2-same"];
      for (const gate of expected) required.set(JSON.stringify([entry.name, gate]), entry.shape);
    }
    for (const row of JSON.parse(readFileSync(out, "utf8"))) {
      const key = JSON.stringify([row.name, row.gate]);
      if (required.get(key) !== row.shape || seen.has(key) || typeof row.ok !== "boolean") {
        issue = "Unexpected or repeated gate row for " + row.name;
      }
      seen.add(key);
      gates[row.gate] ??= { passed: 0, failed: 0 };
      gates[row.gate][row.ok ? "passed" : "failed"] += 1;
    }
    if (!issue && required.size !== seen.size) issue = "Missing gate rows";
  }
  const ok = ran && !issue && Object.values(gates).every(gate => !gate.failed);
  summary.modules.push({ name, built, ran, ok, gates, ...(issue ? { issue } : {}) });
  writeFileSync(join(results, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(name + " " + (ok ? "PASS" : "FAIL") + " " + JSON.stringify(gates));
  failed ||= !ok;
}
summary.elapsedMs = Date.now() - started;
writeFileSync(join(results, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
process.exitCode = failed ? 1 : 0;
