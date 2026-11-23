# Rust port completion plan

Written 2026-11-23. This plan covers the remaining work on the Rust kernel port. It keeps the goals, ownership split, and rollout gates from [`docs/rust-kernel-migration-plan.md`](docs/rust-kernel-migration-plan.md) (Milestones A–G). It replaces that document's section 7 workflow, "Workflow for the remaining Rust port", which ports one supported board at a time.

## Resume point (updated 2026-11-23, 23:40)

**Where we are:** phase 0 is complete. Phase 1 has not started; no phase 1 code has been written.

**Repository state:**

- Work continues on branch `rust-port`. Its head is the commit that records this resume point, directly after `3e530f7b` (process-timing tests run after the parallel suite).
- `master` is at `eb443266`. It holds the line-ending normalization commit and the three TypeScript bug-fix commits. It has not been pushed and is 4 commits ahead of `origin/master`.
- The tag `rust-reference-v1` marks the TypeScript reference at `ba8184f3`. Its provenance and green full-gate results are in [`docs/rust-reference-v1.md`](docs/rust-reference-v1.md).
- The branch `rust-port-backup` (`9f154b6e`) keeps the original unsplit snapshot. Delete it once the split history is accepted.
- The working tree is clean.

**Next step:** phase 1, step 1, corpus-wide trace capture. The following design was worked out but not implemented:

- **Hook point.** Add a Vitest setup file, for example `tools/kernel-parity/corpus-capture.ts`, active only when `B5_KERNEL_FIXTURE_TRACE_DIR` is set. It wraps `Engine.prototype.apply`. This captures commands from tests that call `engine.apply` directly as well as from tests using the `command()` and `play()` helpers. The test files themselves need no edits.
  - The current opt-in `captureFixture` in `tools/kernel-parity/fixture.ts` is used only by `core.test.ts`.
  - `vitest.config.ts` has no setup files yet. Tests run in the `forks` pool, so each worker process writes its own trace files.
- **Detecting direct state edits.** Before each command, hash the engine's canonical snapshot. If the hash differs from the state recorded after the previous command, the test edited state directly, so record a new `load` checkpoint containing the full snapshot. Also record a checkpoint before an engine's first command.
- **Keeping the corpus small.** Store full snapshots only at checkpoints. After each command, store the actor, the command, the TypeScript result, and canonical (key-sorted) SHA-256 hashes of the post-command snapshot, each seat's visibility, and each seat's projected events.
  - Store each distinct catalog once per corpus, keyed by hash; engines read it from `this.deps.catalog`. Cache the hash by `Map` identity. This assumes tests don't mutate a shared catalog in place.
  - Gzip each trace file.
  - Measure size and capture overhead on a few fixture files first. The 8 card-matrix files hold most of the 50,572 tests and may need opt-in capture.
- **Diagnosing a mismatch.** The corpus stores only hashes, so a mismatch report can't show the differing field. Rerun that single test with the existing full-detail `B5_KERNEL_FIXTURE_TRACE` capture to find it.
- **Runner (step 2).** Add a `corpus` mode to `tools/kernel-parity` that replays each trace through the resident handle API, following `throughAddon` in `resident-finish.ts`.
  - Classify each command as `match`, `needs-gameplay` or `diverged`.
  - After the first non-match in a trace, Rust's state is no longer comparable, so count the rest of that trace as unverified. Report verified commands out of total, plus traces fully verified.
  - Write `docs/generated/rust-port-coverage.md` with counts per flow, per effect op, and per fixture file.
  - `load` requests take `eventCatalog`, `deckCatalogOrder` (catalog IDs sorted with `localeCompare`) and `completeCatalog: true`, as `captureFixture` does today.
- **Rust binaries.** Use the Node addon so that a panic doesn't end a whole batch; `npm run build:kernel:rust` builds it into `crates/b5-kernel/target/release/b5_kernel.node`. The CLI binary also works if one process is reused per batch of traces, because each `load` replaces the open match.
- **Proving the runner works.** Check that the runner detects a deliberately injected result, state and visibility mismatch before trusting its numbers.

After steps 1–2, continue with phase 1 steps 3–4 (typed state model and byte-identical round-trip) as described in section 4.

