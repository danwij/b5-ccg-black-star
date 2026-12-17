---
name: b5-game-heuristics
description: "Make the Babylon 5 CCG computer player a stronger opponent. Use whenever the question is how well the bot plays rather than whether it plays legally: valuing positions, scoring or ranking options, turn planning, tempo and economy, conflict commitment, hold-versus-play, threat assessment, multiplayer politics, search and rollouts, weight tuning, diagnosing passive, stalled or foolish play, and judging whether a change really made it stronger. Also use when borrowing strategy or game-AI ideas from other competitive games (Magic, poker, chess and Go engines, Diplomacy)."
---

# B5 game heuristics

The computer player is young: it plays legally and finishes games, but it is not yet a good opponent. This skill is about closing that gap: what the player should want, how to find out where it is wrong, and how to prove a change made it stronger.

`b5-computer-player-engineer` owns the controller contract, the information boundary and the evaluation protocol. Follow it for those; this skill does not relax any of it. Read [the project contract](references/project-contract.md) first.

Then read [what this project has already learned](references/lessons-from-this-game.md) before proposing a change: several obvious ideas have been tried and measured. Read [insights from other competitive games](references/competitive-game-insights.md) when designing something new or when a problem has no local precedent.

The player lives in `crates/b5-kernel/src/agent/heuristic/` (option scoring) and `crates/b5-kernel/src/engine/planner.rs` (turn search). The TypeScript engine is frozen; change only Rust. Read [how the player thinks today](references/current-player.md) before changing either.

## Start from a bad decision, not from an idea

Strength comes from removing the worst decisions, and the worst decisions are found in games, not in theory. Work in this loop:

1. **Find a decision** in a self-play or diagnostic trace that a competent human would not have made. Plateaus (several turns with no new high in influence or power), repeated passes with resources unspent, and conflicts never declared are the richest places to look.
2. **Name the cause.** Almost every bad decision is one of these, and each has a different fix:
   - *Misinformed*: the score read a field that does not mean what the code assumed.
   - *Blind*: the option was offered but has no scoring, so it lost to passing.
   - *Misvalued*: the option is scored, in the wrong amount relative to its alternatives.
   - *Myopic*: the option only pays off as part of a sequence the scorer cannot see.
   - *Outpaced*: the play was reasonable and the deck simply loses that matchup.
3. **Fix the shared thing.** Prefer correcting a valuation every card of that kind uses over adding a branch for one card.
4. **Measure** as described under "Prove it got stronger".

In this project's history the causes paid off in roughly that order: fixing misinformation and blindness produced the largest measured gains, and they are also the cheapest. Check for them before reaching for search or learning. Do not "fix" an outpaced deck in the player.

## What a score has to mean

A ranking is only as good as the comparability of its numbers. Hold every score to these properties:

- **One currency.** Every option's score is its expected change in the seat's winning chances relative to passing, in the same unit across option families. Passing is zero. If conflict wins are in one scale and purchases in another, the planner's choices between them are noise.
- **Marginal, not absolute.** Value the difference an action makes now: the fifth supporter in a conflict already won is worth nothing; the second copy of a passive effect is worth nothing. Flat per-type bonuses are the usual source of pointless repetition.
- **Opportunity cost is part of the price.** Influence, ready characters and the action itself are shared by every alternative. Alternatives compete for them; their benefits do not add up.
- **Ask the engine, do not imitate it.** Preview an action by executing it natively in the redacted reconstruction and measuring what changed. Re-deriving a card's effect in heuristic code drifts from the rules and breaks on the next erratum.
- **Unmodeled is a label, not a low score.** Keep unmodeled options explicitly labeled, and count how often each is offered and declined. A frequently declined unmodeled option is the next piece of work.
- **No card names.** Derive value from card type, visible abilities and compiled behavior metadata so it holds for every deck.

## The strategic ideas a strong player encodes

These are the concepts the scoring should come to express. Each is explained, with its origin, in the insights reference.

