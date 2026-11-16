# Twenty cards: choices, economy and lasting effects

Ruleset: `published-original-v1`. Implementation and source review: 2026-11-16. Exactly twenty owner printings move from blocked to enabled; immutable text, abilities, artwork, costs and printing identities are preserved. The resulting owner pool is 1,579 enabled, 137 blocked and 13 normalized (1,729 total).

## Sources and decisions

R1 is the official v1.3 rulebook, 10 March 2000, in `rule_books/1. B5r13.md`, for entry, replacement, marks, application versus restoration, action costs, council votes, conflicts and aftermaths. The published-card section of RE, `rule_books/2. Enginechanges.md` (10 November 2006), was reviewed separately from its optional Engine changes; no selected printing requires an RE overlay. Dated R2 rulings in `packages/card-catalog/data/rulings-r2.json` refine these printings. The original PDF source hash is `3e054f5b18a8594b2ecdfb97b94ef3f1752d1bc541fa8ccddbfd107c82197779`. The compiled JSON SHA-256 is `7d1b156075d8fe8b5ec0fc177eab8e1850ec559e5bcac35fea2869a0c0476ec4`.

Balance counts gross applications during the whole turn, rather than current applied tokens after restoration. Ancient Enemies changes defined costs, preserving undefined applications and requirements. Accident in Destroy Them From Within is a card title, not an invented trait. Lasting effects use entry generations and source/action receipts; no runtime parsing of effect text determines the search predicates.

Relevant dated rulings:

- `R2:p6:e10` (2001-03-06, PDF page 6): Alien Takeover / It Stops Here.
- `R2:p20:e3` (2000-11-02, PDF page 20): Compensation.
- `R2:p20:e4` (2000-02-16, PDF page 20): Compensation.
- `R2:p20:e5` (2000-02-16, PDF page 20): Compensation.
- `R2:p28:e5` (2000-11-05, PDF page 28): Death of Culture.
- `R2:p28:e12` (2000-06-27, PDF page 28): Dedicated Assistant / Ranger Lennier.
- `R2:p40:e8` (1999-08-23, PDF page 40): Factional Inertia / Seizing Advantage.
- `R2:p40:e9` (1999-01-13, PDF page 40): Factional Inertia.
- `R2:p50:e8` (1999-01-15, PDF page 50): High Level Connections / Power Play.
- `R2:p55:e4` (2000-01-10, PDF page 55): Into Their Own / Lennier/Ranger Lennier.
- `R2:p57:e2` (2000-12-28, PDF page 57): It Stops Here / Forced Impairment.
- `R2:p57:e3` (2000-07-28, PDF page 57): It Stops Here / Vorlon Planet Killer/Shadow.
- `R2:p61:e11` (2001-02-27, PDF page 61): Legacy of Power.
- `R2:p62:e1` (2000-05-15, PDF page 62): Legacy of Power / Babylon 4 Conflicts.
- `R2:p62:e2` (2000-05-02, PDF page 62): Legacy of Power.
- `R2:p86:e12` (1999-03-25, PDF page 86): Paralyzing Injury.
- `R2:p90:e8` (1999-01-15, PDF page 90): Power Play / High Level Connections.
- `R2:p96:e8` (2000-02-24, PDF page 96): Ranger Lennier.
- `R2:p96:e9` (2000-01-10, PDF page 96): Ranger Lennier.
- `R2:p105:e9` (1999-08-23, PDF page 105): Seizing Advantage / Factional Inertia.
- `R2:p108:e12` (2000-12-19, PDF page 108): Shady Dealings.
- `R2:p129:e7` (2000-06-15, PDF page 129): Unfounded Rumors / It Stops Here.

## Behavior worksheets

### Balance — `owner:119`

Behavior: `event.balance`. Entry and payment: Action Round event; no target or printed influence cost.

Effects, choices, duration and teardown: Gross influence actually applied earlier in the turn and later applications share the minimum current Influence Rating cap. Restoring applied influence does not erase an application. Temporary and restricted development resources obey the same cap. Turn/action receipts control expiry and reversal.

Shared mechanisms and exception scope: applyInfluence, applyDevelopmentInfluence, spendable, refreshContinuityApplications and ordinary turnRule receipts.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Ancient Enemies — `owner:73`

Behavior: `enhancement.ancient-enemies`. Entry and payment: Global enhancement sponsored for 6; no extra action.

Effects, choices, duration and teardown: For defined card costs, each active copy discounts a Shadow-required card by half the target faction's Vorlon marks, rounded down, and vice versa. Requirements remain payable; undefined costs and separately stated applications retain their ordinary rules. Faction and card enhancement quotes use the declared target.

Shared mechanisms and exception scope: definitionPlayedMark, factionMarkTotal, eventInfluenceCost and sponsorInstanceCost; no alternate mark acquisition or payment system.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Ranger Lennier — `owner:1198`

