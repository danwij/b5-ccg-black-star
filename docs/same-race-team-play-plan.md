# Same-race team play

Planning draft, 2026-11-11. This document proposes a new selectable house format; it does not enable team play or change the published-original rules. Implementation has not begun.

## Direction and first release

Introduce **Same-race teams — 2v2**: four independent factions, two permanent teams, two players per team. Each team uses one starting race and the opposing team uses a different starting race. Players retain their own decks, cards, influence, power, decisions and turns.

**Owner-confirmed victory direction:** either teammate meets the normal victory conditions and the team wins together. Do not add power together or introduce a 40-power threshold. Retain the native individual qualification calculation, then map qualifying seats to their teams. This means normal power comparisons still include the teammate. The team restriction and victory direction are confirmed; other choices below are recommended defaults for review.

Ship a complete four-human match first. Reuse the multiplayer lobby rather than stretching the current two-seat practice screen into a different flow. Team-aware computer players and a team-practice preset follow once their capabilities are validated. Keep free-for-all as the existing default.

First-release scope:

- One named, versioned team format over the published-original rules and reviewed modules.
- Exactly two teams of two, with legal distinct faction claims and compatible saved openings.
- Team selection, race/faction/deck selection, readiness, full match UI, private team text chat, results and reconnect/replay support.
- Native card targeting and politics, including possible effects against teammates; explain this explicitly in setup and target previews.
- No shared hand, shared influence pool, combined turn, shared card control, teammate takeover or team voice channel.

Larger teams, three or more teams, uneven sides, new invented starting ambassadors and switches of team during a match are later work. Do not imply that the current ten-seat service automatically supports all such formats.

## What already exists

The current service supports 2–10 faction seats and mixed human/computer controllers. `docs/faction-aware-multiplayer.md` records its faction-claim and privacy behavior. Same race does not mean same faction: the Babylon 5 position, Home Faction position and Human Psi Corps position have separate legal claims. Two strategies using the same Londo opening still compete for one position.

Relevant implementation boundaries:

- `packages/rules-api/src/index.ts`: faction setup, resolved rules, seat observations and individual winner records.
- `packages/formats/src/index.ts`, `packages/rules-original/src/compose.ts` and `registry.ts`: format/package composition and capability validation.
- `apps/server/src/faction-seating.ts`: server-derived race/designations, faction claims and primary/secondary ambassador reservations.
- `apps/server/src/gateway.ts`, `store.ts` and `sqlite-match-store.ts`: lobby authority, ready/start paths and recovery.
- `packages/engine-kernel/src/model.ts` and `engine.ts`: faction state, native victory candidates, timing, projections and snapshots. Victory logic is currently embedded in `currentVictoryCandidates()` / `checkVictory()`; it is not already a pluggable team policy.
- `packages/protocol/src/index.ts`: lobby, chat and replay message contracts.
- `apps/client/src/lobby-screen.ts`, `lobby-faction-picker.ts`, `practice-setup-screen.ts`, `main.ts` and `match-session.ts`: setup screens and command wiring.
- `apps/client/src/table-screen.ts`, `table-preview/live-match-view.ts`, `table-preview/match-presentation.ts`, `multiplayer-model.ts`, `politics-model.ts` and `match-result.ts`: match presentation, player focus, politics and results. Apply team semantics to both rendering paths that consume live observations.
- `apps/server/src/chat-room.ts`: existing all-table/direct-message channels and recipient filtering.

These are extension points, not claims that team support exists today. Preserve unrelated work already present in the working tree.

## Game mechanics

### Team identity, race and faction selection

Use an explicit `teamId` and frozen roster. Do not infer membership repeatedly from current race, ambassador, shared political state or table position.

Validate the following on the server before readiness and again at start:

1. There are four occupied seats, with exactly two members on each of two teams.
2. Both members of a team have the same server-derived starting race; the two teams have different starting races.
3. Every starting faction claim is legal and unique across the whole table. Ambassador personality reservations, including secondary ambassadors, remain global.
4. Decks and selected openings are legal under the exact resolved manifest, with no team exception to Limited identities or racial fleet restrictions.
5. The selected client/controller supports the format and each required decision type.

