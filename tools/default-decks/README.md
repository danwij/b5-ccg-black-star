# Researched default deck library

`default-decks.sqlite` in the repository root contains eleven curated 60-card decks:
the five standard races, Psi Corps, Drakh conversion, and four Home Factions.
Shadow and Vorlon are affiliations, not starting factions. The Drakh deck begins
as Centauri and converts during play. Non-Aligned includes its additional species
ambassador in hand. All setup cards count toward the 60 cards under original
constructed rules (whose minimum remains 45).

Each `deck.description` stores the intended opening, development, combinations,
victory plan and weaknesses. `deck_card` stores quantities and exact printing IDs;
`card_reference.definition_id` uses the game's `owner:<KeyID>` identifiers.
`deck_opening` distinguishes ambassador, opening hand cards and the additional
Non-Aligned ambassador. `deck_package` and `deck_designation` preserve setup needs;
the Drakh module permits conversion without starting with the Drakh designation.
`research_source` and `deck_source` retain links and their role in construction.
`deck_summary` adds the total card count to deck metadata.

These are original curated lists based on online strategy and local card text,
not reproductions of tournament-winning lists or a playtested balance claim.
No card implementation status is stored. Practice games load the seed lists and
check their exact printings against enabled card behavior.
The 3D visual table preview samples two distinct lists from different starting
factions in `seed.json`, preserving
their 60-card quantities and starting ambassadors; this does not enable those
cards or decks in enforced games.

Regenerate with `npm run seed:decks`; validate with `npm run test:decks`.
The importer reads `data.sqlite` read-only and validates all lists before writing.
It replaces the eleven curated IDs transactionally and preserves other deck IDs.
`seed.json` is the editable source of truth. No third-party card text is duplicated
in the library.

The 2026-11-02 revision keeps every non-Multiple character to one copy, including
assistants. Distinct replacement upgrades remain deliberate inclusions. This is
a supplied-deck preference, not a change to original constructed legality: the
specification §8.1 / clarification C02 separates deck copy limits from in-play
Limited restrictions. The importer also guards a broad 10–18 conflict range;
card selection within that range is reviewed against each deck's abilities.

The first revision's military lists followed the fleet/leader/Conscription structure of the linked
historical Minbari list. Diplomacy lists emphasize influence conflicts, draw
support and inexpensive recruits. Growth in Chaos now feeds Shadow marks into
its own agenda and Intrigue conflicts, removing the Psi-dependent Secret Police
and the competing military agenda. Thought Police replaces redundant named
telepaths and the high-threshold Mind Games with broader opposition tools.
Home decks shed unnecessary alternate win plans; the peaceful Narn opening uses
an aide rather than an assistant who cannot assist that ambassador.

Drakh retains its required agenda victory and is explicitly described as advanced.
It now concentrates on Pawn conflicts and influence, with fewer fleet/token
side plans. It cannot honestly be presented as an ordinary standard-victory deck.
All decks retain exact setup metadata and 60 cards. Historic sources inform the
archetypes; no claim is made that these adapted lists won tournaments or that all
pairings are balanced, especially in two-player practice.

The second 2026-11-02 revision (seed version 3) incorporates packages from the
owner-supplied `docs/deck_ideas/B5_Decks.doc`, using current enabled printings:

- Human, Clark, peaceful Narn and Non-Aligned trade lists gain two Trade Windfalls.
- All three military lists gain Limited Strike, Gunboat Diplomacy and two Level
  the Playing Fields. Delenn gains Rathenn; Narn gains Mary Ann Cramer for tension
  control. Fleet quantities are preserved.
- Refa replaces A Rising Power with Knowledge is Power and gains Forced Impairment.
  Shadow Centauri, Clark and Drakh also gain targeted card blanking.
- Psi Corps opens Chen / Mother / Father. Father connects early growth to Thought
  Police, a Psi Cop and a Psi Corps Group, with three event reversals still in the
  deck. The searched character and group enter hand, not play.
- Non-Aligned replaces Peaceful Unification with two Safety in Numbers and adds
  four species ambassadors, for six total. Its power counts promoted ambassadors,
  not all characters or temporary spending capacity. Keep Fulcrum until the board
  is developed enough to justify switching.
- Selected character-dependent lists gain Recalled to Service; flexible opposition
  replaces some redundant ability boosts. Peaceful Narn also gains Cramer.

Every addition replaces an existing slot; all eleven decks remain 60 cards with
singleton non-Multiple characters and 10–18 conflicts. Only the Psi Corps opening
changes. Historical lists inform these substitutions, not rules interpretation.
The lists still need comparative playtesting before claiming improved win rates.
At that revision the two Minbari lists remained military archetypes.

Seed version 4 separates the closest archetypes:

