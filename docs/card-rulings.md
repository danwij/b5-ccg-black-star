# Card rulings

Run `node tools/import/src/migrate-rulings.mjs` to add the ruling schema and import the supplied Engine Rules Summary's three published-card errata plus the dated R2 rulings packet. The migration is repeatable; runtime catalog loading stays read-only and supports older databases without ruling tables.

`Ruling` stores errata or clarifications, text, ruleset, source title/URL, locator and nullable ruling date. `CardRuling` links each entry to explicit printing IDs; multiple printings may share a ruling. Printed card text remains unchanged. Source compilation dates belong in the source title, never in `rulingDate` unless they are also the actual ruling date.

The inspector displays a ruling count and opens a canvas panel with full text, scroll buttons, previous/next controls and a citation link. The initial citations open the supplied PDF at page 1 through `/sources/published-card-errata.pdf`.

The R2 packet has 1,701 entries: 1,699 contain text and two have no body in the source. Alongside the three local errata, SQLite holds 1,702 rulings, with 2,486 printing links across 802 printings. 1,460 R2 entries have card mappings; 239 general-rule/unresolved entries remain stored without card links. `RulingSourceEntry` records every source heading, related field, page, source PDF SHA-256 and mapping status, including the two empty entries. `CardRulingMapping` records why each R2 printing was linked.

Mappings use normalized exact headings, related-card names, explicit whole-name references in the body (excluding short names and ambiguous same-name printings), and a small reviewed alias/printing-variant register. Versioned Delenn, Londo and G'Kar headings map to their specific printings. No fuzzy matching is used. All dated entries are retained, including contradictory and duplicate historical entries; newest dates appear first. This is a source archive, not an automatic adjudication of superseded rulings.

The August 16, 1999 replacement-cost ruling (`R2:p99:e1`) also appears on reviewed printings that perform, authorize, or set terms for a non-agenda replacement. This includes cards with explicit replacement payments, which are exceptions covered by the ruling. Agenda replacement follows the separate sponsorship ruling (`R2:p5:e12`).

The checked-in `packages/card-catalog/data/rulings-r2.json` enables offline imports. Re-extract it with `python tools/import/src/extract-rulings.py path/to/Rulings.pdf` (PyMuPDF required). The source PDF itself contains clipped headings/lines and historical spelling errors; wording is preserved rather than silently repaired. Review the linked page when interpreting ambiguous text.

The separate R3 Published Cards Errata mirror was unavailable during import. Repository effective-text overlays are implementation summaries, so they are not presented as quotations from that unavailable source. The corpus excludes dream-card errata and Engine rules changes. Absence of an indicator does not certify that a card has no historical rulings. The view identifies the applicable ruleset and does not change executable card behavior or enable cards.
