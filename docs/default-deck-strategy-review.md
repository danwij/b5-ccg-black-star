# Default deck strategy review — 2026-11-06

> Implementation follow-up (2026-11-06): all fourteen shortlisted printings are now implemented and enabled. This report preserves the strategy-review snapshot and its original blocked status. See `docs/deck-priority-card-rulings.json` for source decisions and tests; `npm run audit:decks:priorities` reports live readiness. Seed version 11 now integrates all fourteen cards in their target decks; see [the integration notes](default-deck-priority-integration.md) for the 32 swaps and prerequisite packages.


Reviewed all ten decks other than Londo under `published-original-v1`. Seed version 10 replaces 72 card slots across those ten lists; every deck remains 60 cards and retains its previous opening. Londo's committed list is unchanged. These are source-backed playability and design corrections, not measured win-rate improvements.

The review uses supplied card data, normalized effective behavior and the existing source decisions. No new card rules are implemented or enabled here. No computer-player matches were run; the readiness audit and native fixtures check construction, setup and specific interactions only.

Baseline: commit `6930557ed888a6fc045db99a3a30045aeffcac0b`, seed version 9. The before/after quantities and source hashes are saved in [strategy-review.json](../tools/default-decks/strategy-review.json).

## Findings and applied substitutions

### Sinclair: A Rising Power

- Spare guaranteed opening agenda; three ambassador-only Diplomatic Advantages; duplicate Limited Diplomatic Corps, Earth and Homeworld Fleet.

Keep one A Rising Power, Diplomatic Advantage, Diplomatic Corps and Earth. Three distinct fleets include a cheap Picket Fleet. Senator King adds Diplomacy; more Silver Tongue, Popular Support, Debt of Gratitude and Carpe Diem support diplomatic income, promotion and event recovery.

**Reduced or removed:** A Rising Power 2 → 1; Diplomatic Advantage 3 → 1; Diplomatic Corps 2 → 1; Earth 2 → 1; Homeworld Fleet 2 → 1.

**Added or increased:** Carpe Diem 1 → 2; Debt of Gratitude 1 → 2; Picket Fleet 0 → 1; Popular Support 2 → 3; Senator King 0 → 1; Silver Tongue 2 → 3.

### Delenn: Heralds of Order

- Duplicate ambassador-only Diplomatic Advantage and Triluminary, plus Limited Minbar.
- Expensive battle fleets and Warleader's Fleet conflict with a peaceful diplomatic plan; the latter blocks other Minbari fleets while ready.

One Triluminary and Diplomatic Advantage suffice. Retain two Servants of Order deliberately: the opening copy is discarded when switching to Disciple of Light, so the second enables the planned return. Four defensive fleets become Homeworld, Planet Defense and two Multiple Picket Fleets. Katz replaces Warleader Shakiri as a Grey Council diplomat with damage protection; Personal Protection, Silver Tongue and Popular Support reinforce diplomacy.

**Reduced or removed:** Diplomatic Advantage 2 → 1; First Battle Fleet 1 → 0; Minbar 2 → 1; Second Battle Fleet 1 → 0; Servants of Order 3 → 2; Third Battle Fleet 1 → 0; Triluminary 2 → 1; Warleader Shakiri 1 → 0; Warleader's Fleet 1 → 0.

**Added or increased:** Homeworld Fleet 0 → 1; Katz 0 → 1; Personal Protection 0 → 1; Picket Fleet 0 → 2; Planet Defense Fleet 0 → 1; Popular Support 0 → 1; Silver Tongue 0 → 2.

### G'Kar: Total War

- Three each of First and Second Battle Fleet cannot coexist under Total War, which supplies no Limited-copy permission.
- Duplicate Narn Homeworld and spare guaranteed Total War.

Keep Total War as the sole agenda. First and Second Battle Fleet become singletons; fill their slots with third copies of Multiple Heavy and Strike Fleets, plus Vengeance Fleet and Homeworld Fleet. Homeworld Fleet can participate beyond home defense while at war. Another Combat Experience develops a different leader and a third Gunboat Diplomacy supports military income.

