import { expect, it } from "vitest";
import { trainingJobs, trainingLabel, summarizeTrainingGames, validateTrainingConfig, type TrainingConfig } from "./train-computer-player";
const config = (): TrainingConfig => ({ schema: "b5.player-training.v1", trainSeeds: [1, 2], validationSeeds: [3], heldOutSeeds: [4], lineups: [["human-diplomacy", "narn-war"]], rotations: [0, 1], limit: 2000, timeoutSeconds: 300, exploration: .2, budget: { maxSteps: 1, deadlineMs: 1000 } });
it("separates complete seed groups and pairs baseline/candidate on both seats and orders", () => {
  const c = config(), jobs = trainingJobs(c, "collect"), held = trainingJobs(c, "evaluate");
  expect(jobs).toHaveLength(12); expect(held).toHaveLength(8);
  expect(jobs.every(job => job.spec.seed !== 4)).toBe(true);
  for (const job of held.filter(job => job.variant === "candidate")) expect(held.find(other => other.key === job.key.replace(/candidate$/, "baseline"))?.spec).toEqual(job.spec);
  expect(() => validateTrainingConfig({ ...c, heldOutSeeds: [1] })).toThrow("disjoint");
  expect(() => validateTrainingConfig({ ...c, lineups: [["a", "b", "c"]] })).toThrow("two-player");
  expect(() => validateTrainingConfig({ ...c, minimumCompletion: 0 })).toThrow("completion");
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
