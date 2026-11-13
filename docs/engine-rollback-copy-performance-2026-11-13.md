# Per-command rollback copying: 2026-11-13

Implemented in an isolated editable validation workspace from commit `bd70ca7e`, preserving the concurrent card implementation. Only `Engine.apply` uses the new `cloneCommandCheckpoint` helper. Public snapshots, restore, speculative-world copies, rules and card implementations keep their existing paths.

## Change and safety

The checkpoint still deeply copies all mutable gameplay data, including historical operations, event records, RNG logs and nested continuation checkpoints. It preserves aliases, cycles, sparse-array holes, undefined and unusual numeric values, safe own special keys, whole-graph native fallback for non-DTO values, and speculative deadline checks. Receipt dictionaries retain the existing shallow, append-only result ownership contract.

The optimized traversal enumerates own keys once and copies scalar leaves inline, avoiding recursive calls for scalars and an ownership probe on every property. Array objects avoid the unused prototype lookup. No immutable-history sharing, copy-on-write, frozen live records, journal format changes or weakened rollback checks were introduced.

The first fully profiled current-engine discovery match finished with 876 accepted commands and no rejects. Sample attribution found approximately 1,298.51 ms in command checkpoint cloning versus 20,547.90 ms of authoritative command timing. Sample attribution is approximate; it is not an exact phase timer.

## Measurements

A focused, profiled comparison alternated traversal implementations on identical early and late states saved by that discovery match. Each variant made 600 checkpoint copies in six alternating blocks after warmup:

- Existing copy: **660.02 ms**.
- Final checkpoint copy: **547.21 ms**, **17.09% less**.
- Native structured cloning: 899.2 ms; this alternative was slower and was not used.

An earlier scalar-inline-only variant did not improve the focused result. All three focused experiment directories and profiles are retained; the final figures above come from `copy-final`. Copied candidate source bytes, input hashes, seeds/configuration references, both frozen manifests and storage references accompany that result.

The final timing comparison ran twelve fresh workers sequentially, with ABBA order separately for each of three workloads. No validation job overlapped these comparison runs. All profiles remained enabled:

- Authoritative kernel time: **165,617.98 -> 163,972.34 ms**, 0.99% reduction.
- Worker CPU: 434,921 -> 430,702 ms, 0.97% reduction.
- Elapsed: 392,497.09 -> 389,825.61 ms, 0.68% reduction.
- Kernel p50/p95/p99: 19.63/96.66/171.3 -> 18.78/95.77/175.34 ms.
- Checkpoint-sampled maximum heap: 288,940,744 -> 287,922,184 bytes; RSS: 503,889,920 -> 583,020,544 bytes. These are sampled maxima, not exact peaks.

- Seed 3101, 4 seats: kernel 71,697.92 -> 74,551.39 ms (-3.98% reduction).
- Seed 3119, 4 seats: kernel 40,751.25 -> 40,226.05 ms (1.29% reduction).
- Seed 3127, 3 seats: kernel 53,168.81 -> 49,194.9 ms (7.47% reduction).

Negative reductions mean a regression in the recorded sample. CPU-profile attribution across the comparison gives 11,506.38 -> 11,556.84 ms in command checkpoint copies (-0.44% reduction). These sampled stacks can include speculative `Engine.apply` calls; they are separate from the exact authoritative phase timer. Parent/child sample times must not be added. The user confirmed that other work was running on the machine. **The roughly 1% aggregate command-time difference is inconclusive under that concurrent load.** The first lineup regressed, the others improved, sampled copy attribution was flat, and sampled maximum RSS was higher. The measurement does not establish a universal match speedup or a memory improvement.

To reduce timing drift in the copy-specific comparison, a supplementary profiled run replayed all recorded commands for each lineup. Before every command, old and candidate checkpoint functions copied exactly the same live state, alternating which ran first in ABBA order across commands. Deep comparison checked every pair of returned checkpoints. The authoritative baseline replay then checked every command result and intermediate state hash against the retained match, followed by final state, state-trace and player/spectator-view hashes. Each lineup used a fresh process and the three processes ran sequentially.

- Across 2,461 real pre-command states per variant: **4,919.83 -> 4,265.75 ms**, **13.29% less copy time**.
- Lineup 1: 1,808.96 -> 1,535.68 ms (15.11% less), with 876 identical checkpoint pairs and a complete CPU profile.
- Lineup 2: 1,233.28 -> 1,096.26 ms (11.11% less), with 608 identical checkpoint pairs and a complete CPU profile.
- Lineup 3: 1,877.58 -> 1,633.81 ms (12.98% less), with 977 identical checkpoint pairs and a complete CPU profile.

