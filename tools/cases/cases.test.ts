// Runs engine case files on the TypeScript engine. Default: every file in
// packages/rules-fixtures/cases, one vitest test per case test, one assertion per expectation.
// With CASES_GATES=<case file>, CASES_ORIGINAL=<capture of the original test> and CASES_REPORT,
// it runs the four gates for that file instead (tools/cases/verify.mjs drives this).
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Comparison } from "../kernel-parity/shadow-compare";
import { registerEngine, renameForeignIds, renameIds, startCapture, stopCapture, type Capture } from "./capture";
import { CASES_DIR, expectationCount, mutated, prepare, readCase, runTest, type CaseTest } from "./harness";

const gates = process.env.CASES_GATES;

if (!gates) {
  for (const file of readdirSync(CASES_DIR).filter(name => name.endsWith(".json")).sort()) {
    const cases = readCase(join(CASES_DIR, file));
    describe(file, () => {
      for (const test of cases.tests) it(test.name, async () => {
        await prepare(cases);
        const run = runTest(test);
        for (const outcome of run.expectations) expect(outcome.detail, `step ${outcome.step}`).toBeUndefined();
        expect(run.error, "a step failed").toBeUndefined();
      });
    });
  }
} else {
  it(`gates for ${gates}`, async () => {
    const cases = readCase(gates);
    await prepare(cases);
    // Same-named tests pair by occurrence: the case's second "x" with the original's second "x".
    const occurrence = (seen: Map<string, number>, name: string) => { const n = (seen.get(name) ?? 0) + 1; seen.set(name, n); return n === 1 ? name : `${name}#${n}`; };
    const originalSeen = new Map<string, number>();
    const originals = new Map(readFileSync(process.env.CASES_ORIGINAL ?? "", "utf8").split("\n").filter(Boolean)
      .map(line => JSON.parse(line) as Capture & { name: string; assertions: number }).map(entry => [occurrence(originalSeen, entry.name), entry]));
    const comparison = new Comparison();
    const report: Record<string, unknown>[] = [];
    const caseSeen = new Map<string, number>();
    const keys = cases.tests.map(test => occurrence(caseSeen, test.name));
    const named = new Set(keys);
    for (const [name, entry] of originals) {
      if (!named.has(name) && !cases.outOfScope?.some(out => out.name === entry.name)) report.push({ name, gate: "coverage", ok: false, detail: "original test has no case and is not listed out of scope" });
    }
    for (const [index, test] of cases.tests.entries()) report.push(...gatesFor(test, originals.get(keys[index]), comparison));
    writeFileSync(process.env.CASES_REPORT ?? "cases-report.json", JSON.stringify(report, null, 1));
  }, 600_000);
}

function gatesFor(test: CaseTest, original: (Capture & { assertions: number }) | undefined, comparison: Comparison) {
  const out: Record<string, unknown>[] = [];
  const add = (gate: string, ok: boolean, detail?: string) => out.push({ name: test.name, gate, ok, ...(detail ? { detail } : {}) });
  // Gate 1: it runs.
  startCapture();
  const run = runTest(test, registerEngine);
  const capture = stopCapture();
  const failed = run.expectations.filter(outcome => !outcome.ok);
  add("1-runs", !run.error && !failed.length, run.error ? `step ${run.error.step} (${run.error.op}): ${run.error.message}` : failed.map(outcome => `step ${outcome.step}: ${outcome.detail}`).join("; ") || undefined);
  // Gate 2: the same commands and states as the original test.
  if (!original) add("2-same", false, "no capture of the original test with this name");
  else add("2-same", ...sameRun(original, capture, comparison));
  // Gate 3: every expectation fails when its expected value changes.
  const total = expectationCount(test);
  const survivors: number[] = [];
  for (let n = 0; n < total; n += 1) {
    const result = runTest(mutated(test, n), undefined, true);
    if (!result.error && result.expectations.every(outcome => outcome.ok)) survivors.push(n);
  }
  add("3-can-fail", survivors.length === 0, survivors.length ? `expectations ${survivors.join(", ")} still pass when changed` : undefined);
  // Gate 4: no assertion dropped. Notes may account for assertions that need no translation. A `for`
  // runs its expectations once per combination, so the count is the larger of the steps and the outcomes.
  const noted = (test.notes ?? []).length, counted = Math.max(total, run.expectations.length);
  if (original) add("4-complete", counted + noted >= original.assertions, `case ${counted} expectations + ${noted} notes, original ${original.assertions} assertions`);
  return out;
}

/**
 * The original split as the case sees it. A base stands for its fixture's setup: the commands on
 * the engines it built and discarded, and the first `skip` commands on its own engine. Those are
 * left out and named `#base-<n>` in the order they ran, as make-bases names them; the other
 * commands are renumbered to the case's engines.
 */
