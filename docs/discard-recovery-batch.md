# Discard recovery batch — started 22 October 2026

The previous five-card batch is committed as `18e1f46`. The working tree was clean when this work began. The next batch selects exactly five blocked owner printings for `published-original-v1`: **As It Was Meant To Be (91), Empire Builder (452), Mother Ship Alpha (941), Shai Alyt Neroon (1344), and You Have No Power Here (1716)**. All five are implemented and mapped to enabled coverage; final validation evidence is recorded below. Their original text, artwork, identities and provenance are unchanged.

The earlier follow-on group remains a planning assessment. Psi Arbitrators (1148) is deferred: its immediate ready clause needs an authoritative Monitored Deal contract mechanism, not just a lookup for the named event. Monitored Deal (936) is itself blocked and permits mutually agreed legal deals with enforced obligations. Retrieving that event alone cannot establish full Psi Arbitrators behavior. This is an implementation dependency, not a request for a ruling or permission.

## Evidence reviewed

Reviewed the card engineer contract/worksheet, engine counterexamples, rules adjudicator evidence procedure, validation procedure, implementation-test rule and `docs/card-testing.md`. The project specification's source precedence, actions/sustain, identity, marks and player-choice requirements, C02 and existing decisions remain applicable.

R1 v1.3b, 10 March 2000: Discarding p26 preserves owner-chosen simultaneous chronology; the Owner glossary sends a card entering hand to its original owner. The Marks section counts faction marks across characters, permits purging on neutralized characters, and distinguishes permanent occurrence bonuses from continuing counted bonuses in Bonuses and Blanking. The Purge glossary defines removal of an attached mark. Read the published-card errata section of local RE, 10 November 2006; no matching correction for these five was found. Engine functional changes remain outside this original profile.

Dated local R2 entries:

- `R2:p10:e5`, 12 April 1999: As It Was Meant To Be awards two Destiny marks for the two initiated/won conflicts from The Great Machine.
- `R2:p25:e4` and `p37:e2`, 26 January 1999: revealed conflict contingencies enter discard before the conflict; expiring aftermaths and the conflict may be simultaneously ordered by their owner. Empire Builder must observe that real order.
- `R2:p37:e3`, 13 January 1999: Empire Builder can recover an eligible conflict discarded directly from a deck; prior initiation is not a requirement.
- `R2:p37:e4`, 1 January 1998: Show the Colors has participation restrictions for Empire Builder.
- `R2:p108:e13`, 23 June 2000: multiple Minbari Warleaders are not prohibited merely by that title.
- `R2:p108:e14`, 5 May 2000: Shai Alyt Neroon may purge temporary Strife marks from a Nightwatched Thug to recover a fleet.
- `R2:p109:e1`, 12 March 2000: Alyt Neroon's Shadow marks prevent replacement by Shai Alyt Neroon until removed.
- `R2:p140:e6`, 14 April 2000: otherwise eligible tied players targeting each other with You Have No Power Here both win. Its effect must be scoped to each player's victory comparison, not a global power mutation or initiative-ordered winner selection.

Related dependency: `R2:p74:e10`, 22 August 1999, states that Monitored Deal permits legal deals and does not make an illegal action legal. R3 was retried this run and was inaccessible through the web tool; no newly retrieved remote erratum is claimed. R4 remains an index, not an independent override.

## Whole-printing worksheet

### As It Was Meant To Be — owner91

Actual top card only, eligible types character/enhancement/group/fleet. Purging a Destiny mark is an action payment with a meaningful eligible mark-source choice; the agenda does not possess character marks itself. The ambassador gains a permanent Destiny mark for each conflict the player both initiated and won, including the two-conflict Great Machine case. Count each controlled character with at least one Destiny mark as one power, not one power per mark. This counted power is a live source-dependent bonus; occurrence marks are not undone merely because the agenda later leaves or is blanked.

### Empire Builder — owner452

