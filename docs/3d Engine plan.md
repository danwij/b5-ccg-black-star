# Babylon.js Card Table Prototype

## Summary

Build an isolated visual prototype inside the existing browser client to evaluate an angled table and animated draw, play, and inspect interactions.

**Intended plan file:** `docs/babylonjs-table-prototype-plan.md`.

This plan has not been saved because the current Plan mode prohibits file writes. Saving it to that path is the first implementation step.

Success means the user can compare three viewing angles, draw cards into a hand, play them onto the table, and inspect them clearly using the existing card faces.

## Experience and scope

- Add a **3D Table Preview** home-menu entry, labeled as a visual demo without gameplay rules.
- Use a restrained sci-fi table: dark surface, muted blue lighting, subtle markings, and soft card shadows. Use procedural geometry and existing graphics; no new external art or models.
- Start with five cards in hand, a face-down deck, and three face-up table cards. Use a fixed, deterministic selection of catalog entries with artwork; repeat entries as needed to create a 24-card demo deck.
- Offer low, medium, and high camera tilt presets at 35°, 50°, and 65° above the table. Default to medium. Keep the player’s side at the bottom and frame the scene automatically; omit free orbit.
- Provide canvas controls for **Draw**, **Play selected**, **Inspect**, **Reset**, **Camera**, **Reduced motion**, and **Back**.
- Select cards by clicking or tapping; display a clear selection outline and name. Play uses the next available table slot. Inspect works for hand and table cards.
- Cap the hand at ten cards and table at twelve. Disable drawing or playing when the corresponding destination is full and explain why.
- Keep multiplayer, legal actions, card effects, deck building, and migration of other screens outside this milestone.

## Implementation

### Integration and rendering

- Add matching, pinned stable versions of `@babylonjs/core` and `@babylonjs/gui`, with the lockfile committed. Use Babylon’s WebGL engine for the prototype.
- Dynamically import the prototype on entry. Add a dedicated Babylon canvas, showing only the active screen’s canvas. Suspend existing Pixi input and resize handling while the preview is active.
- Retain PixiJS for existing screens and card-face composition. Render prototype controls and inspection UI through Babylon GUI; use invisible native elements only for accessibility.
- Introduce a `TablePreviewScreen` lifecycle with asynchronous creation plus `resize`, `activate`, and `dispose` operations. It accepts catalog faces and an exit callback; it has no match-session dependency.
- On exit, stop animation/render loops and dispose scene resources, textures, GUI, and listeners. Restore the existing home screen and keyboard focus.
- Show loading and initialization failures through the existing Pixi screen, with a working Back action. Treat graphics-context loss as a recoverable preview failure with Retry and Back.

### Card faces and scene

- Reuse the existing `composeCard` implementation to generate complete card-face textures through Pixi’s canvas extraction.
- Add an optional awaited-artwork composition path so extraction waits for artwork and fonts. Preserve the current progressive-loading behavior for existing callers.
- Cache textures by card definition at a fixed 768-pixel width, preserving the existing frame aspect ratio. Use the supplied `graphics/cardback.webp` for backs.
- Represent cards with front, back, and thin edge geometry. Keep faces bright enough to read independently of scene lighting; use modest shadows for depth.
- Missing artwork produces a complete frame/text face with a placeholder. Texture-generation failure produces a labeled fallback card.
- Keep controls in screen space. Inspection moves the selected card toward the camera and turns it to face the viewer; show scrollable effective text beside it.

### State, animation, and input

- Store demo card identity, zone, order, selection, and inspection separately from meshes. Derive poses from that state.
- Animate draws over approximately 650 ms: rise from deck, travel toward the player, reveal, and settle into the hand.
- Animate plays over approximately 550 ms: lift from hand, travel above the table, rotate, and settle into the next slot.
- Animate inspection over approximately 250 ms each way. Closing returns the card to its current layout position.
- Serialize actions by disabling Draw, Play, Inspect, and Camera during movement. Reset and Back remain available and cancel active transitions safely.
- Resize cancels movement and snaps cards to the current state’s destination poses before reframing.
- Reduced motion defaults to the operating-system preference and can be toggled for the demo; it snaps transitions directly to their final poses.
- Support Tab navigation, Enter/Space activation, arrow-key card selection, and Escape to close inspection. Inspection is modal and prevents table click-through.
- Mirror visible labels, selected-card information, and deck counts into the accessibility bridge. Provide tap alternatives for all interactions; dragging and hover are optional and omitted initially.

## Validation and acceptance

- Add focused Vitest tests for demo state transitions, capacity limits, selection, reset, pose calculation, and canceled-animation recovery.
- Run `npm run typecheck`, `npm test`, and `npm run build -w @b5/client`.
- Verify the complete draw → select → play → inspect → close → reset → exit flow in an available desktop browser.
- Check all three camera presets at 1366×768 and 1920×1080, including hand/table capacity limits and inspection readability.
- Check keyboard-only use, reduced motion, missing artwork, rapid repeated input, resize during movement, and exit/re-entry without duplicate listeners or render loops.
- Perform a narrow-viewport and touch smoke check; full phone polish is deferred.
- Record frame timing and texture usage on the tested browser/hardware. Target smooth 60 Hz interaction on that desktop, without claiming untested-device performance.
- Confirm existing home, catalog, practice, and live-table flows still work. Report any browser or hardware verification that could not be performed.

## Delivery and next decision

Save this plan at the stated path, implement the isolated preview, and add a documentation-index link with launch instructions and verification results.

The prototype is complete when its interactions are reliable and the user can judge perspective, readability, and motion. A later decision will determine whether to connect Babylon.js to authoritative match observations; that migration is not implied by completing this demo.
