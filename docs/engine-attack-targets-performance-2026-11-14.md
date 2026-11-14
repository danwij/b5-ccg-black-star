# Attack-target enumeration performance: 2026-11-14

Implemented in an isolated editable validation workspace from commit `25e7c182`. Concurrent card implementations and the earlier actor-baseline evaluation report are preserved. Production integration matches the validated/measured candidate byte-for-byte across 174 runtime files. The runtime diff is limited to `engine.ts`, `stats.ts` and their frozen package copies.

## Change and boundaries

- Outside-conflict target enumeration reuses an ordered list of in-play, non-neutralized candidates inside the existing read-only query scope. The native controller/uncontrolled-global, special/granted, payer, protection and ability checks still run for each attacker. Printed types are not narrowed beyond the original gates.
- Faction/race attack wards are indexed once per query from active action records and live sources. Current controller, in-play/rotation status, entry/rotation generations, canceled/stopped records and text blanking retain the original semantics. Uncontrolled globals remain excluded as ward providers; ordinary neutralization alone still does not blank a ward source.
- War-fleet-only conflict protections are indexed by target ID and entry generation, preserving legacy unspecified generations, initiated/resolved statuses, declaration blanking and active commitment dependencies. Attacker type and war-enemy checks remain outside these target facts.

The indexes use the existing synchronous stat-cache lifetime and catalog identity. Returning, throwing or suspending the scope for a mutation discards the relevant cached facts. No complete attack answer is cached independently of its attacker, mode or rotation payer. No state/snapshot format, command, continuation, rule, behavior definition or card implementation is changed.

## Profiled measurements

Three fresh reference matches profiled the current engine before candidate changes, with seeds 3101, 3119 and 3127, two four-seat lineups and one three-seat lineup. Each retained its full configuration, commands, states/views, replay database, resource/phase samples, CPU profile and frozen provenance. All finished with zero rejected commands and complete profiles.

After full validation, three fresh paired workers replayed the exact retained commands sequentially. Each loads both immutable runtimes. ABBA first-variant order alternates across commands, offset by workload, to reduce drift while other machine work may continue. CPU profiling stays enabled at a 10,000-microsecond sampling interval. Native authoritative `Engine.apply` timing excludes archive, projection and verification work.

- Commands per variant: **2,461**.
- Authoritative kernel time: **51,177.25 -> 49,191.79 ms**, **3.88% less**.
- Kernel p50/p95/p99: 12.73/60/98.31 -> 12.38/54.81/102.91 ms.

- Seed 3101: 876 commands per variant, 20,533.26 -> 20,190.41 ms (1.67% reduction).
- Seed 3119: 608 commands per variant, 11,715.43 -> 11,426.52 ms (2.47% reduction).
- Seed 3127: 977 commands per variant, 18,928.56 -> 17,574.86 ms (7.15% reduction).

Inclusive CPU samples in outside attack-target enumeration fell from 3,321.56 to 1,581.82 ms. Samples in `cannotBeAttacked` fell from 1,903.16 to 472.51 ms. These nested costs overlap and must not be added; they support the targeted work reduction but are not exact function timers.

These are kernel timings on the measured paired workloads, not a universal whole-match latency or independent worker-CPU claim. The recorded p99 increased despite lower total time and p95, so the experiment does not establish a tail-latency improvement. The user confirmed concurrent card work. The variants share a heap, so process CPU/memory samples apply to the whole paired worker and cannot be assigned separately to either variant. Adjacent identical-state commands and balanced order reduce scheduler/JIT/GC noise but do not eliminate it. Percentiles pool individual command timings.

## Validation

The isolated full gate passed **37,844 tests**, 0 failed and 0 pending, plus typechecking and deck-library checks, using eight workers. Shared dependencies were reverified by the validation runner. The initial focused attack suite passed 290 tests; the final new regression file passed all 17 cases after adding the uncontrolled-source counterexample.

The new tests compare indexed ward/conflict facts against independent pre-index nested-scan predicates. They cover live and neutralized providers; readying, rotations, generation changes, cancellation/stopping, departure, blanking, control and race changes; uncontrolled providers; legacy/current target generations; resolved/canceled/blanked conflicts and dependency cancellation; different attacker types and war relations; target order across zones/concealment/neutralization; special/granted/payer query modes; invalidation after suspended mutations; catalog identity and exception cleanup. Existing ordinary, racial, special, outside-conflict, stale-command, rollback and continuation fixtures run through the candidate in the full gate.

Every command result and intermediate state hash matches the fresh reference. Baseline and candidate also produce identical initial views and **all player/spectator views after every command**, with equal complete view traces. Final command/state/state-trace/view hashes match the reference. All three paired workers have complete CPU profiles; no required profile is missing or partial.

## Retained evidence

Everything is retained under `.b5-experiments/attack-targets-20261114/`:

- `validation`: editable workspace created with `npm run experiment:workspace -- .b5-experiments/attack-targets-20261114/validation --assets`; artwork/rulebook assets are required by the full catalog/server gate.
- `baseline`, `candidate`: full frozen manifests and source references produced by `freezeComputerRun`.
- `references`, `references.json`: fresh before-change profiled matches, seeds/deck/rotation/budget configuration, replay data, commands, states, views and resource/phase checkpoints.
- `paired-results`: both source manifests/references, separate replay databases, CPU profiles, resource/phase checkpoints, commands, per-command state/view hashes, initial/final states and views, and individual kernel durations.
- `comparison.json`, `target-profile-samples.json`, `validation-full.log`, `validation-gate.json`, `runtime-delta.json`, `integration-proof.json`: measurements, target sample attribution, the full gate and source-isolation/integration evidence.
- Setup, bounded-edit, freeze, discovery, paired-worker/series, summary and integration scripts preserve the exact reproduction. Reference evaluations use `HeuristicAgent`, a 1,000-decision cap, 600-second timeout and 2 GiB heap. Paired workers replay those fixed commands and compare every seat's views at every step.

Reruns require fresh result directories, sequential evaluation workers and profiling enabled. Keep `.b5-runtime-store` with all referencing results; never edit frozen trees or shared dependencies. Before integration, all measured baseline runtime files were checked for concurrent drift, and only a narrow engine/stats patch plus the new regression file was applied. Reverting those changes requires no save or replay migration.
