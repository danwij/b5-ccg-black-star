# Actor-authorized preview baseline evaluation — 13 November 2026

## Decision

Implemented and validated in isolated workspaces; not promoted to the shared engine. The measured gain is too small and inconsistent to justify the additional copying and sampled memory cost. The candidate, regression tests and complete evidence remain available for review.

The final eight sequential profiled matches finished with zero rejected commands. Both implementations accepted 3337 commands across four paired observations on three lineups. Commands/results, every intermediate authoritative state, final state, acting-seat observation streams, and final player/spectator views matched in every pair and repeat. All eight final CPU profiles are complete.

## Before and after

- Authoritative kernel execution: 86.39 → 85.65 seconds (0.86% less).
- Worker CPU: 198.59 → 196.98 seconds (0.81% less).
- Measured worker elapsed time: 180.17 → 178.87 seconds (0.72% less).
- Pooled command latency: p50 14.12 → 14.11 ms; p95 77.35 → 75.76 ms; p99 118.82 → 113.13 ms. These percentiles pool 3337 individual command timings per implementation.
- Checkpoint-sampled maximum heap: 266.4 → 377.3 MiB; RSS: 492.2 → 652.8 MiB. These are process-wide sampled maxima, not exact peaks or a retained-memory/leak measurement.

Kernel time fell 2.45% in the repeated four-seat military/diplomacy workload. It increased 0.16% in the home-politics workload and 2.20% in the three-seat Psi Corps/Drakh/Non-Aligned workload. The aggregate counts the main workload twice because it used ABBA ordering. Additional workloads have one pair each; this small sample does not establish a reliable general speedup.

## Why reuse did not pay off

A separately labeled, fully profiled diagnostic counted 774 baseline requests: 713 scoped constructions, 60 cache hits, and 1 unscoped construction. Only 7.75% of requests reused a baseline. This explains the difference between the earlier reconstruction hotspot share and the small achievable benefit from caching: most requests still need a first construction, while the cache adds an isolated copy for those first requests too.

The diagnostic uses counters and stack attribution and is excluded from timing comparisons. Its command, intermediate-state, final-state and view hashes also matched the main candidate workload; diagnostic-equivalence.json records that check. The next investigation should examine first-time reconstruction costs, including the full projection and repeated schema/copy/hydration passes, rather than assume many compatible previews share a baseline.

## Candidate and correctness

The candidate adds an internal read-scope identity accessor in stats.ts. public-state-reconstruction.ts uses that identity as a weak key, with separate engine/recipient entries. Only the already-redacted native baseline is retained. Every caller receives a deep-isolated mutable world, including the first caller. Outside a compatible synchronous read, the original uncached path remains. Suspended mutations replace the scope identity; returning or throwing ends the read scope. No persistent match field or reconstruction schema changes.

Five new regression tests cover actual reconstruction reuse, mutable branch isolation, recipients, engine identities, catalog identities, snapshot restoration, same-version speculative changes, exceptional exits, secret identities/order/randomness, unauthorized recipients, and full legal-menu/player/spectator-view equivalence with reuse disabled.

The original frozen-source full gate passed 37,680 tests. A second full gate on the combined optimization and concurrent targeted-conflict card implementations passed 37,804 tests. Both gates included TypeScript, six deck-library tests, shared-dependency verification, and all eight card-matrix shards. Gates used eight workers; timing comparisons started only after both gates finished.

Concurrent card work was preserved. The final frozen before/after pair includes the same targeted-conflict implementations, differing only in the proposed stats/reconstruction modules and their runtime package copies. At the end of this experiment, 173 shared runtime source files matched the integrated baseline byte-for-byte. No candidate engine or test files were copied into the shared checkout. Only this evaluation document was added there.

## Workloads and measurement limits

- Seed 3101, rotation 0: human-diplomacy, minbari-fleets, narn-war, centauri-shadows.
- Seed 3119, rotation 2: human-home-politics, minbari-home-warriors, centauri-home-intrigue, narn-home-peace.
- Seed 3127, rotation 1: psi-corps-control, drakh-pawns, non-aligned-coalition.

Node v26.11.1; 12th Gen Intel(R) Core(TM) i7-12700KF; 20 logical CPUs. Fresh workers; 2,048 MiB heap limit; HeuristicAgent with maxSteps=1 and deadlineMs=10000; 1,000-decision cap; 600-second timeout; CPU sampling every 10,000 microseconds. Every final match finished before the cap. No evaluation batches overlapped each other or our validation gates. Independent external work, scheduling and GC can still affect measurements.

The harness measures kernel execution separately from replay recording. Worker totals include CPU profiling, command logs, per-command state hashing, observation hashing and replay recording. These runs therefore cannot be compared directly with older harness results that omitted intermediate-state hashing. Imported modules initialize before the profiling interval; there was no unprofiled warmup.

## Retained evidence

Root: .b5-experiments/actor-baseline-reuse-20261113/.

- comparison.json and verification-series-results.json retain aggregate and individual measurements. Each results/verification-series-* directory contains its configuration, full frozen manifest/reference, raw CPU profile, phase timings, memory/resource checkpoints, kernel command timings, initial/final snapshots, final views, command log with per-command state hashes, and replay database.
- candidate-with-tests.patch is the complete reviewable proposal; it passes git apply --check against the final shared checkout. candidate.patch contains only the two runtime modules. Candidate source and tests remain editable in .b5-experiments/actor-baseline-integration-20261113/validation/.
- validation-gate.json and integration-validation-gate.json retain both passing full gates. The original validation workspace and its logs remain in this evidence root's validation/ directory; combined-source logs remain in the integration workspace.
- results/discovery-* retain the two complete exploratory profiles on the earlier source snapshot. results/cache-hit-diagnostic-v2 retains the successful instrumented profile and counters. These are excluded from final timing totals.
- interrupted-series.json labels an interrupted preliminary baseline: it retains resource checkpoints and replay/command data but has no finalized CPU profile. A first diagnostic launcher failed before profiling started because the package exports only its public entry point; its incomplete.json and log are retained, and the corrected diagnostic completed. Neither attempt is counted as a complete measurement.
- production-preservation-proof.json records the unchanged production runtime hashes. Integrated frozen variants are baseline-integrated/source and candidate-integrated/source; they were never edited.

Keep .b5-runtime-store with retained results. Export an independent runtime with node tools/import/src/freeze-computer-run.mjs --export <run>/source <fresh-export-directory>. Do not edit frozen runtimes, shared dependencies or source junctions. Fresh sequential reruns can use the retained run-profile.mjs launcher with either integrated source, a fresh result directory, and case index 0, 1, or 2.
