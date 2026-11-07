# Computer-player runtime investigation

The long curated games were slowed by repeatedly constructing complete seat observations. In the measured seed-23 run, controller policy evaluation was negligible compared with projection work. This does not prove that every long game terminates or that no rule can stall.

## Change

`runSeatAgents` previously projected a full seat view before deciding, again to revalidate the answer, and again to remember the resulting event history. `Engine.decisionStamp()` now supplies the authoritative version/decision ID for revalidation. `Engine.projectEvents(recipient)` shares the exact event visibility filter used by `project`. Adapters without these optional methods retain the original path. No cache, rule bypass, altered action score, or additional private information is supplied to an agent. Memory and input cloning remain in place.

Diagnostics record setup, projection, command and controller timings, an apply-start journal entry before every command, and checkpoints every 25 accepted commands. The external profiling supervisor can terminate a synchronous stall at its wall-clock budget. It records timeouts separately from wins, draws, controller errors and normal decision-limit stops. A timed-out rerun removes any stale result file before starting; the journal and watchdog report remain available. These artifacts contain controller commands and are private diagnostics.

## Reproduction and environment

Run `npm run profile:computer -- 23 400 120 forward OUTPUT.json`; replace `forward` with `reverse` for reversed faction seating. Both use unchanged Human Diplomacy and Human Home Politics with heuristic 0.4.0. The final argument is optional. In PowerShell, set `$env:B5_LEGACY_PROJECTION = "1"` to measure the old transport path, then remove that environment variable before measuring the optimized path. The diagnostic process exits nonzero on failure or watchdog timeout. A `completed-run` supervisor result means normal process exit: inspect the diagnostic `run.reason` to distinguish an actual finished game from a decision-limit stop.

Measured on Windows 10.0.26200, Node v26.11.1, Intel Core i7-12700KF (20 logical CPUs), local tsx execution. There is no browser/rendering workload. One local run per implementation, separate fresh processes, no explicit warmup. Some short tests/typechecks overlapped these exploratory runs, so this is not a statistically controlled or universal speed claim. Rule manifests and source hashes are recorded in each journal's setup event.

## Observed results

At the same 125-command checkpoint, elapsed time decreased from 87.68 seconds to 32.29 seconds (about 2.7 times faster). Measured explicit projection time decreased from 76.10 to 22.80 seconds; command execution totaled 9.89 versus 8.50 seconds. Controller evaluation totaled only 53 versus 30 milliseconds. Baseline projection median/p95 was 178/398 ms; candidate median/p95 was 167/335 ms. The primary improvement is fewer projections, not a claim that each individual projection was optimized.

At the common 120-second watchdog limit, the baseline accepted 144 commands and the candidate accepted 246. All 144 baseline command objects exactly match the candidate's common prefix. Both runs were classified as wall-timeouts, not completed games. See `tools/import/out/computer-diagnostics/profile-comparison.json`, the corresponding timing journals and watchdog reports. Projection counts at the 125-command checkpoint are 374 versus 125 because that checkpoint is emitted inside apply, before the baseline's final event-history projection.

## Correctness and limits

Forty controller, heuristic, smoke and diagnostic tests passed, along with TypeScript checking. A direct old/new transport comparison proves identical complete agent inputs (including remembered events), command reports and settled snapshots over 24 decisions, with projection counts reduced from 72 to 24. Tests also cover recipient-private event filtering, stale answers and policy input isolation. Full projection itself still becomes expensive on larger boards. This change does not calibrate AI difficulty or improve strategy.

Rollback is available by omitting the optional adapter methods or using the diagnostic legacy flag; the existing projection path remains supported. The new APIs add no retained cache and therefore no cache-invalidation policy. Timing journals add file I/O overhead to diagnostic runs only.


## Extended run and remaining work

The optimized 500-decision attempt used a 360-second watchdog. It accepted 455 commands and reached turn 47 before the wall-clock budget expired, with no command rejections. The last settled checkpoint was decision 450 on turn 46. It did not produce a completed game result and must not be counted as a win, loss or draw. Recorded commands continued advancing the game, so the evidence shows expensive ongoing execution rather than a demonstrated stuck rule transition. Explicit projections still consumed 273.9 seconds; command execution consumed 80.9 seconds. Projection median/p95 was approximately 610/1,102 ms across this later and larger workload, indicating a remaining engine-projection bottleneck.

Replaying the first 350 accepted journal commands through the authoritative engine reproduced turn 37. Human Diplomacy then had influence/power 15/16, a 23-card hand and 17 cards left in the deck; Home Politics had 10/10, a 22-card hand and 16 cards left. Many held conflicts require another race, which this Human-versus-Human matchup cannot supply. The heuristic's eight-card hand cap also suppresses optional additional purchases; ordinary draws still occur. These are concrete candidates for subsequent hand-value and draw-policy work, not proof of a missed forced win. The private reconstructed position is retained as `profile-23-position-350.json`.

