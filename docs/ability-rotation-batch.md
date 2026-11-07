# Ability comparison and rotation batch — complete

Exact five owner printings under `published-original-v1`: owner:148 Block, owner:494 Falsified Orders, owner:1060 Pain, owner:1161 Psychic Projection, owner:1457 Telepath Block. All clauses are implemented and enabled; final regression evidence is recorded below. Previous work and imported text, artwork and printing metadata are preserved.

## Evidence review

R1 v1.3b glossary defines a teep as a character whose Psi would exceed zero if fully healed, and a mundane as a character whose Psi is zero and would remain zero fully healed (local rulebook lines 1893 and 1961). This is not a printed-Psi-only test, nor does normal damage automatically turn a teep into a mundane. Current Psi still determines an ability comparison or effect amount. The Used As glossary and C03 distinguish source ability from nonstandard contribution; Block checks the actual committed Psi source, rather than numeric strength or an as-ability label alone.

The project specification, existing C-series/decisions, local R1 and scoped RE were checked. No matching card-specific change was found in RE, and optional Engine functional changes are not applied. The local R2 subject/related lookup found no named entries for these five cards. Their complete owner text and the above base rules govern these implementations. R3 Published Cards Errata was retried on 2026-10-24 and remained inaccessible via the web tool; no unseen erratum is claimed. R4 is an index only.

## Behavior worksheets

### Block — owner:148, event, cost 3

Choose an in-play teep with a current, generation-valid, uncanceled conflict commitment using Psi as its source ability. Then choose a controlled teep. This second choice is effect-only: a rotated or neutralized teep remains eligible if it would have positive Psi fully healed. No rotation or rotation surcharge is charged for this choice. Snapshot the selected teep's current Psi at resolution and apply that negative amount to each target ability until turn end; normal ability floors remain enforced. A later change to the selected source does not alter the already-established penalty. Event reversal removes the direct modifiers while retaining the three-influence payment. Re-entered targets do not inherit old modifiers.

### Falsified Orders — owner:494, event, cost 0

Require one faction Shadow Mark. Choose a currently rotatable fleet, then a controlled ready character with current Intrigue above zero and strictly greater than the fleet's current Military. The selected character rotates as payment. Source/target entries, current values, ownership and readiness are rechecked before costs. The fleet rotates for no effect. The printed effect records the exact target rotation sequence and turn; event reversal restores that direct rotation only if it is still attributable to this play. It does not undo the character's rotation cost or later independent rotations.

### Pain — owner:1060, event, cost 0

Playing the event establishes a faction permission for the remainder of the turn. It does not immediately rotate a teep or a target. Each subsequent optional action chooses a controlled ready teep, then a character whose current highest ability is strictly less than that teep's current Psi. Rotate the teep as the action payment and rotate the target for no effect. Equality fails. Each action has a fresh choice and uses standard rotation costs, readiness restrictions and action provenance. Source teeps sponsored later in the turn can use the permission. Reversing the event removes future permission without rewinding subsequent paid actions. Turn end expires it.

### Psychic Projection — owner:1161, event, cost 0

Choose a mundane using the fully-healed classification at event play. Bind the permission to that target entry for the rest of the turn; gaining Psi later is not an unprinted continuous discard condition. On each later optional action, choose a controlled ready teep and rotate it to deal one normal non-attack damage through the existing damage/protection pipeline. A damaged teep with zero current Psi can pay because the effect is a fixed one damage, not a Psi comparison. The target leaving/re-entering invalidates the old permission's target binding. Reversal removes unused permission while preserving already-paid rotations and subsequent damage; expiry removes it at turn end.

### Telepath Block — owner:1457, enhancement, cost 5

Normal enhancement sponsorship and source/host targeting require a character with current Psi above zero. The granted action belongs to the enhanced character's controller, even if the enhancement is controlled by another faction. That character rotates to rotate a character with positive current Psi strictly less than its own current Psi. The enhancement itself does not rotate. The action follows the host relationship and the source's live entry/text; blanking or removal suspends/removes it, and neutralized or same-turn-neutralized payers cannot act. Current values and all selected entries are rechecked before rotation. Do not substitute highest ability for target Psi here.

## Shared hooks

`AbilityActionSpec` describes normal character actions granted by a host attachment or a turn-limited faction effect. `grantAbilityAction` stores a serialized permission, expiry and optional fixed target entry. `abilityActionGrant` reverses the permission without treating subsequent actions as effects of the original event. Action generation, target validation and final execution share the same authority queries. Pending target choices store payer/source/target generations and resume after snapshots. The existing canvas action list exposes the actual payer, effect and any fixed target by name.

`rotationSelectionOnly` reuses the event selection continuation without imposing a rotation cost. `rotationTargetComparison` and `rotateControlledCharacter.abilityAbove` express source/target current-ability gates; both menu generation and payment validation use them. `reduceAllFromSelectedPsi` snapshots an effect-only source and delegates modifiers to existing typed operations. `rotateTargetIfReady.record` records direct event rotation provenance without changing ordinary activation reversal behavior.

## Validation

`phase4-ability-rotation.test.ts` covers all five complete printed outcomes, illegal/equal-value targets, actual Psi participation, settled snapshots, paid versus effect-only choices, current versus fully-healed Psi, expiry, real repeated actions, source blanking/removal and host control, fixed-target re-entry, stale pending target/payment checks, turn-neutralized action bans and reversal boundaries. `ability-rotation-choice.test.ts` exercises three real semantic client flows, including pending-choice snapshot restore and a foreign host controller.

The selected five-printing matrix passed 62 core/mechanism/spot/type-interaction/property cases. Character interactions sample real enabled printings; Block additionally samples conflict types and Falsified Orders samples fleets. The final full suite passed **17,567 tests**, including **12,219 matrix cases**, **32 dedicated whole-card tests** and **3 semantic client tests**. The native ready-action cancellation/ban interaction also passes: the exact previously performed grant action is blocked, while unrelated available permissions remain independent. Typechecking retains the 260 baseline diagnostics, with no added-line/new-file diagnostics. Whitespace checks and the exact-five raw-field/coverage audit pass. An earlier full run passed 17,566 tests before the added ban interaction check. Generated coverage is 752 enabled / 964 blocked / 13 overlay-linked out of 1729. No commit or push was made.
