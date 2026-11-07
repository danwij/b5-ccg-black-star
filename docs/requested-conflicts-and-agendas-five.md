# Requested conflicts and agendas: five printings

Exact target: owner:1481 The Corps is Father; owner:807 Limited Strike; owner:613 Gunboat Diplomacy; owner:758 Knowledge is Power; owner:1269 Safety in Numbers. This user-selected five-card batch introduces timing, private search and shared engine hooks. COMPLETE: implementation, documentation, immutable-data audit and final unfiltered validation passed. No additional batch or commit is included.

## Sources and owner decision

R1 is `rule_books/1. B5r13.md` (Psi Corps v1.3b, 2000-03-10): Free entry, sponsorship versus putting into play, Non-Aligned species/faction ambassadors, Joint Effects, civil war, participation, rounding and host-relative You/Your. Local R2 (`packages/card-catalog/data/rulings-r2.json`, compiled 2001-07-17): p121:e4-e5 require Father's agenda from deck and exclude Drakh agendas; p64:e11 permits either target-race faction outside civil war; p55:e3 covers Intervention Force; p56:e2 ISA; p73:e10 Military Outpost; p76:e5 Mutual Defense. The Enginechanges source has no applicable named correction. The published-errata web page was unavailable; the available R4 PDF is a thematic index, not an overriding ruling.

OWNER-2026-11-02-SAFETY is an explicit owner clarification, not published errata: resistance counts own Non-Aligned Inner Circle characters, rounded up after halving; power counts complete pairs of Non-Aligned species ambassadors in that Inner Circle. Neutralization does not remove membership. Original printing text remains immutable; the exact-printing effective overlay and source reference record this decision.

## Normalized roles

`normalizedCharacterRoles` derives aliases from printed bold titles and character race, without an ID/name allowlist. Fifteen Non-Aligned characters receive Species Ambassador. Eleven qualified assistant printings receive Ambassador's Assistant. Original racial/Psi Corps qualifiers remain in boldTraits and continue to govern assistance eligibility. These metadata additions do not enable their blocked behaviors or change the faction ambassador position. Effective trait queries also derive aliases for dynamic titles, preserving their source lifetime.

The fifteen species ambassadors are Hyach Patriarch, Juphar Trkider, Kalika Qwal'mizra, Kullenbrak, Lemm Uh'Ekim, Lethke Zum Bartrado, Milashi Voktal, Miziri Tal, Nug/Ulg, She'lah, Suarez Cil'tlakh, Vizak, Vlur/Nhar, Wushmeshkeshlep Fo and Yabc Ftoba.

## Behavior worksheet

- **The Corps is Father:** native immediate free sponsorship, without rotation or ordinary opportunity, onto a unique public Mother host, including a foreign host. Mother's controller is the beneficiary. Activation discards both through native discard ordering, then privately chooses an eligible deck agenda to put into play, a Psi Cop and a Psi Corps Group to take to hand. Missing Cop or Group categories are skipped; choosing a matching card is mandatory when available, and an eligible agenda is required. Drakh/hand agendas are excluded. Native hidden status, entry effects, authenticated generations, shuffle and parent decisions are preserved. Each player's next ordinary chance expires that player's event-target protection; card-target and incidental effects are distinct. Search information and paid discards are not reversible event effects.
- **Limited Strike:** target tension at least three; only initiator and target-race factions outside civil war may participate. Both sides and multiple fleets remain legal: this is not Border Raid's side/fleet restriction. Mutual tensions and Babylon loss apply at resolution; uncontested influence loss follows Joint Effects, and a ten-point win earns one. Civil war isolates the target faction. Native ISA, Military Outpost, Intervention Force and Mutual Defense capability checks use these consequences.
- **Gunboat Diplomacy:** another political race is targeted. Success/failure exchanges recipients of the printed influence effects at the five/ten margins. Completed fleet attacks alone trigger Babylon loss and directed tension toward the first attacking fleet's race. A civil-war race requires a meaningful public faction choice. Native attack history and return fire remain distinct; rewards are applied once through native receipts.
- **Knowledge is Power:** active agenda grants the ambassador two Intrigue. Applying seven at declaration creates an independent targeted Intrigue conflict. A five-point win lets the defender choose an eligible Inner Circle discard or the paired influence outcome; the protected faction ambassador is excluded. Stale entries and wrong choosers are rejected, and source departure does not erase a generated conflict.
- **Safety in Numbers:** attacked participant characters of the agenda's faction gain ceil(Non-Aligned IC members / 2) resistance. Power gains floor(Non-Aligned IC Species Ambassadors / 2), using the normalized trait. Supporting/foreign characters, assistants, source blanking/departure and repeated species are distinguished.

