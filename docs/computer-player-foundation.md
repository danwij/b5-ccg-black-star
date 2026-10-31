# Computer-player foundation

This is a headless controller and validation harness with a first deterministic heuristic policy. It is not yet a lobby feature or a calibrated difficulty level.

## Run

For decision traces and the first stall investigation, see [the diagnostic report](computer-player-diagnosis.md). Run `npm run diagnose:computer -- 7 200` to write a reproducible JSON trace without changing the policy.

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

## Heuristic policy

Version 0.2.0 corrects the use of resolved totals during the Action Round. The engine now supplies optional `currentStrength` with current-phase support, opposition, required reward margin and a declared bonus margin. The authoritative resolver and projection share one pure strength calculation; projection does not resolve the conflict, grant rewards, rotate cards or change match state.

The field is explicitly not a final-resolution prediction: future actions, hidden responses and resolution-only modifiers can change the result. It is withheld for hidden, multiside and non-initiated conflicts, and conservatively whenever concealed in-play sources are present. The player does not substitute stored resolved totals when this estimate is absent. More complete information-set planning remains future work.

The support policy now aims for the required margin, considers a reachable bonus margin, and prefers contributions closer to the deficit. Once the margin is reached it preserves remaining readiness. Agenda support uses the same current estimate. This also avoids rotating characters merely because the stored result fields still contain zero.

Validation: 272 targeted tests passed (20 heuristic/forecast tests and 252 affected controller, setup, politics, conflict and Human-card regressions); TypeScript checking passed. Tests cover no projection side effects, changing neutralization, resolution-only doubling, concealed-state invariance, conservative unavailable estimates, stopping with stale stored totals and continuing toward a reachable bonus margin.

Matched bounded diagnostics against the same passive opponent: seed 7 at 200 decisions improves from influence/power 12/12 at turn 19 to 15/17 at turn 20; support actions fall from 12 to 3. Seed 11 at 120 decisions improves from 11/12 to 13/15, both at turn 12. Both new runs have zero rejected commands. These fixed-budget runs end at different within-turn points and are not matched settled positions or a competitive win-rate estimate. Original traces remain alongside `seed-7-v020.json` and `seed-11-v020.json` in `tools/import/out/computer-diagnostics/`. In the identical seed-7 turn-16 Affirmation of Power conflict, agenda support plus two characters now produces 10 support against zero opposition and receives the bonus reward; the old policy used five characters and finished at 23 support.

Extended seed-7 validation (`seed-7-v020-long.json`, limit 400) finished after 280 accepted decisions on turn 28. The authoritative engine awarded Human a `major-margin` victory at 20 power versus Narn's 7, with neither faction eliminated. Extended seed 11 (`seed-11-v020-long.json`, limit 400) also finished normally: 308 accepted decisions, turn 32, Human `major-margin` victory at 21 power versus 6. Neither faction was eliminated. Both extended runs had zero rejected commands. These demonstrate two complete normal-rule wins against the passive fixture; they are not a competitive-strength or statistical consistency claim.

### Initial policy 0.1.0

`HeuristicAgent` accepts only public card definitions and the ordinary seat decision input. It does not receive an engine, opponents' hands or deck order. It uses generic card types, visible abilities and compiled behavior metadata, not a list of card names or a script for the Human deck. `rank(input)` returns deterministic option scores and short reasons; these are strategic preferences, not engine forecasts.

The baseline prioritizes permanent influence growth, affordable character recruitment, an ordinary agenda, conservative promotion, damaged-character recovery and support for its own conflicts. It recognizes direct influence rewards, racial treaties, outcome-exchange conflicts and conditional council-vote rewards. It can oppose a near-victory rival and prefers retaining ready characters once a conflict is ahead. Temporary power is saved for a plausible visible Standard or margin-based Major finish. It accounts for the Shadow War and known agenda blocks when assessing that finish, but does not adjudicate victory itself.

Card purchases stop with a large hand or small deck reserve. Duplicate non-event cards can be cycled. Faction sponsorship is preferred to rotating a character, and an established agenda is not speculatively replaced. Unmodeled optional actions use the pass policy; mandatory choices retain the controller's legal-cardinality fallback. This does not certify every combination offered by the engine.

