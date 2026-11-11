# Card-node reuse and presentation reuse

Retain presentation reuse in the live 3D match view. Do not retain the experimental card-node pool: its early isolated gains did not establish a reliable additional benefit once presentation reuse was enabled. No historical revision was checked out, and experiments ran in an editable workspace while the shared checkout stayed unchanged.

## Selected implementation

`createLiveMatchView` owns a bounded cache of up to 16 views for one immutable observation object and catalog identity. Switching opponents or redrawing unchanged controls can reuse the presentation, conflict/status text, placements and legal-action indexes already constructed by `liveMatchView`. A new observation or catalog clears the cache. Status, quality, lab settings and relevant social content form part of the key. Each call returns a fresh outer view and current action, inspect, card and chat callbacks; caller changes such as `showCommandMenu` do not alter the stored view. Leaving a live match clears the cache.

The original stateless `liveMatchView` remains available to existing callers, including replay. This implementation does not reuse results across recipients or independent view owners. It relies on the existing immutable-observation convention; mutating a nested observation in place would violate that convention. It retains JavaScript presentation data, with no additional artwork canvases, meshes, textures or lower-resolution assets. Social content has functional invalidation/callback tests, but its performance was not benchmarked here.

## Measured presentation-only result

Two accepted sequential captures, with 288 measured updates per alternative and workload, show:

- Unchanged board: mean update completion **5.07 → 3.73 ms, 26.4% lower**. Pooled p50/p95/p99: 4.9/6.1/7.1 → 3.6/5.1/6.3 ms.
- Browsing opponents within the same observation: mean completion **16.92 → 14.51 ms, 14.2% lower**. Pooled p50/p95/p99: 14.2/34.8/50.7 → 12.1/32.4/41.7 ms.
- Following new observations: mean completion **15.30 → 15.41 ms**; the median is 13.2 ms for both. No improvement is claimed when every update invalidates the cache. Pooled p95/p99: 32.0/40.6 → 32.3/43.8 ms.

Both presentation repeats improved unchanged-board and opponent-browsing completion. Mean view construction fell from 1.04 to 0.008 ms for unchanged boards and from 1.19 to 0.108 ms for browsing. The latter includes initial cache misses for opponents not reached by the six warmup updates. Near-zero per-call measurements are limited by timer resolution.

Frame results do not support an FPS claim: mean frame work was 2.52 → 2.69 ms unchanged, 4.54 → 4.16 ms browsing and 4.36 → 4.30 ms following. These are measured live-update latency improvements on one desktop, not a proven gain on slower hardware or an additive percentage on top of earlier optimizations.

## Why node reuse was rejected

The candidate retained up to 64 disabled generic card roots, stripped old materials and picking metadata, reset outlines and rebound materials/identities when reused. It eliminated 39,040 measured mesh constructions in each pooled switching/following comparison. Geometry remained shared, and scene disposal released the pool. The source and its ownership/bounds tests remain in the experiment archive, not the application.

Two isolated node-only captures improved following completion from 16.99 to 15.02 ms, but browsing moved only 17.36 → 17.02 ms and unchanged-board completion worsened from 5.05 to 5.39 ms. Two combined captures improved unchanged-board completion 4.98 → 3.51 ms and browsing 15.51 → 14.12 ms, while following was neutral at 14.61 → 14.64 ms. These populations are separate captures under different host load; they cannot be compared directly to infer an incremental gain.

Therefore a direct head-to-head compared presentation reuse alone against presentation plus node reuse. The first accepted capture favored presentation alone: unchanged 6.57 → 8.11 ms, browsing 19.21 → 21.14 ms, following 27.52 → 31.98 ms. Its 907 ms maximum long task indicates substantial host variability. The repeat encountered a 2,444 ms main-thread stall and is excluded under the previously declared whole-capture rule. Its full 3,283-sample profile and all timings are retained. This evidence is insufficient to justify adding the node pool. The rejected candidate's first visual run also recorded isolated seam-pixel differences and one unsorted geometry-snapshot mismatch; final visual acceptance concerns the selected presentation-only implementation.

## Method and provenance

Evidence directory: `.b5-experiments/node-presentation-20261111/`. The baseline is the current source copied at commit `a2191335` (full hash and source/fixture/catalog/lock hashes in `provenance.json`). `baseline-source/` preserves originals; `benchmark-source/` and its manifest preserve both candidates and harness before selection. Production builds and sourcemaps are retained in `verified-dist/` and `head-to-head-dist/`. No frozen or shared dependency source was edited.

Workspace creation: `npm run experiment:workspace -- .b5-experiments/node-presentation-20261111/validation --assets`. Shared dependency key: `b367b200a7a536168ac7599d767bb2b68b33b13f4e4278e104f50a2c235ea40b`. Keep its referenced `.b5-runtime-store` tree with the results. Test gates reverify it inside the validation workspace.

