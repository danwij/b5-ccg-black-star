# Twenty action, attachment and successor cards — published-original-v1

Implemented 2026-11-15 in four groups of five. Bindings require the exact supplied owner ID, name, cost and normalized raw rules text. No printed text, identity, marks, abilities, artwork or SQLite data was edited. Only these twenty formerly blocked printings are enabled.

## Sources and edition

The source order is the implementation specification §§5–8, enforced original-edition clarifications, `rule_books/1. B5r13.md` (R1, Psi Corps v1.3b, 2000-03-10), then dated R2 rulings. R1's action, sponsorship, replacement, leadership, attack, event, agenda, mark and draw sections govern shared mechanisms. Only the published errata section of `rule_books/2. Enginechanges.md` applies; optional Engine functional changes do not.

The local R2 packet is `packages/card-catalog/data/rulings-r2.json`, compiled 2001-07-17, SHA-256 `3e054f5b18a8594b2ecdfb97b94ef3f1752d1bc541fa8ccddbfd107c82197779`. Relevant locators:

- Disillusioned Garibaldi: R2:p32:e4, 2000-03-28. Ordinary sponsorship is allowed, subject to personality; replacement compares current Diplomacy.
- Hostile Reaction: R2:p52:e2, 1999-02-15. A fleet leader cannot be its attack target.
- Knowledge, Then Action: R2:p59:e2–e6. The activation consumes an action; the two subsequent actions belong to the faction. Its rotating host cannot take part. Nested uses add two and consume the current bonus action, leaving three from an initial two.
- Lashing Out: R2:p60:e4 and p82:e10, 1999-07-06. Reversal readies both characters, removes normal attack damage and the retaliation permission, and preserves neutralization and severe damage.
- Breaching Pod: R2:p63:e1, 1999-12-06. Its fleet leader victim is not neutralized “in a conflict.”
- Man for All Seasons: R2:p68:e10, 2000-07-05. The enhancement must exist when the conflict is initiated; a later sponsorship does not retroactively add opposition.
- Preeminence: R2:p91:e3, 1999-05-11. An already Major Agenda is a legal target.
- Rampage: R2:p96:e6, 1998-01-01. The previous attacker may repeat its attack while rotated.
- Return to Ideals: R2:p100:e6, 1999-02-01. Required agenda marks still apply.
- Wushmeshkeshlep Fo / Thenta Makur: R2:p124:e2, 2000-05-26. A purged bestowed mark does not regenerate.
- Reversal uses the existing R2:p81–83 event policies: actual printed-text applications have receipts; orange cost, irreversible removals and separately surviving effects retain their established treatment.

R3's published-errata URL could not be retrieved on 2026-11-15. R4 (`https://b5quest.pbworks.com/f/rulings.pdf`) was retrieved as an index. No additional ruling was invented for cards without a named R2 entry.

## Group 1: tactical events

These effects use native event costs, wards and negation, then enumerate real native attack plans. Entry references and choices survive serialization. One-off attack permissions lift only the printed rotation/attack restriction; existing attack bans, ability permissions, protections, prevention and response windows remain authoritative. Native damage and participation changes are attributed to the original event for reversal. Later rotations and new entries are preserved.

- **owner:168 Breaching Pod**, cost 2: select an opposing character leading a fleet and rotate an owned character to attack using Leadership. This is an outside-conflict attack and creates no conflict participant. A leaderless target fails.
- **owner:655 Hostile Reaction**, cost 1: an owned participant attacks a legal nonleader participant in the same conflict. The attacker remains a participant but supplies neither support nor opposition. Reversal restores the original commitment and prevents repeating the canceled attack.
- **owner:1196 Rampage**, cost 3: require a completed same-turn attack by the same entry, then attack another participant in that conflict. The previous rotation is permitted; unrelated attack bans remain.
- **owner:776 Lashing Out**, cost 7: rotate an owned character to attack an opposing character using the victim's highest ability. Grant retaliation against the attacker. Reversal restores both characters' readiness only while the recorded rotations still match, removes attributable normal damage and the grant, and preserves severe damage and neutralization.
- **owner:648 Holo-Dragon**, cost 4 plus an owned Techno-mage rotation: choose a faction and up to the current number of owned Techno-mage characters/fleets to rotate. Supporting characters must all be rotated before selecting Inner Circle characters. Zero rotations are permitted. Native costs and rotation receipts retain their real ordinary/temporary payment split.

## Group 2: recovery events

