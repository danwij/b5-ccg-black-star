// Bug 12 case migration: move each choice that answers a declaration-time target prompt to the
// initiation step (after reveal), in declaration order. Reads the recorder's output
// (tools/cases/bug12-record.test.ts, B12_RECORD_OUT) and edits case files as text, so each file
// keeps its own formatting.
//
//   node tools/cases/migrate-bug12.mjs <records dir> <manifest.json> [--write]
//
// Without --write it only writes the manifest. With --write it also edits the case files and saves the
// recorded old-engine final states of every migrated test to tools/cases/bug12-oracle/ (the committed
// acceptance oracle; same format as the records, so B12_RECORDS can point at it). The manifest lists, per test: the moves (old/new
// index and the prompt the moved step must meet on the new engine, for check D1), the step at which
// the old engine must first fail, and the hand-review lists (cases the script does not migrate,
// and migrated cases with expectations that now run before the target is named).
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const CASES = fileURLToPath(new URL("../../packages/rules-fixtures/cases/", import.meta.url));
const ORACLE = fileURLToPath(new URL("./bug12-oracle/", import.meta.url));
// The declaration-time target flows (bug-12 plan §1, "Declaration").
const TARGET_FLOWS = new Set([
  "faction-conflict-target", "fleet-conflict-target", "location-conflict-target", "character-conflict-target",
  "agenda-conflict-target", "discard-character-conflict-target", "any-in-play-conflict-target", "faction-pair-conflict-target",
  "multilateral-targets", "war-target", "race-conflict-target", "printed-conflict-target", "time-jump-target", "bluff-target", "arms-race-target",
]);
const READS = new Set(["expect", "invoke", "call", "scope", "for", "refused"]);

/** Offsets of a JSON text: `spanOf(text, pathKeys)` returns [start, end) of the value at that path, and element spans of arrays. */
function parseSpans(text) {
  let i = 0;
  const ws = () => { while (/\s/.test(text[i])) i++; };
  const value = () => {
    ws();
    const start = i, c = text[i];
    if (c === "{") {
      i++; const fields = {}; ws();
      if (text[i] === "}") { i++; return { start, end: i, fields }; }
      for (;;) { ws(); const key = value(); ws(); i++; /* : */ fields[JSON.parse(text.slice(key.start, key.end))] = value(); ws(); if (text[i++] === "}") break; }
      return { start, end: i, fields };
    }
    if (c === "[") {
      i++; const items = []; ws();
      if (text[i] === "]") { i++; return { start, end: i, items }; }
      for (;;) { items.push(value()); ws(); if (text[i++] === "]") break; }
      return { start, end: i, items };
    }
    if (c === "\"") { i++; while (text[i] !== "\"") i += text[i] === "\\" ? 2 : 1; i++; return { start, end: i }; }
    while (i < text.length && !/[\s,\]}]/.test(text[i])) i++;
    return { start, end: i };
  };
  return value();
}

/** Plan the moves of one recorded test. Returns { moves, firstFailure, review } or { skip: reason }. */
function planTest(test, record) {
  const visits = record.visits;
  const targets = visits.map((v, k) => ({ v, k })).filter(({ v }) => v.op === "choose" && v.phase === "conflict" && TARGET_FLOWS.has(v.before?.flow));
  if (!targets.length) return null;
  if (targets.some(({ v }) => String(v.path).includes("/"))) return { skip: "a target choice is nested in scope/for/refused" };
  if (new Set(targets.map(({ v }) => v.path)).size !== targets.length) return { skip: "a target choice step runs more than once" };
  if (record.error || record.failed?.length) return { skip: "the case does not pass on the current engine" };
  if (targets.some(({ v }) => !v.chosen)) return { skip: "a target choice submitted no option" };
  const moves = [], firstFailure = [], review = [];
  // Each target choice's conflict is revealed at the first later visit where it is no longer `declared`.
  // Choices revealed by the same visit form one group and move after it, in declaration order.
  const groups = new Map();
  for (const t of targets) {
    const before = new Set((visits[t.k - 1]?.conflicts ?? []).map(c => c.id));
    const made = t.v.conflicts.filter(c => !before.has(c.id));
    if (made.length !== 1) return { skip: `target choice at step ${t.v.path} created ${made.length} conflicts` };
    t.conflict = made[0];
    const reveal = visits.findIndex((v, k) => k >= t.k && v.conflicts.some(c => c.id === t.conflict.id && c.status !== "declared"));
    if (reveal < 0) return { skip: `the conflict of the target choice at step ${t.v.path} is never revealed in this test` };
    if (!["choose", "command", "invoke", "action", "call"].includes(visits[reveal].op)) return { skip: `step ${visits[reveal].path} reveals by writing state (${visits[reveal].op}); the new engine would not prompt` };
    if (String(visits[reveal].path).includes("/")) return { skip: "reveal happens inside a nested step" };
    (groups.get(reveal) ?? groups.set(reveal, []).get(reveal)).push(t);
  }
  for (const [reveal, group] of groups) {
    const moved = new Set(group.map(({ v }) => Number(v.path)));
    // The new engine reveals on the step that ends the declarations: the reveal step itself, or the last unmoved step before it.
    let anchor = Number(visits[reveal].path);
    while (moved.has(anchor)) anchor--;
    const order = [...group].sort((a, b) => a.conflict.declarationOrder - b.conflict.declarationOrder);
    moves.push({ anchor, steps: order.map(({ v, conflict }) => ({ oldIndex: Number(v.path), conflictId: conflict.id, option: v.chosen, prompt: { kind: v.before.kind, flow: v.before.flow, chooser: v.before.chooser } })) });
    const first = Math.min(...moved);
    // Only a group that really moves fails on the old engine.
    if (reorder(test.steps.length, [moves.at(-1)]).some((old, k) => old !== k)) firstFailure.push(first);
    const reads = [];
    for (let s = first + 1; s <= anchor; s++) if (!moved.has(s) && READS.has(test.steps[s]?.op)) reads.push(s);
    if (reads.length) review.push({ reason: "steps between declaration and initiation read the board before the target is named", steps: reads });
  }
  return { moves, firstFailure: firstFailure.length ? Math.min(...firstFailure) : null, review };
}

