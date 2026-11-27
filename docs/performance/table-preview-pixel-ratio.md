# Table preview: device pixel ratio cap

Full 3D now renders at most two device pixels per CSS pixel (`FULL_MAX_PIXEL_RATIO` in `apps/client/src/table-preview/render-scale.ts`). Screens at 2× or below are unchanged. On 2.5× and 3× screens (most phones), the table renders at 2× and the browser scales it up. Reduced 3D keeps its fixed 1.5 hardware scaling.

## Why

Before this change, the Full 3D engine used `adaptToDeviceRatio` without a limit, so Babylon 9.32.0 rendered at the full `devicePixelRatio` with 4× MSAA (`abstractEngine.pure.js`, constructor and `resize()`).

Measured on the paired benchmark table (`perf-table-preview.html`, 120 cards, two seats, full quality), in a fixed 1280×720 CSS canvas, rendering at each scale in turn. Each frame was `beginFrame` → `scene.render` → `endFrame` followed by a 1-pixel `readPixels` to force completion, one frame per animation callback:

| Ratio | Render size | p50 ms | p95 ms | n |
|---|---|---|---|---|
| 1 | 1280×720 | 24.1 | 31.5 | 40 |
| 2 | 2560×1440 | 87.8 | 97.0 | 30 |
| 1.5 | 1920×1080 | 45.3 | 48.2 | 30 |
| 3 | 3840×2160 | 186.7 | 192.8 | 15 |
| 1 (repeat) | 1280×720 | 30.1 | 32.7 | 30 |

Limits: the internal browser had fallen back to the software renderer (ANGLE / Microsoft Basic Render Driver, no timer query), so these numbers show how cost scales with pixel count on a fill-rate-bound device. They are not GPU timings for any real hardware. The two ratio-1 runs drifted by about 6 ms. Profiling was not involved; the runs went one after another with nothing else measuring at the same time.

## Readability check and choice of 2

The same table was captured at ratios 1, 1.5 and 2 and resampled bilinearly to the 2560×1440 device pixels of a 2× display. This is how a capped canvas is presented. Crops were compared for the hovered card, the board, the hand and the HUD. At 1.5 the hovered card stayed readable but softer, and small board text was marginal. At 1 the board text was unreadable. The owner chose 2, which keeps 2× screens exactly as before and limits only screens above 2×. On a 3× screen this draws 4/9 of the previous pixels.

## Resize drift

Babylon's `limitDeviceRatio` applies only at construction. Each `resize()` multiplies the scaling level by the change in device pixel ratio, so moving the window between monitors or changing browser zoom would lose the cap. It could also leave the canvas under-resolved: a 3× → 1× move rendered at 2/3 of CSS resolution. `TablePreviewScreen.resize()` therefore calls `applyHardwareScaling` after `engine.resize()`. `render-scale.test.ts` reproduces the drift with Babylon's real `resize()` and checks that the level is restored.

Verified in the internal browser with `devicePixelRatio` overridden: built at 3 → 2560×1440, then resized at 1 → 1280×720, at 1.5 → 1920×1080, at 3 → 2560×1440, and at 2 → 2560×1440. The HUD layout stayed correct.

## Not covered

- No measurement on a real 2.5×/3× phone or tablet GPU.
- A device-pixel-ratio change that fires no window `resize` event is not handled; the app resizes the table only from window and visual-viewport resize events.
- The 2D Pixi table (`main.ts`) still uses the full device pixel ratio.
