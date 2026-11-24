import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Comparison, compareCommand, compareProjections, EXPECTED_DETECTION, inject, INJECTIONS, type Projection,
} from "./shadow-compare";

const comparison = new Comparison();
const reversed = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).reverse()) as T;

const state = () => ({
  matchId: "m",
  version: 3,
  phase: "action",
  status: "playing",
  randomState: 11,
  randomLog: ["a"],
  instances: {
    c1: { id: "c1", zone: "play", ownerSeat: "s1" },
    c2: { id: "c2", zone: "hand", ownerSeat: "s2" },
  },
  receipts: { "x-1": { ok: true, commandId: "x-1", version: 3, events: [] } },
  factions: [{ seatId: "s1", influence: 2 }, { seatId: "s2", influence: 4 }],
  pending: null,
});
const result = () => ({ ok: true, commandId: "x-1", version: 3, events: [{ sequence: 1, type: "t", summary: "s", data: { a: 1, b: 2 } }] });
const projections = (): Projection[] => [{ recipient: "s1", seat: { version: 3 }, events: [] }, { recipient: null, events: [] }];

describe("shadow comparison rule", () => {
  it("ignores struct field order", () => {
    const expected = state();
    const actual = reversed(state());
    actual.instances = { c1: reversed(actual.instances.c1), c2: actual.instances.c2 };
    expect(comparison.first("state", expected, actual)).toBeUndefined();
  });

  it("compares record entries in insertion order", () => {
    const actual = state();
    actual.instances = reversed(actual.instances);
    const difference = comparison.first("state", state(), actual);
    expect(difference?.path).toBe('$["instances"]');
    expect(difference?.pattern).toBe("state.instances");
    expect(difference?.detail).toMatch(/record order differs at entry 0/);
  });

  it("compares arrays in order and reports the first differing element", () => {
    const actual = state();
    actual.factions.reverse();
    expect(comparison.first("state", state(), actual)?.path).toBe('$["factions"][0]["seatId"]');
  });

  it("distinguishes missing fields from null and from extra fields", () => {
    const missing: Record<string, unknown> = state();
    delete missing.pending;
    expect(comparison.first("state", state(), missing)?.detail).toBe("missing in Rust");
    expect(comparison.first("state", missing, state())?.detail).toBe("only in Rust");
  });

  it("follows recursive types back to the enclosing record positions", () => {
    expect(comparison.isRecord("state.instances")).toBe(true);
    expect(comparison.isRecord("state.factions.[]")).toBe(false);
    const nested = (instances: object) => ({ continuityRuleChoice: { checkpoint: { instances } } });
    const difference = comparison.first("state", nested(state().instances), nested(reversed(state().instances)));
    expect(difference?.pattern).toBe("state.instances");
  });
});

describe("shadow command verdicts", () => {
  it("reports result, random state and checkpoint differences as separate columns", () => {
    const expected = { result: result(), state: state() };
    expect(compareCommand(comparison, expected, { result: result(), state: state() })).toEqual({ verdict: "match" });
    const badResult = { ...result(), version: 4 };
    expect(compareCommand(comparison, expected, { result: badResult, state: state() })).toMatchObject({ at: "result" });
    expect(compareCommand(comparison, expected, { result: result(), state: { ...state(), randomLog: [] } })).toMatchObject({ at: "random" });
    expect(compareCommand(comparison, expected, { result: result(), state: { ...state(), phase: "draw" } })).toMatchObject({ at: "state" });
  });

  it("detects every injected mismatch and accepts reordered struct fields", () => {
    const expected = { result: result(), state: state() };
    const actual = { result: result(), state: state(), projections: projections() };
    for (const kind of INJECTIONS) {
      const corrupted = inject(kind, actual);
      expect(corrupted, kind).toBeDefined();
      if (!corrupted) continue;
      const verdict = compareCommand(comparison, expected, corrupted);
      const projection = compareProjections(comparison, projections(), corrupted.projections);
      const detected = verdict.verdict === "diverged" ? verdict.at : projection ? "projection" : "none";
      expect(detected, kind).toBe(EXPECTED_DETECTION[kind]);
    }
    // The original must be untouched by injection.
    expect(compareCommand(comparison, expected, actual)).toEqual({ verdict: "match" });
  });
});

