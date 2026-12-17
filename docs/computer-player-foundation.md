# Computer-player foundation

> **Measuring today's player:** the `smoke:computer`, `diagnose:computer`, `profile:computer` and `benchmark:computer` commands below run the frozen TypeScript player, so they cannot show a change to the Rust player. Use `crates/b5-player/src/bin/selfplay.rs` to play games and `tools/measure/player-match.mjs` to play two versions against each other.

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

### Expanded curated deck coverage

The benchmark adapter now supplies the Coalition secondary ambassador through the existing `selectOpening` command. The engine puts the primary ambassador in the Inner Circle and the secondary in the opening hand alongside the three saved opening cards. Both decks still pass normal validation; no substitutions, setup state mutations or rule changes are used. Conversion setup remains explicitly unsupported. Regression tests cover both Coalition seat orders, the private secondary ambassador, the complete 60-card deck and Narn Home Peace's Home Faction setup.

With heuristic 0.6.1 unchanged, Human Diplomacy versus Non-Aligned Coalition (seed 59) completed in both orders on turn 22, with 257 accepted commands per game and Human Standard victories. Human Diplomacy versus Narn Home Peace (seed 61) completed in both orders on turn 19, with 227 accepted commands per game and Narn Standard victories. All four games finished: 968 accepted commands and zero rejections. Recorded source hashes match within each pair. The full private diagnostic artifacts are `coalition-59.json` and `narn-home-peace-61.json`; `expanded-decks-summary.json` records compact outcomes. These files must never be provided as controller inputs.

All 64 focused controller, heuristic, setup, diagnostic and suite tests passed; typecheck and whitespace checks passed. The result utility validates `expanded-decks-human-results.jsonl`; its fallback counts cover only Human decisions and include intentional passes, with no individual latency samples. This is completion/legality evidence for two additional matchups, not a claim of strategic strength or calibrated difficulty. The next strategy work should inspect missed reward/agenda and victory-denial choices using authorized observations, then evaluate on fresh paired seeds.

### Reward-aware opposition (heuristic 0.6.2)

Opposition against a visible near-victory rival now scores marginal progress toward denying the public required reward margin, then the bonus margin if denying the base reward is not reachable. It sums only participants offered by the current legal decision, favors sufficient strength over excess commitment, and charges an opportunity cost when the same participant could help its own unresolved conflict. Factor diagnostics expose reward denial, excess commitment and own-conflict opportunity. The previous rule simply preferred the strongest opponent participant whenever support exceeded opposition.

This is still a preference estimate: future responses, alternate participation, special modifiers, participation-triggered rewards and agenda-specific victory conditions are not fully forecast. The existing near-victory trigger and visible-lead preference remain unchanged. No authoritative rules or agenda replacement policy changed. Scenarios cover smaller sufficient opposition, combined participation, reachable bonus denial when base denial is impossible, unreachable rewards, own-conflict tradeoffs and concealed conflicts.

All 65 focused tests, typecheck and whitespace checks passed. Fresh seed 67 versus Narn Home Peace finished in both seat orders on turn 21 (251 accepted commands each); seed 71 versus Non-Aligned Coalition finished in both orders on turn 20 (250 each). Human won Standard in all four games; total 1,002 accepted commands and zero rejections. Source hashes match within each pair. Neither pair selected Human opposition, so these runs establish continued completion, not a measured tactical advantage. The scenario tests establish the changed scoring behavior. See `denial-summary.json`, `denial-narn-67.json` and `denial-coalition-71.json` in the private diagnostics directory. These fresh seeds are not comparable to earlier different-seed outcomes as a strength measurement. Agenda valuation remains separate future work.

### Initial agenda valuation (heuristic 0.7.0)

Ordinary agendas no longer all receive a flat 95, and replacement is no longer universally rejected. The scorer estimates ready-fleet printed-Military power, ready-character ability-total power, support for rewarding held conflicts of the matching type, and defensive fleet bonuses. It subtracts the incumbent estimate, offered sponsorship spending/opportunity cost and a replacement friction score. Factors are exposed in rankings. A modest first-agenda preference remains for ordinary agendas whose full strategic effects are not modeled. Replacement requires both candidate and incumbents to have only the narrowly supported effect fields; unknown incumbent effects are never valued as zero for replacement. Major, hidden and standard-victory-blocking candidates remain deferred.

These public-position estimates do not change authoritative power. Sponsorship rotation, future readiness, special restrictions on support, blanking and future opponent actions can change realized value. This is not a general agenda/victory planner: Build Infrastructure, Fulcrum of Power, major-agenda conditions and other specialized effects still require strategic support. Tests cover readiness-dependent preference, worthwhile replacement, retaining an incumbent, quoted spending cost, held-conflict support and protecting unmodeled incumbent effects.

All 66 focused tests passed; the final revised heuristic test file passed again, along with typecheck and whitespace checks. Fresh seed 73 versus Narn Home Peace completed in both seat orders on turn 18 with 198 accepted commands per game, zero rejections and Human Standard victories. Source hashes match within the pair. Human selected A Rising Power on turn 10 through the new factors; no replacement occurred in its trace. The scenario tests establish replacement behavior, while this pair establishes continued completion, not improved strength. Private evidence: `agenda-narn-73.json` and `agenda-summary.json`.

### Play-now versus hold estimates (heuristic 0.8.0)

The first supported major-agenda pattern is As It Was Meant to Be: power per controlled marked character plus marks granted to the ambassador after initiated wins. It is recognized through its narrow effect fields, not a deck identity. The scorer adds visible marked-character power and estimated future mark-development opportunities from held rewarding conflicts with ready participants. It weighs these against keeping the agenda concealed, sponsorship costs, lost incumbent value and losing a near-term standard-victory route. A projected major-margin finish receives a large preference, but is not an authoritative victory check. The same agenda can be held, played early for development, or selected as a finishing play. Other major patterns remain unsupported.

Scenario tests cover all three timings, protecting a standard route, subtracting incumbent power and retaining the card when costs outweigh benefits. The player still does not run speculative rules simulations or plan arbitrary preparatory actions around every held agenda. Participation restrictions, special power suppression, future opponent responses, sponsor rotation and actual victory-check timing can invalidate a projected finish. Concealment and development weights are provisional. No hidden opponent information or authoritative state is supplied to the policy.

All 67 focused tests passed, including a final rerun of the 28 heuristic tests; final typecheck and whitespace checks passed. A seed-79 Narn Home Peace regression completed both orders on turn 35 (338 accepted commands each, zero rejections, Human Standard victories). These decks do not contain the new major agenda, so the matches do not establish its strategic strength. Both games used the same loaded modules; disk source hashes differ because the optional participant-type TypeScript fallback was corrected during the first game. The final correction preserves the existing treatment of absent types as ineligible participants. See private `agenda-timing-narn-79.json` and `agenda-timing-summary.json`.

### Major-agenda commitment (heuristic 0.8.1)

R1 Psi Corps v1.3b (10 March 2000), p17 Agendas and Action: Discard/Replace an Agenda, distinguishes protection from discard and replacement by another Major Agenda or a card explicitly permitting it. Replacement removes the old agenda from the game. R2:p68:e6 (23 November 1999) confirms ordinary mark/sponsorship requirements for Major-to-Major replacement. C26 / R2:p49:e12-e13 (3 April 2000) preserves Standard Victory with a hidden Major Agenda. Explicit card exceptions such as Exposed/Plans Revealed remain scoped exceptions; this is not universal immunity. Existing engine validation and removal protections already enforce the general rule; no authoritative rule changed.

The policy now prices a newly acquired Major restriction as `majorCommitment`: a baseline lost-flexibility cost plus the estimated value of ordinary-agenda alternatives in the authorized hand. It does not charge a second commitment when a Major is already in play. This adds to the existing concealment, standard-route, spending and replacement factors; it is not an absolute hold rule and does not invent an ordinary-agenda escape route. The weights remain provisional and do not yet forecast explicit replacement/discard exceptions.

Validation: 117 heuristic, discard/recovery and conditional-lock tests passed; the final 28 heuristic tests passed again after adding the no-double-charge assertion. Typecheck and whitespace checks passed. Scenarios show holding a marginal Major, playing with sufficient ongoing benefits, valuing ordinary alternatives, preferring a plausible finish and avoiding a duplicate commitment cost.

### Recruitment toward a held agenda (heuristic 0.9.0)

Character recruitment now includes a separate `agendaPreparation` factor for the supported marked-character Major Agenda pattern. A matching marked recruit gains a smaller preference when the agenda is still in the authorized hand (12) than when it is already in the agenda area (24). This is future option value, not current authoritative power. Only the strongest compatible plan contributes, so duplicate agendas do not multiply the preference. A held plan receives no preparation value when the current agenda has unmodeled effects and the replacement planner cannot evaluate that transition. Ordinary ability value, offered sponsorship cost and influence/build opportunity remain in the same score. Assistant discount evaluation uses that same recruitment value.

This connects a held agenda to one preparatory action without forcing immediate agenda play or ignoring expensive alternatives. It remains limited to characters already possessing the relevant mark; the policy does not yet plan arbitrary mark-granting chains or all Major Agenda conditions. Tests compare matching/unmatched recruits, held/active plans, duplicate copies, expensive recruitment, public opposing agendas and an unmodeled incumbent. The existing diagnostic-equivalence and normal-command controller tests also passed. Validation: 75 focused tests, typecheck and whitespace checks passed. No new full-match strength claim is made because the current curated benchmark matchups do not exercise this major-agenda plan.

### Repeatable deck-readiness audit

`npm run audit:computer:decks` audits exact saved printing identities, opening cards and secondary ambassadors. Complete candidates are passed through the existing normal-command match setup, so coverage alone does not imply readiness. Single-card candidates are grouped by printing and sorted by the number of affected decks, with existing source-gap notes attached. No substitutions or deck edits are made.

Initial audit result before the owner clarification: five ready curated decks. Rise of the Republic (1253) is the sole missing card in both Centauri decks; Coordinated Fire (280) is the Narn War blocker; Kalain (745) is the Minbari Home Warriors blocker. These remain disabled: the existing source gaps are respectively ability-application payment, combined attack/first-strike ordering, and incomplete supplied text. The local Kalain image is artwork only and does not repair the missing text. This pass checked R1, local Engine changes and the imported R2 entries, plus external rulings/errata searches; it did not find sufficient new evidence to resolve those gaps. A focused question about Rise's payment was sent to the owner. No card behavior or coverage was changed.

The audit regression checks complete setup, shared blockers and preserved source-gap reporting. This tool will identify newly completed decks as future cards are enabled, but single-card candidates still require full card tests and setup validation after implementation.

### Centauri readiness and passive agenda valuation (heuristic 0.9.1)

Rise of the Republic is now enabled using the owner clarification documented in `rise-of-the-republic.md`. The exact Home Faction starting Lord Refa (826) is correctly marked as the ambassador; supporting Lord Refa (827) and upgrades Prime Minister Refa (1134) and Emperor Refa (450) remain non-starting. No deck lists changed. The audit now reports seven ready decks, including Centauri Shadows and Centauri Home Intrigue. Coordinated Fire and Kalain remain blocked pending their existing source gaps.

The scorer values Rise's highest outgoing tension and bonus to controlled fleets. Its paid tension activation still needs strategic support. This is not a claim of complete strategic coverage for either Centauri deck.

Typecheck and the two deck-library tests passed. The focused Rise, Refa setup, court and succession run passed 122 tests. The Home Intrigue seed-83 pair completed in both seat orders on turn 25, with 299 accepted decisions and zero rejected commands per game; Human Diplomacy won both by standard victory. Both games recorded matching sources. Evidence: `tools/import/out/computer-diagnostics/centauri-home-83.json`.

The Centauri Shadows seed-89 pair also completed in both seat orders: turn 27, 326 accepted decisions and zero rejected commands per game, Human standard victories. Sources match within the pair. Evidence: `tools/import/out/computer-diagnostics/centauri-shadows-89.json`. These four games establish legal completion for the newly enabled decks, not competitive strength or coverage of every card action.

Full-suite limitation: the unfiltered `npm test` run was interrupted after roughly fifteen minutes without a final summary; its last output was the passing diagnostics file, and no card-matrix file result was emitted. No assertion failure was reported before interruption, but this is not a full-suite pass. The earlier targeted matrix run passed 94 selected tests. Log: `tools/import/out/rise-republic-full-tests.log`.

### Weighted ability-total payments (heuristic 0.10.0)

The legal decision schema now carries chooser-authorized ability-payment quotes: eligible character references, current ability contributions, rotation influence costs, already selected contributions, and spendable influence. The same quote is available before starting the action and during its staged choices. Tension destinations quote bounded before/after values through the engine's existing tension restrictions. No private continuation or opponent hand is passed to the policy.

A shared bounded 0/1 planner compares complete payment groups under the influence budget. It minimizes readiness opportunity plus spending value, rather than greedily choosing the weakest individual character. Current conflicts, near-victory rival conflicts, held rewarding conflicts, versatility, ready-character agenda power and visible activated abilities contribute to readiness cost. Partial choices replan from the current authorized quote; snapshots require no private policy memory. The planner stops after 100,000 state expansions; an optional action is then deferred and a mandatory choice retains the ordinary legal fallback.

The first effect consumer recognizes the highest-outgoing-tension power pattern plus the single directed-tension operation and ability payment, without matching a card ID or deck identity. It values actual marginal highest-tension gain, adds a plausible standard-finish preference, subtracts the full payment and action costs, and chooses the destination yielding the most power. An already capped value or increase below the existing maximum has no modeled benefit. Unknown additional activation effects/costs remain deferred.

This is reusable strategic support, not a complete effect evaluator. Readiness and victory values are heuristics; future retaliation, tension-dependent opposing cards, complicated participation restrictions and combinations of abilities remain unmodeled. Engine validation and victory resolution remain authoritative. New cards using supported effect families can share these models, while unusual effects still need separate strategy work and tests.

Validation so far: 71 focused heuristic, payment, card, diagnostics and setup tests passed; final typecheck passed. All 31 selected matrix cases for Rise of the Republic and both Lord Refa printings passed (21,037 unrelated cases excluded by the name filter). The planner is checked against exhaustive small-group enumeration, plus choice privacy, taxes, live-conflict opportunity, plausible finishing power, destination selection and snapshot continuation through normal commands.

The seed-97 Home Intrigue pair completed both orders on turn 31, with 377 accepted decisions per game, zero rejections and Human standard victories. Each public log contains five Rise ability activations. Both games used the same loaded modules; their recorded engine source hashes differ because line-ending cleanup occurred during the first game. This was formatting only, but the pair is explicitly not reported as having identical disk hashes. Evidence: `tools/import/out/computer-diagnostics/centauri-home-payment-97.json`.

The all-card matrix was traced and found to be making progress through distinct cards, rather than established as deadlocked. The temporary tracing was removed. The unfiltered retry was stopped without a final summary; targeted matrix results above must not be represented as an all-card matrix pass. A final broad run excludes that expensive matrix file and is reported separately below.

Completed broad regression: `npm test -- --exclude packages/rules-fixtures/src/card-matrix/card-matrix.test.ts --maxWorkers=4 --minWorkers=1` passed 10,218 tests in 395 files (297.77 seconds). This excludes the all-card matrix and includes the eight payment tests present when it started. The final added payment-stage consistency test also passed: the payment test file now has nine passing tests. A final rerun of the 30 existing heuristic tests passed, and final typecheck/whitespace checks passed. The consistency correction prices visible activated abilities even when the initial action menu has disappeared; this avoids changing payment priorities merely because a nested choice hides that menu.

Final frozen-source reruns: Home Intrigue seed 97 completed both orders on turn 31 (377 accepted commands each), and Shadows seed 101 completed both on turn 33 (376 each). All four had zero rejected commands and Human standard victories. Both pairs have matching recorded source hashes. Home Intrigue used Rise five times per game; Shadows did not use it, so that pair checks continued match completion rather than payment execution. These are legality/completion regressions, not a strength comparison. Final evidence: `tools/import/out/computer-diagnostics/centauri-home-payment-97-final.json` and `tools/import/out/computer-diagnostics/centauri-shadows-payment-101-final.json`.


## Minbari Home Warriors readiness and benchmark (31 October 2026)

Kalain 745 is enabled after the owner-supplied effective-text repair and native leadership/outside-attack implementation. Starting Neroon 982 now carries its printed Home Faction ambassador designation; supporting Neroon and upgraded versions remain distinct. Both unchanged-deck seat orders pass normal setup. This brings ready saved decks to eight. See [the source review and validation](two-war-deck-source-review.md).

Seed 109, 700-decision bound, paired against Human Diplomacy: both games finish on turn 65 after 681 / 682 accepted commands, with zero rejections and matching recorded source hashes. Both factions forfeit through deck exhaustion, leaving no winner; final Human/Minbari power is 17/18 and 16/19. This validates execution and termination, not playing strength. The tactical trace does not establish Kalain usage. Repeated passes on unmodeled leadership/activated abilities are candidates for the next policy investigation, not proof of missed wins. Full private diagnostics: `tools/import/out/computer-diagnostics/minbari-home-kalain-109.json`.

Validation: 10,239 regression tests across 396 files excluding the all-card matrix, 15 selected Kalain/Neroon matrix cases, typecheck and both deck-library tests pass. All 1,729 raw printings and saved lists remain unchanged. Coordinated Fire grants no first strike; Narn War still awaits its complete two-fleet implementation and resolution of mixed intrinsic first-strike timing.


## Leadership and fixed ability boosts (policy 0.11.0)

The engine now attaches `AbilityDevelopmentPreview` to legal leadership actions, supported fixed ability activations, and their target choices. It quotes public targets, current eligible support/opposition or an existing commitment, the source's alternative direct contribution, and influence cost. Unknown multi-mode/dynamic effects remain unmodeled. Previews are read-only estimates, not forecasts of resistance, future responses, converted contributions or victory. Hidden conflicts are excluded; another seat receives no private option payload.

The policy values a boost when it can reach a visible win/bonus threshold or deny a rival near victory. It subtracts source readiness opportunity, influence spending and an action cost. If direct participation by the source already reaches the same threshold, it preserves that option. The same quoted data guides the subsequent target choice. Unaffordable quotes are rejected by the policy. When passing is unavailable and every alternative is negative, a mandatory development decision still uses the ranking rather than discarding it for a first-option fallback. Leadership currently considers visible conflict rewards, not speculative future conflicts or Kalain's outside-attack permission. Fixed character boosts include Diplomatic Corps and Mars Colony; Sinclair's tension prevention and complex activated abilities are not assumed useful merely because they are offered.

