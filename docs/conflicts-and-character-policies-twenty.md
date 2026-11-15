# Twenty conflicts, character policies and fleet effects

Implemented for `published-original-v1`, 15 November 2026. Twenty previously blocked printings are enabled in four groups of five. Raw printing text, artwork, database, identity and edition provenance remain unchanged. The generated pool moves from 1,439 to 1,459 enabled cards, with 257 blocked and 13 normalized cards.

## Exact printings and behavior worksheets

### Multilateral outcomes

- `owner:434` — **Elections**.
- `owner:705` — **Internecine Struggle**.
- `owner:481` — **Explore Vorlon Space**.
- `owner:678` — **Immortality Serum**.
- `owner:794` — **Let Them Fight**.

### Babylon 5 and ISA conflicts

- `owner:105` — **Attack Babylon 5**.
- `owner:589` — **Giant Fusion Bomb**.
- `owner:893` — **Medical Database**.
- `owner:289` — **Coup de Grace**.
- `owner:1297` — **Secret and Arrogant**.

### Character entry and participation

- `owner:737` — **Jonathan Harris**.
- `owner:743` — **Juphar Trkider**.
- `owner:749` — **Kevin Sprach**.
- `owner:1448` — **Talia Winters**.
- `owner:1691` — **William Edgars**.

### Fleet and conflict policies

- `owner:1038` — **Open Aggression**.
- `owner:1040` — **Opportunism**.
- `owner:875` — **Mass Drivers**.
- `owner:1338` — **Shadow Tech Upgrade**.
- `owner:668` — **Hyach Patriarch**.

## Adjudication and mechanism review

The source stack is the implementation specification §§5–8, original-edition clarifications (particularly C01, C05, C06, C24 and C50) and decisions, local R1 *Psi Corps v1.3b* (10 March 2000), local RE (10 November 2006, published errata only), and the R2 packet compiled 17 July 2001. R3's published errata page was checked but unavailable; R4 was checked as an index, not as an overriding rules edition. R1 character sponsorship and ambassador protection (p.15), conflict resolution and aftermaths (pp.18–20), attacks, severe damage and leadership (pp.21–22), identity/replacement (pp.23–24), surrender (p.25) and glossary damage resistance/teep entries provide the general rules. No Engine functional changes are enabled.

The retained source selection is `.b5-experiments/conflicts-and-character-policies-twenty-20261115/selected-rulings.json`; R2's catalog hash is `3e054f5b18a8594b2ecdfb97b94ef3f1752d1bc541fa8ccddbfd107c82197779`. Named entries refine the following policies:

- Elections and Internecine Struggle use race-scoped sides, not faction membership as a substitute for actual participation. Elections transfers by complete tens of the unique leader's margin over second place; transfers stop at the donor floor of three under R1 Transfer/C05; Internecine computes gains and losses separately and counts current neutralized participant entries. R2:p36:e4 (23 August 1999) preserves We Cannot Allow That's scoped participation exception; p55:e1 (24 February 2000) identifies members as participants.
- Explore Vorlon Space subtracts live Vorlon opposition from each side at resolution. It consumes its conditional Unique use only after a unique positive highest side exists. Destiny recipients are current Inner Circle characters with Leadership. Immortality Serum has no empty-conflict income (R2:p52:e8, 17 November 1998); the first Military supporter causes the separate Babylon 5/tension consequence once.
- Let Them Fight targets at least two other mutually tense factions and prevents every initiator-controlled card from participating. The unique highest target gains, other targets lose, and the initiator remains a loser for aftermath purposes. Its bonus records neutralizations caused through conflict participation, excluding unrelated outside attacks. R2:p62:e12 and p63:e1–e4 (28 March 2000, 6 December 1999, 21 December 1998).
- Attack Babylon 5 uses live Babylon 5 opposition and native loss/gain receipts. Giant Fusion Bomb snapshots Shadow opposition at initiation, converts on success, and on failure neutralizes the initiator's highest current participating fleet, including a native tie choice and leader protection. R2:p56:e3 (2 June 2000) preserves ISA initiation prohibitions and the existing scoped exceptions.
- Medical Database converts to a global enhancement; its resistance counts pairs of current ISA members and applies to attacks under C24. Secret and Arrogant snapshots ambassador entries when initiated, applies a participant ability penalty during participation, and binds future Ready skips to those entries. Coup de Grace charges ten at initiation and uses native surrender immediately, without advancing into an ordinary Draw action. R2:p26:e9–e10 (13 April 1999, 12 January 1999) preserves immediate loss and untyped aftermath restrictions.
- Jonathan Harris records a deterministic coin flip on a real participation rotation. Heads grants temporary Psi and Strife; an attack which neutralizes a teep adds two severe damage beyond ordinary excess damage. Juphar replaces Vizak without inventing attachment/mark transfers, offers the former controller an optional draw, and supplies Drazi assistant permission only for Juphar as ambassador. Kevin Sprach uses a faction sponsorship with all current Inner Circle character rotations, no ordinary influence price, sponsor-only entry, and a live Inner Circle Diplomacy aura.
- Talia's admission exemption does not remove her Psi Corps identity after entry. Foreign sponsorship compares the payer's and Human recipient's current Conspiracy totals. R2:p118:e4–e7 (8 February 2000, 1 November 1999, 10 January 1999). William Edgars retains normal attack abilities and adds Intrigue against participant teeps; his native attack establishes a resolution-end consequence for his controller's current teeps. His bid and enhancement saving use existing typed payment primitives. R2:p139:e5–e7 (6 April 2000, 16 November 1999, 7 September 1999).
- Open Aggression checks directed tension toward all other political races and total printed fleet Military. Its Strife is contextual to participation; its successful conflict returns to hand. Opportunism permits Conflict Round or first-action initiation, resolves last and transfers income only from players with actual, unreversed conflict gains this turn. Its printed-income-only policy excludes extra rewards. R2:p84:e13 (24 May 2000).
- Mass Drivers supplies its Military while supporting a location conflict, including when attacked, and charges the use consequence at action boundaries rather than on statistic reads. R2:p70:e2–e3 and p132:e5 (5 July 2000, 1 March 1999). Shadow Tech Upgrade preserves its undefined printed cost, checks current Military and Shadow influence for admission, requires a purgeable Shadow Mark, and charges twice a defined host cost separately from sponsorship savings. Its ongoing Military and resistance depend on the attached source. R2:p107:e11–e13 and p108:e1–e2 (25 September 2000, 31 August 2000, 22 January 1999, 4 January 1999, 28 December 1998). Reverse Engineering and Valarius remain blocked; their additional mechanisms are not silently enabled here.
- Hyach Patriarch checks current participant fleets after conflict effects and before aftermaths. A read-only query removes leadership links to evaluate neutralization; live fleets, leaders and entry generations are then affected through native neutralization. Non-Aligned fleets, a neutralized/blanked Patriarch, and stale entries do not qualify.

