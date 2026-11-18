# Prolonged Talks and The Third Age

Reviewed on 18 November 2026 for `published-original-v1`. The immutable source text and printing identities remain unchanged, including The Third Age's printed “pace” typo. Bindings require the exact reviewed printing, absent printed cost, and original text.

## Prolonged Talks (owner:1138)

The event costs three influence and targets an initiated Diplomacy conflict. At its resolution opportunity, the engine records the actual totals and postpones the conflict without awarding its outcome or aftermaths. At the next permitted Conflict Round it creates a distinct conflict with the same source and target context, the recorded starting totals, and no prior participants. The original initiator receives one additional card-conflict declaration in the literal following turn. This permission does not consume the ordinary declaration, and it does not move to a later turn when reinitiation is delayed.

The reviewed published erratum is in the 62-page rulings index, pages 45–46. R2's Diplomatic Intrusion entry (page 31, entry 10, 29 April 1999) defers that agenda effect until the postponed conflict actually resolves. News of Galactic Import delays reinitiation another turn (R2 page 79, entry 5, 3 February 1999). Taking Credit's mandatory resolution overrides Prolonged Talks (R2 page 93, entry 5, 2 June 2000, and page 118, entry 3, 13 November 1998).

The implementation stores the recorded total as a base relative to an empty fresh conflict's current native automatic totals. Thus the initial result equals the captured result, prior participants can act again, and later changes to native continuous effects still apply. This arithmetic is an implementation interpretation of the erratum, not an additional official ruling.

Reversal uses the effect receipt and exact source generation. Before postponement it removes the pending effect. During postponement it cancels the continued conflict if no other active Prolonged Talks receipt keeps it alive. After reinitiation it affects that unresolved successor, rather than rewinding unrelated actions or restoring an entire match snapshot.

## The Third Age (owner:1511)

The event draws up to two actual cards through normal draw handling. If exactly two were drawn and both physical printings have a copyright year of 1999 or later, it draws up to two more. Otherwise it returns the actual drawn cards to the top of the deck in an order chosen privately by the drawing player. Empty and one-card decks do not create fictitious draws. Unknown copyright data rejects the play atomically. Drawing private cards makes the event irreversible under the existing REV03 policy.

Copyright belongs to the physical printing. Copying another card's gameplay text or definition retains the copying printing's own copyright metadata. The private ordering continuation validates the actual holder, instance generation and secret key and survives serialization.

## Owner-approved copyright data policy

The imported database has edition metadata but no copyright-year column, and the supplied card images are artwork crops without the copyright line. No reviewed ruling supplied the missing dates. On 18 November 2026 the owner approved edition-year approximation with individual promo mappings and requested copyright text on rendered cards from now on.

`packages/card-catalog/data/printing-copyright.json` contains the approved classification. All years currently carry `owner-approved-edition`, rather than `verified`, provenance. The map uses Premiere 1997; Shadows, Great War and Deluxe 1998; Psi Corps and Severed Dreams 1999; Wheel of Fire and Crusade 2000; and the planned Collectors Edition 2001 classification. All 51 promo printings have explicit guarded mappings. Thirteen normalized linked printings receive the same metadata through their printing IDs.

The promo checklist at https://www.nslists.com/b5ccgpro.htm corroborates release groupings; it does not verify the printed copyright line. Neither a release date nor an edition-year estimate is represented as a verified scan transcription.

The canvas card renderer adds `© YEAR` to the lower frame. The inspector includes “edition-year estimate.” Hidden card faces receive no copyright identity. The raw SQLite database and artwork assets are unchanged. A browser visual preview was attempted, but the in-app browser could not reach the local preview and access to the local Firefox window was denied; visual verification remains outstanding.

## Validation status

Native normal/restarted choices and focused matrix fixtures cover the temporal effects, physical-printing copyright, both sides of the 1999 boundary, short decks, missing-data rollback, native extra conflict declarations, reversal, and delayed reinitiation. The experiment retains complete diagnostic logs. Full-batch integration and the final unfiltered gate must complete before the batch is promoted or committed.
