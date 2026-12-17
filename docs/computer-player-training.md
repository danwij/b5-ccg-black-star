# Versioned computer players and training

Practice setup now has an opponent version selector. `Original · 0.65.0` is the preserved baseline. `Relaxed · 0.65.0` occasionally chooses the second understood positive action; this is an experimental gentler style, not a measured difficulty level. Tree and XGBoost candidates appear as additional versions after explicit installation and a server restart. Training never changes the default or overwrites an installed version.

The original scoring implementation and its local helpers are checked in under `packages/engine-kernel/src/player-versions/heuristic-0.65.0/`, with source hashes and origin commit in `provenance.json`. The original full runtime is also frozen locally at `.b5-experiments/computer-training/baseline-heuristic-0.65.0`. The checked-in policy uses the selected game's current rules/card implementation; the full frozen runtime preserves historical reproduction. Existing practice saves with the legacy `computerPolicy: "heuristic"` use the preserved baseline. New saves retain the player ID and artifact hash; changed/missing models block recovery rather than silently substituting another opponent.

## Training environment

Python is needed only for fitting. Gameplay runs the exported trees directly in TypeScript without Python, XGBoost, an API, or a GPU.

The workspace has an isolated `.b5-training-venv`. To recreate it in PowerShell:

```powershell
New-Item -ItemType Directory -Force .b5-training-temp | Out-Null
$env:TEMP = (Resolve-Path .b5-training-temp).Path
$env:TMP = $env:TEMP
python -m venv .b5-training-venv
./.b5-training-venv/Scripts/python.exe -m pip install -r tools/import/training-requirements.txt
```

The requirements pin the fitting dependencies. Model artifacts record the installed versions, data hashes, script hash, baseline, feature schema and frozen-source provenance.

## First experiment

For a shorter end-to-end test, run `npm run pilot:computer`. This uses `player-training.one-hour.json`: 32 training games, 8 validation games and up to 32 evaluation/control games per model, with a 60-minute overall deadline. Collection is limited to 40 minutes to reserve time for fitting and evaluation. It can finish earlier. The command prints a fresh output directory; `pilot.json` records stage progress and each stage has its own log. Profiling remains enabled and stages run sequentially. A budget stop retains completed games and any interrupted worker checkpoint, without labeling an unfinished match as a loss. Resume the affected collection/evaluation with `train:computer resume`; a collection must finish before fitting. The shorter run tests pipeline operation, not calibrated difficulty.

Optional arguments are `npm run pilot:computer -- config.json fresh-output-directory minutes`. This never installs or promotes a candidate automatically.

A second round can add a previous collection and a new model prefix: `npm run pilot:computer -- tools/import/player-training.one-hour-round2.json .b5-experiments/computer-training/one-hour-2026-11-06-v2 60 .b5-experiments/computer-training/one-hour-2026-11-06-v1/collection hour-v2`. This collects fresh data using the previous collection's verified frozen runtime, combines both training/validation datasets without reusing held-out seeds, and evaluates new and previous XGBoost versions against the baseline on identical fresh test deals. It saves the exact trainer script with the new run. The fitter rejects overlapping seed groups or incompatible runtime/feature fingerprints. The previous run and model artifacts are preserved.

Longer sessions use the same duration argument. `player-training.four-hour-round3.json` schedules four times the fresh workload of round two: 128 training games, 32 validation games, and 128 evaluation/control games for each XGBoost version (416 new matches total). Use a 240-minute cap and a new prefix such as `four-hour-v3`. The runner follows the previous model's collection lineage, so round three retains both earlier rounds rather than dropping the oldest data. It verifies disjoint seeds and unchanged prior collection hashes before starting, and saves copies of its orchestration scripts. The original runtime remains frozen; timeouts and partial profiles remain explicitly reported.

The training pipeline supports lineups of **2–8 players**, including mixed table sizes in one configuration. Each deck position becomes a subject seat; collection explores that seat against the configured baseline opponents, and held-out evaluation pairs a baseline control with a candidate on the same seat, seed, lineup and faction order. `rotations` accepts an explicit array valid for every lineup, or `"all"` to visit every lineup's own orders. Scheduling visits each lineup before advancing subject seats and orders, so bounded runs encounter varied table sizes early. Existing two-player configurations remain valid. Results include `byPlayerCount` completion, faults, profiles and paired outcomes; fitted models retain their training table sizes in provenance.

