# Inspection conflicts — exact five

Ruleset: `published-original-v1`.

Enabled printings:

- `owner:327` Deep Scan — `conflict.deep-scan`
- `owner:482` Exposed — `conflict.exposed`
- `owner:1006` No Surprises — `conflict.no-surprises`
- `owner:1103` Plans Revealed — `conflict.plans-revealed`
- `owner:1395` Statement of Position — `conflict.statement-of-position`

## Sources

R1 conflict resolution, hidden agendas, and contingencies. Spec §8.3: an ordinary effect cannot target a hidden agenda unless it says so. Plans Revealed does.

- R2:p40:e1 (1999-08-12): a successful Exposed discards the targeted player's agenda at the end of the resolution round two turns later, before the victory check. A win on the conflict's own turn does not count. A win on either of the next two turns does.
- R2:p89:e2 (1999-01-14): Plans Revealed may target the initiator's own hidden agenda. The related "Hidden Drakh Agendas" entry has no ruling text, so it adds no Drakh restriction.
- R2:p113:e12 (1999-08-23): the owner of the targeted agenda chooses discard or the Statement of Position aftermath.
- R2:p114:e1 (1998-11-23): Statement of Position cannot discard a Major Agenda, and a Major Agenda is not a legal target.

No Deep Scan or No Surprises ruling changes the printed text.

## Behavior

A successful Deep Scan by less than 10 does nothing. For each 10 of margin, the initiator chooses one inspected hand card and puts it on the bottom of that player's draw pile. The review is mandatory for each full 10.

No Surprises can target any faction that has a Contingency in play, including the initiator. Any success reviews those Contingencies. The initiator may discard one per 10 of margin and may stop early.

Plans Revealed targets a hidden agenda, including the initiator's. The initiator guesses a title. The agenda is revealed if it is still hidden; a failed reveal requirement discards it. A correct title then discards it, including a Major Agenda. A wrong title leaves the revealed agenda in play.

Statement of Position targets a non-major agenda. Its owner discards that agenda or turns this conflict into an aftermath attached to it. While that aftermath is in play and unblanked, the agenda cannot be discarded, and it can be replaced only by a Major Agenda. Suppressing the aftermath lifts the lock.

Exposed lets Diplomacy and Intrigue oppose. On a win it records a deadline for the targeted player. At the end of the resolution round on the due turn, every agenda that player controls is discarded, including a Major Agenda, unless that player won a conflict on one of the two turns after the Exposed conflict.

Reviewing a hand or Contingencies is visible to the chooser and marks the conflict irreversible. A command snapshot still restores the position from before the command.

## Tests

`packages/rules-fixtures/src/phase4-inspection-conflicts.test.ts` covers the legal command, the nearest illegal target, the margin and title oracles, the same-turn win, the replacement lock, and snapshot restore. `apps/client/src/inspection-conflict-choice.test.ts` submits the Deep Scan card through the match session. The five-layer matrix uses `probeInspectionConflict`.

Focused batch: 95 tests passed in 12.7s (`.test-results/2026-11-05T19-06-52-289Z-batch-57928/summary.json`). Full validation: typecheck 21.1s, 4 deck-library tests, 33820 Vitest tests in 526 files, including 21821 matrix cases, zero failures. Wall time 509s (`.test-results/2026-11-05T19-08-09-531Z-full-25416/summary.json`). Pool 1233 enabled / 483 blocked / 13 overlay-linked.