**Reduced or removed:** First Battle Fleet 3 → 1; Narn Homeworld 2 → 1; Second Battle Fleet 3 → 1; Total War 2 → 1.

**Added or increased:** Combat Experience 1 → 2; Gunboat Diplomacy 2 → 3; Heavy Fleet 2 → 3; Homeworld Fleet 0 → 1; Strike Fleet 2 → 3; Vengeance Fleet 0 → 1.

### Non-Aligned: Fulcrum Coalition

- Three ambassador-only Diplomatic Advantages; duplicate Limited Diplomatic Corps and Vree Saucers.
- Redundant Fulcrum and Safety in Numbers copies do not improve their passive power/spending effects.

Keep one Fulcrum and one Safety in Numbers for the planned one-way development-to-finish switch. Add Miziri Tal, She'lah and Vlur/Nhar: nine species ambassadors now provide four Safety in Numbers power when all nine are Inner Circle. A third Debt of Gratitude supports distinct promotions; Carpe Diem and Personal Protection support recovery and diplomacy defense. Multiple Brakiri Cruisers, Drazi Sunhawks and merchants remain intentional.

**Reduced or removed:** Diplomatic Advantage 3 → 1; Diplomatic Corps 2 → 1; Fulcrum of Power 2 → 1; Safety in Numbers 2 → 1; Vree Saucers 2 → 1.

**Added or increased:** Carpe Diem 0 → 1; Debt of Gratitude 2 → 3; Miziri Tal 0 → 1; Personal Protection 0 → 1; She'lah 0 → 1; Vlur/Nhar 0 → 1.

### Bester: Thought Police

- Duplicate Limited Black Omega Fighters and Elite Black Omega.
- Gestalt benefits non-Corps teeps, while this faction's teeps are Corps. Lindstrom originally had no event granting a Psi bonus to find.
- Extra Mother/Father/Thought Police copies do not serve the documented single searched transition.

Use one Mother/Father/Thought Police chain; Father searches Thought Police. Keep Lindstrom and give him three Ego Boost targets in place of Gestalt and redundant package copies. Add Psionic Sabotage and Say What They Want for opposition, plus Black Omega Squadron where Corps sponsorship is appropriate. Be Seeing You, Exercises of the Mind, Commercial Telepaths and Secret Police retain multiple distinct recipients.

**Reduced or removed:** Black Omega Fighters 2 → 1; Elite Black Omega 2 → 1; Gestalt 1 → 0; The Corps Is Mother 2 → 1; The Corps is Father 2 → 1; Thought Police 2 → 1.

**Added or increased:** Black Omega Squadron 0 → 1; Ego Boost 0 → 3; Psionic Sabotage 0 → 1; Say What They Want 0 → 1.

### Drakh: The Secret Masters

- Duplicate Limited Drakh Entire and Espers; spare Exploit Opportunities cannot stack on the ambassador.
- Three Secret Masters copies are redundant with La'shan's guaranteed search.
- Three Personal Protections protect only Diplomacy attacks, while the Pawn plan uses Intrigue/Psi.

Keep one searchable Secret Masters, Drakh Entire, Espers and Exploit Opportunities. Retain one Personal Protection for diplomatic income conflicts, adding Counterintelligence and Hacker for Intrigue protection. A Meeting of Minds, Ego Boost and Level the Playing Field support Pawn strength and flexible defense. Multiple Drakh Raiders and Psi-conversion groups remain useful. The Drakh major-victory condition is unchanged.

**Reduced or removed:** Drakh Entire 2 → 1; Espers 2 → 1; Exploit Opportunities 2 → 1; Personal Protection 3 → 1; The Secret Masters 3 → 1.

**Added or increased:** A Meeting of Minds 0 → 2; Counterintelligence 0 → 2; Ego Boost 0 → 1; Hacker 0 → 1; Level the Playing Field 0 → 1.

### Clark's Intelligence State

