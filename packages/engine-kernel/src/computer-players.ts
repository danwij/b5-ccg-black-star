import { TurnPlanningAgent } from "./turn-planning-agent";
import type { CardDefinition, DecisionAgent } from "@b5/rules-api";

export const DEFAULT_PLAYER_ID = "turn-planning-0.69.1";
/** Removed 2026-12-12 (owner: "Delete the older versions"). A saved seat or installed artifact that
 * names one of these plays as the current player. */
export const RETIRED_PLAYER_IDS: readonly string[] = ["heuristic-0.65.0", "relaxed-0.65.0", "heuristic-0.66.0",
  "turn-planning-0.67.0", "turn-planning-0.67.1", "turn-planning-0.67.2", "turn-planning-0.68.0", "turn-planning-0.68.1",
  "turn-planning-0.68.2", "turn-planning-0.68.3", "turn-planning-0.68.4", "turn-planning-0.68.5", "turn-planning-0.69.0", "learned-action-v1"];
export interface ComputerPlayerDefinition {
  schema: "b5.computer-player.v1"; id: string; title: string; description: string;
  policy: "turn-planning-0.69.1";
  /** Experimental styles are never automatically presented as calibrated difficulty levels. */
  calibration: "baseline" | "experimental" | "evaluated";
  provenance?: Record<string, unknown>;
}
export const BUILTIN_COMPUTER_PLAYERS: readonly ComputerPlayerDefinition[] = [{
  schema:"b5.computer-player.v1",id:DEFAULT_PLAYER_ID,title:"Turn planner · 0.69.1",
  description:"Values a won conflict above a typical build and opposes rivals from 4 power short of victory.",policy:DEFAULT_PLAYER_ID,calibration:"experimental",
}];
export function validateComputerPlayer(value: ComputerPlayerDefinition): ComputerPlayerDefinition {
  if (value.schema !== "b5.computer-player.v1" || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(value.id) || !value.title?.trim() || !value.description?.trim() || !["baseline", "experimental", "evaluated"].includes(value.calibration)) throw new Error("Invalid computer player definition.");
  if (value.policy !== DEFAULT_PLAYER_ID || "model" in value) throw new Error("Unsupported computer player policy.");
  return structuredClone(value);
}
export function createComputerPlayer(value: ComputerPlayerDefinition, definitions: Iterable<CardDefinition>): DecisionAgent {
  validateComputerPlayer(value);
  return new TurnPlanningAgent(definitions);
}
