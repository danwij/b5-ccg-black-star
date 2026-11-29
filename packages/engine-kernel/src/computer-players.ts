import { TurnPlanningAgent as PreviousDeadlinePlanner } from "./player-versions/turn-planning-0.68.1/turn-planning-agent";
import { TurnPlanningAgent as PreviousConflictPlanner } from "./player-versions/turn-planning-0.68.0/turn-planning-agent";
import { TurnPlanningAgent } from "./turn-planning-agent";
import { TurnPlanningAgent as PreviousOptimizedPlanner } from "./player-versions/turn-planning-0.67.2/turn-planning-agent";
import { TurnPlanningAgent as UnoptimizedTurnPlanner } from "./player-versions/turn-planning-0.67.1/turn-planning-agent";
import { TurnPlanningAgent as PreviousTurnPlanner } from "./player-versions/turn-planning-0.67.0/turn-planning-agent";
import { HeuristicAgent } from "./heuristic-agent";
import type { CardDefinition, DecisionAgent } from "@b5/rules-api";
import { HeuristicAgent as Baseline } from "./player-versions/heuristic-0.65.0/heuristic-agent";
import { LearnedActionAgent, validateActionModel, type ActionModel } from "./learned-player";
import baselineProvenance from "./player-versions/heuristic-0.65.0/provenance.json";

