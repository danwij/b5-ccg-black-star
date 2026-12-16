# Rust kernel migration plan

> **2026-12-16:** the TypeScript engine is frozen and Rust is the only reference. Where this document says otherwise, follow [the retirement plan](typescript-engine-retirement-plan.md).

Status: future implementation plan. Written 2026-11-14. Implementation starts only after the card rules completion gate below passes. This document does not authorize starting the port now.

Migrate the authoritative game runtime to Rust while retaining the TypeScript server, browser client and existing game behavior. Keep the completed TypeScript engine as the executable compatibility reference throughout migration. Establish parity before optimizing algorithms or changing internal state layout.

## 1. Prerequisite: complete and freeze card rules

Define the complete intended card pool and supported rules profiles explicitly. Completion means every intended card has reviewed executable behavior and the command, choice, interaction and cancellation/reversal coverage required by `docs/card-testing.md`. Imported definitions, generic no-op behaviors, disabled unfinished cards and successful matches with a subset of decks do not establish completion. Resolve blocking rules questions before the migration baseline is frozen.

Required evidence:

- All intended cards are implemented, reviewed, tested and enabled for their intended profiles, with a manifest enumerating cards, errata, exclusions inherent to the format and supported package combinations.
- The complete validation gate passes in a fresh editable validation workspace, including typechecking, deck checks, card matrices and the full fixture suite. Record the exact commands, versions and results rather than hardcoding today's test counts.
- Multiplayer, practice, tutorial, lab, reconnect, replay and computer-player functionality have a recorded acceptance inventory.
- Known defects and unresolved compatibility questions are recorded. Resolve game-behavior defects before freezing the reference; do not silently fix them only in Rust.
- Freeze the completed TypeScript source, dependencies, rules/content manifests, deterministic fixtures and representative replay streams. Preserve provenance and all referenced runtime-store trees.

This is a milestone gate, not a calendar date. Reassess source boundaries and performance using the completed engine; current source sizes and performance estimates are not migration budgets.

## 2. Ownership after migration

### Rust owns authoritative gameplay

- Match state, deterministic random state/log, instance identities and entry generations.
- Validation, legal decisions, costs, turn timing, continuations, nested choices and command execution.
- Card effect interpretation, ongoing modifiers, derived values, damage, reconciliation and victory.
- Action/event receipts, cancellation, reversal and failed-command rollback semantics.
- Authorized player/spectator projections, cost previews and legal menus.
- Snapshot import/export and deterministic replay execution.
- Public-state reconstruction and simulation primitives needed by existing bot interfaces.

The core has no dependency on Node, sockets, databases, wall-clock time or uncontrolled randomness. Keep any execution budget or cancellation signal separate from rule legality.

### TypeScript retains application services

- HTTP/WebSockets, authentication, sessions, seats, lobby/chat and access control.
- Per-match command ordering, duplicate-command handling and durable recording responsibilities, according to the characterized existing behavior.
- Database access, checkpoint/replay archival, reconnect routing and operational diagnostics.
- Catalog importing, deck tooling, package selection and content build tooling.
- Tutorial/practice/lab orchestration through explicit kernel operations.
- Computer-player selection, scheduling and decision policies initially.
- The client and existing network messages.

Keep a single gameplay authority per match. Application authorization remains in the server; Rust still validates the semantic actor, opportunity, version and command. Full snapshots are privileged persistence/test interfaces and must never become player observations.

## 3. Boundary and deployment proposal

Use a Node-API native addon built with NAPI-RS, backed by a Node-independent Rust crate. Validate the choice with the first vertical slice. Retain an addon-free TypeScript reference backend during migration.

Proposed layout, to be finalized when implementation begins:

- `crates/b5-kernel`: state, gameplay, projections and compatibility codecs.
- `crates/b5-kernel-node`: native bindings and ownership/lifetime handling.
- `packages/kernel-adapter`: shared TypeScript interface and backend selection.
- `tools/kernel-parity`: fixture/replay differential runner and mismatch reports.

The adapter exposes operations for create/load, submit command, observe seat/spectator, obtain decision metadata, snapshot/export replay, obtain server metadata, simulate authorized worlds and dispose. Separate read operations from state changes. Specify exact request/result/error schemas before implementation. Preserve existing external message and error behavior, including option ordering and displayed text where observable.

Rust retains match state behind an opaque handle. Transfer commands and detached results/views, not the entire state on every action. Load immutable catalog/behavior data once and share it safely across matches. Start with explicit, inspectable payloads; binary transfer formats are a later measured optimization.