- Delenn is now **Heralds of Order**: Grey Council diplomacy, Vorlon mark growth,
  Servants of Order power and You Are Not Ready conflict cancellation. Four
  defensive fleets replace the duplicate military core. Neroon remains the
  Conscription / War Footing fleet deck. The stable `minbari-fleets` ID is retained
  for existing selectors and references; the displayed title and description are
  authoritative. Delenn opens Lennier / Servants of Order / Contact with Vorlons.
- Clark is now **Clark's Intelligence State**: Senators and Human Agents, The
  Conspiracy Deepens, Special Intelligence, Intrigue income and targeted
  disruption. The trade package and A Rising Power are removed. Clark opens
  Sarah / The Conspiracy Deepens / Not Meant to Be. Sinclair remains diplomacy.
- Refa adds Covert Allies, Disruption and Imperial Telepaths hand filtering in
  place of more shared slots, retaining his repeatable Knowledge is Power plan.

Overlap counts copies by name, card type and race, merging alternate printings
but separating racial fleets. Human / Clark falls from 50 shared slots to 21;
Delenn / Neroon falls from 48 to 16. The highest overlap is now 35 of 60.
The regression suite caps every pair at 36 of 60 shared slots (60 percent), a
library diversity guardrail rather than a balance metric. Strategic differences
still require review: shared defensive staples alone do not make two decks alike.
All eleven lists remain 60 cards and all included printings must pass practice
readiness. These rebuilds do not require blocked Order Above All, Kosh, Vorlon
Space or Our Own People First, and do not change engine rules or card behavior.

Seed version 9 (2026-11-06) reviews the complete Londo **Growth in Chaos** list
against its Intrigue / Shadow-mark strategy. The source remains 60 cards, with
the original Londo / Vir / agenda / Contact opening. All twelve conflict slots
now use Intrigue, and four defensive fleets cost no more than seven each.

- **Weapon and ambassador development:** Concealed Weapon replaces First Squadron.
  At three influence it gives the original Londo two Strife Marks: one from the
  weapon and one from his weaponless-to-armed trigger. Equipping before replacing
  him with Lord Mollari transfers these and adds the Lord's printed third mark
  (R2:p65:e6–e7, 1999-01-27). Strife increases attack damage, not conflict support.
  Successful Manipulation and Exploit Opportunities remain singletons on the
  ambassador. Covert Allies converts Diplomacy into Intrigue, but costs eight and
  receives no Shadow discount. Hacker adds defensive Intrigue and a participation
  Strife Mark; its Intrigue bonus is not a universal offensive bonus.
- **Shadow engine:** one guaranteed opening Growth in Chaos is retained; its spare
  becomes Chaos Reigns for mark-scaled hand refresh. A spare agenda can legally
  refresh the Leadership activation (R2:p48:e5), but this deck has no offensive
  fleet plan to justify that slot. Three Contact with Shadows and three What Do
  You Want? remain; the latter rotates the ambassador and competes with his
  participation. Morden replaces one zero-Intrigue Aide. At three faction marks
  the agenda discounts his cost from eight to five; his three printed Shadow
  Marks give him six Intrigue and immediately feed agenda power. His separate
  discount action helps all players for the turn (R2:p75:e1–e3), not just his owner.
- **The Long Night:** all three copies remain, with different intended recipients:
  Londo, Morden and a third operative seeded with Contact with Shadows. Only one
  named permanent aftermath fits each recipient (R1 p.13). Each must already
  have a Shadow Mark and have supported a conflict its owner initiated and won
  (R2:p122:e11, 1999-03-22). This is not three repeatable marks on Londo. All these
  mark-granting cards can accelerate the Shadow War; Chaos Reigns can also refresh
  other Shadow factions' hands.
- **Conflict plan:** three On All Fronts Military conflicts become two Seeds of
  Anarchy and one Precision Strike. Seeds requires two faction Shadow Marks and
  penalizes all but the sole highest supported faction; a tie for highest costs
  everyone influence (R2:p105:e5, 2000-09-20). Precision Strike requires three marks
  and needs five-point margins to discard cards. Two Extermination replace Sponsor
  Rebels and the spare Centauri Prime, turning faction Shadow Marks into automatic
  support and severe damage, including against an already neutralized target
  (R2:p40:e2, 1999-07-26). Three Prey on the Weak provide primary income; two
  Attacking Pawns provide supporting-character removal with explicit margins and
  Doom costs; two Forced Impairment blank opposing engines. Prey and Seeds permit
  support for different factions rather than ordinary opposition. One Centauri
  Prime remains to increase qualifying conflict income; it is Limited.
