import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { diagnoseComputerPlayer } from "./computer-player-diagnostics";

const seed = Number(process.argv[2] ?? 37), limit = Number(process.argv[3] ?? 120);
const opponentDeckId = process.argv[4] ?? "human-home-politics";
const output = resolve(process.argv[5] ?? `tools/import/out/computer-diagnostics/paired-${seed}.json`);
// Both games use the same loaded engine/policy modules. Run sequentially so one
// engine's work cannot consume the other controller's wall-clock deadline.
const games = [];
for (const reverseSeats of [false, true]) {
  games.push(await diagnoseComputerPlayer(seed, limit, "heuristic", {
    opponentDeckId, reverseSeats,
    onProgress: progress => console.error(JSON.stringify({ reverseSeats, ...progress })),
  }));
}
const sameRecordedSources = JSON.stringify(games[0].provenance.sourceHashes) === JSON.stringify(games[1].provenance.sourceHashes);
const result = { seed, limit, opponentDeckId, sameRecordedSources,
  runtime: "Same process and loaded engine/policy/catalog modules; normal initiative rules, reversed faction array order. Per-game source hashes are disk snapshots and may differ if another task edits files during evaluation.", games };
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ output, sameRecordedSources, games: games.map(game => ({ seatOrder: game.seatOrder, run: game.run, failure: game.failure, turn: game.final.turn, winners: game.final.winners, commandCounts: game.commandCounts })) }, null, 2));
if (games.some(game => game.failure)) process.exitCode = 1;
