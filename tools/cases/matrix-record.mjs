import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const tooling = dirname(fileURLToPath(import.meta.url));
const root = resolve(tooling, "../..");
const shardFiles = Array.from({ length: 8 }, (_, i) => `card-matrix-0${i + 1}`);
const [outputName, mode] = process.argv.slice(2);
const regroup = mode === "--group";
if (!outputName || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(outputName) || (mode !== undefined && !regroup)) {
  throw new Error("Usage: node matrix-record.mjs <fresh-run-name> [--group]");
}
const out = join(root, ".b5-cases-verify", "matrix", outputName);
if (!regroup) {
  mkdirSync(dirname(out), { recursive: true });
  mkdirSync(out);
}
const git = (...args) => {
  const run = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (run.status !== 0) throw new Error(run.stderr || run.error?.message || "git failed");
  return run.stdout.trim();
};
const revision = git("rev-parse", "HEAD");
function trackedSourceChanged() {
  // The recorder uses the original matrix and capture hooks, independently of case execution.
  return git("rev-parse", "HEAD") !== revision || Boolean(git("diff", "--name-only", revision, "--", ".",
    ":(exclude)packages/rules-fixtures/cases",
    ":(exclude)crates/b5-kernel/tests/cases.rs",
    ":(exclude)tools/cases/harness.ts",
    ":(exclude)tools/cases/kinds.test.ts"));
}
if (trackedSourceChanged()) throw new Error("Use a checkout with clean runtime sources.");
const manifest = join(out, "run.json");
const previous = regroup ? JSON.parse(readFileSync(manifest, "utf8")) : undefined;
if (previous && (previous.revision !== revision || previous.status !== "incomplete" ||
    existsSync(join(out, "instances.jsonl")) || existsSync(join(out, "outOfScope.jsonl")))) {
  throw new Error("Grouping requires an ungrouped capture from this revision.");
}
const environment = Object.fromEntries(
  ["B5_MATRIX_CARD_IDS", "B5_MATRIX_TYPE_SAMPLE", "B5_MATRIX_FULL_TYPE_SWEEP", "B5_MATRIX_RECORD_WORKERS"]
    .map(key => [key, process.env[key] ?? null]),
);
const workers = Number(environment.B5_MATRIX_RECORD_WORKERS ?? 4);
if (!Number.isSafeInteger(workers) || workers < 1) throw new Error("Use a positive integer worker count");
const metadata = previous
  ? { revision, node: previous.node, environment: previous.environment, workers: previous.workers }
  : { revision, node: process.version, environment, workers };
const writeManifest = value => writeFileSync(manifest, JSON.stringify({ ...metadata, ...value }, null, 2) + "\n");
if (!regroup) writeManifest({ status: "running" });

function scopeReason(row) {
  if (row.layer === "spot") return "Catalog coverage and behavior registration only";
  if (row.title.startsWith("has at least one enabled ")) return "Enabled counterpart availability only";
  if (row.title.endsWith("none declared for this printing")) return "No declared interaction type";
  if (/matrix shard \d+ has no selected subjects$/.test(row.title)) return "No selected subjects in shard";
  return undefined;
}

const jsonLine = (path, value) => appendFileSync(join(out, path), JSON.stringify(value) + "\n");
const csvRow = values => values.map(value => '"' + String(value).replaceAll('"', '""') + '"').join(",");