Leadership action generation also applies the existing conflict-entry restrictions that execution already enforced, avoiding offers that cannot legally join a participating fleet. This changes menu consistency, not the underlying rule. Diagnostic provenance now includes the shared decision-schema source.

Validation: 12 new native/policy checks cover leadership, fixed boosts, committed participants, target selection, unreachable and already-secured rewards, influence cost, direct participation, rival threat, hidden-information invariance and non-mutating previews. Together with heuristic, assistant, leadership, sustained-boost, lifetime, projection and deck-setup regressions, **170 distinct tests pass**; typecheck passes. Preliminary seed 127 Minbari Home matches both finished on turn 64 with 688 accepted commands each and zero rejections; both factions exhausted their decks at 18 power. Human used four positively scored Diplomatic Corps activations and two positively scored leadership actions per game. Three additional negative-scored leadership choices came from the mandatory-action fallback; this trace motivated the mandatory-choice correction above. Artifact: `tools/import/out/computer-diagnostics/minbari-development-127.json` (pre-correction evidence, not final-code validation). The preliminary Centauri 131 run was interrupted before completion to apply that correction; no result is claimed for it. Final-code evaluation ran four games sequentially in one process with an 850-decision bound. Minbari Home seed **137** finishes in both orders on **turn 49**, **511 accepted commands** each. Centauri Home seed **139** finishes in both orders on **turn 37**, **448 accepted commands** each. All four end in **Human standard victories**, with **zero rejected commands, zero decision-limit stops and no reported failures**. All recorded source hashes match each other and the final workspace. The final traces exercise **six positively scored leadership actions** (four Minbari, two Centauri) and **six Mars Colony activations** (Human); no negative-scored development actions were selected in these four runs. Summary and individual private traces: `tools/import/out/computer-diagnostics/development-final/summary.json` and its adjacent `137-forward`, `137-reverse`, `139-forward`, `139-reverse` JSON files. Reproduce individual pairs with `npm run benchmark:computer -- 137 850 minbari-home-warriors <output>` and seed 139 / `centauri-home-intrigue`.

These fresh-seed self-play results establish execution and successful termination, not a controlled strength improvement over 0.10.0. The preliminary exhausted-deck traces still identify unmodeled paid Diplomacy on Miagi Hidoshi, healing abilities and event boosts to already committed characters as follow-up candidates. An ignored option alone does not prove a missed winning line. Existing outside-attack and long-term victory planning limitations remain. These checks establish the supported decisions, not general strategic strength.


## Paid ability boosts and committed event targets (policy 0.12.0)

The engine now quotes each legal payment for simple nonrotating self ability boosts through its existing payment step, cap and effect operations. Miagi Hidoshi uses this shared path; the policy does not match his card ID. It compares reachable public conflict thresholds against influence and action costs, choosing the least costly useful payment rather than automatically maximizing the ability. A rotated character already participating remains eligible when the native ability permits it. Zero remains available inside a payment prompt if the opportunity disappears, but starting an unproductive paid activation is strongly disfavored to avoid loops when participation duties prohibit passing.

Simple positive end-of-turn character events now use the same public development previews, including current marks, target-specific prices and already committed participants. Popular Support can therefore strengthen a rotated participant. Consuming the event has a card opportunity cost; a target needing a subsequent participation action has an additional action cost. Unknown extra effects, complex payment structures, hidden conflicts and multi-side conflicts remain outside this evaluator. This is immediate threshold planning, not a general search over combinations or future responses. Healing remains a follow-up candidate.

Validation: 252 distinct tests across ten focused policy, payment, sustained-boost, projection and smoke files pass, and typecheck passes. Ten new native tests cover minimum useful payment, caps, affordability, committed targets, changed positions, snapshot continuation, chooser privacy, rival victory denial, event marks and zero-payment-loop prevention. Existing event tests now regenerate native previews after changing authoritative targets instead of retaining stale quotes.

Fresh seed 151 versus Minbari Home Warriors, both faction-array orders, 850-decision bound: both games finish on turn 47 with Minbari standard victories, 507 accepted commands each, zero rejected commands and no failures or limit stops. Both recorded source sets match each other and the final implementation. Each Human trace includes one positively scored Miagi activation followed by an 8-influence payment and participation, plus two positively scored Popular Support plays. Committed event targeting is covered by the native test rather than these match traces. Each game also selects one negative-scored leadership action when passing is unavailable. These results establish legal completion and actual use of the new action families, not a controlled strength gain. The trace highlights a remaining planning limitation: separately evaluated boosts can overlap with another ready character's prospective contribution; the policy does not coordinate a multi-action participation plan. Private evidence: `tools/import/out/computer-diagnostics/paid-development-151.json`. Reproduce with `npm run benchmark:computer -- 151 850 minbari-home-warriors <output>`.


## Ordinary healing and repair weights (policy 0.13.0)

Ordinary character healing and fleet/location repairs now carry chooser-authorized recovery previews. The engine quotes normal/severe damage removed, whether the action unneutralizes the target, and its total influence cost. Repair execution and previews share the native cap/affordability helper; action previews expose only the amounts the native action actually permits. Amount choices carry the same quotes through snapshot restoration. Healing taxes and permanent damage floors use the existing engine helpers. No card rules or execution outcomes have changed.

The policy replaces the fixed ordinary-healing score with damage recovery, separate value for restoring a neutralized asset, influence opportunity, source readiness and action costs. Severe-damage removal is progress toward recovery, not immediate unneutralization. A useful ready participant can be preserved for a live conflict; scarce influence can justify declining repairs. Mandatory repair-amount decisions retain the ranking even when all legal amounts have negative scores. The weights are heuristics, not forecasts of incoming attacks or multi-turn recovery search. Doctor activations, healing events and special free-repair actions still need their own supported previews.

Validation: 255 distinct tests pass across recovery, existing heuristic/development/boost, variable-influence, shared healing, medical-service and smoke regressions; typecheck passes. Nine recovery tests exercise native execution, live-conflict opportunity, severe recovery versus unneutralization, full/partial repair costs, mandatory amount ranking, snapshot continuation, chooser privacy, repair caps, affordability, healing taxes, permanent wounds and hidden-opponent invariance.

The fresh seed-157 Minbari Home smoke pair reaches the deliberate 120-decision bound on turn 11 in both orders, with 120 accepted commands each, zero rejections and no reported failures. Both runs stop at the decision limit; neither establishes full-game completion or a winner. Recorded source hashes match each other and the final implementation. Native recovery tests above establish the new action behavior; this short pair is an integration smoke check. Evidence: `tools/import/out/computer-diagnostics/recovery-smoke-157.json`.


## Medical abilities and variable recovery events (policy 0.14.0)

The recovery preview path now covers straightforward normal/severe doctor healing, including Sarah Chambers' two damage-removal modes, Stephen Franklin's normal healing of nonneutralized characters, and eligible Med Lab modes. Shared medical action menus, ability-mode choices and target choices all carry the same cost/outcome quotes. Own injured targets are evaluated; gifting recovery to other players is not modeled. Source rotation and target healing taxes are quoted from native helpers. Extra operations or unrecognized ability fields are conservatively excluded. Revival, standard-healing doctor modes, Stephen's variable severe healing and other complex medical services remain follow-up work.

Rapid Recovery and Emergency Repairs quote every native variable-payment amount using existing target legality, payment steps, discounts and effect operations. Damage floors, repair caps/prohibitions and additional healing taxes are included. Nonrotating recovery can target rotated cards, and consuming an event has an opportunity cost. The policy may decline an expensive repair even when it is legal. Recovery still uses asset-preservation weights; it does not yet calculate the exact live-conflict threshold gained by healing a committed participant.

Validation: 201 distinct focused tests pass across recovery, heuristic/development/boost, shared medical, variable-influence and smoke suites; typecheck passes. Six added recovery tests cover doctor mode/target selection, severe damage without revival, Rapid Recovery execution and payment, expensive Emergency Repairs deferral, no-benefit healing, and event-payment snapshot/privacy/hidden-state invariance. No changes to card rule execution are intended.

Seed-163 Minbari Home smoke evaluation, both seat orders: 120 accepted commands per game, zero rejections or reported failures, deliberate decision-limit stops on turn 13. These are bounded integration runs, not completed matches or direct evidence of medical-action usage. Both recorded source sets match each other and the implementation. Evidence: `tools/import/out/computer-diagnostics/medical-smoke-163.json`.


## Revival and variable severe recovery (policy 0.15.0)

Sarah's unneutralize mode now participates in recovery scoring for own neutralized characters with no remaining normal damage; native legality still requires no severe damage. Revival with remaining normal damage is conservatively deferred because it can immediately neutralize the target again. Stephen's neutralized-target severe healing now quotes up to two tokens, bounded by the existing healing-point affordability helper. His staged quantity prompts carry marginal recovery and healing-tax quotes, including the continuation used when the source becomes neutralized during rotation. Source rotation is not charged again at the quantity stage. Severe removal remains progress toward recovery and does not claim automatic revival. Standard doctor-healing modes and conflict-threshold valuation of healing remain follow-up work.

Validation: 97 tests pass across recovery policy, shared medical execution and general heuristic suites; typecheck and whitespace checks pass. Added native tests execute Sarah's revival choice and Stephen's two-token healing, verify that Stephen's target remains neutralized, and resume the quantity decision from a JSON snapshot while keeping its options private from the other seat. No new full-match evaluation was run for this increment.


## Healing committed participants (policy 0.16.0)

Doctor and variable-event recovery previews now include ability gains for eligible existing native commitments in visible, initiated, ordinary two-side conflicts. The engine calculates before/after ability using its existing stats function and a copied target/instance map, without changing live state. Converted/half contributions, hidden conflicts, neutralized targets and multi-side conflicts are excluded. Rotating the target itself is not treated as a tactical recovery opportunity.

The policy adds value when recovery crosses the visible own reward/bonus threshold or denies a near-victory rival's threshold. Influence, card consumption and readiness costs remain in the ranking. This can justify Emergency Repairs where asset-preservation value alone would decline it; subsequent quantity choices prefer the least costly useful recovery. It does not plan future participation, combined healing actions, leader contributions or enemy responses.

Validation: 160 tests pass across recovery policy, variable payments, shared healing and general heuristics. Two new native scenarios execute Emergency Repairs on a committed fleet, covering own reward and rival victory denial: each chooses a two-influence payment rather than repairing all damage, and declines another event after the threshold is secured. Tests also verify that ranking leaves the authoritative snapshot unchanged. No fresh full-game evaluation was run for this increment.


## Standard doctor recovery (policy 0.17.0)

Standard doctor healing now joins the generic recovery preview path. Doctor Franklin's native mode removes normal damage from an active character, removes one severe damage from a neutralized character, or clears normal damage and revives a neutralized character with no severe damage. The preview distinguishes those outcomes and includes existing activation, rotation and healing costs. Revival where a permanent normal-damage floor remains is conservatively deferred. The policy uses the shared asset, readiness and influence weights; eligible already-committed active targets retain conflict recovery quotes.

Validation: 102 tests pass across recovery policy, shared medical execution and general heuristics. Three new native cases execute each standard-healing outcome and check damage, neutralization and source rotation. No new full-match evaluation was run.


## Free fleet repair opportunity (policy 0.18.0)

Flying Fortress free-repair actions now carry recovery previews bounded by actual damage, damage-removal restrictions and the remaining shared repair cap. The repaired fleet is the rotating source for opportunity scoring; the Fortress may already be rotated. Any rotation influence tax is included despite the repair itself being free. The computer compares free and paid repairs and can preserve the fleet for a live conflict.

Validation: 117 tests pass across recovery policy, native fleet services and general heuristics. Three added cases exercise free-versus-paid selection, live-conflict deferral, rotated providers and the shared repair cap. No fresh full-match evaluation was run. Projected incoming damage and minimum healing needed to avoid neutralization/discard are still unmodeled; existing partial-amount decisions address affordability and conflict reward thresholds.


## Initial survival-based repair (policy 0.19.0)

Variable recovery events now value crossing a fleet neutralization threshold against a currently legal visible ordinary military attack. Quotes use native attack targeting, outgoing damage, resistance and neutralization thresholds. The initial filter excludes neutralized targets, active attacks, hidden in-play cards, non-fleet combatants, fleet behavior effects, attachments/leaders, marks, continuous effects and combat restrictions on the combatants. This is a single-attack threat estimate; it does not simulate future responses, multiple attacks, character combat or all contextual combat effects, and does not promise prevention of discard under every rule. A positive survival value is awarded once rather than per attacker.

Validation: 117 tests pass across recovery, heuristic and variable-payment suites. The added scenario chooses one damage of Emergency Repairs instead of two and then executes the threatened attack through native combat, confirming the fleet remains in play and unneutralized. No new full-match benchmark was run.


## Ordinary character survival estimates (policy 0.20.0)

The bounded survival estimate now accepts ordinary characters as well as fleets and uses the native effective attack ability from the target's commitment. Only an unconverted native source for that ability is considered. Doctor normal healing now receives the same survival estimates as variable recovery events. Existing exclusions for special combatants, attachments, hidden in-play cards and other unsupported cases remain. This estimates individual currently legal threats rather than forecasting the opponent's chosen action or a sequence of attacks.

Validation: 57 distinct tests pass across recovery policy and general heuristics; typecheck passes. The new native scenario heals a supporting character, resolves the visible attack and verifies it remains in support and unneutralized. The fixture uses a valid pre-attack damage total below its neutralization threshold. No new full-match evaluation was run.


## Leadership sustain preservation (policy 0.21.0)

Sustain choices now quote publicly visible led fleets, Leadership value and whether removal of leadership would cross the fleet's native neutralization threshold. The policy weighs fleet preservation and retained leadership against readying the character. Quotes use a copied position with leading records stopped and legacy leader references removed; live state is unchanged. Multiple leaders are conservatively retained when their combined removal threatens the fleet; finding the minimum sufficient subset remains future work. Hidden in-play effects suppress the estimate, and nonstandard leadership contributions need further strategic coverage.

Validation: 117 tests pass across recovery policy, general heuristics and Flagship rules, with typecheck and whitespace checks passing. Two native Ready-round scenarios distinguish healthy and endangered fleets and continue correctly after JSON snapshot restoration. The endangered scenario additionally executes a counterfactual sustain-nothing decision and confirms native neutralization/discard, while the chosen sustain keeps the fleet in play and the leader rotated. No fresh full-match evaluation was run.


## Initial heal-then-participate planning (policy 0.22.0)

Recovery quotes now cover a ready target's currently legal native support/opposition opportunities as well as existing commitments. They include its current contribution, healed ability gain and the healing source's alternative direct contribution. The policy can value healing followed by participation when the combined contribution reaches a visible reward/denial threshold, subtracting an additional follow-up-action penalty. Each later choice is re-evaluated against the current observation; no stale second command is queued. A source that rotates itself cannot claim a subsequent participation opportunity.

This is a bounded two-action semantic plan using native eligibility and stats, not general engine rollout search. A safe simulation state reconstructed from authorized observations is still needed for arbitrary sequences, recruit-then-conflict planning and opponent responses. No full match state or opponent secrets are supplied to the agent.

Validation: 60 distinct recovery and heuristic tests pass; typecheck passes. The new native scenario executes healing and subsequent participation to reach the reward threshold and rejects repeated participation. Full paired completed-deck evaluations are recorded in `tools/import/out/computer-diagnostics/recovery-plan-suite.json`; these assess termination/legality, not a controlled strength gain.

Full evaluation completed: all 16 games across eight completed decks (Human Diplomacy fixed as one seat, both faction-array orders, seeds 173 through 187, 850-decision bound) finished normally. Total accepted decisions: 6752. No reported execution failures or decision-limit stops. Source hashes match the final implementation. Terminal turns range from 28 to 54. These compact smoke reports establish successful execution/termination, not a controlled improvement in strength or direct usage of the new plan in each game; targeted native tests establish the plan behavior.


## Observation-only planning boundary

Added `createPlanningContext` as infrastructure for future bounded search. It accepts only a seated authorized observation and a validated budget, copies visible card facts, visible live conflict strengths and legal first-action IDs, and represents unavailable hand/deck identities as counts. Expansion capacity is capped at 256. The result explicitly reports engine rollout unsupported: current observations do not expose enough public action-lifetime and continuation state for faithful reconstruction. This helper is not wired into the heuristic policy yet and does not add new strategic behavior.

Two tests pass for hidden-state invariance, copy isolation, concealed identity exclusion, budget bounding and chooser authorization. Next work is a versioned public simulation-state contract and reconstruction tests before enabling actual engine rollouts. Arbitrary two-action search and recruitment combinations remain incomplete.


## Public reconstruction contract v1

`captureReconstructionContract` produces `b5.seat-reconstruction.v1`, a detached description of authorized knowledge. `assessReconstruction` binds it to recipient, manifest hash, observation version and decision ID. A mismatch invalidates it. Public cards and the recipient's private hand are separate; unknown hand/deck identities are represented by counts. Derived current abilities are observations, not substitutes for printed/base abilities or continuous modifiers. JSON round trips preserve the contract. Captures are private to their recipient and must not be pooled across seats.

The executable-state exporter must eventually certify every semantic section below. Absent evidence is never equivalent to an empty collection. Current v1 captures mark all seven sections unavailable and the assessment always denies engine execution. A later schema must define validated payloads and a tested reconstruction adapter before changing that decision. The current API is a contract/capability gate, not a simulator.

Required exporter evidence:

