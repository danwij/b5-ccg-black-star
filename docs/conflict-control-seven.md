# Conflict control, faction succession, and delayed promotion

This batch implements Alien Takeover (56), Anarchy (71), Learn Their Weakness (784), Psychedelic Program (1159), Strike at the Heart (1414), Defense Treaty (337), and Conflicting Loyalties (262) for `published-original-v1`. Raw printing text, identity, cost, and artwork remain unchanged. Mapping requires the exact owner ID, name, primary type, printed cost, and normalized original text.

Abandoned and Muddy the Waters are excluded. The latter still needs an authoritative interpretation of exchange timing, targets, and initiation requirements; neither exclusion is an implementation claim.

## Sources and interpretation

Use R1, *Psi Corps rulebook v1.3b*, 10 March 2000, including the Conflict Round, ambassador protection, free sponsorship, Controller/Owner, Damage Resistance, and You/Your glossary entries. RE, 10 November 2006, supplies no matching published-card correction; its Engine functional changes remain excluded. The batch source review retains the dated R2 passages and original source hash. R3 retrieval of Published Cards Errata returned an internal access error on 2026-11-18. The accessible R4 thematic PDF remains an index, not a replacement errata source.

Relevant R2 entries are Alien Takeover p6:e10 (2001-03-06) and e11 (2000-12-07); Anarchy p8:e10 (2000-07-10) and e11 (1999-09-07); Conflicting Loyalties p20:e8 (2000-06-02), e9 (1999-04-09), and e10 (1999-03-13); Defense Treaty p29:e10 and p78:e12 (1999-02-15); Learn Their Weakness p61:e6/e8 (1999-02-09), e7 (1999-08-23), and e9 (1999-01-13); Strike at the Heart p115:e2 (1999-10-05) and e3–e6 (1999-01-27). R2 p101:e13 (2000-02-17) requires rounding fractions up.

## Alien Takeover

The initial Leadership conflict requires ten current Influence Rating, allows Intrigue, targets another faction, and converts only on a margin of at least ten. Its hosted faction cannot promote characters. The hosted faction can rotate the same Aftermath to declare a Leadership/Intrigue conflict against another player; an ordinary successful result transfers the existing Aftermath without replaying the original ten-point threshold.

Physical ownership and control remain distinct from the hosted faction's declaration authority. Native declaration bans, ISA restrictions, Standstill payment, rotation restrictions, and It Stops Here remain enforced. A stored Alien Takeover can still circulate between other factions until it reaches the faction prohibited by It Stops Here. Transfers retain the physical source generation and a unique relationship stamp, so an older outcome cannot overwrite a later circulation or reentry. The negative conversion and transfer have direct conflict-reversal receipts, rather than invented initiator rewards.

## Anarchy

Only another Non-Aligned faction is a legal target. That player chooses an eligible Species Ambassador in its Inner Circle; a rotated character is not excluded merely because it is rotated. Ambassador-only Aftermaths, enhancements, contingencies, and active mark providers follow the designation. Effects attached to a particular physical character retain that character, including a sustained Psi Attack. If no new ambassador can be chosen, all other Inner Circle characters are demoted.

The designation receipt records both ambassador entries and the exact moved attachment/provider entries. The scoped receipt can restore that designation and those relationships without rerunning entry effects, resurrecting an old entry, moving unrelated later attachments, or undoing a later ambassador change. Fallback demotions use the existing reversible row-transition primitive.

## Learn Their Weakness

This is one composite Military-and-Psi conflict. It is not an ordinary Military conflict, an ordinary Psi conflict, or two separate conflicts. Its converted faction enhancement grants native Psi aid actions to characters in its affected faction.

Aid rotates the character and creates an ongoing action; it adds no Military and creates no participant. Multiple characters can aid one fleet, including a foreign fleet. Each supplies damage resistance equal to its current Psi divided by two, rounded up, only against Shadow fleets. Aided-fleet neutralization neutralizes active aiding characters. The dependency records the granting enhancement, character action, rotation, and fleet entry. Ready/sustain, cancellation and repeat bans, source blanking, source departure, fleet reentry, and reversal use these lifetimes. Effective copied enhancements read the same semantic descriptor.

