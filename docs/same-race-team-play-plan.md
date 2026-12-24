# Race against race

Plan, 2026-12-17. Steps 1 (rules), 2 (server and lobby) and 3 (match screen) are built. Step 4 (computer players) is built but not done: race-aware computers help their partner, but do not yet win clearly more often. Replaces the 2v2 draft of 2026-11-11, which is in git history.

Not released (2026-12-24): only an admin sees the mode and can turn it on; anyone with the join code can play at that table. The defense rule below applies at race tables only, so computers play ordinary games as before.

Two players share a race and play against one to four other races. Non-Aligned counts as a race.

## Decided by the owner

| Question | Decision |
| --- | --- |
| Sides | Race against race, never faction against faction |
| Size | Every race has exactly two factions: 4, 6, 8 or 10 seats for 1, 2, 3 or 4 opposing races |
| Winning | The partners' power is combined. This replaces the 2026-11-11 direction that either partner wins alone with 20 power |
| Power target | Chosen when the game is set up, 30 to 40 |
| Major Victory lead | Chosen when the game is set up, 10 to 20 |
| Major Agenda | Either partner completing one wins for the race. A Major Agenda on either partner stops the race from scoring a Standard Victory |
| Hands | Private, also between partners |

Any seat may be a person or a computer. The main case is two people on one race and computers on the rest.

## House rules

This is a house format, not an official one. Everything not listed here follows the printed alternate-faction rules (R1 pp. 28-31). Rules marked **proposed** were filled in for step 1, which the owner started after reading them. They can still be changed.

**Power victory.** The race's combined power must reach the chosen target and be higher than every other race's. If it also leads every other race by the chosen Major Victory lead, it is a Major Victory. Both settings are whole numbers, the same for every race, and fixed once the match starts.

**Cards that change one player's target or lead (proposed).** They change the race's by the same amount. For example, the one character that lets a player win with 19 power and a lead of 9 lowers the race's target and lead by 1 each.

**Babylon 5 at 20 influence.** As printed, but the leading race wins instead of the leading player. Babylon 5's threshold stays at 20, so this route becomes easier the higher the race target is. Check it in step 4.

**Standard Victory blocked.** A face-up Major Agenda on either partner blocks Standard Victory for the whole race, including the Babylon 5 route. The race can still win by that agenda, or by a Major Victory on combined power. Proposed: other printed effects that block one player's Standard Victory work the same way. If a partner has converted to Drakh, who can win only through a Drakh Agenda or as the last one left, the race cannot win on power at all.

**Agenda victories.** Either partner completing a Major Agenda wins for the race. Proposed: that partner must meet the conditions alone, with their own power, influence and marks. Where an agenda compares the holder with other players, the partner is not a rival. Conditions on the whole table, such as "all factions", still include the partner.

**Elimination (proposed).** An eliminated partner adds 0 power, and the target does not change. Lowering it would reward a pair for dropping the weaker partner. An eliminated partner still shares the win. If all remaining factions belong to one race, that race wins. If nobody remains, there is no winner, as today.

**Unchanged.** Separate decks, hands, influence, costs, turns and choices. Partners cannot pay or answer for each other. Cards may target a partner where the printed text allows it. Low tension between partners prevents Military conflicts and fleet attacks between them, and civil war remains possible. Civil war does not split the race for victory.

**Cards that limit one player.** They limit that player only, as printed. Heavy Resistance ("no player may count more than 19 power") therefore still lets a race count 38, so it cannot stop a target of 38 or less. Confirmed by the owner, 2026-12-17.

Race-wide influence losses hit both partners, so they cost the race twice. Every race is a pair, so this is equal for all.

## What already works

- The server seats 10 and keeps two factions of one race apart (`crates/b5-server/src/tables.rs`, `assert_faction_seat`).
- The engine has same-race tension, non-aggression, civil war, joint losses and council restrictions.
- A faction's race never changes during a match. Drakh conversion sets a separate flag. Race can therefore serve as the team, with no team records to store or keep in step.
- Private messages between two seats exist. With two partners, that is the team chat.

| Race | Available factions |
| --- | --- |
| Human | Babylon 5, Home Faction, Psi Corps (any two) |
| Minbari | Babylon 5, Home Faction |
| Narn | Babylon 5, Home Faction |
| Centauri | Babylon 5 (Londo or Drakh deck), Home Faction |
| Non-Aligned | One deck. **A second is needed** |

Without a second Non-Aligned deck the largest game is four races, 8 seats. The engine already accepts two Non-Aligned factions. The new deck needs a different starting ambassador, and its starting and secondary ambassadors must both differ from Kalika and Lethke.

## Steps

### 1. Rules

