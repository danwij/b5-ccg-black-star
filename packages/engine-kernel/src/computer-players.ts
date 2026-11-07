import type { CardDefinition, DecisionAgent } from "@b5/rules-api";
import { HeuristicAgent as Baseline } from "./player-versions/heuristic-0.65.0/heuristic-agent";
import { LearnedActionAgent, validateActionModel, type ActionModel } from "./learned-player";
import baselineProvenance from "./player-versions/heuristic-0.65.0/provenance.json";

export const BASELINE_PLAYER_ID = "heuristic-0.65.0";
export interface ComputerPlayerDefinition {
  schema: "b5.computer-player.v1"; id: string; title: string; description: string;
  policy: "heuristic-0.65.0" | "relaxed-0.65.0" | "learned-action-v1";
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
}];
export function validateComputerPlayer(value: ComputerPlayerDefinition): ComputerPlayerDefinition {
  if (value.schema !== "b5.computer-player.v1" || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(value.id) || !value.title?.trim() || !value.description?.trim() || !["baseline", "experimental", "evaluated"].includes(value.calibration)) throw new Error("Invalid computer player definition.");
  if (value.policy === BASELINE_PLAYER_ID || value.policy === "relaxed-0.65.0") { if (value.model) throw new Error("Built-in heuristic policies cannot contain a model."); }
  else if (value.policy === "learned-action-v1" && value.model) validateActionModel(value.model);
  else throw new Error("Unsupported computer player policy.");
  return structuredClone(value);
}
export function createComputerPlayer(value: ComputerPlayerDefinition, definitions: Iterable<CardDefinition>): DecisionAgent {
  const checked = validateComputerPlayer(value);
  return checked.policy === BASELINE_PLAYER_ID ? new Baseline(definitions) : new LearnedActionAgent(definitions, { model: checked.model, exploration: checked.policy === "relaxed-0.65.0" ? 0.25 : 0 });
}
