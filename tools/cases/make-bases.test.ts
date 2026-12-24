// `npm run cases:bases`: write packages/rules-fixtures/cases/bases/**.json. Named bases come from
// tools/cases/bases.ts; fixture bases (`{"op": "base", "fixture": "<module>#<function>", "args": [...]}`)
// are every fixture call the case files reference, run once. Each base is the builder's snapshot, the
// catalog entries that differ from catalogMap(), the number of commands the builder applied (gate 2
// skips them in the original capture) and its bindings. Also writes, for the Rust harness, the
// reference catalog, the starter decks and an index from each base step to its file (cases/generated).
import { existsSync, readFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { it } from "vitest";
import { catalogMap, starterDeck } from "@b5/card-catalog";
import { Engine } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import { BASES, bindingsOf, type Built } from "./bases";
import { engineNumber, renameForeignIds, renameIds, startCapture, stopCapture } from "./capture";
import { basePath, baseRef, CASES_DIR, caseFiles, flatSteps, readCase, type BaseRef, type Step } from "./harness";

const RACES = ["Human", "Narn", "Minbari", "Centauri", "Vorlon", "Shadow", "Non-Aligned"];

/** Fixture arguments: `{"$card": id}` is a catalog definition, `{"$deck": race}` a starter deck; the rest as written. */
function fixtureArgument(arg: unknown, catalog: Map<string, CardDefinition>): unknown {
  if (arg && typeof arg === "object" && !Array.isArray(arg)) {
    const value = arg as Record<string, unknown>;
    if (typeof value.$card === "string") {
      const card = catalog.get(value.$card);
      if (!card) throw new Error(`no card ${value.$card}`);
      return card;
    }
    if (typeof value.$deck === "string") return starterDeck(value.$deck);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fixtureArgument(item, catalog)]));
  }
  return Array.isArray(arg) ? arg.map(item => fixtureArgument(item, catalog)) : arg;
}

async function builderFor(ref: BaseRef): Promise<() => Built> {
  if (ref.base) {
    const named = BASES[ref.base];
    if (!named) throw new Error(`no named base ${ref.base} in tools/cases/bases.ts`);
    return named;
  }
  const [module, fn] = (ref.fixture ?? "").split("#");
  const loaded = await import(`../../packages/rules-fixtures/src/${module}.ts`) as Record<string, unknown>;
  const builder = loaded[fn];
  if (typeof builder !== "function") throw new Error(`${module} exports no function ${fn}`);
  return () => {
    const result = (builder as (...args: unknown[]) => unknown)(...(ref.args ?? []).map(arg => fixtureArgument(arg, catalogMap())));
    if (result instanceof Engine) return { engine: result };
    const bag = result as Record<string, unknown> | null;
    const engine = bag?.engine ?? bag?.e;
    if (!(engine instanceof Engine)) throw new Error(`${ref.fixture} returned no engine (expected an Engine or a bag with engine / e)`);
    return { engine, bind: bag ?? undefined };
  };
}

// CASES_MAKE_BASES=1 rewrites everything (named bases, every fixture base, the generated files).
// CASES_BASES_FOR=<case file> only writes that file's fixture bases that do not exist yet, so many
// verify runs can share the folder: base files are deterministic, and existing ones are not touched.
const only = process.env.CASES_BASES_FOR;
const matrixBatch = process.env.CASES_MATRIX_BATCH;
const batchFiles = matrixBatch
  ? (JSON.parse(readFileSync(matrixBatch, "utf8")) as Array<{ file: string }>).map(job => job.file)
  : undefined;
