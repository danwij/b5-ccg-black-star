# Primitive requests

## Decided (vocabulary v0.1, 2026-11-30)

- Substring match on an array element's field: matchers `{"$includes": ...}` / `{"$matches": ...}` inside `partial` / `some` / `none` values.
- Deep key absence on a public capture: expectation kind `noKey`, and `{"$engine": true}` / `{"$catalog": true}` arguments for `call`.

## Original requests

- packages/rules-fixtures/src/phase3-match.test.ts :: Phase 3 multiplayer politics exit > three seats exercise League vote and finish by power victory: needs an expectation that an array element's string field contains a substring, because the original asserts `engine.state.events.some((event) => event.summary.includes("passes"))`; `some` only compares fields by equality, and `contains` on the array needs the whole summary string. Proposed: an `expect` kind `some` whose field values also accept `{"includes": "passes"}` (or a `some` with `"substring"` on a named key), applied to `state.events` with `summary`.
- packages/rules-fixtures/src/phase4-monitored-event-copy.test.ts :: Monitored Deal composes with real event copies > Premonition waits for the copied Monitored opening before resuming the original action restart=false: needs a negated deep-key check on the public-state capture, because `sponsorPremonition` (via `assertStoredPrivacy`) asserts `JSON.stringify(capturePublicState(engine, NARN, catalog, view))` does not include `"premonitionStored":`, `"premonitionReplays":`, and nine other keys; `expect` kinds only look at one path level, `none` matches partial array elements, and `call` cannot pass the engine or catalog. Proposed: an `expect` kind `absentKeyDeep` (for example `{"op":"expect","path":"$ctx","absentKeyDeep":"premonitionStored"}`) plus a way to bind the public capture, e.g. `invoke` of `exportPublicReconstruction` with `{"$path":"view.seat-narn"}` as observation.
- packages/rules-fixtures/src/phase4-monitored-event-copy.test.ts :: Monitored Deal composes with real event copies > Premonition waits for the copied Monitored opening before resuming the original action restart=true: needs the same negated deep-key check on the public-state capture as the restart=false variant, because `sponsorPremonition` runs the same `assertStoredPrivacy` for both. Proposed: the `absentKeyDeep` expectation described for restart=false.

## Open

- packages/rules-fixtures/src/phase4-monitored-event-copy.test.ts :: Monitored Deal composes with real event copies > Premonition (both restart variants): resolved by vocabulary v0.1 (`noKey`, `$engine`/`$catalog` call arguments). Translated and passing in phase4-monitored-event-copy.json.