Human Babylon 5 + Human Home Faction is a useful initial fixture, as is Narn Babylon 5 + Narn Home Faction. Human Psi Corps is a possible legal Human partner, with its native restrictions; it is not a third team slot. Only offer race/partner combinations for which the installed content supplies two compatible, enabled openings. Do not promise every race has a playable pair merely because it has a name in the selector.

The model calls Non-Aligned a race, although its ambassadors have different species. For this format, “same race” means the game's starting faction race key, so two legal Non-Aligned factions could qualify. The current faction-aware implementation documents only one curated Non-Aligned opening; hide/disable a Non-Aligned team until a second compatible opening is available. Show “Two Non-Aligned factions; species may differ” when that combination becomes available.

An ambassador replacement, asylum, civil war or Drakh transition never moves a player between teams. The eligibility restriction concerns the starting race. Drakh keeps the original faction identity under the existing specification, but its special victory and loss routes need explicit team fixtures before enabling conversion-capable decks in this format. If that review is incomplete, use a visible format-specific exclusion rather than silently changing a deck or pretending the transition is an ordinary 20-power route.

### Resources, actions and control

Retain per-seat decks, hands, discard piles, Inner Circles, agendas, marks, unrest, influence and power. A teammate cannot pay a cost, rotate a card, sponsor from the other hand, answer another player's choice or use their remaining action opportunity merely because they share a team. A card granting a particular permission still works through its normal controller/chooser rules.

Initiative and the phase graph remain native, with four faction opportunities. Table grouping has no effect on initiative: the UI may show teams together while the initiative strip shows the actual seat order. Passing is per faction; one team does not pass or finish its actions as a unit. No alternating-team initiative override is proposed.

Supporting a teammate's conflict uses the existing participation/strength rules. Contributions do not merge cards, ownership, initiator identity or rewards. If a conflict rewards its initiator, the helper does not also receive that reward without explicit card text. Multi-side conflicts retain their actual faction sides; team allegiance is an extra label, not a replacement side.

### Card wording and friendly fire

Recommended first-release policy: **preserve native card semantics**. Team membership affects the cooperative objective and result, not the meaning of every existing card.

- “You”, “your faction”, “you control” and “your ambassador” continue to refer to the acting/controller faction as the card specifies.
- “Your race”, faction roles, species and racial restrictions continue to use the native rules. They do not mean “your team”.
- “Another player”, “other faction” and existing opponent predicates keep their published-original behavior. Do not globally substitute `enemyTeam()` for every `seatId !== actor` check.
- A teammate can be a legal target if native text and current politics allow it. A blanket no-friendly-fire rule would change conflicts, attacks, beneficial targeting and card costs; it is not part of this proposal.
- Team relation must not disable beneficial targeting or grant cross-faction control. Some specifically sourced card permissions can already affect another same-race faction; review those individually.

Show an inline “This affects your teammate” warning for a legal action with a known adverse ally consequence. Reuse the existing action confirmation/target preview; do not add a second modal to every action. Distinguish an illegal target from a legal but harmful target. Preview only consequences actually authorized and computed by the engine; do not reveal hidden reactions or advertise complete future-effect prediction.

This policy permits political rivalry within a team, including deliberate harmful plays where legal. That is a conscious design choice. Test repeatable ally-targeted conflict/reward loops for balance. If any prove unacceptable, introduce narrow, named format/card restrictions after review; do not ship an undocumented generic ban on “harmful” effects.

### Politics, voting and civil war

Use published-original alternate-faction rules, not the later Engine edition replacement:

- External racial tensions/states can be shared; each faction retains its own unrest and internal directional tensions.
- The existing low-tension same-race non-aggression rules apply. Team membership does not create a new permanent non-aggression state.
- Preserve each actual council vote entitlement. Two teammates do not automatically gain two racial votes or a shared captain's vote.
- Where a Military conflict applies influence loss to both factions of a race, both teammates can lose influence. Apply the native effect once to each affected faction; do not duplicate it again as a “team penalty”.
- Race-wide bonuses and shared states follow their normal scope and averaging rules, not team totals.
- Civil war can still occur through a legal action/effect. Preserve split/merge, unrest and state restoration. The cooperative team survives the political split; show “Same team · Civil war” instead of relabeling the ally as an enemy.