Known limitations: printed costs are estimates rather than full dynamic cost forecasts; no search, hidden-card inference, combination planning, detailed attack evaluation, negotiation or dedicated Major Agenda planning exists yet. The vote preference is contextual and simple, not a political model. Public power and conflict totals are used as heuristics without predicting future enemy actions. No Easy/Medium/Hard strength claim is made.

Verification of the heuristic addition: 39 tests passed across heuristic, controller, curated setup and politics suites; TypeScript checking passed. Tests include affordability preference, readiness preservation, Shadow War constraints, temporary power timing, treaty recognition, deck-reserve conservation, opponent-threat response, hidden-hand invariance and actual influence growth through engine commands.

Seed 7 completed 200 accepted heuristic decisions through turn 19, with Human influence/power 12/12 versus the passive Narn fixture's 5/5. The run ended at its decision limit, with no winner. Seed 11 also completed 120 accepted decisions through turn 12, including votes, reaching Human influence/power 11/12 versus 6/6. Neither bounded run finished the match. This is reproducibility and progress evidence only, not a win-rate or skill benchmark.

Next: improve complete-game tactical play and evaluate held-out seeds, seats and decks before calibrating difficulty. Browser/lobby integration, worker isolation, saved-policy recovery and search remain separate milestones.


### Active-opponent evaluation

The smoke harness now accepts an independent opponent policy (`pass`, `random`, or `heuristic`); existing calls still default to a passive opponent. Both agents use their own seat observations and submit ordinary commands. The diagnostics harness supports passive or heuristic opposition, records opponent type/version and per-seat accepted/rejected command counts, and captures source provenance before play. Detailed option traces remain Human-seat-private, not an omniscient opponent-hand trace.

Reproduce active play with `npm run smoke:computer -- 7 400 heuristic heuristic`, or retain a diagnostic artifact with `npm run diagnose:computer -- 7 400 tools/import/out/computer-diagnostics/seed-7-active.json heuristic`.

Heuristic 0.2.0 against the active synthetic Phase-2 Narn deck completed both exploratory matches without rejected commands:

- Seed 7: 287 accepted decisions, turn 28, Human Standard Victory at 20 power versus Narn's 13.
- Seed 11: 232 accepted decisions, turn 23, Human Standard Victory at 20 power versus Narn's 13.
- Fresh seed 19: 120 accepted decisions (59 Human, 61 Narn), turn 12, Human influence/power 15/17 versus Narn 13/13. Decision-limit stop, no winner, zero rejected commands for either seat.

The two completed artifacts were generated before the additional per-seat counters were added; their successful runner results account for accepted decisions and any command rejection would have stopped the run. Seed 19 includes the expanded metadata. All three traces are in `tools/import/out/computer-diagnostics/` with `-active.json` filenames.

Validation: 10 smoke/diagnostic tests passed and TypeScript checking passed. Tests compare traced and untraced seeded matches against both policies, verify active opponent development, reconcile per-seat command counts, and reject unknown policies.

These runs establish completion against an active fixture, not balanced-deck strength or calibrated difficulty. Seats have not been rotated and the synthetic Narn deck is not a competitive curated deck. Remaining investigation candidates include ignored Popular Support and character activations: seed 11 ignored Popular Support on 31 passing decisions and had seven sampled turns without a new influence/power high. These counts do not prove an available winning combination. Next tactical work should add focused scenarios for useful targeted enhancements and character abilities before changing their action scores.


### Temporary ability boosts (policy 0.3.0)

The heuristic now recognizes simple positive, end-of-turn character ability events through compiled behavior metadata. It uses a boost only when a legal ready character can close an observed own-conflict winning deficit or reach an achievable bonus reward margin. Target marks contribute to the estimate, including Popular Support's Destiny scaling. It retains the event when ordinary strength already suffices, the bonus remains out of reach, or the engine withholds current conflict strength. This is a local heuristic estimate, not simulation of future responses or all ability modifiers.

`ChoiceOption.targetRefs` supplies optional public, affordable target references for simple character events. The preview and ordinary event execution share the engine's target-filtering helper. `LegalDecisionDescription.sourceRef` identifies the event during its target choice for the chooser only. The policy selects an offered friendly target using this context; it does not parse labels, inspect private continuations, or retain a target plan outside the match. Missing metadata leaves existing conservative fallback behavior intact.

