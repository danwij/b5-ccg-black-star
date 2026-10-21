# Card mechanism backlog

Ruleset: published-original-v1. Initial assessment: 2026-10-21.

Initial text-and-code planning pass: first three alphabetically listed blocked printings of each primary type. Not a rules adjudication or verified implementation estimate.

Current generated pool: 1119 blocked printings; 30 assessed; 1089 unreviewed. 25 work packages cover the assessed sample. These are not 25 missing engine primitives.

## How to use

- existing-functionality: mapping candidate; verify every clause against the hook before enabling.
- extension-needed: reuse named infrastructure, then implement and test the listed gap.
- new-mechanism-candidate: cross-cutting behavior needs a deeper engine audit before deciding whether it is genuinely new.
- rules-clarification-needed: use when a specific unresolved ruling blocks a worksheet; none assigned solely from text in this initial pass.
- unreviewed: no capability estimate yet. All remaining blocked printings are explicitly recorded in the JSON export.

Counts are candidate coverage, not promised unlocks. A package may contain several capabilities; separate per-card differences before implementation. No coverage state is changed by this backlog.

## Initial implementation order

1. Audit crusade-variants: three close mapping candidates test the existing-functionality lane cheaply.
2. Audit typed-next-sponsor-discount and group-sponsorship-authority: bounded extensions with existing cost/action infrastructure.
3. Review homeworld-replacement and persistent-conflict-results: shared entry/lifecycle work across two printings each, with distinct follow-up effects.
4. Perform design/rules review for scoped-effect-immunity and discard-replacement-offer before scheduling implementation.

This order uses reuse and bounded scope within the sample, not a claim about the highest-yield mechanisms across the whole pool. Next, expand by matching text in these families, then reassess priority using fully reviewed dependencies.

## Work packages

### crusade-variants

Classification: existing-functionality. Currently blocked: 3.

Capability: Configure Legacy, Explorer and Corporate Crusade piles.

Cards:

- A Crusade...  (owner:6; enhancement; blocked)
- A Crusade...   (owner:7; enhancement; blocked)
- A Crusade...    (owner:8; enhancement; blocked)

Existing code to inspect: CrusadeBehavior.pileTrait; enhancement.a-crusade; Engine opening and crusadeDraw.

Remaining assessment/work: Verify variant setup counts, optional pile selection and action wording against existing Crusade behavior before mapping.

Acceptance focus: Legal opening, 20/70 deck minima, eligible pile membership, hidden shuffled pile and rotate-to-draw for each variant.

### crusade-aftermath-draw

Classification: extension-needed. Currently blocked: 1.

Capability: Aftermath discard action with main-deck or Crusade-pile choice.

Cards:

- A Good Lead (owner:12; aftermath; blocked)

Existing code to inspect: CrusadeBehavior; aftermath activated actions; drawCards; crusadeDraw.

Remaining assessment/work: Compose matched participant/conflict traits, discard-source cost and chosen draw pile.

Acceptance focus: Require matching supporting participant; choose pile, draw two, discard source once; handle empty piles and stale source.

### aftermath-conversion-expiry

Classification: extension-needed. Currently blocked: 1.

Capability: Attached participation conversion with loss-triggered expiry.

Cards:

- A Show of Guile (owner:18; aftermath; blocked)

Existing code to inspect: grantAbilityConversion; aftermath behaviors; conflict result pipeline.

Remaining assessment/work: Require an opposing character neutralization and expire specifically on initiating and losing an Intrigue conflict.

Acceptance focus: Check historical eligibility, Diplomacy contribution to Intrigue, unrelated losses, host departure and expiry.

### scoped-effect-immunity

Classification: new-mechanism-candidate. Currently blocked: 1.

Capability: Exclude faction and unattached faction-card effects for one participant.

Cards:

- Abandoned (owner:23; aftermath; blocked)

Existing code to inspect: stats.ts continuous-source scans; cardTextBlanked; targeted-effect validation.

Remaining assessment/work: Needs a cross-pipeline effect applicability policy; exact scope requires rules review rather than treating this as text blanking.