`tools/import/player-training.multiplayer.json` is a mixed 4–8-player template using curated standard, home-faction, Psi Corps and Drakh decks. It schedules 30 training and 30 validation matches, with 30 held-out control/candidate pairs per model. It uses one faction order and every subject seat; set `rotations` to `"all"` or add fresh seeds/lineups for a larger experiment. This is a workload template, not a prediction of how many matches finish within five hours. The existing bounded runner accepts a 300-minute cap, for example `npm run pilot:computer -- tools/import/player-training.multiplayer.json .b5-experiments/computer-training/multiplayer-five-hour-v1 300`. Run it only when ready to start the session. It still reserves the last third for fitting/evaluation, requires a completed collection before fitting, and may stop with retained data if the workload exceeds its deadline. It never starts automatically from configuration edits or tests. Previous two-player collections use their historical frozen runtimes; do not pass one as `previous` to select the new multiplayer runtime.

Exploration covers only ordinary, single-option action decisions where the original player chooses its first ranked option and at least two understood positive-scoring alternatives exist. Twenty percent of eligible choices use the second candidate. Mandatory/special/multiple selections, non-action decisions, free-entry commands, and unsupported cases use the original policy. Randomness is derived from a separate exploration seed and visible decision identity, never the authoritative shuffle RNG. The relaxed variant uses the same mechanism at 25 percent and repeats its choices after a restart.

Features contain the heuristic score/rank, aggregated positive/negative factors, action category and seat-authorized position summaries. They exclude opponent private cards, actual deck order, internal continuations and authoritative random state. Each training row describes only the action taken, its selection probability and eventual seat outcome. Rejected, incomplete, failed and timed-out games receive no training labels. Draw/shared outcomes receive 0.5; wins 1 and losses 0.

Run from the repository root, using a fresh directory:

```powershell
npm run train:computer -- collect tools/import/player-training.pilot.json .b5-experiments/computer-training/pilot-v1
```

This schedules **128 training matches and 32 validation matches** across two deck lineups, both subject seats and both faction-array orders. Prescribed openings and initiative rules stay unchanged. The 20 held-out seeds are not played during collection. The smaller `player-training.smoke.json` is for pipeline mechanics only and uses previously investigated seeds; it is not strength evidence.

Matches run sequentially under an external timeout. Every match retains CPU sampling, phase timings, memory checkpoints, seed/configuration, outcome, accepted/rejected counts, latency and source provenance. The run freezes the runtime, workspace dependencies and deck library before playing. Full replays are kept in the run's private `replays.sqlite`; training rows and all seats' replay information must remain offline diagnostic data.

New frozen runtimes are stored once by content hash under `.b5-runtime-store/runtimes`. Each run's `source` is a directory reference to that sealed tree; `source.storage.json` pins the tree key and manifest checksum, and `source.manifest.json` retains a physical copy of the full manifest beside the results. Identical collection/evaluation runtimes reuse the same physical files. Source files and installed dependencies are copied into the store, with no hardlinks to the mutable checkout. Files are made read-only; hashes and the sealed file list are checked on reuse. Existing private snapshots remain supported and are not migrated. Never edit a frozen tree or a source reference.

Create editable validation workspaces with `npm run experiment:workspace -- .b5-experiments/<fresh-run>/validation`. These have private source files, catalog/deck SQLite inputs and package aliases pointing to their own candidate code. Third-party packages, including nested client dependencies, reference a separate verified snapshot under `.b5-runtime-store/validation-dependencies`. Historical `tools/import/out`, old runs, replay/match databases, build output, environment secrets and caches are excluded. Artwork is omitted unless `--assets` is supplied. `test:batch` and `test:validate` reverify dependencies before testing and keep temporary files in the workspace's own test-results directory. Source edits are allowed here: `validation-workspace.json` records the starting inputs, not a claim that later edits are frozen. Freeze the edited candidate before a match evaluation.

