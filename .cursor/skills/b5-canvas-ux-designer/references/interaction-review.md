# Canvas interaction review

## Walk the main tasks

Test sponsor, promote, support/oppose, attack, repair/heal, optional contingency reveal, multi-side support, vote, aftermath, search, discard order and rules selection. Record unnecessary decisions separately from deliberate strategic choices.

For each task, check visible intent, legal target discovery, cost preview, optionality, submission state, server acknowledgment, effect explanation and focus recovery. A single mandatory option can resolve automatically; selecting between equally priced sponsors can still affect strategy.

## Layout and states

Use consistent spacing, font scale, panel padding, hover/selected/disabled/pending states and semantic colors. Establish a minimum readable inspector size. Provide full text through wrapping or scrolling, never hidden clipping. Keep own resources separate from global influences and directional politics.

Exercise long names, long effective text, a neutralized character with attachments, many tokens, many opponents and an empty/missing-artwork card. Modal controls must fit inside their clipped region and not send clicks to cards underneath.

## Coordinates and device matrix

Check bounds-to-logical-to-camera-to-object transforms under device-pixel ratio, browser zoom, a rotated card, pan/zoom, resize, orientation and mobile keyboard opening. Remember a graphics backing pixel is not a logical pointer pixel.

Test keyboard-only completion, visible focus, screen-reader labels without hidden identities, IME composition, touch pointer cancellation, tap alternatives and reduced motion. An invisible native input is permitted plumbing; visible board/menu elements remain canvas.

## Animation/reconnect

Disable animations and ensure identical legal behavior. Reconnect during movement and rebuild from the latest server projection. An interrupted transition must not leave cards unclickable or generate repeated commands.

## Official implementation references

- [PixiJS render loop](https://pixijs.com/8.x/guides/concepts/render-loop): verify APIs against the actual installed version.
- [Canvas optimization](https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Optimizing_canvas).
- [Pointer Events](https://developer.mozilla.org/en-US/docs/Web/API/Pointer_events).

Use browser tests as evidence only for the browsers/devices actually exercised.
