# Monitored Deal: structured, enforced agreements

Planning draft, 16 November 2026. No gameplay or card coverage changes are made by this plan.

## Goal and confirmed direction

Implement lasting, mutually accepted structured agreements only for Monitored Deal (owner:936). All other private or public deals are handled by the players outside the rules engine, using text/audio chat or other communication. The engine neither stores those agreements as contracts nor validates, tracks, warns about or enforces their terms. This owner-confirmed direction supersedes the earlier shared ordinary/enforced deal-system proposal.

The owner specifically wants multi-turn cooperation and non-aggression: the character rotation makes a one-turn-only system an inadequate design target. Monitored Deal supports two independent factions making reciprocal or asymmetric promises, with explicit durations and conditions. Keep each faction's normal resources, control, actions and victory conditions.

Use structured clauses that the authoritative engine can interpret. Generate the readable contract from those clauses; chat text can explain an offer but is never executable. Do not attempt natural-language adjudication or require a human referee.

**Owner-confirmed negotiation requirements:** the player suggesting an offer sets every negotiable amount, including every support threshold, vote count, recurrence count and numeric duration. Example numbers in this plan are illustrations, never fixed template amounts or a restricted menu of presets. A counteroffer's author may change those values; both players must then accept that revised offer. Printed card requirements and consequences, including Psi 5+ and the 2-influence inability penalty, remain rules-defined rather than negotiable.

Provide in-game text and audio chat so players can discuss any private or public bargain independently of the card. Chat transport/history is a communication feature, not contract state or a rules decision. For Monitored Deal only, players enter supported negotiated terms into the structured composer and explicitly accept the same version. Neither a chat message nor a spoken agreement changes the enforceable contract by itself. Do not require audio transcription or natural-language parsing to play the card.

The first useful milestone is a Monitored Deal enforcing a mutual three-turn non-aggression and non-opposition pact, with player-set duration, explicit acceptance, clear restrictions, reconnect and exact expiry. A similar promise made only in chat has no contract record, action restriction, automatic status or influence consequence in the engine.

## Card-only contract system and entry points

**Owner-confirmed direction:** the predefined structured deal templates belong to Monitored Deal. Remove the proposed independent structured **Propose deal** action, ordinary acceptance workflow, ordinary deal tracker and ordinary/enforced mode toggle. Instead, provide obvious public chat and private text/audio communication controls for player-managed deals. Communication does not spend a gameplay action or grant an extra gameplay opportunity.

There is one engine contract type: **Monitored Deal — enforced**. Only validated card provenance can authorize a draft and activate its obligations. The fixed template vocabulary and editable quantities are available in that card-authorized composer. Non-card bargains have no engine representation; players may negotiate freely without fitting them into these templates.

Playing Monitored Deal must not automatically open negotiation, send an offer or create an agreement. At the appropriate card-resolution boundary ask its player: **"Would you like to propose a monitored deal now?"** Choosing yes opens the card's composer with the legally available enforcement context. Choosing no closes the prompt without inventing an agreement. Exact eligibility/lifetime of an unused enforcement opportunity and payment/card disposition remain rule-resolution gates; do not assume a free refund, forfeiture or permanent enforcement token. Public/private communication remains independently available in either case.

Every structured draft must refer to a legally available Monitored Deal enforcement context. A chat bargain cannot be imported as an already binding contract or enforced retroactively: the printed card must precede making the affected deal. Players can negotiate a new card-authorized agreement with similar terms, subject to legal timing and both parties' explicit acceptance. Chat alone cannot supply that acceptance.

### Deal visibility: unresolved rules question

Review on 16 November 2026 found no explicit public-versus-secret deal requirement in local R1, the named Monitored Deal text/ruling, or the searched clarifications. A supplemental web search and historical ruling archive search did not establish one either. This is an evidence limit, not a ruling that all deals are public, that all deals are secret, or that tournament formats necessarily allow private communication.

Public and private non-card bargains stay outside engine adjudication; chat audience/routing is a communication setting. Keep the visibility of structured Monitored Deal terms an explicit pending product/rules-profile decision. Distinguish negotiation chat audience, draft/accepted term audience, and public card play/rotation/game consequences. The card's public execution must not by itself be taken as authority to publish every term. Store an authorized audience on the monitored contract and apply it consistently to projections, trackers, logs, reconnects, spectators and computer observations. Do not expose secret terms through blocked-action explanations to other seats. Participants must see the same accepted visibility setting. Do not implement a default private/public monitored-contract policy until that decision is made.

