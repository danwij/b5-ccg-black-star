# Card-surface batching and GPU-texture reuse

Measured on 12 November 2026 against `ce876301ad5c71b70e9537e4adc5d5afabe4f470`. Retain surface batching; reject inactive GPU-face retention. These are incremental improvements over the previous optimizations, not a comparison against the beginning of the chat.

## Selected implementation

Card edges and backs use Babylon regular instances, grouped by surface and rendering layer. Front artwork and outlines remain independent. Geometry, materials, texture resolution, shadows, animation and inspection quality remain intact. Instances preserve individual picking identities and transforms. Moving a card into an inspection/target layer replaces only its surface instances; hover copies use ordinary meshes and the existing full-resolution inspection material.

Separate frozen instancing materials share the original Texture objects. This avoids duplicating textures or mixing ordinary and instanced shader variants. The implementation adds a few source meshes/materials and instance buffers, but no additional inactive card-image cache. Scene disposal releases the sources. Babylon's [instance documentation](https://doc.babylonjs.com/features/featuresDeepDive/mesh/copies/instances) describes shared materials and support for picking and shadows; the installed engine source was also checked for source-owned rendering groups/materials.

## Workload and evidence

Evidence is retained under `.b5-experiments/surfaces-gpu-20261112/`. The editable workspace was created with `npm run experiment:workspace -- .b5-experiments/surfaces-gpu-20261112/validation --assets`; no historical checkout or recursive repository copy was used. Shared validation dependencies were reverified by the batch gate. Their content key is `b367b200a7a536168ac7599d767bb2b68b33b13f4e4278e104f50a2c235ea40b`.

The production browser harness uses the actual board, presentation cache, HUD and accessibility synchronization. Seed 11, turn 18: ten players, 259 authorized public cards, 40 attachments and ten conflicts. Full graphics, 1280 × 720 viewport, 1280 × 676 board, DPR 1. Chromium 157, RTX 5070 Ti, 20 logical CPUs and browser-reported 32 GiB memory. This is a desktop measurement, not an actual low-end-device measurement.

Each candidate was compared independently with the same baseline in a production bundle. Both alternatives and all nine opponents were warmed. Eight alternating ABBA/BAAB blocks per workload used six warmup and 36 measured updates, with two animation frames between updates. Idle blocks used 45 warmup and 180 measured frames. Captures ran sequentially: surfaces-a, gpu-a, surfaces-b, gpu-b. Each pooled update workload has 288 observations per alternative; idle has 1,440 measured frames per alternative. Frame work is CPU time spent rendering, not the refresh interval. Switch completion measures the awaited board update plus HUD/view preparation and accessibility synchronization. The two animation frames occur between updates and are excluded from that metric; it is not network acknowledgment latency.

All four captures have complete JS Self-Profiling traces (requested 5 ms, browser clamped to 16 ms), phase timings, heap/resource samples, configuration and raw distributions. Profile sample counts: 2,436 / 2,406 / 2,391 / 2,459 in capture order. Maximum long tasks were 266 / 275 / 232 / 228 ms. All captures passed the declared acceptance rule: no profile failure, runtime failure, visibility change, observation mutation or board-size change, and no long task of at least 1,000 ms. No timing capture was excluded or has a partial profile. No tests/builds overlapped captures.

`provenance.json` contains source, fixture, catalog and lock hashes. `benchmark-source/` preserves both original candidates, the exact baseline and harness; `verified-dist/` preserves the timed build. `selected-dist/` preserves the batching-only build. `selected-source-manifest.json` records source-map hashes; embedded source was checked against the archived/current sources. `analysis.json` and `analysis.log` retain per-run and pooled mean/p50/p95/p99 results. All result JSON files and rejected candidate evidence remain available.

## Surface batching results

Mean CPU frame work decreased in both repeated captures:

