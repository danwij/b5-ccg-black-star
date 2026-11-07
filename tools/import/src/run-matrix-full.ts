/**
 * Exhaustive type-interaction matrix (legacy full sweep).
 * Prefer `npm run test:matrix` for PR/local; use this for nightly / regression hunts.
 */
import { spawnSync } from "node:child_process";

process.env.B5_MATRIX_FULL_TYPE_SWEEP = "1";

const result = spawnSync(
  process.platform === "win32" ? "npx.cmd" : "npx",
  ["vitest", "run", "packages/rules-fixtures/src/card-matrix"],
  { stdio: "inherit", env: process.env, shell: process.platform === "win32" },
);

process.exit(result.status ?? 1);