## Shared authority and validation

Typed behavior flags drive legal previews, faction targeting, conflict capability queries, reward receipts, serialized private searches and public civil-war choices. `nextActionEventProtections` contains public seat IDs only; search candidates remain private. `requestedRewardDone` prevents duplicate rewards. Snapshot classifications include the new fields. Father previews evaluate a cloned engine and cannot mutate live zones.

Tests: `phase4-requested-five.test.ts` has 60 native cases; `normalized-character-roles.test.ts` has four role cases; client `requested-five-choice.test.ts` has four real MatchSession cases. Selected printings are routed through all five card-matrix layers with native mechanism probes. Coverage includes legal/illegal use, source departure/blanking, generation rejection, paired counterexamples, snapshots/restart, private choices and applicable influence reversal.

Final validation and immutable-data audit results will be recorded below. Existing unrelated card-evidence, bot and fixture work is preserved.

## Validation environment and reconstruction repair

Vitest 4.1.12 on Node 26.11.1 could not rename its default transform cache in sandbox temporary storage. The ignored runner `.test-results/requested-run-validation.mjs` retains the optimized runner's typecheck, deck-library, unfiltered test selection, minimum matrix sample, JSON output and timing stages, adding only an explicit workspace module-cache directory. It caches transformed modules, not results; no required assertions or matrix shards are skipped.

The first complete-suite attempt exposed pre-existing submitted deck lists at an unclassified reconstruction boundary, plus the new conflict receipt flag missing its classification entry. Submitted lists now remain private in both public reconstruction and action-only sandbox exports; the schema scaffolding lists that boundary too. A regression exports both seats and verifies submitted lists are absent from packets and reconstructed state. All 19 reconstruction and 40 sandbox cases pass after repair.

Final focused validation: 369 checks passed in 19 files, including the selected-card matrix layers, 60 native five-card tests, four normalized-role tests, four client choices and relevant assistant, war, ISA, sandbox and reconstruction smoke regressions. Timing: `.test-results/2026-11-02T19-49-44-795Z-batch-26068/summary.json`.

The expanded agenda sample exposed two pre-existing matrix-oracle assumptions: Held Back used raw subtype text instead of the reviewed major-agenda behavior flag; No Alternatives assumed every sampled major agenda was otherwise sponsorable. The probes now classify majors through behavior and preserve an independently measured admission baseline. The Mass Rioting unaffordable regression now asserts rejection before mode selection, unchanged applied influence, no power loss and no event play, matching authoritative legal-offer validation. These changes retain the original positive and negative coverage.

## Final acceptance

32431 Vitest tests passed across 464 files, with zero failures or pending tests; 21553 matrix checks include every shard and all five layers. Typechecking and all three deck-library Node tests passed. Total validation time: 394.46 seconds. Machine-readable timing, coverage and exact-printing audit are in `tools/import/out/requested-five-validation/`.

Owner pool: 1222 enabled, 494 blocked, 13 overlay-linked. Exactly the five selected printings were enabled. Twenty-six additional records changed only by normalized role metadata; 1698 records are entirely unchanged. All raw text, titles, artwork and original printed properties are preserved, as are previously enabled printings. No unfinished selected cards or unresolved rulings remain. No commit, push, deployment or second batch was performed.