Next steps are to profile the internals of late-game `Engine.project` before introducing caches, and separately improve card purchasing/hand evaluation against matchups with many unusable cards. Runtime and strategic changes should be evaluated independently. Full-game completion in this curated matchup remains unverified.

## Projection-scoped blanking checks (follow-up)

CPU sampling of ten Human-seat projections at the reconstructed turn-37 position attributed about 78% of sampled time to card-text blanking checks. The raw profile is `projection-baseline.cpuprofile`. `Engine.project` now uses a synchronous scope that memoizes completed `cardTextBlanked` results by card object and catalog. The scope is discarded in `finally`, including on exceptions; nested scopes restore their predecessor. Command execution remains uncached. This is valid only for the read-only projection traversal: no result survives a command, restore, recipient projection or turn change. Memory is bounded by cards consulted during that traversal.

A controlled follow-up compared the cached and uncached traversal in one process against the same restored snapshot, with two warmups per path and ten measurements per path in alternating order. Human projection median fell from 80.71 ms to 12.94 ms (6.2 times faster); nearest-rank p95 fell from 90.33 to 13.37 ms. Both players' complete views and the spectator view matched exactly, and the snapshot was unchanged. These timings use a restored snapshot, not the live object's allocation history, and should not be substituted for whole-match latency. The initial CPU-profiled replay had much higher absolute times and is used to identify the hotspot, not as the controlled speed comparison.

Reproduce from the repository root:

```powershell
npx tsx tools/import/src/computer-player-projection-profile.ts tools/import/out/computer-diagnostics/projection-position.json tools/import/out/computer-diagnostics/projection-comparison.json
```

The retained snapshot is a privileged offline diagnostic; it never enters controller inputs. The comparison records source hashes, snapshot hash, manifest, CPU, Node version and raw timing samples. The implementation can be rolled back by having `project` call `projectView` directly.

The unchanged heuristic 0.4.0 completed the previously timed-out forward seed-23 curated game: 479 accepted commands, zero rejections, Standard victory for Human Diplomacy on turn 48 at power 20 versus 14. The supervisor measured 142.65 seconds, including process startup and final reporting, within a 180-second watchdog. All 455 previously accepted commands match exactly; the old journal's unfinished 456th command also matches. Projection consumed 35.23 seconds and command execution 101.73 seconds. Some validation processes overlapped this exploratory run. This establishes completion for this seed and orientation, not a win rate or calibrated difficulty.

Validation: 43 controller, heuristic, smoke, diagnostics and projection-scope tests, plus 316 ability/host/reversal tests passed (359 total); TypeScript checking passed. New tests compare complete cached/uncached recipient views and unchanged state, and exercise suppression, source neutralization/removal, control/generation changes, restore, nesting and exception cleanup. Diagnostic provenance now includes `stats.ts`; the forward run began before that provenance-list addition, while the separate projection comparison records its unchanged stats implementation hash.

Card-purchase policy remains unchanged so the runtime comparison isolates engine work. With completion demonstrated, the next strategic experiment can assess usable-hand value and optional drawing, with paired seeds and seat orders. Command execution is now the largest measured runtime component.

The reversed faction order also finished: the same Standard winner on turn 48, 479 accepted commands, zero rejections, and final power 20 versus 14, in 130.15 seconds. Both games used the same seed, decks and heuristic, with normal initiative unchanged. They ran sequentially in separate processes; only provenance-list and line-ending edits occurred between launches. `projection-curated-pair.json` summarizes both results. This is one paired seed and does not establish a general win rate, deck balance or difficulty level.

## Multi-seed completion suite

`npm run benchmark:computer:suite -- 37,41 800 180 tools/import/out/computer-diagnostics/suite-37-41` evaluates each listed seed in forward and reversed faction order, sequentially. Each game has an independent external watchdog. A compact `summary.json` is refreshed after every game, while individual reports and journals retain reproducible evidence. The suite distinguishes finished games, decision-limit stops, wall-timeouts, failures and unexplained incomplete runs. It does not infer a draw or loss from a budget stop.

Outcome classification requires both normal process completion and authoritative finished status. The runner ignores stale final reports after timeouts/failures and clears stale watchdog files before launching each game. Source hashes are compared across available complete reports; missing provenance prevents a same-source claim. The evaluator records actual winners only for finished games and labels its Human-seat-only fallback coverage.