Acceptance focus: Distinguish faction effects, directly attached effects, external effects, control changes and source removal.

### agenda-support-power

Classification: extension-needed. Currently blocked: 1.

Capability: Outcome-aware agenda support and ready-Diplomacy power.

Cards:

- A Rising Power (owner:16; agenda; blocked)

Existing code to inspect: agenda behaviors; conflictStrength; powerOf.

Remaining assessment/work: Support permission depends on influence reward; power uses current ready-character Diplomacy totals in tens.

Acceptance focus: Eligible reward conflicts only; dynamic ready/rotate, ability changes, rounding and blanking.

### first-one-conflict

Classification: extension-needed. Currently blocked: 1.

Capability: Agenda-created First One conflicts and fleet damage bonus.

Cards:

- Against the First Ones (owner:42; agenda; blocked)

Existing code to inspect: agenda conflict permissions; Shadow War state; attack pipeline.

Remaining assessment/work: Gate declaration on war and marks; compose First One target, influence transfer and target-specific fleet bonus.

Acceptance focus: War/mark gates, correct defender, win/loss reward, fleet bonus only against specified fleets.

### babylon-transfer-victory

Classification: extension-needed. Currently blocked: 1.

Capability: Once-per-turn Babylon 5 transfer and conditional power.

Cards:

- Alliance of Races (owner:63; agenda; blocked)

Existing code to inspect: Babylon influence accounting; agenda power policies.

Remaining assessment/work: Record transfer limit and evaluate the before-Shadow-War threshold condition with reviewed timing.

Acceptance focus: Transfer once, insufficient influence, threshold crossing, war transition and source blanking.

### bottom-deck-inspection

Classification: extension-needed. Currently blocked: 1.

Capability: Private bottom-deck inspection and paid ability conversion.

Cards:

- Abbut (owner:24; character; blocked)

Existing code to inspect: inspectCards currently exposes zone/count; grantAbilityConversion.

Remaining assessment/work: Add bottom-of-deck selection without reorder; snapshot half-Intrigue payment and turn-limited conversion.

Acceptance focus: Inspect bottom ten privately, preserve order, small decks, payment rounding, expiry and conversion stacking.

### sponsor-promote-cost-window

Classification: extension-needed. Currently blocked: 1.

Capability: Optional discard-and-rotate discount during sponsorship or promotion.

Cards:

- Acolyte (owner:30; character; blocked)

Existing code to inspect: sponsorDiscount; sponsorship and promotion cost pipelines.

Remaining assessment/work: Offer compound optional payment inside the action cost window, not as an unrelated advance discount.

Acceptance focus: Minbari-only sponsor/promote, optional decline, discard selection, atomic payment and no reuse.

### typed-next-sponsor-discount

Classification: extension-needed. Currently blocked: 1.

Capability: Bank next Psi Corps sponsorship discount plus contextual opposition.

Cards:

- Administrator Drake (owner:34; character; blocked)

Existing code to inspect: bankSponsorshipDiscount; faction mark requirements; contextual character bonuses.

Remaining assessment/work: Restrict discount to next matching sponsorship this turn and compose printed entry/opposition conditions.

Acceptance focus: Four-mark gate, faction-targeted Diplomacy opposition, nonmatching sponsorship preserves bank and turn expiry.

### persistent-conflict-results

Classification: extension-needed. Currently blocked: 2.

Capability: Conflict card becomes a persistent enhancement or aftermath.

Cards:

- A Brighter Future (owner:3; conflict; blocked)
- Acknowledge Legitimacy (owner:29; conflict; blocked)

Existing code to inspect: conflict result handling; attached aftermath and ongoing source lifecycle.

Remaining assessment/work: Add result transformation with per-card policies: peace-history Babylon income versus racial voting franchise and once-per-game race tracking.

Acceptance focus: Thresholds 10/20, turn history, transformed source departure, race vote eligibility, duplicate race rejection and save/replay.

### post-conflict-vote

Classification: extension-needed. Currently blocked: 1.

Capability: Queue Babylon 5 vote after successful conflict effects.

Cards:

- Affirmation of Peace (owner:38; conflict; blocked)