Keep the optional alternate-faction power penalty / extra same-race Standard Victory margin disabled in this preset. It encourages intra-race competition and is a separately selectable policy today; do not enable it implicitly just because teammates share a race. Declare it incompatible with the initial team preset until a separately reviewed combination is wanted.

### Victory and results

At each native victory boundary:

1. Evaluate the full set of individual qualifiers using the native rules, including threshold reductions, victory blockers, agenda conditions, Babylon 5, Shadow War and simultaneous qualifications.
2. Preserve those qualifying seats and their exact methods. They remain the explanation of why the match ended.
3. Map each qualifying seat to its frozen team and deduplicate team IDs. All original members of every winning team receive the team result.
4. Persist the individual qualifications and the team outcome together; publish the same result after reconnect and replay.

Do not expand `state.winners` to include nonqualifying teammates before card/engine rules have finished reading it. A teammate shares the result without being treated as having satisfied a Major Agenda, won a conflict, earned a power reward or triggered every “you win” condition. Introduce a distinct team outcome alongside native qualifiers, then update UI/statistics consumers deliberately.

Examples that distinguish the policy:

- Alice has 20 power, Bob (her teammate) 12, and both enemies are below 20. If Alice has no other blocker, her normal qualification wins the match for their team.
- Alice has 20 and Bob has 21 but cannot qualify because of a relevant blocker. Do not let Alice ignore Bob's higher power merely because they are teammates. Check her actual native eligibility.
- Alice and Bob each have 19. Their combined 38 does not win.
- A legal Major Agenda qualification by Bob wins the team result; Alice is recorded as a teammate of the qualifier, not as independently satisfying that agenda.
- If opposing teams both contain native qualifiers at the same boundary, retain a **shared victory between teams**. Do not pick the first qualifier or convert an existing shared victory into a draw.

The team result is win/loss/shared victory; individual Standard/Major methods remain explanatory provenance. Tournament point redistribution/rating design is outside the first release. An eliminated member can still see “Your team won — you were eliminated earlier”; this does not revive their faction or restore its cards.

### Elimination, surrender, concession and disconnect

Apply native per-faction elimination cleanup and keep the recorded causes separate. A disconnected player remains in the match and retains their pending decision. Their teammate cannot answer for them. Reconnect restores the same seat and choice. Do not enable unvalidated bot takeover as a timeout shortcut.

A legal Unconditional Surrender remains an individual game action with its normal war requirements, recipient consequences and asylum restrictions. It does not concede the whole team. Preserve native last-survivor-surrender qualification where applicable.

Recommended explicit house addition: when elimination cleanup has settled and one team has no active factions, the other team wins by **team survival** if it still has an active faction. This also covers deck-exhaustion losses without falsely calling them Unconditional Surrender or awarding a native Major Victory. If no active faction remains on either team at that settled boundary, record a draw. Evaluate after the complete atomic elimination/cascade, not after its first intermediate removal.

Keep administrative “Finish game” restricted to its current authorized solo contexts. For team matches, offer a separate **Concede team** flow requiring both teammates' affirmative approval. If one is already eliminated, the sole remaining active teammate may concede. Pending requests are public to that team, versioned, cancelable and persisted; no approval is inferred from a timeout/disconnect. Reject approvals from enemies or old requests. Team concession ends the match with its own reason and no manufactured surrender rewards. A player can leave the view independently; that is not concession.

## Selection and setup UI

All app-owned controls remain canvas-rendered, with the existing invisible native input/accessibility bridge.

### Entry and format selection

Add a visible `Free-for-all / Same-race teams (2v2)` selector to multiplayer creation. Team mode fixes capacity at four and explains in one compact rule summary:

> Two players per race. Separate decks and resources. Either teammate wins for the team. Normal card targeting and civil war still apply. Hands stay private.

Advertise team mode and occupied slots in the room list/join preview so players do not discover the format after picking a deck. Team rooms need four-seat invite/join behavior even where existing private-room wording assumes two players. Changing mode resets readiness and reruns composition/deck validation. Do not silently convert an active game.