## 1. Summary

The card-completion prerequisite is met, and the Rust crate builds and passes its own parity suite. However, the Rust crate covers only a small, board-gated fraction of the TypeScript engine. Its current method grows the Rust code faster than it adds coverage. Continuing that way would take months, and the remaining work would become harder as cards interact in more combinations.

The fastest path to a 100% port is to stop porting observed scenarios. Instead, translate the TypeScript interpreter (`packages/engine-kernel/src/engine.ts`) method by method into Rust over a typed state model. Measure progress by replaying the full existing fixture corpus differentially. Card rules are already data that both languages share (`card-rules.v1.json`). A faithful interpreter port therefore covers all 1,716 enabled cards at once, rather than one board shape at a time.

## 2. Current state (measured 2026-11-23)

| Measure | Value |
| --- | --- |
| Owner printings enabled / blocked / normalized | 1,716 / 0 / 13 of 1,729 |
| TypeScript engine (`engine-kernel/src`, non-test) | 5.0 MB; `engine.ts` alone 3.6 MB, 33,869 dense lines, about 2,470 private methods |
| Shared card rules (`card-rules.v1.json`) | 771 KB, 337 distinct effect ops; `card-behaviors/index.ts` has only 9 functions left |
| Rust kernel (`crates/b5-kernel/src`) | 3.4 MB, about 95,000 lines in 43 files; `resident_event.rs` alone is 1.37 MB |
| TypeScript pending-decision flows (`resume.flow`) | 384 distinct |
| Flows referenced anywhere in Rust | 43 (about 11%) |
| Decision kinds referenced in Rust | 100 of 201 |
| Effect ops named in Rust | 335 of 337. These are named, not general; most are accepted only on specific board shapes. |
| Fixture test files (TypeScript) | 561 |
| Fixture files feeding Rust parity traces (`captureFixture`) | 1 (`core.test.ts`) |
| Resident parity runner (`tools/kernel-parity/resident-finish.ts`) | 46 scenario functions, 104 distinct cards, passes in 612 s (release build) |
| `cargo check --all-targets` | Clean, 15 s |
| Rust `#[test]` functions | 133 |
| Git status of the Rust work | Uncommitted. All 38 `resident_*.rs` modules and the new server bridge files are untracked; only one commit (`69bb7453`) touches `crates/`. |

Most `resident_*` modules were written between 2026-11-20 and 2026-11-23 and were still being edited during this assessment.

### What works and is reusable

These parts are general, not tied to a board shape. They carry forward into the new approach:

- Snapshot schema v1 load/export, command-ID validation, and receipt and stale-version admission (`lib.rs`).
- Deterministic RNG covering the legacy seeded RNG and the private HMAC counter stream (`match_random.rs`).
- Influence payment planning (`influence_payment.rs`), deck validation (`deck_validation.rs`), the shared rule-pack loader (`card_rules.rs`), and event finalization.
- Seat and spectator visibility, reconstruction visibility, event projection and replay export (`resident_visibility.rs`, `resident_replay.rs`).
- The Neon Node-API addon with `forbid(unsafe_code)` and clippy `unwrap_used = forbid`, plus the server backend selector (`typescript`, `rust`, `rust-resident`).
- The parity tooling: fixture capture, the CLI and addon runners, and diagnostics that report the first divergence.

### Why the current approach will not reach 100% efficiently

1. **Coverage is gated on board shape.** Handlers accept a command only on a recognized "supported board", such as an ambassador-only table, a peaceful table, or a conflict-free turn one. Otherwise they return `NeedsGameplay`. `resident_basic_action.rs` alone has 228 such exits. Every new card or interaction needs new gates, and gates multiply when cards combine.
2. **The code grows faster than the coverage.** The Rust code is already about 70% of the TypeScript engine's byte size but covers about 11% of its decision flows. Extrapolating that ratio, the finished port would be several times larger than the reference it mirrors, and harder to review.
3. **State is untyped JSON.** All gameplay reads and mutates `serde_json::Value` paths (for example `self.snapshot["instances"][id]["zone"]`). The compiler cannot catch a misspelled field or a wrong type, so each slice needs a parity run to find mistakes that a type checker would catch in seconds.
4. **The coverage signal is narrow.** Parity runs on 46 handwritten scenarios and one fixture file. The 561-file fixture corpus, which already encodes the rules oracle, is not used as the Rust acceptance signal.
5. **The live bridge reopens the match on every command.** It serializes the full checkpoint and catalog into the addon for each command. That works for an experiment, but it is not the resident-handle design the migration plan requires.
6. **The work is at risk.** About 3.4 MB of unreviewed Rust sits uncommitted and is being edited concurrently.