describe("generated record paths", () => {
  it("are current with model.ts", () => {
    const script = fileURLToPath(new URL("./record-paths.mjs", import.meta.url));
    const run = spawnSync(process.execPath, [script, "--check"], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
  }, 60_000);

  // Validation workspaces copy tools/kernel-parity but not the Rust crate; skip there, visibly.
  const crate = fileURLToPath(new URL("../../crates/b5-kernel/src/model", import.meta.url));
  it.skipIf(!existsSync(crate))("and the generated Rust model are current with the TypeScript types", () => {
    const script = fileURLToPath(new URL("./rust-model.mjs", import.meta.url));
    const run = spawnSync(process.execPath, [script, "--check"], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
  }, 60_000);
});

describe("coverage report", () => {
  it("separates the pilot, orders translation by commands per character and lists unexecuted methods", () => {
    const run = mkdtempSync(join(tmpdir(), "b5-coverage-"));
    try {
      // Real engine method names, so the report finds their sizes in engine.ts.
      const methods = ["autoOption", "executeCommandBody", "race", "zoneSeat", "freeCharacterEntryActions"];
      writeFileSync(join(run, "methods-k.json"), JSON.stringify(methods));
      mkdirSync(join(run, "commands"));
      const file = "packages/x.test.ts";
      const command = (test: string, category: string, verdict: string, footprint: number, ops?: string[]) => ({
        type: "command", file, test, category, verdict, footprint, ops, kind: "submitChoice",
        status: category === "gameplay" ? "playing" : "setup", flow: category === "gameplay" ? "action" : null,
      });
      const lines = [
        { type: "file", file, methods: "k", addonSha256: "a", engineSha256: "e", injecting: false, cap: 2000 },
        command("t1", "setup", "match", 0),
        command("t1", "gameplay", "match", 1, ["gainInfluence"]),
        command("t1", "gameplay", "match", 1),
        command("t2", "gameplay", "match", 1),
        command("t2", "gameplay", "needs-gameplay", 2, ["gainInfluence", "readyAction"]),
        command("t3", "gameplay", "ts-stubbed", 1),
        { type: "footprint", file, id: 0, methods: [0] },
        { type: "footprint", file, id: 1, methods: [0, 1] },
        { type: "footprint", file, id: 2, methods: [0, 1, 2] },
        { type: "called", file, methods: [0, 1, 2, 3] },
      ];
      writeFileSync(join(run, "commands", "1-x.jsonl"), `${lines.map(line => JSON.stringify(line)).join("\n")}\n`);
      const script = fileURLToPath(new URL("./coverage-report.mjs", import.meta.url));
      const result = spawnSync(process.execPath, [script, run, "--out", join(run, "report")], { encoding: "utf8" });
      expect(result.status, result.stderr).toBe(0);
      const report = JSON.parse(readFileSync(join(run, "report", "rust-port-coverage.json"), "utf8"));
      expect(report.headline).toMatchObject({ gameplayMatched: 3, gameplayTotal: 4, stubbedGameplay: 1, testsMatched: 1, tests: 3 });
      expect(report.pilot.methods).toEqual(["autoOption"]);
      expect(report.translationOrder.map((step: { method: string; unlocked: number }) => [step.method, step.unlocked]))
        .toEqual([["executeCommandBody", 3], ["race", 4]]);
      expect(report.byOp.find((entry: { group: string }) => entry.group === "gainInfluence")).toMatchObject({ match: 1, "needs-gameplay": 1 });
      const byName = Object.fromEntries(report.methods.map((entry: { name: string }) => [entry.name, entry]));
      expect(byName.zoneSeat).toMatchObject({ commands: 0, calledOutsideCommands: true });
      expect(byName.freeCharacterEntryActions).toMatchObject({ commands: 0, calledOutsideCommands: false });
      expect(byName.executeCommandBody.characters).toBeGreaterThan(0);
      const markdown = readFileSync(join(run, "report", "rust-port-coverage.md"), "utf8");
      expect(markdown).toMatch(/Never executed \(1\)[\s\S]*`freeCharacterEntryActions`/);
    } finally {
      rmSync(run, { recursive: true, force: true });
    }
  }, 60_000);
});
