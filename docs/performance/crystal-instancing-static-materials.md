# Crystal instancing and static-material freezing — 2026-11-10

Both optimizations are retained. Freezing fixed card/table materials reduces CPU render work. Instancing memory crystals reduces draw submissions and measured GPU time while preserving geometry, spending/readiness colors, shimmer and movement.

The benchmark also exposed a desktop layout regression: when the optional command menu was absent, `fitControlPanel` returned before sizing the public status widget. Its default full-canvas background obscured the board. Public status layout now runs independently of command controls, including authoritative updates. Menu permissions remain unchanged. This correction is shared by both sides of every accepted comparison.

## Implementation

- Crystals use at most three invisible source meshes, one per existing material, sharing one geometry. A material change replaces that token's instance while preserving its displayed transform and animation record. Source meshes, instances and materials have explicit cleanup. Label meshes and their picking behavior retain their original implementation.
- Fixed front/back/edge/outline and table surface/border/divider materials are frozen after configuration. Repeated setup does not refreeze an already frozen material. Mesh transforms and texture pixel uploads remain live. Shimmering crystal materials, inspection materials and changing destination materials are excluded.
- The public status panel gets its own layout helper and a no-command-menu regression test.

No artwork, texture dimensions/filtering, mesh detail, shadow settings, animation rate, text content, recipient observation or game rules were reduced.

## Retained experiment

`.b5-experiments/crystals-materials-20261110/` retains the editable `validation/` workspace, original and corrected baseline source, candidate inputs, builds, raw CPU profiles/timings/resource samples, fixture/catalog hashes, source maps, screenshots and build/test logs. The workspace was created with `experiment:workspace --assets`. Keep its referenced `.b5-runtime-store/validation-dependencies` tree. No computer-player match evaluation was run.

Base commit: `253827ed`. The seed-11 turn-18 synthetic stress fixture has ten factions, 259 public cards, 40 attachments, ten conflicts and seven local hand cards. It follows legal setup but is not a naturally played replay; synthetic conflicts can use fallback artwork. The existing fixture/catalog inputs were reused byte-for-byte and their hashes are recorded in `provenance.json`.

The harness runs the real production-minified TablePreviewScreen, MultiplayerHud, liveMatchView and matching non-social accessibility synchronization using an authorized observation. It excludes server/network latency, bot thinking and the main application shell/chat/tutorial. Hardware is recorded in `hardware.json`: i7-12700KF, RTX 5070 Ti, Windows, internal Chromium 157, ANGLE/D3D11 WebGL2, DPR 1. Accepted captures use a 1308×1244 viewport and 1308×1200 board. No CPU throttling or physical slower-device test was performed.

All timing captures enabled JS Self-Profiling (requested 5 ms, browser-clamped to 16 ms), long-task observations, phase timings, resource samples and WebGL GPU timer queries. All 14 CPU profiles finalized; none is missing or partial. Seven exploratory profiles precede the layout correction and are excluded from acceptance. Their blank-panel output and misleading exact-pixel comparisons are retained, not counted as visual validation. Accepted evidence comprises six paired captures and one final opponent-follow capture. Timing batches were sequential, with builds/tests paused and no visibility changes.

`visible-source/`, `promoted-source.json` and the validation manifest retain source/dependency/build provenance. The crystal candidate matches its embedded source-map content. Two experiment-transformed modules (`table-preview-screen.ts` and `static-material.ts`) lack original source mappings because the Vite selectors return transformed code without maps; their exact inputs and compiled CPU stacks are retained. This mapping limitation does not mean their CPU profiles are partial.

## Accepted measurements

Each candidate is tested twice in a fresh page. Within each page, eight blocks alternate baseline/candidate/candidate/baseline, then candidate/baseline/baseline/candidate, separately for idle and resource movement. Each block has 60 warmup and 180 measured frames: 1,440 measured frames per mode/workload across two captures. Resource changes exercise spending, temporary influence and existing crystal movement. Raw samples are pooled using floor((n−1)×percentile), rather than averaging percentiles.

The material-only comparison toggles freezing on the original crystal implementation. Instance and combined comparisons retain two alternative crystal sets with exactly one enabled, plus the disabled original. That disabled scene-object overhead is constant within each comparison. Their absolute CPU times should not be compared with the material-only test or presented as ordinary fresh-page production frame times.

