# Duplicate receipt event retention — 2026-11-15

## Outcome

The candidate reuses fully equal records from the previous successful command receipt's eight-event window. Rollback checkpoints and live event history remain mutable deep copies; no events, receipts or replay history are pruned. The cache is per engine, bounded to eight existing receipt-owned references, omitted from MatchState, and cleared on restore. Audience, seat, summary, visibility, payload values and own-property presence are compared; unknown prototypes and excessive/cyclic nesting conservatively remain separate. Public projection, authorization and redaction code are unchanged.

The rejection-heavy workload retained 1531.00 → 653.00 distinct event records. Actual post-GC V8 event/payload structural storage changed from 217.28 → 88.80 KiB (59.13% lower). This measures live object and array backing-store self sizes reachable from the event log and receipts; it excludes shared strings, prototypes and other engine state. Engine object self size was 360.00 → 368.00 bytes. This saves 128.48 KiB of event/payload structural storage, offset by eight extra bytes in the engine instance. V8 snapshots confirm the eight-entry cache array is already owned by a receipt. It is a targeted retained-memory saving, not an estimate derived from JSON sizes or allocation sampling.

Post-GC process heap was 65.08 → 65.05 MiB; the change above the preloaded baseline was 15.15 → 15.03 MiB. RSS was 299.43 → 307.40 MiB. Whole-process post-GC heap was effectively unchanged: the difference is only 31.08 KiB, too small to establish a general process-footprint reduction. Process figures include profiler/JIT overhead and are noisier than the identified object storage. No universal RSS saving is claimed.

Across 1800 profiled paired commands, total native kernel time was 59552.65 → 59461.86 ms (0.15% lower). Concurrent machine work continues, so small CPU differences are inconclusive as a speedup; there was no observed aggregate kernel slowdown in this corpus, not a statistical equivalence bound. Pooled p50 was 13.70 → 13.95 ms; p95 133.45 → 132.89 ms; p99 296.82 → 284.14 ms.

## Why this target

A complete natural seed-3101 reference retained 676 distinct event objects for 676 event sequences, so this mechanism cannot promise a material saving during ordinary accepted play. The rejection-heavy seed-3127 reference retained 3,053 objects for 621 sequences. Receipts preserve older objects while rollback deep-copies live history. Subsequent successful receipts otherwise retain additional copies of the overlapping last-eight window. Reusing equal receipt records removes that duplication while preserving gameplay checkpoint isolation.

The measured prefixes below are representative bounded replay workloads. The memory benefit is expected for rollback/retry/continuation churn, rather than a blanket reduction for all matches.

## Sources and workloads

Source HEAD: 6f1ff643245563d5d38819c56b6717ab9c32e415. Workspace: .b5-experiments/event-retention-20261115/validation, created with experiment:workspace --assets. Frozen baseline and candidate manifests/storage references are retained in the experiment and .b5-runtime-store. Runtime delta is only engine.ts and new receipt-events.ts plus their runtime package copies; card work is identical across variants. Integration checked 174 existing runtime files before the narrow patch and all 175 candidate runtime files afterward. Concurrent card work is preserved.

Host: 12th Gen Intel(R) Core(TM) i7-12700KF, 20 logical CPUs, win32 10.0.26200, x64, Node v26.11.1. Evaluation, full-gate, paired timing and retained-memory batches run sequentially. No profiling was disabled. Machine load was not controlled and no unrelated process was stopped.

New CPU-profiled reference matches use HeuristicAgent maxSteps=1, deadlineMs=10000, limit=1000, a 2048 MiB old-space policy and a 600-second reference timeout. Seed 3127 additionally injects an intentional rejection before every fourth accepted command, mixing stale versions with stale-choice failures; these leave gameplay unchanged except append-only rejection receipts. Full references are retained, including the seed-3101 decision-limit result.

- Seed 3101: 1000 accepted, 0 rejected, status decision-limit; CPU profile complete.
- Seed 3119: 665 accepted, 0 rejected, status finished; CPU profile complete.
- Seed 3127: 977 accepted, 245 rejected, status finished; CPU profile complete.

Paired workers replay the first 600 recorded commands from each reference, in sequential workers with alternating ABBA first-variant order per command. Every command result and intermediate state matches the frozen baseline reference prefix; all players' and spectator views match at every command, as well as initial/final views. Initial state, command streams (full reference stream retained), steps, hashes, final states/views, replay databases, phase/resource checkpoints and CPU profiles remain with each result. Timing surrounds native Engine.apply; archive, hashing and projection work is excluded. A paired worker loads both source graphs, so its heap samples are not per-variant memory estimates.

- Seed 3101: 600 paired commands, 21919.87 → 22040.71 ms (candidate change 0.55%).
- Seed 3119: 600 paired commands, 24966.67 → 25232.84 ms (candidate change 1.07%).
- Seed 3127: 600 paired commands, 12666.11 → 12188.30 ms (candidate change -3.77%).

Retained-memory diagnostics replay the identical 600-command rejection-heavy prefix in four fresh single-engine processes, baseline/candidate/candidate/baseline. Each engine is restored from the same serialized initial state with no bot or archival wrapper retained. Every result and intermediate state matches the reference; final player/spectator views and command/state traces match the paired run. GC occurs twice before and twice after the workload, outside commands. Post-GC heap is measured before V8 heap snapshot capture and CPU-profile finalization. Kernel timing acceptance comes from the separate paired runs, not these heap diagnostics.

Each diagnostic retains a complete CPU profile, a full V8 heap snapshot, memory/resource samples, config/source provenance, commands, initial/final states and final views. Heap analysis locates the marked engine, follows its live log and receipts, and counts unique event and payload object/array storage after GC. It does not mistake serialized duplicate text for retained object bytes or treat shared-heap workers as single engines. Snapshot files include authoritative private state and remain local experiment evidence, not player-visible artifacts.

## Correctness and privacy

Full isolated test:validate -- --workers 8 passed: typecheck, six deck-library tests and 41043 tests across 794 files. Focused suites passed 19 tests covering checkpoint transport ownership, deep rollback and snapshot isolation, copied operation history, restart of protection continuations, retry identity, complete event payload equality and private logs. The new comparison test uses identical starting states and original receipt extraction as an oracle through accepted/rejected commands, exact retries, JSON restore and every player/spectator view.

Existing hand/face-down noninterference, private inspection, reconstruction and gateway tests remain in the full gate. No public DTO, legal action descriptor or observation cache is shared between seats. The eight-record window holds only authoritative receipt records under the existing append-only ownership contract; matches with different audiences or hidden payload values do not reuse a record. All 1800 paired command results, states and recipient views are identical.

All 10 CPU profiles finalized; no missing or partial profile is claimed as complete. Four retained-heap snapshots are present. There is no rule, state-schema or protocol migration. Rollback removes the narrow engine integration and helper; public snapshots and restoration retain deep detachment.

## Evidence

All evidence is under .b5-experiments/event-retention-20261115/. Important entry points are environment.json, runtime-delta.json, references.json, comparison.json, retention-summary.json, profile-inventory.json, validation-gate.json and integration.json. Each references/case-*, paired-results/case-* and retention-results/* directory retains its own source/config/profile/replay or snapshot evidence. Keep .b5-runtime-store with these references and never edit the frozen trees. Use fresh result directories for reruns; preserve these originals.