const focused = Boolean(only || batchFiles);
it.runIf(process.env.CASES_MAKE_BASES === "1" || focused)("writes the base boards", async () => {
  const reference = catalogMap();
  const generated = join(CASES_DIR, "generated");
  if (!focused) {
    mkdirSync(generated, { recursive: true });
    writeFileSync(join(generated, "catalog.json"), JSON.stringify(Object.fromEntries(reference)));
    const decks: Record<string, unknown> = {};
    for (const race of RACES) { try { decks[race] = starterDeck(race); } catch { /* no starter deck */ } }
    writeFileSync(join(generated, "decks.json"), JSON.stringify(decks));
  }

  // Every base the case files use, plus every named base; the index maps "file|test|step" to a file.
  const refs = new Map<string, BaseRef>(focused ? [] : Object.keys(BASES).map(name => [basePath({ base: name }), { base: name }]));
  const index: Record<string, string> = {};
  const selected = batchFiles ?? (only ? [only] : undefined);
  const files = selected ? selected.map(file => existsSync(resolve(file))
    ? relative(CASES_DIR, resolve(file)).replaceAll("\\", "/")
    : basename(file)) : caseFiles();
  for (const file of files) {
    // A second test with the same name is keyed "name#2" (and so on), so each can have its own bases.
    const seen = new Map<string, number>();
    for (const test of readCase(join(CASES_DIR, file)).tests) {
      const count = (seen.get(test.name) ?? 0) + 1;
      seen.set(test.name, count);
      const testKey = count === 1 ? test.name : `${test.name}#${count}`;
      for (const [step, top] of test.steps.entries()) {
        // A base inside `for`/`scope` is keyed by its top-level step, the index Rust runs nested steps under.
        for (const entry of flatSteps([top as Step])) {
          if (entry.op !== "base") continue;
          const ref = baseRef(entry), key = `${file}|${testKey}|${step}`;
          if (JSON.stringify(entry).includes("${")) throw new Error(`${key}: a base's arguments cannot use bound names`);
          if (index[key] !== undefined && index[key] !== basePath(ref)) throw new Error(`${key}: two different bases in one top-level step`);
          // A saved fixture board named directly has no builder; only a `fixture` step can rebuild it.
          if (!ref.base?.startsWith("fixture/")) refs.set(basePath(ref), ref);
          index[key] = basePath(ref);
        }
      }
    }
  }
  if (!focused) writeFileSync(join(generated, "base-index.json"), JSON.stringify(index, null, 1));

  for (const [path, ref] of refs) {
    if ((focused || process.env.CASES_KEEP_BASES === "1") && existsSync(join(CASES_DIR, "bases", path))) continue;
    const build = await builderFor(ref);
    startCapture();
    const built = build();
    // A fixture may build and discard engines before the one it returns (numbered first, as in the original).
    const final = engineNumber(built.engine);
    const capture = stopCapture();
    const setup = capture.commands.filter(entry => entry.engine === final);
    const catalog = (built.engine as unknown as { deps: { catalog: Map<string, CardDefinition> } }).deps.catalog;
    const catalogPatches: Record<string, CardDefinition | null> = {};
    for (const [id, definition] of catalog) if (JSON.stringify(reference.get(id)) !== JSON.stringify(definition)) catalogPatches[id] = definition;
    for (const id of reference.keys()) if (!catalog.has(id)) catalogPatches[id] = null;
    // Setup command IDs depend on the fixture's global counter; gate 2 renames them the same way.
    // Every setup command, on any engine the fixture built, in the order they ran: the returned
    // state can hold receipts copied from a discarded engine.
    // A `foreign` base mirrors a setup the original runs at module load, outside any test's capture:
    // its command IDs stay foreign (`#foreign-<n>`, as gate 2 names them in the original) and it has
    // no setup commands or discarded engines of its own.
    const foreign = built.foreign === true;
    const names = new Map(foreign ? [] : capture.commands.map((entry, position) => [entry.id, `#base-${position}`]));
    // The bindings can hold copies of engine data too (a fixture's bag), so they are renamed with the state.
    const renamed = JSON.parse(renameForeignIds(renameIds(JSON.stringify({ bindings: bindingsOf(built.bind), state: built.engine.snapshot() }), names)));
    const state = renamed.state;
    const file = join(CASES_DIR, "bases", path);
    mkdirSync(dirname(file), { recursive: true });
    // Write to a temporary name and rename, so a concurrent reader never sees half a file.
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify({ ref, skipCommands: foreign ? 0 : setup.length, discardedEngines: foreign ? 0 : final, bindings: renamed.bindings, catalogPatches, state })}\n`);
    renameSync(temporary, file);
  }
}, 600_000);