## Evidence and limits

- Owner printing, effective in `published-original-v1`: play before making a deal with another player; rotate a character with Psi 5 or more; both players must honor a mutually agreed deal; a player who literally cannot honor it loses 2 influence. See `packages/card-catalog/src/generated/owner-pool.json`, owner:936.
- Local dated ruling `R2:p74:e10`, 22 August 1999, in `packages/card-catalog/data/rulings-r2.json`: the card permits any legal deal and does not make illegal actions legal.
- Psi Arbitrators (owner:1148) offers immediate optional readying of any character rotated as a result of Monitored Deal, and its own rotate-to-recover ability. See `docs/discard-recovery-batch.md` for the existing blocker.
- The specification, original-profile clarifications/decisions, local R1 and local RE have been searched for named deal provisions. No additional named Monitored Deal rule was located. This is not a completed ruling on every lifetime, reversal or penalty interaction. The external R3 page was inaccessible during the preceding discussion; no unseen erratum is claimed.

The templates below are implementation proposals, not claims that historical rules define these exact contract forms. A finite template vocabulary is a supported subset of the broad card wording. Do not mark the entire card fully covered merely because the first templates work; document the restriction and settle the supported ruleset/coverage policy explicitly.

## Deal vocabulary and delivery order

### Milestone 1: lasting prohibitions

Implement these independently selectable clauses first. A pact may combine them, and each party may undertake different obligations.

1. **Do not declare attacks against the other faction's characters.** Example: neither player may declare a character attack against a character currently controlled by the other through the end of turn 7.
2. **Do not declare attacks against the other faction's fleets.** Separate from character protection; a player can agree to either or both. Check the actual attack initiator/directing seat, including permissions to use another faction's card.
3. **Do not oppose the other faction's conflicts.** Applies to voluntary opposition commitments to conflicts that faction initiated. Define explicit card-generated opposition choices through semantic action tags; do not pretend every strength modifier creates an opposing participant.
4. **Do not voluntarily initiate war against the other faction.** Cover direct war declarations and optional card choices that create war, after auditing their distinct paths. Existing war does not end simply because this clause is accepted.
5. **Do not initiate conflicts targeting the other faction.** Offer reviewed conflict categories and actual faction-target predicates. This is distinct from non-opposition and attack protection. Multi-target conflicts must check every affected endpoint.

Example combined pact: "Through the end of turn 7, A and B will not declare attacks against each other's characters or fleets, oppose conflicts initiated by the other, or voluntarily initiate war against the other."

Display exclusions explicitly: attack protection alone does not prohibit event damage, hostile targeting, conflict initiation or retaliation imposed by mandatory rules. Mandatory effects are resolved normally; whether they establish inability to honor a particular clause is a separate sourced policy, not permission to suppress them. Avoid a vague umbrella promise such as "do nothing hostile."

### Milestone 2: positive, precisely measurable cooperation

6. **Provide at least N support to a specified conflict.** The suggesting player enters N; a numeric minimum and an exact measurement checkpoint are mandatory in every instance, including conditional and recurring clauses. Recommended initial form: "A will supply at least [amount entered by proposer] support to conflict C when its resolution support total is evaluated." Count only the engine-defined contribution attributable to A under the accepted source policy, not the whole supporting side's total. Specify whether existing commitments count or only new contributions made after acceptance. Do not offer a bare "support C" clause or hardcode the example amounts used elsewhere in this plan.
7. **Make a specified card commitment.** Optional distinct action promise: "Commit character X to support conflict C before the Action Round closes." This promises that exact action, not an unspecified quantity of support. Bind the card entry and conflict identity, and label it as a card-commitment promise. If the bargain also requires a minimum contribution, attach clause 6. Do not suggest the card's current ability guarantees that amount at resolution.
8. **Cast specified votes in a particular legal ballot.** Identify the ballot and voting entitlement, candidate/option and whether all votes or a specified number are promised. Do not grant votes, open a vote or bypass chair/ballot rules. Deliver after auditing voting and secret-choice visibility.

Example: "A will supply at least 6 support to conflict C when its resolution support total is evaluated, counting A's existing and later eligible contributions. If that requirement is fulfilled, B will not oppose conflicts initiated by A through the end of turn 8."

