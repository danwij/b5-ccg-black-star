# Directed participation — four printings

Sources, in consultation order: printed card text; Babylon 5 CCG implementation spec section 7 (participation records the committed ability and does not invent participation for an out-of-conflict attack); R1 participation and the Controller glossary (a character belongs to the faction of the player who controls it); local Engine errata and R2 (no dated ruling names A Call For Help, Hidden Pressures, Racial Command, or The Upper Hand). No project clarification changes this reading.

These four cards let a player choose a character's support or opposition. They do not change `controllerSeat` and do not make the character a card in the directing player's faction. Puppeteer, Racial Ties, and Sworn to Shadows stay blocked: their duration is not stated, and a Puppeteered character is not a card in the directing faction.

## A Call For Help (owner:4)

Cost 1. The only legal faction target is the single seat with the fewest Inner Circle characters. Ambassadors count. A tie leaves no target, so the event cannot be played. The acting player may be that seat.

"You may" is a real decline on a required prompt. Declining still plays the event and rotates nobody. Choosing a character rotates that character as part of the event, not as a second action. Race and faction participation gates, including Limited Strike's faction gate, are ignored. Ability, readiness, a positive relevant ability, participant caps, and non-racial trait requirements still apply. In particular, a character still needs Legacy or Crusade to join Well of Forever. The commitment's seat is the character's controller. Support counts for the chosen side when the conflict permits a side choice; opposition counts for the character's controller.

## Hidden Pressures (owner:637)

Cost 5. The target is a supporting character who is already rotated and has an active support or opposition on an initiated conflict. The acting player must rotate a ready character in play that they control whose highest current ability is strictly greater. Characters in hand, deck, discard, or the removed zone cannot pay this cost. The existing commitment then changes to the chosen role. Its seat stays the character's controller. Both roles are offered. A character who is not participating, or a rotator who is not strictly higher, is not a legal use.

## Racial Command (owner:1185)

Cost 1. Playing it opens a window for the rest of that turn. Any player, on their own action, may apply 5 influence and rotate a supporting character of that player's race, including a character controlled by someone else. The commitment's seat is the player who paid. Race and faction gates still apply to that player. A second copy does not add a second permission. Reversing the event, or leaving the turn, closes the window. A use already taken was a separate action.

## The Upper Hand (owner:1514)

Intrigue conflict, cost 0. It targets a character controlled by another faction. On a win it becomes an enhancement on that character, controlled by the conflict's winner. While the host is ready, the enhancement's controller may discard it as an action and have the host support or oppose a conflict as if the enhancer controlled the host. The host's controller does not change. A loss discards the conflict and does not create an enhancement. A rotated or neutralized host cannot be directed.

## Tests

Legal and nearest illegal uses, the race-restricted Rally the People join, snapshot restore, a failed command that spends nothing, and reversal of the recorded rotation and commitment. The client match session submits A Call For Help's rotate-or-decline choice.

`directed-participation-regressions.test.ts` adds the review counterexamples. Directed permission is serialized through contextual ability, conversion, and supported-side choices, including foreign-controlled characters directed by Racial Command or The Upper Hand. A Call For Help records its rotation and participation when the join actually completes, attaching late receipts to the original event play. Not Meant to Be reverses those effects after a chained choice without refunding the event's printed cost; the entire play consumes one action chance. Scoped admission reads neither reuse ordinary faction-restricted results nor change ordinary permissions afterward.

The five-layer matrix now uses the actual sampled character as the joining character, Hidden Pressures target, or Upper Hand host, and materializes sampled conflict printings as the actual conflicts. It asserts final controller, commitment, rotation, payment, and enhancement state, plus illegal neighbors such as Neutral racial-command targets and resolved conflicts. The property layer executes on its own engine, checks resource/ownership/zone/generation invariants, restores the settled views, and replays from the initial snapshot to identical seat views. The normal five-counterpart sample is retained.

Fixtures keep ambassadors in the Inner Circle. A sampled Inner Circle character is added alongside its ambassador, with the other faction's Inner Circle enlarged to preserve the unique minimum. Property and interaction probes assert the ambassador-position invariant.

## Review validation — 10 November 2026

All 14 named review regressions and the 94-check focused card batch passed. The final unfiltered `npm run test:validate -- --workers 4` run passed TypeScript and six deck-library checks, with 35,659 Vitest tests passing and five failing across 664 files. All eight matrix shards passed (22,357 matrix cases); no card-fix regression failed.

The full gate is **not green**. Its five failures are the pre-existing UI cases in `apps/client/src/table-preview/table-touch.test.ts` (four) and `apps/client/src/table-preview/preview-status-isolation.test.ts` (one). The same five failures reproduce on the untouched review snapshot, and those test files and their table-preview implementation match byte-for-byte. They are outside this card fix and remain unchanged.

Final report: `.b5-experiments/directed-fixes-20261110/validation/.test-results/2026-11-10T16-52-35-164Z-full-87868/summary.json`. Source/dependency provenance and the scoped UI comparison are retained in `validation-workspace.json`, `candidate-files.json`, and `ui-baseline-evidence.json` in that workspace. The baseline UI report is `.b5-experiments/review-directed-20261110/validation/.test-results/ui-baseline.json`. Generated coverage remains 1,262 enabled / 454 blocked / 13 overlay-linked.
