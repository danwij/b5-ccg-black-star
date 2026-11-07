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

### Mechanic lab

Home → **Mechanic lab** is a manual canvas sandbox. It reads a compiled mechanic from `GET /lab/mechanic?id=` (`summarizeMechanic` in `@b5/card-catalog/mechanic`) and can place enabled cards on a two-seat table. Overlay-linked owner printings resolve to the `published.*` definition. Blocked cards stay inspectable and cannot be placed. The table is the normal match, bannered as a lab, with one browser switching seats. In-play cards enter through `putIntoPlay`. Each seat also receives its starting ambassador and a short draw deck of Fixture Windfall so an empty deck does not forfeit the faction at the end of the turn. Extra influence is temporary, so it can pay costs without raising power. The card-matrix harness is unchanged.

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
| Half-Psi oppose on a conflict | `grantAlternateOpposition` (`half`) → `halfAlternateOppositionAbilities` + commitment `halfContribution` |
| Character half ability-as | `character.useHalfAbilityAs` (ceil half source as listed abilities) |
| Clear leadership, stay rotated | `clearLeadership` + event `requireLeadingFleet` |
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

### Dynamic ability and combat passives (five-card wave)

The reviewed `published-original-v1` printings are Diplomatic Channels (`owner:364`),
Merciless (`owner:898`), Life Pods (`owner:804`), Cynthia & Rosa (`owner:303`), and David
(`owner:313`). Exact complete owner-text guards map these printings to typed behaviors.
No owner text or art changes, and no matching published errata was found in local RE.

- `hostAbilityPerBabylonInfluence` recalculates Diplomacy from effective Babylon 5 influence:
  +1 plus one per completed group of seven (C48), including continuous influence modifiers.
- `hostAttackOutgoingPerMark` adds damage in both directions of an attack, before ordinary
  half damage and resistance. It uses the enhanced character's current Shadow marks.
- `protectsFleetLeaders` prevents only the collateral neutralization of leaders when the
  fleet neutralizes, including direct fleet-neutralization effects. It does not protect a
  leader from direct damage or transfer the fleet's excess severe damage (C25).
- `ignoresDamageAbilityReduction` keeps Cynthia & Rosa's abilities intact below the normal
  neutralization threshold; neutralization still zeroes their abilities. Blanking disables
  this exception, and normal damage still accumulates (R1 Damage / C20).
- `participationRequiresOwnOrTargetedConflict` checks David for support, opposition, attacks,
  and entry via leadership. A led fleet cannot carry him into an otherwise prohibited conflict.
  Targeting uses the existing faction/card/location interpretation of You/Your (C49).

The three enhancements allow any eligible faction's host, including a neutralized host, and
reject duplicate enhancement identities on one host (R1 Enhancement Cards). Their passives
are source-dependent and stop when the source leaves or is blanked. Sponsorship and attachment
remain separate steps with authoritative target rechecks. These passives create no event play
to reverse. Named command-path, illegal-host, blanking, source departure, combat composition,
leadership, and snapshot cases are in `phase4-passive-wave.test.ts`; the five-layer matrix also
runs their mechanism and sampled counterpart paths through `passive-wave-fixtures.ts`.

### Character-count passives (five-card wave)

The reviewed printings under `published-original-v1` are Agents Durkani & Lyssa (`owner:46`),
Grey Council Servitor (`owner:603`), Julie Musante (`owner:741`), Kelsey (`owner:748`), and
Zack Allan (`owner:1720`). Full-text triage guards enable only these five complete behaviors;
owner provenance is unchanged. Local R1 Marks / Damage / Mundane and reviewed C20/C48 supply
counting and neutralization rules; no matching erratum was found in local RE.

- `abilityPerInnerCircle` counts the subject controller's current Inner Circle characters by
  printed race or effective bold trait. Zack counts Human characters, including himself while
  in that zone. Servitor counts Grey Council Members. Neutralized members still count (C20);
  a blanked/suppressed Grey Council title does not. Control and zone changes recalculate live.
- `abilityPerMarksInPlay` sums current possessed marks once across all factions' in-play cards,
  then counts completed groups (C48). Agents gain one Intrigue per two Conspiracy marks.
  Marks in hands, decks, discards, removed/outside zones, and Crusade piles do not count.
  Neutralization and blanking do not themselves purge a card's existing marks.
- Agents and Julie reuse `ignoresDamageAbilityReduction`: normal damage accumulates, abilities
  remain intact below threshold, and ordinary neutralization still zeroes abilities. Blanking
  disables the text. Live-count recipients are checked at command/choice settling boundaries
  so a declining count can cause neutralization without waiting for another damage event.
- `cannotAttackMundaneRace` filters Kelsey's Human character targets by their fully-healed Psi
  (R1 Mundane), so damage reducing a teep's current Psi to zero does not make that teep immune.
  Blanking Kelsey's text removes the restriction while retaining the ordinary attack action.

These continuous passives create no event play to reverse. The focused fixture suite
`phase4-character-counts.test.ts` covers command paths, count boundaries, illegal targets,
blanking, control/zone changes, damage, promotion, and snapshots. The five-layer matrix uses
`character-count-fixtures.ts`, including stratified samples of all six source card types for
Agents' global mark count and character samples for the other interactions.

### Racial Security Fleets and Warlock Destroyers

Reviewed `published-original-v1` printings: Centauri Security Fleet (`owner:1303`), Human
Security Fleet (`owner:1304`), Minbari Security Fleet (`owner:1305`), Narn Security Fleet
(`owner:1306`), and Warlock Destroyers (`owner:1662`). Exact full-text matchers preserve
these separate racial identities despite the four shared names. No matching published erratum
was found in local RE; normal sponsorship, C17 used-ability attacks, C20 and C24 apply.

- `sponsorMinSameRaceFactions` counts active factions of the printing's race, including the
  sponsoring faction. Eliminated factions do not count. This is a sponsorship requirement,
  not an ongoing condition on a fleet already in play.
- `sponsorRequireIsaOrVorlonMarks` accepts current ISA membership or the requisite number of
  actual Vorlon marks on the sponsor's in-play cards, counted once. Marks are not spent.
- `participationUsingMilitary` records Military as both source and committed ability while
  the conflict keeps its original type. The Centauri/Narn fleets can support or oppose their
  respective Intrigue/Diplomacy conflicts; strength and attacks use committed Military.
- Fleet `activated` behaviors use the shared rotation, target-selection, and EffectOp API.
  Human Security Fleet deals one non-attack damage to a Human character (C24), including a
  character in another faction. Authority rechecks source readiness, neutralization this turn,
  blanking, zone, target type/race, and target presence before rotation or damage.
- `militaryIfNamedInPlay` provides one +2 Military bonus while any Grey Council Fleet remains
  in play. Control, neutralization, or blanking of the named fleet does not remove its name.
  Blanking the Security Fleet disables its bonus. A declining bonus rechecks neutralization.

Named tests in `phase4-security-fleets.test.ts` exercise sponsorship boundaries, both ISA/mark
alternatives, support/opposition and combat composition, non-attack damage versus resistance,
stale/illegal target choices, and serialized activation recovery. The five-layer matrix samples
fleet and character counterparts via `security-fleet-fixtures.ts`. These sponsorship/passive/
activated effects create no event play eligible for event reversal.

### Tactical activations and Bombing Run

Reviewed `published-original-v1` printings: Command Ship (`owner:250`), Lorkans
(`owner:830`), Minbari Telepath (`owner:913`), Robert Conner (`owner:1258`), and
Bombing Run (`owner:159`). Exact full-text guards enable only these printings. Local
R1 attack, damage, repair and Sustained Actions rules and C24 apply; no matching
published erratum was found in local RE.

- Command Ship rotates to give any other fleet +2 outgoing attack damage this turn;
  Lorkans gives that bonus to a controlled character. Damage bonuses compose with
  attack multipliers and resistance and persist until end of turn after source departure.
- `reduceAllAbilities` applies Minbari Telepath's -2 to every ability, including abilities
  currently reduced to zero by damage. All modifiers are installed before checking
  neutralization, so severe damage uses the final capacity. Negative Psi does not create
  Psi, but affects later Psi creation. Modifiers expire at end of turn.
- `removeNormalDamage` lets Robert Conner remove two normal damage from a controlled
  fleet or location. Severe damage and neutralization are unchanged. A shared per-turn
  removal counter enforces Catastrophic Damage across this action and ordinary repair;
  full repair discards the applicable aftermath and the counter resets at turn end.
- Validated activations share authoritative source and target checks at action listing,
  target selection and resolution. Stale choices fail before rotation or costs.
- Bombing Run requires a fleet supporting an initiated conflict targeting a location.
  Listing, target selection and resolution enforce that condition. Its +5 Military
  modifier is recorded for event reversal; reversal removes that benefit without
  refunding influence. Reversal and expiration recheck damage capacity and neutralization.

These activations do not qualify for sustained ability bonuses: outgoing damage is
not an ability bonus, Telepath reduces abilities, and Conner removes damage. None has
an explicit while-rotated duration. Bombing Run is an event with an explicit turn duration.

The 26 tests in `phase4-tactical-activations.test.ts` cover legal and illegal commands,
stale choices, source departure, combat composition, damage-capacity boundaries, repair
limits, reversal, expiration and serialized pending choices. The five-layer matrix uses
`tactical-activation-fixtures.ts` for sampled character, fleet and location interactions.

### Attack-trigger and damage-boundary wave

Reviewed `published-original-v1` printings: Adira Tyree (`owner:33`), Dhaliri (`owner:360`),
Kalika Qwal'mizra (`owner:746`), Matthew Stoner (`owner:884`), and Main Battlefleet
(`owner:852`). Complete owner-text guards retain their identities. R1 **Attack a Conflict
Participant**, **Resolving Attacks**, and **The Effects of Damage**, together with C24's
attack/non-attack distinction, govern these hooks. No matching published erratum was found
in local RE.

- `afterSurvivingAttackAbility` installs Adira's +1 Intrigue after the simultaneous exchange
  and neutralization checks, whether she attacked or was attacked. It cannot rescue her
  from that exchange or increase return damage retroactively. A typed `permanent` continuous
  modifier preserves the actual gain through turn expiration and subsequent blanking;
  Nowhere But Down prevents a new gain. This does not alter printed Intrigue.
- `extraSevereOnNeutralization` runs through one idempotent transition shared by normal
  damage, forced neutralization and fleet-leader neutralization. Dhaliri receives one extra
  severe damage per transition, including at exact equality; repeated checks add nothing.
  Blanking disables the trigger. Neutralization itself does not blank effect text.
- `attackerUnrestOnAttacked` raises the attacking controller's unrest when the attack is
  declared, capped normally and recorded in unrest history. Kalika does not trigger for her
  own attack. Damage prevention does not undo the declaration; serialized response recovery
  does not fire it again.
- `maxDamageWhenAttackedExceptPsi` caps Matthew's final incoming non-Psi attack damage at
  one, after Strife, halving and resistance. Zero damage stays zero. It does not cap Psi
  attacks, ordinary non-attack damage, or return damage during his own attack.
- `extraDamageWhenAttackedPerLeaderMarks` adds Main Battlefleet's attacking leader's current
  Destiny and Vorlon marks before the defender's damage mitigation. Fleet marks and the
  defending fleet's leader do not qualify. Printed marks and attached mark grants use the
  same mark authority as combat; departed or unlinked leaders do not supply the extra damage.

All five effects are mandatory and introduce no optional choices or reversible event play.
The existing attack continuation owns any contingency choices. Attacks validate controller
and in-play source/recipient presence before declaration; departed sources or participants
cannot rotate, receive damage, or fire these triggers from a stale commitment.

`phase4-attack-traits.test.ts` has 39 legal, illegal, timing, blanking, departure, simultaneous
exchange, damage-composition and snapshot tests. `attack-trait-fixtures.ts` supplies actual
sponsorship and attack commands for all five matrix layers, sampling character opponents,
fleet opponents and fleet leaders as appropriate.

### Sponsorship discounts and Ready damage

Reviewed `published-original-v1` printings: Lyta Alexander (`owner:846`), Sarah (`owner:1277`),
William Morgan Clark (`owner:1693`), Brakiri War Fleet (`owner:167`), and Black Omega Fighters
(`owner:138`). Exact owner-text guards enable these printings only. Bester (`owner:127`) stays
blocked pending the required-draw continuation and empty-deck ruling needed for a two-card draw.

Sources reviewed: specification sections 5.1/5.5/6.1, R1 (2000-03-10) Ready Round, Sponsoring
Cards with a Race Type, promotion and glossary Damage/Damage Resistance/Double; project
clarifications and decisions; local RE published errata (2006-11-10); R2 compiled 2001-07-17,
including Sarah (1999-08-30, printed page 102), When sponsored (1999-04-12, page 2) and
Tension/Unrest (1999-07-06). The R3 mirror was inaccessible; local RE supplied the published
errata cross-check, with no matching correction for these printings. R2 is available at
https://obj.vassalengine.org/images/b/b1/Rulings.pdf.

- `sponsorDiscountPerFactionMark` counts Lyta's controller's actual Vorlon marks on in-play
  faction cards once, including neutralized hosts and attachments. Hand, deck, discard and
  opposing faction marks do not qualify. The live count is checked when a sponsor is chosen
  and payment commits. Costs floor at zero; sponsor rotation remains required. The discount
  does not apply to promotion.
- `sponsorDiscountOwnUnrestRace` reduces Sarah's sponsorship cost by the sponsoring Human
  faction's current unrest, per R2's multiple-Human ruling. It does not reduce promotion.
  Her separate prohibition on attacking applies while her text is active.
- Race-scoped `adjustUnrest` lets Clark's ordinary-sponsorship trigger raise each active Human
  faction's unrest by one, capped normally and recorded in unrest history. Put-into-play is
  distinct from sponsorship. Departure does not undo the completed increase. His prohibition
  on promotion is removed by blanking, as is Sarah's attack prohibition.
- `readyDamageIfDamaged` applies Brakiri War Fleet's one normal damage at the beginning of
  Ready, before readying/healing. It can neutralize the fleet and its leaders at that boundary.
  Attack resistance does not prevent this non-attack damage. Undamaged, departed, blanked or
  already-neutralized fleets do not acquire damage through this hook. Its one-point attack
  resistance works both as attacker and defender and stops while blanked.
- Black Omega Fighters reuse `participationUsingMilitary` for Intrigue support or opposition.
  Military remains the committed ability for live contribution and attacks; the conflict's
  type stays Intrigue. Blanking removes this permission. The imported Psi Corps Fleet identity
  and sponsorship restrictions remain authoritative.

These effects create no reversible event play and introduce no new optional choices. Existing
sponsor choices retain their serialized continuation, with live cost and affordability rechecks.
`phase4-sponsorship-rounds.test.ts` contains 36 focused cases covering legal/illegal sponsorship,
zero costs, live source departure, multiple Human factions, promotion separation, blanking,
Ready timing, combat composition and snapshot recovery. `sponsorship-round-fixtures.ts` drives
the five-layer matrix with sampled in-play mark hosts, fleets and combat counterparts.

### Participation history, initiation support and live passives

Reviewed `published-original-v1` printings: Bester (`owner:128`, the Human Psi Corps
starting ambassador), Third Battle Fleet (`owner:1526`), Telepath Recruit (`owner:1460`),
Minister Virini (`owner:923`), and Urza Jaddo (`owner:1608`). Complete text guards preserve
their separate identities; the two-free-draw Bester (`owner:127`) remains blocked.

Evidence: specification sections 5/6/10, project clarifications/decisions, R1 (2000-03-10)
Participants, supporting row, readiness, damage and power; local RE published errata
(2006-11-10), with no matching correction; R2 compiled 2001-07-17, Third Battle Fleet
(1999-03-16, printed page 124), Telepath Recruit (2000-07-05, page 120), and Supporting
(1999-11-02, page 2). R3's mirror remains inaccessible; RE supplies the local published
errata cross-check. R2: https://obj.vassalengine.org/images/b/b1/Rulings.pdf.

- `supportOwnConflictRequiresPriorCharacter` restricts Bester only when supporting a
  conflict his controller initiated. Another character's prior support, opposition,
  attack or leadership qualifies, including another faction's character. A fleet alone
  or Bester himself does not qualify. This historical condition survives that character's
  departure; opposing or supporting another initiator is unrestricted by this text.
- `participationRequiresPriorFleetSameRole` applies Third Battle Fleet's sourced distinction:
  another in-play fleet must already be supporting for support, or opposing for opposition.
  An attacker or opposite-role fleet does not unlock it. Blanking removes either card's
  text restriction. Legality listing and command resolution use the same checks.
- `onInitiateAutomaticSupport` snapshots one support per controlled in-play Recruit when
  a Psi conflict is initiated, including generated and additional conflicts. Declared
  cards acquire the snapshot at reveal/initiation. Later arrival does not add support;
  departure does not subtract it. Neutralization does not blank the Recruit's text.
  Optional `initiationAutomaticSupport` preserves old snapshot compatibility and guards
  against double application. Ordinary and multi-side scoring include it without creating
  a commitment, participant, or contested conflict. A reusable synthetic Psi conflict
  fixture exercises real declaration choices without unrelated targeting requirements.
- `readyCharacterAbilityAura` gives Virini a global -1 Intrigue aura over Centauri characters
  in the supporting row, regardless of their controller or conflict participation. It
  does not affect Inner Circle characters. Rotation, neutralization, blanking or departure
  stops the aura. Values floor through the normal ability pipeline; dynamic checks also
  neutralize damaged recipients whose capacity falls to their accumulated damage.
- `racePowerPenaltyPerFactionMarks` makes Urza's penalty a live power adjustment for every
  Centauri faction, using completed groups of three actual in-play Shadow marks in that
  faction. It does not change Influence Rating or spendable influence. Source control and
  neutralization do not remove a while-in-play effect; blanking or departure does. Power
  projections and victory checks share the derived calculation.

These mandatory passives create no reversible event play or new optional decision type.
`phase4-participation-passives.test.ts` contains 34 focused legal/illegal, historical-role,
blanking/departure, automatic-strength, multi-side, power/victory and snapshot cases. The
five-layer matrix uses `participation-passive-fixtures.ts` for sampled characters, fleets,
conflict printings, and all ten card types as in-play mark hosts where applicable.

### Utility character activation and choice wave

Reviewed `published-original-v1` printings: Ambitious Captain (`owner:70`), ISN Reporter
(`owner:672`), Katz (`owner:747`), Lord Valo (`owner:828`), and Miziri Tal (`owner:930`).
Complete owner-text guards enable exactly these five. Candidate Dan Randall remains blocked
for the insufficient-forced-payment ruling; Napar'ishu remains blocked for the required
Drakh-assistant action; Captain Pierce remains blocked for the unspecified protection duration.

Evidence: specification action/cost, sustain, damage and influence sections; project
clarifications C12/C24/C25 and reviewed decisions; R1 (2000-03-10) Sustained Actions,
Marks and Build Influence; local RE published errata (2006-11-10), with no matching correction;
R2 compiled 2001-07-17, Katz (1999-08-10, printed page 58), Lord Valo (2000-04-09 and
2000-02-25, page 66), Mark/Purge and mark-history entries. The inaccessible R3 mirror
was cross-checked against local RE. R2: https://obj.vassalengine.org/images/b/b1/Rulings.pdf.

- `cannotSustainLeadingDamagedFleet` filters Ambitious Captain's Ready sustain candidates
  using both normal and severe damage. Healthy fleets remain eligible. Resolution rechecks
  stale choices before Ready processing. Blanking removes his restriction; ordinary
  leadership continues through the shared leadership pipeline.
- `requireRecentUnrestIncrease` gives ISN Reporter a faction chooser, including his own
  faction, limited to ratings that increased since his controller's last substantive action
  this turn. History now records the turn. The seven-influence payment and rotation happen
  only after source, window and affordability checks. `lowerRecentUnrest` lowers the chosen
  rating by one; it neither reverses the entire historical increase nor marks that entry
  reversed. Earlier-turn entries do not qualify.
- `ignoreNormalDamageUntilEot` implements Katz's undamaged Minbari target gate and explicit
  duration. Normal damage still accumulates, but does not reduce abilities or neutralize the
  target until expiration. Expiration rechecks capacity and severe excess. It does not block
  explicit neutralization. Source departure does not end the duration; recipient re-entry
  resets it. This is not an ability bonus eligible for sustained rotation.
- `rotateTargetAndPurgeMark` makes Valo's other controlled character a mandatory second
  rotation payment, with a serialized mark chooser. Source, target readiness/control and
  removable marks are checked again before both rotations. Global purge prohibitions apply,
  including Ulkesh while neutralized; blanking disables his text. Removals can also consume
  printed starting marks via an instance mask without changing immutable printing data.
  Mark requirement/compatibility queries respect the removed mark, including a Shadow
  character's last mark. Mark costs still use their separate legal-source filtering.
- `cannotHostContingency` prohibits placement on Miziri while her text is active, without
  discarding already attached contingencies when blanking ends. A shared serialized builder
  chooser lets the player select which ready Inner Circle character rotates. Miziri's bonus
  checks the Influence Rating before building (five qualifies; six does not). Her extra
  ordinary gain is recorded separately from the protected build and can be reversed alone.

The 36 tests in `phase4-utility-characters.test.ts` cover complete command paths, illegal and
stale costs/targets, blanking, source/recipient departure, sustain, mark choice and prohibition,
Katz expiration, building versus gain reversal, and target/mark/builder snapshot recovery.
`utility-character-fixtures.ts` supplies all five matrix layers, including sampled character
recipients, led fleets and contingency-placement restrictions. No new optional response
window is introduced; all new choices use the existing public list/target decision API.

## Live faction sponsorship costs (five owner printings)

Enabled in `published-original-v1`: Draft (`owner:404`), Growing Skepticism
(`owner:607`), Low Morale (`owner:838`), Reluctant Allies (`owner:1226`), and
Uncertain Followers (`owner:1576`). Exact normalized full-text guards select the
five typed registrations; no other printing is enabled by this batch.

Worksheet and authority: project specification sections 4 (unrest/war), 8 (card
classes/enhancements), 15–17 (coverage/validation); R1, 10 March 2000,
“Sponsoring Characters”, “Promoting Characters”, “Enhancement Cards”, and glossary
“Fractions”, “Global”, “Neutral”, “You/Your”. R1 separates sponsorship from
promotion and applies racial multiplication before additive modifiers. Its enhancement
rules allow one copy of an enhancement per target, including one global copy.
R2, compiled 17 July 2001, Enhancements entry dated 10 February 1999, p.36,
separates the sponsoring controller from the targeted faction's you/your. Searches
of R2 for these five titles found no card-specific ruling. Local RE, 10 November
2006, published-card errata contains no change to these printings; its Engine
functional changes are not applied. The R3 mirror remains unavailable. This review
uses the owner's supplied effective text, not an external card transcription.

`EnhancementBehavior.factionCost` describes scope, eligible card type, fixed or
unrest/mark-derived delta, war/unrest gates, racial filters and explicit promotion
permission. The kernel evaluates modifiers from in-play, unblanked sources using
the paying faction's live state at preview and payment. Rotation/neutralization
alone do not blank ongoing enhancement text. Sponsorship-only modifiers never
alter promotion or replacement. Racial multipliers precede these additive deltas;
costs floor at zero after their combination. Existing temporary sponsorship
allowances apply subsequently at payment.

- Draft requires an actual war relation and affects fleets or characters with
  Leadership at least two. It grants no promotion discount.
- Growing Skepticism adds current unrest only for groups loyal to the targeted
  faction's own race, excluding Neutral/unaffiliated groups.
- Low Morale adds one for fleet sponsorship at unrest three or higher.
- Uncertain Followers adds one for character sponsorship and promotion at that
  threshold, including live rechecks during a serialized sponsor selection.
- Reluctant Allies affects all factions' Neutral groups (the catalog represents
  unqualified Neutral groups with an absent race). It counts the paying faction's
  current Shadow plus Vorlon marks, including printed marks minus purged printed
  marks and excluding departed cards.

Faction sponsorship opens a mandatory public `enhance-faction` list choice using
`legalFactionEnhancementTargets`. `CardInstance.enhancedFactionSeat` persists the
chosen faction independently of the source controller and appears in public
observations. Snapshots preserve both the choice continuation and resolved target.
Duplicate copies cannot enhance the same faction; a global copy blocks another
global copy even while blanked. New entry clears an old faction target. Departure
or blanking stops the live modifier without refunding already paid costs. These
continuous cost modifiers introduce no reversible event effect or extra response
window.

`phase4-faction-costs.test.ts` has 41 focused tests covering paid command paths,
affordability, illegal/duplicate targets, threshold changes, source departure,
blanking, neutralization, printed/purged marks, snapshots, live sponsor/promotion
payment rechecks, foreign-race multiplication, modifier composition and prior-cost
non-refund. `faction-cost-fixtures.ts` supplies all five matrix layers, with sampled
character, fleet and group purchases and mark-source types. The matrix passes
3,982 tests; focused plus sponsorship, passive, primitive and catalog regressions
pass 242 tests. Coverage is 361 enabled, 1,355 blocked, 13 overlay-linked.

## Filtered main-deck searches (five owner printings)

Enabled in `published-original-v1`: Catherine Sakai (`owner:209`), Faces in Stone
(`owner:490`), Special Agent Kendarr (`owner:1381`), Tacticians (`owner:1444`),
and Yabc Ftoba (`owner:1710`). Exact full-text guards select typed registrations.
The imported text, identities, assets and other printings remain unchanged.

Authority and worksheet: project specification sections 8 (cards), 10 (reversal),
12 (authoritative effects/choices), and 15–17 (coverage/tests); clarification C39;
R1 (10 March 2000), Additional Rules and Clarifications p.34 (ordinary deck
searches always reshuffle), glossary “Shuffle your deck”, and Action Round
rotation/payment rules. RE (10 November 2006), published-card errata contains no
change to these five cards; its Engine functional changes are excluded. R2
(compiled 17 July 2001) contains no title-specific entries for these five cards.
Its A Better Place / Forget Something? / Stealing Secrets entry dated 22 August
2000, p.1, states that a shuffle-causing effect cannot be reversed (REV01). The R3
published errata mirror remains unavailable; no external card transcription replaces
owner data. No new disputed ruling or house interpretation is introduced.

`filteredDeckSearch` specifies a reviewed `DeckSearchFilter`, `first` versus
`choose`, and count. The main deck's authoritative order determines the first
matches. The chosen cards enter hand; all remaining main-deck cards are shuffled
with deterministic match RNG and receive new hidden references. Zero matches
still completes the paid search and shuffle. This is not a draw, deck-exhaustion
trigger, discard retrieval or implicit Crusade-pile search.

- Catherine rotates and applies five influence to retrieve the first location.
- Tacticians rotates and applies three to retrieve the first contingency.
- Kendarr rotates and chooses one card with an explicit Conspiracy-mark requirement
  in its effective effect text. The reviewed text predicate matches requirement
  sentences, excluding mere mentions of other cards' requirements (e.g. Lise
  Hampton and Kendarr himself). In the present owner corpus the qualifying
  printings are 34, 312, 383, 696, 941, 1156, 1159, 1412 and 1531.
- Yabc's two activated choices remain distinct: four influence for one Brakiri
  Ambassador, or eight for one Brakiri character/fleet. Brakiri membership comes
  from explicit boldface traits; it is not inferred from names or absent species
  metadata. Brakiri locations do not qualify. Affordability is rechecked at payment.
- Faces in Stone applies five influence and rotates the ambassador plus a separate
  controlled Techno-mage. The trait payment is a public list choice when multiple
  eligible characters exist. Both rotations and influence are rechecked before
  commitment. It takes the first three characters (or all available if fewer),
  remains Unique, and records its search/shuffle as irreversible for Not Meant to Be.

`filtered-deck-search` is a mandatory chooser-private list decision for a
non-determined selection. Snapshots preserve eligible instance IDs and filter;
resolution rechecks current main-deck membership and eligibility. After the paid
search begins, departure of its activating source does not cancel the independent
selection. Costs and source readiness are checked before deck information is
exposed. Search completion resumes the deferred action exactly once. Legal-action
generation handles validated abilities with no target and the affordability of
multiple activated modes; blanked/departed/neutralized sources remain unavailable.
`event-rotation-cost` preserves Faces in Stone's unpaid continuation across snapshots.

`phase4-filtered-searches.test.ts` has 43 focused tests: normal/illegal commands,
first-versus-chosen results, empty/no-match decks, costs, mode/rotation selection,
source departure/blanking, stale candidates, private observations, deterministic
snapshot recovery and reversal exclusion. `filtered-search-fixtures.ts` runs all
five matrix layers with sampled candidate printings. Expanding the character pool
selected David in an older combat fixture; `attack-trait-fixtures.ts` now supplies
a conflict targeting his faction when sampling his participation restriction,
rather than attempting an illegal attack. The rules restriction is unchanged.

Validation: 4,082 matrix tests, 43 focused tests and 266 relevant activation,
primitive, combat, participation and catalog regressions pass (4,391 total).
Regenerated triage, owner coverage and blocked inventory report 366 enabled,
1,350 blocked and 13 overlay-linked printings.

## Temporary combat protection events (five owner printings)

Enabled in `published-original-v1`: Diplomatic Immunity (`owner:366`), Inconclusive
Strike (`owner:688`), Mysterious Protections (`owner:957`), Skirmish (`owner:1365`),
and Written in the Stars (`owner:1706`). Full normalized text guards select the
five typed registrations and actual printed influence costs (1, 5, 2, 0 and 6).

Worksheet and authority: project specification sections 7–8 (attacks/card classes),
10 (reversal), 12 (kernel/continuations), 15–17 (coverage/tests); R1 (10 March 2000),
Event Cards (Action Round, appropriate targets, event duration), Attacking and
The Effects of Damage (simultaneous attack exchange and neutralization), glossary
“Cannot”, “Printed” and “You/Your”. R2, compiled 17 July 2001, Inconclusive Strike
entries dated 22 May 2000 and 19 May 1999, p.53 (PDF index 52), distinguish being
attackable from taking damage and apply the effect only to subsequent attacks.
Title searches found no specific entry for the other four events. RE (10 November
2006), published-card errata, contains no change to these five printings; Engine
functional changes are excluded. R3's published-errata mirror remains unavailable.
The owner's text and artwork are preserved. R2 Boldface Text (4 May 2000,
p.13/PDF index 12) and Changeling Net / Forced Impairment (14 January 1999,
p.17/PDF index 16) preserve standalone boldface traits while ordinary effect text
is blanked. The shared trait rotation chooser therefore accepts a ready, blanked
Techno-mage; this also corrects that boundary for Faces in Stone.

`grantCombatRestriction` applies typed, independently identified grants to explicit
recipients for the current turn. `CardInstance.combatRestrictions` stores each
kind, entry generation and expiration turn. Each grant records a reversible
`combatRestriction` operation with its target generation and unique grant ID.
The event may leave play without cancelling its effect; recipient blanking does
not remove an independent event grant. Reversing one event removes its recorded
grants only, leaving overlapping grants intact. Departed/re-entered recipients
cannot inherit an old grant. End-of-turn cleanup removes expired grants.

- Diplomatic Immunity selects a player and protects that faction's current
  ambassador and in-play Ambassador's Assistants from being attacked. Ordinary
  characters and other factions are excluded. It does not prevent those protected
  cards from declaring attacks.
- Inconclusive Strike targets any character or fleet. It remains attackable and
  may attack, but inflicts and receives zero damage during subsequent attacks.
  Previous damage is retained. The damage pipeline prevents the entire exchange,
  including Strife and other attack additions, before ordinary damage is applied.
- Mysterious Protections targets a character and rotates a controlled Techno-mage
  as a cost. The ambassador may pay this cost if eligible. The protected character
  takes zero damage when attacked, returns normal damage, and can take return
  damage when it attacks. Ordinary event damage remains possible.
- Skirmish targets a fleet with printed Military at most four and forbids attackers
  that are fleets with printed Military at least five. Current Military changes
  neither threshold. It does not prevent attacks by otherwise legal small fleets.
- Written in the Stars applies both attack prohibitions to the currently controlled
  characters possessing Destiny at play. Recipient selection is a one-time event
  application, not a new continuously evaluated faction aura. The same rule applies
  to Diplomatic Immunity's selected recipients.

`rotateControlledTrait` generalizes the existing event rotation chooser without
adding Faces in Stone's separate ambassador cost. `event-rotation-cost` now retains
its chosen target and rechecks both that target and the payment card before
committing. Snapshots preserve this unpaid continuation. Fleet target filters and
payment rechecks share the printed-Military cutoff. Attack target generation and
command validation consult the same restriction grants.

`phase4-combat-events.test.ts` contains 39 focused tests for paid command paths,
illegal/stale targets and costs, both damage directions, prior damage, Strife,
non-attack damage, fleet/character targets, printed-vs-current thresholds,
assistant/mark recipient selection, source departure/blanking, generation isolation,
end-of-turn expiry, snapshots, overlapping grants and actual Not Meant to Be
reversal. `combat-event-fixtures.ts` supplies all five matrix layers with sampled
character/fleet recipients, including rejection of oversized Skirmish targets.
All 4,162 matrix tests and 237 relevant combat, attack-trait, rotation/search,
primitive and catalog regressions pass (4,438 tests including the 39 focused tests).
Regenerated triage, owner coverage and blocked inventory report 371 enabled,
1,345 blocked and 13 overlay-linked printings.

## Sustainable activated ability boosts (five owner printings)

Enabled in `published-original-v1`: Gaim Merchant (`owner:570`), Narn Agitator
(`owner:969`), Network Support (`owner:985`), Renegade Telepath (`owner:1228`),
and Ta'Lon (`owner:1441`). Full normalized-text guards select five typed
registrations; imported text, identity and artwork are unchanged.

Worksheet and sources: specification section 4's sustain requirements and sections
12/15–17 (authoritative choices, coverage and tests), C07; R1 (10 March 2000),
Sustained Actions p.11 (rotation-only costs, ability bonuses, explicit
while-rotated effects and no EOT interruption), Ready/Rotated Cards, and Psi rules.
R2 (compiled 17 July 2001), Sustain dated 9 March 1999, p.116/PDF index 115,
automatically continues an eligible action when its source cannot ready. Its
Psi Attack entry dated 7 December 1999, p.93/PDF index 92, distinguishes
interruption by neutralization from later healing. R2 Effect, Duration dated
16 February 1999, p.35/PDF index 34, preserves a fixed-duration effect after its
source leaves or is blanked. Title searches found no individual entry for these
five cards. RE (10 November 2006), published-card errata, contains no change to
these printings; Engine functional changes are excluded. R3's published-errata
mirror remains unavailable. No new house rule or unresolved ruling is enabled.

`ActivatedBehavior.sustainedBoost` is a trusted executable descriptor, separate
from ordinary EffectOps: non-zero abilities, source-current-Psi, or fixed Intrigue;
trait/control/other-character filters; optional same-name recipient set;
Intrigue-conflict targeting requirement; and explicit while-rotated duration.
Activation checks the same target predicate in menu generation, target selection
and payment. The source rotates, values and recipients are captured, and the kernel
applies actual modifiers respecting Nowhere But Down and Psi-creation restrictions.

- Gaim Merchant targets another Gaim character, including one controlled by another
  faction, and gives one to each currently non-zero ability. Gaim membership uses
  explicit boldface traits, not a guessed species/name mapping.
- Narn Agitator gives one to each non-zero ability of all in-play Narn Agitators,
  including itself and other factions' copies. Later arrivals receive no old grant.
- Network Support targets any Media character and gives three to its currently
  non-zero abilities while the group remains rotated. An interrupted action does
  not restart just because the source later heals or rotates again.
- Renegade Telepath targets another controlled teep, determined with damage removed.
  It captures the source's current Psi at activation; sustain continues that same
  bonus rather than recalculating or adding another copy.
- Ta'Lon targets a controlled character that is actually the target of an initiated
  Intrigue conflict. Merely participating does not qualify. A resolved conflict
  no longer satisfies that targeting condition when sustain is checked.

`CardInstance.sustainedAbility` records the action, original recipient generations
and descriptor. Continuous modifiers carry an action ID and source generation.
Eligible turn bonuses survive EOT into Ready without a capacity gap. Each
controller chooses only their own eligible sources, may select several, or decline;
serialized continuations preserve already chosen sources and remaining choosers.
Old leadership-only sustain snapshots still resume with default empty continuation
fields. A source that cannot afford its Ready cost sustains automatically without
a redundant optional choice, unless sustaining is forbidden. Declining removes only
that action's grants; Ready resolves any dependent source neutralizations before
continuing. New entry generations cannot inherit or renew the original action.

Turn-duration grants survive source departure until EOT but cannot renew without
a legal source/recipient. While-rotated grants stop on source readiness,
neutralization or departure. Blanking prevents a new activation or renewal;
existing fixed-duration effects retain their duration. Ended conflicts, changed
control and departed/re-entered recipients are rechecked. Activated card actions
are not event plays and cannot be reversed with Not Meant to Be.

`phase4-sustained-boosts.test.ts` has 42 focused tests covering commands, illegal
sources/targets, current-value snapshots, global recipient selection, zero abilities,
Nowhere But Down, no-gap sustain, decline, multi-controller and multiple-source
choices, automatic sustain, Disruption, interrupted/dependent actions, source and
recipient departure/generation, saved continuations and event-reversal exclusion.
`sustained-boost-fixtures.ts` exercises all five matrix layers, including real
sampled aftermath attachments. The enlarged character sample also reaches Ulkesh
Kosh in the older utility-event fixture; that fixture now expects his existing
Vorlon-purge prohibition and verifies atomic rejection instead of assuming success.

All 4,242 matrix tests and 217 relevant Ready/leadership, utility-event, primitive,
combat and catalog regressions pass (4,501 including the 42 focused tests).
Regenerated triage, owner coverage and blocked inventory report 376 enabled,
1,340 blocked and 13 overlay-linked printings.

## Ordered combat and participation batch (2026-10-18)

Enabled exactly five owner printings: Andre Sabbat (`owner:76`), Chen Hikaru
(`owner:231`), Draal (`owner:403`), Vengeance Fleet (`owner:1618`) and Vree Scouts
(`owner:1648`). Full normalized text guards select typed character/fleet behaviors;
raw owner text and artwork remain unchanged. Sponsorship and printed requirements
use the existing authoritative entry pipeline. These are mandatory passive effects,
so the existing attack, participation and leader choices supply all player decisions.

`firstStrike` orders damage within the existing attack exchange. A surviving
opponent returns its current, damage-reduced strength; a neutralized opponent
returns none. Two first strikers use simultaneous pre-damage strengths. Resistance,
Strife, attack contingencies and post-attack effects retain their existing pipeline.
R1 (2000-03-10), Attacks/Damage, supplies current abilities and neutralization;
R2 Draal (1998-07-01, PDF p33) confirms no return from a neutralized opponent.
R2 Vree Scouts/Alexander (2000-02-14, PDF p135) supplies the simultaneous pair.
The completed Alexander printing (`owner:53`) now covers this pair with real leaders through
`hostFirstStrikeWhenLedByHigherLeadership`; see `flagship-batch.md` for shared Flagship control and Ready transfers.

Andre's typed restrictions reject Doom-marked character attackers and prevent
return damage when he attacks a Doom character. Current marks include printed and
attached marks. Blanking disables both protections. Chen's participation-entry hook
deals normal nonattack damage equal to his current Doom to his current controller's
ambassador, including joining as a leader and an existing leader's fleet joining.
Rotate-only participation auras do not falsely fire for an already rotated leader.

Vengeance's outgoing-damage hook adds two for each other currently controlled,
in-play fleet neutralized this turn. Healing does not erase the history; leaving
play, another controller, an older turn or a new entry generation excludes it.
Neutralization stamps the entry generation, which is serialized with snapshots.
All effects depend on live source text and use existing damage/neutralization;
combat and participation damage are outside event-benefit reversal.

`phase4-ordered-combat.test.ts` covers real sponsorship/commands, unavailable sources,
Doom legality, blanking, current marks, first-strike survivors and neutralization,
Strife, the named Alexander pair, leader participation, fleet history and replay.
The shared matrix probe consumes sampled characters, fleets and enhancements.
All 45 focused tests, 4,322 matrix tests and 283 combat, participation, primitive
and contingency regressions pass.
Coverage after regeneration: 381 enabled, 1,335 blocked, 13 overlay-linked printings.

## Attachment combat batch (2026-10-18)

Enabled exactly five printings in `published-original-v1`: Book of G'Quan
(`owner:160`), Energy Mines (`owner:453`), PPG Rifle (`owner:1059`), Sara
(`owner:1276`) and Third Squadron (`owner:1528`). Full normalized-text guards
select typed authoritative behaviors; raw text and artwork remain unchanged.

The worksheet uses ordinary sponsorship, attachment targeting and live source
lifetimes. Book and Energy Mines require Narn sponsors and Narn hosts, including
eligible cards in another faction. Identity restrictions and one copy per host are
rechecked. Book grants +2 Diplomacy and +1 Leadership. PPG retains Weapon
exclusivity and its Strife grant, with a separate +1 outgoing damage only when its
host attacks. Strife still supplies its normal damage on defense. Blanking an
enhancement disables its text bonuses and grants; blanking its character host does
not erase the attachment's independent text.

`opponentFleetDamageBeforeAttack` applies simultaneous mine pulses before normal
or first-strike exchange values are calculated, after the existing pre-attack
response window. A pulse can neutralize an opponent before it deals exchange
damage. The pulse is normal nonattack damage, separate from attack resistance and
exchange-prevention effects. Sara reuses the turn/entry-generation neutralization
history: her offensive bonus counts current in-play teeps in her faction, including
healed teeps with that history, and excludes departed, foreign, older-turn and new
entries. Teep status uses fully-healed Psi (R1 glossary), not zero current Psi after
neutralization. Her extra severe damage uses the existing neutralization boundary.

`hostMayReturnToOwnerHand` adds an ordinary semantic action for the fleet's current
controller, including when the enhancement has another owner. It requires no
rotation or influence. Execution rechecks the live host, source and controller,
returns Third Squadron to its owner's private hand, tears down its attachment,
and rechecks damage after the Military bonus disappears. The action is available
through the same legal-action API used by clients and future bots.

R1 v1.3b (2000-03-10), Enhancements and glossary Teep, governs sponsorship, racial
restrictions, targeting and lifecycle. D01/C20 preserve contextual abilities and
neutralized-card text. R2 *Mark, Purge* (1999-09-07, PDF p69 / zero-based p68)
specifically distinguishes Book's pictured source from the recipient's purgable
Destiny. Recipient grant depletion is tracked without purging the source
icon; the scoped-events batch below replaces the initial per-source accounting
with aggregate recipient depletion, as required by Misdirected Force. R2 *Mark,
Enhancement* (1999-08-25, same page) supports losing a grant while the enhancement
is blanked and granting it again after unblanking. Mark-choice, target purge and
faction-purge paths now consume recipient grants. The new grant descriptors also
keep faction totals with the recipient rather than counting an unattached pictured
source. R2 contained no dedicated Energy Mines, Sara or Third Squadron entries;
the PPG/The Hive entry (PDF p122) retains the original attachment host.
Local published errata had no entries for these five; the R3 mirror was unavailable.

`phase4-attachment-combat.test.ts` exercises paid sponsorship and host choices,
illegal actors/types/races/Weapons, attack versus defense, blanking, source/host
departure, mine lethality and Vree Scouts ordering, mark purge/reattachment,
neutralization history, extra severe damage, host-controller return, hidden-hand
ownership, snapshot replay and exclusion from Not Meant to Be event reversal.
The shared matrix probe consumes sampled character/fleet hosts and teep histories.
Spoo and Vorlon Enhancement remain blocked; this batch does not resolve their
ability-value semantics. Regenerated triage, owner pool and inventory report
386 enabled, 1,330 blocked and 13 overlay-linked printings.
All 50 focused tests, 4,372 matrix tests and 370 relevant combat, mark,
participation, sponsorship and catalog regressions pass.

## Scoped event batch (2026-10-18)

Enabled exactly five owner printings in `published-original-v1`: Airlock Mishap
(`owner:52`), Glitch (`owner:590`), Labor Strike (`owner:766`), Misdirected Force
(`owner:924`) and Squandered Chances (`owner:1389`). Full-text guards select typed
event behaviors at their actual printed costs (1, 6, 1, 6 and 1 respectively).
Raw text/artwork remain unchanged. Target choices use the existing event decision
API, with final legality and payment rechecked before effects. No new client-only
choices or callbacks are required.

Airlock's reusable trait-damage operation selects actual boldface Ambassador's
Assistants across all factions, excluding characters that merely act as one.
Damage is nonattack damage, with recipients selected before neutralization checks;
its influence gain checks the actor's rating after the damage. R2 Airlock Mishap
(2000-05-02 and 2000-08-28, PDF p6) supplies the distinguishing assistant examples.
R1 glossary Boldface and R2 Boldface text (2000-05-04, PDF p13) preserve an
Assistant's designation when ordinary effect text is blanked.

`forceApplyInfluence` computes twice current unrest or completed groups of three
cards in the selected player's hand when the choice resolves. Both events permit
self-targeting. Squandered Chances excludes the event being played from that hand.
Application is capped at available ordinary plus temporary influence and leaves
rating/power unchanged (R1 influence, C06). The operation records actual amounts
from each pool. Not Meant to Be refunds those printed-text applications within the
same resource turn, retaining the original printed card cost; it cannot refund an
old application against a later turn's refreshed resources. R2 Not Meant to Be
(1999-07-30, PDF p82) distinguishes printed-text application from the cost bubble.

`textSuppressions` stores independent operation IDs, turn limits and recipient
entry generations. Glitch negates an enhancement's text through end of turn,
including a conflict that remains in play as an enhancement. It preserves identity
and attachment, rejects Irrevocable targets, and does not permit a duplicate
same-name enhancement on a host. Typed immutable `irrevocable` metadata is compiled
from the leading printed keyword during normalization, separately from behavior
text. Shared engine/stat calculations honor each suppression; reversal removes
only its operation, and reentry cannot inherit an old suppression. Removing an
ability bonus rechecks the host's damage. Sources: R1 glossary Irrevocable,
Enhancements; R2 Glitch (1999-01-25, PDF p47).

R2 Misdirected Force (1998-01-01, PDF p74) removes one of *every* mark type present
at least twice, with no mark-type or source choice. Protected mark types retain
their prohibition. It also establishes that marks have no source identity: losing
either of two granting attachments still removes a mark after a purge. Recipient
`purgedAttachedMarks` therefore replaces the preceding batch's initial per-source
tracking. Aggregate depletion is clamped when grants leave or become inactive,
preventing mark debt; reattachment can grant a fresh mark. Reversal restores only
the aggregate depletion, rather than creating an independent permanent mark.
Book and PPG regression fixtures now assert that recipient representation.

Airlock records actual normal damage with recipient generations. Event reversal
removes that normal damage without undoing secondary neutralization or severe
damage, following R2 Not Meant to Be/Lashing Out (1999-07-06, PDF p82). Glitch,
purge and application histories use the same serialized event-effect ledger.
Local published errata contained no entries for these five; the R3 mirror remained
unavailable. Existing reviewed decisions C06/C20/C24 and D01 remain in effect.

All 48 focused tests, 4,418 five-layer matrix tests and 325 relevant mark,
attachment, combat, primitive and catalog regressions pass. Fixtures cover paid
commands, illegal payments and targets, live versus snapshot quantities, current
controller/zone/generation checks, target-choice save/resume, overlapping effects,
source-independent mark loss and event reversal. Regenerated triage, owner pool
and blocked inventory report 391 enabled, 1,325 blocked and 13 overlay-linked
printings. No additional owner printings were enabled by the metadata normalization.

## Sponsorship permission and draw batch (2026-10-18)

Enabled exactly five owner printings in `published-original-v1`: Bester
(`owner:127`), Drigo (`owner:413`), Max Eilerson (`owner:885`, on ledge), Max
Eilerson (`owner:886`, close-up) and Sandra Hiroshi (`owner:1275`). Full normalized
text guards map them to typed behaviors. The Max printings have matching text,
cost, abilities and racial designation; normalization now gives them one gameplay
identity and personality while preserving both printing IDs and images. The second
printing cannot bypass Limited/personality entry restrictions. No other printings
were enabled by this mapping.

`enhancementUniversalRace` grants Max eligibility as sponsor and recipient of racial
enhancements. It does not change his Neutral loyalty or bypass species, caste,
Ranger, type, mark, readiness or other printed requirements. Sponsor selection and
final attachment validation share the permission. An eligible ready Max in the
Inner Circle permits ordinary-cost racial sponsorship from a different faction;
a supporting or rotated Max cannot sponsor. Blanking prevents new uses but does
not discard an enhancement legally sponsored earlier. Sources: R1 v1.3b
(2000-03-10), Enhancements; R2 Max Eilerson (2000-08-22 and 2000-12-08, PDF p71).

`enhancementOnSelfDiscount` applies Drigo's two-influence reduction only when his
controller sponsors a character enhancement on him. The new serialized
`sponsor-enhancement-host` decision selects the host and quoted price before
payment when a target-dependent discount is available. It offers affordable legal
hosts, then preserves sponsor choice. Source hand status, host/controller, entry
generation, text, price and sponsor readiness are checked at commitment. A host
leaving or losing its discount before payment cannot spend the old quoted amount.
Normal sponsorship/attachment paths remain authoritative; no post-payment refund
stands in for the lower cost. Zero is the cost floor.

`ownEventOnSelfDiscount` similarly reduces events played by Sandra's controller
that target her, with a zero floor. Event target labels expose actual prices, and
action labels show a range when the target changes the price. Other targets or
other players retain normal costs. The event ledger records actual influence paid,
so Not Meant to Be uses that discounted cost and reverses the printed event effects
without undoing the cost. Sandra's existing event target restrictions remain in
force. R1 sponsorship/payment rules and reviewed event-reversal policy apply;
R2 has no dedicated Sandra cost entry.

`mandatoryFreeDrawCount` replaces the ordinary one-card free draw with Bester's
mandatory two, before any paid draw is offered. Equal replacement counts use their
maximum, rather than adding. R2 Bester/Diplomatic Advantage (1998-11-23, PDF p12)
confirms two rather than three or four. The agenda itself remains blocked pending
its other text. Bester's Inner Circle entry prohibition uses the existing promotion
legality hook. R2 Bester (1999-10-01, same page) also confirms that the non-ambassador
Psi Cop is not a Psi Corps character and needs no Conspiracy payment to sponsor.

The free-draw continuation serializes the remaining count. R1 Draw Round Step 3
(p14) requires one Inner Circle discard when the mandatory draw cannot be fulfilled,
not a discard for each missing card; resolving that choice completes the failed
draw requirement. It rechecks current ownership, zone and the protected ambassador.
Neutralized supporting Bester leaves during Draw cleanup before free draws are
calculated. Exhaustion and forfeit retain the existing reviewed D05 behavior.

`phase4-sponsorship-permissions.test.ts` covers real sponsorship/promotion, the
Draw Round discard command, illegal payments/sponsors/targets, price rechecks,
controller changes, blanking/departure, host and sponsor save/resume, mandatory
versus paid draws, exhaustion continuations, cross-printing identity, trait
restrictions and Sandra/Not Meant to Be. Matrix probes consume sampled enhancements
and events, including Seat of Power's linked-location continuation.

All 38 focused tests, 4,463 five-layer matrix tests and 265 relevant sponsorship,
event, attachment, primitive and catalog regressions pass. Regenerated triage,
owner coverage and blocked inventory report 396 enabled, 1,320 blocked and 13
overlay-linked printings. Local published errata had no corrections for the selected
texts; the R3 mirror was unavailable. Dan Randall remains blocked pending a precise
forced-payment shortfall ruling; this batch does not infer one.

## Related sources


- Project spec §15 (coverage) and §16 (clarifications/errata) — `Babylon5_CCG_Canvas_Rules_Implementation_Spec.md`
- Card engineer skill — `.cursor/skills/b5-card-engineer/SKILL.md`
- Engine counterexamples — `.cursor/skills/b5-engine-engineer/references/engine-counterexamples.md`


## Racial homeworld batch (2026-10-18)

Exactly five previously blocked owner printings are enabled for `published-original-v1`: Centauri Prime (`owner:219`), Earth (`owner:427`), Minbar (`owner:906`), Narn Homeworld (`owner:973`), and Zhabar (`owner:1731`). Their owner text, artwork, printed Military and distinct printing identities remain intact. Only these five text-guarded printings map to `location.racial-homeworld`.

### Behavior worksheet and evidence

- Entry: normal paid sponsorship costs 10 and rotates a legal Inner Circle sponsor. These racial locations require their printed race; normalization now records that restriction for these five printings. Limited identity and the additional one-racial-homeworld-per-race constraint survive blanking and capture. Different races' homeworlds can coexist, including usable foreign homeworlds obtained by an explicit effect.
- Participation: the existing location pipeline permits Military only in opposition to a conflict targeting that location; no support or general faction defense permission is introduced.
- Trigger: after the conflict's actual positive influence gain and before aftermath play, the current controller may rotate each ready, unneutralized, unblanked homeworld for one additional influence. Declining preserves readiness. A win with no influence gain, an event gain, or an aftermath gain does not qualify. The amount is a fixed +1, independent of the original reward size. A homeworld that rotated to oppose cannot also pay the rotation cost.
- Continuation: `OperationRecord.homeworldCandidates` freezes instance/generation eligibility when the resolution trigger is offered, while `homeworldOffers` stores completed offers. The public semantic choice stores the original gain, source generation and conflict id; acceptance rechecks control, zone, readiness, neutralization, blanking and the live gain. Save/replay retains the choice; departure/re-entry cannot reuse a stale offer. No action is consumed.
- Attribution and reversal: `homeworldBonus` and `sourceInstanceId` identify the separate homeworld source. Its gain is deliberately not tagged as the conflict's own reward, so Stolen Spoils takes the original conflict influence and leaves the homeworld bonus and rotation. Uncontested-war rewards and transfers printed on conflicts now enter the shared influence ledger, allowing the same trigger without treating ordinary transfers as conflicts.
- Capture and teardown: existing capture suppression disables the trigger; racial recapture restores text. Typed `racialHomeworld` also identifies Earth/Minbar/Centauri Prime in homeworld target exclusions despite their titles. Doctor Sheridan's discard sponsorship filters and rechecks identity, uses the real sponsorship entry/reset path, preserves ownership, and does not count as capture or suppress the sponsored location.

Authority checked: project specification §§8.1 and location/capture rules; reviewed C-series/decisions; R1 *Psi Corps v1.3b*, 10 March 2000, Location Cards p16, Resolution step 1 p13, Triggered Effects pp23–24, and Additional Rules p34; local RE published errata contains no change for these printings. R2 *Babylon 5 Rulings Update*, compiled 17 July 2001, [dated packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf): Homeworlds 14 April 2000 (PDF p51) and Multiple Homeworlds 24 February 2000 (PDF p76), racial versus species uniqueness; Doctor Sheridan 13 March/14 May 2000 (PDF p32), sponsorship versus capture and homeworld uniqueness; A Better Place 9 December 1999 (PDF p2), homeworld/aftermath/contingency gains are independent of the conflict text's reversal; Be Seeing You 10 December 1999 (PDF p12), no conflict influence means no homeworld bonus. Retrieved 18 October 2026. R3 remains unavailable as recorded in previous batches; no new erratum has been inferred from it. Engine-edition functional changes are not applied to the original ruleset.

Validation: `phase4-homeworlds.test.ts` covers all five paid sponsorships, optional acceptance/decline, illegal participation and source states, controller/generation changes, deterministic snapshots, capture/recapture, foreign control, uncontested war, printed conflict transfers, Stolen Spoils, and alternate-name racial uniqueness including Doctor Sheridan. Matrix `interactionTypesFor` declares conflicts; mechanism and sampled type probes resolve actual conflict rewards and distinguish reward gains from non-influence results. Final validation: **62 focused tests + 4,555 five-layer matrix cases + 313 relevant regressions = 4,930 passing tests across 9 files**. Repository-wide typecheck retains the previously documented baseline diagnostics; no diagnostics were introduced in the new homeworld fixtures or changed mechanism regions. Owner coverage after regeneration: **401 enabled / 1,315 blocked / 13 overlay-linked**.


## Telepath groups and sustained locations batch (2026-10-18)

Exactly five owner printings become enabled for `published-original-v1`: Anla'Shok (`owner:77`), Commercial Telepaths (`owner:253`), Mars Colony (`owner:869`), Military Telepaths (`owner:905`), and Secret Police (`owner:1294`). Owner artwork/text and Limited/Multiple identities are unchanged. Mars Colony now records the racial location sponsorship restriction. Coverage after regeneration is **406 enabled / 1,310 blocked / 13 overlay-linked**.

### Behavior worksheet and shared hooks

- Entry and actions: normal paid sponsorship remains authoritative. Group/location activated abilities use `activatedOf`, existing public target choices, and final legality rechecks before source rotation. Mars Colony targets an own character; the telepath groups can target any character; Anla'Shok can target any Ranger character. A character leaving before selection cannot rotate the source. The normal location Military restriction continues to apply to Mars Colony.
- Values: `SustainedBoostSpec.kind: ability` grants a named ability, including one whose value is zero; `targetHalfPsi` snapshots half the target's current Psi, rounded up, at activation. Later damage/healing/Psi changes do not recalculate the grant. The three telepath groups affect Diplomacy, Leadership and Intrigue respectively. Mars Colony supplies a fixed +2 Diplomacy. `kind: all` covers the four character abilities for Anla'Shok, including zero mundane abilities; it neither gives a character Military nor creates Psi from a base of zero.
- Exclusivity: `exclusiveTargetKey` tracks the recipient and entry generation through the serialized sustained action. Another active copy of the same group, under any controller, cannot target that recipient; other group families remain legal. A zero-Psi target receives no bonus but is still targeted, and can sustain that targeting relation. Readying/removing/neutralizing the original source releases its target. Distinct generations cannot restore an old grant.
- Duration: all five grants last while the source remains rotated. Existing Ready-round choices sustain one identical action without recalculation or stacking; declining readies the source and removes its grant. Source departure or neutralization terminates it; healing does not restart an interrupted action. Snapshot/restore preserves pending target/Ready choices and source/recipient references. An action creates no event play for Not Meant to Be to reverse; independent effects keep their own duration, as shown by Focus Your Efforts retaining its converted Intrigue after Mars Colony readies.
- Ranger economy: `GroupBehavior.sponsorDiscountTrait` joins the existing faction cost delta, after racial cost determination and with a zero minimum. This covers ordinary and special fleet sponsorship branches as well as other sponsorable Ranger card types. It requires the source to be controlled, in play, unblanked and unneutralized. It does not discount promotion or event play. Anla'Shok's own hand entry receives no discount from itself.

Evidence: project specification card/ability, sponsorship and sustained-action sections; reviewed C-series/decisions; R1 *Psi Corps v1.3b*, 10 March 2000, Card Anatomy (character versus fleet/location abilities and Psi-zero restriction), Sustained Actions p11, and location sponsorship/participation p16. Local RE published errata has no correction for these five texts; expansion-only Engine changes are not applied. [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Military Telepaths, 14 May 2000 (PDF p73), same-group bonuses are not cumulative; Secret Police, 7 February 2000 (PDF p104), Intrigue may start at zero; Vorlon Renegade, 5 July 2000 (PDF p134), distinguishes ability-at-participation from the subsequent fixed Psi-group bonus and uses current damaged Psi when that bonus is applied; Focus Your Efforts, 14 December 1998 (PDF p43), converted Mars Colony ability survives the colony readying. Retrieved 18 October 2026. No Anla'Shok-specific R2 entry was found. R3 remains unavailable as recorded in previous batches; no erratum was inferred from its absence. Vorlon Renegade's own unsupported text remains blocked; these groups do not enable that printing.

Validation: `phase4-telepath-groups.test.ts` covers paid entry, legal/illegal targeting and source states, rounding/current-Psi snapshots, zero abilities, cross-faction exclusivity, independent group families, zero-bonus targeting, Ready/sustain, departure/generation checks, snapshots, the named Focus Your Efforts composition, real Ranger payment, discount teardown and special fleet cost paths. The five-layer matrix declares character/aftermath samples for grants and all sponsorable card types for the Ranger discount. Final validation: **68 focused tests + 4,661 five-layer matrix cases + 312 relevant regressions = 5,041 passing tests across 7 files**. The existing repository-wide typecheck baseline remains; the new fixtures and changed mechanism regions introduce no diagnostics.


## Passive faction economy batch (2026-10-18)

Exactly five formerly blocked printings are enabled for `published-original-v1`: Melat (`owner:896`), Minbari Protectorate (`owner:912`), Nest of Vipers (`owner:984`), Proxima III (`owner:1146`), and Rangers Surveillance (`owner:1202`). Printed text/artwork and distinct identities are preserved. The three locations now record their printed racial sponsorship restriction. Regenerated coverage: **411 enabled / 1,305 blocked / 13 overlay-linked**.

### Worksheet, rules, and reusable behavior

- Entry: normal paid sponsorship uses a ready Inner Circle sponsor, current cost and identity checks. Surveillance additionally requires one faction Vorlon mark, without purging it. A foreign-controlled mark does not qualify; marks on a neutralized controlled card still belong to the faction. The R1 Ranger prohibition now rejects sponsorship of any Ranger card while that faction has Shadow Marks, including Surveillance even if the Vorlon prerequisite is satisfied.
- Costs: typed location `characterSponsorDiscount` joins the shared faction cost delta and is evaluated for the purchaser's current controlled sources. Melat reduces character sponsorship by one. Protectorate reduces neutral characters and characters whose race has no current faction ambassador in play by two. A neutralized ambassador is still in play; a former ambassador merely remaining as a supporting character does not occupy the faction ambassador role. R2 explicitly includes Vorlon characters. Existing explicit any-faction sponsorship permissions retain their cost path (Ulkesh costs six before this discount, four afterward).
- Foreign characters: corrected `sponsorCost` so racial loyalty on a character means the R1 doubled cost rather than a blanket ban. Race restrictions on fleets/groups/locations/enhancements continue to restrict entry; separate mark gates and card-specific permissions still apply. A real paid fixture sponsors the Human Senator King for 16 minus Protectorate's two = 14 in a Minbari faction without a Human faction ambassador. The older Draft and Lyta Empowered assertions that expected a foreign-character prohibition now assert the concrete R1 prices instead (five after Draft; twelve before Lyta's separate mark gate).
- Promotion: typed location `promotionDiscount` subtracts Proxima's two from promotion only. `promotionIgnoreInnerCircleTrait` ignores other Nightwatch Inner Circle characters when promoting a Nightwatch character; neutralized/blanked Nightwatch members still have that trait. Duplicate Nest sources do not subtract the same members twice. Ordinary characters still count all Inner Circle members. Sponsorship-only discounts do not reduce promotion, and costs retain a zero minimum.
- Capture/blanking/teardown: Melat's `usableWhileCaptured` ignores only capture suppression under the new controller. Independent timed text suppression or an attached Forced Impairment still stops the discount. Protectorate and Proxima lose inherent text after capture. Departure, neutralization, blanking or transfer of a source changes future costs without refunding any already paid amount. Melat remains a species Homeworld and does not acquire the one-racial-homeworld restriction. A fresh location entry clears old capture/suppression metadata, so a later legal sponsorship restores the new generation's own text.
- Initiative: typed group `initiativeInfluenceBonus` adds Surveillance's ten only to initiative ranking. It works while rotated, respects ordinary ambassador ability tie breaking, and does not change influence rating, resources or power. Ready/snapshot calculations use the existing deterministic ranking path. These passive cards create no event-play record or new reversible operation; removal of a source changes its future derived effect, not the historical payment ledger.

Authority checked: project specification sponsorship/promotion, location capture and initiative sections; reviewed C-series/decisions; R1 *Psi Corps v1.3b*, 10 March 2000, Character Cards / Bringing Characters into Play p15 (foreign doubling and sponsorship versus promotion), Location Cards p16, Ready initiative p11, war/capture pp25–26, racial recapture p30 and glossary Ranger. Local RE published errata has no correction for these printings; Engine-only functional changes are not applied. [R2 packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Minbari Protectorate, 5 June 2000 (PDF p73), explicitly permits its reduction for Vorlon characters including Ambassador Kosh and Ulkesh; Melat/Brakir, 25 May 1999 (PDF p72), species Homeworld distinction. Retrieved 18 October 2026. No separate Nest/Proxima/Surveillance entry was found. R3 remains unavailable as previously recorded; no absent erratum was inferred.

Validation: `phase4-passive-economy.test.ts` covers all five paid entries, actual sponsorship/promotion payment, nearest illegal entry/action, source teardown/control, capture and independent blanking, neutralized/absent ambassadors, Nightwatch count/stacking, zero floors, foreign doubled cost, mark ownership, initiative resources/tie breaking, snapshots and no retroactive refunds. The five-layer matrix samples character cost/promotion interactions and the supported mark-bearing card types. Its Lyta/Melat composition oracle now expects four (eight minus three Vorlon marks minus Melat's one), rather than ignoring the newly enabled location's effect. Final validation: **49 focused tests + 4,737 five-layer matrix cases + 367 relevant regressions = 5,153 passing tests across 8 files**. The existing repository-wide typecheck baseline remains; the new fixtures and changed mechanism regions introduce no diagnostics.


## Faction group aura batch (2026-10-18)

Exactly five blocked owner printings become enabled for `published-original-v1`: Loyal Guardsmen (`owner:839`), Motivated Leaders (`owner:942`), Religious Caste (`owner:1224`), Warrior Caste (`owner:1664`), and Wind Swords (`owner:1695`). Raw text/artwork, racial loyalty and printing identities are preserved. Coverage after regeneration: **416 enabled / 1,300 blocked / 13 overlay-linked**.

### Worksheet and implementation

- Entry: the existing paid sponsorship/Inner Circle rotation path now invokes typed `GroupBehavior.onSponsored` only for an actual sponsorship entry. Both caste groups raise the sponsoring faction's unrest by one. Wind Swords raises every current Minbari faction's unrest by one through the existing racial `adjustUnrest` operation. These are effects, not costs: sponsorship at unrest five is legal and the value clamps to five. Putting a group into play or transferring it does not rerun the entry effect; later departure does not reverse the unrest change. Unaffordable sponsorship cannot apply an entry effect or rotate the sponsor.
- Continuous character effects: `characterAbilityAuras` describes ability sets, amount, optional printed race/caste filters and the live war-target condition. Religious Caste gives own Religious Caste Minbari +1 Diplomacy/+1 Leadership, and own Worker/Warrior Caste Minbari -1 to the four character abilities. Warrior Caste gives own Warrior Caste Minbari +1 Intrigue/+1 Leadership, and own Religious/Worker Caste Minbari the four-ability penalty. Caste groups can coexist; workers receive both penalties and opposed caste bonuses cancel where applicable. Zero values clamp normally; these effects do not give a character Military or create Psi from zero.
- Live boundaries: Motivated Leaders gives all controlled characters +1 Leadership while an active or resolving war targets the faction or a card it controls (C49). Canceled/cleaned-up wars do not qualify. Sources need not be ready, but must remain controlled, in play, unneutralized and unblanked. Blanking the recipient does not erase its boldface caste or the external bonus. The existing group-aura branch now respects source text blanking. Neutralization is rechecked after actions whenever a group aura is represented, including after the last source leaves play or a war ends; losing a bonus can immediately neutralize an injured character, and later restoration is not healing.
- Opposition: typed `automaticOppositionWhenControllerTargeted` adds Loyal Guardsmen's three to resolution of an Intrigue conflict targeting its controller's faction or any controlled in-play card. This adds no commitment, participant or contested status, works while rotated, and includes the group itself. Wrong conflict types, foreign targets and inactive sources supply nothing. No offered target/action or attack permission is manufactured.
- Economy: `sponsorDiscountRaceFleetOrLeader` joins the shared cost delta for Wind Swords: own sponsorship of Minbari fleets or Minbari characters with positive printed Leadership is reduced by two, with a zero minimum. A zero-cost card still enters through normal sponsorship and rotates its Inner Circle sponsor. The hook neither grants foreign-fleet permission nor reduces promotion, and it does not refund previous payments after source loss/control change.
- Reversal and persistence: these are passive effects and sponsorship effects, not events that Not Meant to Be can negate. No extra reversible event record is created. Unrest uses the normal change ledger; stat/cost/opposition effects are derived from live sources and targets. Snapshots replay normal subsequent commands and resolution deterministically, including the current war and source state.

Authority: project specification continuous abilities, sponsorship/promotion, targeting and damage sections; reviewed C49 faction-or-controlled-card targeting; R1 *Psi Corps v1.3b*, 10 March 2000, Card Anatomy (four character abilities/Psi-zero restriction), Sponsoring p15, automatic opposition/participation and damage/neutralization rules, and alternate-faction racial versus faction scope. Local RE published errata has no correction for these five printings; no Engine-only functional change is applied. The [R2 dated packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001, was checked for all five names (retrieved 18 October 2026); no separate overriding entry for their printed clauses was found. The 6 July 1999 Tension/Unrest entry (PDF p120) confirms sponsorship remains legal at capped unrest. Taralenn II entries concern acting-as abilities and do not change these ordinary caste stat modifiers. R3 remains unavailable as previously recorded; no absent erratum was inferred.

Validation: `phase4-faction-groups.test.ts` exercises all five paid entries, invalid activation/cost, source blanking/departure/neutralization/control transfer, snapshots, self/card/faction protection without participants, current/canceled/resolved war targeting, caste/race/control filters, caste composition, source-loss and entry-time neutralization, unrest scope/cap/entry methods, and real discounted payment/rotation. Matrix type dependencies cover affected characters, fleets, conflicts and the in-play card types protected by Guardsmen. Final validation: **55 focused tests + 4,843 five-layer matrix cases + 321 relevant regressions = 5,219 passing tests across 8 files**. The existing repository-wide typecheck baseline remains; no diagnostics were introduced in the new fixtures or changed mechanism regions.

## Half-Psi opposition / Strategic Reassignment batch (2026-10-19)

Exactly five blocked owner printings become enabled for `published-original-v1`: Hidden Hand (`owner:635`), Psionic Sabotage (`owner:1158`), Say What They Want (`owner:1278`), Underground Telepath (`owner:1585`), and Strategic Reassignment (`owner:1410`). Printed text/artwork are unchanged. Full-text triage guards select typed behaviors at printed cost 1 for the four events and ordinary sponsorship for the character.

### Worksheet and implementation

- Half-Psi oppose events: each targets an initiated conflict of the printed type and grants `grantAlternateOpposition` with `ability: "psi"` and `half: true`. Only opposition may use Psi; support still requires the conflict type (or other participation alts). Contribution uses `ceil(current Psi / 2)` via commitment `halfContribution`, matching the project's half-Psi rounding used by Commercial Telepaths / Telepathic Revenge. Attacks against that participant use the committed Psi (C17). Wrong conflict type or no matching conflict blocks play before influence is paid.
- Underground Telepath: `useHalfAbilityAs: { source: "psi", as: ["intrigue"] }`. When Intrigue would be the participation ability and printed/current Intrigue is zero (or Psi is explicitly requested), half Psi participates as Intrigue. Blanking removes the permission. Diplomacy and other conflict types are not covered.
- Strategic Reassignment: targets a controlled character who currently leads a fleet (`requireLeadingFleet`). `clearLeadership` clears `leaderOf` and sustain-leadership, removes leader commitments from open conflicts, and leaves the character rotated.
- Reversal (corrected in the 19 October audit below): conflict-scoped permissions and the printed leadership clear are recorded as reversible effects. Not Meant to Be removes its event’s permission or restores a still-valid prior leadership relation. Snapshots preserve permission ownership, leadership generations, and commitment halfContribution.

Authority: R1 participation / Used As; C16/C17 ability-as; project ability-as table. Local RE published errata has no correction for these five; Engine-only changes are not applied. R2 packet checked for the five names; no overriding half-Psi rounding erratum for these exact texts was found. R3 remains unavailable as previously recorded.

Validation: `phase4-half-psi.test.ts` (18 focused) plus five-layer matrix probes for `grantAlternateOpposition`, `useHalfAbilityAs`, and `clearLeadership`. Regenerated coverage: **421 enabled / 1,295 blocked / 13 overlay-linked**. Matrix + combat regressions: **4,929 passing**.


### Half-Psi batch completion audit (2026-10-19)

The prior batch's reversal coverage was incomplete. All four events now set `recordEffects`, and typed `oppositionPermission` / `leadershipClear` ledger operations record their actual printed effects. This repairs the existing five-printing batch rather than enabling another five printings. Coverage remains **421 enabled / 1,295 blocked / 13 overlay-linked** after regenerating triage, owner pool, and blocked inventory.

Each opposition grant records its target conflict, ability, half-strength permission and pre-event baseline. Reversing one event preserves another active grant; reversing the last removes only the event-granted permission. Preexisting full-strength opposition remains. These records survive snapshots. Strategic Reassignment records the character/fleet entry generations, sustained leadership and removed leader commitments. Reversal restores that relation only while both original cards remain in play, unneutralized, controlled by the same faction, with no intervening leader; it restores commitments only to still-initiated conflicts. It retains rotation and printed event payment. Departure/re-entry never resurrects the old relation.

Evidence: specification §12 reversal history and C33; R1 Irrevocable glossary and participation/leadership rules; local published-card errata has no exception for these events. R2 *Babylon 5 Rulings Update*, [Not Meant to Be entries](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), 30 July 1999, PDF p82: reverse printed effect text while retaining printed influence cost; 7 December 1998, PDF p83: secondary neutralization is not undone. Retrieved 19 October 2026. R3 remains unavailable as previously recorded; no new erratum was inferred. The previous claim that Strategic Reassignment cannot restore leadership was unsupported and is superseded here.

Validation: **26 focused + 4,905 five-layer matrix + 194 scoped-event/combat/primitive regressions = 5,125 passing tests across five files**. Eight new focused cases cover actual Not Meant to Be play, retained payment, independent grants, preexisting permissions, snapshot restore, leadership commitments, and both recipient generations. Repository typecheck retains existing baseline diagnostics; changed mechanism regions and fixtures introduce none.


## Fleet aid and Armada batch (2026-10-19)

Exactly five previously blocked owner printings are enabled for `published-original-v1`: Centauri Support Fleet (`owner:1426`), Human Support Fleet (`owner:1427`), Minbari Support Fleet (`owner:1428`), Narn Support Fleet (`owner:1429`), and Drakh Armada (`owner:405`). Printed text/artwork, racial loyalty, and printing identities are preserved. Centauri Support Fleet remains Limited; the other three Support Fleets remain Multiple. Regenerated owner coverage: **426 enabled / 1,290 blocked / 13 overlay-linked**.

### Behavior worksheet and reusable hooks

- Entry uses normal racial fleet sponsorship, a ready Inner Circle sponsor, current cost, and ordinary identity checks. Full normalized-text guards select each exact behavior; same-name printings retain their distinct restrictions. Centauri cannot attack but may support; Human and Minbari cannot support or attack; Narn cannot support but may attack. Opposition remains available to all four under ordinary participation rules. Blanking removes the printed participation restrictions and prevents activation.
- Each Support Fleet rotates as an action to target another fleet of the specified printed race, including a fleet controlled by another faction. Self, wrong race/type, and departed recipients are rejected by the authoritative target filter and final recheck before source rotation. The grant is fixed +2 Military while that source stays rotated. It does not rotate the recipient, create participation, consume a participation slot, or make a conflict contested merely by aiding a participant.
- Fleet-targeted `SustainedBoostSpec` reuses serialized target choices, source/recipient generations, independent continuous modifiers and Ready-round sustain choices. Multiple sources stack; retaining a source rotated preserves one grant without stacking it again. Readying/removing/neutralizing the source terminates its action, and healing cannot resume it. The existing target selection now accepts fleets while retaining the character-only checks for character boosts, and applies `targetPrintedRace` to fleet targets.
- `neutralizeSourceWithTarget` records the consequence of this specific aid action. When the recipient is neutralized, every still-active source linked to that recipient generation is neutralized, through the shared fleet-leader pipeline. This also works when selecting an already-neutralized recipient. Direct recipient discard, a changed entry generation, or a source that has readied does not trigger that consequence. Recursive links are bounded by the already-neutralized guard.
- Armada adds typed `sponsorDiscountPerControlledTrait`: subtract two per controlled in-play card with the exact bold Drakh Ambassador trait, then apply other ordinary discounts and the zero floor. A character merely loyal to the Drakh, or an opponent's ambassador, does not count. Neutralization or text blanking does not erase a printed bold trait. The tests inject blocked ambassadors only as printed-trait fixtures; their unsupported effect text remains blocked.
- Armada uses the existing Ready-round `readyHeal: 1` hook to remove normal damage, retaining severe damage and ordinary readiness rules. The shared hook now respects text blanking. It does not heal an out-of-play or neutralized card. Sponsorship and activated aid are not event plays, and cannot be selected by Not Meant to Be.

Evidence: specification participation, sponsorship, identity, and sustained-action sections; reviewed C18/C49; local R1 *Psi Corps v1.3b*, 10 March 2000, sustained actions p11, participants p14, racial fleet sponsorship/identity p16, and damage/neutralization rules. Local RE published-card errata contains no change for these printings. [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Support Fleet (Centauri), 1 January 1998, PDF p116, confirms all racial differences are intentional; Support Fleets, 22 December 1998, PDF p116, confirms aiding a participant does not create participation; Support Fleets / Border Raid, 15 December 1999, PDF p116, permits aid outside the conflict's direct participation allowance. No Drakh Armada-specific overriding entry was found. Retrieved 19 October 2026. R3 remains unavailable as previously recorded; no erratum was inferred from its absence. Engine-only changes are not applied.

Validation: `phase4-fleet-aid.test.ts` covers all five paid entries, invalid targets/source/cost, exact racial support/attack differences, foreign recipients, nonparticipation, sustain/decline, independent stacking, source/target departure and generations, neutralization cascades including leaders, already-neutralized recipients, actual reversal rejection, pending-choice and settled snapshots, Armada trait/control counting, normal versus severe damage, and blanking. Matrix probes declare sampled fleets, conflicts and characters for aid, and characters for the Armada discount. Final result: **59 focused tests + 5,003 five-layer matrix cases + 282 sustain/telepath/combat/reversal/primitive regressions = 5,344 passing tests across seven files**. The existing repository-wide typecheck baseline remains; the new fixtures and changed mechanism regions introduce no diagnostics.


## Mark and conflict event batch (2026-10-19)

Exactly five blocked owner printings are enabled for `published-original-v1`: Big Guns (`owner:133`), Evidence of Shadows (`owner:465`), Garrison Duty (`owner:577`), Like Unto The Gods (`owner:806`), and You Are Not Ready (`owner:1713`). Owner text/artwork and identities are unchanged. Their printed costs are respectively **1, 5, 0, 1, 1**. Full normalized-text guards map only these effective texts. Regenerated coverage: **431 enabled / 1,285 blocked / 13 overlay-linked**.

### Worksheet and shared typed behavior

- Big Guns requires a current Strife mark on any legal in-play card, including a neutralized recipient. A typed `temporaryMark` creates one independent, serialized grant through the current turn. It contributes to combat, faction totals, attached-card mark grants, purge accounting, and visible applied marks. The source event is discarded normally without ending the grant. Expiration or reversal removes only that grant; re-entry clears old grants and generation checks prevent reversal from editing a new entry. Temporary marks share the existing recipient-level purge debt so removing marks cannot make them reappear. This implementation does not add a generic natural-language mark parser.
- Evidence of Shadows snapshots the active factions' current ambassadors and each Shadow/Vorlon mark type they already possess. Each qualifying type gains exactly one, regardless of its prior count. Supporting former ambassadors and ordinary marked characters receive nothing; neutralization does not erase an ambassador's marks. The Shadows then gain one influence through the existing nonplayer influence pipeline. Mark grants now record recipient generation for reversal.
- Garrison Duty requires an unneutralized controlled fleet whose **current** Military is at least twice the actor's current unrest. Readiness is not an additional requirement. Its zero printed cost is preserved. `garrisonDuty` neutralizes the fleet through the shared leader/aid pipeline and reduces actor unrest by one with the normal floor and change history. It records the actual unrest delta and the direct neutralization's sequence/generation. Reversal restores that printed neutralization and unrest; it leaves secondary leader neutralization and the actual same-turn neutralization action ban. It cannot undo a later independent neutralization or a new entry.
- Like Unto The Gods requires a revealed Major Agenda for every active player and no current Shadow War. Hidden or missing/nonmajor agendas do not satisfy the condition; no hidden agenda is exposed by the legal-action check. Revealed Major identity survives text blanking. The event starts the Shadow War immediately through the existing state hook. Its event ledger gives an explicit reversal exclusion because ending that war requires an effect that specifically says so.
- You Are Not Ready requires three faction Vorlon marks without purging them. Its conflict selector and final recheck require an actual in-play conflict card, rejecting agenda/group-generated cardless conflicts. `discardConflictCard` cancels only the selected conflict and discards its card, without resolving it; another conflict generated by that same card remains. The Vorlons gain two influence. A typed ledger entry permits restoring the still-discarded original card and conflict on reversal, and reverses the actual Vorlon gain. Unique usage and printed event payment remain. The reversal price includes the three-mark requirement (one paid influence plus six).
- Public semantic target choices and final legality checks cover every new filter before payment. Serializable operations extend the existing snapshot/replay model; no client-side rules or new callback continuations are introduced. Power of Darkness remains blocked; this batch makes no ruling on its draw reversal.

Evidence: specification reversal/ledger and conflict/mark sections, C22/C25/C33 and the reviewed mark-source decision; R1 *Psi Corps v1.3b*, 10 March 2000, marks/purge, fleet neutralization p21, agenda types/hidden agendas p17, and event duration. Local RE published-card errata has no correction for these five. [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf): Not Meant to Be, 30 July 1999 / 7 December 1998, PDF pp82–83, printed effects versus secondary neutralization and retained printed payment; Shadow War, 9 December 1999, PDF p108, requires explicit text to end it; You Are Not Ready, 23 November 1999, PDF p140, excludes cardless conflicts; Order Above All / You Are Not Ready, 13 December 1999, PDF p85, canceled Unique conflicts remain used; Conflicts with multiple simultaneous conflicts, 12 January 1999, PDF p21, canceling one leaves the others. Hidden Agendas, 3 April 2000 and 30 March 2000, PDF pp49–50, keep hidden agendas inactive/untargetable without specific permission. The revealed-Major prerequisite follows that hidden-agenda rule; Garrison's reversal follows the printed-versus-secondary distinction rather than an invented blanket neutralization prohibition. Retrieved 19 October 2026. No overriding named entry was found for Big Guns, Evidence of Shadows or Garrison Duty. R3 remains unavailable as previously recorded; no absent erratum or Engine-only functional change was inferred.

Validation: **33 focused tests + 5,099 five-layer matrix cases + 279 scoped-event/combat/primitive/reversal/fleet regressions = 5,411 passing tests across seven files**. Focused cases cover actual play/payment, nearest illegal targets/requirements, snapshot replay, normal/temporary/purged marks, attack damage, ambassador scope, revealed Major prerequisites, current-versus-printed Military, direct-versus-secondary reversal, later neutralizations, generation guards, and shared conflict-card/Unique history. Matrix probes sample all in-play card types for Big Guns, ambassador characters for Evidence, fleets/leaders for Garrison, agendas for Like Unto The Gods, and actual conflict cards for You Are Not Ready. Existing repository-wide typecheck diagnostics remain; no diagnostics were introduced in these fixtures or changed mechanism regions.


## Targeted Intrigue actions batch (2026-10-19)

Exactly five blocked owner printings are enabled for `published-original-v1`: Lurkers (`owner:843`), Na'Mel (`owner:963`), Star Chamber (`owner:1391`), Voice of the Resistance (`owner:1630`), and Security Override (`owner:1308`). Full normalized-text guards select the five behaviors. Original artwork/text, racial restrictions, identities, and printed marks remain intact. Regenerated coverage: **436 enabled / 1,280 blocked / 13 overlay-linked**.

### Worksheet and reusable behavior

- Entry and activation: the four permanents use ordinary paid sponsorship and a ready Inner Circle sponsor. Their actions require a controlled, ready, unneutralized, unblanked in-play source and recheck targets before any rotation, discard or payment. Voice additionally applies three influence; its printed sponsorship cost remains zero. Generic activated targeting now supports `any-in-play`, trait/mark filters, participation in a named conflict type, and real conflict ids. Those descriptors drive both public legal actions and final command validation.
- Lurkers rotates to deal one **non-attack** normal damage to any current participant in an active Intrigue conflict. It includes supporters, opponents, attackers and leaders, across factions, and uses the existing damage/neutralization pipeline. An ordinary in-play card which is not a participant, a resolved conflict, or a conflict of another type does not qualify. This neither creates an attack nor makes Lurkers a participant.
- Na'Mel rotates and discards the activating instance to cancel one active Intrigue conflict without resolving it. Cardless agenda/group conflicts are eligible. Other conflicts remain, including those from the same source card. Unique-use history is untouched. The owner names this printing Na'Mel while its supplied text retains the self-reference Kha'Ri Operative; the dated packet explicitly identifies Na'Mel's cancellation ability and its usability through Soul Hunter. The text is preserved; the reviewed typed self-cost applies to this instance.
- Star Chamber's pictured Conspiracy mark is a source of the mark granted to the controller's current ambassador, rather than a second mark possessed by the group. `ambassadorGrantsPrintedMarks` exposes that continuing relationship. It works while the group is rotated or neutralized, ends on blanking/departure, and follows current controller/ambassador assignment. Existing recipient purge debts include the grant, so purging and source loss cannot duplicate marks. The group's action targets any character with current Conspiracy marks, including printed/bestowed marks. `targetMarkAmount` snapshots their count and grants that much Intrigue for the turn; subsequent mark changes do not recalculate it. R1 permits sustaining this rotation-only action across Ready, retaining the same numeric grant. Declining readies the group and ends the grant; a departed/reentered recipient cannot inherit it.
- Voice can target any legal in-play Media card. `rotateTargetIfReady` rotates a ready recipient but permits an already-rotated or neutralized recipient. Typed `suppressTextUntilEot.anyCard` applies the existing generation-bound suppression mechanism beyond enhancements. It preserves marks, printed traits and card identity, respects irrevocability/blanking immunity, and expires without readying the target. The source leaving play does not shorten a printed end-of-turn effect. Glitch retains its stricter enhancement-only, non-irrevocable validation.
- Security Override costs two influence and targets an active Intrigue conflict. A mandatory public `event-participant-role` continuation lets its player choose **all currently supporting characters** or **all currently opposing characters** before payment. The choice is serialized, resumes deterministically, and rechecks the conflict. A deduplicated recipient snapshot gains +1 Intrigue for the turn. Fleet leaders, attack-only participants and fleets are excluded; later joiners gain nothing. Existing grants remain after the recipients leave participation. End-of-turn cleanup and Not Meant to Be remove only the recorded grants, retaining printed payment. Continuous-ability reversal now checks entry generation and effect turn, protecting new entries and later independent effects. The four activated actions create no reversible event play.
- Shared mark accounting: `factionMarkCount` is now used by both authoritative faction requirements and global mark-derived ability values. This lets Agents Durkani & Lyssa count Star Chamber's bestowed mark correctly alongside printed, placed, temporary and purged marks. Two existing fixtures now distinguish printed marks from separately placed marks instead of relying on the injector's copied printed icon; their expected values follow R1's mark totals.

Evidence: specification targeting, participants, sustained actions, marks and reversal sections; reviewed C18/C22/C33 and mark-source decisions; local R1 *Psi Corps v1.3b*, 10 March 2000, sustained actions p11, participant roles p14, mark sources/purge pp24–25, and neutralization's continuing effects p21. [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf): Conflicts / Aftermaths, 12 January 1999, PDF p21, identifies Na'Mel cancellation and preserves other conflicts from one card; Soul Hunter and Rogue Soul Hunter, 8 November 1999, PDF pp111/101, explicitly permit Na'Mel's special ability; Forced Impairment, 27 February 2001, PDF p44, continuing end-of-turn effects; Not Meant to Be, 30 July 1999, PDF p82, printed payment and effect reversal; Hidden Agendas, 30 March 2000, PDF p50, forbids ordinary targeting of hidden agendas. Retrieved 19 October 2026. No overriding named R2 entry was found for Star Chamber, ordinary Lurkers, Voice of the Resistance or Security Override. Local RE published-card errata has no correction for these five; R3 remains unavailable as previously recorded. No Engine-only change or missing erratum was inferred.

Validation: **42 focused tests + 5,249 five-layer matrix cases + 455 relevant mark/character/sustain/telepath/combat/primitive/reversal/fleet regressions = 5,746 passing tests across eleven files**. Coverage includes paid entry, source restrictions, invalid targets/types/costs, current participant roles, ongoing mark ownership and purge/control composition with Agents, printed-mark snapshots, sustain/decline, source and recipient departure, pending-choice serialization, role selection before payment, expiry, reversal and generation guards. The five-layer plan declares sampled participants/card types, conflict cards, marked characters and affected aftermaths. The existing repository-wide typecheck baseline remains; no diagnostics were introduced in the new fixtures or changed mechanism regions.


## Targeted penalties batch (2026-10-19)

Exactly five formerly blocked owner printings are enabled for `published-original-v1`: Dan Randall (`owner:308`), Ur'nammu (`owner:1607`), Defame Ambassador (`owner:333`), Troubles Brewing (`owner:1565`), and The Just Suffer (`owner:1493`). Full normalized text guards select these behaviors; supplied text, artwork, identity, printed traits and marks remain unchanged. Regenerated coverage is **441 enabled / 1,275 blocked / 13 overlay-linked**.

### Behavior worksheet and shared hooks

- Dan Randall enters through normal paid sponsorship. His controlled, ready, unneutralized, unblanked source rotates and applies three influence to force another player to apply four for no effect. `forceApplyInfluence` now accepts a typed fixed amount alongside the existing unrest/hand bases. The target applies up to the available ordinary plus temporary allowance through the existing economy pipeline; influence rating and power do not fall. Public legal targets and final validation use the same faction-target check, accepting the faction's ambassador identifier or explicit seat identifier. There is no reversible event play for this activated action.
- Ur'nammu uses normal paid sponsorship and rotates to target another faction's character. `damagePerTargetDoomAndLostAftermath` evaluates possessed Doom marks plus the number of attached in-play Lost aftermaths at execution. It counts neither unrelated faction marks nor non-Lost aftermaths. Normal non-attack damage uses the existing neutralization pipeline and ignores attack-only resistance. A neutralized target takes no further normal damage. Damage remains after the activating source leaves. The own-faction prohibition follows the dated intentional-damage ruling; this does not change unrelated abilities' permissions.
- Defame Ambassador costs one and targets a current ambassador, including the actor's own. `requireTargetAmbassador` checks current assignment both in the target menu and before payment. `halveTargetAbilities` snapshots each current ability simultaneously, applying the negative delta needed to leave half rounded up. R1's sequential rule means a later bonus adds normally; a second Defame halves the already-reduced current ability. Printed abilities remain intact, damage is not removed, and generic Psi restrictions are preserved. The recorded penalties last until end of turn, independent of source departure, with no recalculation when other modifiers change.
- Troubles Brewing costs three and targets a character. `reduceAllAbilities.perTargetFactionMark` snapshots all possessed Doom marks in the recipient's current faction, including marks supplied by the existing shared faction accounting. Each ability receives a recorded negative modifier of that size, floored by the normal ability pipeline. Later mark changes do not rescale it. The existing Minbari Telepath primitive now records its same fixed reductions through `continuousAbility`; its amount and duration are unchanged. Modifier teardown uses normal end-of-turn cleanup and recipient entry generation; direct penalties can cause ordinary secondary neutralization.
- The Just Suffer costs two and deals three normal non-attack damage to a character with neither Doom nor Shadow marks, controlled by another player whose faction possesses at least one of those marks. `requireUnmarkedTargetInMarkedFaction` checks both scopes and rechecks before payment, including mark gains/losses while a target decision is saved. It excludes the actor's faction under R2. The shared `dealDamage` operation now records the actual direct damage in the event effect ledger before secondary neutralization. Not Meant to Be removes remaining direct damage from the same in-play entry without refunding payment or reversing secondary neutralization/severe damage.
- The three events use ordinary event play/target continuations and effect recording. Reversal of the ability penalties uses source, recipient generation and effect-turn guards already shared by continuous modifiers; it cannot remove a later entry's modifiers. The two character actions generate no reversible event ledger. Target choices serialize and replay through the existing semantic decision API; no new UI-only choice path is introduced.

Evidence: specification sections 6.2 and 7 (modifier stages, damage and neutralization), reviewed D01, C18/C22/C33 and shared mark-source decisions; local R1 *Psi Corps v1.3b*, 10 March 2000, applying/temporary influence pp7–8, damage/neutralization pp20–21, marks pp24–25, Bonuses and Blanking p26, and glossary Double, etc. p36 (sequential changes, simultaneous multipliers before additives, ordinary upward rounding). [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf): Accident/The Just Suffer, 30 September 1999, PDF p4, prohibits intentional damage to one's own faction unless specifically allowed; Not Meant to Be, 30 July 1999, PDF p82, distinguishes retained costs from reversed direct effects. No named overriding entry was found for Dan Randall, Ur'nammu, Defame Ambassador or Troubles Brewing. Local RE published-card errata has no correction for these five; R3 remains unavailable as previously recorded. Retrieved 19 October 2026. No Engine-only functional change is applied.

The considered Expeditionary Fleet printings (`owner:472`–`owner:475`) and Security Fleet (`owner:1307`) remain blocked: R1 glossary Attack during a conflict p36 and R2 Expeditionary Fleet, 15 May 2000, PDF p39 establish that these attacks do not create participation and that home-defense fleets may attack in return, but the reciprocal-permission lifetime still needs a narrower sourced ruling before this new mechanism is enabled.

Validation: **47 focused tests + 5,300 five-layer matrix cases + 379 relevant combat/scoped-event/temporary-modifier/mark/telepath/primitive regressions = 5,726 passing tests across nine files**. Tests cover paid entry/play, unavailable sources, insufficient payment, distinct faction/target mark scopes, Lost versus other aftermath samples, attack-only resistance, damaged and repeated sequential halving, later bonuses, current ambassador assignment, saved-target invalidation, JSON continuation/replay, source/recipient departure, expiry, generation-safe reversal, and retained secondary neutralization. The matrix samples characters for targeted effects and aftermaths for Ur'nammu's attachment count. The repository-wide typecheck baseline remains; no diagnostics occur in these new fixtures or changed behavior regions.


## Variable influence batch (2026-10-19)

Exactly five blocked owner printings are enabled for `published-original-v1`: Emergency Repairs (`owner:443`), Rapid Recovery (`owner:1205`), Seduction (`owner:1310`), Doctor Lilian Hobbs (`owner:390`), and Miagi Hidoshi (`owner:899`). Full normalized-text guards select these behaviors without changing the supplied printings, artwork, identities or boldface. Regenerated coverage: **446 enabled / 1,270 blocked / 13 overlay-linked**.

### Behavior worksheet and reusable hooks

- `VariableInfluenceSpec` describes repairs, normal healing, explicit severe-token removal, and a chosen-cost ability change. Event and activated descriptors use one shared public `variable-influence` continuation after target selection and before payment, rotation, Unique consumption or effect execution. Its legal numeric options reflect available ordinary/temporary influence, whole repair/boost units, current damage, repair allowance and ability caps. Zero is permitted by the variable quantity. Doctor Hobbs's explicit any-amount wording permits non-multiples of three; only completed groups remove a token. A saved choice records both source and recipient entry generations. Resumption rechecks zone/control, source availability, target restrictions, current allowance and quantity limits; failures spend nothing. This uses the existing list-choice API for canvas and bots. Event action labels explicitly indicate that the player chooses the influence amount.
- Emergency Repairs targets only a controlled, non-neutralized fleet. The player chooses how much normal damage to repair at two influence per token; the event neither rotates nor readies the target and can repair an already-rotated fleet. It respects Catastrophic Damage's shared per-turn repair allowance and existing fully-repaired aftermath cleanup. Severe damage is not repaired.
- Rapid Recovery targets any non-neutralized character, including another faction's or a rotated character, and removes the chosen normal damage at one influence per point. It does not remove severe damage, ready the character or erase its neutralized-this-turn action history. The existing current-turn healing prohibition is respected and rechecked at payment.
- Seduction targets any character and gives a fixed end-of-turn Intrigue reduction of one per chosen influence. The negative delta is limited by current Intrigue minus one, so it never raises a zero ability and cannot reduce a positive ability below one through this application. Later ability changes are independent; the penalty does not recalculate. Cost reductions on events targeting the payer's own Sandra Hiroshi apply to the selected effect cost, allowing the R1 cost-reduction benefit; the chooser shows actual payment and effect cost separately, and event history records the actual influence paid.
- Doctor Lilian Hobbs uses ordinary paid sponsorship, then rotates and applies the chosen influence. For each complete three influence she removes one severe token from any character, capped by tokens present. This is explicit severe-token removal, distinct from ordinary normal-damage healing. Removing the last severe token does not unneutralize the recipient. The source must be controlled, ready, unneutralized, unblanked and in play at final activation. It creates no reversible event play.
- Miagi Hidoshi uses ordinary paid sponsorship and can repeatedly apply two influence per +1 current Diplomacy, capped at ten through this ability, for the rest of the turn. `allowRotated` explicitly permits his non-rotating action while already rotated; neutralized/blanked/departed/same-turn-neutralized sources remain unavailable. His own current value is rechecked before spending, including damage and earlier effects. A later penalty below ten allows another application, as the dated ruling requires. He neither readies nor changes participation. Nowhere But Down blocks the ability increase through the existing common modifier path; it does not block normal healing.
- Chosen effects compile to existing `continuousAbility` grants or typed `removeDamage` operations. `damageRemoval` records only actual removed tokens, recipient generation, effect turn and whether repair allowance was consumed. Not Meant to Be reapplies direct normal damage to the same in-play recipient entry and restores the corresponding current-turn repair allowance. The actual influence paid through the variable effect text is refunded; orange-bubble payment remains spent. It does not reconstruct unrelated state, a new entry, a departed recipient or secondary discarded aftermaths. Reapplying damage uses normal neutralization. Seduction reversal removes only its recorded modifiers; source departure/blanking does not shorten end-of-turn effects. The character abilities have no event ledger. Standard end-of-turn cleanup and generation teardown are reused.

Evidence: specification sections 6.2 and 7, reviewed D01 and the established modifier/neutralization/reversal decisions; local R1 *Psi Corps v1.3b*, 10 March 2000, influence application and temporary allowance pp7–8, healing/repair p22, severe damage and neutralization pp20–21, and glossary Cost Reductions p36 and Double, etc. p36. [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf): Miagi Hidoshi, both entries 1 July 1998, PDF p72, permits boosting while rotated and again after a later reduction; Scapegoats, 27 September 1999, PDF p102, defines ordinary healing as normal-damage removal and requires healed damage to be reapplied on Not Meant to Be; Effect, Duration, 16 February 1999, PDF p35, keeps dated effects independent of source removal/blanking; Not Meant to Be, 30 July 1999, PDF p82, refunds influence specified by effect text while retaining orange-bubble payment. No named overriding entry was found for Emergency Repairs, Rapid Recovery, Seduction or Doctor Lilian Hobbs. Local RE published-card errata has no correction for these five; R3 remains unavailable as previously recorded. Retrieved 19 October 2026; no Engine-only functional change is inferred.

Validation: **55 focused tests + 5,374 five-layer matrix cases + 410 relevant activation/targeted-penalty/temporary-effect/repair/half-Psi/fleet-aid/combat/primitive/reversal regressions = 5,839 passing tests across ten files**. Cases cover normal paid play and sponsorship, whole/partial payment units, ordinary plus temporary payment, meaningful zero choice, serialized pending choices and settled replay, reduced affordability, source/target departure and entry generation, scope/type restrictions, healing versus severe removal, neutralization, current ability caps, repeated Miagi applications, Sandra discounts and actual reversal prices, Catastrophic Damage and Nowhere But Down composition, expiry and generation-safe reversal. Matrix type samples cover fleets, characters and relevant attached aftermaths. Existing repository-wide typecheck diagnostics remain; no diagnostics were introduced in the new fixtures or changed mechanism lines.


### Variable-payment reversal correction (2026-10-19)

The required follow-up audit found that the previous variable-payment batch incorrectly retained its event effect-text payments on reversal. R2 *Not Meant to Be*, 30 July 1999, PDF p82, explicitly distinguishes orange-bubble influence cost from influence applied because the event text instructs it: the latter is refunded. The corresponding source assertion has been corrected rather than preserving a convenient test expectation.

`effectTextApplication` now records the actual ordinary and temporary influence applied through Emergency Repairs (`owner:443`), Rapid Recovery (`owner:1205`) and Seduction (`owner:1310`). It is separate from the printed payment and from the undiscounted quantity used to calculate the effect. Reversal refunds that recorded mix during the same turn, even when the recipient has left play or reentered and its old effect cannot be restored. A discount cannot create a larger refund than the amount actually applied. Expired temporary allowance is not recreated in a later turn. Orange-bubble events retain their printed payment. The original event history, target-choice generation guards and source action/Unique history remain intact. Doctor Lilian Hobbs (`owner:390`) and Miagi Hidoshi (`owner:899`) use character actions and produce no reversible event payment; their five-card batch is revalidated together.

Validation: **61 focused tests + 5,374 five-layer matrix cases + 410 relevant regressions = 5,845 passing tests across ten files**. Added distinguishing cases exercise mixed ordinary/temporary refunds, Sandra's zero-payment discount, departed/reentered recipients, turn expiry and the retained orange-bubble counterexample. Inventories are regenerated; coverage remains **446 enabled / 1,270 blocked / 13 overlay-linked**. No additional printings are enabled by this corrective pass. Existing repository-wide typecheck diagnostics remain; no diagnostics are introduced in the changed mechanism lines or fixtures.


## Typed hand pressure batch (2026-10-19)

Exactly five blocked owner printings are enabled for `published-original-v1`: Hidden Corruption (`owner:634`), Lost in Shadows (`owner:834`), Unheralded Losses (`owner:1592`), Reducing Risk (`owner:1217`) and Stripped Bare (`owner:1415`). Complete normalized-text guards select the typed behaviors without changing supplied artwork, text, identities or marks. Regenerated coverage is **451 enabled / 1,265 blocked / 13 overlay-linked**.

### Worksheet and shared mechanism

- Entry and costs: these are ordinary Action-round events targeting an active player, including oneself because their wording does not require another player. Hidden Corruption applies its five printed influence and requires one possessed faction Shadow mark; Lost in Shadows and Unheralded Losses apply six and require the same mark. Reducing Risk and Stripped Bare require one possessed faction Vorlon mark and offer any integer amount of influence through the existing saved variable-payment chooser. Requirements and resources are rechecked before payment. Required marks are not purged. Their count is retained in event history for Not Meant to Be's price.
- `discardHandTypeOrShow` compiles the fixed instructions: one group, fleet or character respectively. `VariableInfluenceSpec.discardHand` compiles complete groups of three applied influence into event discards for Reducing Risk, and groups of five into enhancement discards for Stripped Bare. Remainders are still applied. Zero groups cause no discard or hand exposure. Faction targeting uses the same public active-player/ambassador descriptors before and after payment and never consults opponents' hidden cards to enumerate an event action.
- The targeted player selects which matching card to discard through a private `typed-hand-discard` continuation, one card at a time when several are required. Each selected card must still be in that player's hand and match the exact primary type. A sole forced selection is automatic; multiple legal choices remain with the recipient. A card already being played is excluded, including a self-targeted Reducing Risk. Hand discards are face up, remain owned by their original player, and are not treated as departures from play. They neither sponsor the card nor trigger effects that require a card to have been in play.
- If matching cards run out before the required count, every available matching card has already been discarded. The remaining hand is then shown only to the event player. An empty hand needs no review, and a self-targeted player's own hand supplies no new information. A private `hand-inspection` continuation explicitly waits for the reader, supports previous/next pages of three cards, and serializes the shown instances, concealed-reference keys, entry generations and page. Only the current authorized page is projected, with full card details; the viewer's own `hand` remains separate. Other players and spectators receive neither private options, private logs nor shown card definitions. Public replay excludes the private hand record. Closing inspection removes the temporary projection permission; rekeying or reentry invalidates a shown reference.
- Canvas: authorized shown cards replace that opponent's board strip while reviewing, with ordinary card-inspector tap targets and existing paged choice buttons. Opponent hand backs are suppressed for that review. The same strip works in the provisional multi-seat dock. A shared local choice pager replaces truncated button lists: all discard options and payment amounts are reachable, paging performs no server action, and a new decision resets the page. Matching cards on the current discard-choice page remain visible for inspection. The accessibility bridge exposes the complete authorized action list and inspectable shown/own hand cards. Desktop and phone geometry tests exercise all three shown cards, bounds and hit tests at 1200×800, 390×844 and 320×700; no separate live-browser walkthrough is claimed.
- Direct effects and reversal: each event play records its source instance so later discard decisions can append actual `handDiscard` operations to the correct ledger. The operation restores only the same still-discarded card entry to its owner's private hand and rekeys the concealed reference. A later in-play entry is protected. Printed orange-bubble payments remain applied. The two variable events instead use the existing `effectTextApplication` ledger to refund their actual ordinary/temporary effect-text payment if reversible, retaining the full original paid amount in history for the reversal's price. Source departure does not cancel an already-paid discard decision. A direct nonempty private-hand exposure records an irreversibility reason under reviewed REV03; the whole event is then excluded from Not Meant to Be rather than pretending that knowledge can be undone or permitting a partial reversal.

Evidence: specification hidden-information and semantic-choice requirements, reversal/ledger section and REV03; local R1 *Psi Corps v1.3b*, 10 March 2000, Event Cards, influence application, and Discards pp25–26 (ownership and discard versus leaving play). [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf): Reducing Risk, 19 March 1999, PDF p97, requires discarding the available matching cards before showing the hand when short, and explicitly applies to Stripped Bare and similar cards; Reveal, 27 April 2001, PDF p100, distinguishes specified recipients from public revelation; Not Meant to Be / Inflexible Plans, 18 January 1999, PDF p83, supports restoring hand discards; Not Meant to Be, 30 July 1999, PDF p82, distinguishes effect-text applications from orange-bubble payment; Not Meant to Be, 1 March 1999, PDF p83, excludes a whole event with an irreversible effect. REV03 provides the reviewed information-exposure gate; no missing named ruling is represented as a new historical erratum. No overriding named R2 entry was found for the three fixed-count events. Local RE published-card errata has no correction for these five; R3 remains unavailable as previously recorded. Retrieved 19 October 2026; no Engine-only functional change is applied.

Validation: **54 focused card tests + 5,436 five-layer matrix cases + 278 payment/reversal/targeted-penalty/scoped-event/primitive regressions + 14 canvas layout/choice tests = 5,782 passing tests across eight files**. Fixtures exercise legal and unaffordable play, mark loss at a pending payment, exact type/chooser validation, recipient-owned choices, partial availability, completed groups and remainders, zero quantity, self targeting, source departure, card entry/rekey guards, JSON replay at discard and inspection boundaries, page transitions, paired hidden observations, public replay privacy, reversible discards, whole-event irreversibility and printed-versus-text payment. Matrix type interactions sample the actual hand card type for each printing. Existing repository-wide typecheck diagnostics remain; no diagnostics are introduced in the new fixtures or changed mechanism lines.


## Private inspection batch (2026-10-19)

Exactly five owner printings are enabled under `published-original-v1`: Uncertain Futures **owner:1577** (`event.uncertain-futures`), The Mind's Eye **owner:1498** (`event.minds-eye`), Things to Come **owner:1525** (`event.things-to-come`), Conspiracy! **owner:269** (`event.conspiracy`), and Buy New Resources **owner:184** (`event.buy-new-resources`). Raw text and printing identity are unchanged. Coverage is **456 enabled / 1,260 blocked / 13 overlay-linked**.

Behavior worksheet:

- Uncertain Futures requires a possessed Vorlon Mark, targets any active player including self, and accepts any nonnegative integer influence application. Each completed group of four requires an aftermath discard selected by the recipient. Available aftermaths are discarded before showing a shortage. It uses the existing hand-discard ledger, effect-text payment refund, private inspection and entry guards. Zero and remainders work without rounding away payment.
- The Mind's Eye costs the printed four influence plus rotation of one controlled ready, non-neutralized character with **current** Psi at least four. It targets another active player. Rotation candidates are checked again before payment. The private inspection covers that player's hand; it does not move cards.
- Things to Come costs the printed one influence plus rotation of a controlled Seeress. It privately shows the first ten available cards in the actor's ordered main deck, in order, without drawing, rearranging or shuffling them. The explicit card exception overrides the general reshuffle-after-looking rule. Empty or short decks work without manufacturing cards or failed draws.
- Conspiracy! costs one influence and grants one Conspiracy Mark to a controlled character. A separate optional continuation permits declining or choosing another active player; a seeded uniform random sample then shows exactly one card from that hand. Declining consumes no random state and leaves the mark reversible. Actual private disclosure makes the whole event irreversible under REV03. An empty hand reveals nothing.
- Buy New Resources costs six influence, draws up to five available cards through the ordered draw helper, then requires discarding two from **that drawn set only**, or all available if fewer remain. The actor chooses each discard privately; the resulting discards are public. Failed required drawing uses the R1 non-ambassador Inner Circle sacrifice / deck-exhaustion forfeit distinction without entering Draw-round buy handling or awarding a surrender victory. Its saved exhaustion decision resumes the drawn-card discard, including a short drawn set. Drawing is irreversible under REV03.

Shared hooks: `inspectCards` extends the existing three-card private inspection pages to deck entries as well as hands. Permission is tied to chooser, zone, secret key and entry generation, and ends on explicit completion. Projection preserves the selected deck order rather than instance insertion order. The canvas shows inspected own-deck pages with card inspector hit targets and accessible inspection buttons. `drawThenDiscardDrawn` persists the exact drawn set and its key/generation entries through each discard and any failed-draw choice; unrelated hand cards and stale reentries are rejected. `rotateControlledMinPsi` shares the existing event rotation-cost continuation. Faction targets are revalidated against active players before committing costs.

Evidence checked: implementation specification hidden-information/semantic-choice requirements, REV03 and END07; reviewed clarifications and decisions; local R1 *Psi Corps v1.3b*, 10 March 2000, Event Cards, applying influence, Draw round Step 3 and glossary rule on reshuffling after looking through a deck. Local RE published-card errata contains no correction for these five texts; Engine-only functional changes are excluded. [R2 dated packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Reducing Risk, 19 March 1999 (PDF p97), covers the analogous aftermath discard shortage; Psi Corps Intelligence, 28 January 2000 (PDF p94), distinguishes inspection from permission to reorder; the prior batch's Reveal and Not Meant to Be entries retain their recipient/privacy and reversal scopes. No overriding named entry was found for these printings. R3 remains unavailable as previously recorded; no missing erratum is inferred. Retrieved 19 October 2026.

Validation: `phase4-inspection.test.ts` has **41** focused command/choice tests, including legal and unaffordable play, stale rotation/payment checks, current versus printed Psi, optional decline, random snapshot replay, page order, recipient isolation, closing permission, rekey/reentry protection, exact drawn-set selection, both exhaustion outcomes, variable remainders/zero and actual mark/discard/payment reversal. Matrix probes cover the actual aftermath type for Uncertain Futures and stratified samples of all card types for inspection/draw operations. Validation: **5,686 five-layer matrix cases + 41 focused tests + 332 related engine regressions + 17 client layout/choice tests = 6,076 passing tests across nine files**. Client evidence is automated desktop/phone geometry and hit testing, not a browser walkthrough. Repository-wide typecheck retains baseline diagnostics; changed lines and the new fixtures have no new diagnostics.


## Continuous card sources batch (2026-10-19)

Exactly five printings are enabled under `published-original-v1`: Prophecy **owner:1141** (`enhancement.prophecy`), Bureaucratic Controls **owner:178** (`enhancement.bureaucratic-controls`), Oversight Committee **owner:1055** (`group.oversight-committee`), The Hope of Peace **owner:1492** (`agenda.hope-of-peace`), and Spoo **owner:1387** (`enhancement.spoo`). Raw printing text, printed marks, traits and identities remain immutable. Coverage is **461 enabled / 1,255 blocked / 13 overlay-linked**.

Worksheet and shared mechanisms:

- Prophecy costs the printed two influence, rotates a legal Inner Circle Seeress sponsor, and attaches to any legal character, including another faction's character. `requireSponsorTrait` filters and rechecks the actual sponsor independently of the recipient. `hostGrantsPrintedMarks` bestows the printed Destiny and Doom Marks through the existing attachment/purge pipeline, rather than giving marks to the sponsoring faction's ambassador. The source can be blanked or removed; a purged grant is not refreshed by another stat calculation.
- Bureaucratic Controls costs six and requires one possessed Shadow Mark at sponsorship. A saved faction-target choice can select any active faction, including self, with the normal one-copy-per-target restriction. `factionBuildLimit: 9` affects only that faction's authoritative build validation while the enhancement is active. Influence eight can build to nine; nine cannot build again. Sponsorship, promotion, other influence gains, and the ordinary threshold of ten when this source is inactive retain their own rules.
- Oversight Committee costs eight and supplies global, live Senator bonuses: +2 Diplomacy, +1 Intrigue and one attack damage resistance. `characterAbilityAuras.scope: all` preserves faction-scoped behavior for existing groups. A shared Senator predicate recognizes Senator Young by his title, as the dated ruling requires, as well as effective Senator traits. The source's controller and rotation do not limit the global effect. Non-Senators and non-characters are excluded. Damage resistance composes after attack halving; direct non-attack damage is not reduced.
- The Hope of Peace uses ordinary agenda sponsorship at printed cost zero. `controlledCharactersAbilityBonus` gives each current controlled character +1 Diplomacy while the agenda is active, including characters with zero printed Diplomacy. It follows control and does not affect opponents. `powerPerBabylonInfluence: 4` contributes completed groups of current effective Babylon 5 influence directly to the power calculation; it never raises the stored influence rating or accumulates permanent `powerBonus`. Blanking or source departure removes the continuous benefits.
- Spoo costs four and attaches to any legal character. `hostHighestAbilityBonus` evaluates current character abilities at attachment, automatically chooses a sole highest ability, or saves a public choice among ties. The recorded ability remains selected if another ability later rises. The saved source/host generations and a fresh highest-value check reject stale answers. Psi zero cannot be created via a tie among zero abilities. The chosen bonus depends on the same host entry and active attachment, and disappears when the enhancement is blanked, neutralized or removed. Ordinary source removal clears the stored selection.

All five use semantic sponsor/target/list decisions already supported by the client and bots; there is no new manual bookkeeping or UI-specific rules logic. Positive bonuses from the new character aura, agenda aura and selected highest ability have no effect while the recipient is targeted by an active Nowhere But Down; ending that restriction restores the continuing source effect. These are sponsored permanent cards, not reversible event plays; teardown is source-dependent, not a snapshot rollback.

Evidence chain: implementation specification sponsorship, source dependencies, typed choices and power sections; current clarifications and reviewed decisions; local R1 *Psi Corps v1.3b*, 10 March 2000, Enhancements, sponsoring characters/cards, applying influence/building, glossary Damage Resistance and sequential ability changes, and power/victory. [R2 packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Oversight Committee / Senator Young, **30 November 1999**, PDF pp86 and106; Nowhere But Down, **12 August 1999**, PDF p84, distinguishes playing a bonus card from that bonus having an effect while restricted. No named override was found for Prophecy, Bureaucratic Controls, The Hope of Peace or Spoo. Local RE published-card errata contains no correction for these printings; Engine-only functional changes are excluded. R3 remains unavailable as recorded by prior batches. Retrieved 19 October 2026. Spoo's chosen, attachment-time ability follows R1's sequential application of ability changes; it is not represented as a newly discovered named historical ruling.

Validation: **50 focused tests + 5,788 five-layer matrix cases + 296 relevant group/passive/primitive/combat/variable-influence regressions = 6,134 passing tests across seven files**. Tests cover paid sponsorship, unavailable resources or sponsor, actual build command rejection and success, foreign hosts/global recipients, source blanking/departure/neutralization, recipient control transfer, mark ownership and purge persistence, completed power groups and effective Babylon 5 enhancement composition, tied/sole/zero ability choices, JSON continuation and settled replay, stale host generation, and attack-halving/direct-damage/Nowhere But Down counterexamples. Matrix probes sample the character hosts/recipients, eligible faction mark-bearing types, and Babylon 5 enhancement interaction. Repository-wide typecheck retains baseline diagnostics; no new diagnostics occur on changed implementation lines or in the new fixtures. No browser walkthrough is claimed for these reused choice kinds.


## Timed rule events batch (2026-10-19)

Exactly five owner printings are enabled under `published-original-v1`: Avert Incident **owner:112** (`event.avert-incident`), Block Progress **owner:147** (`event.block-progress`), Bogged Down **owner:157** (`event.bogged-down`), In Chaos, Uncertainty **owner:684** (`event.in-chaos-uncertainty`), and News of Galactic Import **owner:993** (`event.news-of-galactic-import`). Raw text and printing provenance are unchanged. Coverage is **466 enabled / 1,250 blocked / 13 overlay-linked**.

The shared `turnRule` EffectOp creates a serializable `TurnRuleEffect` with its own ID, source ID, inclusive start/end turns and any race/pass scope. Effects last independently of their discarded source event. Existing saves without `turnRules` behave as an empty list. A `turnRule` benefit-ledger operation removes exactly its own effect on reversal, preserving another copy's rule and retaining printed influence payment. Scheduled next-turn effects survive the current turn's cleanup; current-turn effects expire after end-of-turn cleanup. No whole-state rollback, erased opportunity history or fabricated retroactive effect is used.

Worksheet:

- Avert Incident costs four and snapshots the actor's race. All directed tension writes share `setTension`: attempted increases toward that race are prevented, including war-driven changes and faction-specific tension keys; decreases, pre-existing tension and outgoing tension toward other races remain valid. Actual change logging records no prevented increase. Ending or reversing the rule permits later increases; it does not replay an earlier prevented attempt.
- Block Progress costs one and suppresses only card-driven transfer operations in either direction. Other instructions on the same event/conflict still resolve. It neither blanks a card nor suppresses independent gains, losses, mark purges or resource applications. The enabled Attack the Underlings composition proves its mark purge remains effective when the influence transfer is prevented. Unsupported transfer cards such as Terror Tactics and Buy Favor remain blocked; this batch does not enable their other missing effects.
- Bogged Down costs three and records a seat only when that seat passes while the effect is active. Earlier passes do not count. Later substantive actions may reset the ordinary consecutive-pass streak but cannot erase this restriction. Ordinary menus and command validation allow a recorded seat only to pass; the special mercenary last-action opportunity remains available. Mandatory consequences and non-action-round choices continue through their normal timing. Separate copies own separate pass histories.
- In Chaos, Uncertainty costs eight and requires two possessed Shadow Marks. During this turn's Resolution round, the outcome-eligibility check is waived for every player and every aftermath. The actual conflict result and Won/Lost card classification remain intact. Selected conflict type, legal faction-target scope, participant/supporter requirements and other printed requirements still apply. In particular, it does not turn an initiator-faction aftermath into a self-targeting aftermath for an unrelated player. The enabled pool does not gain unsupported Justin behavior or a new aftermath target rule.
- News of Galactic Import costs one and schedules a ban only for the following turn: no conflict declarations (including war), card-generated conflicts, or further News plays are legal then. Menus, activation choices and the central conflict-creation boundary use the same rule. Existing conflicts and legal actions on the play turn are unaffected; the following turn's ban ends before the turn after it. Reinitiating conflicts must respect that boundary and postpone rather than cancel; otherwise-blocked repeat-conflict printings remain blocked and are not enabled by this batch.

Evidence chain: current implementation specification timing/choice/reversal requirements and reviewed C-series/decisions; local R1 *Psi Corps v1.3b*, 10 March 2000, event duration, directed tension, consecutive passing and mercenary opportunities, Resolution/aftermath target and participant rules. [R2 dated packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Block Progress, **13 March 2000** and **4 May 2000**, PDF p13 (scoped transfer effect, including Terror Tactics); mercenary/Bogged Down, **13 September 1999**, PDF p72; In Chaos, Uncertainty, **17 December 1998** and **15 February 1999**, PDF p53 (global outcome waiver while Lost classification survives); News of Galactic Import, **20 January 2000** and **3 February 1999**, PDF p79 (all initiation sources, with reinitiation postponed). No named Avert Incident override was found. Local RE published-card errata has no correction for these five; Engine-only changes are excluded. R3 remains unavailable as previously recorded. Retrieved 19 October 2026.

Validation: **43 focused command/interaction tests + 5,970 five-layer matrix cases + 201 scoped-event/primitive/politics/combat regressions = 6,214 passing tests across six files**. Fixtures cover legal and unaffordable play, the two-mark requirement and surcharge on reversal, JSON replay including future effects and pass histories, source departure, independent copies/reversal, expiry, directed tension and its actual change ledger, transfer-plus-purge composition, ordinary versus mercenary actions, aftermath outcome versus target/type/role eligibility, and next-turn initiation gates. Matrix type samples exercise aftermath eligibility and other card types as rule-effect sources or affected actions. The new rules reuse existing semantic choices; no browser walkthrough is claimed. Existing repository-wide typecheck diagnostics remain; changed implementation lines and the new fixtures introduce no diagnostics.


### Character timing and live Inner Circle text — five owner printings

Enabled for `published-original-v1`: Jeffrey Sinclair (`owner:731`), Lennan (`owner:791`), Lyndisty (`owner:845`), Luhf/Syhf (`owner:841`), and Llort Bodyguard (`owner:814`). Exact complete-text guards select only these printings. Captain Pierce (`owner:197`) remains blocked for his previously recorded unspecified protection duration; no duration was invented.

- Jeffrey uses the existing turn-rule primitive with explicit destination Human and origin Minbari scopes. Directed faction-ID keys resolve both races. Increases are prevented prospectively; decreases and other directions remain legal. The completed action survives source departure until turn cleanup and creates no reversible event play. This printing's exact bold trait `Starting Human Ambassador.` is now recognized by normalization, preserving its legal starting entry and forbidding ordinary sponsorship. Raw owner text is unchanged.
- Lennan's `requireLeadingFleet` validates an actual live, controlled, non-neutralized fleet in both action generation and execution. `repairLedFleet` evaluates twice his **current** Leadership before discarding him, allowing the rotated leader to use the non-rotation ability. It delegates normal damage removal, repair allowances and fully-repaired aftermath handling to the shared repair pipeline. Severe damage, fleet rotation and neutralization are not healed by repair. Loss of leadership after discard follows ordinary fleet rules.
- Lyndisty requires a Narn character that received actual positive normal damage earlier this turn and has not been neutralized this turn. `lastNormalDamageTurn` is stamped in the common damage helper, serialized and cleared on entry. Damage to a fleet does not count as damage to its leader; prevented or zero damage does not qualify. Healing does not erase the earlier damage occurrence. The action deals three non-attack damage through normal neutralization and bypasses attack resistance. The existing intentional-own-damage prohibition is retained. New activated-target continuations record source and recipient entry generations, rejecting a stale choice even when a new entry independently becomes eligible; legacy saved continuations retain their prior compatibility path.
- Luhf/Syhf applies a live negative Diplomacy aura only to controlled Inner Circle characters lacking the effective Pak'ma'ra trait. Support characters and other controllers are excluded. Rotation and neutralization do not blank passive text (C20); source blanking, departure, demotion or control changes update the derived result immediately. No printed/base ability is rewritten.
- Llort supplies a sponsorship-only Non-Aligned faction-count minimum of two through the shared typed count query, now used by faction-count sponsorship requirements. Copies do not add imaginary factions; larger real counts remain larger. This changes neither votes, initiative, faction membership, racial permissions, promotion nor unrelated race counts. The passive survives neutralization but requires live controlled text. The separate Non-Aligned Security printing remains blocked for its own unresolved attack mechanism; it was not enabled through this batch. Tests exercise the count gate using a fixture descriptor through actual sponsorship commands.

Evidence chain: implementation specification action, directed tension, damage/neutralization, sponsorship, derived ability and snapshot requirements; reviewed C20/C22/C25 and decisions; local R1 *Psi Corps v1.3b*, 10 March 2000, Ready/rotated cards p11, fleet leadership/neutralization p21, repair p22 and Damage glossary (normal unless specified). Local RE published-card errata has no correction for these printings, and Engine-only changes are excluded. [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Lennan, **21 December 1998**, PDF p62, current Leadership; Lyndisty, **21 May 1999**, **10 November 1999** and **6 December 1999**, PDF p67, earlier-turn damage, fleet/leader distinction, actual counters and non-attack damage; deliberate own damage, **30 September 1999**, PDF p4. No overriding named entry was found for Jeffrey's activation, Luhf/Syhf or Llort Bodyguard. R3 remains unavailable as previously recorded. Retrieved 19 October 2026.

Validation: `phase4-character-timing.test.ts` contains **42 focused tests**, including real starting setup, sponsorship, promotion, legal activation, rejected costs/sources/targets, current versus printed Leadership, repair caps, damage history, passive teardown and retained text, non-stacking count scope, JSON replay and saved target-entry rejection. Together with **6,020 five-layer matrix cases** and **312 shared turn-rule, variable-influence, primitive, combat, continuous-source and owner-pool regressions**, **6,374 tests pass across eight files**. The five cards create no event-play reversal ledger; Jeffrey reuses the tested turn-rule lifetime, and the other ongoing effects derive from live state. Existing semantic actions and targeting carry all choices; no browser walkthrough is claimed. Owner coverage is **471 enabled / 1,245 blocked / 13 overlay-linked**. Repository-wide typecheck retains baseline diagnostics; changed-line diagnostics are audited separately.


### Live enhancement policies and location attachments — five owner printings

Enabled exactly for `published-original-v1`: Held Back (`owner:629`), Ethnocentric (`owner:461`), Invisibility (`owner:713`), Research Station (`owner:1237`) and Shadow Base (`owner:1327`). Complete normalized-text guards preserve raw printing text, cost, traits and mark provenance.

- Held Back uses the existing serialized faction-selection action, duplicate-target exclusion and source-generation validation. Its live unrest-five condition blocks both power-threshold and Babylon-5 Standard Victory routes for the selected faction. It does not rewrite permanent eligibility, block a qualifying Major-margin victory or change alternate victory conditions. Blanking/departure and current unrest immediately update the gate.
- Ethnocentric filters legal attacks against characters loyal to the enhanced attacker's race, including an attack that would make a previously uncommitted attacker a participant. Neutral loyalty is not a shared race. Other races, defending/return damage and unrelated attack requirements retain their ordinary rules. Invisibility requires an actual Techno-mage sponsor and Techno-mage host at sponsorship; its live protection ends while the host is a participant in a Psi conflict. The exception concerns the host's participation, rather than requiring that the attempted attack occur in that same conflict. Canceled conflicts supply no exception. Losing the targeting trait later does not discard the attachment under the ordinary enhancement placement rule.
- Shared enhancement attachment descriptors now accept `location`, using the existing public host-choice continuation and legal-target validation. Own-host enhancements also require a legal host before sponsorship is offered or paid. Newly-created generic host-choice continuations save source and host entry generations and reject stale re-entry selections; existing saves without these fields keep their compatibility path. Locations use existing host-departure and capture cleanup, which discards their enhancements.
- Research Station uses the target location's current controller as beneficiary. Each active station's text reduces that player's enhancement sponsorship cost by the number of live Research Station cards controlled by that player. Hence normal one/two/three-station factions get discounts of one/four/nine, as the dated ruling requires. A blanked named station still contributes to a card count, while its blanked text supplies no discount. Foreign enhancement control and host control remain distinct. The sponsoring card is not yet in play when its own cost is quoted; costs floor at zero. Characters, fleets, promotion, events and unrelated payments receive no discount.
- Shadow Base requires three already-possessed faction Shadow marks and attaches only to a controlled location. It reuses `hostGrantsPrintedMarks` and `hostAbility` to give that location one Shadow mark and +10 Military. The faction counts the bestowed mark once, including on a neutralized location. Blanking/departure removes the live grant and ability bonus; raw printed abilities and marks are unchanged. Existing capture cleanup removes the attachment rather than transferring its benefits. Removing an attached source now immediately rechecks its live former host for damage neutralization; paired removal and Glitch tests cover a damaged location losing the Military bonus.

Evidence chain: implementation specification sponsorship/choices, authoritative targeting, participation, derived values and victory sections; reviewed C20/C22/C25 and mark-source decisions; local R1 *Psi Corps v1.3b*, 10 March 2000, Victory p5, participant definitions p14, enhancement targets/one-copy-per-target/capture cleanup p17, attack participation p21 and controller/faction glossary. [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Research Station, **5 February 1999**, PDF p100, explicitly cumulative one/four/nine discounts; enhancement control, **10 February 1999**, PDF p37; placement and later targeting changes, **18 January 1999** / **18 March 1999**, PDF p38. No overriding named ruling was found for Held Back, Ethnocentric, Invisibility or Shadow Base. Local RE published-card errata contains no correction for these printings; Engine-only changes are excluded. R3 remains unavailable as previously recorded. Retrieved 19 October 2026.

Validation: **51 focused command, illegal-host/cost, source teardown, duplicate-target, current-state, paired interaction and JSON continuation/re-entry tests + 6,100 five-layer matrix cases + 178 attachment-combat, continuous-source, character-timing, combat and owner-pool regressions = 6,329 passing tests across seven files**. Matrix samples location hosts, character hosts, enhancement cost subjects and agenda presence as appropriate. These are sponsored continuous enhancements, not reversible event plays; live teardown and capture tests cover their applicable removal semantics. Existing semantic sponsor/target actions carry the choices; no browser walkthrough is claimed. Coverage/inventories regenerated: **476 enabled / 1,240 blocked / 13 overlay-linked**. Repository-wide typecheck retains baseline diagnostics; changed implementation lines and new fixtures are audited separately.


### Race and mark event effects — five owner printings

Enabled for `published-original-v1`: Dedicated Follower (`owner:325`), Taree (`owner:1450`), Living Legends (`owner:813`), Time of Decision (`owner:1539`) and Power of Darkness (`owner:1122`). Full text guards enable exactly these five. Brevari! (`owner:171`) remains blocked: its dated wording about “non-Psi, non-zero abilities” needs a narrow scope ruling before its Centauri branch can be certified. No exclusive interpretation was silently inferred or applied to Taree.

- Dedicated Follower offers a public bounded quantity/type choice: zero, one or two current ambassador Destiny marks, converted to compatible Shadow or Vorlon marks. Incompatible opposing types are omitted; actual available marks and the same ambassador/source entry are checked again before payment. Zero is an explicit permitted choice. A saved choice resumes deterministically. The card's possible output marks are not printed mark requirements and do not create a reversal surcharge.
- Time of Decision requires both Doom and Destiny marks on its target, including supplied marks. Its public choice converts exactly one mark in the selected direction regardless of either total. Both marks must still be present, and source/recipient generations must match, before payment. Shared `convertMark` records the actual mark differences through the existing reversible purge ledger and a recipient-generation-bound addition; it does not invoke ordinary mark-gain handling. This preserves the conversion-versus-gain distinction for Sheridan and future gain triggers. New direct purge ledger entries also carry recipient entry generation, protecting later entries on reversal.
- Taree dispatches on the character's printed loyalty: Narn receives +1 to each ordinary ability; Human gains one attack damage resistance; Centauri takes one non-attack damage; Minbari receives one temporary Strife; eligible Non-Aligned controllers apply at most one available influence, excluding Pak'ma'ra. Neutral/unlisted loyalties legally have no effect. Generic increases include zero non-Psi abilities but do not invent Military on an ordinary character or create Psi from zero. Existing own intentional-damage prohibition, Nowhere But Down, damage/neutralization, temporary mark and forced-application pipelines remain authoritative.
- Living Legends snapshots all in-play character recipients and possessed Destiny counts at play. One mark supplies +3, more than one supplies +5; later mark changes do not rescale the grant and later entrants receive none. Generic ability grants use existing typed continuous operations and their reversal/expiry rules. Characters with an explicit Military ability receive that bonus too. Optional `requiresExistingPsi` continuous metadata lets these generic grants augment Psi supplied by Latent Telepath or another specific Psi source while that independent Psi exists; it cannot itself keep a mundane character a teep after the Psi source leaves. Legacy modifiers without this flag retain their existing behavior.
- Power of Darkness requires a Drakh-designated faction and a controlled Drakh character. It snapshots that target's possessed Shadow marks, adds that many Chaos tokens plus one, then performs the ordinary draw operation. It neither purges the marks nor replaces existing Chaos. Draw information makes the whole event irreversible under REV03. Typed Chaos and attack-resistance ledger operations have generation guards; resistance reversal also checks effect turn, preserving independent grants and preventing repeated reversal. Normal attack resistance applies only to attacks; reversing it does not retroactively change damage already dealt.

All numerical and conversion choices occur before payment and use the existing serialized public list/target API. Effects ending this turn survive source-event departure, but recipient entry changes never inherit old grants. No browser walkthrough is claimed.

Evidence chain: implementation specification marks, target validation, timing, costs, continuous effects and reversal; reviewed mark-source decisions and C20/C22; local R1 *Psi Corps v1.3b*, 10 March 2000, generic ability/Psi-zero restriction p4, event duration, marks/purge pp24–25, damage resistance glossary and Drakh faction/card rules p35. [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Time of Decision, **2 September 1999**, PDF p125, one mark in either direction; Dedicated Follower, **12 September 1999**, PDF p28, no Vorlon requirement/picture; John Sheridan, **13 January 1999**, PDF p58, conversion is not gaining; intentional own damage, **30 September 1999**, PDF p4; effect duration, **16 February 1999**, PDF p35. Latent Telepath, **20 November 1998** / **28 January 2000**, PDF p60, distinguishes printed from supplied Psi. Brevari!, **21 October 1999**, PDF p14, is recorded as the narrow excluded candidate. No overriding named entry was found for Taree, Living Legends or Power of Darkness. Local RE published-card errata has no correction for the enabled five; Engine-only changes are excluded. R3 remains unavailable as previously recorded. Retrieved 19 October 2026.

Validation: **50 focused command, race-branch, illegal cost/target, quantity/direction, opposing-mark, supplied-mark, Psi-source, snapshot/re-entry and applicable reversal tests + 6,150 five-layer matrix cases + 244 scoped-event, primitive, combat and continuous-source regressions = 6,444 passing tests across six files**. Owner coverage, triage and blocked inventory regenerated: **481 enabled / 1,235 blocked / 13 overlay-linked**. Repository-wide typecheck retains baseline diagnostics; changed lines and the new fixtures are audited separately.


### Location actions and defense — five owner printings

Enabled for `published-original-v1`: Balus (`owner:120`), Border World (`owner:162`), Centauri Beta I (`owner:214`), Immolan V (`owner:677`) and Tolonius VII (`owner:1546`). Exact full-text triage guards map these five. All retain the shared location restriction: Military can oppose only a conflict targeting that location and cannot support.

- `removeWhenNeutralized` removes Balus immediately at the shared neutralization boundary and bans its identity from further sponsorship. Independent blanking suppresses this text; restoring it on an already neutralized Balus performs the mandatory removal. Its rotation uses the ordinary draw pipeline, including information disclosure and deck exhaustion.
- `controlledFleetMilitaryOnDefense` supplies Border World's live +1 Military only to controlled fleets of the specified printed race, while participating in a conflict targeting their controller/faction/cards or while the actual target of an attack. The two conditions do not double the grant. Existing attack context supplies the combat boundary; removal, blanking or control change ends the aura. Passive text survives source rotation and neutralization. The engine rechecks fleet damage when the contextual bonus disappears.
- `requireTargetCurrentAbility` checks Centauri Beta I's target's current zero Leadership, rather than printed Leadership. Enemy Centauri characters are valid. Its +3 grant yields Leadership 3 from that zero and uses the existing rotate-only sustained-action machinery. Sustain eligibility excludes this action's own grant when checking the zero requirement, while retaining other modifiers, entry-generation guards and ability-increase prohibitions.
- `requireAmbassadorSupporting` checks an actual current support commitment in an initiated conflict, with a live controlled non-neutralized ambassador. Immolan V fixes that ambassador as the recipient through `SustainedBoostSpec.actorAmbassador`; it cannot grant to a leader, opposing participant, departed ambassador or replacement entry. The completed grant lasts this turn if support later ends; renewal requires the current condition. Both rotation bonuses expose saved sustain/decline choices and never stack an extra grant on renewal.
- `halveEnhancementSponsorCost` halves enhancement sponsorship cost, rounded up, before flat discounts. Multiple half-cost texts do not repeatedly halve. Research Station applies afterward through the ordinary cost pipeline; ordinary character/fleet/location sponsorship is unaffected. Captured racial locations use the existing suppression policy; no new captured-text exemption is introduced.

Evidence: R1 *Psi Corps v1.3b*, 10 March 2000, location participation, sustained actions p11, and glossary “Double, etc.” / “You/Your” pp35–39; reviewed D01 modifier staging and C20/C22. [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Tolonius VII / Valarius, **1 March 1999**, PDF pp126/132, doubling and halving cancel to printed cost; Effect Halve, **16 February 1999**, PDF p35, half effects are noncumulative. The R1 simultaneous-modifier rule places multipliers before additive cost changes. No overriding named entry was found for the other four. Local RE published-card errata has no correction for these printings; Engine-only changes are excluded. Retrieved 19 October 2026.

Validation: **60 focused command, illegal timing/target/cost, capture, damage, source/recipient lifecycle, sustained-choice, saved continuation, and paired interaction tests + 6,219 five-layer enabled-card matrix cases + 129 combat, sustained-boost, enhancement-policy and owner-pool regressions = 6,408 passing tests across six files**. These location actions are not event plays; source teardown, end-of-turn expiry and explicit sustain decline cover their applicable ending semantics, with no invented event reversal. Existing public semantic actions provide all player choices; no browser walkthrough is claimed. Triage, owner coverage and blocked inventory regenerated: **486 enabled / 1,230 blocked / 13 overlay-linked**. Repository-wide typecheck retains baseline diagnostics; changed lines and new fixtures are audited separately.


### Unrest economy and victory policies — five owner printings

Enabled for `published-original-v1`: Afraid of the Dark (`owner:41`), Bureaucracy (`owner:177`), Domestic Concerns (`owner:394`), Guerillas (`owner:610`) and Test of Merit (`owner:1474`). Full-text triage guards map exactly these printings. Paparazzi remains blocked pending source-aware temporary-influence handling; it was not partially enabled.

- `shadowRequirementUnrestSurcharge` adds twice the paying faction's current unrest to playing a card with a typed Shadow mark requirement, including a mandatory Shadow purge. It reads the existing event/conflict/sponsorship/aftermath requirement descriptors, not Shadow references, depicted marks, marks granted, or requirements on a foreign target. Sponsorship and event quotes include the surcharge. Shared committed-play boundaries charge conflict declarations and actual aftermath/contingency plays; optional target selection itself does not pay. Promotion and effect-only ability use do not replay the card. An event's recorded actual payment includes the surcharge, so Not Meant to Be uses that amount plus its normal required-mark surcharge. Costs already paid are not retroactively repriced when unrest or the global source changes.
- `paidDrawCost` recalculates the ordinary three-influence purchase before each paid draw. Bureaucracy adds one for each completed group of four cards currently in its target faction's hand. Domestic Concerns applies unrest minus one to every player's paid draws and draws one card only when sponsored, through the ordinary draw pipeline. Successive purchases see the changed hand; saved buy choices recheck current price/affordability. Prices floor at zero. Free draws receive no extra cost. Global sources affect every faction, and the existing enhancement target continuation handles Bureaucracy's foreign-faction choice and source generation.
- `sponsorCostPerPlayer` computes Guerillas's sponsorship price from players still in the game, while its normalized printed cost remains undefined. The owner face/raw collection is unchanged. A guarded exact identity/name/text normalization records the dated R2 source in provenance; undefined cost remains distinct from zero and from the amount actually paid. Ordinary enhancement discounts still compose with the calculated sponsorship price. `globalPowerPenaltyUnrestMinusOne` subtracts each faction's own unrest minus one from its derived power, without changing Influence Rating or applied influence.
- `requiresConflictWinToCheckVictory` makes Test of Merit block the targeted player's whole victory check, including a ten-power Major Victory and the Babylon 5 route, until that player has a resolved initiator win this turn. Supporting another player's win, a lost/canceled conflict, and merely declaring a conflict do not qualify. A real win qualifies even if no influence reward was earned. Other players still compare against the blocked player's power; the block does not remove that player from the comparison.

All five use live continuous text: blanking or departure ends the modifier, while rotation/neutralization alone does not blank passive text (C20/C22). Faction-target effects continue to affect their chosen faction after source control changes. Global enhancements reject another copy already in play. These are sponsored enhancements, not reversible event plays; teardown, saved target choices, sponsorship-only triggers and actual paid-event reversal cover their applicable ending/reversal semantics. No browser walkthrough is claimed.

Evidence: local R1 *Psi Corps v1.3b*, 10 March 2000, influence/power and temporary influence pp7–8, paid draws/victory step pp14–15, sponsorship and undefined costs pp20/33, and glossary modifier staging; reviewed C04/C20/C22 and D01. [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Guerillas, **12 August 1999**, PDF p48, undefined cost for cost-referencing cards; Major Victory, **14 July 1999**, PDF pp68/133, a highest-power player blocked by Test of Merit does not let a lower-power player win instead. Existing enhancement target restrictions remain play-time restrictions; paid draw modifiers read live state. No overriding named entry was found for Afraid of the Dark, Bureaucracy or Domestic Concerns. Local RE published-card errata has no correction for these printings; Engine functional changes are excluded. Retrieved 19 October 2026.

Validation: **45 focused command, illegal cost/timing, successive purchase, foreign-faction, source lifecycle, snapshot/re-entry, requirement-versus-reference, conflict/aftermath payment, actual-cost reversal and victory cases + 6,363 five-layer matrix cases + 287 enhancement-policy, faction-cost, variable-payment, primitive and owner-pool regressions = 6,695 passing tests across seven files**. Newly sampled Shadow Base combinations also exercise correct handling of blanked bestowed marks and avoid duplicating printed marks as instance marks. Triage, owner coverage and blocked inventory regenerated: **491 enabled / 1,225 blocked / 13 overlay-linked**. Repository-wide typecheck retains baseline diagnostics; changed lines and new fixtures are audited separately.


### Aftermath state and historical participation — five owner printings

Enabled for `published-original-v1`: Crisis of Self (`owner:296`), Disenchantment (`owner:379`), First One Intervention (`owner:516`), With A Sacrifice (`owner:1697`) and Flashback (`owner:523`). Full-text triage guards select exactly these printings. Breaking News remains blocked pending a narrow interpretation of promotion followed by full damage removal on a neutralized recipient; no partial interpretation was enabled.

- Crisis of Self targets a non-ambassador participant character in the initiating faction, including a participating leader. A ready target rotates through the existing operation. `hostReadyDoublePrintedCostAndDiscard` adds twice the host's printed cost at the mandatory Ready boundary and discards the aftermath only after that payment actually readies the host. An unaffordable or undefined cost leaves it rotated with the aftermath attached; defined zero remains zero. Flat existing ready costs compose through the same cost pipeline. Blanking/removal ends the live surcharge; changing host control makes the current controller pay. No out-of-round paid-ready action is introduced. A second Crisis cannot attach to the same host, even if the first is blanked.
- Disenchantment targets a non-ambassador Inner Circle participant in the initiating faction, including a fleet leader, and demotes it to support. `skipNextReady` records an independent, generation-bound future Ready skip. The immediate aftermath's discard does not cancel that skip. It expires after the affected round, does not follow a new entry and reverses only its own ledger-owned skip. Eligible actions automatically sustain when the source cannot ready; this preserves the existing no-gap sustain rule rather than offering an invalid ready option.
- First One Intervention requires the Shadow War and no possessed Shadow/Vorlon marks in the playing faction. Its Participant play condition permits an otherwise eligible player who did not participate to play it on a qualifying fleet from any faction. The fleet must actually have supported a conflict with a typed Shadow/Vorlon initiation requirement. Opposing, attacking, leading or merely participating is insufficient. Per-conflict fleet support entries preserve earlier support this turn after cleanup, with generation checks preventing reuse after re-entry. Shared neutralization handles the fleet, its leaders and damage/history consequences.
- With A Sacrifice records actual Multiple-character neutralization for the relevant conflict at the shared neutralization boundary, including controller and entry generation at that time. That historical trigger survives the victim leaving play; old same-turn neutralization, an unrelated conflict, a Limited character or another player's victim does not substitute. The free promotion accepts a rotated, promotable supporting character with the whole word Lord or Lady in its title, not a granted trait or a substring such as Warlord. It preserves printed promotion prohibitions and excludes neutralized recipients. There is no sponsor rotation, payment, new entry or copied mark grant.
- Flashback requires a Babylon 4 conflict and consumes its Unique use when actually played, including if its optional result is declined. Its public serialized choice belongs to the conflict initiator. The initiator may select a non-Unique conflict from any discard pile; labels identify the owner, and the selected card returns to that owner's hand. Source and selected-entry generations are rechecked. Deferred retrieval is appended to the source aftermath's operation ledger; reversal is guarded by generation and the actual hand entry, is idempotent, and does not restore Unique usage. Existing optional-choice preferences remain honored.

New aftermath target continuations carry source/target generations and revalidate current targets before committing. Neutralization/support histories are typed optional snapshot fields; actual commitments now retain their entry generation. The new predicates supplement existing outcome, race, participation, mark accounting, target visibility and timing validation. Existing semantic target/list choices provide the player interactions; no browser walkthrough is claimed.

Evidence: specification participation, costs, effects, undo and snapshot sections; reviewed C07/C18/C20/C22/C30/C33; local R1 *Psi Corps v1.3b*, 10 March 2000, Ready/sustain pp10–11, aftermath target/play-condition rules pp18–19, promotion and neutralization pp20–21, undefined costs p33 and glossary “Attack during a conflict.” [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Crisis of Self, **12 July 1999**, PDF p27, payment only in Ready; Shal Mayan / Crisis, **14 December 1998**, PDF p109, Crisis takes priority over external readying; With A Sacrifice, **19 January 1999** and **30 November 1998**, PDF p139, rotated targets permitted and title-only Lord/Lady qualification; Sustain, **9 March 1999**, PDF p116, automatic sustain when the character/group cannot ready. No overriding named entry was found for Disenchantment, First One Intervention or Flashback. Local RE published-card errata has no correction for these printings; Engine-only changes are excluded. Retrieved 19 October 2026.

Validation: **46 focused command, illegal-target/timing, paid/zero/undefined Ready, source/recipient lifecycle, stored continuation, forced sustain, historical support/neutralization, actual attack, free promotion, title/trait, ownership, Unique and applicable reversal tests + 6,446 five-layer matrix cases + 200 primitive, sustained-boost, combat and owner-pool regressions = 6,692 passing tests across six files**. Triage, owner coverage and blocked inventory regenerated: **496 enabled / 1,220 blocked / 13 overlay-linked**. Repository-wide typecheck retains baseline diagnostics; changed lines and new fixtures are audited separately.


### Agenda economy and private cycling — five owner printings

Enabled for `published-original-v1`: Build Infrastructure (`owner:176`), Managed Growth (`owner:861`), Military Buildup (`owner:902`), Muster Support (`owner:951`) and Support of the Mighty (`owner:1430`). Name and complete normalized effective-text guards map exactly these five printings; raw faces remain unchanged.

- `AgendaBehavior.sponsorWithoutRotation` permits first entry without an Inner Circle character. Replacing an existing agenda still requires a ready, eligible Inner Circle sponsor. The shared sponsorship path now removes the old agenda from the game only after validation/payment, preserves Limited identity bans, and leaves exactly one agenda. A normal agenda cannot replace a Major agenda. Legal action labels state whether a character rotates; the old unconditional, potentially illegal agenda option is removed.
- Build Infrastructure's `characterEntryWithoutRotation` grants faction sponsorship and promotion of characters without an Inner Circle rotation. All influence, racial, identity, mark and recipient-readiness requirements remain authoritative. It does not appoint an individual character sponsor or acquire that character's special sponsorship permissions; Drakh entry remains excluded. Promotion changes rows without a new entry or on-sponsor trigger. Blanking, hiding, control change or departure ends the live permission.
- `fleetDiscountWhenNone` checks all controlled in-play fleets before sponsoring, including neutralized fleets. Military Buildup subtracts four only for fleet sponsorship, floors the final cost at zero, and becomes available again after the last fleet leaves. The incoming fleet does not count before entry.
- `characterDiscountAtMost` counts supporting and Inner Circle characters, including neutralized characters, before the paid action. Muster Support subtracts two from both sponsorship and promotion when there are at most four. A fourth-to-fifth character entry receives the discount; subsequent entries do not. Existing racial multipliers, promotion Inner Circle surcharges and other additive discounts compose through `factionCostDelta`.
- `sponsorCharacterAbilityThreshold` subtracts two from sponsorship of an ability-six character; hand cards use their face abilities, with no in-play modifier borrowed from the faction. It does not discount promotion. `powerPerReadyCharacterAbilityThreshold` evaluates every controlled ready character's current abilities through the shared modifier/damage pipeline. Support of the Mighty counts a qualifying character once, including one with several qualifying abilities; rotation, neutralization, damage, modifiers, control and source state update power live.
- Managed Growth's `cycleHandCard` exposes the ordinary semantic activate action and a serialized chooser-only list of hand cards. It saves source generation and each offered hand entry's generation/secret key. Final selection rechecks the active agenda, controller, readiness, current hand entry and ownership before rotating or moving anything. The chosen card becomes a fresh hidden bottom-deck entry, then the ordinary draw helper draws the top with new secret keys. With an empty deck the bottomed card is itself drawn. Opponents receive neither private choices nor the selected card identity. This is an agenda action, not an event: no event-reversal record is invented. Removing an economy source ends future discounts without retroactively refunding or charging completed actions.

Worksheet/evidence: specification §§8–10 sponsorship, promotion, agendas, modifiers and hidden information; reviewed C20/C27/C36 and D01; local R1 *Psi Corps v1.3b*, 10 March 2000, sponsorship/promotion pp15–16 and agendas pp16–17, plus glossary Ready/You/Your. [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: rotation-free agenda replacement **19 May 2000**, PDF p1; Build Infrastructure **20 February 2001**, **28 April 2000**, **12 April 1999**, PDF p15 (faction sponsorship, Drakh exclusion, no individual sponsor benefits); Support of the Mighty **8 March 1999**, PDF p116 (current abilities including bonuses and damage); Delenn (Promoter) / Muster Support **19 February 2000**, PDF p30 (discount included when determining promotion cost); agenda replacement **10 September 1999** / **5 January 2000**, PDF pp5/99 (removed from game, Multiple copies remain playable); agendas **4 February 1999**, PDF p5 (past discounts are not made up after agenda loss). No overriding named entry for Managed Growth or Military Buildup was found. Local RE published-card errata has no correction for these five; Engine-only changes are excluded. Retrieved 19 October 2026.

Validation: **44 focused command, illegal cost/recipient/timing, replacement, Major/Limited identity, live discount threshold, current-ability power, source lifecycle, private projection, stale-generation/hand-key and saved-continuation tests + 6,658 five-layer matrix cases + 184 sponsorship, promotion, rules and economy regressions = 6,886 passing tests across seven files**. Matrix type plans include characters, fleets, agendas and all hand-card types as applicable. Triage, owner coverage and blocked inventory regenerated: **501 enabled / 1,215 blocked / 13 overlay-linked**. Repository-wide typecheck retains baseline diagnostics; changed lines and new fixtures are audited separately. No browser walkthrough is claimed.


### Faction counts, ready-fleet power and conditional attack modifiers — five owner printings

Enabled for `published-original-v1`: Leading the Races (`owner:782`), Never Again (`owner:987`), Mister Welles (`owner:929`), Non-Aligned Fanatic (`owner:1012`) and "Mr. Jones" (`owner:946`). Exact name/full normalized effective-text guards map these five, preserving raw faces, Multiple identities and original racial restrictions.

- `characterDiscountPerAmbassadorMark` evaluates the current ambassador's possessed Destiny through the existing printed/attached/purged mark accounting. It reduces character sponsorship only, floors the final cost at zero, and does not borrow other faction members' marks or reduce promotion. Leading the Races' `powerPerInnerCircleRace` counts distinct represented character racial types in the Inner Circle, including Neutral and one Non-Aligned category regardless of species count. Rotation and neutralization do not remove racial representation; changing row/control or leaving does. Hidden or blanked agendas supply neither effect.
- `fleetMilitaryWhenControllerTargeted` grants Never Again's +2 Military to all controlled fleets while an active or resolving Military conflict targets their controller, faction or controlled card. The fleet need not participate; several qualifying conflicts do not stack the same source. It does not turn an untargeted conflict or an ordinary fleet attack into a faction-targeting conflict. `powerPerReadyFleetUnmodifiedAbove` counts ready, non-neutralized controlled fleets of any race with face Military greater than four, independent of damage, leadership and added ability modifiers. This is continuous agenda power, separate from permanent `powerBonus` and influence rating. The existing aura-loss neutralization recheck now includes this agenda, including after source departure.
- `countedAbilityModifiers` evaluates controlled character counts live, with optional row, race, exclusion and effective trait filters. Mister Welles gets +1 Diplomacy and Intrigue per Human Nightwatch Inner Circle character, and -3 Diplomacy per non-Human controlled character in either row. Neutral characters count as non-Human; fleets and foreign-controlled characters do not. Neutralized members still count, but a blanked Nightwatch trait does not. Positive modifiers honor ability-increase prohibitions. His own blanked text supplies no count effects; damage follows the ordinary final ability pipeline. Pump rechecks his damage threshold after roster changes.
- `sponsorMinRaceFactions` checks the actual active faction roster at sponsorship: Non-Aligned Fanatic needs at least two Non-Aligned factions. A character's cost-only "as if" faction-count bonus cannot create a faction. Ordinary cross-race cost and identity checks remain. `sponsorAtNormalCostIfIsa` lets an ISA member sponsor "Mr. Jones" at normal face cost, composing with faction cost changes. Human nonmembers retain ordinary sponsorship; other nonmembers retain the normal foreign-character cost.
- `attackModifiers` is a typed actual-exchange predicate over attack ability, opponent type/race and attacker/defender role. Non-Aligned Fanatic adds two damage only when he attacks a Non-Aligned character; it does not add return damage or affect fleets. "Mr. Jones" adds two damage and two damage resistance in Psi exchanges in either role. These change damage, not Psi or conflict contribution. Extra outgoing damage composes with Strife and resistance is applied after halving through the existing attack pipeline. Blanking suppresses these texts. Non-attack damage is unaffected. Existing simultaneous exchange, neutralization, first-strike and response boundaries remain authoritative.

Worksheet/evidence: specification §§7–10 participation, attack exchange, costs and agendas; reviewed C18/C20/C25/C27/C30/C37/C49 and D01; local R1 *Psi Corps v1.3b*, 10 March 2000, attack/participation pp18–21, character sponsorship and agenda rules pp15–17, Non-Aligned faction/species distinctions pp26–29 and glossary Ready/You/Your. [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Leading the Races **14 September 1999**, PDF p60, explicitly counts Neutral; Medical Assistance / Leading the Races **20 February 2000**, PDF p71, confirms treated-Inner-Circle membership (Medical Assistance remains blocked pending its own complete implementation); Never Again **3 September 1999**, PDF p78, counts fleets of every race. No overriding named entries were found for Mister Welles, Non-Aligned Fanatic or "Mr. Jones". Local RE published-card errata has no correction for these five; Engine-only changes are excluded. Retrieved 19 October 2026.

Validation: **38 focused legal command, illegal cost/entry, race/trait/row/control, current ambassador/attached mark, ready versus neutralized fleet, damage-threshold teardown, actual Psi/Intrigue attack, return damage, Strife/halving, source lifecycle and saved-state replay tests + 6,720 five-layer matrix cases + 122 combat, agenda economy, character timing and owner-pool regressions = 6,880 passing tests across six files**. Type samples cover affected characters/fleets/conflicts and compare Patrol Fleet with the agenda on/off within the same conflict context. These are passive effects and attack replacements/additions, not event plays; source teardown ends continuous benefits without refunding completed sponsorship or inventing event-reversal history. Triage, owner coverage and blocked inventory regenerated: **506 enabled / 1,210 blocked / 13 overlay-linked**. Repository-wide typecheck retains baseline diagnostics; new fixtures and changed lines are audited separately. No browser walkthrough is claimed.


### Temporary conflict policies and effect-text costs — five owner printings

Enabled for `published-original-v1`: Status Quo (`owner:1396`), Tense Situation (`owner:1467`), Insufficient Support (`owner:698`), Lockdown (`owner:817`) and Uncertain Times (`owner:1578`). Exact names and complete normalized effective-text guards map these five. Negotiation Deadline remains blocked pending a narrow ruling on already-committed Diplomacy versus further participation; no partial implementation is enabled.

- `ConflictPolicyKind` / `ConflictPolicyEffect` records typed policies with unique effect ID, source, affected seat/conflict and inclusive start/end turn. The `conflictPolicy` effect operation records its own reversible ledger entry. Policies survive event departure, serialize in snapshots, and expire at the shared end-of-turn boundary. Reversal removes only that operation's effect ID and is idempotent. Existing optional fields preserve compatibility with older snapshots.
- Status Quo uses the existing possessed-faction Vorlon requirement and printed four influence. A shared aftermath-target filter protects its player's controlled cards and faction against all players, including self-targeted aftermaths. Legality is rechecked before actual aftermath application. Existing attached aftermaths remain. Reviewed D02 supplies the faction default for aftermaths without an explicit target; the explicit discard-conflict retrieval operation used by Flashback does not target an in-play faction and remains permitted. Ordinary foreign targets remain selectable.
- Tense Situation's `effectTextCost` counts all in-play ready, non-neutralized Neutral characters across players at actual payment, excluding fleets and other card types. Its selected conflict gains a prohibition checked by shared participation legality, including attacks and subsequent leaders joining a participating fleet. Existing contributions remain; the effect does not discard or erase earlier participants. A pending target rejects a departed/re-entered source or canceled conflict without spending or creating a policy.
- Insufficient Support freezes `supportingParticipantCount` at the actual score boundary. Live support commitments count, including neutralized supporters and leaders of supporting fleets. Opposing/attacking entries do not substitute for support; departed or re-entered entries do not inherit the old commitment. Leader commitments retain `leadingFleetId` and generation at both fleet entry and later leader entry. Shared `gainInfluence` blocks only the initiator's gains tagged to that conflict when the frozen count is at most three. It does not change Won/Lost, reward margin, losses, other recipients' gains or unrelated influence. No gain operation is emitted, so a homeworld cannot offer a bonus based on a nonexistent gain. Removing/reversing the policy does not replay previously prevented effects.
- Lockdown counts current Intrigue conflicts for its five-per-conflict effect-text payment and adds five to Intrigue opposition totals this turn, including later conflicts. Other conflict types are unaffected. Multiple copies add independently. Multisided conflicts retain R1's non-opposable largest-side outcome rule; recording the extra opposition total does not create an opposing side or replace that rule.
- Uncertain Times adds two to Neutral-character sponsorship costs for every player through the end of the following turn. Its shared additive cost hook composes with racial/agenda/group modifiers and does not change promotion costs, event costs or non-Neutral sponsorship. Expiry removes future surcharges without changing completed payments.
- `eventEffectTextCost` supplies the same current payment quote and authoritative final cost. Tense Situation and Lockdown separately record ordinary/temporary influence used for their effect text, reusing the existing reversal refund machinery while preserving printed-cost and mark requirements. Generic saved event-target choices now carry source generation and reject a later hand entry.

Worksheet/evidence: specification costs, participation, aftermaths, ledger reversal and snapshots; reviewed D02, C18/C20/C22/C25/C33/C35/C37 and C49; local R1 *Psi Corps v1.3b*, 10 March 2000, participation/aftermath pp18–21, event duration p17 and glossary Won/non-opposable multisided conflicts p38. [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Insufficient Support **26 August 1999**, **20 August 1999**, **28 June 1999** and **10 August 1999**, PDF p54: no homeworld bonus without a conflict gain, Border Raid remains a valid target, neutralized participants count, and supporting fleet plus leader counts as two. R2 Conflicts / Contested **7 July 1999**, PDF p21, distinguishes departed participants; D02's reviewed faction-default ruling is dated **7 November 2000**. The existing effect-text refund rule follows Not Meant To Be **30 July 1999**. No overriding named entry was found for the other four. Local RE published-card errata has no correction for these five; Engine-only changes are excluded. Retrieved 19 October 2026.

Validation: **42 focused command, illegal cost/mark/target, target continuation, source/participant generation, paid and zero-cost play, neutralized leader counting, Border Raid, source departure, expiry, current/next turn, multisided opposition, faction protection, Flashback, snapshot and reversal tests + 6,818 five-layer matrix cases + 125 aftermath-state, turn-rule, combat and owner-pool regressions = 6,985 passing tests across six files**. Sampled type probes exercise characters, fleets, aftermaths and conflict types under the same policies. Triage, owner coverage and blocked inventory regenerated: **511 enabled / 1,205 blocked / 13 overlay-linked**. Repository-wide typecheck retains baseline diagnostics; changed lines and new fixtures are audited separately. No browser walkthrough is claimed.


### Attached protection, captured text and repair policies — five owner printings

Enabled for `published-original-v1`: Egyptian God of Frustration (`owner:431`), Exploitation (`owner:479`), The Badge & The Gloves (`owner:1476`), Triluminary (`owner:1562`) and Dwindling Resources (`owner:424`). Exact name/full normalized effective-text guards map these five, retaining original faces, marks, identities and racial restrictions.

- `attachTo: any-in-play` uses the existing serialized, generation-checked host choice for non-ambassador cards in either player's faction, including agenda and actual conflict-card instances. It excludes the source itself and hidden non-play zones. `protectHostFromOtherEvents` compares the event actor with the host's current controller. Generic event target lists, conflict-target lists and final event application honor protection; targeting a player/faction is distinct from targeting the representative ambassador/card. Egyptian God itself remains a legal Glitch target. Blanking, removal or host control changes update protection immediately; reversing a real Glitch restores it through the existing text-suppression ledger.
- `requireForeignRaceLocation` enforces Exploitation's controlled location of another actual race at attachment; Neutral/no-race and own-race locations do not qualify. `restoreCapturedLocationText` is derived at the common text-blanking boundary, overriding only capture suppression while an active attachment remains. Independent text suppression and blanking enhancements retain priority. No racial loyalty, original sponsorship, homeworld identity or entry trigger is rewritten. Losing/blanking Exploitation exposes the original capture suppression again; existing location policies such as Tolonius VII then lose their restored benefit.
- The Badge & The Gloves uses `requireHostTrait: Psi Corps` and existing bestowed printed-mark accounting to give its own Psi Corps host one Conspiracy Mark. `hostAttackResistPerInnerCircleTrait` derives resistance from the host faction's current Psi Cop Inner Circle characters, including neutralized members, with row/control/blanked-trait changes reflected live. It applies only in the attack resistance pipeline, after halving; ordinary damage bypasses it. Source departure removes the mark/resistance. Existing purge, blanking and restored-grant reconciliation remains shared.
- `requireHostAmbassadorRace` selects the current Minbari faction ambassador rather than an arbitrary Minbari character. Triluminary grants +2 Diplomacy plus bestowed Destiny/Vorlon marks. Racial enhancement cost validation now accepts an eligible Inner Circle sponsor of the printed race even in another faction, preserving the separate sponsor/host checks. Bestowed-mark attachment validation rejects opposing Shadow/Vorlon marks in the recipient faction (C38). `tensionCap` caps attempted Minbari-to-Human increases at four, composes with other tension policies, and never lowers an existing five on entry. The reverse direction is unaffected. Blanking/removal ends the cap. The existing mark-purge reconciliation restores the bestowed Destiny after the documented purge/blank/unblank sequence; Neroon is a valid recipient when he is the Minbari ambassador.
- `blockFleetRepair` supplies Dwindling Resources' faction target choice, initial fewer-than-three-location requirement, fleet repair prohibition and mandatory discard at three controlled locations loyal to the target's race. Initial eligibility counts all locations; the discard condition counts loyal ones, including neutralized locations. Blanking suppresses both the repair ban and discard text until restored. The ban is shared by normal repair actions, explicit repair operations, variable-influence repair, targeted repair events/abilities and led-fleet repair legality before payment. It does not prohibit location repair or non-repair damage removal such as Drazi War Fleet's Ready ability. Typed repair operations preserve the distinction without parsing prose at runtime.

Worksheet/evidence: specification sponsorship, attachment, capture, damage, tension, hidden information and snapshot sections; reviewed C20/C22/C24/C35/C37/C38/C49 and D01; local R1 *Psi Corps v1.3b*, 10 March 2000, racial enhancement sponsors/targets, capture suppression, repair/damage and glossary You/Your. [R2 dated rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Egyptian God **23 November 1999**, **24 March 1999**, **9 February 1999**, PDF pp35–36 (host controller, Glitch, conflict-card attachment, faction-target distinction); Exploitation **21 October 1999**, PDF p39 (racial/homeworld identity preserved); The Badge & The Gloves **23 August 1999**, PDF p121 (attack-only resistance); Triluminary **20 January 2000**, **14 January 2000**, **26 August 1999**, PDF p127 (Neroon, existing tension five, restored Destiny); Dwindling Resources **21 October 1999**, PDF p35 (all explicit repair effects, with Drazi War Fleet's non-repair exception). R2 Contact With Shadows/Vorlons, **13 April 1999**, PDF p24, prohibits sponsorship that directly or indirectly supplies an opposing elder mark. Local RE published-card errata has no correction for these five; Engine-only changes are excluded. Retrieved 19 October 2026.

Validation: **39 focused sponsorship, illegal cost/host, actual foreign sponsor, current ambassador, mark purge/restoration, captured-text benefit, independent blanking, targeted/faction/conflict event protection, host control, paid repair, automatic discard, saved-state replay, real Glitch reversal and named Drazi/Neroon tests + 6,916 five-layer matrix cases + 185 enhancement-policy, location-action, sponsorship-permission, owner-pool and combat regressions = 7,140 passing tests across seven files**. Type samples cover affected host types, events, characters, fleets and locations. These continuous enhancements do not invent event-reversal records; a reversed blanking event restores their live text through its own ledger. Shadow Base type sampling places unrelated counterparts in the other faction so a printed Vorlon mark does not create an illegal Shadow/Vorlon starting state. Triage, owner coverage and blocked inventory regenerated: **516 enabled / 1,200 blocked / 13 overlay-linked**. Repository-wide typecheck retains baseline diagnostics; changed lines and new fixtures are audited separately. No browser walkthrough is claimed.


## Character sponsor, trait and resolution policies — 20 October 2026

Enabled exactly five owner printings for `published-original-v1`: Delenn (Lennier) (`owner:344`, `character.delenn-lennier`), Lady Daggair (`owner:769`, `character.lady-daggair`), Londo Mollari (Diplomat) (`owner:818`, `character.londo-diplomat`), Londo Mollari (weapon) (`owner:820`, `character.londo-weapon`) and Pierce Macabee (`owner:1098`, `character.pierce-macabee`). Exact name and full normalized text guards preserve the supplied raw printings. Coverage moves from 516 enabled / 1200 blocked / 13 overlay-linked to **521 enabled / 1195 blocked / 13 overlay-linked**.

Worksheet / authoritative hooks:

- `sponsorNamedWithoutRotation` is a sponsor-specific permission and discount. Delenn can sponsor the exact character name Lennier at four less influence without rotating, including while already rotated. She must remain a controlled, non-neutralized Inner Circle character eligible to act this turn. Another sponsor pays its own ordinary price and rotates. The quote and payment use the selected sponsor; ordinary race costs and other discounts still compose. Ranger Lennier and promotions receive no benefit. Build Infrastructure retains both the named sponsor and faction options when their prices differ. Sponsor choices persist hand/sponsor generations and quoted costs, and reject changes before spending or entry. This is sponsorship, not replacement or free play. Lennier `owner:792` is used as recipient face data in fixtures and remains blocked for its separate damage-redirection behavior; this batch does not enable it.
- `countedAbilityModifiers.otherFaction` extends live character counts to foreign factions. Lady Daggair counts every effective Wife of Londo character in either row, including herself and neutralized characters, with positive own-faction and negative foreign-faction signs. Blanked traits, departed cards and fleets do not count. Blanking her text removes the modifiers. Control changes and source departure recalculate immediately; the existing state pump checks damage thresholds when a bonus disappears.
- `abilityPerBabylonInfluence` uses current effective Babylon 5 influence, including Upgraded Defenses, and completed pairs. Londo Diplomat gains no repeated permanent Diplomacy. Blanking suspends his bonus and mark prohibition; neutralization retains text but zeroes his abilities. `cannotGainMarks` guards direct grants, temporary grants, conversions, initiation grants, ambassador-bestowed marks, transferred replacement marks and attachment entry. His Shadow prohibition is personal: other controlled characters can gain Shadow marks. Marks legitimately gained while he was blank remain after his text returns. Conversion menus suppress forbidden choices and final execution rechecks them. Source links and reversal records are created only for actual grants.
- `onFirstWeaponGainStrife` runs at authoritative attachment entry. Londo gains a personal Strife mark only when acquiring a Weapon while he has none. A second Weapon or repeat attachment to the same host does not retrigger it. Losing the Weapon leaves the personal mark; acquiring a later first Weapon can trigger again. The Weapon's own printed mark is separate. Blanking suppresses the trigger and does not retroactively remove a gained mark.
- `doubleContributionWhileSupportingTraitAtResolution` follows reviewed D01: Pierce's current contribution, after ordinary modifiers and damage, doubles only in the Resolution Round when he supports the particular conflict initiated by a Nightwatch card. It composes with Convincing Words' existing resolution multiplier. It does not double printed values, attacks, damage thresholds, opposition, leader commitments or an unrelated conflict. `ConflictState.initiatingCardTraits` records the effective initiating card traits, including the actual source of `generateConflict`; that provenance survives source departure and JSON snapshots. Older snapshots without provenance retain the ordinary conflict-card trait fallback. No participant is created by the trait record.
- The Contact with Shadows interaction exposed an existing event ledger gap. Its existing behavior now enables `recordEffects`, so Not Meant To Be reverses actual Shadow influence and mark grants. A prohibited mark produces no mark-grant record, while other actual printed effects remain reversible. No extra printing is enabled by this repair.

Evidence chain: project specification sponsorship, abilities/modifiers, participation, marks, reversal and snapshot sections; reviewed **D01**, **C09/C13/C15/C18/C20/C22/C35/C37/C38/C49**; local R1 *Psi Corps v1.3b*, **10 March 2000**, character sponsorship, Resolution Step 1, marks, and glossary Ready / Rotate / Double, etc. D01 specifically rejects treating every multiplier as a universal printed-base multiplier: this batch uses the selected current-contribution interpretation. Local RE published-card errata contains no named correction for these five; Engine functional changes are excluded. Local indexed [R2 rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Delenn (Lennier), **7 September 1999**, PDF p30, replacement eligibility is unaffected by artwork; Londo Mollari, **27 January 1999**, PDF p65, only acquiring a Weapon while weaponless grants the additional mark, which survives losing the Weapon; Londo (Diplomat), **24 November 1999**, PDF p65, the Diplomacy bonus recalculates with Babylon 5 influence; Pierce Macabee, **29 February 2000**, PDF p88, includes Our Own People First, Information Control and self-contained conflicts generated by Nightwatch cards. No overriding named Lady Daggair entry was found. Inspected 20 October 2026; the previously recorded unavailable R3 mirror remains unchanged.

Validation: `phase4-character-policies.test.ts` supplies **43** legal, illegal, distinguishing, cost/entry-generation, serialized choice, next-action snapshot and applicable event-reversal fixtures. Matrix mechanism and stratified type probes include character, enhancement, event, conflict and agenda counterparts as appropriate. **6990 matrix + 43 focused + 307 relevant regression tests = 7340 passing tests across ten files**. Regressions cover modifiers, mark events, race/mark policies, scoped event reversal, agenda economy, faction stats and attached enhancement policies. `npm run triage:cards` regenerates triage, owner coverage and blocked inventory. The global typecheck retains existing baseline diagnostics; changed-line and new-fixture audit found zero diagnostics, and `git diff --check` passes. No browser walkthrough, commit, push or deployment is claimed.


## Unrest and conditional enhancement policies — 20 October 2026

Enabled exactly five previously blocked printings in `published-original-v1`: Government Hostility (`owner:597`, `enhancement.government-hostility`), Hacker (`owner:615`, `enhancement.hacker`), Ivory Towers (`owner:724`, `enhancement.ivory-towers`), Judgement by Success (`owner:740`, `enhancement.judgement-success`) and Prejudice Grows (`owner:1127`, `enhancement.prejudice-grows`). Whole normalized text/name guards preserve the raw text, artwork and printed marks. Owner coverage moves from **521 enabled / 1195 blocked / 13 overlay-linked** to **526 enabled / 1190 blocked / 13 overlay-linked**.

Worksheet and shared mechanisms:

- `targetFaction` reuses the public faction-enhancement choice, source generation checks and per-target duplicate restriction. Government Hostility, Judgement by Success and Prejudice Grows can target any active faction, including their sponsor's. These are continuing effects tied to the source, not one-shot event effects. Hacker uses the existing character host chooser, allowing foreign and neutralized characters and rejecting duplicate/hidden-zone hosts. Ivory Towers uses the existing global duplicate guard.
- `oppositionPerTargetUnrest` evaluates the target initiator's current unrest when scoring each conflict, independent of the enhancement controller and conflict ability. It supplies opposition rather than a participant; uncontested wars stay uncontested. Multisided conflicts retain their non-opposable largest-side result while recording the supplied opposition. `discardAtTargetUnrestAtMost` causes Government Hostility to discard at unrest one, including after another effect lowers unrest. Blanking suspends both clauses; unblanking resumes the discard condition. Source departure removes future opposition.
- `forbidOwnLocationRotationAtUnrest` gates the shared rotation primitive, action menus, activated-ability entry and resumed target choice, repair, participation and homeworld conflict-bonus actions. Ivory Towers blocks players at unrest three or more from rotating their own controlled locations; another actor's rotation is distinguished from the controller's action. It does not cancel an already rotated location's sustained state. The threshold is live for every faction, regardless of the global enhancement's controller. Sponsoring Ivory Towers draws one card through existing `onSponsored`; putting or returning it into play does not repeat that entry trigger. Rejection occurs before payment/rotation, including after serialization while a location target choice is pending.
- `unrestOnTargetConflictOutcome` changes the target initiator's unrest by minus one on a won conflict or plus one on a lost conflict. It uses the win result, not the reward-margin result or a helper's support. Canceled conflicts do not trigger it. `ConflictState.unrestOutcomeApplied` persists the once-per-resolution boundary across snapshots and reward choices. Both ordinary and multisided scoring use the hook, and unrest stays within 1–5. Existing unrest change history and dependent aftermath cleanup run for the actual change.
- `unrestOnTargetForeignCharacterSponsor` watches the actual sponsoring player in `finishSponsor`, separately from a different destination controller. Prejudice Grows adds one unrest for sponsoring a non-Neutral character loyal to another race. Own-race and Neutral characters do not trigger it; promotion, replacement, put-into-play and return-to-play do not count as sponsorship. Blanking/departure stops new triggers, while earlier unrest changes remain. Changes use the same bounded unrest/history pipeline.
- `hostAbilityWhenFactionTargeted` gives Hacker's host two Intrigue when the enhancement controller's faction, or a card that player controls, is targeted by an Intrigue conflict. R1 You/Your refers to the enhancement controller, even on a foreign character. Host participation is unnecessary. The bonus ends with blanking, source/host departure or the targeting context; the state pump rechecks damage thresholds after loss of the bonus.
- `hostMarkWhileParticipatingUsing` and shared `conditionalAttachedMarkTotal` grant Hacker's Strife only during actual generation-bound participation using effective Intrigue. A Psi source used as Intrigue qualifies; Intrigue used as Psi does not. All participation roles qualify, including attacks, without creating a new participant. The pictured Strife icon remains in raw data but is excluded from unconditional source/attachment mark totals for this descriptor, so the conditional mark is not doubled or made permanent. The possessed mark feeds attack damage, faction counts, visible marks and existing attached-mark purge/reconciliation. Purging stays effective while the source condition remains; the established blank/unblank reset restores the source-bestowed mark. Neutralized hosts keep marks through ordinary C20 behavior. JSON snapshots and Glitch/Not Meant To Be restore the live condition rather than manufacturing permanent mark tokens.

Evidence: specification §§5 (bounded unrest), 6.2–6.3 (abilities, source/effective ability and entry methods), 7.1–7.4 (roles, applied strength, attacks and neutralization), 8 (enhancement identity/lifecycle); reviewed D01 and C13/C16/C17/C18/C20/C22/C24/C35/C37/C49. Local R1 *Psi Corps v1.3b*, **10 March 2000**, Enhancement Cards (one identical enhancement per card/faction/global entity), sponsorship and Resolution rules, and glossary You/Your. Local RE has no named published-card correction for these five; Engine functional changes are excluded. Local indexed [R2 rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Participant, **31 August 1999**, PDF p87, explicitly distinguishes Government Hostility's applied opposition from participants and contested war; Pictures A Mark / Mark, **15 March 1999**, PDF pp1/69, distinguishes pictured marks from possessed cost resources. No overriding named entries were found for Hacker, Ivory Towers, Judgement by Success or Prejudice Grows. Inspected 20 October 2026.

Deferred candidate: Internal Disruptions (`owner:702`) remains blocked. Its **9 February 1999**, R2 PDF p54 ruling counts a fleet plus leader as two participants, but the inspected evidence does not settle simultaneous fleet/leader entry when the faction already has two participants. This batch adds no participation-limit policy or unsupported house interpretation.

Validation: `phase4-unrest-policies.test.ts` covers **59** legal/illegal sponsorship, source/target departure, blanking, targeting, live unrest, bounded outcomes, actual Strife attack damage, conditional mark purge/visibility, serialized faction/location choices, snapshots and real Glitch reversal cases. Stratified matrix probes cover characters, locations and conflicts. **7046 five-layer matrix + 59 focused + 265 relevant regressions = 7370 passing tests across ten files**, covering existing host/enhancement/character/conflict policies, owner-pool readiness, modifiers, ordinary combat and attachment combat. `npm run triage:cards` regenerates triage, owner coverage and blocked inventory. Global typecheck retains baseline diagnostics; changed-line and new-fixture audit found zero diagnostics, and `git diff --check` passes. No browser walkthrough, commit, push or deployment is claimed.


## Character rotation event payments — 20 October 2026

Enabled exactly five previously blocked owner printings in `published-original-v1`: Alien Scum (`owner:55`), Early Warning (`owner:426`), Redeemed (`owner:1216`), Secret Vorlon Aid (`owner:1296`) and Victory in My Grasp (`owner:1623`). Exact normalized text/name guards preserve printing identity, artwork, raw wording and printed marks. Coverage moves from **526 enabled / 1190 blocked / 13 overlay-linked** to **531 enabled / 1185 blocked / 13 overlay-linked**.

Worksheet and shared mechanisms:

- `rotateControlledCharacter` describes mandatory ready, controlled character payments with a live trait, possessed mark minimum or actual ambassador restriction. Mark requirements do not spend marks. Serialized payment/side choices retain source, target and payer entry generations, and final legality rechecks control, readiness, neutralization, traits and marks before charging influence or rotating. Single eligible payments use the existing mandatory-choice shortcut. Rotation remains a paid cost when Not Meant To Be reverses an event.
- Redeemed pays seven influence and rotates a controlled Destiny-marked character, then purges one Conspiracy Mark from the chosen character, including the payer. Missing target marks reject play. The existing mark ledger supplies exact reversal.
- `conflictStrength` stores independent identified strength adjustments on the initiated conflict, separately from participation. Secret Vorlon Aid rotates a character possessing at least two Vorlon Marks and chooses five support or opposition for an Intrigue conflict. Multisided conflicts permit support for a chosen active faction and prohibit opposition. Early Warning requires an opposable Intrigue conflict, snapshots current Vorlon influence as opposition, then applies the separate Vorlon influence gain. Existing initiation support adds to supplied strength instead of overwriting it. Canceled/declared/wrong-type conflicts fail before payment. Source departure does not remove an applied adjustment; reversal removes only that operation's identified adjustment and is idempotent. Snapshots retain side/amount; public `appliedStrength` observation exposes the same semantics to clients and computer players while face-down conflicts conceal them.
- `targetForeignRace` and `damagePerActorTension` implement Alien Scum's four-influence payment, controlled Nightwatch character rotation and target of another actual race. Own-race, Neutral and absent-race characters do not qualify; a controlled foreign-race character can qualify. Damage snapshots the actor's directed tension toward the target's race, uses ordinary non-attack damage and does not substitute unrest, reverse-direction tension or attack resistance. Existing damage ledger reversal is shared.
- `boostAllFleetsPerAmbassadorDestiny` snapshots the actual ambassador's possessed Destiny Marks when Victory in My Grasp is paid. All currently in-play fleets, across factions and including neutralized fleets, receive that Military bonus until end of turn through generation-bound ability effects. Later fleets and later mark changes do not change the snapshot. End-of-turn cleanup and event reversal remove the actual recorded bonuses.

Evidence: specification costs, character control/rotation, mark possession, applied strength, damage, duration, reversal and snapshots; reviewed D01 and C13/C15/C16/C17/C20/C22/C24/C35/C37/C49. Local R1 *Psi Corps v1.3b*, **10 March 2000**, sponsorship/control, marks, non-opposable multisided conflicts, instantaneous effects and end-of-turn modifiers. Local published errata has no named correction for these five; Engine-only functional changes are excluded. Local indexed [R2 rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Secret Vorlon Aid **19 March 1999**, PDF p104, prohibited use in any-player-supported conflicts; the later **13 April 1999** Support/Oppose ruling, PDF pp2/21 (`R2:p2:e5`, `R2:p21:e7`), explicitly reverses that restriction and permits support for a chosen player in Prey on the Weak. The later ruling governs this implementation. No overriding named entry was found for the other four. Inspected 20 October 2026.

Validation: `phase4-rotation-events.test.ts` supplies **53** legal, illegal, distinguishing, serialized payment/side continuation, source/target generation, next-action snapshot and actual Not Meant To Be reversal tests. Stratified matrix probes cover character, fleet and conflict counterparts, preserving sampled printed marks. **7114 five-layer matrix + 53 focused + 328 relevant regressions = 7495 passing tests across ten files**, covering unrest, character/conflict policies, race/mark restrictions, mark/scoped events, inspection/payment and owner readiness. `npm run triage:cards` regenerates triage, owner coverage and blocked inventory. Global typecheck retains baseline diagnostics; changed-line and new-fixture audit found zero diagnostics, and `git diff --check` passes. No browser walkthrough, commit, push or deployment is claimed.


## Printed and selected influence payments — 20 October 2026

Enabled exactly five previously blocked printings in `published-original-v1`: Eliminate Threats (`owner:436`, `event.eliminate-threats`), Forces Collide (`owner:544`, `event.forces-collide`), Expanded Network (`owner:471`, `event.expanded-network`), Emergency Military Aid (`owner:442`, `event.emergency-military-aid`) and Short Term Investment (`owner:1357`, `event.short-term-investment`). Whole normalized name/text guards preserve original printing text, artwork and marks. Coverage moves from **531 enabled / 1185 blocked / 13 overlay-linked** to **536 enabled / 1180 blocked / 13 overlay-linked**.

Worksheet and shared mechanisms:

- `targetPrintedCostPayment` quotes and rechecks a selected card's defined printed influence cost, multiplier, minimum and optional printed Vorlon-mark requirement. Eliminate Threats pays twice that cost with a minimum of four; Forces Collide requires three possessed faction Shadow Marks, pays the target cost plus its Vorlon requirement, and does not purge its required marks. Mark requirements are parsed into typed catalog metadata during normalization, separately from pictured marks. Exact zero-cost/name/full-text guards mark Shadow Tech Upgrade, Recalled and Forced Impairment as `undefinedInfluenceCost` for references without modifying their raw printed cost/text. Both menus and final payment reject undefined cost. Generic target continuations now retain the offered card generations as well as the source generation.
- `discardEnhancementReversibly` uses authoritative removal for the target and its attachments. Its ledger records only the fields and child zones changed by that removal. Reversal restores that operation's attachment/removal fields when the discarded entry and original host generation still qualify; unrelated later marks/damage are preserved. A departed host or retrieved/re-entered enhancement is not restored from stale history. This is a scoped operation reversal, not restoration of an earlier match or whole-card snapshot. Existing dependent ability checks and bestowed-mark reconciliation remain shared.
- `promoteOwnLoyalConspiracy` requires an own supporting character loyal to the actor's race with a possessed Conspiracy Mark and no effective promotion prohibition. Expanded Network accepts rotated or neutralized recipients, applies exactly their printed cost without ordinary promotion surcharges or discounts, and rotates no Inner Circle sponsor. `promoteReversibly` records the row change; reversal changes only that row, retaining later marks/rotation.
- `chooseInfluence` exposes an explicit public whole-number payment, including zero and incomplete groups. Pending amount and subsequent side choices serialize source/target generations and chosen payment. Final execution rechecks current funds and conflict legality before spending. Emergency Military Aid converts complete pairs into stored `conflictStrength` support/opposition for the chosen conflict, regardless of its usual ability; it creates no participant. Multisided conflicts allow support for a chosen faction and no opposition. Applied strength survives source departure; the existing identified strength ledger reverses only that contribution.
- `scheduleTemporaryInfluence` records Short Term Investment's complete groups of three as a next-turn allowance. It activates once at the start of that Ready round, contributes its full granted amount to that turn's initiative calculation, and does not alter influence rating or power. Payments consume expiring allowance before unrelated temporary influence; same-turn event refunds restore its remaining allowance. End-of-turn cleanup expires only the unspent remainder, so unrelated temporary influence is preserved. Public `scheduledInfluence` observation exposes turn/amount through the shared semantic API. Snapshot/replay retains activation and remaining amounts. Event reversal removes the identified grant.
- All five use the existing separate ordinary/temporary effect-text application ledger. Not Meant To Be refunds the actual effect-text payment; printed costs and mark requirements remain separately represented. The new cards' printed costs are zero, and legal zero-quantity plays remain explicit choices rather than unsupported no-ops.

Evidence: specification economy, promotion, ability/participation, continuation and reversal sections; reviewed C01/C13/C15/C16/C17/C20/C22/C24/C35/C37/C49 and D01. Local R1 *Psi Corps v1.3b*, **10 March 2000**, temporary influence p8 (allowance is not influence rating or power), promotion p20 and non-opposable multisided conflicts/glossary. Local RE has no named published correction for these five; Engine-only functional changes are excluded. Local indexed [R2 rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Eliminate Threats **9 April 2000**, p36 (`R2:p36:e5`), and No Cost Cards **22 January 1999**, p80 (`R2:p80:e5`); Expanded Network **9 April 2000**, **10 December 1999**, **25 August 1999**, p39 (`R2:p39:e4`–`e6`); Forces Collide **30 July 1999**, p44 (`R2:p44:e9`); Short Term Investment **28 July 1999**, p109 (`R2:p109:e11`), specifically including initiative. Applied support follows the previously documented **13 April 1999** multisided support ruling. No overriding named Emergency Military Aid entry was found. Inspected 20 October 2026.

Validation: `phase4-payment-events.test.ts` supplies **62** legal/illegal, exact/minimum/undefined cost, named exclusion, rotated/neutralized promotion, amount/side choice authorization, source/target generation, JSON continuation, next-action snapshot, public projection, real Not Meant To Be reversal, preserved later state, initiative, consumption/refund and expiry tests. Stratified matrix probes cover enhancements, characters and conflict types. **7159 matrix + 62 focused + 353 relevant regressions = 7574 passing tests across ten files**, covering rotation/scoped events, conflict/enhancement/economy policies, inspection, variable influence and owner readiness. An additional sponsorship-round run gives 33 passes and three Lyta quote-change failures; an isolated loader using the unchanged HEAD engine reproduces exactly the same three failures, without replacing any working file. The full selected run therefore reports 7607 passes and three proven baseline failures. The matrix also caught an accidental event-only check in the activated path; it was removed and the matrix rerun successfully. Global typecheck retains baseline diagnostics; added-line/new-fixture audit found zero diagnostics, and `git diff --check` passes. Triage, owner pool and blocked inventory are regenerated. No browser walkthrough, commit, push or deployment is claimed.

Deferred fleet candidates: the four Expeditionary Fleet printings and Drakh Raiders remain blocked and unchanged. R1 glossary p36 and R2 Expeditionary Fleet **15 May 2000**, p39 establish that its special attacks create no conflict participation and that restricted fleets may attack in return. The evidence inspected here does not settle the duration of that reciprocal permission, so this batch introduces no inferred lifetime policy.


## Fleet services, species discounts and source allowances — 20 October 2026

Enabled exactly five previously blocked printings in `published-original-v1`: Drakh Raiders (`owner:408`, `fleet.drakh-raiders`), Flying Fortress (`owner:527`, `fleet.flying-fortress`), Organic Technology (`owner:1047`, `enhancement.organic-technology`), Rag-Tag Fleet (`owner:1189`, `fleet.rag-tag`) and Paparazzi (`owner:1064`, `enhancement.paparazzi`). Whole normalized name/text guards preserve raw text, marks, costs, racial/type boxes and artwork. Coverage moves from **536 enabled / 1180 blocked / 13 overlay-linked** to **541 enabled / 1175 blocked / 13 overlay-linked**.

Worksheet and shared mechanisms:

- `requireReadyLowerMilitaryTarget` adds Drakh Raiders' foreign, ready fleet target check at menu generation and resumed activation, using current Military after damage/modifiers. Equal/higher Military, own fleets, neutralized or rotated targets fail before the source rotates. The existing rotation-for-no-effect and ordinary non-attack damage operations rotate the target and inflict one damage; this creates neither an attack nor a conflict participant and bypasses attack-only resistance. Source and target generations are checked through the existing serialized activated-target continuation.
- `freeSmallDrakhRepair` exposes a distinct semantic action naming the repaired fleet and granting source. Flying Fortress must be controlled, in play, unblanked, unneutralized and have no normal or severe damage; it need not be ready. The acting Drakh fleet must be controlled, ready, non-neutralized and eligible to rotate this turn, with printed Military (including printed-ability changes) at most five. Current Military bonuses do not raise that printed threshold. The fleet rotates to repair up to two normal damage for free. All shared repair prohibitions, per-turn limits and fully-repaired aftermath cleanup apply; severe damage is not healed. Ordinary paid repair remains separately available.
- `repairPerBaseMilitary` evaluates the existing derived ability pipeline with cards readied, characters fully healed, and no ongoing conflict/leadership actions. It includes attached Military modifiers, excludes damage and bonuses requiring a source to remain rotated, and uses complete groups of five and two normal damage per group. Organic Technology rotates the enhancement, not the recipient, and targets a controlled Drakh or Shadow fleet of the enhanced faction. Ready or rotated non-neutralized damaged recipients qualify. `targetFactionRace` and `requireSponsorRace` enforce its supplied Drakh Faction subtype: a Drakh character sponsors it onto a Drakh faction, including another Drakh faction, with duplicate exclusion per enhanced faction rather than globally. Its controller uses the activation; `targetEnhancedFactionFleet` applies the R1 You/Your beneficiary exception to recipient control. Repair limits/prohibitions and target generations are shared with the fleet repair path. The common repair effect now clamps its actual removal to the remaining per-turn repair allowance.
- `discountPerInnerCircleSpecies` counts distinct species represented by controlled Non-Aligned Inner Circle characters. Rag-Tag Fleet reduces its sponsorship price by one per complete pair; duplicate representatives, supporting characters, characters of other races and other factions do not add species. Neutralized Inner Circle characters retain their species. This is a current sponsorship quote, not a permanent printed-cost change or promotion discount, and the existing quote continuation rechecks payment.
- `hostMarks` supplies Paparazzi's explicit source-bestowed Doom without altering its raw empty pictured-mark data. It composes with existing host Intrigue bonuses, mark visibility/faction totals, purging and source blank/departure teardown. A neutralized host retains the mark. The established bestowed-mark purge/blank/unblank reconciliation remains shared.
- `additionalInfluencePerTurn` extends the serialized temporary-allowance bookkeeping introduced in the prior batch. Paparazzi grants one usable allowance immediately while active and once in each later turn. Under R1 You/Your, it belongs to the enhanced character's faction, including a foreign host, rather than to the enhancement sponsor. Spending records the remaining amount; blanking or departure suspends/removes only unused allowance, and unblanking does not refresh spent influence. Host-control changes move the unused source allowance to its new beneficiary; source-control changes do not override a foreign host's beneficiary. Ordinary influence rating and power are unchanged; only the separately sourced Short Term Investment grant affects initiative. Existing payment/refund and end-of-turn expiry handle source allowances without consuming unrelated temporary influence. Source identity/generation, turn, remaining amount and suspension survive snapshots.

Evidence: specification sponsorship, printed/current/base abilities, normal/severe damage, repair, source-dependent effects, temporary influence and snapshots; reviewed D01 and C13/C15/C16/C17/C20/C22/C24/C35/C37/C38/C49. Local R1 *Psi Corps v1.3b*, **10 March 2000**, Enhancement Cards (racial sponsor/target restrictions and duplicate entities), Repair a Fleet or Location (normal damage only), Non-Aligned Worlds (species is distinct from race), temporary influence p8, and glossary You/Your pp38–39 (foreign enhancement beneficiary). Local RE contains no named published correction for these five; Engine functional changes are excluded. Local indexed [R2 rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: United Fleets **23 November 1999**, p42 (`R2:p42:e5`), and **24 November 1999**, pp103/124 (`R2:p103:e7`, `R2:p124:e7`), explicitly distinguish Rag-Tag's Non-Aligned race from its absent species; this batch does not manufacture a species for that fleet. No overriding named entry was found for the other four. Inspected 20 October 2026.

Validation: `phase4-fleet-services.test.ts` supplies **62** legal/illegal actions, current-versus-printed/base values, foreign/racial faction targeting, source/target/control/generation changes, serialized target choices, next-action JSON replay, Dwindling Resources and Catastrophic Damage interactions, source-bestowed mark purge, allowance spending/blanking/beneficiary changes, public observations and real Glitch/Not Meant To Be reversal tests. These continuing/activated cards do not manufacture event-play reversal eligibility. Stratified type probes sample fleets and characters. **7215 five-layer matrix + 62 focused + 425 relevant regressions = 7702 passing tests across eleven files**, covering prior payment events, variable influence, enhancement/economy policies, Security Fleets, fleet aid, race/mark accounting, attachment combat and owner readiness. Triage, owner pool and blocked inventory are regenerated. Global typecheck retains baseline diagnostics; changed-line and new-fixture audit found zero diagnostics, and `git diff --check` passes. No browser walkthrough, commit, push or deployment is claimed.


## Paid deck cycles and concealed hand replacement — 20 October 2026

Enabled exactly five previously blocked printings in `published-original-v1`: Chaos Reigns (`owner:228`, `event.chaos-reigns`), Different Perspectives (`owner:361`, `event.different-perspectives`), For the Future (`owner:534`, `event.for-the-future`), Search for Direction (`owner:1282`, `event.search-for-direction`) and You Do Not Understand (`owner:1715`, `event.you-do-not-understand`). Whole normalized name/text guards preserve the supplied raw printings, costs, marks and artwork. Coverage moves from **541 enabled / 1175 blocked / 13 overlay-linked** to **546 enabled / 1170 blocked / 13 overlay-linked**.

Worksheet and shared mechanisms:

- `chooseInfluence` adds three typed paid modes. Different Perspectives applies the chosen influence, draws that many main-deck cards, then privately chooses exactly that many cards from the entire remaining hand to return and shuffle. The event itself is excluded. `requireActorRace` enforces its Non-Aligned faction restriction, and the available main-deck size caps the draw/payment so the effect cannot enlarge the original deck via a failed draw. For the Future only offers affordable even payments with enough other hand cards, returning half that number. Search for Direction applies the chosen payment, publicly reveals that many top main-deck cards, takes all revealed agendas into hand and shuffles the remaining deck. Revealing/taking agendas is not sponsorship or an agenda's in-play reveal trigger. No Crusade pile is consulted.
- `paidDeckCycle`, `concealInDeck` and `shuffleOwnedDeck` share authoritative zone movement, explicit main-deck order, deterministic private randomness and fresh opaque references. A played event never shuffles into its own deck. Returning cards permits all card types and distinct copies of the same printing. The private `cycle-hand-return` continuation stores exact count and offered hand card IDs, keys and generations; wrong quantities, duplicates, wrong chooser and stale zone/key/generation answers reject before moving any cards. The chosen amount and continuation serialize without closures. Legitimate zero quantities still resolve the printed shuffle.
- `refreshShadowHands` implements Chaos Reigns' printed one influence and two possessed faction Shadow Marks. The actor first shuffles their other hand cards into their main deck and draws cards equal to their own current Shadow Marks. Each other active marked faction gets its own optional accept/decline decision, drawing according to its own marks if accepted. Unmarked factions are skipped; losing eligibility before accepting rejects the stale use. The queue and source identity persist across optional choices. A required multi-draw shortfall invokes the R1 single Inner Circle discard for being unable to draw at least one required card, or deck-exhaustion forfeit if no non-ambassador Inner Circle character is available. It never automatically recycles discards. A sacrifice choice resumes the remaining optional queue without making it another player's action.
- `blindDiscardToDeck` requires the Vorlon Mark and two available discard candidates for You Do Not Understand, shuffles the whole owned discard pile, then places two randomly selected cards on the main deck's bottom without inspecting or naming them. Existing deck order is preserved ahead of those cards. The shuffled remaining discard-pile order follows the repository's ordered-instance discard convention and survives JSON snapshots. These cycle events become the newest event discard after their effects begin/resolve, so the played event is not incorrectly placed below the shuffled old pile; a later compulsory sacrifice similarly becomes a new discard.
- All five carry explicit irreversible-effect reasons. Drawing/private information, public reveal and shuffling do not manufacture a reversal record; actual Not Meant To Be commands reject these plays under the shared eligibility gate. Search for Direction's public log records all revealed identities, while return selections, unknown hand identities and deck order remain absent from other seats, spectator observations and public replay. Existing preference-controlled optional declines are honored. The same semantic list/multi-selection API serves canvas clients and future computer players.

Evidence: specification economy, required/optional draws and deck exhaustion, hidden zones, main deck versus Crusade pile, replay and REV01/REV03; reviewed C13/C16/C17/C22/C35/C37/C39/C40 and D05. Local R1 *Psi Corps v1.3b*, **10 March 2000**, Draw Free Card (empty required draw costs one non-ambassador Inner Circle character or forfeiture), Non-Aligned Worlds and deck/shuffle rules. Local RE contains no named published correction for these five; Engine functional changes are excluded. Local indexed [R2 rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 17 July 2001: Different Perspectives **3 July 2000**, p31 (`R2:p31:e5`), prohibits ending with a larger deck, and **14 May 2000**, p31 (`R2:p31:e6`), restricts it to Non-Aligned factions; You Do Not Understand **27 August 1999**, p140 (`R2:p140:e5`), expressly prohibits Not Meant To Be reversal. No overriding named entry was found for the other three. Inspected 20 October 2026.

Validation: `phase4-deck-cycles.test.ts` supplies **55** legal/illegal, race/mark/cost/count, played-card exclusion, old/new hand selection, stale source/card/key/generation, wrong chooser, odd/zero quantity, public reveal, optional accept/decline, independent faction counts, required-draw sacrifice/forfeit, discard-bottom ordering, exact pending-state JSON replay, actual reversal rejection, spectator/public replay privacy and paired hidden-state observation tests. The paired states differ only in private hand identity; their counterparty observations are identical. Stratified type probes cover all ten card types in hand/deck/discard operations. **7535 five-layer matrix + 55 focused + 279 relevant regressions = 7869 passing tests across nine files**, covering prior payment events, hand pressure, inspection, variable influence, filtered searches, Crusade boundaries and owner readiness. Triage, owner pool and blocked inventory are regenerated. Global typecheck retains baseline diagnostics; added-line/new-fixture audit found zero diagnostics, and `git diff --check` passes. No browser walkthrough, network race simulation, commit, push or deployment is claimed.


## Current-ability control and species rotation — 20 October 2026

Enabled exactly five formerly blocked owner printings in `published-original-v1`: Hyach Matriarch (`owner:667`, `character.hyach-matriarch`), Movekk (`owner:943`, `character.movekk`), She'lah (`owner:1350`, `character.shelah`), Psychic Blunder (`owner:1160`, `event.psychic-blunder`) and Religious Festival (`owner:1225`, `event.religious-festival`). Whole-name/effective-text mapping guards preserve raw printing text, pictured marks, costs, race/type and artwork. Coverage moves from **546 enabled / 1170 blocked / 13 overlay-linked** to **551 enabled / 1165 blocked / 13 overlay-linked**.

Behavior worksheet and shared hooks:

- `currentAbilityTarget` compares the source's current ability to the target's current highest ability, using all five ability slots, ordinary damage and modifiers. Strict equality fails. Hyach requires a ready character other than a faction ambassador; Movekk permits Shadow-race characters or fleets, including foreign or own cards, and does not confuse Shadow marks with Shadow race. Target/type/race and source usability are checked in legal menus and again at the serialized target choice. Source and target generations use the existing authoritative activation continuation. Rotation uses the normal rotation pipeline, creates no attack or participation, and does not become undone merely because either ability changes or the source leaves afterward.
- `snapshotAbilityPenalty` records She'lah's current Diplomacy and Intrigue independently at activation. Its `family` prevents cumulative penalties on one recipient while permitting subsequent activations on other characters. The explicit end-of-turn modifiers persist after the source leaves or is blanked, clear on target departure, and cannot be sustained as an ability boost. Ability losses pass through the usual neutralization check and do not manufacture damage tokens.
- `setCurrentAbility` implements Psychic Blunder for a ready teep, identified by positive Psi if fully healed (including acquired Psi). It spends the printed one influence and changes current Psi to one without changing the printed value or damage. A typed `afterModifiers` offset applies after already-present modifiers and their lower bound, so an attached bonus cannot defeat the reset. Later bonuses add from one; later healing still removes the ordinary damage penalty. Existing continuous-effect records support scoped Not Meant To Be reversal and turn expiry, including source departure and target-generation checks. Post-modifier offsets are excluded from the generic acquired-Psi summation to avoid double counting.
- Religious Festival spends six influence and offers an explicit public Non-Aligned species choice; major racial names are excluded. `isSpeciesMember` uses normalized species, bold designations and title designations on Non-Aligned cards, including title-only Pak'ma'ra Lurkers and species-designated fleets, locations and groups. Neutral Disaffected cards are excluded. The supported species list includes all owner-pool designations and normalized species contributed by the catalog. Ready members across all factions rotate through the common pipeline; already-rotated and neutralized members do not rotate again. The species-wide effect targets the species rather than separately targeting each recipient.
- `forcedRotation` records each rotation Religious Festival actually caused. All ordinary action costs and effect rotations share `markRotated` to update the rotation identity without changing their existing trigger semantics. A monotonically identified `rotationSequence`, entry generation and effect turn prevent reversal from readying a replacement or undoing a later rotation. Preexisting rotations are never recorded or undone. No match-state snapshot is used for reversal. All new decisions use the existing semantic target API and serialize without closures; observations expose normal effective abilities and rotation state.

Evidence: specification terminology/ability layers, original D01 contextual modifier policy, C22 same-turn neutralization prohibition and C35 generation/departure semantics. Local R1 *Psi Corps v1.3b*, **10 March 2000**, glossary Ready and Teep/Telepath (pp37–38), Non-Aligned Worlds and boldface designations. Local RE has no named published correction for these printings; Engine-only functional changes are excluded. Local indexed R2, compiled 17 July 2001: Hyach Matriarch **26 August 1999**, `R2:p52:e5/e6`, explicitly includes enhancements and damage at rotation and rejects later ability changes undoing rotation; She'lah **23 December 1999**, `R2:p109:e5`, fixes penalty at activation, and **22 December 1999**, `R2:p109:e6`, allows different recipients but no cumulative single-recipient effect; Religious Festival **15 December 1999**, `R2:p98:e1`, includes title species and excludes Disaffected, **24 September 1999**, `R2:p98:e2`, includes fleets/locations/groups, and **13 September 1999**, `R2:p98:e3`, distinguishes Non-Aligned species from major races. No named R2 override was found for Psychic Blunder or Movekk. The R3 remote endpoint remained unavailable; no new remote erratum is claimed. Inspected 20 October 2026.

Validation: `ability-control-fixtures.ts` and `phase4-ability-control.test.ts` provide **58** command, illegal-neighbor, strict equality, current-versus-printed, damage, ambassador, race-versus-mark, source blanking/neutralization/departure, fixed/noncumulative penalties, acquired Psi, existing/later bonus, expiry, target generation, species/type/title, actual reversal and exact pending/settled JSON replay cases. Matrix mechanism and stratified type probes execute these behaviors; species rotation declares all potentially species-designated card types. **7687 five-layer matrix + 58 focused + 363 relevant regressions = 8108 passing tests across nine files**. Regressions cover sustained boosts, generic primitives, combat, rotation events, scoped reversal, fleet services and owner readiness. Triage, owner coverage and blocked inventory regenerated. Global typecheck retains baseline diagnostics; the final added-line/new-fixture audit reports zero diagnostics, and `git diff --check` passes. No browser walkthrough, commit, push or deployment is claimed.


## Conflict margins, marks and live target scoring — 20 October 2026

Enabled exactly five additional blocked owner printings in `published-original-v1`: Affirmation of Power (`owner:39`, `conflict.affirmation-of-power`), Extermination (`owner:484`, `conflict.extermination`), Fate Calls (`owner:500`, `conflict.fate-calls`), Sabotage (`owner:1266`, `conflict.sabotage`) and Unpopular Goals (`owner:1600`, `conflict.unpopular-goals`). Complete name/effective-text guards preserve the raw printing text, marks, costs, race/type and artwork. This batch moves coverage from **551 enabled / 1165 blocked / 13 overlay-linked** to **556 enabled / 1160 blocked / 13 overlay-linked**; the preceding ability-control batch remains intact.

Worksheet and shared behavior:

- All five use the normal conflict declaration, live scoring, outcome and aftermath pipeline. `winMarginOps` adds typed reward operations at an explicit successful-margin threshold without conflating winning with the threshold for an additional reward. Affirmation grants one ordinary influence to the initiator and one to Babylon 5, adds one of each at margin ten, and loses one of each on failure (including a tie). `loseBabylonInfluence` records the actual bounded loss. Unpopular Goals' additional initiator influence uses the same threshold hook.
- `addMarksPerOutcomeMargin` grants the base mark plus one for each full ten points of absolute success/failure margin, using the recorded outcome totals. Fate Calls targets a controlled in-play character, including an Inner Circle or neutralized character. Success grants Destiny and failure grants Doom; a tie grants the base Doom mark. Mark additions use existing compatibility/prohibition and operation-ledger handling.
- `automaticSupportMarks` adds current possessed faction Shadow Marks and current target Doom Marks to Extermination's support at resolution. This does not rotate or create participants and can make an otherwise participant-free conflict succeed. `neutralizeWithSevereFromMarks` snapshots those current counts before its consequence, then uses the existing neutralization and explicit severe-damage operations. The additional severe damage applies even when the target was already neutralized; it is not normal damage, an attack, or an excess-damage calculation.
- `addTargetCurrentMilitaryToOpposition` reads Sabotage's original target fleet at resolution, including current bonuses, ordinary damage and neutralization. Automatic opposition does not make the fleet a participant or make a conflict contested. On success, the existing non-attack damage-by-win-margin primitive applies ordinary damage and the standard neutralization/excess-severe pipeline. An already neutralized fleet supplies zero Military and ignores additional normal damage per R1; it does not convert that damage to severe damage. The foreign-controller requirement applies when declaring, not continuously afterward.
- Unpopular Goals requires a target faction with a revealed Major Agenda at declaration. It may target the initiator. Its successful reward applies the target's bounded influence loss and grants ordinary influence to every other active faction of the target's current race, including a same-race initiator. `gainInfluenceOtherFactionsOfTargetRace` uses normal conflict-linked influence records. Losing the agenda after declaration does not cancel this faction-targeted reward.
- `validateTargetEntries`, shared target legality and serialized source/target generations protect these new character/fleet/faction target choices. Legal menus omit declarations with no qualifying target; the final choice rechecks type, controller, Major Agenda and entry before adding the conflict. `targetCardGeneration` binds later card-targeted scoring and rewards to the original in-play entry. A departed target contributes no target-based automatic strength and receives no old reward if it returns. Target-control changes after a valid declaration do not manufacture a new entry. No new hidden-information decision is introduced.
- These are conflict cards, so Not Meant To Be cannot reverse them as event plays. Ordinary influence gains remain independently reversible through the existing gain ledger; reversing one such gain does not undo Babylon's gain or another printed consequence. No snapshot rollback is used.

Evidence: local R1 *Psi Corps v1.3b*, **10 March 2000**, conflict resolution (p13; current support must strictly exceed opposition), supporting/opposing and attacks (pp20–21), neutralization and severe damage (pp21–22; normal damage to an already neutralized card has no further effect), marks and influence floors. Reviewed C13 live contributions, C22 neutralization, C24 non-attack damage and C35 entry/departure semantics apply. The local RE contains no named published correction for these five; Engine functional changes remain excluded. Indexed R2, compiled 17 July 2001, **Extermination 26 July 1999**, `R2:p40:e2`, expressly preserves its additional severe damage on an already neutralized target. No named R2 override was found for the other four. R3 was unavailable earlier in this chat; this batch claims no fresh remote-erratum verification. Inspected 20 October 2026.

Validation: `margin-outcome-fixtures.ts` and `phase4-margin-outcomes.test.ts` supply **73** legal/illegal, tie/failure and threshold-boundary, current marks/Military, automatic-strength-versus-participation, no-participant success, neutralization/severe damage, source/target entry, control change, exact pending/settled JSON continuation, Major Agenda qualification, multiple same-race recipients, self-target, influence floors and reversal cases. Five cases resolve through normal action-round passes. The changed stratified sample also exposed an old Homeworld test helper that omitted agenda targets for Diplomatic Intrusion; the fixture now supplies a legal agenda, with five named regressions asserting its real blanking result and the absence of a Homeworld influence trigger. **7773 five-layer matrix + 73 focused + 373 relevant regressions = 8219 passing checks across nine files**. Regressions cover primitives, combat, conflict policies, scoped reversals, prior ability-control work, Homeworlds and owner readiness. Triage, owner coverage and blocked inventory regenerated; raw-field and exact-five delta audits pass. Global typecheck retains baseline diagnostics; the final changed-line/new-fixture audit reports zero diagnostics, and `git diff --check` passes. No browser walkthrough, commit, push or deployment is claimed.


## Source economy, global character modifiers and accumulated sponsorship — 20 October 2026

Enabled exactly five previously blocked owner printings in `published-original-v1`: Marcus Cole (`owner:866`, `character.marcus-cole`), Londo's Wives (`owner:821`, `group.londos-wives`), Followers of G'Quan (`owner:530`, `group.followers-of-gquan`), Espers (`owner:459`, `group.espers`) and Conquered Holding (`owner:265`, `location.conquered-holding`). Complete name/effective-text guards preserve raw printing text, marks, costs, race/type, images and distinct printings. Coverage moves from **556 enabled / 1160 blocked / 13 overlay-linked** to **561 enabled / 1155 blocked / 13 overlay-linked**.

Behavior worksheet and shared hooks:

- `sponsorBaseCostForRaces` changes Marcus's sponsorship basis to seven for Human/Minbari factions before other reductions. It neither changes the printed eleven nor the normal promotion formula. `sponsorGroupTraitDiscount` reduces Ranger-group sponsorship by two while Marcus is controlled, including while neutralized, but not after text blanking, departure or transfer away. It grants no discount to Ranger characters, non-Ranger groups or promotion and does not waive racial/mark restrictions.
- `sponsorByTraitDiscount` gives a ready Inner Circle Wife of Londo the seven-point reduction when she sponsors this group. Existing source-specific sponsor menus retain both that route and a normal-price sponsor; the Wife still rotates. The final choice rechecks sponsor generation/readiness and cost. `countedCharacterAuras` counts all in-play Wife-of-Londo characters across factions, including neutralized Wives. Every version of Londo Mollari gets one less in each character ability per Wife; each Wife gets one more per Wife in her nonzero abilities. The reviewed recipient-name family includes Londo, Lord, Prime Minister and both Emperor names/printings, and excludes Carn Mollari. Nonzero eligibility is evaluated before damage and without this aura's own contribution, while including other existing modifiers; it does not manufacture an absent ability. These are live modifiers rather than printed-value mutations.
- `opposingCharacterBonusAgainstMarkedSupporter` adds Followers' one point to the ability a Narn character is actually using to oppose a conflict while any character with possessed Shadow Marks supports that conflict. A fleet, leader, attacker or opposing character does not substitute for a supporting character. The effect is global, not limited to the group's faction. `characterMarkCount` mirrors existing possessed-mark accounting, including pictured-versus-possessed, source-bestowed, conditional, temporary and purged grants; a purged grant cannot keep the condition active. The bonus affects ordinary ability/attack calculations and contribution; half-ability conversion applies the contextual point after halving and before resolution doubling. Nowhere But Down still blocks the increase. `discardIfControllerHasMark` removes the group when its controller has Shadow Marks, using the ordinary pump and current faction-mark accounting; text blanking suspends that condition.
- `psiPerMarkAura` gives every Drakh character one Psi for each of that character's possessed Shadow Marks, and independently gives the additional three Psi for the Drakh Ambassador designation (not merely faction-ambassador office). It applies across factions. `readyDamageOtherRaceWithBasePsi` snapshots affected characters at the mandatory Ready boundary and applies four ordinary, non-attack damage to the group's controller's non-Drakh characters whose base Psi is positive. The shared `restingAbility` helper uses all cards ready and characters fully healed, preserves applicable attached/static bonuses, and removes participation/leadership context; it excludes an ability existing only while another source stays rotated. Current damage reducing Psi to zero does not make a base teep exempt. Normal neutralization/excess severe damage rules apply, and already-neutralized cards do not take further normal damage.
- Conquered Holding uses the normal location participation restriction and authoritative rotation action. `usableTextWhileCaptured` lifts inherent capture suppression for its printed ability, preserving independent timed/attached blanking and other prohibitions. `bankSponsorshipDiscount` accumulates a public faction-owned reduction until the next sponsorship, including across turns and after the source leaves. The common cost wrapper displays the reduction and preserves illegal/undefined costs and the zero floor. Ordinary, special Drakh and Doctor Sheridan sponsorship apply the reduction; `enterPlay` consumes the payer's bank for every actual sponsorship, including free sponsorship, while put-into-play and promotion leave it alone. A sponsor into another faction consumes the sponsoring player's bank, not the recipient's. A zero-cost sponsorship consumes the accumulated bank without leaving a permanent discount. The existing legacy discount field is left separate.
- `bankedSponsorshipDiscount` is optional saved state and an optional public observation field, available to both seats and spectators when nonzero. Source/sponsor choices use the existing semantic decision API and exact JSON continuations. Live-aura removal reconciles damage thresholds; neutralization caused by losing a bonus is not silently undone if the source returns. Sponsorship and activated effects are not event plays and cannot be targeted by Not Meant To Be.

Evidence: project contract/worksheet; original D01 ability layering, C13 current contributions, C22 neutralization, C24 non-attack damage, C35 entry cleanup and captured-location rules. Local R1 *Psi Corps v1.3b*, **10 March 2000**, sponsorship/promotion, participation versus leadership/attack, Ready/Sustain, damage and capture; glossary Base Ability requires all cards ready and characters fully healed. Local RE contains no named published correction for these five; Engine-only changes remain excluded. Indexed R2, compiled 17 July 2001: Marcus Cole **28 February 2000**, `R2:p68:e13`, keeps promotion at eleven plus Inner Circle count, and **25 August 1999**, `R2:p69:e1`, permits reducing sponsorship below seven; Londo's Wives **5 July 2000**, `R2:p65:e10`, gives each Wife the bonus for every Wife across factions; Conquered Holding **26 June 2000**, `R2:p22:e5`, states that the reduction accumulates until used. No named R2 override was found for Espers or Followers. R3 was unavailable earlier in this chat; no fresh remote-erratum verification is claimed. Inspected 20 October 2026.

The four Disaffected printings (`owner:373`–`owner:376`) were considered but remain blocked: alternate-cost choice and the one-copy-in-play restriction need their own reviewed implementation, including a duplicate created by temporary-control return. No partial implementation or enablement was installed for them.

Validation: `source-economy-fixtures.ts` and `phase4-source-economy.test.ts` supply **72** legal/illegal, sponsor affordability/choice/generation, ordinary versus special/free sponsorship, put-into-play, printed versus effective cost, promotion, cross-faction Wife counts, recipient identity, source blanking/removal, possessed/purged marks, participation roles, attack/half-ability/doubling/Nowhere But Down, fully-healed base Psi, ordinary damage, capture, accumulated-discount lifetime/consumption, public observation, actual reversal rejection and exact JSON continuation tests. The five-layer mechanism/type probes execute the actual subject behavior and sampled character, group, conflict and sponsorable card types. **7859 matrix + 72 focused + 454 relevant regressions = 8385 passing checks across eleven files**. The combined run passed 8384 tests, followed by the final independent Drakh-Ambassador-designation counterexample in the 72-case focused suite. Regressions include prior faction stats, sustained boosts, fleet services, primitives, ability control, margin outcomes, Crusade, inspection and owner readiness. Triage, owner coverage and blocked inventory regenerated. Raw-field and exact-five audits pass. Global typecheck retains baseline diagnostics; the changed-line/new-fixture audit reports zero diagnostics, and `git diff --check` passes. No browser walkthrough, commit, push or deployment is claimed.

## Ability conversions, sponsorship loyalty and Elric — 20 October 2026

Enabled exactly five owner printings under `published-original-v1`: Black Ops Consultant `owner:141` (`character.black-ops-consultant`), Michael Garibaldi `owner:900` (`character.michael-garibaldi`), Lieutenant Tewart `owner:803` (`character.lieutenant-tewart`), Navigator Robertson `owner:977` (`character.navigator-robertson`), and Elric `owner:441` (`character.elric`). Coverage: **566 enabled / 1150 blocked / 13 overlay-linked**. Telepath Hunter remains blocked for a separate conversion-persistence ruling; Elric replaces it in this completed batch.

- `AbilityConversion`, `grantAbilityConversion` and temporary instance grants preserve source and effective abilities separately. Black Ops uses the normal rotation/target action. Native-versus-converted participation and attack choices use persisted semantic list continuations, revalidate on selection and survive JSON restart. Grants outlive the grantor, expire by turn and clear on recipient re-entry. Destination bonuses do not augment the source. Return damage uses the committed source rating, including rounded half-source conversion, before Strife and the existing attack/resistance pipeline.
- `doubleAbilityWhile` doubles Garibaldi's modified current Intrigue while he opposes an Intrigue conflict or is attacked, once even if both conditions hold. Prior damage and Intrigue modifiers are included; Strife is not doubled by an ability multiplier. Blanking and Nowhere But Down are respected. This is a contextual current-rating stage, not a printed-value mutation or resolution-only doubling.
- `onSponsoredLoyaltyToController` captures Tewart/Robertson's racial loyalty at actual sponsorship. Optional saved `loyaltyRace` and shared `effectiveRace` distinguish current loyalty from immutable catalog printing, survive promotion/blanking/transfer and clear on departure. Put-into-play/return/replacement do not fire the sponsorship effect; printed Drakh loyalty is protected. Racial checks, bonuses and promotion use current loyalty. Public observations expose current race only for revealed cards.
- `ledFleetParticipationUsingMilitary` derives permission from a current eligible same-controller leader. Tewart permits Diplomacy conflicts and Robertson Leadership conflicts, using Military as Military. This keeps non-standard participation distinct from true conversion and preserves the leader role's restrictions. Losing/blanking/neutralizing the leader removes future permission.
- `inherentTraits` supplies Elric's reviewed Techno-mage/Seeress effects to common trait consumers, including real event costs and conflict declaration gates. Controlled-trait declaration gates require an in-play card. `discardIfShadowWarOrControllerMarks` enforces Elric's continuous discard condition against his current controller, including while neutralized but not while blanked or out of play. These entry/activated/passive effects are not reversible events.

Evidence, exact printings, source dates, dependency disposition and validation limits are recorded in [the completed batch worksheet](ability-conversion-batch.md). **7999 matrix + 81 focused + 661 passing relevant regression checks = 8741 passing checks** in the broad 19-file run. Two unrelated failures reproduce on isolated unchanged HEAD (Uncertain Followers changed sponsorship quote; Lord Valo option order). No assertions were weakened. Generated inventories, raw-field/exact-five audits, changed-line typecheck audit and whitespace checks are recorded with the worksheet; no successful global typecheck or browser walkthrough is claimed.

## Readying, action lifetime and repeat restrictions

Enabled exactly Good to Go `owner:593`, Hour of the Wolf `owner:656`, Shal Mayan `owner:1346`, Sector 90 `owner:1299` and Interference `owner:701` under `published-original-v1`. Coverage is **571 enabled / 1145 blocked / 13 overlay-linked**.

- Typed `ReadyActionSpec` / `readyAction` share authoritative target validation, dynamic highest-current/half-printed costs and owned ready-operation receipts. Hunted payment choices belong to the target controller; Crisis of Self prevents readying. Neutralized readiness does not remove damage or the same-turn action ban.
- Saved action identities cover modifiers, conversion, blanking, temporary combat grants/control and turn rules. Cancellation suppresses the previous action's ongoing dependencies; completed draws, damage, searches and generated conflicts survive. Independent grants stack without a single shared flag being cleared. Scoped event reversal preserves subsequent work and entry generations.
- Participation history and receipt-owned restrictions prevent same-conflict re-entry or repetition of the canceled action. Preserved participants retain live strength. Canceled commitments are removed and can be restored by their scoped event receipt.
- Multiple leadership links persist through readying, feed ordinary calculations and fleet neutralization, and expose `leadingFleetIds` alongside the compatible primary field. Individual sustained actions can be selected independently. Lennan chooses which led fleet to repair; new choices use serializable semantic continuations.

See [the completed batch worksheet](action-lifetime-batch.md) for exact source entries, costs, reversal boundaries and validation: **8091 matrix checks and 430 focused/relevant checks pass** across the broad and supplementary runs. Raw printing fields remain unchanged. The remote R3 errata page was unavailable; no fresh remote verification, successful global typecheck or browser walkthrough is claimed.


## Ordered draw-then-bottom-hand effects

Imperial Telepaths `owner:680` is enabled through `group.imperial-telepaths` under `published-original-v1`. Coverage is now **572 enabled / 1144 blocked / 13 overlay-linked**.

`drawThenBottomHand` draws from the main deck before returning the required available hand cards. Private, sequential semantic choices preserve the player's chosen bottom order without shuffling or touching a Crusade pile. Each choice rechecks ownership, zone, concealed reference and entry generation. Insufficient reserve invokes the standard required-draw IC-discard/forfeit continuation; a small starting hand is not an unprinted activation cost. Completed effects survive source departure, blanking and Sector 90, which can ready the group for another use.

See [the implementation worksheet and source/test record](ordered-bottom-hand.md): 29 new focused cases and 8155 passing five-layer matrix checks, with relevant deck, hidden-information and readying regressions. No printing text or artwork was changed.


### Ambassador assistance and explicit replacement transfers

The five-printing [assistant batch](assistant-batch.md) adds standard R1 assistance as semantic action choices, including use of an assistant in another faction, sustainable D/I/L bonuses and generation-bound one-use ambassador sponsorship discounts. `SustainedBoostSpec.assistant/abilityAmounts` shares action lifetime, sustain and reversal handling. Character behavior supplies `assistantDiplomacyBonus`, `ledFleetMark`, `mustReplaceNamed` and `transferReplacementAttachments`. A live leadership mark uses the shared bestowed-mark/purge calculation. Explicit replacement transfers preserve attachment choices while updating recipient generations. `EnhancementBehavior.hostAbilityRequirePrintedPsi` separates continuous Latent Telepath applicability from its initial host restriction. Enabled IDs: `owner:251`, `owner:496`, `owner:964`, `owner:965`, `owner:967` under `published-original-v1`.


### Granted home-faction assistant titles and future assist improvements

The [home assistant batch](home-assistant-batch.md) enables `owner:104`, `owner:324`, `owner:467`, `owner:1181` and `owner:1255`. Typed attachment-provided bold traits and disjunctive role filters supply the four home-faction titles. A shared ambassador-designation guard enforces the controller-scoped prohibition on becoming ambassador. Assist action records store beneficiary/recipient generation and mode; Dedicated Assistant qualifies from actual assist and ambassador participation history, provides a real target choice, and sets the quantity for later rotations without granting assistant status or changing an existing assist. Printed versus externally-triggered assistant quantities retain distinct provenance for blanking and snapshot compatibility.


## Public event selections (21 October 2026)

`EventBehavior.selection` shares serializable, generation-checked public selection and deferred payment across Attack Formation (owner:106), Out of the Loop (owner:1052), Rally to the Cause (owner:1194), Security Crackdown (owner:1301) and Subliminal Influence (owner:1417). Selection sets, severe-token allocation and directed adjustments are player choices. All costs validate before the normal event pipeline records actual effects; zero choices are supported where printed. `sponsoredAtTurn` distinguishes sponsorship of the current entry from replacement/put-into-play. `directedChange` links reversible tension/unrest deltas to the existing change ledger, including prior ISN reversal.

The canvas and accessibility bridge collect multi-option decisions locally, then submit a single authoritative set after Confirm. Local selection resets on changed decision/version/recipient and survives redraw/pagination. Face-down identities remain concealed in public option labels. See [the behavior worksheet, sources and validation](event-selection-batch.md) for exact semantics and snapshot compatibility.

Validation: 8,714 matrix + 77 focused + 265 related engine regressions + 48 client/owner checks = 9,104 passing tests. Coverage: 587 enabled / 1,129 blocked / 13 overlay-linked. Global typecheck retains baseline diagnostics; no visual browser walkthrough is claimed.


## Contextual participation and fleet choices (21 October 2026)

Combined Fleet (owner:248), Gordon (owner:595), Harriman Gray (owner:620), Mobilize Reserves (owner:932), and Supply Convoy (owner:1424) add typed contextual participation/combat behavior. `fleetMode` stores a public sponsorship choice for the current entry; pre-attack damage, leader Leadership and resolution-only opposition reuse the standard pipelines. Character trait restrictions, non-Psi-Corps teep targeting bonuses, non-standard full-Psi opposition, attack/participation ability choices, live home-defense permissions, co-participant fleet resistance and non-contesting participation remain separate concepts.

Public choices validate generations and current permissions before committing. Stale commitments cannot target or contribute for a returning entry. Leadership previews and commands require positive Leadership; supporting characters may lead too. Source blanking/removal and control changes affect live permissions, with normal cancellation and reversal provenance retained. See [the worksheet, sources and validation](participation-upgrade-batch.md). Coverage is 592 enabled / 1,124 blocked / 13 overlay-linked. Existing Support Fleet audit failures are documented separately from this batch's validation.

Validation: 8,818 matrix + 78 focused + 343 engine/owner-pool regressions + 35 client checks = 9,274 passing tests across 14 files. The changed/new TypeScript audit reports zero diagnostics; the global baseline remains 277.


## Character development aftermaths (21 October 2026)

Battle Tested (owner:124), Breaking News (owner:170), Natural Born Leader (owner:976), New Team (owner:990), and Personal Sacrifice (owner:1090) add historical led-fleet eligibility, conditional damage capacity, lasting attached ability bonuses, a generation-checked choice of non-zero ability, matched character/conflict trait support, free reversible promotion and separate supplied Diplomacy strength. Damage capacity changes the neutralization threshold, not abilities. Immediate duplicate protection is per target; damage-token removal does not recover or ready a character. See [the worksheet, sources and validation](development-aftermath-batch.md).

Validation: 8,904 matrix + 71 focused + 411 regressions = 9,386 passing tests across 10 files. Coverage: 597 enabled / 1,119 blocked / 13 overlay-linked. No new TypeScript diagnostics in changed lines or new files; the global baseline remains 277.


## Typed sponsorship banks and construction tokens (21 October 2026)

Administrator Drake (owner:34), Efficiency Engineers (owner:428), General Hague (owner:582), Quadrant 14 (owner:1177), and Ragesh III (owner:1190) share the ordinary sponsorship pipeline. Typed next-character discounts survive nonmatching sponsorship and expire at end of turn; live construction banks persist across turns and consume all tokens only for matching sponsorship. Costs floor at zero and failed commands consume nothing. A group can waive rotation on its own paid entry and later rotate as an enhancement sponsor without becoming a character. Public construction counters remain separate from marks and appear through the shared canvas card view.

See [the worksheet, evidence and validation](sponsorship-resources-batch.md). Validation: 9,038 matrix + 96 focused + 519 related checks = 9,653 passing tests across 13 files; one unchanged named baseline fixture is excluded. No diagnostics on added TypeScript lines or in new files; global TypeScript has 278 diagnostics. Coverage: 602 enabled / 1,114 blocked / 13 overlay-linked. The curated backlog now includes construction banks, future direct-rating work and reusable completed development mechanisms; Crusade variants remain blocked after their setup audit.


## Persistent aftermath actions and participation grants (21 October 2026)

A Good Lead (owner:12), A Show of Guile (owner:18), Pieces of the Puzzle (owner:1097), Refuge (owner:1219), and The One (owner:1499) extend typed aftermath actions. `AftermathBehavior.activated`/`activatedChoices` reuse ordinary activation choices; `discardMatchingAftermaths` selects exactly three controlled copies with generation checks and R2:p88:e5 blanking constraints. `drawCrusadeCards` draws from a separate hidden pile, and `reduceInfluencePerAttachedHostDestiny` evaluates current marks before the chosen pool reduction. `participantTypes` explicitly permits fleet/location hosts where the printing says participant; existing character-only targets retain their default.

`factionAftermath` stores a faction target independently of ambassador replacement. `hostParticipation` grants actual Diplomacy participation in Intrigue, with distinct native/conversion options and matching attack ability. Historical opposing neutralization and loss-triggered cleanup operate at their real conflict boundaries. Source menus, copy payments and target decisions preserve serializable choices and atomic stale-entry rejection. See [the worksheet, evidence and validation](aftermath-actions-batch.md).

Validation: 9,190 matrix cases verified by the complete run plus the final scoped rerun, 95 focused cases, 402 related regressions and 22 client choice cases: 9,709 distinct checks across 13 files. No diagnostics on added TypeScript lines or in new files; global TypeScript retains 278 diagnostics. Coverage: 607 enabled / 1,109 blocked / 13 overlay-linked. Backlog, triage, owner pool and blocked inventory regenerated; no lifetime-baseline artifact.


## Paid character ability events (21 October 2026)

A Meeting of Minds (owner:13), A Time for Heroes (owner:19), Cloak and Dagger (owner:237), Silver Tongue (owner:1363), and War of Information (owner:1658) extend mandatory counted event payments and temporary ability changes. `CharacterAbilityTrade` / `EventBehavior.abilityTrade` share qualification between cost quotes and the fixed recipient set, preserving current-positive abilities versus fully-healed teeps. All qualifying characters must be paid for; penalties also reach nonqualifying controlled characters. Ordinary ability modifiers retain floors, increase prohibitions, recipient generations, end-of-turn expiry and Not Meant to Be provenance.

`boostNonzeroFromRotationPsi` takes a different ready positive-Psi payer, snapshots half its current Psi rounded up and modifies only the recipient's non-zero abilities. Later cascading copies may use that enhanced Psi, while subsequent source changes do not change an earlier bonus. Standard public target/rotation choices recheck source and candidate generations. Printed one-influence payment and rotation remain after reversal; the four trade events separately refund effect-text ordinary/temporary application. See [the worksheet, evidence and validation](ability-trades-batch.md).

Validation: 9,270 matrix + 95 focused + 283 related engine/owner checks + 22 client choice checks = 9,670 passing tests across 11 files, without skipped baselines. No added-line/new-file TypeScript diagnostics; global TypeScript retains 278 diagnostics. Coverage: 612 enabled / 1,104 blocked / 13 overlay-linked. Triage, owner pool, blocked inventory and the 30-package curated backlog regenerated. No lifetime-baseline artifact.


## Council vote outcomes (21 October 2026)

Affirmation of Support (owner:40), Grievance (owner:604), Peace Accord (owner:1073), Spirit of Cooperation (owner:1385), and Support Babylon 5 (owner:1425) use typed CouncilVoteSpec pass/fail/always actions. Serializable continuations preserve chair-selected ballot order, weighted council votes, individual League species ballots, ISA votes, distinct affirmative players, private mandatory discards and originating effect records. Grievance targets the winning initiator faction; independent gains and losses remain independent. Direct influence-loss reversal restores the actual applied portion without inventing a gain.

Validation: 9,844 passing checks across 14 files, including 9,369 five-layer matrix cases and 86 focused cases; one separately selected pre-existing In the Spotlight fixture brings the total to 9,845 distinct checks across 15 files. Global TypeScript retains 278 baseline diagnostics, with none on added lines or in new files. All 1,729 raw printings remain unchanged; exactly these five printings become enabled. Coverage: 617 enabled / 1,099 blocked / 13 overlay-linked. Triage, owner pool, blocked inventory and the 32-package backlog regenerated. See [the worksheet, evidence and validation](council-outcomes-batch.md).


## Delayed Ready economy (21 October 2026)

A Moment of Beauty (owner:14), Cooperative Measure (owner:279), Invent the Future (owner:712), Trade Sanctions (owner:1554), and Trade War (owner:1555) reuse council voting and temporary allowances with typed future payments. `scheduleFactionAllowances` snapshots mark/member eligibility and amounts, explicitly excluding these temporary grants from initiative rating. `scheduleReadyPayment` persists one-shot Ready versus end-of-Ready obligations; collection uses actual available ordinary/temporary resources, counts then-current Free Trade states, skips eliminated factions and links exact deltas to the original event. Printed once-per-turn limits apply globally. Public observations expose future payment details, and existing faction/ballot choices support self-targeting.

Validation: 9,749 passing tests across 13 files, including 9,399 five-layer matrix cases and 67 focused fixtures. Global TypeScript retains 278 baseline diagnostics, with none on added lines or in new files. All 1,729 raw printings are preserved; exactly these five printings become enabled. Coverage: 622 enabled / 1,094 blocked / 13 overlay-linked. Triage, owner pool, blocked inventory and the 35-package backlog regenerated. See [the worksheet, evidence and validation](ready-economy-batch.md).


## Special fleet attacks outside conflicts (21 October 2026)

Expeditionary Fleet (owner:472 Centauri, owner:473 Human, owner:474 Minbari, owner:475 Narn) and Jha'Dur (owner:732) add typed out-of-conflict attack permissions. `outsideAttackTargets` shares legal action generation and command checks: directed tension enables Expeditionary attacks and reciprocal race-loyal fleets; active Jha'Dur leadership exposes the led fleet. Both retain general attack protections and same-race non-aggression. The real attack pipeline handles Military sources, leadership return damage, optional protection, contingencies, simultaneous damage and neutralization without generating conflicts, commitments, participant history or aftermath eligibility. Serialized continuation entries reject replaced sources/targets/protection payers.

Validation: the full run passes 9,747 tests across 11 files, including all 9,449 matrix cases. A subsequent focused lifecycle rerun passes 86 cases, adding one target-departure fixture for 9,748 distinct passing tests. No added-line/new-file TypeScript diagnostics; global baseline remains 278. All 1,729 raw printings remain unchanged. Coverage: 627 enabled / 1,089 blocked / 13 overlay-linked. Triage, owner pool, blocked inventory and the 37-package backlog regenerated. See [the worksheet, evidence and validation](outside-attacks-batch.md).


## Racial special attacks (21 October 2026)

Centauri Fanatic (owner:217), Human Fanatic (owner:662), Minbari Fanatic (owner:910), Narn Fanatic (owner:972), and Open Season (owner:1039) extend the real direct-attack pipeline. `outsideAttackRace` checks effective target race and positive current target ability; `outsideAttackAbility` supplies the specified ability for both damage directions. Character sponsorship gates reuse the existing real/as-if faction-count authority. The temporary `open-season` turn rule grants fleet attacks using current war-race pairs, with normal expiry, event reversal and printed payment. Neither mechanism fabricates conflict participants or aftermath eligibility.

Validation: 10,010 passing tests across 15 files, including 9,535 matrix cases and 95 focused cases. Global TypeScript retains 278 baseline diagnostics, with none on added lines or in new files. All 1,729 raw printings remain unchanged; exactly these five printings become enabled. Coverage: 632 enabled / 1,084 blocked / 13 overlay-linked. Triage, owner pool, blocked inventory and the 39-package backlog regenerated. See [the worksheet, evidence and validation](racial-attacks-batch.md).


## Fixed ability penalties and initiative snapshots (21 October 2026)

Covert Allies (owner:293), Diplomatic Blunder (owner:363), Lack of Subtlety (owner:768), Power Posturing (owner:1119), and The Fen (owner:1485) extend authoritative ability handling. `readyTarget` validates ready/current-value requirements. `initiativeAbilitySnapshot` freezes rounded-up half-ability bonuses at attachment and initiative, excluding the counterpart enhancement and preserving host generations. Timed `printedAbility` deltas and `ignore-leader-military` give The Fen exact expiry/reversal without healing neutralization. Its Limited event source stays in play until expiry; reversal cleanup follows the exact play identity. Reversible enhancement removal preserves the frozen snapshot.

Validation: 10,422 passing tests across 19 files, including 9,591 matrix cases and 62 focused cases, plus a final 16-case scoped The Fen matrix rerun. Global TypeScript retains 278 baseline diagnostics, with none on added lines or in new files. All 1,729 raw printings remain unchanged. Coverage: 637 enabled / 1,079 blocked / 13 overlay-linked. Triage, owner pool, blocked inventory and the 43-package backlog regenerated. See [the worksheet, evidence and validation](ability-state-batch.md).


## Live table policies (21 October 2026)

`tableEnhancements` supplies source-dependent policies for Kha'Ri Citadel, Obstacles to Victory, Popular Tariffs, The Young Races Rise and Zero Sum Game. `characterTraitAura` keeps broad title-based abilities separate from Member-pair attack resistance, and aura loss participates in neutralization checks. `powerOf` attributes continuous power per agenda before rounded halving or revealed-identity duplicate suppression; permanent power and non-power agenda text remain separate. `activeFreeTrade` suspends qualification, location rating and scheduled per-trade collection while retaining the treaty; war still destroys the stored relation. `shadowWarThreshold` uses completed effective Babylon influence groups, and the authoritative engine checks actual elder influence without automatically ending a started war. `requireHostType` constrains the existing public attachment choice to agendas.

See [table-policies-batch.md](table-policies-batch.md) for the exact five owner printings, full worksheet, R1/R2 evidence, lifecycle and validation. Thenta Makur remains blocked because its dated purge/entry behavior is not a continuously regenerated racial mark aura.


## Sponsorship authority (21 October 2026)

`Build Bridges` uses a sponsorship-only cumulative admission count; it never creates or purges actual Conspiracy marks or bypasses replacement/foreign-cost requirements. `sponsorForeignGroups` requires matching-race sponsorship authority and doubled group base cost; Recruiters retains its actual race within its explicit as-if Inner Circle permission. `sponsorAsInnerCircle` grants a supporting group sponsorship/promotion authority without granting build authority or character status. `ambassadorRaceSponsorship` stores a public `chosenSponsorshipRace`, validates entry generations and supplies only the attached ambassador's matching-character quote. Enhancement-removal receipts preserve the selection. Race-filtered sponsorship banks support the next Narn character, and `directInfluenceRatingBonus` reconciles Kha'Mak's actual rating without ordinary gain/loss triggers.

See [sponsor-authority-batch.md](sponsor-authority-batch.md) for the exact five printings, source evidence, live authority/payment rules, client choice, reversal and regression evidence. Dark Legacy and We Have Always Been Here remain blocked pending a complete optional non-agenda play context.


## Special character attack declarations (21 October 2026)

`SpecialAttackSpec` and distinct `:special` actions support paid or filtered non-conflict attacks, defender-owned highest-ability ties, entry-scoped same-ability retaliation, and mandatory attacker discard after the exchange. A serialized decision rechecks both entry generations before payment, retains the effective ability through source conversion, and returns the attacker's opportunity without payment if the target selects an unusable tie. `grantSpecialAttack` supplies a recipient-generation/end-of-turn permission independently of the granting source, with an explicit non-ambassador activated target filter. Ordinary attacks remain a separate player choice. Existing exchange, Strife, resistance and contingency pipelines apply without fabricated participants.

See [special-attacks-batch.md](special-attacks-batch.md) for the five exact owner printings, historical evidence, lifecycle, tests and remaining Breaching Pod work.


## Live attack resistance and named replacement (21 October 2026)

`dynamicAttackResistance` composes current leader marks, incoming racial tension, live Time Stabilizer counts in the target faction, and reversible Dangerous Game opposition policy with existing half-damage/Strife/resistance ordering. `fleetLeaderAllowed` shares fully healed Teep eligibility across legal menus, validation, sustain and reconciliation. `requireHostTypes` bounds attachment targets through the existing public choice flow. Explicit all-attachment/placed-mark transfer expands named replacements while preserving generations, hidden state and subsequent personality-removal bans. `removeNamedOnEntry` handles the standalone predecessor-removal clause without transferring replacement benefits or revealing unseen copies.

See [dynamic-resistance-batch.md](dynamic-resistance-batch.md) for the five printings, dated removal/personality evidence, the Coplann-template inference, full worksheets and validation.


## Damage protection and command continuation (22 October 2026)

The five printings in [damage-protection-batch.md](damage-protection-batch.md) are complete. Typed `DamageProposal` packets and `attackDamageBatch` preserve simultaneous values, fleet-prelude ordering, first-strike continuation and original return-damage sources while public protector decisions choose actual recipients or reductions. `DamageCommandContinuation` persists a private deterministic command checkpoint and authenticated decision trace for nested normal/severe damage, halting later operations and finalization until decisions finish. This is command resumption, not card reversal: actual normal/severe operation receipts still drive reversals independently of protector rotation and secondary consequences.

`abilityUseOnlyToOppose` shares source/effective ability prohibitions across participation, attack and resumed-choice validation. Generation-bound `suppressStrife` action grants preserve real marks, suppress extra outgoing Strife damage in either exchange direction, and bridge an explicitly sustained turn boundary without a dummy ability modifier. Live opponent-mark resistance remains independent. Starting Na'Far has opening-only ambassador admission; Na'Far and Councilor share their normalized personality while retaining separate text, costs and coverage.

## Completed Flagship mechanisms (22 October 2026)

The five printings in [flagship-batch.md](flagship-batch.md) are enabled: Agamemnon (43), Alexander (53), Bester's Black Omega (129), Emfeeli (444) and Pride of the Kha'Ri (1132). `flagshipTransfer` provides public generation-bound during-Ready and end-Ready movement without entry retriggers. A printed-Flagship control guard covers sponsorship, entry and control transfer, including temporary-control restoration.

`maxFleetLeaders` changes admission without canceling established leaders on permission loss (R2:p5:e4). Fleet Military sums their current Leadership. `hostAllowsTeepLeader`, `requireHostPsiCorps` and `hostLeaderHalfPsiBonus` supply Bester's host/admission/live bonus rules. Alexander compares individual leaders and uses the shared first-strike pipeline, including simultaneous Vree Scouts damage. `hostRepairsWithoutInfluence` changes ordinary repair affordability/payment while retaining caps, prohibitions and a public amount choice. Pride uses the live host Military modifier; transfer can neutralize the old host without recreating the enhancement.

The completed worksheet records evidence, lifecycle, reversal, serialized new-engine choices, public MatchSession cases and all five matrix layers. Coverage is 667 enabled / 1,049 blocked / 13 overlay-linked; exactly these five printing mappings changed and raw data is unchanged. The subsequent fleet-activation batch enables The Katai; Valarius remains blocked in a separate backlog grouping.


## Fleet-enhancement activation mechanisms (22 October 2026)

[The completed fleet-activation worksheet](fleet-activation-batch.md) covers Black Omega Squadron (140), First Squadron (519), Repeating Lasers (1232), Second Squadron (1290) and The Katai (1494). `targetAttachedHost`, accepted host attack history and shared active-conflict predicates expose only legal activation targets. `namedHostSponsorDiscount` binds target-specific cost reductions to the staged sponsorship destination. `ReadyActionSpec.withdraw` records current fleet/leader withdrawal without erasing resolved history; scoped reversal checks individual participant generations and original action validity.

`hostAbilityRequiresReadySource` supplies source-ready Military bonuses. `grantActionAttackResistance` binds turn-limited, non-sustainable resistance to the accepted action and actual recipient; normal attack resistance does not prevent direct squadron point damage. The shared Corps oracle recognizes typed Corps enhancements without imposing a Corps-only host requirement. Squadron duplicate admission honors Carrier Group's explicit permission; ordinary hosts retain one copy per enhancement. Repeating Lasers keeps a typed faction-conversion prohibition for the still-blocked Valarius extension.

All five production mappings pass the five-layer matrix and focused/public tests. Coverage is 672 enabled / 1,044 blocked / 13 overlay-linked; only these five definitions' mapping/coverage fields changed. Raw printing data is unchanged.

## Leadership and participation permissions (22 October 2026)

[The completed worksheet](leadership-permissions-batch.md) covers Taylor (85), Captain Pierce (197), G'Neb (567), G'Obel (568) and Psi Bodyguard (1150). Conditional assistant authority leaves printed traits intact. Explorer modifiers affect existing abilities during valid participation. Narn fleet-leader restrictions govern admission; canceled leading actions cannot retain leader-only effects.

Action-bound `protectLeader` grants prevent fleet-neutralization cascades, while `oppositionAbility` grants expose Leadership only for opposition to the chosen conflict. Both honor cancellation, scoped reversal and expiry. Psi Bodyguard offers native Intrigue versus rounded-up half-current-Psi opposition through the shared serialized choice, restricted to actual same-faction character targets. It grants no attack conversion. G'Obel counts Inner Circle Members across factions.

## Corps identity and combat conversions (22 October 2026)

[The completed worksheet](corps-combat-batch.md) covers Assassination Device (94), Join the Corps (736), Miss Constance (926), Telepath Hunter (1459) and The Eye (1483). `hostRace` supplies live racial loyalty without changing printed data, and the instance Corps oracle includes active attached traits. Role-specific participation prohibitions distinguish the targeted faction/card from the conflict initiator.

`combatConversionAgainstTeep` qualifies by fully-healed Psi. Defender-owned return-ability choices retain source/effective ability, validate both generations before costs and serialize through the standard command API. Chosen conversion permissions expire with the turn. Character weapon prelude damage uses the existing serializable pre-combat batch, preceding the normal exchange.

`hostControllerInfluence` extends direct-rating reconciliation, following the host's current controller and retaining ordinary spending, initiative and power accounting. The Eye grants its printed Destiny Mark once and enforces Centauri sponsor/host requirements under R2:p37:e5/e9. Exhaustion remains blocked in the new withdrawal/lockout planning group.

## Participation controls (22 October 2026)

[The completed worksheet](participation-control-batch.md) covers Exhaustion (469), Internal Disruptions (702), Milashi Voktal (901), Negotiation Deadline (980) and Obey (1029). Typed `ParticipationEffect` records distinguish future-entry locks, resolution-only opposition suppression and delayed source/effective ability bans. Event receipts reverse exact effects rather than restoring snapshots.

Withdrawal preserves resolved history and unrelated card actions, recording generation-safe commitments and forced rotation separately. Obey's pending conflict choice rechecks its character target and current-Psi payer before committing costs. Participant caps count valid distinct cards, including fleet leaders, and validate automatically joining groups atomically. Milashi preserves participant identity and actual abilities; its accepted non-sustainable effect lasts through the turn. Negotiation Deadline activates on the owner's next substantive action, while legal action previews filter that future choice; passes and failed commands do not activate it.


## Paid activations and event-gain provenance (22 October 2026)

[The completed worksheet](paid-activation-batch.md) covers Crystal Cities (298), Deeron (332), Forell (545), Kullenbrak (765) and Nejokk (981). `paidConflictStrength` serializes payment, role and multi-side destination before costs; accepted-action strength is filtered consistently in resolution and projection. Direct strength does not create participants.

`character-enhancement` searches the first matching deck card and shuffles even on a miss; Deeron reuses destination-bound host discounts. Drakh normal-cost sponsorship and race influence averaging keep Forell's R2 ruling authoritative. Initiator mark requirements recheck current faction totals, while Nejokk's applied opposition is fixed at activation.

Event influence gains carry actual source/turn provenance, including scoped transfer receipts and their reversal. Kullenbrak uses those gains and generation-scoped per-target turn history; independent loss/gain remains distinct from a transfer. Ordered discard-bottom recovery is recorded separately in the backlog and remains unimplemented.


## Ordered discard integration (22 October 2026)

[The next five-card worksheet](ordered-discard-batch.md) selects Blue Narn (154), Galen's Crystal Ball (573), Lhim/Dram (799), Rogue Soul Hunter (1259) and Soul Hunter (1379); all remain blocked. The tested `DiscardOrderBatch` kernel foundation stores original-owner top-to-bottom order and generation-safe pending work. It requires explicit simultaneous-discard permutations and rejects unavailable legacy history. All production zone writes now pass through an authoritative transition boundary. Original-owner simultaneous batches use serialized public top-position choices and share command replay with damage decisions. Retrieval, reversal, replacement, capture, nested attachments and Draw/expiry cleanup maintain the ledger. Private authority checkpoints are excluded from projections; public `discardPiles` metadata distinguishes complete order from pending or unknown legacy history. This kernel integration grants no new card coverage.

### Ordered discard card actions

`ActivatedBehavior.orderedDiscard` uses authoritative original-owner chronology for Blue Narn (154), Galen's Crystal Ball (573), Lhim/Dram (799), Rogue Soul Hunter (1259) and Soul Hunter (1379). It distinguishes actual top/bottom from top matching character. Blue Narn adds a serialized optional paid end-Ready opportunity. Lhim/Dram pays his source discard before the normal event pipeline; an exact transient play permission retains original ownership, public provenance and independent event reversal. Soul Hunters use clean printed return-to-play entries and generation-safe end-turn return schedules. Sponsorship-as-Neutral and forbidden sponsor races are typed admission policies, not printed-race mutations. See `docs/ordered-discard-batch.md` and the production card/client fixtures.

`discard-recovery.ts` provides serializable top/first-matching receipts used by the paid recovery batch: As It Was Meant To Be (91), Empire Builder (452), Mother Ship Alpha (941), Shai Alyt Neroon (1344) and You Have No Power Here (1716). Trusted type/name predicates and reviewed Black Omega/unrestricted-Military metadata replace runtime text interpretation. `discardRecoveryActions` integrates source/payer/target generations, chosen mark payments, influence application versus rating loss, printed-Military payments, private five-card discards and owner-chosen order. The existing retrieval response window now retains generation/owner guards through interruption. Agenda occurrence marks and counted power remain separate; Shai adds live leading-based sponsorship tiers and native/temporary replacement mark transfer. The event's actor-scoped victory policy preserves actual power and simultaneous winners. An explicit current resolution identity prevents aftermath player choices from skipping a later conflict. See `docs/discard-recovery-batch.md`, the card fixtures and public MatchSession tests.


The power-basis batch (`docs/power-basis-batch.md`) distinguishes actual power from actor-scoped victory comparisons. `power-basis.ts` composes effective rating, banked power, agenda contributions and penalties without consuming or erasing them. Active targeted/global restrictions return effective influence only; Find Focus binds that restriction to a specific agenda entry generation. Foiled Scheme suppresses the target agenda's current counted contribution and transfers its physical aftermath on legal agenda replacement. To Stand Alone exposes a versioned, target-authorized `discardPowerRestriction` command and public legal-action preview during other seats' decisions, including resolution; internal damage/discard ordering continuations remain atomic. Its current unrest price is rechecked when the command executes, and automatic choices are held while the chooser can use that payment so resolution cannot skip the opportunity. We Are Not Impressed uses global non-membership metadata, central event-target immunity and a public cardless declaration with all five ability choices; a generation receipt controls the successful conflict's discard. Vorlon Universe tests its sponsorship threshold before the old agenda leaves, and grants its alternate Major Victory from current effective influence and marks at the normal victory boundary. Exact printings enabled: owner508, owner529, owner1543, owner1643 and owner1669.


The active ISA batch has a shared-recipient/admission foundation (`docs/isa-membership-batch.md`), with all five new printings still blocked. `faction-enhancement-targets.ts` resolves live members from generation-bound physical host receipts and suppresses an overlapping ordinary copy by gameplay identity. A typed host permission can offer normal faction and shared-host destinations before normal sponsorship payment; source/host generations, member eligibility, self/race exclusions and affordability are rechecked before any rotation or influence application. The initial recipient consumers are targeted influence-only power and target-authorized removal. Discard reversal preserves the physical shared attachment receipt. Tests use a permission-only host fixture; the owner We Are One printing still awaits its complete membership price and all faction-effect consumers before enablement.


The completed ISA batch (`docs/isa-membership-batch.md`) adds exact owner mappings 321, 550, 1505, 1597 and 1670. `factionEnhancementSeats` resolves one physical shared enhancement over current members and suppresses only overlapping ordinary copies; host generation and real attachment determine validity. All applicable faction-enhancement consumers use this resolver. `becomeIsaGlobalAftermath` preserves a physical uncontrolled Global source with generation-safe teardown, while `activeFreeTrade` suspends state effects without deleting relations and effective rating derives the current member bonus. Declaration determines conflict text properties at reveal, preserves their effects through later blanking, and binds the receipt to the exact printing entry. The Rangers shares actual Babylon 5 fleet sponsorship permission with ordinary validation, bypasses card requirements while preserving payment/rotation/identity, grants off-board ISA traits and records mandatory prior-controller fleet transfer choices. Conditional irrevocability overrides the importer's unconditional keyword flag. Universal Policeman checks permitted source/effective abilities and prohibitions, typed loss recipients and a current fleet census at resolution; multiple-side totals retain the non-opposable winner rule. The batch has dedicated card, lifecycle, reversal, client/session and sampled matrix fixtures.


The Babylon fleet admission foundation (`docs/babylon-fleet-batch.md`) distinguishes current Shadow War state from the historical fact that it began. Typed `sponsorRequireIsaMember` and `sponsorAfterShadowWarAndNamedEntry` gates run during ordinary base-cost validation, after The Rangers' explicit requirement bypass; payment, source generations and sponsor rotation still use the standard path. The immutable ever-entered-name ledger supplies historical named entry. These admission hooks now support the completed five-printing fleet batch, with whole-card tests in addition to isolated permission fixtures.

Babylon fleet passive foundations: typed live marked-leader Military, opposing-fleet-race attack resistance, ISA custody transfer/discard, and direct-enhancement prohibition are exercised by `phase4-babylon-fleet-passives.test.ts`. All five selected printings are now enabled with complete behavior; see `docs/babylon-fleet-batch.md`.

The completed Babylon fleet batch enables owner61, owner708, owner1516, owner1624 and owner1685. Shared `conflictCanLoseInfluence` classifies potential recipient losses; forced fleet opposition preserves nested pending choices and uses normal participation consequences without an extra action. Typed cross-member ambassador repair offers legal amounts and rechecks payer/source generations. Attack-local elder assault contributes a derived Strife mark and bypasses target Strife/flat resistance while retaining halving; first-point attack protection is distinct from resistance. `sourceMilitary` sustained boosts snapshot current Military including leadership and retain generation-bound cancellation, reversal and neutralization lifetimes. Victory's typed elder/Drakh conflict requirement contributes opposition only at resolution. Full-card, client-session, legal/illegal, lifecycle, reversal and sampled five-layer matrix fixtures cover these mechanisms.

Completed Babylon outcome batch: owner16, owner42, owner62, owner63 and owner114 use typed outcome capability, aggregate ready-character power, persistent pre-war Babylon history, real-influence transfers, generated elder conflicts with reward receipts, ISA declaration payments and any-player Fighters support with actor-paid costs. See `docs/babylon-outcome-batch.md`.

Future economy (`docs/future-economy-batch.md`) adds typed next-turn location sponsorship, a card-only second conflict declaration, purpose-restricted character sponsorship funds, mark-at-activation allowances/mark-at-due forced payments, and a draw-cost policy that permanently stops at hand-size parity. These use standard event history, reversal and serialized turn policies; restricted funds are never mixed into general spendable influence.

Persistent conflict policy hooks (`docs/conflict-policy-cards-batch.md`) add typed positive tension outcome capability, legal-opposition pass duties, selective B5-loss cancellation, counted ongoing extra card declarations, War-initiation payments and sponsor-entry-only Chaos triggers. Faction-relative trigger identity follows R1 You/Your. Native Drakh sponsorship/custody is distinct from blankable text; public Chaos counters and reversible removal snapshots preserve their lifecycle.


### Contextual mark receipt foundation

`contextual-marks.ts` stores typed, serialized grants on the recipient entry. Optional source entry, conflict participation, turn expiry and outgoing-attack predicates bound a grant. Deriving marks never issues or refreshes a grant. Each receipt retains its own purge depletion, separate from aggregate attachment purge debt. Shared engine/character/faction queries and visible applied marks count only active remaining grants; native entry clears old receipts. `contextualMarkPurge` reversal restores only the identified receipt on its original recipient entry.

This foundation now supports the five completed printings in `docs/contextual-strife-batch.md`, including explicit replacement transfer and symbolic source marks. Receipts are transferred only under the applicable mark/attachment permission, rather than automatically copied on every replacement.


### Contextual Strife cards

The completed five-printing implementation is recorded in `docs/contextual-strife-batch.md`. `GroupBehavior.entryCharacterMarks` issues source/recipient entry receipts; `Behavior.symbolicMarks` prevents reference symbols from becoming possessed marks. `conflictParticipationMark` grants character-only actual-participation marks independently of the event card's zone and reverses by root grant provenance. `contextualAttackMark` carries a chosen player or attacker-entry predicate through the aftermath ledger, reversal and replay. Attack damage records supporting-row neutralization provenance for aftermath eligibility, independently of conflict support roles. Trait-based companion rotation costs retain source, target and payer entry checks. Replacement transfers authorized mark receipts and attachment effects without reissuing their entry grants.


### Ability comparison and granted character actions

`AbilityActionSpec` and `grantAbilityAction` provide typed, turn-scoped faction permissions and host-attachment actions through the same generation, legality and target-choice path. Host actions belong to the host controller; faction permissions retain fixed target entries where printed. Payer rotation uses normal costs and action provenance; subsequent damage goes through the ordinary non-attack damage pipeline. Permission reversal removes future actions without rewinding subsequent paid actions. Expiry occurs at turn end.

`rotationSelectionOnly` distinguishes an event's effect-only source choice from a rotation payment. `rotationTargetComparison`/`abilityAbove` recheck current quantities before payment; `reduceAllFromSelectedPsi` snapshots the source value into existing temporary modifiers. Teep/mundane classification uses fully-healed Psi while amounts and comparisons use current abilities. `rotateTargetIfReady.record` records exact direct rotation provenance for event reversal. Complete card worksheets and tests are in `docs/ability-rotation-batch.md`.


## Turn event policies and delayed effect provenance

`halve-sponsored-abilities` uses serialized reductions on its `TurnRuleEffect`, bound to recipient id and entry generation. Native `enterPlay` calls `applySponsoredAbilityRules` only for actual sponsorship of characters/fleets, after entry state and on-sponsored effects settle. Snapshot current abilities, apply separate events sequentially, and retain the direct fixed penalty until expiry/reversal. Shared pre-damage derivation includes active receipts; later independent changes remain whole. The rule owns its receipts, so event reversal removes future permission and its direct reductions without undoing completed sponsorships. Entry generation prevents a returned/replaced card from inheriting an old receipt. The completed five-printing mapping and evidence are recorded in `docs/turn-event-policies-batch.md`.


`doom-rotation-damage` runs at the native fresh-rotation boundary, including sponsorship/promotion/build/participation costs, through the normal command damage/protection continuation. Reversal bookkeeping that restores a rotated state is not a new rotation. Direct delayed normal damage is recorded with `causalRuleId` and linked to the original event; unrelated triggering actions do not adopt it. This permits effect reversal without rewinding rotation, independent attacks or secondary neutralization.

`same-race-attack-damage` checks current effective non-Neutral race and target-controller unrest for an initiating character attack. It does not augment return fire or fleet attacks. `fleet-severe-to-leader` uses positive source-attributed packets and actual neutralization overflow/direct severe deltas; current leader relationships receive only newly inflicted severe damage through their own protection continuation. Historical severity and the originally declared victim of a redirected attack are insufficient evidence.

`unrest-play-surcharge` is a faction-scoped live cost policy shared by sponsorship and event quotes/payment, including variable reversal-event costs. It does not change printed cost or promotion/build/activation costs, and reversal does not refund separate completed actions. Whole-card, matrix and semantic choice fixtures live in the turn-event batch files.

## Sponsor and promote action window

Acolyte (30), Affirm Alliance (37), Crawling Chaos (294), Hindsight (643), and Seductive Arguments (1311) share the sponsorship and promotion payment. Optional Acolyte discard-and-rotate discounts apply only to Minbari characters. Affirm Alliance rotates the ambassador and subtracts the rounded-up half of current Diplomacy from the normal cost in that same action. Crawling Chaos banks a one-shot reduction for the next sponsor or promote. Hindsight readies Inner Circle characters who rotated for those actions and lets supporting characters sponsor and promote. Seductive Arguments waives foreign doubling and every other reduction, while positive surcharges remain. See `docs/sponsor-action-batch.md`.


## Acquired keyword provenance at sponsorship (foundation)

A character descriptor may grant Irrevocable to Character Enhancements it actually sponsors. enterPlay records sponsoredIrrevocable with the actual sponsor id/generation and clears it at every new entry; shared cardIrrevocable derives the acquired keyword while its recipient is in play. The grant survives source departure/blanking and recipient control changes, while return/replacement creates a fresh entry. Internal discard continues through native removal rather than being confused with external targeting. Surgeon of Darkness combines this hook with its complete rotation and own-Chaos discount behavior. See docs/sponsor-source-batch.md for source-backed counterexamples and validation.


## Source-specific sponsorship and Psi protection

`ownChaosEnhancementDiscount` opens a serialized zero-to-current-own-token payment and banks an entry-local current-turn discount for that sponsor's next Character Enhancement. Cost queries select the actual sponsor; native entry consumes only that source's bank. `optionalSponsorDiscountPerNamedCard` adds an optional generation-checked location rotation to native non-character sponsorship and counts named live dependencies. `readyNeutralTeepDiscount` and `discardIfControllerHasCharacterTrait` share current loyalty, fully healed teep classification and continuous text reconciliation.

`no-psi-attacks` is a target-entry turn restriction checked against both source and effective attack abilities, including conversions. `costDiscountFromHighestRacePsi` recomputes a unique highest current racial Psi total at sponsor/promote payment. `fleetSponsorByRace` offers immediate race-selected fleet sponsorship, retains native fleet entry choices and serializes separate optional tension responses with directed-change reversal receipts. All five full worksheets and the Credit Chip deferral are in docs/sponsor-source-batch.md.


Unused source token-bank grants and activated combat restrictions retain source action ids. Native ready/cancel effects remove only the ongoing contribution; paid token removal remains completed. Reversing the disposition can restore an unconsumed grant, without recreating a new sponsorship or refunding its payment. Serialized old restriction records without an action id retain their prior semantics.


## Draw provenance and round-boundary hand sizes (foundation)

Optional DrawContext/DrawRecord state distinguishes native free cards, purchases with actual influence paid, and card effects; the ledger is private and survives snapshots. The shared drawCards operation goes through drawOne with source-entry attribution, and native Crusade draws retain a distinct pile. beginDraw captures hand sizes before optional discards. Legacy snapshots need neither new field. The complete draw-policy behavior built on these hooks is described below and in docs/draw-policy-batch.md.


## Complete draw policies and modal events

Deep Agent uses sponsorship-only loyalty, selfTraitAbilityBonus, requireSourceTrait and targetForeignFactionRace. no-free-draws is a current-turn action-traced faction policy, shared by all native free draws. GlobalPaidDrawAction supplies any-player paid actions with per-player/turn/entry usage and generation-checked targets. drawAwards serializes required card awards and exhaustion sacrifices while retaining the original action/event/buyer continuation.

Relaxation links a one-shot reward to positive native purchase payment and keeps Limited event presence through expiry; actual hidden rewards mark its event history irreversible. firstFreeDrawTypeGuess offers a declaration before deck access and reveals only the first free card; revealedHandKey limits public knowledge to that exact hand key. EventBehavior.modes reuses native event legality, targets, costs and reversal for State Visit, with fresh choices after recovery. Whole-card evidence and the Information Overload deferral are in docs/draw-policy-batch.md.

## Public mark offers and unrest events

EventSelectionPlan retains the original event actor across other players' ambassador accept/decline decisions. Typed ambassadorMarkOffer and cheat-fate selections preserve public quantities, partial token allocations, entry generations, snapshot continuations and final atomic validation. massRioting uses one global power/rating-loss mode; spreadUnrestFromShadowInfluence applies its explicit half-up rounding to current unmarked factions through native unrest deltas. Printed-purge receipts restore printed provenance on reversal, and live purge prohibitions guard reversal of actual mark grants. See docs/mark-events-batch.md and phase4-mark-offers.test.ts.

## Acquired bold text foundation

grantTrait stores a source-attributed, recipient-generation-scoped acquired trait without modifying printing data. Existing effectiveTraits queries consume it; duplicate semantic traits (including punctuated combined printed bold text) create no extra receipt. Trait-grant reversal removes only its exact grant id. Bold acquired text survives blanking and neutralization, while native leave/new-entry clears it. Authorized public cards expose current acquired names and the shared card face appends an acquired-text line; hidden opposing cards omit it. See docs/nightwatch-batch.md and phase4-acquired-traits-foundation.test.ts. The complete five-printing behavior built on this foundation is described in the next section.

## Nightwatch acquisition and conditional benefits

Acquired-trait transitions queue source/recipient-attributed public benefit choices while preserving the prior pending decision. Earned permanent ability/mark benefits are secondary consequences and survive later trait/source loss or reversal of the granting event. Native custody caps apply at sponsor/entry/control transfer. Foreign-character post-attack contingencies retain actual attack loyalty/type/entry through damage cleanup. Trait-conditional ability arrays, attack bonuses and possessed self marks use central current-state queries; target-race/war activation prices share menu, target preview and payment logic. See docs/nightwatch-batch.md and phase4-nightwatch-five.test.ts.


## Private inspection and per-player payment continuations

The private-inspection five batch (`docs/private-inspection-five.md`) adds per-recipient effect-text payment allocation with atomic aggregate affordability, a serialized optional inspection queue and ordered top-prefix replacement. Actual private inspection uses REV03; source costs remain separate from reversible effects. The specifically sourced Inflexible Plans hand-reduction receipts support native reversal/reversal-of-reversal against the current hand. Host-granted contingency inspection pays the character's rotation and preserves the contingency's face-down state; target menus never disclose its name. All clients use the same semantic choices and chooser-only projection.


## Conflict inspection rewards and source-controlled host actions

`docs/follow-inspection-five.md` documents conflict-linked private inspection/discard continuations that return to the original aftermath boundary, margin and base-Psi rewards, first-rotation entry provenance and supporter-counted ordered deck replacement. Generated enhancement conflicts retain an enhancement origin and no conflict card. Native mandatory hand-discard batches preserve the affected player's discard-order decision and actual reversal receipts. Highest-trait participation is an optional typed permission; reviewed D01 doubles its damaged current contribution only at resolution, and scoped immunity applies only to attacks in that conflict. Source-controlled host actions separate enhancement-controller payment from the attached character's custody and retain native rotation costs.


## Retained deck custody, title guesses and race-scoped inspection

`ActivatedBehavior.hiddenCardAction` shares native activation costs and generation-checked continuations for private multi-deck custody, contingency top-deck return and title guesses before disclosure. Retained entries are excluded from playable outside cards; neutralization and Consultants return restore the original owner's top deck entry. `contingencyInspectionTeeps` supports a player-selected pool with current Psi strictly above both target-faction maxima and aggregate native rotation taxes. Client selection remains local until Confirm.

`ConflictBehavior.opposeOnlyTargetRace` uses current participant loyalty and a persisted declared race. `ignoreParticipantAttackDamageReductions` checks the actual attack conflict, initiator controller, commitment generation and active action before bypassing passive reductions and optional protection offers. `inspectionReward: "race-hands"` serializes each matching faction's private review and resumes the existing aftermath boundary. Character `victoryThresholds` affect ordinary Standard/Major checks while the native agenda-condition path remains independent. See docs/advanced-hidden-inspection-five.md.


## Public type-filtered hand and deck revelation

The branching inspection batch adds trusted `revealCardType` for mandatory public disclosure of matching hand/deck identities and optional native seeded deck shuffle. Public hand receipts are scoped to each card's secret key; nonmatching hand cards and the post-shuffle deck order remain concealed. Duplicate printings are revealed individually, and ordinary public logs preserve the revealed deck identities. The Event path uses REV03 information irreversibility separately from irrevocability. See docs/branching-inspection-five.md and phase4-public-type-reveal-foundation.test.ts; the complete five-card behavior and validation are recorded in that document.


## Revealed prefixes, inspected entry and supported-player choices

`revealUntilCharacterRestore` uses a serializable bounded restoration choice followed by native owner-ordered discard replay. Taking the revealed character is a hand entry, not a draw. `inspectHandForEntry` and the free-location inspection reward retain exact secret-key/generation receipts, beneficiary ownership and live entry legality across private review. Agenda effects share ordinary sponsorship's replacement cleanup and authorized attachment transfers; free locations use put-into-play semantics.

Strict participant traits are distinct from racial/faction restrictions. `singleHighestParticipation` supplies one authoritative highest source ability without Visions in Time's doubling or immunity. `chooseSupportedSide` persists a strategic side choice before rotation; `uniqueLeadingHandDiscard` grants the optional hand/discard decisions to the actual unique leading player, even when the initiator lost. See docs/branching-inspection-five.md.


## Paid succession and conditional character benefits

See `docs/succession-five.md`. Typed replacement terms share atomic role/mark/current-cost checks with legal menus. Native full transfers can award one additional mark per acquired type. Current-mark trait/title discounts affect sponsor and promote separately. Assistant extra points retain source/action lifetimes and distinguish printed text from ordinary assistant status. Current-ability attacked-only and current-mark attack resistance use the native damage pipeline. Continuous ambassador loyalty checks and once-per-source-generation conflict outcome rewards remain authoritative. Babylon-influence opposition is applied strength, with supplying actor/source provenance and no participation commitment. Captain Sinclair preserves raw cost zero with a sourced normalized undefined-cost flag.


## Replacement entry and resolution defense

See `docs/replacement-defense-five.md`. Character entry completion after all replacement transfers supports free promotion with current prohibitions and mandatory source-selected mark purges. Explicit excluded transferred mark types are withheld without a purge event. Serialized entry-purge requests preserve the interrupted parent choice. Intrinsic named personality aliases share identity admission. Babylon-scaled abilities/resistance and live character influence bonuses use native derived values; applied support snapshots the current value and reuses multi-side selection before rotation. Pre-score optional character-target opposition persists source/target generations and offer receipts. Lost-aftermath activation validates the current controlled character host before paying native rotate/discard costs.


## Zathras family and bounded turn effects

See `docs/zathras-five.md`. Explicit family admission permits duplicate Zathras personalities up to twelve globally without changing Limited to Multiple. Replacement does not ban the old entry, while other removal is per instance. Optional paid return requests preserve parent decisions and use fresh owner-hand keys. Lab, Consultants and revival use the same cap. Native conflict contribution reductions apply per character with a zero floor, independent of abilities and fixed/fleet strength. Seeded shuffle uses existing hidden deck-key renewal. Event cost turn rules include special reversal pricing. A generation-scoped combat restriction protects the original actor's current characters without blocking fleet attacks or ordinary return damage. All ongoing action effects retain native disposition and duration checks.


## Conflict conversion and persistent aftermath actions

See `docs/persistent-conversion-five.md`. `convertConflict` changes only the successful physical conflict into an effective enhancement or aftermath, with explicit faction/current-entry attachment and subtypes. It enforces one copy per target, keeps direct aftermath play unavailable, and discards failed/unattached conversions at cleanup. Conversion metadata and counters are entry-local and included in reversible discard receipts. A shared pre-cost continuation chooses fixed or counter-paid conflict strength and a real side without adding participants. The terminal Resolution checkpoint applies persistent aftermath damage through native optional protection and command replay, once per source entry per turn. Restoration actions choose healing, one attachment discard, or both before discarding their source; full healing retains same-turn action prohibitions. Public counters use the authorized card projection and canvas face adapter.


## Passive converted attachments and global opposition

See `docs/passive-conversion-five.md`. Conversion supports explicit ambassador/global destinations, minimum success margins and captured margin metadata included in discard reversal receipts. Typed host restrictions share attack/participation validation. Fleet-owned named counters advance by Ready-round sequence and supply capped, source-dependent ability bonuses. Outcome penalties open generation-checked discard choices before native aftermath continuation. An explicit ambassador-only attachment descriptor follows ambassador assignment without re-entry. Absent-race sponsorship discounts are quoted for the actual ambassador after native racial costs and other entry permissions; Neutral, promotion and other sponsors remain separate. Margin-derived aftermath penalties participate in live ability/neutralization calculations. Active global aftermaths add live Elder/Babylon influence as automatic opposition only to opposable conflicts with a typed positive Shadow-mark initiation requirement.

The typed `chooseAlternateParticipation` conflict policy exposes native, alternate and converted abilities as an explicit pre-rotation choice, preserving source-use restrictions and half-ability receipts. Dishonor certifies this choice in native declaration and snapshot/replay tests. Conflict declaration also uses the shared identity/Unique admission gate both for generated options and for authoritative command validation, so recording a prior Unique use cannot be bypassed by a later copy.

## Council vote timing and independent source history

See `docs/council-timing-five.md`. A serializable vote frame distinguishes council, ISA and player votes, retains actual ambassador entry generations and resumes parent conflict/aftermath continuations. Optional private contingency responses run before ballots and after successful council outcomes; public persistent-aftermath cancellation belongs to the actual ballot owner. Generation checks and native current-ambassador rotation costs prevent stale or unpaid reveals. Cancellation skips vote outcomes while preserving paid costs and independent earlier effects. Deferred council rewards retain their original conflict attribution. Successful-vote enhancement counters provide live, source-dependent Diplomacy and preserve independent trigger history through reversal of the vote-calling event. Race-specific contingency hosts and directed tension operations use native identity and tension clamps. Accepted source snapshots retain already-authorized outcomes after source departure.


## Shared healing and participant attack protection

See `docs/shared-healing-five.md`. Typed activation choices permit explicit any-player use while retaining actor-owned costs and target restrictions. Normal damage, severe damage and explicit revival remain separate operations. Stephen's bounded severe quantity is public and serializable; a paid-effect continuation handles target neutralization during rotation without a second payment. Effective personality groups unify Sarah's printings without changing imported data. Accepted conflict protection follows current same-faction participants and native attack-only damage order, with action cancellation/reversal support. Typed base-ability and recipient-faction mark predicates govern aftermath admission. Optional Ready recovery uses a source-controller queue, exact normal/severe quantities, entry generations and round receipts preserved by discard reversal.


## Conflict control, source prices and reversible targeting

See `docs/conflict-control-five.md`. Explicit ordering layers preserve mandatory first/last priorities, initiative ties and later declarations. Native events choose a full sequence before payment and reverse only their own layer. Conflict creation records source origin and initiation influence cost independently of sponsorship; event-generated conflicts cannot masquerade as agenda conflicts. A scoped conflict-gain policy gates every attributed player gain without canceling losses or unrelated gains. Shared faction target predicates enforce original requirements for initial and replacement targets. Generation-checked public retarget choices and revision receipts prevent stale selections or reversals from overwriting later changes. Empty-conflict discard uses live scoring and captures direct printed initiation mark/unrest deltas for negation/reversal, preserving historical costs and Unique use.


## Additional conflict sources and immediate declaration authority

See `docs/additional-conflicts-five.md`. Typed printed sources generate cardless conflicts while retaining the ordinary declaration: actual supporter commitments, live target-mark strength and conflict-scoped base-ability attack protection remain distinct. Source/target generations and accepted source snapshots bind one-time outcomes across departure. A next-turn open-declaration rule permits unlimited conflict cards with one use of each physical non-card source, independently of extra-card allowances. Immediate event authority reuses native card/war/agenda/enhancement admission and nested choices, reserves all costs, preserves actual source origin and records reversible conflict creation. Per-turn first-action history counts passes and survives restart. Declaration menus keep unchosen hand alternatives private through the shared projector. Eligibility previews that need conflict scoring use an isolated engine because scoring applies rewards.


## First-action conflict contingencies and deferred outcome marks

See `docs/resolution-contingencies-five.md`. Physical conflict placement uses typed participation/first-action admission, private legal host choices and entry-generation checks. The `hostConflictResolved` response occurrence runs after conflict effects and before aftermaths, resumes through nested participant choices and limits one copy per occurrence. Separate contingency gain records preserve the distinction from conflict reward. Historical attack exchanges persist independently of departed attackers. Parlay conversion is a typed Character Enhancement with a live, nonzero ability bonus, source lifecycle and native enhancement admission. Turn-scoped Stakes policies retain accepted source snapshots, strongest-rival outcome margins and native mark operations linked to the original reversible event. Unrevealed contingencies expire at conflict cleanup, while converted lasting effects retain their new host.


## Reactive conflict events and faction comparison snapshots

See `docs/conflict-responses-five.md`. Shared event admission now supports bounded initial action opportunities (including passes), per-player turn limits retained through reversal, explicit conflict initiator/type/mark conditions and actual faction/race/card target scope. Empty-conflict admission scores an isolated state so validation never applies rewards. Current faction-wide character Diplomacy can create a fixed applied-opposition receipt; trait-counted strength similarly snapshots controlled characters and fleets and preserves an explicit side choice when both printed clauses qualify. Neither creates a participant. Native resolution-only opposition suppression retains participant status, rotation and attack eligibility. Mark-payment continuations record source, target and payer entry generations, preventing stale choices from redirecting payment or effect. Native event control and strength receipts retain the existing revision-safe reversal behavior.


## Ordered search and aftermath recovery continuations

See `docs/search-recovery-five.md`. A typed ordered trait search scans the main deck without substituting a player-selected result, excludes events and already selected types, then reuses native hidden-key renewal and deterministic shuffle. Aftermath recovery exposes bounded private or public multi-card choices with source/target/selected-entry generation checks. Separate historical character/fleet neutralization limits and qualifying character participation receipts survive later healing or departure. A discard-retrieval queue publishes the current recovered card, runs the native optional contingency response for each entry, and advances the parent aftermath round once after the queue settles. Source disposition and play history are committed before that queue opens. Actual returned hand keys bind reversible retrieval receipts, preserving later concealment/return history. Private replacement searches reuse named, mark and race permissions without performing or paying for entry; once-per-target aftermath history is retained for discarded instant sources.


## Direct neutralization and explicit character recovery

See `docs/revival-five.md`. Typed event treatment descriptors share native neutralization and damage removal while preserving each printed distinction: optional post-neutralization restoration of applied influence, character-only Destiny payments, any-subset Inner Circle recovery, current-Military text payments and target-bound Vorlon qualification. Multi-target selection and restoration quantities are explicit semantic choices; continuations validate entry generations and link restoration receipts to the stable committed event-play ID.

Direct printed neutralization status has its own reversible receipt. Historical turn bans, casualty records and secondary leader neutralization remain independent. Normal healing, explicit normal/severe removal, foreign participation withdrawal and ambassador-protected demotion use separate operations. Row revisions prevent older reversal from overwriting later promotions/demotions. Rescue removes typed host-damage attachments through reversible disposition receipts, including reviewed Permanent Wound interaction metadata without enabling that blocked printing. Armor, attack weapons and damage thresholds alone do not qualify as host damage.


## Serialized aftermath settlement and affected-player choices

See `docs/aftermath-settlement-five.md`. Aftermath settlement compiles typed effects after validating a selected rotation payer, bounded target entries and a designated victim. Selection stages preserve source, target, payer and pair generations; Rivalry transfers the victim decision to the affected controller while retaining the original aftermath actor. Optional participant selections enforce one per faction and live Techno-mage character/fleet immunity.

Initiator-only aftermath targeting remains distinct from Participant target scope and from who may play the aftermath. Current highest abilities and combined Doom Marks are evaluated at commitment, then native permanent modifiers persist after the instant source is discarded. Native damage checks retain secondary neutralization when an ability penalty lowers an already-damaged target's threshold. Actual capped unrest changes, row transitions and direct neutralization use causal receipts; rotation-payment side effects are excluded from the aftermath's benefit ledger.


## Replacement attachment scopes and blankable character growth

See `docs/character-growth-five.md`. Typed replacement terms can require a current target ability, and replacement attachment scopes distinguish enhancements from aftermaths and contingencies. An entry-treatment marker survives replacement under a transferred text blanker, executes once when text returns and clears on departure. Ignored marks remain physically stored while both kernel and derived faction/character counts treat them as absent.

Live character modifiers can depend on own marks and controlled characters filtered by current loyalty, traits and Inner Circle membership. Ready-bound Psi growth uses entry-bound, blankable counters. Resolution checks fully-healed Psi before conflict processing and during continuations, including rounds with no conflicts; ordinary damage does not postpone Ironheart's departure. A strong Inner Circle prohibition validates the zone boundary independently of ordinary promotion.

Location opposition offers serialize source and target identity, revalidate C49 targeting, and snapshot the current controlled-location count on acceptance. Military doubles that count; the resulting automatic strength creates no participant and remains applied after its source leaves.


## Persistent enhancement policy hooks

The published-original-v1 five-printing worksheet is `docs/persistent-enhancement-five.md` (owner:307, owner:690, owner:1218, owner:1627 and owner:1634).

- `lostAftermathAtMaxUnrest` opens only Lost-on-Won admission for otherwise legal targets at unrest five. The native aftermath filter and final settlement validation retain participant, initiator, type, marks and payer conditions; source blanking and a changing target are rechecked.
- `additionalInfluencePerRating` reuses source-bound scheduled allowances with `allowanceSpent` debt. A ceiling-based live cap cannot refresh previously spent influence after shrink/growth, source suspension, host custody changes or a refund. Expiry and source removal withdraw only unused capacity. `discardIfFactionMarks` is a live attachment condition, separate from entry requirements.
- Conflict-origin rating loss goes through `loseRating`/`transferRating`. Only actual positive losses trigger `conflictLossBlocksNextBuild`, stored as source/entry/conflict/next-turn faction prohibitions. Gain reversal retains its original conflict attribution; applications and independent enhancement losses do not acquire it. Source departure cannot undo a triggered future prohibition.
- `wonWarTargetLoss` settles once against the recorded pre-capture defender. `drawUpkeepCost` produces an authoritative pay-or-discard choice at the closing Draw boundary with source generation, payer, turn and phase validation; `drawUpkeepTurn` prevents duplicate payment and is cleared on departure.
- `hostAbilityFloor` supplies current Psi without altering printed Psi. Printed changes are evaluated first, Psi-creation grants are subsumed by the floor, and supplemental ability modifiers and damage remain effective. Latent Telepath leaving does not remove an already attached Vorlon Enhancement. Blanking/removal removes the source-dependent floor.

Native tests: `phase4-persistent-enhancement-five.test.ts`; semantic client choices: `persistent-enhancement-five-choice.test.ts`; all five matrix routes use `persistent-enhancement-five-fixtures.ts`.


## Conquest occurrence and recapture hooks

The five-printing worksheet is `docs/conquest-five.md` (owner:44, owner:86, owner:605, owner:1248, owner:1469).

- `conquestResponses` snapshots eligible physical source/host generations at the actual capture or visible conquest-capable location-target occurrence. Each occurrence has its own definition-level reveal limit. The private reveal/decline decision suspends and restores the existing pending choice through serialized `conquestResponseResume`; it does not expose a hidden agenda identity. New contingencies do not answer old occurrences.
- Ground Forces converts the same contingency into a Location Enhancement. Its host Military bonus is inactive while face down and is handled by the normal ability/blanking/capture pipelines after conversion. `conflictCanConquerLocation` covers war, explicit capture rewards and generated recapture conflicts independently of current margin.
- `requireHostSponsoredAndCaptured` uses the location's actual sponsorship actor and capture history. Armed Resistance records its entry unrest once, then offers one extra cardless Intrigue declaration per physical source entry per turn. `recaptureSource` binds the generated reward to the original location generation. Winning the conflict and meeting the ten-point reward threshold remain separate.
- `fleetMilitaryWhenAttackingRace` changes the fleet's Military in attack context, including damage exchange and neutralization threshold. Removing attack context immediately rechecks the attacker before subsequent action opportunities, including after post-attack responses.
- `powerFromTensionToward` derives current directed agenda power without requiring an opponent of that race. `onCaptureRaceGain` and `onCaptureHomeworldGain` are instantaneous agenda income from actual foreign conquests, independently of conflict influence gain. Source removal does not reverse completed income.
- `victoryAllFactionHomeworlds` joins the normal simultaneous victory boundary. Species homeworlds count toward the three-homeworld total; only printed faction homeworlds satisfy each faction's requirement. Zhabar satisfies Non-Aligned factions, whereas Melat and Brakir do not.

Native and ruling cases are in `phase4-conquest-five.test.ts`, recipient and semantic choices in `conquest-five-choice.test.ts`, and all five matrix routes in `conquest-five-fixtures.ts`.


## Aftermath redirection and agenda qualification

The five-printing worksheet is `docs/qualification-five.md` (owner:385, owner:983, owner:1179, owner:1238 and owner:1261).

- `simpleAmbassadorTarget` is trusted target metadata, not a runtime text heuristic. Quality Leadership extends only these ambassador-only targets to controlled characters; Neroon supplies a physical-host alternative while retaining additional target restrictions. Faction effects and non-targeting ambassador instructions do not acquire character targets. The existing aftermath choice and final validation paths preserve actor, outcome, participation, marks, per-host uniqueness and both card entry generations.
- `redirectOwnAmbassadorAftermath` follows the chosen Neroon printing and controller. Its personality aliases include the starting Neroon and the reviewed Alyt/Shai Alyt replacement chain, while the imported printing identity remains unchanged. Persistent redirected aftermaths stay attached to the chosen host rather than moving to a later ambassador.
- `agendaUnrestUpkeep` adds a serialized pay-or-blank opportunity at end Ready. It binds source, agenda, controller, Ready round, turn and displayed unrest cost. `agendaQualificationReadyRound` prevents a duplicate charge and survives a reversed enhancement discard. Failure creates ordinary turn-limited text suppression; later source departure does not undo completed blanking.
- `checkAgendaSponsorAtEndReady` reuses the authoritative requirements-only sponsorship gate. Ready sponsors and available influence are ignored, while identity, mark and printed admission restrictions remain. The published Limited-already-in-play restriction is retained. The check runs at the boundary and does not retroactively blank an agenda that becomes ineligible later.
- Rogue uses fully healed telepath admission, a conditional opposition bonus against the Psi Corps faction, a prohibition on acquiring Psi Corps character status and a host-faction sponsorship ban for the Psi Cop trait. These are separate from faction membership, an opposing character's traits, replacement and put-into-play. Host custody, blanking and departure are live dependencies; the bonus cannot create Psi when a qualifying Latent Telepath has left.

Native and source-linked cases: `phase4-qualification-five.test.ts`; semantic choices: `qualification-five-choice.test.ts`; all five matrix routes: `qualification-five-fixtures.ts`.


## Faction obligations and delayed Draw settlement

The five-printing worksheet is `docs/obligation-five.md` (owner:276,351,454,539,1390).

- `scheduleDrawObligation` records a reversible event operation and a next-turn queue item. Draw settlement counts distinct winning conflict initiators or checks actual `initiatedTurn`; it records any resulting gain/loss on the original event receipt. Completed event effects survive source departure. Reversal before collection removes the queue item.
- `nextTurnCharacterPenaltyOnLoss` records each actual conflict-loss boundary once, before aftermath entry. The following-turn penalty affects the faction's live character set and adds with other modifiers, with the ordinary minimum of zero. It is a triggered consequence rather than a continuing source aura.
- `hostActionStartPayment` opens a serialized payment/zero choice before normal Action opportunities. Source and host entries, controller, turn and displayed terms are revalidated. `abilityZeroUntilTurn` belongs to the current host entry and prevents later bonuses from undoing the fixed zero.
- `actionInfluenceDutyCost` exposes a normal faction action and records paid/offered turns per source entry and affected faction. Draw snapshots unpaid active duties into `freeDrawForfeits`. All mandatory free cards are discarded through the native discard-order batch (R2:p113:e7, including Bester); purchases and effect draws keep their existing paths. Blanking/removal before the boundary removes the demand; a recorded Draw consequence is independent thereafter. Reversible enhancement removal preserves duty checkpoints.

Native tests: `phase4-obligation-five.test.ts`; semantic client choices: `obligation-five-choice.test.ts`; all five matrix layers route through `obligation-five-fixtures.ts`.


## Draw-round services and entry-bound consequences

The full worksheet is `docs/draw-services-five.md`: Defeated (334), Drazi Sunhawk (411), Efficiency (429), Elizabeth Trent (440), IPX Official (670).

- `requireTargetConflictInfluenceLoss` validates the chosen ambassador's faction against actual positive, unreversed conflict-origin loss receipts. `hostFactionDiscardsFreeDraws` joins the free-draw policy, retaining all Bester free cards as discards while leaving purchases and effect draws alone. The `any` win cleanup is source-blankable and follows the current host controller.
- `discardAtDrawWhenDamaged` schedules a zero-to-positive native damage transition in the current entry. `discardOnDrawTurn` is independent of later healing or blanking; damage in Draw schedules the next turn. Native entry departure clears it, and reversible removal receipts preserve the saved checkpoint. Non-Aligned sponsorship uses the existing normal-versus-double racial fleet policy (R2:p34:e8).
- `drawRotationCycle` observes actual ready Inner Circle rotations during Draw, including rotations for another cost. It records an occurrence with source/host entries and rotation sequence, suspends the existing Draw choice, then offers a private discard-and-draw or decline. Accepted occurrences survive source departure with their original provenance. Source reentry cannot refresh the occurrence. On completion, regenerate the interrupted Draw choices for the changed hand and costs rather than restoring stale options.
- `drawCrusadeServiceCost` exposes an explicit payment in both the pre-free-draw and purchase opportunities. Usage is keyed by player, behavior and turn across every source copy or reentry. The top Crusade card stays hidden until the choice; the native draw ledger records payment, source entry and pile without disturbing the main deck. Optional services remain available even when the main-deck purchase is unavailable.
- `randomDiscardAtDrawUnlessInnerCircle` uses deterministic RNG and the native simultaneous discard pipeline at beginning Draw. Elizabeth Trent's identity/text-guarded RE published-card correction changes only effective text/provenance. Her existing paid-strength activation now rotates and has `supportOnly`, preventing opposition while permitting side choice for multi-side conflicts. Accepted support remains independent of later neutralization (R2:p36:e6).
- The generic one/two/three-damage event family now requests effect recording. This fixes Not Meant to Be marking a damage event reversed without restoring its actual damage. The resulting direct-damage reversal leaves Sunhawk's already-triggered secondary discard scheduled, as required by the reversal model.

Native and legal-entry coverage is in `phase4-draw-services-five.test.ts`; client decisions in `draw-services-five-choice.test.ts`; stratified whole-card probes in `draw-services-five-fixtures.ts`.


## Council sponsorship and next-vote host policies

`docs/council-host-five.md` records Censure (211), Isolated (720), Shunned (1359), Machiavellian Politics (851), and Ostracized (1048), with the dated R2 entry references.

`ambassadorOnlySponsor` aligns legal sponsor candidates and final validation with the printed ambassador rotation. The first attachment of a sponsored `councilHostPenalty` enhancement opens the native vote and retains the sponsorship response continuation. Passing sets the entry-bound `councilPenaltyActive` checkpoint; failure/cancellation does not. The station gain is a separate completed vote effect and never disappears merely because the enhancement leaves. Reversed removal restores activation and entry counters without replaying the vote.

The live penalty is `ceil(effective Babylon 5 influence / per)`, capped so that this reduction alone does not lower the ordinary pre-damage ability below its minimum. It never increases a zero. Evaluate it in the existing attachment pass before after-modifiers and damage; source blanking/departure removes only the continuing penalty. Active hosts recheck neutralization when station influence changes (R2:p57:e1).

`abstainNoAmbassadors` captures the actual No-ballot ambassador entries in a successful council vote and records reversible `councilAbstention` operations on the event receipt. A later council occurrence reserves those requirements. Ballots offer abstention, while preserving a separately legal Political Pull cancellation choice. Source reversal before use removes only its unused requirements; replacements do not inherit an old ambassador-entry requirement. ISA/player votes do not consume council requirements. League ballots use actual species-ambassador identities and still count collectively.

`nextCouncilRaceAbstention` is a persistent, source-blankable faction-aftermath policy. Reserve the affected race and source entry at council opening, preserve that occurrence through recovery, and discard the assigned source through the native discard-order batch when the round ends, including native cancellation. Requirements created by the currently resolving vote cannot consume themselves. `outcomesByType` supports the sourced Won/Lost Military versus Lost Intrigue admission. Played `convertedSubtypes` preserve actual Lost classification, and Lost-aftermath predicates inspect that effective layer rather than the raw composite printing.

Faction-aftermath entry now records a selected faction when a target exists and retains the actor for a self-targeted, targetless aftermath. Regression fixtures cover Despair's opponent and Political Pull's own faction. Native, client, snapshot/reversal, and stratified card-matrix fixtures are in the council-host-five test and fixture files.


## Hosted boosts, No-vote counters and Ready control

`docs/host-ability-five.md` records Nay-Sayer (978), Pulling Strings (1168), Pushing Limits (1175), Sycophant (1439) and Thug (1535), with dated source references. Raw and effective text are preserved.

`HostBoostSpec` is shared by character enhancements and aftermaths. Authoritative options bind source and recipient entry generations, current host controller, ability, native rotation tax and influence payment. `rotateSource` permits the host controller to rotate a foreign-controlled enhancement; `hostActs` instead gives the character a nonrotating action, preserving the turn-neutralized ban. A zero-Psi character cannot gain Psi through an unspecified ability choice; a wounded teep remains eligible. Ordinary ability-increase prohibitions apply. Usage is once per source entry and turn, including canceled uses. Native source-action receipts track the earned end-turn modifier independently of later attachment removal or blanking. The standard semantic action menu exposes the chosen ability, costs and delayed consequence to clients.

`discardUnlessHostMark` is a continuing attachment condition, suspended by blanking. It starts after host selection, never discarding an enhancement mid-sponsorship before it is attached. An unmarked host is legal to select, followed by discard, rather than an inferred entry prohibition. `delayedCharacterDamage` records the exact host entry, earned turn, amount and source. At turn end it applies native normal damage while the temporary ability still exists, then ordinary expiry rechecks neutralization; departing/re-entering hosts are new entries. Removing/blanking the granting aftermath does not erase the earned damage. Temporary modifiers do not trigger permanent printed-ability growth.

`hostDiplomacyPerCouncilNo` uses the existing live attachment stat pass. The vote round records No races separately from No ambassador entries. Council No counters apply once per final tally even on a failed measure, only for the host's current race. A tied Council's League stage records the collective Non-Aligned No once, never each individual species ballot. ISA and player votes do not apply these counters. Source blanking suppresses new tokens and the ongoing penalty; unblanking retains tokens and rechecks native neutralization. Event reversal of enhancement removal restores counters without re-running earlier votes. The native ambassador-assignment hook transfers `requireHostAmbassador` attachments with the position, preserving their counters (R1 additional clarifications).

`readyControlToHighestInfluence` checks the unique largest effective Influence Rating at Ready, preserving owner and moving the card to support even from its controller's Inner Circle. Ties and blanking prevent movement; faction ambassadors retain R1's no-demotion protection. The Ready checkpoint prevents duplicate application. `boostNonZeroAbilities.toActorAmbassador` targets the current actor's ambassador through the same temporary modifier pipeline without granting sustain.

`targetLoyalToActor` checks current loyalty separately from controller. Thug composes it with existing Nightwatch source/target gates, sponsorship loyalty, conditional Intrigue/Strife, and native temporary mark grants. Real activation-to-replacement and activation-to-Shai-recovery tests preserve the R2 transfer and purge decisions; becoming Minbari does not invent caste membership.


## Centauri court populations and protection

`docs/court-five.md` records Emperor Cartagia (446), Isdrell (719), Jecinda (730), Lady Timov (774), and Lavindra (780), including R2's dated entry, title, sponsor-authority and resistance clarifications.

`selfCountedBonuses` now supports all-faction populations and an explicit neutralized filter. It continues to use current loyalty, authoritative traits, card type and zone; blanking suspends the source's bonus but does not erase a counted card's irrevocable printed designation. Centauri Seeress means Centauri loyalty plus Seeress, rather than an invented combined trait. `psiWhileForeignEmperorTargeted` checks the current direct character target and initiator of a live conflict, in any faction, grants four once, and requires no participation. `ambassadorTraitBonuses` reads the controller's current ambassador; the existing title predicate recognizes actual Prime Minister titles under R2:p13:e10 without inventing racial affiliations. The native reconciliation loop rechecks neutralization when these populations, titles or targeted conflicts change, including source blanking.

`sponsorByRaceTraitDiscount` modifies cost only for a genuinely eligible sponsor with the specified current race and trait. It reuses normal sponsorship permissions, source menu, costs and final validation. A supporting Emperor has no inherent authority; a separate permission such as Hindsight may authorize him. Foreign-race doubling precedes the additive discount. The discount does not waive rotation, neutralization restrictions or normal resources. Discovery and final selection use the same qualified source set.

`discardNamedAndBanOnEntry` uses native discard plus identity bans on every entry method, separately from `onSponsored` racial unrest. Cartagia therefore discards Turhan and prevents reentry even through nonsponsoring entry, without incorrectly charging sponsor unrest then. Native entry generations/participation remove Turhan's supplied strength. Completed bans survive source departure.

`grantTraitAttackResistance` snapshots current in-play character recipients matching any typed trait/race selector and records ordinary end-turn resistance grants on the accepted source action. Lavindra protects all Imperial Telepaths and Centauri Emperors, in any faction, once per matching recipient. Resistance applies per attack, through the existing damage pipeline; it does not prevent event/nonattack damage. Source departure or later trait loss does not erase earned protection, later entrants do not receive it, and generation checks prevent inheritance after reentry. The action provides resistance rather than an ability-score bonus, so R1 does not grant sustain. Native, client, snapshot, real attack, event reversal and five-layer matrix cases exercise these distinctions.

The expanded court pool also refreshes matrix samples. Host-ability probes now distinguish Drakh peers whose loyalty cannot change: Human No ballots do not count for their Nay-Sayer hosts, and Thug excludes them from Human-loyal targets while retaining a legal self-grant. Named Ur'nammu regressions preserve these illegal-neighbor assertions.


## Selectable sponsorship and promotion prices

`docs/pricing-five.md` records Disaffected Centauri (373), Human (374), Minbari (375), Narn (376), and Reprogrammer (1234). The four Disaffected printings remain Neutral (R2:p32:e2); names confer no racial loyalty. Each combines the existing maximum-one-controlled-copy policy with `disaffectedSponsorRace` while in its controller's Inner Circle. This passive permission survives rotation/neutralization, but not blanking, departure or control/IC changes.

`alternatePrice` binds selected character and granting source entries to typed nonstacking sponsorship or fixed promotion. Separate actions preserve ordinary modified prices. The Disaffected path reuses the reviewed positive-surcharge-only own-race base computation. Other reductions are excluded and left unused, while restricted payment allowances remain usable. It grants no sponsor authority or rotation waiver. Native source selection, validation, payment and entry remain authoritative. Pending payer choices may cancel alternate terms before costs and return the same opportunity. Discovery restores transient inspection terms without mutating resources or serials.

`fixedPromotionWithPsiCopAmbassador` offers exactly ten for Reprogrammer when the current ambassador is a Psi Cop, retaining normal ready/unneutralized target and payer requirements and the ordinary price choice. `promoteCorpsDiscountPerInnerCirclePsiCop` belongs to the actual Reprogrammer payer of a Psi Corps promotion, using current IC Psi Cops, including neutralized or blanked printed designations. Discovery selects the best eligible payer; source menus show actual prices and final payment uses the selected one. Affirm Alliance uses its real ambassador payer. Seductive Arguments continues to exclude other reductions.

These price paths create no event-play reversal receipt. Reversing an earlier unrest event changes prospective prices, not a completed later purchase. Actual Subliminal Influence/Not Meant to Be fixtures verify that separation. Native entry, legality, payments, control limits, exact-budget choices, snapshots, semantic clients and the five-layer matrix cover all five cards.

During this batch the owner database independently split Nightwatch Agent's Nightwatch designation into its bold field. The exact printing/body guard now preserves its existing behavior under that normalized split; mismatched effect text remains blocked. Raw provenance and the external data.sqlite change are preserved. This is compatibility for an already-enabled printing, separately audited from the five new enablements.

Temporary price terms clear at the native zone boundary. Promotion payer choices now carry recipient and payer generations, retaining backward compatibility for older choices without those fields. A stale alternate choice remains cancelable even if its selected entry has departed; it cannot silently promote a returned entry at a different price.


## Fleet services and enhancement sponsorship

`docs/fleet-services-five.md` records Security Fleet (1307), Vree Saucers (1647), Nova Dreadnoughts (1021), Babylon 5 War Council (116) and Arsenal of Yesterdays (90).

Fleet `sponsorMinRaceFactions` reuses actual racial faction counts and the existing Llort Bodyguard substitution. `outsideAttackRaceReciprocal` grants both directions through ordinary outside-attack legality, preserving prohibitions and native exchange rules. `sponsorCostMultiplier` multiplies the normal base before additive adjustments, including when the payer's faction already matches the fleet's race.

`readyFleetAttackRetaliation` earns normal non-attack damage after the exchange. A serialized attack-context checkpoint prevents repeated delivery when the damage batch or response window resumes. Readiness is checked after the exchange; neutralizing the source during the attack removes its ready-dependent grant. Attack-only armor and character-only damage protection do not acquire a broader scope.

`neutralizedFleetRecovery` offers source/target entry-bound actions, ready General selection and a chooser-private hand discard. Costs revalidate together before committing, use native rotation/discard handling, and return a clean hand entry to its original owner. Matching uses gameplay identity, not an instance ID. Source text is permission; neither its readiness nor rotating the fleet is an additional cost.

`unmarkedFleetServices` is a live table policy conditional on each recipient faction's current Shadow/Vorlon totals. Fleet sponsorship reductions stack additively; the fixed two-damage repair ratio uses a maximum rather than repeated doubling. Ordinary repair preserves caps, prohibitions, severe damage and rotation and exposes affordable amount choices. Explicit card repair prices remain separate. `sponsorForbidFactionMarks` is an admission requirement, not a later discard trigger.

`characterEnhancementSponsor` extends ordinary payer discovery and final validation only for controlled character hosts. `ownCharacterEnhancementDiscount` computes normal versus current trait-qualified discounts before payment, for every eligible sponsor. Blanking/removal disables permission and discount; readiness limits the rotating payer, not the passive reduction. The existing target-generation and payer-generation checks remain authoritative.


## Combat auras and conflict-scoped damage

`docs/combat-auras-five.md` records Biased Reporting (132), Cocksure (239), Minbari Fighting Pike (911), Munitions Convoy (950) and University Complex (1599), including the dated R2 targeting and Captain distinctions.

`entryHostAnyOf` and `entryHostLoyalToController` constrain enhancement admission without turning an initial target restriction into an ongoing aura condition. `hostMarkWhileConflictType` adds a separate conditional mark through authoritative attached-mark accounting. It checks the actual conflict type, active participant action and recipient entry generation, and does not replace the enhancement's ordinary printed mark or multiply for duplicate commitments.

`damageAttackingParticipantCharactersBeforeExchange` stores an issued conflict grant in the existing source-action ledger. A matching character attack earns a normal non-attack proposal in the prelude batch. All-damage protection, simultaneous prelude commitment, neutralization before exchange, cancellation and saved choices retain native behavior. The grant does not reinterpret return damage, fleet attacks or source departure as a new printed event effect.

`resolutionParticipantNonzeroBonus` is evaluated only for a valid participant in the currently resolving, controller-initiated conflict. It reads current traits and possessed marks, respects ability-increase prohibitions and leaves absent abilities absent. A participating leader's applicable Leadership still feeds the fleet through the ordinary derived-value kernel.

`sameSideFleetAura` shares a live, generation-checked participant query between Military bonuses and source attack immunity. It distinguishes support/opposition sides from controllers and multi-side destinations. An attack-only participant does not acquire a support/opposition side. It grants neither fake commitments nor a self bonus, and checks current source and peer neutralization.

`racialSingleAbilityRoles` reads a live attached location's race, applies across factions to characters with a qualifying name/designation and exactly one positive printed ability, and takes the strongest applicable University bonus rather than summing duplicates. R2 includes Captain Pierce and excludes the multi-ability Captain Sheridan, Captain Sinclair and Ambitious Captain. Printed metadata is never rewritten.

## Character search services and historical race statistics

`docs/search-services-five.md` records Leonard Anderson (793), Lord Kiro (824), Luis Santiago (842), Minister Chorlini (919) and Minister Durano (920), their complete printed clauses and dated R2 decisions.

`retrievalAction` separates rotation, applied influence, lost Influence Rating, chosen hand discard and source discard from the earned search. Typed filters distinguish Babylon 5 fleets, a named enhancement, home-defense fleets and contingencies. Main-deck order determines the first match; arbitrary searches keep an actual player choice. Hand costs bind hidden keys and entry generations. Issued searches survive source departure and snapshot/restart, shuffle failed deck searches, and revalidate selected entries. Discard recovery opens the native discardRetrieve response window, so Lost Opportunities can remove the card while its already-paid costs remain paid.

`attachAmbassador` uses effect entry for a free named enhancement, retaining current ambassador generation, racial host legality and Unique restrictions. It does not consume an unrelated sponsor discount or rotate the ambassador. `normalSponsorWithBabylonFleet` changes only foreign-race doubling; ordinary reductions remain applicable. `promotionDiscountWithRacialLocation` checks live control, location race and homeworld identity. Leadership conditions reject stale fleet generations and canceled participation actions.

`DirectedChangeRecord.before` preserves the actual pre-change numeric value, and tension records now retain their turn as unrest records already do. `restoreRaceTurnStats` chooses one currently altered matching tension direction or faction unrest using its earliest recorded before value this turn, even when that earlier change was reversed. Restoration changes only the chosen number through normal change handling. It does not reverse events, marks, costs or secondary effects, and stale numeric quotes reject before rotation. Existing records without historical before values are not assigned fabricated baselines.

## Elder-mark aftermath history and action locks

`docs/elder-aftermath-five.md` records Ancient Rivals (74), Associates Revealed (97), Blessings (145), Burnt Out (181) and Contact First Ones (272), their complete timing/targets and R2:p24:e7.

`playedMarkRequirements` supplies trusted target-mark requirements alongside native faction-mark gates. `sponsoredCardHistory` records actual sponsorship by the payer/actor even after a card leaves; effect entry does not manufacture a sponsor occurrence. Event records carry `conflictIds` for conflicts underway when played. Shared aftermath gates read exact turn/player/conflict history, explicit global per-turn limits and tagged conflict rewards without interpreting printed prose at runtime or inventing missing legacy history.

`anyCharacterTarget` keeps explicit character targets separate from D02's default ambassador. Multiple legal recipients produce a real saved choice with entry and live-condition validation. Printed mark conversions use the existing purge/conversion and benefit ledgers; an issued source-dependent ability penalty and an immediate Influence Rating loss retain different lifetimes.

`hostCannotAct` blocks source actions and character rotation costs while an attached aftermath's text is active. It leaves passive text, independent healing effects and ordinary readying intact. `hostGrantsPrintedMarks` accounts for a physical attached aftermath mark in both host and faction totals, including purged grants, without removing that physical mark when the text is blanked or counting it twice for the faction. `discardWithoutHostMark` uses native removal once no possessed qualifying mark remains; unrelated marks of that type can keep the aftermath in play.

## Conditional attachment controls and invested removal

`docs/conditional-locks-five.md` records Greed (601), No Alternatives (1001), Overworked (1058), Ties to the Mighty (1536) and Unrelenting Pressure (1603), including the dated R2 ready/replacement/promotion distinctions.

Entry descriptors distinguish missing marks, current rotation, promotion restrictions, ambassador/assistant roles and faction unrest from ongoing discard conditions. `sponsorCostFromHost` quotes the selected host's defined printed cost before ordinary pricing; `variableSponsorApplication` binds a real amount choice to source, host and payer entries before spending/rotation. Investment is a separate mandatory text application and is retained in the enhancement's state and reversible-discard receipt. The existing anytime-discard command exposes X+1 removal to every player at native non-atomic opportunities in every phase, without consuming the pending normal action or choice.

`promotionRestriction` and `promotionPermission` are shared by ordinary and effect-driven promotion and Inner Circle admission. They preserve defined-cost, readiness, control and affordability requirements. Effective Mercenary traits now feed the ordinary bid path. A completed mercenary action advances to Resolution, including a borrowed-character action and an intervening serialized Drakh Chaos choice; it does not restart ordinary actions.

`ready-round-fee` offers an actual pay/decline choice with host generation, controller, quoted cost, declined cards and sustained actions saved in its continuation. `readyResourcesOpen` records the native Ready resource boundary: prior-turn applications clear at Ready entry, and later Ready processing preserves any influence applied during early Ready choices. Independent ready actions and ordinary Ready consult the same live block, while an entry that arrives ready is not reinterpreted as a ready action. Pressure's entry rotation restriction does not re-run after replacement transfer.

`discardOverworkedOnAssistantEntry` observes a real character entry and ignores a trigger that occurred while the source was blanked. This differs from Greed's live Inner Circle discard condition or No Alternatives' unrest threshold. Agenda replacement requires a Major when the target faction is locked, and the operation's acting player distinguishes a prohibited self-discard from another player's direct discard.


## Elder fleets: racial admission, marked Military duties and sustained resistance

See [elder-fleets-five.md](elder-fleets-five.md), exact owner printings 1333, 1334, 1335, 1632 and 1642 (published-original-v1). `FleetBehavior` separates normal-cost any-faction sponsorship, mark thresholds, current Shadow War, location-family prerequisites, leader racial loyalty/no leader, and enhancement racial loyalty. Marks alone do not make a Neutral enhancement Shadow/Vorlon. These restrictions govern both direct attachment and targets selected by enhancement abilities; untargeted global effects remain legal. Fleet mark gates participate in shared surcharge and played-mark history.

`readyFleetAura` contributes to pre-damage Military across faction boundaries and includes its own ready source. The aura participates in automatic neutralization reconciliation when its source rotates, blanks or departs. `supportMilitaryMark` and per-fleet rotation purposes distinguish support, opposition, attack, repair, unrelated rotation costs and forced rotation effects. Vorlon marked-support priority suppresses other rotations by that fleet and actor passing while a legal required support exists; it does not choose a conflict for the player or lock other cards.

A `sourceMilitary` sustained boost snapshots current strength once. `damageResist` ties Cruiser's resistance to the same target entry and ongoing source-action lifetime as its Military aid, independently of a prohibition on increasing abilities, so sustain, source interruption, preservation, cancellation and scoped reversal agree. The target's neutralization uses existing aid-to-source cascading; direct discard is not neutralization. First-point attack protection remains distinct from resistance and is evaluated for each attack packet, including resistance-bypassing packets, while ordinary damage is unaffected. No extra event or conflict participant is created by aid.


## Rotation and departure reactions

See [rotation-reactions-five.md](rotation-reactions-five.md), original owner printings 186, 417, 790, 1628 and 1644. Typed `participationDamage` and `discardDamage` descriptors feed a serializable character-reaction queue. Each choice keeps its actor and target-entry generations, explicit decline where optional, and a separate interrupted pending-choice frame. Capture discard eligibility before removing attachments and resetting source entry. Damage is nonattack damage through the ordinary kernel; it creates no attack, participant or reversible parent-event effect. Multiple participation callbacks in one physical rotation cannot duplicate Vizak's charge. Leading and attacking do not satisfy the support/opposition trigger.

`lossPerSponsoredRace` executes at real sponsored-character entry, in every faction, rather than generic put-into-play/replacement or passive presence. It creates a permanent current-ability modifier and is a secondary consequence rather than a direct sponsor-event reversal receipt. Neutralization leaves this text active; blanking suppresses new triggers without replaying missed occurrences.

`readyOnlyDuringReady` shares the ordinary ready-action and Ready-round gate, including the direct supporting-sponsors ready path. `schedulePowerBonus` stores an acting-seat, due-turn consequence independently of its source. End-turn settlement consumes it exactly once even if the character leaves play or its original action is canceled. Permanent power gain and a later larger loss are separate operations; expiry must not simply erase the gain. Existing blanking protection prevents blanking Lemm. The typed fleet opposition-mark gate composes with the prior elder-fleet marked-support priority, leadership and enhancement admission.


## Crusade command support, bounded healing and safe leader readying

See [command-support-five.md](command-support-five.md), published-original-v1 owner printings 733, 734, 755, 882 and 883. Matheson's menu uses the existing explicit teep eligibility and sustained ability primitives; sustain validation selects the matching boost kind and ability rather than always assuming the first menu option. Validated modes are filtered through shared activation availability so an unavailable target mode is not offered. A bounded normal-healing mode records the source/target generations and chosen mode before any rotation or payment, then rechecks the chosen amount and legality at commit. It removes the selected available normal damage; severe damage remains separate.

Typed controlled-fleet sponsorship reductions use effective fleet loyalty and instance-level Psi Corps classification, including neutralized controlled fleets. Native foreign-cost multiplication and ordinary cost modifiers remain in the price pipeline. Named-attachment promotion reductions preserve the Inner Circle surcharge and normal promotion restrictions.

A pure projected-state leadership check removes the prospective readying leader's contribution and compares actual normal damage with pre-damage Military. During normal Ready it also accounts for other declined leadership and sustained boosts; retained actions still contribute. The Human Support Fleet regression distinguishes declining its aid, which can force Gideon to remain leading, from sustaining it, which can permit him to ready. Readying with preserved leadership is distinct from ordinary readying. Necessary leadership is retained before Ready clears actions, including action-specific sustain choices. This prevents a check performed too late from accidentally dropping Gideon's leadership and neutralizing his fleet. Other leaders, repairs, blanking and recipient/source departure remain authoritative.

Faction-qualified conditional ambassador-assistant access reuses standard assistant costs, ability boosts, sponsorship reductions and sustain. Targeted Psi opposition doubling runs only at resolution and changes contribution rather than the card's Psi. Kirrin's resolution opposition is passive automatic strength; it does not create a participant or make the conflict contested.

## Faction services, targeted marks and ordinary borrowed healing

See [faction-services-five.md](faction-services-five.md) for Doctor Franklin 389, Lindstrom 808, Lise Hampton 812, Mr. Adams 944 and Mr. Chase 945. Emperor Mollari II 448/449 remain blocked on the separately reviewed immediate Free-entry permission, and Emperor Mollari 447 remains blocked on optional replacement-transfer provenance; no partial discount implementation is enabled for them.

`targetedMarkRequirementIncrease` adds a live requirement to positive typed mark gates when a card explicitly targets the current faction or a card in it. The helper checks only the added requirement; ordinary base requirements remain in their existing play pipelines. This distinction preserves enhancement-host queries that are independent of affordability and base marks. Conflict, event, enhancement and aftermath target selection/commit paths share it. Passive text survives neutralization and follows control, blanking and departure.

`sponsorEnhancementTraitDiscount` applies once per source when any listed trait matches and the actual sponsor is a character. `additionalInfluencePerWarPair` counts distinct unordered pairs of different races at war; its controller must be at peace. The existing source-generation spending ledger preserves consumed allowance across reconciliation, changing wars, suppression, departure and control transfer. It does not increase Influence Rating or power, and same-race civil wars do not count.

`healing: standard` borrows the normal character-heal result without rotating the recipient: remove normal damage from a face-up character; remove one severe token from a neutralized Inner Circle character; or unneutralize and clear remaining normal damage when no severe token remains. Newly neutralized characters and independent healing prohibitions remain ineligible. Any-player permission validates Doctor Franklin's actual source rotation/action cost. `discardWhileNamedInPlay` enforces live named coexistence across factions regardless of the other character's blanking or entry method.

`psiSpecificModifier` is reviewed typed event metadata, not runtime prose matching. Under R2:p65:e1-e2, Lindstrom's native first-match search accepts positive and negative modifiers specific to Psi. The current enabled pool supplies Ego Boost, Psychic Blunder and War of Information; generic all-ability bonuses, ability conversion and Psi-derived amounts are not certified as Psi-specific modifiers. The source rotates and is discarded as costs before the private search/shuffle, including failed searches. Preserve the existing issued-search continuation after source departure.

`targetParticipantInInfluenceTransfer` admits Mr. Adams' chosen +2 ability only for an own live participant in a conflict capable of giving one faction influence while costing a different faction influence. Capability is distinct from the current winning side. R2:p75:e5 permits choosing an ability other than the committed ability; native Psi eligibility still prevents creating Psi from zero. The bonus lasts to end of turn and does not depend on sustaining Adams' rotation.

## Drakh sponsorship and queued character searches

See [drakh-search-five.md](drakh-search-five.md) for owner printings 286, 1252, 1324, 1348 and 1355. `drakhAmbassador` recognizes the owner printing's racial/role identity as well as the legacy seed representation. First installation retains the ordinary race, pays printed-cost sponsorship through a chosen non-Drakh Inner Circle character, promotes/assigns the new ambassador and adds the Drakh designation; it does not grant Standard Victory eligibility. Hand and sponsor entries revalidate before costs. Subsequent sponsorship needs a Drakh sponsor and uses normal Drakh racial prices. The newly certified Drakh Ambassador entries cannot bypass sponsorship via put-into-play/replacement methods.

`onSponsorDrakhSearch` issues an optional typed search only for actual sponsorship. `duplicateDrakhHandSearch` is an actor-owned hand-discard action requiring another faction's live same-name character, with a different Drakh Ambassador result. The filters distinguish Drakh racial/type identity from an Ambassador's Assistant or an Inner Circle position. Issued searches are serialized independently of their source's later zone. A public offer precedes private generation/key-bound options; declined searches do not shuffle, while accepted empty searches do. The queue suspends and restores an existing pending response/action. Restored action menus regenerate after retrieval so newly acquired cards are available without adding an action.

`retainedAftermathHistory` records actual aftermaths still in play after their play/attachment transition, not merely attempted plays or existing attachments. `searchRetainedAftermathCopies` consumes that turn's controller history at the terminal Resolution boundary before Draw cleanup, allowing neutralized Sh'Sak to use his text (R2:p110:e1-e2). Select zero or one copy of each distinct eligible name with the shared client multi-select/Confirm flow; repeated qualifying plays do not increase the one-per-name limit. Public history does not expose private search options.

`ignoreLedFleetNeutralization` skips only the automatic leader-neutralization consequence. Rimush's permanent `printedPayment` is rechecked separately from his chosen live led-fleet target and +3 temporary Military; a current-ability bonus cannot fund it and cancellation/reversal does not refund it. Shared leading-fleet validation rejects a supplied unrelated fleet instead of silently falling back to the first led fleet. `attackedResistancePerAbility` optionally filters the attack ability and rounds an invoked fraction upward; Shar'kali uses half current Psi only while being attacked with Psi, per R2:p15:e9. `requireActorDrakh` and `requireActorUnrestAbove` preserve any-Drakh-player access to Shiv'kala while rejecting the unrest-one no-op (R2:p109:e9).


## Council actions, location recognition and result obligations (council-five)

A New Era owner:15, A Time for Peace owner:20, Diplomatic Recognition owner:369, Mutual Understanding owner:954 and Point of No Return owner:1106 share the existing ordered council vote continuation. New typed council result actions handle an opposable-Military subset, current station values, Yes-voter scheduled influence, source-entry discard and permanent recognition of a location's loyalty. Any-player `council-call` commands validate the actual payer, ready ambassador where required, source/target entries and every rotation tax before paying. Point of No Return rotates only the caller's ambassador.

`councilSuccessPenalty` receipts bind once-only delayed station losses to each affected conflict, including when opposition was zero; event reversal removes outstanding obligations and reverses actual linked losses. `global-entry-ban` is an admission rule for ordinary participation, attacks and newly joining leaders, preserving existing commitments and nonparticipant strength. Existing scheduled-influence receipts undo future Mutual Understanding grants independently of printed payments. Source action identity survives the vote continuation for scoped cancellation/reversal of ongoing opposition. Location `loyaltyRace` survives recapture and source departure while raw race remains unchanged; recognition restores captured inherent text without removing separate blanking. Live Point of No Return behavior supplies a global building ban, event target protection and sponsor-only draw. See docs/council-five.md and native/client/matrix fixtures for exact printings and validation.


## Mark-pressure boundaries and occurrence reactions (mark-pressure-five)

Owner 388, 1329, 1373, 1393 and 1454 use typed beginning-turn unrest floors, end-Ready faction-mark spending, live additional Vorlon play requirements, accepted marked-card-play observation and immediate optional Corporate promotion. `requiredPlayMarks` composes ready unblanked sources with positive requirements across event, sponsorship, conflict and aftermath validation, including the target-local Vorlon Rescue condition. The effective requirement is captured in the event receipt before reaction rotation, for correct reversal pricing. Shadow Contact rotates as a forced effect without charging a rotation cost.

`observedMarkedPlays` deduplicates the event/aftermath/sponsorship/revealed-conflict histories; stored keys are canonical so restore produces identical settled states. Hidden declarations and mere contingency placement are not executed as marked plays. Techno-mage reactions isolate their effect recording from the triggering card, use native nonattack damage/protection and normal source departure, and cannot be refunded by reversing that card. Its keyword reuses existing normalized inherent traits without changing imported data. Corporate neutralization issues generation-bound `promotionReactions`, with a public accept/decline choice and saved parent continuation; Free waives cost and sponsor rotation while retaining ready-target and promotion-prohibition requirements. No sponsor/entry triggers repeat on promotion. Beginning-turn floors and end-Ready spending latch by source/turn or source/Ready round; later blanking/removal does not retroactively undo completed unrest or payments. See docs/mark-pressure-five.md for exact printings, R1 and R2:p113:e11 decisions and validation evidence.


### Participation policies (participation-policy-five)

Typed `participationPolicy` operations store turn-scoped, serializable policies with event provenance, conflict selection and recipient entry generation. `leadership-risk` gives live participant Leadership and records delayed loss neutralization on the original event; `racial-fleet-bonus` counts current participant fleet race types, excluding Neutral and retaining neutralized participants. The stats layer supplies both through normal pre-damage modifiers and threshold reconciliation. Bonuses apply to current controlled participants, including qualifying leaders, rather than every card in play.

`highest` adds a non-conversion participation option to one chosen conflict. The unique highest ability is determined when rotating and the commitment retains its source/effective ability thereafter; it grants neither Leadership nor exemption from printed participation restrictions. Conflict choice reuses the generation-checked `event-target-conflict` continuation. Target-local event discounts are considered before declaring the event unaffordable.

`own-conflicts` restricts new character/fleet participation for the targeted faction for the remainder of the turn; existing typed faction/card targeting determines the allowed subset, including accompanying leaders. `full-ability` restores only support/oppose contribution during Resolution using a virtual undamaged/unneutralized view. It does not heal, ready, cancel the same-turn action ban or transfer to a replacement entry. All policies use existing `participationEffect` reversal receipts; source events normally discard without cancelling issued effects. See `docs/participation-policy-five.md` for sources and validation.


### Conflict admission and support extremes (conflict-boundaries-five)

Conditional `participationPolicy` operations can freeze the already-initiated conflict IDs for My Hands Are Tied, while leaving ordinary Not Our Concern admission open to future controller-initiated conflicts. The condition is checked at event resolution and the policy lasts through that turn. Faction targeting includes explicit race targets and cards in the faction (including an initiated conflict card), per C49/R2:p76:e8.

The next-turn `military-elder-fleets-only` turn rule admits only Shadow/Vorlon fleets into Military conflicts, including attack paths. A leader cannot accompany a fleet when that would introduce a prohibited character participant. Issued rules survive source departure. Conflict fields independently express initiator-race participation, war-fleet-only attack permission and uniquely lowest influence/power initiation requirements. Attack restrictions count as participation restrictions for Further Gains/Empire Builder classification; highest-ability permission cannot bypass them.

`rewardSupportExtremes` includes every active side at zero, pays all maximum sides first, then applies losses to all minimum sides. It records ordinary conflict gain/loss provenance and determines the initiator's Won/Lost result from actual influence gained without loss, per Prey on the Weak's specific ruling. Capability queries recognize those printed possible gains/losses independently of the current outcome. Existing unique-leading-side rewards remain separate.

The supported-side continuation now accepts a still-valid ordinary participation ability and preserves a chosen conversion, without reopening the conversion picker or silently choosing another ability. Generation, current permission and source/effective ability validation remain authoritative. See `docs/conflict-boundaries-five.md` for exact printings, source decisions and validation.


### Racial events and end-turn recovery (racial-event-five)

The typed `raceDrink` recipe distinguishes the existing Taree treatment from Brevari!/Flarn, including a second damage race, Human forced rotation and Brevari's nonzero-only boosts. Flarn retains generic zero non-Psi ability increases. Species membership, intentional own-damage legality, normal non-attack damage, temporary Strife, attack resistance and available-influence application reuse the established pipelines. Existing Psi can benefit; zero Psi and absent Military are not invented.

`racialEvent` operations and `racialChoice` descriptors provide actual unrest-increase selection, a zero-or-more fleet rotation selection and current Narn-character resistance. Power Play grants Shadow Marks equal to the actual unrest increase, not the requested new level; unrest is a cost tracked in change history separately from reversible marks. Reputation pays normal rotation costs/triggers once and fixes the mark-plus-fleet quantity when played. Source/recipient generations are validated before commit.

`endTurnEventReturns` stores Wisdom's play-time eligibility and a serializable three-way hand/deck/decline choice at turn end. Leaving the discard entry cancels an unused offer. Reversal removes the permission or returns the unchanged recovered event to discard, without restoring a whole turn. Recovery and normal event-source departure do not prolong temporary resistance. `enterPlay` now clears the old entry's temporary attack resistance; native responsorship exposed and verifies that lifecycle fix. The older suspended-free-trade backlog assignment now references Popular Tariffs (1112), instead of duplicating Pride of the Kha'Ri (1132); this removes a generator validation failure and permits current reports to regenerate. See `docs/racial-event-five.md`.


### Retained aftermath control (aftermath-control-five)

Retained `aftermathControl` metadata binds learned participation permissions, fleet-attack designation and turn-bounded ready/sustain restrictions to a host entry. Source removal/blanking and host replacement use the shared lifecycle checks. Learned permissions preserve the actual source ability and normal prohibitions; multiple valid memories require a public ability choice. Walkabout forbids sustain only next turn while independently tracking its longer ready ban and end-of-duration discard.

Accepted conflict `attacks` history records attacker/victim seats and victim type even without neutralization. No Mercy uses idempotent contextual Strife grants for current and future own fleets attacking the designated player's fleets, with shared-controller/source/host-entry dependencies and persistent depletion. Distinct Quality Leadership redirects stack without placing unconditional marks. Master of Deception extends the ordinary ready receipt with `withdrawOnlyConflict` and `noRepeatOnlyConflict`; declining ready fees cannot install the effect, and reversal restores only eligible withdrawn commitments and the matching guard. Public Resentment's beginning-Action choice pays current unrest or records an actual bounded unrest increase once per round. See `docs/aftermath-control-five.md` for exact printings, historical sources and validation.


### Conflict allegiance and reusable strength sources (conflict-allegiance-five)

Typed paid-strength multipliers reuse the existing quantity and faction-side continuation; beneficiary-only authority belongs to the affected faction even when another player controls the enhancement. Spend-all counter sources share that continuation but do not inherit Probes' discard-at-zero behavior. An absent counter is normalized to zero when paying, so a zero-strength action cannot corrupt later accumulation. Win counters use occurrence keys at ordinary and multisided outcome boundaries, including missed blanked opportunities, so restored text cannot replay an old win. Costs and applied strength remain distinct from live activation permission.

The global opposed-elder support policy checks fleet racial allegiance and character marks separately, using the initiator's current faction marks. It restricts support admission to opposable conflicts, preserving opposition, attacks and prior commitments. Faction character ability adjustments and location bonuses use live affected-faction/attachment rules. A Shadow-mark conflict must directly target the Vorlon Allies location; multiple simultaneous targets give one bonus. War Fever's targeted tension is evaluated once when support is applied, while its faction Diplomacy penalty remains source-dependent. See `docs/conflict-allegiance-five.md` for exact printings, sources and validation.


## Corporate group services (owner:611/1135/1243/1302/1524)

See [corporate-services-five.md](corporate-services-five.md) for source decisions, exact printings and tests. Typed group descriptors provide a once-per-card union sponsor/promotion discount, a controlled-character population allowance with spent-capacity preservation, a real character sponsor trait gate and current ambassador ability/printed-mark benefits. Activated services capture explicit multi-character ready selections and resume ordinary nested ready fees through a serializable queue; named owned-discard recovery uses actual instance choices and a recorded previous-turn won-war target condition. Normal damage removal stays separate from repair restrictions. Participant Weapon blanking snapshots every live character role, including attackers and leaders, and creates independent turn-limited suppression. Accepted pass history compares the target with both substantive actions and the actor's own pass; optional restoration is a separate bounded choice. All source/entry/turn requirements are revalidated before payment.


## Player interventions and gain history (owner:674/703/939/1504/1564)

See [event-interventions-five.md](event-interventions-five.md) for printed clauses, source decisions and validation. Typed event predicates and ordinary modes expose permanent supporting-character takeover, player-targeted enhancement discard, owner/any-player prevention payments, selected discard versus a conflict-income prohibition, and fixed application based on real current-turn gains. Public serialized continuations preserve payer/chooser authority, source event operation receipts and entry generations across nested discard ordering. Printed prevention has a separate `prevented` fact; it does not erase the event's play or pretend to reverse it. Control/row reversal and discard snapshots preserve original control without undoing later unrelated entries. The central gain pipeline enforces target-seat `no-conflict-income` rules only for conflict rewards. Gain operations record their turn; R2:p140:e11 restoration of a loss is recorded as a new gain sourced to the reversing event. Temporary influence and direct rating modifications stay separate. Trivial Gains quotes actual target-dependent costs and uses ordinary effect-text payment/loss reversal, leaving printed costs distinct. Protected ambassadors and non-discardable characters are excluded from effect selections.

Event loss restoration through Not Meant To Be records a genuine gain under R2:p140:e11; scoped aftermath undo continues to use its existing restoration semantics. The unchanged council-outcome/Grievance regression explicitly distinguishes these paths. Validation for this batch passes 26,165 full-suite tests including 18,042 matrix cases; see the worksheet for focused evidence and provenance.


## Homeworld and attached fleet services (owner:121/134/285/895/1449)

See [homeworld-services-five.md](homeworld-services-five.md). Typed Multiple Homeworld descriptors distinguish ordinary sponsorship from free Limited replacement supplied by any player. Replacement retains the old controller, transfers direct attachments with their nested descendants without replaying entry, bans the replaced Limited identity and creates persistent racial Homeworld/loyalty state. That identity survives capture and text blanking, gates global racial uniqueness and clears on departure; reversible removal preserves it. Generic Homeworld checks include the new runtime role.

Activated descriptors expose a revalidated damage/restoration quantity bounded by ordinary spent influence and current Military minus five, and a private five-card draw/keep continuation that returns unkept cards in original order. Highest-ability grants can defer their one-conflict binding until actually needed; ordinary participation does not spend the grant. Caste-conditioned conversions inspect current traits, expire at end of turn and retain source/as ability for real attacks without creating actual Psi. Attached fleet descriptors supply attack resistance from printed Military and automatic Ready damage removal independently of host text blanking. Existing named-host pricing and attached-host discard/heal operations complete Bio-Adaptive Shielding. Cannot-become-faction-enhancement gates apply to target offerings and explicit conversion operations.


## Persistent fleet results and enhancement relocation (owner:47/292/358/641/1325)

See [persistent-fleet-five.md](persistent-fleet-five.md). Conflict conversion now supports the initiator's current agenda as a live attachment host; ongoing enhancement power checks successful converted identity before contributing, independently of agenda-generated power. Typed Babylon 5/Excalibur support permission records Military as both source and effective ability. The filtered main-deck search family includes printed Fleet Enhancements, with first-match selection and ordinary required shuffle.

A serializable conflict-reward choice applies gain/loss/decline under the original conflict's operation context and resumes its aftermath boundary. A typed event movement operation selects a legal different own host without replaying sponsorship; original and destination entry references bound the reversible movement receipt. Global hosts and printed restrictions remain illegal. Activated mark costs expose individual removable marks as selectable tokens, allow costs spread across eligible holders, recheck generations and quantities before purging, and preserve paid costs if an action benefit later ends. Supporting war-location fleet predicates and sampled, rounded-up half-elder Military grants use ordinary action lifetime and end-turn cleanup.


### Fleet opportunity services (owner:111,266,466,865,1403)

`FleetBehavior.aftermathEntry` exposes a real hand-to-play fleet action in the winning initiator's matching-trait aftermath window, with the influence-rating and identity gates. It records a real special card play without consuming an aftermath slot or sponsorship action (R2:p68:e11-e12). `resolutionSupport` separates fixed resolution-only support from an optional pre-scoring choice with immediate directed tension consequences and end-turn discard. This does not change ordinary Military or opposing contributions.

`promotionRotationDiscount` adds an optional, generation-bound fleet choice to ordinary character promotion; the selected fleet and ordinary sponsor each rotate and payment uses the reduced price. Fixed alternate prices retain their own rules. `militaryPerControlledCharacterTrait` counts live controlled character entries (neutralized characters still exist); `damageRemovalBlocked` gates repairs, removal operations and automatic Ready healing while the fleet text is active.

Completed attack occurrences retain original attacker/target generations, ambassador status at attack time and actual damage delivered after resistance/redirection, including first-strike stages. `ambassadorAttackDamage` offers eligible attackers and, where needed, an explicit historical occurrence since the acting faction's last action (including pass), then deals half that recorded damage rounded up. Its ordinary event damage uses existing reversal receipts; printed influence remains paid. Conquest's Chaos award requires attacking and newly neutralizing a fleet and uses half printed Military rounded up, rather than current damaged strength or return fire. Tokens remain local to that fleet.

Typed `state` activation targets are exposed through both authoritative legal action discovery and target selection. A selected Free Trade relation is negated until the current turn ends, without deleting the relation or requiring the source to remain present. Token cost, source legality and selected relation are rechecked before execution. See [the full behavior/source worksheet](fleet-opportunities-five.md) and native/client/matrix fixtures. Headless MatchSession checks prove semantic interaction, not visual canvas usability.


### Combat consequence services (owner:31,710,1164,1195,1436)

Completed attack records retain the conflict, acting faction, source and target entry generations, original target type and detailed neutralized recipients. Actual attack damage and newly neutralized recipients are recorded at the simultaneous damage boundary; return fire does not become an attack by its recipient. Redirected recipients retain their own victim identity. Existing `recoveryNeutralizations` records characters/fleets neutralized in the conflict independently of later healing, departure or participant cleanup.

`EventBehavior.combatHistory` filters real opportunities for a since-last-action fleet attack response or retaliation by an attacked neutralized fleet. A repeat attacker/target history offers an explicit, serialized damage-recipient choice. Ramming evaluates the selected neutralized fleet's current base Military under R1's fully healed/readied definition, rather than using its zero neutralized current ability. Printed-text mark purge uses the existing chosen-holder pipeline and reversal receipts (R2:p82:e1,e8); it is distinct from an orange printed influence cost.

`AftermathBehavior.combatConsequence` supplies bounded, extra effect-text qualification separately from ordinary Lost/Conflict Type restrictions. Intolerable Interference checks the actor initiated the conflict and the selected faction opposed it or attacked an initiator character, excluding any conflict target. Public Apology requires the initiator's actual neutralizing fleet attack, penalizes its ambassador/faction and credits the selected victim; both directly affected factions' aftermath protection applies. Survivor's Guilt remains a non-Participant Lost aftermath on the initiating faction: distinct original casualty entries determine the count, capped by current influence rating. Public top-deck discards use the existing player-selected simultaneous-discard ordering and saved command continuation. See [the source worksheet](combat-consequences-five.md).


### Participation controls (owner:32,489,554,1027,1700)

`ConflictState.suppliedStrength` stores live, action-bound contributions independently of actual commitments. From the Sidelines rotates normally but creates no participant, leader, attack target, participation-trigger event or participant aftermath eligibility. This permits supply through a global participant-entry ban (R2:p76:e6), and permits Hour of the Wolf to preserve one supply action then create a second for the same conflict (R2:p45:e3). Scoring includes these entries while contest/participant queries continue to use actual commitments. Entry generations, action cancellation and current abilities remain authoritative.

Completed attack history retains source/effective ability. Additional Force offers a scoped history/role choice and converts the selected live attack entry to support/opposition without rotating again; an automatic recipient is not forced to pay a rotation cost or take an action. The real attack remains recorded for contested status. A neutralized automatic recipient remains neutralized with zero contribution. A unique conversion receipt removes only the generated participation and restores the original live entry on reversal.

A `next-fleet-half` participation effect consumes only on a true fleet support rotation, rather than an attack by an already-supporting fleet. It binds the original fleet generation/action and halves the final live support at resolution, rounding up. Effect reversal removes that multiplier even after consumption. The same effect ledger hosts turn-limited supply permissions and leaderless opposition suppression.

Selected-recipient combat restrictions apply independently to every fleet in Null Field's zero-to-four public selection; its separate leaderless-opposition mode retains ordinary play requirements and scoped suppression. Fleet withdrawal removes that fleet's actual commitments and linked leader entries from all active conflicts. If it was the only attacking/opposing fleet, a receipt suppresses contest status of the remaining old opposition/attack entries; later entries can contest normally. Reversal removes its own suppression and restores only still-valid original entries. See [the source and validation worksheet](participation-controls-five.md).


## Conflict reward and aftermath benefit choices

`conflictBenefit` and `aftermathBenefit` declare typed owner-printing rewards and payments. Prior-won-war race targeting, generation-bound asset filters and zero-to-N neutralization choices compose with the actual conflict benefit context. The asset owner chooses between exact-target discard and a chooser-private four-card hand batch; public projections do not expose the hand menu. Aftermath settlement chooses ready Corporate/distinct current-Intrigue payers and explicit zero-to-two Destiny purge amounts. Unique opposition attribution includes participant and supplied contributions plus attributable strength adjustments, frozen at actual resolution for later aftermaths. Transfers retain normal floor/prohibition behavior and scoped receipts. Retained faction aftermath influence uses card-local amount and existing direct-rating source reconciliation, with new-entry reset and source teardown. See docs/conflict-benefit-choices-five.md for exact printings, sources, lifetime and tests.


## Selective conflict targets and participant choices

Typed asset filters now compose effective primary types with effective Ranger traits, real-war controller qualification and non-Major agenda exclusions. `targetlessMilitary` permits a Military conflict without inventing a faction/location target from its title. Alternate participation/opposition descriptors initialize before target-specific declaration branches; explicit source choices preserve committed abilities and attack semantics. A serializable participant-tension queue uses validated participant entries rather than supplied strength and records scoped directed-change receipts on either result. `selectiveConflictBenefit` resolves targeted neutralization/discard, excess Destiny-purge substitution with Doom, and ordered bottom-discard placement. Shared optional reward choices support at most one character and one fleet, including an explicit empty set. See docs/selective-conflicts-five.md for exact printings, source review, timing, lifecycle and validation.


## Bilateral diplomacy and war settlement

Typed faction-pair declaration targets are serialized, revalidated and exposed to C49/controller checks, ISA admission and observations. `warDiplomacy` records future-turn bilateral Military prohibitions, original-war-bound initiation surcharges, optional active non-War state termination, current rounded-up half-station support and pre-effect surrender negation. War cost previews and execution share current unrest, target scope and ordinary influence application; race-targeting conflicts cannot evade a bilateral rule through a representative. Ending an original war retires its surcharge without affecting a new war.

Civil War settlement follows highest-tension target admission, reunifies every surviving member and averages directed external tensions in both directions. Agreements retain signing-phase metadata and become dormant/restored across splits rather than being deleted. Free Trade activity, state targeting and observations share this predicate. Exact relation-removal, pair-rule and Civil-War receipts reverse only their own effects; aftermath influence gains retain their play attribution. See [the source/behavior worksheet](war-diplomacy-five.md) for exact five printings, choices, provenance, compatibility limits and validation.


## Deferred political event and round boundaries

Typed political event choices separate a real War pair and optional text-applied influence from the orange cost. Deferred settlement records bind their subsequent direct receipts to the original event play. Armistice checks all current qualifying wars at Draw, with normal Civil War settlement admission. Truce reuses bilateral public rules with an explicit war-only flag; current-turn duration, race-wide targets, location controllers and actual influence application share authority with previews and execution. Race-wide declarations create exact War relation receipts; indirectly canceled treaties and ISA expulsion remain consequences on reversal.

A skipped Ready round bypasses all three R1 steps, retains applied influence/initiative and advances only per-turn bookkeeping. Eligible leadership/ability actions sustain automatically; Disruption has no Ready window in which to prevent that (R2:p32:e5,p45:e1). Council control binds exactly the next Council round, follows inherited control, resolves conflicts by sourced precedence and preserves original voter/ambassador/weight attribution. It does not consume on ISA or generic player votes. Public future political records are cloned and snapshot-safe. See [the source and validation worksheet](political-interventions-five.md) for exact printings, scopes, reversals and test evidence.


## Immediate discard destination responses

Typed `discardResponse` descriptors capture last-known in-play type, loyalty, controller and original printed values before departure. `DiscardResponses` waits for existing authenticated owner ordering, then pauses the enclosing action/Draw continuation for optional source/recipient selection and actual payment. It preserves initiative, source and target entry generations, rotation costs, original-owner hand destinations, full modification reset and hidden-hand secrets. Venlesh has a separate paid prevention decision for each eligible rival; Lurkers removal bans Limited identities. Refresh the restored Draw hand/buy options after a response. No response is an ordinary action, no hand/deck discard creates a from-play trigger, and indirect responses are not added to the causing event's reversible receipts.

`lineOfDuty` selects a current Limited/Unique supporting character through exact completed attack-neutralization history and actual participant-faction eligibility, then uses `lineOfDutyRemoval` to remove and ban reentry before the native immediate aftermath discard. Its target remains eligible after healing but not after leaving/reentering. See [the worksheet](discard-destinations-five.md) for the exact five owner printings, dated source decisions and validation.


## Casualty payments, persistent wounds and neutralization blanking

Typed `casualtyTreatment` choices bind exact source, target and payer entries, with chooser-private hand references and explicit optional decline/multi-selection. Printed discard payments use scoped reversal receipts; orange costs remain paid. Exact-copy discard/demotion preserves identity and protected ambassadors, and indirect discard reactions remain consequences. `lastDamageTurn` qualifies damaged participant leaders and severe damage. Active attached `hostNormalDamageFloor` values impose a fixed normal-damage minimum through healing and boundary reconciliation; typed non-healing removal supports the Vorlon Rescue ruling. Aftermath floor neutralization is excluded from resolved-conflict recovery attribution. `neutralizationBlanking` binds the recipient generation and current neutralization sequence until unneutralized. See [the worksheet](casualty-interventions-five.md) for the exact five printings, sources, lifecycle, reversal and validation.


## Casualty aftermath settlement and conflict history

Typed `casualtySettlement` effects add public generation-bound Soul Hunter, optional Inner Circle sacrifice and exact Doom-holder conversion choices to the native aftermath continuation. Distinct neutralization snapshots preserve row and printed participation ratings; current pre-attack Military is stored separately from base values for attack-qualified rewards. Aftermath-caused damage does not become an original-conflict casualty. Source-dependent foreign-character sponsorship restrictions use the current ambassador race. Named permanent aftermaths remain unique per recipient, and immediate effects use per-target/per-conflict limits rather than a global once-only shortcut. See [the worksheet](casualty-aftermaths-five.md) for the exact five printings, source decisions, scopes and validation.


## Medical allocation, discard provenance and paid proxy healing

Typed `medicalService` actions serialize exact recipient, donor and damage-token selections, including explicit zero allocations, with source/recipient entry checks and native client confirmation. Source departure/new entry clears transient plans. Public proxy healing shares `otherPlayerInfluenceCost` between admission, cost previews and payment. From-play discard provenance is recorded independently of optional response sources, reset on later zone changes, and used for removal-funded restoration. Bloodied uses native base Military, reversible text payments and scoped state/damage receipts. `normalDamageTaken` preserves actual this-turn normal damage across repair for No Escape's named interaction, and the threshold uses base rather than printed Military. See [the medical worksheet](medical-services-five.md) for the exact five printings, sources, token movement, costs and validation.


### Table politics five

The table-politics batch adds typed fixed-type global discard challenges, ordinary paid agenda declarations and an additional enhancement conflict source. Global challenges target no faction and discard only the original live entry. Sponsor direct-rating contributions are reconciled independently of faction control and gain/loss operations; global Free Trade suspension retains the underlying relations. Draw-round station losses carry per-entry/per-turn receipts. Paid directed race-pair choices recheck current fleets and political edges. Seeking Knowledge uses native draw exhaustion followed by private exact hand-entry discard selection and conflict continuation, permitting older hand cards. See `docs/table-politics-five.md` for exact printings, dated evidence, lifetime and validation details.


### Recovery constraints and paid healing

Typed aftermath recovery constraints now attach an optional host-controller release action, block readying, charge the source ability selected for participation, or price readying by current Destiny marks. Release IDs bind the source entry, exact host entry and quoted amount; Ready choices reuse the existing pay/decline continuation. Temporary Inner Circle treatment uses a generation-bound native row receipt and ends at the recovery boundary, including control changes, departure and Event reversal. Per-damage character healing fees charge the actual recipient's controller, respect damage floors/non-healing exceptions, and participate in natural-heal and optional healer-budget validation. Exact enabled printings and the reviewed evidence/validation worksheet are in `docs/recovery-constraints-five.md`. Paralyzing Injury was not enabled; its restoration issue is recorded separately in the backlog.

Ulkesh Kosh's neutralized discard protection is scoped to ordinary supporting cleanup (R2:p128:e5, 2 February 1999). Explicit card discards, timed discards and discard costs remain authoritative and can open ordinary discard responses. Full-restoration choices also reserve recipient-side healing prices before offering heal/both, while preserving affordable attachment-only choices.


### Home council agendas and controlled-location rating

The home-council policy describes a Home Faction ambassador sponsorship requirement, a vacant racial Babylon 5 council seat, a minimum virtual count of own-race factions for sponsorship, and continuous member/conditional ambassador benefits. Native sponsorship keeps the exact ambassador as the only eligible sponsor. The virtual count is a floor, never a new actual faction and never another race's count. Council membership checks actual representatives before granting the vacancy exception; existing abstentions do not transfer a race's vote, and ISA votes retain their membership rules. Member filters use live loyalty, traits, controller and row. Conditional ambassador marks use existing source-bestowed/purged mark accounting, not repeated grants; the same role/condition predicate drives ability and damage-resistance bonuses.

Defense in Depth reuses targeted-Military fleet bonuses, adds controlled-location Military and extends direct influence-rating reconciliation with live own-race locations. The rating ledger handles entry, loyalty, control, blanking and departure without recording influence gain/loss or ordinary power-only bonuses (R2:p29:e6-e9). All controlled locations receive the Military bonus regardless of loyalty. Exact five printings and validation are recorded in `docs/home-council-five.md`.


### Peace and order agenda resources

Activated agenda mode lists use the existing authoritative ability/target menus and source-action lifecycle. Targetless faction-mark costs bind the ability, source entry, turn and exact payer entries without inventing an effect target. Servants of Order uses a first-main-deck search for a Vorlon requirement or pictured mark, then native shuffle, including payment when no match remains. Its single ambassador mark uses the same bestowed/purged accounting as other continuous mark sources; the pictured mark is symbolic and is never counted twice.

Agenda power can count complete groups of possessed faction marks, retained foreign-targeted Lost aftermaths, or selected possessed mark types under Transcendence. Physical Lost card type, target control and in-play status stay separate from blanked effect text. Safety in Numbers was kept blocked after the R1 Species-Ambassador/Faction-Ambassador distinction prevented a sourced interpretation of its power clause. Transcendence overrides influence-only power restrictions, counts its three printed mark types through native faction accounting and supplies a strict unique-highest-power Major Victory. Native global victory predicates can award the unique mark leader for the higher elder at the printed threshold, independent of the source's owner and with normal victory-check restrictions. The exact printings and source worksheet are in `docs/peace-and-order-five.md`.


## Mark and rival agenda hooks

`docs/mark-and-rival-five.md` records owner:378,1496,608,1300,509. Paid nonrotating agenda modes reuse the authoritative target/menu/payment pipeline; supplied conflict strength preserves meaningful side choices without creating participants or contesting a conflict. `targetParticipantUsing` filters an exact live source ability, including alternate ability participation, before applying the normal end-of-turn reduction. `sourceFactionMarkAmount` samples possessed faction marks for a native sustainable ability grant; the sampled end-of-turn grant survives source departure/blanking (R2:p48:e4-e5).

`shadowRequiredPlayDiscount` applies current possessed Shadow marks at ordinary play/sponsorship cost composition, requires a defined printed cost and a real possession/presence requirement, excludes purge-only text costs, and leaves promotion prices unchanged. The reviewed Z'ha'dum Awakened presence gate counts; Conflicting Desires, undefined-cost Confusion in Chaos and Shadow Tech Upgrade do not. Existing surcharges compose before the zero floor.

Signed same-race effective-influence-gap power and a same-race opposing-participant bonus use active agenda policies; Civil War removes the shared-faction power relationship (R2:p104:e12). `warConflictRaceAtFive` supplies reciprocal war-conflict targets through a separate `warConflictEnemySeats` query. It creates no state of war, attack permission, or general at-war discount. The once-per-turn tension action pays permanent influence through the native loss path, not an influence application.


## Character affinities and alternate location promotion

The exact printings owner:57,762,771,801,1567 are recorded in `docs/character-affinities-five.md`. Contextual Psi Corps identity supplies effective race/traits in hand and in play while preserving immutable printed provenance. Targeted-participant doubling is an ongoing pre-damage multiplier, with entry-aware targeting and native neutralization reconciliation; it is separate from resolution-only contribution doubling.

Chosen-sponsor normal pricing complements the existing court discount and counted character aura hooks. A conditional mark from other controlled title holders uses the shared possessed/purged mark ledger. Supporting character/fleet affinities derive current supporting role, Crusade traits or ISA initiator, and the actual leader relationship; they add contribution and attack resistance without manufacturing a second supporter.

Carr's serialized turn policy suppresses owned outgoing Strife damage and incoming Strife damage to controlled characters, preserving normal damage and opposing Strife against controlled fleets. Future entrants share the faction policy; accepted turn effects and receipt reversal retain their native lifetimes. `promote-location` is a generation-bound public semantic action that rotates the named controlled location for an otherwise legal free promotion, with readiness, entry, cost and prohibition rechecks.


### Applied strength and multi-conflict actions

`multiConflictParticipation` and `suppliedParticipation` share a serialized native role/ability/side selector. One rotation commits independently legal conflicts atomically; fixed participation costs and rotation taxes are rechecked. Actual participants receive normal entry/history hooks; Number One and From the Sidelines use separate live `suppliedStrength` bindings and never create participants or contested status. All bindings use the native `activate:default` action receipt; readiness effects retain separate source-entry-bound receipts. Support-only conflicts expose faction sides and never opposition.

`chosenConflictStrength.amount = "influence-gap"` snapshots effective influence rather than power. `powerMatchLeaderWithin` compares nonrecursive baseline power and applies the printed positive-gap limit through normal agenda-power suppression. `foreignCharacterSupport` adds live support without changing abilities. Altruism captures each provider's support at scoring, including supported sides (R2:p1:e1), and offers an optional legal racial-homeworld rotation before aftermaths; its gain and paid rotation remain distinct.

Character `cannotBePsiCorps`, `sponsorForbidFactionTraits` and `factionForbidSponsorTraits` extend contextual traits, Corps classification, grant/enhancement admission and actual sponsorship checks. Underground Leader's opposition additionally checks a live same-entry non-Corps teep target. See docs/applied-strength-five.md for exact printings, source decisions and validation.


### Contingency reveal windows

Typed `actionReveal` exposes generation-bound contingency actions without rotating the host. Bluff records revealing-faction usage across returned copies; Bolstered Defenses rechecks actual participant fleet targets before applying native direct damage. `resolutionEffect` separates a pre-score Psi-source substitution from post-score, conflict-specific Lost-aftermath prohibitions. Accepted effects use existing serialized participation/conflict-policy lifetimes and receipt reversal; they do not create new participation or rerun earlier action triggers.

Contingency placement binds host entry and optionally authorizes foreign hosts. Effective teep qualification and actual active conflict hosts are checked for the selected new modes. Resolution participant marks are captured at scoring. Genuine influence-loss response queues preserve eligible source/host entries, occurrence limits, the suspended parent decision and active seat; ordinary losses and direct rating changes remain distinct. Revealing Hidden Treasury refreshes an affected ordinary action's available choices. See docs/contingency-windows-five.md for exact five printings, source decisions, tests and boundaries.

## Resolution reactions and build responses

`ContingencyBehavior.openingTypeExempt` exempts a printing from opening primary-type uniqueness while preserving physical-card uniqueness. `buildInfluence` responses retain pre-build rating and builder entry until the ordinary action completes. `resolutionReaction` composes native pre-score participation, cloned current-outcome previews, direct post-score opposition attribution, participant-only support suppression and optional initiator tension. `resolutionDiscards` binds mandatory end-of-Resolution discards to designated entries, independently of support reversal. Reactions retain printing occurrence limits when reopening earlier seats in the same window. See `docs/resolution-reactions-five.md` for exact printings, source decisions and discriminating fixtures.

## Conflict verdicts and declared abilities

`ConflictBehavior.verdict` describes authoritative post-score reward choices and their result capabilities. Native target filters can require a non-ambassador Inner Circle character. A highest-base declaration choice belongs to the target controller; the chosen conflict ability is serialized through reveal. Per-player game uses are independent of physical copies. Reveal-time optional tension suspends and restores the ordinary decision, including skipped Action Rounds and immediate declarations. Original-race character admission retains Drakh home identity and distinguishes supplied strength. Conflict transfer receipts retain both native gain and loss for scoped reversal. Exact printings, source locators and fixtures: `docs/conflict-verdicts-five.md`.

## Damage contingency responses

`ContingencyBehavior.damageResponse` composes with the authoritative proposed-damage pipeline for prevention and recipient substitution. Attack batches and authenticated direct-command replay share legal response options, current entry guards, private unrevealed choices and per-occurrence reveal limits. A shared neutralization threshold supplies both prediction and actual application. Direct redirects resolve normal/severe damage and native effect receipts on the actual recipient; original attack return values stay frozen. Separate placement predicates cover effective Teep, current ability minima, exact boldface traits and Shadow War timing. Exact printings, sources and fixtures: `docs/damage-contingencies-five.md`.


### Host tools, selected abilities and elder thresholds

`EnhancementBehavior.hostTool` dispatches paired mark purges, host-authorized negative-attachment removal and location-paid fleet boosts through one authoritative list-choice continuation. Choices bind source, host, recipient generations and turn; payment occurs only after revalidation. `fleetRoleEntries` records actual support/opposition independently of current commitments and respects canceled participation actions. C49 faction targeting includes controlled-card targets, including Dire Consequences reveal eligibility.

`hostChosenNonzeroAbilityBonus` stores the selected ability on the host entry; `hostIntrigueAttackNextTurn` composes an outside-attack permission with existing attack abilities without creating participation. `sponsoredElderLossChoice` uses real elder/Babylon influence operations once per sponsored source entry; `shadowWarThresholdAdjustment` contributes only from active enhancement sources. The Growing Conspiracy uses `hostGrantsPrintedMarks`, preserving native purge tombstones and avoiding double-counted pictured marks. Full decisions and exact owner printings: `docs/host-tools-five.md`.


### Zathras family actions and actual gain recipients

`GroupBehavior.familyZathras` adds a source-bound global count of other Zathras characters to nonzero abilities, gates sponsorship to an actual Zathras sponsor and captures the replacement-to-discard consequence separately from the replacement's optional paid hand return. `entryDestinyTransfer` queues an entry-bound optional source/recipient transfer; `removeMark` uses native possessed-mark accounting without a purge gate.

`zathrasEffect` records typed next-card cost, while-rotated text restoration or Action-Round income interception. Actual committed play history consumes next-card surcharges, including replacement and reversal plays. Restoration composes with native action preservation, cancellation and generation guards. Influence interception makes a single ascending-initiative pass at `gainInfluence`; state-aware transfers and actual-loss reversals share that authority. Protected building remains outside ordinary gains. Source decisions, exact printings and acceptance evidence: `docs/zathras-family-five.md`.

Family membership and enhancement-text restoration also invoke the native ability/neutralization reconciliation. This preserves immediate injury thresholds when a count decreases or a restored penalty becomes active.


Paid expeditions five (`docs/paid-expeditions-five.md`) shares serialized chosen influence applications with source-entry and target-entry checks. `targetPrintedMilitaryPayment` evaluates current printed Military (including printed deltas), separate from current/resting ability. `requireReadyOwnFleet` shares selection and commit legality. Hire Raiders preserves its selected rotation source across the influence choice and caps payment by current Intrigue; ordinary damage/mark and reversible zone receipts remain authoritative. Temporary elder gain receipts are registered before native gain checks, excluded by `permanentElder` from Shadow War/prewar milestones/elder-mark victory and removed independently on expiry or reversal. Over the Brink uses the same live threshold with actual permanent elder ratings. Native semantic list/target choices serve both clients and snapshots.


Conflict entry five (`docs/conflict-entry-five.md`) adds typed `conflictEntryPolicy` / `sortieGrant` operations and a live Mines faction-enhancement policy. Fleet entry hazards execute at actual rotation before commitment/attack; neutralized entrants retain costs without performing the attempted entry. Historical participant seats survive withdrawals and remain distinct from supplied strength. Serialized retaliation choices capture attacker race, recipient entries and their interrupted parent decision. Delayed direct effects append native receipts to their unique parent event operation, separating reused physical event instances. Sortie's optional location action supplies current fifth-Military opposition through native action cancellation/preservation, without creating participation. Unpopular Intervention settles historical third-party war participation once at Resolution entry.


Negation windows five (`docs/negation-windows-five.md`) adds typed `CharacterBehavior.eventNegation` and `ContingencyBehavior.cardPlayNegation`, serialized `MatchState.cardPlayWindow` declarations, explicit source/payment choices, and generation-bound resume data. Incoming event targets and native cost selections are fixed before its body runs, including the four separate event-entry pipelines. Declines resume the original resolver; negation retains actual influence/rotation/purge costs, suppresses body effects, respects Irrevocable and leaves negated Unique events reusable under R2:p57:e6. Private opportunities are offered uniformly to facedown-contingency controllers; actual source eligibility remains chooser-only. `aftermathNegationBans` stores printed-title, recipient and turn, filters both previews and commit, and survives source departure. Printed-name comparisons preserve existing aftermath-per-target uniqueness despite contextual behavior metadata. No universal effect stack or snapshot-based reversal is introduced.


Elder sponsorship five (`docs/elder-sponsorship-five.md`) shares the native marked-card cost calculation across event, sponsorship, conflict/aftermath and contingency entry. `globalShadowPlayDiscount` records the activated source's current Shadow Marks as an action-bound, all-player turn modifier; `shadowRequiredPlayDiscount` adds a live faction-enhancement beneficiary discount. A mandatory purge-to-play is a typed mark requirement (R2:p108:e1), distinct from an effect mentioning/giving a mark; presence gates and undefined cost remain explicit. Marked aftermath declaration checkpoints retain the discounted actual application.

`sponsorUnionDiscount` chooses the best applicable race/trait alternative from one source, without discounting promotion. Samuel Drake adds a supporting Drakh sponsorship permission, a source-only Babylon 5 fleet saving reduced by live Chaos, and global ISA sponsorship occurrence counters at `enterPlay(method:"sponsor")`; ordinary entry does not issue tokens. Entil'zha admission uses persistent Sheridan succession and an explicit named-entry exception, while native replacement still enforces three Vorlon Marks for Honored Position. Effective Ranger One identity is globally exclusive. Delenn's `chooseReplacementAftermaths` uses a serialized zero-to-N choice before payment/movement; mandatory enhancements/contingencies and marks transfer normally, with host-generation rebinding, and discarded aftermaths preserve native owner-order decisions. Ranger-text search is distinct from the Ranger designation used by sponsorship pricing.

Play-controls-five adds reversible turn policies for Babylon 5 loss protection, actor-specific next-card savings and fixed elder-requirement play prohibitions. Shared title bans derive from live named enhancements; Disarray adds a source-bound agenda text/mark and entry/discard lock. Enhancement ultimatums serialize owner choices and generation-bound delayed native discards with event reversal receipts. R1 counts facedown contingency placement as a card play; it consumes the next-card saving without treating its later reveal as another play. Exact sources and tests: docs/play-controls-five.md.

Lasting-outcomes-five extends native conflict conversion with an explicit discard-unless-converted cleanup rule and thresholded outcome sub-operations. Shared delayed influence/Ready-payment receipts capture margin quantities; next-turn automatic support is captured at actual initiation without adding participants. A generation-safe fleet return tears down attachments, leadership and mark links and records owner/identity/turn-scoped sponsorship restrictions. Global Soul Hunter designation checks and war/Military turn histories support persistent results. Exact printings, sources and fixtures: docs/lasting-outcomes-five.md.


## Existing-deck completion: diplomatic states and mark/protection boundaries

`ConflictBehavior.racialTreaty` creates a race-wide grouped Alliance or Free Trade state. Alliance records its two conflict partners separately from all benefiting factions, snapshots income before either gain, and pays its one termination loss per partner when war starts. Trade Pact contributes one actual rating point per distinct active treaty to every faction of either race. A reconciled diplomatic rating ledger makes it spendable, applies it once, and withdraws/restores it with dormancy or disruption without creating gain events; effective-rating reads also account for changes pending reconciliation. Native state dormancy and disruption still apply. Treaty survival does not depend on its generating conflict card remaining in play.

`doubleRacialDiplomacyAtResolution` multiplies actual character Diplomacy contributions of the initiator/target races only in resolution. `targetChoosesMilitary` uses a serializable target-controlled initiation response; `exchangeOutcomeInfluence` advertises both potential beneficiaries and loss recipients to native capability queries.

`CharacterBehavior.firstNewMarkExtra` changes the amount of a new physical mark grant once per type, including ordinary bestowed attachments. `attachWithMarkGain` records the actual additional grant for reversible attachment movement. Conversion, restoration and symbolic agenda marks do not themselves generate additional marks. `initiateHandConflictExtra` reserves the prior-action surcharge and rotation costs, then uses ordinary conflict declaration legality, costs and target choices in an immediate-initiation frame restricted to hand cards. `replaceForeignNamed` permits the specific printed named replacement while retaining the replaced character's controller and ambassador position.

`EnhancementBehavior.personalProtection` stores the protected and protector entry generations at attachment. Its mandatory native attack-packet replacement applies only in Diplomacy conflicts with a ready, non-neutralized protector; the protector does not rotate. Multiple legal replacements expose a mandatory choice. The chosen link is part of the enhancement-discard reversal receipt. Movement and reversal rebind its protector generation, and authorized observations expose the protected character for the canvas inspector without leaking hidden or departed identities.


### Starting unrest and named sponsorship Inner Circle minimum

`CharacterBehavior.startingUnrest` applies during opening selection only; `startingHomeFaction` requires the Home Faction seat designation. `sponsorInnerCircleMinimum` supplies a source-dependent named-card restriction shared by sponsorship menus and validation. Blanking or leaving suspends the restriction; neutralization does not. See `docs/clark-home-ambassador.md` for owner:1692, sources and discriminating tests.

## Near-ready decks: loyalty, aftermath development and agenda context

`CharacterBehavior.factionCharacterLoyalty`, incoming replacement tension limits, per-friendly-player resistance and mutual-one race power share native replacement/stats logic. `aftermathPermanentDiplomacyToIntrigue` runs at positive permanent aftermath development, not stat polling. `AgendaBehavior.speciesInnerCircleAllowance` reuses source allowance spending/suspension and existing species membership; `leagueTiePower` uses native individual species ballots plus a serialized per-vote award marker. `VoteRound.leagueBallotSeats` maps card ballots to controllers for ordinary tie-break votes as well as council-effect continuations. Printed `<species> Ambassador` traits qualify without mutating owner metadata. Contextual opposition uses the authoritative stats path for prospective eligibility; unique-highest Neutral bonuses have a self-comparison guard. `powerPerIncomingOneRace`/`powerPerAlliance` use played factions and active distinct diplomatic states. Total War uses native agenda marks/abilities, war resolution outside conflict income, and actual fleet opposition/attack context. Exact printings and sources: [near-ready-decks-five.md](near-ready-decks-five.md).

Permanent vote power keeps its agenda definition origin in optional `FactionState.permanentAgendaPower` metadata, so a racial-agenda exclusion can suppress the point without destroying a permanent gain when the agenda leaves. The in-deck Abbai/Brakiri species ambassadors use source-guarded normalized opening eligibility; Non-Aligned starter eligibility permits ordinary supporting sponsorship and promotion and does not confer a faction-ambassador role. R1 setup and all exact affected printings are recorded in the batch worksheet.


## War deck completion: constrained fleets, direct entry and discard prevention

`ConflictBehavior.racialFleetSkirmish` shares declaration capability, participant/attack admission and native resolution receipts: one fleet per racial side, ordinary leaders, racial substitution outside Civil War and no faction on both sides. Supplied strength stays nonparticipant. `conscriptFirstOwnRace` combines authoritative top-down deck search, requirements-only sponsorship eligibility and `putIntoPlay`, with generation-bound host/faction choices and no sponsor payment or triggers. Search and shuffle remain REV01-irreversible.

`AgendaBehavior.limitedFleetCopies` grants a controller/race-scoped duplicate limit. Each extra entry retains the exact source agenda generation; losing that source opens a mandatory choice of returned copies, suspending prior pending work and preserving leader rotation while unlinking. `warWinMarginInfluence` awards agenda income separately from conflict income. `withdrawAttackedFleetRace` exposes an optional instant controller choice before attack damage and withdraws linked commitments from the attacked conflict only; Border Raid frees both fleet slots. Target and source generations survive snapshots.

`ContingencyBehavior.preventHostDiscard` intercepts effect discard before enhancement teardown. `CommandDecisionFrame.guardAnswers` and `MatchState.guardedDiscardContinuation` extend deterministic damage/discard command continuations rather than reversing a completed game effect. A reveal consumes the contingency; an actual prevention creates no zone-change reversal receipt. Mandatory orphan cleanup, removal and return to hand bypass discard prevention. See [war-deck-completion-five.md](war-deck-completion-five.md) for exact printings, source decisions, affected pre-existing decks and validation.


## Centauri and Corps deck-priority hooks

See [the five-card worksheet](centauri-corps-five.md) for owner 1386/312/1007/1480/1534 and dated source decisions. `rebellionLocation` adds live rounded location opposition and generation-bound severe neutralization plus independently reversible Inner Circle healing grants. Character `entryFactionMarksRequired` preserves sponsor/substitution versus direct/replacement entry; `doubleStrifeAgainstFormerControllerOf` uses serialized actual controller history and offensive-only damage. Agenda `allCharactersAndFleetsStrife` is a native source-live symbolic mark, `psiWinCounter` accrues once per initiated Psi win, and activated `counterPayment` consumes tokens before income. Typed `psiCorpsCard` extends Corps classification to agendas. `replaceWithoutRotation` waives only native agenda sponsor rotation; `sponsorCorpsIncomeBelow` opens an optional serializable post-sponsorship response with live source/rating checks. `promotionIgnoreAllInnerCircleTrait` unions cost exclusions by instance, and `oppositionLossPermanentPower` uses resolved positive supplied opposition plus a permanent agenda-origin ledger. Full clauses, cleanup, snapshots and reversal boundaries are tested in `phase4-centauri-corps-five.test.ts`, the MatchSession choice tests and all five card-matrix layers.


## Ability-total rotation payments

`ActivatedBehavior.rotateAbilityCost` selects ready controlled characters by current ability, with generation-bound partial selections and atomic cost commitment. `abilityPaymentAffordable` checks whether each offered selection can still reach the required total within the combined rotation-tax budget. Existing per-turn source actions and tension operations supply limits and receipts. `AgendaBehavior.controlledFleetMilitary` and `powerFromHighestOwnTension` use live ability/power calculation. See [Rise of the Republic](rise-of-the-republic.md) for the owner-supplied payment interpretation, exact printing guards and tests.


## Kalain leadership and starting Neroon (31 October 2026)

`CharacterBehavior.ledFleetReciprocalAttack` grants race-filtered outside attacks through a live leadership action, using the existing Military attack, damage and response pipeline. Its `tensionRaces` pair increments both directed tracks once per outside attack. Permission survives leader neutralization but ends with text blanking, canceled leadership or source departure. `cannotLeadFleetNames` adds printed leadership prohibitions to native admission and sustain checks. `discardWhenLedFleetNeutralized` handles Kalain's mandatory discard at the fleet-neutralization boundary, independently of leader protection. No conflict commitments are fabricated.

Exact printing owner:982 uses the existing `startingHomeFaction` mechanism and catalog starting-ambassador metadata; supporting and upgraded Neroons remain distinct. Evidence and validation: [two war decks source review](two-war-deck-source-review.md), `phase4-kalain.test.ts`, the Kalain/Neroon five-layer matrix and both-seat computer setup fixtures. Kalain's effective wording includes the owner's transcription correction while retaining immutable raw text.


## Psi Corps Control completion hooks

See [the five-printing worksheet](psi-corps-completion-five.md) for owner 54/125/445/587/1149 and dated R2/C48 decisions. `replaceEntryOnly` separates restricted character entry from Psi World's explicit replacement exception; `deckConflictInsteadOfDeclaration` searches the first actual main-deck conflict and uses native declaration choices, quota consumption and shuffle with a serialized deck-target continuation. Successful Alfred searches replace Conflict-round declarations; only failure forbids further initiation for the whole turn. Separately authorized Action-round initiation retains its native costs and restrictions. `ongoingHostMarks` and serialized source/host entry state grant physical marks through native mark-gain rules, remove the base grant on source cutoff even after an earlier purge, retain extra John Sheridan bonus marks, and transfer attachments without a second grant. Host blanking does not blank the source. `conflictIncomeVeto` opens an optional pre-score resolution window and blocks only winner income from that conflict. Empathy reuses native conversion and `counterPayment`, with `requireReadyTarget`, `discardWhenCounterEmpty` and a generation-bound conversion receipt. Typed `gestalt` turn grants calculate live opposing non-Corps teep membership and extend simultaneous attack packets with optional recipient/amount allocation and conserved already-computed damage; reversal cancels the grant. `psiAttackSustain` binds the initiator's first qualifying current-Psi supporter to its actual action, and `readyLock` extends native sustain/Ready decisions and public boost serialization without creating a second support action. Neutralization permanently interrupts the lock; its reversal leaves support rotation paid. Public reconstruction descriptors retain the new public grants, damage and sustain fields while omitting Alfred's private deck continuation. All supplied data remains unchanged; Alfred's historical undefined influence cost uses the existing normalized flag while preserving raw Cost=12.


### Drakh deck completion: roles, counterattacks, income, Pawns and participation

See [the full worksheet](drakh-completion-five.md) for owner 406/864/1445/1508/1702, individual source dates and the 3-5 engine-change batch decision. Drakh conversion preserves original faction race while permitting normal Drakh racial sponsorship with a Drakh sponsor. Live `drakhEntire` role grants preserve bold-role versus ordinary-text blanking and expose the native assistant action; the alternative paid row exchange uses a serialized pair/token-source chooser and atomic cost commitment. `existingAbilitiesOnly` sustained boosts include existing Military and implicit character Leadership without manufacturing absent abilities.

Manish'tushu uses native attacks and damage, with private serialized `attackInterruptions` saving the parent after before-attack responses. Child attacks consume rotation and costs but no separate ordinary opportunity or Chaos movement; native post-attack responses finish before the parent resumes or is canceled by neutralization. No attack or reversal restores a historical state snapshot.

Taking Credit uses native first-action declaration, an explicit additional/normal declaration distinction, mandatory-first resolution and turn-bound conflict-income redirects. Economic prohibitions remain authoritative, secondary gains/non-player influence stay separate, and receipts identify actual recipients. The Secret Masters generates a typeless target-bound conflict with Intrigue/Psi support and opposition gated by the target's current modified printed abilities. Last-known eligibility is retained on target departure. Permanent actor/entry-bound `pawnPermissions` allow only the granted rotation/attack actions, including native outside attacks and their actual costs, without changing ownership or controller; agenda departure does not revoke acquired Pawns. Primary permission and redirect receipts have independent reversal handlers. Major Victory counts rounded-up halves per rival and uses the native winner collector.

Work of the Wicked records the chosen one-to-five participation abilities without inventing a printed conflict type. Actual controlled Drakh character/fleet rotations award Chaos once per rotation during the Action Round. Its successful native return-to-hand remains mandatory. Public conflict descriptors expose visible chosen abilities and targets; hidden declarations, Pawn execution and parent-attack continuations retain their privacy boundaries. Public reconstruction explicitly classifies the new state fields.

## Coordinated fleet attack / owner:280

`selection: coordinated-fire` quotes exactly two owned ready fleets, their current entry generations and a common conflict/participant target through native attack eligibility. Both rotations are committed together; event negation retains those costs. A serialized private `coordinatedAttack` frame registers both native attack occurrences, runs native withdrawal/pre-attack windows, asks the defender for one return recipient, then uses the existing damage-proposal/protection/neutralization pipeline in prelude, early and normal batches. Independent first-strike membership is fixed at the early boundary so no fleet fires twice. Each packet retains its source and original target; both contributing attack histories receive credit for a shared neutralization (including Ramming's surviving-attacker choice). Native retaliation and post-attack responses finish per occurrence while the enclosing event consumes one ordinary opportunity. Snapshot/reconstruction classification treats the continuation as private. Completed attack consequences and paid rotations are retained by the ordinary event-reversal ledger. Full source worksheet: [Coordinated Fire](coordinated-fire.md).


## Optional replacement transfers and immediate Free character entry

`CharacterBehavior.chooseReplacementTransfers` offers an authenticated, generation-checked subset before atomic replacement. Native placed/printed marks, temporary grants and independently sourced contextual grants retain their lifetimes and depletion; attached-source grants travel with the selected attachment. Ongoing host-mark counters are allocated out of the aggregate pool before independent mark choices, so discarding a providing attachment cannot leave a detached permanent mark. No replacement bonus or attachment entry hook is replayed. R1 Replace; R2:p99:e9.

`freeSponsorPromoteTrait` exposes `anytime-free` legal actions through the native authority and MatchSession, including outside the Action Round. Free means immediate, no ordinary opportunity and no sponsor rotation (R1 glossary Free), while other entry restrictions and explicit additional costs remain. Sponsorship runs native entry and response handling; serialized private `freeCharacterEntries` continuations restore parent decisions and response queues, support nesting, and are excluded from public reconstruction. Printed text is never evaluated.

`blocksStandardVictory` and `standardVictoryBecomesMajor` are active-source character policies. Conversion only upgrades an already legal Standard/Babylon-5 winner and preserves other winners; it does not grant Standard eligibility or evade Major Agenda restrictions. Exact printings and evidence: docs/emperor-mollari-three.md; R2:p36:e9-e11.

## Replacement services (1133 / 564 / 802)

`entryPurgeFactionMark` declares the entry renunciation treatment: count and purge actual undoubled faction marks, reduce the corresponding elder influence, earn entry-local permanent Diplomacy and remove controlled in-play cards picturing or requiring that mark. A generation-bound counter defers the whole treatment through source blanking. `forbidFactionMarkGain` contributes a live faction prohibition to native mark grants, compatibility and marked character/fleet/location entry. Required-mark removal uses typed `definitionPlayedMark`, never raw text evaluation. Prime Minister Mollari's printed `provide` remains immutable; the effective layer applies R2:p92:e10 `picture` with exact identity/text matching.

`ActivatedBehavior.factionAttackWardRace` records a ward on the authoritative source action, with source entry and rotation sequence. Central attack legality protects only characters of that race currently controlled by the ward's controller. Readying, departure, blanking or action cancellation ends that ward; unrelated rotations cannot create it. Neutralization preserves the existing ward under R1 ongoing-effects rules. No numeric sustained boost is registered, so it cannot be sustained. The shared reconciler expires while-rotated actions and non-assistant bonuses on blanking; native assistant exceptions and explicitly preserved actions remain supported.

`requireTargetInnerCircle` is an activation/target recheck, and `targetSponsorshipAllowance` creates a one-use, current-turn allowance attached to the chosen sponsor entry and source action. `assistantDiscounts.anySponsor` expands recipient eligibility beyond the current ambassador without changing rating, promotions, cost floors or native consumption. A completed allowance survives source blanking/departure and respects action cancellation, recipient generations and turn expiry. Corwin's other mode reuses `sustainedBoost.abilityAmounts` for exactly Diplomacy/Intrigue/Leadership and zero Psi. Both modes use existing semantic mode/target decisions. Worksheet and tests: docs/replacement-services-three.md.

`SustainedBoostSpec.worksWhileNeutralized` preserves a fixed ongoing bonus from a neutralized source under R1 Neutralization, without allowing that source to act again. Source entry, rotation, departure, blanking and action-disposition dependencies still apply. This is distinct from bonuses calculated from a source ability that neutralization removes. Corwin uses this explicit descriptor; legacy source-dependent boosts retain their tested behavior.

## Printed character role aliases and requested conflict/agenda hooks

`normalizedCharacterRoles` preserves printed qualified titles while exposing Species Ambassador and Ambassador's Assistant aliases through catalog metadata and effective trait queries. These roles do not designate a faction leader or remove race restrictions. Safety in Numbers uses the owner-reviewed species role; no card-ID allowlist drives gameplay.

Typed targeted agenda declarations, Limited Strike participation/capability checks, Gunboat first-completed-fleet history and civil-war tension choices, and Father free attachment/private deck search use native authority and serialized continuations. Host-relative beneficiary permission is explicitly scoped; next-action event protection expires separately per actor. Full worksheet, provenance and tests: [requested conflicts and agendas](requested-conflicts-and-agendas-five.md).

## Non-Aligned assistant recipients

R1 v1.3b, page 27, "Species' Ambassador versus Faction Ambassador" permits a
Non-Aligned ambassador's assistant to assist any Species Ambassador within its
own faction. Ordinary ambassador references still mean the designated faction
leader. The native assistance menu now names each eligible recipient, including
supporting Species Ambassadors, without changing the faction ambassador role.
Other factions retain their existing assistant permissions; a Non-Aligned
assistant cannot be borrowed from another faction.

Both ability assistance and the next-sponsorship discount use the selected
recipient. A discount remains bound to that character's entry and cannot be
spent by another character or the faction. Public simulation exports preserve
the non-leader discount permission. Existing faction-ambassador option IDs stay
compatible; additional targets carry their entry generation and are revalidated
before rotation. Control, departure, generation and role changes invalidate stale
targets without applying the assistance.

The heuristic player evaluates each recipient's offered bonus and recruitment
quotes. Native-command regressions in `non-aligned-assistance.test.ts` cover
supporting/Inner Circle recipients, faction boundaries, stale choices, identical
snapshot replay, discount consumption/public reconstruction, hidden-information
invariance, and bot assistance followed by participation or sponsorship.

Validation (2026-11-02): 248 relevant regression tests and typechecking pass.
A frozen heuristic 0.28.1 four-player match (seed 3101, rotation 0) finished
in 22 turns with 784 accepted commands and zero rejections; Fashar assisted
eight times. Full CPU samples, phase timings, memory measurements and source
provenance are retained in `.b5-experiments/non-aligned-assistance-2026-11-02/`.
The targeted regressions, rather than aggregate match action counts, verify
selection of non-leader recipients.


## Diplomatic Advantage and inspection/protection policy (2026-11-03)

`owner:362` now maps to `aftermath.diplomatic-advantage` in
`published-original-v1`, replacing the generic influence aftermath. It requires
an initiator win in a Diplomacy conflict by at least ten strength, attaches to
that player's ambassador and grants no immediate influence. While active it
allows two free draws instead of one. The ordinary count is still mandatory;
without Bester the player chooses one or two before drawing. Bester's existing
mandatory two makes that choice redundant. Replacement counts use their maximum,
so duplicate Diplomatic Advantages and Bester never sum to three or four.
Removing or blanking the source removes its replacement count. A chosen draw
that exhausts the deck keeps the existing R1 Inner Circle discard/elimination
continuation, including after the first card of a selected two-card draw.
The pending count choice and its continuation serialize normally.

Evidence chain: project specification sections 5.4-5.5; supplied printing
`owner:362`; R1 Psi Corps v1.3b (2000-03-10), Draw Round p14 and the Won-aftermath
ambassador example p39; R2 `R2:p12:e10` (1998-11-23, Bester plus Diplomatic
Advantage) and `R2:p31:e7` (1999-08-21, duplicate copies), transcribed in
`packages/card-catalog/data/rulings-r2.json`. No applicable correction was found
in the local clarifications, decision register, errata overlays or published-card
errata in `rule_books/2. Enginechanges.md`; Engine functional changes are not
selected for this profile. This fixes a previously enabled generic placeholder,
not a new influence reward. Confidence: high for the supplied card and these
scoped published rules.

The computer policy uses native legal offers and extra-draw counts, and declines
a duplicate or redundant Bester replacement. Psi Corps Intelligence retains both
printing-specific sponsorship rules; its bot policy covers sponsorship, own-deck
inspection, additional Psi declarations and authorized bottom choices. Inspection
identities are chooser-only and generation/key checked. Personal Protection
quotes ready own guardians and own targets that opponents can currently legally
attack in public Diplomacy conflicts. Quotes include native sponsorship prices,
sponsor rotations and neutralization capacities. They are heuristic risk
estimates, not simulated attack outcomes; concealment withholds them. Native
protection and attack execution remain authoritative. Follow-through preserves
the guardian's readiness and chooses an own protected character.

Regression coverage: `heuristic-inspection-protection-draw.test.ts`, the existing
inspection and human-completion rule suites, the permanent-aftermath card matrix,
and declaration-source telemetry in `card-weight-matches.test.ts`.


## Held aftermath planning and generic-template audit (2026-11-03)

Agent 0.34.0 can pursue a held Diplomatic Advantage's ten-point margin in an
existing public own Diplomacy conflict. Chooser-only `aftermathSetup` quotes
come from the native aftermath validator and legal own targets on a shallow
hypothetical resolved conflict. The quote does not alter commitments or MatchState,
inspect a hidden deck or promise future opponent behavior. Concealed boards withhold
it. Active Bester/duplicate draw replacement, an unavailable target, missing hand
source or exhausted deck removes the plan. No execution rule or payment is bypassed.

The heuristic raises its desired support margin only when currently offered legal
participants can reach it. It stops at the margin, abandons an unreachable goal,
and can value a native boost that closes the committed deficit. Printed conflict
rewards and held aftermath thresholds are deduplicated; an aftermath-only benefit
is capped below an ordinary conflict reward, retaining influence, card, rotation
and negative-ability opportunity costs. It does not predict resolution-only
modifiers or unrestricted multi-turn plans. Native aftermath play revalidates the
real outcome and target after resolution.

The audit found three enabled owner printings mapped to `aftermath.won` (+1
influence), although none prints that reward:

- `owner:2`, A Better Place: requires removal of an own limited Inner Circle
  participant teep and reversal of conflict effect text, preserving the won
  status for aftermath purposes. Those costs/reversal semantics are not implemented.
- `owner:58`, All Alone In the Night: requires outcome-dependent damage to
  opposing/supporting participants using each controller's Unrest, not income.
- `owner:1169`, Pundits: requires Media rotations and changes subsequent
  aftermath eligibility, with a four-Media ten-point success treatment for
  aftermath purposes only. The generic reward implements none of those effects.

These three remain browseable but are blocked in enforced rulesets until their
actual mechanisms and source-linked interaction tests are implemented. Raw text
and artwork are unchanged. None occurs in the shipped default decks. The importer
no longer infers a +1 influence effect from outcome vocabulary, identity-only or
empty aftermath text; aftermath enablement requires an explicit behavior mapping.
Dedicated reviewed mappings, including Diplomatic Advantage, remain enabled.
The enabled owner count changes from 1222 to 1219, blocked from 494 to 497.

This is a correction of unsupported enablement, not a new interpretation of their
printed effects. The source is the supplied effective text for these exact owner
printings; detailed future implementations still require the applicable R1/R2/R3
adjudication. It follows the card-engineer skill's instruction: "An unsupported
effect must fail deck readiness; silently doing nothing is forbidden."

Regression coverage: `heuristic-aftermath-setup.test.ts` and
`aftermath-placeholder-audit.test.ts`, plus the full enabled-card matrix and
existing development/replacement/inspection tests. The generic templates remain
available for explicit engine fixtures; they are not assigned to unknown prose.

## A Better Place, All Alone In the Night, and Pundits (2026-11-03)

Dedicated registrations now enable `owner:2`, `owner:58`, and `owner:1169` in
`published-original-v1`. Exact identity/text guards replace their audited generic
income placeholders; raw text/artwork remain unchanged. Enabled/blocked/overlay
counts return to 1222/494/13.

Authority: specification sections 8, 10, 12 and 15–17; C30–C33; R1 *Psi Corps
v1.3b* (10 March 2000), Resolution/Aftermath pp13–14 and glossary Teep, Limited,
and Irrevocable; local RE (10 November 2006), published errata has no correction
for these cards, and Engine-only changes remain excluded. R2 *Babylon 5 Rulings
Update* (compiled 17 July 2001), A Better Place entries p2:e10–e12 and p3:e1–e3
(22 August 2000, 9 December 1999, 24/11 August 1999), and Not Meant To Be
p81:e11–e12 / p82:e6,e10 / p83:e8. Checked local R2 entries and the
[primary packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf) on
3 November 2026; there are no title-specific All Alone/Pundits entries.
The R3 mirror was inaccessible on this check; no inferred erratum or Engine
functional rule is applied.

A Better Place is a Won Psi Participant aftermath. Its mandatory sacrifice is
one currently controlled Limited Inner Circle participant teep, using healed
Psi eligibility and current entry identity, including legal leadership
participation. The removed personality cannot re-enter. The kernel reverses
actual direct conflict receipts, including influence transfers, unrest and
reversible discards, rather than restoring a match snapshot. Independent
homeworld/aftermath receipts and causal secondary effects are excluded. Original
win status remains available to later aftermaths. Removal, shuffled decks,
private information and protected granted marks prevent partial reversal of the
printed conflict effect; the sacrifice can still be paid when the conflict's
text cannot be reversed, matching the specific A Better Place ruling.

All Alone snapshots each currently surviving support/opposition participant and
its current controller's Unrest. It damages opposing participants on a win and
supporting participants on a loss, including friendly collateral. Attack/leader
roles and pure supplied strength are excluded. Entries are deduplicated and
re-entered/departed cards are excluded. Damage runs through native protection
and neutralization, with direct damage receipts distinct from secondary severe
damage/neutralization. Protection and turn-long name bans apply to the affected
factions; an unaffected player's protection does not forbid the card.

Pundits is Lost and requires at least one ready, rotatable controlled Media card,
including characters, groups, agendas and enhancements with the printed trait.
A serialized multi-selection rechecks source/payment generations and native
rotation costs. One through three rotations permit Won aftermaths and prohibit
further Lost aftermaths. Four or more also give a ten-point success context to
subsequent aftermath legality, targeting and effects. The real resolved totals,
conflict reward and win history remain unchanged. The aftermath outcome receipt
can be reversed separately from the paid rotations; source discard does not end
its conflict-scoped result. Fate Favors' prohibition still prevents playing the
Lost Pundits card in the first place.

Public native quotes expose actual reversible numeric receipts, damage victims,
legal sacrifice/rotation entries, influence costs and newly legal held followups.
They are withheld for concealed board effects and never expose another seat's
hand. Agent 0.35.0 weighs sacrifice and friendly damage costs, chooses one Media
for ordinary useful Won followups or four for a useful held ten-point payoff,
and declines an unmodeled/unprofitable plan. It uses the same validator and
serializable choice protocol as a human. This is bounded current-window scoring,
not future-draw or multiplayer response prediction.

`resolution-aftermaths.test.ts`, `resolution-aftermath-interactions.test.ts` and
`resolution-aftermath-fixtures.ts` cover native commands, illegal neighbors,
source/payment staleness, snapshots/restarts, independent gains, reversal,
neutralization, printed Media variants, own damage and bot choices. The three
cards have dedicated mechanism and sampled type-interaction matrix paths.
Final full-suite and profiled-match evidence is recorded in `tools/import/CARD_EVIDENCE.md`.


## Public Hate Crime and complex replacement planning

Agent 0.36.0 uses native public quotes for Hate Crime's five-point Babylon 5
losses and ten-point supporting-character discard. Declaration, target selection,
participation and margin development price reachable thresholds, including the
loss of the player's own Babylon-dependent power and native Babylon-loss
protection. Opposition can prevent harmful thresholds. These are current-board
estimates; future reveals and other players' future actions are not predicted.

Complex character replacement quotes reconstruct the same redacted public world
used by analysis, then run native replacement and rating reconciliation on
independent copies. Quotes include the actual recipient/controller, influence
cost, power/victory restrictions, current abilities, marks, discarded attachments,
and lost commitments/leadership. John Sheridan replacing a foreign Sinclair
remains under the old controller and uses the paid replacement's native mark
transfer policy. The bot does not mistake that replacement for control theft.

Optional mark/attachment and aftermath transfer decisions compare at most sixteen
plans: none, all, individual source/type groups, and all except a group. This
bounds computer planning without truncating the human's legal choices. The chosen
plan goes through the normal generation-checked choice protocol. Concealed board
effects suppress quotes; unresolved private entry/search/return continuations do
not receive a positive modeled outcome. This is bounded immediate scoring, not
exhaustive subset search or a forecast of later card synergies. The inexpensive
existing Alyt Neroon/Prime Minister Refa quote remains in place.

`heuristic-hate-crime.test.ts` and `heuristic-complex-replacements.test.ts` cover
thresholds, collateral power losses, prohibition, opposition, optional transfers,
foreign recipients, hidden-state independence, bounded plans and snapshot resumes.
Profiling, memory measurements and full validation are recorded in
`tools/import/CARD_EVIDENCE.md`.


Replacement reconstruction also preserves the already-public `uncontrolledGlobal`
and `isaEnhancementRelay` fields in reversible enhancement-discard receipts.
The receipt type and its reviewed descriptor now agree with the native receipt
writer. Unknown fields still fail closed. Private-reference redaction uses an
export-local escaped literal matcher with the existing exact/colon-adjacent
boundary, avoiding a full scan of every secret key for every public scalar.
Regression tests cover overlapping references, literal regex metacharacters,
backslashes, Unicode, hidden-state independence and real receipt reconstruction.

Agent 0.37.0 also settles Coplann's mandatory entry-mark purge, Prime Minister
Mollari's faction-wide treatment, and the Zathras paid return and optional Destiny
transfer through native continuation handlers and the native reconciliation pump.
It retains meaningful choices and prices additional influence payments, known
returned cards, removed board assets, power, abilities and marks. Temporary versus
ordinary influence payment is measured from the native handler. A foreign owner's
returned card benefits that owner. The agent chooses an immediate followup from
fresh chooser-only outcome quotes and re-evaluates at subsequent windows.

Speculation uses a synthetic pending boundary in an independently reconstructed
public world. It never advances to another action/round. Up to sixteen outcomes,
eight successive followups and sixty-four native reconciliation visits are
allowed; quotas are divided between alternatives so paid and declined return
branches both receive coverage. Branch states are created on demand and the last
branch consumes its isolated base. Human option counts remain unrestricted.
Automatic resolution is disabled in these speculative engines; only the three
supported public continuation types are stepped explicitly. Unknown deck access,
opposing-hand access and unsupported continuations stop that branch. No speculative
flag is stored in MatchState or sent through the live protocol.

`heuristic-replacement-followups.test.ts` covers native costs and outcomes,
collateral removal, donor/recipient ability tradeoffs, temporary payments,
unaffordability, foreign owners, Family Zathras discard, stale returns, choice
budgets, privacy boundaries and restart equivalence. Private searches and other
unmodeled followups remain conservative.


Agent 0.38.0 adds native support quotes for Commercial Telepaths, Secret Police,
Security Detail, Espers, Covert Allies and Power Posturing. Half-Psi boosts use
native rounding, exclusivity and eligible receivers; recruitment prices the
sponsor's lost readiness, native sponsorship discounts and prospective
activation. Sustaining a useful group competes with readying it. Snapshot
attachments use native entry calculation, including exclusion of the opposite
snapshot enhancement. Espers prices its Drakh aura and non-Drakh Ready damage.

Security Detail quotes participant Weapons on both sides, including Irrevocable
protection, current conflict margins and native return-damage exposure. It prices
friendly collateral and cannot invent attacks after rotating the only attacker
to sponsor it. Exposure is an estimate for currently legal public attacks, not a
forecast of reactions or an entire combat sequence. Unsupported/concealed boards
receive no positive speculative support estimate.

Recalled to Service compares owned discarded characters using current native
ordinary recruitment eligibility and payable cost, both action costs, influence
availability and adequate held alternatives. It completes the normal event,
target and response sequence. Replacement-only recruits and hypothetical future
private search plans remain conservative. The two new regression suites cover
native command outcomes, sponsorship payment, privacy and restart equivalence.


Agent 0.39.0 scores Carpe Diem by quoting a currently useful recovered event,
then reusing the agent's ordinary event ranking on an authorized hypothetical
hand after native recovery payment. It prices both events, another action and
followup uncertainty, and discounts an adequate held duplicate. Sixteen distinct
public discard definitions are considered consistently at action/target windows;
human legal targets are unrestricted. Recovery chains and unreviewed future
searches are excluded before querying their legality. Supported followups include
simple income/power/draws, ordinary ability development, variable recovery,
reversal, Recalled to Service and Shadow Strike where their reviewed headers
apply. Unsupported followups receive no positive estimate. The native action
quote builder is shared with ordinary play; targetless event scoring now prices
its native influence quote too.

Shadow Strike uses native legal targets, current Military payment, Shadow
influence comparison, direct neutralization and reconciliation in an independent
redacted public world. The quote includes secondary leader neutralization,
current conflict margins and faction power. Friendly collateral, already
neutralized targets, insufficient Shadow influence, marks, protection and payment
are handled by native checks/outcomes. Reconciliation is bounded at the existing
planning boundary and cannot advance a round or inspect unknown decks. No-effect
and unaffordable targets are filtered before cloning. These are current public
outcome estimates, not predictions of responses or future opponent actions.

`heuristic-event-recovery-strike.test.ts` covers native recovery/payoff sequences,
combined costs, actual Shadow Strike recovery/play, temporary payments, duplicates,
unsupported search boundaries, planning limits, leader collateral, native discounts,
privacy and snapshot restart. Card rules and human option counts are unchanged.


Agent 0.40.0 adds public native participation previews for Intrigues Mature and
Obey. The quotes measure currently legal support/opposition capacities for every
seat before and after payment/effects. Intrigues Mature prices the permission it
gives opponents as well as the chooser. Obey prices the selected teep's rotation,
remaining injury, neutralization and newly blocked victory; it preserves existing
commitments and selects the specific targeted conflict. Sixteen target/payment
plans are considered per preview; native human choices are unrestricted. Capacity
sums are current legal opportunity estimates, not a jointly executable forecast
of all future actions. Concealed/multiside/undeveloped conflicts and unsupported
native continuations receive no positive speculative estimate.

The Eye previews use isolated faction copies and a read-only attachment overlay
with native mark, rating and power calculations. They price legal host/sponsor
pairs and actual payable sponsorship discounts, attribute income to the host's
controller, allow native neutralized hosts, and preserve paid attachment and
restart choices. Sponsor readiness is an opportunity cost. No card rules change.

The AI defers ordinary influence-development card entries until current rating
10, including discounted copies of The Eye, passive rating cards, direct income
events and Kiro's direct Eye retrieval. Ordinary build remains available below
10; temporary/spendable influence does not satisfy the rating threshold. Recovery
and direct-to-play search ranking also observe the entry preference. Ordinary
income-development conflict declarations no longer bypass the preference merely
because the submitted deck is income-heavy. Existing immediate-win and agenda-mark
conflict plans, cards explicitly rewarding below-ten play (Mother), already-paid
mandatory choices and existing on-board income effects retain specialized handling.
This is controller policy; human legality and the core rules remain unchanged.

Read-only quote evaluation shares derived indexes within Personal Protection's
complete threat/host scan, within each before/after participation-capacity pass,
and within The Eye's authoritative-board queries and settled speculative power
queries. These scopes end before payment, rotation and effects; the speculative
Eye rating reconciliation runs before its power-query scope. No new cache
survives the enclosing synchronous read, and this optimization changes no card rules or agent policy.

Personal Protection requests native attack targets only among the actor's public,
non-neutralized characters. The shared attack query applies the same generation,
participation, protection and ability checks to that subset. Unusable zones,
readiness/neutralization and inactive conflicts are rejected before costly
rotation checks; paid-rotation queries retain their existing readiness exception.

Action-menu declaration discovery prepares reserved payment in a deep copy of
only the payer (including scheduled temporary grants), and overlays only the
selected rotation. Every native discovery/validation engine still receives its
own complete mutable clone. The first-action Taking Credit menu requests one
native subset covering all eligible copies, preserving their hand order and
avoiding validation of unrelated conflict sources.

Highest-ability quote queries share the board read-only and copy the temporary
participation-policy list. Before/after read scopes each cover both roles and end
before policy edits. Commands and effects never execute on this read overlay.

Shadow Strike previews share one redacted pre-effect measurement across targets:
faction power/victory restrictions, ability/mark totals, live card IDs and current
conflict margins. Each target still receives an independent complete native
simulation, including payment, treatment, leader consequences and bounded public
continuations. Replacement feature measurements and settled outcome/margin reads
share derived indexes only within their synchronous read scopes; effects execute
outside those scopes. Each preview call recomputes its baseline; indexes end with their enclosing
synchronous read scope.

Influential Lords publishes bounded native support plans with actual sponsorship,
activation, rotation and conflict-margin consequences. The computer player prices
threshold-crossing rewards and conservative disclosed Centauri income plans,
including rotation hazards and duplicate groups. It delays speculative income
development until influence rating 10.

Exploit Opportunities and Successful Manipulation are retained Won Intrigue
aftermaths; their attached bonuses end when their text is blanked or they leave
play. Debt of Gratitude targets a participant in the supporting row, including an
opposing participant. Approval of the Grey is Minbari-only and can promote an own
supporting-row Grey Council character without participation, including a
neutralized character. Its retained promotion responds to blanking, removal and
control changes without undoing an independent demotion. See
`docs/lords-aftermaths-ruling-review.md` for the dated source decisions.

The computer player evaluates these aftermaths through isolated public native
transitions, including ability changes, promotion discounts, actual promotion,
payment, faction power and victory restrictions. Concealed or unsupported
continuations provide no positive quote. Level the Playing Field retains its
native effect scoring; absent safe useful plans are labelled supported declines.


Pain, Drakh Entire, Gestalt and Concentrated Effort now expose bounded native
context quotes. The computer player values changes to current margins, legal
participation and attack threats, useful recruitment, power and actual payment;
it does not assign a positive bonus merely for playing these cards. Deferred
sponsorship, new entry generations and mandatory Chaos transfers finish before
later planned actions. Gestalt allocation includes damage already assigned in
its pending packet. Extra-conflict forecasts require distinct held cards and
participants, account for known bans and visible opposition, and exclude guessed
draws or readiness. See `docs/contextual-control-scoring.md` for bounds, uncertainty
and regression coverage. Unsupported generic event and agenda comparisons carry
explicit telemetry labels.

## Crusade theme setup

Legacy, Explorer, and Corporate use the same opening pile as the cure printing. The controller chooses any number of matching boldface cards, at least 20, while leaving at least 70 cards in the draw deck. The pile is shuffled face down; other seats see its size only. One A Crusade of any theme is admitted per faction. A live host cannot be targeted, and rotating it draws the top pile card. Blanking, departure, neutralization, and a stale generation draw nothing. An empty pile rotates the host and is not deck exhaustion. See `docs/crusade-variants-three.md`.

## United Fleets

First, Second, and Third United Fleet share one sponsorship. A player with neither Shadow nor Vorlon marks discards fleets he controls whose current Military totals at least 15 and that represent at least two races or two species. The sponsorship spends no influence and rotates no Inner Circle character. Leaders of the discarded fleets stay in play and are not neutralized. While unneutralized and unblanked, First United Fleet stops Shadow and Vorlon fleets from newly supporting or opposing a conflict it is in. The controller's ambassador may lead Second United Fleet with Diplomacy counted toward that fleet's Military; the ambassador's Leadership is unchanged. Third United Fleet adds the other fleet's controller's Shadow and Vorlon marks to its attack damage. See `docs/united-fleets-three.md`.

## Inspection conflicts

Deep Scan, Exposed, No Surprises, Plans Revealed, and Statement of Position resolve through one conflict-verdict choice. Deep Scan moves one inspected hand card to the bottom of the draw pile for each 10 of margin. No Surprises reviews a faction's Contingencies and may discard one per 10. Plans Revealed guesses a hidden agenda's title, reveals it, and discards it only when the title is correct. Statement of Position lets the agenda's owner discard it or accept an aftermath that blocks every replacement except a Major Agenda. Exposed gives the target two turns to win a conflict; otherwise that player's agendas, including a Major Agenda, are discarded at the end of that resolution round and before the victory check. See `docs/inspection-conflicts-five.md`.

## Diplomatic states

Neutrality Treaty, Non-Aggression Pact, and Officer Exchange extend the Alliance and Free Trade relation record. Neutrality is race-wide, has no tension gate, doubles both races' Diplomacy during resolution, and stops characters and fleets of those two races from attacking one another. Either race can cancel it from the draw-round discard menu. Non-Aggression targets a pair of races at mutual tension 2 or less, gives Babylon 5 one influence, blocks military conflicts that specifically target the other race, and stops fleets of those races from attacking each other. It ends when either directed tension reaches 4. Officer Exchange is between the two factions, including factions of the same race, and can be played again for influence without stacking a second state. A character leads the other faction's fleet only after that fleet's controller permits it. A conflict that limits character participation rejects the fleet while the foreign leader remains. The state ends at tension 5 and the foreign leader steps down. War still ends only Alliance and Free Trade. See `docs/diplomatic-states-three.md`.

## Elder mark pressure

Competing Interests and Conflicting Desires rotate every ready character the actor controls who has the named mark, then ban that seat from playing any other card that requires the mark this turn. Every faction then purges half the actor's mark total, rounded up, or every mark it has if that is fewer. Neutralized characters keep their marks in the count and are not rotated. Attack the Shadows and Resist the Vorlons cannot be opened while the actor has that mark. They target another faction that has the mark, and any of the five abilities may support or oppose. A win transfers one influence, purges up to two marks, and returns the conflict to hand. A loss costs one power and one influence and gives one influence to the Shadows or the Vorlons. See `docs/elder-mark-pressure-four.md`.

## Deck strategy card mechanisms

The fourteen deck-priority printings use the original rules profile. Their exact text bindings and source references are in `packages/card-catalog/src/deck-priority-bindings.ts`; the source decisions, card clauses and validation evidence are in `docs/deck-priority-card-rulings.json`.

- Protection carries a conflict-type filter through the existing mandatory damage-redirection packet. Security Training protects against attacks in Intrigue conflicts; the protector's readiness, neutralization, attachment and both character entry generations remain authoritative.
- Sustained actions can supply Psi contribution and an incoming Psi-damage penalty without modifying the character's Psi rating. Both parts share an action record, target generations, cancellation and Ready sustain. A completed temporary result survives source departure for its accepted turn; departure does not authorize another sustain.
- Restricted restored influence has source-bound balances in `FactionState.restrictedRestorations`. Ordinary spending excludes those balances. Actual character promotions, fleet repairs and Emergency Repairs can consume them; location repairs and a promotion-sized aftermath buyout cannot. Repair-cost reversal refunds the same restricted balances. Influence loss trims unavailable balances so later ordinary income cannot revive them. Ready clears the reservations.
- Retained aftermaths preserve the original public conflict context. Relocation reuses their target filters with participation waived, retains the other requirements and duplicate rules, and moves existing ongoing promotion and mark provenance. It does not replay entry operations. Now He's Ready has an explicit ordinary-influence buyout and replacement teardown; its Honored Position/Entil'zha exception is separately tested.
- Unity opposition carries an action-bound `contests` flag on the conflict-strength entry. Zero strength can still contest a conflict; supplied strength does not create a participant. Unity token counts distinguish race from Non-Aligned species and include supporters of other sides.
- Alyt records a real additional fleet leader with half Leadership on that leadership action. Later attachment changes cannot silently turn the accepted contribution into full Leadership. Normal participation, fleet-neutralization protections and sustain use the same leader pipeline.
- Power Brokers grants one banked highest-ability participation permission without selecting a conflict at activation. Team Player instead offers its ambassador rotation during Conflict Round and shares a sampled declaration price between menu, target continuation and payment. League Spokesbeing reuses end-Ready attachment transfer with a once-per-turn limit and permanent ambassador designation.
- Optional partner restorations, scoped Dark Legacy play values and secondary aftermath destinations use serialized native choices. Their reviewed public state descriptors are explicit; private hands, deck order and private continuations are still excluded from public reconstruction.

The card matrix routes every printing through all five layers, with explicit sampled counterpart types. Native and boundary fixtures are `phase4-deck-priority.test.ts` and `phase4-deck-priority-boundaries.test.ts`.
