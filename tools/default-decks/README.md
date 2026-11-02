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
No card implementation status is stored. Match-session defaults are unchanged.
The 3D visual table preview samples two distinct lists from different starting
factions in `seed.json`, preserving
their 60-card quantities and starting ambassadors; this does not enable those
cards or decks in enforced games.

Regenerate with `npm run seed:decks`; validate with `npm run test:decks`.
The importer reads `data.sqlite` read-only and validates all lists before writing.
It replaces the eleven curated IDs transactionally and preserves other deck IDs.
`seed.json` is the editable source of truth. No third-party card text is duplicated
in the library.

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
