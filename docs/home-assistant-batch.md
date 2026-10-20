# Home-faction assistants and Dedicated Assistant

## Enabled original-profile printings

This batch enables exactly five previously blocked owner printings under `published-original-v1`: Attache `owner:104`, Dedicated Assistant `owner:324`, Executive Aide `owner:467`, Quartermaster `owner:1181`, and Rising Star `owner:1255`. Mapping guards require exact owner IDs and raw text. Coverage moves from 577 to 582 enabled, with 1134 blocked and 13 overlay-linked/normalized of 1729 printings. No raw text, artwork, printed statistics, marks, personality or effective overlay is rewritten.

## Evidence and behavior worksheet

Sources checked: specification section 6.5 and section 8; existing original-profile clarifications/decisions; R1 (Psi Corps v1.3b, 10 March 2000), p16 “Your Ambassador's Assistant,” the aftermath eligibility example on p19, the Home Factions section on p29, and the Bonuses/Blanking and Cannot/Controller glossary rules; the local RE published-card errata; and the indexed R2 packet. No entry for these five appears in local RE. Engine functional changes remain outside the original profile. The R3 Published Cards Errata mirror was attempted during this batch and was inaccessible; no fresh R3 verification is claimed. R4 supplies an index, not competing authority.

Relevant dated R2 records:

- `R2:p10:e13`, Attache; `R2:p39:e3`, Executive Aide; `R2:p95:e10`, Quartermaster; `R2:p101:e5`, Rising Star: all 9 December 1999. The home faction may use its assistant even in another faction.
- `R2:p8:e6`, 17 December 1999: Ko'Dath with Attache has the distinct normal and home assistant associations. Neither association erases the other.
- `R2:p77:e8`, 4 December 1999: ordinary B5 assistants do not serve the alternate/home faction.
- `R2:p28:e12`, 27 June 2000: Dedicated Assistant does not make Ranger Lennier an assistant. The improvement triggers when a genuine assistant rotates to assist.
- `R2:p16:e3`, 2 May 2000: a transferred Dedicated Assistant has no effect on Captain Ivanova without assistant status. Captain Ivanova remains blocked; this batch does not implement his replacement printing.
- `R2:p40:e10`, 28 November 2000: Fashar with Dedicated Assistant grants +2 rather than a stacked +3 Diplomacy. The assistance modes retain their R1 Diplomacy/Intrigue/Leadership scope; `R2:p10:e6` (11 February 2000) explicitly excludes Psi from normal assistance.

The four enhancements are paid, Limited character attachments. They require a character you control; Attache requires effective Narn loyalty (including the existing enhancement universal-race permission), Executive Aide a Senator or General, Quartermaster Warrior Caste, and Rising Star Lord/Lady/Minister. The latter three use role requirements, not an invented printed-race restriction. Attache, Quartermaster and Rising Star exclude ambassadors initially. Executive Aide does not contain that restriction and can enhance an existing qualifying ambassador without expelling him.

## Shared authoritative hooks

`EnhancementBehavior.hostBoldTraits` derives provided boldface text from active attachments without modifying catalog data. Blanking the host preserves granted boldface; blanking/removing/neutralizing its granting attachment withdraws the grant. Attachment eligibility is checked at play/attachment time, not continuously re-applied after a loyalty change. `requireHostAnyTraits` shares existing effective trait/title recognition. Normal and Home Faction assistant associations are evaluated independently, including compound trait strings and characters with both titles. The beneficiary's home-faction designation and race select the home association; the assistant's controller need not be the beneficiary.

`hostCannotBecomeAmbassador` is a live prohibition scoped to the enhancement controller's “your.” The shared `assignAmbassador` authority checks it for all gameplay designation paths (replacement, Psi World, Drakh installation and Sheridan Reborn); setup/lab placement remains privileged. The prohibition prevents a new designation, not an already-held office. Discarding or blanking the enhancement removes it. Ordinary promotion is not an ambassador designation.

`CardActionRecord.assistance` captures the assisted ambassador's instance, entry generation, beneficiary seat and chosen mode. Dedicated Assistant is a Won aftermath, so the normal winner/initiator gate still applies. It targets an actual assistant who used an assist action this turn whose assisted ambassador participated in this conflict; the assistant need not be a participant. Both ability and sponsorship-discount modes qualify. Historical rotation is recorded rather than inferred from current rotation or current control; readying/cancellation does not erase that history. Re-entered assistants/ambassadors and earlier turns do not qualify. Legacy ability-assist records can use their saved boost targets.

The aftermath remains attached and cannot be duplicated on one host. Multiple qualified targets produce a public, serializable target choice. Source and target entry generations and current legality are checked again on submission. `assistantAmount` supplies a replacement quantity of two for later assist rotations. It grants no title, does not retroactively increase an existing assist, and does not stack Fashar's printed quantity into three. The action label quotes the improved discount. The quantity is captured when the action occurs; removing/blanking the aftermath affects future rotations, not completed discounts or an already-triggered assist. The assist's normal source/rotation/sustain/cancellation lifetime still applies.

`assistantPrintedBonus` distinguishes an assistant's own printed exception from a triggered external improvement, preserving Fashar blanking behavior without suppressing Dedicated Assistant's quantity. Legacy snapshots without the new provenance flag retain the prior behavior.

## Validation and integration

`phase4-home-assistants.test.ts` covers full command/choice paths, illegal types/ownership/roles/costs, all four home-title grants, source/target departure, neutralization, host/source blanking, loyalty changes, cross-faction assistance, dual titles, designation prohibitions, exact quantities, qualification history, stale source/target choices, snapshot/replay with recipient views, old snapshot fields, Repairing the Past, and Interference cancellation/reversal. The matrix probes use actual sampled host, conflict and future sponsorship definitions. All five printings receive the five required layers.

The expanded enhancement pool newly sampled Research Station against itself. Its old fixture injected the future enhancement into play, unintentionally creating an extra discount source. The fixture now puts that future sampled enhancement in hand. Its original one-discount oracle remains unchanged; a named regression verifies the self-sample. Existing 1/4/9 cumulative Research Station tests remain intact.

Final test counts, raw-data/coverage audits, type-check limitations and cleanup are recorded at completion. No commit, push, deployment or external chat message is authorized by this batch.


### Completion

Final run: **8,985 tests passed across nine files** — **8,567** five-layer matrix checks, **99** focused home/Dedicated Assistant cases, and **319** relevant assistant, ready-action, sustain, enhancement, aftermath, sponsorship and politics regressions. The Research Station self-sample regression passes. The global type-check retains its 277 existing diagnostics; an added/changed-line and new-file audit found zero new diagnostics. Exact coverage comparison with HEAD found only the five listed printing transitions; comparison of raw/effective printing fields across all 1729 cards found zero changes. Triage, owner pool and blocked inventory were regenerated, and whitespace validation passed. Temporary batch logs were removed. No lifetime baseline file was created; no commit, push, deployment or external message was performed.
