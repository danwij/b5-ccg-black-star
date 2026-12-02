// Shadow differential harness (Rust port plan, phase 1 step 1). Active only when B5_KERNEL_SHADOW
// is set. Wraps Engine.prototype.apply so every command a fixture applies, through `engine.apply`
// or the `command()` / `play()` helpers, also runs on a resident Rust handle. The Rust handle is
// reloaded from the TypeScript checkpoint on an engine's first command, after any non-match, and
// whenever the checkpoint changed outside `apply`, so each command gets its own verdict. Commands
// applied while a test has replaced an engine method run in TypeScript only (`ts-stubbed`).
//
//   B5_KERNEL_SHADOW=<addon .node, or 1 for the release build>
//   B5_KERNEL_SHADOW_OUT=<fresh results directory>            (required)
//   B5_KERNEL_SHADOW_CAP=<commands shadowed per test>         (default 2000)
//   B5_KERNEL_SHADOW_PROJECT=0                                (skip the projection column)
//   B5_KERNEL_SHADOW_INJECT=1                                 (corrupt each match, check detection)
//   B5_KERNEL_SHADOW_FOOTPRINT=0                              (skip method footprints)
//   B5_KERNEL_SHADOW_MODEL=0                                  (skip the typed-model gate and census)
//   B5_KERNEL_SHADOW_PROBE_EVERY=<n>                          (query-probe the after-state of every nth
//                                                              command of a test file; default 10, 0 off)
//   B5_KERNEL_SHADOW_STRUCTURAL_EVERY=<n>                     (run every nth setup command of a test file
//                                                              on the structural engine; default 1)
//   B5_KERNEL_SHADOW_INJECT_EVERY=<n>                         (with injections on, check every nth
//                                                              opportunity of a test file; default 1)
//   B5_KERNEL_SHADOW_QUICK=1                                  (working-run preset: footprints and the model
//                                                              gate off, structural every 20th setup command,
//                                                              injections on at every 20th opportunity;
//                                                              probes unchanged. An explicit knob wins.)
//   B5_KERNEL_SHADOW_CPU_PROFILE=<directory>                  (write one V8 CPU profile per test file; vitest
//                                                              stops workers before --cpu-prof can save)
//
// See docs/kernel-shadow-harness.md.
import { Engine } from "@b5/engine-kernel";
import type { CommandResult, MatchCommand } from "@b5/rules-api";
import { afterAll, afterEach, expect } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Session } from "node:inspector/promises";
import { BEHAVIORS } from "@b5/card-behaviors";
import { seatVisibility } from "./fixture";
import { PROBES } from "./shadow-probes";
import {
  allowedArrayIndexKey, Comparison, compareCommand, compareProjections, emptyCensus, EXPECTED_DETECTION, inject, INJECTIONS,
  type Difference, type Projection,
} from "./shadow-compare";

const setting = process.env.B5_KERNEL_SHADOW;
const repository = fileURLToPath(new URL("../..", import.meta.url));

type Json = Record<string, unknown>;
type Envelope = { ok: true; value: unknown } | { ok: false; error: string };
type Category = "setup" | "start" | "gameplay";
type Verdict = "match" | "needs-gameplay" | "diverged" | "rust-error" | "rust-panic" | "ts-stubbed" | "skipped";
/** `nativeCharacterOfferStates` for one state, as the structural engine takes it. */
type Offers = { offers: Record<string, object>; nonCharacterOffers: string[]; actors: string[] };

type Row = {
  test: string;
  engine: number;
  sequence: number;
  kind: string;
  status: string;
  flow: string | null;
  category: Category;
  reload: "first" | "edited" | "after-non-match" | "handle-closed" | null;
  tsOk: boolean;
  tsError?: string;
  verdict: Verdict;
  at?: string;
  path?: string;
  pattern?: string;
  detail?: string;
  projection?: "match" | "diverged" | "ts-error" | "rust-error" | "ts-mutated-state" | "skipped";
  projectionPath?: string;
  projectionDetail?: string;
  case?: string;
  tsMs: number;
  rustMs?: number;
  /** The typed-model round trip of the state loaded before this command, when one was loaded. */
  model?: "match" | "load-error" | "diverged";
  /**
   * `test-edited` once the test has changed this engine's state outside `apply`: later states may
   * hold data the test built, which need not match the declared types. Otherwise `engine`.
   */
  lineage?: "engine" | "test-edited";
  /** The query probes after this command, when it was probed: the worst outcome of its calls. */
  probe?: "match" | "diverged" | "rust-error" | "state-error";
  probeDetail?: string;
  modelPath?: string;
  modelPattern?: string;
  modelDetail?: string;
  /** Per-file ID of the engine methods the TypeScript apply executed. */
  footprint?: number;
  /** Effect ops the command applied, in first-use order. */
  ops?: string[];
  /**
   * The structural engine (phase 1 step 6) on a command that starts in setup: run from the
   * before-state and compared with TypeScript like the resident engine. `unsupported` names an
   * untranslated path in `structuralDetail`.
   */
  structural?: "match" | "diverged" | "unsupported" | "rust-error";
  structuralAt?: string;
  structuralPath?: string;
  structuralDetail?: string;
  structuralMs?: number;
  /** The kind of option a choice answered: the first option ID up to its first colon. */
  option?: string;
  /** A planner sandbox command the gameplay comparison left out. */
  plannerSandbox?: true;
  /** Seat projections of the structural engine's state against TypeScript's, when it matched. */
  structuralProjection?: "match" | "diverged" | "rust-error";
  structuralProjectionDetail?: string;
  /**
   * The test edited the shared rule-pack behaviors in place (for example
   * `getBehavior(id).conflict.targetFaction = …`). The Rust content was built from the pack as
   * loaded, so probes and the structural engine are skipped for this command.
   */
  rulePackEdited?: true;
  /** A catalog definition was edited in place; probes and the structural engine used the edited content. */
  catalogEdited?: true;
};
type Session = { id: number; handle?: number; epoch: number; lastText?: string; synced: boolean; sequence: number; edited: boolean };