### Lobby composition

Desktop: two side-by-side team panels. Phone: stacked panels, each with a visible header and two member rows. Show `Team A — Human` and `Team B — Narn` with a text badge and distinguishable emblem; color is supplementary. Team names can remain fixed in the first release.

Each member row contains name, controller, public faction role, ambassador portrait, connection state, deck validation state and Ready. Opening cards/deck lists remain private to their owner. Give the owner a clearly separate “My deck” inspection action; do not assume teammate status grants access to it.

Recommended interaction:

1. Host chooses the two team races from combinations with legal content pairs. The host can pick either team for their own seat.
2. A joining player chooses an open team slot, then a compatible faction/deck. Team selection is a request to the server, not authority to occupy it.
3. Filter the ambassador/deck picker by the chosen team race and global faction reservations. Keep unavailable entries explainable: “Human Babylon 5 position already selected”, “Ambassador reserved”, or “No second supported faction for this race”.
4. Players can move their own seat to an open slot while unready. The host may propose a roster assignment; the affected player must acknowledge that configuration before start. Only the host manages computer slots when those become supported.
5. Require deck/opening validation plus each human's Ready acknowledgment against the exact roster/configuration revision. The Start action names every remaining blocker and becomes usable only for the host when all four seats qualify.

An occupied team's race cannot be edited in place. Offer a deliberate “Reset this team's selections” action listing the affected seats; it clears their faction/deck choices and readiness, then allows a new race. Do not silently replace either person's deck. Team/seat moves and resets are atomic, use the current lobby revision and reject stale races for the last slot.

Invalidate all human ready acknowledgments when a team, race, roster, controller, rules manifest or effective deck/opening changes. A cosmetic expansion/collapse does not reset readiness. Show a short inline reason such as “Teams changed — review and ready again.” Restore focus to the changed row after a rejected or completed edit.

### Ready review

The ready summary shows four ambassador/faction claims grouped by team, the victory policy, hidden-hand policy, friendly-targeting policy and supported modules. Show public claims rather than other players' private opening recipes. Provide an expandable “Team rules” panel for civil war, elimination and concession details. Keep the main screen to real decisions rather than separate acknowledgment dialogs for every rule.

## In-match UI

### Team status and player navigation

Keep the existing compact initiative strip in real turn order. Add a persistent team badge on every player tile and a concise `You + Bob vs Carol + Dan` summary. Highlight the acting seat, not an entire team as if it shared the action.

Retain separate influence, applied influence, temporary allowance, power, unrest and hand/deck counts. Do not show a combined-power progress bar. Use a team victory panel that identifies each member's **public** route/status and the actual qualifying member at finish; hidden agendas must not appear in a teammate tooltip or explain a secret blocker.

Rename inspection navigation to “Players”, with explicit `Teammate` and `Opposing team` groups. Teammate inspection shows their public table and hand count. Keep the local private hand visible. Preserve the selected inspected player when the active turn changes; an optional follow-active view must not erase that choice. Both rendering paths and the semantic accessibility output use the same relationship model.

Prefer spatial grouping or adjacent labels over shrinking four boards. The focused faction retains readable cards and an inspector; the ally and enemies have compact public summaries. On phones, use player tabs/focus panels with sticky team identity rather than fitting four miniature hands on screen. Expose team identity in card/owner inspectors as well as roster tiles, including after control changes.

### Conflicts and target selection

Each conflict panel names initiator, target, actual side, participant owner and team. Show `Initiated by Bob · Your team` and retain a per-faction contribution breakdown. Display totals by the actual legal conflict sides; never assume all allies are supporting and all enemies opposing. Multi-side conflicts and ally-opposed participation must remain intelligible.

Target highlights reflect authoritative legality. Use distinct icon/text treatments for `You`, `Teammate` and `Opposing team`; a team badge alone is not a green “legal” marker. A selected ally target keeps its native explanation and any public adverse-effect warning. Canceling target selection restores the prior selection and never reverses an accepted command.

