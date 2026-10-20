# Readying and action lifetime batch

Completed 2026-10-20 for `published-original-v1`. Exactly five owner printings move from blocked to enabled:

- Good to Go `owner:593` — `event.good-to-go`.
- Hour of the Wolf `owner:656` — `event.hour-of-the-wolf`.
- Shal Mayan `owner:1346` — `character.shal-mayan`.
- Sector 90 `owner:1299` — `location.sector-90`.
- Interference `owner:701` — `event.interference`.

Pool: **571 enabled / 1145 blocked / 13 overlay-linked**, 1729 total. Raw printing text, costs, marks, abilities, identities and artwork references remain unchanged. No other printing is enabled by these guarded mappings.

## Behavior worksheet

Good to Go pays its printed one influence and rotates a chosen ready controlled location as a cost, then readies a rotated controlled fleet. Its ongoing action remains effective; the fleet cannot participate in a conflict it has already participated in this turn. The location rotation is a cost and is not reversed by Not Meant To Be.

Hour of the Wolf pays three influence and readies a rotated Inner Circle character, including another player's character. Shal rotates and applies five influence for the same target scope. Both preserve the previous action and its conflict contribution, with a same-conflict participation prohibition. A neutralized character can be readied for healing without removing neutralization, damage or the same-turn neutralization action ban. Crisis of Self prevents these readying effects. Hunted gives the target's current controller a public pay/decline decision; the event/activation's costs are already paid. Declining leaves the target rotated and installs no ready restriction. The secondary Hunted payment is not a direct printed ready-event effect refunded by its reversal.

Sector 90 uses the ordinary location restriction: Military can only oppose a conflict targeting that location. Its action rotates the location and applies rounded-up half of a controlled group's defined printed cost. It readies that group and cancels the ongoing effects of its previous action. It does not reverse completed draws, searches, damage, resource changes or an already-generated conflict. The group may act again.

Interference targets another player's rotated in-play character and applies influence equal to its highest current ability, evaluated when the target is committed. It readies that character, cancels the last action's ongoing effects and prohibits repeating that action this turn. The action identity distinguishes a printed activated ability from other abilities and ordinary support, opposition, attack, leadership, healing, sponsorship, promotion, building and repair. A prohibition does not ban every different action the character could take. The influence application is an effect-text payment and uses the existing event reversal ledger.

## Shared authoritative mechanisms

`ReadyActionSpec` and `readyAction` define target conditions, preservation versus cancellation, repeat restrictions and dynamic costs. Shared legal target checks run in previews and at execution. Ready-cost, sustain and led-fleet choices persist source/target generation and payer information and resume through the existing semantic decision API.

`CardActionRecord` gives an activated or ordinary action a saved identity, source entry, semantic key and rotation sequence. Direct and sustained modifiers, conversion permissions, temporary blanking, combat grants, temporary control and turn rules depend on that identity. Cancellation affects those ongoing dependencies without restoring a prior match snapshot. Completed results and permanent changes survive. Independent grants of the same protection remain independent. Temporary combat grants use derived accessors rather than a single overwritten boolean/amount; existing numerical regression assertions were migrated to these derived effects. Conversion fixtures still assert the exact permission values while permitting the added provenance property.

Participation history belongs to a source entry and turn. Preserved commitments remain participants; canceled commitments are removed with scoped receipts for reversal. Ready restrictions apply to ordinary participation and fleets bringing their leaders into a conflict. Non-participant strength permissions remain separate. Turn-scoped restrictions/history expire at EOT and do not attach to a new entry.

A character may retain leadership while ready and may then lead a second fleet. Common ability, participation, attack, damage and observation paths consider every current leadership link. Links track the fleet's entry generation. Multi-action sustain choices allow retaining individual leadership/boost actions independently, while preserving the existing single-action choice IDs. Lennan has a persisted fleet choice when multiple led fleets can be repaired. Clearing leadership and reversing that operation handle multiple links. Public observations retain `leaderOf` and optionally expose `leadingFleetIds`.

Ready receipts own only their disposition revisions, guard/ban and canceled commitments. Reversals preserve unrelated damage and completed subsequent actions, refuse new entries and stale disposition revisions, and only restore the original rotation when no intervening action/rotation replaced it. The three events have command-level Not Meant To Be tests; Shal and Sector 90 activations are not event plays.

## Evidence

Read the card engineer and engine engineer skills, worksheet, project contract and implementation-test rule. The original profile uses R1 v1.3b, Sustained Actions and Ready and Rotated Cards; current C13/C22/C24, D01 and existing reversal decisions remain applicable. No Engine functional rule is imported into the original profile. Local RE has no named correction for these five cards.

Verified the indexed R2 passages: Hour of the Wolf `R2:p52:e3` (2000-02-07, leadership remains and fleet neutralization affects the leader), `R2:p52:e4` (1999-02-25, leading a second fleet in a different conflict); Shal `R2:p109:e2` (1998-12-14, Crisis of Self takes priority), `e3` and `e4` (1998-07-01, contribution retained and healing again); Sector 90 `R2:p104:e10` and `e11` (1999-08-23, generated conflicts and completed draws survive). The local packet is `packages/card-catalog/data/rulings-r2.json`; compilation date is not used as the individual ruling date.

The R3 Published Cards Errata URL was attempted on 2026-10-20 and was inaccessible through the web tool. This is not a claim of fresh remote errata verification. Implementation uses the supplied printings, local RE, dated local R2 entries and reviewed original-profile rules.

## Validation

`phase4-ready-actions.test.ts`: **63 passing cases**, including command/target paths, illegal targets and insufficient costs, same-conflict restrictions, retained strength, two-fleet leadership, linked neutralization, independent sustain, named aftermaths, protected completed results, individual and stacked ongoing grants, control cancellation/reversal/EOT, real event reversals, entry generation, and canonical JSON state plus seat-view replay at new decision boundaries. Snapshot replays use the same command IDs so receipt history is compared as well.

The final broad run passed **8091 five-layer matrix + 423 focused/relevant regression checks = 8514** across 12 files. Seven subsequent focused cost/location/Support Fleet tests also passed, making **8521 distinct passing checks** across validation. Relevant suites include action lifetime, sustained boosts, telepath groups, tactical activations, continuous sources, conversion/loyalty, combat, capture and faction groups. A sampled Exploitation interaction now respects Conquered Holding's independently usable captured text instead of assuming every captured location loses its text when the enhancement is blanked.

The separately run utility-character suite retains the previously verified unrelated Lord Valo option-order failure; its Katz checks pass with the new derived grant representation. No assertion was weakened to hide that baseline failure. No successful global typecheck or browser walkthrough is claimed. No commit, push or deployment was performed.

Final audits: exactly the five IDs above change coverage; all raw printing fields match HEAD; `git diff --check` passes. Global typecheck reports the existing 277 diagnostics, with zero diagnostics on new files or added/changed lines. The ready fixtures assert the generated behavior mapping directly and do not install replacement behavior references.