Run expensive native work off the Node event loop with bounded scheduling. Serialize work per match, including snapshot/observation operations, and prevent simultaneous mutation through a native handle. Decide between bounded async native tasks and dedicated worker ownership during the prototype, measuring event-loop delay and shared-pool contention. Merely calling Rust does not make work asynchronous. [NAPI-RS documents asynchronous native tasks](https://napi.rs/docs/concepts/async-task); [Node-API documents the native interface](https://nodejs.org/api/n-api.html).

Define disposal, queued-job cancellation, shutdown and panic handling. An unexpected panic poisons that match handle; recovery starts from the last durable checkpoint. Never resume a possibly partially mutated handle or silently switch backends after an uncertain commit. Native process faults remain possible; use existing process supervision and tested durable recovery.

## 4. Milestone A: characterize behavior and introduce the adapter

Inventory all engine consumers, not just `apps/server`: rule fixtures, replay tooling, evaluation tools, tutorial/lab setup, client imports and bot sandboxes. Existing kernel exports include helpers and reconstruction APIs as well as `Engine`.

Route production server engine access through the adapter while still using only TypeScript. Replace direct `engine.state` reads with narrowly scoped detached metadata. Replace external mutations with explicit commands or privileged setup operations. Preserve the current persistence boundary and failure behavior.

Document which tests use public commands and which build state or call helpers directly. Supply backend-neutral fixture builders and test-only inspection hooks where needed, without exposing those capabilities to clients. Tests that continue to import the TypeScript implementation directly do not count as Rust acceptance evidence.

Exit gate: the TypeScript adapter passes the unchanged full suite and application acceptance cases; production server paths have no mutable dependency on TypeScript engine internals. Tests establish command sequencing, stale/duplicate handling, rejection atomicity, detached observations and recording-failure recovery.

## 5. Milestone B: freeze portable content and wire semantics

Export evaluated card behavior descriptions, catalog definitions and resolved rules configuration as versioned immutable artifacts. Much of `packages/card-behaviors/src/index.ts` is declarative data, but executable helpers, generated choices, lookup behavior and any special-case predicates require an explicit inventory. Port their semantics or resolve them in the exporter; do not drop functions through JSON serialization.

Use one maintained content source. Validate every exported field and effect opcode against schemas, include stable IDs and hashes, and fail on unknown operations or missing required behavior. Preserve printing/identity/errata distinctions and unsupported-package rejection. Prove that loading the export into the TypeScript reference gives the same behaviors before Rust consumes it.

Specify cross-language semantics for:

- Missing fields versus null, enum tags, defaults and unknown fields.
- JavaScript numeric arithmetic, rounding, truncation, bitwise operations and range validation. Choose Rust numeric types per field; do not assume all values are unsigned integers.
- Object insertion/enumeration order, array order and tie-breaking. Preserve semantic iteration explicitly rather than relying on Rust hash-map iteration.
- IDs, strings, escaping, canonical serialization and all existing state/content hash algorithms.
- PRNG transition arithmetic, shuffle algorithms, random consumption order, generated IDs and random logs.
- Schema versions, manifest hashes, snapshots and replay exports, including legacy readers.

Use golden vectors for each boundary. Keep Rust debug and release builds consistent on validated inputs and specify overflow behavior explicitly; [Cargo profiles have configurable overflow checks](https://doc.rust-lang.org/cargo/reference/profiles.html).

Exit gate: deterministic regeneration, content completeness, codec round trips and numeric/random/order vectors pass. Reference content and wire behavior are unchanged.

## 6. Milestone C: build the parity harness and first Rust slice

Build a differential runner that starts both backends from the same frozen manifest, seed and initial state. Feed identical semantic commands, choices and deterministic external inputs. Compare after every command, including rejected commands:

- Acceptance/rejection, error details, returned events and event order.
- Complete canonical semantic state, version/sequence, receipts, continuations and random state/log.
- Every player's observation and spectator view, legal options, previews, prompts, ordering and visibility.
- Snapshot/reload followed by continuation, plus replay exports and reconstructed observations.

Allow canonicalization only for documented nonsemantic encoding differences such as JSON object key ordering where it is not part of a hash contract. Never normalize array order, IDs, decisions, costs, messages, randomness, receipts or hidden-information differences away. Report the first divergent path and preserve a minimal reproduction.

Begin with create/load, metadata, snapshot and a real setup-to-action vertical slice covering a pending choice, payment, projection, rejection and restart. Partial Rust implementations stay test-only and fail explicitly on unsupported mechanisms. Do not mix TypeScript and Rust mutations within a production match.

Exit gate: the harness detects deliberate result/state/view/random mismatches, and the first slice passes in both debug and optimized builds through the real native adapter.

## 7. Milestone D: port all gameplay in bounded batches

Port in dependency order, keeping each batch reviewable:

1. State, identities, deterministic RNG, initialization, costs and derived statistics.
2. Command validation, timing, pending decisions, continuations and rejection rollback.
3. Sponsorship, abilities, participation, attacks, damage and conflict settlement.
4. Effect operations, persistent modifiers, politics, voting, aftermaths and victories.
5. Action receipts, cancellation/reversal, source departure/reentry and complex nested interactions.
6. Complete projections, legal menus, previews, tutorial/lab operations and reconstruction APIs not already needed by earlier batches.

Build these as vertical slices; do not postpone projections or receipt behavior needed to validate an earlier slice. Preserve the existing timing model and lifetime semantics instead of replacing them with a simpler generic stack. Rule reversal continues to restore recorded effect deltas; it is not snapshot rollback.

Use source-linked fixtures as the rules oracle and the frozen TypeScript engine as the compatibility oracle. If they disagree, stop that batch, resolve the discrepancy and update the reference through a separately reviewed behavior change. Rebaseline affected evidence deliberately.

### Workflow for the remaining Rust port

1. **Diagnose the first divergence.** Use the resident parity runner to identify the first failing command, pending flow and differing field. For `needs-gameplay`, instrument the rejecting gate if its reason is still unclear. Check serialized field order separately from the snapshot's values so both checks remain visible.
2. **Batch by the TypeScript handler.** Find the first missing behavior shared by multiple cards. Trace the TypeScript path through the legal offer, cost, effect, receipt, reversal and expiry. Translate that path, including policy hooks outside the rule pack, and reuse Rust handlers that already match. Count a printing only when the entire behavior it needs is runnable.
3. **Reuse TypeScript fixture setup.** Capture a checkpoint after fixture setup and replay the identical public commands on TypeScript, the Rust CLI and the Node addon with a resident match. Compare legal options and costs, state, receipts, continuations, seat views and randomness after the nearest illegal command. Keep representative fresh-match and live-backend runs to prove positions can be reached through ordinary play. See the [fixture replay workflow](../crates/b5-kernel/README.md#replay-a-typescript-fixture).
4. **Share execution and reload logic.** Reuse the same Rust validation, effect and receipt logic when executing a command and validating a saved checkpoint. Keep the existing snapshot format. Reversal restores recorded deltas, and unsupported commands leave the checkpoint unchanged.

Exit gate per batch: focused fixtures, nearest counterexamples, continuation restart tests and relevant differential traces pass. Full migration coverage includes every intended card, mechanism, supported profile and decision kind; random games supplement that inventory.

## 8. Milestone E: prove whole-system compatibility

Run the existing command/choice fixture corpus against both adapters. Retain TypeScript-only internal tests as reference tests, and port their assertions or provide equivalent Rust checks. Add Rust invariant/property tests and differential legal/illegal command fuzzing with reproducible shrinking.

Require explicit coverage for:

- Simultaneous damage, dynamic strength, modifiers, source expiry/removal, replacement generations, control changes and multi-seat conflicts.
- Optional and mandatory nested choices; snapshot/restart at each continuation family; stale and duplicate submissions.
- Failed commands leaving state and randomness unchanged according to the existing contract; persistence failure, crash and reconnect recovery without duplicate committed effects.
- Cancellation, reversal, reversal of reversal, clamped receipts, preserved history and later reentries.
- Hidden agendas/hands, seat/spectator redaction and bot observations. Paired hidden-state tests prove noninterference for information a recipient is not authorized to learn.
- Tutorial progression, practice openings, lab installs, deck/package validation, saved games and historical replay viewing.
- Bot legality, complete decision support, observation fairness and simulation isolation. Different wall-clock search results are not authoritative rules mismatches; fixed-command replay and deterministic node budgets establish semantic parity separately.

Historical games retain their pinned semantics. Route snapshots/replays by engine/content/schema compatibility, not only by a new global default. Demonstrate import of eligible TypeScript snapshots and export that the reference engine can reload before claiming bidirectional rollback. Retain the legacy backend for incompatible historical versions.

Exit gate: zero unexplained divergences across the full fixture/profile inventory and retained replay corpus; restart and integration scenarios pass. Publish coverage gaps as blockers rather than silently excluding unfinished cards.

## 9. Milestone F: measure and optimize

Benchmark the frozen completed TypeScript reference against the parity-complete Rust candidate. Measure native execution and the complete adapter/server path separately. Include ordinary and dense late-game boards, complex effect chains, projections for all recipients, concurrent matches, long-running memory behavior and bot simulation workloads.

Record pooled command p50/p95/p99, total kernel time, projection/serialization/binding time, event-loop delay, throughput, CPU, allocation volume, retained memory and RSS. Measure individual matches and shared-catalog processes separately. Build Rust in a pinned optimized profile with symbols suitable for native CPU profiling.

Follow `AGENTS.md` for every match/deck/card evaluation:

- Create a fresh editable workspace with `npm run experiment:workspace -- .b5-experiments/<fresh-run>/validation`; add `--assets` only when actually needed.
- Use `freezeComputerRun` for evaluation runtimes. First extend and test its dependency traversal, frozen manifest and export path to retain Cargo sources/lockfile, compiler/target/build configuration, addon binaries and required native libraries. Current freezing must not be assumed to capture a new native build automatically.
- Keep runtime trees read-only and retain `.b5-runtime-store` with referring results. Never recursively copy the repository or edit a frozen runtime/shared dependency tree.
- Run timing comparisons sequentially with fixed configurations, comparable warmup and repeated paired workloads. Preserve original results and use fresh directories for reruns.
- Keep profiling enabled for both variants. Collect JavaScript and symbolized Rust/native CPU profiles as applicable, phase timings, memory samples, seeds, configuration, replay evidence and frozen provenance in each result directory. Explicitly flag partial/missing profiles and timeouts.
- Run `test:batch` for affected card batches and `test:validate` in the validation workspace; extend the gate to run Rust tests, adapter integration and parity checks before accepting a candidate.

Agree on numeric performance/resource acceptance targets using the completed baseline before optimizing. The earlier 2–5× discussion is a hypothesis, not a release requirement or measured result. Require parity, no material latency/resource regressions and a measured benefit sufficient to justify deployment. If the benefit is inadequate, keep TypeScript in production.

Only after parity, optimize measured allocation, scans, indexes or simulation copying one cause at a time. Rerun parity after each change. Do not improve benchmark scores by disabling rules checks, shortening real choices or weakening information boundaries.

## 10. Milestone G: staged rollout and rollback

Build and test addon packages for actual deployment OS/architecture/Node combinations, pin dependencies/toolchain and verify clean installation without a developer Rust setup. Keep the client bundle free of native-module imports. Record a kernel build ID alongside each match's rules/content/schema provenance without changing rules-manifest hashes solely because the implementation language changed.

Roll out in stages:

1. Offline complete parity and profiling gates.
2. Isolated shadow validation: TypeScript remains authoritative, Rust receives committed inputs and emits no player responses, database writes or external effects. Use bounded resources; shadow load is excluded from timing comparisons.
3. Explicitly selected new matches run on Rust, pinned at creation. Existing matches retain their original backend.
4. Expand the default for new matches after retained canary evidence shows no unexplained divergence, recovery failure or material performance regression.

Rollback changes the backend selected for new matches. Existing Rust matches finish on their pinned runtime or restart from a demonstrated compatible durable snapshot and command log; never hot-swap a live mutable state speculatively. Test rollback before canaries. Keep the TypeScript reference and compatible artifacts until historical-game and operational obligations allow retirement.

## Completion and first implementation task

Migration is complete when the intended pool and profiles run through Rust with all parity, privacy, recovery, packaging, application acceptance and performance gates passing, and rollback has been exercised. The TypeScript server and browser continue to use their existing external contracts.

Required before the port is called done (owner decision, 2026-12-02): port `TurnPlanningAgent`, the default computer player, to Rust as the last step, after the engine paths its sandbox simulates no longer return `Unsupported`. Scope: `turn-planning-agent.ts`, `turn-planning-sandbox.ts`, `public-state-reconstruction.ts`, `copied-definition.ts` and `planning-deadline.ts` (about 880 lines; `HeuristicAgent`, projection and seat agents are already ported). The wall-clock deadline needs a deterministic budget in Rust; that behavior change needs owner approval. Then translate the turn-planner tests now listed under `outOfScope` in `packages/rules-fixtures/cases/*.json` (56 on 2026-12-02).

After card completion, the first implementation task is Milestone A: inventory engine consumers, freeze the completed reference and introduce the TypeScript adapter. Deliver its contract, acceptance inventory and passing reference results before implementing Rust gameplay.