## Psychedelic Program

Initiation requires three faction Conspiracy Marks and a non-ambassador character in another faction. Victory creates an Aftermath on that exact character entry. When it rotates to support or oppose, the Aftermath's physical owner may pay the required Conspiracy purge and choose the resulting side. The character remains controlled by its own player and retains its participation ability and paid action.

The choice uses native participation and serialized rule decisions. Purge affordability and allocation share the normal required-mark payment policy, including Fate Awaits, protected marks, and multiple holders. Losing the initiation marks later does not discard the Aftermath. Blanking, departure, or a new host entry prevents an old trigger from reconnecting. To the Victor records a specific transferred benefit recipient without changing physical ownership.

## Strike at the Heart

The conflict is irrevocable, requires an ongoing Shadow War and three Destiny Marks on the current ambassador, and permits Diplomacy or Intrigue. Shadow of a Shadow can supply its narrowly scoped Shadow War admission; it does not waive marks or other requirements.

The chosen elder side loses twice the faction's current Destiny Marks. Success records faction permission to sponsor Lorien while preserving other sponsorship requirements; it does not grant First One's separate promotion abilities. Failure removes the ambassador, then designates a surviving assistant controlled by the same faction or eliminates that faction. An assistant in another faction cannot succeed the ambassador, and an assistant retains its Psi.

## Defense Treaty

The initial opposition is the two directed tensions. Success creates one physical enhancement affecting both original factions. When a beneficiary is targeted by an ordinary Military conflict, its actor can direct fleets loyal to the opposite race through the shared foreign-fleet authority. Physical controller, owner, and derived faction modifiers do not change. New Priorities therefore cannot treat such a fleet as an owned discard cost.

Either original party's tension reaching five ends the Treaty. Original political parties and races remain separate from transferred benefit recipients. Copy entry chooses a fresh legal pair and generation at the new destination, without replaying the original conflict cost or opposition; tension five permits entry followed by normal immediate teardown.

## Conflicting Loyalties

Playing the event costs ten influence and sponsors the matching Limited character from hand for free, preserving sponsorship requirements. Its exception waives only the specified other copy's Limited identity collision. An actual faction ambassador cannot be demoted by the event. Both copies become rotated supporting characters.

On the next turn, each faction can apply influence through the normal promotion pipeline, including sponsor selection and applicable discount/payment choices. A generation-bound pending bid adds the optional extra amount after the native promotion cost is established. A character prohibited from promotion can still pay and compete, but remains supporting if it wins. Eligible native paid promotions take effect immediately; a promoted copy can sponsor a card before settlement. After the bidding turn, the higher payer retains its copy in its current row and the other is discarded; a tie or two absent bids discards both. Direct event-entry, rotation, demotion, and contest receipts support event reversal; later entries, independent payments, and cards already sponsored by a later-discarded copy are preserved.

## Acceptance evidence

`phase4-conflict-control-seven.test.ts` drives native commands and restart boundaries. A Better Place is a Psi-only printing: its native positive reversal case uses Psychedelic Program; the other conflict types reject it unchanged and separately exercise receipt reversal as a labeled unit check. Interference has printed-text influence application, refunded by Not Meant to Be under R2:p82:e8; Conflicting Loyalties has a printed ten-influence cost, which remains paid. `conflict-control-seven-fixtures.ts` supplies mechanism, spot, actual sampled type-interaction, and same-engine replay/property routes. The batch retains separate combined effect-suppression and known-legal-rejection mutation configurations, source provenance, native results, default-five full-pool matrix results, and final full-suite results. Fixture registration or candidate mapping alone is not passing validation evidence.


## Coordinated validation

Coordinated validation completed on 18 November 2026 against master `1d0a5042` and the patched Vite 6.4.6 dependencies: **49,461 full-suite tests passed**, with zero failed or pending tests. TypeScript, the deck-library checks and sealed-dependency verification passed. The focused gate passed **1,665 tests**. Both combined mutation variants were detected by a mechanism test and an actual sampled counterpart for **all 20 cards**, and the exact original source bytes were restored. Full validation took 24.53 minutes; per-stage timings and source provenance are retained in `.b5-experiments/remaining-twenty-20261118b`.