const cpuProfileDir = process.env.B5_KERNEL_SHADOW_CPU_PROFILE;
if (cpuProfileDir) {
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.start");
  afterAll(async () => {
    const { profile } = await session.post("Profiler.stop");
    const file = basename(expect.getState().testPath ?? "unknown").replace(/[^w.-]/g, "_");
    mkdirSync(cpuProfileDir, { recursive: true });
    writeFileSync(join(cpuProfileDir, `${process.pid}-${Date.now()}-${file}.cpuprofile`), JSON.stringify(profile));
    session.disconnect();
  });
}

if (setting) {
  const out = process.env.B5_KERNEL_SHADOW_OUT;
  if (!out) throw new Error("B5_KERNEL_SHADOW_OUT is required when B5_KERNEL_SHADOW is set.");
  const addonPath = setting === "1"
    ? join(repository, "crates/b5-kernel/target/release/b5_kernel.node")
    : resolve(setting);
  // A knob's value: the environment's when set, else the quick preset's or the full run's default.
  const quick = process.env.B5_KERNEL_SHADOW_QUICK === "1";
  const knob = (name: string, full: string, quickValue = full) => process.env[`B5_KERNEL_SHADOW_${name}`] ?? (quick ? quickValue : full);
  const every = (name: string, full: number, quickValue: number) => {
    const value = Number(knob(name, String(full), String(quickValue)));
    if (!Number.isInteger(value) || value < 0) throw new Error(`B5_KERNEL_SHADOW_${name} must be a whole number.`);
    return value;
  };
  const cap = Number(knob("CAP", "2000"));
  const projecting = knob("PROJECT", "1") !== "0";
  // Setup commands also run on the structural engine unless B5_KERNEL_SHADOW_STRUCTURAL=0.
  const structural = knob("STRUCTURAL", "1") !== "0";
  const structuralEvery = every("STRUCTURAL_EVERY", 1, 20);
  // Gameplay commands that also run on the structural engine: "action" (default) for those
  // answering an Action Round prompt, "all", or "0" for none.
  const structuralGameplay = knob("STRUCTURAL_GAMEPLAY", "action,aftermath,discard,buy,forfeit-pick,discard-command-order,declare,faction-conflict-target,character-conflict-target,location-conflict-target,any-in-play-conflict-target,race-conflict-target,bluff-target,war-target,faction-pair-conflict-target,target,response,response-card,continuity-card,activate-choice,card-play-negation,event-mode,conscript-entry,fleet-withdrawal,special-attack-ability,character-retrieval-cost,character-retrieval-search,attack-hand-discard,attack-mark-choice,final-premonition-replay");
  // The computer players' hypothetical worlds. They run under wall-clock budgets, which the
  // structural comparison would exhaust, so their gameplay commands are counted and not compared.
  const PLANNER_SANDBOXES = new Set(["turn-planning", "public-simulation", "public-state-analysis"]);
  // The rule pack as loaded, which is what the Rust content holds; tests that edit it in place
  // are detected before probes and structural runs (about 1 ms per check).
  const rulePackText = JSON.stringify(BEHAVIORS);
  const injecting = knob("INJECT", "0", "1") === "1";
  const injectEvery = every("INJECT_EVERY", 1, 20);
  const footprinting = knob("FOOTPRINT", "1", "0") !== "0";
  const modelling = knob("MODEL", "1", "0") !== "0";
  const probeEvery = every("PROBE_EVERY", 10, 10);
  /** Sampling: true on the 1st, (n+1)th, (2n+1)th… call for this counter; never when n is 0. */
  const sampler = (n: number) => {
    let count = 0;
    return () => n > 0 && count++ % n === 0;
  };
  const structuralTurn = sampler(structuralEvery);
  const gameplayTurn = sampler(structuralEvery);
  const injectionTurn = sampler(injectEvery);
  const MAX_LIVE_HANDLES = 32;

  // A native addon is loaded once per process, outside Vitest's module isolation.
  const addon = createRequire(import.meta.url)(addonPath) as { residentRequest(input: string): string };
  const comparison = new Comparison();
  for (const folder of ["commands", "cases", "catalogs"]) mkdirSync(join(out, folder), { recursive: true });

  class Panic extends Error {}
  // A contained Rust panic drops every resident match; bump the epoch so all sessions reload.
  let epoch = 0;
  const call = (body: string): Envelope => {
    try {
      return JSON.parse(addon.residentRequest(body)) as Envelope;
    } catch (error) {
      epoch += 1;
      throw new Panic(error instanceof Error ? error.message : String(error));
    }
  };
  const request = (value: Json) => call(JSON.stringify(value));

  // Catalogs: register each distinct catalog once per process, keyed by content.
  type CatalogEntry = { id: number; key: string; payload: string; definitions: unknown[]; text: string; released?: boolean };
  const catalogs = new WeakMap<object, CatalogEntry>();
  // Registered catalogs by resident ID (entries of equal content share one), and those the current
  // test used. Tests that edit definitions register a catalog each; the resident keeps every one
  // (with its typed copy) until released, which reached 11 GB in one file.
  const registered = new Map<number, CatalogEntry[]>();
  const usedCatalogs = new Set<number>();
  const releaseUnusedCatalogs = () => {
    for (const [id, entries] of registered) {
      if (usedCatalogs.has(id)) continue;
      for (const entry of entries) entry.released = true;
      registered.delete(id);
      try { request({ op: "release-catalog", catalog: id }); } catch { /* panic already dropped it */ }
    }
    usedCatalogs.clear();
  };
  /**
   * The engine's catalog, registered with the addon. Tests add or replace definitions
   * (catalog.set) after the engine is built; a changed catalog is a new registration under its new
   * content key. Entries are compared by identity on every command. `deep` also compares their
   * content (about 3 MB of JSON), which catches a definition edited in place
   * (`catalog.get(id).printedRace = …`); probes and the structural engine ask for it.
   */
  // Fields some tests add to the definitions they build. `CardDefinition` does not declare them and
  // no engine code reads them, while the typed Rust content refuses unknown fields, so they are
  // left out of the catalog Rust registers. TypeScript keeps its own definitions.
  const TEST_ONLY_DEFINITION_FIELDS = ["cardTypes"];
  const catalogText = (catalog: Map<string, unknown>): string => JSON.stringify(Object.fromEntries(
    [...catalog].map(([id, definition]) => {
      const fields = definition as Record<string, unknown>;
      if (!TEST_ONLY_DEFINITION_FIELDS.some(field => field in fields)) return [id, definition];
      return [id, Object.fromEntries(Object.entries(fields).filter(([field]) => !TEST_ONLY_DEFINITION_FIELDS.includes(field)))];
    }),
  ));
  const catalogFor = (engine: Engine, deep = false): CatalogEntry | undefined => {
    const catalog = (engine as unknown as { deps?: { catalog?: Map<string, unknown> } }).deps?.catalog;
    if (!(catalog instanceof Map)) return undefined;
    const known = catalogs.get(catalog);
    let text: string | undefined;
    if (known && !known.released && known.definitions.length === catalog.size) {
      let index = 0, unchanged = true;
      for (const definition of catalog.values()) if (definition !== known.definitions[index++]) { unchanged = false; break; }
      if (unchanged && !deep) { usedCatalogs.add(known.id); return known; }
      if (unchanged && (text = catalogText(catalog)) === known.text) { usedCatalogs.add(known.id); return known; }
    }
    // The same normalization as captureFixture: insertion-ordered lookup, locale-sorted deck order.
    text ??= catalogText(catalog);
    const payload = `{"eventCatalog":${text},"deckCatalogOrder":${JSON.stringify([...catalog.keys()].sort((a, b) => a.localeCompare(b)))},"completeCatalog":true}`;
    const key = createHash("sha256").update(payload).digest("hex").slice(0, 24);
    const found = call(JSON.stringify({ op: "find-catalog", key }));
    if (!found.ok) throw new Error(`find-catalog failed: ${found.error}`);
    let id = found.value;
    if (id === null) {
      const registered = call(`{"op":"register-catalog","key":${JSON.stringify(key)},${payload.slice(1)}`);
      if (!registered.ok) throw new Error(`register-catalog failed: ${registered.error}`);
      id = registered.value;
    }
    const entry: CatalogEntry = { id: Number(id), key, payload, definitions: [...catalog.values()], text };
    catalogs.set(catalog, entry);
    registered.set(entry.id, [...(registered.get(entry.id) ?? []), entry]);
    usedCatalogs.add(entry.id);
    return entry;
  };

  // Sessions: one resident handle per TypeScript engine, bounded in number.
  const sessions = new WeakMap<Engine, Session>();
  const live: Session[] = [];
  let engineCount = 0;
  const close = (session: Session) => {
    if (session.handle !== undefined && session.epoch === epoch) {
      try { request({ op: "close", handle: session.handle }); } catch { /* panic already dropped it */ }
    }
    session.handle = undefined;
    const index = live.indexOf(session);
    if (index >= 0) live.splice(index, 1);
  };

  // Results for this test file.
  const testFile = () => expect.getState().testPath ?? "unknown";
  const rows: Row[] = [];
  const injections: Array<{ kind: string; expected: string; detected: string; ok: boolean; path?: string }> = [];
  const perTest = new Map<string, number>();
  let skipped = 0;
  const casesWritten = new Set<string>();
  const census = emptyCensus();
  type ProbeTotals = { calls: number; match: number; diverged: number; unsupported: number; rustError: number; tsError: number; nonTrivial: number; rustMs: number; tsMs: number; example?: string; unsupportedPaths?: Record<string, number>; divergedPaths?: Record<string, number> };
  const probeTotals = new Map<string, ProbeTotals>();

  const writeCase = (
    row: Row, catalog: CatalogEntry, beforeText: string, actor: string, command: MatchCommand,
    result: CommandResult, afterText: string,
  ) => {
    const group = [row.verdict, row.at ?? "", row.flow ?? `(${row.status}:${row.kind})`, row.pattern ?? row.detail ?? ""].join("|");
    const name = createHash("sha256").update(group).digest("hex").slice(0, 16);
    row.case = `cases/${name}.json`;
    if (casesWritten.has(name)) return;
    casesWritten.add(name);
    const file = join(out, "cases", `${name}.json`);
    if (existsSync(file)) return;
    // Only catalogs a case cites are stored (each is about 3 MB); written before the case that cites it.
    const catalogFile = join(out, "catalogs", `${catalog.key}.json`);
    if (!existsSync(catalogFile)) writeFileSync(catalogFile, catalog.payload);
    writeFileSync(file, `{"name":${JSON.stringify(`${relative(repository, testFile())} :: ${row.test}`)},"group":${JSON.stringify(group)},"exchanges":[`
      + `{"request":{"op":"load","catalogFile":"../catalogs/${catalog.key}.json","snapshot":${beforeText}},"expected":{"ok":true,"value":null}},`
      + `{"request":${JSON.stringify({ op: "apply", actor, command })},"expected":${JSON.stringify({ ok: true, value: { status: "recorded", result } })},"context":${JSON.stringify({ phase: row.status, flow: row.flow ?? undefined })}},`
      + `{"request":{"op":"snapshot"},"expected":{"ok":true,"value":${afterText}}}]}`);
  };

  const tsProjections = (engine: Engine): Projection[] => [
    ...engine.state.factions.map(({ seatId }) => ({
      recipient: seatId, seat: seatVisibility(engine, seatId), events: JSON.parse(JSON.stringify(engine.projectEvents(seatId))),
    })),
    { recipient: null, events: JSON.parse(JSON.stringify(engine.projectEvents(null))) },
  ];
  const rustProjections = (handle: number, expected: Projection[]): Projection[] | string => {
    const actual: Projection[] = [];
    for (const { recipient } of expected) {
      const events = request({ op: "project-events", handle, recipient });
      if (!events.ok) return `project-events ${recipient}: ${events.error}`;
      if (recipient === null) { actual.push({ recipient, events: events.value }); continue; }
      const seat = request({ op: "seat-visibility", handle, recipient });
      if (!seat.ok) return `seat-visibility ${recipient}: ${seat.error}`;
      actual.push({ recipient, seat: seat.value, events: events.value });
    }
    return actual;
  };

  const markDiverged = (row: Row, at: string, difference: Difference) =>
    Object.assign(row, { verdict: "diverged", at, path: difference.path, pattern: difference.pattern, detail: difference.detail });

  // The round-trip gate (plan phase 1 step 4): every state loaded into Rust must also load into
  // the typed model and export equal under the comparison rule. Loaded states feed the census.
  const writeModelCase = (row: Row, stateText: string) => {
    const group = ["model", row.model, row.modelPattern ?? row.modelDetail ?? ""].join("|");
    const name = createHash("sha256").update(group).digest("hex").slice(0, 16);
    row.case = `cases/model-${name}.json`;
    if (casesWritten.has(`model-${name}`)) return;
    casesWritten.add(`model-${name}`);
    const file = join(out, "cases", `model-${name}.json`);
    if (existsSync(file)) return;
    writeFileSync(file, `{"name":${JSON.stringify(`${relative(repository, testFile())} :: ${row.test}`)},"group":${JSON.stringify(group)},`
      + `"exchanges":[{"request":{"op":"model-round-trip","snapshot":${stateText}},"expected":{"ok":true,"value":"equal"}}]}`);
  };
  // Query probes (phase 1 step 6): translated read-only methods and helpers, run on the
  // TypeScript after-state of sampled commands in both engines. Probed: shadow-probes.ts ∩ the addon.
  let rustProbeMethods: Set<string> | undefined;
  let shadowedCommands = 0;
  /** An independent engine on exactly this state: the constructor's legacy-save repairs are undone. */
  const engineCopy = (engine: Engine, stateText: string): Engine => {
    const internal = engine as unknown as { deps: ConstructorParameters<typeof Engine>[4] };
    // The constructor only fills legacy defaults into the state it is given, and that state is
    // replaced below; a stub that already has them spares a second parse of the whole state.
    const stub = { observedMarkedPlays: [], discardOrder: {} } as unknown as Engine["state"];
    const copy = new Engine("", stub.manifest, [], 1, internal.deps, stub);
    (copy as unknown as { state: Engine["state"] }).state = JSON.parse(stateText) as Engine["state"];
    return copy;
  };

  /**
   * The performer records `actionOptions` keeps beside the state (`nativeCharacterOfferStates`),
   * read without creating them: the structural engine takes them with the before-state.
   */
  const offersOf = (engine: Engine): Offers => {
    const held = (engine as unknown as {
      nativeCharacterOfferStates: WeakMap<object, { offers: Map<string, object>; actors: Set<string>; nonCharacterOffers: Set<string> }>;
    }).nativeCharacterOfferStates.get(engine.state);
    return {
      offers: Object.fromEntries(held?.offers ?? []),
      nonCharacterOffers: [...(held?.nonCharacterOffers ?? [])],
      actors: [...(held?.actors ?? [])],
    };
  };
  const offerKey = (held: Offers) => JSON.stringify([
    Object.keys(held.offers).sort().map(key => [key, Object.entries(held.offers[key]).sort(([a], [b]) => a.localeCompare(b))]),
    [...held.nonCharacterOffers].sort(),
    [...held.actors].sort(),
  ]);

  /** Run a command on the structural engine from its before-state and compare. */
  const runStructural = (engine: Engine, beforeText: string, afterText: string, catalogId: number, row: Row,
    actor: string, command: MatchCommand, result: CommandResult, offers: { before: Offers; after: Offers }) => {
    const started = performance.now();
    const answered = call(`{"op":"structural-apply","catalog":${catalogId},"snapshot":${beforeText},"actor":${JSON.stringify(actor)},"command":${JSON.stringify(command)},"offers":${JSON.stringify(offers.before)}}`);
    row.structuralMs = performance.now() - started;
    if (!answered.ok) {
      Object.assign(row, { structural: "rust-error", structuralDetail: answered.error.slice(0, 400) });
      return;
    }
    const outcome = answered.value as {
      ok: boolean; value?: { result: Json; state: Json; offers: Offers }; unsupported?: boolean; error?: string;
    };
    if (!outcome.ok || !outcome.value) {
      Object.assign(row, { structural: outcome.unsupported ? "unsupported" : "rust-error", structuralDetail: (outcome.error ?? "no answer").slice(0, 400) });
      return;
    }
    const expected = { result: JSON.parse(JSON.stringify(result)) as Json, state: JSON.parse(afterText) as Json };
    const verdict = compareCommand(comparison, expected, outcome.value);
    if (verdict.verdict === "diverged") {
      Object.assign(row, { structural: "diverged", structuralAt: verdict.at, structuralPath: verdict.difference.path, structuralDetail: verdict.difference.detail.slice(0, 400) });
      return;
    }
    const [expectedOffers, actualOffers] = [offerKey(offers.after), offerKey(outcome.value.offers)];
    if (expectedOffers !== actualOffers) {
      Object.assign(row, {
        structural: "diverged", structuralAt: "offers", structuralPath: "offers",
        structuralDetail: `typescript ${expectedOffers.slice(0, 190)} rust ${actualOffers.slice(0, 190)}`,
      });
      return;
    }
    row.structural = "match";
    if (projecting) {
      // The seat projections of the structural state, by the Rust projection code the resident
      // engine uses (checked against TypeScript on every resident match), against TypeScript's.
      const opened = call(`{"op":"open","catalog":${catalogId},"snapshot":${JSON.stringify(outcome.value.state)}}`);
      if (!opened.ok) {
        Object.assign(row, { structuralProjection: "rust-error", structuralProjectionDetail: opened.error.slice(0, 400) });
      } else {
        const handle = Number(opened.value);
        try {
          const expectedViews = tsProjections(engine);
          const views = rustProjections(handle, expectedViews);
          if (typeof views === "string") Object.assign(row, { structuralProjection: "rust-error", structuralProjectionDetail: views.slice(0, 400) });
          else {
            const difference = compareProjections(comparison, expectedViews, views);
            row.structuralProjection = difference ? "diverged" : "match";
            if (difference) row.structuralProjectionDetail = `${difference.detail} at ${difference.path}`.slice(0, 400);
          }
        } finally {
          request({ op: "close", handle });
        }
      }
    }
    if (injecting && injectionTurn()) {
      for (const kind of ["result", "state", "record-order", "random"] as const) {
        const corrupted = inject(kind, { result: outcome.value.result, state: outcome.value.state, projections: [] });
        if (!corrupted) continue;
        const check = compareCommand(comparison, expected, corrupted);
        const detected = check.verdict === "diverged" ? check.at : "none";
        injections.push({ kind: `structural-${kind}`, expected: EXPECTED_DETECTION[kind], detected, ok: detected === EXPECTED_DETECTION[kind] });
      }
    }
  };

  const runProbes = (engine: Engine, stateText: string, catalogId: number, row: Row) => {
    if (!rustProbeMethods) {
      const listed = request({ op: "probe-methods" });
      rustProbeMethods = new Set(listed.ok ? (listed.value as string[]) : []);
    }
    const calls: Array<{ method: string; ts: unknown[]; rust: unknown[]; run?: (engine: Engine, ...args: never[]) => unknown; mutates?: true }> = [];
    // B5_KERNEL_SHADOW_PROBE_ONLY=a,b probes only those methods (a working run on one translation).
    const only = process.env.B5_KERNEL_SHADOW_PROBE_ONLY?.split(",").filter(Boolean);
    for (const spec of PROBES) {
      if (!rustProbeMethods.has(spec.method) || only && !only.includes(spec.method)) continue;
      for (const args of spec.calls(engine)) calls.push({ method: spec.method, ts: args.map(arg => arg.ts), rust: args.map(arg => arg.rust), run: spec.run, mutates: spec.mutates });
    }
    if (!calls.length) return;
    const batch = JSON.stringify(calls.map(call => ({ method: call.method, args: call.rust })));
    const answered = call(`{"op":"probe","catalog":${catalogId},"snapshot":${stateText},"calls":${batch}}`);
    if (!answered.ok) {
      // The typed model could not read this state (test-built data); no method is at fault.
      Object.assign(row, { probe: "state-error", probeDetail: answered.error.slice(0, 400) });
      return;
    }
    const results = answered.value as Array<{ ok: boolean; value?: unknown; error?: string; unsupported?: boolean; rejected?: string; us?: number }>;
    const methods = engine as unknown as Record<string, (...args: unknown[]) => unknown>;
    let outcome: NonNullable<Row["probe"]> = "match";
    calls.forEach((call, index) => {
      const totals = probeTotals.get(call.method) ?? { calls: 0, match: 0, diverged: 0, unsupported: 0, rustError: 0, tsError: 0, nonTrivial: 0, rustMs: 0, tsMs: 0 };
      probeTotals.set(call.method, totals);
      totals.calls += 1;
      totals.rustMs += (results[index]?.us ?? 0) / 1000;
      const tsStarted = performance.now();
      const label = `${call.method}(${JSON.stringify(call.rust).slice(1, -1)})`;
      let expected: unknown;
      const rust = results[index];
      try {
        if (call.mutates) {
          // A mutator runs on its own copy, so the engine under test keeps its state.
          const copy = engineCopy(engine, stateText);
          const result = call.run ? call.run(copy, ...(call.ts as never[]))
            : (copy as unknown as Record<string, (...args: unknown[]) => unknown>)[call.method](...call.ts);
          const after = JSON.stringify(copy.state);
          expected = { result: JSON.parse(JSON.stringify(result) ?? "null"), state: JSON.parse(after) };
          if (after !== stateText) totals.nonTrivial += 1;
        } else {
          const value = call.run ? call.run(engine, ...(call.ts as never[])) : methods[call.method](...call.ts);
          expected = JSON.parse(JSON.stringify(value) ?? "null");
          // A probe that only ever sees false, null, 0, "" or empty values proves little.
          const trivial = expected === false || expected === null || expected === 0 || expected === ""
            || (typeof expected === "object" && Object.keys(expected as object).length === 0);
          if (!trivial) totals.nonTrivial += 1;
        }
      } catch (error) {
        totals.tsMs += performance.now() - tsStarted;
        const message = error instanceof Error ? error.message : String(error);
        // A rejection with TypeScript's message is the same answer.
        if (rust?.rejected !== undefined && rust.rejected === message) {
          totals.match += 1;
          return;
        }
        totals.tsError += 1;
        totals.example ??= `${label}: TypeScript threw ${message}${rust?.ok ? "; Rust answered" : ""}`;
        if (rust?.ok && outcome === "match") outcome = "diverged";
        return;
      }
      totals.tsMs += performance.now() - tsStarted;
      // A path Rust has not translated yet is coverage, not a divergence.
      if (rust?.unsupported) {
        totals.unsupported += 1;
        const path = rust.error ?? "unknown";
        (totals.unsupportedPaths ??= {})[path] = (totals.unsupportedPaths[path] ?? 0) + 1;
        return;
      }
      if (!rust?.ok) {
        totals.rustError += 1;
        totals.example ??= `${label}: ${rust?.error ?? "no answer"}`;
        if (outcome === "match") outcome = "rust-error";
        return;
      }
      const difference = call.mutates
        ? comparison.first("probe", (expected as { result: unknown }).result, (rust.value as { result?: unknown }).result)
          ?? comparison.first("state", (expected as { state: unknown }).state, (rust.value as { state?: unknown }).state)
        : comparison.first("probe", expected, rust.value);
      if (difference) {
        totals.diverged += 1;
        totals.example ??= `${label}: ${difference.detail} at ${difference.path}`;
        // B5_KERNEL_SHADOW_PROBE_PATHS=1: count each distinct difference (array indexes folded), not only the first.
        if (process.env.B5_KERNEL_SHADOW_PROBE_PATHS === "1") {
          const key = `${difference.detail} at ${difference.path}`.replace(/\[\d+\]/g, "[n]").slice(0, 300);
          (totals.divergedPaths ??= {})[key] = (totals.divergedPaths[key] ?? 0) + 1;
        }
        outcome = "diverged";
      } else {
        totals.match += 1;
      }
      if (injecting && index === 0 && injectionTurn()) {
        const detected = comparison.first("probe", expected, { corrupted: rust.value }) ? "probe" : "none";
        injections.push({ kind: "probe", expected: "probe", detected, ok: detected === "probe" });
      }
    });
    row.probe = outcome;
  };

  const checkModel = (row: Row, stateText: string) => {
    const state = JSON.parse(stateText) as Json;
    comparison.survey("state", state, census);
    const exported = call(`{"op":"model-round-trip","snapshot":${stateText}}`);
    if (!exported.ok) {
      Object.assign(row, { model: "load-error", modelDetail: exported.error.slice(0, 400) });
    } else {
      const difference = comparison.first("state", state, exported.value);
      if (!difference) {
        row.model = "match";
        return;
      }
      Object.assign(row, { model: "diverged", modelPath: difference.path, modelPattern: difference.pattern, modelDetail: difference.detail });
    }
    writeModelCase(row, stateText);
  };

  const original = Engine.prototype.apply;
  // Planners budget wall time, so hide the harness's own work from performance.now(): the shadow
  // must not change which plan a deadline-bound search picks. Engine time stays on the clock.
  const realNow = performance.now.bind(performance);
  let harnessMs = 0, engineMs = 0;
  performance.now = () => realNow() - harnessMs;
  const engineApply = (engine: Engine, actor: string, command: MatchCommand): CommandResult => {
    const started = realNow();
    try { return original.call(engine, actor, command); } finally { engineMs += realNow() - started; }
  };
  let depth = 0;
  const prototype = Engine.prototype as unknown as Record<string, unknown>;

  // Method footprints (phase 1 step 2). Every prototype method except `apply` is wrapped. Inside
  // a shadowed TypeScript apply, calls add to that command's footprint; elsewhere, calls by the
  // fixture (not by the harness) add to the file's set of called methods. Effect ops are read
  // from `applyApplicableOps`, through which every card effect op passes.
  const methodNames = Object.getOwnPropertyNames(prototype)
    .filter(name => name !== "constructor" && name !== "apply" && typeof Object.getOwnPropertyDescriptor(prototype, name)?.value === "function")
    .sort();
  const methodsKey = createHash("sha256").update(methodNames.join(",")).digest("hex").slice(0, 16);
  const unwrapped = new Map<string, unknown>();
  let recording: { methods: Set<number>; ops: Set<string> } | undefined;
  let quiet = 0;
  const called = new Set<number>();
  const footprintIds = new Map<string, number>();
  if (footprinting) {
    const methodsFile = join(out, `methods-${methodsKey}.json`);
    if (!existsSync(methodsFile)) writeFileSync(methodsFile, JSON.stringify(methodNames));
    methodNames.forEach((name, index) => {
      const method = prototype[name] as (...args: unknown[]) => unknown;
      unwrapped.set(name, method);
      const collectsOps = name === "applyApplicableOps";
      prototype[name] = function (this: unknown, ...args: unknown[]) {
        if (quiet === 0) {
          called.add(index);
          if (recording) {
            recording.methods.add(index);
            if (collectsOps && Array.isArray(args[2])) {
              for (const op of args[2] as Array<{ op?: unknown }>) if (typeof op?.op === "string") recording.ops.add(op.op);
            }
          }
        }
        return method.apply(this, args);
      };
    });
  }
  const footprintOf = (methods: Set<number>): number => {
    const key = [...methods].sort((a, b) => a - b).join(",");
    let id = footprintIds.get(key);
    if (id === undefined) footprintIds.set(key, (id = footprintIds.size));
    return id;
  };
  const sha256 = (path: string) => {
    try { return createHash("sha256").update(readFileSync(path)).digest("hex"); } catch { return null; }
  };

  // Tests that replace an engine method (vi.spyOn, assignment) make the TypeScript outcome
  // something no port should reproduce. Methods are compared with the prototype as loaded,
  // after the footprint wrappers are installed.
  const methods = new Map(Object.getOwnPropertyNames(prototype)
    .filter(name => name !== "constructor" && name !== "apply" && typeof Object.getOwnPropertyDescriptor(prototype, name)?.value === "function")
    .map(name => [name, prototype[name]]));
  const stubbed = (engine: Engine): string[] => {
    const replaced = Object.getOwnPropertyNames(engine).filter(name =>
      methods.has(name) && typeof (engine as unknown as Record<string, unknown>)[name] === "function");
    for (const [name, method] of methods) if (prototype[name] !== method) replaced.push(`Engine.prototype.${name}`);
    return replaced;
  };

  Engine.prototype.apply = function (this: Engine, actor: string, command: MatchCommand): CommandResult {
    if (depth > 0) return original.call(this, actor, command);
    quiet += 1;
    const started = realNow();
    engineMs = 0;
    try { return shadowApply.call(this, actor, command); } finally { quiet -= 1; harnessMs += realNow() - started - engineMs; }
  };

  // Runs with `quiet` raised: engine calls the harness makes are not fixture calls.
  function shadowApply(this: Engine, actor: string, command: MatchCommand): CommandResult {
    const test = expect.getState().currentTestName ?? "(outside a test)";
    const count = (perTest.get(test) ?? 0) + 1;
    perTest.set(test, count);
    let session = sessions.get(this);
    if (!session) {
      session = { id: (engineCount += 1), epoch, synced: false, sequence: 0, edited: false };
      sessions.set(this, session);
    }
    session.sequence += 1;
    const catalog = count > cap ? undefined : catalogFor(this);
    if (!catalog) {
      // Over the cap, or an engine without a catalog: run TypeScript only and resync next time.
      skipped += 1;
      session.synced = false;
      depth += 1;
      quiet -= 1;
      try { return engineApply(this, actor, command); } finally { depth -= 1; quiet += 1; }
    }

    // Not `snapshot()`: that deep copy stringifies identically to the state it copies.
    const beforeText = JSON.stringify(this.state);
    const status = String(this.state.status);
    const pendingFlow = this.state.pending?.resume?.flow;
    const flow = typeof pendingFlow === "string" ? pendingFlow : null;
    const reload: Row["reload"] = session.lastText === undefined ? "first"
      : session.lastText !== beforeText ? "edited"
        : !session.synced ? "after-non-match"
          : session.handle === undefined || session.epoch !== epoch ? "handle-closed" : null;

    const replaced = stubbed(this);
    // A test edit, or a command run with a replaced engine method, can leave state the engine
    // would not build. The first state counts as the engine's, so tests that prepare state before
    // their first command stay under the strict gate.
    if (reload === "edited" || replaced.length) session.edited = true;
    const footprint = footprinting ? { methods: new Set<number>(), ops: new Set<string>() } : undefined;
    const gameplaySelected = status !== "setup" && structural
      && (structuralGameplay === "all" || structuralGameplay.split(",").includes(flow ?? ""));
    const plannerSandbox = gameplaySelected && PLANNER_SANDBOXES.has(String(this.state.matchId));
    const gameplayStructured = gameplaySelected && !plannerSandbox;
    const offersBefore = status === "setup" || gameplayStructured ? offersOf(this) : undefined;
    // The option answered, for grouping what the structural engine cannot do yet.
    const optionIds = command.args.optionIds;
    const option = Array.isArray(optionIds) && typeof optionIds[0] === "string" ? optionIds[0].split(":")[0] : undefined;
    const tsStarted = performance.now();
    let result: CommandResult;
    depth += 1;
    quiet -= 1;
    recording = footprint;
    try {
      result = engineApply(this, actor, command);
    } catch (error) {
      session.synced = false;
      session.lastText = undefined;
      throw error;
    } finally {
      recording = undefined;
      quiet += 1;
      depth -= 1;
    }
    const tsMs = performance.now() - tsStarted;
    const offersAfter = offersBefore ? offersOf(this) : undefined;
    const afterText = JSON.stringify(this.state);
    const after = String(this.state.status);
    const category: Category = status === "setup" ? (after === "setup" ? "setup" : "start") : "gameplay";
    const row: Row = {
      test, engine: session.id, sequence: session.sequence, kind: command.kind, status, flow, category, reload,
      tsOk: result.ok, tsError: result.ok ? undefined : result.error?.code, verdict: "match", tsMs, option,
    };
    if (plannerSandbox) row.plannerSandbox = true;
    if (footprint) {
      row.footprint = footprintOf(footprint.methods);
      if (footprint.ops.size) row.ops = [...footprint.ops];
    }
    rows.push(row);
    session.lastText = afterText;
    session.synced = false;
    if (replaced.length) {
      Object.assign(row, { verdict: "ts-stubbed", detail: replaced.join(", ") });
      return result;
    }

    try {
      // Probes read the TypeScript after-state, whatever Rust makes of the command, so method
      // translations are checked on gameplay states too. Sampled across the file: most fixture
      // engines run only a few commands.
      const probing = probeEvery > 0 && (shadowedCommands += 1) % probeEvery === 1 % probeEvery;
      const structuring = status === "setup" ? structural && structuralTurn() : gameplayStructured && gameplayTurn();
      if ((probing || structuring) && JSON.stringify(BEHAVIORS) !== rulePackText) row.rulePackEdited = true;
      else if (probing || structuring) {
        // The content as the command ran: a definition edited in place is registered anew.
        const current = catalogFor(this, true) ?? catalog;
        if (current !== catalog) row.catalogEdited = true;
        if (probing) runProbes(this, afterText, current.id, row);
        if (structuring && offersBefore && offersAfter) {
          runStructural(this, beforeText, afterText, current.id, row, actor, command, result, { before: offersBefore, after: offersAfter });
        }
      }
      if (reload !== null) {
        if (modelling) {
          row.lineage = session.edited ? "test-edited" : "engine";
          checkModel(row, beforeText);
        }
        close(session);
        const opened = call(`{"op":"open","catalog":${catalog.id},"snapshot":${beforeText}}`);
        if (!opened.ok) {
          Object.assign(row, { verdict: "rust-error", at: "load", detail: opened.error });
          writeCase(row, catalog, beforeText, actor, command, result, afterText);
          return result;
        }
        session.handle = Number(opened.value);
        session.epoch = epoch;
        live.push(session);
        while (live.length > MAX_LIVE_HANDLES) close(live[0]);
      }
      const handle = session.handle as number;
      const rustStarted = performance.now();
      const applied = request({ op: "apply", handle, actor, command });
      row.rustMs = performance.now() - rustStarted;
      if (!applied.ok) {
        Object.assign(row, { verdict: "rust-error", at: "apply", detail: applied.error });
        writeCase(row, catalog, beforeText, actor, command, result, afterText);
        return result;
      }
      const admission = applied.value as { status: string; result?: Json };
      if (admission.status === "needs-gameplay") {
        row.verdict = "needs-gameplay";
        writeCase(row, catalog, beforeText, actor, command, result, afterText);
        return result;
      }
      const snapshot = request({ op: "snapshot", handle });
      if (!snapshot.ok) {
        Object.assign(row, { verdict: "rust-error", at: "snapshot", detail: snapshot.error });
        writeCase(row, catalog, beforeText, actor, command, result, afterText);
        return result;
      }
      const expected = { result: JSON.parse(JSON.stringify(result)) as Json, state: JSON.parse(afterText) as Json };
      if (modelling) comparison.survey("state", expected.state, census);
      const actual = { result: admission.result ?? {}, state: snapshot.value as Json };
      const verdict = compareCommand(comparison, expected, actual);
      if (verdict.verdict === "diverged") {
        markDiverged(row, verdict.at, verdict.difference);
        writeCase(row, catalog, beforeText, actor, command, result, afterText);
        return result;
      }
      session.synced = true;

      let tsViews: Projection[] = [];
      let rustViews: Projection[] = [];
      if (projecting || injecting) {
        try {
          tsViews = tsProjections(this);
        } catch (error) {
          row.projection = "ts-error";
          row.projectionDetail = error instanceof Error ? error.message : String(error);
        }
        if (JSON.stringify(this.state) !== afterText) {
          // Projection wrote into the state; keep the TypeScript run as the reference.
          row.projection = "ts-mutated-state";
          session.synced = false;
        } else if (!row.projection) {
          const views = rustProjections(handle, tsViews);
          if (typeof views === "string") {
            row.projection = "rust-error";
            row.projectionDetail = views;
          } else {
            rustViews = views;
            const difference = compareProjections(comparison, tsViews, rustViews);
            row.projection = difference ? "diverged" : "match";
            if (difference) {
              row.projectionPath = difference.path;
              row.projectionDetail = difference.detail;
            }
          }
        }
      } else {
        row.projection = "skipped";
      }


      if (injecting && injectionTurn()) {
        for (const kind of INJECTIONS) {
          const corrupted = inject(kind, { result: actual.result, state: actual.state, projections: rustViews });
          if (!corrupted) continue;
          const commandVerdict = compareCommand(comparison, expected, corrupted);
          const projection = rustViews.length ? compareProjections(comparison, tsViews, corrupted.projections) : undefined;
          const detected = commandVerdict.verdict === "diverged" ? commandVerdict.at : projection ? "projection" : "none";
          injections.push({
            kind, expected: EXPECTED_DETECTION[kind], detected, ok: detected === EXPECTED_DETECTION[kind],
            path: commandVerdict.verdict === "diverged" ? commandVerdict.difference.path : projection?.path,
          });
        }
      }
      return result;
    } catch (error) {
      if (!(error instanceof Panic)) throw error;
      Object.assign(row, { verdict: "rust-panic", detail: error.message });
      writeCase(row, catalog, beforeText, actor, command, result, afterText);
      session.handle = undefined;
      return result;
    }
  }

  afterEach(() => {
    // Engines may outlive a test (beforeAll); they reload on their next command.
    for (const session of [...live]) close(session);
    // A catalog this test did not use goes; one a later test uses again is registered anew.
    releaseUnusedCatalogs();
  });

  afterAll(() => {
    for (const session of [...live]) close(session);
    releaseUnusedCatalogs();
    Engine.prototype.apply = original;
    performance.now = realNow;
    for (const [method, implementation] of unwrapped) prototype[method] = implementation;
    const name = `${process.pid}-${Date.now()}-${basename(testFile()).replace(/[^\w.-]/g, "_")}.jsonl`;
    const file = relative(repository, testFile()).replace(/\\/g, "/");
    const provenance = {
      addonSha256: sha256(addonPath),
      engineSha256: sha256(join(repository, "packages/engine-kernel/src/engine.ts")),
      methods: footprinting ? methodsKey : null,
    };
    const lines = [
      JSON.stringify({
        type: "file", file, commands: rows.length, skipped, cap, projecting, injecting,
        quick, structuralEvery, injectEvery, probeEvery, footprinting, modelling, ...provenance,
      }),
      ...rows.map(row => JSON.stringify({ type: "command", file, ...row })),
      ...injections.map(entry => JSON.stringify({ type: "injection", file, ...entry })),
      ...[...footprintIds].map(([key, id]) => JSON.stringify({ type: "footprint", file, id, methods: key ? key.split(",").map(Number) : [] })),
      ...(footprinting ? [JSON.stringify({ type: "called", file, methods: [...called].sort((a, b) => a - b) })] : []),
      ...[...probeTotals].map(([method, totals]) => JSON.stringify({ type: "probe", file, method, ...totals })),
      ...(modelling ? [JSON.stringify({
        type: "census", file,
        numbers: [...census.numbers].map(([pattern, entry]) => [pattern, entry.count, entry.fractional, entry.unsafe, entry.min, entry.max]),
        arrayIndexKeys: [...census.arrayIndexKeys].map(([found, count]) => {
          const [pattern, field, key] = found.split("\u0000");
          return [pattern, field, key, count, allowedArrayIndexKey(pattern, field)?.reason ?? null];
        }),
      })] : []),
    ];
    writeFileSync(join(out, "commands", name), `${lines.join("\n")}\n`);
    // Writing a large file's rows can outlast the default hook timeout on a loaded machine.
  }, 600_000);
}