- **The clock.** Estimate, for every seat, how many turns until it can win (R1 "Victory": a Standard Victory needs 20 Power and more than any other player; a Major Victory needs a 10 Power margin). Most other judgments depend on whose clock is shorter.
- **Development versus conversion.** Influence rating is both the economy and Power, so early growth compounds. Value permanent growth highly when clocks are long, and value immediate Power and denial when any clock is short.
- **Readiness is a resource.** Rotating a card spends it for the turn. Commit up to the margin a conflict rewards, then stop; count what must stay ready to answer rivals.
- **Hold or play.** A card in hand keeps its options; a card played early can be answered. Temporary Power belongs to the turn it wins the game.
- **Know your role.** In any matchup one side is ahead on the clock and should be pressing; the other must disrupt or out-race. A player that misreads its role plays reasonable moves and loses.
- **Risk follows standing.** Ahead, prefer the line with less variance. Behind, prefer the line that wins if things go right, even if it loses faster when they do not.
- **Threat is about who can win, not who hurt you.** In multiplayer, oppose the seat closest to winning, weigh whether someone else will pay the cost of stopping it, and never hand a third player the game while punishing a second.
- **Hidden cards are a range.** Reason about what a rival could plausibly hold from public information. The real hand is never an input.

## Choose the lightest technique that can express the fix

Climb this ladder one rung at a time, and only when a trace shows the rung below cannot express what is needed:

1. Static scoring of the offered option from the observation.
2. Native preview of one action and its immediate choices.
3. Turn planning: search over the seat's own action sequence this turn.
4. Sampled-world rollouts: sample hidden states consistent with the observation, play each candidate out, average.
5. Distil the rollout's preferences into a fast model, then repeat with the better player as the rollout policy.

Each rung costs decision time and makes identical seeds diverge, which makes measurement harder. The gate between 4 and 5 is fixed: search must beat the heuristic with its interval clear of zero before anything learns from it. A model trained on the heuristic's own play can at best re-rank the heuristic.

Difficulty levels come from budget (worlds sampled, playouts, plan depth), never from extra information.

## Prove it got stronger

A change that looks smarter is a hypothesis. Evidence, in increasing weight:

- **A case file** in `packages/rules-fixtures/cases` pinning the specific decision, with the expected choice argued from the rules and the position, never copied from what the player returns. This guards the fix; it is not a strength claim.
- **Behavior counts** over a fixed game set (how often a conflict is declared, how many unmodeled offers are declined). These show the change did what was intended.
- **Replayed choices**: play recorded games again and count where the changed player would choose differently. This shows the reach of a change on identical boards, in minutes. It does not show strength.
- **Paired matches**: same seeds, decks and seats for candidate and previous player, every ordered deck pair, both seats. Report the score with its interval; 0.5 is equal. 94 setups played from both seats gave about ±0.04 (see Measurement in the lessons for the older, differently scaled figures).

Decks decide most results. Read every win rate beside the deck record, and state which decks gained: a change that helps one faction and hurts another is a matchup shift, not strength. Compare only runs with the same settings (the preview-free training mode decides differently). Once held-out seeds have guided a decision they are training seeds; reserve fresh ones for the final claim.

Run strength matches with the Rust player: build `selfplay` from each version (`cargo build --locked --release --manifest-path crates/b5-kernel/Cargo.toml --bin selfplay`), copy the two programs aside, and run `node tools/measure/player-match.mjs <old> <new> <run-dir> <out-dir> [parallel] [setups]`. To compare values only, use one build with `--new-settings <file>`. Its first lines explain the folders. Do not use `smoke:computer`, `diagnose:computer`, `profile:computer` or the `benchmark:computer` commands: they run the frozen TypeScript player and cannot see a Rust change. Follow the `AGENTS.md` rules for profiling, frozen runtimes, sequential timing runs and fresh results directories; `player-match.mjs` takes no profile, so say so in the report. Read `crates/b5-kernel/src/bin/selfplay.rs` and `docs/computer-player-training.md` for current options before starting a batch.

## Report

State the decision that was wrong and its cause, what changed in shared terms, the measured result with its interval and sample, which decks moved, the decision-time cost, and what remains unmodeled. Add a dated entry to the lessons reference when a result, positive or negative, would change what the next person tries. Say plainly when a change is untested for strength.