Sponsorship rejects a faction possessing any Vorlon marks. All controlled Inner Circle characters receive a live +1 Leadership aura. War declaration rotates the ambassador, requires tension five toward the declared race and follows ordinary war legality. Recovery rotates the agenda and applies seven influence as an action; only an actual top Military conflict with no participation restrictions qualifies. Use typed effective conflict restrictions, including the explicit Show the Colors exclusion, rather than scanning printed prose. A deck-discarded conflict can qualify. Do not search past an ineligible actual top card or conflate ambassador and agenda rotation payments.

### Mother Ship Alpha — owner941

Four faction Conspiracy marks are a sponsorship requirement. First ability: rotate this fleet and reduce its printed Military by one as payment to recover the actual top card only if it is a Black Omega fleet. Black Omega classification needs a reviewed typed predicate across the owner printings. Second ability: rotate the fleet and choose exactly five hand cards to discard before its printed Military increases by one. Preserve original-owner simultaneous discard choices and delay the growth effect until those choices settle. Printed changes persist for that entry and reset upon discard/reentry; current Military or damage cannot substitute for printed Military in the payment.

### Shai Alyt Neroon — owner1344

Must replace Alyt Neroon with all attached cards and marks transferred, subject to the Shadow-mark/Ranger prohibition. Sponsorship reductions apply to Minbari fleets and Warrior Caste characters: one normally, two while leading a fleet, four while leading the named Warleader's Fleet or Grey Council Fleet. These are alternative current discounts, not additive tiers. Use active leading relationships and source/controller lifecycle checks. The recovery action purges a chosen non-Doom mark from this source and retrieves the first fleet in the player's discard pile, even below a non-fleet. Temporary effective marks are legal purge payments where the existing mark system permits, per Nightwatched Thug. Do not impose a new one-Warleader title restriction.

### You Have No Power Here — owner1716

Play targeting a player. Ignore only that target player's power when the actor checks victory this turn; keep real power and other actors' comparisons intact. Conditional irrevocability applies while targeting a Drakh player and requires an explicit effective-rule policy. Its discard ability is available only when this physical event is the actual top of its owner's pile: lose two influence as payment to recover it to its owner's hand. A discard-origin ability needs its own permission, never a fabricated in-play source. Distinguish losing rating from applying influence and recheck full payment availability. Cover ordinary event reversal, the protected Drakh case, exact top/generation changes and the sourced simultaneous tied-winner example.

## Shared selection foundation

`discard-recovery.ts` adds trusted type/name predicates and serializable `DiscardRecoveryPlan` receipts. Selection distinguishes actual top from first matching card, copies caller-owned filter arrays, records original owner, physical instance, definition and entry generation, and revalidates the relevant edge before an authoritative command commits costs and moves the card through the engine's normal zone boundary. A new nonmatching top card does not invalidate a still-first matching card; a new actual top invalidates an actual-top receipt. Missing legacy chronology fails closed. The selection module performs no zone move or cost payment itself; the command integration below owns these operations.

## Authoritative implementation

`Behavior.discardRecoveryActions` describes recovery, printed-Military growth and tension-five war actions. Menus and command handlers share source, zone, controller, rotation, blanking, same-turn-neutralization, canceled-action, budget and target checks. Source, ambassador, payer and discard entry generations are serialized. The player chooses eligible faction mark payers/non-Doom marks or exactly five private hand cards; source rotation and payment wait for valid choices. Hand-card payments use the original owners' normal simultaneous discard ordering, and the Military increase waits until those positions settle. Losing influence is a rating payment and requires enough rating to pay in full without crossing the R1 floor of three; it never consumes application allowance instead.

Actual-top filters are tested after selecting the real top. First-fleet recovery may pass non-fleets, but cannot select an arbitrary deeper fleet. Black Omega fleet eligibility uses the exact reviewed fleet identities Black Omega Auxiliary, Black Omega Fighters and Elite Black Omega, not every Psi Corps fleet. The three currently enabled unrestricted Military conflict behaviors (Crusade, On All Fronts and Shadow Assault) have explicit trusted admission metadata. With an Iron Fist and Show the Colors do not qualify; play requirements such as Shadow marks are separate from participation restrictions. No raw card text is parsed during a match.