- Duplicate Limited Earth and Homeworld Fleet; spare ambassador-only aftermaths; three copies of the opening agenda.
- Luis Santiago and Frederick Lantz supply no Intrigue, while every conflict card uses Intrigue. Power Posturing supplies Diplomacy and cannot feed Covert Allies.
- The agenda's presidential bonus is dormant until a presidency-changing effect exists; Presidential Coup is blocked and needs marks plus four Inner Circle characters.

Keep one opening agenda, Earth and each permanent ambassador aftermath. Replace the spare Homeworld Fleet with Utility Fleet. Add Nightwatch Agent, Mister Welles, and the legal Zack Allan -> Mister Allan -> Chief Allan upgrade path; Stephen Franklin adds healing and Intrigue. Matthew Gideon replaces Lantz, with his free sponsorship conditional on a Human fleet and no Corps fleets. Hacker, Counterintelligence and Carpe Diem support control. Do not add blocked Presidential Coup yet.

**Reduced or removed:** Earth 2 → 1; Exploit Opportunities 2 → 1; Frederick Lantz 1 → 0; Homeworld Fleet 2 → 1; Luis Santiago 1 → 0; Power Posturing 1 → 0; Successful Manipulation 3 → 1; The Conspiracy Deepens 3 → 1.

**Added or increased:** Carpe Diem 0 → 1; Chief Allan 0 → 1; Counterintelligence 1 → 2; Hacker 0 → 1; Matthew Gideon 0 → 1; Mister Allan 0 → 1; Mister Welles 0 → 1; Nightwatch Agent 0 → 1; Stephen Franklin 0 → 1; Utility Fleet 0 → 1.

### Neroon: Warrior Council

- War Footing permits two Limited fleets, not the original three battle fleets of each name.
- Duplicate Minbar; a second Warleader's Fleet is unnecessary and doubles the ready-fleet participation bottleneck.

Keep two each of the battle fleets and Expeditionary Fleet under War Footing, with one Warleader's Fleet. Keep two War Footings for access to the essential non-opening fleet-copy engine; only one may be active. Add two Multiple Support Fleets, a third Decisive Tactics, Combat Experience and Recalled to Service. Rotate/commit Warleader's Fleet before other racial fleets; Support Fleets boost other fleets and cannot support or attack themselves.

**Reduced or removed:** First Battle Fleet 3 → 2; Minbar 2 → 1; Second Battle Fleet 3 → 2; Third Battle Fleet 3 → 2; Warleader's Fleet 2 → 1.

**Added or increased:** Combat Experience 0 → 1; Decisive Tactics 2 → 3; Recalled to Service 0 → 1; Support Fleet 0 → 2.

### Refa's Court

- Duplicate Limited Centauri Prime and First Battle Fleet; redundant permanent ambassador aftermaths and passive agenda copies.
- Four expensive battle fleets do not support the main Intrigue plan. Courtly Intrigue enables the Centauri Security Fleet's entry requirement.

Keep Courtly Intrigue -> Knowledge is Power as a one-way switch, one each, with single ambassador aftermaths. Replace the battle wing with Colonial, Homeworld, Utility and Security Fleet. Sponsor Security Fleet while Courtly Intrigue supplies the two-faction permission; it can then supply Military to Intrigue conflicts. Lady Daggair and Lady Mariel grow the court alongside Courtier, Hacker, Counterintelligence, Intrigues Mature and a third Meditation. Existing Prime Minister Refa and The Eye remain supported by the noble roster and Lord Kiro.

**Reduced or removed:** Centauri Prime 2 → 1; Courtly Intrigue 2 → 1; Diplomatic Advantage 2 → 1; Exploit Opportunities 2 → 1; First Battle Fleet 2 → 0; Knowledge is Power 2 → 1; Second Battle Fleet 1 → 0; Successful Manipulation 3 → 1; Third Battle Fleet 1 → 0.

