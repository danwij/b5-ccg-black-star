import { expect, it } from "vitest";
import { BASELINE_PLAYER_ID, BUILTIN_COMPUTER_PLAYERS, createComputerPlayer, HeuristicAgent, LearnedActionAgent, PLAYER_FEATURES, PLAYER_FEATURE_SCHEMA, predictAction, validateActionModel, type ActionModel } from "@b5/engine-kernel";
import { startAction, HUMAN } from "./helpers";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import baselineProvenance from "../../engine-kernel/src/player-versions/heuristic-0.65.0/provenance.json";

const model = (): ActionModel => ({ schema: "b5.action-model.v1", featureSchema: PLAYER_FEATURE_SCHEMA, features: [...PLAYER_FEATURES], algorithm: "decision-tree", transform: "identity", bias: 0,
  trees: [{ feature: 1, threshold: .5, comparison: "le", missingLeft: true, left: { value: .1 }, right: { value: .9 } }] });
it("keeps the archived policy source and local helper hashes immutable", () => {
  for (const [file, expected] of Object.entries(baselineProvenance.files)) expect(createHash("sha256").update(readFileSync(`packages/engine-kernel/src/player-versions/heuristic-0.65.0/${file}`)).digest("hex")).toBe(expected);
});
it("preserves the archived baseline and zero-exploration decisions", async () => {
  const engine = startAction(), definitions = [...engine["deps"].catalog.values()];
  const observation = engine.project(HUMAN), input = { observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
  const live = new HeuristicAgent(definitions), preserved = createComputerPlayer(BUILTIN_COMPUTER_PLAYERS.find(p => p.id === BASELINE_PLAYER_ID)!, definitions);
  expect(await preserved.decide(input)).toEqual(await live.decide(input));
  expect(await new LearnedActionAgent(definitions).decide(input)).toEqual(await live.decide(input));
});
it("reranks only eligible actions and retains legal specialized choices", async () => {
  const engine = startAction(), definitions = [...engine["deps"].catalog.values()];
  const observation = engine.project(HUMAN), input = { observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
  const ranked = new HeuristicAgent(definitions).rank(input).filter(o => o.score > 0 && !/unmodeled/i.test(o.reason));
  expect(ranked.length).toBeGreaterThanOrEqual(2);
  const samples: any[] = [], learned = new LearnedActionAgent(definitions, { model: model(), onSample: sample => samples.push(sample) });
  const choice = await learned.decide(input);
  expect(choice.command.args.optionIds).toEqual([ranked[1].id]);
  expect(samples).toHaveLength(1); expect(samples[0].candidates[0].features).toHaveLength(PLAYER_FEATURES.length);
  expect(JSON.stringify(samples)).not.toContain("randomState");
  const next = structuredClone(input); next.decision.kind = "sponsor-pick"; next.observation.pending!.decision!.kind = "sponsor-pick";
  const fallback = new HeuristicAgent(definitions);
  expect(await learned.decide(next)).toEqual(await fallback.decide(next));
});
it("repeats exploration after restart and ignores unavailable hidden state", async () => {
  const engine = startAction(), definitions = [...engine["deps"].catalog.values()];
  const observation = engine.project(HUMAN), input = { observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
  const first = new LearnedActionAgent(definitions, { exploration: .3, seed: 17 });
  const selected = await first.decide(structuredClone(input));
  await first.decide(structuredClone(input));
  expect(await new LearnedActionAgent(definitions, { exploration: .3, seed: 17 }).decide(structuredClone(input))).toEqual(selected);
  // Both agents receive exactly the same authorized observation, no engine/snapshot capability.
  engine.state.randomState = 12345;
  expect(await first.decide(structuredClone(input))).toEqual(selected);
});
it("validates bounded models and honors native split semantics", () => {
  const value = model(), f = Array(PLAYER_FEATURES.length).fill(0); f[1] = .5;
  expect(predictAction(validateActionModel(value), f)).toBe(.1);
  (value.trees[0] as Exclude<typeof value.trees[0], { value: number }>).comparison = "lt";
  expect(predictAction(value, f)).toBe(.9);
  expect(() => validateActionModel({ ...value, features: [] })).toThrow();
  expect(() => validateActionModel({ ...value, trees: [{ value: NaN }] })).toThrow();
  const cyclic: any = { feature: 1, threshold: 1, comparison: "lt", missingLeft: true }; cyclic.left = cyclic; cyclic.right = { value: 0 };
  expect(() => validateActionModel({ ...value, trees: [cyclic] })).toThrow("limits");
});
