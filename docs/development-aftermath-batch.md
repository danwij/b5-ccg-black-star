# Character development aftermaths — 21 October 2026

Exactly five blocked owner printings are enabled for `published-original-v1`:

- **Battle Tested — owner:124**, `aftermath.battle-tested`: a character who led a participating fleet gains one Leadership. If a led fleet supported a lost conflict or opposed a won conflict, snapshot a two-point reduction to the character's neutralization threshold. Attacking alone does not meet that condition. Military Participant permits a qualifying leader in another faction.
- **Breaking News — owner:170**, `aftermath.breaking-news`: following a won Diplomacy conflict, select an own participant Media supporting character, promote for free and remove all normal and severe damage. Leaders are participants. Promotion and token removal do not recover or ready a neutralized character. Explicit promotion prohibitions still apply.
- **Natural Born Leader — owner:976**, `aftermath.natural-born-leader`: after winning an opposable conflict, target the current ambassador with at least two Destiny marks. Choose one currently non-zero ability. Snapshot the number of supporting factions, including the initiating faction expressly included by the printing. Multiple supporters from one faction count once. Positive applied card support counts without creating a participant. The chosen ability and amount persist while the attachment supplies its effect.
- **New Team — owner:990**, `aftermath.new-team`: select an own supporting-row character who supported an own conflict with the same Crusade, Explorer or Legacy trait, and promote for free. Explorer character plus Crusade conflict does not qualify. Neither leading nor opposing is supporting. Winning is unnecessary.
- **Personal Sacrifice — owner:1090**, `aftermath.personal-sacrifice`: following an own won conflict, target the participant ambassador. Reduce the neutralization threshold by two. While supporting with Diplomacy, supply two additional strength separately from current ability and attack strength. A permission to contribute Psi in a Diplomacy conflict does not increase its Psi contribution. Ability-increase prohibitions do not prevent the supplied strength.

## Worksheet and shared mechanisms

All five have zero printed influence cost and use the ordinary aftermath window, ownership, identity and target-protection checks. Raw printing text, identity, traits, abilities, cost and art are unchanged. Exact owner IDs plus expected normalized text guard compilation; coverage changes only these five printings.

`requireLedParticipantFleet` uses historical leader commitments and their `leadingFleetId`, rather than current leadership or the leader's own support role. `losingLedFleetThresholdReduction` snapshots the outcome condition. `hostNeutralizationReduction` modifies the threshold in the existing neutralization pipeline, after the greatest pre-damage ability is calculated. Neither operation subtracts from abilities or damage. At least one normal damage is still required; excess normal damage becomes severe through the ordinary pipeline. Applying a threshold reduction checks existing damage immediately. Later source removal never automatically recovers an already neutralized host.

`hostAbilityBonus` supplies the lasting Leadership bonus. `chooseAbilityPerSupportingFaction` opens the public `development-ability` continuation before payment or effects; it persists source and recipient generations and rechecks ownership, Destiny, conflict and current non-zero choices. `CardInstance.aftermathDevelopment` stores recipient generation, selected ability, fixed amount and conditional threshold reduction. Live source blanking, departure and neutralization suspend these derived effects. Blanking the recipient does not blank its attachments. Explicit attachment transfer during replacement updates recipient generation; host departure discards attachments. Old snapshots need no migration because the fields are optional.

`requireMatchingSupportedTraits` compares effective character traits with the initiating card's captured traits, using the same individual trait on both. `requireTargetSupportingRow` and the standard explicit-prohibition checks guard promotion; no sponsorship, entry triggers, new generation, influence payment or sponsor rotation occurs. Promotion uses the existing reversible zone-change primitive. Damage removal records actual bounded normal and severe amounts independently; reversal restores those amounts and preserves unrelated later changes. Immediate duplicate protection is per target per conflict, so another copy may affect a different eligible target.

`hostDiplomacySupport` adds supplied strength to a live, generation-matched Diplomacy support commitment after ordinary ability calculation and resolution doubling. It creates no additional participant, no ability bonus and no attack modifier. Attached-effect source control may change without removing the host benefit. Permanent copies cannot coexist on the same host, including while blanked. A discarded immediate effect is not undone merely by its source remaining in discard.

## Evidence chain

Reviewed the implementation specification sections 5.4, 6.2–6.5 and 7, decisions D01/D02, and clarifications C17–C23, C30/C31 and C34/C35. R1 is the local Psi Corps v1.3b rulebook, 10 March 2000: pp.18–19 aftermath targets, conditions and lasting effects; p.20 promotion and leadership; pp.21–22 damage, neutralization and recovery. Its participant definition explicitly includes a character leading a participating fleet. A named explicit prohibition remains binding even when another effect permits promotion (R1 Other Rules, Luis Santiago example).

Searched the local R2 packet by all five names, related fields and text; no card-specific entry was found. Applicable dated entries: R2:p4:e12 (17 September 1999), one copy per target including immediate aftermaths; R2:p5:e1 (29 March 1999), non-Participant aftermaths mentioning participants target the initiating faction; R2:p5:e2 (13 January 1999), aftermath type follows conflict type; R2:p60:e10 (9 December 1999), leadership is participation but is not support or opposition. The packet's 17 July 2001 compilation date is not the date of those rulings.

Local RE (10 November 2006), published-card errata section, has no matching correction. Engine functional changes remain excluded. The R3 Published Cards Errata URL was attempted on 21 October 2026 and was inaccessible; no successful remote verification is claimed. R4 remains an index only. Crusade/Explorer/Legacy restrictions come from the supplied printings, not an invented rulebook update.

## Validation

- 8,904 tests in the full five-layer matrix, including character/conflict samples for all five and fleet samples for Battle Tested. Counterparts are used as actual targets, led fleets or initiating conflicts; ineligible counterparts are asserted illegal.
- 71 focused command, legality, distinguishing-interaction, source-lifecycle, generation, duplicate, damage/zone-reversal and snapshot/replay fixtures. Replay compares state plus both players' and spectator projections.
- 411 relevant regression checks: aftermath states, home assistants, participation upgrades, ordered combat, attachment combat, event selections, owner-pool readiness and raw owner collection.
- **9,386 passing tests across 10 files.** Global TypeScript remains at 277 baseline diagnostics; none are on added lines or in the new fixture files.
- Regenerated mechanism triage, owner pool and blocked inventory: **597 enabled / 1,119 blocked / 13 overlay-linked / 1,729 total**. All 1,729 raw printing records are unchanged in the audited fields.

No commit, push or deployment. No lifetime-baseline artifact was created.