Directory references use Windows junctions (directory symlinks elsewhere). Creating a workspace or runtime requires permission to create these references; a restrictive sandbox may require an approved filesystem escalation. Reading an existing reference needs no special launcher flags. CLI entrypoints resolve their real paths so workers also start correctly through a `source` junction.

Profiles, resource checkpoints, phase timings, seeds, configurations, match outcomes and replay databases remain private to each result directory. Profiling is never switched off to save storage. Sealed shared trees are not temporary caches: keep `.b5-runtime-store` with results that reference it. No automatic garbage collection is enabled. For a portable independent runtime, run `node tools/import/src/freeze-computer-run.mjs --export <run>/source <fresh-export-directory>`; export preserves exact source hashes and manifest bytes. Directory references need their shared store to remain at its recorded location; use an export when relocating or sharing results.

`summary.json` updates after each match. A killed worker may have only a partial resource checkpoint, without a finalized CPU profile. Counts distinguish complete, partial, failed and missing profiles. Resume reuses completed results, including explicitly recorded failures/timeouts, rather than silently rerolling them:

```powershell
npm run train:computer -- resume .b5-experiments/computer-training/pilot-v1
```

Configuration changes require a fresh directory. Interrupted attempts are retained, and the interrupted match is retried on resume. A directory lock prevents two supervisors writing the same run. Keep the machine awake; this does not change power settings or install an automation.

## Fit both candidates

Fit using the script from the collection's frozen source, so the exact trainer travels with the data:

```powershell
./.b5-training-venv/Scripts/python.exe .b5-experiments/computer-training/pilot-v1/source/tools/import/src/fit-computer-player.py .b5-experiments/computer-training/pilot-v1 .b5-experiments/computer-training/models-v1 --id pilot-v1
```

This writes `pilot-v1-decision-tree.json`, `pilot-v1-xgboost.json`, parity examples and `fit-report.json` to a fresh model directory. Both models use identical training rows. A depth-three tree is compared with 64 regularized depth-three boosted trees. Each match contributes equal total training weight; individual decisions are not treated as independent match outcomes. Entire seed groups are separated between training and validation. Models estimate expected seat outcome under the collection policy, not a certified causal move value or calibrated winning probability. Propensities are retained for future analysis; this first fit does not use inverse-propensity correction.

The trainer rejects missing/corrupted data, insufficient completed match groups and constant training outcomes. At least 90 percent of scheduled matches must finish (configurable with `minimumCompletion`). Both exports must reproduce their native Python predictions. Validation Brier scores help diagnose predictions; they do not establish playing strength or difficulty. There is no automatic promotion.

## Evaluate on untouched seeds

Run the evaluator from the collection's frozen source. It refuses overlapping fit/held-out seeds and incompatible source fingerprints. Use a fresh output directory for each model. In PowerShell, resolve the paths before changing directory:

```powershell
$collection = (Resolve-Path .b5-experiments/computer-training/pilot-v1).Path
$models = (Resolve-Path .b5-experiments/computer-training/models-v1).Path
$evaluation = Join-Path (Get-Location) .b5-experiments/computer-training/eval-xgboost-v1
Push-Location "$collection/source"
node --import tsx tools/import/src/train-computer-player.ts evaluate "$collection/config.json" "$models/pilot-v1-xgboost.json" $evaluation
Pop-Location
```

The run saves the resolved configuration in `config.json`, independent of the editable template in the main checkout.

Each model evaluation schedules **80 candidate matches and 80 baseline control matches**. Candidate and control use the same seed, decks, subject seat, faction order and budget. Repeat sequentially for the decision-tree model, with another fresh directory. Reports retain raw outcomes, completion and faults, paired outcome differences and an approximate interval using seed-block means. Small seed counts, incomplete pairs, fixed opponents and curated openings limit interpretation. Do not pool duel results into a claim about multiplayer strength. Once held-out results guide further tuning, reserve new final-test seeds.

To compare the built-in relaxed variant, the evaluator also accepts its stable ID instead of a model filename:

```powershell
npm run train:computer -- evaluate tools/import/player-training.pilot.json relaxed-0.65.0 .b5-experiments/computer-training/eval-relaxed-v1
```

## Install a version for practice

First verify the portable model against Python's saved parity examples:

```powershell
npm run install:computer -- --verify .b5-experiments/computer-training/models-v1/pilot-v1-xgboost.json
npm run install:computer -- .b5-experiments/computer-training/models-v1/pilot-v1-xgboost.json
```

Installation writes a new immutable `<id>.player.json` in `data/computer-players/`. Restart the server and select that version in practice setup. Install the tree similarly to compare them by playing. Models remain explicitly experimental until reviewed evaluation supports a difficulty claim. Keep model files with saved games; the server checks their fingerprint on recovery. `B5_COMPUTER_PLAYERS` can point to another installation directory.

Training output, the Python environment and installed candidates are local ignored data. Preserve the run/model directories when backing up experiments. The original baseline and training code are ordinary checked-in source.

## Paired continuation experiment

`npm run paired:computer -- tools/import/paired-continuations.pilot.json .b5-experiments/paired-continuations/pilot-v1` collects 64 distinct training positions and 16 validation positions, then compares two legal actions with two independently sampled hidden worlds per action (320 continuations). Root collection and each continuation are CPU-profiled in separate sequential workers. Full source, seeds, resource checkpoints, rejected reconstruction reasons and terminal/censored outcomes are retained. Use `--collect-only` to inspect the root corpus first, then the same command with `--resume` to continue. Interrupted attempts retain their artifacts; completed results are reused. The stored time budget is not extended by resume.

This first sampler is deliberately limited to ordinary action boundaries in turns 1–4. It starts from the chooser's authorized observation and explicitly redacted public rule data, not an authoritative snapshot. Both curated deck compositions are an explicit disclosed-prior assumption. Unknown hands and decks are sampled afresh after subtracting visible cards and respecting legitimately known deck positions. No actual hidden hand, deck order or shuffle RNG enters sampling. It rejects concealed agendas, unresolved references, stored cards and unsupported private match/card boundaries. Root views, including legal choices and previews, must match after reconstruction (event logs are excluded because the baseline is stateless). The native engine executes every action and all subsequent seat-specific policies see only their own simulated observations.

The sampler regenerates source keys, counters and marked-play deduplication. Completed response cursors are discarded. Past Draw Round history does not determine future actions from this boundary: the only drawHistory query is for the current Draw Round's first free draw, and the next Draw Round advances the turn; drawRoundStart is overwritten. Tutorial state is explicitly classified as an unsupported boundary. Reconstruction is a bounded experimental belief model, not a claim of unrestricted full-state recovery.

Each action pair starts with identical sampled native state and RNG; the two branches use separate processes and mutable state. Only fully finished matched continuations yield preference labels. Ties remain ties; timeouts/faults do not become losses. Semantic position signatures exclude duplicate contexts across the training/validation corpus. At least 80 percent of requested positions, four decisive training positions and two decisive validation positions are required for fitting.

`fit-paired-continuations.py` trains an XGBoost `rank:pairwise` model grouped by position from the non-tied comparisons, verifies its native/portable prediction parity, and retains both actions' measured outcomes. A portable-tree guard restores baseline action ordering after turn four. This isolates the new early-game policy from untrained late-game decisions. Models remain separate, experimental artifacts.

`node tools/import/src/finish-paired-pilot.mjs .b5-experiments/paired-continuations/pilot-v1` waits for the continuations, fits if signal/completion gates pass, verifies the model in TypeScript and runs 96 fresh-seed baseline/candidate evaluation matches. It preserves trainer copies and stage logs and enforces a four-hour overall budget from initial collection. Insufficient signal stops with a report instead of inventing labels or promoting a model. No existing opponent is changed or installed automatically.

If collection exhausted its original deadline before fitting, run `node tools/import/src/finish-paired-pilot.mjs .b5-experiments/paired-continuations/pilot-v1 --resume --minutes 120`. This explicitly grants a new two-hour budget shared by the remaining continuations, fitting, verification and evaluation. It reuses completed workers, archives timed-out results and retries them in fresh attempt directories, preserves the previous workflow/summary/pairs and original frozen match sources, and records the revised operational deadline separately from the original run configuration. Profiling stays enabled. This recovery command currently supports workflows stopped before fitting; it refuses to overwrite an existing fitted model or evaluation. Direct collection resumes can use `B5_TRAINING_STOP_AT` with a future ISO timestamp and `--retry-timeouts` when explicitly granting more time.