Native politics panels continue to show racial external tensions and per-faction internal tensions/unrest. Add an explanatory team badge rather than a second contradictory “team tension” meter. For race-wide conflict loss, list each affected teammate and their projected individual loss where the preview supports it. Surface civil war without changing team membership.

### Communication

Add `Table / Team` text-chat tabs. Team chat is server-authorized by the frozen roster; enemies, spectators and a host on the opposing team receive neither messages nor history. Allow lobby team chat after assignment, but history belongs to the membership/configuration epoch: a moved player cannot read the destination team's earlier private discussion, and former members receive no later messages.

On reconnect, restore only the authorized history and label the current audience next to the composer. Use an unread indicator rather than automatically switching tabs. Announce “Send to Team A only” through the accessibility bridge. Manual communication of a player's own private knowledge is allowed; the engine still does not automatically send their hand to the teammate. Keep existing voice clearly labeled as table-wide; do not imply that selecting Team text chat changes the voice audience.

Store team chat separately from public replay events. Public recording/export and spectator paths must omit it. A private export needs an explicit audience policy before including any team discussion.

### Results, leaving and recovery

Show `Your team wins` with both names, followed by `Bob qualified by Major Agenda` or the appropriate native/house method. Show the eliminated player's earlier status separately. A shared victory names both teams; a draw says why. Update replay lists, exports and stored result summaries so two teammates are not misreported as two independent qualifiers.

The game menu distinguishes `Leave view`, legal individual surrender and `Concede team`. Concession confirmation names both teammates and the required approvals; the teammate sees a clear accept/decline request without losing their pending game choice. On restart, reconstruct the current request and match choice from server state. A canceled or stale request cannot later finish the game.

### Accessibility and interaction acceptance

Every setup, team, chat, target and concession action works with tap/select and keyboard; dragging and hover are optional. Team relationships have text/icon labels, visible focus and adequate touch targets. Preserve IME behavior, modal isolation, focus return, reduced motion, UI scale and transformed hit testing. Only authorized information enters semantic accessibility nodes. Test long names and a four-player narrow layout with real card content.

## Implementation shape

### Rules and persistent state

Add a format such as `same-race-teams-2v2-v1`, with its own version/hash and declared ownership for team setup and terminal-result policy. Compose it with the selected published-original modules; do not rewrite the base edition or use a `teams: true` UI flag as the rules definition. Declare incompatible combinations, including the optional alternate-faction power module, and reject unreviewed module/card combinations explicitly.

Keep static semantics in the resolved rules manifest and per-match roster in the match setup/snapshot. Suggested contracts, to be fitted to the existing schema:

- `teamConfig`: mode/version plus teams containing stable `teamId`, display label, `startingRace` and exactly two `memberSeatIds`.
- `teamSetupHash`: digest of the canonical per-match team assignment, included in the ready/start identity and replay header. It complements rather than replaces `manifestHash`.
- `qualifiedWinners`: native seat/method records; preserve the current `winners` meaning for rule consumers while migrating presentation consumers.
- `teamOutcome`: winning team IDs, outcome kind, qualification records or terminal cause, and the deciding state version.
- `teamConcession`: request ID, team ID, requester, eligible approvers, approvals and lifecycle state.

Use explicit helpers such as `teamOfSeat()` / `sameTeam()` for result projection, chat and UI. Do not apply them automatically to native targeting or victory comparisons. Keep one pure result-mapping operation shared by authoritative resolution and outcome previews. Audit every terminal path, not just `checkVictory()`: native surrender, deck exhaustion, Drakh loss, administrative concession, replay reconstruction and server finalization.

Version the schema and capability requirements. Old team-less saves/replays continue as free-for-all under their original rules. Team saves require the recorded packages/semantics to resume; parsing an old JSON structure must not silently select new rules. Store roster, source methods and result atomically at finish; do not derive historical teams from today's lobby state.

### Lobby, protocol and projections

Extend create/configure/join messages with mode, team assignment requests and expected lobby revision. The server derives race/claims from the saved deck and validates the full candidate roster before committing. Team IDs supplied by clients are intents, never permission to control another seat. Serialize competing joins/edits and retain idempotent retry behavior.

