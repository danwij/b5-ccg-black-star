// The `every`, `typeOf` and missing-list `none` expectations, and `scope` with the `engine.` root and
// `throws`: each passes on a base, and gate 3's mutation of each (nested ones included) fails.
import { expect, it } from "vitest";
import { type CaseTest, expectationCount, mutated, prepare, runTest } from "./harness";

const passesAndMutationsFail = async (test: CaseTest, count: number) => {
  await prepare({ tests: [test] } as never);
  const result = runTest(test);
  expect(result.error).toBeUndefined();
  expect(result.expectations.map(outcome => outcome.ok)).toEqual(Array(count).fill(true));
  expect(expectationCount(test)).toBe(count);
  for (let n = 0; n < count; n++) expect(runTest(mutated(test, n)).expectations.some(outcome => !outcome.ok), `mutation ${n}`).toBe(true);
};

it("new expectation kinds pass and their mutations fail", async () => {
  await passesAndMutationsFail({ name: "kinds", steps: [
    { op: "base", base: "action/human-narn" },
    { op: "bind", path: "state.instances[*zone=deck]", as: "deck" },
    { op: "expect", path: "$deck", every: { zone: "deck" } },
    { op: "expect", path: "state.version", typeOf: "number" },
    { op: "expect", path: "state.nothingHere", none: { zone: "deck" } },
    { op: "expect", path: "state.nothingHere", typeOf: "undefined" },
  ] } as unknown as CaseTest, 4);
});

it("scope runs nested steps inside an engine method's or a module function's callback", async () => {
  await passesAndMutationsFail({ name: "scope", steps: [
    { op: "base", base: "action/human-narn" },
    { op: "scope", method: "withDiscardBatch", steps: [
      { op: "expect", path: "engine.discardBatch", equals: [] },
    ] },
    { op: "expect", path: "engine.discardBatch", absent: true },
    { op: "scope", function: "stats.withProjectionStatCache", args: [{ $ref: "state" }, { $catalog: true }], steps: [
      { op: "expect", path: "state.version", typeOf: "number" },
    ] },
    // `throws`: an error from a nested step ends the scope and is the expectation.
    { op: "scope", method: "withDiscardBatch", throws: "mechanic lab", steps: [
      { op: "invoke", method: "installLab", args: [{ extraInfluence: 0, note: "", placements: [] }] },
    ] },
  ] } as unknown as CaseTest, 4);
});
