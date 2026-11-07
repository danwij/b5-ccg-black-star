# Skipping invisible background work

Measured 2 November 2026 against the shader in commit `3e0a31b`, in the Vite
development build with Babylon 9.32.0. This follows the shadow-map optimization;
the shadow settings, artwork, resolution and all visible animation are retained.

## Changes

The background fragment shader returns early for fully transparent border pixels
and pixels fully covered by the sun or Epsilon III. Soft edges retain the original
compositing calculation. The two bodies cannot overlap at their fixed screen
positions and radius limits. The comet trail calculation runs only while its
envelope is nonzero and motion is enabled. Its timing and appearance are unchanged.
No render targets, textures or persistent caches are added.

The real preview frame also returns immediately when `document.hidden` is true.
This skips scene updates and rendering while the page is invisible. The existing
delta-time limits prevent a catch-up jump on return. A visible page losing focus
continues animating, including when displayed beside chat. Browser RAF callbacks
may still occur while hidden, but they no longer submit the preview scene.

## Reproduce

In PowerShell at the repository root, generate the temporary baseline source:

```powershell
git show 3e0a31b:apps/client/src/table-preview/star-ambience.ts | Set-Content -LiteralPath apps/client/perf-ambience-baseline.txt -Encoding utf8
npm run dev:client
```

Open `http://127.0.0.1:5173/perf-ambience.html` and select **Compare ambience shaders**.
No server/catalog is needed for this isolated shader experiment. Remove
`apps/client/perf-ambience-baseline.txt` afterward. The normal application does
not import this development entry point.

The baseline and candidate share one scene and geometry. Pixel comparisons use
three table elevations, 1280×720 and 720×960 render sizes, and eleven fixed
time/motion combinations: 66 comparisons. Four-second steps cover the full first
comet window, including both active and inactive trails. Actual GLSL is compiled
and rendered; no shader-source string assertions substitute for output checks.

The GPU experiment measures the background alone at medium elevation, 1280×720,
with no card geometry or GUI. ABBA order alternates baseline and candidate. Each
block has 20 warmup batches and 40 measured batches, eight identical draws per
batch. A separate GPU time query is completed before starting another sample;
reported times divide the batch duration by eight. This amplifies a small cost
and is not an ordinary whole-UI frame-time benchmark.

## Observed evidence

Windows Chromium 156, NVIDIA RTX 5070 Ti via ANGLE/D3D11, WebGL 2, DPR 1.
Two ABBA runs completed. All 66 expanded pixel comparisons had zero differing
channels and a maximum channel difference of zero. Browser shader error logs
were empty.

The final run's GPU time per draw, in microseconds:

- First baseline block: p50 33.584, p95 34.360, p99 34.444.
- First candidate block: p50 31.120, p95 32.336, p99 32.348.
- Second candidate block: p50 31.940, p95 47.852, p99 361.876.
- Second baseline block: p50 33.940, p95 34.712, p99 35.260.

The initial run's baseline medians were 34.336 and 33.288 microseconds; candidate
medians were 31.640 and 30.712 microseconds. These runs support a roughly 6–8%
reduction in median background-pass GPU time on this desktop, saving only about
2–3 microseconds per isolated draw. Candidate tail spikes show scheduling noise;
there is no demonstrated tail-latency, overall FPS or battery-life improvement.
CPU submission timings varied and are not evidence of a CPU speedup.

The hidden-page regression test invokes consecutive hidden frames, verifies zero
scene renders and zero delta-time reads, then verifies rendering resumes on the
same scene when visible. Power usage and OS/browser scheduling were not measured.

## Validation and limits

`npx vitest run apps/client/src/table-preview`: 52 tests pass.
`npm run typecheck`: passes. Pixel checks cover the shader's color and opacity
against an identical opaque scene background. Existing tests cover card picking,
preview restoration, shadow invalidation, placement and reduced motion.

No engine rules or network behavior changed. Other GPUs, production builds,
full-UI FPS, cold startup and memory-retention trends remain unmeasured. Rollback
is limited to the shader early-return/comet guards and the hidden-page frame guard.