## 3. Strategy

The strategy has three parts:

- **Translate, don't re-derive.** Port `engine.ts` structurally: same methods, same control flow, same pending and `resume.flow` protocol, same event and receipt construction. Translate the whole effect-op interpreter generically, so every card that uses an op works on every board.
- **Use the type system.** Back the game state with typed Rust structs whose serialization reproduces the existing snapshot exactly, so the compiler catches most translation mistakes.
- **Measure coverage with the corpus.** Turn every existing TypeScript fixture into a differential trace. The headline metric becomes "fixture commands executed in Rust with exact parity / total fixture commands", alongside "flows ported / 384".

The TypeScript engine stays the compatibility oracle. Source-linked fixtures stay the rules oracle. A disagreement between them is resolved in TypeScript first, as a separately reviewed behavior change, exactly as the existing plan requires.

## 4. Phases

Each phase lists its exit gate. Phases 2 and 3 run in parallel across several agents or engineers once phase 1 is done.

### Phase 0: Secure the work and freeze the reference (0.5 day)

1. Stop concurrent edits to `crates/b5-kernel`, then commit the current Rust work and server bridge on a `rust-port` branch. Do this even though the work is unreviewed, so nothing is lost.
2. Tag the TypeScript reference commit (`rust-reference-v1`). From then on, any change to `engine.ts` behavior needs a matching Rust change in the same commit, or must wait until parity is reached. Performance-only TypeScript work should pause; it moves the oracle without adding value to the port.
3. Record the frozen reference provenance as `AGENTS.md` requires: commands, versions, and the full `test:validate` result in a fresh validation workspace.

**Exit gate:** clean commit, tagged reference, and recorded green TypeScript gate.

**Status (2026-11-23):** done. The work is committed on `rust-port`, with the TypeScript bug fixes in separate commits ahead of the Rust snapshot. The reference is tagged `rust-reference-v1`, and its provenance is in [`docs/rust-reference-v1.md`](docs/rust-reference-v1.md). The full gate is green. It now runs the three tests that time real child processes in a separate single-worker stage, so they don't time out under parallel load.

### Phase 1: Coverage instrumentation and typed state (3–4 days)

This phase is the critical path; everything after it parallelizes.

1. **Corpus-wide trace capture.** Move `captureFixture` from per-test opt-in into the shared command helper in `packages/rules-fixtures/src/helpers.ts`, behind `B5_KERNEL_FIXTURE_TRACE_DIR`. A single run of the fixture suite then writes one trace per test: the checkpoint after setup, the public commands, and the TypeScript results after each command.
2. **Batch differential runner.** Extend `tools/kernel-parity` with a `corpus` mode. It replays every trace through the addon on resident handles and compares results, state, receipts, continuations, random state, and each seat's view after every command. It writes a machine-readable report with three outcomes per command: `match`, `needs-gameplay` (with the flow), or `diverged` (with the first differing path). It also writes a burn-down summary per flow, per effect op, and per fixture file to `docs/generated/rust-port-coverage.md`.
3. **Typed state model.** Generate Rust structs from the TypeScript `MatchState` types in `model.ts`, for example with a `ts-morph` script under `tools/kernel-parity/`. Field declaration order must match TypeScript serialization order, and optional fields must distinguish missing from `null`. Represent `resume` payloads as a tagged enum keyed by `flow`. During translation, flows that are not ported yet stay in a `Value` variant, which keeps checkpoints loadable and avoids placeholder code.
4. **Golden round-trip.** Every checkpoint in the trace corpus must deserialize into the typed model and serialize back byte-identical. Add numeric, order, and hash golden vectors as described in Milestone B of the migration plan, with explicit JavaScript number semantics (`i64`/`f64` per field, and `Math.floor`/`Math.trunc` equivalents).

