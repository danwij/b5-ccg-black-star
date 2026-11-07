import { realpathSync as cliRealpath } from "node:fs";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILTIN_COMPUTER_PLAYERS, predictAction, validateComputerPlayer } from "@b5/engine-kernel";

export function verifyPlayerParity(path: string) {
  const player = validateComputerPlayer(JSON.parse(readFileSync(path, "utf8")));
  if (!player.model) throw new Error("Expected a trained player.");
  const parity = JSON.parse(readFileSync(path.replace(/\.json$/, ".parity.json"), "utf8")) as Array<{ features: number[]; prediction: number }>;
  if (!parity.length) throw new Error("No cross-language parity cases.");
  for (const row of parity) if (!Number.isFinite(row.prediction) || row.features.length !== player.model.features.length || !row.features.every(Number.isFinite) || Math.abs(predictAction(player.model, row.features) - row.prediction) > 2e-6) throw new Error("Portable model prediction differs from Python.");
  return player;
}
export function installComputerPlayer(path: string, directory = resolve("data/computer-players")) {
  const player = verifyPlayerParity(path);
  if (BUILTIN_COMPUTER_PLAYERS.some(p => p.id === player.id)) throw new Error("Cannot replace a built-in player.");
  mkdirSync(directory, { recursive: true });
  const destination = join(directory, player.id + ".player.json");
  if (existsSync(destination)) throw new Error("Player ID already installed. Choose a new version ID; existing versions are immutable.");
  writeFileSync(destination, JSON.stringify(player, null, 2) + "\n", { flag: "wx" });
  return destination;
}
if (process.argv[1] && cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))) {
  if (process.argv[2] === "--verify") console.log(JSON.stringify({ id: verifyPlayerParity(process.argv[3]).id, parity: "passed" }));
  else console.log(installComputerPlayer(process.argv[2], process.argv[3]));
}
