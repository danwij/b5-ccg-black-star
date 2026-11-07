# Draw-policy batch — completed

Selected exact-five owner printings in published-original-v1: Deep Agent (326), New Opportunities (988), Relaxation (1223), State Visit (1394), The Right Contacts (1507). All five are enabled after whole-card and matrix validation. Information Overload (697) remains blocked and was replaced by State Visit, as explained below. The completed sponsor-source batch is committed in repository HEAD 4d0dbf9; this work starts from a clean tree and does not alter its enablement.

## Evidence and scope

Read the card engineer contract/worksheet, engine counterexamples, adjudication evidence procedure, mandatory implementation test rule, implementation specification section 5.5, C40/C45, and R1 Draw Round steps (lines 673–692). Required free draws and optional paid draws are different causes; empty optional draws are not mandatory deck-exhaustion failures. The Draw Round boundary precedes optional discards, so a beginning-of-round hand-size predicate must not be evaluated after a player's discard decision or previous players' purchases.

Searched local R2 named subjects, related cards and full text. R2:p66:e12 (1999-12-06) explicitly says Deep Agent's sponsored loyalty qualifies him as a character of that race, including Special Intelligence. R2:p53:e12 (1999-02-09) says Information Overload targets the player, so Egyptian God of Frustration cannot prevent the affected enhancement from being discarded. R2:p113:e7 (1999-05-05), Stagnation/Bester, distinguishes all free cards from paid cards. No named R2 entries were found for Relaxation, New Opportunities or The Right Contacts. Scoped RE and C-series searches add no named implementation policy for these printings. R3 Published Cards Errata was retried on 2026-10-24 and was inaccessible; no unseen erratum is claimed. R4 remains an index only.

## Foundation implemented

Added optional, private authoritative DrawContext/DrawRecord history. Native required drawing explicitly records free draws. Native purchasing records purchase draws and the actual paid cost, including zero; a zero-cost purchase is not evidence that influence was spent. The shared drawCards operation now uses the same authoritative main-deck draw path, preserves source entry attribution, refreshes hidden hand/deck keys and stops cleanly at empty decks. Native Crusade drawing records its separate pile without consuming the main deck. drawOne validates the real owner/zone before moving a card. Snapshots without the new optional state remain loadable.

beginDraw captures hand sizes once at the real beginning of the Draw Round before cleanup/discard choices. This is a boundary snapshot, not a live largest-hand query. Private draw identities/history are not included in seat observations. This groundwork does not itself implement triggers, prohibition, reveal choices, or any of the five owner printings.

The first focused foundation pass has 11 new tests plus 6 existing Crusade tests passing: native free/paid costs, zero-cost purchase, decline/illegal affordability, targeted effect draws, empty optional effects, boundary hand snapshots, deterministic purchase replay, hidden-observation boundaries, legacy snapshots and separate Crusade provenance. Full regression and five-layer matrix results are recorded below.

## Behavior worksheets and source review

### Deep Agent — owner:326, cost 6, Multiple

Sponsorship, but not put/return/replacement, changes loyalty to the sponsoring faction's race. A live Nightwatch trait supplies +2 Intrigue and gates the rotate/apply-4 action. Its selected player must not be of the actor's race. Deny only that player's free draws this turn; paid and other effect draws remain possible. Trace ongoing action disposition, actual target faction and source/target changes. Test gained/lost Nightwatch classification, source blanking, neutralization, source reentry, foreign sponsorship, C-series race distinctions and named Special Intelligence composition. Existing onSponsoredLoyaltyToController, ability-while predicates, activated costs and action-grant lifetime should be reused.

### Deferred: Information Overload — owner:697, cost 6, Global/Multiple

Evaluate the largest hand predicate at the beginning-of-Draw snapshot, before optional discards. The full available source stack did not settle which player(s) are affected by tied largest hands. Keep this printing blocked instead of guessing unique-largest, all-tied, initiative or actor-choice semantics. State Visit replaces it in the exact-five batch. Discard every qualifying card actually drawn in that Draw Round, including free, paid and card effects; neither reveal/search nor an existing hand card is a draw. Use the real discard pipeline and preserve source/target scope and player-versus-card protection (Egyptian God of Frustration, R2:p53:e12). Audit remaining direct draw placements before claiming that every draw route is covered. Review whether snapshot recipients survive source departure/blanking and do not guess a lifecycle policy merely from an implementation convenience.