Expose public team membership, labels, starting race, validation reasons and ready revision in lobby and seat observations. Preserve private deck/opening filtering and choice ownership. No allied-hand union, private option sharing or raw-state exposure is needed for this design. Spectators receive public teams and results, but no team chat/private choices. Persist setup/roster changes and team concession approvals through the existing authoritative storage boundary. Extend chat's current match-only scope to an authenticated lobby scope for pre-match discussion, carrying the roster epoch into recipient filtering and history; a match ID does not exist yet during initial team selection.

Review contextual deck recipes in `packages/protocol/src/contextual-decks.mjs` and `apps/server/src/practice-decks.ts`. They currently use an `opponentRaces` input. Because native card semantics are retained, build this context from the races of **all other faction seats**, including a teammate where the underlying recipe means another native opponent. Do not switch recipes wholesale to opposing-team races just because team UI uses that label. Audit and document any genuinely enemy-team-specific recommendation separately; freeze the resolved submitted list before ready/start.

### Computer players

Keep existing bots unavailable in team slots until they declare support for this format. Legal execution compatibility alone does not prove they will help a teammate. A later team controller must optimize the team outcome while respecting native individual qualification, distinguish ally assistance from hostile moves, and receive only its own seat-authorized observation. It cannot inspect its teammate's hand or answer their choices. Team practice should use the same four-seat lobby/preset after this capability gate, not a separate permissive engine.

Any later match/deck/card evaluation runs must follow `AGENTS.md`: editable validation workspaces from `npm run experiment:workspace`, frozen runtimes through `freezeComputerRun`, profiling enabled, separate fresh result directories, sequential timing comparisons, and retained seeds, configuration, replay data, profiles, phase timings, memory samples and frozen-source provenance. Explicitly report missing/partial profiles and incomplete/time-limited matches. No evaluation was run for this planning document.

## Delivery sequence and acceptance

### 1. Rules contract and one end-to-end fixture

Record team-specific house decisions, the source-backed native rules they retain and the compatibility matrix. Add the format descriptor, validated roster/state shape and result mapping. Prove a four-seat Human-versus-Narn setup, a legal assist by a teammate, native Alice qualification, both Human team members receiving the team result, and snapshot/replay recovery of the same outcome. Include an unchanged free-for-all fixture.

Exit: the whole vertical scenario works headlessly with original individual qualification and team results kept distinct. A descriptor alone is insufficient.

### 2. Authoritative lobby and ready flow

Add four-seat team rooms, slot requests, filtered faction claims, atomic changes, revisions and start validation. Build the canvas lobby/picker and accessibility flow together. Add mode/rule summary to room entry and invites.

Exit: four humans can intentionally select two legal same-race pairs, review the format and start; invalid or raced requests preserve the prior state. No stale Ready acknowledgment survives a meaningful change.

### 3. Match presentation and collaboration

Add team identity, player navigation, per-faction conflict contributions, political explanations, target warnings, private team chat and team result presentation. Apply them to both live renderers. Implement the proposed survival and unanimous-concession policies with their explicit house methods.

Exit: a complete four-human game is understandable without external team bookkeeping; privacy, reconnect and each terminal route work through the real gateway/store/projection path.

### 4. Card/module review and release gate

Exercise all supported team race pairs and selected modules, especially Psi Corps, Non-Aligned availability, Drakh transitions, council control, shared racial losses, civil war, identity limits, ally-target reward loops and victory-changing cards. Clearly label or exclude the exact combinations still awaiting review. Do not claim full card-pool coverage from a small scenario set.

Exit: supported content has interaction evidence, the UI walkthrough passes and ordinary free-for-all behavior remains unchanged. Enable the preset only at this gate. Team-aware bots/practice are a later independently validated increment.

### Required distinguishing tests

