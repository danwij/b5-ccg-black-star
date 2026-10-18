# How a card mechanic works

This document explains how Babylon 5 CCG card text becomes enforceable game behavior in this repo. It is the implementer’s map from owner printing → coverage gate → typed behavior → kernel execution.

SQLite (`data.sqlite`) is **immutable** owner provenance (text/art). Playable semantics live in TypeScript: overlays, `CardDefinition`s, behaviors, and the engine.

## End-to-end pipeline

```mermaid
flowchart TD
  sqlite["data.sqlite owner printing"]
  face["OwnerCardFace browse-only"]
  triage["Mechanism triage advisory"]
  overlay["Errata overlay optional"]
  def["CardDefinition"]
  behavior["Behavior + EffectOps"]
  engine["Engine validates and applies"]
  coverage["coverage enabled or blocked"]
  match["Enforced match"]

  sqlite --> face
  face --> triage
  face --> overlay
  overlay --> def
  triage -.->|"proposes wave / blocked reason"| def
  def --> coverage
  coverage -->|"enabled"| behavior
  behavior --> engine
  engine --> match
  coverage -->|"blocked"| reject["Deck readiness fails"]
```

1. **Import / normalize** — Owner rows become `OwnerCardFace` (`owner:{KeyID}`). Always `coverage: "normalized"`, `enabled: false` for browse.
2. **Triage (advisory)** — `npm run triage:cards` classifies text into mechanism buckets and suggests waves. Heuristics never auto-enable unreviewed text.
3. **Errata overlay** — Reviewed effective text keyed by `printingId` + expected name ([`errata-overlays.ts`](../packages/card-catalog/src/errata-overlays.ts)).
4. **Card definition** — Enforceable `CardDefinition` with `behaviorRefsByRuleset`, identity keys, printed abilities/marks, and `coverageByRuleset`.
5. **Behavior** — Typed script in [`card-behaviors`](../packages/card-behaviors/src/index.ts); no `eval` of card prose.
6. **Engine** — [`engine-kernel`](../packages/engine-kernel/src/engine.ts) builds legal options, runs costs/targets/ops, records operations for reversal.
7. **Fixtures** — Normal, illegal, and distinguishing tests before calling a card `enabled`.

## Coverage ladder (§15)

| State | Meaning |
| --- | --- |
| imported / normalized | Visible in catalog; not playable in enforced matches |
| behavior-implemented | Script exists; awaiting review |
| rules-reviewed | Effective text + clarifications checked |
| tested | Fixtures pass |
| enabled | Legal in the declared ruleset/pool |
| blocked | Missing mechanism, unresolved decision, or incomplete review |

`isEnabled(card)` is true only for `coverageByRuleset["published-original-v1"] === "enabled"`. The kernel rejects sponsorship/play of non-enabled definitions.

`fullPublishedPool` is true when every owner printing maps to **enabled**, **blocked** (with reason), or **overlay-linked** to a published seed—not when every card is playable.

## Two paths into the catalog

### Published seed (hand-reviewed)

High-value / errata-heavy cards (Dust, Crusade, Carrier Group, etc.):

1. Add/update overlay in `errata-overlays.ts` (`enableWhenReady`, `effectiveText`, sources).
2. Add `published({ … behaviorId, coverage: "enabled" })` in [`published-seed.ts`](../packages/card-catalog/src/published-seed.ts).
3. Register `BEHAVIORS` entry; extend the engine if a new primitive is required.
4. Add fixtures under `packages/rules-fixtures`.

### Owner pool (bulk map)

All 1729 printings are generated into [`owner-pool.json`](../packages/card-catalog/src/generated/owner-pool.json) by triage:

- **Enabled** — Heuristic match to an existing behavior (vanilla bodies, simple gain/lose events, typed conflicts, etc.).
- **Blocked** — Needs review, new primitive, or a decision gate; `coverageNote` states why.
- **Normalized (overlay-linked)** — Same printing as a published seed; playable id is `published.*`, not `owner:{id}`.

Regenerate after triage rule changes:

```bash
npm run triage:cards
```

Reports land in `tools/import/out/mechanism-triage.json` and `.summary.json`.

## Anatomy of a mechanic

A mechanic is not “the card string.” It is a **typed behavior** plus **engine dispatch**.

### Behavior record

```ts
behavior({
  id: "event.dust",
  event: {
    influenceCost: 10,
    target: "controlled-character",
    ops: [{ op: "dustBoost" }],
  },
});
```

Categories on `Behavior`: `event`, `conflict`, `aftermath`, `contingency`, `agenda`, `character`, `group`, `enhancement`, `fleet`, `crusade`.

