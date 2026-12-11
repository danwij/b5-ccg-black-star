# Kernel shadow harness

> **Retired (2026-12-11).** The harness ran the Rust kernel through the Node add-on, which was removed when the server switched to the `engine-service` child process (`B5_KERNEL_BACKEND=rust-process`). Its setup files and run tools are gone; `shadow-compare.ts`, `shadow-probes.ts`, `coverage-report.mjs` and `shadow.test.ts` remain because the case harness and that test still use them. This page is kept as a record.

Phase 1, step 1 of [`RUST_PORT_COMPLETION_PLAN.md`](../RUST_PORT_COMPLETION_PLAN.md). The harness runs the fixture suite with the Rust kernel shadowing every command the TypeScript engine applies, and gives each command its own verdict.

## Running it

Build the addon, then run Vitest with the harness enabled and a fresh results directory:

```sh
npm run build:kernel:rust
B5_KERNEL_SHADOW=1 B5_KERNEL_SHADOW_OUT=.b5-experiments/shadow-<date>/run B5_KERNEL_SHADOW_INJECT=1 npx vitest run
node tools/kernel-parity/shadow-summary.mjs .b5-experiments/shadow-<date>/run
```

On Windows PowerShell, set the variables with `$env:B5_KERNEL_SHADOW="1"` and so on. Pass test paths to `vitest run` to shadow part of the suite.

| Variable | Meaning |
| --- | --- |
| `B5_KERNEL_SHADOW` | Enables the harness. `1` loads `crates/b5-kernel/target/release/b5_kernel.node`; any other value is a path to an addon. |
| `B5_KERNEL_SHADOW_OUT` | Results directory. Required. Use a fresh one per run. |
| `B5_KERNEL_SHADOW_CAP` | Commands shadowed per test, default 2000. Bot sandboxes apply many hypothetical commands; the rest run in TypeScript only and are counted as skipped. |
| `B5_KERNEL_SHADOW_PROJECT` | `0` skips the projection column. |
| `B5_KERNEL_SHADOW_INJECT` | `1` corrupts a copy of each matching Rust response in six ways and records whether the harness notices (see below). |
| `B5_KERNEL_SHADOW_FOOTPRINT` | `0` skips method footprints. They are on by default and feed the coverage report. |
| `B5_KERNEL_SHADOW_MODEL` | `0` skips the typed-model round-trip gate and the number census. Both are on by default. |
| `B5_KERNEL_SHADOW_STRUCTURAL` | `0` skips the structural engine column. It is on by default and runs every command that starts in setup through the structural engine (see below). |
| `B5_KERNEL_SHADOW_STRUCTURAL_EVERY` | Runs every nth setup command of a test file through the structural engine (default 1, every one). |
| `B5_KERNEL_SHADOW_STRUCTURAL_GAMEPLAY` | Which gameplay commands also run on the structural engine: a comma-separated list of prompt flows (default `action,aftermath,discard,buy,forfeit-pick,discard-command-order,declare,faction-conflict-target,character-conflict-target,location-conflict-target,any-in-play-conflict-target,race-conflict-target,bluff-target,war-target,faction-pair-conflict-target`: the Action Round, aftermath, Draw Round, Conflict declaration and declaration-target prompts), `all`, or `0` for none. `B5_KERNEL_SHADOW_STRUCTURAL=0` turns it off too. |
| `B5_KERNEL_SHADOW_INJECT_EVERY` | With injections on, checks every nth injection opportunity of a test file (default 1, every one). |
| `B5_KERNEL_SHADOW_PROBE_ONLY` | A comma-separated list of probe methods: only those are probed (a working run on one translation, such as `project`). |
| `B5_KERNEL_SHADOW_PROBE_PATHS` | `1` counts every distinct first difference of each diverging probe call (array indexes folded) in `divergedPaths`, not only the first example. |
| `B5_KERNEL_SHADOW_QUICK` | `1` selects the working-run preset below. A variable set explicitly overrides the preset. |
| `B5_KERNEL_SHADOW_CPU_PROFILE` | A directory: each test file's worker writes one V8 CPU profile there. Vitest stops its workers before `--cpu-prof` can save, so the setup file takes the profile itself. |

