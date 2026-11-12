# Total 3D-board improvement from the start of this chat

The current version completes the fixed mixed board-update workload **1.160× as fast: 16.0% faster, or 13.8% less update time**. Mean completion falls from **15.58 to 13.43 ms**. This directly compares the two endpoint versions; it does not add or multiply percentages from earlier experiments.

The starting version is `41b7c11cd9152650f38d20ac951a91f1c5c2c778`, recorded as the base of the first optimization report, `settled-damage-layout.md`. The current endpoint is `ce876301` (full hash in the retained provenance). This includes the retained damage-layout, crystal/material, stationary-transform, incremental-card, batched-layout/GUI and presentation-reuse changes, as well as other intervening source changes. It is an endpoint comparison, not an attribution of every delta to a particular commit.

## Update results

Four matched capture pairs yield 288 updates per workload/version and 864 equally weighted mixed updates/version:

- **Mixed updates:** mean 15.58 → 13.43 ms, 1.160× as fast, 13.8% less time. Pooled p50/p95/p99: 15.2/41.3/45.8 → 13.9/38.5/44.1 ms.
- **Unchanged board:** mean 7.95 → 3.97 ms, 2.005× as fast, **50.1% less time**. Pooled p50/p95/p99: 7.1/12.0/15.2 → 3.8/5.6/6.4 ms.
- **Opponent browsing within one observation:** mean 19.71 → 17.59 ms, 1.120× as fast, **10.8% less time**. Pooled p50/p95/p99: 17.1/43.5/46.5 → 15.0/40.7/45.2 ms.
- **Following new observations:** mean 19.07 → 18.73 ms, 1.018× as fast, 1.8% less time. Pooled p50/p95/p99: 16.5/42.7/46.6 → 16.3/41.6/45.5 ms. This small aggregate difference is not evidence of a substantial general following improvement.

The four mixed-update speed increases are 16.1%, 16.6%, 14.9% and 16.4%, respectively. All four favor the current version. The headline weights the three workloads equally because they have equal measured update counts; it is not an estimated distribution of time spent in a real match.

“16% faster” uses `(before / after - 1) × 100`. “13.8% less update time” uses `(1 - after / before) × 100`. They express the same measured change using different denominators.

## Rendering, FPS and memory

Across 2,400 idle frames per version, mean frame CPU work is 2.250 → 2.128 ms, **5.4% lower**. Frame p50/p95/p99: 2.2/3.2/3.7 → 2.1/2.9/3.4 ms. This is noisier than the update result: one pair favors the baseline (2.142 → 2.353 ms), while three favor the current version. Do not present it as a reliable universal frame-speed increase.

The mean idle display callback interval is approximately **8.34 ms for both versions**. No FPS increase was observed. GPU timer means are 3.171 → 2.895 ms, but asynchronous GPU query readings can repeat and are diagnostic rather than independent per-frame measurements. Draw submissions fall from **290 to 255**, 12.1% fewer, without reducing the displayed card workload.

Both endpoints finish with 81 card roots, 82 scene textures, 98 materials, 103,581,696 active canvas pixel bytes and about 155.35 MB estimated texture/mipmap pixels. Total mesh counts are 395 → 397 because the optimized version includes shared template/instance structures; fewer mesh objects is not the mechanism of every retained optimization. JS heap checkpoints vary with GC (roughly 72–116 MiB baseline and 78–91 MiB current at the final checkpoints). These are not post-GC retained-memory measurements or total GPU-driver memory, so no RAM-reduction claim is made.

## Visual and behavior checks

Every matched pair has an **exactly identical settled snapshot**, comparing card IDs/positions/rotations/scales, outline/picking state, damage-label coordinates/dimensions/text/font size, and active face dimensions. Full graphics, the same board resolution and the command menu are enabled for both endpoints.

Separate browser QA passes all 71 checks on the historical version and 70 of 71 strict checks on the current version. Both pass all 40 attachment-pose checks, 768×1100 full-resolution inspection/golden-render comparisons, separate 512-pixel board faces, side/3D/in-place preview behavior, stale-request cancellation, inspection-cache budgets, badge-control equality, resize restoration and unchanged authorized observation. The current version's one non-identical cached/uncached moving-hover comparison differs in **10 color channels by one level**, with **no changed badge controls**; that raw failure is retained rather than labeled an exact-pixel pass. No visual-quality reduction was found, and no graphics setting or artwork resolution was reduced for this comparison.

These checks do not assert identical full-scene pixels at every animation timestamp across separate fresh pages. Timing runs keep the real animations active; output comparisons pause the render loop only during QA.

## Method and provenance

Evidence directory: `.b5-experiments/chat-total-20261111/comparison-ce876301/`. The previously prepared, unused `baseline/validation` and `current/validation` workspaces were resumed; they had been created with `experiment:workspace --assets` for this same comparison before the user paused it. No old comparison results existed to overwrite. A fresh results directory and build labels were used for this run.

