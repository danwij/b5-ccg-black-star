# Twenty cards: marks, sponsorship and participation

Ruleset `published-original-v1`; source review 2026-11-17. Exactly twenty blocked owner printings become enabled. Raw printing metadata, artwork and database remain immutable. Pool: 1,599 enabled, 117 blocked, 13 normalized, 1,729 total.

## Sources and common mechanisms

R1: official v1.3b rulebook, 2000-03-10, `rule_books/1. B5r13.md`: entry, costs, marks, participation, replacement, timing and reversal. RE: published-card errata in `rule_books/2. Enginechanges.md`, 2006-11-10, reviewed separately from optional Engine changes. No selected card requires an overlay. Full Mobilization remains blocked for a payment-focused batch. R2: dated entries in `packages/card-catalog/data/rulings-r2.json`; source PDF SHA-256 `3e054f5b18a8594b2ecdfb97b94ef3f1752d1bc541fa8ccddbfd107c82197779`, compiled JSON SHA-256 `7d1b156075d8fe8b5ec0fc177eab8e1850ec559e5bcac35fea2869a0c0476ec4`. R3 was inaccessible. R4 was only an index and supplies no substantive ruling here.

Entry/payment reuse canSponsor, characterActionCost, sponsorPayable, applyInfluence, enterPlay and generation-bound attachment validation. Marks use markTotal, factionMarkTotal, purgeMarkBlocked and normal acquisition. Participation uses canParticipate, participationTextAllows, fleetLeaderAllowed, fleetLeaderAdmissionAllowed and canRotateCard. Permissions are revalidated on commands. Timing uses native declaration, responses, Ready, Resolution and Draw continuations. Source actions, actionActive, entry generations and benefit receipts govern lifetime and reversal. No runtime prose parsing is introduced.

## Cyborg Reconstruction (`owner:302`)

Fixed optional base redistribution on sponsorship between existing abilities. Ready damage cannot be healed; neutralization removes the host. Adjustments transfer with the enhancement on replacement without recalculation; damage belongs to the original host.

## Defuse the Situation (`owner:340`)

Additional first-action declaration, even after an ordinary conflict. Target another initiator opposable Military conflict. At Resolution start own support must exceed own opposition and target support to cancel target; twenty-point win returns this conflict.

## Demonstrative Victory (`owner:349`)

Multi-side Diplomacy; factions ten below highest total gain at most one influence per turn while lacking their racial homeworld. Convert to global aftermath when applicable. Direct rating changes and Build are unaffected; homeworld exception is continuously evaluated.

## Destroy Babylon 5 (`owner:355`)

Opposition five times Babylon 5 influence. Victory permanently zeros Babylon 5, removes B5 aftermaths/enhancements/fleets, increases tensions with floor two, and stops Babylon 5 council votes while preserving ISA. Use benefit receipts for destruction, tension and zones.

## Fast Transport (`owner:498`)

Additional leading action by a rotated character on the attached leaderless fleet without rotating again. Preserve all ordinary leadership and fleet restrictions. The source, fleet and action must remain valid. Valarius remains blocked; his faction enhancement alternative is outside the enabled catalog.

## Gather Rebels (`owner:579`)

Requires two Shadow and gives ambassador Shadow; power per Disaffected. Disaffected Inner Circle characters sponsor racial First/Second Battle Fleets at normal racial cost and promote racial characters at normal racial cost plus Inner Circle size, excluding other discounts. Fleets persist after source departure.

## Higher Calling (`owner:642`)

Double counted character Shadow/Vorlon marks globally, retaining physical purge quantities. Power is half character Destiny. Ambassador abilities gain four during participation in a conflict which may award Destiny, including dated R2 exceptions.

## ISA President (`owner:671`)

ISA member current ambassador only. Diplomacy +4, Intrigue/Leadership +2, ISA President, extra ISA vote. Waive only race/faction participation gates for conflicts initiated by or targeting ISA members. Discard if host controller leaves ISA.

## Maintain the Peace (`owner:855`)

Twenty ready-fleet current Military sponsorship threshold including leaders. Rotate to create a Military conflict targeting another Military conflict. Greater support than highest target side cancels both at Resolution start; opposition has no effect. End Resolution tokens when no Military resolved; reset when any does.