### Quick runs and gate runs

A full run with every check takes 40–50 minutes on an otherwise idle machine. Most of that does not change while one read path is translated. In phase 1, replaying setup commands on the structural engine cost more CPU (3,732 s) than the resident Rust engine (2,211 s), and every replay first re-serializes the 3 MB catalog. Footprints wrap every engine method on every call, and the model gate and injections re-check machinery that phase 1 already proved.

`B5_KERNEL_SHADOW_QUICK=1` is for working runs while translating:
- turns off footprints and the model gate;
- runs every 20th setup command through the structural engine;
- turns injections on, checking every 20th opportunity;
- keeps probes at every 10th command, because probes test read-path translations;
- shadows every command, in TypeScript and Rust, as before.

Use it with test paths that reach the code being translated. `summary.md` then opens with **"Quick run (sampled): not gate evidence"**, and `summary.json` has `"mode": "quick"` plus the settings each file ran with.

A gate run uses the defaults, all checks, over the whole suite. Run it seldom: after a large chunk of work lands (a merged batch of branches, a step's exit), not after each feature. Fix whatever it finds before starting the next chunk. Run one heavy shadow run at a time: on 2026-11-25 three concurrent full runs on a 20-thread machine held the CPU at 100%, each ran for hours instead of under one, and tests with wall-clock budgets failed.

When the variable is unset, `vitest.config.ts` adds no setup file and the suite runs as before. With it set, the test timeout rises to 10 minutes. Shadowing slows every `apply`, so tests with wall-clock budgets can fail under the harness and pass without it: planner tests that hit `PlanningDeadlineExceeded`, and tests that set their own timeout. In the 2026-11-24 full run these were 17 tests in `turn-planning-agent`, `turn-planning-progression`, `benchmark-computer-workers`, `card-weight-matches` and `tune-computer-weights`; all pass unshadowed. A full run takes about an hour.

With the shadow on, `vitest.config.ts` orders test files with `tools/kernel-parity/shadow-sequencer.ts`: files with a duration in `tools/kernel-parity/generated/shadow-file-durations.json` start first, longest first, then the rest in vitest's own order. A file's worker runs it alone, so a long file that starts late stretches the wall time (a 54-file sample on 2026-11-29 ended at 2,188 s where its longest file took 1,641 s). Only the order changes. To refresh the durations, add `--reporter=default --reporter=json --outputFile.json=<report>` to a shadow run and run `node tools/kernel-parity/shadow-file-durations.mjs <report>`.

**Pin timing runs to the performance cores.** On a hybrid CPU (the i7-12700KF: threads 0 to 15 are performance cores, 16 to 19 efficiency cores) Windows on the Balanced plan places vitest workers on efficiency cores, which run about half as fast. The same file and build took 551 s unpinned and 280 s pinned; the 54-file sample took 626 s pinned against 1,624 s. Start vitest from PowerShell and set the affinity before its workers start; they inherit it:

```powershell
$p = Start-Process cmd.exe -ArgumentList "/c npx vitest run <files> > run.log 2>&1" -NoNewWindow -PassThru
$p.ProcessorAffinity = [IntPtr]0xFFFF
$p.WaitForExit()
```

Per-call probe costs are in each file's `probe` rows (`rustMs`, `tsMs`).

`shadow-summary.mjs` writes `summary.md` and `summary.json` and exits non-zero when an injection check failed, when a loaded state failed the typed-model round trip, or when a state held an array-index object key. To publish the coverage report and method map (phase 1 step 2) from a full run:

```sh
node tools/kernel-parity/coverage-report.mjs .b5-experiments/shadow-<date>/run
```

It writes `docs/generated/rust-port-coverage.md` and `rust-port-coverage.json`; `--out <directory>` writes elsewhere.

## What it does per command

The setup file `tools/kernel-parity/shadow.setup.ts` wraps `Engine.prototype.apply`, so it sees commands from `engine.apply`, `command()` and `play()` alike. Nested applies run unshadowed.

1. **Synchronize.** It serializes the TypeScript checkpoint (`engine.snapshot()`). The Rust handle is reopened from it on the engine's first command (`first`), when the checkpoint differs from the one after the previous command (`edited`: the test changed state outside `apply`), after any non-match (`after-non-match`), and after the handle was closed (`handle-closed`). The reason is recorded on the command.
2. **Apply** the command in both engines.
3. **Classify.**
   - `needs-gameplay`: Rust does not handle the command yet.
   - `diverged`: the first difference, in this order: the command result (`result`), the random state (`random`: `randomState`, `privateRandom`, `randomLog`), then the whole checkpoint (`state`).
   - `rust-error`: Rust returned an error at `load`, `apply` or `snapshot`.
   - `rust-panic`: the addon contained a panic. Every resident match is dropped and all sessions reload.
   - `match`: everything above is equal.
   - `ts-stubbed`: the test had replaced an engine method when it applied the command, on the instance (`vi.spyOn(engine, …)`, assignment) or on `Engine.prototype`. The TypeScript outcome is then the test's construction, so Rust is not asked; the command runs in TypeScript only, Rust reloads before the next one, and the summary leaves it out of the headline. `detail` names the replaced methods. Stubs on module functions outside the engine are not detected.
4. **Projections**, for matched commands only: the reduced seat visibility (`seatVisibility` in `fixture.ts`) and `projectEvents` for every seat, plus `projectEvents(null)`. This is a separate column until the pilot translates `project()`. If computing the TypeScript projections changes the checkpoint, the command is marked `ts-mutated-state` and Rust reloads before the next command.

Commands are categorized as `setup` (status `setup` before and after), `start` (the command that leaves `setup`) and `gameplay`. The headline is gameplay commands with exact parity.

## The comparison rule

Implemented in `tools/kernel-parity/shadow-compare.ts`:

- Struct fields compare in any order, because TypeScript serializes objects of one type with conflicting key orders.
- Record entries and array elements compare in order. Insertion order is behavior.
- Missing and `null` differ.

Record positions come from `tools/kernel-parity/generated/record-paths.json`, generated from the TypeScript types by `node tools/kernel-parity/record-paths.mjs` (any index signature, `Record<…>` or `Partial<Record<…>>`). It shares its record rule and type substitutions with the typed Rust model generator through `tools/kernel-parity/ts-types.mjs`, so the harness and the model agree on which positions are records. Recursive types are recorded as aliases to the position where they first occur, for example a checkpoint nested in `continuityRuleChoice.checkpoint` compares like the top-level state. `shadow.test.ts` fails when the file is stale.

Positions typed `unknown` (the `resume` payloads, command `args`, event `data`; listed as `opaque` in the generated file) compare as structs: their key order is not checked until the flows that build them are typed in phase 1 step 3. Projections are compared without a record list.

## Proving the harness

`B5_KERNEL_SHADOW_INJECT=1` takes each matching Rust response and checks that the harness detects a changed result, a changed state field, reversed `instances` (or `receipts`) entries, a changed random state, and an extra projected event, each in the expected column. A sixth injection reverses struct field order and must still match. `shadow.test.ts` checks the same on synthetic data in the normal suite.

## Failing cases

Each non-match writes a case file under `cases/`, one per group of verdict, column, flow (or status and command kind) and differing pattern, so the count stays bounded. A case is in the exchange format (`load`, `apply`, `snapshot` with the TypeScript outcome as expected). Its catalog is stored once under `catalogs/` and referenced by `catalogFile`; only catalogs that a case cites are stored. Replay cases without Vitest, under the same comparison rule:

```sh
npx tsx tools/kernel-parity/shadow-case.ts crates/b5-kernel/target/release/b5_kernel.node <run>/cases/*.json
npx tsx tools/kernel-parity/shadow-case.ts <kernel-parity binary> <run>/cases/<case>.json
```

## Addon operations

The harness uses the addon's resident handles. Two operations were added for it in `crates/b5-kernel/src/node/resident.rs`:

- `register-catalog` (`key`, `eventCatalog`, `deckCatalogOrder`, `completeCatalog`) stores a catalog once per process and returns its ID. Registering a known key returns the existing ID.
- `find-catalog` (`key`) returns the ID or `null`, so later test files in the same worker do not resend the catalog.

`open` accepts `catalog` (a registered ID) as an alternative to the inline catalog fields. Registered catalogs are immutable and survive a contained panic. The harness keys catalogs by a hash of their content, keeps at most 32 handles open per worker, and closes them after each test.

## The typed-model gate and the number census

Phase 1 step 4. Every state the harness loads into Rust (on each reload) is also sent to the addon's `model-round-trip` operation, which deserializes it into the generated `b5_kernel::model::MatchState` and serializes it back. The export must equal the original under the comparison rule above, record order included. The outcome is the row's `model` column (`match`, `load-error` or `diverged`, with the path and detail); failures write `cases/model-<hash>.json`, one per failure pattern, which `model-round-trip` (the crate binary) replays and locates to the failing top-level field.

Each checked row also has a `lineage`. Once a test changes an engine's state outside `apply`, or applies a command with a replaced engine method, that engine's later states are `test-edited`: they can hold objects the test built (`as any` fields, partial instances) that the declared types reject. Their failures are listed, but only failures in `engine` lineage fail the gate. An engine's first state counts as `engine`, so tests that prepare state before their first command stay under the strict gate.

The same states, plus every TypeScript after-state the harness parses, feed a census:

- every number, by position pattern: count, how many were fractional or beyond 2^53, minimum and maximum;
- every object key JavaScript treats as an array index (a canonical integer below 2^32 - 1), with the key the object sits under. JavaScript enumerates such keys first, in numeric order, whatever the insertion order, so the port's insertion-ordered records would disagree. `ALLOWED_ARRAY_INDEX_KEYS` in `shadow-compare.ts` lists the objects the engine keys by index on purpose (the `policy-action` resume's `selections`), which the port must build as index-ordered maps; the summary fails on any other.