Every numeric support promise must specify the conflict or selector, minimum amount, obligated contributor, eligible contribution sources, whether existing contributions count, measurement checkpoint and cancellation/no-match disposition. Render all of these before acceptance. Proposed first source policy: count live contribution from the promisor's recorded supporter commitments under the engine's existing attribution semantics; exclude other players' commitments, opposition reduction, unrelated side-wide bonuses and effects that supply strength without creating a supporter. Broader source policies can follow after their attribution is reviewed. Do not double-count shared bonuses across several promises.

Default numeric measurement is the actual support-evaluation boundary for that conflict's resolution, not acceptance time or the end of the Action Round. A separate "commit at least N support by checkpoint T" template can record the amount when committed, but must explicitly say later losses do not undo that completed action promise. Do not silently substitute that easier template for a resolution-strength guarantee. A maintenance promise over an interval is another distinct, later template.

Example acceptance cases: 1 support cannot fulfill a minimum of 6; 6 supplied by another player cannot fulfill A's promise; A's initially committed 6 reduced to 4 before resolution does not fulfill a resolution minimum of 6; a later legal additional contribution bringing A back to 6 can fulfill it. Falling short does not alone establish when a penalty applies: use the reviewed literal-inability policy. A canceled conflict has no fabricated zero-strength resolution checkpoint; its agreed, reviewed cancellation disposition applies.

At monitored-obligation opportunities present compliant choices and preserve the actor's choice among them. Do not automatically spend influence, select hidden cards or rotate a card without the normal authorized decision. Prevent a voluntary pass or action that would directly forfeit the last legal fulfillment opportunity, once that policy is resolved. A future promise does not immediately confiscate all of the player's actions. Do not run obligation measurements or reminders for bargains made outside this card system.

### Milestone 3: conditional and recurring agreements

9. **Next qualifying conflict.** Example: supply at least 6 attributable support at resolution of the next Diplomacy conflict initiated by the other party before the end of turn 9. Use the same mandatory numeric/source/checkpoint fields as clause 6. Define what happens if no qualifying conflict occurs, what counts as initiation, and whether a subsequently canceled conflict consumes the match. Freeze the first matching conflict's identity once triggered.
10. **Recurring cooperation.** Example: in each of the next three turns, supply at least 4 attributable support at resolution of that turn's first qualifying conflict initiated by the other player, if one occurs. Define the conflict selector rather than leaving either party to choose a convenient match afterward. Give each turn its own obligation instance and fulfillment receipt. Penalty grouping must be resolved before release.
11. **Event-bounded pact.** Example: no voluntary war initiation while a particular agenda entry remains in play. Use a named public engine event/predicate, not prose such as "while we remain allies."

Allow conditional clauses to activate when an objectively recorded promise is fulfilled or a supported public event occurs. Do not infer that failure of one promise automatically cancels the other party's obligations. Build that termination/conditional relationship explicitly and only under the reviewed policy.

Exclude arbitrary transfers of influence, cards, control or information unless another existing rule independently permits that precise action. Exclude promises to win, have a favorable random draw, persuade a third party, perform an illegal action or reveal unverifiable private knowledge. The composer should explain the unsupported term rather than fabricate a new game action.

## Duration and target semantics

Every clause specifies an activation boundary and an end condition. Support from the first prohibition milestone:

- Through the end of a chosen game turn, inclusive.
- For N game turns, translated into the exact inclusive final turn before acceptance.
- For the remainder of the match.

Add event-bounded expiry with milestone 3. Expiry uses engine phase boundaries, not wall-clock time or a player's individual turn. Show absolute wording such as "ends after turn 7" in every offer and tracker.

Faction protection follows the specified faction's current controlled cards, where that is what the accepted clause says. A named-card promise binds instance plus entry generation; leaving and returning does not silently substitute a new entry. Conflict promises bind conflict IDs, not card names. Civil war and changing political endpoints require the existing faction/civic policy rather than raw race comparisons.

An accepted monitored agreement is match-level state with mandatory validated card provenance. Proposed lifetime is independent of the monitoring character remaining ready or in play. Confirm this against event reversal and persistence rules before enabling; do not add an unsupported "kill the monitor to escape" rule. No unilateral cancellation may release enforced obligations. Mutual revision cannot release obligations until the applicable legality is established. Changes to unrelated chat bargains have no contract-state effect.

## Negotiation and acceptance

