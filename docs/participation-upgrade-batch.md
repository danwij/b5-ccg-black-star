# Contextual participation and fleet choices — 21 October 2026

Exactly five previously blocked owner printings are enabled for `published-original-v1`:

- **Combined Fleet — owner:248**, `fleet.combined`. On sponsorship, explicitly choose one ability for that entry: one point of damage to the other fleet before an attack; +2 Leadership to its leading characters; or +4 opposition at resolution while opposing a conflict targeting its controller. Other entry methods do not choose an ability. The resolution bonus is supplied opposition, not additional Military.
- **Gordon — owner:595**, `character.gordon`. Only Psi Corps characters may attack him. While he participates in a conflict targeting a non-Psi Corps teep, he gains +2 Diplomacy and +2 Psi. Leadership and attack commitments count as participation. Teep status uses fully healed Psi, including granted Psi; a damaged teep does not become a mundane. Bonuses do not stack merely because multiple qualifying conflicts exist.
- **Harriman Gray — owner:620**, `character.harriman-gray`. May oppose Military conflicts using full Psi, subject to normal participation restrictions. This creates a participant and can contest a war; it does not convert Psi into Military. While doing so he can be attacked using Psi or Leadership, with the attacker's choice recorded in the ordinary combat pipeline. His return strength remains his committed Psi. Other participation permissions and true conversions remain independently selectable.
- **Mobilize Reserves — owner:932**, `enhancement.mobilize-reserves`. May enhance a non-Homeworld fleet with an active restriction to conflicts targeting its controller. It lifts that home-defense restriction, including for a later controller; it does not waive other restrictions. A blank fleet, or a conditional home-defense fleet whose restriction is already lifted by war, lacks the active restriction required at attachment time. Homeworld Fleet's name is significant even though its owner data has no Homeworld bold trait.
- **Supply Convoy — owner:1424**, `fleet.supply-convoy`. Cannot attack or be attacked. While supporting or opposing a Military conflict, it supplies one point of attack damage resistance to its controller's Non-Aligned fleets participating in that conflict. Multiple Convoys stack. Its own participation supplies normal strength but does not make a conflict contested.

## Worksheet, authority and continuations

All five use the existing sponsorship, identity, attachment, participation, leadership, scoring and combat pipelines. Raw printing text, cost, art, traits and identity remain immutable; exact owner ID and expected normalized text guards select typed behaviors.

`FleetBehavior.sponsorModeChoice` and `CardInstance.fleetMode` retain the Combined Fleet choice for the current entry. The public `fleet-mode` continuation checks controller and generation before selecting, then opens sponsorship responses. Blanking suspends the selected effect; control transfer retains the choice; a new entry clears it. Prelude damage uses the existing simultaneous pre-attack stage alongside Energy Mines. The Leadership bonus feeds both the character's derived Leadership and the fleet's leadership calculation. Positive-increase prohibitions remain authoritative. The four opposition points apply only during resolution, to the qualifying opposing commitment, and are not an ability increase.

`onlyAttackedByTrait` gates ordinary attack target legality using effective character traits. `bonusWhileTargetingNonCorpsTeep` derives Gordon's bonus from active, generation-matched participation and the recorded conflict target. Fully healed target Psi is evaluated with a recursion guard; raw printed Psi alone would incorrectly exclude Latent Telepath. Source blanking/departure, target departure, a new target entry and canceled participation withdraw the bonus.

`opposingMilitaryWithPsi` supplies Harriman's non-standard participation permission without bypassing conflict restrictions. Public `participation-ability` and `attack-ability` continuations preserve meaningful alternatives, check entry generations and revalidate permissions before rotation. Commitments retain source ability, effective ability and any half contribution independently. A separate half-Psi permission cannot halve his own full-Psi permission; conversion to Military remains a separate choice with different attack eligibility. Existing pre-attack responses and damage calculation remain in charge of combat.

`liftHomeDefenseRestriction` is a live attachment permission, not a permanent mutation of the fleet. Source blanking, neutralization or departure restores the underlying restriction. Blanking the fleet's own text removes the restriction directly. `coParticipantFleetResistance` counts eligible source Convoys in shared Military conflicts, with controller, race, role, action and generation checks. `doesNotContest` changes contesting, not contribution, participation or normal aftermath eligibility. Resistance does not absorb non-attack damage.

Leadership validation now requires a character with positive current Leadership and an unneutralized fleet in play. A supporting character with Leadership receives the same legal action as an Inner Circle character. This closes a command-validation gap where a zero-Leadership character could enter leadership and then gain Combined Fleet's bonus. Contribution and attack targeting also reject old commitments after departure/re-entry.

## Source chain

- Project specification participation, combat and modifier sections; C16–C19, C25 and C49; reviewed original-profile decisions.
- R1 Psi Corps v1.3b, **10 March 2000**: fleet leadership and support/oppose actions, damage/neutralization, blanking, and glossary **Teep or Telepath**, **Uncontested**, **Used As** and **You/Your**. Normal damage at neutralization is cleared; only excess becomes severe damage. Tests assert this rather than retaining normal damage on a neutralized card.
- Local RE, **10 November 2006**: no published-card erratum for these five. Engine functional changes are not imported into the original profile.
- R2 **Combined Fleet**, `R2:p19:e8`, **21 December 1999**: the four opposition points require opposing a conflict targeting you and apply only to that conflict.
- R2 **Harriman Gray**, `R2:p49:e2`, **20 January 2000** (Psi attacks); `e3`, **27 August 1999** (participant contesting a war); `e4`, **10 August 1999** (Border Raid's participation restrictions still apply). Border Raid remains blocked; its restriction principle is tested against the enabled **With an Iron Fist**, rather than assigning Border Raid a partial behavior.
- R2 **Supply Convoy**, `R2:p116:e1`, **17 March 2000**: two source fleets produce two damage resistance. R2 Conflicts/Contested `R2:p21:e3`, **5 October 1999**, and Participant `R2:p87:e1`, **31 August 1999**, distinguish supplied opposition from participation.
- R3 Published Cards Errata was attempted on **21 October 2026**; the tool could not access it. No successful live errata check is claimed. R4 remains an index. No new disputed ruling is declared resolved.

## Validation and limits

**8,818 five-layer matrix cases + 78 focused cases + 343 related engine/owner-pool regressions + 35 client checks = 9,274 passing tests across 14 files.**

The final validation covers the five-layer matrix, legal and illegal sponsorship/participation/attacks, all three sponsorship choices, player-selected attack and participation abilities, entry methods, source/target lifetime, neutralization, blanking, control transfer, generation changes, complete state/recipient-view replay, Interference cancellation/reversal, and actual Glitch/Not Meant to Be commands. Type probes use actual character, fleet and conflict counterparts.

The client session tests submit every Combined Fleet mode and both Harriman attack abilities, plus a granted alternative participation ability. Desktop/phone canvas hit areas are tested automatically. These checks do not claim a visual browser or physical-device walkthrough.

An expanded audit also found four pre-existing **ended or stale aid cannot neutralize its source** failures for Support Fleet printings owner:1426–1429. They were reproduced with the HEAD engine sources in an isolated temporary configuration; their assertions and production behavior were not changed for this batch. The final batch checks do not conceal these baseline failures or claim that the whole repository suite is green.

Coverage reports are regenerated: **592 enabled / 1,124 blocked / 13 overlay-linked / 1,729 total**. Global TypeScript retains 277 baseline diagnostics; the added-line/new-file audit found zero diagnostics. Raw provenance fields are unchanged across all 1,729 cards; exactly these five coverage entries changed. Whitespace validation passes. No commit, push or deployment is part of this work.
