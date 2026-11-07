# Sponsorship source batch — in progress

Selected exact-five blocked owner printings under published-original-v1: Arms Race (owner:88), Surgeon of Darkness (owner:1432), Transfer Point Io (owner:1559), Underground Railroad (owner:1583), Wade (owner:1649). This follows the completed sponsor-action batch, whose final full regression passed 17,941 tests. Finish this batch before selecting another. All five printings are enabled with complete behavior and validation, recorded below.

## Evidence and foundation

Read the card engineer contract/worksheet and mandatory implementation tests, the adjudication evidence procedure, existing sponsor-action evidence, relevant implementation-spec source/lifetime and reversal distinctions, and local R1 Irrevocable (lines 1880–1881). Scoped RE and clarifications have no named entry for this group. Local R2 named subject/related/full-text search found Arms Race R2:p10:e3, Surgeon of Darkness R2:p116:e7 and Luxuries of Homeworld R2:p67:e3. No named entry was found for Credit Chip, Transfer Point Io or Underground Railroad. R3 Published Cards Errata was retried on 2026-10-24 and remained inaccessible; no unseen erratum is claimed. R4 is an index only.

R1 defines Irrevocable as protection from negation, cancellation, blanking, reversal and targeting that directly discards the card. R2:p116:e7 and p67:e3 explicitly preserve internal discard mechanics, including Luxuries of Homeworld sponsored by Surgeon of Darkness. Acquired Irrevocable is granted to the sponsored Character Enhancement's entry, rather than continuously tied to the sponsor's presence. Replacing or returning the same instance creates a new entry and clears the grant. Capture/control transfer and attachment movement within one entry preserve it.

Implemented a reusable typed character descriptor, sponsoredCharacterEnhancementsIrrevocable. Authoritative enterPlay grants entry-local sponsoredIrrevocable provenance only when the actual source sponsors a Character Enhancement and its text is active. Other sponsors, non-character enhancements, put into play, return and replacement do not obtain the grant. The shared cardIrrevocable query recognizes the acquired keyword while the recipient is in play. It remains independent of later sponsor blanking/removal. Printed card data is unchanged.

The foundation was first validated with fixture.character.irrevocable-sponsor. The complete Surgeon behavior now combines this acquired keyword with its rotation and own-token discount actions.

## Whole-card worksheets

### Arms Race — owner:88, cost 0

Choose a race toward which the acting race has current tension at least 4; honor R2:p10:e3's own-race/civil-war restriction and fleet counting. Rotate the ambassador as part of this action and choose a fleet to sponsor immediately with a discount equal to the number of in-play fleets loyal to the chosen race. Counts must use actual current race/loyalty, not an owner's race or the acting faction alone. Resolve separate optional choices for players of other races to raise their tension toward the actor. Preserve meaningful declines, snapshot/replay, costs, entry versus token receipt and reversal provenance.

### Credit Chip — owner:295, cost 5

Character enhancement. The host may discard it to reduce an action's influence cost by 2. Integrate the optional source/payment with the host's relevant authoritative action costs and all meaningful alternatives, rather than providing a next-sponsor-only or arbitrary faction-wide discount. Specify discard timing, affordability, consuming one actual enhancement entry and preserving the cost when the later effect is reversed. Existing Acolyte payment choices are reusable, but do not settle this card's full action scope by themselves. Deferred on 2026-10-24: the narrow unresolved question is which actions belong to the host for this payment (versus arbitrary faction actions). No named R2/RE clarification settles that scope and R3 remains unavailable. It remains blocked; Wade replaces it in the exact-five batch.

### Surgeon of Darkness — owner:1432, cost 5

Rotate for one Chaos Token on this character. Offer any number, including zero, of this character's own Chaos Tokens to reduce the next Character Enhancement that this same character sponsors during this turn, one per token. Bind the bank to the source entry; do not consume it on a different sponsor or non-Character Enhancement. Complete optional selection, one-time consumption, expiry and cost quotes before mapping the card. Character Enhancements it sponsors acquire Irrevocable, with the implemented entry-local foundation and R2's internal-discard exception. The keyword grant is not an ongoing aura.

### Transfer Point Io — owner:1559, cost 6

Location Military may only oppose conflicts targeting this location. Offer an optional joint rotation with the actual character sponsoring a non-character card. Discount by the number of Trade Pacts in play, using the existing native sponsorship action and preserving source/companion entries, ordinary and extra rotation costs, current count, affordable alternative sponsors and paid consequences. A discount-only mapping without the location restriction is incomplete.

### Underground Railroad — owner:1583, cost 6

Discard whenever its faction contains a Psi Cop, including later sponsorship/entry, changing control/loyalty and relevant text/trait changes. While ready, discount sponsorship and promotion of Neutral teeps by 2, using fully healed teep classification and the correct race predicate. Its rotation action targets a Neutral teep and prevents attacks against that entry using Psi until turn end, through the native attack-permission mechanism. Neutralization does not blank source text. Do not replace the printed ready requirement with an unneutralized-only condition. Preserve costs, legal/illegal targets, expiry, source/target generations and real choices.

## Foundation checkpoint (before whole-card implementation)

Eleven focused foundation tests pass: native sponsorship and payment, actual versus other sponsor, blanked source, source departure/serialization, three distinct non-sponsor entry methods, non-character enhancements, re-entry reset, control transfer, illegal external discard command/target and permitted internal discard. This is not five-card completion. Five-layer owner probes, remaining complete behaviors, semantic client interactions and exact-five enablement remain pending.