**Exit gate:** the corpus report runs end to end, the round-trip is byte-identical for 100% of captured checkpoints, and the baseline burn-down numbers are published.

### Phase 2: Structural translation of the engine (2–3 weeks wall-clock, parallel)

1. **Partition `engine.ts` mechanically.** Generate a method-level call graph and per-method `resume.flow` ownership with a script. Cluster methods into about 12–20 translation units along the subsystems the engine already has: setup and openings, turn structure (declaration, action, resolution, draw, ready), sponsorship and entry, abilities and costs, participation and attacks, damage and neutralization, conflict settlement and aftermaths, politics (ISA, council, votes, wars, tension), effect-op interpreter, ongoing modifiers and derived stats (`stats.ts`), receipts, cancellation and reversal, and visibility and projections.
2. **Translate bottom-up in dependency order.** Start with leaves such as derived stats, queries, and helpers. Then do the effect-op interpreter, then the flows that depend on them. Each Rust function keeps the TypeScript name in snake_case and a one-line `// ts: Engine.methodName` locator, so reviewers and agents can diff the two side by side.
3. **One engine, no board gates.** New code goes in a fresh module tree, for example `crates/b5-kernel/src/engine/`, as one `Engine` struct over the typed state. A command whose flow is not translated yet returns `NeedsGameplay`. That is the existing honest fallback and leaves the checkpoint untouched. No other board-shape gates are allowed.
4. **Rules for translation units.** Each unit must:
   - be translated faithfully, including the TypeScript tie-breaking, iteration order, and message text, without optimizing it;
   - follow the crate's safety rules (no `unsafe`, no `.unwrap()`, errors propagated with `?`);
   - land with its corpus burn-down delta, and must not introduce any new `diverged` result.
5. **Retire the board-gated `resident_*` modules.** Keep them as an alternate path only until the translated engine passes the 46 resident scenarios. After that, delete them and keep the reusable modules listed in section 2. The 46 scenarios remain as end-to-end regression tests.

**Exit gate:** all 384 flows are translated, the round-trip gate still passes, and no command in the corpus returns `needs-gameplay`.

### Phase 3: Burn down divergences to zero (1–2 weeks, overlaps phase 2)

1. Triage `diverged` results by first differing path, grouped by flow and op. Divergences usually cluster on a few shared mistakes, such as iteration order, numeric semantics, or missing-versus-`null` fields. Fix the cluster, not the individual card.
2. **Differential self-play.** Add random-game fuzzing that drives TypeScript with the existing heuristic agents across all default decks and multiplayer seat counts. It replays the same commands into Rust with seeds recorded, and shrinks failing games to minimal command prefixes. This catches reachable positions that the fixtures never construct.
3. Add the Rust invariant and property tests listed in Milestone E: rejection atomicity, the random stream unchanged on failed commands, reversal of reversal, and hidden-information noninterference using paired hidden states.

**Exit gate:** zero unexplained divergences across the full corpus and N fuzzing games. Agree on N, for example 5,000 games per seat count. Any remaining gap is published as a blocker, never silently excluded.

### Phase 4: Port the remaining engine-kernel surfaces (1 week, parallel with phase 3)

`engine.ts` is not the whole authority surface. Port or route the following through the kernel API:

- legal menus, previews, and cost quotes;
- `public-state-reconstruction.ts`, `public-world-state.ts`, `monitored-*`, and `contextual-marks.ts`;
- tutorial, practice, and lab operations (currently "TypeScript only" in `rust-resident`);
- simulation primitives used by bots: `public-action-sandbox.ts`, `turn-planning-sandbox.ts`, and `sampled-continuation.ts`.

Bot policies themselves (`heuristic-agent.ts`, `learned-player.ts`) stay in TypeScript, as the migration plan specifies. They call Rust through the same authorized observation and decision API.

**Exit gate:** `rust-resident` accepts every match type, including tutorial, practice and lab, with the TypeScript application tests passing against it.

### Phase 5: Production bridge and system acceptance (1 week)