- Add a rules package `race-teams` beside `packages/rules-variants/src/index.ts`, owning `victories`. The engine reads the mode from the match manifest, so old saves and normal games do not change.
- In `crates/b5-kernel/src/engine/victory.rs`, when the mode is on:
  - Sum power by race in the power and Babylon 5 checks, and compare it with the chosen target and lead.
  - Block Standard Victory for the race when either partner is blocked.
  - Leave the partner out of rival comparisons in the other victory checks. These include the agenda, Onslaught, Power Supreme and Steal Babylon 4 checks, and Force Majeure.
  - When the match finishes, record both partners as winners, the second as `race-partner`. Replays and statistics then work without a new result format.
- Add the last-race check once, after eliminations settle. Eliminations are set in about ten places, so do not add it at each one.
- Review every card that reads another player's power or changes victory. List any ruling that the rules above do not settle.

Case files in `packages/rules-fixtures/cases`, with expected results taken from this document:

Target 40 and lead 20 unless the case says otherwise.

| Case | Expected |
| --- | --- |
| 25 + 15, others lower | Race wins |
| 25 + 14 | No win |
| Target 30: 18 + 12, then 18 + 11 | Win, then no win |
| 40 against another race's 40 | No win |
| 40 against 20, then 40 against 21 | Major, then Standard |
| Lead 10: 40 against 30 | Major |
| One player at 22, race total 30 | No win |
| A Major Agenda on either partner, 40 against 21 | No win |
| A Major Agenda on either partner, 40 against 20 | Major Victory |
| A Major Agenda on either partner, Babylon 5 at 20, race leads | No win |
| Either partner completes a Major Agenda | Both partners win |
| One partner eliminated, the other at 39, then 40 | No win, then win |
| Last opposing race eliminated | Race wins |
| Civil war between partners, 40 combined | Race wins |
| Same boards in a normal game | Unchanged results |

These and the card interactions are in `packages/rules-fixtures/cases/race-teams.json`.

Done when these pass with all Rust cases and tests and `npm run lint:kernel:rust`.

### 2. Server and lobby

