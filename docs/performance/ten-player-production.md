# Dense ten-player production renderer profile — 2026-11-09

A ten-faction late-game stress position exposes repeated text-fitting work when Follow active player cycles through all nine opponents. Keeping the existing real-metric fit as bounded scalar data reduced pooled warmed switch-settlement p95 by about 20%, without increasing face resolution or the pixel-cache budget. Hovering/clicking the compact initiative strip is already inexpensive and does not rebuild or resize the board.

The retained run is `.b5-experiments/ten-player-production-profile-20261109`. `REPRODUCE.md` contains commands; `performance-report.json` has pooled distributions, `analysis.json` has source-mapped sampled JS stacks, and `results/*.json` retains every raw profile, timing sample, memory checkpoint, configuration and visibility event. Builds and source maps, fixture provenance, source/build SHA-256 manifests, failed command logs and the rejected experiment remain alongside them.

Workload and limits:

- Base commit `3ff1ee1f80b4307ed8e34d46c54c8e4670a6207c`; editable validation workspace created with `experiment:workspace --assets`, with shared dependencies verified by `test:batch`.
- Seed 11, turn 18, ten factions across all five races, 259 public card instances, 40 attachments, ten conflicts and seven local hand cards. Real engine setup/declaration commands precede an explicitly materialized dense board. This is a reproducible stress fixture, not a claim that a complete match naturally reached this position. Some synthetic fixture conflicts have fallback artwork.
- Real production-minified TablePreviewScreen, MultiplayerHud, liveMatchView, authorized recipient observation and matching non-social accessibility synchronization. Full graphics. Active-seat follow behavior is driven locally; this does not measure network acknowledgment, server adjudication, bot thinking or the main shell/chat/tutorial.
- i7-12700KF (12 cores, 20 logical), RTX 5070 Ti, driver 32.0.16.1088, Windows, internal Chromium 157, WebGL2/D3D11, 1267×1244 viewport, 1267×1200 board, DPR 1. Desktop-specific results, not mobile performance guarantees.
- Two sequential baseline and two final repetitions, fresh pages. Each performs 18 cold switches, 36 warmed collapsed switches, 36 warmed expanded switches, 32 alternating hover/click transitions and 2.5 seconds idle. Builds/tests did not run during captures. Browser remained visible, no visibility-change events; median idle callback interval ~8.3 ms, so these are foreground captures.
- JS Self-Profiling was enabled in every capture (requested 5 ms, browser clamps to 16 ms). Every profile finalized; none is missing or partial. Long-task and WebGL timer-query observations are retained. Sampling and instrumented wrapper overhead are included in both sides. Callback intervals are not CPU render duration or GPU presentation latency; next-animation-callback latency is not measured display latency.

Pooled results, using floor((n−1) × percentile) on raw samples:

- Warmed follow switch, collapsed: p95 116.2 → 93.3 ms; p99 138.9 → 98.9 ms (72 baseline / 72 candidate samples).
- Warmed follow switch, expanded: p95 117.6 → 95.7 ms; p99 121.3 → 103.0 ms (72 baseline / 72 candidate samples).
- Frame interval during collapsed follow: p95 51.3 → 44.7 ms; p99 73.9 → 61.4 ms (1390 baseline / 1398 candidate samples).
- Frame interval during expanded follow: p95 48.5 → 38.8 ms; p99 69.9 → 56.7 ms (1424 baseline / 1407 candidate samples).
- Overlay event handler: p95 3.9 → 4.1 ms; p99 4.6 → 4.5 ms (64 baseline / 64 candidate samples).
- Overlay input to next animation callback: p95 10.1 → 9.8 ms; p99 10.7 → 10.3 ms (64 baseline / 64 candidate samples).

The final runs individually measured collapsed switch p95 95.4 / 86.8 ms and expanded 99.0 / 85.9 ms; baseline runs measured 111.9 / 117.5 and 106.2 / 118.4 ms. Report the range as well as the pool. GPU frame timer p95 stayed around 6.7–7.1 ms during follow; this change targets CPU text preparation rather than GPU rendering.

CPU evidence and change:

The original inactive face cache has zero hits over a complete nine-opponent cycle in this workload: 79 retained 768×1100 canvases cannot hold the working set. Recomposition repeatedly visits Pixi CanvasTextMetrics and CanvasBatchAdaptor. Source-mapped sampled JS stacks are retained, rather than treating FPS as attribution. The kept change caches the final real-measured body/flavor font sizes in a 512-entry LRU keyed by text, geometry and font constraints. Font loading completion/failure clears it. The original growth/shrink sequence still runs on misses; hits apply the exact same final sizes once. No Pixi objects or pixels are retained by this cache.

Memory and overlay checks:

The original 256 MiB inactive pixel cap remains. At the settled checkpoint both builds retain 79 inactive faces / 254.6 MiB, 69 active canvases / 222.4 MiB, and 82 scene textures estimated at 326.9 MiB (size × RGBA × mipmap factor, not measured driver VRAM). Heap samples are coarse and GC-dependent, roughly 60–77 MiB at the retained final checkpoints; they exclude canvas backing storage. Meshes/materials/textures do not accumulate across the repeated cycles. All 64 final hover/click transitions kept the 44 px reserved header, 1267×1200 board, zero resize events and identical scene/node/material/texture counts. Expansion paints only the separate HUD canvas. It has no meaningful measured regression: handler p95 3.9 → 4.1 ms, callback latency 10.1 → 9.8 ms, frame interval p95 unchanged at 9.7 ms.

A bounded PNG secondary cache was trialed and rejected. Its single exploratory capture (`candidate-a`, build `candidate`) measured switch p95 218.3 ms collapsed / 239.7 ms expanded, despite some smoother callback intervals. The lossless encoding/decode queue was more expensive than the text work it saved and the 64 MiB encoded tier also filled. Its build, source, test work and full profile are retained for audit; none of that code is promoted. Existing artwork formats remain unchanged.

Validation and remaining work:

`npm run typecheck` passed in the validation workspace. `test:batch` passed 87 tests across 16 files, including focused owner:280/566 rule fixtures, multiplayer HUD, projected board presentation, texture yielding, pixel cache, and the new fit reuse/invalidation/overflow/LRU checks. Every profile retained a byte-equivalent recipient observation before/after; no rules or hidden-information paths changed. Final source matches the measured production source maps modulo preserved line endings. Expanded/collapsed initiative and the dense board were visually checked in the internal browser; `expanded-turn-order.jpg` is the saved evidence.

This reduces the CPU cost; it does not remove ten-player cache churn. Warmed switch callback intervals still reach p95 38.8–44.7 ms and cold first visits include image loading. The next substantial optimization would need to reduce repeated full-face rasterization/upload while preserving readable inspections and a bounded memory budget. Do not interpret the result as uninterrupted 60/120 fps during every switch. Reverting the card-view integration and removing the two new measured-fit files restores the prior behavior.
