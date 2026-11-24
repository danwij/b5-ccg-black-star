import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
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
});
