# Participation policy five

Status: **complete**. All five printings and required validation/documentation are finished. No incomplete work remains. Stop after this batch. Clean start at HEAD `3c0fe5d`; baseline pool 982 enabled / 734 blocked / 13 overlay-linked.

## Exact printings and whole-text behavior

Only `published-original-v1` is enabled for these five owner printings. Raw text, artwork, identity and cost data remain immutable. Each mapping has an exact ID/name/full-text guard in mechanism triage.

- **owner:60 All or Nothing** → `event.all-or-nothing`, cost 1. Select one Military conflict you initiated. Your current participant characters gain +2 Leadership, including leaders of participating fleets. Your participant fleets are neutralized if that conflict loses. The delayed neutralization is attributed to the original event and does not affect nonparticipants or foreign fleets. Winning/cancelled conflicts impose no loss penalty.
- **owner:756 Know Your Enemy** → `event.know-your-enemy`, cost 1. Select a Military conflict. Your participant fleets gain +2 Military while the conflict has fewer than three participant fleet races. The count is live, includes both sides and neutralized participants still in play, excludes Neutral, and counts Non-Aligned as one race regardless of species.
- **owner:797 Level the Playing Field** → `event.level-the-playing-field`, cost 1. Choose a character/fleet and a current conflict. At rotation to support/oppose, it may use its unique highest current ability. Ties grant no extra option; ordinary legal options remain available. Store the actual source/effective ability, do not turn it into Military, grant Leadership or reselect the highest at Resolution. Printed participation prohibitions remain authoritative.
- **owner:1017 Not Our Concern** → `event.not-our-concern`, cost 5. Choose a faction with unrest at least 3; recheck before payment. Until turn end, its characters/fleets may enter only conflicts it initiated or conflicts targeting it or its cards. The unrest threshold is a play requirement, not a sustain condition. Locations are not prohibited by this text. It does not order already-participating cards to withdraw.
- **owner:1020 Not in Vain** → `event.not-in-vain`, cost 4. Choose a character neutralized this turn after supporting/opposing a current conflict. During Resolution its contribution uses its full current ability as if undamaged/unneutralized. Preserve its selected ability, other modifiers and prohibitions. Do not actually heal/ready it, enable attacks/leadership or remove the turn-neutralized action ban. A new entry cannot inherit this effect.

## Source chain and decisions

Inspected 27 October 2026: local R1 `rule_books/1. B5r13.md`, Psi Corps v1.3b, 10 March 2000, Participants p14, conflicts/Leadership p19, damage/neutralization p21 and glossary participation/You-Your; local RE `rule_books/2. Enginechanges.md`, 10 November 2006 published-card errata, contains no named correction for these five. Functional Engine changes are not imported into the original profile. Existing C16/C17 distinguish committed attack ability from conversion; C22 retains the same-turn action ban, C25 propagates fleet neutralization to leaders, C49 defines faction/card targets. Reviewed D01 modifier ordering is retained. Relevant specification participation, neutralization and effect timing sections were inspected.

R2 local normalized packet `packages/card-catalog/data/rulings-r2.json`:

- **p58:e12, 31 January 2000**: Know Your Enemy counts fleet type-box races except Neutral, including Babylon 5 and United. Non-Aligned species are not separate races.
- **p63:e8, 27 February 2001**: Level requires a single highest ability; tied abilities cannot benefit.
- **p63:e9, 12 December 2000**: participation ability remains fixed after later changes; cancel/unrotate and participate again to change it.
- **p63:e10, 5 July 2000**: highest is determined when rotating to participate; conflict selection remains at event play.
- **p63:e11, 27 January 2000; p64:e1, 23 August 1999**: permission is not conversion, grants no fleet Leadership, and attacks use the actual participating ability.
- **p64:e2, 12 May 1999**: a conflict must exist when Level is played and is selected then.
- **p62:e6, 19 January 2000**: Lennier cannot support using Intrigue. **p76:e9, 29 January 2000**, My Hands Are Tied, and **p85:e5, 20 February 2000**, Order Maintained, retain participation restrictions. Order Maintained remains blocked separately; this batch does not enable it. An enabled With an Iron Fist fixture discriminates the same fleet-only admission boundary.