`node tools/kernel-parity/number-kinds.mjs <run>` merges a full run's census into `tools/kernel-parity/generated/number-kinds.json`, and `rust-model.mjs` makes a number field `i64` only where every position it occupies was seen and held safe integers only. Regenerate both after a full run whenever the types change, then rerun: the gate is what proves the choice.

## Method footprints and the coverage report

While the setup file is active, every `Engine.prototype` method except `apply` is wrapped, and the wrappers are removed after the test file. Inside a shadowed TypeScript apply, each call adds the method to the command's footprint, including calls from nested applies. Effect ops are read from the `ops` argument of `applyApplicableOps`, through which every card effect op passes. Calls the fixture makes outside `apply`, such as projections or queries, are recorded per file as `called`; calls the harness makes itself are not.

Footprints are stored once per file and distinct footprint (`footprint` lines), and commands refer to them by ID. Method names are written once per run to `methods-<hash>.json`. Each file line records the SHA-256 of the addon and of `engine.ts`, so the report can show which builds produced it.

`coverage-report.mjs` sizes each method as its characters in `engine.ts` and reports:

- commands by verdict per category, per setup command kind, per gameplay flow, per effect op and per fixture file;
- the fixture tests in which every command matched;
- the pilot: the methods setup commands execute before the match starts;
- a translation order, seeded with the pilot, that repeatedly finishes the footprint (gameplay commands plus the command that starts the match) with the most commands per untranslated character, compared with engine.ts source order;
- the methods no fixture executes, and those executed only outside `apply`.

