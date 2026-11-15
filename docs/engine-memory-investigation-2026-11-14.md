# Engine memory investigation: 2026-11-14

Read-only investigation against the frozen attack-target candidate corresponding to commit `ffc2656d`. No engine changes were made. Concurrent card work is untouched.

## Evidence

Existing single-engine reference matches on three lineups recorded sampled maximum heap-used values of 244–269 MiB and RSS of 475–543 MiB. These are process measurements, including catalogs, projections, replay recording and validation/profiling work. The paired comparison workers additionally load two runtime/catalog/engine graphs, so their peaks are not single-engine memory estimates.

One fresh diagnostic replayed the seed-3101 workload with normal CPU profiling plus 32 KiB allocation sampling. The sampler included objects collected by minor and major GC, so it measures estimated allocation volume rather than retained heap. Module loading was completed before sampling. Forced GC occurred only before and after the workload, outside command execution. Diagnostic timings are excluded from optimization comparisons because allocation sampling adds overhead.

- 876 accepted commands, zero rejected; command/result, intermediate-state, final-state, observation-stream and final player/spectator-view hashes match the retained reference.
- Before workload, after GC: 47.2 MiB heap used.
- End of workload, before GC: 144.8 MiB heap used.
- End of workload, after GC: 66.9 MiB heap used; roughly 19.7 MiB above the preloaded baseline, including profiling-harness retention.
- RSS remained about 476.7 MiB after GC. Heap capacity, native allocations, compiled code, catalogs and profiling infrastructure contribute to RSS; it cannot be treated as live match state.

The sampled allocation estimate was about 33.6 GiB over the complete diagnostic workload, including replay/projection, hashing and profiling overhead—not simultaneous memory use. Approximate self-allocation contributors included `Object.values` (9.9%), general match cloning (7.9%), `uncachedPreDamageAbility` (6.3%), verification-harness code (5.8%), command-checkpoint cloning (4.7%), and `projectRecord` (2.1%). These are statistical allocation estimates, not exact byte accounting or resident-memory percentages.

Within `Object.values` allocations, kernel callers included `powerOf`, `pump`, `factionCostDelta`, `factionMarkCount`, `visibleAppliedMarks`, `supportAffinitySources`, and `effectiveBabylonInfluence`. `powerOf` alone accounted for roughly 360 MiB of sampled temporary values-array allocations over the workload.

Serialized final states in the reference runs were 1.4–1.9 MiB, dominated by receipts. JSON repeats event data reachable through receipts, whereas live objects can share those references. Serialized sizes therefore do not establish retained heap ownership or justify deleting receipt history.

## Recommended next change

Start with temporary board-scan and stat-calculation allocations: replace materialized intermediate arrays with allocation-light iteration, and reuse structural source lists within existing read-only scopes. `powerOf` and associated faction/stat scans are concrete first candidates. Preserve exact source eligibility/order, dynamic derived values and invalidation after mutations.

Then investigate redundant preview reconstruction copies and traversals. Preserve reviewed redaction, rejection of unreviewed fields, packet detachment and independent mutable worlds. Broad rollback-copy or receipt-history changes carry greater correctness constraints and should be measured separately.

These changes could reduce allocation and GC pressure while preserving or improving kernel command time, but this investigation does not prove a memory-saving percentage or zero time regression. Candidate evaluation should compare the same frozen command streams with CPU profiling enabled; use allocation sampling as a separately labeled diagnostic. Track allocation volume, post-GC retained heap, sampled peak heap/RSS, total kernel time and p50/p95/p99 separately. Keep GC outside timed commands and retain the current heap policy for fair timing comparisons. Check multiple seeds and longer matches before making a leak/retention claim.

## Retained artifacts

`.b5-experiments/engine-memory-20261114/` contains the exact wrapper/runner and `results/`: source manifest/reference, seed/configuration, commands, initial/final states, final views, replay database, complete CPU profile, resource/phase checkpoints, `allocations.heapprofile`, and `memory-diagnostic.json`. The immutable runtime is shared through `.b5-runtime-store`, which must be retained. No complete profile is missing or partial.
