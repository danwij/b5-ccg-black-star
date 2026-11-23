import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

const [workspace, scratch, backend = "rust"] = process.argv.slice(2);
if (!workspace || !scratch) throw new Error("Pass the source workspace and an absolute scratch directory.");
if (!["rust", "rust-resident", "typescript"].includes(backend)) throw new Error("Choose typescript, rust, or rust-resident.");
const dbRoot = mkdtempSync(resolve(scratch, "server-"));
const child = spawn(process.execPath, ["--import", "tsx", resolve(workspace, "apps/server/src/index.ts")], {
  env: {
    ...process.env,
    B5_KERNEL_BACKEND: backend,
    B5_BIND_HOST: "127.0.0.1",
    PORT: "0",
    MATCH_DB_PATH: resolve(dbRoot, "matches.sqlite"),
    AUTH_DB_PATH: resolve(dbRoot, "accounts.sqlite"),
    REPLAY_DB_PATH: resolve(dbRoot, "replays.sqlite"),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
const closed = once(child, "close");
let stdout = "", stderr = "";
child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
try {
  const start = Date.now();
  let port;
  while (!(port = /B5 match server listening on (\d+)/.exec(stdout)?.[1])) {
    if (child.exitCode !== null || Date.now() - start > 15000) throw new Error(backend + " server did not start. " + stderr);
    await delay(50);
  }
  if (backend === "rust") assert.match(stdout, /Rust kernel enabled/);
  else if (backend === "rust-resident") assert.match(stdout, /Rust match authority enabled/);
  else assert.doesNotMatch(stdout, /Rust kernel enabled/);
  const response = await fetch("http://127.0.0.1:" + port + "/health", {signal:AbortSignal.timeout(5000)});
  assert.equal(response.status, 200);
  assert.deepStrictEqual(await response.json(), {ok:true});
  console.log(backend + " server started and responded to /health.");
} finally {
  child.kill();
  await closed;
}
