// Merge a shadow run's number census into tools/kernel-parity/generated/number-kinds.json, which
// rust-model.mjs reads to choose a Rust type per number position (Rust port plan, phase 1 step 4).
//
//   node tools/kernel-parity/number-kinds.mjs <shadow results directory>
//
// The census records, for every number in every state the run loaded or produced, its position
// pattern (as the harness comparison rule names it), whether it was fractional or beyond 2^53, and
// the range. A position is `integer` when the run saw it and every value was a safe integer;
// `float` when any value was fractional or unsafe. Positions the run never saw are absent and stay
// JavaScript numbers in Rust. Regenerate from a full-suite run only.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { root } from "./ts-types.mjs";

const run = process.argv[2];
if (!run) {
  console.error("Usage: number-kinds.mjs <shadow results directory>");
  process.exit(2);
}
const output = join(root, "tools/kernel-parity/generated/number-kinds.json");

const positions = new Map();
let files = 0;
let censused = 0;
for (const name of readdirSync(join(run, "commands")).filter(entry => entry.endsWith(".jsonl"))) {
  files += 1;
  for (const line of readFileSync(join(run, "commands", name), "utf8").split("\n")) {
    if (!line.includes('"type":"census"')) continue;
    const row = JSON.parse(line);
    if (row.type !== "census") continue;
    censused += 1;
    for (const [pattern, count, fractional, unsafe, min, max] of row.numbers) {
      const entry = positions.get(pattern) ?? { count: 0, fractional: 0, unsafe: 0, min, max };
      entry.count += count;
      entry.fractional += fractional;
      entry.unsafe += unsafe;
      entry.min = Math.min(entry.min, min);
      entry.max = Math.max(entry.max, max);
      positions.set(pattern, entry);
    }
  }
}
if (!censused) {
  console.error(`${run} has no census lines; run the harness with the model gate enabled.`);
  process.exit(1);
}

const sorted = [...positions].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
const kinds = Object.fromEntries(sorted.map(([pattern, entry]) => [pattern, {
  kind: entry.fractional || entry.unsafe ? "float" : "integer",
  ...entry,
}]));
const document = {
  generatedBy: "tools/kernel-parity/number-kinds.mjs",
  run: relative(root, resolve(run)).replace(/\\/g, "/"),
  files,
  positions: kinds,
};
writeFileSync(output, `${JSON.stringify(document, null, 1)}\n`);
const floats = sorted.filter(([, entry]) => entry.fractional || entry.unsafe).length;
console.log(`${sorted.length} number positions from ${censused} of ${files} files: ${sorted.length - floats} integer, ${floats} float -> ${output}`);
