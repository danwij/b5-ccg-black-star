import {expect, it} from "vitest";
import {cloneMatchData} from "../../engine-kernel/src/clone-match-data";
import {startAction, HUMAN, command} from "./helpers";

it("matches native cloning for match snapshots and recipient observations without sharing mutable state", () => {
  const engine = startAction();
  for (const data of [engine.state, engine.project(HUMAN)]) {
    expect(cloneMatchData(data)).toEqual(structuredClone(data));
  }
  const saved = cloneMatchData(engine.state), card = Object.values(saved.instances)[0];
  card.marks.destiny = 37; saved.deckOrder[HUMAN].reverse(); saved.factions[0].influenceRating = 99;
  expect(engine.state.instances[card.id].marks.destiny).not.toBe(37);
  expect(engine.state.factions[0].influenceRating).not.toBe(99);
  expect(engine.snapshot()).toEqual(structuredClone(engine.state));
});

it("retains undefined, sparse arrays, unusual numbers, aliases and cycles", () => {
  const shared = {value: undefined, nan: NaN, negativeZero: -0, infinity: Infinity};
  const sparse = new Array(5); sparse[3] = shared; (sparse as any).note = shared;
  const input: any = {one: shared, two: shared, sparse}; input.self = input;
  const output = cloneMatchData(input);
  expect(output).toEqual(structuredClone(input));
  expect(output.one).toBe(output.two); expect(output.sparse[3]).toBe(output.one);
  expect(output.self).toBe(output); expect(output.one).not.toBe(shared);
  expect(0 in output.sparse).toBe(false); expect(Object.hasOwn(output.one, "value")).toBe(true);
});

it("preserves own __proto__ keys without prototype pollution", () => {
  const input = JSON.parse('{"__proto__":{"polluted":true},"constructor":"value"}');
  const output = cloneMatchData(input);
  expect(output).toEqual(structuredClone(input));
  expect(Object.hasOwn(output, "__proto__")).toBe(true);
  expect(Object.getPrototypeOf(output)).toBe(Object.prototype);
  expect(({} as any).polluted).toBeUndefined();
});

it("falls back for non-DTO values without breaking aliases across the graph", () => {
  const shared = {x: 1}, input = {shared, map: new Map([["one", shared]]), set: new Set([shared]), date: new Date(42), bytes: new Uint8Array([1, 2])};
  const copy = cloneMatchData(input);
  expect(copy).toEqual(structuredClone(input)); expect(copy.map.get("one")).toBe(copy.shared);
  expect(copy.set.has(copy.shared)).toBe(true); expect(copy.shared).not.toBe(shared);
  expect(() => cloneMatchData({callback: () => 1})).toThrow();
});

it("keeps rejected-command rollback and restore independent of the saved checkpoint", () => {
  const engine = startAction(), saved = engine.snapshot();
  expect(command(engine, HUMAN, "submitChoice", {decisionId: "stale", optionIds: ["pass"]}).ok).toBe(false);
  expect({...engine.snapshot(), receipts: saved.receipts}).toEqual(saved);
  engine.restore(saved); engine.state.factions[0].influenceRating++;
  expect(engine.state.factions[0].influenceRating).not.toBe(saved.factions[0].influenceRating);
});
