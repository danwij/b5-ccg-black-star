# Engine query optimization — 13 November 2026

The rules kernel now reuses ownership buckets, conservative resistance-provider indexes, and completed card-behavior resolution inside its existing synchronous read scopes. Resistance callers still check live control, source readiness, blanking, participation and entry lifetimes. Returned ownership arrays remain caller-owned. Suspended mutations discard all derived caches; returning or throwing from a query ends its scope.

## Measured result

Eight sequential profiled matches formed four before/after pairs across three seeded lineups. All matches finished, with 3337 accepted commands per implementation and zero rejected commands. Command/result traces, acting-seat observation traces, final state, and final player/spectator views matched across every pair and repeat. All eight CPU profiles are complete; none is missing or partial.

- Authoritative Engine.apply total: 189.1 s → 154.6 s (18.3% less).
- Pooled authoritative command latency: p50 25.6 → 24.4 ms; p95 216.5 → 161.2 ms; p99 316.7 → 262.5 ms. Percentiles use all 3,337 individual command timings per implementation, rather than averaged percentiles.
- Worker CPU total: 360.3 s → 302.7 s (16.0% less).
- Full measured workload time: 349.6 s → 274.4 s (21.5% less). This includes profiling, view hashing, command logs and replay recording; kernel timings exclude the recorder wrapper.
- Checkpoint-sampled maximum heap: 262.8 → 266.1 MiB; RSS: 463.3 → 466.1 MiB. These are worker-process sampled maxima, not exact peaks or retained-engine-memory measurements.

The four-seat military/diplomacy workload used ABBA ordering and two runs per implementation. Its kernel reduction was 11.8%. The home-politics lineup showed 45.2% and the three-seat Psi Corps/Drakh/Non-Aligned lineup 11.8%, each from one pair. The aggregate weights the ABBA workload twice. The larger home-politics result needs more repetitions before treating that magnitude as typical.

## Workloads and environment

- Seed 3101, rotation 0: human-diplomacy, minbari-fleets, narn-war, centauri-shadows.
- Seed 3119, rotation 2: human-home-politics, minbari-home-warriors, centauri-home-intrigue, narn-home-peace.
- Seed 3127, rotation 1: psi-corps-control, drakh-pawns, non-aligned-coalition.

Node v26.11.1; 12th Gen Intel(R) Core(TM) i7-12700KF; 20 logical CPUs. Fresh worker processes, 2,048 MiB heap limit, deterministic HeuristicAgent with maxSteps=1 and deadlineMs=10000; a 1,000-decision cap and 600-second worker timeout. Every game finished before the cap. CPU profiling remained enabled at a 10,000-microsecond interval. There were no overlapping evaluation batches or validation gates during the final series. Imported modules were initialized before the profiling interval; there was no separate unprofiled warmup.

This is a small desktop sample. Independent concurrent card work could affect system load, CPU scheduling, frequency and garbage collection. Initial exploration showed substantial timing drift, so those runs remain preserved but are excluded from the final comparison. These observations support improvement on the measured workloads; they are not a confidence interval or a general server/browser latency guarantee.

## Validation and integration

The asset-complete editable workspace passed npm run test:validate -- --workers 4: TypeScript, six deck-library checks, and 37,675 Vitest tests, with zero failures. The new five-test regression suite checks ownership order and array isolation, completed/absent behavior reuse, event modes, snapshot restore, exceptional speculative mutation, source generations, ruleset/catalog changes, and full-scan resistance equivalence for player and spectator views. Existing resistance, action-query, hidden-source and replay fixtures and all eight card-matrix shards passed.

Development used editable experiment workspaces. Profiling used freezeComputerRun content-keyed read-only snapshots. The frozen variants differ only in engine.ts and stats.ts and their runtime package copies. The shared checkout stayed untouched until validation and measurements completed. The narrow integration patch preserved existing card implementations; the integrated engine files and new regression test match the validated workspace byte-for-byte. No match/save format migration is required.

The first source-only full-gate attempt was interrupted after asset-dependent import failures; its log is retained. The replacement workspace included artwork and passed the complete gate. An earlier focused attempt encountered Windows sandbox temporary-file rename failures; the workspace-local temporary directory and approved execution completed the tests. These are separate from the complete final match profiles.

## Retained evidence and reproduction

Evidence root: .b5-experiments/engine-scoped-queries-20261113-ready/. The final comparison is comparison.json, with every individual run in series-results.json and results/series-* directories. Each directory holds configuration, a full frozen source manifest/reference, raw CPU profile, phase timings, resource checkpoints, command log, kernel timing samples, initial/final snapshots, final views, and its own replay database. The validation report is validation-gate.json; integration-proof.json records the production/validated file hashes. Validation logs and JSON results remain in .b5-experiments/engine-scoped-queries-20261113-assets/validation/.

The launcher and analysis sources are retained under .b5-experiments/engine-scoped-queries-20261113/. Reproduce one profiled game with a fresh result directory:

```powershell
node .b5-experiments/engine-scoped-queries-20261113/run-profile.mjs .b5-experiments/engine-scoped-queries-20261113-ready/baseline-final/source .b5-experiments/engine-scoped-queries-20261113-ready/results/<fresh-baseline> 0
node .b5-experiments/engine-scoped-queries-20261113/run-profile.mjs .b5-experiments/engine-scoped-queries-20261113-ready/candidate-final/source .b5-experiments/engine-scoped-queries-20261113-ready/results/<fresh-candidate> 0
```

Use case indexes 0, 1, or 2 and run the commands sequentially. Keep .b5-runtime-store with these results. For a portable independent runtime, use node tools/import/src/freeze-computer-run.mjs --export <run>/source <fresh-export-directory>. Do not edit the frozen runtime or shared dependencies. Rollback is the narrow reverse of candidate.patch; there is no persistent-state migration.
