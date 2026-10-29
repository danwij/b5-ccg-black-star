# Babylon.js table preview

Source brief: [3d Engine plan.md](3d%20Engine%20plan.md).

This does not change the rules profile, card enablement, or match protocol. The player-visible result is a home entry labeled as a visual demo: compare three viewing angles, draw into a hand, play onto the table, and read a card. A later decision about driving Babylon from match observations is out of scope.

The preview now queries `POST /lab/placement` when a hand card is selected. An isolated engine probe resolves reviewed printing overlays and reuses enhancement/contingency host predicates and the event target flow. Supported card targets and landing areas receive green markers with text labels. Tap a marker, drag onto its destination, or use the accessible target action to place the card. Other drops restore the previous selection. Late responses are ignored after selection changes, reset, inspection or disposal. Restart the server after updating to add this endpoint.

This is spatial guidance, not a live match: payment, turn timing and card effects are not applied. Unsupported printings and choices requiring absent conflict/history context show a reason and cannot be dropped onto arbitrary areas. Newly placed characters use the supporting area; targeted cards remain visually stacked at their chosen host.

## Acceptance flow

From Home, open **3D Table Preview**. The demo starts with 5 hand cards, 3 face-up table cards, and a face-down deck, built from a fixed 24-card slice of the already fetched catalog (repeat definitions if fewer than 24 faces have artwork). Default camera is 50° above the table. Then: draw, select, play into the next free slot, inspect, close, reset, and Back to Home. Hand stops at 10 and the table at 12, with a visible reason. Reset and Back stay available during motion and leave no extra listeners or render loops.

## Where it plugs in

- `apps/client/index.html` has one Pixi canvas, `#table`, plus `#a11y`. Add a second canvas, `#table-preview`, stacked over it. Keep the Pixi canvas in the document (`visibility` / `pointer-events` only). Do not use `display: none` or detach it; that drops the Pixi WebGL context on some browsers. Ignore Pixi pointer, wheel, key, and resize handling while the preview is active, and resize/render only the Babylon engine.
- `apps/client/src/main.ts` modes are `home | catalog | lab | lobby | table`. Add `preview`. `setMode("preview")` dynamically imports the screen. Loading and init failure stay on the Pixi stage, with Back; failure also offers Retry. Babylon `webglcontextlost` disposes the preview and returns to that same Pixi failure screen.
- `apps/client/src/home-screen.ts` gains a menu row and `HomeAction` value. Label: **3D Table Preview**. The blurb should say this entry is a visual demo without gameplay rules. Mirror it in the existing `#a11y` button list.
- `apps/client/src/card-view.ts` `composeCard` keeps the current signature behavior: artwork still arrives later and calls `onArtLoaded`. An optional awaited path waits for artwork success or failure before returning. Existing catalog, table, lab, and inspector callers stay progressive.

## Module split

Keep demo rules out of meshes so Vitest can run in Node.

- `apps/client/src/table-preview/demo-state.ts` — card identity, zone (`deck` | `hand` | `table`), order, selection, inspection, camera preset, reduced motion, and in-flight motion. Commands: draw, play selected, inspect, close inspect, reset, cycle camera, toggle reduced motion. Deck index 0 is the top. Play fills the lowest free table slot of 12. Draw and play commit the zone change immediately; motion is visual only. Resize or reduced motion snaps to the committed poses. Reset restores the initial 3 table / 5 hand / 16 deck deal and clears selection, inspection, and motion. Refuse draw at 10, play at 12, play with no hand selection, and inspect of a deck card, each with a short reason string.
- `apps/client/src/table-preview/poses.ts` — pure layout. Table on the XZ plane, player along +Z (bottom of the view). Hand row, 4×3 table grid, deck stack. Inspection pose sits toward the camera and faces the viewer. Camera elevations are 35°, 50°, and 65° above the table. For an ArcRotateCamera that is `beta = π/2 - elevation`, with alpha fixed so the near edge is the player's side. No orbit. `frameCamera` picks target and radius from the table, hand, deck bounds, and viewport aspect. Durations: draw 650 ms, play 550 ms, inspect 250 ms each way; reduced motion uses 0.
- `apps/client/src/table-preview/demo-deck.ts` — stable sort of catalog faces that have `imageFile`, take 24, cycle if needed. No shuffle.
- `apps/client/src/table-preview/card-textures.ts` — faces only. Width 768 and height `round(768 * 510 / 356)` from `CARD_FRAME_WIDTH` / `CARD_FRAME_HEIGHT`. Cache by definition id. Await `document.fonts.ready`, then awaited `composeCard`, then Pixi 8 extract to a canvas. Use a short-lived offscreen Pixi `Application` and dispose it after the unique faces are copied out, so the session does not keep a third WebGL context. Missing artwork still returns the frame and text. Extract failure returns a labeled canvas with the card name. Backs are one shared texture from `/assets/graphics/cardback.webp`.
- `apps/client/src/table-preview/table-preview-screen.ts` — Babylon lifecycle: async `create`, `resize`, `activate`, `dispose`. Inputs are catalog faces and `onExit`. No `MatchSession`.

