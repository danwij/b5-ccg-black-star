# What this project has already learned

Dated findings from developing the computer player, with where the evidence is. Read the source document before relying on a number. Add an entry when a result would change what the next person tries; keep negative results.

Versions up to 0.69.x were TypeScript policies. The Rust player in `crates/b5-player/src/agent/heuristic/` and `crates/b5-player/src/planner.rs` is their port and the only one developed now.

## Contents

- Misinformation and blindness
- Valuation
- Planning and search
- Learning
- Measurement
- Decks
- Open problems

## Misinformation and blindness

**Stored totals were read as live strength (0.1.0, fixed 0.2.0).** The player compared a conflict's stored support and opposition, which the engine fills only at resolution. During the Action Round both read 0, so it kept committing characters to a conflict it had already won 23 to 0. The fix was an explicitly named live-strength estimate from the engine. Against the same passive opponent, seed 7 went from 12/12 influence/power at turn 19 to 15/17 at turn 20, with support actions falling from 12 to 3. *Lesson: before scoring on an observation field, confirm when the engine writes it and what it means mid-turn.* `docs/computer-player-diagnosis.md`, `docs/computer-player-foundation.md` ("Heuristic policy").

**Offered options with no scoring lose to passing.** The first traces showed useful actions declined at nearly every opportunity with an "Unmodeled" reason: ability assistance, sponsorship discounts, a location's sustained boost, a zero-cost event granting temporary Diplomacy. None was proven a winning move; all were verified gaps. *Lesson: count declined unmodeled offers per trace and work the list from the top.* `docs/computer-player-diagnosis.md`.

**Whole conflict families were never declared (fixed 2026-12-16).** In conflicts with several sides the planner had no reading of its own side against the strongest rival side, and the turn search stopped at an unrelated choice. Four conflict cards went from 0 declarations to 24, 16, 6 and 2 in a fixed set of 32 games, and rivals now contest them. Together the changes scored 0.597 (95% 0.556 to 0.640) over 188 games. *Lesson: a behavior count of zero is a blindness finding; look for card families the player never uses.* `docs/computer-player-training.md` ("Evaluation rules for every phase").

**"Pass" from the search was taken literally (fixed 2026-12-16).** When the turn search answered pass, the player passed even with a modelled option scoring above passing. Taking the best such option scored 0.593 (95% 0.545 to 0.645) over 188 games. *Lesson: a search that returns "nothing" has often run out of budget or support, not found that nothing is good.*

**Influence conflicts were declared on turn one (fixed 2026-12-20).** The owner saw two computer seats open by declaring a conflict whose only reward is influence, while R1 "Rotate to Build Influence" still raises the rating every turn. The rule that saves such conflicts below the income goal existed, but it recognised them from a hand-kept list of reward fields. Euphrates Treaty (`civicOutcome`) and Aggressive Action (`conflictInfluenceChoice`) were not on it, and for the listed ones the veto factor could come out as `-0.0`, which the turn search's `>= 0` test lets through. The search then declared them for the flat value of a won conflict. In the first 30 decisions of 94 setups the old player declared Aggressive Action 50 times, Euphrates Treaty 18, Show the Colors 7 and Gunboat Diplomacy 6; the fixed one declares none of them. Paired match (92 scored setups, both seats, setups from `.b5-experiments/defend/run`, seed 31, unprofiled): 0.478 (95% 0.441 to 0.516), no measurable change. Same deck under new against old player: centauri-home-intrigue 0.47 against 0.69, narn-home-peace 0.44 against 0.67, minbari-home-warriors 0.44 against 0.31, human-home-politics 0.84 against 0.75, at 14 to 20 games each. After the fix the player builds influence in 864 of 940 seat-turns in turns 1 to 5. Raising `plan.influenceRating` from 32 to 100, so a build outranks a won conflict in the search, gave 878 of 940 and 0.514 (95% 0.498 to 0.529); the default was left alone. *Lesson: a list of reward fields goes stale with every outcome-coded card (`settlement`, `verdict`, `cosmicOutcome`, `bonusGainInfluenceIfWonBy` and `winMarginOps` are still unlisted); and a veto compared with `>= 0` must never be able to produce zero.* Test `the_planner_saves_influence_conflicts_while_it_can_still_build` in `crates/b5-kernel/tests/cases.rs`; evidence in `.b5-experiments/early-income`.