Existing code to inspect: vote decisions; conflict resolution; directed tension changes.

Remaining assessment/work: Resolve all tension reductions before vote and apply conditional rewards after the saved vote resumes.

Acceptance focus: Failure skips effects; success lowers all tensions, vote passes/fails, snapshot while awaiting votes.

### conquest-contingency

Classification: extension-needed. Currently blocked: 1.

Capability: Reveal contingency on conquest from another player.

Cards:

- Age of Conquest (owner:44; contingency; blocked)

Existing code to inspect: ContingencyBehavior trigger dispatch; location conquest; gainInfluence and drawCards.

Remaining assessment/work: Review/add conquest trigger context and Imperialism host exclusion.

Acceptance focus: Correct conquest owner/controller context, no trigger on unrelated entry, optional reveal and once-only rewards.

### identity-search-trigger

Classification: extension-needed. Currently blocked: 1.

Capability: Influence-gain contingency with personality-bound dual search.

Cards:

- And So It Begins (owner:75; contingency; blocked)

Existing code to inspect: contingency triggers; DeckSearchFilter; personalityKey; addMark.

Remaining assessment/work: Threshold check at trigger boundary, ambassador/assistant identity search and marks on two recipients.

Acceptance focus: Other-player gain, all faction thresholds, version identities, missing assistant, private search and shuffle.

### contingency-action-return

Classification: extension-needed. Currently blocked: 1.

Capability: Reveal contingency as action and return it to hand.

Cards:

- Bluff (owner:155; contingency; blocked)

Existing code to inspect: ContingencyBehavior; action choices; zone transitions.

Remaining assessment/work: Any-card host and per-turn reveal limit tracked across returning/replayed entries.

Acceptance focus: Legal hosts, action reveal, same-turn second Bluff rejection, next-turn reset and hidden projection.

### nightwatch-ordered-search

Classification: extension-needed. Currently blocked: 1.

Capability: First matching deck cards with distinct types and rotate cost.

Cards:

- 50 Credits a Week (owner:1; event; blocked)

Existing code to inspect: DeckSearchFilter; searchDeck; character rotation costs.

Remaining assessment/work: Ordered first-two search, different non-event types and Nightwatch title/bold-text predicate.

Acceptance focus: Rotate eligible character, deck order determines results, distinct types, fewer matches, private reveal and shuffle.

### forced-participation

Classification: extension-needed. Currently blocked: 1.

Capability: Choose another faction's character for immediate participation.

Cards:

- A Call For Help (owner:4; event; blocked)

Existing code to inspect: contextual participation choices; conflict role validation.

Remaining assessment/work: Unique minimum Inner Circle faction, actor-controlled choice and explicit race/faction restriction bypass.

Acceptance focus: Tie rejects target; rotate selected character, choose support/opposition and preserve all non-waived restrictions.

### conditional-conflict-cancel

Classification: extension-needed. Currently blocked: 1.

Capability: Early-action conflict cancellation with conditional irrevocability.

Cards:

- A Dying People (owner:9; event; blocked)

Existing code to inspect: conflict cancellation; action lifetime; event reversal ledger.

Remaining assessment/work: Compose first/second action, initiator race/conflict type, faction mark threshold and conditional reversal eligibility.

Acceptance focus: Action boundary, each race/type pair, Vorlon threshold, Doom/Shadow irrevocability and saved-target recheck.

### isa-fleet-control

Classification: extension-needed. Currently blocked: 2.

Capability: ISA fleet sponsorship and membership-dependent lifecycle.

Cards:

- Alliance Fleet (owner:61; fleet; blocked)
- Alliance Superfleet (owner:62; fleet; blocked)

Existing code to inspect: ISA sponsorship permissions; fleet modifiers; control transfer.

Remaining assessment/work: Alliance Fleet requires transfer-choice-or-discard and marked-leader bonus; Superfleet requires board threshold, member scaling, discard checks and paid declaration override.

Acceptance focus: Membership changes, no eligible recipient, three-other-fleet gate, Babylon influence threshold and exactly-once declaration payment.

### aftermath-fleet-entry

