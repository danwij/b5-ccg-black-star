# Conflict boundaries five

Status: **complete**. All five printings, required validation and documentation are finished. No incomplete work remains. Stop after this batch. Dirty-start baseline preserves the complete uncommitted participation-policy-five batch. Initial pool: 987 enabled / 729 blocked / 13 overlay-linked. No commit, push, deployment or other-chat messaging is authorized.

## Exact owner printings and behavior worksheet

Only `published-original-v1` mappings are added. Each has an exact ID, name and normalized full printed-text guard; raw cards, identity, costs and artwork remain immutable.

- **956 My Hands Are Tied** → `event.my-hands-are-tied`, cost 5. Choose a faction, including your own. If it has initiated a conflict this turn, freeze those initiated IDs and restrict further character/fleet participation to those conflicts or ones targeting that faction/race/cards. Otherwise resolve the paid event without imposing a policy. The condition is evaluated when played, not activated by later initiation. No withdrawal of existing participants is ordered. Lasts through turn end and survives the event's normal discard; event reversal removes it without refunding influence.
- **1045 Order Maintained** → `conflict.order-maintained`, Military, requires three Vorlon Marks. On success issue a next-turn-only global admission rule: Military conflicts admit only Vorlon/Shadow fleets, including attack declarations, with no character exception from Level or leadership. Gain one Vorlon influence per completed ten margin. No bonus or future restriction on failure; elder influence locks remain authoritative. Source departure does not cancel an issued result.
- **1131 Prey on the Weak** → `conflict.prey-on-the-weak`, Intrigue, any player may be supported. Each rotating supporter chooses a side independently. Include all active players, even with zero support. At Resolution, all tied highest sides gain one influence, then all tied lowest sides lose one. If all totals are equal, both operations apply to everyone. The initiator is Won only when actually gaining influence without losing influence from this result; otherwise Lost. Ordinary gain/loss provenance and floors apply, rather than netting simultaneous totals to zero.
- **1167 Pull From Behind** → `conflict.pull-from-behind`, Diplomacy. Before initiation require at least ten current effective Influence Rating and strictly lower Influence Rating and power than every other active player. Influence or power ties reject. Only members of the initiating race may participate, including accompanying leaders; ability permission grants no exemption. Success grants one permanent power through the existing power operation. Requirements are evaluated at initiation; later values do not cancel an accepted conflict.
- **1358 Show the Colors** → `conflict.show-the-colors`, Military, any faction may be supported. Use ordinary per-participant side choices and live Resolution totals. Exactly one highest side receives two influence; a tie awards none. Attackers must be fleets whose faction is at war with the particular target's faction. A character admitted through Level remains protected from character attackers; a war fleet with the right ability can attack that character. This attack clause is a participation restriction for Further Gains/Empire Builder checks.

## Sources and reviewed interpretation

Inspected 27 October 2026: R1 local `rule_books/1. B5r13.md`, Psi Corps v1.3b (10 March 2000), Participants, Conflicts/any-player-supported, influence/power, war and glossary You/Your; RE `rule_books/2. Enginechanges.md` (10 November 2006), published-card errata contains no named override for these five. Engine functional changes are not applied to the original profile. Existing C04 keeps temporary allowances distinct from Influence Rating/power; C16/C17 keep committed ability separate from conversion; C49 includes faction/race/card targets. Current decisions, including D01 modifier ordering, are preserved. Applicable specification participation, targeting, conflict resolution and semantic choice sections were inspected.

Local normalized R2 packet `packages/card-catalog/data/rulings-r2.json`, compiled 17 July 2001:

- **p76:e8 (28 February 2000)**: a conflict you initiated is part of your faction for My Hands Are Tied targeting. **p76:e9 (29 January 2000)**: Level, We Can't Allow That and Citizen G'Kar do not override its restriction.
- **p85:e5 (20 February 2000)**: the only-Shadow/Vorlon-fleets restriction excludes characters by any means, including Level. Applied to the next-turn Military subset specified in the actual Order Maintained printing; it does not add a restriction on Order Maintained's own initial resolution.
- **p91:e11 (11 February 2000)**: Prey's specific Won/Lost result requires initiator gain and no loss. **p92:e1 (17 September 1999)**: everyone tied receives gain then loss; do not collapse the operations. **p92:e2 (11 December 1998)**: an unsupported faction has zero and shares the lowest total.
- **p2:e5/p21:e7 (13 April 1999)**: support/oppose strength effects may add to a chosen side in multiple-side conflicts. Existing support-strength infrastructure is retained. **p45:e13 (26 July 1999)** permits Further Gains on Prey.
- **p109:e12 (8 May 2000)**: non-Military participation in Show the Colors still requires a fleet attacker, the right ability and war with the participant's faction. **p109:e13 (27 March 1999)** and **p87:e4 (23 November 1999)** classify its cannot-attack clause as a participation restriction, excluding Empire Builder/Further Gains. **p37:e4 (1 January 1998)** independently records the Empire Builder case.

No named Pull From Behind clarification found in the local packet. R3 Published Cards Errata was attempted 27 October 2026 and reported inaccessible by the tool; no unavailable content is claimed. All choices derive from supplied printings and accessible dated sources, not invented errata.

## Shared implementation and lifetime

Typed conflict fields express support-extreme rewards, admission, war-fleet attack limits and initiation minima. The existing `turnRule` operation persists Order Maintained's start/end turn and source provenance; current-only lookups prevent early application and ensure expiry. Existing conflict scoring, normal gain/loss functions, contribution values and the original event reversal ledger are reused. My Hands uses an optional frozen initiated-ID list on the earlier participation policy, preserving the semantics of Not Our Concern's unfrozen list. Source and recipient entry lifetimes are not conflated.

Native continuation testing exposed an existing multi-side bug: a valid ordinary participation ability was rejected when returning from the side picker because only exceptional permission lists were checked. Validation now accepts the current ordinary option or a still-legal conversion, preserves the chosen source/effective ability and does not reopen/reselect conversion when the side picker resumes. Snapshot/entry validation still rejects stale participants.

## Validation

Focused run: **114 checks passed**: 38 dedicated native, two MatchSession and 74 exact-printing matrix cases. Native fixtures cover all five full texts; legal/illegal current gates and printed mark costs; zero and tied sides; gain-before-loss result and provenance; current damage; war/fleet/ability attack composition; next-turn-only and source-independent rules; source/recipient generations and snapshot projections; pending side restart and stale rejection; conditional event behavior and reversal without cost refund. MatchSession chooses another supported side and declares a legal Pull From Behind via the actual menu. No browser visual QA is claimed.

All five matrix layers invoke the whole-card probe. Samples: character/fleet for My Hands, Order, Pull and Show; character for Prey. Counterparts enter the relevant admission/leadership/participation/attack paths or assert the printed illegal neighbor. Final validation and preservation evidence follows.


Additional final counterexamples cover outside-conflict attack protection and a cancelled declaration that was never initiated. The final dedicated run has 38 native cases, with both client cases and all 74 exact-printing matrix cases already passing. Compiler diagnostic multiset after the implementation fixes is 249 before / 249 after, added []. The final full regression passes.


The final continuation counterexample also rejects a chosen conversion whose source ability became zero while the supported-side decision was pending, without rotation, a commitment or substitution of another source. All **114 focused checks** (38 native, two MatchSession, 74 matrix) pass on the final sources. The final fresh complete regression passes; earlier interrupted runs are not used as full-suite evidence.


## Final result

**25,554 tests across 290 files passed**, zero failures, including **all 17,683 matrix cases** (1,177.20 seconds). The current batch contributes 38 native, two MatchSession and 74 exact-printing matrix checks. Final compiler diagnostic multiset: **249 before / 249 after, added []**. `git diff --check` passes.

Exact-five audit confirms only behavior refs, coverage and coverage notes changed for 956, 1045, 1131, 1167 and 1358. All raw text, identities, costs and assets are unchanged. The previous participation-policy fixtures, client tests and earlier mark-pressure/conditional-locks fixtures are preserved byte-for-byte from this invocation's dirty-start baseline. Prior completed work is retained.

All four reports are regenerated: triage, owner-pool coverage, blocked inventory and backlog. Final pool: **992 enabled / 724 blocked / 13 overlay-linked**. Changes remain uncommitted; no push, deployment or other-chat messages. Stop after this five-card batch; the next authorized invocation may start another.
