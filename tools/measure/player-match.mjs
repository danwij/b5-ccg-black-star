// Plays two versions of the Rust computer player against each other and reports the new one's score.
//   node tools/measure/player-match.mjs <old selfplay> <new selfplay> <run-dir> <out-dir> [parallel=8] [setups] [--old-settings file] [--new-settings file]
// To compare settings, give the same selfplay twice and a settings file (crates/b5-kernel/player-settings.json lists them) for one or both.
// <run-dir> holds catalog.json and setups/*.json, as for selfplay. Every setup is played from both seats. Each version
// decides only for its own seat (--own) and the commands are relayed, so both processes play one deterministic game.
// Results go to <out-dir>/results.jsonl. An interrupted match continues where it stopped; a finished one is only summed up.
// Untimed and unprofiled: a strength result, never a timing. 0.5 is equal.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { positionals, values } = parseArgs({ allowPositionals: true, options: { "old-settings": { type: "string" }, "new-settings": { type: "string" } } });
const [oldExe, newExe, runDir, outDir, parallel = "8", limit] = positionals;
if (!outDir) throw new Error("usage: player-match.mjs <old selfplay> <new selfplay> <run-dir> <out-dir> [parallel=8] [setups] [--old-settings file] [--new-settings file]");
const exes = { old: resolve(oldExe), new: resolve(newExe) };
const settings = { old: values["old-settings"], new: values["new-settings"] };
const DECISIONS = 1200;
mkdirSync(join(outDir, "games"), { recursive: true });

const setups = readdirSync(join(runDir, "setups")).map((file) => basename(file, ".json")).sort().slice(0, limit ? Number(limit) : undefined);
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);
const config = JSON.stringify({ old: sha(oldExe), new: sha(newExe), catalog: sha(join(runDir, "catalog.json")), decisions: DECISIONS, ...(settings.old && { oldSettings: JSON.parse(readFileSync(settings.old, "utf8")) }), ...(settings.new && { newSettings: JSON.parse(readFileSync(settings.new, "utf8")) }) });
const configFile = join(outDir, "config.json");
if (existsSync(configFile) && readFileSync(configFile, "utf8") !== config) throw new Error(`${outDir} holds a match between other versions; use a fresh folder`);
writeFileSync(configFile, config);

const results = join(outDir, "results.jsonl");
const rows = () => (existsSync(results) ? readFileSync(results, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
const firstGame = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8").split("\n")[0]);
  } catch {
    return null; // The process died before it wrote its game; the row then has no score.
  }
};

/** Runs one version for one seat; `ended` resolves with its exit code. */
function player(version, seat, game, tag) {
  const file = join(outDir, "games", `${tag}.${version}.jsonl`);
  const child = spawn(exes[version], [runDir, file, "--only", game, "--decisions", String(DECISIONS), "--trace", "100000", "--own", seat, ...(settings[version] ? ["--settings", settings[version]] : [])]);
  child.stderr.on("data", (data) => appendFileSync(join(outDir, "games", `${tag}.${version}.err`), data));
  child.stdin.on("error", () => {}); // The other side may exit first.
  return { child, file, ended: new Promise((done, fail) => child.on("error", fail).on("close", done)) };
}

async function play({ game, seat1, seat2 }) {
  const tag = `${game}__${seat1}-${seat2}`;
  const one = player(seat1, "seat-1", game, tag), two = player(seat2, "seat-2", game, tag);
  one.child.stdout.pipe(two.child.stdin);
  two.child.stdout.pipe(one.child.stdin);
  const exits = await Promise.all([one.ended, two.ended]);
  const [a, b] = [firstGame(one.file), firstGame(two.file)];
  const moves = (played) => JSON.stringify([played?.decisions, played?.winners, played?.firstDecisions?.map((move) => move.args)]);
  const consistent = !!a && !!b && moves(a) === moves(b);
  const won = (version) => (a?.winners ?? []).some((winner) => winner.seatId === (seat1 === version ? "seat-1" : "seat-2"));
  const finished = consistent && a.endReason === "finished";
  const newScore = !finished ? null : won("new") === won("old") ? 0.5 : won("new") ? 1 : 0;
  const row = { game, seat1, seat2, endReason: a?.endReason ?? null, decisions: a?.decisions ?? null, turns: a?.turns ?? null, newScore, consistent, exits };
  appendFileSync(results, `${JSON.stringify(row)}\n`);
  console.log(`${tag} ${row.endReason} new=${newScore}${consistent ? "" : " INCONSISTENT"}`);
}

const done = new Set(rows().map((row) => `${row.game}|${row.seat1}`));
const queue = setups
  .flatMap((game) => [{ game, seat1: "old", seat2: "new" }, { game, seat1: "new", seat2: "old" }])
  .filter((job) => !done.has(`${job.game}|${job.seat1}`));
await Promise.all(Array.from({ length: Number(parallel) }, async () => {
  for (let job = queue.shift(); job; job = queue.shift()) await play(job);
}));

// The two seat orders of a setup share its decks and seed, so the setup is the independent sample.
const all = rows();
const bySetup = Map.groupBy(all.filter((row) => row.newScore !== null), (row) => row.game);
const means = [...bySetup.values()].map((pair) => pair.reduce((sum, row) => sum + row.newScore, 0) / pair.length);
const mean = means.reduce((sum, value) => sum + value, 0) / means.length;
const deviation = Math.sqrt(means.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (means.length - 1));
const half = (1.96 * deviation) / Math.sqrt(means.length);
const scored = (score) => all.filter((row) => row.newScore === score).length;
console.log(`\nnew player ${mean.toFixed(3)} (95% ${(mean - half).toFixed(3)} to ${(mean + half).toFixed(3)}, 0.5 is equal), ${means.length} setups`);
console.log(`${all.length} games: new won ${scored(1)}, old won ${scored(0)}, shared ${scored(0.5)}, unscored ${scored(null)}, inconsistent ${all.filter((row) => !row.consistent).length}`);
const decks = new Map();
for (const row of all.filter((entry) => entry.newScore !== null)) {
  const deck = row.game.split("__")[row.seat1 === "new" ? 0 : 1];
  const entry = decks.get(deck) ?? { games: 0, score: 0 };
  decks.set(deck, { games: entry.games + 1, score: entry.score + row.newScore });
}
for (const [deck, entry] of [...decks].sort()) console.log(`  new with ${deck}: ${(entry.score / entry.games).toFixed(2)} over ${entry.games}`);