## Valuation

**Flat bonuses cause pointless repetition (0.68.2).** A flat speculative value of 55 for acquiring any character or fleet made the player buy another low-impact body in preference to almost anything. It was cut to 25, leaving abilities, readiness, damage, Inner Circle value and real spending to carry the difference. `docs/computer-player-runtime.md` ("Plateau follow-up").

**Undervalued conflicts make a passive player (0.69.0, 0.69.1).** Removing the penalty for declaring a conflict, opposing a rival earlier (threat margin raised from 2 to 4 Power short of victory) and valuing a won conflict at 80 instead of 45 were each needed to make the player contest the game. *Lesson: when the player is passive, suspect the relative size of action values before the search.*

**Commit to the margin, then stop (0.2.0, 0.6.x).** Support aims for the margin the conflict actually rewards, considers a reachable bonus margin, prefers contributions close to the deficit and then preserves readiness. Do not stop at a one-point lead: some conflicts reward larger margins.

**Proxy caps stall development.** A rule that stopped purchases at eight cards in hand, regardless of whether the hand contained anything usable, left a seat at 10 influence for nine turns. *Lesson: a cap is a guess about value; replace it with the value.* `docs/computer-player-diagnosis.md`.

**Preview by native execution (0.65.0).** Contextual scoring for fourteen priority cards executes the offered command and its choices in a redacted public reconstruction and measures payments, ratings, Power, conflict opportunities, damage exposure and lost readiness. Alternatives compete for the same resources. Limits: 96 continuation nodes, depth eight, 24 completed alternatives. Unsupported continuations get no positive estimate and stay labeled unmodeled. `docs/deck-priority-computer-scoring.md`.

**Temporary Power is saved for a finish.** From 0.1.0 the player holds temporary Power for a visible Standard or margin-based Major finish, and accounts for the Shadow War and agenda blocks on Standard Victory.

**Opposing for margin swings and allowing military moved nothing (2026-12-19).** A recorded game against a human showed the bot never opposing a rival's conflict unless the rival was near victory, and always declining "Allow Military" on Test Their Mettle (the prompt had no scoring). `opt_8.rs` now opposes when crossing a margin changes the net influence between the seat and the initiator, valuing the rival's gain minus its own. That leaves mutual gains such as Trade Pact unopposed. It also allows military when its fleets beat the initiator's (fleets only, without leaders). In a paired match (92 scored setups, both seats, setups from `.b5-experiments/defend/run`, seed 31, unprofiled) the new player opposed 21% more often and allowed military 37 times against 23, and scored 0.503 (95% 0.482 to 0.523). *Lesson: both behaviors were real gaps in a human game, but self-play rivals rarely give them weight; one human game is not a sample, so measure before assuming a visible blunder is costly.* Case file `heuristic-opposition-swing.json`.

**Conflicts aimed at a stronger seat (2026-12-20).** In a recorded four-seat game the computers declared Test Their Mettle against the human six times and lost four, each loss moving one influence to the human; 11 of their 12 faction-targeted conflicts chose the human, because the target choice had no scoring and the first option won. A targeted conflict other than a treaty is now held when even the weakest rival's ready, visible strength matches ours (factor `outmatched`, which the turn search respects), and the target is the seat with the most Power among those we visibly beat; a treaty goes to the seat with the least Power. Paired match against the previous player (93 scored setups, both seats, setups from `.b5-experiments/defend/run`, seed 31, unprofiled): 0.503 (95% 0.465 to 0.541). *Lesson: two-player matches cannot measure a choice between targets, and self-play rivals oppose less than a human does, so this is guarded by case file `heuristic-outmatched-declaration.json`, not proven as strength.* Evidence in `.b5-experiments/outmatched`.

