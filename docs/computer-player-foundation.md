# Computer-player foundation

This is a headless controller and validation harness with a first deterministic heuristic policy. It is not yet a lobby feature or a calibrated difficulty level.

## Run

`npm run smoke:computer -- 7 150 random`

Arguments are match seed, maximum accepted decisions, and Human policy (`pass`, `random` or `heuristic`). Use `npm run smoke:computer -- 7 200 heuristic` for the new policy. The Human seat uses the unchanged 60-card `human-diplomacy` list and its prescribed opening from `tools/default-decks/seed.json`. Exact owner-printing aliases resolve to enabled published definitions. Unsupported printings fail preflight rather than being replaced. Setup uses normal acknowledge, submitDeck and selectOpening commands; opening instance IDs come from the owning seat's projection.

The opponent is explicitly a synthetic Phase-2 Narn test deck with a pass policy. This is not a strength benchmark, a balanced matchup, or certification of the other saved decks. The random policy samples offered choices without strategic scoring.

The report distinguishes a finished match, a decision limit and no pending decision. It counts accepted decisions and observed decision kinds. A limit is not a completed game. Errors include the decision step, seat, kind and submitted selection for reproduction. No files, saved matches or deck databases are changed by this command.

## Controller boundary

- Policies receive a cloned seat-authorized observation, visible remembered log, decision schema and budget. No authoritative state or match RNG is passed to them.
- Pass and scripted policies honor minimum selection counts, optional empty subsets and multi-card choices. Random choices are without replacement, using a separate seeded RNG; scripted arrays retain selection order.
- The adapter binds commands to the real match, checks selection membership/cardinality/uniqueness, rejects stale results and uses ordinary engine validation. It never changes game state directly or skips mandatory choices.
- `deadlineMs` is a per-decision duration. An asynchronous timeout fails the run without submitting a fallback. Synchronous overruns are detected after return; this in-process harness cannot preempt an infinite synchronous loop. A worker/process with cancellation is required before hosting untrusted or expensive search policies.
- Accepted commands use the existing engine command/event recording. Reports describe this run only; they do not persist policy RNG or memory across restarts. Production scheduling, recovery and lobby seat configuration remain future work.

## Findings fixed

The smoke run exposed two overinclusive menus. Reversal events were offered even without an eligible reversal target, and faction-target conflicts such as Alliance were offered without an eligible faction. Menu generation now checks the existing execution predicates. Regression tests demonstrated both failures before the corrections; no new card rule interpretation was introduced.

Randomizing the broader synthetic opponent also exposed offers rejected for missing ISA or insufficient influence. The shipped harness deliberately keeps its Phase-2 opponent passive and limits random exploration to the completed Human deck. Broader offered-action certification remains separate work; the harness fails loudly on such rejections rather than hiding them through retries.

## Verification

- 175 distinct tests passed across nine controller, setup, core, politics, published-card, Human-completion and conflict-entry test files.
- TypeScript checking passes.
- Seed 7 with 150 random Human decisions reached turn 15, with no rejected commands. Observed kinds: action, discard, buy, response, declare, sustain and aftermath. This samples paths; it does not cover every card combination or prove playing strength.
- Controller tests cover multiple/zero selections, ordered scripts, reproducibility, stale responses, asynchronous deadlines, invalid responses, input-mutation isolation, indistinguishable hidden-hand states and a mandatory victory checkpoint.

## Heuristic policy 0.1.0

`HeuristicAgent` accepts only public card definitions and the ordinary seat decision input. It does not receive an engine, opponents' hands or deck order. It uses generic card types, visible abilities and compiled behavior metadata, not a list of card names or a script for the Human deck. `rank(input)` returns deterministic option scores and short reasons; these are strategic preferences, not engine forecasts.

The baseline prioritizes permanent influence growth, affordable character recruitment, an ordinary agenda, conservative promotion, damaged-character recovery and support for its own conflicts. It recognizes direct influence rewards, racial treaties, outcome-exchange conflicts and conditional council-vote rewards. It can oppose a near-victory rival and prefers retaining ready characters once a conflict is ahead. Temporary power is saved for a plausible visible Standard or margin-based Major finish. It accounts for the Shadow War and known agenda blocks when assessing that finish, but does not adjudicate victory itself.

Card purchases stop with a large hand or small deck reserve. Duplicate non-event cards can be cycled. Faction sponsorship is preferred to rotating a character, and an established agenda is not speculatively replaced. Unmodeled optional actions use the pass policy; mandatory choices retain the controller's legal-cardinality fallback. This does not certify every combination offered by the engine.

Known limitations: printed costs are estimates rather than full dynamic cost forecasts; no search, hidden-card inference, combination planning, detailed attack evaluation, negotiation or dedicated Major Agenda planning exists yet. The vote preference is contextual and simple, not a political model. Public power and conflict totals are used as heuristics without predicting future enemy actions. No Easy/Medium/Hard strength claim is made.

Verification of the heuristic addition: 39 tests passed across heuristic, controller, curated setup and politics suites; TypeScript checking passed. Tests include affordability preference, readiness preservation, Shadow War constraints, temporary power timing, treaty recognition, deck-reserve conservation, opponent-threat response, hidden-hand invariance and actual influence growth through engine commands.

Seed 7 completed 200 accepted heuristic decisions through turn 19, with Human influence/power 12/12 versus the passive Narn fixture's 5/5. The run ended at its decision limit, with no winner. Seed 11 also completed 120 accepted decisions through turn 12, including votes, reaching Human influence/power 11/12 versus 6/6. Neither bounded run finished the match. This is reproducibility and progress evidence only, not a win-rate or skill benchmark.

Next: improve complete-game tactical play and evaluate held-out seeds, seats and decks before calibrating difficulty. Browser/lobby integration, worker isolation, saved-policy recovery and search remain separate milestones.
