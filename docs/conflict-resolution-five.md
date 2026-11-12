# Conflict resolution: five cards

Ruleset: `published-original-v1`. Exact owner printings: Arrest Dissidents (`owner:89`), Complete Support (`owner:257`), Handy Dandy Micro Helper (`owner:617`), Make Them Angry (`owner:858`), Stop Hostilities (`owner:1405`). Bindings check the ID, name, printed zero cost and complete normalized owner wording. Raw printings, artwork, identity classes and printed traits remain immutable.

## Source review

The implementation specification §§7–9 and 12, current C-series clarifications/decisions, and local R1 *Psi Corps v1.3b* (10 March 2000), Resolution Round steps 1–2, Supporting Characters, influence, tensions/unrest, war and Babylon 5 voting establish the common rules. Resolution uses live modified abilities. A supporting character is a support-row character; a character that supported a conflict is a separate condition. Tensions and unrest have a minimum of one and a maximum of five. Printed effect changes are recorded separately from secondary consequences.

Local RE *Engine Rules Summary* (10 November 2006), published-card errata section, has no matching correction. Engine functional changes are excluded. The complete imported R2 packet (compiled 17 July 2001, hash retained in `packages/card-catalog/data/rulings-r2.json`) was searched by names, related subjects and operative text:

- R2:p10:e4, Arrest Dissidents, 9 February 1999: doubling fleet Military includes Leadership supplied by leaders, and the initiator must discard his own eligible characters if there are no others of his race.
- R2:p49:e1, Handy Dandy Micro Helper, 7 February 2000: Influence Rating includes spent and unspent influence. The reward is not calculated from remaining spendable influence.
- Existing R2 reversal rulings for A Better Place distinguish printed conflict effects from independent income and secondary consequences; native validation reverses Make Them Angry's actual unrest and tension receipts.