A method counts as executed when it was entered, even if it returned at its first guard, so footprints overstate the logic a command needs. Module-level helper functions in `engine.ts` are not methods and are not attributed.

## Structural engine

Phase 1 step 6. Every shadowed command whose before-state is in setup also runs on the structural engine (`crates/b5-kernel/src/engine`, the method-by-method translation of `Engine`): the harness sends the before-state, catalog, actor and command to the addon's `structural-apply` operation, which runs `Engine::apply` on a typed copy and answers with the result and after-state, or that the command reached an untranslated path. Results and states compare under the command rule. When they match, the harness opens a resident match from the structural after-state and compares its seat projections with TypeScript's under the projection rule; the projection code is the resident engine's (checked against TypeScript on every resident command), since `project` is not translated in the structural tree yet. With injections on, each matching structural answer is corrupted four ways (result, state, record order, random state) and must be detected.

The summary's "Structural engine" section reports the pilot gate (acknowledge, deck-submission and opening-selection commands that stay in setup; the opening selection that starts the match belongs to the gameplay spine and reports `Not translated yet: freezeAndStart`), outcomes by kind and category, the projection count, the most common untranslated paths and failures, and a paired timing of the matched commands. The timing is indicative: each Rust call also parses the before-state and serializes the after-state, while the TypeScript time covers the command alone. The summary fails on any structural divergence, Rust error or projection difference.