Preset deck lists in this experiment describe a sampling prior, not a saved strategic script. The normal player receives its entire own submitted list and evaluates implemented card effects at decision time; current heuristics already derive some military, income and agenda preferences. A fuller strategic planner should likewise calculate conflict-type support, rewards, development prerequisites and victory routes from all cards at runtime, revising their value with hand and board state. The paired model does not constitute a complete implementation of that broader planner.

Python checks: `./.b5-training-venv/Scripts/python.exe tools/import/src/test_fit_paired_continuations.py`. Sampler isolation, hidden-state independence, binding and boundary tests are in `packages/rules-fixtures/src/sampled-continuation.test.ts`.

## Validation

Run focused TypeScript checks with `npx vitest run packages/rules-fixtures/src/learned-player.test.ts tools/import/src/train-computer-player.test.ts apps/server/src/computer-players.test.ts apps/client/src/practice-setup-screen.test.ts`. The explicit Python checks are `./.b5-training-venv/Scripts/python.exe tools/import/src/test_fit_computer_player.py`; these fit both models on synthetic data and check export parity, corrupted-data rejection and completion gates. The Python checks require the isolated environment; ordinary game tests do not.

The initial real-game smoke artifacts are under `.b5-experiments/computer-training/smoke-v1`, `smoke-models-v1`, `smoke-evaluation-xgboost-v1` and `smoke-evaluation-tree-v1`. Six collection matches and eight evaluation/control matches completed with zero rejected commands and all 14 CPU profiles finalized. Both model exports passed Python-to-TypeScript prediction checks and installation in the separate `smoke-installed` registry. The tiny smoke evaluation showed no paired outcome gain; it does not establish strength. These local artifacts retain their own earlier frozen source, independently of subsequent harness hardening. Smoke candidates were not installed into normal practice or promoted.

## Plan after the Rust port

Written 2026-12-05. Resume training here once the Rust port is complete.

### Evidence so far

The pipeline is sound: hundreds of profiled matches with zero rejected commands or failures, and paired held-out evaluation. No learned candidate has yet shown a measurable gain over `heuristic-0.65.0`:

| Candidate | Pairs | Paired gain | Approx. 95% interval |
|---|---|---|---|
| XGBoost round 3 (`four-hour-2026-11-07-v3`) | 64 | +0.03 | −0.11 … +0.17 |
| Previous XGBoost, evaluated in round 3 | 64 | +0.06 | −0.06 … +0.19 |
| Paired-continuation ranker (`paired-continuations/pilot-v1`) | 48 | +0.02 | −0.08 … +0.13 |

Likely causes:

1. **Weak labels.** Each decision is labelled with the final game outcome, so about 30 decisions share one noisy result.
2. **Little data.** Round 3 had 5,622 rows; TypeScript duels take about 20 s per match.
3. **No stronger teacher.** The model learns from the baseline plus 20% exploration, so at best it re-ranks the same heuristic.
4. **Multiplayer does not finish.** 6–8 player matches hit the 15-minute timeout (8 players: 5 of 5 timed out in `multiplayer-five-hour-20261119-083642-timeout-15m-v2`).

More games alone do not fix 1 and 3. The plan adds a teacher stronger than the baseline (decision-time search) and distils it into the fast model.

### Phase 0: measure the Rust engine

- Games per hour for duels and 4/6/8-player tables, pinned to performance cores, profiling on.
- Confirm the Rust baseline plays the same games as the TypeScript baseline on existing seeds.
- These measurements size every later phase; set no budgets before they exist.

### Phase 1: search as teacher

- At each decision, sample several hidden worlds with the existing seat-authorized sampler (see *Paired continuation experiment*), play out each legal action with the baseline policy, and choose the best average. Information-set search can follow if needed.
- Extend the sampler beyond turns 1–4 and the boundaries it currently rejects.
- **Gate:** the search player beats the baseline in duels with the interval wholly above 0. If search cannot beat the heuristic, stop and fix the heuristic or the rollouts; training would have nothing better to learn from.