No named R2 correction found for the other three. R3 Published Cards Errata URL was attempted again 27 October 2026; the tool reported inaccessible. No unavailable page content is claimed. Local RE and the available local R2 evidence provide the recorded source basis, without inventing an erratum.

## Typed implementation and lifecycle

`ParticipationPolicyKind` and the trusted `participationPolicy` EffectOp share persistent MatchState records for `leadership-risk`, `racial-fleet-bonus`, `highest`, `own-conflicts`, `full-ability`. Store actor/affected seat, turn, source event, selected conflict and recipient generation where applicable. No imported text is executed.

Event targets use existing public semantic choices and final legality/payment checks. Level uses a public, serializable, generation-checked conflict continuation; automatic single-option choices remain automatic. Highest permission adds to ordinary contextual options without bypassing admission restrictions. Target-specific Sandra Hiroshi discounts participate in affordability validation.

Leadership/Military bonuses use normal pre-damage stats, leadership aggregation and damage threshold reconciliation. Race count changes, event reversal and expiry retain normal neutralization consequences. Loss neutralization uses existing reversible direct-effect operations and appends delayed receipts to the original event. Source events normally enter discard and issued policies survive; target departure/generation changes prevent benefits from transferring. Current controller determines recipients of “your” bonuses. Turn expiry is explicit in each policy lookup. Event reversal removes its policy without refunding printed influence; no snapshot rollback is used.

Not in Vain's undamaged/unneutralized view is confined to support/oppose contribution during Resolution. Real damage, neutralization, entry and action history are preserved. Legal same-turn support/oppose necessarily precedes same-turn neutralization because the existing action ban prevents joining afterward. Generation and active commitment checks reject departed/replaced/reversed participation.

## Validation

Dedicated fixtures cover native paid play, insufficient influence, all five event reversals, settled recipient projections, pending conflict snapshot/restart, stale target rejection, live and fixed ability timing, no Leadership conversion, Lennier/With an Iron Fist restrictions, win/loss penalties, delayed loss reversal, race types/species/neutralized participants, faction/card targets, accompanying leaders, unrest recheck/expiry, damaged resolution and source/target departure. Two MatchSession tests exercise real legal menus for target/conflict and faction choices. These are semantic client tests, not browser visual QA.

All five matrix layers dispatch to the whole-text native probe. Declared samples: All or Nothing character/fleet/conflict; Know Your Enemy fleet/conflict; Level character/fleet; Not Our Concern character/fleet; Not in Vain character. Actual sampled printings enter the relevant participation, targeting, leading or resolution path where legal. Final evidence follows.


Focused validation: **120 passing checks**: 38 dedicated native fixtures, two MatchSession fixtures and 80 exact-printing matrix cases. The final matrix rerun also passed all 80 after strengthening the actual conflict counterpart path. Compiler diagnostic multiset: **249 before / 249 after, added []**. Exact-five audit confirms only behavior refs, coverage state and coverage note changed for the selected printings; raw data/identity and all prior mark-pressure fixtures plus the conditional-locks fixture are preserved. `git diff --check` passes. Generated pool is **987 enabled / 729 blocked / 13 overlay-linked**. Full suite completed successfully: **25,440 tests across 288 files**, including **all 17,609 matrix cases**, zero failures (1,213.86 seconds). The final compiler multiset remains 249/249 with no added diagnostics.


All four generators completed: triage, owner-pool coverage, blocked inventory and backlog. Final pool: **987 enabled / 729 blocked / 13 overlay-linked**. Changes are intentionally uncommitted; no push, deployment or messages to other chats. This invocation stops at these five; the next authorized invocation may select another batch.
