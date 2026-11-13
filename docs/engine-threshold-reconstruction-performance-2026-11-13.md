# Threshold queries and public reconstruction performance

Implemented sequentially on 2026-11-13, preserving the concurrent card work at `82b23519`. Both candidates were developed and tested in editable experiment workspaces. Production integration was checked byte-for-byte against the validated candidate; 173 runtime files match the measured step-2 snapshot.

## 1. Threshold and attachment queries

`shadowWarThreshold` reuses the active-source/stat scope, examines relevant behavior before blanking checks, and preserves the original threshold formula. Pressure attachment queries share one read-only stat scope and check behavior before host blanking. Babylon milestone bookkeeping skips threshold computation when the result cannot affect the milestone. Actual Shadow War adjudication timing is unchanged.

Eight sequential, profiled match runs across three workloads produced:

- Authoritative kernel time: 86,975.33 -> 78,930.26 ms, **9.25% less**.
- Worker CPU: 201,391 -> 194,438 ms, **3.45% less**.
- Elapsed time: 182,655.11 -> 173,353.77 ms, **5.09% less**.
- Kernel reductions by workload: 7.93%, 11.12%, 11.06%.
- Kernel p50/p95/p99: 14.28/78.13/118.10 -> 12.16/74.95/110.11 ms.
- Checkpoint-sampled maximum heap: 338,535,560 -> 278,580,368 bytes; RSS: 621,490,176 -> 540,266,496 bytes. These are sampled maxima, not exact peaks.

Seven new oracle/regression tests cover threshold providers, blanking, scope lifetime, milestone housekeeping and pressure sources. The isolated full gate passed 37,806 tests, typechecking, deck-library checks and all matrix shards.

## 2. Cheaper first-time public reconstruction

Quiet actor-authorized reconstruction now obtains only visibility references, hand/deck counts and binding metadata. It avoids building presentation statistics and card DTOs that the reconstruction immediately discarded. Native projection and reconstruction share the same visibility predicates. Full public packet capture keeps its existing API and validation. Schema redaction, packet detachment, reconstruction validation and fresh mutable world creation remain in place. No actor-world cache is introduced. The minimal path rejects live pending decisions and spectators.

The original eight sequential profiled matches measured:

- Authoritative kernel time: 87,016.08 -> 80,039.32 ms, **8.02% less**.
- Worker CPU: 216,423 -> 215,422 ms, **0.46% less**.
- Elapsed: 191,928.11 -> 190,276.46 ms, **0.86% less**.
- Kernel reductions by workload: 15.19%, 11.86%, **-11.96%**.
- Checkpoint-sampled maximum heap: 358,481,520 -> 272,488,432 bytes; RSS: 633,937,920 -> 539,475,968 bytes.

The third workload was repeated in fresh ABBA workers. Baseline elapsed times were 83.12 and 68.26 seconds; candidate times were 179.94 and 84.10 seconds. Repeat aggregate kernel time was 64,227.07 -> 128,001.77 ms, CPU 166,717 -> 218,236 ms and elapsed 151,377.05 -> 264,038.70 ms. Retaining all twelve step-2 runs gives kernel 151,251.09 -> 208,050.29 ms, CPU 383,140 -> 433,658 ms and elapsed 343,305.16 -> 454,315.16 ms. These kernel figures use the profiler's phase totals; the original comparison above pools individual authoritative command timings, which differ slightly due to instrumentation boundaries.

**The match evidence does not establish a repeatable overall speedup for step 2.** The repeat includes a severe candidate outlier, and projection and agent-decision timings varied too. System load is a possible explanation, not a demonstrated cause. No run was excluded to improve the result, and the percentages from the two stages must not be added.

A supplementary focused comparison alternated the exact baseline and candidate reconstruction functions in one process, with profiling enabled, on identical saved states. Across eight alternating blocks and 264 calls per variant, reconstruction measured 664.91 -> 275.62 ms, **58.55% less**, with identical reconstructed-state hashes. This establishes the targeted cost reduction on the tested initial states, not a general match speedup. Both frozen runtimes and their manifests are retained with the result.

The focused check attempted initial and final states from all three lineups. All eleven final-state/seat combinations were rejected identically by both versions on the existing schema guard `MatchState.operations[*].discardedEnhancement.leaderOf`; only eleven initial-state/seat combinations were timed. This existing reconstruction limitation was not bypassed or changed. The first focused attempt failed before profiling started and has no CPU profile; its incomplete marker is retained. The fresh focused run has a complete profile and explicitly lists every skipped case.

Six new tests compare minimal authorization facts with full native projection across zones, concealment, ownership/control and submitted events; compare the old reconstructed world; verify fresh mutable worlds, hidden-state noninterference, schema rejection, stale binding and quiet-state guards. The isolated full gate passed **37,812 tests**, typechecking, deck-library checks and all matrix shards with eight workers.

## Reproducibility and behavior

Seeds 3101, 3119 and 3127 cover the main four-seat lineup, a homeworld four-seat lineup and a Psi Corps/Drakh/Non-Aligned three-seat lineup. Full deck lists, rotations, decision budgets, seeds and limits are saved in each run's `config.json`. Matches use `HeuristicAgent`, a 1,000-decision cap and 600-second worker timeout, with CPU profiling at 10,000 microseconds and a 2 GiB worker heap. All twenty match runs finished, rejected no commands and retained complete CPU profiles.

Across both stages and the additional repeat, corresponding workloads have identical command/result streams, every intermediate state hash, final states, acting-seat observation streams and final player/spectator views. This checks the exercised matches, not every possible game state. Frozen input includes the concurrent card implementation; integration made only narrow engine/test changes and preserved it.

Evidence is retained under these repository-local directories:

- `.b5-experiments/threshold-queries-20261113/`: `comparison.json`, `verification-series-results.json`, `validation-gate.json`, `integration-proof.json`, baseline/candidate manifests and individual results.
- `.b5-experiments/reconstruction-visibility-20261113/`: original `comparison.json`, `comparison-with-repeats.json`, `third-repeat.json`, `focused-roundtrip-v2/result.json`, `validation-gate.json`, `integration-proof.json`, manifests and individual results.

Each match result retains replay data, commands, initial/final states, final views, CPU profile, resource checkpoints, individual kernel timings, configuration and frozen-source provenance. Keep `.b5-runtime-store` with these results; the step-2 `baseline-input` also references its retained validation-local runtime store. Do not edit frozen trees or shared dependencies.

The experiment roots contain the exact runner, series, summary and freeze scripts. Reruns must use fresh result directories and execute sequentially, with profiling enabled. Validation used `npm run experiment:workspace` and the full `test:validate` gate inside each editable workspace. The integration proofs bind production bytes to the tested/measured candidate, so no second concurrent evaluation batch was needed after copying the changes.
