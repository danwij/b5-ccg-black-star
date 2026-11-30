// `npm run cases:bases`: run every base builder and write packages/rules-fixtures/cases/bases/*.json.
// Each base is the builder's snapshot, the catalog entries that differ from catalogMap(), the number
// of commands the builder applied (gate 2 skips them in the original capture), and its bindings.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { BASES, bindingsOf } from "./bases";
import { renameIds, startCapture, stopCapture } from "./capture";
import { CASES_DIR } from "./harness";

it.runIf(process.env.CASES_MAKE_BASES === "1")("writes the base boards", () => {
  const reference = catalogMap();
  // The Rust harness reads the reference catalog from a file; it is derived data, not committed.
  mkdirSync(join(CASES_DIR, "generated"), { recursive: true });
  writeFileSync(join(CASES_DIR, "generated", "catalog.json"), JSON.stringify(Object.fromEntries(reference)));
  for (const [name, build] of Object.entries(BASES)) {
    startCapture();
    const built = build();
    const capture = stopCapture();
    const catalog = (built.engine as unknown as { deps: { catalog: Map<string, CardDefinition> } }).deps.catalog;
    const catalogPatches: Record<string, CardDefinition | null> = {};
    for (const [id, definition] of catalog) if (JSON.stringify(reference.get(id)) !== JSON.stringify(definition)) catalogPatches[id] = definition;
    for (const id of reference.keys()) if (!catalog.has(id)) catalogPatches[id] = null;
    const file = join(CASES_DIR, "bases", `${name}.json`);
    mkdirSync(dirname(file), { recursive: true });
    // Setup command IDs depend on the fixture's global counter; gate 2 renames them the same way.
    const names = new Map(capture.commands.map((entry, index) => [entry.id, `#base-${index}`]));
    const state = JSON.parse(renameIds(JSON.stringify(built.engine.snapshot()), names));
    writeFileSync(file, `${JSON.stringify({ name, skipCommands: capture.commands.length, bindings: bindingsOf(built.bind), catalogPatches, state })}\n`);
  }
});
