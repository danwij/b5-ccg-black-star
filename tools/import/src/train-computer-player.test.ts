import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { MULTIPLAYER_LINEUP } from "./computer-player-multiplayer";
import { trainingJobs, trainingLabel, summarizeTrainingGames, validateTrainingConfig, type TrainingConfig } from "./train-computer-player";
const config = (): TrainingConfig => ({ schema: "b5.player-training.v1", trainSeeds: [1, 2], validationSeeds: [3], heldOutSeeds: [4], lineups: [["human-diplomacy", "narn-war"]], rotations: [0, 1], limit: 2000, timeoutSeconds: 300, exploration: .2, budget: { maxSteps: 1, deadlineMs: 1000 } });
it("separates complete seed groups and pairs baseline/candidate on both seats and orders", () => {
  const c = config(), jobs = trainingJobs(c, "collect"), held = trainingJobs(c, "evaluate");
  expect(jobs).toHaveLength(12); expect(held).toHaveLength(8);
  expect(jobs.every(job => job.spec.seed !== 4)).toBe(true);
  for (const job of held.filter(job => job.variant === "candidate")) expect(held.find(other => other.key === job.key.replace(/candidate$/, "baseline"))?.spec).toEqual(job.spec);
  expect(() => validateTrainingConfig({ ...c, heldOutSeeds: [1] })).toThrow("disjoint");
  expect(() => validateTrainingConfig({ ...c, lineups: [["a"]] })).toThrow("2 through 8");
  expect(() => validateTrainingConfig({ ...c, minimumCompletion: 0 })).toThrow("completion");
});

it("collects every seat and pairs held-out controls at every order for mixed 4–8-player tables", () => {
  const c: TrainingConfig = { ...config(), lineups: [4, 5, 6, 7, 8].map(n => MULTIPLAYER_LINEUP.slice(0, n)), rotations: "all" };
  const collection = trainingJobs(c, "collect"), evaluation = trainingJobs(c, "evaluate");
  expect(collection).toHaveLength(570);
  expect(evaluation).toHaveLength(380);
  expect(new Set(collection.map(job => job.key)).size).toBe(collection.length);
  expect(collection.slice(0, 5).map(job => job.spec.decks.length)).toEqual([4, 5, 6, 7, 8]);
  for (const count of [4, 5, 6, 7, 8]) {
    const firstSeed = collection.filter(job => job.spec.seed === 1 && job.spec.decks.length === count);
    expect(new Set(firstSeed.map(job => job.subject)).size).toBe(count);
    expect(new Set(firstSeed.map(job => job.spec.rotation)).size).toBe(count);
    expect(firstSeed).toHaveLength(count * count);
  }
  for (const candidate of evaluation.filter(job => job.variant === "candidate")) {
    const control = evaluation.find(job => job.key === candidate.key.replace(/candidate$/, "baseline"));
    expect(control).toMatchObject({ subject: candidate.subject, split: "held-out", spec: candidate.spec });
    expect([1, 2, 3]).not.toContain(candidate.spec.seed);
  }
});

it("rejects invalid table sizes and rotations instead of silently omitting setups", () => {
  for (const count of [0, 1, 9]) expect(() => validateTrainingConfig({ ...config(), lineups: [Array(count).fill("deck")] })).toThrow("2 through 8");
  const c: TrainingConfig = { ...config(), lineups: [MULTIPLAYER_LINEUP.slice(0, 4), MULTIPLAYER_LINEUP.slice(0, 8)] };
  for (const rotations of [[], [0, 0], [-1], [1.5], [4], [8]]) expect(() => validateTrainingConfig({ ...c, rotations })).toThrow("rotations");
  expect(() => validateTrainingConfig({ ...c, rotations: [0, 3] })).not.toThrow();
  expect(() => validateTrainingConfig({ ...c, lineups: [["deck", " "]], rotations: [0] })).toThrow("lineups");
  expect(() => trainingJobs({ ...c, trainSeeds: Array.from({ length: 80 }, (_, i) => i + 10), rotations: "all" }, "collect")).not.toThrow();
  expect(() => trainingJobs({ ...c, trainSeeds: Array.from({ length: 130 }, (_, i) => i + 10), rotations: "all" }, "collect")).toThrow("10000");
});

