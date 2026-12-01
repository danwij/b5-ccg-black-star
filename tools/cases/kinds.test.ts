// The `every`, `typeOf` and missing-list `none` expectations: each passes on a base, and gate 3's mutation of each fails.
import { expect, it } from "vitest";
import { type CaseTest, mutated, runTest } from "./harness";

const test = { name: "kinds", steps: [
  { op: "base", base: "action/human-narn" },
  { op: "bind", path: "state.instances[*zone=deck]", as: "deck" },
  { op: "expect", path: "$deck", every: { zone: "deck" } },
  { op: "expect", path: "state.version", typeOf: "number" },
  { op: "expect", path: "state.nothingHere", none: { zone: "deck" } },
  { op: "expect", path: "state.nothingHere", typeOf: "undefined" },
] } as unknown as CaseTest;

it("new expectation kinds pass and their mutations fail", () => {
  const result = runTest(test);
  expect(result.error).toBeUndefined();
  expect(result.expectations.map(outcome => outcome.ok)).toEqual([true, true, true, true]);
  for (let n = 0; n < 4; n++) expect(runTest(mutated(test, n)).expectations.some(outcome => !outcome.ok), `mutation ${n}`).toBe(true);
});