- **Recruitment:** three Centauri Agents remain the efficient Intrigue core.
  Attache Cotto replaces another Aide and must upgrade the guaranteed opening Vir
  rather than be sponsored normally (R2:p11:e1, 1999-12-15). One Aide remains as a
  cheap recruit and Diplomacy fallback. Centauri Courtier replaces Carn Mollari,
  adding spending capacity rather than power. Ambitious Captain replaces the
  zero-Intrigue Centauri Captain, contributing both Intrigue and defensive
  Leadership. Adira Tyree retains useful Intrigue and combat growth; Lord Refa is
  strong Intrigue with an unrest cost. Minister Durano is retained for his nine
  Intrigue, not his contingency recovery ability: this list has no contingencies.
- **Defense and flexible support:** all three remaining expensive battle fleets
  are removed. Colonial, Deep Space, Homeworld and Utility Fleet make the defensive
  wing; Growth in Chaos, Lord Mollari and Ambitious Captain can supply Leadership.
  Colonial Fleet is restricted to conflicts targeting its controller unless at
  war. Centauri Homeworld Fleet participates only in conflicts targeting its
  controller, with no war requirement. It replaces Patrol Fleet: seven influence
  buys eight Military instead of six influence for Patrol's three plus three
  when opposing Military conflicts. This trades some participation flexibility
  for stronger home defense. No war is required by the plan. The spare Emergency
  Repairs becomes a second Intrigues Mature,
  letting the Intrigue board contest Diplomacy conflicts (all players receive the
  permission). One Emergency Repairs remains for urgent fleet healing at two
  influence per damage. Level the Playing Field remains single-card flexibility.
  Shadow Strike remains two conditional removal events: two marks, payment based
  on current fleet Military, and enough Shadow influence are still required.
- **Cards and recovery:** three Meditation and three Not Meant to Be remain for
  draw and event reversal; one Recalled to Service recovers discarded characters.
  Recalled to Service cannot recover a personality removed from the game by
  replacement. No Psi Corps, Emperor, Ranger, Vorlon, or foreign racial package
  is required by any inclusion. Black Omega Squadron is excluded: its nonracial
  status does not waive the Conspiracy quota for non-Corps sponsorship (R1 p.31;
  R2:p13:e4, 1999-11-28).

These are curated deck-efficiency choices, not new construction rules. Positive
ambassador aftermaths rarely leave play, so the list does not spend slots on
spares for exceptional removal. The original raw card data and rules behavior
are unchanged. Native regressions check the weapon-to-Lord transfer and Morden's
actual admission, discounted cost, Intrigue and faction marks. Construction,
diversity and readiness checks verify the revised lists; no comparative match
performance or win-rate improvement is claimed.

Seed version 10 (2026-11-06) applies the same review to the other ten lists,
substituting 72 slots while retaining every 60-card total and opening. Limited
groups/locations/fleets and permanent ambassador-only development aftermaths now
have curation guards; War Footing's two-fleet allowance and explicit Multiple
cards remain supported. Intentional agenda returns and distinct-target aftermath
copies are documented rather than removed indiscriminately. Londo's version 9
deck remains unchanged.

The [complete review](../../docs/default-deck-strategy-review.md) records each
deck's findings, before/after quantities, retained exceptions and limitations.
[strategy-review.json](strategy-review.json) preserves machine-readable changes
and source hashes. [card-priorities.json](card-priorities.json) is the ranked
implementation shortlist and its historical blocked status, target decks, possible
replacement slots and requirements. All fourteen printings are now implemented.

Run `npm run audit:decks:priorities` to refresh that shortlist's status against
the live catalog. An implemented card becomes `ready-for-deck-review`; coverage
does not automatically add it to a deck or establish a performance improvement.
The first seven priority entries are Security Training, Drop Your Barriers,
Dark Legacy, Rule By the Masses, League Spokesbeing, Alyt and Goods and Services.
Presidential Coup and Team Player remain explicitly conditional package choices.

Seed version 11 (2026-11-06) completes deck integration: all fourteen cards are
included in their reviewed target decks, replacing 30 slots; two additional
Contact with Shadows complete Clark's Coup prerequisites. All eleven decks remain
60 cards and preserve their openings. [Integration notes](../../docs/default-deck-priority-integration.md)
and [priority-integration.json](priority-integration.json) record all 32 substitutions,
package trade-offs and validation. The live priority audit reports actual deck
inclusion separately from implemented cards still awaiting review.

Seed version 12 (2026-11-18) changes 15 slots across ten decks. Delenn gains a
Chrysalis opening plan and Vorlon Rescue. The other decks gain recruitment or
promotion economy, replacement search, defensive tools or a second route into
their main strategy. All decks remain at 60 cards. Delenn uses the printing that
can search for her transformation package, and all opening hand choices are
retained. Sinclair remains the Human starter after the Sheridan comparison.

