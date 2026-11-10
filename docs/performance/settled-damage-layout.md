# Reusing settled damage-badge layouts — 2026-11-10

The full-quality 3D board now reuses damage-badge layouts while cards and their inputs are unchanged. Previously it rescanned the table, forced hierarchy bounds calculations, projected each damaged card's corners and rebuilt badge text on every frame. Card poses and camera changes invalidate the cache; authoritative view/state changes, viewport dimensions and hover transitions also participate in its key. Hovered cards continue to update every frame, preserving moving copies and pulsing outlines. Clearing the controls clears the cache.

This changes CPU work only. Artwork, texture sizes/filtering, geometry, shadows, fonts, badges, animation cadence and recipient observations retain their existing behavior. The cache is one metadata record; it adds no image cache or render target.

## Retained experiment and scope

`.b5-experiments/full-quality-board-20261110/run/` contains the editable `validation/` workspace created with `experiment:workspace --assets`, baseline source, source/build manifests, production source maps, CPU profiles, timing samples, memory checkpoints, test/build logs, QA results and analysis. Keep its referenced `.b5-runtime-store/validation-dependencies` tree. No computer-player match evaluation was performed.

Base commit: `41b7c11cd9152650f38d20ac951a91f1c5c2c778`. The existing seed-11 turn-18 fixture has ten factions, 259 public cards, 40 attachments, ten conflicts and seven hand cards. It is a synthesized stress position following legal setup, not a naturally played replay; some synthetic conflicts use fallback artwork. Fixture and catalog inputs were reused byte-for-byte from the earlier cold-frame experiment and their hashes are retained.

The harness runs the real production-minified TablePreviewScreen, MultiplayerHud, liveMatchView and matching non-social accessibility synchronization using an authorized observation. It does not measure server adjudication, network acknowledgment, bot thinking or the main application shell/chat/tutorial. Test hardware: i7-12700KF, RTX 5070 Ti, Windows, internal Chromium 157, ANGLE/D3D11 WebGL2, 1280×720 viewport, 1280×676 board, DPR 1, full graphics. No CPU throttling was used and physical slower devices were not measured.

Every timing capture enabled JS Self-Profiling (requested 5 ms, browser-clamped to 16 ms), long-task observations, phase timing, resource samples and GPU timer queries. All seven CPU profiles finalized without errors or partial profiles. GPU readings can repeat asynchronous results and are diagnostic. Captures ran sequentially, with builds/tests paused and no visibility changes.

## Measurements

Three baseline and two candidate fresh-page follow captures retain the original 18 initial, 36 warmed collapsed, 36 warmed expanded opponent switches, 32 overlay transitions and six seconds idle. CPU sampling corroborated the damage layout/projection path. Original idle badge layout averaged about 0.30 ms per frame. Whole-frame and switch timings varied across these captures; they do not establish a consistent switch or FPS improvement.

Two additional fresh-page captures isolate the steady-frame effect within the same warmed real board. Each alternates uncached/cached/cached/uncached, then cached/uncached/uncached/cached blocks. Each block has 60 warmup and 240 measured frames. Uncached blocks clear only the candidate's damage-layout cache before each frame, executing the original layout work with the same small cache-check overhead. All animations remain enabled. The initial opponent displays seven damaged cards. This isolates the cache effect; it is not a second historical executable baseline.

Pooled raw samples, using floor((n−1)×percentile), 1,920 frames per mode:

- Damage layout mean: 0.261 → 0.0034 ms, removing about 0.258 ms of repeated work per frame. The cached blocks perform zero card-bounds projections, versus 13,440 in uncached blocks.
- Full CPU frame mean: 2.771 → 2.455 ms, approximately 11% lower. Individual capture means improved 7.7% and 15.4%; other scene-render variation contributes to that range.
- Full CPU frame p50: 2.7 → 2.3 ms; p95: 3.9 → 3.7 ms; p99: 4.6 → 4.7 ms. No consistent tail-latency improvement is claimed.
- Display callback interval p50 remained 8.3 ms; p95 was 9.6 → 9.7 ms. No measured FPS improvement on this refresh-limited desktop.
- GPU p95: 4.52 → 4.46 ms, overlapping variation; no GPU speedup claim. Draw submissions remain 273 in both modes.

Scene resource counts stay at 375 meshes, 95 materials and 79 textures through every paired block. Active canvas pixels remain 100,579,328 bytes and estimated texture pixels/mipmaps about 150.8 MB. These are separate allocation estimates, not measured total RAM/driver VRAM. Sampled JS heap varies roughly 54–94 MB with GC; no heap reduction is claimed.

## Validation

The dependency-verified validation workspace passed typecheck and `test:batch`: 103 tests across 18 files, including focused owner:280/566 engine fixtures and damage layout, shadow invalidation, picking, phone/replay viewports, screen projection, inspection caches and authoritative presentation.

Browser QA verifies all 40 attachment poses, 768×1100 previews in side/3D/in-place modes, pointer-away inspection preservation, stale-request cancellation, bounded inspection storage and unchanged authorized observation. The enlarged Alfred Bester preview matches a fresh original-resolution render in every RGBA byte.

Final QA (`qa-summary.json`) confirms identical badge coordinates, dimensions, text and font sizes in all 18 scenarios, including all three cameras, sampled movement, inspector visibility, side/3D hover and pulsing outlines, and resizing. All framebuffers have the expected full-size RGBA length. Fifteen of 18 full-frame comparisons are byte-identical; the remaining three differ in 17–24 color channels by one level (movement, inspect-hide and settled-hover). All other 53 browser checks pass. Exact full-frame pixel identity is not claimed; visual review found no loss of readability or effects. These rendering differences are retained and disclosed, not treated as exact-pixel passes. Earlier raw captures are preserved: one stopped at 35 channel differences of one level after a camera change; a diagnostic pass found identical badge coordinates/text/font sizes in all 18 cases, while consecutive uncached renders also showed small one-level differences. These initial differences must not be described as an exact-pixel pass.

## Reproduction and rollback

In the retained validation workspace, set `PROFILE_BUILD` to a fresh build label and run `npm run build -w @b5/client -- --config vite.production-profile.config.ts`. Set `PROFILE_SERVE` to that label and `PROFILE_PORT` to an unused loopback port, then run `node tools/testing/serve-production-profile.mjs` with access to the workspace junctions. The server binds IPv4 loopback and supplies the js-profiling Document-Policy header.

Open `http://127.0.0.1:<port>/canvas-profile.html?label=<fresh-label>&steady=1` for paired steady frames, or use `&autorun=1` for the original opponent-follow workload. Keep the page visible until Completed and do not run timing batches concurrently. Use the **Validate pixels and previews** control for browser QA. Results save automatically with unique timestamps. Run `python -X utf8 .b5-experiments/full-quality-board-20261110/run/analyze.py` from the repository root to regenerate distributions and inclusive CPU-sample counts.

The first sandboxed workspace attempt failed at dependency junction creation and remains in the parent experiment folder. A fresh `run/validation` was created successfully with the required filesystem access. An interrupted initial build, sandbox-temp test failure and corrected test-fixture type error remain in the logs; final gate results supersede them. Historical builds/results were not overwritten.

Rollback removes the damage-layout cache/revision fields, their pose/camera invalidation and clear hook, and the early-return block in `layoutDamageBadges`, together with `damage-layout-cache.test.ts`.
