# Ambassador assistance and replacement batch

## Enabled printings

`published-original-v1`: Commander Ivanova `owner:251`, Fashar `owner:496`, Na'Toth `owner:964` (fleet Strife text), Na'Toth `owner:965` (replacement text), and Napar'ishu `owner:967`. Exact owner ID and raw-text guards select each behavior. Raw printing text, artwork, marks and effective overlays are preserved. Coverage moves from 572 to 577 enabled, with 1139 blocked and 13 overlay-linked of 1729 printings.

## Evidence and worksheet

The implementation follows specification section 6.5 and the existing original-profile source register/decisions. R1, Psi Corps v1.3b (10 March 2000), p16, “Your Ambassador's Assistant,” authorizes rotation for either D/I/L assistance while rotated (sustainable), or a discount for a later ambassador sponsorship in the same turn. The beneficiary may use its assistant in another faction. R1 p26 “Bonuses and Blanking” distinguishes maintained effects from completed effects; p38 “Replace” removes the old card. R1 boldface text survives blanking. The local RE published-card errata has no entry for these five; its Engine functional changes are excluded. R4 is an index, not additional authority. The R3 published-errata mirror was attempted on 20 October 2026 and was inaccessible; no fresh verification is claimed.

Dated R2 records read in the local indexed packet:

- `R2:p8:e6` (17 December 1999) and `e7` (22 January 1999): cross-faction assistance and home-faction association.
- `R2:p8:e8` (4 April 2000): an already-established assist can be sustained after becoming Drakh.
- `R2:p77:e4` (30 March 2000): Napar'ishu assists the faction ambassador, not any Drakh Ambassador title holder.
- `R2:p77:e8` (4 December 1999): ordinary B5 assistants do not assist home-faction ambassadors.
- `R2:p77:e9/e10` (1 July 1998): Ko'Dath and Na'Toth can coexist and both assist.
- `R2:p98:e11` (23 November 1999), `R2:p99:e1` (16 August 1999): free replacement from hand, preserving row, fully healed/ready, with no implicit transfer.
- `R2:p20:e1` (1 January 1998): Commander Ivanova enters by replacing Susan, not ordinary sponsorship.
- `R2:p19:e11` (19 May 1999): transferred Latent Telepath stays attached but does not increase Commander's existing printed Psi. Printed-Psi applicability is now separate from attachment legality.
- `R2:p40:e10` (28 November 2000): Fashar/Dedicated Assistant ruling noted. Dedicated Assistant remains blocked; this batch does not enable that aftermath.

## Behavior and lifetimes

The semantic public action options are `assist:<instance>:abilities` and `assist:<instance>:discount`. Final command validation rechecks character type, appropriate assistant title/faction association, source zone, readiness, neutralization and canceled-action restrictions. Standard titles are read from effective traits, including compound boldface text. Normal assistance excludes home/Psi Corps factions; their specific assistant titles have explicit association rules. Changed character loyalty does not change an assistant's title association.

Assistance creates a source-action record and generation-bound sustainable modifiers. It adds D/I/L, never Psi; Fashar adds two Diplomacy instead of one. Blanking Fashar's printed exception leaves the normal title-based bonus. Source removal, neutralization, canceled action or ended rotation terminates the appropriate ongoing effect. Sustain is a normal serializable Ready-round choice. Existing ready/cancellation/reversal mechanisms operate on the action record rather than restoring a snapshot.

The other mode records a one-use, turn-limited discount tied to the ambassador instance and entry generation. Assistants stack. It discounts only the ambassador's next sponsorship, is consumed only on that sponsorship, and expires at end of turn; another sponsor cannot spend it. Legal-action generation, affordability, quoted sponsor choices and final payment use the same discount. It is distinct from a faction-wide allowance or promotion discount.

Na'Toth optionally replaces Ko'Dath or enters by sponsorship. Commander must replace Susan and transfers in-play enhancements/aftermaths only. Unspecified marks, damage and permanent ability tokens do not transfer. Replacement preserves row and ambassador position when applicable. Chosen-ability attachments retain their choice with the recipient generation updated; entry effects are not rerun. Replacement checks identity against the state without the departing card and rejects stale/out-of-play targets.

The fleet mark on `owner:964` is a typed live leadership grant, included in possessed marks and faction accounting rather than a permanent token. It applies to every currently led fleet, handles existing mark-purge bookkeeping, and ends on loss of leadership, source departure/neutralization or text blanking. Napar'ishu's separate printed action rotates him and puts one Chaos token on himself. Commander's separate action selects any Human character, including another faction's, for +1 Leadership until end of turn.

## Validation

`phase4-assistants.test.ts` contains 71 focused cases: legal/illegal choices, previous enabled assistant regression cases, cross-faction use, stacked discounts at exact funds, source/target lifetimes, generation changes, sustain snapshot/replay and recipient views, action cancellation/reversal, replacement transfer, Latent Telepath and retained attachment choices. `assistant-fixtures.ts` supplies matrix probes with actual sampled ambassador/sponsorship definitions, led fleets, and transferred enhancements/aftermaths. Matrix plan declares interacting types.

The final validation results are recorded with the batch completion. The broader primitives suite has three unchanged HEAD failures (Doctor Sheridan capture clearing, Guilt, Disgrace), independently reproduced with HEAD sources; they are not new batch failures. Existing global TypeScript diagnostics are audited separately for added/changed lines. No commit, push, deployment or external message is part of this batch.


Final results: the full five-layer matrix passed **8,361** checks; the final focused suite passed **71** cases; the six relevant ready/sustain/conversion/sponsorship/mark suites passed **274** cases. The Napar'ishu matrix was rerun after tightening its Drakh-ambassador check and passed. There are **8,706 distinct passing checks** across those suites. The additional primitives run passed 119 cases with the three unchanged HEAD failures described above. TypeScript still reports 277 pre-existing diagnostics, with zero on added/changed lines or new files. Raw-field comparison across all 1729 printings found no changes; exact coverage delta is the five IDs listed above. Whitespace validation passed. Temporary task logs were removed; no lifetime baseline file was created.
