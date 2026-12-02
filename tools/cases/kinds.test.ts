// The `every`, `typeOf` and missing-list `none` expectations, `scope` with the `engine.` root and
// `throws`, `for` and `$in`: each passes on a base, and gate 3's mutation of each (nested ones
// included) fails.
import { expect, it } from "vitest";
import { type CaseTest, expectationCount, mutated, prepare, runTest } from "./harness";

/** `steps`: the expectation steps (gate 3's unit); `outcomes`: how many run (more inside a `for`). */
const passesAndMutationsFail = async (test: CaseTest, steps: number, outcomes = steps) => {
  await prepare({ tests: [test] } as never);
  const result = runTest(test);
  expect(result.error).toBeUndefined();
  expect(result.expectations.map(outcome => outcome.ok)).toEqual(Array(outcomes).fill(true));
  expect(expectationCount(test)).toBe(steps);
  for (let n = 0; n < steps; n++) expect(runTest(mutated(test, n), undefined, true).expectations.some(outcome => !outcome.ok), `mutation ${n}`).toBe(true);
};

it("new expectation kinds pass and their mutations fail", async () => {
  await passesAndMutationsFail({ name: "kinds", steps: [
    { op: "base", base: "action/human-narn" },
    { op: "bind", path: "state.instances[*zone=deck]", as: "deck" },
    { op: "expect", path: "$deck", every: { zone: "deck" } },
    { op: "expect", path: "state.version", typeOf: "number" },
    { op: "expect", path: "state.nothingHere", none: { zone: "deck" } },
    { op: "expect", path: "state.nothingHere", typeOf: "undefined" },
    // Prefix and suffix filters.
    { op: "expect", path: "state.factions[*seatId^=seat-]", length: 2 },
    { op: "expect", path: "state.factions[*seatId$=narn]", length: 1 },
    // A dotted reference inside a path segment is not split at its dot.
    { op: "bind", path: "state.instances[zone=deck]", as: "card" },
    { op: "expect", path: "state.instances.${card.id}.zone", equals: "deck" },
    // Number comparisons in filters.
    { op: "expect", path: "state.factions[*appliedInfluence>-1]", length: 2 },
    { op: "expect", path: "state.factions[*appliedInfluence<-1]", length: 0 },
    // Either group: `||`.
    { op: "expect", path: "state.factions[*seatId=seat-human||seatId=seat-narn]", length: 2 },
    // A record's values, and a number filter on the element itself.
    { op: "set", path: "state.caseRecord", value: { a: 1, b: 3 } },
    { op: "expect", path: "state.caseRecord.$values[*@<2]", length: 1 },
    { op: "expect", path: "state.caseRecord.$keys[*@^=b]", length: 1 },
    // Numeric text compares as a number.
    { op: "set", path: "state.caseIds", value: ["1", "2", "10"] },
    { op: "expect", path: "state.caseIds[*@>2]", length: 1 },
    // An undefined member.
    { op: "set", path: "state.caseHoles", value: [1, { $undefined: true }] },
    { op: "expect", path: "state.caseHoles", contains: { $undefined: true } },
    // $not inside a $fn predicate.
    { op: "call", function: "stats.withProjectionStatCache", args: [{ $ref: "state" }, { $catalog: true }, { $fn: { $not: { $invoke: { method: "hostTextBlanked", args: [{ $ref: "state.instances[zone=deck]" }] } } } }], as: "notBlanked" },
    { op: "expect", path: "$notBlanked", equals: true },
    // $undefined as an argument (a missing trailing argument).
    { op: "call", function: "stats.withProjectionStatCache", args: [{ $ref: "state" }, { $catalog: true }, { $fn: { $undefined: true } }], as: "nothing" },
    { op: "expect", path: "$nothing", typeOf: "undefined" },
    // `!key`: falsy or missing.
    { op: "set", path: "state.casePlays", value: [{ id: "a", reversed: true }, { id: "b" }, { id: "c", reversed: false }] },
    { op: "expect", path: "state.casePlays[*!reversed].$map:id", equals: ["b", "c"] },
    // $sorted, a nested $some matcher, typeOf finite, and anyOf across paths.
    { op: "expect", path: "state.casePlays.$map:id.$sorted", equals: ["a", "b", "c"] },
    { op: "expect", path: "state.casePlays.$map:id.$reversed", equals: ["c", "b", "a"] },
    { op: "set", path: "state.caseNests", value: [{ rows: [{ id: "x" }] }, { rows: [] }] },
    { op: "expect", path: "state.caseNests", some: { rows: { $some: { id: "x" } } } },
    { op: "expect", path: "state.caseNests", some: { rows: { $none: { id: "x" } } } },
    { op: "expect", path: "state.caseNests", some: { rows: { $length: 1 } } },
    { op: "expect", path: "state.caseNests", some: { rows: { $every: { id: "x" } } } },
    { op: "set", path: "state.caseRows", value: [{ before: 2, after: 2, need: 1 }, { before: 3, after: 3, need: 3 }] },
    { op: "expect", path: "state.caseRows", every: { after: { $eqField: "before" }, before: { $atLeastField: "need" } } },
    { op: "expect", path: "state.caseRows.$pick:before", equals: [{ before: 2 }, { before: 3 }] },
    { op: "set", path: "state.caseLog", value: "a-x-b-x-c" },
    { op: "expect", path: "state.caseLog.$split:-x-", length: 3 },
    { op: "bind", path: "state.caseRows", as: "big", param: "r", where: { $and: [{ $in: ["${r.need}", [3]] }, { $not: false }] } },
    { op: "expect", path: "$big", length: 1 },
    { op: "expect", path: "state.caseRows", some: { need: { $ltField: "after" }, before: { $absent: false } } },
    { op: "expect", path: "state.caseRows.$slice:1,2", equals: [{ before: 3, after: 3, need: 3 }] },
    { op: "bind", path: "state.caseNests", as: "xs", param: "n", where: { $partial: ["${n.rows}", { $some: { id: { $matches: "^[Xx]$" } } }] } },
    { op: "expect", path: "$xs", length: 1 },
    { op: "expect", path: "state.version", typeOf: "finite" },
    { op: "expect", path: "state.casePlays[*id !in a,c].$map:id", equals: ["b"] },
    { op: "expect", path: "state.casePlays", some: { id: "b", reversed: { $absent: true } } },
    { op: "expect", anyOf: [{ path: "state.version", equals: -1 }, { path: "state.caseNests", length: 2 }] },
  ] } as unknown as CaseTest, 34);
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

it("spy records calls through an engine method and can throw once", async () => {
  await passesAndMutationsFail({ name: "spy", steps: [
    { op: "base", base: "action/human-narn" },
    { op: "spy", method: "project", as: "calls", fields: ["0"] },
    { op: "invoke", method: "project", args: ["seat-human"] },
    { op: "invoke", method: "project", args: ["seat-narn"] },
    { op: "invoke", method: "project", args: ["seat-human"] },
    { op: "expect", path: "$calls", equals: ["seat-human", "seat-narn", "seat-human"] },
    { op: "expect", path: "$calls.$duplicates", equals: ["seat-human"] },
    { op: "unspy", method: "project" },
    { op: "spy", method: "project", as: "thrown", throwOnce: "boom" },
    { op: "invoke", method: "project", args: ["seat-human"], throws: "boom" },
    { op: "invoke", method: "project", args: ["seat-human"] },
    { op: "expect", path: "$thrown", length: 2 },
    { op: "unspy", method: "project" },
  ] } as unknown as CaseTest, 4);
});

it("for runs its steps once per combination, the last key varying fastest", async () => {
  await passesAndMutationsFail({ name: "for", steps: [
    { op: "base", base: "action/human-narn" },
    { op: "bind", path: "state.factions.$map:seatId", as: "seats" },
    { op: "set", path: "state.caseVisits", value: [] },
    { op: "for", over: { seat: "$seats", mark: ["a", "b"] }, steps: [
      { op: "expect", path: "state.factions[seatId=${seat}].seatId", equals: "${seat}" },
      { op: "push", path: "state.caseVisits", value: "${seat}/${mark}" },
    ] },
    { op: "expect", path: "state.caseVisits", equals: ["seat-human/a", "seat-human/b", "seat-narn/a", "seat-narn/b"] },
  ] } as unknown as CaseTest, 2, 2 * 2 + 1);
});

it("$in tells whether a bound list holds a value", async () => {
  await passesAndMutationsFail({ name: "in", steps: [
    { op: "base", base: "action/human-narn" },
    { op: "bind", path: "state.factions.$map:seatId", as: "seats" },
    { op: "set", path: "state.caseFound", value: { $in: ["seat-narn", "${seats}"] } },
    { op: "set", path: "state.caseMissing", value: { $in: ["nobody", "${seats}"] } },
    { op: "expect", path: "state.caseFound", equals: true },
    { op: "expect", path: "state.caseMissing", equals: false },
  ] } as unknown as CaseTest, 2);
});