export const DEFAULT_PLAYER_ID = "turn-planning-0.68.5";
export const BASELINE_PLAYER_ID = "heuristic-0.65.0";
export interface ComputerPlayerDefinition {
  schema: "b5.computer-player.v1"; id: string; title: string; description: string;
  policy: "turn-planning-0.68.5" | "turn-planning-0.68.4" | "turn-planning-0.68.3" | "turn-planning-0.68.2" | "turn-planning-0.68.1" | "turn-planning-0.68.0" | "turn-planning-0.67.2" | "turn-planning-0.67.1" | "turn-planning-0.67.0" | "heuristic-0.66.0" | "heuristic-0.65.0" | "relaxed-0.65.0" | "learned-action-v1";
  /** Experimental styles are never automatically presented as calibrated difficulty levels. */
  calibration: "baseline" | "experimental" | "evaluated";
  model?: ActionModel;
  provenance?: Record<string, unknown>;
}
export const BUILTIN_COMPUTER_PLAYERS: readonly ComputerPlayerDefinition[] = [{
  schema: "b5.computer-player.v1", id: BASELINE_PLAYER_ID, title: "Original · 0.65.0",
  description: "Preserved heuristic baseline. Training never replaces this version.", policy: BASELINE_PLAYER_ID, calibration: "baseline",
  provenance: baselineProvenance,
}, {
  schema: "b5.computer-player.v1", id: "relaxed-0.65.0", title: "Relaxed · 0.65.0",
  description: "Chooses the second positive action on some turns. An experimental gentler opponent; difficulty is not yet calibrated.", policy: "relaxed-0.65.0", calibration: "experimental",
  provenance: baselineProvenance,
}, {
  schema: "b5.computer-player.v1", id: "heuristic-0.66.0", title: "Planned conflicts · 0.66.0",
  description: "Requires a reachable conflict reward and prices recruitment against live conflict support. Experimental; difficulty is not yet calibrated.", policy: "heuristic-0.66.0", calibration: "experimental",
}, {
  schema: "b5.computer-player.v1", id: "turn-planning-0.67.0", title: "Turn planner · 0.67.0",
  description: "Plans conflict support and development together, then checks priorities at every opportunity and revises after board changes. Experimental; difficulty is not calibrated.", policy: "turn-planning-0.67.0", calibration: "experimental",
}, {
  schema: "b5.computer-player.v1", id: "turn-planning-0.67.1", title: "Turn planner · 0.67.1",
  description: "Prioritizes native winning plans and separates participation from unused draw abilities. Experimental; difficulty is not calibrated.", policy: "turn-planning-0.67.1", calibration: "experimental",
}, {
  schema: "b5.computer-player.v1", id: "turn-planning-0.67.2", title: "Turn planner · 0.67.2",
  description: "Plans conflict support and recruitment together, prioritizes winning plans, and rechecks priorities at every opportunity. Experimental; difficulty is not calibrated.", policy: "turn-planning-0.67.2", calibration: "experimental",
}, {
  schema:"b5.computer-player.v1",id:"turn-planning-0.68.0",title:"Turn planner · 0.68.0",
  description:"Explores rewarding conflicts before development, reserves search work across candidates, and diagnoses incomplete plans. Experimental; difficulty is not calibrated.",policy:"turn-planning-0.68.0",calibration:"experimental",
}, {
  schema:"b5.computer-player.v1",id:"turn-planning-0.68.1",title:"Turn planner · 0.68.1",
  description:"Preserves useful conflict plans with cooperative decision deadlines and faster participation previews. Experimental; difficulty is not calibrated.",policy:"turn-planning-0.68.1",calibration:"experimental",
}, {
  schema:"b5.computer-player.v1",id:"turn-planning-0.68.2",title:"Turn planner · 0.68.2",
  description:"Certifies useful support before unrelated development and explores public declaration choices within cooperative deadlines. Experimental; difficulty is not calibrated.",policy:"turn-planning-0.68.2",calibration:"experimental",
}, {
  schema:"b5.computer-player.v1",id:"turn-planning-0.68.3",title:"Turn planner · 0.68.3",
  description:"Takes the influence reward when William Morgan Clark wins Aggressive Action.",policy:"turn-planning-0.68.3",calibration:"experimental",
}, {
  schema:"b5.computer-player.v1",id:"turn-planning-0.68.4",title:"Turn planner · 0.68.4",
  description:"Prepares Quartermaster and uses assistant discounts to deploy fleets sooner with Neroon.",policy:"turn-planning-0.68.4",calibration:"experimental",
}, {
  schema:"b5.computer-player.v1",id:DEFAULT_PLAYER_ID,title:"Turn planner · 0.68.5",
  description:"Uses Oversight Committee when its Senate bonus advances Sinclair's power.",policy:DEFAULT_PLAYER_ID,calibration:"experimental",
}];
export function validateComputerPlayer(value: ComputerPlayerDefinition): ComputerPlayerDefinition {
  if (value.schema !== "b5.computer-player.v1" || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(value.id) || !value.title?.trim() || !value.description?.trim() || !["baseline", "experimental", "evaluated"].includes(value.calibration)) throw new Error("Invalid computer player definition.");
  if (value.policy === DEFAULT_PLAYER_ID || value.policy === "turn-planning-0.68.4" || value.policy === "turn-planning-0.68.3" || value.policy === "turn-planning-0.68.2" || value.policy === "turn-planning-0.68.1" || value.policy === "turn-planning-0.68.0" || value.policy === "turn-planning-0.67.2" || value.policy === "turn-planning-0.67.1" || value.policy === "turn-planning-0.67.0" || value.policy === "heuristic-0.66.0" || value.policy === BASELINE_PLAYER_ID || value.policy === "relaxed-0.65.0") { if (value.model) throw new Error("Built-in heuristic policies cannot contain a model."); }
  else if (value.policy === "learned-action-v1" && value.model) validateActionModel(value.model);
  else throw new Error("Unsupported computer player policy.");
  return structuredClone(value);
}
export function createComputerPlayer(value: ComputerPlayerDefinition, definitions: Iterable<CardDefinition>): DecisionAgent {
  const checked = validateComputerPlayer(value);
  return checked.policy === DEFAULT_PLAYER_ID ? new TurnPlanningAgent(definitions) : checked.policy === "turn-planning-0.68.4" ? new TurnPlanningAgent(definitions,"0.68.4") : checked.policy === "turn-planning-0.68.3" ? new TurnPlanningAgent(definitions,"0.68.3") : checked.policy === "turn-planning-0.68.2" ? new TurnPlanningAgent(definitions,"0.68.2") : checked.policy === "turn-planning-0.68.1" ? new PreviousDeadlinePlanner(definitions) : checked.policy === "turn-planning-0.68.0" ? new PreviousConflictPlanner(definitions) : checked.policy === "turn-planning-0.67.2" ? new PreviousOptimizedPlanner(definitions) : checked.policy === "turn-planning-0.67.1" ? new UnoptimizedTurnPlanner(definitions) : checked.policy === "turn-planning-0.67.0" ? new PreviousTurnPlanner(definitions) : checked.policy === "heuristic-0.66.0" ? new HeuristicAgent(definitions) : checked.policy === BASELINE_PLAYER_ID ? new Baseline(definitions) : new LearnedActionAgent(definitions, { model: checked.model, exploration: checked.policy === "relaxed-0.65.0" ? 0.25 : 0 });
}