Built. Messages and checks: [server behaviour](rust-server-gateway.md#race-against-race-2026-12-17-rust-only). The mode is chosen in the lobby, after hosting. "Fill the other races" leaves the partner seat open for a person; with the bundled decks it reaches three opposing races.

- Export a second manifest in `tools/server-data/export.ts`. The server holds only one today (`gateway.rs`, `fresh_state`). Deck checks must use the manifest of the table's mode.
- Add a mode to table creation: "Every faction for itself" or "Race against race", with 1-4 opposing races.
- In race mode the host sets the power target (30-40) and the Major Victory lead (10-20). New race tables start at 35 and 15, chosen from the step 4 victory grid. The server rejects anything outside these ranges, and everyone sees the values before the start.
- Put both values in the match manifest (`victoryPower`, `majorMargin`) and recompute its hash with the engine's `content_hash`. Saves, replays and computer players then read the right numbers.
- In race mode, allow at most two seats per race. Start only when every race has exactly two. Enforce this on the server.
- The second person gets the partner seat by default and picks from the race's remaining factions. The host fills the other races with computers in one action.
- Keep the mode when a saved match resumes. The match must use its saved manifest, not the current one.

Done when two accounts can create, join, fill, start, save and resume a table, and bad line-ups are refused with a clear reason.

### 3. Match screen

Built 2026-12-18. The engine sends each race's power, target and lead to every seat (`raceTeams` in the observation); the client only looks them up (`apps/client/src/race-teams.ts`). Checked in the browser with 4 and 8 seats at desktop and phone sizes. A 10-seat table needs a second Non-Aligned deck (step 5), so it was not checked. The partner warning was checked by tests only: the live run did not reach a choice that targets the partner.

- Mark the partner as "Partner" wherever players are listed, and group seats by race.
- Show each race's total against its target, such as `31 / 36`, with each partner's share. Keep each player's own power visible. The engine supplies these numbers; the client must not calculate them.
- Make "Message partner" a shortcut to the existing private message.
- Warn when a chosen target belongs to the partner.
- Show "Your race wins" with both names. `match-result.ts` would otherwise say "Shared victory!".

Done when a 4-seat and a 10-seat match have been checked in the browser at desktop and phone sizes.

### 4. Computer players

Built 2026-12-18, not done. Computers play for their race (`crates/b5-player/src/agent/race.rs`, setting `raceAware`, on by default):

- The partner is an ally: never a rival, its conflicts count as the computer's own, and it is ranked last as a conflict target. The turn planner counts the partner's open conflicts and the race's power.
- "Close to winning" uses race totals and race targets from `raceTeams`. Nothing from the partner's hand is used.
- Tests: `packages/rules-fixtures/cases/race-teams-computer.json`, each race case paired with the same board in a normal game.

Measured with probe-profile self-play (`.b5-experiments/race-teams-player`), four-seat setups at target 35 and lead 15, each played with the race-aware computer on each race:

- Race-aware against unchanged: 0.545 ± 0.089 over 22 setups (0.5 is equal). Race awareness decided 4 setups, 3 of them for the race-aware side; in the rest the same race won both games, so the deck matchup decides most games. Before the planner and target fixes it was 0.500 over 12 setups.
- In one traced game the race-aware computer supported its partner's conflict in 21 of the 26 choices where its ranking wanted to, and never opposed it. Conflicts aimed at a partner fell from 25 of 154 to 0 of 278; the unchanged computer aims 32 of 286 at its partner. Race-aware seats oppose rival races' conflicts to deny rewards; unchanged seats sometimes oppose their own partner.
- All race-aware: every game at 4, 6 and 8 seats finished. Median decision 29-181 ms, slowest 8.4 s, peak memory 124-316 MB. One 4-seat game ran 2,226 decisions. 10 seats needs step 5.
- Victory types, all race-aware, 4 line-ups at each target and lead (36 games, all finished):

  | Target | Lead 10 | Lead 15 | Lead 20 | Median length |
  | --- | --- | --- | --- | --- |
  | 30 | 4 Standard | 4 Standard | 4 Standard | 19-21 turns, 389-521 decisions |
  | 35 | 4 Standard | 3 Standard, 1 Major | 4 Standard | 29-40 turns, 701-1,102 decisions |
  | 40 | 2 Standard, 2 Major | 2 Standard, 2 last race left | 1 Standard, 1 Standard and Secret Masters together, 2 last race left | 44-59 turns, 950-1,729 decisions |

  At 40 with a lead of 15 or 20, half the games end only when a race is eliminated. The Babylon 5 route never won, in this grid or in the 44 strength games. Two races can win at once (R1 allows simultaneous victories); it happened once. Four games per cell is a small sample.
- Defense (2026-12-19): a computer now opposes a rival's conflict aimed at itself, its card or location, or its partner's, when the strength it has on offer makes the conflict fail (`ranking.defend`, 90; 0 turns it off). Before, it opposed only to stop a near-win or for an agenda, and the seat view did not show a conflict's target; revealed conflicts now show it, as R1 declares it publicly. Defending against not defending, both race-aware, 22 setups: 0.545 ± 0.061; it decided 1 setup, for defending. Defenders opposed 1,884 times against 560 and supported 1,650 against 2,879. Untimed; memory not recorded.
- Not measured yet: influence gained from conflicts against a partner.

Computers fill most seats, so this is part of the first release. Before this step a computer treated its partner as a rival: it opposed the partner's conflicts and ignored the partner's power.

- Leave the partner out of `rivals` and `leader` in `agent/heuristic/mod.rs`. Also fix the options that look up a conflict's initiator directly, in `opt_5`, `opt_7`, `opt_8`, `pre_4` and `pre_5`.
- Judge "close to winning" by race total and race target. Many options compare one seat's power with the manifest's target, which would now be the race's.
- In `planner.rs`, count a partner's win as a win and include the partner's power in the score.
- Give value to supporting the partner's conflicts.
- Use only what the seat may see. The partner's hand stays hidden.

Measure with self-play under the profiling rules in `AGENTS.md`, reporting time and peak memory:

- Partner-aware against unchanged computers, with seats swapped.
- Game length and computer waiting time at 4, 6, 8 and 10 seats.
- How often each victory type occurs, at targets 30, 35 and 40 and leads 10, 15 and 20. Use this to pick the starting values and to check the Babylon 5 route.
- Influence gained from conflicts against a partner. Partners could feed each other unopposed conflicts. If that pays off, propose a narrow restriction.

Done when partner-aware computers beat unchanged ones and no table size stalls.

### 5. Non-Aligned pair

Build and test the second Non-Aligned deck, then allow Non-Aligned in race mode and 10-seat tables. This does not depend on steps 2-4 and can be done at any time.

## Order

Step 1 comes first. Steps 2 and 5 can then run side by side. Step 3 needs step 2. Step 4 needs only step 1, and its measurements set the starting values in step 2. Do not offer the mode to players until step 4 is done.

## Left out

- Uneven sides, more than two players per race, and alliances between races.
- Shared hands, shared influence, and playing for an absent partner.
- A group voice channel for the team. Private calls already exist.
- Ending a match early when two people are playing. Today only a solo player can do that.
