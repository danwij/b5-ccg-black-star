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
`deck_opening` distinguishes ambassador, three normal hand cards and the additional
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