Behavior: `character.ranger-lennier`. Entry and payment: Must replace your Lennier for the standard replacement price, transferring all attachments and marks.

Effects, choices, duration and teardown: After winning an unrestricted Intrigue conflict in which he participated unneutralized, optional application of 6 returns the physical conflict. A ready Ranger Lennier can take all attack damage for a Delenn version and then rotates.

Shared mechanisms and exception scope: Named replacement, damageProtection redirect-to-self, resolution participant entries and returnConflictToHand; generation-bound optional choice.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Government Aid — `owner:596`

Behavior: `enhancement.government-aid`. Entry and payment: Sponsor for 8 on your faction only at unrest at most 2.

Effects, choices, duration and teardown: When a war conflict is initiated against the faction with no fleet and unrest at most 2, search the actual deck order for its first eligible own-race fleet, put it into play free, and shuffle. Discard the leased entry at end of turn even if Government Aid leaves.

Shared mechanisms and exception scope: identityAllows, common mark/flagship entry constraints, conflictTargetsController, ordered deck, enterPlay putIntoPlay and generation-bound end-turn lease. Sponsorship-only conditions do not apply; the Security Fleet regression distinguishes these entry methods.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Observers — `owner:1031`

Behavior: `group.observers`. Entry and payment: Sponsor for 5 after another player consents; refusal spends nothing.

Effects, choices, duration and teardown: The controller approves or discards aftermaths played on the designated faction. The controller's rejection opens an initiative-ordered optional application of 5 to override that individual group for that play, preserving any reserved original play cost. Consent and response choices are serialized.

Shared mechanisms and exception scope: beginSponsor, cardPlayWindow and declared-cost commitment; no implicit transfer of the invited player's authority.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Paralyzing Injury — `owner:1065`

Behavior: `aftermath.paralyzing-injury`. Entry and payment: Participant aftermath on a neutralized participating character; no influence payment.

Effects, choices, duration and teardown: While attached to the neutralized entry, all its marks are suppressed, without creating an actual purge action. Discard when unneutralized. Marks that cannot legally return because the faction acquired the opposing elder mark are lost permanently.

Shared mechanisms and exception scope: characterMarkCount, factionMarkCount, rawMarkTotal and attached-source liveness; ordinary mark removal for incompatible returned marks.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Delenn the Legend — `owner:346`

Behavior: `character.delenn-the-legend`. Entry and payment: Must replace a Delenn version with printed Diplomacy at least 8; optional attachment transfers and marks.

Effects, choices, duration and teardown: Each actually purged mark opens an immediate optional reacquisition of that type through the normal acquisition restrictions. Removing or suppressing marks is not purging. Rotate to remove a card attached to any John Sheridan version, using the engine's named personality relations.

Shared mechanisms and exception scope: Replacement terms, purgeMark actual deltas, authoritative replay decision and removeFromGame.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Death of Culture — `owner:316`

Behavior: `aftermath.death-of-culture`. Entry and payment: Won aftermath targeting an initiator who actually gained influence or power from a participation-restricted conflict.

Effects, choices, duration and teardown: Each copy raises minimum unrest by 1 and adds 2 to sponsorship of same-race characters with printed Diplomacy. Promotion is unchanged. The affected player may discard 15 current hand cards at any time to permanently blank it; the interrupted pending choice resumes.

Shared mechanisms and exception scope: Conflict reward receipts, conflictParticipationUnrestricted, setUnrest, factionCostDelta and existing anytime-discard command; private pending continuation boundary.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Factional Inertia — `owner:492`

Behavior: `enhancement.factional-inertia`. Entry and payment: Global enhancement for 8.

Effects, choices, duration and teardown: Existing visible agendas are observed without a cap. New or newly revealed agendas have an agenda-source power limit of 1, increasing once each Ready. Permanent power obtained from an agenda is separate. Caps are bound to the original Inertia entry; departure or blanking suspends that source's constraint.

Shared mechanisms and exception scope: powerOf per-source breakdown and existing source blanking/generation policies; no truncation of Influence Rating.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Heavy Resistance — `owner:627`

Behavior: `enhancement.heavy-resistance`. Entry and payment: Global enhancement for 7; sponsorship calls a Babylon 5 vote.

Effects, choices, duration and teardown: After a passing vote, power counted during victory checks is capped at 19. Public power can still increase. Actual conflict Influence gained while already at 19 power exempts the beneficiary for that entry, with an operation-bound receipt. Cannot be discarded except when Shadow War begins while its text applies.

Shared mechanisms and exception scope: councilVote, gainInfluence actual deltas, currentVictoryCandidates and removeInstance; common discard guards remain intact.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Death Incarnate — `owner:315`

