// Ranks the guards of a case report by tests unlocked per 100 TypeScript characters.
//
//   node tools/kernel-parity/rank-guards.mjs [report.json] [--top 40] [--json <file>]
//   node tools/kernel-parity/rank-guards.mjs --self-test
//
// A guard's size is known when its message ends in an op or method name. shortcut: it counts that
// block only (whitespace collapsed), not its callees; add callee sizes if the ranking misleads.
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

const charCount = (text) => text.replace(/\s+/g, " ").trim().length;

// The TypeScript behind a guard message, or undefined when it names none we can find.
function sizeOf(guard, ops, methods) {
  const name = guard.match(/(?:^|: |^no translated method )`?(\w+)`?$/)?.[1];
  if (!name) return;
  const op = ops.filter((b) => b.op === name).map((b) => b.body);
  const method = (methods.get(name) ?? []).map((d) => d.text);
  const opFirst = /applyOps| op\b/.test(guard);
  const [kind, texts] = (opFirst ? op.length : !method.length) ? ["op", op] : ["method", method];
  if (texts.length) return { name, kind, chars: texts.reduce((n, t) => n + charCount(t), 0) };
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
    .sort((a, b) => (b.chars ? b.tests / b.chars : -1) - (a.chars ? a.tests / a.chars : -1) || b.tests - a.tests);
}

function selfTest() {
  const t = (detail, file, outcome = "unsupported") => ({ detail, file, outcome });
  const rows = rank(
    [t("step 1: no size here", "a"), t("step 2: no size here", "a"), t("step 1: no size here", "b"),
      t("step 4: not translated yet: applyOps: another reward op: small", "a"),
      t("no translated method big", "a"), t("no translated method big", "b"), t("small", "a", "pass"), t("not translated yet: big", "c")],
    [{ op: "small", body: "x(  );\n" }],
    new Map([["big", [{ text: "abcd;".repeat(20) }]]]),
  );
  assert.deepEqual(rows.map((r) => [r.guard, r.tests, r.files, r.chars]), [
    ["applyOps: another reward op: small", 1, 1, 5],
    ["no translated method big", 2, 2, 100],
    ["big", 1, 1, 100],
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
  console.log(`report: ${path}\n${rows.length} guards, ${rows.filter((r) => r.chars).length} with a known size`);
  console.log(" tests files  chars  t/100c  guard");
  for (const r of rows.slice(0, Number(value("--top") ?? 40))) {
    console.log(`${String(r.tests).padStart(6)}${String(r.files).padStart(6)}${String(r.chars ?? "?").padStart(7)}${(r.chars ? (100 * r.tests / r.chars).toFixed(1) : "?").padStart(8)}  ${r.guard}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