1. Explicitly choose yes to the optional prompt after legally playing Monitored Deal. Use an eligible Psi 5+ rotation payer through normal rules; exact payment/prompt ordering is a rule-resolution gate. Merely playing the card never sends or accepts a deal. Without card authorization, communication remains available but there is no structured offer/acceptance workflow.
2. Create a serializable monitored draft with parties, revision and validated card provenance, linked to the appropriate card-resolution continuation. Players can discuss the bargain in text or audio chat. The suggesting player builds terms from authorized supported selectors, enters each negotiable amount and sees the complete rendered contract, visibility and exact expiry. Validate integer/count fields and supported semantic ranges without restricting them to designer-selected bargaining amounts or leaking hidden feasibility information.
3. The other player may accept, reject or counteroffer. Every revision has a new version/hash and clears prior acceptance. Both accept the same exact version before activation. No obligations arise from an unaccepted draft.
4. Revalidate terms, authority, identities, card enforcement eligibility and any remaining unpaid card costs at their actual boundary. Reject stale responses without incidental spending or rotation.
5. Record the accepted monitored deal, show its tracker and activate its restrictions. Emit an audience-appropriate record if negotiation ends without agreement. Determine card/rotation disposition from the sourced play ordering, not a guessed refund policy.

Chat must not hold the match hostage or consume the pending gameplay-choice slot. Sequence monitored revisions and acceptances authoritatively and revalidate current state at their actual boundary. A card-required choice uses the normal bounded continuation at its actual timing boundary. Use existing disconnect/abandon rules; a network timeout never counts as literal inability and never creates a gameplay penalty. Counteroffer abuse can use ordinary session decision limits without inventing card effects.

## Enforcement model

Add a dedicated contract policy module rather than a growing list of card-name branches in `engine.ts`.

- **State:** monitored contract ID, semantics version, mandatory validated source event/action receipt, authorized audience, parties, accepted revision, activation/end boundaries, typed clauses, clause dependencies, target identities, fulfillment/impossibility receipts and settled penalty receipts. Draft state and active state are distinct. No ordinary-deal state or enforcement-mode toggle.
- **Policy queries:** one monitored-clause evaluator for offer validation, tracking, command restrictions, legal choices, previews and explanations. Index active clauses by obligated seat and action/event kind; avoid scanning historical contracts for every action query. Chat content is never an input to rules legality or automatic contract detection.
- **Action descriptors:** identify directing seat, voluntary/mandatory origin, affected faction/card, conflict and role. Audit card-granted attacks, special participation, war actions, ballots and targeting alongside normal menu actions. UI filtering alone cannot enforce the pact.
- **Transition observation:** record actual initiation, participation, voting, expiry and target-departure events at stable engine boundaries. Settle completed clauses idempotently. Preserve the distinction between participant, supporter, attacker and source of automatic strength.
- **Positive duties:** compute exact immediate fulfillment choices through existing legality/payment helpers. Use reviewed milestone-specific checks for losing the final opportunity. Do not solve arbitrary future-game reachability or label uncertainty as inability.
- **Conflicts between contracts:** detect direct contradictions and shared exclusive promised resources before accepting monitored obligations. Do not consult or assess bargains outside the engine. Do not invent "newest deal wins" or silently supersede old monitored promises. More complex satisfiability remains outside the initial composer vocabulary.
- **Impossibility:** propose an explicit `impossible-pending-settlement` state followed by the approved 2-influence loss through the normal rating-loss helper. Keep inability detection separate from penalty frequency, timing and floor clipping. Never offer refusal as a paid alternative to enforced compliance. Non-card bargains produce no status updates or penalties.
- **Persistence:** serialize negotiation and fulfillment continuations; version contract semantics in match/save/replay compatibility. Retain source/effect receipts for reversal without restoring whole snapshots.

Do not reject a command merely because a preview/search budget ran out. Supported clause types must have an exact legality implementation. Unsupported clauses are unavailable in the composer; they are not accepted and then approximated.

## Rules questions to close before each affected milestone

Record narrow source decisions and distinguishing tests. These are implementation gates, not requests to stop independent foundation work.

