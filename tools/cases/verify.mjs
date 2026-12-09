// Case-file tooling (docs/conformance-cases-plan.md).
//   npm run cases:verify -- <original test file> [...]   the four gates for each file's case file
//   npm run cases:show -- <original test file> [--test <text>]...
//       Without --test: each test's name, assertion count, engines and command count (a summary).
//       With --test: the commands of the tests whose names contain any of the texts.
//       `@<file>` reads test file paths from that file, one per line (a full sweep is too long for a
//       Windows command line). Several files run CASES_JOBS at a time (default 6), each in its own process.
//       An original's capture is reused until its test file changes; after a capture.ts change, rerun
//       only the files it affects with CASES_FRESH=1.
//   npm run cases:bases                                  rewrite packages/rules-fixtures/cases/bases/*.json
//   node tools/cases/verify.mjs --untyped-baseline       rewrite tools/cases/untyped-state-writes.json
// Case files live at packages/rules-fixtures/cases/<test file name without .test.ts>.json.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
// Relative to the repository: the shell would split absolute paths at their spaces.
const config = "tools/cases/vitest.config.ts";
const work = join(root, ".b5-cases-verify");
mkdirSync(work, { recursive: true });
const vitest = (files, env) => spawnSync("npx", ["vitest", "run", "--config", config, "--reporter=dot", ...files], {
  cwd: root, env: { ...process.env, ...env }, encoding: "utf8", shell: true,
});

const [mode, ...rest] = process.argv[2]?.startsWith("--") ? [process.argv[2], ...process.argv.slice(3)] : ["--verify", ...process.argv.slice(2)];
// `--test <text>` filters (cases:show only); everything else is a test file.
const filters = [], inputs = [];
for (let at = 0; at < rest.length; at += 1) {
  if (rest[at] === "--test") filters.push(rest[++at] ?? "");
  else if (rest[at].startsWith("@")) inputs.push(...readFileSync(rest[at].slice(1), "utf8").split(/\r?\n/).filter(Boolean));
  else inputs.push(rest[at]);
}

// Untyped state writes: a statement of an original test that names the engine `state` and casts with
// `as never` / `as any`. The Rust engine cannot hold such state, so the case would stop there; build the
// object complete instead, or use `refused` for a deliberately malformed one (VOCABULARY.md). Counts
// beyond tools/cases/untyped-state-writes.json are reported; `--untyped-baseline` rewrites that file.
const baselineFile = join(root, "tools/cases/untyped-state-writes.json");
const untypedWrites = text => text.split(/;|\r?\n/).filter(statement => /\bstate\b/.test(statement) && /\bas (never|any)\b/.test(statement)).map(statement => statement.trim());
const testKey = input => relative(root, resolve(input)).replaceAll("\\", "/");
if (mode === "--untyped-baseline") {
  const dir = join(root, "packages/rules-fixtures/src");
  const counts = {};
  for (const file of readdirSync(dir).filter(name => name.endsWith(".test.ts")).sort()) {
    const found = untypedWrites(readFileSync(join(dir, file), "utf8")).length;
    if (found) counts[`packages/rules-fixtures/src/${file}`] = found;
  }
  writeFileSync(baselineFile, JSON.stringify(counts, null, 1) + "\n");
  console.log(`${Object.keys(counts).length} files, ${Object.values(counts).reduce((n, c) => n + c, 0)} untyped state writes`);
  process.exit(0);
}
const untypedBaseline = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, "utf8")) : {};

if (mode === "--bases") {
  const run = vitest(["tools/cases/make-bases.test.ts"], { CASES_MAKE_BASES: "1" });
  process.stdout.write(run.stdout.slice(-3000) + run.stderr.slice(-3000));
  process.exit(run.status ?? 1);
}

// Several files: each in its own child process, CASES_JOBS at a time. A file's own steps (capture,
// bases, gates) stay in order; its lines print together once it finishes.
const jobs = Math.max(1, Number(process.env.CASES_JOBS ?? 6));
if (mode === "--verify" && inputs.length > 1 && jobs > 1) {
  const queue = [...inputs];
  let anyFailed = false;
  const worker = async () => {
    for (let input = queue.shift(); input !== undefined; input = queue.shift()) {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), input], { cwd: root, env: process.env });
      let output = "";
      child.stdout.on("data", chunk => { output += chunk; });
      child.stderr.on("data", chunk => { output += chunk; });
      const code = await new Promise(done => child.on("close", done));
      process.stdout.write(output);
      if (code !== 0) anyFailed = true;
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, inputs.length) }, worker));
  process.exit(anyFailed ? 1 : 0);
}