Classification: extension-needed. Currently blocked: 1.

Capability: Fleet entry in aftermath window with optional resolution boost.

Cards:

- Automated Fleet (owner:111; fleet; blocked)

Existing code to inspect: aftermath timing; fleet participation; delayed end-of-turn effects.

Remaining assessment/work: Hand fleet entry after own Crusade win, optional +15 at resolution and associated delayed discard/tensions.

Acceptance focus: Ten-influence gate, correct winner/type, boost choice, no double contribution, delayed teardown and replay.

### discard-replacement-offer

Classification: new-mechanism-candidate. Currently blocked: 1.

Capability: Optional paid replacement of character discard destination.

Cards:

- Civil Servants (owner:236; group; blocked)

Existing code to inspect: discard/zone transitions; pending choices; printed ability/cost definitions.

Remaining assessment/work: Audit every discard route and suspend before destination commit; do not confuse discard replacement with revival.

Acceptance focus: Own race/Multiple/printed maximum gates, optional payment, competing replacements, source removal and snapshot during choice.

### drakh-role-exchange

Classification: extension-needed. Currently blocked: 1.

Capability: Granted assistant identity plus atomic demote/promote exchange.

Cards:

- Drakh Entire (owner:406; group; blocked)

Existing code to inspect: effectiveTraits; promotion/demotion; sustained group boosts.

Remaining assessment/work: Grant role text by existing printed role and non-ambassador status; pay positive printed-cost difference in Chaos Tokens.

Acceptance focus: Role grant/removal, alternate action choices, invalid pair/cost rollback and sustained +2 lifecycle.

### group-sponsorship-authority

Classification: extension-needed. Currently blocked: 1.

Capability: Group substitutes for Inner Circle enhancement sponsor.

Cards:

- Efficiency Engineers (owner:428; group; blocked)

Existing code to inspect: sponsorWithoutRotation permissions; sponsor action cost/rotation.

Remaining assessment/work: Separate free group entry from later group-powered enhancement sponsorship.

Acceptance focus: No Inner Circle rotation on group entry; group rotation for enhancement; wrong card type and duplicate action rejection.

### homeworld-replacement

Classification: extension-needed. Currently blocked: 2.

Capability: Replace homeworld with loyalty and attachment transfer.

Cards:

- Barren Worlds (owner:121; location; blocked)
- Cosmopolis (owner:285; location; blocked)

Existing code to inspect: replacement; location loyalty; effectiveTraits; readyHeal.

Remaining assessment/work: Shared homeworld entry first. Barren Worlds adds bounded damage-for-restoration; Cosmopolis adds ordered return from five drawn cards.

Acceptance focus: Limited current-race homeworld only, attachment transfer without entry retriggers, dynamic loyalty, damage floor and original draw-order preservation.

### temporary-influence-duration

Classification: extension-needed. Currently blocked: 1.

Capability: Extend each temporary influence bonus one turn.

Cards:

- Brakir (owner:163; location; blocked)

Existing code to inspect: scheduledInfluence; temporary influence cleanup; location participation rules.

Remaining assessment/work: Extend applicable grants without duplicating remaining balance or extending twice; restrict location opposition to self-targeted conflicts.

Acceptance focus: Multiple grants, partial spending, source departure/control change, non-temporary income and saved expiry state.

## Completion gate and maintenance

Before implementing a package, complete the behavior worksheet: published errata/rulings, entry/timing/cost/target clauses, dynamic versus snapshot values, duration, blanking, control changes, teardown and reversal. A rules question becomes a concrete clarification task with source locators; this initial classification does not settle it.

Enable only after legal/illegal command scenarios, applicable lifecycle and recovery tests, a distinguishing interaction, and all five card-matrix layers pass. Follow docs/card-testing.md. Shared work must cover every clause of each printing before that printing is enabled.

Maintain curated assessments in tools/import/src/card-backlog-plan.ts. Run npm run triage:cards and then npm run backlog:cards to refresh current coverage and counts. Enabled sample cards remain visible as completed coverage; unreviewed contains only currently blocked cards. Reclassification is manual, not a text-parser claim of support.
