# Computer-player evaluation

## Separate four claims

1. Legality: accepted commands and choices satisfy the authoritative rules.
2. Completion: every supported decision can be answered without deadlock or unsafe fallback.
3. Fairness: decisions depend only on allowed observations and legitimate memory.
4. Strength: play improves against an explicit opponent/deck/ruleset distribution.

One metric cannot establish all four. Self-play win rates alone do not establish playing strength or hidden-information fairness.

## Experimental design

Freeze engine, agent, rules/card manifests, decks, player count, opponent versions, budgets and terminal-result policy. Pair deals/seeds and rotate seats/factions where legal. Keep a held-out evaluation set. Do not tune repeatedly on the same final benchmark.

In multiplayer, report ties/shared wins and winner classification. Evaluate coalition support, threat response, voting and victory denial, not only isolated attack value. Use a mixture of scripted scenarios, held-out heuristic opponents and self-play. Do not assume a two-player zero-sum utility.

Report completed/aborted/timed-out games, illegal choices per decision, fallback use, deadlocks and latency distribution in addition to outcomes. Treat invalid/timeout outcomes separately; do not silently convert them into ordinary losses or exclude them to inflate win rate.

Use paired/block-aware uncertainty estimates when making strength claims. Adjacent decisions and rotated games can be correlated. A naive binomial interval treating every decision as an independent game is misleading.

## Fairness tests

Hold the bot observation and agent seed fixed while changing unavailable true hidden state. The decision process must not receive or inspect that state. When legitimate observations differ, a changed decision may be correct. Test prediction/search inputs as well as the public adapter.

Test inference memory after reveals/shuffles, stale requests, timeout fallback at every mandatory choice, resumption after restart and simulation-state aliasing. Benchmark with recorded decisions so a discovered failure is reproducible without a remote model service.

## Optional result utility

Run `scripts/summarize_results.py results.jsonl` for descriptive outcome/fault/latency aggregation. Read the script's schema and limits. It validates input and does not test fairness, supply confidence intervals or certify strategic strength.