- Unchanged board: 2.557 → 2.238 ms, 12.5% less work.
- Tour through nine opponents: 4.752 → 3.769 ms, 20.7% less work.
- Revisit two opponents: 4.373 → 3.621 ms, 17.2% less work.
- Follow new observations: 4.484 → 3.730 ms, 16.8% less work.
- Idle: 1.841 → 1.588 ms, 13.7% less work. Idle p50/p95/p99: 1.8/2.7/3.3 → 1.5/2.3/2.5 ms.

Idle draw submissions fell from 246 to 94, a 61.8% reduction. Opponent-tour submissions averaged 288.6 → 96.4. Tour CPU frame p95/p99 decreased 10.1/12.7 → 7.7/10.5 ms; revisit p95/p99 was 9.0/10.6 → 7.4/10.7 ms, so not every tail percentile improved.

Mean switch completion was 3.806 → 3.793 ms unchanged, 16.024 → 15.537 ms touring, 14.927 → 14.040 ms revisiting, and 17.080 → 16.507 ms following observations. These represent approximately 0.4%, 3.0%, 5.9% and 3.4% less elapsed work respectively. GPU timer samples are retained as diagnostics, not the primary acceptance metric.

This reduces submission/CPU overhead and leaves more frame budget on slower CPUs. It does not demonstrate a 62% FPS increase, quantify a new minimum device specification, or guarantee the same improvement on integrated GPUs. A refresh-limited desktop may show the same FPS.

## Rejected GPU-texture retention

The independent candidate retained inactive uploaded faces with a conservative 32 MiB budget accounting for original canvas, upload canvas and estimated GPU mip pixels. The repeated two-opponent workload produced 864 measured cache hits per capture. Six inactive faces accounted for about 30 MB of estimated retained pixels; this is not a measured VRAM allocation.

Revisit completion improved 14.528 → 13.790 ms (5.1%), consistently across both repetitions. However, touring worsened 15.965 → 16.366 ms (2.5%), following observations was essentially neutral/slightly worse, and idle CPU frame work worsened 1.784 → 1.883 ms (5.5%). The added retention and uneven benefit do not justify shipping this candidate for memory-constrained slower devices. Its implementation and invalidation tests remain in the archived benchmark source, not production.

## Verification and limitations

The batching-only build passed repository type checking, a production build, and the validation-workspace batch gate: 298 tests across 54 files. Added real Babylon NullEngine coverage checks geometry and Texture-object sharing, no extra texture objects, independent instance transforms/identity/layers, ray picking after layer changes, preview mesh independence and geometry lifetime.

Internal-browser verification of the selected production build passed 78/78 batching checks, including 18 exact framebuffer comparisons, world matrices, damage badges, sampled screen-grid ray picks, layer transitions, concealed-face card backs and unchanged authorized observations. The independent preview suite passed 71/71 checks: all 40 attachment poses, original-renderer pixel equality at 768 × 1100 inspection resolution, separate 512-pixel board faces, hover/in-place inspection, stale cancellation, preview bounds, and 18 cached-versus-fresh framebuffer comparisons across camera/movement/inspection/pulsing/resizing scenarios.

All preliminary results are preserved. The first selected browser QA had 77/78 checks pass: its first framebuffer differed in 17,128 channels by at most five levels, while the other 17 comparisons matched. A subsequent warm run passed all 78 exactly without changing code. This is consistent with initial asset/render warmup, but that cause was not independently isolated. The earlier combined-candidate QA had two tiny differences of 29 channels by one level; one also appeared in the baseline repeat. No tolerances were weakened. The final preview suite was exact. An early combined-candidate test caught fractional retained-byte accounting; that rejected candidate was corrected and passed its 300-test gate before timing. A preliminary typecheck caught nullable test geometry; the corrected gates passed. Logs remain alongside the results.

No authoritative rules or network behavior changed; no computer-player match evaluations were run. Startup/cold-device latency, input-to-server acknowledgment, actual low-end hardware and long-match VRAM use were not measured. Rollback consists of restoring the prior board renderer and removing the new surface helper/tests; no data migration is involved.
