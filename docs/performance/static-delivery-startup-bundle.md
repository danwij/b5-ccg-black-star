# Static delivery and startup bundle

Dated 2026-11-27, on `rust-port` after `dfbc0c51`. Output-identical changes; none alters what is drawn.

## Changes

- **Precompressed client files.** The client build (`apps/client/vite.config.ts`, `b5-precompress`) writes `.br` (brotli quality 11) and `.gz` (level 9) siblings beside each `.js`, `.css`, `.html`, `.json` and `.svg` file of at least 1 KiB. The server (`apps/server/src/static-encoding.ts`) serves a sibling when the request's `Accept-Encoding` allows it, the sibling is not older than its source and is not empty; otherwise it serves the original. Responses carry `Vary: Accept-Encoding`.
- **Immutable hashed chunks.** `/assets/<name>-<8 character hash>.js|css` now gets `public, max-age=31536000, immutable`. `index.html` and unhashed files keep `max-age=300`.
- **Card catalog out of the startup chunk.** `MatchSession.prepareSeat` imported `phase2DuelDeck` from the `@b5/card-catalog` barrel, which pulled every card definition into `main`. It now loads that module on demand, only when the seat has neither a ready deck nor a selected deck. The `acknowledge` then `submitDeck` order is unchanged; a failed load clears `deckSubmitted` so Ready can be retried.
- **One chrome layout per frame.** `TablePreviewScreen.frame()` computed `chromeLayout()` once for the compact check, once per influence counter, and three times per placement destination. It now computes it once and passes it down.

## Measured

Production build sizes, bytes:

| File | Before raw | After raw | After gzip | After brotli |
|---|---|---|---|---|
| `main` | 3,632,481 | 334,494 | — | 87,905 |
| `table-preview-screen` | 4,928,034 | unchanged | 1,132,658 | 851,906 |
| `babylon-shaders` | 1,748,397 | unchanged | 323,666 | 204,782 |
| `replay-transport` | 1,352,829 | unchanged | 318,377 | 253,164 |

Before the catalog change, all `.js` and `.html` output totalled 12,390,321 bytes raw, 2,490,281 gzip and 1,830,077 brotli. The catalog now sits in a separate 3.9 MB (raw) chunk fetched only for the supplied fallback deck.

Checked against the running server with `curl`: `br, gzip` returns `content-encoding: br` with the sibling's length, `gzip` returns the gzip sibling, `identity` returns the original, and the decoded body is byte-identical to the file on disk. In the internal browser the app loaded to the login screen with no console errors, `main` transferred 88,205 bytes, and the catalog chunk was not requested.

## Follow-up: Babylon out of the startup path

`match-presentation.ts` imported `tensionTableView` through `table-preview/tension-table.ts`, which also defines the Babylon GUI widget. That one import made `main` statically depend on Babylon GUI, so `babylon-shaders` (1,748,397 bytes) and a 1,352,829-byte shared chunk loaded before login. It now imports the function from `politics-model.ts`, where it is defined. The shared chunk is 111,636 bytes and the shader chunk loads with the first 3D table.

In the internal browser, reaching the login screen now fetches 21 script files totalling 913,670 bytes decoded and 251,358 bytes encoded, none of them Babylon. Typecheck and the 48 table-preview and replay test files (297 tests) pass.

## Not measured

- No load-time or frame-time measurement. The size figures are transfer bytes, not seconds on any network or device.
- The chrome-layout change has no timing evidence; it removes repeated identical computation and was not profiled.
- The browser check stopped at the login screen. Starting a match, the fallback-deck load and the 3D table were covered by the client test suite (285 files, 1,342 tests passing) and the typecheck, not by a browser session.
- A reverse proxy that already compresses would hide the compression gain; the cache-header change still applies.

## Rollback

Remove the `precompress` plugin and `static-encoding.ts` with its two call sites in `apps/server/src/index.ts`; restore the static `phase2DuelDeck` import in `match-session.ts`; restore the per-call `chromeLayout()` reads. No data, protocol or rules migration is involved.