Recovery uses the existing public discard-retrieval response window, including Lost Opportunities. The saved generation and original owner remain attached to that pending retrieval so a departure and later reentry cannot cause the wrong entry to enter hand or be removed. A legitimate interrupted recovery leaves its costs spent.

As It Was Meant To Be counts controlled characters possessing Destiny marks once each, including neutralized characters. Its initiated-win marks are permanent occurrence grants, distinct from the live counted-power benefit. A serialized occurrence key prevents duplicate application on repeated scoring of the same result. The two-conflict acceptance case exposed an older shared-cursor defect: aftermath player choices could change which conflict cleanup treated as current and skip the next conflict. `resolvingConflictId` now preserves the exact current conflict through choices and restart; the queue cursor advances from that identity.

Empire Builder rejects Vorlon-marked sponsorship, applies its live Inner Circle Leadership aura, and distinguishes ambassador rotation for war from agenda rotation plus seven influence for recovery. As It Was Meant To Be's Major type is protected against discard and prevents Standard Victory even while blanked. A Hidden Major agenda does not prevent Standard Victory (`R2:p49:e12-e13`, 3 April 2000). Held Back's matrix probe now distinguishes its own unrest restriction from an independently active Major agenda rather than expecting every faction to become eligible below unrest five.

Shai's complete named replacement transfers attachments and placed, unpurged native printed and temporary marks, preserving temporary grant state and attached purge bookkeeping without copying ability changes. `R2:p98:e8`, 9 December 1999, explicitly requires printed marks to transfer when the replacement transfers marks; `R2:p99:e7-e9`, 29 February and 11 May 2000, cover Thug marks and source-by-source transfer. Shadow marks prohibit his replacement entry. His sponsorship tiers are live alternatives keyed to accepted leading relationships, named fleets and current source control/text; they do not add together. A temporary Strife grant can pay his non-Doom purge cost. The named Thug ruling is isolated as a mark-state fixture and does not enable the blocked Thug printing.

You Have No Power Here pays its normal fifteen influence and remains in support until its turn-long effect expires or is reversed. Its recovery action is separately legal only from its original owner's actual top discard. The new turn policy stores actor and targeted player, affects only that actor's victory comparisons, and leaves real power unchanged. Ignoring one's own power cannot create victory eligibility. Each faction's comparison is checked before any winner is finalized, preserving the sourced tied/mutual-ignore simultaneous victory. Normal targets permit event reversal; a current Drakh target supplies a conditional irrevocability reason. The event's retrieval payment is independent of event-effect reversal.

## Validation

Dedicated card and public-client checks cover legal/illegal actions, exact costs, native versus current values, mark source choices, stale sources/payers/targets/hand keys, source blanking/departure, normal sponsorship and replacement, temporary marks, all replacement transfers, failed prerequisites, private hand selection and confirmation, simultaneous order, saved/restarted choices, scoped victory, ordinary/protected reversal, Major/Hidden Major behavior and retrieval interruption. Final validation: all 11,153 five-layer card-matrix tests passed; all 53 focused card and client-choice tests passed. The broad regression run passed 4,727 tests with the same 18 known baseline failures (the existing sponsorship-rounds exclusion remains). Type checking reports 278 baseline diagnostics and no new diagnostics on changed lines or new files. The catalog audit confirms exactly these five printings changed, limited to behavior references, coverage and coverage notes.

Coverage is **702 enabled / 1,014 blocked / 13 overlay-linked / 1,729 total**. The only newly enabled printings are owners **91, 452, 941, 1344 and 1716** under `published-original-v1`. Psi Arbitrators remains blocked. A follow-on planning group records full power-basis overrides and alternate agenda victory work without enabling any of its five candidates. These changes are uncommitted; no push, deployment or other-chat message was made.