**Added or increased:** Centauri Courtier 0 → 1; Colonial Fleet 0 → 1; Counterintelligence 0 → 1; Hacker 0 → 1; Homeworld Fleet 0 → 1; Intrigues Mature 0 → 1; Lady Daggair 0 → 1; Lady Mariel 0 → 1; Meditation 2 → 3; Security Fleet 0 → 1; Utility Fleet 0 → 1.

### Na'Far's Diplomacy

- Duplicate Limited fleets, homeworld and Diplomatic Corps; three copies of the same ambassador draw aftermath.

One Diplomatic Advantage, Diplomatic Corps and Narn Homeworld suffice. Four fleets now include a cheap Picket alongside First Battle, Heavy and Homeworld. Du'Rog supplies Diplomacy/Intrigue, G'Drog adds defensive leadership, and more Popular Support, Silver Tongue and Carpe Diem reinforce the diplomatic plan. Retain two A Rising Powers deliberately to return to the finishing agenda after optional The Path to Peace; do not count their power simultaneously.

**Reduced or removed:** Diplomatic Advantage 3 → 1; Diplomatic Corps 2 → 1; First Battle Fleet 2 → 1; Homeworld Fleet 2 → 1; Narn Homeworld 2 → 1.

**Added or increased:** Carpe Diem 0 → 1; Du'Rog 0 → 1; G'Drog 0 → 1; Picket Fleet 0 → 1; Popular Support 2 → 3; Silver Tongue 2 → 3.

## Intentional repetitions and limitations

- Multiple fleets, characters and groups may still have several copies. Two Limited fleets remain valid in Neroon's War Footing plan, but three did not. The second War Footing is an explicit consistency choice for a non-opening engine, not another simultaneously active agenda. Replacing War Footing requires returning doubled fleets; it is not a free refresh.
- Delenn retains two Servants of Order so the second can replace Disciple of Light after the opening copy was discarded. Na'Far similarly retains two A Rising Powers to return after an optional Path to Peace phase. Passive effects do not stack across agenda changes.
- Debt of Gratitude, Approval of the Grey, Exercises of the Mind and Be Seeing You have different intended recipients. Be Seeing You can also be discarded for its veto. Positive permanent ambassador-only aftermaths are singletons because normal play does not remove them.
- The Non-Aligned list now contains nine species ambassadors. Nine Inner Circle ambassadors provide four Safety in Numbers power; this is a costly development ceiling, not immediate or guaranteed power. Lemm's temporary +1/−2 action is not a permanent power engine. Melat is a species homeworld and can coexist with the faction homeworld Zhabar.
- Drakh remains an advanced Major-victory deck. None of these substitutions removes the Pawn-coverage requirement or grants Standard victory.
- Clark's presidency bonus remains dormant pending an eligible presidency effect. His existing Shadow Marks are acknowledged, but the blocked Presidential Coup is not silently added. The list can play through Senators, Human Intrigue and control without that bonus.
- Refa must sponsor Security Fleet while Courtly Intrigue supplies the two-faction permission. Its entry restriction does not require discarding an already-sponsored fleet when switching agendas. Native tests verify this and its Military-to-Intrigue participation.

## Source and regression basis

- Original Psi Corps rulebook v1.3b (2000-03-10): p.13, one named permanent aftermath per target; glossary Limited/Multiple/Unique. Deck copy legality is separate from these in-play restrictions (spec §8.1, C02). The new guards are curated-library preferences, not changes to original rules.
- War Footing's supplied text and R2 War Footing entries distinguish its two-fleet permission from ordinary Limited entry. Different racial versions remain different identities.
- Existing reviewed card implementations provide the chosen cards' timing and targets. See [lords-aftermaths-ruling-review.md](lords-aftermaths-ruling-review.md), [near-ready-decks-five.md](near-ready-decks-five.md), [fleet-activation-batch.md](fleet-activation-batch.md) and [card-mechanics.md](card-mechanics.md). No new remote erratum retrieval or historical-rule adjudication is claimed.
- Five deck-library tests cover construction, diversity, persistence/rollback, alternate-printing identity limits and War Footing/Multiple exceptions. Eight focused native/opening suites pass 64 tests, including all saved opening combinations covered by the existing suites, Londo's retained regressions, Refa's fleet permission and Lindstrom's Ego Boost search.
- The readiness audit reports all eleven lists ready, and the repository TypeScript check passes with zero diagnostics. Saved SQLite quantities/descriptions match the seed; every opening and the full Londo list remain unchanged. No CPU profiles or match results exist for this review because no match evaluation was run. Future match comparisons must use the profiling workflow required by AGENTS.md.

