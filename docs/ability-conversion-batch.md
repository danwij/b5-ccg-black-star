# Completed five-printing batch: conversions, sponsorship loyalty and Elric

Completed on 20 October 2026 for `published-original-v1`. Coverage moves from **561 enabled / 1155 blocked / 13 overlay-linked** to **566 enabled / 1150 blocked / 13 overlay-linked**. This completes the previously started conversion batch; no second batch was selected.

## Exact enabled printings

- `owner:141`, Black Ops Consultant — `character.black-ops-consultant`.
- `owner:900`, Michael Garibaldi — `character.michael-garibaldi`.
- `owner:803`, Lieutenant Tewart — `character.lieutenant-tewart`.
- `owner:977`, Navigator Robertson — `character.navigator-robertson`.
- `owner:441`, Elric — `character.elric`.

Telepath Hunter (`owner:1459`) remains blocked and was replaced by Elric before enablement. Its combat condition and R1 Used As's rest-of-turn wording need a separate ruling on persistence after the exchange. No combat-only conversion shortcut was installed. No input from the owner is needed to complete the five printings above.

## Skills and source review

Applied the card-engineer skill, project contract and behavior worksheet; engine-engineer counterexamples; rules-adjudicator evidence procedure; validation-engineer procedure; and the always-on card-implementation-test rule. Inspected the implementation specification §§6–8 and original-profile clarifications/decisions, including C16/C17, C20, C35/C36 and D01. Raw printings and artwork are preserved.

R1 is the local Psi Corps v1.3b rulebook, 10 March 2000: racial loyalty and sponsorship/promotion, leadership, damage and simultaneous exchanges, Used As, Double/etc., neutralization, and the Drakh restriction on racial-loyalty changes. RE's published-card errata has no named correction for these five; Engine-only changes are not applied to the original profile.

The indexed R2 packet is compiled 17 July 2001; relevant individual rulings are:

- `R2:p73:e1`, Michael Garibaldi, 29 November 1998: native Diplomacy and Intrigue used as Diplomacy are alternative ratings; destination bonuses do not add to converted Intrigue.
- `R2:p73:e2`, Michael Garibaldi, 1 July 1998: all modifiers to Intrigue are affected by the contextual doubling. The implementation doubles the modified current rating, including prior damage, rather than only printed Intrigue; Strife is a later attack-damage addition, not an Intrigue modifier. This follows D01's staged contextual path and does not introduce a universal multiplication formula.
- `R2:p73:e3/e4`, Michael Garibaldi, 1 July 1998: converted Diplomacy must be attacked with Diplomacy, and defensive damage derives from his doubled Intrigue.
- `R2:p131:e6`, Use one ability as another, 20 February 2001, superseding the narrower 27 December 2000 entry: conversion permits participation and attacks; conversion to Leadership can separately permit leading. The present enabled cards need no conversion-to-Leadership operation.
- `R2:p128:e12` and `R2:p129:e1/e3`, Underground Telepath, 20 January 2000 / 18 August 1999: native and half-source ratings remain separate choices, and attacks use the effective committed ability. The shared return-damage repair retains rounded half-source values before Strife.
- `R2:p36:e7`, Elric, 1 February 2000: the Shadow War does not discard an Elric still in hand.

No named R2 override was found for Black Ops Consultant, Tewart or Robertson. R3 was attempted again on 20 October 2026; the tool could not access the published-errata page. No fresh remote-erratum verification is claimed.

## Behavior worksheet disposition

Black Ops rotates through the normal activated action, chooses any in-play character, and grants Leadership used as Intrigue through end of turn. The permission does not rewrite the target's ordinary or printed Intrigue. The completed grant survives the grantor leaving or being blanked, expires by turn and clears on target departure/re-entry. Duplicate grants do not multiply a rating. Native-versus-converted participation and attack choices are persisted semantic choices with entry-generation, controller, permission and current-rating rechecks.

Garibaldi has a separate inherent Intrigue-as-Diplomacy permission and a contextual Intrigue multiplier while opposing an Intrigue conflict or being attacked. Both conditions together double only once. Current bonuses and prior damage are included; Strife is added afterwards. Blanking and Nowhere But Down prevent the increase, neutralized cards remain zero, and an ordinary attacker must use the effective committed ability. The attacker and defender use their independently selected source ratings in the existing simultaneous exchange.

Tewart and Robertson capture their controller's race immediately after sponsorship. Instance `loyaltyRace` survives promotion, neutralization, blanking, faction race changes and control transfer; it is not copied from a replacement target and clears on departure/new entry. Put-into-play, return and replacement do not fire this sponsorship trigger. `effectiveRace` preserves immutable raw printing fields, ignores out-of-play overrides and prevents changing a printed Drakh card's loyalty. Racial targeting, bonuses, promotion, sponsor permissions and special-faction counts read effective loyalty where applicable. Authorized public observations expose the current race and omit it for hidden cards.

A currently leading, same-controller, in-play, non-neutralized and unblanked Tewart/Robertson grants the led fleet Military participation in Diplomacy/Leadership conflicts respectively. This is non-standard participation, not Military converted into the conflict's ability. Attacks against that commitment still use Military. Leadership is a participant role, not support or an ordinary attack target. Losing the eligible leader removes the permission for subsequent participation.

Elric's reviewed effective traits include Techno-mage and Seeress without modifying raw owner traits. They work for real Seeress rotation costs and the controlled-Techno-mage conflict gate. A hand card cannot satisfy that gate. Elric is discarded through the ordinary authoritative pump when the Shadow War has started or his current faction possesses Shadow/Vorlon marks; neutralization retains the text, blanking suspends it, and transfer changes the faction examined. Out-of-play Elric and marks on other factions do not satisfy the discard condition. Sponsorship is still paid if he enters and is immediately discarded.

Sponsorship and these activated/passive results are not reversible events; actual Not Meant to Be attempts are rejected. No whole-match rollback was added as a card effect.

## Validation and audit

`phase4-ability-conversions.test.ts` supplies 23 shared conversion cases. `phase4-conversion-batch.test.ts` supplies 58 additional legal, illegal, distinguishing interaction, pending/settled JSON continuation, public projection, actual promotion, named modifier/trait interactions, entry-method and reversal cases. Dedicated mechanism and stratified type-interaction probes cover all five newly enabled printings.

The final broad run executes **8743 checks across 19 files: 8741 pass**, including **7999 five-layer matrix checks**, the **81 focused conversion/batch tests**, and **661 passing relevant regression checks**. The two remaining failures also reproduce in an isolated unchanged-HEAD checkout: Uncertain Followers' changed-cost sponsor selection and Lord Valo's expected mark-option order. They were not weakened or changed to make this batch green. The isolated run reports the same two failures and 75 passing checks. Other regressions include attacks, simultaneous combat, modifiers, attachments, primitives, sponsorship permissions, faction stats, capture, source economy, inspection, unrest and owner readiness.

Global typechecking retains repository baseline diagnostics. Final changed-line/new-fixture diagnostic audit: zero. Triage, owner-pool coverage and blocked inventory are regenerated; the exact-five and all-1729-raw-printing audits pass. `git diff --check` passes. No browser walkthrough, commit, push, deployment or message to another chat is claimed.

Final content-backed confirmation: the shared batch fixtures now assert the generated enabled status and exact behavior reference instead of overriding catalog behavior. The 7,999 matrix checks, 81 conversion/batch checks and 59 unrest checks pass together (8,139 checks across four files).