Nine new scenarios cover real event play, mark scaling, actual support after the boost, target selection across snapshot restore, unavailable/insufficient/unnecessary boosts, enemy and rotated targets, bonus thresholds, and hidden-hand/deck-order invariance. Existing heuristic/combat tests and 339 controller, event, Human-card, forecast and harness regressions passed (387 distinct tests in total). Character activations, assistant planning, complex effects, participant boosts after commitment, and multi-action combinations remain outside this increment.


TypeScript checking and `git diff --check` passed. The final-policy seed-19 active run (`seed-19-active-v030-final.json`) reached its 120-decision limit on turn 12 with no rejections: Human 15 influence/17 power, Narn 13/13, no winner. It used no boost and matches the 0.2.0 bounded result. Preliminary `-v030.json` artifacts precede the added bonus-margin preference; use `-v030-final.json` artifacts for the final policy and compare their captured source hashes.


The final-policy seed-11 active run (`seed-11-active-v030-final.json`) completed on turn 21 after 219 accepted decisions (105 Human, 114 Narn), with zero rejections. Human won by Standard Victory at 20 power versus Narn's 13. Popular Support was selected on turn 8. The same seeded 0.2.0 matchup finished on turn 23 after 232 decisions. This is an improvement in one exploratory seeded matchup against a synthetic opponent, not a general win-rate or difficulty calibration claim.


### Assistant planning (policy 0.4.0)

The player compares direct conflict participation with the engine-provided ambassador ability bonus. It assists only when the bonus exceeds the assistant's available direct contribution and lets a ready, legally participating ambassador reach a visible winning or bonus reward margin. It preserves direct participation when assistance offers no strength advantage. This increment models native assistant actions, including improved assistants; arbitrary character activations remain unmodeled.

For recruitment, structured sponsorship quotes replace printed-price estimates where available. The player uses an assistant discount when it lowers the cheapest offered price of a useful, currently affordable character, provided neither assistant nor ambassador is needed for an unresolved own conflict. It subsequently chooses the cheapest offered sponsor and favors faction sponsorship on equal prices. The engine now retains a sponsor choice when an ambassador discount beats faction sponsorship; previously automatic faction sponsorship could bypass that saving. Discount previews use the same cost calculator as payment, and ability previews share the assistant execution helper. No privileged state enters the policy.

The previews deliberately cover already-offered recruits. The player does not yet search discount chains to unlock an unaffordable card, predict future opposing responses, boost already-committed ambassadors, or plan sustained assistance across turns. The new choice metadata is additive; missing previews retain the earlier conservative behavior.

Validation: 367 distinct tests passed across assistant, home-assistant, command-support, agenda-economy, ability-state, heuristic and harness suites. Seven focused tests cover Susan's discount through actual recruitment/payment, cheaper ambassador versus faction sponsorship, snapshot recovery, direct participation, improved ability assistance, no useful saving, conflict readiness, equal-cost sponsors, and hidden-state invariance. TypeScript checking passed after extracting the sponsor options into an explicitly typed local array to avoid an internal compiler error; no compiler dependency was changed.

Seed 19 (`seed-19-active-v040.json`) accepted all 120 decisions with no rejections, stopping on turn 11 at Human influence/power 15/16 versus Narn 13/13, with no winner. Susan used the discount on turns 10 and 11. The earlier policy reached turn 12 within this decision budget; assistance adds actions, so these are not matched settled positions or evidence of a strength regression.


Seed 11 (`seed-11-active-v040.json`) finished normally on turn 21 with Human Standard Victory, 20 power versus Narn's 13. All 229 decisions were accepted (109 Human, 120 Narn). Susan's six discount actions were each followed by recruitment on the next Human action. The previous 0.3.0 policy also won on turn 21, in 219 decisions: this run verifies useful assistant sequences and completion, not a faster victory. Benchmark artifacts capture the equivalent gameplay implementation before the type-only sponsor-options extraction.


Seed 7 (`seed-7-active-v040.json`) also finished normally: turn 28, Human Standard Victory at 20 power versus Narn's 13, 293 accepted decisions (136 Human, 157 Narn), six Human assistant actions and zero rejections. The earlier 0.2.0 active run finished on the same turn in 287 decisions; this is a completion check, not an isolated comparison against 0.3.0. Both full runs still use the synthetic Narn fixture in fixed seats. A second fully supported curated deck and seat rotation remain necessary before difficulty calibration.


