// The computer players the server offers. The player itself is `crates/b5-player/src/agent`.
export const DEFAULT_PLAYER_ID = "turn-planning-0.69.1";
/** Removed 2026-12-12 (owner: "Delete the older versions"). A saved seat or installed artifact that
 * names one of these plays as the current player. */
export const RETIRED_PLAYER_IDS = ["heuristic-0.65.0", "relaxed-0.65.0", "heuristic-0.66.0",
  "turn-planning-0.67.0", "turn-planning-0.67.1", "turn-planning-0.67.2", "turn-planning-0.68.0", "turn-planning-0.68.1",
  "turn-planning-0.68.2", "turn-planning-0.68.3", "turn-planning-0.68.4", "turn-planning-0.68.5", "turn-planning-0.69.0", "learned-action-v1"];
export const BUILTIN_COMPUTER_PLAYERS = [{
  schema: "b5.computer-player.v1", id: DEFAULT_PLAYER_ID, title: "Turn planner · 0.69.1",
  description: "Values a won conflict above a typical build and opposes rivals from 4 power short of victory.", policy: DEFAULT_PLAYER_ID, calibration: "experimental",
}, {
  schema: "b5.computer-player.v1", id: `${DEFAULT_PLAYER_ID}-relations`, title: "Turn planner · 0.69.1 · holds grudges",
  description: "The same player, but it remembers who opposed it or aimed a conflict at it, and is a little more willing to hit back. Grudges fade over a few turns.",
  policy: DEFAULT_PLAYER_ID, calibration: "experimental", settings: { relations: { enabled: true } },
}];
