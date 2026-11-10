# Applied opposition — three printings

Sources, in consultation order: printed card text; Babylon 5 CCG implementation spec (fractions round up unless a card says otherwise; completed groups are used for “one for every N”); R1 conflict resolution (support and opposition are totals, and a participant is a character or fleet committed to the conflict); local Engine errata and R2 Not Meant to Be, 30 July 1999 (only the orange-bubble influence payment is retained when an event is reversed). No dated ruling names Solo Flight, Anti-Psi Training, or Brakiri Priest, and no project clarification changes this reading.

All three add a conflict-strength adjustment. The adjustment increases support or opposition. It does not add a commitment, and it does not contest the conflict.

## Solo Flight (owner:1375)

No influence cost. Rotate a ready character you control, then apply opposition equal to that character's current Diplomacy, Intrigue, Leadership, or half his current Psi. Half Psi rounds up. Full Psi is not an option. Zero is legal: the character still rotates, and no adjustment is recorded. A multi-side conflict is not a legal target because opposition has no side there.

“You may discard a card” is a required prompt with an explicit decline. If the hand has no other card, the prompt is skipped. Discarding another card returns this event to hand, face down. Reversing the play returns the discarded card to hand and moves the event to discard only if its entry generation and private hand identity still match that play's return. A later play or return to hand survives reversal of an older play. The rotation is the event's cost. Reversal does not unrotate it.

## Anti-Psi Training (owner:80)

Apply influence equal to the number of active factions, then target one initiated Psi conflict that is not multi-side. For the rest of that turn, any player may, as an action, rotate a ready character he controls to add +2 opposition. The character does not need Psi and does not become a participant. A second copy does not add a second +2 to the same rotation; the player chooses which active grant receives it. Leaving the turn closes the window. Each adjustment depends on the rotating character's action and is also linked to its granting event. Interference cancels that action's +2 and prevents the character from repeating the canceled action that turn. Reversing Interference restores the adjustment and removes its ban; reversing Anti-Psi Training refunds the influence and removes adjustments linked to that event. The separate character rotations stay.

## Brakiri Priest (owner:166)

Cost 6. As an action, rotate Brakiri Priest and discard a Non-Aligned character card from hand. The discarded card's personality must not have any version in play. Choose one printed ability that card could have used in an initiated conflict if it were in play, including alternate opposition abilities, then apply that printed rating as extra support or opposition. For example, Trakis can supply his printed Intrigue 2 against Exposed; he cannot do so against an ordinary Psi conflict. Military is excluded: a card in hand is not leading a fleet, and characters do not participate in a Military conflict with Military. A Military-only conflict is therefore not a legal use. Both support and opposition are offered on an ordinary conflict. This is a character action, so Not Meant to Be does not reverse it. Interference cancels its ongoing strength while the discarded cost stays paid; reversing Interference restores that strength.

## Tests

Legal use, the nearest illegal use, half-Psi rounding, printed versus current ratings, zero strength, no participant, snapshot restore, and event reversal. The client match session submits Solo Flight's ability choice and the optional return to hand.

The ten cases in `applied-opposition-regressions.test.ts` cover alternate opposition permission and its illegal neighbor, restored ability and side choices, both character-action cancellations, reversal of cancellation, the Anti-Psi repeat ban, independent event grants, and Solo Flight's return identity across repeated plays and new entries. The matrix uses the sampled printing and its conflict permissions as its legality oracle, checks actual strength deltas and paid costs, and requires successful completion for legal uses. Property probes mutate and replay the same engine, check faction resources and ownership, and compare both seat views after restore.

Review fixes: implementation spec §8.8 and the printed Interference text (owner:701) distinguish canceling ongoing action effects from reversing the event that granted them. No new rules interpretation or edition override is introduced.

## Validation — 10 November 2026

Focused batch: 83 tests passed in 13.3s (`.test-results/2026-11-10T18-33-52-477Z-batch-74524/summary.json`). Full `npm run test:validate -- --workers 4`: typecheck 30573 ms, deck-library 584 ms with 6 tests passed, Vitest 552361 ms, 35714 passed and 5 failed, wall 583580 ms (`.test-results/2026-11-10T18-56-01-665Z-full-86664/summary.json`). The five failures are the existing table-preview cases in `table-touch.test.ts` and `preview-status-isolation.test.ts`. Pool 1265 enabled / 451 blocked / 13 overlay-linked / 1729 owner.

Reviewed fixes: focused batch 137/137 passed, including ten new regressions, the client choice test, shared ready-action tests, and the three cards' sampled matrix (`.b5-experiments/opposition-fixes-20261110/validation/.test-results/2026-11-10T19-35-50-360Z-batch-78408/summary.json`).

Full review validation: TypeScript passed, all six deck-library tests passed, and Vitest passed 35,724 of 35,730 tests across 669 files. All eight card-matrix shards passed (22,405 cases). The full gate remains failed because of six table-preview tests: the five listed in the initial implementation validation plus the receipt/selected-outline case whose mock node lacks `freezeWorldMatrix`. Full report: `.b5-experiments/opposition-fixes-20261110/validation/.test-results/2026-11-10T19-36-53-236Z-full-70980/summary.json`. Validation was run on the current source snapshot, including the previously committed stationary-transform optimization.

All six UI failures also reproduce on the unchanged pre-fix review snapshot: `.b5-experiments/review-opposition-20261110-elevated/validation/.test-results/2026-11-10T19-45-21-493Z-batch-5972/summary.json`. The two test files, table-preview screen, and stationary-transform module match the validation candidate byte for byte. These unrelated UI failures remain scoped outside this card patch.
