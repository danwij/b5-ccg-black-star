# Racial event five

Status: **complete**. All five printings, required validation and documentation are finished. No incomplete work remains; stop after this batch. Clean start at HEAD `ffa488c`; baseline pool 992 enabled / 724 blocked / 13 overlay-linked. Previous two batches are committed. No commit, push, deployment or other-chat messaging is authorized.

## Exact printings and whole-text worksheet

Only `published-original-v1` coverage is added. Each mapping has an exact ID/name/normalized full-text guard; raw text, artwork, identity and printed costs remain immutable.

- **owner:171 Brevari!**, cost 5, `event.brevari`. Target any legal character. Centauri gains +1 to its existing nonzero abilities through turn end; Human gains one attack damage resistance; Narn suffers one ordinary non-attack damage; Minbari gains one temporary Strife; Non-Aligned except Pak'ma'ra applies up to one available influence. Neutral/unlisted races legitimately resolve without an effect. The nonzero recipe does not invent an absent Military or zero Psi; an explicitly possessed Military is included.
- **owner:522 Flarn**, cost 5, `event.flarn`. Minbari receives the generic all-ability bonus (including zero non-Psi abilities, unlike Brevari's specific clarification), Human rotates for no effect, Narn/Centauri suffers one non-attack damage, and the same Non-Aligned/Pak'ma'ra branch applies. Use the recipe's boost race and Human/second-damage distinctions, rather than treating Flarn as Taree. Intentional damage to your own faction remains prohibited.
- **owner:1117 Power Play**, cost 0, `event.power-play`. Choose a character you control and an unrest increase from zero through the remaining maximum (five). Recheck the current ceiling, target generation/control and positive Shadow-mark legality before committing. Increase unrest as the cost and give the target Shadow Marks equal to the actual change. Marks are permanent effects; unrest history is independently restorable and is not refunded by event reversal. At maximum unrest the legal zero choice grants zero marks.
- **owner:1718 You Know My Reputation**, cost 1, `event.you-know-my-reputation`. Choose any ready legal controlled fleets, including none. Validate their entries and total rotation costs, then perform their normal rotations/triggers once. Give the current ambassador a turn-long Diplomacy bonus equal to his Destiny+Shadow+Vorlon total plus the chosen fleet count, evaluated at play after costs. Later marks do not recalculate this issued bonus. Reversing it removes the ability bonus, preserving paid rotations and printed influence.
- **owner:1696 Wisdom of G'Quan**, cost 4, `event.wisdom-of-gquan`. Reject while the faction has any Shadow Marks. Current controlled Narn characters gain three attack-only damage resistance for the turn. Five Destiny Marks at play also creates an optional turn-end return: hand, top of deck, or decline. That eligibility is fixed at play, independent of later marks. Normal event discard does not cancel the issued resistance/return permission; leaving that discard entry early cancels an unused return. Recipient replacement/re-entry cannot inherit the old entry's resistance.

## Source chain and decisions

Inspected 27 October 2026: local R1 `rule_books/1. B5r13.md`, Psi Corps v1.3b, 10 March 2000, Abilities/Psi p4, costs and influence, marks, race/species, events, damage resistance, turn end and glossary; local RE `rule_books/2. Enginechanges.md`, 10 November 2006 published-card errata, contains no named override for these five. Engine functional changes remain outside the original profile. Applicable specification timing, costs, typed effects, generations and reversal sections and current clarifications/decisions (including D01) are retained.

Local normalized R2 `packages/card-catalog/data/rulings-r2.json` and the primary rulings PDF were inspected; the latter was retrieved 27 October 2026 at `https://obj.vassalengine.org/images/b/b1/Rulings.pdf`:

- **p14:e6, 21 October 1999**: Neutral targets may have no effect; Brevari's nonzero ability clarification. **p93:e11, 16 November 1999**: generic boosts may raise already-positive Psi, but not create it from zero.
- **p90:e5, 26 August 1999**: Power Play uses the unrest delta, including zero at the maximum. **p67:e2/p90:e7, 25 January 1999**: Luis Santiago can reverse the unrest change independently of the marks.
- **p50:e8/p90:e8, 15 January 1999**: prevention means no actual unrest cost paid and no marks. High Level Connections remains blocked separately; no runnable interaction with it is claimed here. **p90:e6, 17 February 1999**: Sheridan's separate extra-mark rule is not a per-mark multiplier; that John Sheridan printing also remains blocked.

The original own-intentional-damage prohibition and attack-only resistance policy already used by Taree are retained. Variable event quantities are evaluated at play, consistent with existing Victory in My Grasp's ambassador-mark quantity; ongoing while/source-dependent modifiers remain distinct. No named R2 override was found for the other three printings. R3 Published Cards Errata was attempted and reported inaccessible; unavailable page contents are not claimed.

## Typed mechanics, choices and lifecycle

Trusted recipe fields and `racialEvent` operations compile the supplied text; imported prose is not executed. Public native `racial-event-options` choices store source/target/fleet generations. Power Play uses a mandatory amount list; Reputation uses a min-zero multi-select with explicit confirmation, including the empty selection. Final validation occurs before payment and rotation. Existing damage, species, mark compatibility, forced influence application and temporary modifier receipts remain authoritative.

The new `eventRecovery` receipt and optional MatchState records persist Wisdom's end-turn choice without callbacks. The hand/deck destination stays private through normal projections; deck return is placed first in deck order. An unused offer is cancelled when the source leaves discard. A completed return can be reversed only while that recovered entry/destination remains unchanged, rather than rolling back unrelated actions or the turn. End-turn selection resumes the normal victory/expiry/next-turn path exactly once.

A native lifecycle fixture exposed pre-existing temporary attack resistance leaking across responsorship. `enterPlay` now clears that old entry-local field; it does not cancel other cards' current grants or refund costs. Existing Taree behavior is regression-tested separately and its generic non-Psi-zero treatment is not silently narrowed by the new recipes.

## Validation

**114 focused checks pass**: 55 native whole-card/branch/illegal/cost/interaction/snapshot/reversal cases, three MatchSession cases, and 56 exact-printing matrix cases. Native tests include Pak'ma'ra and Neutral, ordinary versus attack damage, nonzero and explicit Military/Psi, target/control/generation rejection, unrest ceiling and zero increase, Luis Santiago, real Ipsha Battleglobe rotation income, zero fleets, source discard departure, snapshot/resume at new choices, all three recovery destinations and post-return reversal, expiry and recipient responsorship. MatchSession tests use actual target/amount, fleet toggle/confirm and turn-end return choices; no browser visual QA is claimed.

All five matrix layers dispatch to native whole-card probes. Character samples cover both drinks, Power Play and Wisdom; Reputation samples characters in the ambassador role where legal and fleets as rotation costs. Final evidence follows.

The generated backlog was stale because the older suspended-free-trade package incorrectly assigned Pride of the Kha'Ri 1132 instead of Popular Tariffs 1112, duplicating the Flagship package and causing the generator to reject the plan. The assignment is corrected from the actual catalog and completed worksheet. Successful regeneration is verified against the current source plan. Current regenerated pool: 997 enabled / 719 blocked / 13 overlay-linked.


The independent source review adds a discriminating Brevari-versus-Flarn fixture: the former's specific nonzero clarification is not copied onto Flarn's generic all-ability bonus. The final focused run passes **114 checks** (55 native, three MatchSession, 56 matrix). The final full regression passes on these sources; earlier interrupted runs are not full-suite evidence.


## Final result

**25,668 tests across 292 files passed**, zero failures, including **all 17,739 matrix cases** (1,059.34 seconds). Focused validation contributes **114 checks**: 55 native, three MatchSession and 56 exact-printing matrix cases. Final compiler diagnostic multiset: **249 before / 249 after, added []**. `git diff --check` passes.

The exact-five audit confirms only behavior refs, coverage state and coverage notes changed for owner:171, 522, 1117, 1696 and 1718. All raw card text, artwork, identities and printed costs are unchanged. Prior conflict-boundaries, participation-policy and race-mark fixtures remain byte-for-byte unchanged from the clean-start baseline. All four reports are regenerated, and the backlog reflects the corrected Popular Tariffs assignment and actual prior completion.

Final pool: **997 enabled / 719 blocked / 13 overlay-linked**. Changes are intentionally uncommitted. No push, deployment or other-chat messages. This invocation stops after these five; the next authorized invocation may select a new batch.