Seed version 13 replaces Chen Hikaru with a third Black Omega Pilot in the Psi
Corps list and puts the Pilot in the opening hand. The Pilot costs 5 influence
and can participate without damaging Bester. Its 3 Psi falls short of Psi
Attack's requirement for the first supporter.

To load a deck for future server integration:

```js
import { loadDefaultDeck } from './tools/default-decks/library.mjs';
const saved = loadDefaultDeck('human-diplomacy');
// saved.deck: { factionRace, cards: [{ definitionId, count }] }
// saved.description, saved.opening, saved.designations, saved.requiredPackages
```

To browse in SQLite:

```sql
SELECT faction, title, card_count, description FROM deck_summary ORDER BY faction;
SELECT r.definition_id, r.name, c.count
FROM deck_card c JOIN card_reference r USING(printing_id)
WHERE c.deck_id = 'human-diplomacy' ORDER BY r.primary_type, r.name;
```

## Contextual card slots

Curated templates may define optional `contextualCards`. Resolve these before
deck submission from the other starting factions' races, excluding this seat.
The choice stays fixed throughout play, even after conversion or an agenda
change. Repeated deck IDs at different seats still count as other factions.
Practice setup, its full-deck preview and computer match setup share
`resolveContextualDeck` from `@b5/protocol`.

No current deck activates this feature. In particular, Refa's Court retains
Security Fleet in every matchup: Courtly Intrigue supplies its sponsorship
permission without needing another Centauri player.

Each slot specifies `printingId`, `name`, `opponentRace`, `fallbackPrintingId`
and `fallbackName`. The original card remains when another starting faction has
that race; otherwise its copies become the fallback. Setup cards cannot be
conditional. This is a curated deck-selection policy, separate from card rules.

The deck preview shows the chosen cards and explains the condition and active
alternative. SQLite retains the template and contextual policy in `deck_context`;
`loadDefaultDeck` exposes that policy as `contextualCards`. Seed validation checks
all condition combinations against the ordinary construction guards.

The 2026-11-07 Growth in Chaos revision replaces one Dark Legacy with one
Underworld Connections. With Shadow Influence starting at four, the deck's
mark sources and Morden do not normally put faction marks ahead of global
Shadow Influence. The replacement supplies a cheap Intrigue boost, including
+3 on Lord Mollari with his printed Doom Mark. The list remains 60 cards.

The 2026-11-07 Drakh — The Secret Masters revision replaces one Drop Your
Barriers with one Underworld Connections. The one-influence event supplies
+2 Intrigue for the turn, plus one per Doom Mark, without requiring a Psi-seven
target or adding incoming Psi-attack damage. The list remains 60 cards.

The next Growth in Chaos revision replaces Centauri Aide with Shadow Contact,
Utility Fleet with Learning Experience, and one Centauri Agent with Wade. Two
Centauri Agents and three defensive fleets remain. The opening and 60-card
total are preserved; the new slots add a marked Intrigue character, a permanent
participant Intrigue boost, and a five-Intrigue character with a conditional
recruitment/promotion discount.

The Drakh list also replaces two Affirmation of Power with two Aggressive
Action for repeatable Intrigue/Diplomacy influence income. One Affirmation
remains for its higher-margin payoff; the opening and 60-card total are unchanged.

The Drakh list replaces its singleton Block Progress with Covert Allies.
The eight-influence character enhancement converts half the recipient's
Diplomacy, rounded up, into Intrigue, recalculated each determine initiative
step. La'shan supplies a +4 bonus from his printed eight Diplomacy. The list
remains 60 cards with the same opening.

The 2026-12-22 Heralds of Order revision (seed version 22) replaces the Servants of
Order mark plan with one A Rising Power and a wider set of Diplomacy conflicts,
and adds Entil'zha Delenn, Delenn the Legend, Marcus Cole, Ranger Lennier,
Anla'Shok and We Die for The One. Delenn now opens Lennier / A Rising Power /
Meditation. Rust self-play on fresh deals: the earlier list scored 5.5 of 36 games,
this list 17.5 of 36.

The later 2026-12-22 Heralds of Order revision (seed version 23) removes We Die for
The One, Personal Protection and both Silver Tongue, and adds two You Are Not Ready
and two Solo Flight as answers to intrigue. Delenn now opens Lennier / A Rising
Power / Contact with Vorlons. Rust self-play on the same 72 deals: version 22 won
27, this list 26. The computer player never played Solo Flight in those games.

G'Kar (owner 565) and Captain Sheridan (owner 198) require four opening hand cards with distinct primary types. The ambassador is separate. The importer checks these exceptions by exact printing, so the other Captain Sheridan (owner 199) still requires three opening hand cards.