/** Run the original test with capture on; returns the capture file, or undefined after printing why. */
function captureOriginal(input) {
  const original = resolve(input);
  const name = basename(original).replace(/\.test\.ts$/, "");
  const capture = join(work, `${name}.original.jsonl`);
  // The original test does not change while it is being translated: reuse its capture unless the
  // test file is newer, or CASES_FRESH=1. A change to capture.ts does not invalidate every capture
  // (that reruns all originals); recapture only the files it affects, with CASES_FRESH=1 on those.
  if (process.env.CASES_FRESH !== "1" && existsSync(capture) && statSync(capture).mtimeMs > statSync(original).mtimeMs && statSync(capture).size > 0) return { name, capture };
  rmSync(capture, { force: true });
  // Captured under a temporary name and renamed once the run ends: a run killed midway must not leave
  // a partial capture that later runs would reuse.
  const partial = `${capture}.${process.pid}.tmp`;
  rmSync(partial, { force: true });
  const run = vitest([relative(root, original).replaceAll("\\", "/")], { CASES_CAPTURE_OUT: partial });
  if (existsSync(partial)) renameSync(partial, capture);
  if (!existsSync(capture)) { console.log(`${name}: the original test produced no capture\n${run.stdout.slice(-2000)}${run.stderr.slice(-2000)}`); return undefined; }
  return { name, capture };
}

let failed = false;
for (const input of inputs) {
  const captured = captureOriginal(input);
  if (!captured) { failed = true; continue; }
  const { name, capture } = captured;
  if (mode === "--show") {
    for (const line of readFileSync(capture, "utf8").split("\n").filter(Boolean)) {
      const test = JSON.parse(line);
      const shown = filters.length > 0 && filters.some(text => test.name.includes(text));
      if (!filters.length) { console.log(`${test.name}\n   assertions ${test.assertions}, engines ${test.finals.length}, commands ${test.commands.length}`); continue; }
      if (!shown) continue;
      console.log(`\n== ${test.name}\n   assertions ${test.assertions}, engines ${test.finals.length}, commands ${test.commands.length}`);
      for (const [index, entry] of test.commands.entries()) {
        console.log(`   ${String(index).padStart(3)} engine ${entry.engine} ${entry.actor} ${entry.kind} ${JSON.stringify(entry.args).slice(0, 400)}${entry.ok ? "" : ` -> error ${entry.error}`}`);
      }
    }
    continue;
  }
  const untyped = untypedWrites(readFileSync(resolve(input), "utf8"));
  if (untyped.length > (untypedBaseline[testKey(input)] ?? 0)) {
    console.log(`${name}: FAIL, ${untyped.length} untyped state writes (baseline ${untypedBaseline[testKey(input)] ?? 0}); build them complete or use \`refused\`:`);
    for (const statement of untyped) console.log(`      ${statement.slice(0, 200)}`);
    failed = true;
  }
  const caseFile = join(root, "packages/rules-fixtures/cases", `${name}.json`);
  if (!existsSync(caseFile)) { console.log(`${name}: no case file at ${caseFile}`); failed = true; continue; }
  // The case file may name new fixture bases; write them before the gates read them.
  const bases = vitest(["tools/cases/make-bases.test.ts"], { CASES_BASES_FOR: caseFile });
  if (bases.status !== 0) { console.log(`${name}: writing bases failed
${bases.stdout.slice(-3000)}${bases.stderr.slice(-2000)}`); failed = true; continue; }
  const report = join(work, `${name}.report.json`);
  rmSync(report, { force: true });
  const run = vitest(["tools/cases/cases.test.ts"], { CASES_GATES: caseFile, CASES_ORIGINAL: capture, CASES_REPORT: report });
  if (!existsSync(report)) { console.log(`${name}: the gates did not run\n${run.stdout.slice(-3000)}${run.stderr.slice(-2000)}`); failed = true; continue; }
  const rows = JSON.parse(readFileSync(report, "utf8"));
  const bad = rows.filter(row => !row.ok);
  console.log(`${name}: ${bad.length ? "FAIL" : "PASS"} (${new Set(rows.map(row => row.name)).size} tests, ${rows.length - bad.length}/${rows.length} gate checks)`);
  for (const row of bad) console.log(`  [${row.gate}] ${row.name}\n      ${row.detail ?? ""}`);
  if (bad.length) failed = true;
}
process.exit(failed ? 1 : 0);
