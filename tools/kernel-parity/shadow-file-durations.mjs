// Record how long each test file took in a shadow run, for the shadow sequencer.
//
//   node tools/kernel-parity/shadow-file-durations.mjs <vitest JSON report>...
//
// Writes tools/kernel-parity/generated/shadow-file-durations.json (repository-relative path to
// milliseconds), keeping entries for files the given reports did not run. Run reports from a
// shadow run (B5_KERNEL_SHADOW set) with `--reporter=json --outputFile.json=<report>`.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const output = resolve(root, "tools/kernel-parity/generated/shadow-file-durations.json");
const reports = process.argv.slice(2);
if (!reports.length) throw new Error("usage: shadow-file-durations.mjs <vitest JSON report>...");
const durations = existsSync(output) ? JSON.parse(readFileSync(output, "utf8")) : {};
let recorded = 0;
for (const report of reports) {
  for (const file of JSON.parse(readFileSync(report, "utf8")).testResults) {
    // Reports from a worktree name its own copy; keep the path below the repository.
    const path = relative(root, file.name).replaceAll("\\", "/").replace(/^.*?(?=(packages|apps|tools)\/)/, "");
    durations[path] = Math.round(file.endTime - file.startTime);
    recorded += 1;
  }
}
const sorted = Object.fromEntries(Object.entries(durations).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(output, `${JSON.stringify(sorted, null, 2)}\n`);
console.log(`${recorded} durations recorded, ${Object.keys(sorted).length} files known -> ${output}`);