### Curated opponent and seat rotation

The harness accepts `ComputerMatchOptions.opponentDeckId` and `reverseSeats`. It resolves every printing and submits both unchanged deck lists through normal validation and opening selection. Required rule packages and faction designations come from the saved lists; an unsupported printing stops setup. Specialized secondary-ambassador/conversion setup is rejected explicitly rather than guessed.

The second supported curated list is `human-home-politics`, enabled by completing Clark (`owner:1692`); see `docs/clark-home-ambassador.md`. Neither list was edited or padded. The benchmark matches Human Diplomacy against Human Home Politics, both using heuristic 0.4.0. Reverse mode reverses the actual faction seating order, preserving normal initiative rules. The legacy seat identifier `narn` refers to the opponent slot; its race is Human and its designation is Home Faction in this matchup. Artifact `decks`, faction display names and `seatOrder` identify the configuration.

Reproduce a paired run with `npm run diagnose:computer -- 23 400 tools/import/out/computer-diagnostics/curated-23-forward.json heuristic human-home-politics forward` and the same command with `curated-23-reverse.json` and `reverse`. This rotates seating, not policy identity or deck composition. A shared seed does not imply identical shuffled deals after every seating-dependent rule; these are paired seeded configurations, not proof of equal opening hands.

Validation before concurrent unrelated rules work: 96 distinct targeted tests passed, including the selected Clark matrix cases, four focused setup/gate tests, smoke/diagnostic regressions, and politics/Home Council regressions. TypeScript checking passed. Other card work began editing shared rules during subsequent runs; compare artifact source hashes before grouping results and do not treat source-mismatched launches as a single benchmark.


Controlled paired result: `npm run benchmark:computer -- 37 120 human-home-politics` uses one process and sequential games to keep the loaded engine, policy and catalog constant without charging one game's work against the other agent's deadline. `paired-37.json` records both faction orders. Each game reached turn 13 after 120 accepted decisions (60 per controller), zero rejected commands, and no winner. Human Diplomacy had influence/power 10/11; Human Home Politics had 12/12 in both orders. Normal initiative remained in force. Disk source hashes differed between games because concurrent work continued, so the artifact explicitly distinguishes loaded runtime consistency from its per-game disk provenance snapshots. This is bounded legality/completion evidence, not a full-game or strength result.

The original seed-23 400-decision launches in each order were manually interrupted after prolonged execution without progress output. They produced no settled result or recoverable accepted-decision count. `curated-aborted-runs.json` records both as aborted, never losses/draws/command rejections. It also records the excluded seed-29 reverse launch that failed before play due to a transient syntax error in concurrent work, which that task subsequently corrected. The separately completed seed-29 forward (200 decisions), seed-29 reverse probe (100), and seed-31 progress probe (100) are exploratory runs with differing budgets/source snapshots; they are not grouped as matched comparisons. CLI diagnostics now report progress every 25 accepted decisions. Next: investigate long-run completion/runtime with checkpoints or a process watchdog before increasing the curated benchmark budget or calibrating difficulty.

Final focused rerun: all 14 Clark/setup, smoke and diagnostic tests passed against the later shared workspace. The latest workspace-wide typecheck reported three errors in the concurrently authored `phase4-near-ready-decks-five.test.ts` (missing `Engine.pay`, invalid phase `aftermath`, and missing `Engine.playAftermath`); these are outside this change. The earlier typecheck before that file was added passed. No full-suite or current workspace-wide green claim is made.


### Runtime investigation follow-up

See `docs/computer-player-runtime.md`. The controller transport now uses one full projection per decision instead of three, with equivalent inputs, event memory, state and stale-answer checks. A measured seed-23 checkpoint improved from 87.7 to 32.3 seconds. A process watchdog and per-command timing journal retain evidence on interruption. The extended optimized run accepted 455 commands through turn 47 without rejection before its six-minute runtime budget; it did not finish the match. Late-game projection cost and hand/draw-policy limitations remain separate follow-up work.