## Missing-rule implementation queue

All **14 printings below are blocked** as of this review, with no enabled published alias. None is inserted into a playable deck. The first seven are priority 1; the rest are priority 2 or conditional package work. Every entry records a role, proposed slot(s), play requirements and implementation scope in [card-priorities.json](../tools/default-decks/card-priorities.json). A slot candidate is a review starting point, not a promise that the new card is unconditionally stronger.

Run `npm run audit:decks:priorities` to check live implementation status. Once coverage becomes enabled, the command marks a card `ready-for-deck-review`; it never automatically inserts the card or claims its rules are reviewed. Source the original timing/errata and complete the native interaction and guided-choice coverage before changing coverage or the deck.

### 1. Security Training — owner:1309 — priority 1

**Decks:** Londo: Growth in Chaos; Refa's Court; Clark's Intelligence State; Drakh: The Secret Masters.

Intrigue-specific bodyguard protection for the ambassador or a key operative. Unlike Personal Protection, it addresses the conflict type these decks actually use.

**Possible slot:** Hacker (owner:615); Personal Protection (owner:1088).

- A ready, non-neutralized protector must remain available; this does not protect against Psi attacks.

**Implementation work:** Bind protector and protected character with generation-safe attack-damage redirection. Respect Intrigue-only scope, readiness, blanking, neutralization and source/host departure.

### 2. Drop Your Barriers — owner:415 — priority 1

**Decks:** Bester: Thought Police; Drakh: The Secret Masters.

Repeatable +4 Psi support/opposition for an already strong teep; especially useful for Thought Police opposition and the Drakh Pawn conflict.

**Possible slot:** Ego Boost (owner:430).

- Target must have Psi at least seven.
- The recipient takes two extra damage when attacked using Psi; sustained use has a real risk.

**Implementation work:** Implement rotated-source sustained Psi contribution bonus and the paired incoming Psi-attack damage penalty. Test actual versus prospective participation, sustained lifetime, source departure and damage classification.

### 3. Dark Legacy — owner:311 — priority 1

**Decks:** Londo: Growth in Chaos.

Makes non-agenda Shadow plays use the faction's own mark total instead of depending on global Shadow influence. This directly addresses Shadow Strike's conditional usefulness after Morden adds marks without raising global Shadow influence.

**Possible slot:** Emergency Repairs (owner:443).

- Optional substitute Shadow influence applies only when playing non-agenda cards.
- It does not increase global Shadow influence or qualify an agenda.

**Implementation work:** Scope the optional influence substitution to the qualifying play/quote and its resolution. Use current faction marks without mutating global influence, triggering war or applying the substitution to agendas.

### 4. Rule By the Masses — owner:1263 — priority 1

**Decks:** Non-Aligned: Fulcrum Coalition.

Directly accelerates the many species-ambassador promotions needed by Safety in Numbers.

**Possible slot:** Carpe Diem (owner:203).

- Unique; only one use per game.
- Must respect the current species-ambassador/Babylon 5 influence gate.
- Plan Fulcrum -> Rule By the Masses -> Safety in Numbers; it cannot operate alongside another agenda.

**Implementation work:** Implement conditional free species-ambassador promotion with native admission and rotation. Implement self-removal and draw by current species count, with Unique history and correct agenda transitions.

### 5. League Spokesbeing — owner:783 — priority 1

**Decks:** Non-Aligned: Fulcrum Coalition.