The [R3 published-card errata mirror](https://b5quest.pbworks.com/w/page/12224393/Published%20Cards%20Errata) was inaccessible on 12 November 2026; no successful remote recheck is claimed. The [R4 thematic index](https://b5quest.pbworks.com/f/rulings.pdf), checked that date, repeats the Arrest Dissidents ruling on PDF page 16 and indexes Complete Support's corrected wording on PDF page 20. The supplied owner wording already matches that correction. No named R4 entry was found for the other three. R4 remains an index rather than a replacement for dated rulings.

## Behavior worksheet

- **Arrest Dissidents:** a targetless Military conflict. During resolution, fleets loyal to the initiator's race double their current Military contribution, including leader bonuses, whether supporting or opposing and regardless of controller. For each whole twenty points of success, the initiator chooses one support-row character of that race to discard. Nonparticipants and neutralized support-row characters qualify; Inner Circle participants do not. Mandatory discards are capped by available eligible characters and use native simultaneous-discard ordering. No foreign-controller preference is invented.
- **Complete Support:** a Diplomacy conflict. All in-play characters of the initiator's race gain one Diplomacy while this conflict's resolution effects are being determined, including foreign-controlled nonparticipants. The bonus does not apply during actions or persist into aftermath play. After a win by at least five times current unrest, choose one outgoing tension and set it to a legal level from one through five. Expiring the bonus rechecks neutralization before aftermaths. Ability-increase prohibitions and neutralized zero abilities retain their normal effect.
- **Handy Dandy Micro Helper:** a Unique conflict permitting full Diplomacy or Intrigue and support for any active faction. Only a unique leading side receives the next-turn allowance; ties produce none, and the recipient may be a non-initiator. The grant is registered at resolution, exposes its deferred rating basis, and freezes the recipient's effective Influence Rating after end-of-turn cleanup. Spent influence remains part of that rating. The ordinary scheduled-influence mechanism activates and expires it on the next turn without changing Influence Rating or power. Source departure does not erase the completed reward.
- **Make Them Angry:** a Psi conflict targeting one race in play, including the initiator's own race. On success, choose any subset of eligible faction unrest increases and directed outgoing tension increases, including none. Same-race factions have independent unrest choices. Political endpoints and capped changes use the existing tension helpers; each selected increase occurs once.
- **Stop Hostilities:** a Diplomacy conflict targeting two players currently at war, including pairs not containing the initiator. A success starts a native Babylon 5 vote. A successful vote ends the war only if both current effective Influence Ratings are strictly below current effective Babylon 5 influence and war-ending permission remains valid. A margin of ten independently reduces mutual tensions by one after the vote closes, including a failed or cancelled vote. The war ending receives no extra income or penalties from other diplomatic-conflict cards.

## Engine paths, continuations and receipts

`ConflictBehavior.resolutionPackage` identifies these reviewed mechanisms. Native declaration continues to enforce ordinary conflict limits, Unique use, race targeting, war-pair validity and participation permissions. `currentAbility`, effective racial loyalty, the ordinary contribution pipeline, `resolutionParticipantEntries`, `setTension`, `politicalRace`, `applyOps`, `endDiplomaticWar`, `warEndTargetAllowed` and the council vote protocol remain authoritative.

Arrest Dissidents' choices retain recipient entry generations. Tension choices retain the source generation, conflict and selected endpoint and revalidate before changing state. The serializable vote frame owns the exact target pair. Completed printed changes use the conflict operation ledger: direct discards, actual unrest/tension deltas, scheduled influence and war-state changes can be distinguished from later independent effects. Zero capped tension changes do not create nominal receipts. Complete Support's resolution context is retired before aftermaths; Stop Hostilities' post-vote tension clause has a one-time completion flag.

## Validation

Editable workspace: `.b5-experiments/conflict-resolution-five-20261112/validation`, created with `npm run experiment:workspace -- ... --assets`. Catalog generation reads the supplied artwork. Shared third-party dependencies are sealed; the validation runner verifies them. No frozen runtime or dependency tree is edited. No separate match evaluation or timing comparison is performed.

Native cases cover all five declarations and outcomes, illegal neighbors, exact quantities, supporting-row versus participant distinctions, leaders, foreign controllers, neutralization and expiry, zero optional selections, caps, strict vote thresholds, cancelled votes, source/recipient generations, Unique use, next-turn activation, actual reversal and deterministic same-engine replay/projections. Matrix probes exercise actual sampled characters and fleets. Make Them Angry and Stop Hostilities target factions, races and relationships rather than card types, so their type-interaction layer explicitly declares no card counterpart; native fixtures exercise those multiplayer endpoints directly. Exact-printing tests reject unreviewed wording, names and absent-versus-zero cost changes.

Final results follow. Exploratory reports are retained separately.


## Completed validation

Final focused run: **114 passed**, including the five-card native paths, lifecycle/interaction checks, exact-printing guards and every matrix layer for these subjects. Report: `.test-results/focused-final.json`; log: `focused-final.log`.

Sampled-peer assertions were strengthened before full test collection so that a rejected positive peer cannot fall back to a generic fixture. The engine bytes did not change, and the unfiltered gate below covers those stronger assertions.

After the reconstruction guard identified the new public fields, the focused reconstruction and lifecycle run passed all 50 tests, including three JSON reconstruction cases for the new resolution state. Report: `.test-results/reconstruction-final.json`.

The two deliberate mutations suppressed the rewards and rejected known-legal declarations. Both failed all five mechanism probes, with results, patches, logs and source hashes retained in `../mutations`. Expected failure counts: suppress-effects: 37 tests, 15 sampled type interactions, reject-legal-declarations: 61 tests, 20 sampled type interactions. Original engine bytes were restored exactly before the unfiltered gate.

Full unfiltered gate: **36633 Vitest tests passed, zero failed**, plus TypeScript and all six deck-library tests. Report: `.test-results/2026-11-12T09-57-30-427Z-full-34800/summary.json`. The gate used two workers and the local server/junction access required by existing tests. No separate match evaluation or performance comparison was run.

The first native run identified assertions made after the relevant resolution state had already expired. Lifecycle checks then exposed a missing neutralization recheck on bonus expiry; the final candidate handles it before aftermaths. The first matrix attempt stopped on an import-name collision with an older fixture family; the final aliases preserve that family’s dispatch. The first full gate also caught missing public-state schema entries for the new resolution flags; explicit public classifications and JSON reconstruction regressions were added before the final full rerun. The same report required an explicit reviewed untyped-conflict exception for Micro Helper, now asserting its printed Diplomacy/Intrigue participation and selectable support side. Dependency verification completed without altering the sealed tree. All exploratory reports remain in the workspace and are not counted as passing gate evidence.

The immutable audit records exactly five blocked-to-enabled changes, 1,724 unchanged printings and no raw printing-field changes. Regenerated pool: **1,299 enabled / 417 blocked / 13 normalized**. Baseline hashes for the 22 selected destination files are verified before promotion; unrelated main-workspace files are excluded. Evidence is retained under `.b5-experiments/conflict-resolution-five-20261112/`.
