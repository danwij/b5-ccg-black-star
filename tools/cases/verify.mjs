// Case-file tooling (docs/conformance-cases-plan.md).
//   npm run cases:verify -- <original test file> [...]   the four gates for each file's case file
//   npm run cases:show -- <original test file> [--test <text>]...
//       Without --test: each test's name, assertion count, engines and command count (a summary).
//       With --test: the commands of the tests whose names contain any of the texts.
//   npm run cases:bases                                  rewrite packages/rules-fixtures/cases/bases/*.json
// Case files live at packages/rules-fixtures/cases/<test file name without .test.ts>.json.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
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
  else inputs.push(rest[at]);
}

if (mode === "--bases") {
  const run = vitest(["tools/cases/make-bases.test.ts"], { CASES_MAKE_BASES: "1" });
  process.stdout.write(run.stdout.slice(-3000) + run.stderr.slice(-3000));
  process.exit(run.status ?? 1);
}

/** Run the original test with capture on; returns the capture file, or undefined after printing why. */
function captureOriginal(input) {
  const original = resolve(input);
  const name = basename(original).replace(/\.test\.ts$/, "");
  const capture = join(work, `${name}.original.jsonl`);
  // The original test does not change while it is being translated: reuse its capture unless the
  // test file or the capture tool is newer, or CASES_FRESH=1.
  const newest = Math.max(statSync(original).mtimeMs, statSync(join(root, "tools/cases/capture.ts")).mtimeMs);
  if (process.env.CASES_FRESH !== "1" && existsSync(capture) && statSync(capture).mtimeMs > newest && statSync(capture).size > 0) return { name, capture };
  rmSync(capture, { force: true });
  const run = vitest([relative(root, original).replaceAll("\\", "/")], { CASES_CAPTURE_OUT: capture });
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
