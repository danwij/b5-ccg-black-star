# Tension conflicts — exact three

Ruleset: `published-original-v1`.

Enabled printings:

- owner:107 Attack Outpost. Military conflict. Cost 0. Behavior `conflict.attack-outpost`.
- owner:260 Condemn Deportations. Diplomacy conflict. Cost 0. Behavior `conflict.condemn-deportations`.
- owner:1170 Punitive Sanctions. Diplomacy conflict. Cost 0. Behavior `conflict.punitive-sanctions`.

## Readings

R1 clamps tension from 1 to 5. A change that would pass 5 stays at 5. "Already 5" is read before the increase, so an increase that lands on 5 is not the same as a tension that was 5 when the effect began.

Attack Outpost targets a location controlled by another faction. The location must not be a homeworld, and the initiator's tension toward that faction must be at least 3. Same-race faction tension uses the faction keys. The mutual increase happens when the location is chosen, not only if the conflict succeeds. If either directed tension was already 5, the initiator enters war with that faction first. Cross-race war uses the normal war entry. Same-race war starts civil war. Success discards the location. Failure does not.

Saved location choices revalidate the source and target entries, controller, homeworld status, and current tension before accepting the target. The conflict retains the location entry generation; if that entry leaves play, the reward does not discard a later entry or throw while resolving a missing target.

Discarding that conflict while it is still empty reverses the recorded tension deltas and removes only war relations this declaration added. A civil war started by the declaration records each actual unrest delta, its civil-war flag, and the identities and political metadata of its new internal war relations. An unrest already at 5 therefore stays at 5 when the declaration is reversed. Reversing the discard restores those exact effects without starting a new civil war or replaying clamped unrest. Entering war still ends other diplomatic states through the existing war entry. Those ended states are not rebuilt when the empty conflict is discarded.

Condemn Deportations targets another race. On success, every other race's tension toward the target race increases by 1. If any of those tensions was already 5, each faction of the target race loses 1 influence. The loss happens once, not once per race that was already at 5. A tension that only reaches 5 does not cause the loss. A failed conflict changes neither tension nor influence.

R1 p.30 Civil War and implementation spec §9 require separate political race endpoints while a race is split. Condemn Deportations may target another breakaway faction even when it has the initiator's printed race; it raises incoming tension only toward that selected political race and applies influence loss only to that race's faction. Unsplit races still share one tension change and each affected faction loses influence once. New split endpoints inherit their previous racial tension until they acquire their own stored value. Attack Outpost and Punitive Sanctions use the same current faction-tension calculation for declaration and submitted choices.

Punitive Sanctions targets one faction at tension 3 or higher, including a faction of the initiator's race. On success, each non-neutralized fleet and location that faction controls takes 1 damage, including rotated cards, plus 1 for each active Free Trade state that faction is in. Two relation records of one treaty count as one state. The damage is not an attack, so attack resistance does not reduce it. A neutralized card takes none. A win by 5 or more also makes the target lose 1 influence. A smaller win does not.

## Tests

`phase4-tension-conflicts.test.ts` covers a legal outpost discard, a failed conflict that keeps the location, war only from a tension already at 5, empty-conflict reversal and reversal of that reversal, a homeworld and a tension below 3, the already-5 influence loss, one treaty counted once, a neutralized fleet, and the margin of 5. Those resolution checks score the conflict directly and bypass the optional damage-protection prompt so the printed damage stays visible. A real command still offers that protection. `tension-conflict-choice.test.ts` submits the location choice through MatchSession. The five matrix layers use `tension-conflicts-fixtures.ts`.

The homeworld type sample now places a sampled conflict's required faction marks on the target ambassador before resolution. Resist Control's win purges one Vorlon mark, and the sample had no such mark.

The 19 reviewed regressions in `tension-conflicts-regressions.test.ts` cover the same-race sanction target, separate and inherited civil-war tensions, selected versus unsplit Condemn targets, six invalid saved location choices, departed/reentered location rewards, capped unrest, exact civil-war relation restoration, and civil wars that ended or were replaced after the original declaration. An authoritative pass resolves Punitive Sanctions through the normal command path and verifies rotated assets take non-attack damage. The Attack Outpost type sample now resolves each sampled legal location through the discard reward and uses printed traits/name to identify illegal homeworlds.

## Validation

Focused batch: 48 passed, 0 failed, 12012 ms. `.test-results/2026-11-10T20-37-37-959Z-batch-89932`.

Full gate: typecheck and deck-library passed. Vitest 35764 passed, 6 failed, 543363 ms. `.test-results/2026-11-10T20-53-15-381Z-full-61556`. All 6 failures are in `apps/client/src/table-preview`. This batch did not edit those files.

Owner pool after triage: 1268 enabled, 448 blocked, 13 overlay-linked, 1729 owner.

## Review fixes and validation — 11 November 2026

Before fixes, the new discriminating batch reproduced 14 failures while the supplied 48 checks passed (`.b5-experiments/tension-review-fixes-20261111/validation/.test-results/2026-11-11T07-28-10-310Z-batch-75680/summary.json`). The final focused batch passed all 75 checks, including 19 regressions, shared politics checks, the client choice test, and the three cards' sampled matrix (`.test-results/2026-11-11T07-36-23-584Z-batch-84144/summary.json`).

Full `npm run test:validate -- --workers 4` passed TypeScript and all six deck-library tests. Vitest passed 35,783 of 35,789 tests across 672 files; all eight card-matrix shards passed (22,436 cases). Full report: `.b5-experiments/tension-review-fixes-20261111/validation/.test-results/2026-11-11T07-38-56-245Z-full-61152/summary.json`.

The full gate remains failed because of six unrelated table-preview tests: damage labels during modal inspection, desktop conflict-reader scrolling, the compact/desktop drawer alternatives, desktop menu tab visibility, reflow hit regions, and the receipt/outline mock missing `freezeWorldMatrix`. The failure names match the pre-fix full report `.test-results/2026-11-10T20-53-15-381Z-full-61556/vitest.json`; the relevant UI sources and tests are unchanged by this patch. The first review full run stopped on two test-fixture type annotations, which were corrected before the final full gate. All reports are retained.
