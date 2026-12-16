---
name: b5-performance-engineer
description: "Profile and optimize the Babylon 5 CCG canvas renderer, image memory, rules engine, match protocol and computer simulations. Use for frame drops, input latency, texture leaks, long matches, slow adjudication, high CPU or bot search costs; require measured before/after evidence."
---

# B5 performance engineer

Read [the project contract](references/project-contract.md) and [the measurement protocol](references/measurement-protocol.md). Establish a reproducible workload before proposing an optimization. For computer-player match evaluations and timeouts, follow the profiling and experiment-storage rules in `AGENTS.md`: profiling stays on, runs are sequential, each run keeps its CPU profiles, phase timings, memory samples, seeds, configuration and frozen-source provenance in its own fresh directory.

## Locate the bottleneck

Separate input-to-local-feedback, input-to-acknowledgment, command execution, projection/serialization, database commit, image decode, render CPU, GPU and bot search. Record hardware/browser/build, rules/content manifest, board size, cache state and sample count. Use percentile/frame-time distributions and memory retention, not an isolated FPS screenshot.

Classify load: startup, steady interaction, idle waiting, a complex resolution burst, large late-game table, repeated inspect/close, reconnect or multi-match bot evaluation. Keep a fixed baseline scenario and paired runs; change one cause at a time.

## Optimize the measured path

For canvas, consider visible-region culling, bounded multiresolution texture caches, incremental scene updates, cached stable text, batched draw state and render-on-demand. Budget decoded/GPU memory from pixels. Release listeners, render textures and ownership-correct resources on scene exit; do not destroy shared assets still in use.

For engine work, inspect repeated derived-value computation, invalidation, full-state copies, broad scans and legal-action combinatorics. Prefer indexed relationships and dependency-aware caches. Keep contributions dynamic at resolution and do not cache across a rules/instance generation boundary incorrectly. For the Rust kernel, measure against the previous Rust build on the same games and check that every decision is identical before claiming a speedup.

For protocol/persistence, measure per-recipient projection and payload size, event batching and snapshot intervals without weakening ordering, transactional durability or privacy. Never send privileged full state to save projection time.

For bots, bound depth/time/steps, use staged candidate generation and reusable immutable structures. Isolate simulations and sampling from the real hidden state and authoritative match randomness. Scheduling heavy search must not starve another match or the browser's input thread.

## Preserve behavior

Run the same semantic fixture/replay corpus before and after. Compare legal decisions, settled state and recipient views. Exercise cache invalidation after modifiers, source removal, replacement, control change and rules-profile selection. Retain deterministic or explicitly logged random behavior.

Do not remove rules checks, lower hidden-information guarantees, auto-pass real choices, cap real game entities, reduce font readability or truncate rules text to meet a benchmark. Do not add Web Workers, object pools, bitsets or custom rendering infrastructure without showing why the added complexity pays for itself.

Use the [performance report template](references/performance-report.md). Report measured improvement, measurement noise, new memory/latency tradeoffs, regression checks and rollback route. State targets as targets until measured on the declared devices. Avoid universal claims from one desktop or warm-cache run.
