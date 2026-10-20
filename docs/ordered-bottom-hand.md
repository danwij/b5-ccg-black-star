# Ordered draw and bottom-of-deck effects

Completed 2026-10-20 for `published-original-v1`. Enabled exactly Imperial Telepaths `owner:680`, mapped to `group.imperial-telepaths`. The owner pool is **572 enabled / 1144 blocked / 13 overlay-linked**, 1729 total. This implements the next requested functionality; no additional printing is enabled.

## Worksheet and authority

The supplied Centauri Limited group costs 10 to sponsor. Its complete text rotates the group to draw the top two main-deck cards, then places three hand cards at the bottom of that deck. Sponsorship uses the ordinary cost, race and identity rules. Activation costs rotation only; there is no printed minimum starting hand or reserve size and no extra influence payment. There is no ability bonus or while-rotated effect to sustain.

Read the card engineer and engine engineer skills, project contract, behavior worksheet, counterexamples, implementation-test rule and adjudicator evidence procedure. R1 v1.3b Draw Round Step 3 (p.14) supplies the required-draw exhaustion rule. C40 prohibits recycling the discard pile; C45 and specification CRU01 keep generic effects on the main deck. Existing reversal policy distinguishes completed drawing/zone movement from ongoing effects. Local RE has no named change to this printing.

Verified local R2 `R2:p52:e11` (1999-02-22): Imperial Telepaths can be used with fewer than two reserve cards. R2 `R2:p52:e10` / `R2:p104:e11` (1999-08-23) says Sector 90 does not undo the completed drawing/effect and permits another activation. The packet's similarly headed `R2:p52:e9` discusses sponsoring a character through a Centauri Emperor, so its character-specific discount is not applied to this group. The packet is `packages/card-catalog/data/rulings-r2.json`; compilation date is not treated as the date of these rulings.

The return is a post-draw effect, not a cost or activation requirement. Its available-quantity handling follows the existing draw-then-discard effect policy; the quantity-effect example in R2 `R2:p115:e7` (Strike Back, 1999-08-23) corroborates performing the available portion instead of adding an unprinted prerequisite. This is an application of that general effect policy, not a claim that an additional Imperial Telepaths hand-shortfall ruling was found.

The R3 Published Cards Errata page was attempted on 2026-10-20 and was inaccessible through the web tool. No fresh remote errata verification is claimed. Supplied text/assets and effective wording remain unchanged.

## Shared implementation

`drawThenBottomHand { draw, bottom }` is a trusted typed operation. It draws available cards from the existing main-deck order first, then asks the acting player to choose from the entire hand, including old hand cards and newly drawn cards. It never shuffles. Sequential one-card choices make the order usable through the existing client decision API: the first chosen card is closer to the top and is drawn before later choices. The unselected deck prefix is unchanged.

Return choices are private and mandatory, with exact hand owner, zone, secret key and entry generation validation. Returned cards receive fresh concealed references. Invalid selections leave the current continuation and deck unchanged; accepted command retries do not execute another return. A committed effect continues even if its group subsequently leaves play or becomes blanked. Rotation, draws and completed returns are not rolled back by source cancellation.

An insufficient reserve is legal to activate. A failed required draw bundle uses the ordinary one-IC-discard penalty, excluding the ambassador and non-discardable characters. The payer chooses among eligible IC characters through a generation-validated public continuation. With no eligible sacrifice the player forfeits for deck exhaustion; the ambassador is retained. After paying that consequence, the hand-return continuation resumes. Returning fewer than three available cards is mandatory for the available quantity, with their order still chosen by the player.

No callback, renderer-only selection, uncontrolled randomness, new browser dependency, or source-specific rules bypass is introduced. The existing kernel handles legal activation, committed action identity, authoritative choices, hidden views and replay.

## Validation

`phase4-bottom-hand.test.ts` has **29 passing cases**: actual sponsorship and activation, exact order and preserved deck prefix, no shuffle, initial-hand shortfall, rotation/neutralization/blanking/control/departure rejection, stale hand references and invalid quantities, duplicate commands, wrong-seat rejection, source departure after commitment, hidden-information noninterference and public replay, separate Crusade pile, deck exhaustion and protected ambassador, stale IC sacrifice, and canonical JSON state plus recipient-view replay at each return and exhaustion decision boundary. The actual Sector 90 command preserves completed results and readies Imperial Telepaths for a second activation; an actual Not Meant To Be cannot reverse the activation.

The broad validation passed **8155 five-layer matrix checks + 186 focused/relevant checks = 8341** across five files. Two additional focused cases then passed (Crusade isolation and stale IC generation), giving **8343 distinct passing checks** across validation. Relevant regressions cover ordered deck effects, inspection/hidden information and the complete readying batch. The matrix samples all ten card types as real hand-card counterparts.

No commit, push, deployment, successful global typecheck or browser walkthrough is claimed.

Final audits: coverage changes only for `owner:680`; raw printing fields, artwork references and effective text all match HEAD. Whitespace checks pass. Global typecheck retains its existing 277 diagnostics, with zero diagnostics on new files or added/changed lines.
