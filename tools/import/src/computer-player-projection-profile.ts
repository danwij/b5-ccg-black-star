import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { cpus, release } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { Engine, type MatchState } from "@b5/engine-kernel";
import { catalogMap } from "@b5/card-catalog";

// Privileged offline diagnostic. Never pass the snapshot or engine to a controller.
const [positionPath, outputPath] = process.argv.slice(2);
if (!positionPath || !outputPath) throw new Error("Usage: tsx computer-player-projection-profile.ts SNAPSHOT.json OUTPUT.json");
const bytes = readFileSync(positionPath);
const state: MatchState = JSON.parse(bytes.toString());
const engine = new Engine(state.matchId, state.manifest, [], 1, { catalog: catalogMap() }, state);
const before = engine.snapshot();
const recipients = [...state.factions.map(faction => faction.seatId), "spectator"];
for (const recipient of recipients) {
  // Deliberately access the uncached traversal only in this diagnostic, not the public API.
  if (!isDeepStrictEqual(engine.project(recipient), engine["projectView"](recipient))) throw new Error(`View mismatch: ${recipient}`);
}
const recipient = recipients[0];
const baseline: number[] = [], optimized: number[] = [];
const measure = (cached: boolean) => {
  const start = performance.now();
  if (cached) engine.project(recipient);
  else engine["projectView"](recipient);
  return performance.now() - start;
};
for (let i = 0; i < 2; i++) { measure(false); measure(true); }
for (let i = 0; i < 10; i++) {
  // Alternate order to reduce systematic warmup/order bias.
  if (i % 2) { optimized.push(measure(true)); baseline.push(measure(false)); }
  else { baseline.push(measure(false)); optimized.push(measure(true)); }
}
if (!isDeepStrictEqual(before, engine.snapshot())) throw new Error("Projection mutated state");
const summarize = (samples: number[]) => {
  const sorted = [...samples].sort((a, b) => a - b);
  return { samples, medianMs: (sorted[4] + sorted[5]) / 2, p95Ms: sorted[9] };
};
const sourceHashes = Object.fromEntries(["packages/engine-kernel/src/engine.ts", "packages/engine-kernel/src/stats.ts"].map(path => [path, createHash("sha256").update(readFileSync(path)).digest("hex")]));
const result = {
  environment: { node: process.version, platform: process.platform, os: release(), cpu: cpus()[0]?.model },
  positionHash: createHash("sha256").update(bytes).digest("hex"), sourceHashes,
  manifest: state.manifest, turn: state.turn, instances: Object.keys(state.instances).length,
  recipient, recipientsVerified: recipients, stateUnchanged: true, warmupsPerPath: 2,
  baseline: summarize(baseline), optimized: summarize(optimized),
};
writeFileSync(outputPath, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