Gameplay commands answering an Action Round, aftermath or Draw Round prompt run the same way (`B5_KERNEL_SHADOW_STRUCTURAL_GAMEPLAY`) and are reported in their own section, by flow, command kind and answered option, apart from the setup gate. The engine keeps performer records beside the state (`nativeCharacterOfferStates`), so the harness sends TypeScript's records with the before-state and compares the records left afterwards. The computer players' sandbox engines (match IDs `turn-planning`, `public-simulation`, `public-state-analysis`) run under wall-clock budgets that the added work would exhaust, so their gameplay commands are not compared; the summary counts them. Definitions that tests build with the undeclared `cardTypes` field are registered without it, since no engine code reads it and the typed content refuses unknown fields.

## Query probes

Phase 1 step 6. Every `B5_KERNEL_SHADOW_PROBE_EVERY`-th shadowed command of a test file (default 10; `0` turns probes off; commands run with a replaced engine method are skipped) has its TypeScript after-state probed: the harness calls each translated read-only engine method, and each translated module helper, on the TypeScript engine and sends the same after-state with the catalog to the addon's `probe` operation, which runs the Rust translation on one typed copy of it. Probes therefore check translations on gameplay states too, whatever Rust makes of the command itself. Results compare under the comparison rule.

- `tools/kernel-parity/shadow-probes.ts` lists the probes and generates their arguments (every card, every seat, each enum value). An engine method is named as in TypeScript; a module helper is `<module>.<function>` with a `run` that calls it. The addon's `probe-methods` lists what Rust has translated; the harness probes both lists' intersection.
- The summary has a table per method: calls, non-trivial calls (an expected answer other than `false`, `null`, `0`, `""` or empty, so a probe that only ever sees trivial answers stands out), matches, divergences, calls that reached a path Rust reports as not translated yet (`EngineError::Unsupported`), Rust errors, and calls where TypeScript threw. It fails on any divergence or Rust error. A state the typed model cannot read (test-built data) marks the row `state-error` and counts against no method.
- With injections on, one Rust answer per probed command is corrupted to prove a probe difference is detected.
- Tests sometimes add or replace catalog definitions (`catalog.set`) after building the engine. Before every command the harness compares the catalog's entries by identity with what it registered and re-registers a changed catalog under its new content key, for the command comparison and the probes alike. Before probes and structural runs it also compares the catalog's content (about 3 MB of JSON), so a definition edited in place (`catalog.get(id).printedRace = …`) is registered anew for them; the command comparison itself still compares by identity. A test that edits the shared rule pack in place (`getBehavior(id).conflict.targetFaction = …`) cannot be followed, because the Rust content holds the pack as compiled: the harness compares the pack's JSON with the loaded one before probes and structural runs and skips both while it differs (`rulePackEdited`).