Prepared selections carry exact entry references. Native mark retention/purge policy governs costs; costs do not become refundable benefits. Free entry never waives printed admission requirements. Optional event recycling and discard retrieval retain native response windows and end-of-turn processing.

- **owner:632 Heroic Aid**, no orange cost: choose an owned neutralized leaderless fleet and a ready owned character with current Leadership strictly above severe damage. Rotate the character, assign it as leader, remove severe damage, unneutralize, and set normal damage to effective printed Military plus removed severe tokens. Native neutralization checks still run; rotation fees and each reversible benefit have receipts.
- **owner:1015 Not Dead Yet**, cost 5: ready an owned character sponsored/promoted this turn, consuming rather than preserving its old action; alternatively purge an allowed mark to discard an aftermath from an owned character. Afterwards optionally purge three non-Doom/non-Strife marks to retrieve the event through the native discard-retrieval window.
- **owner:1033 Offer a Position**, no orange cost: promote an eligible supporting character, purging ceiling(printed cost / 3) marks, one fewer for Nightwatch with a floor of zero. An optional five-influence payment schedules a hand-only return at turn end.
- **owner:1246 Return to Ideals**, ten-influence application plus ambassador rotation: with no agenda sponsor an eligible discard agenda; with a Major Agenda replace it with an eligible discard Major Agenda. Native mark/identity requirements and Major Agenda replacement apply. Removing the old Major Agenda makes reversal irreversible.
- **owner:1563 Triple-cross**, no orange cost: choose a character opposing an actor-initiated conflict; purge ceiling(current contribution / 3) Conspiracy Marks and change its commitment to support. Reversal restores the exact old commitment while preserving later unrelated participation. An optional five-influence application schedules a hand-only return.

## Group 3: attachment policies

All five use native sponsorship and attachment admission. Derived text/abilities and source lifetime are shared by legality and projection. Movement transfers the attachment without repeating entry effects. Discard-generated conflicts retain native declaration and resolution behavior.

- **owner:689 Independence**, cost 5: attach to a racial location. At controller unrest 4 or 5, its location text is unavailable; lower unrest or source departure restores it. Only the host's controller may declare its Military discard challenge, opposed by the live host's current Military. Host departure/reentry cannot supply stale opposition.
- **owner:757 Knowledge, Then Action**, cost 11: attach to a character with positive Psi. Its controller rotates the host and discards the enhancement to take two immediate faction actions. The rotating entry is excluded from both. Nested grants and passed opponents retain all remaining actions; this does not reset first-action eligibility.
- **owner:860 Man for All Seasons**, cost 12: attach to the actor's faction. Capture source entries at conflict initiation. Opposing, non-multiside conflicts receive live Destiny-based opposition from those sources, except conflicts chosen by rotating the enhancement. Later source departure/blanking removes its contribution.
- **owner:1126 Preeminence**, cost 7: require the Shadow War to have begun; attach to an owned agenda, including an existing Major Agenda. While active it is Major and blocks ordinary victory. At victory check, require strictly more current influence than both elders and every other player. Ties fail; removing the enhancement restores the agenda's prior status.
- **owner:1180 Quarantine**, cost 5: enforce a global maximum of three across every entry method. Attach to a supporting character/fleet with a defined printed cost. The host cannot attack or participate. Its controller may apply max(0, 13 − old host printed cost) to move it to another currently legal supporting host; offered entry generations and payment are revalidated.

## Group 4: successors and triggered characters

Replacement uses native identity, payment and attachment-transfer machinery. Printed “must replace” remains distinct from optional replacement and normal sponsorship. Explicit personality aliases distinguish Michael's versions from Lise's married name. Dynamic text ceases on source departure/blanking and resumes when appropriate.

