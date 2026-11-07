# Match evaluation profiling

- Run computer-player match evaluations with profiling enabled, including deck/card evaluations and timeout investigations. Keep CPU profiles, phase timings, memory samples, seeds, configuration and frozen-source provenance with the results.
- Do not disable profiling merely to speed up a batch. An explicitly requested profiling-overhead comparison may include separately labeled unprofiled runs.
- Run timing comparisons sequentially to avoid contention between evaluation batches. Preserve original results and use a fresh results directory for reruns.
- Report missing or partial profiles explicitly; a timed-out worker may retain only its last timing/resource checkpoint, not a finalized CPU profile.

# Experiment storage

- Create editable validation workspaces with `npm run experiment:workspace -- .b5-experiments/<fresh-run>/validation`. Do not recursively copy the repository, `node_modules`, or previous experiment folders. Historical `tools/import/out`, replay databases, caches, and old results are excluded. Add `--assets` only when the validation actually reads artwork or rulebook files.
- Use `freezeComputerRun` for match evaluation runtimes. New snapshots reuse content-keyed, read-only trees in `.b5-runtime-store`; each result directory retains a source reference and the full frozen manifest. Never edit a frozen runtime, shared dependency tree, or a source junction. Make candidate changes only in an editable validation workspace.
- Keep `.b5-runtime-store` with any results that reference it. To make a portable independent runtime, use `node tools/import/src/freeze-computer-run.mjs --export <run>/source <fresh-export-directory>`. Never delete shared snapshots while retained results reference them.
- Keep profiles, timings, memory samples, seeds, configuration, replay data, and result summaries in each run's own directory. Sharing runtime files does not authorize pruning this evidence. Run `test:batch` / `test:validate` inside validation workspaces to reverify shared dependencies before the gate.
