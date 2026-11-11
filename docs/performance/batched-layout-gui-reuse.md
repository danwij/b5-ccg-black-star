# Batched card layout and action GUI reuse

Both candidates are retained. They reduce live-update latency while preserving card geometry, full-resolution artwork, materials, lighting, shadows, text and interaction behavior. These are update-path improvements; the captures do not establish an FPS improvement or a result on slower hardware.

## Implementation

`createVisualCardPoseResolver` prepares card IDs, attachment lists, footprints, seat counts and table/conflict lists once per card-array/camera generation. Host and ordinary card poses are resolved lazily and reused within that generation. Inspector and legal-target poses still take priority. A new card array or camera frame invalidates the screen cache; disposal releases it. Existing per-card `layoutPose` work remains for each first root pose. Standalone placement-preview calls use a fresh resolver.

The action panel retains buttons whose IDs and labels are unchanged, refreshes enabled state and dimensions, disposes removed buttons and recreates changed labels to preserve decision styling. Text controls are retained and updated, and children are reordered only when needed. Callbacks still call the latest screen handler. Panel/mode replacement clears the context. The phone More sheet retains its dynamic tension-table rebuild. Retention is bounded by the current board and current action list, with no global cache or new texture allocation.

## Reproduction and provenance

Evidence is retained in `.b5-experiments/layout-gui-20261111/`, including the editable `validation/` workspace, `baseline-source/`, build output, source manifests, source maps, harness, timings, resource samples, complete JavaScript Self-Profiling traces and all excluded captures. No historical revision was checked out or restored. Baseline methods were compiled from the current source copied at commit `aff5bd4bd4460d038460c04627ce2242a91bc7b2`; candidate methods were toggled in the same warmed scene. `provenance.json` records fixture/catalog/lock/source hashes. `source-map-verification.json` verifies both candidate and both baseline modules against the retained source.

The workspace was created with `npm run experiment:workspace -- .b5-experiments/layout-gui-20261111/validation --assets`. Its shared dependency key is `b367b200a7a536168ac7599d767bb2b68b33b13f4e4278e104f50a2c235ea40b`; retain the referenced `.b5-runtime-store` dependencies with the evidence.

Workload: production-minified build, Babylon.js 9.32.0, warm full-quality artwork, synthetic turn-18 fixture, seed 11, ten players, 259 authorized public cards and 40 attachments. Browser Chromium 157, NVIDIA RTX 5070 Ti, 20 logical CPUs, reported device memory 32 GiB, viewport 1280×720, board 1280×676, DPR 1. The board renders roughly 78–81 card nodes as opponents change. This is a local renderer benchmark; it does not measure network acknowledgments or authoritative rules computation.

Each independent candidate has two sequential captures. Each capture runs unchanged-board and opponent-switch workloads with eight ABBA/BAAB blocks, six warmup updates and 36 measured real `updateLive` calls per block, separated by two animation frames. This yields 288 updates per alternative/workload across the two captures. Profiling remained enabled (requested 5 ms, browser-clamped 16 ms). The harness also records update feedback/completion, frame work, GPU queries, long tasks, resource checkpoints, authorized-observation identity and visibility events. Builds and tests did not overlap timing captures. Other work on the host was permitted, so absolute timings vary considerably between captures.

Layout captures use the menu hidden; GUI captures use the command menu enabled. These results are separate populations and their percentages must not be added.

## Measured results

Batched layout, menu hidden:

- Unchanged-board update completion: mean 8.89 → 7.29 ms (18.0% lower); pooled p50/p95/p99 8.2/13.7/15.6 → 6.9/10.7/12.5 ms.
- Opponent-switch completion: mean 20.33 → 18.91 ms (7.0% lower); pooled p50/p95/p99 17.5/41.0/70.3 → 16.1/38.6/56.0 ms.
- Mean `poseOf` duration fell about 49% for unchanged boards and 47% for switches. Both independent repeats improved completion latency.
- Mean frame work: 3.43 → 3.37 ms unchanged, 5.58 → 5.19 ms switching. This is insufficient evidence for a general frame-rate claim.

GUI reuse, command menu enabled:

