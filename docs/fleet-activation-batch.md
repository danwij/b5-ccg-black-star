# Completed fleet-enhancement activation batch — 22 October 2026

Enabled exactly five owner printings in `published-original-v1`: Black Omega Squadron (`owner:140`), First Squadron (`owner:519`), Repeating Lasers (`owner:1232`), Second Squadron (`owner:1290`) and The Katai (`owner:1494`). Pool: **672 enabled / 1,044 blocked / 13 overlay-linked / 1,729 total**. The preceding Flagship batch is committed as `22711af`; this follow-on batch remains uncommitted. Valarius stays blocked.

## Worksheet and evidence

The supplied printed text, abilities, marks, cost, race, traits, artwork and identities remain immutable. Exact normalized-text guards select trusted typed behaviors. Coverage notes link this worksheet and the focused/public fixtures. Sponsorship, attachment transfer and activation remain separate operations.

The source review used the original-profile specification and existing decisions, R1 Ready/actions/participation, enhancements and Damage Resistance, the scoped local published-card errata in `rule_books/2. Enginechanges.md`, and dated R2 entries. No applicable local erratum changes these five printings. The previously attempted R3 published-errata URL was unavailable; no new remote erratum is claimed. R4 remains an index only.

- R1 Damage Resistance deducts from each **attack**. Squadron point damage is not an attack, creates no attacker/participant and produces no return exchange.
- R2:p4:e2, 30 September 1999, Accident/The Just Suffer: a card cannot intentionally damage a card in its controller's own faction without explicit permission. First/Second Squadron therefore exclude own-faction damage recipients.
- R2:p13:e4, 28 November 1999: Black Omega Squadron is both a Psi Corps enhancement and a fleet enhancement, is not racial, and does not require a Corps fleet as host.
- R2:p37:e8 / p113:e6, 24 August 1999, and p131:e10 / p132:e2: faction-wide squadron propagation belongs to Valarius. It is not granted by ordinary fleet attachment. The printed Repeating Lasers prohibition is retained as typed metadata for that future extension; current sponsorship accepts only a fleet host and has no conversion route.
- The existing Carrier Group behavior supplies its explicit unlimited-squadron-copy exception. Ordinary duplicate enhancements are rejected; blanking Carrier Group removes future duplicate admission, not existing attachments.
- The Katai reuses the completed Flagship control/transfer framework. Its printed non-rotating activation is allowed while the enhancement itself is rotated. Only a valid rotated host can be readied, and every activation pays five influence.

## Typed behavior

**The Katai — `enhancement.the-katai`:** Limited/one-controlled-Flagship admission and during-Ready transfer remain authoritative. Its activation targets only its own attached fleet, pays five influence, and uses the existing preserved Ready action receipt and no-repeat-conflict history guard. The enhancement does not rotate. Insufficient payment or an already ready host rejects without incidental effects; later legal activations pay again.

**Repeating Lasers — `enhancement.repeating-lasers`:** its printed cost stays twelve. `namedHostSponsorDiscount` reduces the sponsorship cost by twelve only for a selected Excalibur or Victory. The shared staged host/cost choice binds that destination before payment, filters unaffordable hosts and recalculates costs if the discount disappears. It cannot attach to a faction and cannot duplicate on an ordinary host. Activation requires a real accepted attack by the current host entry this turn; mere rotation, an older entry or a canceled attack does not qualify. The source rotates, the host readies, and its completed action remains preserved.

`ReadyActionSpec.withdraw` removes the host's current fleet commitments and leader commitments tied to that fleet from initiated conflicts, while retaining leading actions and resolved conflict history. The Ready receipt stores those exact entries. Scoped reversal restores only generation-valid entries whose relevant action restoration remains valid, deduplicates by actual participant/role/led-fleet, and does not revive departed or replaced participants. The host's no-repeat guard preserves prior participation history.

**Black Omega Squadron — `enhancement.black-omega-squadron`:** the source is classified as a Corps card through the shared admission oracle, without altering raw traits or restricting the fleet's race/affiliation. It supplies +1 Military only while ready. Rotation removes that passive bonus and grants its selected attached host two attack resistance for the turn, bound to the accepted source action and recipient generation. Cancellation/scoped action reversal removes/restores the ongoing resistance. Direct non-attack damage is unaffected. It has no sustainable boost record and cannot sustain this action into another turn. The action's recipient does not change merely because the attachment later moves.

**First Squadron — `enhancement.first-squadron`:** +1 Military while the source is ready. Rotating it deals one direct normal damage to an eligible enemy fleet with an active non-leader commitment in the same initiated conflict as its host. The fleet host is not rotated by firing the squadron. Leaders, unrelated conflicts, old generations and canceled commitments do not satisfy the target predicate.

**Second Squadron — `enhancement.second-squadron`:** +1 Military while ready. Rotating it deals three direct normal damage only to the location actually targeted by an initiated conflict containing its host. Merely being a location or participating in a different conflict is insufficient. The shared damage/protection pipeline handles the resulting damage.

All three squadrons use `uniquePerHost` and the explicit `squadron` classification. Carrier Group may admit duplicate copies; ordinary fleets may not. `hostAbilityRequiresReadySource` makes rotation, readying, blanking and departure update the live Military contribution without mutating printed abilities.

## Choices, lifecycle and validation

The existing target-choice frame rechecks source and target generations before costs. Target selection happens before source rotation or damage. A new Engine built from a serialized pending squadron-target decision reproduces complete state and player projection. The public MatchSession fixture selects a real co-participant and verifies the unchosen fleet remains undamaged.

`phase4-fleet-activation.test.ts`: **42 passing tests**, including all five legal uses, unavailable source cases, payment/discount changes, Corps admission versus non-Corps host, attack history, participation/leader withdrawal, resolved history, scoped reversal, duplicate squadrons, Flagship transfer, end-of-turn resistance, direct-versus-attack damage, new-engine replay and stale rejection. `fleet-activation-choice.test.ts`: **one passing public choice test**.

The matrix plus selected regressions passed **10,487 checks in eight files**, including **all 10,241 five-layer matrix checks**. Two sponsorship-admission cases and a departed-leader reversal case were added afterward and passed in the focused 43-check run. Core/mechanism/spot/property layers and sampled fleet/character/enhancement/location peers exercise production definitions and illegal neighbors.

The broad regression run excluding the separately run matrix and previously known sponsorship-rounds baseline passed **4,377 checks** with the same **18 known baseline failures**, and no new failure names. TypeScript retains **278 baseline diagnostics**, with no new-file or changed-line diagnostics. No unrelated assertions or rules were weakened.

Triage, coverage, owner-pool data, blocked inventory and backlog were regenerated. Against committed `22711af`, exactly these five owner definitions changed, and only behavior mappings, coverage and coverage notes changed. Raw fields and every other printing are identical. Backlog: **58 packages / 36 assessed blocked printings / 1,008 unreviewed**. Temporary validation files are removed and the lifetime baseline file is absent. No push, deployment or other-chat message was made.
