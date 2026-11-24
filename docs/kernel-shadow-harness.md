# Kernel shadow harness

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

When the variable is unset, `vitest.config.ts` adds no setup file and the suite runs as before. With it set, the test timeout rises to 10 minutes. Shadowing slows every `apply`, so tests with wall-clock budgets can fail under the harness and pass without it: planner tests that hit `PlanningDeadlineExceeded`, and tests that set their own timeout. In the 2026-11-24 full run these were 17 tests in `turn-planning-agent`, `turn-planning-progression`, `benchmark-computer-workers`, `card-weight-matches` and `tune-computer-weights`; all pass unshadowed. A full run takes about an hour.

`shadow-summary.mjs` writes `summary.md` and `summary.json` and exits non-zero when an injection check failed. Step 2 of phase 1 extends the run with the method map and the published coverage report.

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

Record positions come from `tools/kernel-parity/generated/record-paths.json`, generated from the TypeScript types by `node tools/kernel-parity/record-paths.mjs` (any index signature, `Record<…>` or `Partial<Record<…>>`). Recursive types are recorded as aliases to the position where they first occur, for example a checkpoint nested in `continuityRuleChoice.checkpoint` compares like the top-level state. `shadow.test.ts` fails when the file is stale.

Positions typed `unknown` (the `resume` payloads, command `args`, event `data`; listed as `opaque` in the generated file) compare as structs: their key order is not checked until the flows that build them are typed in phase 1 step 3. Projections are compared without a record list.

## Proving the harness

`B5_KERNEL_SHADOW_INJECT=1` takes each matching Rust response and checks that the harness detects a changed result, a changed state field, reversed `instances` (or `receipts`) entries, a changed random state, and an extra projected event, each in the expected column. A sixth injection reverses struct field order and must still match. `shadow.test.ts` checks the same on synthetic data in the normal suite.

## Failing cases

Each non-match writes a case file under `cases/`, one per group of verdict, column, flow (or status and command kind) and differing pattern, so the count stays bounded. A case is in the exchange format (`load`, `apply`, `snapshot` with the TypeScript outcome as expected). Its catalog is stored once under `catalogs/` and referenced by `catalogFile`. Replay cases without Vitest, under the same comparison rule:

```sh
npx tsx tools/kernel-parity/shadow-case.ts crates/b5-kernel/target/release/b5_kernel.node <run>/cases/*.json
npx tsx tools/kernel-parity/shadow-case.ts <kernel-parity binary> <run>/cases/<case>.json
```

## Addon operations

The harness uses the addon's resident handles. Two operations were added for it in `crates/b5-kernel/src/node/resident.rs`:

- `register-catalog` (`key`, `eventCatalog`, `deckCatalogOrder`, `completeCatalog`) stores a catalog once per process and returns its ID. Registering a known key returns the existing ID.
- `find-catalog` (`key`) returns the ID or `null`, so later test files in the same worker do not resend the catalog.

`open` accepts `catalog` (a registered ID) as an alternative to the inline catalog fields. Registered catalogs are immutable and survive a contained panic. The harness keys catalogs by a hash of their content, keeps at most 32 handles open per worker, and closes them after each test.

## Not covered yet

- **Query probes.** The design compares read-only engine methods on synchronized states. The Rust engine has no translated query methods yet, so there is nothing to probe; the probe operation is added with the first leaf translations (phase 1 step 6, phase 2 step 1).
- **Method footprints** are phase 1 step 2.
