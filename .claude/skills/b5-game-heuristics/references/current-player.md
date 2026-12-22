# How the player thinks today

Read on 2026-12-17 from the Rust source. Constants move: confirm one in the source before relying on it, and update this page when a change makes it wrong.

## One decision

1. `AgentInput` carries the seat's authorized view and the legal options.
2. The turn search (`crates/b5-player/src/planner.rs`, through `crates/b5-player/src/planner_agent.rs`) plays out the seat's own ideas on a board rebuilt from what the seat may know. Hidden cards are left out of that board.
3. The heuristic ranking (`agent/heuristic/`, option families in `opt_1.rs` to `opt_9.rs`, shared valuations in `pre_*.rs`) scores every option. It is both the fallback and the guide the search follows.

## What the search can and cannot see

- It looks to the end of this turn's conflicts, never into the next turn.
- Each idea is one line: at every step it takes the best-ranked move it supports. It does not branch inside a line.
- When declaring, it tries up to four conflicts plus declining, each in two styles: support first and development first.
- A line has at most 24 rounds. Live search time is the smaller of 65% of the deadline and 750 ms; self-play is untimed unless `--timed` is given.
- **Rivals always pass or decline.** A choice a rival must make ends the line. A plan is therefore what happens if nobody answers.
- When a decision has no plan, or the plan's next step is to pass, it tries up to four `play:`, `activate:` or `sponsor:` options that the ranking labels unmodeled (`try_offers` in `planner.rs`, `best_trial` in `planner_agent.rs`). Each is played on the rebuilt board and valued by what changed; the best one is played if it gains and beats the planned step. Agendas are left out, and an effect that needs a random or hidden card gives no value. `search.tries: 0` turns this off. A card that asks several questions gets up to 96 answers (`TRIAL_ANSWERS`): each answer is judged by a quick look at where it leads, and only the best is followed. A plain `oppose:` step that gains as much is played instead.

## The weights in use

The main ones are settings: `crates/b5-player/player-settings.json` lists them, and `selfplay --settings <file>` or `player-match.mjs --new-settings <file>` tries other values without a rebuild. Change the defaults in `crates/b5-player/src/agent/settings.rs` only after a match shows the gain.

A finished line is scored in `crates/b5-player/src/planner.rs` (`score`, `reward_value`, `assets`), as change since the start of the search:

| Item | Value |
|---|---|
| Power | 50 each |
| Influence rating | 32 each |
| Unspent influence | 3 each |
| Open conflict being won | 80, plus its reward |
| Reward: influence gained | 32 each |
| Reward: influence the other sides lose | 16 each |
| Reward: Power | 40 each |
| Character or fleet in play | 25, plus 2 per ability point |
| Other card in play | 20, plus 2 per ability point |
| In the Inner Circle | 20 more |
| Neutralized | 40 less |

A trial uses this table with `setback` (10) for a neutralized character, and adds 6 per printed ability point (`lastingAbility`), because the gain outlasts the turn. It also counts what a rival's conflict that succeeds as it stands gives the rivals (`rival_gains`), at `rivalInfluenceLoss`'s share, and `denyWin` when that profits a seat within `rivalThreatMargin` of victory.

The option ranking uses its own numbers: an ordinary conflict is 30 + reward + own strength, or -10 when own strength cannot beat the printed opposition. Rivals' losses do not have one price: some places use half of an own gain (16), others 28. These are known departures from "one currency"; check both sides before comparing a search score with a ranking score.

## Where rivals' visible cards count

- Control conflicts weigh the target's public defence.
- A conflict target that no rule scores is chosen by outcome (`best_target` in `planner.rs`): each seat's most valuable legal card is tried as if we won with every ready card, and the best result for us is taken.
- The Knowledge Is Power agenda conflict needs a lead of 5 over the weakest rival.
- War and raid pressure compare military strength.
- Support and opposition during a conflict read its live strength.
- An ordinary conflict declaration does not weigh them. See the open problems in the lessons reference.
