# Reusing unchanged card shadows

The 3D table previously redrew and blurred its 1024-pixel shadow map every frame,
including frames in which no shadow caster changed. Only the card-edge meshes
cast shadows; station rotation and the animated background do not change this map.
The preview now renders it on demand, invalidating it when a card pose, preview
source visibility, or camera changes. The map remains owned and disposed by the scene.

Shadow resolution, blur, card textures, geometry, animations, picking and rules
are unchanged. No extra texture or persistent cache is allocated. Future changes
to shadow-casting geometry or lighting must also invalidate the map.

## Reproduce

Run `npm run dev:server` and `npm run dev:client`, then open
`http://127.0.0.1:5173/perf-table-preview.html` and select **Run paired benchmark**.
This development-only entry imports the real preview and catalog. It is not
referenced by the normal application entry. Results are displayed as JSON.

The benchmark alternates continuous and on-demand shadows in ABBA order, separately
for idle waiting and repeated opponent-card hover previews. Each block warms up
for 60 frames and samples 150 frames. It keeps the planet, sun, stars, nebula,
station rotation and card artwork enabled. The current preview uses two fixed
curated library decks (120 cards) for reproducibility. The historical measurements
below were recorded with the earlier 48-card catalog fixture; their absolute draw
counts should not be compared directly with the current larger board.
The GPU counter is asynchronous and may repeat its most recent reading; it is
diagnostic, not a set of guaranteed independent per-frame GPU measurements.

Afterward, framebuffer comparisons check the cached result against a forced fresh
shadow map at low, medium and high cameras, hover open/close, and inspection
open/close. These deliberately freeze animations only for pixel comparison.

## Observed result

Measured 2 November 2026, against base commit `381c2ad` plus this shadow-map change,
using the Vite development build, Babylon 9.32.0, warm catalog textures, Chromium
156 on Windows, NVIDIA RTX 5070 Ti through ANGLE/D3D11, 1280 by 720 render pixels,
and device-pixel ratio 1. The scene contained 220 meshes and 35 textures.
Two complete ABBA runs were performed. The first overlapped test/typecheck startup;
the following values describe the second run after those checks completed.

- Idle draw submissions per frame: 218 with continuous shadows, 169 with reuse,
  consistently at p50/p95/p99 in both repeated blocks: 49 fewer, or 22.5%.
- Idle shadow passes per 150 measured frames: 150 versus 0 after warmup.
- Hover draw submissions: baseline p50 217, p95/p99 218; candidate p50/p95 169,
  p99 218. Refresh frames deliberately retain the original full rendering work.
- Hover shadow passes per 150 measured frames: 150 versus 5, corresponding to
  preview source visibility changes.
- All seven framebuffer comparisons: zero differing channels, maximum difference 0.
- Idle CPU submission p50: baseline 1.4 and 1.5 ms; candidate 1.3 and 1.4 ms.
  Baseline p95/p99: 2.7/3.3 and 4.0/4.8 ms; candidate: 2.7/4.2 and 2.2/2.9 ms.
- Hover CPU submission p50: baseline 1.5 and 1.6 ms; candidate 1.5 and 1.5 ms.
  Baseline p95/p99: 2.9/4.9 and 3.1/3.3 ms; candidate: 2.9/4.5 and 3.2/4.5 ms.
- Frame intervals stayed near 8.3 ms median in both modes. Idle p95 was
  8.6-8.7 ms and p99 8.8-8.9 ms; hover p95 8.7-8.8 ms and p99 9.9-10.8 ms.
  GPU readings overlapped and did not demonstrate a consistent improvement.

The supported conclusion is less redundant rendering with identical checked
pixels, not a measured FPS, input-latency or battery improvement. Other devices,
production builds, cold loading, retained-memory trends and live multiplayer
were not measured by this experiment. The rules and transport are untouched.

## Regression checks and rollback

`npx vitest run apps/client/src/table-preview`: 51 tests pass, including idle
shadow reuse and invalidation for poses, preview visibility and camera changes.
`npm run typecheck` passes. Existing tests cover card picking, preview restoration,
influence depth, placement, reduced motion and station rotation.

To restore continuous shadow rendering, use
`RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYFRAME` when setting the shadow
map's refresh rate. This is also the benchmark baseline.