- Reject mixed-race members, same race on both teams, duplicate faction claims, overlapping primary/secondary ambassadors, missing members, unavailable content and incompatible manifests/controllers.
- Race for the last slot, unauthorized roster edits, duplicated edit/start messages, stale ready acknowledgments and failed edit rollback through the gateway.
- Individual resources/chooser ownership stay separate; a teammate cannot rotate/pay/answer for the actor. A native cross-faction permission still works when its own rules permit it.
- No power pooling; teammate still participates in native highest-power comparisons; seat-specific blockers stay seat-specific; Major/threshold-reduction/Babylon 5/Shadow War checks keep native timing.
- Same-team multiple qualifiers deduplicate the team result without losing native methods; opposing qualifiers produce shared team victory; order of faction iteration cannot choose the winner.
- Friendly targets match native legality; race-wide loss hits each applicable faction once; helping does not automatically gain the initiator's reward; civil war changes politics without changing teams.
- One eliminated teammate can share the eventual team result without reentering play; all enemy factions eliminated gives team-survival, both teams empty gives draw, and neither is mislabeled as native surrender Major Victory.
- Disconnect is not pass/surrender/concession. Persist/restart during a private choice, after one concession approval and after accepted finish-before-broadcast. Stale/duplicate approvals cannot finish twice.
- Paired hidden-state projections: changing an ally's private hand/search/agenda does not reveal it through snapshots, legal choices, logs, accessibility labels, chat, spectator or public replay export.
- Team chat recipients/history remain correct on roster movement, reconnect, elimination and spectating; changing text tab does not change voice routing.
- Four-seat setup and match walkthrough at desktop and phone widths, keyboard/touch, narrow landscape, long names, reduced motion, scaling, modal focus, stale previews and canceled pointer interactions.
- Historical free-for-all saves/replays and all existing solo administrative-concession restrictions retain their behavior.

Implement and run focused rules/protocol/UI tests first. Reverify shared dependencies and run the required `test:batch` / `test:validate` gate inside a fresh editable validation workspace. Use assets only if the validation actually reads artwork or rulebooks. Record browser/device evidence for the paths actually exercised, without claiming untested devices or performance figures.

## Evidence and remaining design choices

Native rules evidence reviewed for this plan:

- Project specification: §9.4 alternate factions/civil war, §9.5 Psi Corps, §9.6 Drakh, §9.8 elimination, and victory rules; current `clarifications.ts` and `decisions.ts`, including resolved D05 on distinct elimination causes.
- R1: local `rule_books/1. B5r13.md`, Psi Corps v1.3b, 2000-03-10, especially pp. 28–31 (alternate factions, votes, shared effects, civil war and optional power adjustment), p. 34 (Drakh), and the referenced victory/elimination passages. SHA-256 `453fa33bf570aa45769be4b046689e370f66a284ba021955d9fec907a5a9658e`.
- RE: local `rule_books/2. Enginechanges.md`, 2006-11-10, published-card errata checked separately from later Engine functional replacements. SHA-256 `c451549b5417dd18aceeead5b1e91e06d936e4fd9f50b6ad29e5d11b8d80956d`. Its replacement dual-race/council rules are not evidence for this published-original format.
- [R2 rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf), compiled 2001-07-17: consulted 2026-11-11; individual entries retain their own dates. Relevant entries include Victory / Victory Conditions / Victory, Major (pp. 132–133), Civil War (p. 19), and specific cross-faction assistant rulings. The packet supports native mandatory and simultaneous qualification, not this proposed team-result extension.
- [R3 published-card errata mirror](https://b5quest.pbworks.com/w/page/12224393/Published%20Cards%20Errata) was inaccessible through the web reader on 2026-11-11. Local RE's published-card section was available. A card-specific release review must still resolve its relevant current errata.
- [R4 thematic compilation](https://b5quest.pbworks.com/f/rulings.pdf) checked as an index only. No reviewed team format was established from these sources. Do not market the house rules above as historical official team rules.

The owner's same-race constraint and shared team victory direction are established. Recommended defaults still open to refinement are: 2v2-only scope, different races between teams, retaining native friendly targeting/civil war, private hands with manual team chat, inclusion of eliminated teammates in the team result, the new team-survival outcome, and unanimous team concession. These are product choices, not unresolved claims about historical rules.

The largest strategic tradeoff is deliberate: this first format rewards helping one faction qualify, rather than developing two equal power totals. Native same-race identity competition and shared losses make team deck selection consequential. Review that experience in playtests before expanding the format or changing card semantics.