## Scene, controls, and input

Dependencies, client only: matching pinned versions of `@babylonjs/core` and `@babylonjs/gui` (exact versions, same major). WebGL engine. Dynamic `import()` so home, catalog, and table bundles do not load Babylon.

Scene: dark table plane, muted blue hemispheric plus one directional light, subtle procedural markings, soft card shadows. Cards are thin boxes: unlit front (composed face), unlit back (card back), dark edge. Face brightness does not depend on the lights. Shadows fall on the table only.

Screen-space Babylon GUI: **Draw**, **Play selected**, **Inspect**, **Reset**, **Camera**, **Reduced motion**, **Back**, plus the selected card name and the disabled reason. Camera cycles Low 35° / Medium 50° / High 65° and shows the active preset. Inspection opens a modal scroll view of that face's printed bold, rules, and flavor text. While the inspect pose is open, or while draw/play/inspect/camera motion is running, those four actions stay disabled. Reset and Back cancel motion, dispose safely, and Back restores Home and keyboard focus.

Pointer: pick card meshes on the preview canvas. Selection draws an outline and sets the name label. Deck cards are not selectable. Inspection blocks table picks.

Keyboard and the existing invisible `#a11y` bridge: Tab reaches the same actions, Enter/Space activate, arrows move selection through hand then table slots, Escape closes inspection. The bridge exposes action labels, the selected card, and deck/hand/table counts. Both paths call the same demo commands. Reduced motion defaults from `prefers-reduced-motion: reduce` and can be toggled for the session; re-entry reads the OS preference again. Dragging and hover are omitted.

`dispose` stops the render loop and releases the scene, engine, GUI, textures, extract resources, and listeners.

## Tests and checks

Vitest, no WebGL, beside the pure modules:

- Draw, play, inspect, and reset transitions, including the initial 5 / 3 / 16 deal.
- Hand 10 and table 12 refusals, empty deck, and play without a hand selection.
- Selection and arrow order.
- Pose mapping for hand index, table slot, and the inspect pose.
- Committed-state snap after a canceled draw, play, or inspect, and after a resize signal.
- Reduced-motion duration 0.

Then `npm run typecheck`, `npm test`, and `npm run build -w @b5/client`.

Browser, on the running client (`npm run dev:server` and `npm run dev:client`): walk draw, select, play, inspect, close, reset, and exit. Check all three cameras at 1366×768 and 1920×1080, including full hand/table and readable inspection text. Also keyboard-only, reduced motion, a face with no artwork, rapid input, resize during motion, and exit/re-entry. Smoke a narrow viewport and one touch path; phone polish stays deferred. Record frame time and texture counts on that desktop and browser. Target smooth 60 Hz there, and state the hardware. Confirm home, catalog, practice, and a live table still open.

## Launch

1. `npm run dev:server`
2. `npm run dev:client`
3. Open the client (Vite default `http://127.0.0.1:5173`) and choose **3D Table Preview**.

## Verification

Checked in Cursor's embedded Chrome on an NVIDIA GeForce RTX 5070 Ti. After the face textures were turned 180°, hand, table, and inspection show the printed name at the top of the card. Draw, select, play, inspect, close, reset, and the three camera presets worked. Arrow keys change the selection. Reduced motion snaps a draw immediately. Frame samples while the preview was running: median about 9.7 ms, 95th percentile about 12.3 ms, 29 scene textures. A 390×700 viewport only showed the control column; phone layout remains deferred. `npm test` passed (21556 tests). `npm run build -w @b5/client` succeeded. `npm run typecheck` still reports existing errors outside this preview.