- **Instance generations:** public opaque card references, entry generation, owner/controller, zone, visibility, attachments, leading links and generation-qualified targets. Preserve known historical identity only when publicly revealed and still trackable; never export secret keys or concealment linkage.
- **Base stats and modifiers:** catalog definition/semantics reference, printed deltas, damage, marks, explicit ability overrides, acquired text, modifiers with their source references, stacking semantics, expiry and active lifetime. Current derived abilities alone cannot recreate these.
- **Action lifetimes:** public source action IDs, generation, action kind, active/canceled/stopped status, rotation and sustain dependencies. Remove all checkpoint and private continuation payloads. References must resolve or be explicitly represented as concealed/unsupported.
- **Conflict commitments:** generation-qualified participant references, role/side, source and effective ability, half contributions, associated action IDs, public targets and reward thresholds. Concealed conflicts remain opaque and cannot be simulated as empty conflicts.
- **Turn rules and relations:** public phase, substep, initiative, passes, active seat, turn, temporary rule durations, globals, tensions, memberships, treaties/war, faction influence and payment resources. Export every applicable public restriction, not just visible labels.
- **Usage and history:** public per-turn usage, once-per-target limits, participation/attack history and publicly known future obligations needed by enabled effects. Legitimately remembered private knowledge needs its own provenance and must not be inferred from authoritative hidden history.
- **Pending continuation:** a versioned semantic decision descriptor with an allowlisted reconstruction handler. Raw `pending.resume`, command checkpoints, private answers, shuffle RNG and engine closure state are forbidden. An unsupported choice ends that branch.

Reconstruction procedure: validate schema/binding and completeness; resolve generation-qualified public references; build fresh engine instances and independent simulation randomness; install only certified semantic fields; re-project the reconstructed state to the recipient and compare all known observables and the legal root decision. Reject a mismatch rather than repairing it with defaults. The adapter must not accept a live Engine or MatchState. Speculative commands run through ordinary engine validation and cannot alter the authoritative match.

Uncertainty policy: stop before a draw, concealed reveal, unknown opponent response or other transition requiring unavailable facts. A future belief sampler may supply explicitly hypothetical identities/orders from authorized evidence using its own RNG; it must never use the real hidden state. Simulated future decisions must see only that simulated seat's information. Root legality and decision binding must be revalidated when submitting the chosen first action.

Acceptance gate for the future adapter: identical authorized observations under different hidden deals produce identical captures/plans; nested state and RNG are isolated; JSON restart preserves known semantics; missing fields and unknown schema versions fail closed; each enabled reconstruction handler matches native legal choices and outcomes in deterministic fixtures. General rollouts remain disabled until these checks exist.

Validation for this contract increment: eight planning-boundary/contract tests pass, covering information isolation, known/private separation, JSON continuation, stale/wrong-seat/manifest binding and unavailable/forged evidence. This increment does not change playing strength.


## Executable public healing sandbox

`exportPublicHealing` is a trusted authority-side exporter for the first executable subset. It enumerates public fields into `b5.public-healing.v1`; it does not serialize MatchState. Hand/deck contents, shuffle state, command checkpoints and private histories are omitted. Unknown hands/decks remain counts. Unsupported top-level state is rejected against fresh-engine defaults, with explicitly unused bookkeeping excluded. Active card effects, unknown nonempty card fields, hidden in-play cards, conflicts, relations and private continuations reject export.

`simulatePublicHealing` accepts the detached export plus expected seat/version/decision/manifest binding and public catalog definitions. It constructs a fresh engine with independent randomness and synthetic entry keys, executes one ordinary healing command through native validation, and returns public card outcomes at an after-own-action boundary. It offers no method to draw or resume another player's decision. The reconstructed engine is not an exact whole-match snapshot: omitted bookkeeping is safe only for this restricted command/outcome contract. It must not be reused for other commands without expanding the exporter certification. The older broad v1 reconstruction gate remains closed.

Ten boundary/contract/sandbox tests pass, including native-result comparison, live-state immutability, hidden hand/order invariance, stale binding rejection, unsupported commands, active effects and private continuation rejection. This API is not yet connected to heuristic search; general two-action engine rollouts and recruitment remain unfinished.


## Native recovery controller integration

The seat-agent runner can now obtain an optional public simulation export from the authoritative engine and clone it into a native-planning controller's input. Other controller types do not request the export. `NativePlanningAgent` owns only public catalog definitions, uses the existing heuristic ordering and validates supported positive recovery candidates in isolated native engines, capped by the supplied expansion budget and eight candidates. Unsupported/stale simulations retain the ordinary heuristic. The runner still checks decision/version and submits the selected command through authoritative validation.

The executable subset now accepts plain full repair actions as well as ordinary healing; repairs requiring a partial-amount prompt remain excluded. Simulation stops after one own action. This is native first-action validation, not general two-action optimization. It does not yet improve the heuristic ranking using future sequences. The optional `native` policy is available in the smoke harness for integration work; default production seating is unchanged.

Validation: 25 boundary, contract, controller and smoke setup tests pass, including an end-to-end native controller command through the standard runner. General two-action engine search, opponent assumptions, recruitment and broader effect reconstruction remain incomplete.


## Two-action native recovery sequences

The optional native-planning controller now evaluates supported one- and two-action recovery sequences, with at most eight candidate sequences and the caller's smaller expansion budget taking precedence. The second action assumes intervening opponents pass; each pass is executed through native legality and recorded in the simulation result. Search stops if a pass is unavailable, the phase/turn changes, the second action disappears, or an unsupported continuation is required. Only the first action is submitted, and subsequent real decisions replan from fresh state. Future value is discounted because the opponent need not pass.

The sandbox executes both actions in the same isolated engine, so shared influence and rotation restrictions apply. Native automatic partial repair cannot be mistaken for a completed full-repair sequence. Each candidate starts from a fresh reconstruction, keeping branches independent. The smoke harness supplies an eight-expansion budget for the optional native policy. The default heuristic and broader unsupported action families are unchanged. This is bounded recovery-sequence search, not general recruitment/conflict search or opponent-response modeling.

Validation: 27 boundary, reconstruction, controller and smoke tests pass. New native cases execute two heals with an explicit intervening pass, verify branch/live-state isolation, reject repeated use of a rotated healer and reject two full repairs whose combined price exceeds available influence.


## Native recruitment and conflict sequences

The optional native planner is now version 0.3.0. The detached simulation schema is `b5.public-actions.v2`; the existing `PublicHealingExport`, `exportPublicHealing` and `simulatePublicHealing` API names are retained. The certified subset includes ordinary recruitment of plain characters/fleets from the requesting seat's own hand and ordinary support/opposition in visible, two-sided conflicts without a card-source instance. Card-backed conflicts still require a source reconstruction handler. Opponent hand identities and actual deck order remain unavailable. Non-default faction effects, stale or modified commitments, concealed conflicts, and unsupported continuations reject export or stop a branch.

Recruitment executes the native sponsor/payment selection, including sponsor rotation. Response declines and intervening opponent passes are explicit hypothetical assumptions. Each two-action branch uses one fresh native engine, enforcing shared influence and readiness. The simulator can evaluate recruitment followed by participation even when that participation option does not exist in the initial action menu. It also combines two existing participants. The controller replans on every real decision; it submits only the selected first action.

Search checks initial candidates before distributing the remaining budget across their continuations. Immediate heuristic weights remain in use; discounted native follow-up value includes crossing an own conflict reward threshold or denying one to a rival close to the standard victory threshold. Only incremental crossings beyond the first action count. The eight-expansion cap remains; unsupported positions use the normal heuristic. This is neither complete card-effect reconstruction nor a model of optimal opponent responses, and it does not establish improved match win rate.

Validation: 77 tests across public simulation, reconstruction, planning boundaries, controller integration, recovery, and smoke setup pass. Tests compare recruited-fleet participation with native live commands, combine two contributors, reject reuse of a rotated sponsor and unaffordable combined repairs, verify hidden-state invariance, and demonstrate that lookahead changes a controlled immediate ranking in favor of the recruit that reaches the conflict threshold.

TypeScript checking passes. A native-versus-heuristic smoke run (seed 197) accepted 40 decisions and reached turn 5 before its deliberate decision limit; this was not a completed-game strength benchmark.


## Card-backed conflict reconstruction

Native planner 0.4.0 uses `b5.public-actions.v3`. Visible ordinary conflict cards are now reconstructed alongside their source references and entry generations. Declaration/reveal timing metadata, public faction target/defender, and initiating traits are preserved. Source generation, controller, zone, catalog behavior and conflict binding must agree. A conflict-only behavior with resolution rewards is supported; effects modifying participation, timing, or other active mechanics still fall back to the heuristic. Simulations stop after the requested actions and do not resolve rewards or draw hidden cards.

The exporter continues to reject concealed sources, missing sources, stale declaration generations, blanked declarations, war/multiside conflicts, and unsupported public effects. The simulator independently validates source bindings in detached packets. Marked-play observation bookkeeping can be omitted for this action-only subset: no declaration/reveal command is simulated, and active card observers are excluded.

Validation includes normal native declaration/reveal of a diplomacy conflict, recruitment followed by participation in a targeted military conflict, comparison of the full projected conflict results with live native commands, JSON round-trip, hidden hand/deck invariance, and rejection of invalid source bindings. This expands executable planning coverage; it does not claim complete conflict/card support or measured win-rate improvement.


## Public ability modifier reconstruction

Native planner 0.5.0 uses `b5.public-actions.v4`. The detached card payload now includes printed ability deltas and explicitly enumerated continuous modifiers. Supported durations are permanent, end of turn, while the public source is in play, and while that source is rotated. The native engine retains responsibility for ability ordering, Psi creation/existing-Psi requirements, and rotation-dependent activation. Source references must resolve to visible reconstructed cards, with matching generations where provided. Each simulation branch receives independent modifier data.

Modifiers tied to action/sustain records, mark scaling, specialized modifier families, hidden/missing sources, or stale source generations remain unsupported. Attachments, leadership and agenda reconstruction are still separate work. This increment does not simulate a new boost action or advance through turn-end expiry; it reconstructs existing public bonuses within the bounded action sequence.

Validation adds native comparisons for all four supported durations, printed deltas, source rotation activating a bonus between actions, inactive rotation-dependent bonuses, JSON reconstruction, isolation, and rejection of hidden/stale/action-linked sources.


## Passive attachment reconstruction

Native planner 0.6.0 uses `b5.public-actions.v5`. Existing visible enhancement attachments with fixed host ability bonuses can now be reconstructed, including multiple ability bonuses and the native printed-Psi condition. The export carries an explicit host reference and generation; both export and simulation validate the host, zone, type, and generation. Native stats calculate the actual bonus and Psi creation. This does not add enhancement sponsorship or activation to the search action set.

The handler accepts enhancement-only behavior with a narrowly enumerated set of passive bonus and attachment-entry conditions. Additional active effects, marks, specialized counters, converted attachments, and other unrecognized behavior still use the heuristic fallback. Missing, concealed, self-linked, chained, wrong-type, and stale hosts are rejected.

Validation uses the real Veteran Fleet and Latent Telepath definitions and compares simulated conflict results with live native participation. It also checks JSON reconstruction, live-state isolation, invalid host references/generations, and rejection of First Squadron's unsupported activated effect.


## Shared public-state sections and action lifetimes

Native planner 0.7.0 uses `b5.public-actions.v6`. Public world reconstruction is compartmentalized in `public-world-state.ts`, separate from card/source reconstruction and simulation commands. The exporter enumerates fields and rejects unreviewed non-default state. It never exports authoritative snapshots, raw resumes, command receipts, draw identities, shuffle state, or private reversal checkpoints.

The new shared sections reconstruct:

- Leadership links, additional led fleets, sustain flags, source generations and rotations; ordinary lead-then-participate sequences now use native rules.
- Action lifetimes (canceled, stopped, preserved, rotation sequence, disposition revision), linked modifiers, action grants and control dependencies.
- Public marks and scaled bonuses, neutralization, suppression, healing restrictions, repair usage, and entry generations.
- Conflict commitment sides, source/effective abilities, half contributions, leadership and action links.
- Existing visible agendas with certified static power, ability, mark, sponsorship and standard/major victory policies. This does not add agenda play/replacement actions to search.
- Faction designations and public economy/victory values; Babylon 5 and elder influence, tensions, relations/treaties, ISA membership, temporary restrictions, and turn rules that do not require unknown draws.
- Public participation history, action bans, conflict victories, pass marks, action opportunities and sequence counters. Current cursor and initiative are preserved, including second-seat simulation.

`inspectPublicReconstruction` reports executable status for the ordinary-action subset and the first unsupported section/field, without returning its private contents. Newly added fields in supported world records fail closed rather than being silently dropped. The simulation returns projected factions as well as cards/conflicts, allowing native comparisons of economic and agenda effects.

The broad reconstruction contract is still not universally executable. Specialized card storage/counters, combat/resolution continuations, source snapshots, and other unhandled non-default fields remain explicit gaps. Draws, concealed reveals and private continuations require an information-set/semantic continuation handler rather than access to actual secrets. The ordinary-action simulator still stops at those boundaries; supporting shared sections is not a claim that every implemented card/choice is reconstructed.

Validation adds native comparisons for leadership and re-export after real actions, canceled/active action-bound bonuses, agenda/world state, sponsorship ability reduction, mark scaling, half contributions, action-bound damage protection, public suppression, neutralization recovery, and second-seat pass ordering. Hidden-information isolation and JSON branch reconstruction remain covered by the existing suite.


Assistance and sustained-boost reconstruction is also supported in v6: explicit specs, public target generations, assistance modes, next-sponsorship discounts, modifier families, and boost-to-action lifetime links. A sustain ID identifies a boost record, not a card-action record; reconstruction validates those separately. Native tests execute assist-then-participate and assist-then-recruit, then re-export the live intermediate state and compare continued simulation. Ordinary assistance is now an eligible root action. Specialized boost activations and Ready-round sustain choices are still outside the action-only executor.

Current validation: 107 targeted tests, TypeScript checking, and whitespace checking. The native-versus-heuristic smoke run at seed 211 accepted 60 decisions and reached turn 7 before its deliberate limit; this is not a completed-game win-rate benchmark.


Reconstruction after native recruitment now retains sponsorship turn/seat, entry method, and sponsor rotation purpose, plus character/fleet sponsorship history. Unique-use history is restricted to identities relevant to the exported characters/fleets; unrelated concealed conflict identities are not copied. Other sponsorship-history types remain explicitly unsupported pending their visibility review. Completed response cursors and the trigger identity counter do not affect ordinary-action reconstruction and are reset locally; active response/continuation state remains blocked. A regression resumes planning immediately after a real recruitment and compares subsequent participation with uninterrupted native play.


## General public reconstruction, separate from rollout execution

`Engine.exportPublicReconstruction(recipient)` now creates `b5.public-state.v1` packets. `reconstructPublicState` rebuilds the public rule data in a fresh native engine and exposes recipient-bound analysis and a detached reconstructed state. This layer is independent of the older ordinary-action sandbox's card/action allowlist. It covers the remaining public card counters, restrictions, conversions, acquired traits, faction schedules and grants, conflict attributes and commitments, combat batches/history, resolution bookkeeping, action records, public operation receipts, and public source-card memories.

The checked-in `public-state-shapes.json` enumerates nested fields, rather than copying arbitrary state objects. All fields in the seven principal state/ledger interfaces have an explicit classification. New top-level fields fail the coverage test; unreviewed nested fields fail projection. `tools/import/src/generate-public-state-shapes.mjs` is review-only scaffolding, not a runtime or CI auto-update mechanism. Descriptor changes require a visibility review.

Mixed records have explicit handling. Sponsorship receipts retain public costs/rotations but exclude private drawn identities and secret keys. Aftermath effect JSON is parsed, projected against the effect-operation schema, and reconstructed as native operations. Public source memories retain only projected card data; concealed memories are represented as unknown. Public Unique/entry history is separated from unrevealed conflicts and hidden agendas. Hidden-agenda sponsorship records retain the public occurrence without revealing the agenda definition. Concealed storage retains counts, and unknown references are reported separately. Hidden-trigger eligibility queues, pending resumes, command checkpoints, draw identities/order, and private selection records are outside the packet.

The reconstruction contract can now carry the public evidence instead of reporting every section unavailable. Ordinary-action continuation is synthesized from the authorized decision schema. Other pending choices remain an explicit continuation boundary. The reconstructed analysis handle deliberately has no `apply` method and cannot project another recipient. It must not be treated as permission for arbitrary rollouts through unknown draws or private choices. The existing certified native action sandbox remains the executor; this change completes the broader public-data reconstruction layer, not search support for every card/decision.

Validation: 126 targeted tests cover the existing planner, new reconstruction, and controller boundaries. Native comparisons include healing, modified conflicts, simultaneous combat and subsequent attack-history reconstruction. Three curated-deck integration probes each reconstruct and compare public faction values for 50 accepted heuristic decisions (Minbari Fleets, Centauri Home Intrigue and Non-Aligned Coalition). These are bounded integration checks, not completed-game strength benchmarks. Privacy regressions vary opponent hands/decks, hidden agendas and their history, concealed source memories, and private trigger/continuation records while holding authorized information fixed.


## Versioned profile experiments

Heuristic 0.23.0 and native planner 0.8.0 accept an optional `ComputerProfile` (schema `b5.computer-profile.v1`, stable ID, positive integer revision). Default balanced profiles preserve existing rankings. Action-prefix multipliers and named score-factor multipliers are separate; factor changes adjust the original signed factor contribution before the action multiplier. Nonpositive original scores remain unchanged, preserving unmodeled-action rejection. Weight values must be finite, positive and no greater than four. Profiles are cloned on construction.

`computerStyle` supplies balanced, offensive and defensive experimental presets. Offensive initially favors understood attacks/declarations/support; defensive favors healing/repair/opposition. These are preference adjustments, not trained strategies or validated difficulty levels. Search policy (`heuristic` or `native`) and decision budget are independent of profile/style. Easy/medium/hard presets need measured calibration rather than labels inferred from these weights.

Run `npm run benchmark:computer:profiles -- tools/import/profile-experiment.example.json tools/import/out/profiles.json`. Each seed/deck runs baseline and candidate with the subject on both deck assignments and both faction-array orders, against the fixed baseline. Normal initiative rules still apply. The example schedules 32 games with an 850-decision bound. Results record full profiles, source/catalog hashes, policy version, runtime, latency, failures, terminal outcomes and incomplete games separately. Do not treat a decision-limit stop as a loss or use a few paired seeds as evidence of strength. Reserve separate seed lists with `split: "held-out"` for final evaluation; the label records experimental intent and does not prevent reusing a seed.

Baseline runs save seat-authorized decision inputs in `cases`. To rescore those positions without replaying the matches, run `npm run benchmark:computer:profiles -- candidate-config.json decision-comparison.json tools/import/out/profiles.json`. This compares choices using the current implementation/catalog; changed choices alone do not establish improved outcomes. These cases are observation checkpoints, not authoritative match-resume snapshots. The agent never receives the real opponent hand or draw order. The files do contain the subject's legitimately known hand, so treat experiment artifacts as match information.