### New Opportunities — owner:988, cost 5, Global/Multiple

Every player, including a non-controller, gets a once-per-turn paid action while the active global source permits it. Apply 5 influence and choose any player, including self, to draw one main-deck card immediately. This is a card effect caused by a paid action, not the Draw Round purchase action. Per-player/turn/source-entry usage and R1 Global identity are implemented below; a controller-only activation would be incomplete and action-round use does not trigger Relaxation. Serialize target/payment choices, reject insufficient payment without consuming usage and test empty decks from the sourced required/optional draw rule.

### Relaxation — owner:1223, cost 0, Limited

Target another player and retain real event presence for Limited identity through turn end. During that turn's Draw Round, the target spending positive influence for one or more additional cards grants the event's player exactly three additional cards, once. Buying at zero, declining, failed payment, searches and action-round effect draws are distinguishing negatives. Resolve effect-only empty-deck consequences, source reversal before/after hidden information, generation scope, exact one-shot trigger, remaining buyer continuation and snapshots without consuming the Draw Round cursor incorrectly. Its trigger and required-draw continuation are implemented and validated below.

### The Right Contacts — owner:1507, cost 6, Limited Non-Aligned group

Immediately before the controller's first free Draw Round card, offer an optional card-type declaration. Decline preserves secrecy. Declare before looking, reveal that actual free card publicly and grant one additional free card only on a matching card type. Do not repeat for a second mandatory free card (Bester) or the granted bonus. Use actual effective card types and the existing private/public observation model; persist the declaration across restore before drawing. Review source readiness/blanking, duplicate copies, suppression of all free draws, empty required decks, Information Overload and extra-free-card interaction. No future top-card information may enter the declaration prompt.

## Initial acceptance gates

Complete the five full descriptors and native choice paths; add legal/illegal, distinguishing, source-lifetime, reversal and semantic client fixtures; add real type-interaction matrix probes and exact text guards only after complete behavior; regenerate triage, coverage, inventory and backlog. The foundation alone enables no owner printing. Complete mappings and later validation are recorded below. No commit, push, deployment or other-chat message is authorized here.


## Validated foundation checkpoint — 2026-10-24

**18,100 / 18,100** full-suite tests pass, including **12,615** existing five-layer owner matrix cases and all **11** new draw-provenance fixtures. The focused run also passes all **6** existing Crusade tests. Typechecking retains the 260 baseline diagnostics, with no diagnostic on changed lines or in the new test file. Whitespace checks pass.

Regenerated triage, owner coverage, blocked inventory and the grouped backlog. Every owner-pool object compares identical to repository HEAD, including raw printing fields, mappings and coverage. Coverage remains **767 enabled / 949 blocked / 13 overlay-linked / 1,729 total**. The backlog has **73 packages**, **35 assessed blocked** and **914 unreviewed**. The old Relaxation-only group was consolidated into this active exact-five group without duplicate assignments.

This historical checkpoint validated only the foundation. The subsequent whole-card implementation and validation follow below. No commit, push or deployment was made.


## State Visit — replacement printing owner:1394, cost 0

Read complete owner text, scoped RE and C-series decisions and searched R2 subject/related/full text for State Visit; no named entry was found. The existing R1 Psi rule prohibits creating Psi from a mundane's zero base through a generic ability bonus. The ISA prohibition applies to all modes, both when offering and committing the event. Draw mode rotates the current ready ambassador as a cost and performs a required main-deck draw; an empty deck invokes the non-ambassador Inner Circle sacrifice/forfeit rule. The ability mode chooses one of Diplomacy, Intrigue, Psi or Leadership and any legal character, then adds two through the native end-of-turn modifier pipeline. The heal mode selects only an actor-controlled Inner Circle character and removes actual severe damage through the native damage-removal ledger. It does not automatically remove normal damage or rotate the target. A neutralized character's ordinary secondary neutralization/healing rules remain native.

