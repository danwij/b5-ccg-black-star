import { expect, it } from "vitest";
import { applyInfluence } from "./stats";
import type { FactionState } from "./model";

function seat(overrides: Partial<FactionState> = {}): FactionState {
  return {influenceRating: 8, appliedInfluence: 3, temporaryInfluence: 5, ...overrides} as FactionState;
}

it("uses ordinary influence first and charges scheduled grants in order", () => {
  const entry = seat({
    restrictedRestorations: [{id:"reserved",sourceId:"card",sourceGeneration:1,remaining:3,turn:1}],
    continuityApplication: {turn:1,applied:2,limit:9},
    scheduledInfluence: [
      {id:"suspended",turn:1,amount:10,activated:true,suspended:true},
      {id:"sponsor-only",turn:1,amount:10,activated:true,purpose:"character-sponsor"},
      {id:"first",turn:1,amount:1,activated:true,allowanceSpent:0},
      {id:"next",turn:1,amount:5,activated:true,remaining:4,allowanceSpent:1},
    ],
  });
  expect(applyInfluence(entry, 5)).toBeNull();
  expect(entry).toMatchObject({influenceRating:8,appliedInfluence:5,temporaryInfluence:2,
    continuityApplication:{applied:7},restrictedRestorations:[{remaining:3}]});
  expect(entry.scheduledInfluence).toEqual([
    {id:"suspended",turn:1,amount:10,activated:true,suspended:true},
    {id:"sponsor-only",turn:1,amount:10,activated:true,purpose:"character-sponsor"},
    {id:"first",turn:1,amount:1,activated:true,remaining:0,allowanceSpent:1},
    {id:"next",turn:1,amount:5,activated:true,remaining:2,allowanceSpent:3},
  ]);
});

it("keeps rejected and zero-cost payments atomic and preserves error order", () => {
  const limited = seat({continuityApplication:{turn:1,applied:2,limit:4}});
  const before = structuredClone(limited);
  expect(applyInfluence(limited, 3, {ordinary:1})).toBe("Balance prevents this influence application.");
  expect(applyInfluence(limited, 2, {ordinary:1})).toBe("Payment does not match the cost.");
  expect(applyInfluence(limited, 0, {ordinary:9})).toBeNull();
  expect(applyInfluence(limited, -1)).toBe("Influence costs cannot be negative.");
  expect(limited).toEqual(before);
  const reserveOnly = seat({appliedInfluence:8,temporaryInfluence:1});
  expect(applyInfluence(reserveOnly, 2, {temporary:2})).toBe("Not enough influence.");
  expect(applyInfluence(reserveOnly, 1, {temporary:1})).toBeNull();
  expect(reserveOnly).toMatchObject({influenceRating:8,appliedInfluence:8,temporaryInfluence:0});
});