- **Freezing alone:** idle mean CPU frame time 3.824 → 3.301 ms (13.7% lower); resource movement 3.613 → 3.180 ms (12.0% lower). Individual reductions are 12.9–14.5% idle and 9.4–14.5% during movement.
- **Instancing alone:** idle CPU mean is essentially unchanged (4.437 → 4.466 ms); resource movement 4.615 → 4.480 ms. GPU mean falls 3.057 → 2.899 ms idle (5.2%) and 3.137 → 2.750 ms during movement (12.3%). Crystal update mean falls about 1.077 → 0.738 ms in the 48 sampled resource changes per mode. Draw submissions fall consistently from 273 to 246 idle, and from a 275 mean to 246.33 during resource changes.
- **Combined:** idle CPU mean 4.364 → 3.838 ms (12.1% lower); movement 4.732 → 3.963 ms (16.3% lower). Both repetitions improve: 11.6/12.5% idle and 16.5/16.1% movement. GPU mean falls 3.018 → 2.584 ms idle (14.4%) and 3.188 → 2.669 ms during movement (16.3%).
- Combined CPU p50 is 4.2 → 3.6 ms idle and 4.6 → 3.8 ms during movement. Idle p95/p99 worsen from 6.2/9.9 to 6.7/10.6 ms; movement p95 improves 7.0 → 6.1 ms while p99 changes 9.7 → 10.0 ms. No consistent tail-latency or FPS improvement is claimed.

GPU results are asynchronous diagnostic samples and may repeat prior completed readings; they are not guaranteed independent per-frame measurements. Display callback cadence remains noisy and often refresh-limited. Seven earlier fresh-page captures also showed substantial timing drift, reinforcing the use of alternating blocks. These results support lower mean CPU/GPU work on this workstation, not a universal device or battery-life guarantee.

Instancing adds up to three source mesh objects but replaces the initial 29 separate crystal geometries with one shared geometry. The instance geometry count stays bounded during resource changes. Existing image-cache budgets are unchanged. Raw resource/heap samples are retained; geometry counts and texture allocation estimates are not measurements of total browser RAM or driver VRAM.

## Visual and regression validation

The visible-board direct QA passes all 35 checks. All 15 full-frame comparisons have zero differing RGBA channels across low/medium/high cameras, sampled crystal movement and moved cards. Crystal positions, world matrices, vertices, normals and material states match the original implementation. Nonblank-frame checks record over 127,000 distinct colors, and saved baseline/instanced board PNGs provide visual evidence. Dynamic crystal materials remain unfrozen.

The final combined build completes the original opponent-follow workload with a finalized CPU profile and unchanged authorized observation. Subsequent preview/attachment QA passes all 71 checks, including all 40 attachment poses, full-resolution 768×1100 side/3D/in-place previews, byte-identical enlarged card text, stale-preview cancellation, bounded caches and 18 damage-layout framebuffer comparisons.

Typecheck passes. The dependency-verified workspace `test:batch` gate passes 85 tests in 20 files, including focused owner:280/566 rule fixtures, crystal geometry/state/animation/cleanup, command-menu permissions, status layout without a menu, picking, shadow invalidation, phone/replay viewports and inspection caches. The retained summary is `validation/.test-results/2026-11-10T18-14-07-651Z-batch-52736/summary.json`.

## Reproduction and rollback

In the retained validation workspace, set `PROFILE_BUILD` to a fresh label and run `npm run build -w @b5/client -- --config vite.production-profile.config.ts`. Set `PROFILE_SERVE` to that label and `PROFILE_PORT` to an unused port, then run `node tools/testing/serve-production-profile.mjs` with access to the dependency junctions. The server binds IPv4 loopback and supplies `Document-Policy: js-profiling`.

Open `http://127.0.0.1:<port>/canvas-profile.html?label=<fresh-label>&instances=off&freeze=off&paired=freeze` for the material-only comparison; replace `paired=freeze` with `paired=instances` or `paired=combined` for the others. Keep the page visible until Completed. Never run timing batches concurrently. For the final follow workload use `instances=on&freeze=on&autorun=1`; use the two development QA buttons for pixel/geometry and preview/attachment checks. Results save automatically with unique timestamps. The selectors are experiment-only and are not included in product code.

From the repository root, run `python -X utf8 .b5-experiments/crystals-materials-20261110/analyze.py` to regenerate per-capture and paired distributions. `accepted-summary.json` also retains the pooled acceptance measurements and profile-completeness ledger. Interrupted builds, a wrong-directory build log and superseded exploratory results remain in the experiment directory.

Rollback restores the prior crystal class/tests and removes calls to `freezeStaticTableMaterial` plus that helper. The independent status-panel correction and its regression test should remain so hiding the command menu does not obscure the board.