Added reusable EventBehavior.modes with native mode-specific legality, payment, target-generation checks, saved decisions and event reversal receipts. The six flat options (draw, four abilities, heal) preserve every printed choice without an extra ability dialog. Returning an event to hand resets its prior mode. The draw branch is irreversible under REV03; buff and heal branches record actual deltas and can be reversed. A sole mandatory target can resolve automatically, but alternative modes remain meaningful.

## Implemented complete draw policies

Deep Agent uses native sponsorship-only loyalty, a typed live self-trait ability bonus, and a paid activated faction target filtered by the actor's race. The Nightwatch gate is shared by previews, target menus and execution; losing/blanking the source text removes that permission. Its performed no-free-draws policy is entry/action traced, survives source departure for the printed turn, can be canceled/restored through the native action disposition ledger, suppresses every free draw (including Bester/Right Contacts) and leaves purchases legal. The actual Special Intelligence owner printing is exercised in the R2:p66:e12 pair.

New Opportunities supplies an any-player semantic action from a live, unblanked global source. It pays five through applyInfluence, selects any active player and performs one required main-deck draw. Usage is per player, turn and source entry; control transfer does not move another player's use, while a new entry has new use state. R1 Global (lines 1863–1866) permits only one same-name Global in play, so ordinary sponsorship cannot manufacture extra copies. Payment and source generation are rechecked before spending; failed payment consumes no use. A drawn card or failed-draw sacrifice is a completed result, not a refundable ongoing effect.

Relaxation stays physically in play until end of turn for Limited identity. A successful positive-influence native Draw Round purchase by its target consumes its one-shot grant and starts a required three-card award for the event's player. Decline, failed purchase, zero-cost purchase and action-round card effects do not qualify. The serialized award queue retains the original buyer/cursor; an interrupted exhaustion sacrifice returns to that buyer, not the recipient's ordinary Draw Round step. Reversal before the trigger removes the unused policy and actual event presence. After hidden cards are drawn, the event history is explicitly irreversible (REV03); unrelated purchases are never refunded.

The Right Contacts offers decline or a primary card type before the first actual free card. The declaration is serialized before reading the deck top. It publicly reveals only that card and awards one extra free card on a match, with no recursion on the extra card or Bester's second required free draw. The reveal follows the actual hand secret key: returning/re-drawing or re-shuffling changes the key and does not expose the new hidden entry. Recipient/spectator projections include only explicitly revealed hand cards. Blanking prevents an unperformed declaration; paid/effect draws and complete free-draw suppression cannot create an extra declaration.

## Whole-card validation

The whole-card/source suite has **42** passing cases, the foundation has **11**, and **4** semantic client cases pass. Selected-printing matrix validation passes **224** cases across all five layers, including stratified samples of all primary card types for draw/reveal policies and character targets for State Visit. Full-suite and final raw-field results follow below.


## Final verification — 2026-10-24

Enabled exactly **Deep Agent (326), New Opportunities (988), Relaxation (1223), State Visit (1394), The Right Contacts (1507)** under published-original-v1. Information Overload (697) remains blocked for the largest-hand tie ruling; its foundation snapshot is retained for later implementation.

**18,370 / 18,370** full-suite tests pass, including **12,839** five-layer matrix cases. The five selected printings pass **224** matrix cases. Dedicated coverage passes **42** whole-card cases, **11** draw-foundation cases and **4** semantic client cases. Typechecking retains the 260 baseline diagnostics, with no diagnostic on changed lines or in the new batch files. Whitespace checks pass. Existing canvas table layout accepts revealed opponent hand cards through the same shown-hand geometry used for inspected cards; the final check inspected that layout path and the semantic tests prove projection/choice behavior, without claiming a new browser visual test.

Compared every generated owner-pool object with HEAD: only the exact five behavior/coverage records changed; all raw printing fields remain unchanged. Regenerated triage, owner coverage, blocked inventory and grouped backlog. Coverage is **772 enabled / 944 blocked / 13 overlay-linked / 1,729 total**. The backlog has **74 packages**, **31 assessed blocked** and **913 unreviewed**. The completed batch remains grouped with reusable hooks and the Information Overload question has its own blocked grouping. No commit, push or deployment was made.