A free +2 Diplomacy/+2 Intrigue ambassador upgrade that preserves the former ambassador and the growing species roster.

**Possible slot:** Popular Support (owner:1111); Personal Protection (owner:1088).

- Another Species Ambassador must already be in the Inner Circle.
- Must transfer ambassador-only attachments and preserve the former ambassador.

**Implementation work:** Implement ambassador reassignment rather than personality replacement. Implement end-of-Ready transfer, Limited identity, attachment relocation and source teardown without replaying sponsorship.

### 6. Alyt — owner:68 — priority 1

**Decks:** Neroon: Warrior Council.

Lets an additional Warrior Caste character contribute half Leadership to an already-led Minbari fleet, using the deck's existing caste/leader investment.

**Possible slot:** Support Fleet (owner:1428).

- Warrior Caste recipient; Minbari fleet already led by a Minbari.
- The aiding character is neutralized if the aided fleet is neutralized.

**Implementation work:** Add the additional aiding action without creating a second normal fleet leader. Handle derived Leadership, rotation/sustain boundary, fleet departure and linked neutralization.

### 7. Goods and Services — owner:594 — priority 1

**Decks:** Sinclair: A Rising Power; Delenn: Heralds of Order; Na'Far's Diplomacy; Non-Aligned: Fulcrum Coalition; G'Kar: Total War; Neroon: Warrior Council.

Restores spending resources for promotions or fleet repairs, directly relieving the promotion/defense budgets instead of adding another Limited card.

**Possible slot:** Emergency Repairs (owner:443); Debt of Gratitude (owner:319).

- Restoration is capped by current Babylon 5 influence.
- Restored influence is restricted to promotion and repair; it is not income, power or unrestricted sponsorship money.

**Implementation work:** Source the legal event/repair timing and represent earmarked restored influence through native payment. Reject spending it on recruitment, events or conflict initiation; test expiry, partial use and reversal.

### 8. Now He's Ready — owner:1022 — priority 2

**Decks:** Non-Aligned: Fulcrum Coalition; Delenn: Heralds of Order; Sinclair: A Rising Power; Na'Far's Diplomacy.

A broader free-promotion tool for participating supporting characters, including species ambassadors outside Approval of the Grey's target class.

**Possible slot:** Debt of Gratitude (owner:319).

- Recipient must be a participant supporting character.
- Supporting a lost conflict or opposing a won conflict can discard the attachment and demote the character.

**Implementation work:** Implement ongoing promotion/demotion and the optional payment that makes promotion permanent. Track later conflict outcomes, current ordinary promotion cost, attachment cleanup and promotion reversals.

### 9. United We Stand — owner:1594 — priority 2

**Decks:** Non-Aligned: Fulcrum Coalition.

Turns the broad species roster supporting a won conflict into repeatable defensive opposition.

**Possible slot:** Security Detail (owner:1302).

- Unity is based on the races/species that actually supported the qualifying conflict.
- The opposition expressly makes its target conflict contested.

**Implementation work:** Snapshot eligible supported races and species without counting the same category twice. Implement retained faction attachment, rotation and real contested opposition, including departure and blanking.

### 10. Something in the Air — owner:1377 — priority 2

**Decks:** Sinclair: A Rising Power; Na'Far's Diplomacy; Non-Aligned: Fulcrum Coalition.

A cooperative resource-restoration engine alongside low tensions, trade and frequent recruitment.

**Possible slot:** Carpe Diem (owner:203); Popular Support (owner:1111).

- Both directed tensions toward the chosen partner must stay at three or less.
- The partner also benefits; restores spending, not permanent influence rating.

**Implementation work:** Implement sponsor draw, partner binding and either-player recruitment triggers. Discard on either directed tension exceeding the threshold; test current control, trigger order and resource caps.

### 11. Power Brokers — owner:1116 — priority 2

**Decks:** Sinclair: A Rising Power; Na'Far's Diplomacy; Refa's Court.

Repeatable highest-ability participation can cover the off-ability defenses currently handled by Level the Playing Field.

