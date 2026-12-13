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
const READS = new Set(["expect", "invoke", "call", "scope", "for", "refused"]);
const TARGET_KEYS = ["targetFactionSeat", "targetLocationId", "targetCardId", "targetRace"];
const targetOf = c => JSON.stringify(Object.fromEntries(TARGET_KEYS.filter(k => c[k] !== undefined && c[k] !== null).map(k => [k, c[k]])));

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
  // A target choice is any Conflict Round choice after which a still-declared conflict carries a target it did not
  // carry before (the detector's rule, whatever the prompt's flow). For a selection of several prompts (a target,
  // then a host), the selection starts at the first of the chooser's contiguous non-declare choices before it.
  const named = (v, k) => v.op === "choose" && v.phase === "conflict" && v.before?.flow !== "declare" && v.conflicts.some(c => {
    if (c.status !== "declared") return false;
    const was = (visits[k - 1]?.conflicts ?? []).find(p => p.id === c.id);
    return targetOf(c) !== "{}" && (!was || targetOf(was) !== targetOf(c));
  });
  const targets = visits.map((v, k) => ({ v, k })).filter(({ v, k }) => named(v, k)).map(({ v, k }) => {
    let s = k;
    while (s > 0 && visits[s - 1].op === "choose" && visits[s - 1].phase === "conflict" && visits[s - 1].before?.flow !== "declare" && visits[s - 1].before?.chooser === v.before?.chooser && !named(visits[s - 1], s - 1)) s--;
    return { v: visits[s], k: s };
  });
  if (!targets.length) return null;
  if (record.error || record.failed?.length) return { skip: "the case does not pass on the current engine" };
  const moves = [], review = [];
  // A target selection (the target choice and any further choices until its conflict exists) moves only if
  // its conflict is still `declared` when the selection ends: another seat declares before reveal. A selection
  // whose conflict is created already revealed, or never created, keeps its place.
  const groups = new Map(), used = new Set(), revealing = new Map();
  const step = v => test.steps[Number(v.path)];
  const MOVABLE = new Set(["choose", "restart", "bind", ...READS]);
  const movable = ({ block, at }) =>
    block.some(v => String(v.path).includes("/")) ? "a target selection is nested in scope/for/refused"
    : block.some((v, i) => Number(v.path) !== Number(block[0].path) + i) ? `the target selection at step ${at} is not contiguous`
    : block.some(v => !MOVABLE.has(v.op)) ? `the target selection at step ${at} writes state inside it` : null;
  for (const t of targets) {
    if (used.has(t.k)) continue;
    const chooser = t.v.before.chooser;
    // The selection runs from the target choice through its follow-up prompts (e.g. a copy's destination host)
    // to the step after which the prompt goes to another declarer or leaves the chooser.
    let end = t.k;
    while (end < visits.length - 1) {
      const a = visits[end].after;
      if (!a || a.flow === "declare" || a.flow === "action" || !a.flow || a.chooser !== chooser) break;
      end++;
    }
    // Steps just before the choice that belong to it move with it: binds feeding its command id, and checks of the target prompt.
    let start = t.k;
    while (start > 0 && !used.has(start - 1) && !String(visits[start - 1].path).includes("/")) {
      const prev = step(visits[start - 1]) ?? {};
      const feeds = prev.op === "bind" && visits.slice(t.k, end + 1).some(v => JSON.stringify(step(v) ?? {}).includes("${" + prev.as + "}"));
      const checksPrompt = prev.op === "expect" && /^state\.pending\b/.test(String(prev.path ?? ""));
      if (!feeds && !checksPrompt) break;
      start--;
    }
    const before = new Set((visits[start - 1]?.conflicts ?? []).map(c => c.id));
    const made = visits[end].conflicts.filter(c => !before.has(c.id));
    if (!made.length) continue;
    if (made.length !== 1) return { skip: `the target selection at step ${t.v.path} created ${made.length} conflicts` };
    const block = visits.slice(start, end + 1);
    for (let k = start; k <= end; k++) used.add(k);
    const entry = { block, conflict: made[0], at: t.v.path };
    // The last declarer's selection reveals the round itself; it joins a group only if earlier ones wait for that reveal.
    if (made[0].status !== "declared") { revealing.set(end, entry); continue; }
    const bad = movable(entry);
    if (bad) return { skip: bad };
    const reveal = visits.findIndex((v, k) => k > end && v.conflicts.some(c => c.id === made[0].id && c.status !== "declared"));
    if (reveal < 0) return { skip: `the conflict of the target selection at step ${t.v.path} is never revealed in this test` };
    if (!["choose", "command", "invoke", "action", "call"].includes(visits[reveal].op)) return { skip: `step ${visits[reveal].path} reveals by writing state (${visits[reveal].op}); the new engine would not prompt` };
    if (String(visits[reveal].path).includes("/")) return { skip: "reveal happens inside a nested step" };
    const nonChoice = block.filter(v => v.op !== "choose" && v.op !== "bind").map(v => Number(v.path));
    if (nonChoice.length) review.push({ reason: "checks or restarts move with the target selection", steps: nonChoice });
    (groups.get(reveal) ?? groups.set(reveal, []).get(reveal)).push(entry);
  }
  for (const [reveal, group] of groups) {
    const last = revealing.get(reveal);
    if (last) {
      const bad = movable(last);
      if (bad) return { skip: bad };
      group.push(last);
    }
    const moved = new Set(group.flatMap(({ block }) => block.map(v => Number(v.path))));
    // The new engine reveals on the step that ends the declarations: the reveal step itself, or the last unmoved step before it.
    let anchor = Number(visits[reveal].path);
    while (moved.has(anchor)) anchor--;
    const order = [...group].sort((a, b) => a.conflict.declarationOrder - b.conflict.declarationOrder);
    // D1 checks only accepted choices: a rejected attempt (allowError) is not on offer by design.
    moves.push({ anchor, steps: order.flatMap(({ block, conflict }) => block.map(v => ({ oldIndex: Number(v.path), conflictId: conflict.id,
      ...(v.op === "choose" && v.chosen && !step(v)?.allowError ? { option: v.chosen, prompt: { kind: v.before.kind, flow: v.before.flow, chooser: v.before.chooser } } : {}) }))) });
    const first = Math.min(...moved);
    const reads = [];
    for (let s = first + 1; s <= anchor; s++) if (!moved.has(s) && READS.has(test.steps[s]?.op)) reads.push(s);
    if (reads.length) review.push({ reason: "steps between declaration and initiation read the board before the target is named", steps: reads });
  }
  if (!moves.length) return null;
  // The old engine first fails at the first moved command: moved binds and checks still pass there.
  const all = reorder(test.steps.length, moves);
  const fail = all.findIndex((old, k) => old !== k && ["choose", "command", "action"].includes(test.steps[old]?.op));
  return { moves, firstFailure: fail < 0 ? null : fail, review };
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
    const edits = [];
    const tree = parseSpans(text);
    // A unit is one reorderable step list: a plain test, or a template shared by its instances (matrix files),
    // which expand step for step, so one reorder of the template serves every instance.
    const units = new Map();
    for (const record of lines) {
      const index = (data.tests ?? []).findIndex(t => t.name === record.test);
      const instance = (data.instances ?? []).find(i => i.name === record.test);
      let key, steps, spans;
      if (index >= 0 && data.tests.filter(t => t.name === record.test).length === 1) { key = `test:${index}`; steps = data.tests[index].steps; spans = tree.fields.tests.items[index].fields.steps.items; }
      else if (instance) { const t = data.templates.findIndex(x => x.id === instance.template); key = `template:${t}`; steps = data.templates[t].steps; spans = tree.fields.templates.items[t].fields.steps.items; }
      else { entry.tests.push({ test: record.test, skip: "test name missing or not unique" }); continue; }
      const unit = units.get(key) ?? units.set(key, { steps, spans, members: [] }).get(key);
      const plan = planTest({ steps }, record);
      unit.members.push({ record, plan, order: plan && !plan.skip ? reorder(steps.length, plan.moves) : null });
    }
    for (const [key, unit] of units) {
      const identity = unit.steps.map((_, k) => k);
      const orders = unit.members.map(m => JSON.stringify(m.order ?? identity));
      const skipped = unit.members.find(m => m.plan?.skip);
      const disagree = key.startsWith("template:") && new Set(orders).size > 1;
      for (const { record, plan, order } of unit.members) {
        if (skipped) { entry.tests.push({ test: record.test, skip: plan?.skip ?? `another instance of its template: ${skipped.plan.skip}` }); continue; }
        if (disagree) { entry.tests.push({ test: record.test, skip: "the instances of its template need different step orders" }); continue; }
        if (!plan) continue;
        const newIndex = new Map(order.map((old, k) => [old, k]));
        const unchanged = order.every((old, k) => old === k);
        entry.tests.push({
          // The old engine fails at the step that now stands where the first target choice was (steps before it keep their index).
          test: record.test, unit: key, firstFailure: unchanged ? null : plan.firstFailure, review: plan.review,
          moves: plan.moves.flatMap(m => m.steps.map(s => ({ ...s, newIndex: newIndex.get(s.oldIndex) }))), unchanged,
        });
      }
      const order = skipped || disagree ? null : JSON.parse(orders[0]);
      if (order && !order.every((old, k) => old === k)) edits.push({ steps: unit.spans, order });
    }
    if (flag === "--write" && edits.length) {
      // Splice from the end so earlier offsets stay valid; each element keeps its own text.
      for (const { steps, order } of edits.sort((a, b) => b.steps[0].start - a.steps[0].start)) text = splice(text, steps, order);
      // Check D3 at write time: same steps, same expectation count, only the order changed.
      const after = JSON.parse(text);
      const key = t => JSON.stringify([...t.steps].map(s => JSON.stringify(s)).sort());
      for (const field of ["tests", "templates"]) (after[field] ?? []).forEach((t, k) => { if ((t.name ?? t.id) !== (data[field][k].name ?? data[field][k].id) || key(t) !== key(data[field][k])) throw new Error(`${file}: ${t.name ?? t.id} changed beyond step order`); });
      if (JSON.stringify(after.instances ?? null) !== JSON.stringify(data.instances ?? null)) throw new Error(`${file}: instances changed`);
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
  const tc = (path, chooser, conflicts, after) => ({ path, op: "choose", phase: "conflict", turn: 1, before: { kind: "target", flow: "faction-conflict-target", chooser }, after, chosen: [chooser], conflicts });
  const record = { visits: [
    { path: 0, op: "base", turn: 1, conflicts: [] },
    { path: 1, op: "choose", phase: "conflict", turn: 1, before: { kind: "declare", flow: "declare" }, conflicts: [] },
    tc(2, "A", [c("c1", "declared", 0)], { flow: "declare", chooser: "B" }),
    { path: 3, op: "choose", phase: "conflict", turn: 1, before: { kind: "declare", flow: "declare" }, conflicts: [c("c1", "declared", 0)] },
    tc(4, "B", [c("c1", "initiated", 0), c("c2", "initiated", 1)], { flow: "action", chooser: "A" }),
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