function splitOriginal(full: Capture, raw: Capture) {
  const toCase = new Map<number, number>(), discardedOf = new Map<number, number>();
  let at = 0;
  raw.discarded.forEach((count, engine) => {
    for (let gone = 0; gone < count; gone += 1) discardedOf.set(at + gone, engine);
    at += count;
    toCase.set(at, engine);
    at += 1;
  });
  for (let original = at; original < full.finals.length; original += 1) toCase.set(original, raw.finals.length + original - at);
  const own = new Map<number, number>(), counter = new Map<number, number>();
  const setupNames: Array<[number, string, string]> = [];
  const nextName = (engine: number) => { const n = counter.get(engine) ?? 0; counter.set(engine, n + 1); return `#base-${n}`; };
  const kept: Capture["commands"] = [];
  for (const entry of full.commands) {
    const owner = discardedOf.get(entry.engine);
    if (owner !== undefined) { setupNames.push([owner, entry.id, nextName(owner)]); continue; }
    const engine = toCase.get(entry.engine) ?? entry.engine;
    const count = (own.get(engine) ?? 0) + 1;
    own.set(engine, count);
    if (count <= (raw.skips[engine] ?? 0)) { setupNames.push([engine, entry.id, nextName(engine)]); continue; }
    kept.push({ ...entry, engine });
  }
  return { kept, setupNames, finals: full.finals.filter((_, engine) => !discardedOf.has(engine)) };
}

// The shared comparison names its sides for the kernel shadow (TypeScript left, Rust right); here
// the left side is the original test and the right side the case run.
const sides = (detail: string) => detail.replace(/in Rust$/, "in the case").replace(/in TypeScript$/, "in the original");

function sameRun(original0: Capture, raw: Capture, comparison: Comparison): [boolean, string?] {
  const split = splitOriginal(original0, raw);
  const full: Capture = { ...original0, commands: split.kept, finals: split.finals };
  // Commands a base stands for (its fixture setup) are left out of the original, per engine, and
  // named `#base-<n>` as in the base file. The rest are named by their order in each run.
  // Fixtures can reuse a command ID on different engines (IDs built from nextSerial), so names are
  // kept per engine; an engine's own names win over the run-wide ones (a restarted engine still holds
  // its parent's receipts).
  type Names = { global: Map<string, string>; engines: Map<number, Map<string, string>> };
  const named = (): Names => ({ global: new Map(), engines: new Map() });
  const assign = (names: Names, engine: number, id: string, name: string) => {
    if (!names.global.has(id)) names.global.set(id, name);
    const own = names.engines.get(engine) ?? new Map<string, string>();
    own.set(id, name);
    names.engines.set(engine, own);
  };
  // An engine's names: the run-wide ones, then its ancestors' (a restarted engine holds its parent's
  // receipts), then its own. Restart lineage comes from the case run; the original has the same shape.
  const lineage = (engine: number): number[] => {
    const chain: number[] = [];
    for (let at = engine; at >= 0 && !chain.includes(at); at = raw.parents[at] ?? -1) chain.unshift(at);
    return chain;
  };
  const forEngine = (names: Names, engine: number) => new Map([...names.global, ...lineage(engine).flatMap(at => [...(names.engines.get(at) ?? [])])]);
  const originalNames = named();
  const { setupNames } = split;
  const kept = full.commands;
  // Compared commands claim the run-wide names first: a restarted engine inherits its parent's
  // receipts, while a base's setup ID only means something on that base's own engine.
  kept.forEach((entry, index) => assign(originalNames, entry.engine, entry.id, `#cmd-${index}`));
  for (const [engine, id, name] of setupNames) assign(originalNames, engine, id, name);
  const caseNames = named();
  raw.commands.forEach((entry, index) => assign(caseNames, entry.engine, entry.id, `#cmd-${index}`));
  const rename = (capture: Capture, commands: Capture["commands"], names: Names): Capture => ({
    ...capture,
    commands: commands.map(entry => {
      const map = forEngine(names, entry.engine);
      return { ...entry, result: renameIds(entry.result, map), state: renameForeignIds(renameIds(entry.state, map)) };
    }),
    finals: capture.finals.map((text, engine) => renameForeignIds(renameIds(text, forEngine(names, engine)))),
  });
  const original = rename(full, kept, originalNames);
  const actual = rename(raw, raw.commands, caseNames);
  const length = Math.max(original.commands.length, actual.commands.length);
  for (let index = 0; index < length; index += 1) {
    const left = original.commands[index], right = actual.commands[index];
    if (!left || !right) return [false, `command ${index}: original has ${original.commands.length} commands, case ${actual.commands.length}`];
    const head = (entry: typeof left) => JSON.stringify([entry.engine, entry.actor, entry.kind, entry.args, entry.ok, entry.error ?? null]);
    if (head(left) !== head(right)) return [false, `command ${index}: original ${head(left).slice(0, 300)}, case ${head(right).slice(0, 300)}`];
    const result = comparison.first("result", JSON.parse(left.result), JSON.parse(right.result));
    if (result) return [false, `command ${index} (${left.kind}) result differs at ${result.path}: ${sides(result.detail)}`];
    const state = comparison.first("state", JSON.parse(left.state), JSON.parse(right.state));
    if (state) return [false, `command ${index} (${left.kind}) after-state differs at ${state.path}: ${sides(state.detail)}`];
  }
  // Both captures number engines on first use, so an engine neither run used is in neither.
  const compared = actual.finals;
  if (original.finals.length !== compared.length) return [false, `original ended with ${original.finals.length} engines, case ${compared.length}`];
  for (const [index, final] of original.finals.entries()) {
    const state = comparison.first("state", JSON.parse(final), JSON.parse(compared[index]));
    if (state) return [false, `engine ${index} final state differs at ${state.path}: ${sides(state.detail)}`];
  }
  return [true];
}