### EffectOps (primitives)

Shared ops live in `EffectOp` (gain/lose/transfer influence, damage, marks, search, votes, ISA/war/civil war, return-to-play, reverse event play, etc.). Prefer extending an op used by many cards over a one-off bespoke path—unless the card needs a reviewed special case (Dust Psi, Consultants store/deploy, Crusade pile).

### How the engine uses it

1. `actionOptions` / play paths look up `getBehavior(definition.behaviorRefsByRuleset[rulesetId])`.
2. Costs and targets are validated; illegal choices never appear as trusted client results.
3. `applyOps` mutates state and appends `operations` / `eventPlays` for history and Not Meant to Be–class reversal.
4. Passives (Wastelands conspiracy on attack, Carrier Group transfer, Destiny→Dip/Lead, cannot-attack, extra-apply-per-turn) are kernel checks keyed by behavior flags, not free-form text.
5. Character `onSponsored` ops fire only on ordinary sponsorship entry (not return-to-play / replace).

### Conflict targets, ability-as, and politics (C49 / C17 / C50)

| Concept | Rule |
| --- | --- |
| **Conflict target** | Optional selection at initiation. **Targeting you** (R1 glossary You/Your, C49) = conflict targets the player, their race, their faction, or any card(s) in their faction — initiator may be self or another. Engine fields: `targetFactionSeat` / `targetLocationId` (extend if race-only targets appear). |
| **Ability-as** | Default participation matches conflict type. Non-standard ability in a conflict: record source + as-ability; attacks use committed ability (C16/C17). Glossary **Used As** for attacks is a separate rest-of-turn case (`rule_books/1. B5r13.md`). |
| **Tension** | Directed 1–5 between faction pairs — how each regards the other (C50). Separate from **unrest** (per-faction 1–5) and from **states** (war, free trade). Engine stores `tensions[from→to]`; race→race keys for inter-race defaults, factionId→factionId for same-race peers and player-targeted effects (Mary Ann Cramer). Ops: `adjustTension`, `adjustTensionFromTargetRace`, `adjustTensionBetweenFactions`, `adjustUnrest`. |

### Attacks, damage, and fleets (R1 + spec §7)

Card effects that mention attack, damage, half damage, damage resistance, Strife, neutralization, leading a fleet, or “cannot attack/be attacked” must plug into this pipeline — not invent a parallel combat system.

#### Ordinary attack (Action: Attack a Conflict Participant)

1. Attacker must be ready and eligible to become a participant in the **current** conflict.
2. Target must already have supported, opposed, or attacked in that conflict (not a character who only **led** a participant fleet).
3. Attacker cannot target own faction; neutralized cards cannot normally be attacked.
4. Attack uses the **ability the target committed**; attacker’s rating in that ability must be &gt; 0.
5. Declaring the attack makes the attacker a participant (role: attack). Return damage does **not** mean the defender “attacked.”

R1 flavor: character attacks are often non-physical; **fleet-vs-fleet** usually is physical.

#### Attack resolution (simultaneous exchange)

1. Capture **pre-damage** abilities (do not reduce the return half by damage from the first half of the same exchange).
2. Outgoing damage each way = current ability used for the attack + **+2 per Strife mark** on that card (plus other attack modifiers from cards).
3. Apply protection / reduction / damage resistance to the **recipient** of that outgoing amount. Ordinary **damage resistance applies to attacks**, not to arbitrary non-attack damage (C24).
4. Commit both sides’ normal damage, then evaluate neutralization and triggers.

#### Effects of damage

- Each point of **normal damage** reduces all abilities by 1 (floor 0).
- Neutralize when accumulated normal damage ≥ 1 and ≥ the card’s applicable **greatest pre-damage** ability; excess becomes **severe** damage. Further normal damage on an already neutralized card does nothing unless an effect deals severe damage explicitly.
- Neutralized this turn → no further actions that turn (even if healed/readied).
- Neutralization does **not** blank text or remove marks.

#### Fleets and leadership

- Fleets/locations have **Military**; characters do not and **cannot normally** use Military to support/oppose.
- **Lead a Fleet**: one character per fleet rotates to add Leadership to that fleet’s Military. Leader is a participant for aftermaths but **not** an ordinary attack target.
- **Participant fleet** = supported, opposed, or attacked in the conflict.
- Neutralizing a fleet also neutralizes its leader(s); the leader does **not** take the fleet’s excess as severe damage from that.
- **Repair** (fleet/location): rotate + 1 influence per normal damage removed; does not clear severe or un-neutralize.

#### Out-of-conflict / special attacks

