# Action lifetime foundation (incomplete card batch)

Status: modifier provenance foundation implemented; **no new owner printing enabled**. The existing completed conversion batch remains at 566 enabled, 1150 blocked, 13 overlay-linked. This is not completion of the five-card readying batch.

The next batch is Good to Go (`owner:593`), Hour of the Wolf (`owner:656`), Shal Mayan (`owner:1346`), Sector 90 (`owner:1299`), and Interference (`owner:701`). All five remain blocked. No draft ready operation or card behavior is registered as an executable no-op.

## Implemented boundary

Successful activated abilities receive a saved `CardActionRecord` identifying source instance, entry generation, semantic ability key and rotation sequence. Direct ability modifiers and sustained boost modifiers created during that activation carry `cardActionId`. Nested operations from another source do not inherit this identity. Failed commands use the existing transactional rollback and cannot leave action records behind.

Derived ability calculation respects the modifier's own action dependency. A while-rotated bonus cannot revive merely because its source later rotates for another action. Action cancellation suppresses only that action's ongoing modifiers. Permanent modifications are completed results and remain effective. End-of-turn modifiers retain their established duration after ordinary readying or source departure. Source-dependent modifiers require the original in-play entry.

Internal disposition receipts preserve or cancel an action's modifier dependencies, with scoped reversal guarded by source generation and disposition revision. Reversal does not restore an old match snapshot or erase unrelated damage. These primitives are not yet connected to a playable readying effect or Not Meant To Be. Optional state fields preserve legacy untagged snapshots. New tagged modifiers with dangling action references fail closed.

## Evidence and boundaries still required

R1 v1.3b, Sustained Actions, distinguishes a card's sustained action from subsequent actions. The five cards' supplied text distinguishes preserving an action's effects from canceling ongoing effects. Indexed R2 evidence for the pending card work includes Hour of the Wolf `R2:p52:e3` (2000-02-07, leadership remains) and `R2:p52:e4` (1999-02-25, second fleet); Shal `R2:p109:e2` (1998-12-14, Crisis of Self prevents readying), `R2:p109:e3` and `e4` (1998-07-01, support retained and healing); Sector 90 `R2:p104:e10` and `e11` (1999-08-23, generated conflicts and completed draws survive). This foundation does not claim to implement those full interactions.

Remaining integration, before any enablement:

- Ready targets and mandatory/optional readiness costs, including another player's Hunted payment choice and Crisis of Self prohibition.
- Multiple simultaneous leadership links, their observation and damage handling, and preservation through the engine's sustain/Ready pump.
- Participation history and same-conflict restrictions; authoritative repeat-action restrictions for Interference.
- Provenance for non-modifier ongoing results (control, restrictions, blanking, temporary marks, conversion permissions and commitments), including delayed continuations.
- Full ready-operation receipts, event reversal, legal/illegal command and choice tests, named ruling interactions and five-layer coverage for exactly five printings.

`phase4-action-lifetime.test.ts` exercises real activations, lifetime distinctions, stale/new-entry rejection, revision-guarded reversal and JSON state/observation replay. It deliberately does not claim a complete ready-card interaction test. A regression helper now uses the match's actual catalog when testing a custom printing, preserving the original racial-filter assertions.

Validation: **7999 five-layer matrix checks and 317 focused/relevant regression checks pass**, including 18 new action-lifetime cases. Regenerated triage/coverage/inventory retain the same pool counts and zero coverage changes from this batch's baseline. Raw printing-field audit finds no changes. Whitespace check passes. Global typecheck still reports 277 existing diagnostics; none falls on an added/changed line or either new TypeScript file. No successful global typecheck, browser walkthrough, completed five-card batch, commit or deployment is claimed.