## Martial Law (`owner:871`)

Self faction enhancement sets unrest five on sponsorship. Rotate fleets; each seven combined current Military lowers unrest one while enforcing. Shared sustain keeps rotations across Ready. Restore actual reductions on source/fleet departure, blanking or enforcement end, preserving unrest prevention.

## Master Manipulation (`owner:877`)

Current own ambassador enhancement provides Conspiracy. Purge faction Conspiracy to rotate a character with a Lost aftermath, or purge a participating character/fleet leader physical mark to waive only race/faction participation gates for this entry/conflict/turn. Preserve ability, trait, cap, targeting and readiness restrictions.

## Meddling with Others (`owner:889`)

Ordinary declaration slot, apply five, choose type and race. Intrigue victory raises racial unrest, Diplomacy reduces racial influence, Military permanently taxes racial fleet sponsorship. Shared turnRule receipts retain taxes after agenda departure.

## Mistaken Identity (`owner:927`)

Teep contingency at Resolution start. Redirect Intrigue targeting host to own legal mundane when no supporting character Intrigue exceeds host Psi. Preserve original target legality, entry generations and reversible target receipt; missing character-target metadata offers no redirect.

## Oqmrritkz (`owner:1043`)

Optional ordinary sponsorship damage payment after sponsor/acolyte choices: each two damage discounts one, capped at current Military per use. Odd damage rounds down. Preserve all ordinary costs and entry gates, including undefined character cost prohibition; shared transactional choices apply.

## Overwhelmed (`owner:1056`)

Agenda contingency at own conflict initiation directly targeting another faction. Choose its eligible character/fleet, then that player may rotate a legal ambassador/assistant to negate. Rotation creates no participation. Resume parent declaration/action and keep response queues private across restart.

## Shadow War Fleet (`owner:1339`)

Shadow War and six Shadow are required; any faction pays normal cost. Damage resistance four; only Shadow enhancements/leaders. Only attack, repair and the printed marked Military support action remain.

## Shadowwatch (`owner:1342`)

Ranger sponsorship; each actual character Shadow gain costs its controller three or the gained physical mark. Entry printed marks are excluded. Any player can rotate a legal Ranger to support; discard at Action Round end without current-turn support.

## Shambah III (`owner:1347`)

Immediate optional printed-cost return to hand of a discarded own Drazi character/fleet/location, using shared discard responses. Other controllers, races, types and undefined costs do not qualify.

## Syria Planum (`owner:1440`)

Psi Corps sponsorship. A character leads using chosen positive Psi or Leadership. Special opposition supplies current Military to a Military conflict targeting the faction without creating participants; ordinary self-location opposition remains.

## Mindwipe (`owner:917`)

Diplomacy with Psi permitted targeting non-ambassador Doom character. On victory initiator pays target defined printed cost. Owner finds first playable main-deck character of equal/lower printed cost and replaces without transferring marks or attachments. Preserve controller/row, use shared free-entry continuations, shuffle. No eligible candidate still shuffles; undefined/unaffordable application leaves target intact.

## Validation contract

Native normal/restarted cases: phase4-mobilization-twenty.test.ts. Exact printing metadata: mobilization-twenty.test.ts. Five matrix layers use full-pool sampling, same-engine restore/replay and both player projections. mobilization-peer-fixtures.ts retains actual sampled identity and behavior; negative pairs preserve printed restrictions. Positive native baselines also run where sampled peers provide no legal example. Review/client tests cover neighboring prohibitions and serialized choices. mobilizationInitiation and existing continuity checkpoints remain private; other additions describe public in-play marks, actions, entries and resolved effects.

## Dated R2 decisions

