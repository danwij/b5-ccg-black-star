# Power source allocation optimization — 2026-11-14

## Result

The candidate replaces five whole-instance Object.values arrays in powerOf with the existing synchronous read-scoped activeStatSources list. Calls outside an existing read scope establish one, allowing recursive leader-power queries and their derived reads to reuse structural candidates. Original control, zone, face-down, neutralization, blanking and agenda predicates remain in place. No card implementations, rules, state schema, commands, network DTOs or redaction code changed.

Across 2461 profiled paired commands, measured kernel time changed from 55952.25 ms to 55143.81 ms (1.44% lower). The small timing difference is inconclusive as a speedup given concurrent machine work. There was no observed aggregate slowdown in this corpus, but this is not an equivalence bound or a guarantee for every board/load. Tail latency is reported separately below.

In four separate ABBA allocation diagnostics on seed 3101, mean estimated total allocation volume changed from 33.36 GiB to 32.22 GiB (3.42% lower); allocation attributed inclusively to powerOf changed from 1574.70 MiB to 779.55 MiB (50.50% lower). Direct Object.values allocations under powerOf changed from 357.82 MiB to 0.31 MiB. These sampled volumes count allocations throughout a run, including subsequently collected objects; they are not simultaneous live memory. The small total-workload shift includes sampler/JIT variation in untouched code and is weaker evidence than the large targeted reduction in powerOf.

## Isolation and measurement

Source HEAD at environment capture: 88b769a082e2ad2554e01e7bb2a6ccd1c3cb0d5e. Editable workspace: .b5-experiments/power-memory-reconciled-20261114/validation, created with experiment:workspace --assets. Baseline and candidate use immutable content-keyed freezeComputerRun runtimes, with full manifests and storage references retained. Only stats.ts and its runtime package copy differ. Integration checked 174 source runtime files against the baseline before applying the narrow patch and checked all against the candidate afterward. Existing concurrent card work and historical reports were preserved. The initial experiment at .b5-experiments/power-memory-20261114 remains intact; concurrent commit 88b769a0 was detected before integration. This report uses a fresh workspace and complete remeasurement on that newer source, not pooled results from different source revisions.

Host: 12th Gen Intel(R) Core(TM) i7-12700KF, 20 logical CPUs, win32 10.0.26200, x64, Node v26.11.1. User has other work on the machine; no attempt was made to stop or control it. Our full validation, reference, paired timing and allocation batches ran sequentially. All evaluations retain CPU profiles, memory/resource checkpoints, phase timings, config/seeds, source provenance, command streams, states, recipient views and replay databases. No evaluation profiling was disabled.

Three newly recorded reference matches use HeuristicAgent maxSteps=1, deadlineMs=10000, limit=1000, timeout=600 seconds, max old-space=2048 MiB. Paired workers execute the recorded commands against both frozen runtimes, alternating ABBA first-variant order per command and workload. Timings surround native authoritative Engine.apply and exclude archive, projection and hash work. Both runtimes share the paired process heap, so those memory checkpoints do not isolate per-variant memory.

- Seed 3101: 876 commands; 23146.91 → 22994.66 ms (0.66% lower).
- Seed 3119: 608 commands; 12440.62 → 12098.14 ms (2.75% lower).
- Seed 3127: 977 commands; 20364.72 → 20051.01 ms (1.54% lower).

Pooled per-command quantiles, baseline → candidate: p50 14.01 → 14.05 ms; p95 64.59 → 63.45 ms; p99 108.48 → 102.45 ms. Distribution shifts and GC noise are retained; the comparison is one paired corpus, not a statistical guarantee.

Allocation diagnostics run one engine per process in baseline/candidate/candidate/baseline order with CPU profiling plus HeapProfiler sampling at 32768 bytes, including objects collected by minor and major GC. GC is forced only before workload execution and after completion. Allocation-instrumented command times are excluded from speed comparisons. The allocation summaries cover the full workload/harness, not just commands; powerOf attribution includes descendants.

Mean sampled peak heap: 139.07 → 137.25 MiB. Mean sampled peak RSS: 474.00 → 492.17 MiB. Mean end heap before forced GC: 146.49 → 118.69 MiB; after forced GC: 66.46 → 66.62 MiB. Mean RSS after forced GC: 449.20 → 452.11 MiB. Heap retention includes the profiling harness. V8 reserve and checkpoint sampling affect peaks/RSS; do not interpret lower allocation churn as a guaranteed resident-memory reduction.

## Behavior and privacy validation

All 2461 paired commands have identical command results, intermediate state hashes, initial/final states, and every player plus spectator view after every command. All four allocation diagnostics match reference command/state/view/observation trace hashes. All 10 CPU profiles (three references, three paired workers, four allocation diagnostics) and four allocation profiles finalized; none are missing or partial.

Full isolated test:validate -- --workers 8 passed: typecheck, six deck-library tests, 37962 Vitest tests across 727 files. Focused power/cache suites passed 81 tests on the initial isolated candidate; the fresh full gate revalidated them with the concurrent card changes included. New regression tests cover off-board/neutralized/suppressed penalty sources, face-down agenda eligibility, scope invalidation, duplicate agenda semantics, attached suppression and recursive leader matching.

The new recipient-boundary test changes an opponent hand printing and an unrevealed agenda printing, reads all faction powers and then the owning player's view within a shared read scope, and asserts the other player and spectator projections are unchanged, the owner retains authorized hand identity, and the unrevealed agenda exposes no definitionId. Existing privacy/reconstruction/server tests also passed. The reused list contains internal authoritative structural references only; it is never a public DTO or shared recipient-result cache. Existing concealed-source breakdown labels remain unchanged.

## Evidence and reproduction

All evidence is retained under .b5-experiments/power-memory-reconciled-20261114/:

- environment.json, validation/validation-workspace.json, baseline/source.*, candidate/source.*, runtime-delta.json and integration.json record source/dependency provenance.
- references/case-{0,1,2}/ and references.json retain profiled reference matches.
- paired-results/case-{0,1,2}/ and comparison.json retain paired replays, complete CPU profiles, per-command timings, states, all-view comparisons and summaries.
- memory-results/{1-baseline,2-candidate,3-candidate,4-baseline}/ retain CPU and allocation profiles, memory-diagnostic.json, resource samples, replay/config/source evidence; memory-summary.json reports ABBA means.
- validation-gate.json points to the retained full validation report; profile-inventory.json verifies all finalized CPU/allocation artifacts.

Reproduction uses fresh output directories: run-profile.mjs <frozen-source> <fresh-directory> <case-index>, paired-series.mjs <fresh-directory-name>, and equivalent fresh ABBA runs with run-memory.mjs. The original results must remain intact; keep .b5-runtime-store with referenced runtimes. Diagnostic allocation sampling and CPU timing batches must stay separate and sequential.

Rollback is the narrow stats.ts change and its new regression fixture. No persistent state or protocol migration is needed.