Exact tracked `apps/`, `packages/` and root build/package configuration files were exported with `git archive` into those **editable isolated workspaces**, from their respective pinned revisions. No historical source was restored in the shared checkout, no branch was switched, and no shared/frozen runtime was edited. Extra files left from workspace preparation cannot silently become imported source: the production source maps verify every included repository module against the corresponding endpoint's export manifest. They match **68 modules for the baseline and 70 for current**, plus an exact, byte-identical benchmark harness. The current harness uses `createLiveMatchView` when that export exists, mirroring the current application's live-view owner; the historical version uses its original stateless entry point.

`baseline-export-manifest.json`, `current-export-manifest.json`, `provenance.json`, `source-map-verification.json` and `build-manifest.json` preserve source/dependency/input/build hashes. Fixture, catalog and package-lock bytes are identical between endpoints. Artwork comes from the matching asset snapshots created with the workspaces. The shared dependencies were reverified (`dependency-verification.log`); their store key is `b367b200a7a536168ac7599d767bb2b68b33b13f4e4278e104f50a2c235ea40b`. Keep the referenced `.b5-runtime-store/validation-dependencies` tree with the results.

Environment: Babylon.js 9.32.0, production-minified Vite builds with source maps, Chromium 157, Windows/ANGLE/D3D11 WebGL2, NVIDIA RTX 5070 Ti, 20 logical CPUs and browser-reported device memory 32 GiB. Viewport 1280×720, board 1280×676, DPR 1. Warm full-quality synthetic turn-18 stress position: seed 11, ten factions, 259 authorized public cards, 40 attachments and ten conflicts. The fixture is not a naturally played replay. The local renderer, HUD, view construction and matching non-social accessibility update loop are measured. Network acknowledgments, server adjudication, bot thinking, cold loading, chat and the full application shell are excluded.

Each fresh page warms every opponent. Each workload then performs 12 warmup updates and 72 measured real `updateLive` calls, separated by two animation frames. Same-board and browsing retain one observation; following supplies a new observation per update, including active-seat changes. Idle uses 60 warmup plus 600 measured frames. Captures ran sequentially in **baseline-a, current-a, current-b, baseline-b, current-c, baseline-c, baseline-d, current-d** order (ABBA then BAAB). Builds and verification jobs finished before timing began. Other desktop work was allowed; no claim is made that the entire machine was otherwise idle.

Every timing capture keeps JS Self-Profiling enabled (requested 5 ms, browser-clamped 16 ms), individual timing distributions, phase times, GPU queries, long tasks, visibility events, resource samples, fixture configuration and unchanged-observation checks. **All eight profiles finalized; none is missing or partial.** The predeclared rule rejects a whole capture for a main-thread stall of at least 1,000 ms, missing/failed profile, visibility change, changed observation or board dimensions. Matched pairs are pooled only if both captures pass. All eight pass, with maximum long tasks of 52–57 ms, so no captures or pairs are excluded. No measurements were selectively removed based on the observed speedup.

The results include the renderer's normal texture work and the same profiling/instrumentation on both endpoints. Absolute figures can depend on hardware and profiling overhead; this is one full-quality desktop workload rather than a claim about every slower computer or every match state.

## Artifacts and reproduction

- `analysis.json` / `analysis.log`: pooled raw-sample distributions, paired multipliers and snapshot parity; regenerate with `python .b5-experiments/chat-total-20261111/comparison-ce876301/analyze.py`.
- `results/baseline-a/b/c/d-*.json`, `current-a/b/c/d-*.json`: original profiles, samples and checkpoints. `preview-qa-baseline-qa-*.json` and `preview-qa-current-qa-*.json` retain the quality checks.
- `harness.ts`, `installed-harness.ts`, `install-harness.py`, `serve.mjs`, `prepare.py`, `verify-builds.py`: reproducible harness, source export and servers. Source/build verification passed for both production builds; no new application change or computer-player evaluation was performed.
- `3d-board-chat-total.canvas.tsx`: interactive mean/p95 comparison, also saved in the app's managed canvas folder. `comparison.svg`: portable vector chart. The canvas passed TypeScript checking (`canvas-typecheck.log`).

To rebuild, use each retained validation workspace with `PROFILE_BUILD=endpoint npm run build --workspace @b5/client -- --config vite.production-profile.config.ts` (set environment variables using the host shell). Serve the matching endpoint with `ENDPOINT=baseline` or `current`, `PROFILE_PORT=<free-port>`, and `node .b5-experiments/chat-total-20261111/comparison-ce876301/serve.mjs` from the shared repository root. Open `canvas-profile.html?version=<endpoint>&label=<fresh-label>&autorun=1`. Keep timing comparisons sequential and use fresh result labels; the retained original results must not be overwritten. The preview button runs the separate QA corpus. Temporary servers were stopped after verification.
