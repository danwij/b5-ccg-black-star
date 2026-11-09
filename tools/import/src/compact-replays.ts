import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { ReplayStore } from "./game-recording";

const args = process.argv.slice(2);
const value = (flag: string) => { const index = args.indexOf(flag); return index < 0 ? undefined : args[index + 1]; };
const path = value("--db"), id = value("--id");
const all = args.includes("--all"), includePartial = args.includes("--include-partial");
if (!path || (!id && !all) || (id && all)) throw new Error(
  "Usage: npm run replays:compact -- --db <archive.sqlite> (--id <UUID> | --all) [--include-partial] [--vacuum]. Stop archive writers first.");
if (!existsSync(resolve(path))) throw new Error("Archive does not exist.");
const store = new ReplayStore(resolve(path));
try {
  // Snapshot identifiers before updates; do not paginate while mutating summaries.
  const ids: string[] = [];
  if (id) ids.push(id);
  else for (let offset = 0;; offset += 30) {
    const page = store.list(offset); if (!page.length) break;
    ids.push(...page.filter(game => includePartial || game.status === "finished").map(game => game.id));
  }
  for (const gameId of ids) {
    const summary = store.summary(gameId);
    if (!summary) throw new Error(`Recording ${gameId} not found.`);
    if (summary.status !== "finished" && !includePartial) throw new Error("Use --include-partial for interrupted recordings after stopping their writers.");
    console.log(JSON.stringify({ id: gameId, ...store.compact(gameId) }));
  }
  if (args.includes("--vacuum")) store.vacuum();
} finally { store.close(); }
