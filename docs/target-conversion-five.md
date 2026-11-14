# Five target conversion cards: published-original-v1

Enables Hole In Your Mind (owner:645), Penultimate Revenge (owner:1079), Psi Suppressors (owner:1155), Temptations (owner:1466), and They're Killing Us! (owner:1523). Raw printing text, traits, costs, artwork and data.sqlite are unchanged.

## Evidence and decisions

Reviewed 14 November 2026: implementation specification sections 5.4-5.5, 6.2-6.4, 7.4, 8.5-8.7, C01-C25 and D01; R1 Psi Corps v1.3b aftermaths pp13-14, characters/sponsorship pp16-17 and Draw Step 1. Neutral is not a race. Optional Engine functional changes remain excluded; RE has no named correction for these five.

R2 compiled 17 July 2001, SHA-256 `3e054f5b18a8594b2ecdfb97b94ef3f1752d1bc541fa8ccddbfd107c82197779`: p23:e6 (23 November 1999) protects Consolidated Position's ambassador from Hole In Your Mind; p50:e12 (26 January 2000), p50:e13 and p51:e1-e2 (17 November 1999) treat its reduction as a fixed negative modifier, allowing later bonuses; p31:e8 (30 March 1999) explains the analogous Diplomatic Blunder snapshot. p75:e11 (17 November 1999) describes the Mr. Morden mark interaction. Mr. Morden remains blocked; the enabled Morden printing independently exercises a per-Shadow-Mark bonus. p66:e6/p124:e5 (23 November 1999) preserve other entry requirements when using They're Killing Us!, including Lorien's. p100:e1 (21 August 1999) places Reprogramming Team's action in the Action Round.

Sources: `rule_books/1. B5r13.md`, `rule_books/2. Enginechanges.md`, `packages/card-catalog/data/rulings-r2.json`, [R2 packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), [R3 errata](https://b5quest.pbworks.com/w/page/12224393/Published%20Cards%20Errata), [R4 index](https://b5quest.pbworks.com/f/rulings.pdf). R3 was unavailable; RE was checked. R4 p29 corroborates Hole. No named override was found for Penultimate Revenge, Psi Suppressors or Temptations.

## Behavior worksheets

**Hole In Your Mind.** Psi conflict against a character; a public serialized choice designates Diplomacy, Intrigue or Leadership as an additional opposition ability. Winning by at least five converts the conflict into an aftermath on the exact target entry. The selected current ability receives a fixed negative modifier reducing it to one; an already-zero ability is never increased. Later bonuses remain effective. Blanking suspends the attached modifier. Native Reprogramming Team moves the same fixed penalty to its new host and releases the old host. Entry replacement follows existing attachment-generation migration.

**Penultimate Revenge.** Untyped conflict against a Limited non-ambassador character. Initiator and target controller each choose any ability; the union permits participation for either side, including fleets when Military is selected. A win attaches an aftermath. A later neutralization removes its non-ambassador host through the shared removal pipeline. A host already neutralized at conversion does not retrigger; ordinary Draw cleanup still discards supporting neutralized characters. Blanked attachments and ambassadors retain their normal protection.

**Psi Suppressors.** Diplomacy conflict against a character with positive current Psi. Conversion requires a victory margin strictly greater than effective printed Psi. As an action, discard the aftermath when its host participates in a conflict initiated by the controller, reducing current Psi to one for the turn. This reduction never creates Psi after an earlier grant ends. Generation, participation, ownership, blanking and action restrictions are rechecked before paying the discard cost.

**Temptations.** Intrigue conflict against a supporting character. A margin of at least five converts it to a character enhancement. During Draw, the host's owner pays its printed cost or discards the host; foreign-race doubling does not apply, zero is payable and undefined cost cannot be paid. Serialized upkeep rechecks the host entry and cost. Promotion discards the enhancement. Normal attachment departure and blanking rules apply.

**They're Killing Us!** Targetless Babylon 4 Military conflict; a victory becomes a Won faction aftermath. Discard as an action to sponsor one character or fleet requiring the Shadow War. Only that war requirement is waived: marks, named history, costs, sponsor eligibility and other requirements remain mandatory. A private choice snapshots exact hand entries; a transient legality probe cannot leak into cached projections. The chosen entry receives a private generation/action/turn-bound permission and continues through ordinary sponsorship/payment choices. Leaving hand clears it. Public shape declarations explicitly omit this private continuation. A typed character fixture covers the permission branch without enabling unsupported owner cards.

## Validation

Native authoritative commands cover legal uses and nearby invalid cases, strict margins, current versus printed ability, null/zero costs, blanking, host/source departure, promotion, attachment transfer, neutralization, generations, same-engine replay and JSON restart. Client MatchSession tests exercise public ability choices, both Revenge choosers, the suppression action, owner upkeep and resumed sponsorship. All five matrix layers route the five subjects; type interactions sample 35 actual character/fleet peers.

The expanded conflict sample exposed eleven setup failures across eight older subjects. All eleven reproduce with the committed engine and the new sampled peers. Repairs respect Consolidated Position's race restrictions, distinguish multi-sided conflicts which cannot be opposed, complete participation continuations, preserve actual peer fleet participation and account separately for Saber Rattling's loss reward and Incentives' influence gain. No owner printing is changed to make those cases legal.

Evidence is retained under `.b5-experiments/target-conversion-five-20261114/`. The factory-created editable workspace excludes unrelated checkout edits recorded in `baseline.json`. No separate computer-player match evaluations were run. Final measured validation is recorded below after the gate.

The explicit conflict-type audit also registers Penultimate Revenge as untyped with player-selected abilities; it has no printed ability subtype. The initial full report retains the missing-registration failure.

Final unfiltered `npm run test:validate -- --workers 4`: **38,577 passed; 0 failed**, across 742 files, with no skipped tests. TypeScript, all six deck-library tests and all eight matrix shards passed. The restored-source focused gate passed 459 tests. Effect suppression and rejection of known-legal entries each failed all five mechanism probes and all 35 sampled type interactions. Original source hashes were restored. Enabled pool: 1,364; blocked: 352; normalized: 13. Full report: `validation/.test-results/2026-11-14T16-44-47-013Z-full-46560/summary.json`. Only this measured documentation paragraph was added after the code gate.
