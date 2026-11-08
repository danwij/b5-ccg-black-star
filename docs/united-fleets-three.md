# United Fleets

Status: COMPLETE. Exact target: 3. The printings are owner:520 First United Fleet, owner:1291 Second United Fleet, and owner:1529 Third United Fleet. They share one new sponsorship path and each adds a distinct ongoing clause that touches participation, leadership contribution, or attack damage, so the 3–5 range applies. No other fleets were added. No deck lists were changed.

## Behavior

`fleet.first-united-fleet` (`block-elder-participation`), `fleet.second-united-fleet` (`ambassador-diplomacy-lead`), and `fleet.third-united-fleet` (`elder-mark-attack-damage`) share `FleetBehavior.unitedFleet`.

Any player with no Shadow marks and no Vorlon marks may discard fleets he controls, loyal to at least two different races or species, with a combined current Military of at least 15, to sponsor the fleet for free. The action spends no influence and rotates no character. `undefinedInfluenceCost` is set; printed cost stays 0. An ordinary `sponsor:` action is not offered. The discarded fleets are real discards. A later return of the United Fleet to hand does not restore them. Command-level snapshot undo restores the whole action, including the discarded fleets and their leaders.

Current Military is used, including damage and a leader's Leadership. Babylon 5, Shadow, Vorlon, and United count as races. A Neutral fleet does not. A Non-Aligned fleet with no species counts only as Non-Aligned, so it needs a different race. Two Non-Aligned fleets of different species qualify through the species set. Two of the same species do not. Neutralized fleets have Military 0 and can be part of a set only when the rest still reaches 15. Leaders of discarded fleets are detached and are not neutralized. Supporting fleets that were targeting a discarded fleet are not neutralized by this discard.

The same neither-marks gate applies to all three printings, including Second's printed "or no". Marks on any controlled in-play card count. The three fleets may be in play together. Each identity is limited.

While First United Fleet is an unneutralized, unblanked conflict participant, Shadow and Vorlon fleets cannot newly support or oppose that conflict. Characters are not blocked. Existing commitments are not withdrawn. Neutralizing or blanking First United Fleet lifts the block. Blanking the Shadow or Vorlon fleet does not bypass it.

Only the controller's ambassador may lead Second United Fleet by using Diplomacy as the Military contribution of that fleet. The ambassador's Leadership stat is unchanged. A non-ambassador with Diplomacy and no Leadership cannot lead. Blanking the fleet removes the substitution.

Third United Fleet inflicts additional attack damage equal to the Shadow and Vorlon marks in the other fleet's faction. The bonus is zero against a non-fleet, and when this fleet is neutralized or its text is blanked. It is not applied when this fleet is the one being attacked.

## Sources

R2:p42:e6 (1999-03-21): no Inner Circle rotation; Babylon 5, Shadow, and Vorlon fleets may be discarded as the cost. R2:p42:e7 (1999-01-25): use current Military; leaders of replaced fleets are not neutralized and not removed. R2:p103:e7 and R2:p124:e7: a Non-Aligned fleet with no species counts as Non-Aligned and does not pair with only another Non-Aligned fleet. R2:p103:e8 and R2:p124:e9: Babylon 5, Shadow, and Vorlon count as different races, and the player still may not have those marks. R2:p129:e11: Babylon 5, Shadow, and United count as races; Neutral does not. R2:p19:e9: Combined Fleet needs another race or two different species. R2:p29:e11: Diplomacy is the leadership contribution to Second United Fleet, not a rewrite of the Leadership ability. R2:p43:e12: influence cost is undefined, so cost-referencing effects cannot target them. R2:p119:e7: returning the United Fleet to hand does not return the discarded fleets. R2:p43:e1: the three may be in play together. Local RE has no named United Fleet errata. `clarifications.ts` and `decisions.ts` have no United Fleet entries.

## Implementation

`united-fleet:<card id>` is offered from the action menu when some legal subset exists, with no fleet-count cap. Because current Military is nonnegative and racial/species diversity cannot decrease when fleets are added, checking the full candidate set is sufficient to establish that a legal subset exists. The player still chooses which fleets to discard. The public choice lists the controller's in-play fleets, minimum 2. `finishUnitedFleet` rechecks marks, readiness, and fleet generations, detaches leaders, discards the chosen fleets, and enters the United Fleet with `preserveSponsorDiscounts` so a banked next-sponsor discount is not consumed. `calculateParticipation` rejects a Shadow or Vorlon fleet while First United Fleet is an active unneutralized participant. Fleet Military adds the ambassador's Diplomacy instead of Leadership only for an unblanked Second United Fleet. Attack amount adds `unitedFleetAttackBonus` beside the existing agenda fleet bonus.

## Validation

Focused batch for owner:520, owner:1291, and owner:1529 passed 66 tests in 12.93s: 6 native cases, 1 client choice, and the five matrix layers for each printing (48 shard cases plus the matrix harness). Report: `.test-results/2026-11-05T18-30-52-145Z-batch-52244/summary.json`.

Owner pool after triage: 1228 enabled, 488 blocked, 13 overlay-linked. Exactly owner:520, owner:1291, and owner:1529 moved from blocked to enabled. Printed cost stays 0, `undefinedInfluenceCost` is set, and identity keys remain `owner:520`, `owner:1291`, and `owner:1529`.

The unfiltered gate typechecked in 49.6s, passed 4 deck-library tests, and passed 33,711 Vitest tests in 523 files, including 21,741 matrix cases, with zero failures. Wall time was 614s. Report: `.test-results/2026-11-05T18-32-05-238Z-full-53536/summary.json`. The computer-player lead test that failed during the Crusade gate passed in this run.

## Preserved work

Concurrent replay, server, and computer-player edits were left in place. No commit, push, or second batch.