### Phase 2: distil search into the fast model

- Record the search's action preferences at every decision and train the existing XGBoost `rank:pairwise` model on them: one label per decision instead of one per game.
- Reuse the existing fitting, parity checks, installation and saved-game fingerprints.
- **Gate:** the distilled model beats the baseline within the normal decision-time budget.

### Phase 3: iterate (expert iteration)

- Use the new champion as the rollout policy and search prior, then search and distil again.
- Stop when a round gains less than the evaluation can detect.
- Evaluate against a pool of past champions plus `relaxed-0.65.0`, not only the baseline, so gains are not tuned to one opponent.

### Phase 4: multiplayer

- Start only after duels improve and Rust makes 6–8 player games finish within the timeout.
- Value each seat's own outcome rather than a two-sided score; start at 4 players.

### Difficulty

Derive levels from search budget (number of sampled worlds and playouts), never from extra information.

### Evaluation rules for every phase

- **Faster training games:** `selfplay --no-previews` leaves the impact previews out of the menus (2.8 times as many decisions per second over 94 deck pairings, 2026-12-15). Legal options are the same, but the player decides differently, so only compare runs made with the same setting; each result line records it as `previews`. The live server never sets it.
- **Strength match:** `node tools/measure/player-match.mjs <old selfplay> <new selfplay> <run-dir> <out-dir>` plays two versions of the Rust player against each other from both seats and prints the score with its interval. The `benchmark:computer` commands run the frozen TypeScript player.
- **Settings without a rebuild:** `selfplay --settings <file>` changes the Rust player's values, and `player-match.mjs` takes `--old-settings` and `--new-settings`, so one build can play two settings against each other. `crates/b5-kernel/player-settings.json` lists every setting with the released value; a file names only what it changes, for example `{"plan": {"conflictWon": 90}, "actions": {"oppose": 1.2}}`. `actions` and `factors` multiply a positive score by the option's action and by its reported factors, from above 0 to 4; a name no option uses changes nothing and gives no warning. Every result line records the settings. The live server always plays the released values.
- **Deck record:** after every self-play or evaluation run, add its games with `node tools/measure/deck-wins.mjs .b5-experiments/deck-wins <folder of self-play .jsonl files>`. Decks decide most results, so read every win rate next to this record.
- **Planner corrections (2026-12-16):** when the turn search answers "pass", the planner takes the best-ranked modelled option that scores above passing, unless the plan wins. Any faction now takes the 1 influence from Aggressive Action, not only Clark. The passing change scored 0.593 (95% 0.545-0.645) against the previous player over 188 games. With both, Psi Corps won 4 games and Drakh 5 of a fixed set of 32, before 0 and 0; that set is too small to rank decks. Results from before this date are from a weaker player.
- **Four conflicts it never declared (2026-12-16):** in its own conflicts with several sides the planner now reads its side against the strongest rival side, from the public briefing, and supports its own side. The turn search no longer stops at the choice to move Chaos: it assumes none moves, and the live choice is still ranked. In the fixed set of 32 games it declared Prey on the Weak 24 times, Show the Colors 16, Seeds of Anarchy 6 and Work of the Wicked 2, before 0. Rivals now contest the first three: a seat supports its own side when that can match or beat a rival and changes what the card gives it. In the same 32 games both seats supported their side in 23 conflicts, before 0. Both changes together scored 0.597 (95% interval 0.556 to 0.640, 0.5 is equal) against the version before them, over 188 games: 94 ordered deck pairs, seed 31, both seats, 3 games stopped at the 1,200-decision limit and left out.
- **Sample size:** about 500–600 pairs per candidate to resolve a gain to roughly ±0.05 (current intervals are about ±0.12 at 64 pairs).
- **Promotion:** on fresh final-test seeds, the interval's lower bound is above 0 against both the baseline and the previous champion, with zero rejected commands or deadlocks and p95 decision latency within budget.
- Profiling, frozen runtimes, fresh result directories and sequential timing comparisons as required by `AGENTS.md` and this document.

### Deliberately deferred

Neural networks and self-play RL from scratch. Revisit only if search keeps winning while distillation plateaus, which would show the hand-built features are the limit.
