import type { CardDefinition, DecisionAgent } from "@b5/rules-api";
import { decisionCommand } from "./agents";
import { HeuristicAgent } from "./player-versions/heuristic-0.65.0/heuristic-agent";

type Input = Parameters<DecisionAgent["decide"]>[0];
export const PLAYER_FEATURE_SCHEMA = "b5.action-features.v1";
export const PLAYER_FEATURES = ["heuristicScore", "rank", "scoreGap", "turn", "players", "influence", "availableInfluence", "power", "leaderGap", "readyAssets", "handSize", "deckSize", "conflicts", "ownConflicts", "sponsor", "activate", "support", "oppose", "attack", "promote", "build", "other", "benefitFactors", "costFactors"] as const;
export type PlayerTree = { value: number } | { feature: number; threshold: number; comparison: "lt" | "le"; missingLeft: boolean; left: PlayerTree; right: PlayerTree };
export interface ActionModel {
  schema: "b5.action-model.v1";
  featureSchema: typeof PLAYER_FEATURE_SCHEMA;
  features: string[];
  algorithm: "xgboost" | "decision-tree";
  transform: "logistic" | "identity";
  bias: number;
  trees: PlayerTree[];
}
export function validateActionModel(model: ActionModel): ActionModel {
  if (model.schema !== "b5.action-model.v1" || model.featureSchema !== PLAYER_FEATURE_SCHEMA ||
    JSON.stringify(model.features) !== JSON.stringify(PLAYER_FEATURES) || !["xgboost", "decision-tree"].includes(model.algorithm) ||
    !["logistic", "identity"].includes(model.transform) || !Number.isFinite(model.bias) || !Array.isArray(model.trees) || !model.trees.length || model.trees.length > 512)
    throw new Error("Incompatible learned player model.");
  let nodes = 0;
  const check = (node: PlayerTree, depth: number) => {
    if (!node || depth > 16 || ++nodes > 65536) throw new Error("Learned player tree exceeds limits.");
    if ("value" in node) { if (!Number.isFinite(node.value)) throw new Error("Invalid tree leaf."); return; }
    if (!Number.isInteger(node.feature) || node.feature < 0 || node.feature >= PLAYER_FEATURES.length || !Number.isFinite(node.threshold) || !["lt", "le"].includes(node.comparison) || typeof node.missingLeft !== "boolean") throw new Error("Invalid tree split.");
    check(node.left, depth + 1); check(node.right, depth + 1);
  };
  model.trees.forEach(tree => check(tree, 0));
  return structuredClone(model);
}
export function predictAction(model: ActionModel, features: readonly number[]): number {
  let score = model.bias;
  for (let node of model.trees) {
    while (!("value" in node)) {
      const value = Math.fround(features[node.feature]);
      node = (Number.isNaN(value) ? node.missingLeft : node.comparison === "lt" ? value < node.threshold : value <= node.threshold) ? node.left : node.right;
    }
    score += node.value;
  }
  return model.transform === "logistic" ? 1 / (1 + Math.exp(-score)) : score;
}

/** Conservative first experiment: only ordinary, single-option actions already selected by the baseline. */
export async function actionCandidates(policy: HeuristicAgent, input: Input) {
  const original = await policy.decide(input), decision = input.decision;
  const selected = original.command.args.optionIds;
  if (decision?.kind !== "action" || decision.max !== 1 || decision.min > 1 || original.command.kind !== "submitChoice" || !Array.isArray(selected) || selected.length !== 1) return { original, candidates: [] };
  const ranked = policy.rank(input);
  if (ranked[0]?.id !== selected[0]) return { original, candidates: [] };
  const candidates = ranked.filter(option => option.score > 0 && option.coverage !== "unmodeled" && !/\bunmodeled\b/i.test(option.reason)).slice(0, 2);
  return { original, candidates: candidates.length === 2 ? candidates.map((option, rank) => ({ id: option.id, features: actionFeatures(input, option, rank, ranked[0].score - candidates[1].score) })) : [] };
}
function actionFeatures(input: Input, option: { id: string; score: number; factors?: Record<string, number> }, rank: number, gap: number): number[] {
  const view = input.observation, own = view.factions.find(f => f.seatId === view.recipient)!;
  const rivals = view.factions.filter(f => f.seatId !== view.recipient && !f.eliminated);
  const action = option.id.split(":")[0], kinds = ["sponsor", "activate", "support", "oppose", "attack", "promote", "build"];
  const factors = Object.values(option.factors ?? {});
  return [option.score, rank, gap, view.turn, rivals.length + 1, own.influenceRating, own.availableInfluence, own.power,
    own.power - Math.max(own.power, ...rivals.map(f => f.power)),
    view.cards.filter(c => c.controllerSeat === view.recipient && ["support", "innerCircle"].includes(c.zone) && !c.rotated && !c.neutralized).length,
    view.hand.length, view.deckCounts[view.recipient] ?? 0, view.conflicts.length, view.conflicts.filter(c => c.initiatorSeat === view.recipient).length,
    ...kinds.map(kind => Number(action === kind)), Number(!kinds.includes(action)),
    factors.reduce((n, value) => n + Math.max(0, value), 0), factors.reduce((n, value) => n + Math.min(0, value), 0)].map(value => Math.fround(Number.isFinite(value) ? value : 0));
}
export interface ActionTrainingSample {
  seat: string; version: number; candidates: Array<{ id: string; features: number[] }>;
  selected: number; propensity: number;
}
export class LearnedActionAgent implements DecisionAgent {
  agentType = "learned-action";
  agentVersion = "1.0.0";
  private readonly baseline: HeuristicAgent;
  private readonly model?: ActionModel;
  private readonly seed: number;
  constructor(definitions: Iterable<CardDefinition>, options: { model?: ActionModel; exploration?: number; seed?: number; onSample?: (sample: ActionTrainingSample) => void } = {}) {
    this.baseline = new HeuristicAgent(definitions);
    this.model = options.model && validateActionModel(options.model);
    this.options = options;
    this.seed = (options.seed ?? 1) >>> 0;
    if (!Number.isFinite(options.exploration ?? 0) || (options.exploration ?? 0) < 0 || (options.exploration ?? 0) > 1) throw new Error("Invalid exploration probability.");
  }
  private readonly options;
  async decide(input: Input) {
    const { original, candidates } = await actionCandidates(this.baseline, input);
    if (!candidates.length) return original;
    const scores = candidates.map(c => this.model ? predictAction(this.model, c.features) : -c.features[1]);
    const best = scores[1] > scores[0] ? 1 : 0;
    // Decision-keyed randomness survives restarts without reading the match RNG.
    let random = this.seed;
    for (const c of `${input.observation.version}:${input.observation.recipient}`) random = Math.imul(random ^ c.charCodeAt(0), 16777619) >>> 0;
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    const epsilon = this.options.exploration ?? 0;
    const selected = random / 4294967296 < epsilon ? 1 - best : best;
    this.options.onSample?.({ seat: input.observation.recipient, version: input.observation.version,
      candidates, selected, propensity: selected === best ? 1 - epsilon : epsilon });
    return decisionCommand(input.observation, candidates[selected].id);
  }
}
