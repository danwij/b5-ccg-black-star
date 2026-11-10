# Stationary transform and influence-counter experiment

2026-11-10. Implemented freezing for resting cards and fixed table geometry. Cards thaw before any pose change; moving cards and pulsing preview borders remain dynamic. Preview clones explicitly thaw. Influence-counter caching was benchmarked and rejected because it did not improve overall CPU frame time.

## Evidence and reproduction

Retained experiment: `.b5-experiments/stationary-transforms-counters-20261110/`. Created with `npm run experiment:workspace -- .b5-experiments/stationary-transforms-counters-20261110/validation --assets`. Baseline commit: `6d71e359`. Original client source hashes, seed 11, fixture/catalog hashes are in `provenance.json`. The editable workspace retains its dependency-store reference. Preserve the experiment and referenced `.b5-runtime-store` together.

The production-minified benchmark uses the real ten-player turn-18 board (259 observation cards), full graphics, warm artwork, 1308 x 840 render size, DPR 1, Chromium 157, Windows, NVIDIA RTX 5070 Ti. Device details are embedded in every capture. No physical slow-computer measurements were available.

`verified-dist` retains both experimental implementations. Experiment-only build instrumentation toggles transform freezing; counter caching toggles only the fixed ship models. The rotating station remains uncached. `source-map-verification.json` confirms exact normalized source content for all three relevant benchmark modules. `benchmarked-source` preserves candidate and harness inputs; `accepted-source-manifest.json` identifies the final transform-only source. No experiment toggles are in shipped source.

To reproduce, inside `validation`, build with `$env:PROFILE_BUILD='verified'; npm run build --workspace @b5/client -- --config vite.production-profile.config.ts`, serve with `$env:PROFILE_SERVE='verified'; $env:PROFILE_PORT='5235'; node tools/testing/serve-production-profile.mjs`, then open `/canvas-profile.html?label=<fresh-label>&paired=transforms` (add `display=models` for models), or `paired=cache&display=models&transforms=off` with the retained benchmark source. Use a fresh result directory for reruns; do not overwrite original evidence.

Captures ran sequentially with JS Self-Profiling enabled (requested 5 ms, browser-clamped 16 ms), GPU timer queries, long tasks, per-phase timing, heap/resource checkpoints and visibility records. Each comparison alternates ABBA then BAAB in one warmed scene, with 60 warmup and 180 sampled frames per block. Each workload contributes 720 frames per alternative per capture. Motion uses actual card tweens while other cards rest. `analyze.py` produces `analysis.json`, including individual runs and percentile distributions; displays are never pooled together.

## Results

- Default plaques, two transform captures (1,440 frames per alternative/workload): mean CPU frame time at idle **3.810 → 3.619 ms (5.0% lower)**; during card motion **4.604 → 4.018 ms (12.7% lower)**. Idle p95/p99 **5.7/7.0 → 5.5/6.7 ms**; motion p95/p99 **7.1/8.9 → 5.9/6.9 ms**. Both repeats improved independently.
- Additional model-display transform capture: idle **1.953 → 1.759 ms**, motion **2.108 → 1.941 ms**. This is one supporting capture; absolute times varied substantially between captures, so compare paired blocks, not displays.
- Counter caching, two model-display captures: idle **3.512 → 3.567 ms**, motion **3.703 → 3.776 ms**. The measured placement path saved roughly 0.006–0.010 ms per frame across three counters, below an overall-frame benefit. The cache and invalidation complexity were removed from production.
- Default-display GPU means did not improve: idle **2.775 → 2.794 ms**, motion **2.739 → 2.862 ms**. Frame cadence remained display paced. These results support a CPU-work reduction, not a universal FPS or GPU-speed claim.
- All five timing captures finalized CPU profiles without errors or hidden-page events. Raw profiles, phase timings, memory samples, seeds and full configuration remain in `results/`. No timing capture overlapped a build, test suite or another capture.

## Behavior and quality

Babylon recommends freezing world matrices for stationary meshes and unfreezing before position/rotation/scale changes: [official documentation](https://doc.babylonjs.com/features/featuresDeepDive/scene/optimize_your_scene/#reducing-world-matrices-computation). This implementation follows that lifecycle in parent-to-child order. Active mesh selection and picking bounds remain enabled. Rotating systems, ship animation and billboards remain dynamic. Resolution, textures, materials, lighting, shadows and animation duration are unchanged.

The retained framebuffer checks compare nonblank full-board renders, every card matrix, influence-counter output and picking across all camera presets, card-motion samples, station rotations, counter values, resize, side inspection and 3D inspection. Geometry and picking matched exactly. Strict byte comparisons retain tiny differences (at most 22 color channels by 1 level in the final transform-only matrix); unchanged baseline repeat renders also exhibit similar one-level differences. This is not a claim of bit-identical GPU output.

The transform-only gate passes **78 tests in 20 files**, including card-matrix probes for owner:280 and owner:566, movement/picking, preview outlines, shadows, viewport changes, damage-layout caching, menus and inspection textures. See `accepted-validation.log` and the workspace timing report. An earlier experimental cache suite passed 80 tests; it is retained separately.

Full typecheck has three pre-existing applied-opposition errors. `typecheck-comparison.json` records the identical baseline and candidate errors. No new client errors were found. The final production-profile build passes. `accepted-source-map-verification.json` confirms exact source content. Final transform-only QA retained 83 checks: all geometry/picking checks matched, with four strict framebuffer comparisons differing only by 1 color level (three also reproduced in unchanged baseline repeats). The full-preview suite retained 71 checks, including all 40 attachment poses and full-resolution 768 x 1100 preview textures; three strict pixel comparisons differ by only 1 level and no badge-control geometry differs. `accepted-follow` completed 90 opponent-follow switches, 32 overlay transitions and idle sampling, with an unchanged observation and a finalized CPU profile; no capture errors or background events. These are visual/behavior checks, not a claim that every strict byte-equality assertion passed.

## Tradeoffs and limits

Freezing adds a small helper and thaw/refreeze calls at pose boundaries; it does not introduce a retained geometry or texture cache. Raw heap and scene/resource samples are retained; no retained-memory improvement is claimed. Input-to-acknowledgment, server adjudication, cold startup, hardware-throttled input latency and long-match memory were not measured in this experiment. Gameplay/hidden-information code was not changed.

Rollback: revert the stationary-transform helper, its regression test and its call sites in `table-preview-screen.ts`. Keep counter placement as originally implemented. New transform mutations must thaw affected parent/children before editing and freeze only after the complete settled pose is applied.