These worksheets reuse entry/identity, political endpoints, sponsorship/mark retention, action lifetime, native influence operations, conflict scoring, conversion and damage/neutralization helpers. Permission exceptions do not bypass rotation, current-entry checks, target wards or unrelated costs. New prepared mark choices and replacement/consequence queues are private in generated structural projection; reviewed existing boundary classifications are preserved.

## Validation and retained evidence

Four fixture families exercise native commands, actual costs and effects, invalid neighboring plays, serialized continuation, same-engine restore/replay and recipient views. Every new card participates in all five matrix layers. Sampled peers are actual participants, hosts, assistant candidates, quota sources or damage-resistance recipients; no arbitrary unused peer is substituted to report a passing interaction. Catalog tests guard the exact ID, name, cost and full text match. `phase4-conflicts-character-twenty-review.test.ts` adds distinguishing cross-card cases, and the client tests submit the new public faction/draw choices through MatchSession.

Expanded sampling changed enhancement and conflict peers for 509 existing subjects. The preflight's initial 17 failures concerned source-reviewed attachment hosts and Death of a Planet's controlled Techno-mage prerequisite, participant entry damage, location removal and printed opposition. These older fixture expectations were corrected; production rules were not weakened to satisfy them. All original failing reports remain retained.

The factory-created editable validation workspace is `.b5-experiments/conflicts-and-character-policies-twenty-20261115/validation`. Shared dependencies remain sealed and are reverified by the validation runner. Baseline hashes preserve six unrelated working-tree edits and two untracked investigation documents. Final source, dependency provenance, immutable-definition checks, source-restoration mutations, counterpart results, schema review and full-gate reports are retained in that run's directory. No standalone computer-player match evaluation or playing-strength claim is made; the full suite retains its existing profiled smoke checks.

The first full gate passed 41,038 tests and all eight matrix shards, and found one inventory guard which had not yet listed Coup de Grace as an explicitly reviewed untyped conflict. Its exact all-ability descriptor and initiation cost were added to that guard using R2:p26:e10; the general printed-type assertion remains unchanged. The original full report and source manifest are retained, and the full gate is rerun after this correction.

Final unfiltered `npm run test:validate -- --workers 4`: **41,039 passed; 0 failed**, across 793 files, with no skipped tests. TypeScript, all seven deck-library tests and all eight matrix shards passed. The restored focused gate passed 561 tests. The changed-counterpart preflight passed 1,308 cases. Both effect suppression and known-legal rejection failed all four representative mechanism probes and all 30 sampled type interactions; original source hashes were restored. Enabled pool: 1,459; blocked: 257; normalized: 13. Full report: `validation/.test-results/2026-11-15T19-20-12-535Z-full-33496/summary.json`. Only this measured documentation paragraph was added after the code gate.