**Possible slot:** Level the Playing Field (owner:797).

- The owner loses one influence when using it.
- Other players can use it by transferring one influence to the owner; it is not a private or free conversion engine.

**Implementation work:** Implement any-player activation, actor/owner payments and chosen-character permission for exactly one conflict. Use current highest ability, legal rechecks and ordinary rotation/participation rules.

### 12. Reprogramming Team — owner:1235 — priority 2

**Decks:** Bester: Thought Police.

Redistributes the deck's permanent aftermaths, including Be Seeing You and Exercises of the Mind, to the most useful characters rather than adding copies to one host.

**Possible slot:** Black Omega Squadron (owner:140); Commercial Telepaths (owner:253).

- Psi Corps group admission still applies.
- Costs eight to sponsor and eight per relocation; this is a late control option.
- Only participation restrictions are waived; valid-target and duplicate-attachment restrictions remain.

**Implementation work:** Move an existing aftermath through native attachment and mark provenance instead of replaying its entry effect. Implement controlled character destinations, costs, source/target generations and waived participation checks only.

### 13. Presidential Coup — owner:1130 — priority 2

**Decks:** Clark's Intelligence State.

Activates Clark's Earth Alliance President bonus on The Conspiracy Deepens and supplies a real political development route.

**Possible slot:** Mister Welles (owner:929); Carpe Diem (owner:203); Counterintelligence (owner:288).

- A package change, not a drop-in: three faction Shadow Marks and four Inner Circle characters are required for this Clark printing.
- Clark starts with one Shadow Mark; add two Contact with Shadows, or one after Senator Young supplies the second.
- Replacing an Intrigue support slot plus two flexible slots is a deliberate Shadow commitment; review the Shadow War risk.

**Implementation work:** Implement presidency title change, Luis Santiago discard/future-entry ban, Human unrest increase and +5 Diplomacy. Enforce Clark's four-Inner-Circle gate and the three-Shadow-Mark condition. Preserve the enhancement's cannot-discard/cannot-blank restriction and global title/source behavior.

### 14. Team Player — owner:1452 — priority 2

**Decks:** Refa's Court.

A possible cost-reduction engine for Knowledge is Power's seven-influence declaration, worth testing after implementation.

**Possible slot:** Level the Playing Field (owner:797).

- Must target an agenda that initiates conflicts by applying influence.
- Reduces all ambassador abilities by unrest and rotates the ambassador to obtain the discount, sacrificing his participation.
- Not a drop-in net improvement: compare the saved influence with the lost Intrigue.

**Implementation work:** Compose the unrest ability penalty and ambassador rotation with native agenda declaration quotes and payment. Use the ambassador's current highest ability and handle agenda/host departure, blanking and cancellation.

## Cards deliberately not treated as drop-in upgrades

- Kosh Naranek's temporary marks are purged at turn end; Vorlon Space raises global Vorlon influence rather than Delenn's faction marks. Order Above All replaces the current mark-count victory plan with a different global-influence engine. None directly fixes the current Servants of Order deck.
- Grey Council Fleet costs thirteen and restricts Military declarations to wartime targets. It is a later-war option for a separate build, not a diplomatic defensive replacement for Delenn.
- Chosen of God is a single-species plan; the coalition deliberately develops many species. Gerontocracy and Pak'ma'ra's Hump need dedicated species support beyond the current roster.
- The blocked Drakh agendas offer other Major-victory plans; they are not generic upgrades to the existing Secret Masters/Pawn deck. Soldier of Darkness and the blocked fleet package are expensive combat directions, not missing pieces of the current Pawn engine.
- Working Together and other ISA tools require the ISA to exist (R1 ISA rules). The peace decks do not currently establish that package, so these are not unconditional recovery replacements.
- Reprogramming Team and Team Player have significant recurring or opportunity costs; their priority-2 status calls for evaluation after implementation, not automatic substitution. Presidential Coup likewise requires the explicitly listed mark/Inner-Circle package.
