import { SqliteMatchStore } from "./sqlite-match-store";

const path = process.argv[2];
if (!path) {
  console.error("Usage: sqlite-match-store.smoke.ts <db-path>");
  process.exit(1);
}

const store = new SqliteMatchStore(path);
await store.save({ matchId: "m1", version: 3, snapshot: { version: 3 } as never });
const loaded = await store.load("m1");
store.close();
if (!loaded || loaded.version !== 3) {
  console.error("reload failed", loaded);
  process.exit(1);
}
