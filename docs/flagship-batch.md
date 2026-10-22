# Completed Flagship batch — 22 October 2026

Enabled exactly five owner printings under `published-original-v1`: Agamemnon (`owner:43`), Alexander (`owner:53`), Bester's Black Omega (`owner:129`), Emfeeli (`owner:444`) and Pride of the Kha'Ri (`owner:1132`). Coverage after this batch was **667 enabled / 1,049 blocked / 13 overlay-linked / 1,729 total**. No partial printings were enabled. The Katai was subsequently enabled in the fleet-activation batch; Valarius remains blocked in a separate backlog grouping.

## Behavior worksheet and authority

The supplied printing text, bold traits, race, cost, marks, artwork, personality and identity metadata are unchanged. Exact normalized text guards select trusted behavior IDs; the owner-pool coverage notes link this worksheet and the fixtures. All five retain Limited identity as well as their separate one-controlled-Flagship restriction.

The evidence stack checked the project specification sections 5.1, 6.5 and 8.1, current C-series clarifications and decisions, local R1 Psi Corps v1.3b Ready/leadership/repair/Controller/Fractions passages, and the scoped published-card errata in local `rule_books/2. Enginechanges.md`. No applicable local erratum changes these five printings. The dated local R2 corpus and the original R2 PDF were consulted. The remote R3 published-errata page remained inaccessible; no newly retrieved erratum is claimed. R4 is an index, not an overriding rules authority.

Specific ruling locators:

- **R2:p5:e4, 6 May 1999, Agamemnon:** both already established leaders remain after the enhancement leaves and both can sustain. Losing permission restricts future admission, not completed leading actions.
- **R2:p6:e8 and p135:e4, 14 February 2000, Alexander / Vree Scouts:** two applicable first-strike effects produce simultaneous damage.
- **R2:p12:e11, 7 February 2000, Bester's Black Omega / Hour of the Wolf:** the bonus depends on actual leading. The entry's opening wording is inconsistent with its subsequent explanation; its explicit closing statements preserve leading after readying and retain leader neutralization with the fleet. The implementation follows the actual preserved leading action rather than treating rotation alone as leading.
- **R1 Lead a Fleet:** the fleet receives its leaders' current Leadership while they lead. Separate leaders retain separate Leadership abilities; Alexander compares the strongest individual on each fleet, not an invented sum ability. Equal values or either fleet lacking a leader fail its condition.
- **R1 Repair a Fleet or Location:** ordinary repair rotates, permits a chosen amount of normal damage, and does not unneutralize or remove severe damage. Fractions round up.

## Shared control and Ready movement

`flagshipControlAllowed` uses the printed Flagship designation and rejects acquiring a second controlled Flagship before sponsorship admission, direct entry or explicit controller transfer mutates state. Temporary-control expiry uses the same controller-transfer path. Existing global Limited admission remains in force. The current enabled take-control effects target fleets or groups, so they cannot create a temporary enhancement-control collision; no new discard/replacement policy for a future unsupported control effect is invented. Changing a fleet's controller does not silently change the controller of its attached enhancement (R1 Controller).

`flagshipTransfer` exposes public serializable destination/finish choices. During-Ready sources may move before Ready damage, after those effects before sustain decisions, and at end Ready. End-only Alexander and Bester's Black Omega move only at end Ready, after initiative and end-Ready payments. Repeated moves remain available until the player finishes; no once-per-turn limitation is added.

The chooser is the enhancement controller. Every destination uses ordinary attachment legality and must be a controlled fleet; Bester additionally requires Psi Corps affiliation. Rotated and neutralized otherwise-valid hosts are permitted, without readying, healing or unneutralizing them. Source, old-host and destination generations, source control/text/zone and destination legality are rechecked at resolution. Blanked, neutralized or departed sources cannot move.

