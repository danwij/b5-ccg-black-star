// Keeps a record of which decks win computer-player games.
//   node tools/measure/deck-wins.mjs <record-dir> [<folder of self-play .jsonl files>...]
// Adds every new game to <record-dir>/games.jsonl and rebuilds <record-dir>/deck-wins.md.
// A game played twice move for move counts once: lockstep runs write each game from both seats.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [recordDir, ...sources] = process.argv.slice(2);
if (!recordDir) throw new Error("usage: deck-wins.mjs <record-dir> [<self-play folder>...]");
mkdirSync(recordDir, { recursive: true });
const ledger = join(recordDir, "games.jsonl");
const rows = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const games = existsSync(ledger) ? rows(ledger) : [];
const known = new Set(games.map((game) => game.key));

let added = 0;
for (const source of sources) {
  for (const file of readdirSync(source).filter((name) => name.endsWith(".jsonl"))) {
    for (const game of rows(join(source, file))) {
      if (!Array.isArray(game.decks) || !game.endReason) continue;
      const moves = game.firstDecisions.map((move) => [move.seat, move.kind, move.args]);
      const key = createHash("sha256").update(JSON.stringify([game.game, game.decisions, game.endReason, moves])).digest("hex").slice(0, 16);
      if (known.has(key)) continue;
      known.add(key);
      const winners = game.endReason === "finished" ? (game.winners ?? []).map((winner) => game.decks[Number(winner.seatId.split("-")[1]) - 1]) : [];
      const row = { key, decks: game.decks, seed: game.seed, endReason: game.endReason, winners, decisions: game.decisions, turns: game.turns, source: resolve(source) };
      games.push(row);
      appendFileSync(ledger, `${JSON.stringify(row)}\n`);
      added += 1;
    }
  }
}

// A win is a sole win; a shared win counts as shared for each winner and as neither a win nor a loss.
const tally = new Map();
const count = (name, field) => {
  const entry = tally.get(name) ?? { won: 0, lost: 0, shared: 0, unfinished: 0 };
  entry[field] += 1;
  tally.set(name, entry);
};
const result = (game, deck) => !game.winners.length ? "unfinished" : !game.winners.includes(deck) ? "lost" : game.winners.length > 1 ? "shared" : "won";
for (const game of games) {
  for (const deck of game.decks) {
    count(deck, result(game, deck));
    for (const other of game.decks) if (other !== deck) count(`${deck} | ${other}`, result(game, deck));
  }
}
const rate = ({ won, lost }) => (won + lost ? won / (won + lost) : -1);
const table = (matchups) => [...tally].filter(([name]) => name.includes(" | ") === matchups)
  .sort(([a, x], [b, y]) => (matchups ? a.localeCompare(b) : rate(y) - rate(x)))
  .map(([name, t]) => `| ${name} | ${t.won} | ${t.lost} | ${t.shared} | ${t.unfinished} | ${rate(t) < 0 ? "–" : `${Math.round(rate(t) * 100)}%`} |`).join("\n");
writeFileSync(join(recordDir, "deck-wins.md"), `# Deck wins in computer-player games

${games.length} games. The win rate leaves out shared wins and games with no winner (cut off, or both decks ran out). It shows how the computer player does with a deck, not how strong the deck is in a person's hands.

| Deck | Won | Lost | Shared | No winner | Win rate |
|---|---|---|---|---|---|
${table(false)}

## Against each deck

| Deck | Against | Won | Lost | Shared | No winner | Win rate |
|---|---|---|---|---|---|---|
${table(true)}
`);
console.log(`added ${added} games; ${games.length} in the record`);