Eight unit tests cover classification and workload validation. A real one-decision, two-order smoke run produced two decision-limit stops, no finished results and matching recorded sources. The suite is for completion and diagnostics; a single deck matchup and a few paired seeds cannot calibrate easy/medium/hard strength.

The completed suite records four finished games, zero timeouts/failures, 1,580 accepted commands and zero rejected commands, with identical recorded source hashes. Seed 37 finished in both orders on turn 51 after 482 decisions, with Human Diplomacy winning via the Babylon 5 condition. Seed 41 finished in both orders on turn 27 after 308 decisions, with Human Diplomacy winning Standard. Wall times were 172.8/149.9 seconds for seed 37 and 57.1/55.8 seconds for seed 41; some lightweight validation overlapped the first run, so these are operational measurements rather than a performance comparison.

Human-seat strategic observations are retained separately in `strategy-observations.json`: seed 37 bought twice in 47 purchase decisions and finished with 26 cards in hand, while seed 41 bought three times in 25 purchase decisions and finished with 17. The first seed had longer observed plateaus. This supports testing hand-value-sensitive purchasing as a candidate, but does not prove extra purchases would improve either result or explain the opponent's losses.

`human-results.jsonl` and `human-results-summary.json` were validated with the computer-player skill's `summarize_results.py`. They cover only the Human seat, where fallback counts are available. Those fallbacks include intentional passes and declines, not command faults; controller timings include diagnostic ranking overhead. The four outcomes are two paired seed groups in one same-race deck matchup. No general win-rate, deck-balance or difficulty claim follows. Heuristic 0.4.0 remains unchanged, and seed 41 should remain an evaluation case rather than a tuning target.

## Configurable opponent and Minbari baseline

Both the suite and profiling supervisor now accept an optional final opponent-deck ID; omitting it preserves Human Home Politics. The Minbari baseline uses unchanged heuristic 0.4.0 with:

```powershell
npm run benchmark:computer:suite -- 43,47 600 120 tools/import/out/computer-diagnostics/minbari-43-47 minbari-fleets
```

The normal setup accepts all 60 Minbari Fleets cards in both faction orders. The legacy opponent seat ID remains `narn`, but its race and deck are Minbari. Two setup regressions verify the deck size, race, frozen setup and actual reversed faction ordering; all 15 smoke/suite tests pass.

Policy inspection identifies a military limitation to investigate separately: fleet sponsorship currently prefers only the first fleet, and attacks have no dedicated strategic score. This baseline does not change those decisions or infer that a fully implemented deck is strategically mastered by the heuristic. The detailed decision trace is still Human-seat-only; both seats' submitted commands remain in the timing journal.

Other card-engine work was already in progress in the shared workspace. Benchmark changes leave those files untouched. Source snapshots in each setup journal allow checking whether runs used matching recorded sources; timeout entries in the suite summary lack a final report and therefore cannot alone establish that comparison.

Results: seed 47 completed in both faction orders on turn 29 after 338 accepted commands, with Human Diplomacy winning by major margin (88.6/91.6 seconds). Seed 43 hit the 120-second watchdog in both orders, after 322/329 accepted commands on turn 33. Across all four runs, 1,327 commands were accepted and zero rejected. Interrupted commands without an apply result are excluded from both counts. Seed 43 remains unresolved, not a draw/loss.

The seed-47 pair has identical recorded source hashes. The engine hash changed between the seed-43 launches during concurrent work, so those runs are exploratory rather than a controlled pair. `journal-analysis.json` retains exact accepted/rejected counts and descriptive action prefixes, including for timeouts. Minbari declared only one conflict in each completed seed-47 game, and no attack command was selected in any of the four journals. This supports investigating generic military development and attack scoring; it does not establish that an attack was legal or beneficial at any particular decision.

All 15 targeted smoke/suite tests passed. Workspace typecheck was attempted twice and remained blocked by unrelated TS2367 at `packages/rules-fixtures/src/phase4-centauri-corps-five.test.ts:23` (comparing OperationKind with "mark"). No full-workspace green claim is made. The next increment should add both-seat tactical observations, improve military-aware fleet recruitment/attack evaluation generically, and rerun against a stable engine with enough runtime to resolve seed 43. Keep the current policy baseline separate from those changes.

Military follow-up: heuristic 0.5.0 and both-seat tactical traces are described in `computer-player-foundation.md`. Using the same-process paired runner with 600 decisions per game resolved both seeds in both orders, including previously timed-out seed 43. Seed 43 finished at turn 43, seed 47 at turn 29; all 1,616 commands were accepted. The longer run and policy/engine differences mean this does not isolate a performance or strength improvement. The current workspace typecheck and 53 focused tests passed, superseding the earlier transient Centauri-test error for this validation point.