Need explicit card text (glossary e.g. Expeditionary Fleet). They do **not** create “attack during the conflict” participation unless the text also does that. `cannotAttack` blocks the ordinary conflict-participant attack action only.

#### Card-text hooks (engine)

| Printed idea | Engine hook |
| --- | --- |
| Cannot attack | `cannotAttack` on character/fleet behavior |
| Cannot be attacked | `cannotBeAttacked` or `grantCannotBeAttacked` (EOT) |
| Half damage when attacked | `grantHalfDamageWhenAttacked` → `resist` (ceil half; optional ability filter); permanent fleet `halfDamageWhenAttacked` |
| Flat attack damage resist | `grantAttackDamageResist` / enhancement `hostAttackDamageReduction` |
| +N outgoing during attacks | `grantAttackOutgoingBonus` |
| +N Military while participating / targeted | `fleet.militaryWhile` (role, conflict type, targets controller/location) |
| Home-defense only vs conflicts targeting you | `fleet.homeDefenseOnly` (+ `homeDefenseUnlessAtWar`) — C49 / R1 You/Your |
| Ability-as on a conflict | `grantAlternateParticipation` on conflict |
| Tension / unrest change | `adjustTension` / `adjustUnrest` (+ event `signedDelta`) |
| Half damage for your participants in a conflict | `grantParticipantHalfDamage` |
| Enhancement host half damage (optional no-Doom) | `hostHalfDamageWhenAttacked` / `hostHalfDamageRequiresNoFactionDoom` |
| Character +N while opposing/supporting/at war/self-targeted | `character.abilityWhile` |
| Character +N while leading a (filtered) fleet | `abilityWhile.whileLeading` (+ race/trait/name/fleet role) |
| Faction enhancement: all fleets +N Military while… | `enhancement.controlledFleetsMilitaryWhile` |
| Location oppose faction/card targets | `location.opposeControllerFactionOrCards` |
| Group rotate +2 Psi to teep | `group.rotate-boost-psi-2` (`requireTeep`) |
| Group continuous ability aura | `group.abilityAura` |
| Ready-round heal 1 normal damage | `readyHeal` on fleet/character behavior |
| Temp ability +N per mark | `continuousAbility` with `perMark` / `perMarkAmount` |
| Flat resist for all conflict participants | `grantParticipantsAttackDamageResist` |
| Fleet +N resist per attached enhancement | `fleet.attackDamageResistPerEnhancement` |
| Optional half damage to race fleet when attacked | `optionalHalfDamageAttackedFleetRace` (prompt + rotate) |
| Permanent aftermath on host | `aftermath.remainsInPlay` + `hostAbilityWhile` |
| Tip-Top Shape stack | `boostAbilityUsedInConflict` + `hostAttackDamageResist` + `hostPromoteDiscount` |
| Warleader ready lock | `fleet.whileReadyBlocksOtherRacialFleets` |
| Cross-race directed tension | `adjustTensionFromTargetRace` + `pickTensionDestinationRace` |
| Player faction→faction tension | `adjustTensionBetweenFactions` + `pickTensionDestinationFaction` (+ `allowSelfFactionTarget`) |
| Permanent attack damage resist | `character.attackDamageResist` / `fleet.attackDamageResist` |
| Cannot promote to Inner Circle | `character.cannotPromote` |
| Rotate supporting character | `rotateTarget` + event target `supporting-character` |
| Conditional influence gain | `gainInfluenceIfRatingBelow` |
| All fleets +N attack damage EOT | `grantControlledFleetsAttackOutgoingBonus` |
| Led-fleet attack resist | `character.ledFleetAttackDamageResist` |
| Any-race fleet at double cost | `fleet.sponsorAnyRaceAtDoubleCost` (+ flat `attackDamageResist`) |
| Continuous B5 influence | `enhancement.babylonInfluenceWhileInPlay` (effective = stored + sum) |
| Restore spent influence | `restoreAppliedInfluence` |
| Weapon exclusivity / Psi host gate | `exclusiveWeapon` / `requireHostPsiGreaterThan` |
| Ability while conflict boldface trait | `abilityWhile.conflictBoldTrait` (+ `anyParticipationRole`) |
| Event requires Free Trade / tension | `requireFreeTrade` / `requireTensionTowardTarget` |
| On-sponsor gated by controller race | `onSponsoredRequireControllerRace` |
| Boost each currently non-zero ability EOT | `boostNonZeroAbilities` |
| Rotate + neutralize own ambassador | `rotateAmbassador` + `neutralizeAmbassador` |
| Discard in-play character (Doom gate) | `discardTarget` + `minTargetDoomMarks` / `requireNotAmbassador` |
| Rotate target with max highest ability | `maxTargetHighestAbility` |
| Sponsor discount for Leadership characters | `group.sponsorDiscountLeadershipCharacters` |
| Group aura attack resist without mark | `controlledCharactersAttackDamageResist` |
| Fleet sponsor needs race tension | `fleet.sponsorRequireTensionTowardOtherRace` |
| Multi host abilities / Ranger / Latent gates | `hostAbilities` / `requireHostTrait` / `requireHostPrintedPsi` / `forbidAmbassador` / `forbidHostRace` |
| Cross-faction sponsor into marked faction | `sponsorAnyFaction` + `sponsorIntoFactionWithMarks` (Ulkesh) |
| Block mark purge while in play | `blockPurgeMarksWhileInPlay` |
| Not discarded while neutralized | `cannotDiscardWhileNeutralized` |
| Dual-host enhancement + location link | `requireLinkedLocation` / `hostCannotLeadFleets` / linked oppose / discard host on location leave |
| Conflict name / ever-entered gates | `forbidNameIncludesInPlay` / `forbidEverEnteredNames` |
| Outside named character into support | `takeNamedOutsideIntoSupport` (+ optional free replace stamp) |
| Mutual tension with a race | `adjustMutualTensionWithRace` |
| Hand card may replace named in-play | `canReplaceNamed` / `onReplaceBanTarget` |
| Open even influence → ±Psi EOT | `openPsiInfluenceBid` |
| Player vote (1 vote each) → outside into hand | `playerVoteTakeOutsideIntoHand` |
| Become Psi Corps (outside Bester/assistant) | `becomePsiCorps` + `forbidPsiCorpsFaction` |
| Den'sha Ranger One challenge | `requireBoldTraitInPlay` / reveal / `participationRequireBoldTrait` / `denshaWin`/`denshaLose` |
| Ability stages (D01) | printedDelta → continuous → damage → `resolutionDouble` at conflict resolution only |
| Strife | +2 outgoing per mark (always) |
| Participant fleet aftermath damage | `damageParticipantFleets` |
| Neutralize weak participant fleets | `neutralizeParticipantFleetsMaxMilitary` |
| Gain / take control (fleets, characters, groups) | `takeControl` (+ optional `until: "endOfTurn"`) |
| Location capture / recapture | War win on location target, or `takeControl` / `captureConflictTargetLocation` with `asLocationCapture` — history, enhancement discard, suppress foreign text (R1 p. 25 / POL04); `locationsCapturedIds` on the conflict |
| Capture unrest / influence hooks | `enhancement.locationCaptureUnrest`; `agenda.onCaptureGainInfluence` / `onLoseCaptureLoseInfluence` / `treatCapturedLocationsAsOwn` |
| Remove from game / empty discards | `removeFromGame`; `emptyAllDiscardsToRemoved` (Leaving the Past) |
| Reverse tension / unrest since last action | `changeLog` + `reverseLastTensionChange` / `reverseLastUnrestChange` (ISN / Nightwatch Agent); `FactionState.lastSubstantiveSequence` |
| Outside-game into hand | `takeOutsideIntoHand` (+ event `target: "outside"`, `oncePerPlayerPerGame`) |
| Bruder neutralize→remove | `character.removeNeutralizedNeutralTeepFromGame` |
| War Hero / Wrong Place gates | `requireLocationCapturedThisConflict`; `requireLocationCapturedOrNeutralizedThisConflict` + `locationsNeutralizedIds` |
| Discard location if captured / Free Trade rating | `location.discardIfCaptured`; `controllerInfluenceWhileFreeTrade` (feeds `powerOf` / `effectiveInfluenceRating`) |
| Participate damage aura / RFG on leave | `character.damagePeersOnParticipate`; `removeFromGameWhenLeavingPlay` (Genius Loci) |
| Steal conflict influence (Stolen Spoils) | `stealInitiatorConflictInfluenceGains` + `requireMoreSupportThanInitiator` / `requireFactionMarks`; gains tagged via `conflictId` on operations |
| Steal non-influence benefits (To the Victor) | `stealInitiatorNonInfluenceBenefits`; benefit ledger (`powerBonus` / marks / printed / continuous) tagged via `conflictId` or `aftermathPlayId` |
| Replay aftermaths (In the Spotlight) | `aftermathPlays` ledger + `spotlightReplayAftermaths` (reverse initiator-affecting aftermath ops, re-apply retargeted) |
| Babylon 4 deck rebuild | `babylon4RebuildOffers` → per non-opposing seat offer / remove≤10 / add outside≤10 / pick hand of 5 / shuffle |
| Divert Blame | `conflict.targetFaction` (same race) + `adjustUnrest` with `who: actor\|target` |
| Refugees | `requireWar` + `target: other-faction` + `loseInfluence` on target + `gainBabylonInfluence` |
| Long Night / Vorlons Ascendent | `target: own-supporting-with-mark` + S/V influence gain + mark |
| Shadow Retribution / Vorlons Respond | `requireConflictParticipantHasMark` + `loseVorlonInfluence` / `loseShadowInfluence` |
| Loss of Face | `initiatorLoseInfluenceIfSupportZero` |
| What Were You Thinking? | `requireNonInitiatorGainedInfluenceFromConflict` + `initiatorLoseInfluence` |
| Twisting the Knife | intrigue + supported + `requireConflictTargetLostInfluence` (loseInfluence ledger) |
| Freedom of Choice | `requireInitiatorPlayedSvMarkCardThisTurn` + B5 +2 |
| Feast of Lights | unrest −1 + `drawPerOwnSupportingCharacters` when unrestricted |
| Secondary Experience | `requireAbilityUsedNotHighest` + `boostAbilityUsedInConflict: 2` |
| Crusade / Undermine Trust | `returnConflictToHand` + B5 ±1 (cleanup skips hand) |
| Personal Involvement | `any-participant` + neutralized / Inner Circle / not ambassador + `discardTarget` |
| Wounded | `any-participant` + `neutralizeTarget` + `dealSevereDamagePerTargetDoomMarks` |
| Backlash | `damageParticipantCharactersPerDoomMarks` |
| Jason's Gift | Destiny purge + teep/Psi participant + Psi +3 while attached |
| It Will Be His Undoing | `any-faction` + `loseInfluencePerFactionDoomMarks` + purge all Doom |
| Retribution | `dealDamagePerOwnNonNeutralizedInnerCircle` |
| Casualties | supporting participant + `dealDamagePerTargetFactionDoomMarks` |
| Rapid Aging | `requireConflictIsBabylon4` + discard neutralized non-ambassador |
| Debt of Gratitude | own supporting participant + `hostPromoteDiscount: 4` |
| Journalistic Integrity | Media participant + Dip +2 + `hostCannotAttack` |
| Lack of Direction | damaged supporting + `hostCannotPromote` |
| Suppress the Media | `discardOtherPlayersCardsWithTrait` Media |
| Permanent Losses | other-controller participant + `purgeChosenMarkFromTarget` |
| Informant | `loseInfluencePerFactionMarks` conspiracy+doom ÷2 |
| Stim Addiction | `hostDamageWhenRotated: 1` |
| Pariah | `hostCannotParticipateInControllerInitiated` |
| Under Pressure | intrigue −3 floor 1 + discard on host-faction intrigue win |
| Approval of the Grey | Grey Council supporting + `promoteTargetToInnerCircle` |
| Ill Fated Reverses | `automaticSupportFromTargetFactionMarks` (Doom) + target loses 2 influence |
| Sowing Unrest | target faction unrest +1 + `adjustUnrestPerFactionMarks` (actor Shadow ÷4) |
| Skeletons in the Closet | `printedAllAbilitiesPerTargetMarks` (Doom) + `purgeAllMarksFromTarget` |
| Acclaim | `hostAutomaticOppositionWhenTargeted: 5` while attached |
| Repairing the Past | `aftermath-on-controlled` + `discardTarget` |
| Personal Enemies | `any-ambassador` + `hostRotateInfluenceCost: 1` |
| Nowhere But Down | `hostCannotIncreaseAbilitiesExceptHealing` |
| Slow Recovery | damaged participant + `hostCannotHealNextTurn` (discard next EOT) |
| Strange Bedfellows | `halveMutualTensionWithTarget` |
| Purge the Disloyal | unrest −1 + `discardOtherSupportingCharacterOfActorRace` |
| Collaboration | target +1 power, actor +1 influence, others −1 power |
| Loss of Support | `targetFaction.minUnrest: 3` + `discardTargetControlledGroup` |
| Wargames | `multiSide` + `rewardUniqueLeadingSideInfluence: 1` |
| Lamentations | `hostCannotParticipate` + discard at next aftermath open |
| Reverse Advances | `aftermath-on-other` + `discardTarget` |
| Paying for Sins | lost intrigue + IC non-ambassador with Doom + `discardTarget` |
| Focus Your Efforts | own participant + `swapAbilitiesFocusEfforts` (−2 / +2 ability choice) |
| Guilt | led attacking fleet + `hostLedFleetsCannotAttack` |
| Hunted | intrigue participant + `hostReadyInfluenceCost: 2` |
| Impasse | any win → skip next Action round; margin ≥5 → +1 influence |
| Disruption | any win → forbid sustain through next turn; margin ≥5 → +1 influence |
| Head on a Pike | neutralized non-ambassador participant with ≥3 Shadow/Vorlon/Doom → discard |
| What Are You? | IC other-race character → `demoteTargetToSupport` |
| Disgrace | supporting participant + `hostLedFleetsBlockedInControllerInitiated` |
| They're Just Mundanes | Psi Corps + Human mundane IC participant → discard + +1 influence |
| Rescue | neutralized participant fleet → leader healed/rotated + Doom |
| No Escape | participant fleet with damage ≥ half printed Military → discard |
| Catastrophic Damage | damaged fleet + `hostRepairMaxPerTurn: 1` + discard when fully repaired |
| Removed from Power | other faction unrest ≥3 → shuffle hand into deck + draw 4 |
| Seeds of Anarchy | 2 Shadow + multiSide → non-leaders lose 2 influence |
| Political Firestorm | lost diplomacy → initiator supporters take floor(failure/5) damage |
| Protests | unrest 4–5 ambassador + `hostZeroHighestAbility` + discard when unrest <4 |
| Bread and Circuses | home-faction ambassador + `hostExtraApplyPerLoyalLocation` each ready |
| Mind Games | Intrigue oppose-only; margin 30 → +1; margin 60 → optional return to hand |
| Maintain Control | margin ≥5 forbid events next turn; ≥10 forbid character sponsor next turn |
| Parliament of Dreams | B5 +1; `cannotAttackTurnsPerMargin: 10` |
| Shine in the Night | target loses 1; only initiator declares next turn; margin ≥10 → +1 |
| Casualty Reports | military → discard one supporting fleet leader per seat |
| At a Standstill | ambassador host → rotate IC when declaring conflicts |
| Well Publicized | initiator gained influence → rotate Media → initiator +1 power |
| Attack the Underlings / Resist Control | `forbidOwnFactionMarks` + `targetFaction.requireFactionMarks` + `transferInfluenceFromTarget` + `purgeFactionMark` |
| Kidnapping | `targetCharacter` + `dealDamageEqualToWinMargin` onWin; `addMark` `toActorAmbassador` onLose |
| Failed Goals | lost + other-faction unrest ≥4 + non-major agenda → `discardTargetAgenda` + unrest −1 |
| Attacking Pawns | initiate Doom + other-controller supporting target; `discardConflictTargetIfWonBy: 5`; `bonusGainInfluenceIfWonBy: 10` |
| Hate Crime | other-controller supporting target; `loseBabylonInfluencePerWinMargin: 5`; discard target at margin ≥10 |
| On All Fronts | 3 Shadow; onWin +1 / others −1; `gainShadowInfluencePerWinMargin: 10` |
| Doomed Conspiracy | target faction with Conspiracy → `grantDoomEqualToConspiracyOnTargetFactionCharacters` |
| Terrorist Strike | same-race controlled location loyal to you → margin damage |
| With an Iron Fist | actor-race fleets only; unrest set to 5; −1 unrest per 20 margin |
| Forget Something? | non-major agenda target; margin ≥5 → `returnConflictTargetToOwnerDeck` |
| Chain of Command | lost military → ambassador host; `hostFactionLeadRequiresHighestReadyLeadership` |
| Diplomatic Intrusion | blank agenda; `blankConflictTargetExtendedByMargin` (rest of turn +1/5) |
| Psi Interrogation | Psi-as-Intrigue; fail without Psi support; reveal others' hidden agendas |
| Witness Protection | discard character target; margin ≥ cost → into your support |
| Forced Impairment | target any in-play card; `attachSelfAsEnhancementOnConflictTarget` + `blankHostWhileAttached` |
| Supplement Security | `attachSelfAsFactionEnhancement`; characters −2 attack damage during Intrigue conflicts |
| News of Defeat | lost-fleet faction; choose ambassador ability −1 (`reduceAmbassadorPrintedAbilityChosen`) |
| Mutiny fleet capture | `conflict.targetFleet` declare prompt; `captureTargetFleetIfMarginExceedsMilitary` |
| End Shadow War / lock S+V influence | `endShadowWar` (+ optional exclude/include named, fleet destination, re-entry ban) + `discardTopOfDeck` (`shadowPlusVorlon`); `shadowVorlonInfluenceLocked`; `offerDiscardCardsRequiringShadowVorlonMarks` (Beyond the Rim); ISA / Lorien / Destiny gates + `allowAlternateParticipation` / `uniqueIfWon` (We Say It's Over) |
| Location-target conflicts | `conflict.targetLocation` declare prompt; `automaticOppositionFrom`; `addTargetPrintedMilitaryToOpposition`; `damageParticipantsWithoutTrait`; `removeConflictTargetFromGame` / `shadowAssaultWinChoice` |
| Character-target conflicts / symbiont | `conflict.targetCharacter`; `automaticOppositionFromTargetFactionMarks`; `attachSelfAsEnhancementOnConflictTarget`; enhancement `openControlByPurgeMark` (Shadow Symbiont) |
| Open fleet control bid | `fleet.sponsorAnyFaction` + `openControlBid` + `gainInfluenceWhenRotated` (Ipsha Battleglobe); `controlBidUsedTurn` |
| Open character control / blank-immune | `character.cannotBeBlanked`; `character.openControlBid` (pay or discard hand copy → EOT control); discard-named RFG (Dureena) |
| Dual activated / discard-location sponsor | `character.activatedChoices`; `sponsorTargetFromDiscardToSupport`; `clearSuppressionUntilEot` (Doctor Sheridan) |
| Discard-retrieve contingency | `contingency.trigger: "discardRetrieve"` + `removeRetrievingCardFromGame` (Lost Opportunities) |
| Contingency place / reveal | `ContingencyBehavior` (`attachTo`, `trigger`); action places face-down; optional reveal at trigger (C28 one copy/occurrence). Post-attack window: `hostAttacked` / `hostAttackedAndNeutralized` / `hostNeutralizesAttackTarget` |
| Contingency severe damage | `dealSevereDamage` (Vicious Blow) |
| Contingency peer protection | `grantOtherConflictParticipantsCannotBeAttacked` (Front Man / Picket Duty) |
| Contingency neutralize attacker | `neutralizeAttackerIfReady` (Revenge is Sweet) |
| Leader not neutralized with fleet | Not yet (Life Pods) |
| When attacked / when attacking triggers | Contingencies — not yet |

### Entry methods (keep separate)

Sponsorship, put into play, return to play, replace, promote, Consultants deploy, and Crusade setup are different entry methods. Do not collapse them; on-entry triggers usually do **not** re-fire on mere attachment transfer.

## Worked example: Dust

| Layer | Content |
| --- | --- |
| Owner printing | KeyID 422, raw effects text in SQLite |
| Overlay | `published.dust` effective text (Psi bonus + EOT neutralize) |
| Definition | `published.dust`, `behaviorId: "event.dust"`, `coverage: enabled` |
| Behavior | Pay 10, target controlled character, `dustBoost` |
| Engine | Grants +6 Psi with `createsPsi`, flags EOT neutralize / zero-Psi restore |
| Tests | `phase4-published.test.ts` Dust cases |

## Worked example: vanilla owner body

| Layer | Content |
| --- | --- |
| Owner face | Character with empty / identity-only rules text |
| Triage | Bucket `vanilla-body`, wave `vanilla`, covered |
| Definition | `owner:{KeyID}`, enabled, **no** behavior id |
| Engine | Ordinary sponsorship, printed abilities, Limited/Multiple/Unique identity |
| Blocked cousins | Same type with complex text → `blocked` + note until worksheet + fixtures |

## Identity class (spec §8.1 + R1 glossary + C02)

Check clarifications and errata whenever applying these:

| Class | In play | Notes |
| --- | --- | --- |
| **Limited** | At most one copy | Default for characters, groups, fleets, locations unless the card says otherwise |
| **Multiple** | More than one copy may be in play at once | Marks a character/fleet/location/group as not Limited; other types default Multiple unless restricted |
| **Unique** | Limited + once-per-game entry | Cancellation/reversal does not free Unique use (C33) |

Deck limit (up to three copies of an identity) is **independent** of in-play Limited/Multiple/Unique (C02). R2: agendas are Multiple unless stated; removing a Limited card from the game blocks later copies, while other Multiple copies may still enter.

## Decisions and gates

Resolved decisions in [`decisions.ts`](../packages/rules-original/src/decisions.ts) document policy and unlock enablement (D01 staged modifiers, D02 aftermath default, D04 Crusade 20/70, D05 distinct elimination, D06 mercenary tie skip, …). D01 ability stacking is **staged-contextual**: printed → continuous → damage → resolution-only contribution doubling (MOD01/MOD04/MOD05). D05 last-player Major Victory applies **only** after unconditional surrender of every other seat (END07/END08/END09); Major Agenda card predicates are separate. Never silently invent a ruling to green a fixture. For each rule change, consult the implementation spec section, local [`rule_books/1. B5r13.md`](../rule_books/1.%20B5r13.md) / [`rule_books/2. Enginechanges.md`](../rule_books/2.%20Enginechanges.md), clarifications (C-series), and R2/R3 before asking.

## Enabling the next blocked card

1. Read owner text + any overlay; fill the [behavior worksheet](../.cursor/skills/b5-card-engineer/references/behavior-worksheet.md).
2. Confirm needed `EffectOp` / behavior flags exist; otherwise add a **sourced** primitive in the kernel.
3. Register behavior; point `CardDefinition.behaviorRefsByRuleset` at it (seed path or regenerate owner-pool after expanding triage enablement rules).
4. Add normal / illegal / **interaction** fixtures per [card-testing.md](card-testing.md) and `.cursor/rules/b5-card-implementation-tests.mdc`.
5. Set coverage `enabled`; keep blocked entries honest if still unsupported ([blocked-cards.md](blocked-cards.md)).

## Commands

| Command | Purpose |
| --- | --- |
| `npm run triage:cards` | Rebuild triage report + `owner-pool.json` |
| `npm run coverage:cards` | Print coverage / pool summary JSON |
| `npx vitest run packages/rules-fixtures packages/card-catalog` | Regression for catalog + Phase 4 |

### Pre-damage attack contingencies (R1 Contingency Cards; C28; C48)

Danger Sense, Why Are You Hitting Me?, Improvised Weapon, Entrap, and Telepathic Revenge
use `hostAboutToBeAttacked` / `hostAboutToAttack` and `modifyPendingAttack`.
The attacker rotates and becomes an attack participant before optional reveals. Serializable
`attackContext` retains the pending exchange and its modifiers across choices and snapshots.
Damage then uses the ordinary simultaneous exchange, resistance, and neutralization pipeline.
Existing post-attack contingencies follow the exchange. Different contingencies may answer
the same occurrence, but only one copy of each definition may reveal (C28).

Prevention affects both sides without undoing rotation or participation. Entrap uses printed
Military minus normal damage, excluding ability bonuses and Strife. Improvised Weapon requires
no attached Weapon enhancement. Telepathic Revenge checks the committed attack ability, adds
Doom to the attacker, and adds half the defender's current Psi, rounded up (C48), to return damage.
Why Are You Hitting Me? checks the attacking character's race tension toward the defending faction's race.
All modifiers expire with this attack. Exact reviewed text guards control owner-pool enablement.

### Utility events: purge payments and discard retrieval

Reviewed owner printings `owner:203` (Carpe Diem), `owner:1211` (Recalled to Service),
`owner:805` (Light Shines), `owner:1341` (Shadows Fall), and `owner:1489` (The Greater Good)
use exact full-text triage guards under `published-original-v1`. No printing text is changed.

- **Purge payments:** `event.purgeMarkCost` requires a controlled in-play card with the
  specified mark (R1 Requirements / Marks). The player selects the source, including a
  neutralized source (C20). Recheck control, zone, mark, purge prohibitions, and target before
  committing the printed influence cost and effects. A character need not possess the opposing
  mark to be targeted by Light Shines or Shadows Fall; purging an absent mark removes zero.
- **Retrieval:** `discard-event` / `discard-character` select only the actor's discard cards
  of that type. `retrieveDiscardToHand` reveals the selected identity publicly, then retains
  `pendingDiscardRetrieval` through the optional Lost Opportunities response window. Its Doom
  requirement and C28 one-copy-per-occurrence rule apply. Declining completes retrieval into
  a hidden hand; revealing removes the selected card instead. Retrieval is not sponsorship.
- **Reversal:** record actual printed-text mark and global-influence changes for these purge
  events, including changes capped at zero. Printed influence payments remain spent. Retrieval
  reversal returns the known card to discard only if it is still in that player's hand; it does
  not undo a separate contingency's removal. Use operation deltas, never a whole-state rollback.
- **Validation:** `phase4-utility-events.test.ts` supplies named legality, source selection,
  C20/Ulkesh, visibility, optional response, snapshot, and reversal cases. The five-layer matrix
  executes the same command paths and samples character/event counterparts.

## Related sources


- Project spec §15 (coverage) and §16 (clarifications/errata) — `Babylon5_CCG_Canvas_Rules_Implementation_Spec.md`
- Card engineer skill — `.cursor/skills/b5-card-engineer/SKILL.md`
- Engine counterexamples — `.cursor/skills/b5-engine-engineer/references/engine-counterexamples.md`
