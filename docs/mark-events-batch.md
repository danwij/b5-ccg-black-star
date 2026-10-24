# Mark and unrest event batch

Ruleset: published-original-v1. Owner printings: Cheat Fate (230), Mass Rioting (876), Spread Unrest (1388), What Do You Want? (1681), Who Are You? (1686). The earlier completed draw-policy batch remains intact and uncommitted. Burnt From Both Ends (180) remains blocked: native neutralization side effects and precise reversal need separate work; it was replaced before mapping.

## Sources and worksheet

Reviewed the local R1 Psi Corps v1.3b (10 March 2000), its marks rules (lines 170–175), Ready/action requirements, unrest boundaries (365–366), influence versus application (373 onward), and glossary; local RE published errata (10 November 2006); the C-series and reviewed decisions. The local dated R2 packet is the compiled 17 July 2001 source recorded in packages/rules-original/src/sources.ts and packages/card-catalog/data/rulings-r2.json. Named subject/related/full-text searches found the following distinctions:

- R2:p70:e4 (12 August 1999): Mass Rioting must choose power for everyone or influence for everyone, rather than mix recipients.
- R2:p113:e4–e5 (9 December 1999): Spread Unrest overrides the ordinary upward rounding convention; fractions below .5 round down, .5 and above round up.
- R2:p138:e8/e13 (26 January 1999): the two ambassador offers apply to actual faction ambassadors; a Species Ambassador title alone supplies no permission.
- R2:p82:e6 (12 August 1999): Not Meant to Be cannot reverse Who Are You when the granted Vorlon marks cannot be purged because of Ulkesh Kosh.
- R2:p89:e9 (14 April 1999) describes Playing Both Sides with Vorlon Space during Who Are You. Both named owner printings remain blocked; this batch does not claim to implement their independent permission/response mechanisms. The native mark-compatibility and cannot-gain gates remain authoritative.

No named Cheat Fate correction was found in these local sources. R3 Published Cards Errata was retried on 24 October 2026 and was inaccessible. No unseen erratum is claimed; R4 remains an index.

### Cheat Fate — owner:230

Action Round event, printed cost zero. Choose one controlled in-play character as the Destiny source, choose an integer amount from zero through its current possessed Destiny marks, then choose zero through twice that number of Doom marks from any controlled in-play characters. Neutralized characters retain marks and qualify; foreign characters and noncharacters do not. Explicit none/zero and partial allocations are meaningful choices, not automatic maximum purges. Public per-token choices are serialized; no marks are paid until all selections pass current control, zone, entry-generation, quantity and purge-prohibition checks. Purges use the existing native mark pipeline, including printed, attached and contextual marks. Reversal restores exactly the recorded purges to the same entry. Printed purges restore the printed mark source rather than manufacture attached marks. Fate Awaits remains blocked; its independent multiplier is not enabled by this batch.

### Mass Rioting — owner:876

Action Round event, printed cost seven. One public mode chooses influence or power for all recipients. Snapshot active players' current unrest at application: unrest four loses one, five loses three, lower unrest loses nothing. Includes the event player; does not change unrest. Influence uses the ordinary rating-loss pipeline and floor three; power uses the existing persistent power adjustment. The event is not a transfer or influence application. Reversal restores actual losses, retaining the printed payment. No per-player loss-mode prompts exist.

### Spread Unrest — owner:1388

Action Round event, printed cost five, three Shadow marks required. Compute floor(Shadow Influence / 10 + .5) at application. Select all active factions with neither possessed Shadow nor Vorlon marks; neutralized characters' marks still count. The actor is excluded by the requirement, not a hard-coded player exception. Native unrest changes clamp at five and record actual directed deltas; reversing them preserves unrelated changes. Removing marks later does not retroactively select more recipients. The three required marks are also declared for Not Meant to Be's payment formula.

### What Do You Want? — owner:1681; Who Are You? — owner:1686

Action Round events, printed cost zero. Offer each active player an explicit accept/decline decision for their actual ready, unneutralized faction ambassador. A foreign chooser never becomes the event's actor. Rotated, neutralized, missing and unaffordable rotation entries cannot accept. Serialize event actor, event generation, offered seats and accepted ambassador generations; recheck accepted entries, their actual current faction role, readiness and any rotation surcharge before any payment or effect.

Accepted ambassadors rotate through the native pipeline; mark grants use the existing compatibility and cannot-gain rules. A prohibited mark fails normally and gives the force no influence: the reward counts actual marks gained, never offered players or failed grants. For each mark taken, the corresponding force gains one through its native force-influence pipeline and its increase prohibitions. No main-deck/Crusade draw or invented participant is involved. Public choices and their costs are visible to the client/bot semantic API. The event's source then enters discard. Removing it later does not erase effects. Reversal tracks each rotation, mark, force change and effect-text payment separately; later source/recipient entries and later rotations are not rewound. A positive Vorlon mark grant under Ulkesh makes the event ineligible for reversal; a fully declined event supplies no protected mark receipt.

## Shared hooks

EventSelectionPlan now carries an optional original actor plus serializable offer/purge selections. EventBehavior.selection adds cheat-fate and ambassador-offers; ambassadorMarkOffer selects the typed elder mark. MassRioting and spreadUnrestFromShadowInfluence are typed operations using existing economy, power, mark and directed-change pipelines. Positive granted marks protected against purge dynamically guard event reversal. OperationRecord.removedPrinted preserves printed-purge provenance on reversal. Legacy snapshots without these optional fields remain valid.

## Validation

45 dedicated whole-card tests and 4 semantic client tests pass. The five selected printings pass all five matrix layers, including real character samples. Legal, illegal, zero/partial choices, other-player decisions, current rounding/requirements, entry changes, snapshot continuations, printed mark identity, Ulkesh, reversal and native Not Meant to Be are covered. Full regression: 18,469 / 18,469 tests pass, including 12,889 matrix cases (50 for this batch). Type checking retains 260 pre-existing diagnostics; no diagnostic is on a changed line or in a new file. The final exact-five audit against the turn-start owner pool confirms only 230, 876, 1388, 1681 and 1686 changed, solely in behavior mapping, coverage state and coverage note. Raw printing data is unchanged. Reports regenerated: 777 enabled / 939 blocked / 13 overlay-linked / 1,729 total; backlog 76 packages, 32 assessed blocked, 907 unreviewed. git diff --check passes. Prior draw-policy work and original mark-event fixtures are preserved. Changes are uncommitted.