Foundation verification on 2026-10-24: **17,952 / 17,952** full-suite tests pass, including **12,517 existing five-layer matrix cases**. The 11 focused source-foundation cases pass. Type checking retains the 260 baseline diagnostics, with no diagnostic on added lines/new files, and `git diff --check` passes. Triage, coverage and blocked inventory were regenerated and every owner-pool object compares unchanged with HEAD: **762 enabled / 954 blocked / 13 overlay-linked / 1,729 total**. The backlog now has 72 packages, 35 assessed blocked printings and 919 unreviewed.

These results validate the generic foundation, not the five pending cards. Their owner matrix probes, full behavior mappings and client coverage remain required. No commit or push was made.

## Wade � owner:1649, cost 8

Read the complete owner wording and searched local RE, clarifications and R2 for Wade; no named entry was found. Sum current Psi of in-play characters by actual non-Neutral race. Only a unique positive highest racial total supplies a discount, equal to the actor's directed tension toward that race; tied totals and no qualifying race give zero. The actor has no normal tension toward its own race. Recompute at sponsorship and promotion payment, retaining ordinary foreign doubling, the Inner Circle surcharge on promotion and the zero floor. Wade's own current in-play Psi participates in promotion totals. No printed value is mutated.

## Completed typed mechanics

- Surgeon rotates through the normal activated-action pipeline to gain one own Chaos Token. A separate serialized count choice allows zero through its own current count without a rotation cost; a rotated character may use that action under R1 lines 522�526. Payments accumulate in an entry-local, current-turn bank. Only the actual sponsor's next Character Enhancement sponsorship consumes it. Other sponsors, other card types and non-sponsor entry methods cannot spend it. The paid bank survives later text blanking; acquiring Irrevocable requires active text at actual sponsorship. Entry replacement and turn change prevent old-bank reuse.
- Transfer Point Io uses the normal sponsor/host choices, then an optional serialized location rotation. It counts all in-play cards named Trade Pact, regardless of controller; Trade Pact itself remains blocked and is represented by a named dependency fixture in tests. The printed conditional count is implemented rather than hardcoded to zero. Actual source/sponsor generations, live count and affordability are rechecked before payment. The native location participation query already permits only opposition against a conflict targeting the location.
- Underground Railroad's ready-only discount distinguishes rotated, neutralized and blanked states. Neutral teep classification uses fully healed Psi and actual loyalty. A live controlled Psi Cop continuously discards the group, including after later entry/control/text changes; neutralization does not blank the mandatory text. Native targeting grants an entry-local Psi attack prohibition through the shared source/effective attack-ability query. It survives the group leaving, expires at turn end, and does not follow a new target entry. Ordinary Intrigue attacks remain legal; Psi conversion does not evade a Psi source prohibition (C03 / R2:p62:e6).
- Arms Race lists legal race/fleet combinations at current directed tension at least four, rotates the ambassador and sponsors immediately through native enterPlay. R2:p10:e3 excludes own-race targets outside Civil War and adds actor-controlled own-race fleets when a Civil War actor targets another race. R1's global racial-card exception retains whole-race fleet counting. The Civil War political target uses the relevant faction key with inherited racial tension fallback. Each player of another political race separately chooses raise or decline; the selected target race's player also has this choice. Fleet mode entry decisions complete before those responses. Sponsorship and later directed tension effects have event-linked reversal receipts; event play costs remain costs. Changed entries are rejected and independent later actions are not rewound.

## Whole-card validation

Focused engine, acquired-keyword and semantic client tests are in phase4-sponsor-source.test.ts, phase4-sponsor-source-foundation.test.ts and sponsor-source-choice.test.ts. Matrix probes use sponsor-source-fixtures.ts with explicit enhancement, character, fleet, location, conflict, group and agenda type interactions. Full regression and final matrix results are recorded in the final checkpoint below.


Ongoing-action audit: token-bank payments retain individual action ids, so canceling the latest bank removes only its still-unused grant and does not refund spent Chaos. Reversing that action disposition restores its original unused contribution. Combat restrictions now retain the native source action id as well: canceling the group's action removes its ongoing protection, whereas source departure alone does not erase its stated turn duration. Existing event-created restrictions have no rotating-source dependency. Native Not Meant to Be reverses Arms Race's exact fleet sponsorship, ambassador rotation and optional tension receipts together. Independent later entries/actions remain outside the receipt.

The first complete regression before the additional action-disposition checks passed 18,085 tests. The final run including those checks passed, as recorded below.


## Final verification � 2026-10-24

Enabled exactly **Arms Race (88), Surgeon of Darkness (1432), Transfer Point Io (1559), Underground Railroad (1583), Wade (1649)** in published-original-v1. Credit Chip (295) remains blocked with the separate action-scope question documented above.

**18,088 / 18,088** full-suite tests pass, including **12,615** five-layer matrix tests. The selected five printings pass **98** matrix cases. Dedicated coverage includes **35** whole-card/source tests, **11** acquired-keyword foundation tests and **3** semantic client tests in that full run. A final UI-only Civil War label refinement then passed the client suite with **4 / 4** tests, distinguishing separate factions by display name; no rule behavior changed after the full run. Native Not Meant to Be reversal and the existing **63** ready-action regressions pass. Typechecking retains the 260 baseline diagnostics with no errors on changed lines or in the new batch files. Whitespace checks pass.

The exact-five audit compared every generated owner-pool object with HEAD: only the five behavior mappings/coverage records changed, and every raw printing field remained unchanged. Generated pool: **767 enabled / 949 blocked / 13 overlay-linked / 1,729 total**. Regenerated triage, owner coverage, blocked inventory and backlog; **73 work packages**, **31 assessed blocked**, **918 unreviewed**. New source hooks and the Credit Chip deferral are documented in card-mechanics.md and the backlog plan. No commit, push or deployment was made.