**Relations: a grudge that opposes (2026-12-20, owner's idea).** Each computer seat now keeps a standing with every rival from what its views show: a rival opposing its conflict costs 1, a rival aiming a conflict other than a treaty at it costs 4, a treaty offer gains 1, and every turn each standing moves 0.5 back toward neutral (`agent/relations.rs`, settings `relations`, off in the released values). A grudge adds a little to choosing that seat as a target, to declaring a targeted conflict and to opposing that seat's conflicts, and with a grudge of about 3 the seat opposes a conflict it can deny even when no influence swing is known. Same program, relations on against off (93 scored setups, both seats, setups from `.b5-experiments/defend/run`, seed 31, unprofiled): 0.573 (95% 0.535 to 0.610). With only the opposition weight set to 0 the games were identical to relations off (0.500), so the whole gain is the extra opposition. *Lesson: this is more evidence that the player opposes too little, not evidence for grudges as such; in a two-player game the grudge is only a trigger for denying the one rival. The next thing to try is denying a deniable rival conflict without any grudge. These setups have now guided several decisions and count as training seeds, and nothing here measures three or more seats.* Offered in the lobby as a second computer version (`tools/server-data/computer-players.ts`). Test `a_seat_that_was_just_attacked_denies_the_attacker_its_conflict`; evidence in `.b5-experiments/relations`.

**Denying a rival's conflict without a grudge (2026-12-20).** The released player now opposes any rival conflict other than a treaty that the strength it is offered can stop, even when no influence swing is known (`ranking.denyAny`, 12; `opt_8.rs`). Same program, value against 0 (93 scored setups, both seats, setups from `.b5-experiments/defend/run`, seed 31, unprofiled): 12 scored 0.578 (95% 0.542 to 0.614) and 30 scored 0.586 (0.549 to 0.623), so the size hardly matters once it clears the readiness cost and the smaller one was taken. *Lesson: the gain measured for grudges was this; a failed conflict is a wasted card and turn for the rival, and the player had been letting them through. Measured on training seeds with two seats only: with more seats, who pays to stop a conflict is still unmodeled.* A military attack on the seat now also counts as a grudge (`attacks.list` in the view). Tests `the_released_player_denies_a_rival_conflict_it_can_stop` and `a_seat_that_was_just_attacked_denies_the_attacker_its_conflict`; evidence in `.b5-experiments/deny-any`.

**A losing conflict scores like a won one (open, found 2026-12-16; targeted conflicts handled 2026-12-20, see above).** For an ordinary conflict the declaration score compares the seat's own ready strength with the printed opposition only. The strongest rival's visible strength is added up in the same function and used for one income bonus, never to lower the score. The turn search does not correct it, because rivals pass there. `crates/b5-player/src/agent/heuristic/opt_9.rs`.

## Planning and search

**Budget starvation looks like bad strategy.** In five-seat games the planner repeatedly hit its branch budget before allocating support and restarted a declaration just short of a useful result. Giving first-pass branches a minimum slice and letting a support-first declaration run to a supported boundary fixed plateaus that looked like strategic passivity. *Lesson: read the planner's stop reasons before changing values.* `docs/computer-player-runtime.md`.

**Deadline-bounded search makes identical seeds diverge.** Two runs of one seed followed different games (784 against 1,543 commands). A faster finished game is not a latency measurement, and a single-seed before/after is not a strength measurement.

**Most time was outside the controller.** In one long game about 75% of elapsed time went to building observations and applying commands. Faster reads and a faster engine buy more search than a cleverer search does; route that work to `b5-performance-engineer`.

**A decision gets slower as the game goes on (2026-12-16).** About 20 ms early, 250 to 290 ms by decision 1,000. Up to 39% of late samples recomputed facts that had not changed. *Lesson: measure speed over whole long games; a short sample hides most of the cost.*

**Unused previews are nearly free (2026-12-16).** Replaying 14,070 recorded choices from 32 games: turning off the 33 previews that had changed nothing in 8 games saved about 1% and still changed 26 choices. Turning off all previews saved 38% and changed 780. *Lesson: the previews that cost time are the ones the player uses; make them cheaper instead of removing them.*

**Trying unscored cards on the private copy changed play, not strength (2026-12-22).** A version of the player tried up to four unmodeled plays per decision in the planner's redacted copy and played one when its settled gain beat the plan; it also got a deck-search rule and a value for lasting abilities. It completed the Delenn transformation chain (search, Triluminary, Chrysalis, Entil'zha Delenn), which the previous player never did. Against that player it scored 0.500 (0.475 to 0.525) over 188 games on fresh seeds 2207 and 2208, and three decks built around the chain together won 21 of 53 games with either player. On the same 12 timed games, each played twice, a game's mean decision time rose by a median of 10% (p95 about 126 ms against 97), and median peak memory was 96 MB against 92. Two lists that gave the Delenn deck an answer to intrigue (characters, or a few Vorlon events) scored 34 and 35 of 72 against 31 for the saved list on the same deals: no clear difference, and the player used Early Warning once in 72 games. *Lesson: blindness to a card costs strength only if the card is worth its price; count how often a fix fires (74 plays in 188 games) before expecting a gain.* It was kept because the owner wanted the computer to use these cards. Cases: `turn-planning-unscored-cards.json`; evidence: `.b5-experiments/player-events`.