/** Reorder the array elements `steps` (spans in `text`) to `order`, keeping each element's text and the separators in place. */
function splice(text, steps, order) {
  const parts = steps.map(s => text.slice(s.start, s.end));
  const separators = steps.slice(1).map((s, k) => text.slice(steps[k].end, s.start));
  let body = parts[order[0]];
  for (let k = 1; k < order.length; k++) body += separators[k - 1] + parts[order[k]];
  return text.slice(0, steps[0].start) + body + text.slice(steps.at(-1).end);
}

/** Apply the planned moves to the test's steps: new step order (old indices). */
function reorder(count, moves) {
  const moved = new Set(moves.flatMap(m => m.steps.map(s => s.oldIndex)));
  const out = [];
  for (let s = 0; s < count; s++) {
    if (!moved.has(s)) out.push(s);
    for (const m of moves) if (m.anchor === s) out.push(...m.steps.map(x => x.oldIndex));
  }
  if (out.length !== count || new Set(out).size !== count) throw new Error("reorder lost or duplicated a step");
  return out;
}

function main() {
  const [records, manifestPath, flag] = process.argv.slice(2);
  if (!records || !manifestPath) throw new Error("usage: migrate-bug12.mjs <records dir> <manifest.json> [--write]");
  const manifest = { generated: new Date().toISOString(), files: [] };
  for (const name of readdirSync(records).filter(n => n.endsWith(".jsonl.gz")).sort()) {
    const file = name.replace(/\.jsonl\.gz$/, "").replace(/__/g, "/");
    const lines = gunzipSync(readFileSync(join(records, name))).toString("utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
    let text = readFileSync(join(CASES, file), "utf8");
    const data = JSON.parse(text);
    const entry = { file, tests: [] };
    // Template-expanded files (matrix) have no literal tests to move; their template is migrated by hand.
    if (!Array.isArray(data.tests)) { manifest.files.push({ file, skip: "template-expanded file", tests: lines.map(r => ({ test: r.test, skip: "template-expanded file" })) }); continue; }
    const edits = [];
    const tree = parseSpans(text);
    for (const record of lines) {
      const index = data.tests.findIndex(t => t.name === record.test);
      if (index < 0 || data.tests.filter(t => t.name === record.test).length > 1) { entry.tests.push({ test: record.test, skip: "test name missing or not unique" }); continue; }
      const test = data.tests[index];
      const plan = planTest(test, record);
      if (!plan) continue;
      if (plan.skip) { entry.tests.push({ test: record.test, skip: plan.skip }); continue; }
      const order = reorder(test.steps.length, plan.moves);
      const newIndex = new Map(order.map((old, k) => [old, k]));
      entry.tests.push({
        // The old engine fails at the step that now stands where the first target choice was (steps before it keep their index).
        test: record.test, firstFailure: order.every((old, k) => old === k) ? null : plan.firstFailure, review: plan.review,
        moves: plan.moves.flatMap(m => m.steps.map(s => ({ ...s, newIndex: newIndex.get(s.oldIndex) }))),
        unchanged: order.every((old, k) => old === k),
      });
      const steps = tree.fields.tests.items[index].fields.steps.items;
      if (!order.every((old, k) => old === k)) edits.push({ steps, order });
    }
    if (flag === "--write" && edits.length) {
      // Splice from the end so earlier offsets stay valid; each element keeps its own text.
      for (const { steps, order } of edits.sort((a, b) => b.steps[0].start - a.steps[0].start)) text = splice(text, steps, order);
      // Check D3 at write time: same steps, same expectation count, only the order changed.
      const after = JSON.parse(text);
      const key = t => JSON.stringify([...t.steps].map(s => JSON.stringify(s)).sort());
      after.tests.forEach((t, k) => { if (t.name !== data.tests[k].name || key(t) !== key(data.tests[k])) throw new Error(`${file}: ${t.name} changed beyond step order`); });
      writeFileSync(join(CASES, file), text);
      const migrated = new Set(entry.tests.filter(t => t.moves && !t.unchanged).map(t => t.test));
      mkdirSync(ORACLE, { recursive: true });
      writeFileSync(join(ORACLE, name), gzipSync(lines.filter(r => migrated.has(r.test)).map(r => JSON.stringify({ test: r.test, finals: r.finals })).join("\n")));
    }
    if (entry.tests.length) manifest.files.push(entry);
  }
  const all = manifest.files.flatMap(f => f.tests);
  manifest.summary = {
    tests: all.length, migrated: all.filter(t => t.moves && !t.unchanged).length, unchanged: all.filter(t => t.unchanged).length,
    skipped: all.filter(t => t.skip).length, needsReview: all.filter(t => t.review?.length).length, movedSteps: all.reduce((n, t) => n + (t.unchanged ? 0 : t.moves?.length ?? 0), 0),
  };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  console.log(manifest.summary);
}

// Self-check of the reorder on a fixed example (runs with --self-check).
if (process.argv[2] === "--self-check") {
  const order = reorder(6, [{ anchor: 4, steps: [{ oldIndex: 3 }, { oldIndex: 1 }] }]);
  if (JSON.stringify(order) !== "[0,2,4,3,1,5]") throw new Error(`reorder self-check: ${order}`);
  const spans = parseSpans('{"a": [ {"x":1},\n  {"y":[2, "]"]} ]}');
  if (spans.fields.a.items.length !== 2) throw new Error("parse self-check");
  // Two seats declare with targets; seat B's target choice reveals. Both choices move after B's declaration.
  const c = (id, status, order) => ({ id, status, declarationOrder: order, declaredTurn: 1 });
  const tc = (path, chooser, conflicts) => ({ path, op: "choose", phase: "conflict", turn: 1, before: { kind: "target", flow: "faction-conflict-target", chooser }, chosen: [chooser], conflicts });
  const record = { visits: [
    { path: 0, op: "base", turn: 1, conflicts: [] },
    { path: 1, op: "choose", phase: "conflict", turn: 1, before: { kind: "declare", flow: "declare" }, conflicts: [] },
    tc(2, "A", [c("c1", "declared", 0)]),
    { path: 3, op: "choose", phase: "conflict", turn: 1, before: { kind: "declare", flow: "declare" }, conflicts: [c("c1", "declared", 0)] },
    tc(4, "B", [c("c1", "initiated", 0), c("c2", "initiated", 1)]),
    { path: 5, op: "expect", phase: "conflict", turn: 1, conflicts: [c("c1", "initiated", 0), c("c2", "initiated", 1)] },
  ] };
  const plan = planTest({ steps: [{ op: "base" }, { op: "choose" }, { op: "choose" }, { op: "choose" }, { op: "choose" }, { op: "expect" }] }, record);
  const planned = reorder(6, plan.moves);
  if (JSON.stringify(planned) !== "[0,1,3,2,4,5]" || plan.firstFailure !== 2) throw new Error(`planTest self-check: ${planned} ${plan.firstFailure}`);
  const sample = '{\n "tests": [\n  {\n   "steps": [\n    {"op": "a"},\n    {\n     "op": "b", "v": "]"\n    },\n    {"op": "c"}\n   ]\n  }\n ]\n}\n';
  const moved = splice(sample, parseSpans(sample).fields.tests.items[0].fields.steps.items, [0, 2, 1]);
  if (JSON.stringify(JSON.parse(moved).tests[0].steps.map(x => x.op)) !== '["a","c","b"]' || moved.length !== sample.length) throw new Error(`splice self-check: ${moved}`);
  console.log("self-check ok");
} else main();