it("retains multiplayer shared outcomes and reports completion, pairs and profiles by table size", () => {
  expect(trainingLabel(true, 0, ["seat-4", "seat-8"], "seat-8")).toBe(.5);
  expect(trainingLabel(true, 0, ["seat-4", "seat-8"], "seat-7")).toBe(0);
  const game = (count: number, variant: string, label: number | null, status: string, profile?: string) => ({
    job: { key: `${count}-${variant}`, variant, spec: { seed: count, decks: Array(count).fill("deck") } }, label, status, profile: profile ? { status: profile } : undefined,
  });
  const summary = summarizeTrainingGames([game(4, "baseline", 0, "finished", "complete"), game(4, "candidate", 1, "finished", "complete"),
    game(8, "baseline", .5, "finished", "complete"), game(8, "candidate", null, "wall-timeout", "partial")]);
  expect(summary.byPlayerCount[4]).toMatchObject({ evaluated: 2, finished: 2, completePairs: 1, meanPairedOutcomeGain: 1 });
  expect(summary.byPlayerCount[8]).toMatchObject({ evaluated: 2, finished: 1, completePairs: 0, timeouts: 1, profiles: { complete: 1, partial: 1 } });
});

it("provides a curated mixed 4–8-player template without starting matches", () => {
  const c = JSON.parse(readFileSync(new URL("../player-training.multiplayer.json", import.meta.url), "utf8")) as TrainingConfig;
  const jobs = trainingJobs(c, "collect");
  expect(new Set(c.lineups.map(l => l.length))).toEqual(new Set([4, 5, 6, 7, 8]));
  expect(jobs).toHaveLength(60);
  expect(trainingJobs(c, "evaluate")).toHaveLength(60);
  expect(jobs.slice(0, 5).map(job => job.spec.decks.length)).toEqual([4, 5, 6, 7, 8]);
});
it("never labels aborted, rejected or timed-out matches as ordinary losses", () => {
  expect(trainingLabel(false, 0, [], "seat-1")).toBeNull();
  expect(trainingLabel(true, 1, ["seat-1"], "seat-1")).toBeNull();
  expect(trainingLabel(true, 0, ["seat-1"], "seat-1")).toBe(1);
  expect(trainingLabel(true, 0, ["seat-2"], "seat-1")).toBe(0);
  expect(trainingLabel(true, 0, [], "seat-1")).toBe(.5);
  const summary = summarizeTrainingGames([{ job: { key: "x-baseline", variant: "baseline" }, label: 0, status: "finished", profile: { status: "complete" } }, { job: { key: "x-candidate", variant: "candidate" }, label: null, status: "wall-timeout", profile: { status: "partial" } }]);
  expect(summary).toMatchObject({ completePairs: 0, meanPairedOutcomeGain: null, timeouts: 1, profiles: { complete: 1, partial: 1, missing: 0 } });
});
it("accepts an explicit preserved planner baseline without changing paired seeds or seats",()=>{
  const c={...config(),baselinePlayerId:"turn-planning-0.67.0"};
  expect(()=>validateTrainingConfig(c)).not.toThrow();
  expect(trainingJobs(c,"evaluate")).toEqual(trainingJobs(config(),"evaluate"));
  expect(()=>validateTrainingConfig({...c,baselinePlayerId:"missing-policy"})).toThrow("baseline player");
});

it("labels controlled-work clocks separately from production wall-clock runs",()=>{
 expect(()=>validateTrainingConfig({...config(),decisionClock:"node-budget"})).not.toThrow();
 expect(()=>validateTrainingConfig({...config(),decisionClock:"wall"})).not.toThrow();
 expect(()=>validateTrainingConfig({...config(),decisionClock:"invalid" as any})).toThrow("decision clock");
});