## Learning

**Three learned candidates showed no measurable gain over the heuristic (to 2026-11).** XGBoost on game-outcome labels: +0.03 and +0.06 at 64 pairs; paired-continuation ranker: +0.02 at 48 pairs; every interval spans zero. Likely causes: about 30 decisions share one noisy game result; few rows; and no teacher stronger than the baseline, so the model can only re-rank the same heuristic. *Lesson: more games do not fix weak labels or a weak teacher.*

**The agreed plan** is search as teacher, then distil one label per decision into the fast model, then iterate, with multiplayer last and neural networks deferred. Each phase has a gate. `docs/computer-player-training.md` ("Plan after the Rust port").

## Measurement

- Two scales are in use. `player-match.mjs` reports a score from 0 to 1 where 0.5 is equal. The older learned-candidate results report a gain where 0 is equal. Name the scale with every number.
- On the 0-to-1 score, 94 setups played from both seats (188 games) gave about ±0.04 (2026-12-16). The older gains had about ±0.12 at 64 pairs, and 500 to 600 pairs were estimated to reach ±0.05. Do not plan one kind of match from the other's figures.
- Decks decide most results. Keep the deck record current with `tools/measure/deck-wins.mjs` and read win rates beside it. A fixed set of 32 games is too small to rank decks.
- The preview-free self-play mode gives 2.8 times as many decisions per second and makes the player decide differently. Compare only like with like; the live server never uses it.
- Results from before 2026-12-16 are from a weaker player.
- A bounded run that stops at a decision limit is not a finished game and is never a draw or a loss.
- Promotion rule: on fresh final-test seeds, the interval's lower bound is above equal (0 for a gain, 0.5 for a match score) against both the baseline and the previous champion, with zero rejected commands or deadlocks and p95 decision latency within budget.

## Decks

The 2026-11-06 review of the default decks found the same faults repeatedly: duplicate copies of Limited or ambassador-only cards that cannot coexist, redundant copies of passive agendas, and expensive cards serving a different plan from the deck's conflicts (battle fleets in a diplomacy deck; characters with none of the ability every conflict card in the deck uses). *Lesson for the player: a deck has a plan (a conflict type, the abilities that feed it, a finishing agenda). Card value should come from how a card serves the plan the seat's whole list implies, computed at decision time.* `docs/default-deck-strategy-review.md`.

## Open problems

- No model of what a rival may hold or do. The turn search assumes rivals pass, and an ordinary conflict is declared without weighing the strength rivals visibly have ready.
- Multiplayer politics is a simple contextual vote preference and a leader-threat margin, not a model of who will pay to stop whom.
- No dedicated planning toward a Major Agenda or across turns.
- Some factions still plateau in five-seat games; in the measured seeds the same faction won each finished game.
- The hidden-world sampler covers only ordinary action boundaries in turns 1 to 4.
- Six-to-eight-player games did not finish within the timeout on the TypeScript engine; remeasure on Rust before planning multiplayer work.