async function group(report) {
  const shapes = new Map();
  const excluded = new Map();
  const layers = new Map();
  let total = 0;
  let instances = 0;
  let failed = 0;
  let withoutObservedEngine = 0;
  for (const file of shardFiles) {
    const reported = report.testResults.find(test => basename(test.name) === file + ".test.ts");
    if (!reported) throw new Error(`Missing Vitest report for ${file}`);
    const expectedNames = new Map();
    for (const test of reported.assertionResults) {
      const name = [...test.ancestorTitles, test.title].join(" > ");
      expectedNames.set(name, (expectedNames.get(name) ?? 0) + 1);
    }
    const captureFile = file + ".original.jsonl";
    const source = createInterface({ input: createReadStream(join(out, file + ".index.jsonl")), crlfDelay: Infinity });
    let line = 0;
    let offset = 0;
    for await (const text of source) {
      line += 1;
      const row = JSON.parse(text);
      const expected = expectedNames.get(row.name) ?? 0;
      if (!expected) throw new Error(`Unexpected capture ${captureFile}:${line} for ${row.name}`);
      expectedNames.set(row.name, expected - 1);
      if (!Number.isInteger(row.assertions) || row.assertions < 0) throw new Error(`Missing assertion count for ${row.name}`);
      total += 1;
      if (!row.passed) failed += 1;
      const reference = { capture: captureFile, line, offset, bytes: row.bytes, name: row.name };
      offset += row.bytes;
      const reason = scopeReason(row);
      if (reason) {
        if (row.commandKinds.length || row.engines) throw new Error(`Out-of-scope test ran an engine: ${row.name}`);
        jsonLine("outOfScope.jsonl", { ...reference, reason });
        excluded.set(reason, (excluded.get(reason) ?? 0) + 1);
        continue;
      }
      if (!row.subject || !row.layer || !row.probes.length) throw new Error(`Missing probe dispatch for ${row.name}`);
      if (row.layer === "type-interaction" && (!row.peer || !row.interactionType)) {
        throw new Error(`Missing counterpart arguments for ${row.name}`);
      }
      const probes = row.probes.map(({ module, function: name }) => ({ module, function: name }));
      const { commandKinds } = row;
      const signature = { probes, commandKinds, assertions: row.assertions };
      const key = JSON.stringify(signature);
      const args = { subject: row.subject, subjectType: row.subjectType, peer: row.peer, interactionType: row.interactionType };
      let shape = shapes.get(key);
      if (!shape) {
        const id = createHash("sha256").update(key).digest("hex").slice(0, 16);
        shape = { id, ...signature, count: 0, failed: 0, layers: {}, representative: { ...reference, layer: row.layer, args } };
        shapes.set(key, shape);
      }
      if (!row.passed) shape.failed += 1;
      if (row.passed && shape.count === shape.failed) shape.representative = { ...reference, layer: row.layer, args };
      shape.count += 1;
      shape.layers[row.layer] = (shape.layers[row.layer] ?? 0) + 1;
      instances += 1;
      layers.set(row.layer, (layers.get(row.layer) ?? 0) + 1);
      if (!row.engines) withoutObservedEngine += 1;
      jsonLine("instances.jsonl", { ...reference, shape: shape.id, layer: row.layer, args, passed: row.passed });
    }
    if (offset !== statSync(join(out, captureFile)).size || [...expectedNames.values()].some(count => count !== 0)) {
      throw new Error(`Incomplete capture in ${captureFile}`);
    }
  }
  if (total !== report.numTotalTests || failed !== report.numFailedTests) throw new Error("Vitest and capture totals differ");
  const inventory = [...shapes.values()].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
  writeFileSync(join(out, "shapes.json"), JSON.stringify(inventory, null, 2) + "\n");
  const header = ["Shape", "Probe functions in call order", "Instances", "Failed originals", "Layers", "Assertions", "Commands", "Representative", "Capture", "Line"];
  const rows = inventory.map(shape => [shape.id, shape.probes.map(probe => `${probe.module}:${probe.function}`).join(" + "),
    shape.count, shape.failed, Object.entries(shape.layers).map(([layer, count]) => `${layer} (${count})`).join(", "),
    shape.assertions, shape.commandKinds.length, shape.representative.name, shape.representative.capture, shape.representative.line]);
  writeFileSync(join(out, "shapes.csv"), [header, ...rows].map(csvRow).join("\r\n") + "\r\n");
  return {
    total, failed, instances, withoutObservedEngine,
    shapes: inventory.length,
    shapesWithPassingOriginal: inventory.filter(shape => shape.count > shape.failed).length,
    probeFunctions: new Set(inventory.flatMap(shape => shape.probes.map(probe => `${probe.module}:${probe.function}`))).size,
    layers: Object.fromEntries(layers),
    outOfScope: Object.fromEntries(excluded),
  };
}

function recordShards() {
  const vitestPackage = fileURLToPath(import.meta.resolve("vitest/package.json"));
  const vitest = join(dirname(vitestPackage), JSON.parse(readFileSync(vitestPackage, "utf8")).bin.vitest);
  const log = openSync(join(out, "vitest.log"), "wx");
  console.log(`Recording the eight shards in ${out}`);
  try {
    const run = spawnSync(process.execPath, [vitest, "run", "--config", join(tooling, "matrix-record.config.ts"),
      "--maxWorkers", String(workers)], {
      cwd: root,
      env: { ...process.env, CASES_CAPTURE_OUT: "", B5_CASES_MATRIX_OUT: out },
      stdio: ["ignore", log, log],
    });
    if (run.error) throw run.error;
    if (run.status === null) throw new Error(`Vitest stopped: ${run.signal}`);
    return run.status;
  } finally {
    closeSync(log);
  }
}

try {
  const exitCode = regroup ? undefined : recordShards();
  if (trackedSourceChanged()) throw new Error("Tracked source changed during capture");
  const report = JSON.parse(readFileSync(join(out, "vitest.json"), "utf8"));
  const summary = await group(report);
  const passed = report.success && (exitCode === undefined || exitCode === 0);
  writeManifest({ status: passed ? "complete" : "test-failures", ...(regroup ? { regrouped: true } : {}), ...summary });
  console.log(JSON.stringify({ output: out, ...summary }, null, 2));
  process.exitCode = passed ? 0 : 1;
} catch (error) {
  writeManifest({ status: "incomplete", error: error.message });
  throw error;
}