The subsequent projection-scoped blanking cache preserves complete recipient views and drops all derived results after each synchronous read. A fixed turn-37 snapshot benchmark measured a 6.2x median projection speedup. The previously timed-out seed-23 forward curated game now finishes with unchanged heuristic 0.4.0: Human Diplomacy wins Standard on turn 48, 479 accepted commands and no rejections. All 455 earlier accepted commands match; the same 450-command checkpoint fell from 350.9 to 126.5 seconds. See the runtime report and `projection-replay-comparison.json` for scope, timing caveats and reproducible evidence. Focused validation now passes 359 tests and typecheck.

Reversed faction order at seed 23 also completed with the same turn-48 Standard winner and 479 accepted commands, zero rejections (130.15 seconds). The two runs are completion evidence for one paired seed, not difficulty calibration; see `projection-curated-pair.json`.

### Broader curated completion baseline

After runtime commit `a847483`, the new sequential suite evaluated seeds 37 and 41 in both faction orders under unchanged heuristic 0.4.0. All four games finished, with 1,580 accepted commands and zero rejections/timeouts. Human Diplomacy won via Babylon 5 on turn 51 for seed 37 and Standard on turn 27 for seed 41. Source hashes matched across runs. This is two paired seeds for one matchup, not difficulty calibration. The runner retains separate terminal/fault statuses and per-game evidence; reproduce with `npm run benchmark:computer:suite -- 37,41 800 180 tools/import/out/computer-diagnostics/suite-37-41`. See the runtime report for timing, fallback and strategic-observation limits. The next policy experiment can compare hand-value-aware purchasing against this frozen baseline, keeping evaluation seeds separate from tuning.

### Military heuristic 0.5.0

Fleet recruitment now uses visible military plans (a held military conflict or an initiated own military conflict) to develop up to three non-neutralized fleets, rather than always stopping at one. It scores Military, the cheapest offered sponsorship quote and diminishing returns from existing fleets. Without a visible military plan it retains the one-fleet defensive preference. Preserving a visible winning lead still takes precedence.

A conservative attack preference considers only offered fleet-versus-fleet attacks in visible initiated conflicts: an own conflict below its required margin, or a conflict initiated by a rival near victory. The attacker must have at least twice the target's visible Military (and positive strength). Useful support takes priority. Hidden targets, character combat and special/outside attacks remain unsupported. This is a public-strength heuristic, not a prediction of damage, retaliation, modifiers or neutralization; the authoritative engine still decides legality and combat outcomes. No deck-specific script or private-state access was added.

Diagnostics now retain compact tactical choices for both seats, including offered fleet recruitment/attack scores and selected options. Each row is computed only from that seat's authorized input. The combined diagnostic artifact is private and must never be supplied to either controller. The existing full position trace remains Human-seat-only. Traced/plain Minbari matches agree over 100 decisions, and tests cover bounded fleet expansion, winning-lead preservation, favorable/unfavorable attacks, hidden/special targets, useful-support priority and near-victory threat response.

Paired Minbari validation: `minbari-military-43.json` and `minbari-military-47.json` each ran both faction orders sequentially in one process with a 600-decision limit. All four games finished: seed 43 Standard on turn 43 (464 accepted commands per game), seed 47 major margin on turn 29 (344 per game), Human Diplomacy winning each. Total: 1,616 accepted, zero rejected. Minbari recruited three fleets in every game while Human retained one. Neither side selected an attack despite offered opportunities; attack-choice behavior is verified by focused scenarios but is not demonstrated as beneficial in these full games.

`minbari-military-summary.json` records compact outcomes and tactical counts. Loaded modules stayed fixed within each pair; seed 43's disk provenance differs due concurrent edits, whereas seed 47's matches. Different engine revisions and runtime limits from the old baseline prevent attributing completion or strength to this policy change alone. First/second games also have very different warm-process timings, so no speed claim is made. All 53 focused controller, heuristic, smoke, suite and diagnostic tests passed, and workspace typecheck passed. Remaining tactical work is to assess skipped attack opportunities with authoritative public combat previews rather than lowering safety margins solely to force attacks.

### Marginal development scoring (heuristic 0.6.0)

The provisional one/three-fleet limits are removed. Fleet count is no longer a rejection condition. Each offered recruitment receives additive factors for Military options, the gap to the strongest visible opposing fleet force, estimated marginal rewards from held/current military conflicts, supported active-agenda fleet power, influence spending and action opportunity cost. Existing offered support is included before estimating whether an additional fleet reaches a current win/bonus margin. Held conflicts use the best opportunity rather than summing mutually competing uses of one fleet. Already sufficient military strength stops earning deficit/reward credit; a sixth or later fleet can still be worthwhile against a stronger opponent.