Behavior: `enhancement.death-incarnate`. Entry and payment: Character enhancement for 3 on any Ivanova, Vir, Na'Toth or Lennier version.

Effects, choices, duration and teardown: Sponsorship below 10 Influence gains 1. Only the host's controller may event-target it. Rotate and apply its defined printed cost to privately select a replacing character from the deck, shuffle, and protect the searching player from Doomed Expedition as each player's next action. Other event names remain legal.

Shared mechanisms and exception scope: enhancementAttachmentLegal, canNamedReplace, activatedInfluenceCost, finishFilteredSearch and named next-action event protection.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Quadrant 37 — `owner:1178`

Behavior: `location.quadrant-37`. Entry and payment: Narn location for 10; rotate and apply 10 to activate.

Effects, choices, duration and teardown: Find the first sponsorable Narn fleet in actual top-to-bottom deck order and put it into play, then shuffle. Return the same unneutralized entry to its owner's deck and reshuffle at turn end. Neutralized fleets remain; departed or re-entered copies are not resurrected. Its Military only opposes conflicts targeting itself.

Shared mechanisms and exception scope: Normal Location participation permissions, canSponsor requirements, enterPlay putIntoPlay and a generation-bound lease.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Destroy Them From Within — `owner:356`

Behavior: `aftermath.destroy-them-from-within`. Entry and payment: Won participant aftermath on your character.

Effects, choices, duration and teardown: Rotate and apply 5 to find the named Accident event in deck or discard; optional host rotation discounts this by 3. Alternatively discard this aftermath to find Diplomatic Blunder, Lack of Subtlety or Psychic Blunder, the reviewed events lowering a character ability to 1. Costs precede private choices; discard retrieval uses the normal response window.

Shared mechanisms and exception scope: activatedChoices, normal host rotation, typed exact event identities, discardSelf cost, finishFilteredSearch and retrieveDiscardToHand.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Compensation — `owner:255`

Behavior: `conflict.compensation`. Entry and payment: Conflict targeting another visible Agenda or Major Agenda currently providing agenda power; any ability may participate.

Effects, choices, duration and teardown: A successful conflict calls a Babylon 5 vote. If passed, discard the original target if still present, ban its identity for its former controller on success by at least 15, and give that controller 1 Influence per supporting player. The conflict and compensation continue if the original target leaves. Influence-only agendas do not qualify.

Shared mechanisms and exception scope: Native declaration/alternate participation, source-aware power breakdown, original target snapshot, councilVote and conflict gain receipts.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Legacy of Power — `owner:789`

Behavior: `aftermath.legacy-of-power`. Entry and payment: Won faction aftermath targeting your faction.

Effects, choices, duration and teardown: Rotate to take the first Aftermath in deck order, or supply conflict support equal to Won aftermaths attached to cards you control, evaluated dynamically. Each distinct character with a Won aftermath adds one application allowance. Playing an aftermath offers optional restoration of 1 applied influence. Plays observed while the source is blanked do not produce delayed restorations when its text returns. Faction aftermaths and automatic conflict conversions do not count as attachments or plays.

Shared mechanisms and exception scope: Source allowance ledger and allowanceSpent, activeStrengthAdjustments, aftermathPlays and serialized authoritative optional restoration.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Not The One — `owner:1018`

Behavior: `event.not-the-one`. Entry and payment: Action Round event with separately stated application of 2 per controlled Zathras.

Effects, choices, duration and teardown: Starting in initiative order, each player may rotate a ready Zathras to rotate another character. Continue until consecutive passes by all players. Normal source rotation permissions and taxes apply, target rotation uses the current effect actor and a generation-bound reversal receipt, and each continuation persists through restart.

Shared mechanisms and exception scope: isZathras, characterServiceReady, rotateCard and initiative-ordered serialized continuation.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### High Level Connections — `owner:640`

Behavior: `group.high-level-connections`. Entry and payment: Group sponsored for 6, affecting its faction.

Effects, choices, duration and teardown: On an actual proposed unrest increase, its player may immediately apply 7 to prevent the increase. The original authoritative command replays with a verified response trace, so prevention also prevents satisfying an unrest-increase cost such as Power Play. An unaffordable payment is not offered.

Shared mechanisms and exception scope: setUnrest and existing CommandDecisionFrame replay; full checkpoints are private projection boundaries.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Shady Dealings — `owner:1343`

Behavior: `contingency.shady-dealings`. Entry and payment: Corporate contingency placed on a physical conflict.

Effects, choices, duration and teardown: Reveal if that conflict directly caused another player to lose influence or discard, neutralize, damage or demote a controlled in-play card. Privately discarded hand cards do not qualify. Promote an eligible participating supporting character for free; promotion prohibitions remain.

Shared mechanisms and exception scope: Conflict operation receipts, resolutionParticipantEntries, promotion restrictions, promoteReversibly and the existing response window.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### It Stops Here — `owner:722`

