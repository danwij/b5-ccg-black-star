// Ranks the guards of a case report by tests unlocked per TypeScript line.
//
//   node tools/kernel-parity/rank-guards.mjs [report.json] [--top 40] [--json <file>]
//   node tools/kernel-parity/rank-guards.mjs --self-test
//
// A guard's size is known when its message ends in an op or method name. shortcut: it counts that
// block only, not its callees, and a long line counts as one line per 100 characters (engine.ts puts
// several statements or methods on a line); add callee sizes if the ranking misleads.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { opBlocks, root } from "./op-drafts.mjs";
import { definitions } from "./show-method.mjs";

const reports = [
  "packages/rules-fixtures/cases/generated/rust-cases.json",
  ".b5-experiments/rust-port-lanes/cycle-05-batch-05-full-compile-retry2-20261204/full/rust-cases.json",
];

const lineCount = (text) => text.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.trim().length / 100)), 0);

// The TypeScript behind a guard message, or undefined when it names none we can find.
function sizeOf(guard, ops, methods) {
  const name = guard.match(/(?:: |^no translated method )`?(\w+)`?$/)?.[1];
  if (!name) return;
  const op = ops.filter((b) => b.op === name).map((b) => b.body);
  const method = (methods.get(name) ?? []).map((d) => d.text);
  const opFirst = /applyOps| op\b/.test(guard);
  const [kind, texts] = (opFirst ? op.length : !method.length) ? ["op", op] : ["method", method];
  if (texts.length) return { name, kind, lines: texts.reduce((n, t) => n + lineCount(t), 0) };
}

export function rank(tests, ops, methods) {
  const guards = new Map();
  for (const t of tests) {
    if (t.outcome !== "unsupported") continue;
    const guard = (t.detail ?? "(no detail)").replace(/^step \d+: /, "").replace(/^not translated yet: /, "");
    const g = guards.get(guard) ?? { tests: 0, files: new Set() };
    g.tests++;
    g.files.add(t.file);
    guards.set(guard, g);
  }
  return [...guards]
    .map(([guard, g]) => ({ guard, tests: g.tests, files: g.files.size, ...sizeOf(guard, ops, methods) }))
    .sort((a, b) => (b.lines ? b.tests / b.lines : -1) - (a.lines ? a.tests / a.lines : -1) || b.tests - a.tests);
}

function selfTest() {
  const t = (detail, file, outcome = "unsupported") => ({ detail, file, outcome });
  const rows = rank(
    [t("step 1: no size here", "a"), t("step 2: no size here", "a"), t("step 1: no size here", "b"),
      t("step 4: not translated yet: applyOps: another reward op: small", "a"),
      t("no translated method big", "a"), t("no translated method big", "b"), t("small", "a", "pass")],
    [{ op: "small", body: "x();" }],
    new Map([["big", [{ text: "a\nb\nc\nd" }]]]),
  );
  assert.deepEqual(rows.map((r) => [r.guard, r.tests, r.files, r.lines]), [
    ["applyOps: another reward op: small", 1, 1, 1],
    ["no translated method big", 2, 2, 4],
    ["no size here", 3, 2, undefined],
  ]);
  assert(opBlocks().length > 100 && definitions().has("applyOps"), "real parsers import");
  console.log("self-test ok");
}

function main(args) {
  if (args.includes("--self-test")) return selfTest();
  const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const given = args.find((a, i) => !a.startsWith("--") && !["--top", "--json"].includes(args[i - 1]));
  // The experiment folders live in the main checkout, above this worktree.
  const bases = [root, join(root, "../../..")];
  let path = given, text;
  for (const candidate of given ? [given] : [join(root, reports[0]), ...bases.map((b) => join(b, reports[1]))]) {
    try { text = readFileSync(candidate, "utf8"); path = candidate; break; } catch (e) { if (e.code !== "ENOENT") throw e; }
  }
  if (!text) throw new Error(`no case report found${given ? `: ${given}` : "; pass its path"}`);
  const { tests } = JSON.parse(text);
  if (!Array.isArray(tests)) throw new Error(`${path} has no tests array`);
  const rows = rank(tests, opBlocks(), definitions());
  const json = value("--json");
  if (json) writeFileSync(json, JSON.stringify({ report: path, guards: rows }, null, 1));
  console.log(`report: ${path}\n${rows.length} guards, ${rows.filter((r) => r.lines).length} with a known size`);
  console.log(" tests files lines  t/line  guard");
  for (const r of rows.slice(0, Number(value("--top") ?? 40))) {
    console.log(`${String(r.tests).padStart(6)}${String(r.files).padStart(6)}${String(r.lines ?? "?").padStart(6)}${(r.lines ? (r.tests / r.lines).toFixed(1) : "?").padStart(8)}  ${r.guard}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
