# Measurement protocol

## Declare the experiment

Record commit/build mode, installed dependency versions, rules/card manifests, seed/recorded scenario, hardware, browser, viewport and device-pixel ratio. Compare the same scenario before/after with warmup and a declared cold/warm asset state. Randomize or alternate run order when environmental drift matters.

Measure the path the user experiences: input feedback, acknowledgment, server execution/commit, rendering and image decoding. Distinguish main-thread time, GPU work, network wait and human decision wait. Use frame-time and latency percentiles plus distribution/sample count; do not average percentiles across runs as though that were a pooled percentile.

## Representative workloads

- Cold first load and first full-resolution inspection.
- Typical two-player and dense five-player board.
- Late-game attachment/token/active-conflict workload from real fixtures.
- Repeated card inspection/scene transitions to detect retained resources.
- Idle waiting and background/resume.
- Complex conflict/aftermath chain and reconnect snapshot.
- Many concurrent matches and bounded bot simulation bursts.

## Memory and resource ownership

Account for decoded pixels, GPU textures, offscreen targets, text caches, event listeners, replay views and speculative states. Use a bounded cache with explicit ownership/ref-count policy where shared assets need it. Estimate memory before loading; compressed image bytes do not measure GPU cost.

## Correctness checks

Run paired authoritative replays with identical outcomes/projections. Verify invalidation after card generation changes, source/target departure, modifier expiry, ownership/control change, ruleset changes and hidden-information updates. Do not cache a secret-sensitive action descriptor globally.

## Reporting

Report medians/tails, environment, data, noise and tradeoffs. Label a benchmark target separately from an achieved result. If only a synthetic benchmark improves, do not claim the real interactive path improved. Keep the baseline and repeatable reproduction in the repository.