- `R2:p23:e9` (1999-09-20): Consultants.
- `R2:p27:e7` (2000-09-26): Cyborg Reconstruction.
- `R2:p27:e8` (1999-08-23): Cyborg Reconstruction.
- `R2:p29:e12` (1999-11-30): Defuse the Situation.
- `R2:p30:e8` (1999-04-20): Demonstrative Victory.
- `R2:p41:e8` (1999-01-13): Fast Transport.
- `R2:p46:e3` (1999-09-20): Gather Rebels.
- `R2:p46:e4` (1999-09-20): Gather Rebels.
- `R2:p50:e9` (1999-11-05): Higher Calling.
- `R2:p50:e10` (1999-05-13): Higher Calling.
- `R2:p50:e11` (1999-02-23): Higher Calling.
- `R2:p67:e11` (2000-11-17): Maintain the Peace.
- `R2:p67:e12` (2000-07-21): Maintain the Peace.
- `R2:p68:e1` (2000-03-26): Maintain the Peace.
- `R2:p68:e2` (2000-03-08): Maintain the Peace.
- `R2:p68:e3` (2000-03-05): Maintain the Peace.
- `R2:p68:e4` (1999-01-26): Maintain the Peace.
- `R2:p68:e5` (1998-11-18): Maintain the Peace.
- `R2:p69:e11` (1999-06-03): Martial Law.
- `R2:p74:e2` (2000-06-27): Mindwipe.
- `R2:p84:e6` (2000-07-05): Nug/Ulg.
- `R2:p84:e14` (1999-09-10): Oqmrritkz.
- `R2:p85:e1` (1999-08-27): Oqmrritkz.
- `R2:p96:e4` (1998-12-14): Raising the Stakes.
- `R2:p108:e4` (2000-07-03): Shadow War Fleet.
- `R2:p108:e5` (1999-08-26): Shadow War Fleet.
- `R2:p108:e6` (1999-08-26): Shadow War Fleet.
- `R2:p108:e11` (1999-08-26): Shadowwatch.
- `R2:p116:e12` (2000-04-18): Syria Planum.
- `R2:p116:e13` (2000-02-15): Syria Planum.
- `R2:p117:e1` (1999-10-20): Syria Planum.
- `R2:p117:e2` (1999-08-27): Syria Planum.
- `R2:p117:e3` (1999-08-27): Syria Planum.
- `R2:p117:e4` (1999-08-10): Syria Planum.
- `R2:p121:e2` (1999-08-23): The Badge & The Gloves.
- `R2:p132:e6` (1999-01-27): Valarius.

Mindwipe/Tualakh boundary: R1 glossary Replace and R2:p127:e5 (1999-02-10) distinguish put-into-play from sponsorship. The shared choose-keep-ability entry trigger includes replacement; sponsorship-only effects remain excluded. Its mandatory choice and parent conflict restore through the existing free-entry continuation.

The first full gate exposed the pre-existing Prime Minister Mollari boundary test. R2:p50:e10-e11 requires physical purges for Diplomacy but counted loss for elder influence; separate ledgers now retain both quantities. A paired native regression starts at seven Shadow influence to distinguish four counted losses from two physical purges.

The first full gate also caught Mindwipe using the wrong ordinary conflict type. Its immutable owner printing specifies Diplomacy with the additional Psi permission. The behavior and native supporter now use Diplomacy; the generic printing/type consistency assertion remains unchanged.

Full-pool sampling remains unchanged. Earlier fixtures now preserve free-standing global/faction enhancements during replacement, reject Agenda/fleet contingencies on character hosts, use an unpromotable N'Grath for Ties to the Mighty and its host-derived cost, keep global enhancements unattached for Covering Weaknesses, count Saber Rattling's separate failed-conflict reward, recognize Transcendence's Major Victory classification, and initiate Defuse through its actual additional first-action route with a live opposing Military conflict.

## Final validation

Unfiltered `npm run test:validate -- --workers 4`: **46,357 passed, zero failures and zero skips**, across 866 files. TypeScript, deck-library checks and all eight matrix shards passed. Earlier unfiltered runs found 26 failing tests; reports and fixes are retained. The restored-source preflight passed 938 checks. Two mutations detected effect suppression and rejected legal activation. The mutations caused 5, 10 sampled interaction probes to fail, respectively. Source bytes were restored exactly before the passing preflight and full gate. Evidence: `validation/.test-results/2026-11-17T09-14-47-272Z-full-53468/summary.json` under `.b5-experiments/marks-permissions-twenty-20261117`. The audit confirms exactly twenty coverage transitions, 1,599 enabled owner printings, 117 blocked, 13 normalized, immutable printing inputs/assets/database, and unchanged existing schema classifications. This measured paragraph is the only post-gate source addition.
