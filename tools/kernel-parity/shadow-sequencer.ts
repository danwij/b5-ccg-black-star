// Shadow runs only (vitest.config.ts): start the test files that took longest in a recorded shadow
// run first, so a long file does not start late and stretch the wall time. Files with no recorded
// duration follow in vitest's own order. Only the order changes, never what runs.
// Record durations with tools/kernel-parity/shadow-file-durations.mjs.
import { existsSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BaseSequencer, type TestSpecification } from "vitest/node";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const file = resolve(root, "tools/kernel-parity/generated/shadow-file-durations.json");

export class ShadowSequencer extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const ordered = await super.sort(files);
    const durations: Record<string, number> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    const duration = (spec: TestSpecification) =>
      durations[relative(spec.project.config.root, spec.moduleId).replaceAll("\\", "/")];
    const known = ordered.filter(spec => duration(spec) !== undefined)
      .sort((a, b) => (duration(b) ?? 0) - (duration(a) ?? 0));
    return [...known, ...ordered.filter(spec => duration(spec) === undefined)];
  }
}