Transfer changes the existing attachment, not entry method, identity, generation, costs, rotation or action history. It never reruns sponsorship or entry benefits. Old and new host neutralization are reevaluated immediately: moving Pride away can neutralize a damaged old host while the existing enhancement survives on its new host.

## Individual effects and lifetime

**Agamemnon — `enhancement.agamemnon`:** `maxFleetLeaders: 2` changes a shared admission predicate used by menus and command validation. A third or duplicate leader is rejected without rotation. Fleet Military sums all established non-neutralized leaders' current Leadership. Source loss, blanking or transfer does not cancel already completed leading/sustain actions. Fleet neutralization neutralizes both leaders without copying its excess severe damage.

**Alexander — `enhancement.alexander`:** `hostFirstStrikeWhenLedByHigherLeadership` applies only on defense with actual leaders on both fleets and a strictly higher individual Leadership. A neutralized attacker cannot retaliate after defensive first damage. Equal values, blanking and an unled attacker produce the ordinary exchange. The named Vree Scouts test uses actual accepted leading actions on both sides and verifies that both first-strike predicates apply before asserting simultaneous damage.

**Bester's Black Omega — `enhancement.besters-black-omega`:** `requireHostPsiCorps` uses the shared affiliation oracle. `hostAllowsTeepLeader` admits a fully healed teep even at zero current Leadership only to the enhanced fleet. `hostLeaderHalfPsiBonus` gives half current Psi, rounded up, while actually leading. It respects ability-increase blockers, current damage and source dependency. The live Leadership flows into each led fleet's Military. Source loss/transfer removes the bonus without canceling completed leading; Hour of the Wolf preserves it when it preserves leading. Cancellation and scoped reversal remove and restore the actual action contribution without restoring unrelated state.

**Emfeeli — `enhancement.emfeeli`:** `hostRepairsWithoutInfluence` changes the shared ordinary-repair cost query used by legal menus and execution. At more than one removable normal damage, a public amount choice preserves the option to leave damage. Rotation, payment and removal occur only after selection. The ordinary action, source readiness, current repair legality, recipient generation, faction repair prohibition and shared per-turn caps remain authoritative. Severe damage and neutralization remain unchanged. Losing the source removes the cost waiver.

**Pride of the Kha'Ri — `enhancement.pride-of-the-khari`:** the existing live `hostAbility` modifier supplies +2 Military. Blanking, departure and transfer change the current recipient rather than mutating printed deltas. Source loss participates in the ordinary neutralization checks.

## Validation and generated data

`phase4-flagship.test.ts` has **58 passing focused tests**. `flagship-transfer-choice.test.ts` has **three passing public MatchSession cases**, covering destination, finish/decline and free-repair amount choices. New Engine construction from serialized pending transfer and repair choices reproduces complete state and player projections. Leading replay and actual scoped action reversal are also covered.

The final targeted run passed **10,407 checks in eight files**, including **all 10,089 five-layer matrix checks**. Core, mechanism, spot, property and sampled fleet/character/enhancement interaction coverage include the five production definitions. Tests preserve real counterpart attachment restrictions, assert rejected neighbors and execute accepted destination choices.

The broad run excluding the previously known sponsorship-rounds baseline and the separately run matrix passed **4,337 checks** with the same **18 pre-existing failures**. A read-only HEAD-source comparison reproduced those failing names; there were no new failing names. No unrelated assertions or rules were weakened. TypeScript retains **278 baseline diagnostics**, with none in new files or on changed lines. `git diff --check` passes.

Triage, owner-pool definitions, coverage, blocked inventory and backlog were regenerated. The data audit compared every definition against HEAD: **exactly the five IDs above changed**, and only behavior mapping, coverage and coverage notes changed. Raw printing data and all other printings are identical. Backlog: **57 packages / 37 assessed blocked printings / 1,012 unreviewed**.

This batch was committed at the user's request. No push, deployment or other-chat message was made. The previous damage-protection commit `538ceba` is preserved. The lifetime baseline file is absent.
