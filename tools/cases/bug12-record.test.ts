// Bug 12 recorder. With B12_RECORD_OUT=<fresh dir>, runs every case test that declares a conflict on the
// current (declaration-time target) engine and writes, per case file, one gzipped JSONL line per test:
// each step visit with the pending prompt before it and the conflicts after it (so the migration can see
// which choices answer a declaration-time target prompt and where reveal happens), plus every engine's
// final state as the acceptance oracle for the migrated case. Optional B12_RECORD_FILES=<a,b>: only those files.
//
// Checks of the migrated cases (manifest from tools/cases/migrate-bug12.mjs), report to B12_CHECK_OUT:
//   B12_CHECK=<manifest> B12_RECORDS=<records dir> B12_CHECK_MODE=old  current engine: each migrated test
//     must first fail at its manifest `firstFailure` step (the target prompt is still at declaration).
//   B12_CHECK_MODE=new  bug-12 engine: D1 every moved step meets the recorded prompt (kind, flow, chooser,
//     option offered); D2 every engine's final state equals the recorded one after normalize(); D4 passes.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import type { Engine } from "@b5/engine-kernel";
import { lastCapturedCommand, registerEngine, startCapture, stopCapture } from "./capture";
import { CASES_DIR, caseFiles, prepare, readCase, runTest, type CaseTest, type Step } from "./harness";

const out = process.env.B12_RECORD_OUT;
const only = process.env.B12_RECORD_FILES?.split(",");

/** JSON-pointer-like paths of every step, nested ones included (`3/steps/1`). */
function stepPaths(steps: Step[], prefix = ""): Map<Step, string> {
  const paths = new Map<Step, string>();
  steps.forEach((step, i) => {
    const path = `${prefix}${i}`;
    paths.set(step, path);
    if (Array.isArray(step.steps)) for (const [inner, p] of stepPaths(step.steps as Step[], `${path}/steps/`)) paths.set(inner, p);
  });
  return paths;
}