- Unchanged-board completion: mean 14.55 → 13.51 ms (7.1% lower); pooled p50/p95/p99 15.0/23.3/35.8 → 13.4/21.7/32.7 ms. Both repeats improved.
- Mean `syncLiveControls`: 1.73 → 0.60 ms (65.5% lower). Measured `makeButton` calls: 12,096 → 0 for unchanged updates.
- Opponent-switch completion: 38.18 → 37.30 ms pooled, but repeats disagree about the direction. No reliable opponent-switch gain is claimed for GUI reuse. Button creations fell from 12,096 to 576 because two changing labels are correctly rebuilt per update.
- Mean unchanged-board frame work was 5.73 → 5.84 ms, reinforcing that this is an update-latency result.

The analysis excludes an entire capture if its maximum main-thread long task is at least 1,000 ms, or if profiling fails, visibility changes, observation changes or board dimensions change. `combined-a` (5,217 ms maximum stall) and `combined-b` (1,076 ms) are retained but excluded under the same criterion used for individual captures. `combined-c` qualifies (835 ms) but remains noisy and has only one repeat: its medians support the combined implementation, while its inflated baseline mean and worse opponent tail prevent a headline combined percentage. Do not interpret the sum of individual improvements as a total gain.

## Validation

The isolated `test:batch` gate passed 94 tests across 24 files, including exact comparison with the retained original layout over board changes, nested attachments, rotation, removal, reassigned seats, conflict/event areas and camera/aspect combinations; cache invalidation; action identity, disabled state, label replacement, ordering, removal, callbacks, panel replacement and phone header updates. Client TypeScript checking passed. Final gate evidence is `validation/.test-results/2026-11-11T19-53-54-287Z-batch-15544/summary.json`.

The final production build completed successfully (`acceptance-build-retry.log`). Its source maps match all four candidate/reference renderer modules exactly after newline normalization (`final-source-map-verification.json`). `final-source/` and `final-manifest.json` preserve tested sources and build hashes. The initial acceptance build failed to create its output assets directory under the sandbox; rerunning the same command with authorized filesystem access completed. This did not affect the timing build or captures.

Final browser parity evidence is `results/parity-qa-acceptance-qa-1794427324448.json`: 48 of 49 strict checks pass, including exact framebuffer pixels in all 12 cases, exact card transforms/outlines/picking, and rendered GUI properties and measurements across three cameras, changed labels, disabled actions, ordering/removal, open desktop drawer and phone sheets. The remaining check compares hidden action-panel TextBlocks while the Hand sheet is open: the reference retains the prior measured heights/rectangles, while freshly created candidate controls retain their initial unlaid-out heights/zero rectangles. `fitControlPanel` hides `controlScroll` on the Hand sheet; returning to Actions lays out both identically. This is disclosed as a hidden-control measurement difference, with identical visible Hand pixels. `baseline-board.png` and `candidate-board.png` retain the medium-camera framebuffer comparison.

Earlier runs are preserved: a collapsed phone drawer compared the same sort of stale hidden measurements against fresh unlaid-out controls; the final fixture opens each phone drawer before comparing rendered geometry. Full-resolution preview QA (`results/preview-qa-preview-qa-1794426451019.json`) passes 70 of 71 strict checks, including full-resolution 768×1100 golden previews, all 40 attachments, cancellation and texture budgets. One pulsing-outline comparison differs in three color channels by one level with no changed controls. Small one-level framebuffer differences also occur in unchanged baseline repeats. These earlier results are not described as bit-identical output.

The final combined follow-and-inspect run (`results/final-follow-1794427375038.json`) completed without errors, visibility changes or authorized-observation changes, with a finalized 1,034-sample profile and maximum long task of 490 ms. It covers 18 initial and 72 warm opponent updates, 32 overlay transitions and six seconds idle. It is a functional/resource smoke run, not another paired estimate of improvement. Resource samples retain cache budgets and scene counts for inspection; JavaScript heap is not a post-GC retained-memory measurement.

To rerun from the retained workspace, use `PROFILE_BUILD=<fresh-label> npm run build --workspace @b5/client -- --config vite.production-profile.config.ts`, then `PROFILE_SERVE=<fresh-label> PROFILE_PORT=<free-port> node tools/testing/serve-production-profile.mjs` (set environment variables using the host shell). Open `canvas-profile.html?label=<fresh-run>&paired=layout` for layout, or `canvas-profile.html?label=<fresh-run>&menu=on&paired=gui` for GUI. Preserve the new result files and rerun `analyze.py`. The UI buttons run preview and layout/GUI parity checks. Do not overlap timing captures with builds, tests or another evaluation batch.

Rollback: remove the generation-scoped layout resolver/cache and restore the action-list rebuild from `baseline-source/`. No data, protocol or rules migration is involved.