Environment: Babylon.js 9.32.0; Chromium 157 on Windows; NVIDIA RTX 5070 Ti via ANGLE/D3D11; 20 logical CPUs; reported device memory 32 GiB; viewport 1280×720; board 1280×676; DPR 1. Warm, full-quality seeded turn-18 stress fixture: seed 11, ten players, 259 authorized public cards, 40 attachments and ten conflicts. This is a local renderer/HUD/accessibility benchmark, excluding network wait, server adjudication, bots, chat and the full application shell.

All comparisons use one production-minified scene, eight ABBA/BAAB blocks per workload, six warmup updates and 36 measured `updateLive` calls per block, with two animation frames between updates. Same-board and browsing workloads reuse one authoritative observation; following supplies a new observation per update, including changed active seat. Baseline methods come from retained current source, not a Git checkout. The presentation candidate and original `liveMatchView` run independently from the node candidate. Command menu is enabled throughout; do not pool these with earlier menu-hidden captures.

JavaScript Self-Profiling stayed enabled (requested 5 ms, browser-clamped 16 ms). Results retain finalized profiles, phase times, individual samples, memory/cache/scene checkpoints, GPU queries, long tasks, visibility changes, configuration and unchanged-projection checks. Captures ran sequentially, without our builds/tests running at the same time. Other work on the host was allowed and absolute timings drifted. The acceptance rule excludes an entire capture on a main-thread stall of at least 1,000 ms, profile failure, changed visibility, changed observation or board dimensions. Seven captures qualify; `incremental-nodes-b` is excluded. All eight profiles finalized; none is missing or partial.

`analyze.py` produces `analysis.json` and pooled percentiles from the original samples. Individual result files are retained under `results/`: `nodes-a/b`, `presentation-a/b`, `combined-a/b`, `incremental-nodes-a/b`, plus visual checks. Do not add standalone and combined percentages.

## Validation and reproduction

The full repository TypeScript check passed with both candidates present (`candidate-typecheck-full.log`; the earlier `candidate-typecheck.log` records an invalid config-path invocation, not the successful check). The initial isolated regression gate passed 300 tests across 56 files, including node reset/ownership/bounds and presentation identity, new observation/catalog invalidation, local status/quality/social/lab changes, caller-owned fields and current callbacks. The selected presentation-only implementation passed **298 tests across 55 files**, with shared dependencies reverified. Its gate summary is `validation/.test-results/2026-11-11T21-48-33-892Z-batch-66852/summary.json` (`selected-validation.log`).

The selected production benchmark build passed (`selected-build.log`, `selected-dist/`). `source-map-verification.json` verifies exact normalized source for all three renderer/view modules in each of the three retained builds. It also verifies that the original stateless `liveMatchView` body is unchanged and the selected renderer's node lifecycle matches the copied baseline byte for byte. `selected-source/` and `selected-source-manifest.json` preserve final sources and build hashes. Only `main.ts`, `live-match-view.ts`, the presentation regression test and this report are promoted.

Final browser acceptance:

- `results/parity-qa-selected-qa-1794433986677.json`: exact full presentation-data equality on 36 visits, exact transforms/outlines/picking identity on all 18 compared opponent switches, correct card-back material after concealment, and unchanged authorized input. Geometry snapshots are compared by card ID after warming the same opponent cycle, avoiding dependence on `Map` insertion order.
- Ten of the 18 framebuffer comparisons are bit-identical. The other eight differ in 21 color channels by at most one level (seven RGB pixels); unchanged-baseline repeat reads show the same 21-channel variation in several cases. The strict raw checks are retained as 66/74 passing rather than relabeled as all passing. No geometry, artwork, material, sampling, resolution or animation quality is reduced. The saved first baseline/candidate PNGs are byte-identical (`selected-baseline-board.png`, `selected-candidate-board.png`).
- `results/preview-qa-selected-qa-1794433996035.json`: **all 71 checks pass**, including full-resolution 768×1100 golden previews, all 40 attachments, cancellation/budget checks, resize restoration and 18 exact framebuffer comparisons. Authorized input is unchanged.

Resource samples include heap and cache/scene counts, but do not establish post-GC retained-memory usage. No timing captures overlapped our builds or tests. Temporary local servers were stopped after validation.

To rerun the archived benchmarks, use a fresh editable workspace and the retained `benchmark-source/` files/harness with the recorded dependency/fixture hashes. Build with `PROFILE_BUILD=<fresh-label> npm run build --workspace @b5/client -- --config vite.production-profile.config.ts`, then serve with `PROFILE_SERVE=<fresh-label> PROFILE_PORT=<free-port> node tools/testing/serve-production-profile.mjs` (set environment variables using the host shell). URLs: `canvas-profile.html?label=<fresh-run>&paired=nodes&menu=on`, `paired=presentation`, or `paired=combined`. For the incremental node comparison append `&reuse-view=1` to `paired=nodes`. Use fresh labels/result files. The selected validation workspace intentionally contains the original node lifecycle after rejection, so it cannot rerun the rejected node experiment without the archived candidate source.

Rollback is limited to removing the live-match-view factory/cache, restoring the stateless import/call in `main.ts` and removing its new regression test. No data, rules, protocol or graphics-settings migration is involved.
