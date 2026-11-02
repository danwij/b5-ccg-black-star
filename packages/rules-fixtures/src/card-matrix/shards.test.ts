import { afterEach, expect, it, vi } from "vitest";
import { ownerPoolEnabled } from "@b5/card-catalog";
import { MATRIX_SHARD_COUNT, matrixShardFor, matrixSubjects } from "./shards";

afterEach(() => vi.unstubAllEnvs());

it("partitions every enabled printing exactly once without changing the counterpart pool", () => {
  const enabled = ownerPoolEnabled().filter((card) => card.coverageByRuleset["published-original-v1"] === "enabled");
  const shards = Array.from({ length: MATRIX_SHARD_COUNT }, (_, index) => enabled.filter((card) => matrixShardFor(card.id) === index));
  const ids = shards.flat().map((card) => card.id);
  expect(ids.length).toBe(enabled.length);
  expect(new Set(ids).size).toBe(enabled.length);
  expect(ids.sort()).toEqual(enabled.map((card) => card.id).sort());
});

it("focused selection preserves exact subjects across all shards", () => {
  const enabled = ownerPoolEnabled().filter((card) => card.coverageByRuleset["published-original-v1"] === "enabled");
  const selected = enabled.slice(0, 3).map((card) => card.id);
  vi.stubEnv("B5_MATRIX_CARD_IDS", selected.join(","));
  const subjects = Array.from({ length: MATRIX_SHARD_COUNT }, (_, index) => matrixSubjects(enabled, index)).flat();
  expect(subjects.map((card) => card.id).sort()).toEqual(selected.sort());
});

it("rejects empty, unknown and disabled subject selections instead of silently skipping them", () => {
  const enabled = ownerPoolEnabled().filter((card) => card.coverageByRuleset["published-original-v1"] === "enabled");
  for (const raw of ["", "owner:does-not-exist"]) {
    vi.stubEnv("B5_MATRIX_CARD_IDS", raw);
    expect(() => matrixSubjects(enabled, 0)).toThrow();
  }
  vi.stubEnv("B5_MATRIX_CARD_IDS", enabled[0].id);
  expect(() => matrixSubjects([], 0)).toThrow(/Unknown or disabled/);
});
