# Monitored Deal implementation verification

Monitored Deal (`owner:936`) and Psi Arbitrators (`owner:1148`) are enabled in `published-original-v1` under the explicit owner-approved policy `owner-2026-11-18-v1`. The imported owner pool now contains 1,716 enabled definitions, 13 normalized published-printing mirrors, and zero blocked definitions. Printed card text remains unchanged.

The supported scope is the finite structured vocabulary in [the policy](monitored-deal-policy.md). Accepted terms are public; drafts are private. Ordinary chat and audio bargains do not become contracts. Confirmed voluntary breach and literal inability share one 2-influence penalty budget per deal/player. Confirmed breach ends both parties' future duties; inability leaves remaining duties in place. Native influence floors and actual-loss reversal receipts apply.

## Final validation on 19 November 2026

- The unfiltered `test:validate -- --workers 3` gate passed: 50,503 Vitest tests passed, 0 failed, 0 pending. Typechecking and the deck-library tests also passed. Wrapper duration was 29.1 minutes, including dependency verification.
- The final focused card gate passed all 601 tests without skips, including all five matrix layers and the actual default five peers for each of ten types. Each card used all 50 sampled printing identities; no peers were substituted.
- Combined effect-suppression and legal-path rejection mutations each failed the expected mechanism plus 50 actual-peer cases for both cards. Four additional isolated card/variant runs each failed exactly 51 corresponding previously passing cases, proving that the dependent cards do not mask each other's coverage. All original engine bytes were restored before the full gate.
- The final full-gate source manifest matched before and after execution. Later finalization changes only documentation. No production or test source was changed after the successful full gate.

Native evidence covers ordinary play and printed costs; monitor departure after a legally paid rotation; optional Yes/No; exact mutual revision acceptance; private counteroffers during real replay guards; stable public ballots; direct and supplied opposition; ordinary and outside-conflict attacks; voluntary and mandatory war; foreign directors; deadline forfeiture; live attributable support; exact card commitments; whole ballot units; source reversal and reinstatement; actual clipped influence loss; and Coincidence/Premonition composition. Psi tests cover initial and explicitly identified fulfillment rotations, a rotated group's passive, sequential commitments, unrelated rotations, and topmost matching discard recovery. See [native validation boundaries](monitored-deal-native-validation.md).

The public reconstruction tests retain accepted contracts and public contribution timing while excluding private drafts, warnings, replay frames and command continuations. Operative directed-event plans stop compact simulation until resolved; harmless provenance receipts are strictly validated and omitted. Normal public planning remains available. Controller responses use only authorized observations.

The canvas overlay was exercised at desktop and phone viewports with real browser input, touch scrolling, exact-revision acceptance and warning confirmation. Communication tests cover independent chat, private-call consent, audience isolation, reconnect, stale call IDs and media teardown. Physical microphone delivery was not tested; see [client verification](monitored-deal-client.md).

## Retained local evidence

All evidence is retained under `.b5-experiments/monitored-deal-20261118-r2/`:

- `full-20261119-074122/` and `validation/.test-results/2026-11-19T06-41-29-531Z-full-29172/`: final configuration, source hashes, timings, replay data, full log and machine-readable results.
- `consolidated-20261119-070230/` and `batch-20261119-070333/`: final focused gate and unchanged-source proof.
- `canaries-20261119-070538/` and `independent-canaries-20261119-070752/`: mutations, configurations, exact failing assertion names and restoration hashes.
- `browser-review-canonical-token/`: desktop/phone screenshots, input results and source hashes. The complete canonical acceptance token is sent unchanged and never displayed as agreement prose.

Two earlier full attempts were interrupted after obsolete catalog assumptions were identified. Their partial logs and replay artifacts remain retained with interruption records; they are not passing-gate evidence. The obsolete expectations were corrected while retaining explicit blocked-definition and unknown-card rejection checks with enabled positive controls. The entire catalog package and affected lab/server/cost tests passed before the final full run.

For a fresh verification workspace, use `npm run experiment:workspace -- .b5-experiments/<fresh-run>/validation --assets`, then run `npm run test:validate -- --workers 3` inside that workspace. Preserve the workspace's dependency and runtime references with any retained evaluation evidence.