1. Replace the reopen-per-command bridge with resident native handles. Load the catalog once per process, run one serialized queue per match, and run native work off the event loop through async tasks; measure event-loop delay. A panic poisons the match handle, which then recovers from the last durable checkpoint.
2. Run the full Milestone E acceptance list from the migration plan: reconnect, persistence failure, stale and duplicate commands, saved games, historical replays routed by pinned backend, and bot fairness.
3. Extend `freezeComputerRun` to capture the Cargo lockfile, toolchain, and addon binary before any match evaluation.

**Exit gate:** the server, tutorial, finish-game, gateway, lobby and recording suites pass on `rust-resident`, and recovery is exercised.

### Phase 6: Measure, optimize, roll out (follows the existing Milestones F–G)

Benchmark the frozen TypeScript reference against the Rust candidate with profiling enabled, in sequential runs and in fresh result directories, following `AGENTS.md`. Optimize only measured hotspots, re-running corpus parity after each change. Then roll out in the existing order: shadow, opt-in for new matches, then default, with rollback tested beforehand.

## 5. Effort and why this path is faster

| Path | Estimated time to full parity | Why |
| --- | --- | --- |
| Continue board-gated slices | About 2–4+ months; open-ended tail | Roughly 11% of flows in 4 days, extrapolated linearly, is about 5 more weeks for the flows alone. Interaction combinations then grow the gates super-linearly, and the code size grows faster than coverage. |
| Structural translation (this plan) | About 4–6 weeks wall-clock with 3–5 parallel translation streams | The interpreter is translated once for all cards. The fixture corpus already exists as the oracle. Typed state moves most mistakes to compile time. Work parallelizes along subsystem boundaries after phase 1. |

These estimates assume the agent-assisted throughput observed during 2026-11-20 to 2026-11-23, and a frozen TypeScript reference. The largest uncertainties are listed in section 6. Re-estimate from the burn-down slope at the end of week 1 of phase 2.

## 6. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| TypeScript behavior keeps changing during the port | Reference tag plus a "dual change or wait" rule (phase 0). |
| Dense, highly coupled `engine.ts` makes partitions conflict | Generate the call graph before assigning units. Translate leaf utilities first and merge them daily. Give each partition sole ownership of its module files. |
| Snapshot byte-compatibility (field order, missing versus `null`, number formatting) | Phase 1 round-trip gate on every captured checkpoint before any translation starts. |
| JavaScript-specific semantics (floating-point math, sort stability, `localeCompare`, object key order) | Golden vectors plus helper functions with a single definition (for example, `js_locale_compare`). Forbid ad-hoc reimplementation. |
| Fixtures build states directly instead of through commands | The trace captures the post-setup checkpoint, so Rust starts from the identical state. Separately count which fixtures depend on direct state mutation. |
| Throwing away 3.4 MB of resident code feels wasteful | Its reusable 15–20% stays (section 2). The rest has served as a parity harness and is retired only after the translated engine passes the same scenarios. |
| Agents silently weaken parity to get green results | Canonicalization is allowed only for documented non-semantic encoding differences. Corpus reports are diffed in review, and a new `diverged` result blocks merges. |

## 7. Immediate next actions

1. Commit the current Rust and server work on a branch and tag the TypeScript reference (phase 0).
2. Implement corpus-wide trace capture and the `corpus` runner mode, then publish the baseline burn-down (phase 1, steps 1–2).
3. Generate the typed state model and pass the round-trip gate (phase 1, steps 3–4).
4. Generate the `engine.ts` call graph and partition map, and assign translation units (phase 2, step 1).

## Appendix: how the measurements were taken

- Sizes come from file lengths in the working tree on 2026-11-23, including uncommitted files.
- Flows: distinct `flow: "<name>"` literals in `engine.ts`, compared with string literals in `crates/b5-kernel/src/*.rs`. A flow referenced in Rust is not necessarily fully supported, so 11% is an upper bound on flow coverage.
- Parity: `cargo build --release --bin kernel-parity` into a separate target directory (`.b5-experiments/port-assessment-20261123/target`), then `npx tsx tools/kernel-parity/resident-finish.ts <binary>`, which passed in 612 s.
- No computer-player match evaluations were run for this assessment.