1. Exact rotation/event commitment boundary; eligibility and payer control; what happens when negotiation is rejected, abandoned or countered.
2. Event reversal before and after acceptance, effects already performed, rotation reversal, accepted-contract lifetime and penalties already collected.
3. What counts as literal inability: temporary loss of an opportunity versus final failure; voluntary self-sabotage; an opponent removing a promised card; mandatory consequences conflicting with a prohibition. Do not assume any of these automatically invokes the same rule.
4. Whether the 2-influence loss is once per deal, player, obligation, failure or recurring period; when it occurs; what remains binding afterward. Do not multiply penalties by splitting one promise into clauses.
5. Positive-duty deadlines, passing and spending the final available resource; overlapping legal commitments with no joint solution. For numeric support, settle contributor attribution, eligible sources, existing-versus-new contributions, the exact evaluation boundary and cancellation/no-match disposition. Decide whether and how the same contribution can satisfy overlapping promises; do not assume exclusivity or reusable credit without explicit contract semantics.
6. Elimination, civil war, control changes and target departure; termination versus impossibility, and obligations to or from an eliminated faction.
7. Exact scope and timing of Psi Arbitrators' immediate optional ready response, including rotations resulting from later deal fulfillment. Readying does not cancel the agreement or erase rotation causality.
8. Scope/lifetime of card-authorized enforcement when the player declines the optional deal-creation prompt; legal association with an upcoming offer without retroactively enforcing an accepted deal. Prompt behavior is owner-confirmed, but the UI choice cannot invent extra card permissions.
9. Deal/negotiation visibility, including any tournament-specific restriction on private communication; establish an explicit profile/product policy if no published rule settles it. Do not equate public card play with public contract terms.

Keep unsupported terms unavailable until settled. If historical evidence cannot settle a required choice, document a named implementation/house policy and obtain the appropriate project decision rather than presenting it as published rules.

## Player experience and computer players

Build the Monitored Deal composer and tracker in the existing canvas UI, accessible through validated card authorization. Each offer reads as one complete agreement with party-specific promises, exact targets, duration, trigger conditions and a prominent **Monitored Deal — enforced** label. Show separate toggles for characters, fleets, opposition, war and targeted conflicts. Preview the exact blocked action with its clause. After card play, ask whether to propose a monitored deal now rather than automatically opening or sending one. Keep public/private text/audio chat obvious and independently accessible, but provide no non-card contract composer or tracker.

Use editable numeric inputs for every negotiable amount, including support for a named conflict, next-conflict support and each recurring obligation. Optional convenience presets must leave the value freely editable within the supported legal domain. A proposed amount is not silently clamped to present strength; present strength is not a guarantee of future fulfillment. Each counteroffer visibly identifies changed amounts before acceptance. Reuse the existing in-game text/audio chat surfaces where available; integrate them with the offer flow without making chat transport part of deterministic contract execution. A complete standalone chat-service implementation is a separate workstream; its integration is part of this feature's player experience.

List monitored obligations with statuses: waiting for condition, due, fulfilled, impossible pending settlement and ended. Keep an accessible full-text view and an audience-appropriate event-log link. No ordinary-deal statuses, breach warnings or reminders. Do not prompt after every action; prompt for actual required choices and important state changes.

Expose typed Monitored Deal offers, acceptance decisions and authorized contract summaries to computer players through their observation API. Start with legal accept/decline behavior, then negotiation scoring. Automated chat negotiation is a separate future controller capability, not a rules-engine contract service. Do not enable a controller/card combination whose required monitored choices it cannot handle. Evaluate the longer-term cost of promises rather than judging only the immediate rotation. Private information remains private: offer validation, previews, logs and bot scoring must not leak hidden eligibility or card identities.

## Integration map

- `packages/engine-kernel/src/model.ts`: card-authorized monitored draft/active state, mandatory enforcement provenance, authorized audience and new continuation metadata. No non-card deal state.
- New kernel contract module(s), called from `engine.ts`: pure clause policies plus authoritative lifecycle hooks. Reuse `canParticipate`, normal attack/war/target legality, `rotateCard`, delayed-obligation boundaries and action/effect receipt mechanisms. `docs/obligation-five.md` is a useful existing delayed-duty reference, not a substitute for Monitored Deal rules.
- `packages/card-behaviors/src/index.ts`: reviewed Monitored Deal and Psi Arbitrators descriptors after their complete required behavior exists.
- `packages/protocol`, `apps/server`: card-authorized monitored offer/revision/acceptance commands, recipient projections, reconnect and replay. Public/private chat routing stays a separate communication concern. Audit observation/simulation reconstruction for new contract state fields.
- `apps/client/src`: canvas composition, exact accepted-term preview, active tracker and blocked-action feedback.
- Rules decisions, fixture coverage and generated inventory: record supported semantics and keep broader unsupported coverage visible.

