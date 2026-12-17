---
name: b5-computer-player-engineer
description: "Design, implement, train and evaluate computer-controlled Babylon 5 CCG players. Use for seat-controller interfaces, bot legality, hidden-information fairness, heuristic play, turn planning, information-set search, multiplayer politics, budgets, training, benchmarks, profiled match evaluations and timeout investigations."
---

# B5 computer-player engineer

Read [the project contract](references/project-contract.md), [the controller contract](references/controller-contract.md) and [the evaluation protocol](references/evaluation-protocol.md). Then read the existing runtime before changing it: `docs/computer-player-foundation.md`, `docs/computer-player-runtime.md`, `docs/computer-player-training.md` and `docs/computer-player-diagnosis.md`. Do not expand an unrelated task into bot work.

## Share the real decision protocol

Implement a controller adapter for a seat, not another rules engine. Feed a seat-specific observation, authorized visible history, legal decision schema, decision/version ID, rules manifest and budget. Return a semantic action or choice through the same validator as a human. Never mutate MatchState or call privileged effect functions.

Cover setup/deck constraints, opening selections, declarations, ordinary actions, target/ability/payment selections, optional reveals, votes, bids, aftermaths, conflict order, searches, discards and all new nested choice types. A bot supporting only Action Round will deadlock. Declare unsupported rulesets/choice schemas before a match starts.

## Enforce an information boundary

Never provide real opponent hands, future draw order, private random seeds, hidden continuations or actual unrevealed defenses to the decision process. Do not pass full state behind a nominal read-only interface. Separate worker/process capabilities and typed observations; compare indistinguishable hidden-state scenarios to detect accidental access.

Permit memory of legitimately observed information with its provenance. Sample plausible hidden states from those observations for search, not the actual secret state. Prevent strategy fusion: simulations cannot choose future moves using information the simulated seat would not possess at that decision. Model public/private reveals and observation updates along the rollout.

Use the selected rules implementation to simulate; do not reproduce card effects in heuristic code. Keep simulation RNG and speculative state distinct from the authoritative match. Clones must not share mutable marks, attachments, pending choices or counters.

## Build incrementally

Start with deterministic scripted controllers and legal-random smoke players. Then add understandable heuristics for economy, tempo, Inner Circle readiness, conflict outcomes, threats, power and victory opportunities using curated supported decks. Improve tactics with bounded search/information sets only after baseline legality and complete-choice coverage work.

Treat the game as multiplayer and generally non-zero-sum. Evaluate support, coalition incentives, retaliation, votes and denial of another player's victory. Do not select every action using only own immediate power or a two-player minimax score. Keep nonbinding proposals distinct from game effects if table-talk features exist.

Support difficulty through budget, policy sophistication or disclosed deck selection, not secret privileged vision. Do not require an LLM/API connection for normal local heuristic play; if later adding one, make privacy, latency, legality and offline fallback explicit.

## Bound and evaluate

Run search asynchronously outside match locks, with abortable deadlines and deterministic node caps for tests. Revalidate after response; discard stale decisions. A fallback may pass only where passing is legal and choose mandatory options through a defined legal policy. Faults must not create illegal surrender or silently skip triggers.

Benchmark paired seeds across seats, factions/decks, player counts and supported rulesets. Separate win rate from illegal-choice rate, completion/deadlock rate, timeout rate and decision latency. Report uncertainty and draw/abandonment handling. Evaluate against held-out scenarios/opponents, not only self-play or tuned deck matchups.

Use the Rust harnesses: `crates/b5-player/src/bin/selfplay.rs` plays and records games, `tools/measure/player-match.mjs` plays two versions against each other, and `tools/measure/deck-wins.mjs` keeps the deck record (read each one's options first). The `smoke:computer`, `benchmark:computer`, `profile:computer` and `diagnose:computer` scripts run the frozen TypeScript player and cannot judge a Rust change. Follow `AGENTS.md` for every match evaluation: keep profiling on, freeze the runtime with `freezeComputerRun`, make candidate changes only in an `npm run experiment:workspace` copy, run timing comparisons sequentially, use a fresh results directory per run, and report missing or partial profiles (a timed-out worker may keep only its last checkpoint).

Persist accepted decisions so replay does not rerun the AI. Retain only authorized memory and agent version/configuration for restart. Report behavioral limitations honestly: legal play does not prove strategic strength.

Use [the result utility](scripts/summarize_results.py) for validated descriptive JSONL summaries: `python3 .cursor/skills/b5-computer-player-engineer/scripts/summarize_results.py results.jsonl`. Read its input schema and reported limits; it is not a strength/fairness test.