/** A test declares if any step chooses a `declare…` option or sends the `declare` command. */
export function declares(test: CaseTest): boolean {
  return JSON.stringify(test.steps).match(/"(option|options)":\s*\[?"declare|"kind":\s*"declare"/) !== null;
}

type EngineState = { phase?: string; turn?: number; pending?: { kind?: string; chooserSeat?: string; prompt?: string; resume?: { flow?: string } } | null; conflicts?: Array<Record<string, unknown>> };
const pendingOf = (engine?: Engine) => {
  const p = (engine?.state as unknown as EngineState | undefined)?.pending;
  return p ? { kind: p.kind, flow: p.resume?.flow, chooser: p.chooserSeat, prompt: p.prompt } : null;
};
const CONFLICT_KEYS = ["id", "status", "initiatorSeat", "cardInstanceId", "behaviorId", "declarationOrder", "declaredTurn", "targetFactionSeat", "targetLocationId", "targetCardId", "targetRace", "faceDown"];
const conflictsOf = (engine?: Engine) => ((engine?.state as unknown as EngineState | undefined)?.conflicts ?? []).map(c => Object.fromEntries(CONFLICT_KEYS.filter(k => c[k] !== undefined).map(k => [k, c[k]])));

/**
 * The oracle comparison ignores only ids, the target-announcement log text and command-order
 * bookkeeping: event lines that mention a target are dropped, event sequence numbers and the serial
 * counter go, and every id-like string (`prefix-<n>`, whole or inside another string or key) is
 * renamed by order of first appearance per prefix. Moving target choices after the other declarations
 * changes which command runs last and which command reveals a conflict, so the last command's
 * arguments (`currentArgs`), the per-command receipts, and the acting seat recorded on the
 * "reveals a … conflict" line are dropped too. Object keys are compared in sorted order.
 */
export function normalize(final: string): string {
  const state = JSON.parse(final) as Record<string, unknown> & { events?: Array<{ summary?: string; sequence?: number; data?: Record<string, unknown> }> };
  delete state.nextSerial;
  delete state.currentArgs;
  delete state.receipts;
  if (Array.isArray(state.events)) state.events = state.events.filter(e => !/\btarget/i.test(e.summary ?? "")).map(({ sequence: _s, ...rest }) => {
    if (/ reveals an? \w+ conflict\.$/.test(rest.summary ?? "") && rest.data) { const { commandActorSeatId: _a, ...data } = rest.data; return { ...rest, data }; }
    return rest;
  });
  const seen = new Map<string, Map<string, number>>();
  const rename = (prefix: string, value: string) => {
    const names = seen.get(prefix) ?? seen.set(prefix, new Map()).get(prefix)!;
    if (!names.has(value)) names.set(value, names.size);
    return `${prefix}#${names.get(value)}`;
  };
  // Keys sorted: a conflict now gets its target fields later, so its keys can be written in another order.
  const whole = JSON.stringify(state, (_key, value) => {
    if (value && typeof value === "object" && !Array.isArray(value)) return Object.fromEntries(Object.keys(value).sort().map(k => [k, (value as Record<string, unknown>)[k]]));
    if (typeof value !== "string") return value;
    const match = /^([a-z][a-z-]*?)-(\d+)$/.exec(value);
    return match ? rename(match[1], value) : value;
  });
  return whole.replace(/(?<![\w-])([a-z][a-z-]*?)-(\d+)(?![\w-])/g, (token, prefix: string) => rename(prefix, token));
}

type ManifestTest = { test: string; skip?: string; unchanged?: boolean; firstFailure?: number | null; moves?: Array<{ newIndex: number; option?: unknown; prompt?: { kind?: string; flow?: string; chooser?: string } }> };
const check = process.env.B12_CHECK;
if (check) {
  const manifest = JSON.parse(readFileSync(check, "utf8")) as { files: Array<{ file: string; tests: ManifestTest[] }> };
  const mode = process.env.B12_CHECK_MODE === "new" ? "new" : "old";
  const report: Array<Record<string, unknown>> = [];
  for (const entry of manifest.files) {
    const listed = entry.tests.filter(t => !t.skip && (mode === "new" || !t.unchanged));
    if (!listed.length) continue;
    it(`${mode} engine: ${entry.file}`, async () => {
      const cases = readCase(join(CASES_DIR, entry.file));
      await prepare(cases);
      const recorded = mode === "new" ? new Map(gunzipSync(readFileSync(join(process.env.B12_RECORDS!, `${entry.file.replace(/[\\/]/g, "__")}.jsonl.gz`))).toString("utf8").split("\n").filter(Boolean).map(l => JSON.parse(l) as { test: string; finals: string[] }).map(r => [r.test, r])) : undefined;
      for (const want of listed) {
        const test = cases.tests.find(t => t.name === want.test);
        if (!test) { report.push({ file: entry.file, test: want.test, problem: "test missing" }); continue; }
        if (mode === "old") {
          const run = runTest(test, undefined, true);
          const got = run.error?.step ?? run.expectations.find(e => !e.ok)?.step ?? null;
          if (got !== want.firstFailure) report.push({ file: entry.file, test: want.test, problem: "old engine failed elsewhere", expected: want.firstFailure, got, message: run.error?.message ?? run.expectations.find(e => !e.ok)?.detail });
          continue;
        }
        const problems: string[] = [];
        const moves = new Map((want.moves ?? []).map(m => [m.newIndex, m]));
        startCapture();
        let run;
        try {
          run = runTest(test, registerEngine, false, (step, engine, when) => {
            const move = when === "before" ? moves.get(test.steps.indexOf(step)) : undefined;
            if (!move?.prompt) return;
            const p = (engine?.state as unknown as EngineState & { pending?: { options?: Array<{ id: string }> } } | undefined)?.pending;
            const options = [move.option].flat();
            if (!p || p.kind !== move.prompt.kind || p.resume?.flow !== move.prompt.flow || p.chooserSeat !== move.prompt.chooser || !options.every(o => p.options?.some(x => x.id === o)))
              problems.push(`D1 step ${move.newIndex}: wanted ${JSON.stringify(move.prompt)} offering ${JSON.stringify(options)}, pending ${JSON.stringify(p ? { kind: p.kind, flow: p.resume?.flow, chooser: p.chooserSeat } : null)}`);
          });
        } finally {
          const finals = stopCapture().finals.map(normalize), oracle = recorded?.get(want.test)?.finals.map(normalize);
          if (!oracle) problems.push("D2: no recorded oracle");
          else if (finals.length !== oracle.length) problems.push(`D2: ${finals.length} engines, oracle ${oracle.length}`);
          else finals.forEach((f, k) => { if (f !== oracle[k]) { problems.push(`D2: engine ${k} final state differs from the oracle`); if (process.env.B12_CHECK_DIFF) { mkdirSync(process.env.B12_CHECK_DIFF, { recursive: true }); writeFileSync(join(process.env.B12_CHECK_DIFF, `${report.length}-${k}.json`), JSON.stringify({ test: want.test, got: JSON.parse(f), want: JSON.parse(oracle[k]) })); } } });
        }
        if (run?.error) problems.push(`D4: step ${run.error.step} ${run.error.message}`);
        for (const e of run?.expectations ?? []) if (!e.ok) problems.push(`D4: expectation at step ${e.step}: ${e.detail}`);
        if (problems.length) report.push({ file: entry.file, test: want.test, problems });
      }
    });
  }
  afterAll(() => writeFileSync(process.env.B12_CHECK_OUT ?? "bug12-check.json", JSON.stringify(report, null, 2) + "\n"));
} else if (out) {
  mkdirSync(out, { recursive: true });
  for (const file of caseFiles().filter(f => !only || only.includes(f))) {
    const cases = readCase(join(CASES_DIR, file));
    const tests = cases.tests.filter(declares);
    if (!tests.length) continue;
    describe(file, () => {
      it(`records ${tests.length} declaring tests`, async () => {
        await prepare(cases);
        const lines: string[] = [];
        for (const test of tests) {
          const paths = stepPaths(test.steps);
          const visits: Array<Record<string, unknown>> = [];
          let before: ReturnType<typeof pendingOf> = null, phase: string | undefined;
          startCapture();
          let run;
          try {
            run = runTest(test, registerEngine, false, (step, engine, when) => {
              const state = engine?.state as unknown as EngineState | undefined;
              if (when === "before") { before = pendingOf(engine); phase = state?.phase; return; }
              const last = step.op === "choose" ? lastCapturedCommand() : undefined;
              visits.push({ path: paths.get(step), op: step.op, phase, turn: state?.turn, before, after: pendingOf(engine), conflicts: conflictsOf(engine), chosen: last?.kind === "submitChoice" ? (last.args as { optionIds?: string[] }).optionIds : undefined });
            });
          } finally {
            const capture = stopCapture();
            lines.push(JSON.stringify({ test: test.name, visits, finals: capture.finals, parents: capture.parents, error: run?.error, failed: run?.expectations.filter(e => !e.ok).map(e => e.step) }));
          }
        }
        writeFileSync(join(out, `${file.replace(/[\\/]/g, "__")}.jsonl.gz`), gzipSync(lines.join("\n")));
        expect(lines.length).toBe(tests.length);
      });
    });
  }
} else {
  it.skip("bug 12 recorder: set B12_RECORD_OUT to run", () => {});
}
