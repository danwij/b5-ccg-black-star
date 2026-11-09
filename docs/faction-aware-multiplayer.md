# Faction-aware multiplayer seating

Published-original profile; reviewed 2026-11-08.

## Rule decision

R1, Psi Corps rulebook v1.3b (2000-03-10), pp. 28–31 permits alternate factions and games beyond five players. The four major races each have a Babylon 5 position and a named Home Faction position; Humans additionally have Psi Corps. A different deck strategy does not create a new faction position. The installed Drakh deck starts with Londo and retains that Centauri Babylon 5 claim until the in-game Drakh transition (R1 p.34). No unofficial alternate ambassadors are automatically admitted.

Non-Aligned claims use the starting ambassador's personality rather than a race-wide slot. R1 pp.27–29 selects all faction ambassadors before secondary ambassadors in reverse order. Fixed saved openings therefore cannot reserve a primary or secondary ambassador already reserved by another seat. The current library supplies one Non-Aligned opening; this change does not invent additional decks or bypass that selection rule. R2 dated 1999-07-19 / 1999-06-19 permits the secondary ambassador to have the same species; personality identity, not species, is the reservation boundary.

Every curated selection derives its race and Home/Psi Corps designations on the server. Home/Psi Corps flags reach the engine before setup, preserving R1 p.29 council restrictions, separate faction unrest and intra-race tension, automatic low-tension non-aggression, and the existing civil-war/state rules. The optional alternate-faction power/victory adjustment (R1 p.31) stays opt-in; this feature does not enable it.

## Evidence chain

- Project specification baseline §9.4–9.6 and current clarifications/decisions reviewed.
- Local R1 `rule_books/1. B5r13.md`, SHA-256: 453fa33bf570aa45769be4b046689e370f66a284ba021955d9fec907a5a9658e.
- Local RE `rule_books/2. Enginechanges.md` checked. Its later Engine-edition council/dual-race replacements are excluded from the published-original profile.
- R2: https://obj.vassalengine.org/images/b/b1/Rulings.pdf (compiled 2001-07-17), Non-Aligned Ambassadors p.80 and Species Ambassadors p.111, plus Home Faction/Drakh entries. Compilation date is not each ruling date.
- R3 mirror https://b5quest.pbworks.com/w/page/12224393/Published%20Cards%20Errata was unavailable through the web reader; local RE published-card errata was checked. No new card semantics are introduced.
- R4 https://b5quest.pbworks.com/f/rulings.pdf consulted as an index only.

## Supported implementation

The service supports 2–10 seats, including mixed human/computer controllers. Ten is the validated service/library limit, not a maximum imposed on the physical game. The installed library contains ten distinct starting faction claims; the Londo-based Drakh strategy shares one claim with the ordinary Centauri deck.

Create, join, add-computer, deck-change and roster-lock paths validate claims. Invalid changes leave the roster intact. Other humans' deck IDs, card lists and opening recipes remain private; only the necessary faction claim is public. The server still binds actions to authenticated seats.

Lobby counts remain visible through ten. Computer seats use the same ambassador-card picker as human seats. The main tension grid shows race-wide external tensions; internal faction tensions are in a separate expandable panel. Each player tile shows its own unrest. Compact large-game rosters page without changing the focused opponent. Snapshots persist the selected deck IDs and designations; the engine's faction IDs remain distinct across restart.

## Validation

`apps/server/src/faction-seating.test.ts` exercises duplicate strategy claims, legal Earth/Home/Psi coexistence, host authority, rejected-change atomicity, privacy, ten real curated openings, council eligibility, initial intra-race tension and restart. Responsive lobby tests cover ten-seat controls and hit testing; tension tests preserve separate same-race values. Existing alternate-faction politics fixtures remain part of the gate. Internal-browser evidence is stored in the run directory.

Same-race war now enters civil war through the shared war transition (R1 p.30), increases each active faction’s unrest once, and establishes one war for every distinct faction pair. The ten-faction integration fixture verifies that the third Human faction joins a forced war and that repeated declarations do not repeat the unrest increase.

## Politics presentation

The default view keeps one axis per participating race. A dash on the diagonal avoids implying a shared racial unrest value. Unrest is labelled on each player tile, next to the ambassador and resources. Faction politics is collapsed by default and pages through two pairs at a time, with names, ambassador portraits and both directional values. Desktop pairs sit side by side; phone pairs stack. Conflicts, initiative comparisons and politics details expand one at a time to preserve board space.

During civil war, affected race-matrix cells show an asterisk rather than an average or a stale unified value. The politics control announces civil war and its detail pages include faction-specific external tensions; unaffected races retain one shared endpoint. The projector explicitly supplies only the public list of civil-war races, with an optional field for older observations. The rules and authoritative tension/unrest values are unchanged (R1 pp.29-30, evidence chain above).

The top overlay defaults to a single 44px initiative strip, in turn order with the active player highlighted. Mouse hover temporarily reveals the existing player/conflict/politics controls; click or touch pins them open, and another click or Escape closes them. Expansion overlays the board and keeps its reserved height at 44px, avoiding a canvas resize or camera reframe for each reveal. Keyboard users have an explicit expand/collapse control with its expanded state.
