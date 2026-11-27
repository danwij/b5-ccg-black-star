# 3D table: partial upload of the fullscreen GUI texture

Dated 2026-11-27, on `rust-port` after `0d6cc800`. The uploaded texture is byte-identical to the previous behaviour; nothing drawn changes.

## Problem

While the local player has a decision, the "Your action" button pulses: `pulseTurnPrompt` changes its colour and border width every frame. The button lives on the single fullscreen `AdvancedDynamicTexture`. Babylon 9.32.0 redraws only the invalidated rectangle of that canvas, but then `DynamicTexture.update` sends the whole canvas with `texImage2D`. So every frame re-uploaded the entire interface texture for as long as the prompt was showing. The same applies to any other small GUI change.

## Change

`apps/client/src/table-preview/gui-partial-upload.ts` wraps the fullscreen texture's `update`. When the GUI has just redrawn a rectangle smaller than the texture, and the GPU texture already holds a full upload of the same size, flip and alpha settings, it copies that rectangle (rounded outward and padded by 2 px) into a small scratch canvas and sends it with `texSubImage2D`. Every other case uses Babylon's original full upload: the first upload, a resize, a full redraw, a recreated GPU texture, or an update that did not follow a render.

`window.__b5TablePreview.guiUpload` reports the counts of full and partial uploads and has a `verify()` that reads the texture back, performs a full upload of the same canvas, reads it again and compares every byte.

## Measured

Live practice match, local player's first decision, "Your action" pulsing, command menu hidden, 1280×720 viewport, 1280×676 board, DPR 1, production build served by the app server with scratch account, match and replay databases. Internal Chromium on ANGLE / Microsoft Basic Render Driver (software). Each rendered frame was timed around the animation callback, with the upload calls timed inside it.

| Per rendered frame | Before | After |
|---|---|---|
| Pixels uploaded | 865,280 (1280×676) | 9,917 (211×47) |
| Upload call, mean / p50 / p95 ms | 3.96 / 3.9 / 4.6 | 0.14 / 0.1 / 0.2 |
| Callback, p50 / p95 ms | 5.2 / 6.2 | 2.4 / 3.9 |
| Samples | 66 frames | 74 frames |

Callback means were 5.24 ms before and 3.47 ms after; the after mean is pulled up by a few slow frames, so the percentiles are the better comparison. One capture each, not paired or repeated.

## Parity

`verify()` returned 0 changed channels and 0 maximum difference in all four checks: after 241 partial uploads at idle, after hovering a hand card, after opening the action prompt (which triggered a full upload), and after hovering a table card with the prompt open. No console errors. The button, prompt panel and status widgets rendered as before.

A first version used the WebGL 2 `UNPACK_SKIP_PIXELS` / `UNPACK_SKIP_ROWS` form to upload straight from the GUI canvas. `verify()` reported 28,656 changed channels and the button disappeared: with flipping enabled the rectangle landed in the wrong rows. It was replaced by the scratch-canvas copy before any of the figures above were taken.

## Limits

- Software renderer only. On a real GPU the saving depends on how the driver handles a canvas upload; it was not measured there, and no frame-rate claim is made.
- 1280×676 texture. The full upload grows with the window, the partial one does not, so the gap should widen on larger windows; that was not measured.
- `verify()` compares texture bytes, not the final framebuffer. Scene animation makes whole-frame comparison across frames non-deterministic.
- The padding assumes no fullscreen GUI control uses a canvas shadow (none does today). A control with `shadowBlur` or shadow offsets draws outside its invalidated rectangle and would need a larger padding or a full upload.
- The module reads Babylon internals (`_invalidatedRectangle`, `_bindTextureDirectly`, `_unpackFlipY`). Re-run `verify()` after a Babylon upgrade.

## Rollback

Remove the `installPartialGuiUpload` call in `TablePreviewScreen.buildGui` and the module with its test. No data, protocol or rules migration is involved.