Validation covers exact balanced-ranking compatibility, caller-profile isolation, directional recovery preferences, signed factor arithmetic, invalid weights, eight bounded paired configurations and identical-profile decision replay. The existing recovery and native-planning regressions remain required. No style preset has yet been declared stronger than baseline or promoted into production seating.


## Overnight weight search

Run from the repository root:

`npm run tune:computer -- tools/import/weight-tuning.overnight.json tools/import/out/overnight-balanced`

The supplied configuration allows eight hours per invocation, six candidates per generation and four generations. It uses smoothed diagonal cross-entropy optimization in log-weight space: sample positive bounded weights, evaluate the same training scenarios, and move the sampling distribution toward the elite candidates. A minimum spread limits premature collapse. This is classical derivative-free policy optimization; it searches for useful weights within the specified bounds, not a proven global optimum. Method reference: [Rubinstein, 1999](https://doi.org/10.1023/A:1010091220143). Noisy selection can favor lucky candidates, so repeat paired scenarios and reserve independent final evaluation; see [Goschin et al., 2013](https://proceedings.mlr.press/v28/goschin13.html).

Training uses a pool of 16 seeds and two curated matchups, rotating four seeds per generation. Each candidate gets 64 games: both subject deck assignments and faction-array orders, paired with baseline controls. The objective is mean paired outcome improvement (win 1, draw/shared win 0.5, loss 0), not final power or speed. Failures disqualify candidates. The default requires every paired game to finish; incomplete games never count as losses or wins. If an entire generation is ineligible, the run stops with diagnostics rather than optimizing stalling. The 1,200-decision bound may need adjustment based on observed completion.

Only the best training candidate is evaluated on 16 disjoint held-out seeds, after training finishes. Held-out outcomes never update the distribution. A final candidate-profile.json is an experimental artifact, not an automatic promotion; inspect the held-out-final.json outcomes before using it. Changing style is a separate experiment: use an offensive/defensive initial profile and appropriate per-weight bounds in a new configuration/output directory. This does not automatically create validated easy/medium/hard levels.

Each evaluation runs in a separate Node worker with a parent-enforced timeout. Workers run sequentially to avoid wall-clock contention. Ctrl+C or the eight-hour deadline stops the active worker; completed evaluations and optimizer RNG/distribution are checkpointed atomically. Resume using the identical command. The interrupted evaluation restarts; prior completed evaluations are reused. A per-evaluation timeout stops the run for inspection, rather than repeatedly consuming the night. If the deadline arrives before training finishes, held-out evaluation is pending until a later resume. Training and validation can therefore span multiple overnight sessions.

The output directory contains checkpoint.json, per-evaluation request/result JSON, explicit timeout/interruption records, generation progress and the final held-out report/profile. It excludes bulky decision-case dumps during tuning; game records retain outcomes, accepted/rejected command counts, selected action counts and latency. A directory lock prevents simultaneous writers. Resume rejects changed configuration, source/catalog files or Node version; use a new directory for changed experiments. Source fingerprints are checked before and after each evaluation so edits during a run cannot silently contaminate scores. Keep the machine awake while running; this command does not install a scheduler or change power settings.

Validation covers deterministic sampling, search bounds, disjoint seeds, elite updates, failure/incompletion rejection, exact checkpoint resume, configuration-change rejection, and real worker execution with deliberately unfinished games. The full eight-hour experiment has not been launched automatically.


Ready-to-run style variants are `tools/import/weight-tuning.offensive.json` and `tools/import/weight-tuning.defensive.json`. They start from the corresponding profile and constrain its favored action multipliers to 1.0–1.8. Use separate output directories and run one experiment at a time. These constraints preserve particular weight preferences, not a guarantee that every resulting decision looks defensive or offensive.


### Seed diversity and card exposure

The overnight/style configurations cover 16 unique training seeds in four deterministic batches of four, followed by 16 separate held-out seeds. All candidates in a generation, including the incumbent, use the same batch. The incumbent is reevaluated and selection uses only current-batch scores; a lucky score from an earlier batch cannot become an unbeatable historical high. Validation rejects a rotation schedule that cannot cover its entire training pool in the configured generations. Checkpoints preserve the generation, population and RNG, so resume uses the same batch.

Reports include each seat's distinct owned card definitions encountered in its authorized observations. This measures exposure, not proof of good play or balanced card coverage. The deck library's prescribed opening selections remain fixed; seeds vary shuffled draws. These tests do not establish generalization to alternative openings, unseen decks or every card. The larger schedule may take multiple eight-hour sessions, especially the 256-game held-out evaluation. Existing checkpoints require a new output directory after these configuration/code changes.


### Resource-controlled unattended runs

Optional tuning settings support an absolute ISO `stopAt`, `cooldownMs` between games, `evaluationCooldownMs` between candidate evaluations, `workerHeapMB`, `maxOutputMB`, and `minimumFreeMB`. Workers request below-normal priority. Each evaluation report is capped at 8 MiB; the output budget reserves 24 MiB for in-flight writes/checkpoints. Only the latest progress.json is retained. These are load/storage controls, not temperature feedback or a total resident-memory guarantee.

`tools/import/run-overnight.ps1` starts a hidden worker host, temporarily prevents idle system sleep (the display may sleep), and adds an independent deadline/storage watchdog. It releases the sleep request when the run ends. Manual sleep, shutdown, power loss, or closing the laptop may still interrupt a run. It uses no GPU acceleration. The October 31 run is configured to stop November 1 at 09:00 Malta time, with 20-second game pauses, two-minute evaluation pauses, a 1,536 MiB worker heap limit, a 128 MiB output budget and 4 GiB free-space reserve. It does not change persistent power settings.

### Efficient overnight tuning

`tools/import/run-overnight.ps1` now creates and verifies a sibling `<output>-source` snapshot before launching. It copies required installed runtime dependencies and materializes workspace packages locally, so card development and dependency installation in the working checkout cannot change the running experiment. The snapshot is bounded to 1 GiB and requires at least 4 GiB of free disk after copying; results retain their separate configured output limit. Snapshot preparation is a one-time cost. Resuming reuses and verifies the same snapshot and Node version. A partial or modified snapshot is rejected. Keep the snapshot until the experiment is finished; each new experiment needs its own output directory. Old checkpoints cannot be migrated to new code by changing their fingerprint.

The tuner saves each simulated game atomically under `games/`, before its cooldown. Interrupted evaluations reuse completed games and replay only unfinished simulations. Baseline games are reused across candidates only when code/catalog identity, Node version, baseline profile, seed, deck, seat/order, policy, decision budget, game limit, and split agree. Candidate games additionally require an identical candidate profile. Training and held-out results never share cached records. Failures and incomplete games are saved and remain in completion/eligibility accounting; they are not silently rerolled. Decision-case recording uses the uncached comparison path.

Reports contain `execution.simulatedGames`, `execution.reusedGames`, and a warning flag when latency includes measurements from cached games. These latency measurements describe the original simulation, not the current evaluation's wall time. Source checks still reject evaluations if their frozen sources change. Disk accounting includes the game-cache directory and refuses further writes at the configured limit rather than growing without bound.

All three tuning templates use 2 seconds between simulated games and no additional pause between candidate evaluations. Cached games do not need a cooldown. Workers retain below-normal priority, heap limits, deadline enforcement, and disk limits. These fixed pauses are not a temperature sensor. Seed coverage and held-out evaluation are unchanged; no early candidate elimination is enabled; concurrency is explicitly configured.

Direct `npm run tune:computer` remains available for development and uses its current working tree. Use the PowerShell overnight launcher for frozen experiments. Create an output directory and supply a configuration with a future `stopAt`; the launcher records the snapshot path in `launch.json`. Do not reuse old-source results in a new-source experiment.


Baseline comparisons now reuse the same baseline-versus-baseline simulation when reporting each subject seat. Each row derives its outcome from the original winners and retains a shared `simulationId`; those rows are correlated observations, not independent games. Candidate seat assignments remain separate simulations. This reduces six candidates on a four-seed/two-deck batch from 384 simulations without reuse to 208 new simulations, while retaining all 384 comparison rows. Reusing failures/incomplete outcomes and split isolation remain unchanged.

`benchmark-computer-workers.ts` measures uncached simulation throughput with 1-8 below-normal-priority processes. Its JSON configuration specifies `jobs` (`seed`, `deck`, `reverseSeats`), `limit`, `budget`, `cooldownMs`, `order`, `timeoutSeconds`, and `heapMB`. Run it from a frozen experiment with `node --import tsx tools/import/src/benchmark-computer-workers.ts CONFIG OUTPUT`. Use a reversed second pass, such as `[1,2,3,4,5,6,7,8,8,7,6,5,4,3,2,1]`, to expose order effects. `--worker CONFIG REPORT --profile` instead records one instrumented worker and aggregated V8 CPU samples. The reports compare accepted command traces and settled-state hashes, and separate decision-limited games from finished games. They include cold process startup and configured pauses. RSS is the sum of worker high-water values, a conservative worker-only bound; parent and compiler-service memory are excluded. This is a throughput benchmark, not a strength or thermal-stability test. Concurrent card validation or other machine load must be disclosed with measurements.


Player count and worker count are independent. These profile comparisons and worker measurements currently use exactly two seats (`playersPerGame: 2`); requests for a larger match are rejected rather than silently simulated as a duel. The game needs evaluation across 2–11 players, including all faction choices, an additional Non-Aligned seat, and Drakh conversion changing the faction lineup. Larger-match performance, multiplayer opposition/coalition choices, victory denial, and profile strength remain unvalidated by these duel experiments. Follow-up coverage should include legal 3-, 4-, 6-, 8-, and 11-player lineups and conversion transitions, with paired seeds and holdouts within each player-count group. Do not promote a duel-tuned profile as a general multiplayer improvement.

Tuning accepts `workers` from 1 through 8 (default 1). The first candidate of each generation populates baseline checkpoints; remaining candidates run in a bounded pool and are scored only after full evaluations. A worker timeout or interruption stops the pool, retaining game checkpoints and any completed candidate scores. Per-candidate `.progress.json` files identify concurrent progress; `progress.json` reflects the most recently reporting worker. Reports record worker PID and start/end timestamps. Each worker has its own heap limit, so configured memory limits multiply with concurrency; output accounting reserves space for concurrent reports. Selection still waits for the whole generation and uses deterministic population order for ties. With the current population of six, at most five remaining candidates can run concurrently, and the final held-out evaluation currently uses one worker.


Multiplayer evaluation must change strategic context as well as match size. Include opponents still active, the number and proximity of victory threats, who benefits from each conflict, readiness needed for later opponents, exposure to retaliation, and opportunities to cooperate or deny victory. Measure candidate improvement separately by starting player count and surviving-player context; do not pool duel wins into a claimed 11-player strength score. A shared policy can condition scores on these features, with offensive/defensive profiles tested across the same contexts, rather than assuming a single duel-derived set of weights transfers unchanged. These contextual heuristics and multiplayer harness support are follow-up work, not implemented by the throughput changes.


### Drakh test harness (2026-11-01)

The unchanged `drakh-pawns` library deck now opens as Centauri with Londo and its prescribed hand. Conversion is performed by ordinary paid commands during play; the harness never installs a Drakh designation or ambassador directly. The legal menu and conversion executor share the same affordability and sponsor validation. A drawn Drakh ambassador can be preferred over the opening La'shan when its visible abilities justify the cost.

The heuristic weighs conversion against recruitment costs and losing standard victory, chooses among authorized private search candidates, develops Secret Masters, avoids re-targeting its existing Pawns, and compares alternate participation abilities. Candidate identities are supplied only to the search chooser; no private continuation or deck order enters the agent. Drakh power alone never triggers the heuristic's standard-victory preservation shortcut.

This is an initial legal-development policy, not a validated strong Drakh strategy. Chaos exchanges, Pawn action timing, taking credit for rivals' conflicts, and complete multiplayer victory forecasting remain areas for policy improvement. The rules kernel already adjudicates those cards. Tests exercise four seeds in both seat orders; decision-limited games demonstrate legal progress, not wins.

The worker benchmark example now includes 16 uncached games: four seeds across Minbari, Centauri Home, Psi Corps and Drakh against Human. It retains worker counts 1 through 8 and back, 160 decisions and two-second per-game cooldowns. This new workload must use a fresh frozen snapshot/results directory; its absolute timings cannot be combined with the earlier 12-game workload. Tuning examples include all four decks, but changing examples does not start training. Multiplayer 2-11-player evaluation remains separate work.


### Drakh-inclusive worker comparison completed (2026-11-01)
Frozen manifest: `f61040f5d6cc4d4cdaf04cb265471a42ed7b64bac348481fe6115baf7e2594d9`. Source/results: `.b5-experiments/worker-scaling/drakh-quiet`; machine-readable results in `comparison-report.json`. The user waived the sustained-low-CPU gate. No competing test/training jobs were detected, but ordinary background activity was not excluded: this is not a verified quiet-machine baseline.
All 16 rounds completed: 256 bounded game runs (16 distinct scenarios repeated), 40,960 decisions, zero rejected commands/failures, and identical command/state signatures at every worker count. The full seed-227 Minbari pilot finished in 285 decisions and matched the previous command/state hashes; its current unprofiled repeat took 20.53 seconds. No benchmark game finished within the 160-decision cap.
Elapsed seconds per 16-game batch, ascending then descending worker-count pass (cold worker startup and two-second per-game cooldown included):
- 1 workers: 67.40 / 67.60 s; 14.2 bounded games/min using the mean time; maximum summed worker RSS 245 MiB.
- 2 workers: 39.05 / 74.87 s; 16.9 bounded games/min using the mean time; maximum summed worker RSS 489 MiB.
- 3 workers: 54.14 / 59.67 s; 16.9 bounded games/min using the mean time; maximum summed worker RSS 744 MiB.
- 4 workers: 42.71 / 43.09 s; 22.4 bounded games/min using the mean time; maximum summed worker RSS 967 MiB.
- 5 workers: 24.42 / 31.05 s; 34.6 bounded games/min using the mean time; maximum summed worker RSS 1227 MiB.
- 6 workers: 35.39 / 34.28 s; 27.6 bounded games/min using the mean time; maximum summed worker RSS 1456 MiB.
- 7 workers: 22.44 / 23.25 s; 42.0 bounded games/min using the mean time; maximum summed worker RSS 1710 MiB.
- 8 workers: 23.35 / 19.33 s; 45.0 bounded games/min using the mean time; maximum summed worker RSS 1946 MiB.

Eight workers had the lowest mean batch time (21.34 s), about 3.16 times the one-worker mean (67.50 s), using at most 1,946 MiB summed worker high-water RSS. Seven workers were close (22.85 s mean, 1,710 MiB); use eight for this standalone game workload, or seven to leave more headroom. These are provisional workload-specific choices, not an optimum proven across hardware.
The two-worker repeat varied from 39.05 to 74.87 seconds; five workers varied from 24.42 to 31.05 seconds. Static job striping and background activity confound scaling; the data do not establish a universal monotonic speedup. Policy-decision p95 rose from 0.152-0.157 ms at one worker to 0.301-0.314 ms at eight. Maximum policy latency across all runs was 3.35 ms. These latency figures exclude engine projection and apply work. Memory excludes parent/esbuild and sums per-worker peaks that may occur at different times.
For the current six-candidate optimizer, five parallel candidate workers is the useful scheduling ceiling after its serial baseline candidate; final holdout is also serial. Treat five as a trial setting rather than claiming the game benchmark measures whole-optimizer speedup. No training was launched and tuning defaults were not automatically changed. Future evaluation still needs 2-11 players, additional Non-Aligned seats, Drakh conversion, and board-dependent policy assessment.


### Shared benchmark queue and optional cooldowns (2026-11-01)

`benchmark-computer-workers.ts` now offers `scheduler: "dynamic"` as an opt-in setting. A fixed, bounded pool of child processes requests its next game over IPC only after checkpointing the preceding game. The coordinator assigns every requested job once, compares the complete requested/reported job multisets, and keeps canonical job ordering for command/state comparisons. Each game still constructs a fresh engine and agents; worker assignment never changes the seed or supplies hidden information to a policy. `scheduler: "static"` remains the default, using fixed striped batches; the measured workload did not show an additional queue speedup. Actual process count is capped at the number of jobs, with the existing below-normal priority and per-worker heap limits.

Benchmark and tuning examples now use `cooldownMs: 0`. An explicit nonzero benchmark cooldown occurs between actual games, with no sleep after a worker's final game. Cooldowns remain configurable. Parent cancellation/timeout shuts down the pool and waits for remaining children to close; a disconnected queue worker exits with an error instead of waiting forever. Partial per-worker reports remain available on failure.

The queue change is for the raw-game benchmark. The optimizer already assigns candidate evaluations from a queue; its baseline preparation and final holdout remain serial. This change does not claim to parallelize those stages or establish multiplayer playing strength.

Validation: an actual child-process integration test compares dynamic and static command/state hashes, verifies each requested seed occurs once, and checks a worker request larger than the job count. A separate test checks invalid scheduler rejection and timeout cleanup. Typechecking passes. Paired performance results follow.

Fresh comparisons used the previous frozen implementation with its original two-second pauses, the new implementation with fixed batches and zero pauses, and the new shared queue with zero pauses. The same 16 games, four seeds/decks, 160-decision limit, worker heaps and priority were retained. Each setting ran twice in forward/reverse order; the low-CPU gate stayed disabled as requested. No competing jobs were detected. Results are workload-specific and still subject to ordinary background noise.

Elapsed seconds per 16-game batch:
- 1 workers, old: 67.87 / 67.44 seconds.
- 1 workers, queued: 42.17 / 35.31 seconds.
- 5 workers, old: 30.12 / 24.41 seconds.
- 5 workers, no-pause: 16.22 / 17.45 seconds.
- 5 workers, queued: 16.40 / 18.91 seconds.
- 8 workers, old: 23.14 / 23.49 seconds.
- 8 workers, no-pause: 15.92 / 16.09 seconds.
- 8 workers, queued: 21.46 / 15.99 seconds.

At five workers, zero-pause fixed batches reduced mean time from 27.27 to 16.84 seconds (about 38%). At eight, the mean fell from 23.32 to 16.00 seconds (about 31%). The queued five-worker mean was 17.65 seconds; eight-worker queue timings varied from 21.46 to 15.99 seconds. These measurements do not demonstrate an extra gain from queuing, so it is available without becoming the default. The one-worker queued, zero-pause mean was 38.74 seconds versus 67.66 seconds for the old settings; this combines cooldown and queue changes, unlike the separate five/eight-worker comparisons.

All 256 runs / 40,960 decisions matched the same per-game command/state hashes, with zero failures. None of these capped games finished, so the measurement remains throughput evidence. Full data and frozen sources are local under `.b5-experiments/queue-speed/`, with summarized numbers in `comparison-report.json`. No old snapshots or active training runs were changed. The optimizer examples also use zero cooldown, but whole-optimizer acceleration has not been measured here.


### Engine execution profile and sponsorship quotes (2026-11-01)

Profiling the full seed-227 Minbari game (285 decisions, finished) identified repeated attachment lookups as the largest sampled self-time consumer: `blankingAttachments` accounted for 7.50 s / 35.9% of the initial CPU sample. Aggregate by function and source file when reading V8 profiles: the same function appears at many call-tree nodes. `preDamageAbility` followed at 2.52 s / 12.1%. A separate raw CPU profile traced attachment lookup callers to sponsorship legality/costs, influence reconciliation, and other live blanking checks.

The retained changes reject impossible enhancement host zones/types before derived mark/text checks and check for relevant discount/influence effects before evaluating their blanking state. One synchronous sponsorship-cost quote now uses the existing read-only derived-stat cache; it is discarded before payment or any mutation. Each subsequent quote gets a fresh scope. Suppression, neutralization, racial restrictions, mark requirements, costs and influence calculations retain their existing conditions.

A direct-loop replacement for the uncached attachment scan was tested and rejected: it improved the Minbari pilot but slowed Centauri, Psi Corps and Drakh in repeated batches. The original scan remains. Only the eligibility checks and quote-scoped cache are retained; measurements under `measurement/` describe the rejected intermediate candidate, not the final implementation.

Validation: 797 targeted rules tests passed for the eligibility checks, followed by 322 sponsorship/cache tests after adding the quote scope. A new regression verifies that quotes leave state unchanged and refresh after discount-source suppression, removal, controller changes and payment. Existing attachment lifecycle checks explicitly exercise both live and scoped lookup paths. Typechecking passes.

Measurements use frozen before/final source snapshots, 1536 MiB heaps, below-normal priority, no per-game cooldown and no CPU-idle gate. Competing test/training jobs are monitored and excluded. Files are retained locally in `.b5-experiments/engine-execution/`; the raw CPU profile is approximately 3.4 MB. Final timing comparisons use unprofiled runs under `final-measurement/` rather than profiling totals.

Final unprofiled repeats (before / final / final / before) reduced the full pilot mean from 20.41 s (20.42 / 20.39) to 16.30 s (16.23 / 16.37), a 20.1% reduction. The four-deck batch mean fell from 37.85 s (37.88 / 37.81) to 33.13 s (32.93 / 33.33), a 12.5% reduction. These are summed game execution times, excluding process startup. All four validation decks improved: Minbari 21.34 to 18.21 s, Centauri 5.75 to 5.34 s, Psi Corps 4.98 to 4.38 s, and Drakh 5.78 to 5.20 s. Validation seeds were 241, 251, 257 and 263 respectively, capped at 300 decisions each.

All 20 runs / 5,940 decisions matched command traces, final-state hashes and termination outcomes, with zero rejected commands; all eight measurement rounds completed cleanly. The final profile reduced attachment-lookup sampled self time from 7.50 to 3.86 s; ability calculation remained around 2.51 s and is a useful next profiling target. Profile samples are diagnostic, not the source of the unprofiled timing comparison. Results are recorded in `final-measurement/comparison-report.json`. Two repeats per workload support a local improvement, not a universal speedup claim. The CPU-idle gate was waived, so ordinary background activity can affect measurements. These are single-worker duel execution measurements, not whole-optimizer speedups or multiplayer-strength evidence.


### Separate multiplayer fixtures (2026-11-01)

`computer-player-multiplayer.ts` keeps multiplayer experiments separate from duel throughput and weight tuning. `multiplayerCases()` defines 260 cases: player counts 2–11, seeds 271/277, every cyclic seat rotation, ordinary and Drakh-conversion variants. Seat IDs remain attached to their decks during rotation. The tenth seat adds a second Non-Aligned faction; the eleventh adds the original Narn War deck. Drakh replaces the Centauri lineup entry (the second entry in two-player cases), starts with its ordinary faction and must convert through normal play. This is an initial curated lineup matrix, not exhaustive faction-combination coverage.

Setup resolves exact supported printings, validates every deck before submission, and uses normal acknowledgement, deck submission and opening-selection commands. Missing support produces `blocked-setup`; it never silently changes a deck. Narn War currently blocks the 11-player cases. The exported match constructor also accepts explicit custom lineups. Controllers receive the existing seat-specific decision interface.

Run one bounded case with `npm run smoke:computer:multiplayer -- 3 271 100` (player count, seed, decision cap). Output includes termination reason, rejected commands, command/state hashes, seat order, winners and final faction/Drakh designations. No full matrix or overnight training starts automatically. The matrix is available for a later supervised runner; this initial CLI runs the first ordinary lineup only. Decision-limit stops are not draws or losses, and timings are not controlled scaling measurements.

Validation: 13 tests cover the case matrix, normal setup for 2–10 seats including two Non-Aligned factions, the explicit 11-seat coverage blocker, identical repeated rotated three-player traces and legal three-player Drakh conversion over 120 decisions. These establish fixture readiness and limited legal progression, not full-game completion or multiplayer strategic strength. Board-dependent strategy, coalition/voting/victory-denial scenarios, held-out opponents and long-match supervision remain separate work.


### Supervised multiplayer matches

`npm run benchmark:computer:multiplayer -- tools/import/multiplayer-suite.example.json <fresh-output-directory>` runs a sequential, explicitly configured suite. The output directory's parent must exist. Configure seeds, player counts, rotations, ordinary/Drakh variants, decision cap and wall timeout; the example defines 40 matches at 1,000 decisions with player-count-based wall allowances. Omit rotations to include every cyclic order. Output directories must be new so results cannot accidentally mix with an older run.

Each match uses an isolated child with a 1536 MiB heap limit. The parent can terminate that child even if a synchronous engine operation stalls. It retains bounded stderr and compact results, atomically replacing the suite summary after every match. Finished games, decision limits, blocked setup, wall timeouts and failures remain distinct; rejected commands invalidate a result. A timeout discards any partial terminal result. Harness hashes are recorded but do not freeze the entire engine: controlled performance/weight comparisons still require a frozen checkout. No training or parallel suite starts automatically.

Seventeen tests cover the fixtures and supervisor, including a real forced worker timeout and an isolated successful capped match. Typechecking passes. Larger-table progression, strategic threat-response fixtures and more seeds/rotations remain necessary before claiming multiplayer strength.


The first supervised pilot (`.b5-experiments/multiplayer/pilot-results/summary.json`) used three seats, seeds 271/277, ordinary and Drakh variants, rotation 0, a 1,000-decision cap and a 120-second wall limit. Three matches reached standard victory after 591, 642 and 769 decisions, each with zero rejected commands. The seed-277 Drakh match hit the wall limit and was terminated by its parent; its progress/rejection count is unavailable because this initial supervisor retains terminal reports only. This is an unresolved completion/performance observation, not evidence of a deadlock, draw or loss. The next diagnostic improvement is bounded progress checkpoints to distinguish slow progression from stalls before expanding the long-game matrix. No pilot processes remain running.


Multiplayer time allowances now default to `max(300, playerCount * 120)` seconds: six minutes at three seats, ten at five, sixteen at eight and twenty-two at eleven. These are provisional allowances, not measured runtime guarantees. An explicit `timeoutSeconds` still overrides the default (positive, at most one hour). Decision limits remain separate and unchanged. Workers send compact progress after setup and every 25 applied commands; the parent keeps only the latest checkpoint, including on timeout. This bounds retained diagnostic data and distinguishes observed progress from an unknown terminal outcome. A checkpoint's command count is not a completed-game result.


With the new six-minute allowance, the seed-277 three-player Drakh retry finished in 140.9 seconds (including worker startup), after 769 decisions, with zero rejected commands and a standard victory. Its last checkpoint recorded 750 commands at turn 37. Results are under `.b5-experiments/multiplayer/retry-277-results/`. This confirms completion of that configuration on the current checkout; the prior run stopped at 120 seconds. The checkout was not frozen across these runs, so this is not a controlled timing or command-equivalence comparison. Five supervisor tests and typechecking passed after the allowance/checkpoint changes.


### Multiplayer read-only lookup optimization (2026-11-01)

The 11-seat seed-281 profile confirmed repeated attachment, agenda and enhancement scans as substantial costs through decision 800. The profiling continuation was stopped after saving the 0–160, 160–400 and 400–800 segments and their state snapshots; the earlier long-match suite remains stopped. The initial profiled 160-command trace/state matched the unprofiled pilot.

The existing synchronous stat-cache scope now retains active source candidates, per-seat agenda policies and table-enhancement lists. Trait checks reuse the existing attachment index. Exact visibility, neutralization, suppression, attachment and effect conditions remain in place. Unscoped callers retain live evaluation; no cache spans a mutation or an entire command. This change does not cache ability results or change AI policy.

Validation: 164 targeted rules tests passed, including a new comparison of scoped and live policy/trait results across face-down changes, suppression, neutralization, control changes, detachment, discard and deletion. All twelve recipient views (eleven players plus spectator) matched the frozen baseline at saved positions 160, 400 and 800, and projection did not mutate either state. Four alternating-order measurements of all views per position showed mean time reductions of roughly 36%, 37% and 36% respectively. These are diagnostic view-generation measurements, not whole-match speedups.

A 40-decision continuation from position 800, measured in before/after/after/before order, took 7.15/5.14/4.94/6.73 seconds: mean 6.94 seconds before versus 5.04 after, about 27% less time. Commands, termination outcomes and complete states matched in all four continuations. Five separate 80-decision duel comparisons (seed 293; Minbari, Centauri Home, Psi Corps, Drakh and Narn War versus Human) also matched commands and complete states. Duel checks establish behavioral equivalence on those samples, not a measured duel speed improvement. Runtime comparisons ran after stopping the profiling worker, without a sustained CPU-idle gate. The samples remain small and do not establish full-match or optimizer speedups.

Local reproduction scripts and results: `.b5-experiments/multiplayer/cache-comparison.mjs` / `.json` and `cache-deck-check.mjs` / `.json`. Baseline code and runtime dependencies are frozen under `long-11/source`; snapshots and raw CPU profiles remain under `long-11/profile-results`. Candidate measurements use the working checkout. No long-match suite was restarted.


### Ability lookup narrowing, second pass (2026-11-01)

The optimized long profile hit its 40-minute watchdog. Its last checkpoint was 2,125 commands at turn 20 with zero rejected commands; complete profiles/snapshots were saved through 2,000. In the 1,600–2,000 segment, command execution took 558.4 s, projection 193.2 s and AI scoring 0.07 s. Attachment lookups and pre-damage abilities remained dominant. The stale worker status saying running is superseded by `optimized-long-11/profile-watchdog.json` and `profile-exit.txt`.

The second pass reuses the read-only attachment index for ability-increase restrictions, highest-ability suppression and ambassador-bonus attachment checks. Ready-character and Inner Circle aura loops check for the relevant ability effect before blanking. Broad aura/fleet-modifier loops reuse the read-only active-source candidates; their individual zone, controller and neutralization checks remain unchanged. No ability-result memoization or new mutation-spanning scope was introduced.

Compared with the frozen first optimization under `optimized-long-11/source`, all twelve recipient views remained identical at positions 800, 1,600 and 2,000, without state mutation. Four alternating-order repetitions reduced mean view-generation time by 31.8%, 31.6% and 31.3% respectively. From position 2,000, four 40-decision continuations in before/after/after/before order took 23.10/20.14/19.73/22.93 seconds. Means were 23.02 versus 19.93 seconds (13.4% less time), with identical commands, termination outcomes and final states. These incremental results do not establish a whole-match speedup.

Validation passed: 427 targeted rules tests (including attachment/agenda lifecycle, ability state, host ability effects, Zathras recursion/family and Human completion), typechecking, and exact 80-decision duel replays for five decks at seed 293 (Minbari, Centauri Home, Psi Corps, Drakh and Narn War). Local reports/scripts are `.b5-experiments/multiplayer/ability-comparison.*` and `ability-deck-check.*`. Profiling and other test jobs were not running during timing comparisons; no sustained CPU-idle gate was used. More selective per-effect indexes and completed ability-value caching remain potential later steps requiring separate measurements and recursion safeguards. No background matches were restarted.


### Ability modifier candidate indexes, third pass (2026-11-01)

Remaining direct host-enhancement scans in pre-damage ability calculation now use the existing attachment index. Read-only scopes also cache candidate providers by effect category and ability: ready-character auras, Inner Circle auras, shared ability modifiers, fleet-defense bonuses and fleet grants. Candidate lists preserve source order; the existing resolution code retains all applicability checks. Providers affecting every ability or runtime-selected abilities are conservatively retained. Recursive effects still calculate normally, and no ability-result cache was added.

The immediately preceding working version was frozen under `.b5-experiments/multiplayer/ability-index-before/source` before edits. Comparing that baseline with this pass, four alternating-order measurements at positions 800, 1,600 and 2,000 reduced mean generation time for all twelve views by 22.7%, 31.7% and 35.5%. Every view matched and states remained unchanged. Four 40-decision continuations from position 2,000 (turn 19) in before/after/after/before order took 20.29/17.29/16.64/19.57 seconds: mean 19.93 versus 16.97 seconds, 14.9% less time. All commands, run outcomes and complete states matched. This is an incremental short-continuation result, not a measured full-match speedup.

Validation: 428 distinct targeted rules tests passed across the ability, recursive-family, host-modifier, agenda, trait and enhancement fixtures. A new regression confirms index refresh after rotation, suppression, controller changes, discard/restoration, definition/generation changes and deletion. Typechecking and exact five-deck, 80-decision replay comparisons at seed 293 passed. Reports and scripts are local under `.b5-experiments/multiplayer/ability-index-comparison.*` and `ability-index-deck-check.*`. Timing runs were sequential with no other agent-launched benchmark/test work; ordinary background activity was not gated. Nothing remains running; long-match tests have not been restarted.


### CPU-efficiency and representative-table profiling

New profile instrumentation can use `tools/import/src/computer-profile-resources.mjs`. It records process user+system CPU milliseconds independently from elapsed milliseconds, with cumulative and interval values normalized by completed decision count. Empty intervals report null per-decision values. Memory reports include current RSS/heap, sampled peak RSS/heap and the process-lifetime peak RSS. Sampled heap peaks are not exact maxima; lifetime RSS includes startup. CPU includes all process threads and profiler/reporting overhead, so compare equivalent instrumentation. These diagnostic counters do not replace unprofiled before/after timing runs.

Two four-player profiles (seeds 281/283, ordinary Human/Minbari/Centauri/Non-Aligned lineup, rotation 0, 3,000 decisions or 40 minutes each) are prepared under `.b5-experiments/multiplayer/four-player-resources/`, with copied/verified runtime sources. The queued supervisor was cancelled at the user's request before either four-player profile launched. No automatic follow-up runs are scheduled; optimizations come first. Progress counters update every 25 commands; CPU profiles include per-segment CPU and elapsed time per decision, current memory and sampled peaks. Artifact accounting remains bounded to 160 MiB per profile. Check `queue-status.json` for queued/running/completed state and per-seed outcomes; this paragraph records configuration, not completed results. Existing 11-player artifacts are unchanged and lack retrospective exact process CPU counters. Future stress profiles can reuse the same meter.

Resource-meter arithmetic, empty intervals, monotonic decisions and sampled peak retention are covered by `node --test tools/import/src/computer-profile-resources.test.mjs` (two passing tests).


### Narrow read scopes and automatic-rule filtering (2026-11-01)

The indexed 11-player profile was explicitly stopped at the user's request, after its 2,375-command checkpoint (turn 22, no rejected commands). Completed CPU profiles and snapshots through 2,000 commands are preserved. The four-player follow-up queue remains cancelled.

`greatestPreDamage` now shares one read-only scope across its five ability calculations, reusing an existing scope where present. The mercenary bidding scan also shares a narrow read-only scope and excludes deck/hand cards before trait computation. The whole `actionOptions` method was deliberately not scoped: preview helpers temporarily change event modes and alternate pricing, and other paths reconcile state. Automatic rule processing checks in-play status and relevant fleet-discard, named-discard and neutralized-location effects before evaluating blanking. Unplayed cards remain eligible for rules that inspect hands/decks; this is not a global exclusion.

Baseline sources were frozen under `.b5-experiments/multiplayer/scope-before/source`. All twelve recipient views at positions 800/1,600/2,000 remained identical with no state mutation. Isolated view-generation samples were 5.4%, 7.7% and 5.4% slower in this comparison; this pass targets command work, and no view-speed improvement is claimed. Four 40-decision turn-19 continuations in before/after/after/before order averaged 16.87 s before versus 14.98 s after (11.2% less time), with exact command/run/state equivalence. A separate CPU-instrumented repeat averaged 20.32 CPU-seconds before versus 17.88 after: 508.0 versus 446.9 CPU-ms per decision (12.0% less CPU). Its elapsed means were 18.86 versus 16.47 seconds. Samples are small; timing variation and garbage collection remain material. Memory snapshots from the shared measurement process are diagnostic, not isolated per-version peak comparisons.

Validation passed: 267 targeted rules tests covering abilities, host modifiers, fleet/ISA policies and recursive family effects; a new greatest-ability regression covers modifier changes, damage, suppression and restore; five 80-decision duel replays at seed 293 matched exact commands/states; typechecking passed. Local scripts/reports are `scope-comparison.*`, `scope-cpu-comparison.*` and `scope-deck-check.*` under `.b5-experiments/multiplayer/`. No long run or follow-up queue was restarted.


### Attack-target query scopes (2026-11-01)

A trial combining completed pre-damage ability caching with race/global-effect lookup changes improved the turn-19 continuation by only about 0.4%, within observed variation. That trial was reverted; no general ability-result cache was retained. A fresh 40-decision CPU profile of the preceding version (`next-hot.cpuprofile`) instead identified outside-attack target enumeration as the largest remaining attachment-lookup caller cluster (target protection, reciprocal permissions and leadership checks).

The retained change scopes one outside-attack target query as a synchronous read, leaving attack execution outside the scope. Its transitive engine-helper scan found no state assignments; live-versus-scoped regression checks additionally verify unchanged state and matching targets across suppression, neutralization, control and leadership changes. Leadership-permission checks now reject irrelevant leaders before blanking, and Babylon-influence calculation rejects sources without influence effects before blanking. Original permission/neutralization semantics remain in place.

Against `.b5-experiments/multiplayer/next-before/source`, four 40-decision continuations in before/after/after/before order averaged 14.90 versus 12.80 seconds (14.1% less time). A separate CPU-instrumented repeat averaged 18.66 versus 15.66 CPU-seconds, or 466.4 versus 391.4 CPU-ms/decision (16.1% less CPU); elapsed means were 16.87 versus 14.08 seconds. Commands, run outcomes and full states matched. Isolated view-generation samples were 3–8% slower in this comparison; this pass improves command-side target queries and does not establish a view-generation or full-match speedup. Shared-process memory snapshots are diagnostic rather than isolated per-version memory peaks.

Validation: 375 targeted tests covering outside/special attacks, Kalain, fleet services, participation, ISA policies and scoped stats; five exact 80-decision duel replay comparisons; typechecking. Local scripts/reports: `next-comparison.*`, `next-cpu-comparison.*`, `next-deck-check.*` under `.b5-experiments/multiplayer/`. The `next-comparison` files describe the retained candidate, not the rejected trial. All profiling/testing is stopped; nothing is queued.


### Read-only relationship indexes (2026-11-01)

Added scope-local fleet-to-leader and card-to-conflict indexes, and reused the attachment index in host-enhancement queries. Leadership still uses `ledFleetIds`, preserving action lifetime and generation checks. Participation retains role, ability, generation and supporter-mark checks. Indexes expire with each read-only scope; no persistent ability-score cache was added.

Frozen baseline: `.b5-experiments/multiplayer/relationships-before/source`. Local reports: `relationships-hot.json`, `relationships-cpu-comparison.json`, `relationships-views.json` and `relationships-deck-check.json` under the multiplayer experiment directory. The short inspector sample identified remaining attachment scans, marked-supporter opposition and leader-mark scans alongside cloning costs.

On the saved seed-281, 11-seat turn-19 position, 40-decision ABBA replays averaged 14.007 seconds before and 11.723 seconds after (16.3% less elapsed time); CPU averaged 15.539 seconds before and 13.188 seconds after (15.1% less). Individual elapsed samples were 15.138/12.876 seconds before and 12.789/10.656 seconds after: variation limits generalization. Commands, run results and complete states matched exactly. All 12 recipient views matched without state mutation at decisions 800, 1600 and 2000; isolated projection time fell about 40–41% at these positions. Memory readings share a process and are not isolated peak comparisons.

Validation: 297 targeted tests covering projections, Kalain, participation, outside attacks, host abilities and Zathras; five 80-decision deck replays (Minbari, Centauri, Psi Corps, Drakh and Narn) matched the frozen baseline. Typecheck passed. No long run is started or queued.

Remaining optimization candidates: additional narrowly audited read-only scopes and effect-first filtering; greatest-ability result reuse only if new evidence justifies it; dependency-aware persistent ability values for eventual UI use; growing history/snapshot cloning costs. These changes do not establish normal four-player throughput or multiplayer playing strength.


### Rollback receipt history and effect-first queries (2026-11-01)

Command rollback now deep-clones mutable gameplay state but shallow-copies the receipt dictionary. Historical receipt records are shared only for internal command checkpoints: engine commands append or replace dictionary entries and never mutate prior receipt contents. Public snapshot and restore still deep-clone everything. Events, operations and gameplay continuations are not omitted or truncated. Future code that mutates a historical receipt in place would violate this internal invariant and must instead replace it or restore deep copying.

Moved relevant effect checks ahead of blanking scans in sponsorship trait bans, named-event restrictions, fleet repair restrictions and Venlesh discard-origin handling. No broad mutation-spanning cache was introduced.

Frozen baseline: `.b5-experiments/multiplayer/copy-before/source` (includes the preceding relationship indexes). Reports: `copy-cpu-comparison.json`, `copy-hot.cpuprofile`, `copy-views.json`, `copy-deck-check.json`. Same saved seed-281, 11-seat turn-19 board, 40 decisions, sequential ABBA comparison: before 12.850/10.812 seconds, after 11.259/9.456 seconds; means 11.831 versus 10.358 seconds (12.4% less). CPU means 13.196 versus 11.789 seconds (10.7% less). All commands and complete resulting states matched. Samples vary substantially; these are short local measurements, not four-player or full-match speed claims. Shared-process memory is not an isolated peak comparison.

All 12 recipient views matched at decisions 800, 1600 and 2000 without changing state. Isolated projection means were approximately 3% faster, 9% slower and 6% slower respectively: no projection-speed gain is established by this pass. The post-change inspector sample attributed roughly 191 ms to structuredClone under apply and 1212 ms to blankingAttachments; diagnostic samples identify remaining work and are not paired timing comparisons.

Validation: 347 targeted tests, including new rollback/receipt-replacement and snapshot-isolation tests, existing damage/discard continuation coverage, five 80-decision deck replays and TypeScript typecheck passed.

Reassessment: continue to prefer narrowly scoped attachment/provider reuse where measured. Greatest-ability result caching remains unproven after prior low-gain trials. Persistent current-ability caching remains a future UI-oriented feature requiring explicit invalidation dependencies, rather than an assumed performance win. No long profile or training run was started or queued.


### Promotion and attachment query pass (2026-11-01)

Promotion-cost queries now share a fresh read-only stat scope. The engine-method traversal rooted at promotionCost reached 72 methods without property assignments; regression checks compare scoped and unscoped costs and unchanged state after attachment, suppression, neutralization, controller and sponsor-mode changes. Attachment indexes are also reused for host aftermath restrictions, event protection, attacker attachments and promotion discounts. Provider filtering precedes blanking for promotion-fleet discounts, promotion-trait discounts, rotation restrictions and relevant attack restrictions. Existing exceptions where aftermath effects do not consult blanking remain unchanged.

Baseline: dc98794, frozen at `.b5-experiments/multiplayer/providers-before/source`. Local reports: `providers-cpu-comparison.json`, `providers-views.json`, `providers-deck-check.json`. Same seed-281 11-seat turn-19 snapshot and 40-decision ABBA replay: before 11.499/9.212 seconds, after 10.140/8.607 seconds. Mean elapsed 10.355 to 9.373 seconds (9.5% reduction); CPU 11.602 to 10.586 seconds (8.8% reduction). Commands, final states and run results matched exactly. These short local samples show warmup/order variation and do not establish normal four-player or full-match speedup. Memory was measured in a shared process, not as isolated peaks.

All 12 recipient views matched at saved decisions 800, 1600 and 2000, without mutation. Projection means were approximately unchanged, 4% slower and 4% slower: this pass establishes replay improvement, not projection improvement. Validation: 513 targeted tests across promotion/projection, sponsorship, rotation, attack, aftermath and fleet services; five 80-decision deck replays; typecheck and diff whitespace checks passed. No long run was started or queued.


### Race/mark result-cache and controlled-index experiment (2026-11-01)

Tested completed race and mark caches plus per-controller/per-zone indexes inside read-only scopes. Race keys included the definition object; controlled queries returned fresh arrays to preserve caller mutation behavior. This added complexity produced only about 1% reduction on the saved 11-seat replay, and mixed short four-player results. Removed all three trial caches; their local source is retained as `race-cache-trial.ts.txt` for experiment provenance only.

Retained a smaller change: effectiveRace reuses existing active-source/attachment indexes and tests host-race effects before blanking; characterMarkCount reuses active-source and attachment indexes. No new cached actual values or controlled-card cache remains. Existing generation, source activity and blanking semantics are preserved.

Baseline frozen at `.b5-experiments/multiplayer/race-before/source`, including the preceding uncommitted promotion/provider pass. Trial reports use `race-*`; final retained-code reports use `race-index-*`. The 40-decision seed-281 late-game ABBA comparison averaged 9.443 to 9.354 seconds (0.9% less elapsed), CPU 10.859 to 10.633 seconds (2.1% less). Projection comparisons at decisions 800/1600/2000 were approximately 6% faster, 4% faster and unchanged. These small effects and timing variation do not establish a dependable general improvement.

Added short four-player checks using seeds 281 and 293, rotation 0, Human diplomacy/Minbari fleets/Centauri shadows/Non-Aligned coalition. Eighty decisions per run, ABBA within each seed, excluding setup: seed 281 elapsed means 753 to 715 ms, seed 293 654 to 636 ms. CPU means 1086 to 1055 ms and 813 to 774 ms. These are early-match checks, not dense four-player or full-match throughput evidence, and do not exercise every multiplayer faction/rotation. No long run was started.

All traces, complete final states and recipient views matched. Validation: 367 targeted race/mark/contextual-mark/Psi Corps/Drakh/Zathras/projection tests, five duel deck replays and typecheck. New regression coverage compares scoped/unscoped race and marks across loyalty, suppression, control, generation and zone changes, preserves distinct definition inputs and checks controlled-list array isolation. The original persistent-score/cache proposals remain deferred pending stronger evidence.


### Action option lookup and remaining attack queries (2026-11-01)

Replaced actionOptionBanned's board-wide card/action-prefix scan with option-prefix parsing and instance dictionary probes. All legacy card-ID-prefix matches are retained, including colon-bearing IDs and IDs prefixing other IDs; activation remains an exact-ID match. Own-property lookup avoids prototype entries. Personal Quest exposure reuses attachment indexes and checks timing/effect eligibility before blanking. Mandatory fleet opposition checks for the relevant fleet effect before blanking.

Frozen baseline: 4c8f604 at `.b5-experiments/multiplayer/options-before/source`. Reports use `options-cpu-comparison.json`, `options-views.json`, `options-deck-check.json`. Forty-decision seed-281 late-game ABBA elapsed samples: before 10.243/8.767 seconds, after 9.183/7.698 seconds; mean 9.505 to 8.441 seconds (11.2% reduction). CPU mean 10.758 to 9.867 seconds (8.3% reduction). Traces, complete final states and run outcomes matched. Warmup/order variation remains; these are local short replay results, not full-game speed claims.

All 12 recipient views matched without mutation at saved decisions 800, 1600 and 2000. Isolated projection means were approximately 1%, 8% and 4% slower, so no projection gain is claimed. Validation: 397 targeted action-ban, host-tools, attacks, fleet-services, command-support and participation tests; five 80-decision deck replays; typecheck. The new action-ban test compares against the original scan over varied prefixes, activation suffixes, prototype-like IDs and instance generations. No long run started or queued.


### Participation query scope (2026-11-01)

canParticipate now checks universal zone/conflict-status restrictions and non-override rotation/neutralization restrictions before expensive derived queries. Each surviving query shares a fresh read-only stat scope. The engine call traversal rooted at canParticipate reached 49 methods without property assignments. participationTextAllows reuses one participant/leader list and checks the Narn-leader-blocking effect before blanking. Explicit ability overrides retain their existing rotation/neutralization exception. No cached participation booleans persist between calls.

Baseline frozen at `.b5-experiments/multiplayer/participation-before/source` includes the preceding action-option pass. Filter-only trial brought little improvement; final `participation-cpu-comparison.json` includes the shared scope. Same 40-decision seed-281 turn-19 ABBA replay: elapsed before 8.967/7.751 seconds, after 8.400/7.296 seconds; means 8.359 to 7.848 seconds (6.1% less). CPU means 9.820 to 9.094 seconds (7.4% less). Commands, states and outcomes matched. These short same-process timings are subject to warmup/order variation, not full-game performance evidence.

All 12 recipient views matched at decisions 800/1600/2000 without mutation. Isolated projection means were 4%, 10% and 7% slower, so this pass does not establish a projection improvement. Validation: 449 targeted tests, including five new scoped-versus-unscoped participation fixtures covering overrides and state changes; five 80-decision deck replays; typecheck. No long run started or queued.


### Projection regression investigation: isolated processes (2026-11-01)

Rechecked the participation pass against its frozen pre-change source using sequential fresh Node processes in ABBA order. Each process imports only one engine version, visits identical saved positions, warms each position with five complete projection rounds after the diagnostic round, then measures eight rounds over all 12 recipients. No other tests or benchmarks ran concurrently. Local reproduction scripts are `projection-process-worker.mjs` and `projection-process-compare.mjs`; evidence is `projection-process-comparison.json`.

Across two independent processes per version, mean wall times at decisions 800/1600/2000 were approximately 137.00/216.69/280.76 ms before and 137.05/221.09/284.14 ms after: effectively unchanged, 2.0% slower and 1.2% slower. Individual process results varied more than these small mean differences. The previous 4–10% projection slowdown was not reproduced as a consistent effect under this design. This does not prove exact equality or identify a single cause of the earlier timing difference; shared-process JIT/GC and run-order effects remain plausible explanations.

Diagnostic calls during all-recipient projection were zero for canParticipate, promotionCost, sponsorCost and outsideAttackTargets at every position. Thus the newly scoped participation query does not execute on these projection paths, ruling out its nested index construction as the direct cause here. All recipient-view and final-state hashes matched across versions/processes. No engine fix or additional CPU profile was justified by a confirmed regression. No long run or background job remains.


### Consolidated current-code profile (2026-11-01)

Frozen/verified both the pre-sequence `scope-before/source` baseline and current code at `.b5-experiments/multiplayer/current-profile/source`. The current freeze includes uncommitted action-option and participation changes. Reproduction: `current-profile/run.mjs` launches fresh sequential processes via `worker.mjs`, warms each version with 10 decisions from the same saved seed-281 turn-19 state, restores that state, then measures 40 decisions. Timings are ABBA, with a separate fifth inspector run excluded from timing means. Results/hashes: `current-profile/comparison.json`; inspector evidence: `current-profile/current.cpuprofile`; aggregation: `current-profile/hotspots.json`.

Unprofiled elapsed samples before 20.695/20.664 seconds, current 8.121/8.103 seconds. Means 20.680 to 8.112 seconds, 60.8% less elapsed time (about 2.55x throughput for this segment). CPU means 22.492 to 9.368 seconds, 58.4% less CPU; 562.3 to 234.2 CPU ms per decision. Command trace, complete final-state and all 12 recipient-view hashes matched in every run, including the profile. No rejected commands. This is a short 11-player stress-position comparison against the frozen pre-sequence baseline, not a full-game or normal four-player speed claim. End-of-run memory readings are available but are not peak-memory evidence.

Current profile: 8.479 seconds sampled. Attachment lookup self time 1.051 seconds (12.4%); greatestPreDamage including descendants 1.351 seconds (15.9%); neutralization checks including descendants 1.424 seconds (16.8%); visibleAppliedMarks self 0.376 seconds (4.4%), including descendants 0.666 seconds (7.9%); canParticipate including descendants 0.971 seconds (11.4%). Action-option generation remains 3.409 seconds including descendants (40.2%). These categories overlap and cannot be summed. Remaining opportunities are repeated provider/index construction during neutralization queries, displayed mark aggregation, and specific remaining attachment callers such as attachedParticipationAbilities and discard-origin queries. Any mutation-spanning neutralization optimization needs dependency tracking because earlier removals can change later card thresholds; do not scope the whole mutating pump loop.

The profile completed normally. No overnight training, background queue or long match was launched.


### Displayed-mark provider aggregation (2026-11-01)

visibleAppliedMarks resolves eligible attached host-mark grants, ambassador-group printed grants and unexpired temporary grants once per card, then sums the six displayed mark types. Conditional and contextual mark calculations, purged-grant clamping, existing applied marks and visibility guards retain their prior semantics. Uses the existing attachment index and adds no persistent mark-result cache.

Baseline frozen at `.b5-experiments/multiplayer/marks-before/source`, including preceding uncommitted action-option and participation work. Separate-process projection reproduction uses `marks-process-compare.mjs` and the shared projection worker with identical warmup and ABBA order; results in `marks-process-comparison.json`. Mean all-recipient projection time at decisions 800/1600/2000: 135.910/219.871/279.523 ms before, 80.122/132.269/183.235 ms after: 41.0%, 39.8%, 34.4% reductions. All 12 recipient-view hashes and unchanged-state hashes matched.

Forty-decision late-game ABBA replay (`marks-cpu-comparison.json`): elapsed before 8.471/7.181 seconds, after 7.985/6.802 seconds; mean 7.826 to 7.393 seconds (5.5% less). CPU means 9.133 to 8.547 seconds (6.4% less). Complete command traces, state and run outcomes matched. Replay samples share a process and exhibit warmup/order variation; no full-match or four-player claim follows. Memory figures are not isolated peaks.

Validation: 237 targeted mark/contextual-mark/Zathras/projection tests; new legacy-equivalence fixture covering attachment/group grants, expiry, purges, suppression, neutralization, attachment changes, control and removal; five 80-decision deck replays; typecheck. Nothing long-running or queued.


### Neutralization fast path and threshold scope (2026-11-01)

checkNeutralization still settles medical treatment first, then returns when normal damage is below one. Only positive normal damage can trigger its neutralization branch; zero-threshold cards with zero normal damage remain unaffected. Threshold calculation shares one read-only lookup scope across greatestPreDamage and attached reductions, using the existing attachment index. No scope spans actual neutralization, leader consequences or removal mutations.

Baseline: c264b10, frozen at `.b5-experiments/multiplayer/neutralization-before/source`. Reports `neutralization-cpu-comparison.json`, `neutralization-views.json`, `neutralization-deck-check.json`. Same seed-281 turn-19 40-decision ABBA replay: elapsed before 8.108/6.893 seconds, after 6.577/5.526 seconds; mean 7.501 to 6.051 seconds (19.3% less). CPU mean 8.759 to 7.226 seconds (17.5% less). Traces, full states and run results matched. These are short same-process measurements with warmup/order variation, not full-game throughput or peak-memory evidence.

All 12 recipient views matched at saved decisions 800, 1600 and 2000 without state mutation. Same-process projection timing changed approximately -4%, +8%, +7%; no projection improvement is claimed. Prior fresh-process investigation showed this measurement design can exaggerate small projection differences; these figures alone do not establish a projection regression.

Validation: 371 targeted tests covering medical settlement, shared healing, damage protection/contingencies, host abilities, command support and Kalain; five 80-decision deck replays; typecheck. New regressions verify zero-normal-damage medical settlement and positive damage at zero threshold, plus scoped/unscoped threshold equality. Nothing long-running or queued.


### Species allowances and sponsorship quote reuse (2026-11-01)

Instrumented the fixed 40-decision replay before changing code: 154 speciesAllowance calls, 5,082 isSpeciesMember calls, 77 source reconciliations and 1,209 sponsorship-cost calculations. Only 481 distinct version/argument combinations were observed for cost calls; version equality is not a safe cache boundary because state can change within a command. Counter script/evidence: `allowances-counts.mjs`, `allowances-count-summary.json`.

speciesAllowance now gathers eligible Inner Circle characters once, resolves their race and trait text once within a read-only query scope, and checks all species against those prepared inputs. Shared speciesTextMatches preserves explicit species and whole-word title/trait matching. Source reconciliation filters for actual allowance effects before blanking, without caching across its mutations. Each card's action preview calculates legal sponsor quotes once and reuses them for affordability and display; quoted costs are passed only within that immediate read-only preview. Command-time affordability continues to calculate fresh quotes. Sponsorship cost calls fell to 764 (36.8% fewer). No persistent race, trait, species or price cache was added.

Baseline ed26be5 frozen at `.b5-experiments/multiplayer/allowances-before/source`. Same saved seed-281 turn-19 ABBA 40-decision replay: elapsed before 6.519/5.513 seconds, after 5.841/4.941 seconds; mean 6.016 to 5.391 seconds (10.4% less). CPU mean 7.266 to 6.352 seconds (12.6% less). All command traces, states and outcomes matched. Reports: `allowances-cpu-comparison.json`, `allowances-views.json`, `allowances-deck-check.json`. Short same-process samples have warmup/order variation and do not establish full-game throughput or peak memory.

All 12 recipient views matched without mutation at decisions 800, 1600 and 2000. Projection timing was mixed (approximately unchanged, 8% faster, 11% slower); no projection-speed claim is made. Validation: 377 targeted allowance/economy/species/sponsorship tests, five deck replays and typecheck. New species regression covers explicit species, title/trait word boundaries, loyalty, suppression, control and zone changes. No long-running work or queue remains.


### Conditional mark attachments and discard-origin preparation (2026-11-01)

conditionalAttachedMarkTotal now reduces over the existing host-attachment index rather than scanning every instance for each mark. The projection scope shares that index across all six marks and cards; conditional rules, leader/agenda marks and commitment/generation checks are unchanged. withDiscardBatch scopes only the read-only response-source/origin capture, ending before operation() mutates the state. It still captures pre-batch facts for every in-play card when response sources exist; no lazy capture after a departure is introduced.

Baseline frozen at `.b5-experiments/multiplayer/conditional-before/source`. Replay uses the actual completed-run state at decision 2400 from `allowances-long-11`, then executes the final 40 decisions to the same standard victory. ABBA (`conditional-cpu-comparison.json`): elapsed before 4.765/4.031 seconds, after 4.036/3.618 seconds; means 4.398 to 3.827 seconds (13.0% less). CPU means 5.570 to 4.820 seconds (13.5% less). Commands, complete states and finished outcomes matched. This restart segment is not directly comparable to timing under a continuously running long profiler; it is a paired local test with warmup/order variation.

Separate-process projection ABBA with equal warmup (`conditional-process-comparison.json`): mean all-recipient times at decisions 800/1600/2000 fell from 76.508/131.251/180.225 ms to 45.443/80.565/117.059 ms, reductions of 40.6%, 38.6%, 35.0%. All view/state hashes matched.

Validation: 315 targeted mark/projection/discard-order/integration/recovery/destination tests, five deck replays and typecheck. New regression changes race-granting attachment state inside the batch and confirms that origins retain the pre-batch race while subsequent live reads observe the mutation. Its initial fixture lacked a different race grant and was corrected to start with Narn loyalty before exercising the Human grant. No long run or queue started.


### Diplomatic quotes and remaining effect-first filtering (2026-11-01)

Diplomatic reconciliation now computes each seat's desired bonus inside a read-only lookup scope, then ends that scope before changing the seat's rating. Seat-by-seat update order is preserved; no table-wide cache spans rating mutations. Ambassador-race requirements and conditional enhancement removal now check for the relevant effect before blanking. Build eligibility similarly filters global bans and explicit build limits first; omitted default limits remain equivalent because the final minimum includes 10.

Baseline frozen at `.b5-experiments/multiplayer/diplomatic-before/source`, including the previous uncommitted conditional-mark/discard-origin pass. Replayed the final 40 decisions from the long-run 2400 checkpoint to the same victory. ABBA elapsed before 4.018/3.609 seconds, after 3.589/3.156 seconds; means 3.814 to 3.373 seconds (11.6% less). CPU means 4.922 to 4.438 seconds (9.8% less). All commands, complete states and outcomes matched. Reports: `diplomatic-cpu-comparison.json`, `diplomatic-views.json`, `diplomatic-deck-check.json`. Short same-process timing has warmup/order variation and does not establish full-game throughput.

All 12 recipient views matched without mutation at decisions 800/1600/2000; projection means varied roughly +2%, -1%, +7%, so no projection performance claim is made. Validation: 375 targeted diplomacy, economy, human-completion, recovery and host-tools tests, five deck replays and typecheck. New regression compares sequential unscoped reconciliation against scoped quotes through Free Trade suspension, suppression, source removal and relation removal. No long run or queue started.

### Attachment lookup caller filtering (2026-11-01)

The completed `diplomatic-long-11` profile (85c9a5f, seed 281, eleven seats) attributed 44.05 s of the 114.37 s sampled 2000–2400 segment to attachment lookups. Effect-first checks now avoid unrelated blanking work in action duties, agenda restrictions, optional sponsorship discounts and inner-circle sponsorship gates. Assistant eligibility and each seat's direct-rating calculation use synchronous read-only stat scopes; rating mutations remain outside the scope and seat ordering is unchanged.

Paired ABBA replays from decision 2000 (100 decisions) measured before 8.546/7.752 s and after 7.881/7.583 s: 5.1% less elapsed time, 1.4% less CPU. This is a modest segment result with warmup/order noise, not a full-match speedup claim. The final 40-decision replay showed no meaningful gain. All compared commands, states and run outcomes matched. Local reports: `.b5-experiments/multiplayer/attachments-late-comparison.json` and `attachments-cpu-comparison.json`. Regression validation: 367 focused tests; five 80-decision deck comparisons, including Drakh.

### Event targeting and scoped ownership/Rangers queries (2026-11-01)

Effect-first filtering now covers marked fleet duties, tension-lowering support, returning host enhancements and event immunity. Ordinary event target enumeration shares one synchronous read-only stat scope. Within existing scopes, controlled-card queries index ownership once, preserve instance order and return fresh arrays; active Rangers policy results are cached by the scope catalog. Neither cache survives a scope boundary.

Separate ABBA 100-decision replays from the saved eleven-player decision-2000 position compared each step against its immediate frozen predecessor: targeting: 5.8% less elapsed time, 5.7% less CPU; controlled: 4.8% less elapsed time, 3.6% less CPU; rangers: 4.3% less elapsed time, 3.1% less CPU. These are short-segment measurements with warmup/order and GC noise; do not multiply them into a full-match speedup claim. Commands, full states and run outcomes matched in every replay. Reports are `targeting-late-comparison.json`, `controlled-late-comparison.json` and `rangers-late-comparison.json` under `.b5-experiments/multiplayer`.

Validation: 403 focused tests, TypeScript typecheck and five 80-decision paired deck replays passed, including Drakh. Scoped-query tests cover fresh-array isolation, control/zone changes and Rangers policy suppression/removal between scopes. No full match was queued.

### Late-game action generation (2026-11-01)

Participation option generation now shares a read-only scope per conflict across eligible cards and both roles. Command-time participation checks remain fresh; only derived indexes/results within the synchronous batch are reused. Final action-ban filtering similarly shares a scope. Opposing-host restrictions use the attachment index, and sponsorship discount locations are filtered by provider effect before expensive eligibility checks.

A decision-2000-through-victory ABBA replay (440 decisions, fresh processes, below-normal priority) matched every command, final state and outcome with no rejected commands. Baseline times were 55.712/84.326 s; changed times 62.897/82.014 s. This noisy trial averaged roughly 3.5% more elapsed time for the changed version and establishes no overall speedup.

An alternating fixed-board actionOptions benchmark used all eleven seats, three passes per sample, four samples per version. Options matched and state remained unchanged. It measured 11.1% less elapsed time and 14.3% less CPU for this specific query path. These measurements do not establish a full-match gain. Local reports: `late-action-comparison.json`, `late-action-query.json`, `late-action-early-check.json` and `late-action-deck-check.json` under `.b5-experiments/multiplayer`.

Validation includes 168 focused tests (batched versus individual participation under state changes and overrides), an earlier decision-800 replay, and five deck replays including Drakh.

### Conflict-history allocation reduction (2026-11-01)

Allocation sampling identified behavior lookup repeatedly copying and reversing the full conflict history to find a reveal. A backward index scan now returns the latest eligible entry without allocating that array. It retains the generation and undefined-reveal checks, including legacy entries without a generation. No persistent cache or forced GC was added to production. An earlier shared-instance-list trial was discarded because measured allocation benefits were unclear.

On the fixed eleven-player decision-2000 board, three all-seat action-options passes per sample and an ABBA allocation-sampling comparison (32 KiB sampling interval, including objects collected by minor/major GC) estimated 15.7% less allocation traffic. This is cumulative sampled allocation, not resident memory. Separate eight alternating timing samples measured 3.4% less elapsed time and 1.0% less CPU. Retained heap/process samples did not establish a reliable peak-memory reduction. All options matched and queries left state unchanged. Local reports: `conflict-allocation-sampling.json` and `allocation-query-timing.json`.

Validation: 63 focused tests including latest reveal ordering, mismatched generations, unrevealed entries and legacy generations; five 80-decision deck replays including Drakh.

### Lightweight match memory and heuristic catalog copies (2026-11-02)

A full seed-281 eleven-player match without CPU profiling or checkpoint snapshot serialization completed all 2440 decisions in 246.773 s, with zero rejections and matching final command/state hashes. Lightweight counters reported 405.57 MiB lifetime peak RSS versus 453.42 MiB in the prior profiled run; sampled heap peaks were 236.56 versus 239.98 MiB. This unpaired comparison suggests profiler/reporting overhead contributes to RSS but does not isolate its exact size. No forced GC was used during the match. The final hash is calculated after capturing the gameplay memory result. Report: `.b5-experiments/multiplayer/lightweight-memory/status.json`.

Copy review retained rollback and agent-input isolation. Rollback already avoids deep-cloning append-only receipts; observation copies protect engine-owned nested references from faulty policies. A separate lower-risk reduction narrows each HeuristicAgent catalog copy to the four fields actually consumed: behaviorRefsByRuleset, printedAbilities, printedCost and printedRace. Nested fields remain detached copies; no shared mutable catalog or engine state is exposed.

Fresh-process ABBA diagnostics created eleven agents and measured post-GC heap increments: full copies 43,005,920 / 43,042,968 bytes; reduced copies 4,773,760 / 4,811,008 bytes. This saves about 36.5 MiB retained heap for eleven agents (roughly 89% of their catalog-copy cost). It is not a claimed full-match RSS reduction. Report: `.b5-experiments/multiplayer/catalog-memory.json`.

Validation: all 111 heuristic tests and five 80-decision deck replays including Drakh passed. Caller-mutation regression confirms scores remain isolated from subsequent changes to source definitions.

### Full-match catalog validation and event-memory audit (2026-11-02)

A second lightweight seed-281 eleven-player match with reduced heuristic catalog copies reached the same victory in 244.571 s, with 2440 decisions, zero rejected commands and identical final command/state hashes. Lifetime peak RSS was 336.32 MiB versus 405.57 MiB in the previous lightweight match; sampled peak heap was 175.04 versus 236.56 MiB. This is a sequential single-run comparison, not a controlled paired estimate. Frozen source and reports are under `.b5-experiments/multiplayer/catalog-lightweight`.

Event-memory audit: a final-board approximation storing each seat's current authorized history retained 4,695,656 bytes (about 4.48 MiB), representing 15,646 seat-event copies from 1,556 engine events. It does not exactly reproduce each seat's historical last-action snapshot. Current history captures preserve visibility and isolate agents from stored data. The heuristic does not consume rememberedEvents; an explicit opt-out could reduce its copies while preserving generic-controller defaults. No history behavior or privacy boundary was changed during this investigation. Report: `.b5-experiments/multiplayer/event-memory.json`.

### Scoped aftermath wrappers and host attachment candidates (2026-11-02)

Behavior lookup now reuses printing-specific aftermath wrapper objects within the existing synchronous read-only stat scope. The cache keys include both original behavior identity and printing name; results are rebuilt outside the scope and after scope exit. This preserves printing-specific negation and catalog refresh semantics. liveHostEnhancements now filters attachedCards candidates rather than all instances, preserving order and all live checks and returning a fresh filtered array.

Separate ABBA allocation-sampling trials on the saved eleven-player decision-2000 board estimated 3.3% less allocation traffic for the scoped wrappers, then 2.5% less for the attachment candidate change against the preceding frozen step. An initial closure-based wrapper implementation increased allocations and was replaced before validation. Eight alternating unprofiled query samples (three passes across eleven seats each) measured 9.3% less elapsed time and 10.3% less CPU for the combined change. All options matched and state remained unchanged. Sampling/order noise applies; these are not full-match peak-memory claims. Reports: `behavior-allocation-sampling.json`, `host-attachment-allocation.json`, `behavior-attachment-timing.json` under `.b5-experiments/multiplayer`.

Validation: 326 focused tests, TypeScript typecheck and five 80-decision paired deck replays including Drakh passed. New coverage separates printing names and checks wrapper refresh/isolation outside read-only scopes; aftermath/negation suites also passed. No match or profiling job remains running.

### Conflict attack-target query scope (2026-11-02)

Temporary instrumentation of attachment lookup distinguished uncached scans, index builds and hits on the saved decision-2000 eleven-seat action-options workload. Before: 129342 calls, 8033 uncached scans, 1928 builds, 119381 hits. After wrapping conflict attack-target enumeration in a synchronous read-only scope: 127689 calls, 4583 uncached scans, 2082 builds, 121024 hits. Uncached scans fell 43%; combined scans/builds fell 33%. Diagnostic counters were removed. Attack execution remains outside the scope.

Eight alternating fixed-board timing samples measured 5.0% less elapsed time and 5.5% less CPU, with identical options and unchanged state. These query measurements do not establish a full-match speedup. Reports: `.b5-experiments/multiplayer/attack-scope-timing.json` and `attack-scope-counts.json`. Validation: 204 combat-related tests, typecheck and five paired 80-decision deck replays including Drakh passed. Scoped versus unscoped target results are checked with paid/unpaid rotation after state changes.


## Revisable turn planning (0.67.0)

New practice games default to `turn-planning-0.67.0` (Turn planner). Original, Relaxed, and heuristic 0.66.0 remain selectable; saved games retain their explicit policy and fingerprint.

Before declaration, the controller compares development without a conflict against bounded native schedules for candidate declarations. Support-first and development-first schedules share the same influence and readiness budget. The plan records supporters, the actual sponsor selected by native rules (including automatic faction sponsorship), payment, action order, and staged choices. A declaration can rely on sponsoring a character and then using it to support this turn. A proposed conflict must reach its native reward margin in the schedule before the controller spends the card. This is resource scheduling with heuristic utility, not exhaustive search or a prediction of enemy play.

Every opportunity still runs a priority check. A rival near victory can interrupt the schedule immediately. Visible board changes, public rule/cost changes, changed legal options, new turns, and stale decision bindings invalidate the remaining plan. Plain passes can reuse it. A restarted controller reconstructs the remaining plan from the current authorized observation; replay continues to use accepted commands.

Planning reconstructs a separate world from `PublicStateReconstruction`, without real opponent hands, private draw order, or shuffle RNG. Simulated opponents explicitly pass and decline responses. Native commands validate costs, rotations, entry effects and participation. Draws, searches, hidden choices and unsupported effects are conditional endpoints: execute the offered action live, observe its result, and rebuild rather than inventing future cards. Mandatory choices retain the heuristic controller. Incomplete declaration searches decline instead of spending an unplanned conflict.

The server allows 192 native planning steps inside the existing 1-second decision budget. Search also stops after at most 650 ms of a normal server budget (750 ms absolute cap), yields between schedules and every four actions, and checks the authoritative version before applying a result. Tests exercise real native declaration/support/sponsorship, recruit-then-support, opportunity cost, disrupted support, cost-only changes, emergency denial, pass reuse, restart, stale asynchronous answers, hidden-state equivalence, conditional draws and budget fallback.

Profiled sequential smoke evidence is retained under `.b5-experiments/turn-plan-20261107b/evaluation` and `evaluation-final`, including each configuration, seed, replay database, CPU profile, phase timings, memory checkpoint and frozen-source manifest/reference. Keep the referenced `.b5-runtime-store` trees. See each run's `summary.json` for completion, timeout and profile status; these small smoke samples do not establish strength or calibrated difficulty.


## Planner fixes (0.67.1)

The default planner now prioritizes native winning schedules ahead of development utility. An isolated future uses native resolution ordering, scoring, conflict cleanup and victory eligibility, so a supported conflict reaching 20 is not automatically treated as a win when power is tied, Standard victory is ineligible, or Shadow War is active. Resolution choices, unknown draws and random outcomes do not certify a winning schedule. Passing preserves a certified outcome only if public board and rule dependencies remain unchanged. Opponents are still assumed to pass/decline in these bounded forecasts.

Ordinary support and opposition no longer scan a character's separate activated ability as though it were being used. A character with an unused draw ability can participate normally; actual draws and random effects remain guarded by native simulation boundaries. Regressions compare the fixed decisions with preserved 0.67.0 and execute the supported winning conflict through authoritative commands.

Version 0.67.0 is preserved under `player-versions/turn-planning-0.67.0`, with unchanged player descriptor/fingerprint for saved games and a source provenance manifest. New practice games default to 0.67.1. The evaluation configuration can select `baselinePlayerId`; omitting it continues to use the original heuristic baseline. Worker checkpoints now append current memory/resource samples to each attempt's `resources.jsonl`, while retaining the latest checkpoint and finalized CPU profile.

Validation and paired profiled evaluation evidence live under `.b5-experiments/turn-planner-fixes-20261107`. The evaluation uses the same frozen engine for preserved 0.67.0 and fixed 0.67.1, two seeds (41007 and 41011), both subject seats, both seat orders, a 600-command cap, and a 120-second worker watchdog. The older seed is a regression comparison, not fresh strength evidence. Keep per-game profiles, resource samples, configuration, replay data, and the referenced `.b5-runtime-store`; consult `evaluation/summary.json` for finished/incomplete/timeout and profile classifications.

The 16-game comparison returned 10 finished games and 6 decision-limit games, with zero rejections, timeouts or failures. All 16 CPU profiles were complete; artifact verification found 342 retained resource samples, 16 replay games and 8,782 replay frames. The run accepted 8,670 commands and the largest observed controller call was 763.35 ms. Finished-game outcomes were identical in aggregate (each policy: 2 wins, 3 losses, 3 incomplete), so this small comparison establishes neither a strength gain nor calibrated difficulty.

A reporting-only baseline-field error in that frozen evaluator is documented by `evaluation/baseline-provenance-correction.json`: the configured and executed baseline was 0.67.0, but per-game `provenance.baseline` still printed the original heuristic ID. Original reports and frozen sources remain unchanged. The runner now reports the configured baseline, and a separate fresh `metadata-smoke` run verifies the corrected field. See `evaluation/artifact-verification.json` for checked evidence totals.

## Seed 19 latency follow-up (2026-11-10)

The earlier 30-minute seed 19 run reached turn 42 after 1,543 accepted commands without a controller timeout. It spent 583 seconds on observation/packet construction and 761 seconds on authoritative apply/menu/recording work: about 75% of its elapsed time was outside the controller call. Its completed rerun played only 784 commands and followed a different, cheaper game path. Deadline-bounded search makes identical-seed runs capable of diverging; a faster completed game alone is not an isolated latency measurement.

`Engine.observeWithPlanningState(recipient)` now creates one native recipient view and reuses it for the redacted planning packet in a synchronous stat scope. The internal capture API rejects incompatible recipient/version/manifest/decision stamps; callers must never supply a client-authored view. The controller adapter, gateway and evaluator use the combined read. Gateway stale-response validation reads only the native decision stamp after the await. Resistance calculation evaluates the target's Senator trait once per query at its original first-use point, retains zero-valued trace entries, and reuses the existing attachment index for repeated attachment reads. No derived state is retained across a native command or await.

Three exact authoritative states were captured from the earlier accepted command journal at turns 18, 30 and 38. All recorded gameplay views matched, with the replay codec's documented empty-log normalization. Sequential profiled measurements alternated variants, with one warmup and four measured samples each. At turn 38, median observation/packet construction fell from 174.29 to 59.61 ms, and the gateway observation-plus-stamp read fell from 233.63 to 59.21 ms. Across the three states the observation reduction was 56–66% and the gateway-read reduction 71–75%. Full serialized outputs, snapshots after observations, and authoritative states after the exact next recorded commands matched. Native-apply gains were smaller and varied across samples; that microbenchmark excludes the recorder, whereas full-match apply timings include it.

The gateway records observation, controller and apply durations separately. The evaluator journals `observationElapsedMs`, controller `elapsedMs`, `applyElapsedMs` and `cycleMs`, retains the 20 slowest command contexts, and optionally writes private authoritative checkpoints every ten turns and at termination (`captureSnapshots`). Those checkpoints are offline evidence and are never controller input. Cycle timings exclude journal writes and network/client work.

Seed 11: finished on turn 35, 1433 accepted commands, 0 rejected, 0 controller timeouts, winner Non-Aligned (standard); elapsed 1022.4 seconds, controller maximum 665.70 ms. Seed 19: finished on turn 26, 772 accepted commands, 0 rejected, 0 controller timeouts, winner Non-Aligned (standard); elapsed 195.6 seconds, controller maximum 655.27 ms.

Both reruns use policy 0.68.2, the original five-seat opening, 192-step / 1,000 ms controller budgets and 200-turn / 20,000-command safety bounds. Profiling stays enabled, with a 7,200-second wall allowance for full-length completion. Per-run configuration, CPU profiles, timings, memory samples, replay data, private checkpoints and frozen source references remain under `.b5-experiments/planner-latency-followup-20261110`. Keep the referenced `.b5-runtime-store` trees. See `results.json`, `measurement-results.json`, `match-summary.json` and `artifact-verification.json`. Validation passed the 304-test planner/controller/card gate, a focused 120-test read-path/privacy/protection gate, and TypeScript checking; supporting card-matrix coverage overlaps between gates. These results establish measured read-path improvements and the reported game outcomes, not calibrated difficulty, a general strength gain or a universal completion guarantee.

## Plateau resistance and bounded support search (0.68.2)

New games use 0.68.2; the 0.68.1 descriptor and planner source are preserved. Saved-position traces identified unchosen private-deck abilities aborting menu construction, unsupported promotion sponsors without cost metadata, public Drakh multi-ability choices, and branches repeatedly expiring just before support. Native participation-only speculative menus obtain a detached supported prefix before full development exploration resumes. Foreign mandatory participation remains a boundary. Bound initial menus and fingerprints are reused; subsequent native mutations restore fresh reads. One synchronous stat-index scope covers each later step's board and rule reads, without spanning a command or await.

A support-first branch can pass its local slice until it reaches a supported native boundary or becomes unreachable; the absolute decision deadline and reserved command count remain active. The flat value of acquiring another character/fleet falls from 55 to 25, while ability, Inner Circle, damage and actual native cost values remain. Exceptional recruitment and native winning plans retain their regression coverage. These are experimental strategy preferences, not calibrated difficulty levels.

Seed 11 (full-r3\seed-11, 1800-second wall allowance): finished, turn 23, 713 accepted commands, 0 rejections, 0 timeouts, winner Non-Aligned (standard), maximum controller call 663.63 ms. Peak influence/power: Human 12/15, Non-Aligned 18/20, Centauri 13/13, Narn 13/13, Minbari 16/17. Seed 19 (full-r3\seed-19, 1800-second wall allowance): wall-time-limit, turn 42, 1543 accepted commands, 0 rejections, 0 timeouts, winner none, maximum controller call 699.48 ms. Peak influence/power: Human 13/16, Non-Aligned 15/19, Centauri 11/11, Narn 19/19, Minbari 17/17. Seed 19 (full-r4\seed-19, 7200-second wall allowance): finished, turn 26, 784 accepted commands, 0 rejections, 0 timeouts, winner Non-Aligned (standard), maximum controller call 655.52 ms. Peak influence/power: Human 12/15, Non-Aligned 16/20, Centauri 12/12, Narn 15/15, Minbari 15/15.

Evidence: `.b5-experiments/planner-progression-20261110/results.json`, `summary-r3.json`, `summary-r4.json` and `artifact-verification.json`. Final matches run sequentially with profiling enabled, unchanged 1,000 ms controller budgets, and 200-turn / 20,000-command safety limits. Original wall allowances are 1,800 seconds; an identical-source seed 19 follow-up allows 7,200 seconds after the original reached its wall limit while still actively playing. The original incomplete result is retained separately. All final CPU profiles finalized, and each run retains timings, memory samples, seeds/configuration, replay evidence and frozen-source provenance. The shared runtime key is `569ad2afa9d37b790f178bdeb43dfcadc04100945274dcd457480d8da9da01b4`. Two superseded diagnostic workers were intentionally stopped and have only partial timing/resource checkpoints, without finalized CPU profiles; their stop reasons and replay data remain in `full-r1/seed-19` and `full-r2/seed-11`. The latter batch's seed 19 never started.

Validation: the 268-test controller/card gate and TypeScript checking passed, including native declaration/support execution, public Drakh choices, promotion sponsor choices, initial fingerprint binding, crossing a local slice without exceeding the global budget, invalidation, exceptional recruitment, native victory restrictions and hidden-information independence. The 75-test preview/reconstruction gate also passed; supporting card-matrix coverage overlaps between gates. Three profiled trials at each of four known useful plateau positions selected legal declarations before the final match batch launched. These two development seeds from one five-seat opening establish observed progression and completion for this workload, not universal deck mastery or a strength estimate. Deadline-bounded search can produce different recorded choices for identical seeds; the seed 19 follow-up finished inside the original wall allowance, so its completion is not evidence that increasing the wall limit improved per-decision search. Replay uses accepted decisions rather than rerunning the policy. Individual defensive/recovery plateaus and unmodeled card effects remain possible; controller timings exclude projection/packet construction and authoritative apply.

## Cooperative decision deadlines (0.68.1)

New games use 0.68.1. The 0.68.0 planner source and player descriptor remain available for saved games. Internal participation-tactic capacity calculations now request `participationOptions(..., false)`, retaining legal options and strength quotes while omitting unused label/standing construction inside those calculations. Human-facing action labels remain complete.

One absolute decision clock starts before ranking and plan-key construction. Search retains its existing preferred 650 ms cutoff at the live 1,000 ms budget, measured from decision entry. Synchronous speculative scopes check cancellation during native card/stat reads, DTO cloning, nested previews, ranking and scoring. Clock reads are amortized in hot loops, with exact checks at scope entry and exit. Expiration is sticky within a scope, so an inner preview catching an exception cannot return an incomplete menu as a valid result. Scopes are restored before every asynchronous yield; authoritative commands run without a speculative deadline.

The planner evaluates and detaches a supported conflict prefix as soon as it is available. If later work expires, that candidate remains usable without rebuilding or rescoring an expired world. Completed plans win equal-score ties over prefixes. Deadline cancellation cannot remove real legal choices: it abandons the speculative branch. If decision-level work itself expires before a safe plan is available, the ordinary legal fallback answers the current mandatory/optional schema and records `deadline-fallback` explicitly. A small return margin covers response bookkeeping; this is cooperative scheduling, not a hard real-time operating-system guarantee.

The heuristic exposes synchronous selection from an already computed ranking, preserving its normal async controller API. This avoids ranking the same input again when the turn planner delegates a choice. Native synthetic subchoices still receive their own rankings. Diagnostics include total decision elapsed time and the supplied budget.

Validation evidence is retained in `.b5-experiments/planner-deadlines-20261110/results.json`. Two sequential, profiled full-length matches from the original five-seat opening finished with native Standard victories for Psi Corps at 20 power: seed 11 on turn 23 (850 accepted commands, 474 seconds), and seed 19 on turn 25 (816 commands, 560 seconds). There were zero rejected commands, timeouts, final invariant failures or decision-level deadline fallbacks. Maximum controller calls were 660.21 and 661.36 ms against the unchanged 1,000 ms budget. Both full-match CPU profiles and both saved-position profiles finalized; each run retains configuration, source reference/manifest, phase timings, memory samples and replay evidence. All four runs use frozen runtime key `6214cf1c8a4f2b1b4744382eeac4f78c86c98e75222a31145a04a7a7d63b9ecb`.

At the two original timeout positions, four measured samples per variant with alternating order gave median menu construction of 621.60 to 334.82 ms (seed 11) and 682.77 to 489.57 ms (seed 19), excluding warmup. Full action options were identical and snapshots unchanged. Three controller probes per position returned legal choices in 653.66–654.15 ms. These desktop measurements demonstrate bounded decisions and native game completion for these seeds, not general strength or a whole-game speedup. Some factions still plateau: seed 19 Centauri never exceeded 10 influence and Minbari made no post-10 declaration. Projection/packet construction and authoritative apply remain substantial latency costs outside the controller deadline. Candidate gates passed 260 controller/card tests and a second 75-test preview/reconstruction batch, with TypeScript checking; the batches overlap supporting coverage and are not a unique-test total.

## Conflict exploration and progression (0.68.0)

New games default to 0.68.0. The original 0.67.2 descriptor and planner source are preserved, including the descriptor hash recorded in existing games. Versions 0.67.0 and 0.67.1 remain selectable as before.

Useful declarations now receive a first allocation before alternate development schedules. Each branch has its own share of the existing 192-step / 650 ms planning limit at the live 1,000 ms controller budget. Identical held copies share a candidate only when their complete authorized card state matches. Public native faction, character, fleet, location, agenda, discard-character, in-play and war target prompts can be executed in the sandbox; they no longer make an otherwise supported conflict fail before participation. Foreign optional windows with a legal decline use the existing disclosed decline assumption. Mandatory foreign choices and hidden/random transitions remain explicit boundaries.

After a declaration has a native, sufficient support allocation at an ordinary action boundary, the planner retains that prefix. An unrelated later development failure or exhausted branch budget cannot erase the verified allocation. Such a plan is marked `certifiedPrefix`, separately from a completed schedule or a conditional draw endpoint. It is not a certified win: opponents are still assumed to pass, and public changes invalidate and rebuild the plan before execution. Simulated opponent passes continue through the command validator without constructing unused projected boards or cached own steps.

`inspectPlan()` exposes the full plan for offline investigation. `inspectDiagnostics()` omits full board/rule fingerprints and returns the decision path, chosen steps and last search's version, candidate rankings, equivalent-copy/candidate-limit exclusions, per-schedule outcome, expansions, elapsed time and failure reason. A deadline, incomplete branch or unsupported choice is distinguishable from a completed unfavorable comparison. The diagnostic search version may precede the current decision when an existing plan is reused; `lastDecision.version` identifies the current selection.

Five-seat regressions cover search starvation against preserved 0.67.2, distinct candidate allocation, equivalent copies with distinct state, public target prompts, optional foreign declines, source immutability, diagnostic isolation, legal fallback and actual influence growth beyond ten through native conflict resolution. See `computer-player-runtime.md` for private live telemetry and the always-profiled evaluation tool.

Validation on 10 November 2026: the isolated workspace passed TypeScript checking and `test:batch` with 212 tests, including the selected card matrix, controller boundaries, preserved-policy checks and five-seat progression regressions. Four sequential, always-profiled five-seat evaluations reused the supplied recording's decks/opening on paired seeds 11 and 19, with the live 192-step / 1,000 ms controller budget and an 18-turn limit. Both policies ran from the same frozen runtime tree (`8ce5e813ef45c16c32c810908d6101553b2d47579be94ebd36c2baeed8898379`).

- Seed 11: preserved 0.67.2 declared 3 conflicts; 0.68.0 declared 15. New-policy Psi Corps/Narn/Minbari ended at 11/11/16 influence, versus 10/10/12 for the preserved policy. Non-Aligned ended at 11 in both runs.
- Seed 19: preserved 0.67.2 declared 1 conflict; 0.68.0 declared 13. The four original computer seats ended at 12/11/12/12 influence with 0.68.0, versus 10/10/10/10 for the preserved policy.

Across all five automated seats, declarations increased from 4 to 28; 25 new-policy declarations occurred at influence rating ten or higher. The four original computer seats account for 22 declarations, versus 2 for the preserved policy. All 1,718 commands were accepted, with zero controller timeouts or final invariant failures. All four CPU profiles finalized. Each run stopped at the turn limit; these are progression checks, not finished-game win-rate or calibrated-strength evidence. Unknown draw/search transitions and mandatory foreign choices can still limit planning, and passing can remain strategically correct.

Evidence is retained in `.b5-experiments/planner-conflicts-20261110d/comparison-summary.json` and the four `evaluation-r4` result directories, including full frozen manifests/source references, configuration, opening export, CPU profiles, timings, memory samples, decisions and replay databases. Earlier exploratory runs remain separate. Preserve `.b5-runtime-store` with these results.

## Planner optimizations (0.67.2)

New games default to 0.67.2. Version 0.67.1 remains selectable with its original descriptor and archived source/provenance, so existing games retain their policy fingerprint. Planning now reuses projections, rankings and board/rule keys only while an isolated simulated world is unchanged. Native commands and prompt changes invalidate those reads. Derived-stat caches stay inside synchronous read scopes. Public-state reconstruction still validates and detaches the reviewed public schema; an internal ownership-transfer path avoids cloning the entire catalog and reconstructed state a second time. Independent simulation branches still receive full state copies. Priority checks, scoring, ordering, search limits and hidden-information boundaries are unchanged.

Sequential CPU-profiled comparisons are retained under `.b5-experiments/turn-planner-optimization-20261107`, including configurations, manifests, frozen-source references, native CPU profiles, phase timings, memory samples and replay databases. `equal-work-clean/optimization-verification.json` checks eight paired scenarios (seeds 41011/41019, human-diplomacy versus narn-war/minbari-fleets, both subject seats). The offline `node-budget` decision clock fixes the time frontier while retaining the 192-step cap and external worker watchdog; native CPU sampling and outer phase timers remain active. Live games continue using wall time.

All eight fixed-work pairs produced identical command hashes, settled-state hashes and both recipient-observation hashes through 160 decisions. Each policy contributed 640 subject decisions: total decision time fell from 30,870 ms to 18,146 ms (41.2%); pooled p95 fell from 231.10 ms to 137.71 ms. Whole-match CPU fell 11.9%, including the unchanged opponent and recording/setup costs. These are descriptive measurements on the recorded desktop, without a strength or universal latency claim.

The separate one-second production-budget batch (`wall-clock/optimization-verification.json`) matched two of four pairs exactly. Both first divergences came from the unchanged 0.67.1 opponent, with a decision around the planner's 650-ms cutoff; `wall-clock/first-divergences.json` retains the exact commands and timings. Equal-work equivalence does not guarantee identical live play when wall-clock cutoffs change the explored search prefix. Production-batch timings include diverged workloads and are not the controlled speedup estimate.

All 24 measured games reached the intentional 160-decision cap, with zero rejected commands, failures or worker timeouts. All 24 CPU profiles are complete; 144 resource samples, 24 replay games and 4,008 replay frames are retained. An interrupted initial pilot in `equal-work` overlapped typechecking and is excluded; its last checkpoint is retained, but its finalized CPU profile is missing. Keep the referenced `.b5-runtime-store` trees. Regression coverage compares full plans and commands after damage, rotation, control, departure, generation, discount, attachment and public-rule changes, and checks simulation isolation and preserved-policy integrity.