- **owner:382 Disillusioned Garibaldi**, cost 6: sponsor normally or replace Michael Garibaldi; other Human versions require Doom Marks plus attached Lost aftermaths strictly above current Diplomacy. Transfer all attachments, without an unprinted mark transfer. While attacking a Conspiracy-bearing character, gain one resistance and one outgoing damage per opposing Conspiracy Mark. The resistance is flat one and does not apply when defending.
- **owner:439 Elizabeth Lochley**, cost 10: native ambassador sponsorship immediately promotes her for free; another sponsor does not. While leading a Babylon 5 fleet, add current Babylon 5 influence to Leadership. Her conditional Human Ambassador's Assistant text exists only while neither named Ivanova is in play, in any faction.
- **owner:811 Lise Hampton Edgars**, cost 6: must replace Lise Hampton and transfer all attachments and marks. Cannot attack. Rotate to add two to a native Mercenary bid, or grant a two-point discount for the next enhancement sponsored this turn. The discount cannot be spent on a character. Conspiracy-requiring cards targeting her faction or its cards require two additional marks.
- **owner:810 Lise Hampton Edgars Garibaldi**, cost 9: must replace the now-enabled predecessor, transferring all attachments and marks. Controlled Mercenary cards lose that boldface text while she is active. Opponents' Conspiracy-requiring cards cannot target the faction; the printed faction-target prohibition does not extend to individual card targets. Own targeting is not prohibited.
- **owner:1708 Wushmeshkeshlep Fo**, cost 6: after a character attacks, offer the controller a single optional non-Doom purge from that exact attacker entry. Native mark retention applies and the same attack resumes before survivor benefits and post-attack contingencies. Same-turn support history on the live, unneutralized entry grants one optional additional Draw Round card through the normal draw-count prompt; mere participation/attack does not. Native conflict cleanup may clear commitments before Draw, so this uses the existing participation ledger rather than stale conflict rows. Cross-race sponsorship still costs double. A Ranger Initiate lacking Diplomacy cannot attack this fixture's Diplomacy supporter; that sampled negative case has a separate legal control.

## Validation and scope

`phase4-{tactical-events,recovery-events,attachment-policies,successors}-five.test.ts` exercises native commands, legal and illegal boundaries and restart continuations. `phase4-action-attachment-twenty-review.test.ts` adds native reversal, action-burst and discount regressions. `apps/client/src/action-attachment-twenty-choice.test.ts` submits standard choices through MatchSession after reconnect.

All twenty have core, mechanism, spot, type-interaction and property matrix layers. Sampled peers are real targets, hosts, transferred attachments, conflict contexts or negative-gate subjects; property probes mutate and replay the same engine. Focused effect-suppression and known-legal-rejection mutations cover each new probe family, with original-byte restoration before the full gate. The counterpart preflight checks changed samples on previously enabled subjects. Schema regeneration retains reviewed private boundaries and excludes prepared selections and continuation journals.

The enabled-event inventory is 316; its per-printing cost assertions remain intact. Batch evidence is retained under `.b5-experiments/action-and-attachment-twenty-20261115/`, including factory/dependency provenance, failed and passing reports, source hashes, mutation patches and counterpart audits. This is rules/legality evidence, not a computer-player strength evaluation. Match-evaluation smoke fixtures retain profiling; no profiling is disabled to speed validation.

The initial unfiltered gate passed 40,632 tests and failed one obsolete coverage expectation in `generated-conflict-cards.test.ts`: Independence is now enabled. Every generated-token naming, departure, reload and hidden-name assertion passed and remains intact. The corrected coverage expectation is included in the next focused checkpoint. The failed report and its exact source manifest are retained in `failed-full-source/` and `validation/.test-results/2026-11-15T16-51-12-803Z-full-47952/`.

Final peer review added thirty matrix cases covering the three replacements against enhancement, aftermath and Contingency printings. Character-hosted Tip-Top Shape, Why Are You Hitting Me? and Hard Lessons transfer; faction/global, fleet-only, agenda-only, conflict-only and teep-only peers remain unattached in hand. Each printing has an explicit reviewed host oracle. Native replacements pay no unprinted difference between sponsorship costs. Additional negative peers now exercise character-only tactical targets and Not Dead Yet's same-turn history gate; the sampled character also supplies Lise's Conspiracy Marks. These test refinements follow the earlier 40,633-pass full gate and are included in the final rerun.

Final unfiltered `npm run test:validate -- --workers 4`: **40,663 passed; 0 failed**, across 783 files, with no skipped tests. TypeScript, all seven deck-library tests and all eight matrix shards passed. The restored focused gate passed 498 tests. Changed-counterpart preflight checked 2,854 cases; its initial six failures exposed older Ur'nammu/Drakh fixture assumptions, corrected from the printed targeting and entry rules. Both effect suppression and known-legal rejection failed all four representative mechanism probes and all 45 sampled type interactions across the four new probe families. Original source hashes were restored. Enabled pool: 1,439; blocked: 277; normalized: 13. Full report: `validation/.test-results/2026-11-15T17-23-58-810Z-full-42144/summary.json`. Only this measured documentation paragraph was added after the code gate.
