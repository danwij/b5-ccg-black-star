# Pump behavior resolution: 2026-11-14

Implemented in an isolated editable workspace from commit `f77f33d8`, preserving concurrent card work. Production integration is byte-identical to the tested and profiled candidate; 174 measured runtime files match. The only runtime source change is `packages/engine-kernel/src/engine.ts` and its frozen package copy.

## Change

- Five ongoing-effect passes skip off-board cards before resolving behavior, where every original effect already required `inPlay`. Existing in-play checks inside the passes remain, so mutations during a pass still affect later decisions.
- Four adjacent, read-only aura-capability scans share one existing stat-query scope and one instance array. These scans retain their original whole-pool zone, concealment and neutralization semantics, including the specific ready-character zone guard.
- The final per-card neutralization predicate reuses its already-resolved behavior for pure capability checks. Each next card receives a fresh read after any preceding neutralization or removal.

Reconciliation order, source-generation checks, discard batching, pending choices, continuations and live derived values are preserved. The new capability scope ends before mutating reconciliation resumes. The global behavior registry, rules definitions, card implementations and rollback/snapshot formats are unchanged.

## Measurement

Three fresh, profiled reference matches captured the current engine before candidate changes: seeds 3101, 3119 and 3127, covering two four-seat lineups and one three-seat lineup. Full deck/rotation configuration, a 1,000-decision cap, 600-second worker timeout, `HeuristicAgent` budget, 2 GiB heap and frozen provenance are retained in each reference directory. All finished with zero rejected commands and complete CPU profiles.

The final comparison uses three fresh paired replay workers, run sequentially after the full gate. Each worker loads both frozen runtimes and replays the exact retained commands. Which variant runs first alternates in ABBA order across commands, offset by workload. Profiling remains enabled at a 10,000-microsecond sampling interval. Native authoritative `Engine.apply` is timed separately from replay archival, projection and verification work.

- Commands per variant: **2,461**.
- Authoritative kernel time: **55,135.37 -> 49,917.88 ms**, **9.46% less**.
- Kernel p50: 13.46 -> 11.68 ms.
- Kernel p95: 63.68 -> 58.82 ms.
- Kernel p99: 112.84 -> 106.83 ms.

- Seed 3101: 876 commands per variant, 22,038.01 -> 19,738.85 ms (10.43% reduction).
- Seed 3119: 608 commands per variant, 12,173.98 -> 10,793.42 ms (11.34% reduction).
- Seed 3127: 977 commands per variant, 20,923.38 -> 19,385.62 ms (7.35% reduction).

These are paired kernel timings on the measured workloads, not a universal match-latency or independent worker-CPU speedup. Other machine work may continue. Adjacent identical-state comparisons and balanced first-variant order reduce timing drift but cannot eliminate scheduler, JIT and garbage-collection noise. Both variants share a heap; process memory/CPU samples belong to the complete paired worker and cannot be assigned separately to either variant. Kernel percentiles pool individual command durations.

## Validation

The isolated full `npm run test:validate -- --workers 8` gate passed **37,827 tests**, with 0 failures and 0 pending, plus typechecking and deck-library checks. Shared dependencies were reverified by the validation runner. The initial focused selection passed 82 tests.

Seven new regressions cover unchanged off-board/concealed/neutralized capability detection, the ready-character zone exception, one resolution per card within the read, catalog replacement and converted-printing changes after the scope ends, exception cleanup, neutralized versus ordinary active-source discard effects, and live/restarted state and player/spectator view equivalence. Existing aura, blanking, card-removal, reversal, rollback and continuation fixtures run through the candidate in the full gate.

Every replayed command result and intermediate state hash matches its fresh reference. Baseline and candidate also produce identical views for **every player and spectator after every command**, with matching complete view traces and initial/final views. Final state, command and state-trace hashes also match the reference. The paired workers finish with complete CPU profiles. No required profile is missing or partial in this completed series.

## Evidence and reproduction

Evidence is retained in `.b5-experiments/pump-behavior-20261114/`:

- `validation`: editable source, required artwork/rulebook assets and passing full test results; created using `npm run experiment:workspace -- .b5-experiments/pump-behavior-20261114/validation --assets`.
- `baseline`, `candidate`: full manifests and source references created with `freezeComputerRun`; content-keyed runtime trees remain read-only.
- `references`: three complete profiled source matches, CPU/resource/phase data, seeds/configuration, replay databases, commands, initial/final states and final views.
- `paired-results`: separate baseline/candidate replay databases and source manifests, CPU profiles, memory/phase checkpoints, initial/final states and views, each command's state/view hash, and native kernel durations.
- `comparison.json`, `references.json`, `validation-gate.json`, `runtime-delta.json`, `integration-proof.json`: measurement, validation and source-isolation proofs.
- The setup, bounded-edit, freeze, discovery, paired-worker/series, summary and integration scripts reproduce the experiment. Reruns require fresh result directories, sequential evaluation workers and profiling enabled.

Keep `.b5-runtime-store` with every result that references it. Never edit a frozen runtime, source junction or shared dependency tree. The integration check verifies concurrent source drift before applying a narrow engine patch and adding the regression file. The unrelated actor-baseline evaluation report remains untouched. Rollback is confined to this engine diff and its dedicated regression tests; no save/replay migration is required.
