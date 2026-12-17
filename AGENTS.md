# Match evaluation profiling

- Run computer-player match evaluations with profiling enabled, including deck/card evaluations and timeout investigations. Keep CPU profiles, phase timings, memory samples, seeds, configuration and frozen-source provenance with the results.
- Do not disable profiling merely to speed up a batch. An explicitly requested profiling-overhead comparison may include separately labeled unprofiled runs.
- Run timing comparisons sequentially to avoid contention between evaluation batches. Preserve original results and use a fresh results directory for reruns.
- Report missing or partial profiles explicitly; a timed-out worker may retain only its last timing/resource checkpoint, not a finalized CPU profile.

# Rules engine

- `crates/b5-kernel` (Rust) is the only reference for rules, and `crates/b5-player` for computer players. The player depends on the engine, never the reverse; only the engine's tests use the player. The TypeScript engine in `packages/engine-kernel` is frozen; `caaed307` is the last commit where both were kept in step. Do not change it or copy Rust changes into it. The plan for removing it is `docs/typescript-engine-retirement-plan.md`.
- The shared TypeScript packages (`rules-api`, `card-catalog`, `card-behaviors`, `rules-original`, `rules-variants`, `formats`, `protocol`) are not frozen.
- A new rule test is a case file in `packages/rules-fixtures/cases` (`VOCABULARY.md`) that Rust runs. Start from a saved board in `bases/`. Take the expected result from the rules, never from what an engine returns.
- Run one case file with `B5_CASES_ONLY=<file name> cargo test --locked --manifest-path crates/b5-kernel/Cargo.toml --test cases`. On a fresh checkout, run `npm run cases:bases` first. The gate for a rules change is all Rust cases and tests plus `npm run lint:kernel:rust`. A change to the player also runs `cargo test --locked --manifest-path crates/b5-player/Cargo.toml`.
- The TypeScript engine tests, its card matrix, `npm run cases`, `cases:verify` and `tools/kernel-parity` are no longer gates: they fail on a correct Rust-only change. Client tests still are.

# Experiment storage

- Create editable validation workspaces with `npm run experiment:workspace -- .b5-experiments/<fresh-run>/validation`. Do not recursively copy the repository, `node_modules`, or previous experiment folders. Historical `tools/import/out`, replay databases, caches, and old results are excluded. Add `--assets` only when the validation actually reads artwork or rulebook files.
- Use `freezeComputerRun` for match evaluation runtimes. New snapshots reuse content-keyed, read-only trees in `.b5-runtime-store`; each result directory retains a source reference and the full frozen manifest. Never edit a frozen runtime, shared dependency tree, or a source junction. Make candidate changes only in an editable validation workspace.
- Keep `.b5-runtime-store` with any results that reference it. To make a portable independent runtime, use `node tools/import/src/freeze-computer-run.mjs --export <run>/source <fresh-export-directory>`. Never delete shared snapshots while retained results reference them.
- Keep profiles, timings, memory samples, seeds, configuration, replay data, and result summaries in each run's own directory. Sharing runtime files does not authorize pruning this evidence. Run `test:batch` / `test:validate` inside validation workspaces to reverify shared dependencies before the gate.
- Free disk space only through the cleanup protocol in `docs/experiment-storage-cleanup.md` (`npm run experiments:cleanup:plan`, review, then apply chosen classes). It removes regenerable caches, installs, identical asset copies, stale workspace copies and unreferenced store snapshots, never evidence.

## Rust Safety Rules

1. **No unsafe code.** Do not write, modify, or review `unsafe` blocks. If a change requires unsafe code, stop and ask the user to implement it. Keep `#![forbid(unsafe_code)]` enabled wherever it already applies.
2. **No `.unwrap()`.** Propagate errors with `?`. When converting an `Option` to a `Result`, use `.ok_or_else()` with a meaningful error, then propagate it with `?`.
3. **No placeholders.** Leave no `todo!()`, `unimplemented!()` or stub logic in delivered code.
4. **Safety comments.** Any unavoidable unsafe boundary implemented by the user, such as FFI, must expose a safe API and include a `// SAFETY:` comment explaining the invariant. Rule 1 still applies to the agent.