Behavior: `aftermath.it-stops-here`. Entry and payment: Won aftermath, once per player per game, on a physical conflict's initiator's ambassador.

Effects, choices, duration and teardown: Store the conflict as an Aftermath Enhancement and prohibit its target player from initiating that conflict identity. Returning-to-hand does not override storage. If the conflict already converted, retain its original attachment and effects independently. Losing either attachment preserves the other. A conflict newly converted for storage has no original aftermath effect text.

Shared mechanisms and exception scope: Physical conflict identity, aftermath attachment, convertedCardType, playDefinitionAllowed and dual-lifetime teardown; per-game play consumption includes negated plays.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

### Mass Carnage — `owner:874`

Behavior: `aftermath.mass-carnage`. Entry and payment: Unique aftermath only on the final conflict resolved that turn.

Effects, choices, duration and teardown: Use actual current-generation attackers of the turn. In initiative order each player must choose and neutralize one eligible Strife-marked attacker from any faction if possible. After choices, each neutralized target gets one severe damage token, including targets already neutralized. The aftermath is then discarded.

Shared mechanisms and exception scope: attackHistory entry generations, markTotal, markNeutralized and addSevereDamage; no invented participation or ordinary damage substitution.

Validation: exact printing/cost guard in the corresponding `continuity-*-five.test.ts`; native command and restart cases in `phase4-continuity-*-five.test.ts`; independent boundary cases in `phase4-continuity-twenty-review.test.ts`; applicable sampled peer interactions and same-engine replay in `continuity-twenty-fixtures.ts`, dispatched through all five matrix layers.

## Sampled-printing boundary review

The enlarged catalog changed the five-peer samples. The full gate retained the resulting failures and drove explicit source-based cases: Z'ha'dum Awakened cannot be targeted and its Limited identity cannot be duplicated; Delenn's starting printing has undefined cost and cannot be ordinarily sponsored or promoted; Tolonius VII halves enhancement sponsorship prices; fleet and named-personality enhancements need real eligible hosts; and resolution contingencies must finish their actual response windows. The negative Z'ha'dum pairings use `sampled-printing-boundaries.ts`, preserving a complete native positive subject run and the actual sampled location in a separate rejection scenario. No peer sampling is removed or narrowed.

The same review exposed a kernel issue: an untyped conflict with an explicit participation list admitted an implicit Diplomacy fallback. The shared ability permission now enforces that list; Compensation explicitly lists all five abilities, while Expelled permits Intrigue. The Secret Masters retains its dedicated rule: Intrigue and Psi support, and opposition uses the target's positive printed abilities. The second full run exposed that boundary; its regression now explicitly checks both support abilities and printed-only opposition. Delayed Mass Carnage choices retain unique aftermath operation receipts, and Not The One preserves the original event actor's targeting protections and records forced rotations for reversal.

## Validation and projection

The four groups contain five printings each. Each printing has a normal command path and a restarted-choice path. Client MatchSession checks cover another player's Observers consent, a High Level Connections replay decision, and private Death Incarnate selection. The matrix changes and replays the same snapshotted engine and uses real sampled peer definitions in the affected roles. Additional unit checks isolate receipt exclusions and lifetime boundaries; these supplement native paths.

`continuityRuleChoice` contains a complete authoritative checkpoint, and `continuityAnytimeResume` contains an interrupted pending choice; both are explicit private reconstruction boundaries. Other added state records public invitations, marks, sources, entry generations, agenda identity bans, counters, and lifetime facts. Existing private field classifications remain unchanged. The restricted public action sandbox can ignore gross application bookkeeping while no Balance cap is active: it does not export event-play commands. It refuses active caps and private continuations rather than reconstructing unsupported state.

Mutation and full-suite evidence is retained under `.b5-experiments/choices-and-transfers-twenty-20261116`. The final measured gate result is appended after validation.

## Final validation

Unfiltered `npm run test:validate -- --workers 4`: **45,904 passed, zero failures and zero skips**, across 862 files. TypeScript, deck-library checks and all eight matrix shards passed. Earlier unfiltered runs found 108 failing tests; reports and fixes are retained. The restored-source preflight passed 2,009 checks. Four mutations detected effect suppression, illegal targeting, and rejected legal activation/sponsorship. The mutations caused 3, 10, 5, 5 sampled interaction probes to fail, respectively. Source bytes were restored exactly before the passing preflight and full gate. Evidence: `validation/.test-results/2026-11-16T21-06-34-901Z-full-44584/summary.json` under `.b5-experiments/choices-and-transfers-twenty-20261116`. The audit confirms exactly twenty coverage transitions, 1,579 enabled owner printings, 137 blocked, 13 normalized, immutable printing inputs/assets/database, and unchanged existing schema classifications. This measured paragraph is the only post-gate source addition.