This paired result supports the targeted copying improvement on exercised match states. Both variants share the process heap and profiling overhead, so it is not independent worker CPU accounting or a whole-match speedup. The implementation is retained on that scoped evidence and complete behavior validation, not on the inconclusive 1% aggregate difference.

This is a small desktop experiment, not a statistical confidence interval or a universal speedup claim. Timing drift and external system load can remain despite balanced order. The focused percentage is specific to copying and must not be presented as an overall engine speedup. Worker CPU and elapsed time include profiling, replay writes, observations, state hashing and command logging. Kernel percentiles pool individual command timings rather than averaging run percentiles.

## Validation and retained evidence

The asset-complete isolated full gate passed **37,820 tests** (0 pending/skipped), typechecking, deck-library checks and all card-matrix shards, using eight workers. Eight new isolation tests cover the old checkpoint oracle, receipt ownership, nested mutable history, aliases/cycles/holes, safe special keys, native fallback, deadline cancellation, partial-mutation rollback through both thrown and returned errors, duplicate commands and serialized damage-command replay with stale and valid answers. The baseline-copy oracle is asserted to execute. Existing checkpoint tests remain intact, and existing damage/discard/guard/reversal fixtures run through the new helper in the full gate.

All corresponding comparison workloads produced identical command/result streams, every intermediate state hash, final states, acting-seat observation streams, and final player/spectator views. All twelve comparison matches and the separate discovery match finished, rejected no commands and retained complete CPU profiles. This establishes equivalence for the exercised workloads, not every possible game state.

The initial asset-free full gate failed because catalog tests lacked `card_images` and the authorization-test server exited. That failed log and summary remain under `validation-full.log`, `validation-gate-failed-assets.json` and the original `validation/.test-results`. The failed gate did not start a timing series. A fresh workspace was created using `npm run experiment:workspace -- .b5-experiments/rollback-copy-20261113/validation-assets --assets`; the asset-dependent catalog/server checks passed there, followed by the full gate. `asset-validation-proof.json` proves that its frozen runtime is identical to the candidate measured in the focused benchmark. The failed attempt is not a passed gate or a performance comparison.

All evidence lives under `.b5-experiments/rollback-copy-20261113/`:

- `baseline`, `candidate`, `validated-candidate`: frozen manifests and references, created with `freezeComputerRun`.
- `results`: each run's CPU profile, memory/phase checkpoints, configuration/seed/decks, frozen-source provenance, replay database, commands, initial/final states, views and individual kernel timings.
- `comparison.json`, `verification-series-results.json`, `verification-series-config.json`, `checkpoint-profile-attribution.json`: final measurement and behavior evidence.
- `copy-discovery`, `copy-keys`, `copy-final`: separately retained focused experiments.
- `paired-command-copy-v2`: all-state paired copy timings, CPU profiles, memory/phase checkpoints, commands/replay database, states/views, seeds/configuration and both frozen-source references.
- `validation-assets-full.log`, `validation-gate.json`: passing full validation evidence.
- `runtime-delta.json`, `asset-validation-proof.json`, `integration-proof.json`: source isolation, identical runtime and byte-for-byte integration evidence. 174 production runtime files match the validated/measured candidate.

The first supplementary attempt stopped at the first command because its harness compared a native command result strictly against a JSON-parsed result, which omits undefined properties. Its finalized CPU capture covers only that partial workload; `paired-command-copy/case-0/incomplete.json` and `partial-copy.cpuprofile` are retained and excluded from the comparison. The fresh v2 harness compares serialized results and starts from native deterministic setup, preserving property ordering for state hashes. All three v2 workloads completed with full CPU profiles; no complete match profile is missing.

The exact runner and summary scripts are retained beside the results. Seeds 3101, 3119 and 3127 use the same deck lineups and rotations as the preceding engine experiments, with `HeuristicAgent`, 1,000 decisions, a 600-second timeout, 10,000-microsecond CPU sampling and a 2 GiB worker heap. The paired supplement replays those retained command streams rather than asking an agent to choose again. Reruns require fresh result directories and sequential workers with profiling enabled. Keep `.b5-runtime-store` with all referencing results; never edit frozen trees or shared dependencies.

To roll back the traversal without changing its API or tests, restore the helper body to the original `cloneMatchData({...state,receipts:{}})` followed by the shallow receipt-dictionary copy. The original `cloneMatchData` implementation remains unchanged.