Building influence uses its own permanent-income score minus the three-influence spending cost, and is considered only when the engine offers it. The normal build ceiling of ten remains authoritative engine behavior. Character and fleet recruitment share influence scarcity and the opportunity cost of leaving too little influence for an offered build. A sufficiently valuable conflict opportunity can outweigh building; building is not an unconditional action order. `ScoredAgentOption.factors` exposes the additive build/fleet score breakdown in diagnostics.

These are weighted preferences, not a full rules simulation. Future recruitment contribution, held-conflict eligibility/opposition and supported agenda power are estimates; modifiers, sponsorship rotation, fleet admission restrictions and opponent responses can change actual outcomes. Scores do not award influence or modify engine rules. Complex agenda replacement, major-agenda plans and other unmodeled card effects still need strategic coverage. Coefficients are provisional, not calibrated difficulty settings. Tests exercise recruitment beyond five fleets, hidden-opponent independence, reward thresholds, already-sufficient support, offered discounts, influence reserves, agenda synergy and urgent recruitment versus building.

The reward estimate also recognizes metadata for racial fleet skirmishes, unique-leading-side influence and alternate-Military verdicts; the same reward vocabulary informs declaration scoring. War-conditional agenda rewards contribute to matching held-war estimates. Durable Military option value has diminishing returns relative to visible military demand rather than a fleet-count cutoff.

Validation: all 60 focused tests passed, and typecheck passed. The final seed-47 pair (`minbari-weighted-47.json`) finished in both orders on turn 38, with 411 accepted commands per game and zero rejections; Human won by major margin. Recorded sources match within the pair. Neither player recruited a fleet in this seed under the final weights. This is a calibration limitation, not evidence that fleets are useless or that military play improved. `minbari-weighted-47-summary.json` and the detailed factor traces preserve the result. `minbari-weighted-initial-47.json` is an exploratory earlier build that exposed missing specialized reward metadata and must not be treated as the final policy result. Test scenarios establish that a sixth fleet, opposing strength, reward thresholds, agenda power and build opportunity can change scores, while full-match strategic strength remains unproven.

### Support-capacity correction (heuristic 0.6.1)

The zero-fleet seed-47 result exposed a declaration-planning bug, not evidence that a fleet-count quota was needed. The old estimate summed abilities across every ready owned card, including locations. In the diagnostic replay, Minbari retained Annex Neutral World and Border Raid while it had no fleet; after its location entered play, the 25 Military estimate caused those conflicts to be declared. Locations cannot provide support under the authoritative participation check. By the time fleet sponsorship was offered, those held reward opportunities had disappeared from the recruitment scorer.

Declaration capacity now considers ready characters and fleets only. No recruitment coefficient or fleet-count rule changed. A regression scenario proves the whole decision sequence: decline the unsupported declaration despite a 25-Military location, value recruitment for the retained conflict, then declare when a real fleet is ready. This remains an estimate, not a replacement for the engine's participation restrictions or a complete conversion/leader planner. The private before-fix diagnostic is `minbari-fleet-diagnosis-47.json`.

Validation of 0.6.1: seed 47 finished in both orders on turn 38 after 425 accepted commands per game. Both factions recruited one fleet. At turn 18, the Minbari fleet's score changed from -10 to 42.2 solely because the held conflict contributed 52.2 reward value; recorded baseline/fixed sources differ only in the policy file. Seed 53 was then evaluated without further tuning: both orders finished on turn 43 (438/445 accepted commands), with both factions recruiting two fleets in each game. Human won Standard in all four games. Total: 1,733 accepted commands, zero rejections, matching recorded sources within each pair. No fleet quota or recruitment-weight increase was introduced.

All 61 focused tests and typecheck passed. `minbari-support-fix-summary.json` records tactical selections and their factor breakdowns. The per-Human `minbari-support-fix-human-results.jsonl` was validated with the skill's result utility; it has no per-decision latency samples, and its fallback counts include intentional passes. This is two paired seeds for one matchup, not a strength/difficulty calibration. Broader declaration eligibility, converted participation and tactical combat forecasts remain future work.