File names for new modules and command shapes should follow current conventions during implementation; this plan does not prescribe a second protocol or parallel rules engine.

## Validation and release gates

For each milestone, prove native engine commands, public MatchSession choices and visible canvas behavior. Key scenarios:

- A three-turn monitored pact blocks the exact actions covered, preserves neighboring legal actions, survives two turn transitions and expires at its inclusive final boundary. Negotiating the same promise in public/private chat creates no engine contract, legality change, fulfillment status, reminder or influence penalty.
- Public/private communication is accessible without card ownership, while structured offers require card authorization. Card play prompts yes/no; yes opens the monitored composer and no creates no draft, offer, acceptance or forced negotiation. Test sourced payment and enforcement-opportunity disposition separately. Forged source authorization and retroactive enforcement of a chat bargain fail.
- Asymmetric promises, permanent pacts and simultaneous monitored agreements remain distinct. Conflicting monitored obligations follow the reviewed admission policy; chat bargains are never assessed for contradictions.
- Normal and card-granted action paths, directed foreign-card actions and hand-crafted submitted commands enforce the same result.
- Rejected/countered/stale offers create no accidental obligations or payments; duplicate acceptance cannot activate twice.
- Proposers can enter different supported amounts for named, conditional and recurring promises, vote counts and numeric durations. Counteroffered amounts invalidate previous acceptance. Example/preset values are never mandatory, invalid numeric input fails without mutation, and chat messages/audio alone cannot activate or amend a contract.
- A later mandatory effect is not vetoed by a contract. Tested sourced policy determines any subsequent inability consequence.
- Numeric support promises require amount, attribution, eligible sources, existing-versus-new credit and checkpoint. Test 1 versus a minimum of 6, another player's contribution, 6 reduced to 4 before resolution, restoration to 6, cancellation, and overlapping credit. A card-commitment action promise remains distinct from a resolution-strength guarantee or victory promise.
- Named entry leaves/returns, control changes, canceled conflicts, no qualifying next conflict, elimination and civic changes use the selected semantics.
- Multiple monitored clauses becoming impossible together, repeated checkpoints and save/reload cannot duplicate a penalty. Influence loss is rating loss with the applicable floor, not application spending. Non-card bargains never enter penalty settlement or contract tracking.
- Event reversal preserves unrelated later actions and follows the selected contract/receipt policy. Source departure cannot silently cancel surviving obligations.
- Psi Arbitrators gets its immediate optional opportunity with exact rotation provenance; ordinary rotations do not qualify by coincidence. Its named discard recovery also works before it is enabled.
- Save/reconnect at monitored negotiation, acceptance, trigger activation, due choice and penalty settlement produces identical state, views and replay. No hidden information is exposed through rejected offers or action explanations. The selected monitored-term visibility policy applies to terms, trackers, spectators and logs. Chat/audio audience is managed separately; communication history is not replayed as engine contract commands.

Create implementation validation workspaces with `npm run experiment:workspace -- .b5-experiments/<fresh-run>/validation`; do not recursively copy the repository or edit frozen runtimes. Run focused tests and the repository's required `test:batch` / `test:validate` gates inside the validation workspace. If match/deck/computer evaluations are used, keep profiling enabled, freeze with `freezeComputerRun`, run timing comparisons sequentially and retain source provenance, seeds, configuration, CPU profiles or explicit partial-profile status, timings, memory samples and replay evidence in fresh run directories.

### Recommended sequence

1. Implement card-authorized monitored contract state, player-set amounts, explicit acceptance and reconnect; resolve monitored-term visibility before exposing terms beyond their parties. Integrate independently available public/private communication without adding non-card engine contracts.
2. Close card play/lifetime/prohibition questions and deliver the optional post-play prompt plus complete three-turn and remainder-of-match monitored prohibition agreements.
3. Add quantified named-conflict support duties with exact attribution/checkpoints, optional named-card action promises, and settled inability/penalty semantics with focused fixtures.
4. Add conditional and recurring quantified clauses, then ballots, broader support sources and interval-maintenance promises.
5. Complete Psi Arbitrators, controller readiness and coverage review. Treat template expansion as tracked work; never claim arbitrary legal deals are supported by a small vocabulary.

Planning verification only: repository text and relevant existing engine interfaces were inspected. No tests, match evaluations, profiles or gameplay implementations were run for this document.
