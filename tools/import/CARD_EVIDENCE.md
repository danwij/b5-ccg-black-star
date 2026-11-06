# Card evidence from test matches

`src/card-weight-matches.ts` collects exploratory card-level telemetry from the
current heuristic player. `card-evidence.pilot.json` schedules twelve four-player
matches: three lineups covering all eleven curated decks, two training seeds,
and two faction-order rotations. Seeds 1201 and 1213 are reserved for later
held-out evaluation and are not run during this pilot. Each match is capped at
2,500 decisions and 90 seconds, using one worker at a time.

Run against an immutable snapshot so concurrent development cannot change the
policy halfway through a batch. From the repository root:

```powershell
node tools/import/src/freeze-computer-run.mjs .b5-experiments/card-pilot/source
Copy-Item tools/import/card-evidence.pilot.json .b5-experiments/card-pilot/config.json
Push-Location .b5-experiments/card-pilot/source
node --import tsx tools/import/src/card-weight-matches.ts ../config.json ../results
Pop-Location
```

Choose a fresh destination for a new code version or run. The collector requires
the frozen manifest, records its hash and agent version, saves a compact JSON
file after each match, and updates `summary.json` as the batch progresses.
Retain the snapshot's `frozen-run.json` alongside results for source attribution.

Project requirement: keep profiling enabled for match evaluations and timeout
investigations. Run timing comparisons sequentially, retain profiles with seeds
and frozen-source provenance, and use fresh output directories for reruns.
Disable profiling only for an explicitly requested, separately labeled overhead
comparison. Existing historical unprofiled snapshots and results stay unchanged.

Profiling is enabled by default for newly frozen runs. Each `match-N.json`
includes a `profile` with command application, player projection, telemetry
ranking and bot-decision call counts, total durations, medians and p95s; process
CPU time; sampled heap/RSS peaks; machine/Node details; and the top 30 sampled
CPU hotspots. `match-N.cpuprofile` retains the full V8 CPU samples for inspection.
The CPU sampling interval is 10 milliseconds. Profiling covers play after match
setup, including agent construction; file writing and supervisor overhead are
outside the measured interval. CPU time includes all process threads, while
hotspots sample the main JavaScript isolate. Memory peaks are sampled estimates.

`summary.json` aggregates measured/unprofiled/partial/failed profile counts,
CPU time and memory peaks without averaging per-match percentiles. Summed match
elapsed times are not batch wall time when workers run concurrently. Every 100
commands the worker sends a partial timing/resource checkpoint, retained if it
times out; a killed worker cannot finalize its CPU profile. A timeout before the
first checkpoint has no profile. Profiling errors are reported separately from
match results. Set `"profiling": false` in a run config for a paired overhead
comparison. Direct `collectCardMatch` calls also profile by default; pass
`{ profiling: false }` to disable or `rawProfilePath` to save the raw samples.
Existing frozen runs are unchanged. Profiling overhead has not been assumed to
be zero; compare matched profiled/unprofiled workloads before drawing timing
conclusions, and never combine performance statistics without checking settings.

For each deck/card pair, the report counts hand exposure, decisions offering a
source action, positive evaluations, unmodeled offers, selected accepted actions,
and completed-game outcomes. Different actions from one card in the same prompt
count as one offered decision. Target/payment selections are not card plays.
The collector records only card actions in its explicit action list; it is not a
complete effect-activation or triggered-benefit log. Setup cards can be present
without having been drawn normally. Timeouts retain their last progress count
but no partial card sample; rejected-command totals cover received results and
the last worker checkpoint only.

These combined offline results must never be passed to a player controller.
Controllers continue to receive only their own authorized observation.

Do not interpret exposure-conditioned win rates as card strength: deck identity,
draw timing, game length, player policy and repeated opportunities confound them.
Capped and failed games have no outcome label. Frequent unmodeled offers identify
policy coverage gaps to fix before tuning. No numerical card weights are learned,
applied or promoted automatically by this collector.

The investigation queue flags cards observed in hand but never selected for play
in that game. New logs require at least three observed hand turns, record
hand-specific offered/selected decisions and scoring reasons, and count copies
still held at the end. Observed hand turns are per definition, not necessarily
consecutive turns for one copy. Initial frozen batches lack these fields: their
flags are exposure-only candidates and must not be treated as measured hand
retention. Mixed summaries report how many games have the newer measurements.

Investigate repeated unmodeled offers as a likely policy-coverage issue first.
For modeled but declined plays, inspect the score reasons and competing actions.
For cards never offered, check costs, prerequisites, targets and match context
before deciding whether the deck needs better support or a different card.
Missing legal offers can also be an engine or logging gap. None of these flags
alone establishes poor deck fit, and no card is automatically removed.

The next experiment should perturb one weight or a small coherent group, compare
paired seeds and rotations against an unchanged baseline, then evaluate selected
candidates on the reserved seeds. Preserve failure/completion rates separately
from win rate. The existing profile tuner adjusts action/factor weights, not
per-card identity weights, and its current evaluation harness is two-player only.

### Fresh-seed legality fixes (2026-11-02)

The first 300-case collection exposed two legal-menu mismatches. Seed 2001,
first lineup, rotation 0 offered Carpe Diem with only 3 spendable influence
against its effective cost of 5. Seed 2002, first lineup, rotation 2 (and a
second batch case) offered Declaration of War targets below its required
tension of 5. These were engine offer-generation errors, not deck-fit findings.

Event offers now check effective affordability, preserving target discounts;
ordinary target menus omit unaffordable targets. The war declaration's offer,
target menu and execution check share its tension predicate. Regression cases
cover exact payment using temporary influence, Sandra Hiroshi's discount,
mixed eligible/ineligible factions, stale target rejection and snapshot replay.
The three previously failing seeded games finished after the fixes.

The superseded run retains its original files and a `superseded.json` marker.
The corrected collection is in
`.b5-experiments/card-evidence-300-corrected-2026-11-02`, with three workers,
the same 300 planned seed/lineup/rotation cases, and a new frozen source.
Do not merge either run's card statistics with the other's. Reserved holdout
seeds remain unused, and no card weights or decks changed for this correction.

### Neglected-card policy correction (2026-11-02)

Heuristic agent 0.27.0 addresses three gaps found in the 300-match collection:

- Diplomatic Corps fell through the non-character/group sponsorship policy.
  Reusable character-ability groups now get a recruitment estimate from the
  submitted deck's matching conflicts, available recipients, redundancy and
  influence opportunity cost. Existing native development previews handle
  activation and target selection; recruiting it does not force an activation.
- Contact with Shadows had no mark-development score. Native legal-target
  quotes now expose effective mark gains and costs. The policy values active
  agenda power, future agenda plans and mark-gated cards in the submitted deck,
  with a conservative penalty near Shadow War. It declines blocked mark gains
  and gains with no modeled deck payoff.
- Not Meant to Be had neither an action score nor enough public information to
  choose an event play. Native previews expose eligible public numeric receipts
  and the actual reversal price, with the same descriptors in the target menu.
  The policy weighs influence, power, damage, mark-based agenda power and shared
  elder influence against payment/card costs. Own benefits are not treated as
  enemy benefits merely because another player played the event.

Reversal understanding is intentionally bounded: unknown receipt kinds are
not guessed, private card/continuation data is not exposed, and an event with
an empty receipt is not credited with an effect that the engine cannot reverse.
For example, the diagnostic trace included empty receipts for Popular Support
and Meditation. Those are separate engine-coverage investigation candidates;
this policy change does not invent missing reversal behavior. Neutralization
is not assumed to disappear just because damage is removed.

Regression scenarios exercise recruitment, future-deck mark plans, escalation,
native play/target commands, reversal target choice and expiry, negative cases,
and invariance under hidden opponent hand/deck changes. Six matched training
cases (seeds 2001/2002, all three lineups, rotation 0) completed with 5,171
accepted commands and no rejections. Not Meant to Be was played once; Diplomatic
Corps was recruited five times and activated twelve times; Contact with Shadows
was played five times. The corresponding baseline cases recorded zero uses of
these three cards. Profiles, manifests and the comparison are retained in
`.b5-experiments/neglected-card-policy-2026-11-02/validation-summary.json`
and `results-v2-*`. These are behavioral smoke results, not a win-rate claim.
No decks were changed for this work, and holdout seeds were not consumed.

### Deck v4 policy evaluation (2026-11-02)

Agent 0.28.0 addresses gaps in the current eleven curated decks. The comparison
keeps deck seed version 4 fixed and uses frozen source snapshots, with 0.27.0 as
the baseline. These are explicit heuristic estimates, not learned per-card
weights or evidence of a causal card value.

The policy now handles Father's free entry and private Mother-to-Thought-Police
search sequence; Knowledge is Power's paid agenda declaration; Limited Strike
and Gunboat Diplomacy income; mark-agenda development and Triluminary;
coalition ambassador promotion and the Fulcrum-to-Safety transition; defensive
You Are Not Ready; Meditation; and Level the Playing Field's native alternate
participation strength. Clark's passive ability groups receive board-sensitive
recruitment estimates. This does not imply complete activation coverage for
every group or control card.

The engine supplies legal public participation previews and effective public
traits. Hidden boards suppress the new strength previews, private searches stay
chooser-only, and speculative previews use an isolated clone. Tests cover real
commands, nested choices, hidden-hand invariance, concealed-board suppression,
no authoritative-state mutation, coalition roles and agenda victory conditions.
The broader regression caught and corrected an ordinary-victory bonus wrongly
being awarded to major agendas. All 263 relevant regression tests pass, as does
typechecking; the extended nine deck-specific scenarios also pass. A further
26 controller, politics and practice-deck tests pass after the runner correction.

Reproduction: freeze the checkout with `freeze-computer-run.mjs`, then run
`card-weight-matches.ts` inside that snapshot using
`tools/import/card-evidence.deck-v4.json` from the original checkout. It specifies
12 four-player cases: the three pilot lineups covering all eleven decks, seeds
3101/3109 and rotations 0/2, 2,500-command caps and 90-second deadlines.
The independent final evaluation uses seeds 3203/3217 with rotation 1 for each
lineup (six cases per policy). Its configuration reserves 3301/3307 for future
work; the original reserved seeds are deliberately consumed only after freezing
the policy. No weight tuning follows those results. The Psi Corps cases exposed
a runner defect: it rejected an offered free-entry command before engine
validation. The corrected runner preserves decision/version checks, accepts only
an actually offered free sponsorship during an action decision, and still sends
the command through the engine. Both valid entry and fabricated-action rejection
have runner-level regressions. Rerunning these exposed cases is regression
verification, not a fresh untouched strength benchmark.

Raw snapshots, configurations, individual matches and aggregate summaries are
retained locally in `.b5-experiments/deck-v4-policy-2026-11-02/`.
`baseline-results` and `revised-v2-results` are the paired training runs;
`baseline-holdout` and `revised-v2-holdout` are the final evaluation runs.
`revised-results` is superseded and must not be pooled with them. A separate
180-second diagnostic reruns a timed-out training case without changing the
policy; it does not overwrite the original timeout outcome. `revised-v3` freezes
the runner correction with unchanged scoring. `runner-training-results` reruns
the four affected training cases, and `runner-holdout-results` reruns the two
affected reserved-seed cases. Their original failures remain in the v2 results.
Do not silently pool the old failures with their replacements or claim all cases
ran under a single source snapshot.

Final descriptive accounting, using the six corrected runner cases in place of
their original failures: baseline 17/18 finished, one timeout, 12,483 accepted
commands; revised 15/18 finished, three timeouts, 14,261 accepted commands.
Neither policy had an engine-rejected command. The separate 180-second
diagnostic also timed out (turn 48, last reported progress 1,600 commands), so
the long-game limitation remains unresolved. Timeout progress is sampled;
command totals for these cases are lower bounds.

Among the 14 paired cases that both policies completed, Father went from zero
uses to five free entries and five activations; Knowledge is Power went from
zero declarations to four; Gunboat Diplomacy from zero to eight; Triluminary
from zero sponsorships to four; You Are Not Ready from zero plays to four;
Level the Playing Field from two plays to thirty. Safety in Numbers was
sponsored twice, Counterintelligence twice and Special Intelligence three times,
all from zero in those baseline cases. These counts establish exercised behavior,
not that more plays are necessarily better. The paired completed subset excludes
timeouts and cannot support a general win-rate claim.

Remaining unmodeled-card offers include Shadow Strike, Power Posturing, Security
Detail, Warrior Caste, Covert Allies, Personal Protection, Psi Corps Intelligence,
Secret Police and Commercial Telepaths. Longer games and these coverage gaps
remain reasons not to fit or advertise optimized card weights yet. Deck contents
were unchanged during this evaluation. The machine-readable accounting is in
`validation-summary.json` beside the raw local runs.

### Profiled replay of the saved cases (2026-11-02)

At the owner's request, all 36 baseline/revised cases were rerun with profiling
explicitly enabled, using the saved seeds, original 90-second/2,500-command
limits and immutable sources. Evaluation batches ran sequentially. Baseline
uses the original snapshot; all revised cases now use `revised-v3`, including
the corrected free-entry runner. Source and policy weights were not changed.
The configurations are `training-profiled.json` and `holdout-profiled.json` in
the existing experiment directory. Outputs are `profiled-baseline-training`,
`profiled-baseline-holdout`, `profiled-revised-training` and
`profiled-revised-holdout`. Each completed match retains its `.cpuprofile`.

Baseline: 17 finished, one timeout. Revised: 16 finished, two timeouts.
All 36 cases have profiling data: 33 complete CPU profiles and three partial
timing/resource checkpoints. No engine commands were rejected. All 31 cases
that completed in both their original and profiled runs have identical command
trace hashes. The original results remain intact. The machine-readable summary
and its reproducible aggregation script are `profiled-validation-summary.json`
and `summarize-profiled-rerun.py` beside the snapshots.

Command application dominates the measured phases: approximately 486 seconds
for baseline and 611 seconds for revised, versus 1.54 and 2.01 seconds in bot
decisions. Projection totals are about 66 and 82 seconds. These totals include
last checkpoints from timeouts, not their full duration; nested phase timings
are not exclusive CPU accounting. Full CPU profiles identify attachment/text
blanking checks (`blankingAttachments`) and `structuredClone` as substantial
costs. Anonymous engine frames are also substantial and require call-tree
inspection before attributing them to a particular operation. Native participation
previews have measurable inclusive cost as well. These are diagnostic findings,
not an optimization result or proof that different policies execute equivalent
workloads. Profiling overhead and ordinary machine noise still apply. A brief
56-test ambassador-role/assistant regression check ran during the final revised
holdout cases in response to a concurrent rules question; those timings are not
an isolated microbenchmark. No engine or policy changes were made during it.

### Attachment and cloning optimization (2026-11-03)

Replayed the same 18 cases with profiling enabled against a fresh baseline at
`fe99ffe2314dd69bcf28c65946b1b49c61f0bc0c`, which includes the subsequent assistant
and discard fixes. The earlier policy comparison is not an equivalent-workload
performance baseline. Local artifacts are retained under
`.b5-experiments/attachment-clone-perf-2026-11-03/`: immutable `before` and final
`after-v2` sources, `training.json`, `holdout.json`, and the corresponding
`before-training`, `before-holdout`, `after-v2-training`, `after-v2-holdout` results.
`compare.py after-v2` and `hotspots.py after-v2` reproduce
`comparison-after-v2.json` and `hotspots-after-v2.json`.

The final change reuses attachment/stat indexes across nested synchronous,
read-only scopes with the same catalog; scopes still end before state mutation.
Large match/observation DTO copies use an alias-preserving deep copier, with
native structured-clone fallback for exotic values. Rollback, snapshots,
speculative previews and controller inputs remain isolated. No policy weights,
rules, game limits, hidden-information boundaries or retained histories changed.
An initial direct attachment-loop experiment caused large regressions in two
reserved cases and was removed. Its frozen `after` sources and results remain
available, but are not the final benchmark.

All batches ran sequentially on Windows, Node v26.11.1, Intel i7-12700KF
(20 logical CPUs), with 10,000-microsecond CPU sampling. The 12 training cases
use seeds 3101/3109 and rotations 0/2; six reserved cases use 3203/3217 and rotation
1. Three four-player lineups cover all 11 version-4 decks. Agent version remains
0.28.1; each case retains its 90-second and 2,500-command limits. Frozen manifest
hashes are `578d546631a7b878caee49ff44b7fe3ceb727d12780b252175f6c70eb8d2101a`
(before) and `bc157697aaeae254a212b39dd858ea1eecf4ec116b3fe786b3695736d389a13d`
(final). Final engine source bytes were checked against the frozen snapshot.

Baseline completed 16/18; final completed 17/18, with zero rejected commands.
All 16 mutually completed cases have identical command-trace hashes. Their
profiled elapsed total fell from 516.870 to 333.614 seconds (35.5%); process CPU
fell from 574.873 to 385.345 seconds (33.0%). Training's ten comparable cases
improved 46.2%; all six reserved cases improved 6.7% in aggregate. Every paired
case was faster, with individual improvements from 3.4% to 52.2%. The median
of per-game command-application p95 timings fell from 101.4 to 60.8 ms; this is
not a pooled command percentile. Application phase totals fell from 434.291 to
287.271 seconds, and projection from 58.860 to 35.712 seconds.

Full CPU samples for those same 16 pairs attribute 67.571 versus 47.403 seconds
of self time to attachment scanning (29.8% less). Native cloning before costs
48.599 seconds; final native plus DTO cloning costs 23.151 seconds (52.4% less).
These are sampled self times, not independent causal attribution of each edit.
Maximum sampled heap across paired cases fell from 162.2 to 156.7 MiB; maximum
sampled RSS rose from 306.4 to 314.3 MiB. This is not a memory-retention study.

Training case 8 now finishes at turn 42 / 1,679 commands; baseline timed out at
its turn-32 / 1,100-command checkpoint. Case 1 still times out: its final
checkpoint advances to turn 51 / 1,700 commands versus turn 36 / 1,200 before.
Before plus final retain 33 complete CPU profiles and three partial timeout
timing/resource checkpoints. Timeouts have no finalized CPU profile, and their
checkpoint totals must not be presented as complete-run timing. One profiled
run per case on this desktop is evidence for this workload, not a confidence
interval or a browser-latency guarantee. Rollback is reverting the DTO-copy
call sites and nested-scope reuse together; no persisted schema migration exists.

Validation: typechecking and deck-library checks passed. The full suite recorded
32,458 passing tests and four failures. Isolated reruns against both baseline and
optimized code reproduced the same two existing failures: Clark's old opening
expectation and the older owner:496 assistant fixture. The practice-game failure
and Windows checkpoint-rename failure passed in both isolated reruns (85 passed,
two existing failures each). After removing the direct-loop experiment, all 34
focused clone/cache/controller tests passed. Full-suite evidence is in
`.test-results/2026-11-03T06-50-48-942Z-full-29836/`; baseline and optimized failure
checks are retained in the experiment directory. The full suite is not claimed
to be green.

### Legal-action query caching (2026-11-03)

The next performance pass uses the preceding `after-v2` snapshot and results as
its baseline, not the original pre-cloning code. Its complete profiles put
`actionOptions` at 214.348 seconds inclusive across 17 completed games, with
attachment scanning accounting for 62.337 seconds of sampled self time.

Action generation now shares the existing stat/attachment indexes throughout
one query. Temporary alternate pricing, event modes, sponsorship modes and
replacement identity checks explicitly suspend the cache. Returning from these
checks installs fresh derived caches, including when a check throws; ordinary
engine hooks can change more than the temporary field. Indexes are still scoped
to a synchronous query and discarded afterward. Preview engines have separate
state objects and caches. No legal-action pruning, bot policy, game limits,
hidden-information rules or snapshot/rollback behavior changed.

Nine new regression cases compare complete cached and uncached action offers,
resulting state, and both players' and spectator views, including ordinary and
mercenary queries, temporary prices, event modes and replacement previews.
They also exercise attachment/controller changes and exceptions during cache
suspension. All 197 focused tests passed. The full validation run passed
typechecking, all four deck-library checks, all eight card matrices, and 32,469
Vitest tests. Its only two failures are the same previously reproduced Clark
opening and owner:496 assistant fixtures; there are no new failures. The full
suite is therefore still not green. Evidence is retained in
`.test-results/2026-11-03T07-37-57-738Z-full-27944/`.

New local artifacts are under `.b5-experiments/action-generation-perf-2026-11-03/`.
The unchanged `training.json` and `holdout.json` retain the same 18 cases,
90-second/2,500-command limits and enabled profiling. The frozen `after` source
has manifest hash
`d5a4ac80b88f845660a92bed56f41459afb573a6a1c7a1ab1e034644b8c5f9d6`.
Its engine source bytes were verified against the working tree. Baseline
provenance is the preceding `after-v2` manifest; hardware, Node version, agent
version and 10,000-microsecond CPU sampling are unchanged. Tests and profiled
batches ran separately, and all performance batches ran sequentially.

All 18 standard cases now finish, versus 17/18 at baseline, with no rejected
commands. All 17 mutually completed cases retain identical command-trace hashes,
turn counts, command counts and winners. Their elapsed total fell from 414.028
to 350.309 seconds (15.4%); process CPU fell from 473.376 to 409.251 seconds
(13.5%). The 11 comparable training games improved 15.9%; all six reserved games
improved 14.3% in aggregate. Every pair improved, individually 3.2%-21.0%.
Command-application totals fell from 358.095 to 293.329 seconds; projection was
essentially unchanged, 43.090 versus 43.725 seconds. The median of per-game
application p95 timings fell from 62.0 to 46.5 ms (not a pooled percentile).

Across those same pairs, sampled inclusive `actionOptions` time fell from
214.348 to 149.957 seconds (30.0%). Sampled attachment-scan self time fell from
62.337 to 28.502 seconds (54.3%), and controlled-card lookup self time from
12.826 to 5.584 seconds. These caller/callee metrics overlap and must not be
added together. Maximum sampled heap across paired cases fell from 156.7 to
152.8 MiB, and maximum sampled RSS from 317.9 to 309.1 MiB. Across all standard
cases, the candidate's largest sampled heap/RSS were 159.4/321.5 MiB; unlike the
paired comparison, that set includes a newly completed long game.

`long-case.json` separately extends only the timeout to 240 seconds for seed
3101, rotation 0, with Human diplomacy / Minbari fleets / Narn war / Centauri
Shadows. The frozen baseline completed in 112.183 seconds at turn 69 / 2,036
commands, producing a full CPU profile in `before-long`. The candidate finishes
the standard 90-second case in 76.634 seconds and its separate extended replay
in 75.926 seconds. Both candidate traces exactly match the extended baseline.
Thus all 18 standard candidate traces have a complete baseline comparison.
Extended-run application p95 fell from 191.8 to 82.7 ms, although the maximum
single-command timing remains approximately 776 ms; isolated spikes are not
eliminated. `after-training`, `after-holdout` and `after-long` retain all 19
complete candidate CPU profiles. The old standard baseline timeout still has
only its partial checkpoint; it was not overwritten or counted as a full run.

`report.py` verifies configurations, trace hashes, outcomes and completed-pair
accounting, then regenerates `comparison.json` including raw-profile aggregates.
This remains one sequential profiled run per standard case on one desktop,
with a separate repeat of the long case, not a statistical confidence bound or
a browser latency measurement. Rollback removes the action-query cache wrapper
and its mutation-suspension wrappers together, preserving the earlier clone and
nested-query optimization. No persisted schema migration is needed.

### Full-suite validation closure (2026-11-03)

A fresh full run reproduced exactly the two outstanding fixture failures:
`.test-results/2026-11-03T07-56-50-858Z-full-15500/` (32,469 passed, two failed).
Both expectations were stale. Clark's version-4 saved deck opens with Sarah,
The Conspiracy Deepens and Not Meant to Be; the setup test now checks that exact
three-card hand in both seat orders instead of expecting Julie Musante.
The general cross-faction assistant test now applies only to ordinary assistants.
Fashar has explicit rejection tests for both ability and discount assistance from
another faction, including unchanged card and faction state on rejection, under
R1 p27 and R2:p81:e6 (30 March 2000). Existing same-faction and species-recipient
tests remain in place. No gameplay implementation or deck content changed.

All 86 focused tests passed. The final unfiltered
`npm run test:validate -- --workers 4` passed typechecking, all four deck-library
checks and all 32,472 Vitest tests across 470 files, with no failing or skipped
tests. Its retained report is
`.test-results/2026-11-03T08-02-49-140Z-full-59868/summary.json`.
This resolves the validation debt recorded in the earlier performance reports;
their original results and profiling artifacts remain intact.


### Remaining command-spike investigation (2026-11-03)

Starting from `ce28a64`, the offline profiler now retains the identities and
relative start times of the 20 slowest commands, plus the approximate CPU
profiler start offset. This bounded context survives partial checkpoints and
never enters engine state or a computer player's observation. Phase timings,
memory sampling and raw 10 ms CPU profiles remain enabled.

Artifacts are retained under `.b5-experiments/command-spikes-2026-11-03/`:
`before/` and `after/` are independent frozen runtime/dependency snapshots;
`training.json`, `holdout.json` and `long-case.json` preserve the existing seeds,
decks, rotations and limits. The baseline includes the same new instrumentation
as the candidate. Evaluation batches and validation were run sequentially.

The diagnostic replay (seed 3101, rotation 0) reproduced the old approximately
776 ms spike at 828.7 ms: command 1475, turn 45, seat 4, `play:inst-391`.
Command 1682 (`play:inst-133`) took 426.0 ms. CPU samples in both windows point
to `beginPlay -> markDevelopmentPreviews`: each target-menu row recomputed
previews for every target. That repeated scan also ran outside the action-query
stat cache. The fix computes the complete preview list once per target menu
and scopes a read-only stat cache around each complete preview query. No cache
survives the query, and target submission still performs authoritative validation.

The separate extended replay retains its exact trace hash, 69 turns and 2,036
commands. Maximum command time fell from 828.7 to 208.6 ms; application p95
fell from 82.1 to 79.4 ms and elapsed time from 75.832 to 73.061 seconds.
Both former target-menu commands are absent from the candidate's top 20,
so each took at most 122.9 ms (their exact improved timings are not retained).
The remaining approximately 200 ms commands predominantly construct action
and participation previews, including `calculateParticipation`, rather than
repeating the mark-preview scan. This does not establish a universal latency
ceiling; sample-window correlation is approximate at 10 ms resolution.

Four new engine regressions cover both Contact cards with many targets, one
complete preview scan per menu, cached/uncached equality, unchanged snapshots,
blanking and control/zone changes, target rejection, and restored replay/view
consistency. A profiler regression checks bounded retention and checkpoint
isolation; the existing integration test also checks command identity metadata
and profiled/unprofiled trace equivalence. All 95 focused tests passed.

The first full run passed 32,476 tests but exposed a random-shuffle assumption
in `practice-decks.test.ts`: board development after 45 choices is not guaranteed
for every randomly chosen seed. That test now fixes only the practice seed at
11, preserving real session IDs and all assertions. Its four focused tests and
the final unfiltered `npm run test:validate -- --workers 4` pass: 32,477 tests
in 472 files, typechecking and four deck-library checks, with no skipped tests.
The initial failure remains in
`.test-results/2026-11-03T08-28-13-705Z-full-31384/`; the final passing report is
`.test-results/2026-11-03T08-34-03-945Z-full-25848/summary.json`.


Across all 18 standard pairs, every game finishes with zero rejected commands,
identical command-trace hashes, turns, command counts and winners. Both sides
retain 18 complete raw CPU profiles plus the separate long replay (19 each),
with no missing or partial profiles. The maximum command falls from 787.1 to
210.0 ms (73.3%). Sampled inclusive `markDevelopmentPreviews` time falls from
2.105 to 0.205 seconds (90.3%); its nested uncached helper overlaps that time
and must not be added to it.

This is a tail-spike improvement, not demonstrated aggregate throughput gain.
Total elapsed time across the 18 standard games rises from 427.841 to 434.374
seconds (1.5%) and process CPU from 496.627 to 501.527 seconds (1.0%). Median
per-game application p95 rises from 49.7 to 54.5 ms; this is not a pooled
percentile. Individual elapsed changes range from 5.5% faster to 12.6% slower.
One before/after run per case, all baseline cases preceding candidate cases,
cannot distinguish environmental drift from small throughput effects.
Maximum sampled heap is 157.3 versus 154.2 MiB; maximum sampled RSS is 320.8
versus 324.6 MiB. These samples do not establish retained-heap/leak bounds.
`report.py` regenerates `comparison.json`, checking configurations, identities,
traces and outcomes; `inspect-spikes.py` correlates retained command windows
with sampled stacks. Rollback removes the one-per-menu preview computation and
its read-only cache wrapper; profiling diagnostics can remain independently.
No persisted schema or gameplay policy changes are required.


### Eliminate duplicate participation validation (2026-11-03)

`participationOptions` already validates each candidate/card/conflict/role before
adding an option. It now obtains strength through a private
`eligiblePublicParticipationStrength` helper immediately within that same
read-only query, avoiding the second validation previously performed by
`bestPublicParticipation`. Standalone previews still call the validating wrapper,
and submitted commands retain authoritative validation. No cache, persisted
field, game policy or retained object is added.

The five participation-query regressions now compare both option IDs and public
strength with the validating oracle, assert at most one validation per candidate
and role per menu, and include face-down changes in addition to rotation,
neutralization, blanking, zone and resolved-conflict changes. Snapshots remain
unchanged. All five focused tests passed. The complete unfiltered validation
passed typechecking, four deck checks and all 32,477 tests in 472 files with no
skips; report: `.test-results/2026-11-03T08-52-06-384Z-full-47628/summary.json`.

Artifacts: `.b5-experiments/participation-duplicate-2026-11-03/`. Its frozen
`after/` source is compared against the immediately preceding frozen candidate
and 18 complete results in `command-spikes-2026-11-03/after*`. Identical training
and reserved-seed configs, limits and profiling settings are retained. All 18
new games finish with zero rejected commands and identical traces, turns,
command counts and winners. All raw profiles are complete. Tests and match
batches run sequentially. `report.py` regenerates `comparison.json`.

Sampled inclusive `participationOptions` time falls from 43.711 to 32.884 seconds
(24.8%); `calculateParticipation` falls from 59.207 to 50.920 seconds (14.0%).
These overlap. Total elapsed time is 434.374 versus 438.168 seconds (+0.9%),
process CPU 501.527 versus 504.034 seconds (+0.5%), and application time
361.493 versus 362.258 seconds (+0.2%). Thus the measured work reduction does
not demonstrate an overall batch throughput improvement in this single-run
comparison. Maximum sampled heap is 154.2 versus 157.6 MiB; maximum sampled RSS
is 324.6 versus 323.4 MiB. These are sampled process peaks, not leak measurements.

The candidate batch maximum was 363.9 ms versus baseline 210.0 ms. It occurred
at command 838, turn 27, seat 4 passing, seed 3109/rotation 0 in the first
lineup. Samples predominantly cover `highestParticipationPreviews`, whose
standalone eligibility validation remains unchanged. A fresh sequential profiled
pair using `spike-case.json` retains complete profiles in `repeat-before/` and
`repeat-after/`, with identical traces. That pair takes 22.302 versus 21.585
seconds; application p95 is 52.9 versus 48.2 ms and maximum 142.3 versus 133.9 ms.
Command 838 itself takes 138.2 versus 128.4 ms. The outlier did not reproduce;
these runs do not establish a latency ceiling or prove its cause. Both original
batch results and repeat results are preserved. No gain is claimed from the
repeat beyond that observed pair. Rollback simply restores the validating
wrapper call in participation menu generation and removes the extracted helper.


### Highest-ability speculative preview scopes (2026-11-03)

`highestParticipationPreviews` clones the match to compare before/after
participation policies. That separate state does not inherit the live action
query's stat cache. `bestPublicParticipation` now opens a read-only cache scope
on its own engine state, then calls the unchanged eligibility/strength logic.
The scope ends before each policy push/pop, so hypothetical states cannot reuse
pre-mutation derived values. Nested live queries retain the existing shared
read scope. This change adds no cache surviving a query and preserves all
hidden-board suppression, command validation, and speculative-state isolation.
The per-conflict menu's repeated full preview generation is unchanged here;
this experiment isolates the missing read scope.

Three new regressions compare cached versus uncached complete quotes, assert
unchanged authoritative snapshots, cover face-down/control/zone/stat changes,
check fresh values across policy insertion/removal, and replay conflict selection
to identical settled state and recipient views. All 17 focused tests pass.
Full validation passes typechecking, four deck-library checks and all 32,480
tests in 473 files, with no skipped tests. Retained report:
`.test-results/2026-11-03T09-11-33-044Z-full-23308/summary.json`.

Artifacts are in `.b5-experiments/highest-preview-2026-11-03/`, including the
frozen candidate, unchanged training/reserved-seed configurations, CPU profiles,
phase timings, memory peaks, slow command contexts and `comparison.json`.
`report.py` compares the preceding `participation-duplicate-2026-11-03/after*`
18-game baseline with the new 18 games and verifies configurations, traces,
turns, command counts and winners. All 18 candidate games finish identically,
with zero rejected commands and complete raw profiles. Validation and evaluation
batches run sequentially; runtime engine bytes match the frozen candidate.

Sampled inclusive highest-ability preview time falls from 33.103 to 14.558
seconds (56.0%). Participation calculation falls from 50.920 to 38.694 seconds,
and attachment blanking from 39.768 to 30.269 seconds. These overlap and must
not be summed. Total elapsed time falls from 438.168 to 394.615 seconds (9.9%),
process CPU from 504.034 to 460.125 seconds (8.7%), and command application
from 362.258 to 323.991 seconds. Median per-game application p95 falls from
55.7 to 41.5 ms (not a pooled percentile). The standard-batch maximum falls
from 363.9 to 192.0 ms, but the old maximum was a previously non-reproducing
outlier, so this is not a controlled isolated-command speedup. Maximum sampled
heap falls from 157.6 to 153.9 MiB, RSS from 323.4 to 318.0 MiB. These are
sampled process peaks, not retained-memory/leak measurements.

A fresh sequential profiled before/after pair was also run on seed 3109,
rotation 0, first lineup using `spike-case.json`, with complete profiles in
`repeat-before/` and `repeat-after/`. Identical 901-command traces finish at
turn 28. Elapsed time falls from 21.854 to 20.857 seconds (4.6%), application
p95 from 48.8 to 46.8 ms, and maximum command from 140.8 to 116.6 ms.
The previously problematic command 838 falls from 128.0 to 90.7 ms. Sampled
heap/RSS are 137.0/294.8 versus 125.6/276.4 MiB. This corroborates the targeted
benefit, but one run per case and changing desktop conditions cannot attribute
the entire aggregate runtime change to this optimization. No universal latency
ceiling or browser responsiveness result is claimed. Rollback removes this
read-scope wrapper and rejoins its uncached helper; earlier optimizations remain.


### Reuse sponsorship quotes within read-only queries (2026-11-03)

Repeated `sponsorCost` requests now share their scalar result inside the existing
read-only projection/stat scope. The key includes definition and faction object
identity, host, sponsor and additional assistant discount; it retains both numeric
and illegal results. Scope exit releases the map, and speculative mutation
suspension discards it alongside the other derived values. There is no cache
across commands, decisions or turns. Enhancement-host and sponsor menus also
reuse local quotes for affordability, labels and saved choice metadata instead
of recalculating those prices. Submission still performs fresh legality and
payment calculations: a valid changed price is charged currently, while an
unaffordable choice is rejected. No rules, policy or persisted schema changed.

Six new regressions cover complete quote keys and illegal results, cached versus
uncached action offers, unchanged snapshots, scope exit and exceptional mutation
invalidation, priced-choice replay with identical recipient views, fresh payment
and rejected unaffordable choices. All 148 focused tests pass. The full unfiltered
validation passes typechecking, all four deck-library checks and all 32,486 tests
in 474 files, with no skipped tests. Report:
`.test-results/2026-11-03T09-35-09-969Z-full-32236/summary.json`.

Artifacts are retained in `.b5-experiments/sponsorship-quotes-2026-11-03/`:
frozen candidate, configurations, raw CPU profiles, phase timings, slow-command
identities and sampled memory. `report.py` verifies and compares the 18 saved
`highest-preview-2026-11-03/after*` baseline games with the 18 new games and
writes `comparison.json`. The baseline frozen runtime was checked against the
pre-change commit; the candidate engine/stats bytes match the measured snapshot.
All 18 games finish with identical traces, turns, command counts and winners,
zero rejected commands, and complete raw profiles. Profiling remains enabled
throughout, with tests and evaluation batches run sequentially.

Sampled inclusive `calculateSponsorCost` time falls from 30.317 to 19.116 seconds
(36.9%); `sponsorCost` including lookup overhead falls from 30.447 to 19.357
seconds. Sampled action-menu generation falls from 152.937 to 143.686 seconds.
These nested metrics overlap. Total elapsed time falls from 394.615 to 385.510
seconds (2.3%), process CPU from 460.125 to 447.420 seconds (2.8%), and command
application from 323.991 to 314.516 seconds. Maximum command time is essentially
unchanged, 192.0 versus 190.5 ms; median per-game application p95 is 41.5 versus
40.5 ms, not a pooled percentile. Seventeen cases are faster; one is 0.5% slower.
Maximum sampled heap is 153.9 versus 153.5 MiB; maximum sampled RSS is 318.0
versus 328.2 MiB. Thus heap is nearly flat while process peak memory is higher
in this batch. These observations do not establish retained-memory/leak bounds.

A fresh sequential profiled seed-3109/rotation-0 pair using `spike-case.json`
retains complete profiles in `repeat-before/` and `repeat-after/`, with identical
901-command traces ending at turn 28. Elapsed time falls from 21.427 to 20.540
seconds (4.1%), application p95 from 49.1 to 46.7 ms, and maximum command changes
from 118.0 to 120.1 ms. Sampled heap/RSS are 128.1/285.4 versus 126.1/268.2 MiB.
Both sides therefore have 19 complete profiles counting this fresh pair; none
are missing or partial. One run per case and desktop timing variability do not
establish a guaranteed speedup or memory reduction. Rollback removes the scoped
sponsorship quote map/helper and restores repeated menu quote calls; prior
preview optimizations remain intact.


### Consolidate influence-rating reconciliation (2026-11-03)

`reconcileDirectRating` now captures the in-play board once, combines the direct
character, attached-host, retained aftermath and sponsor-bonus scans for each
faction, and skips location race/count work when the per-location bonus is zero.
Faction iteration order, the read-only scope before each faction update, the
minimum influence floor, applied-influence clamping and remembered applied bonus
are unchanged. Only rating fields change during this routine, so the board list
remains valid. No derived result is retained across faction updates or commands.

Eight new regressions compare the original algorithm with the optimized routine
for mixed effect types, blanking, neutralization, control/target changes,
departures, uncontrolled globals and the influence floor. They compare full
snapshots and recipient views, assert idempotence and printed fixture totals,
and verify that a zero location bonus performs no location-race query. All
140 focused engine tests pass.

Full validation exposed a separate Windows file-write problem in the parallel
tuning integration test. Two original full runs retained one failure each:
`.test-results/2026-11-03T10-51-58-642Z-full-60796/` and
`.test-results/2026-11-03T10-58-29-721Z-full-48340/`. Workers concurrently replaced
shared `progress.json`; a subsequent focused run also encountered a transient
lock on the single-writer checkpoint. Workers now retain individual progress
files and send shared-progress updates over IPC to one parent writer. Windows
EPERM/EACCES/EBUSY replacement failures retry at most eight attempts, with at
most 450 ms total delay. Other errors and exhausted retries propagate; the old
destination is not deleted. The parallel integration test verifies shared and
individual progress. Six new fault-injection cases test transient recovery,
bounded persistent failures and immediate propagation on other errors/platforms.
All 14 focused tuning/write tests pass. This path is separate from card-match
profiling and does not account for its performance improvement.

Final unfiltered validation passes typechecking, four deck-library checks and
all 32,500 tests in 476 files with no skipped tests. Retained report:
`.test-results/2026-11-03T11-06-05-471Z-full-9780/summary.json`.

Experiment artifacts: `.b5-experiments/direct-rating-2026-11-03/`. The measured
candidate is frozen in `after-verified/`; `after/` is an earlier unused snapshot
before the tuning-write fix. Original failure logs are preserved alongside
`validation-verified.log`. The saved baseline uses the 18 complete games in
`sponsorship-quotes-2026-11-03/after*`, with identical seeds, decks, rotations,
limits and profiling. Baseline runtime files match the pre-change commit, and
measured candidate runtime bytes match the workspace. `report.py` checks paired
configuration, traces, turns, command counts and winners and writes
`comparison.json`. All 18 games finish identically, with no rejected commands
and complete raw profiles. Validation and evaluation batches run sequentially.

Sampled inclusive reconciliation time falls from 27.053 to 9.588 seconds (64.6%).
Total batch elapsed time falls from 385.510 to 364.586 seconds (5.4%), process CPU
from 447.420 to 426.559 seconds (4.7%), and command application from 314.516 to
293.988 seconds. All 18 cases are faster in this run, individually 3.4%-9.4%.
Median per-game application p95 falls from 40.5 to 38.5 ms (not pooled); maximum
command time is effectively unchanged at 190.5 versus 194.1 ms. Maximum sampled
heap falls from 153.5 to 152.4 MiB and RSS from 328.2 to 322.1 MiB. Inclusive
function timings overlap and are not additive.

A fresh sequential profiled pair using `spike-case.json` retains complete raw
profiles in `repeat-before/` and `repeat-after/`. Seed 3109/rotation 0 finishes
with identical 901-command traces at turn 28. Elapsed time falls from 20.843 to
19.050 seconds (8.6%), application p95 from 46.9 to 44.7 ms, maximum command
from 113.2 to 112.4 ms. Sampled heap is 127.1 versus 127.6 MiB; RSS is 261.1
versus 299.8 MiB. Thus memory changes are not uniformly downward. Each side has
19 complete profiles counting the pair, with no missing or partial profiles.
One run per case, sampled memory and desktop variability do not establish a
latency ceiling, leak bound or guaranteed speedup. Rollback of the engine
optimization can restore the prior reconciliation routine independently of the
tuning file-write reliability fix.


### Attachment query optimization — 2026-11-03

Read-only paid-draw, free-character-entry, victory-blocking, Rangers-transfer and
attached-participation queries now share the existing scoped attachment/blanking
indexes. Irrelevant effect types are filtered before text-blanking checks, and
participation permissions enumerate only attachments to their host. Scopes end
before callers mutate state; command/pump/victory mutation routines are not
wrapped. No persistent cache or rules change is introduced.

Seven regressions compare against the previous full-board query implementations
through suppression, neutralization, reattachment, host-generation changes,
control changes, unrest changes, departure and re-entry. Learned and printed
participation permissions are exercised positively. Queries leave snapshots
unchanged. Full validation passes typechecking, all four deck checks and 32,507
tests in 477 files, with no skips. Report:
`.test-results/2026-11-03T11-35-35-468Z-full-17980/summary.json`.

Evidence is retained in `.b5-experiments/attachment-queries-2026-11-03/`:
configs, frozen `after/` runtime/dependency manifest, `validation.log`, phase
and memory measurements, raw CPU profiles, `comparison.json`, `hotspots.json`,
and `remaining-attachment-callers.json`. The baseline is the preceding
`direct-rating-2026-11-03/after-training` and `after-holdout` results; its frozen
`after-verified` engine matches HEAD e689ec1. Candidate runtime source hashes
match the frozen snapshot. Runs use the same desktop/Node runtime, seeds,
decks, rotations, limits and profiling configuration as that baseline. Tests,
the fresh pair, training and holdout run sequentially, with profiling enabled.

All 18 cases finish with identical trace hashes, command counts, turns and
winners, no rejected commands, and complete CPU profiles. Elapsed time falls
364.586 to 335.017 seconds (8.1%); CPU 426.559 to 394.593 seconds (7.5%);
application 293.988 to 264.708 seconds (10.0%). All 18 cases are faster in this
run. Median per-game application p95 falls 38.5 to 33.8 ms (not a pooled p95);
maximum command falls 194.1 to 160.7 ms. Maximum sampled heap rises 152.4 to
157.0 MiB and RSS 322.1 to 324.6 MiB: this is not a memory reduction claim.

The fresh sequential seed-3109/rotation-0 pair has identical 901-command traces
at turn 28. Elapsed time falls 19.361 to 17.867 seconds (7.7%); application p95
45.1 to 38.9 ms and maximum 117.6 to 113.9 ms. Sampled heap falls 140.4 to
101.7 MiB and RSS 296.1 to 268.8 MiB. Thus sampled memory varies across runs.
Each side has 19 complete profiles including this pair; none are partial or
missing. Single runs per case and desktop/GC variability do not establish a
latency ceiling, leak bound or guaranteed speedup.

Sampled inclusive attachedParticipationAbilities falls 19.338 to 0.105 seconds;
blankingAttachments falls 29.394 to 22.743 seconds. These overlapping timings
must not be summed. Projection phase time remains 54.520 seconds (previously
54.749); sampled cloneMatchData remains 33.854 seconds (previously 34.464).

Revisited priorities:
1. Projection: profile and reuse repeated derived abilities/traits/power within
   a single read-only view. The measured phase is still 54.5 seconds. Within
   projection, preDamageAbility accounts for 8.38 seconds self, currentAbility
   2.45, abilityModifierSources 2.15 and powerOf 3.71. These identify work to
   investigate, not a promised removable total. Preserve per-recipient privacy
   and speculative-state invalidation.
2. Remaining attachment scans: narrower read-only queries still offer smaller
   opportunities. Nearest engine callers of blankingAttachments self samples
   include forfeitsFreeDraw (2.26 seconds) and drawCycleSources (1.62). Victory
   (3.26) and reconciliation (2.98) contain mutation boundaries and need greater
   care; do not simply wrap their entire routines in a cache scope.
3. Cloning: about 21.39 seconds originates in apply rollback, 8.33 in bot input/
   history isolation, 2.34 in highest-participation previews and 1.28 in immediate
   declaration previews. Investigate redundant copies or immutable boundaries
   before considering rollback redesign; isolation must remain intact.

Rollback is limited to the six query wrappers, effect-filter ordering and
indexed participation enumeration in engine.ts; restore their prior scan
implementations without altering the earlier influence-reconciliation fix.


### Attachment allocation reduction — 2026-11-03

Follow-up to the attachment-query optimization: scan own instance properties
without an intermediate Object.values array. The scoped index only builds
buckets for actual attachments; null/undefined buckets are materialized on
request to preserve internal absent-ambassador semantics. Ordering, inherited
property exclusion, reattachment, removal and null/missing distinction are
covered by a new regression. No persistent cache, forced production GC,
rollback change or bot-isolation change is introduced.

Evidence: `.b5-experiments/attachment-memory-2026-11-03/`, including frozen
`after/` runtime, copied seed/config files, CPU profiles, `comparison.json`,
`report.py`, and allocation probe source/raw heap profiles. Normal baseline is
`attachment-queries-2026-11-03/after-training` and `after-holdout`; its `after/`
snapshot is also used for the fresh pair and allocation diagnostic. Frozen
candidate runtime hashes match workspace source. Tests and evaluation batches
run sequentially with CPU profiling enabled throughout.

The separate allocation diagnostic runs the highest-heap saved case, seed
3101/rotation 0 with human-diplomacy/minbari-fleets/narn-war/centauri-shadows,
limit 2500. It uses Node's inspector heap sampler at 32 KiB, including objects
collected by minor and major GC, plus normal CPU profiling and command memory
checkpoints. Forced GC occurs only before/after this offline diagnostic.
Both sides finish with identical 2,036-command traces. Estimated cumulative
sampled allocations fall 48.903 to 45.309 GiB (7.35%). This is allocation churn,
not resident memory. Object.values self allocations fall 14.046 to 9.976 GiB;
post-GC heap is 54.495 versus 54.325 MiB. The sampler retains diagnostic data
and changes overhead/GC timing: its RSS/elapsed are not directly comparable
with normal runs, and a single post-GC sample does not establish a leak bound.

Normal CPU-profiled evaluation: all 18 games finish identically, with zero
rejected commands and complete profiles. Batch elapsed falls 335.017 to
322.489 seconds (3.74%), CPU 394.593 to 382.408 seconds (3.09%), application
264.708 to 254.690 seconds. Twelve cases are faster; single desktop runs have
noise. Maximum command falls 160.7 to 134.3 ms, while median per-game p95 is
33.8 versus 34.1 ms (not a pooled percentile).

Maximum sampled heap falls 157.03 to 156.16 MiB; RSS 324.64 to 324.00 MiB.
Median per-game peak heap rises 115.89 to 116.92 MiB; RSS 255.26 to 257.69 MiB.
Heap peaks fall in only 7/18 cases, RSS in 12/18. Thus this change demonstrably
reduces sampled allocation churn, but does not establish a substantial or
uniform footprint reduction. Peaks remain above the pre-attachment batch's
152.4 MiB heap and 322.1 MiB RSS; GC timing remains a plausible contributor.

Fresh sequential seed-3109/rotation-0 normal-profile pair: identical 901-command
traces, elapsed 17.351 to 16.552 seconds (4.6%), peak heap 134.46 to 128.08 MiB,
RSS 291.33 to 271.19 MiB. Each side has 19 normal CPU profiles plus one complete
allocation-diagnostic CPU profile; no partial or missing profiles.

Validation: an initial typecheck caught deletion of a required field in the
new malformed-input fixture. The fixture now uses Reflect.deleteProperty;
runtime source was unchanged. Original failure log is retained. Final full
validation passes typechecking, four deck checks, and 32,508 tests in 477 files,
with no skips. Report:
`.test-results/2026-11-03T11-54-36-643Z-full-43340/summary.json`.

Next memory investigation: remaining temporary whole-board arrays are the
largest sampled allocation class (about 10 GiB in the long diagnostic). Prefer
scanning/filtering directly or reusing existing read-scope candidate lists,
with semantic and allocation comparisons, before adding more retained caches.
Behavior construction and clone allocations are also large, but require
separate attribution before changing identity/rollback/isolation contracts.
Rollback of this follow-up only restores scanAttachments/blankingAttachments
in stats.ts; the earlier attachment speed improvements remain independent.


### Remaining whole-board array allocations — 2026-11-03

The previous heap profile attributed large Object.values allocations to fleet
stat calculations, hostRotateInfluenceCost, hand, ledFleetAttackPermissions,
controlled and activeStatSources. This pass uses existing attachment and
leader indexes for the corresponding engine queries, direct own-property
scans for owner/hand and controller selection and index construction, and the
existing scoped active-source list for the two fleet aura loops. No new
persistent cache is introduced. Returned owner/controller arrays stay fresh;
filter order, inherited-property exclusion, controller/owner distinction,
neutralized leader text and inactive source restrictions remain intact.

Three regressions compare against prior scan results across ownership/control,
zone, global-card, neutralization, suppression, relationship and removal
changes. The first focused invocation exposed an incorrect test import path;
correcting action-lifecycle to the existing action-lifetime module resolved it.
Focused tests and typechecking then passed. Final unfiltered validation passes
32,511 tests in 478 files, all four deck checks and typechecking, with no skips:
`.test-results/2026-11-03T12-18-09-107Z-full-9860/summary.json`.

Artifacts: `.b5-experiments/board-allocations-2026-11-03/`. Frozen `after/`
runtime hashes match workspace source. Baseline is the prior
`attachment-memory-2026-11-03/after/` snapshot and its after-training/holdout
results. Configs, provenance, raw CPU profiles, memory measurements, validation
log, comparison script/JSON, allocation probe and raw heap profile are retained.
Tests and timed evaluations run sequentially with CPU profiling enabled.

The same seed-3101/rotation-0 long-game allocation diagnostic finishes with
identical 2,036-command trace. Estimated cumulative sampled allocations fall
45.309 to 40.569 GiB (10.46%); Object.values self allocations fall 9.976 to
6.090 GiB (38.95%). Post-GC heap remains 54.325 versus 54.479 MiB. The probe
uses 32 KiB allocation sampling including collected objects; these are sampled
cumulative allocations, not simultaneously resident memory. Its elapsed time
rises 68.785 to 109.830 seconds, including broad increases in unchanged paths.
This remains unexplained; do not use this instrumented comparison to claim a
speed improvement or assume the cause is environmental. Normal fresh-pair and
batch timing evidence below is separate. A single post-GC sample is not a leak
bound, and forced GC is confined to the diagnostic harness.

Normal 18-case batch: all games finish with identical trace hashes, turns,
command counts and winners, no rejected commands and complete CPU profiles.
Elapsed time is effectively unchanged, 322.489 versus 322.746 seconds (+0.08%);
CPU 382.408 versus 381.124 seconds (-0.34%). Application is 254.690 versus
255.718 seconds, projection 52.850 versus 51.073 seconds. Eleven games are
faster. Maximum command falls 134.3 to 119.9 ms, but median per-game application
p95 rises 34.1 to 35.0 ms (not pooled). These single desktop runs do not establish
a universal timing improvement.

Maximum sampled heap falls 156.16 to 147.06 MiB (-5.8%). Median per-game peak
heap falls 116.92 to 106.37 MiB (-9.0%), with 13/18 cases lower. Maximum RSS
is essentially unchanged, 324.00 versus 323.99 MiB; median per-game peak RSS
falls 257.69 to 248.17 MiB, with 11/18 lower. Peak sampling and GC timing vary;
this is an observed workload improvement, not a guaranteed memory ceiling.

Fresh sequential normal-profile seed-3109/rotation-0 pair: identical
901-command traces; elapsed 17.246 to 16.142 seconds (-6.4%), application p95
37.1 to 34.8 ms. This pair has higher peaks: heap 110.78 to 117.47 MiB, RSS
267.43 to 289.51 MiB. Thus memory savings are not uniform. Each side has 19
normal complete CPU profiles counting its fresh pair, plus one allocation
probe CPU profile (baseline probe retained in attachment-memory); no partial
or missing profiles.

The remaining sampled allocation classes include behavior construction
(~7.2 GiB), whole-board values (~6.1 GiB) and cloning (~6.1 GiB). They still
warrant separate attribution before larger changes. Rollback of this pass can
restore the three engine queries, owner/controller/leader/active-source scans
and two fleet-aura loops from attachment-memory/after, independently of prior
attachment-query optimizations.


### Card-policy investigation after 300 evidence matches — 2026-11-03

Evidence batch: `.b5-experiments/card-weight-evidence-2026-11-03/` (300 finished
games, 240,951 accepted commands, no rejects; all 300 profiles complete).
Root-cause artifacts: `.b5-experiments/card-policy-investigation-2026-11-03/`:
`findings.json`, diagnostic `replay.mjs`, and eight `replay-*/investigation.json`
reports with raw CPU profiles and memory measurements. Seven distinct training
cases were replayed; one case was rerun with additional replacement probes.
All eight finish with identical original command trace hashes and no rejects.
No runtime, policy, deck, rules or weight changes were made. Held-out seeds
5209/5227 remain untouched. Offline engine checks never enter bot observations;
extra diagnostic work means these timings are not performance benchmarks.

Confirmed correction to the initial review: the collector's source-action
allowlist omits `replace`. Moreover `replace:oldTarget:newCard` places the hand
source in the third segment, unlike most recorded actions. In seed 5101's
home-deck lineup, rotation 2, Alyt Neroon is legally offered at turn 11 and Prime
Minister Refa at turn 18. Both score -20 as unmodeled actions. Their zero recorded
offers were therefore a telemetry gap plus a missing replacement policy, not
proof of unmet requirements. Direct search-to-play entry is another distinction:
Thought Police enters play through Father's search even though normal hand-play
telemetry records no sponsorship. Do not infer card usage solely from gamesUsed
or handSelectedDecisions; distinguish entry routes and subsequent activations.

Administrator Drake is a different case. Father search selects him at score 67,
ahead of Kelsey/Bruder/Reprogrammer at 61, with only one Conspiracy mark. Search
valuation checks printed abilities and price, not his four-mark requirement.
In both seed-5101 rotations of the coalition/Psi/Drakh/Human lineup he stays
unsponsorable; effective marks stay 1-2 in rotation 0 and 1 in rotation 2.
The engine's no-offer behavior is correct. Be Seeing You and The Badge & The
Gloves, which could develop the mark supply, themselves score -20 as unmodeled.
Search needs entry-eligibility context, distinguishing direct play from cards
taken to hand and preserving useful near-term prerequisite planning.

Thought Police is correctly chosen by the search at turn 6 (score 110) and
enters play. However opposition scoring values denial only when a rival is
near victory; it has no term for Thought Police's own permanent-power trigger.
Legal opposition to rivals at power 10/13 scores -10. This confirms the missing
valuation, not that an individual opposition would guarantee a won reward.

Control conflicts: direct probes return zero conflictReward for Attacking
Pawns, Forced Impairment, Sponsor Rebels, Telepathic Scan, Blackmail and Psi
Attack. Replays show legal declarations at -10 and subsequent decline. The
shared reward helper also feeds recruitment, reserve-conflict and support
estimates, so the blind spot propagates beyond declaration. Value removal,
blanking, rebellion, inspection, sustained disable and conditional income
against public context rather than assigning all control cards a flat bonus.

Additional confirmed omissions: Warrior Caste's characterAbilityAuras do not
match the group's supported abilityAura branch; Psi Corps Intelligence,
Personal Protection, The Badge & The Gloves, Be Seeing You and Diplomatic
Advantage fall through at -20. There is no dedicated aftermath scorer. Growth
in Chaos and Servants of Order are valued for sponsorship but not their actual
activations (observed at -20). Model benefits, drawbacks, duplicates, costs and
target selection before weight fitting.

Silver Tongue uses event.abilityTrade with empty generic ops. The generic
reward function values neither its Diplomacy boost nor its costs/penalties,
leaving it at -10. The rare recorded play was also reproduced: seed 5333,
primary lineup, rotation 0, turn 12 selects it at -10 through mandatory fallback
when no pass option is available. That play is not evidence of partial effect
understanding. Conversely Not Meant to Be scored +22 and was played in a
representative seed-5101 game; its low usage alone does not establish a bad
weight. Investigate specific reversal counterfactuals before increasing it.

Recommended order: fix replacement/direct-entry telemetry; make searches
eligibility-aware and add core control/agenda valuation; cover the targeted
group/aftermath/event/activation families; then tune on paired training cases
and validate on held-out seeds. The existing weight layer deliberately returns
all non-positive scores unchanged, so multiplier fitting cannot repair these
negative-score gaps. No strength improvement is claimed until changes are
implemented and evaluated. Full existing test suite was not rerun because this
investigation changes only documentation and offline diagnostic artifacts.


### Telemetry, search prerequisites and control policy — 2026-11-03

Agent 0.29.0; runtime frozen in
`.b5-experiments/card-policy-fixes-2026-11-03/policy-source-final/`.
This pass changes controller preferences and authorized decision metadata, not
card effects, decks or fitted weight multipliers.

Telemetry schema `b5.card-evidence.v2` attributes `replace:old:new` to the new
hand card. It records search offers/selections separately from hand plays,
and `directPlayEntries` distinguishes direct search-to-play entry from a card
acquired into hand. Direct entries count toward gamesUsed; mere acquisitions
do not. New counters remain absent for legacy rows rather than being imputed.
Six telemetry-only replays matched the original command trace hashes exactly.
The repaired records include Alyt Neroon/Prime Minister Refa replacement offers
and Thought Police's direct entry through Father.

Searches now receive chooser-only sponsorship prerequisite previews from the
engine's existing checks, including effective mark requirements. These are
current requirements, not an affordability or entry-method guarantee. No quote
is emitted with concealed in-play sources. Direct-to-play choices retain their
existing authorized eligibility. A mark shortfall reduces acquisition value;
mandatory searches retain the best-ranked candidate even if every score is
negative, while optional searches may still decline.

Control valuation covers Attacking Pawns, Forced Impairment, Sponsor Rebels,
Telepathic Scan, Blackmail and Psi Attack. Declaration and target selection use
shared engine target queries, public assets/hand counts, public defensive
strength, effect margins and costs. Blanking is not valued as printed-ability
removal; Blackmail does not assume its victim selects the best outcome for us.
The removal margin and conditional income margin are exposed for participation
scoring. Hate Crime is deliberately excluded because its additional outcome
cost is not valued here.

Thought Police opposition now values a reachable initiator loss and at least
half of all opposition, using current engine-calculated contributions. It
preserves readiness once the reward is covered or unreachable and prices own
conflict opportunity. Merely preventing a printed reward is not treated as
making the initiator lose. Concealed/multiside states remain unquoted, and a
blanked agenda does not qualify.

Validation: `.test-results/2026-11-03T14-37-13-886Z-full-52688/summary.json` — typecheck, all four deck-library tests and
32,525 Vitest tests in 479 files passed. New regression cases cover
replacement attribution, direct-entry accounting, search privacy/prerequisites,
mandatory negative choices, legal control targeting, unfavorable defense,
unknown/friendly targets and Thought Police loss/share/readiness boundaries.
An older exact-shape search assertion was updated to include the new preview.

Profiled evidence: six matched training cases before/after, plus four held-out
Psi/coalition/Drakh/Human cases on seeds 5209/5227 with rotations 0/2. All 16 games
finished with zero rejects/timeouts and complete CPU profiles. Training seeds
5101/5113 and all three prior lineups/seat orders are retained in `training.json`.
Held-out seeds were evaluated only after policy freezing; they are now consumed
validation cases. Every game ran sequentially, separately from test execution,
with a 2,500-command cap, 180-second wall timeout and profiling enabled.

Same-case training workload: 3,405 → 4,567 commands;
profiled match elapsed 68.7 → 135.3 s;
CPU 84.0 → 158.6 s.
Mean apply-command time 15.67 → 23.25 ms;
maximum 155.1 → 194.0 ms.
Sampled peak heap 122.1 → 148.7 MiB;
RSS 266.6 → 302.4 MiB.
Held-out games used 1,856 commands and peaked at
109.6 MiB heap / 319.8 MiB RSS.
Memory is sampled at start, every 100 commands and finish; these are sampled
process peaks, not retained-heap or allocation measurements. Changed decisions
produce different games, so these numbers are workload evidence, not a speedup
or competitive-strength estimate.

Retained artifacts: `run-info.json`, frozen manifests, configurations,
`telemetry-results/`, `policy-results/`, `held-out-results/`, raw `.cpuprofile`
files, `comparison.json`, `compare.py`, `held-out.mjs`, and validation logs under
`.b5-experiments/card-policy-fixes-2026-11-03/`. An intermediate frozen source
was not evaluated; final evaluation uses `policy-source-final` exclusively.
Remaining work includes replacement scoring and the separately identified
unmodeled group/event/aftermath/activation families before weight tuning.

Observed behavior in the six matched cases: Father selected Kelsey twice instead
of Drake; control declarations rose from 0 to 22 (Attacking Pawns 6, Forced
Impairment 10, Sponsor Rebels 2, Telepathic Scan 2, Psi Attack 2). Blackmail
was covered by regression fixtures but had no observed offer in this sample.
The longest new case ran 37 turns / 1,207 commands / 56.0 s versus 27 turns /
818 commands / 14.6 s. Its CPU samples remain concentrated in engine work,
cloning, participation and attachment/blanking queries. Combined telemetry
ranking and controller decision time was 1.52 s across all six new games,
about 1.1% of their elapsed time. This does not isolate metadata overhead from
the changed boards; an equal-command replay would be needed for that claim.
All 16 raw CPU files were verified to contain samples; hashes and counts are
retained in `profile-verification.json`.


## Replacement, agenda activation and conspiracy development policy (2026-11-03)

Heuristic agent 0.30.0 adds the next policy families without changing card rules,
deck lists or learned weights. Evidence is retained under
`.b5-experiments/replacement-agenda-marks-2026-11-03/`.

- Alyt Neroon and Prime Minister Refa: score automatic own-character replacement
  using the engine's exact influence price, native title/trait qualification for
  the submitted recruitment plan, permanent printed ability improvement, and
  the loss of leadership or current conflict commitments. Retained marks and
  attachments are not counted as fresh gains. Hidden attachments, blocked mark
  transfer and sustained abilities make the quote conservative. Other replacement
  families, optional transfers and foreign replacements remain unmodeled.
- Growth in Chaos: use the native faction-mark amount and derived fleet Military
  change through an existing leader. A short-lived shallow state overlay respects
  leadership caps, damage, fleet modifiers and ignored leadership; it does not
  clone a whole match. Only a reachable conflict reward justifies activation.
- Servants of Order: value a possible acquisition against mark reserves, completed
  agenda-power pairs, submitted deck prerequisites and hand size. Decline an empty
  deck or an expensive mark loss. The preview never reports whether a matching
  hidden card exists, or its position. Mandatory mark payment preserves the ranking
  even if all offered choices have negative scores.
- The Badge & The Gloves and Be Seeing You: quote legal own hosts, actual
  host-specific sponsorship prices/rotating sponsors, and native faction mark
  totals. Value progress toward held and submitted sponsorship/entry prerequisites,
  including Administrator Drake's conspiracy gate. Follow through into host and
  aftermath-target prompts. Be Seeing You's optional income veto is not an
  automatic future-income penalty. Conspiracy gains do not incur elder escalation.
- New previews are withheld when concealed in-play cards could affect them.
  The agent continues to receive only seat observations and public definitions.

Validation:

- Full validation passed: typecheck, 4 deck-library tests and **32,534 Vitest tests**
  across 480 files, with four workers. Authoritative report:
  `.test-results/2026-11-03T15-07-22-050Z-full-57244/summary.json`.
- The three focused policy files passed all 30 tests, including nine new tests for
  native payments/entries/transfers, ignored leadership, unreachable margins,
  mark-power preservation, empty decks, hidden-information boundaries, mark gates,
  and legal target follow-through. An initial validation stopped at a test-only
  phase-name type error; that was corrected before the successful full run.
- Runtime sources stayed unchanged throughout the successful full suite and
  evaluations. `final-source-verification.json` confirms the frozen runtime matches
  the working runtime. `after-source/` was an unused intermediate snapshot.

Reproducible profiled evaluation:

- Baseline: prior 0.29.0 `../card-policy-fixes-2026-11-03/policy-source-final/`.
  All six replay trace hashes match the earlier 0.29.0 results.
- Final policy: `final-source/`. `training.json` replays the same six configurations,
  seeds 5101/5113 and the same rotations. Baseline and final batches ran sequentially.
- Held-out validation: seeds 6209 and 6227, three lineups each, rotations 0 and 2
  respectively; six games in `held-out-results/`, launched by `held-out.mjs`.
- All **18 games** (6 baseline, 6 matched final, 6 held-out final) finished with
  zero rejected commands. All 18 CPU profiles are complete and parseable; no missing
  or partial profiles. Retain `profile-verification.json`, raw `.cpuprofile` files,
  per-game phase timings/resource samples, configs, manifests and `run-info.json`.
- Node v26.11.1, CPU sampling every 10 ms, worker heap limit 1536 MiB. Memory sampled
  at start, every 100 commands and finish. Full validation and final evaluations
  did not overlap.

Matched-six measurements (before → after):

- Commands: 4,567 → 4,525; elapsed: 106.52 → 93.30 s;
  CPU: 127.34 → 113.31 s.
- Apply mean/max: 18.288/136.474 →
  16.264/126.695 ms.
  Projection mean/max: 3.918/22.080 →
  3.353/12.630 ms.
- Peak sampled heap: 147.91 → 150.27 MiB;
  median per-game peak heap: 109.32 → 105.43 MiB.
- Peak sampled RSS: 301.84 → 310.09 MiB;
  median per-game peak RSS: 242.64 → 252.65 MiB.
- Ranking plus deciding totaled 1.109 s,
  about 1.19% of elapsed time.

The held-out six used 4,690 commands, 91.61 s elapsed and
113.41 s CPU; peak sampled heap 126.63 MiB and RSS
334.96 MiB. Maximum apply time was 79.369 ms.

Behavior evidence and limits:

- Matched replays changed Alyt Neroon from zero replacements to two, Prime Minister
  Refa from zero to one, and Be Seeing You from zero aftermath plays to two.
- Held-out games added one Refa replacement, one Badge & Gloves sponsorship and
  two Be Seeing You aftermath plays.
- Neither agenda activated in these twelve final-policy games. Positive activation
  and refusal behavior is verified by the native focused tests, not by a claim of
  naturally occurring match coverage. Administrator Drake was not recruited.
- Policy changes alter trajectories and board workloads: the lower elapsed time
  is **not an isolated optimization speedup**. Sampled memory is not an allocation,
  retained-heap or leak measurement. This small self-play sample establishes legality,
  completion and policy exercise; it does not establish competitive strength.


## Why the agenda activations were not selected (2026-11-03)

The validated policy/telemetry work above was committed as `f026a0e` before this
investigation. No production engine, agent, deck or weight changes were made during
the investigation. The committed version passed the previously recorded full
32,534-test suite, typecheck and four deck-library tests.

Evidence: `.b5-experiments/agenda-activation-investigation-2026-11-03/` contains
`cases.json`, three diagnostic harnesses, `findings.json`, `verification.json`,
observation/decision JSONL, per-game timing/memory results and raw CPU profiles.
It reuses the unchanged `replacement-agenda-marks-2026-11-03/final-source/` runtime.
Each diagnostic batch records the source-manifest and harness hashes. Offline
engine gate diagnostics were never passed to the computer player.

Only four of the twelve prior final-policy games contained either agenda: matched
seeds 5101/5113 and validation seeds 6209/6227 with the primary lineup. The other
eight games had neither card in their recorded card telemetry. We replayed those
four games twice (observation scoring, then leadership details), followed by the
two affected games for native blanking/legality checks. All ten diagnostic runs
finished with zero rejected commands and identical command-trace hashes to their
original matches. All ten raw CPU profiles are complete and parseable.

Growth in Chaos:

- Offered in all 349 recorded action windows. Every offer scored -12, comprising
  zero reachable reward, -7 readiness opportunity and -5 action cost.
- All 349 development previews had empty target lists. There were own fleets in
  play in 233 windows, but no own character was already leading a fleet in any
  recorded window. The preview currently only examines already-led fleets.
- Seeds 5101/5113 never offered a legal leadership action during these windows.
  The engine requires positive Leadership (or the specific teep exception) to
  admit a leader; the policy cannot value using Growth to create Leadership and
  then leading a fleet.
- Seeds 6209/6227 offered 106 leadership options in total. All scored -7.3 with
  zero reachable reward; the sampled Centauri Captain → Second Battle Fleet quote
  had no relevant conflict entries. The policy also does not value preparing a
  leader for a later agenda boost or another later military opportunity.
- This is an incomplete multi-action evaluation, not a missing legal activation.
  It does not prove every declined activation would have been useful. Growth's
  passive marks/power/discounts were still available to the deck.

Servants of Order:

- Present for 325 recorded action windows: 181 legal activation offers and 144
  windows with no activation offer. Native gate checks confirm all 144 unavailable
  windows had blanked agenda text (89 in seed 5101, 55 in seed 5113). They were not
  caused by insufficient influence, prohibited mark purging, or a failed target
  check. The activation was correctly omitted while its text was blanked.
- All 181 offered activations scored below zero, from -58 to -3. None was merely
  a positive activation displaced by a stronger action.
- The hand-size formula `max(0, 40 - 5 * hand size)` valued the search acquisition
  at zero in 143 offers with at least eight cards in hand. It does not distinguish
  a clogged hand from a useful hand or assess the quality of an eligible draw.
- 53 offers received a -45 prerequisite penalty for dropping below the three
  Vorlon marks required by You Are Not Ready. In 35 of those offers, that card was
  not in hand; the submitted deck list alone produced the full penalty.
- 67 offers would lose an agenda power point and received -40 for that loss.
  These are legitimate costs that should remain modeled.
- Even the 61 offers with neither a power loss nor a broken prerequisite stayed
  negative: the acquisition estimate was too small to cover the -8 mark reserve
  and -5 action cost. All legal offers retained at least two marks after payment.

Recommended next work is bounded multi-action development for Growth (boost then
lead, and lead then boost only where a useful military result is reachable), and
context-sensitive Servants acquisition/gate valuation. Weight a held prerequisite
more strongly than an unheld submitted-list possibility, and assess hand utility
rather than treating eight cards as automatically sufficient. Preserve genuine
power/reserve costs and never inspect the actual hidden deck contents. Simply
raising both agenda activation weights would obscure these distinct causes.

Profiling and memory:

- Observation pass: 4 games, 134.30 s elapsed / 155.47 s CPU; peak sampled heap
  155.74 MiB, RSS 344.88 MiB; maximum apply 238.57 ms.
- Leadership-detail pass: 4 games, 74.79 s elapsed / 90.88 s CPU; peak sampled heap
  150.44 MiB, RSS 356.18 MiB; maximum apply 129.01 ms.
- Native gate pass: 2 games, 40.75 s elapsed / 49.03 s CPU; peak sampled heap
  160.82 MiB, RSS 355.45 MiB; maximum apply 130.16 ms.
- Overall peaks were 160.82 MiB heap and 356.18 MiB RSS. Profiling stayed enabled
  at 10 ms CPU sampling; memory sampled at start, every 100 commands and finish.
  Batches ran sequentially. Instrumentation, JSONL writes and offline gate queries
  are included in these timings. The differing pass times are not evidence of an
  optimization or regression, and sampled peaks are not retained-heap/leak tests.


## Agenda planning and contextual search valuation (2026-11-03)

Agent 0.31.0 addresses the investigation above. Base commit: `f026a0e`.
Evidence root: `.b5-experiments/agenda-planning-2026-11-03/`.

Growth in Chaos now has bounded boost-then-lead previews. The engine shares its
existing leadership validator between execution and the preview, evaluates native
derived fleet Military on isolated shallow state overlays, and records the
additional leader rotation/action. It excludes rotated or same-turn-neutralized
leaders, unmodeled Doom rotation damage, forbidden/full fleets, concealed boards
and sequences without a current public military conflict. The scorer only values
a reachable reward or relevant victory denial, and declines when legal leadership
without the boost already achieves the result. Actual target selection and the
later leadership command revalidate the current board. Existing already-led fleet
boosts remain supported; there is no unrestricted future-turn search or guarantee
that intervening opponents cannot disrupt a plan.

Servants of Order now estimates hand utility from accessible recruits, supported
events and plausible rewarded conflicts rather than raw hand size. Copies of the
same definition do not each count as a distinct useful option. It keeps a stronger
penalty for a prerequisite held in hand (-45) than one merely in the submitted
list (-10). Power-pair losses and minimum mark reserves remain costly. Possible
search supply uses public submitted composition minus visible copies; it never
inspects the actual hidden deck or promises a particular draw. This remains a
bounded heuristic, not complete valuation of every hand card or search result.

Validation:

- Full suite passed: **32,538 Vitest tests**, typecheck and four
  deck-library tests. Report: `.test-results/2026-11-03T16-02-21-130Z-full-61036/summary.json`.
- Thirteen replacement/development tests pass, including the added native
  zero-Leadership → boost → lead sequence, declining an unnecessary boost,
  rotated/same-turn-neutralized leader exclusions, snapshot immutability,
  clogged versus useful hands, held prerequisites and exhausted public supply.
- Runtime was frozen in `final-source/` and remained unchanged through the
  final profiled replays and successful full validation. The earlier full-suite
  attempt was interrupted to correct a profiling-discovered construction regression;
  the final suite was rerun from the corrected runtime.
- A completed run caught a stale 100-command diagnostics fixture: profiled seed
  43 first offered fleet tactics at commands 108 (Human) and 120 (Minbari).
  Extending the test to 160 commands preserves both-seat fleet coverage and
  traced/untraced equivalence. All six diagnostics tests and the full rerun pass.
  The diagnostic replay, CPU profile and timing/memory journal are retained as
  `diagnostic-fixture.*`; this test-only adjustment leaves the frozen runtime intact.

Profiling caught a performance trap in the first preview implementation:
`Object.create(this)` used the authoritative engine instance as a prototype.
The unchanged home-lineup control repeatedly took 44.75–46.11 s instead of
26.21–26.90 s. The final query-only peer uses
`Object.assign(Object.create(Engine.prototype), this, { state: preview })`.
It avoids making the live engine an instance prototype. The same control returned
to **26.23 s**, with identical commands. All twelve final policy traces match the
intermediate policy traces, so this construction correction did not change play.
This is consistent with a V8 object-layout/optimization effect; no V8 deoptimization
trace was collected. Timing variation was also present, so no general speedup is claimed.

Final evaluation:

- Six matched cases in `training.json` (5101/5113, original lineups/rotations), plus
  six regression cases using 6209/6227 in `regression-final.mjs`. The latter seeds
  were already consumed in prior validation, not a new untouched holdout set.
- All twelve final-policy games finished with zero rejected commands. All twelve
  profiles are complete. The six baseline profiles, intermediate measurements and
  six alternating before/after checks are also retained, with source manifests.
- Baseline-to-final command traces stayed identical in matched cases [3, 4, 5, 6];
  the primary agenda cases changed as expected. All six baseline replay hashes
  match the earlier 0.30.0 results.
- Growth in Chaos: **2 activations**, versus zero previously. Servants of Order:
  **3 activations in matched games plus 9 in regression games**, versus zero.
  Native tests additionally verify legal boost→lead follow-through and refusal
  counterexamples; self-play activity alone is not a strength estimate.

Matched-six resources (before → final):

- Commands 4,525 → 4,247; elapsed 95.26 →
  83.57 s; CPU 116.11 → 102.97 s.
- Mean/max apply 16.597/135.158 →
  15.514/103.744 ms.
- Peak sampled heap 149.38 → 137.76 MiB;
  peak RSS 306.94 → 284.49 MiB.
- Median per-game peak heap 119.73 → 106.62 MiB;
  median per-game peak RSS 248.47 → 248.61 MiB.

The six final regression games used 5,050 commands, 136.29 s elapsed,
159.83 s CPU, peak sampled heap 135.58 MiB and RSS
324.94 MiB. Across all twelve final games the peaks were
**137.76 MiB heap / 324.94 MiB RSS**.
Raw CPU profiles use 10 ms sampling, worker heap cap 1536 MiB, and memory sampling
at start/every 100 commands/finish. These are sampled peaks, not retained-heap or
allocation measurements. Changed trajectories and timing variability prevent an
isolated whole-game optimization claim. Preserve `comparison.json`,
`profile-verification.json`, `run-info.json`, `paired-check/` and the raw profiles.


## Warrior Caste and Silver Tongue policy (2026-11-03)

Agent 0.32.0, base commit `c0d31ac`. Evidence root:
`.b5-experiments/card-effect-scoring-2026-11-03/`.

This pass implements the first two recommended card-effect targets. The native
engine quotes supported board-wide ability deltas on isolated shallow overlays.
Warrior Caste is evaluated in support through native derived abilities, including
Warrior benefits, Religious/Worker penalties, Leadership effects on fleets,
sponsorship influence, sponsor readiness, unrest and neutralization risk.
Silver Tongue uses native qualifying-character payment and native derived values
for its Diplomacy increase and faction-wide Intrigue/Leadership penalties.
Its temporary bonus requires a public, already committed conflict reward margin
or denial against a near-winning rival; secured/unreachable margins are declined.
Lost margins are penalized. A neutralization risk or unaffordable quote is declined.
Concealed in-play sources withhold both previews. No hidden hands/deck order enter
the scorer; production card effects and turn timing are unchanged.

The scorer is conservative: it does not plan Silver Tongue plus future
participation, predict later opponents' actions, model every unrest consequence,
or value every future use of a caste bonus. Numeric factors are heuristic
preferences, not fitted strength estimates. Psi Corps Intelligence, Personal
Protection and Diplomatic Advantage remain separate effect-scoring work; Drake's
longer development path, complex replacements and Hate Crime also remain open.

Validation:

- Typecheck, four deck-library tests and **32,543 Vitest tests**
  passed. Full report: `.test-results/2026-11-03T16-28-06-899Z-full-56204/summary.json`.
- Five new tests compare previews with actual sponsorship/event execution and
  native payments/ability changes/unrest. They cover favorable and unfavorable
  caste boards, no qualifying recipients, reward crossing, lost Intrigue rewards,
  blocked increases, damage-neutralization risk, already secured rewards,
  snapshot immutability and concealed/deck-order boundaries. The focused run of
  these tests plus the existing ability-trade suite passed 100 tests; an earlier
  focused run with replacement and diagnostics tests passed 24.
- Frozen runtime stayed unchanged through evaluation and full validation.

Evaluation: six matched training cases from the previous pass, then six fresh
cases on seeds 110001/110019 across the same three lineups with rotations 0/2.
All batches ran sequentially with profiling enabled, a 2,500-command cap and
180-second timeout. All six baseline trace hashes reproduce the earlier policy.
All 18 games finished with 0 rejected commands;
18 complete profiles, no missing/partial profiles.

Observed actions:

- Baseline: Warrior Caste: {}; Silver Tongue: {}.
- Matched new policy: Warrior Caste: {}; Silver Tongue: {}.
- Fresh cases: Warrior Caste: {"sponsor": 1}; Silver Tongue: {"play": 3}.

Matched-six resources (baseline → new policy):

- Commands 4,247 → 4,247; elapsed 90.80 → 145.81 s;
  CPU 109.69 → 169.30 s.
- Mean/max apply 16.814/158.501 →
  26.897/215.975 ms.
- Peak sampled heap 141.21 → 159.69 MiB;
  RSS 340.06 → 345.92 MiB.

Fresh-six resources: 4,537 commands, 159.43 s elapsed,
182.25 s CPU; peak sampled heap 133.06 MiB,
RSS 278.12 MiB. Across the twelve new-policy games the peaks
were 159.69 MiB heap /
345.92 MiB RSS.

The six matched command traces are identical between policies. The original
sequential batches nevertheless differ substantially in elapsed time. Four
alternating control replays of the same match preserved the same trace and
finished with no rejects and complete profiles: baseline 47.41 /
46.61 s; new policy 50.83 /
38.92 s. The initial baseline was 24.76 s for this case, confirming
substantial variability even without changing sources. The new preview method
accounted for under one second of inclusive sampled CPU time across the six
matched games (`profile-attribution.json`). These checks do not isolate every
source of variability or prove zero overhead; there is no repeatable whole-game
slowdown attributable to the change in these controls. Retain `paired-check.*`,
the four `paired-*` directories and `paired-comparison.json` alongside the main
18 profiles (22 complete profiles in total).

Timing noise prevents an isolated optimization claim.
Self-play completion and activation coverage do not establish competitive
strength. Memory was sampled at start/every 100 commands/end, not measured as
retained heap or a leak test. CPU sampling interval: 10 ms, worker heap cap:
1536 MiB. Preserve the frozen manifests, configuration, per-game phase timing
and memory samples, raw CPU profiles, `comparison.json`, `profile-verification.json`,
`run-info.json`, `evaluate.mjs`, `compare.py` and validation log.


## Psi Corps Intelligence, Personal Protection and Diplomatic Advantage (2026-11-03)

Agent 0.33.0; base commit `2fd79af` (Warrior Caste/Silver Tongue committed before
this work). Evidence root: `.b5-experiments/inspection-protection-draw-2026-11-03/`.

Psi Corps Intelligence now values repeatable filtering, sponsorship using native
printing-specific quotes, and additional Psi inspection conflicts with credible
public strength and nonempty target decks. It chooses a target, supports current
reward margins, acknowledges inspection and ranks only authorized inspected
identities for the optional bottom choice. It preserves useful own draws and may
bury a valuable rival draw. Empty/single-card decks, redundant groups and poor
public strength discourage investment. Inspection utility remains a bounded
estimate from public definitions/current board, not full future card planning or
an assertion that an opponent will fail to intervene. New inspected-bottom
metadata is chooser-only and validates generation/key/zone/owner against the
original authorized entries. Future hidden draw order is never supplied.

Personal Protection now quotes ready legal own guardians and currently attackable
own characters in public Diplomacy conflicts. Native attack-target checks are
shared with execution, computed once per enemy/conflict before evaluating pairs.
Quotes price native host-specific sponsorship and rotating sponsors, avoiding a
plan that rotates its guardian. The scorer prices guardian capacity/readiness,
character value and current attack capability. It follows sponsor, host and
protected-character choices, withholds quotes on concealed boards, and declines
without demonstrated benefit. This is conservative protection planning, not a
simulation of damage packets, retaliation or opponent intent. Native redirection
rules remain unchanged.

Diplomatic Advantage had an additional rules gap: `owner:362` was enabled through
`aftermath.won`, a generic +1 influence placeholder. It now has a dedicated
`aftermath.diplomatic-advantage` behavior requiring an initiator-won Diplomacy
conflict with margin at least ten, retaining it on the player's ambassador and
allowing two free draws instead of one. It grants no immediate influence.
Free-draw replacement counts use their maximum. Duplicates and Bester never add
to three/four; Bester still mandates two, whereas the aftermath alone offers one
or two. The computer declines redundant investment and extra draws when the hand
is crowded or deck reserves insufficient. The native chosen-count continuation
retains R1 exhaustion handling. Removing/blanking the attachment removes its
benefit. Draw-gain previews are withheld with concealed sources. This changes
card semantics as well as scoring, so before/after trajectories are not a
weight-only experiment. Source interpretation and exact dated R1/R2 locators are
recorded in `docs/card-mechanics.md`.

Telemetry now attributes `declare-inspection:source:generation` to its source.
The baseline is a separate freeze of the previous frozen source with only that
collector allowlist change. Its engine/agent/native catalog remain byte-identical
to 0.32.0, verified in `baseline-telemetry-change.json`; all six command hashes
match the previous results. This avoids comparing omitted declaration counters
with actual zero usage. Regeneration retained the enabled/blocked totals and
changed only Diplomatic Advantage's mapping (timestamp-only churn was omitted).

Validation:

- Typecheck, four deck-library tests and **32,560 Vitest tests**
  passed with 4 workers. Report: `.b5-experiments/inspection-protection-draw-2026-11-03/validation-source/.test-results/2026-11-03T17-26-56-458Z-full-45012/summary.json`.
- Twelve new focused tests cover both inspection printings, native payments,
  self filtering, duplicate burial, useful-card retention, private/stale entry
  boundaries, viable/unviable extra conflicts and support, protection follow-through
  with multiple sponsors, guardian readiness, no-threat/concealed refusals,
  aftermath margin/type/initiator gates, no spurious influence, native extra draws,
  snapshot replay, duplicate/Bester stacking, blanking/removal, one-card selection
  and two-card exhaustion. The focused policy/telemetry run passed 17 tests.
- The permanent-aftermath matrix fixture now supplies the behavior's required
  margin and verifies its actual draw replacement. An earlier full run caught
  its stale one-point-win fixture; the corrected full run passed. Interrupted
  preliminary runs and their logs remain in the evidence directory. `policy-source/`
  was an unused intermediate freeze; evaluation uses `policy-source-isolated/`.
- Concurrent replay/UI changes appeared in the shared workspace. Their automatic
  gzip/SQLite game recorder affected evaluation creation and added contention to
  integration tests; the preliminary four-worker run hit two 60-second test limits.
  All eight tuning tests passed alone in 21.48 s; they also passed in the preliminary
  two-worker run (13.79 s). Assertions and deadlines were unchanged.
- Final validation used `validation-source/`, created from commit `2fd79af` plus
  only the twelve files listed and hashed in `isolated-validation-0.33.0.json`. Installed
  dependencies were copied and workspace package junctions resolve within that
  snapshot. Card images are linked to the unchanged shared image directory; the
  owner SQLite database was copied. Concurrent replay changes were left untouched.
  This isolates the card work and comparisons from the in-progress recorder.
- The frozen runtime stayed unchanged through isolated validation and evaluations;
  all twelve owned working files still match their snapshot hashes. The unused
  `policy-source/` and `policy-source-final/` freezes contain intermediate versions
  and are not evaluated. Final results use `policy-source-isolated/`.

Evaluation: six matched training cases (5101/5113 across the three previous
lineups/rotations), then six fresh cases on seeds 120001/120019 with rotations
0/2 across those lineups. All evaluations ran sequentially, separately from full
validation, with profiling enabled, a 2,500-command cap and 180-second wall limit.
All eighteen games (six baseline plus twelve new policy) finished, with zero
rejected commands and eighteen complete parseable CPU profiles; none missing
or partial.

Observed source actions:

- Baseline: Psi Corps Intelligence: {}; Personal Protection: {}; Diplomatic Advantage: {}.
- Matched new policy: Psi Corps Intelligence: {}; Personal Protection: {"sponsor": 1}; Diplomatic Advantage: {"aftermath": 5}.
- Fresh cases: Psi Corps Intelligence: {}; Personal Protection: {"sponsor": 1}; Diplomatic Advantage: {"aftermath": 5}.

Matched-six resources (baseline → new):

- Commands 4,247 → 4,494; elapsed 103.09 → 113.65 s;
  CPU 123.62 → 136.76 s.
- Mean/max apply 19.073/142.479 →
  19.841/134.607 ms.
- Peak sampled heap 135.33 → 161.85 MiB;
  RSS 324.75 → 374.71 MiB.

Fresh-six resources: 4,870 commands, 119.79 s elapsed,
144.58 s CPU, peak sampled heap 154.26 MiB /
RSS 301.79 MiB. Across all twelve new-policy games the peaks were
161.85 MiB heap /
374.71 MiB RSS.

Changed trajectories, the Diplomatic Advantage rules correction and observed
timing variability prevent an isolated optimization or competitive-strength
claim. Memory is sampled at start/every 100 commands/end, not retained heap or
allocation/leak measurement. Raw CPU profiles use 10 ms sampling; worker heap cap
1536 MiB. Preserve frozen manifests, CPU profiles, per-game phase/resource samples,
configuration, `evaluate.mjs`, `compare.py`, `comparison.json`,
`profile-verification.json`, `run-info.json`, source-change record and validation logs.


## Contextual PCI follow-up and final card policy (2026-11-03)

Final agent **0.33.1**, on the same base commit `2fd79af`. This section supersedes
the initial policy's PCI scoring and final-resource/validation conclusions above;
the original 0.33.0 results remain retained unchanged.

The initial twelve 0.33.0 policy games exercised Personal Protection and
Diplomatic Advantage but selected no Psi Corps Intelligence. A profiled diagnostic
replay of the matched coalition/Psi/Drakh/Human case reproduced its command hash
exactly, with no rejects. It recorded 12 legal PCI sponsorship offers
at hand sizes 10-18. All were negative; the first was
-12.8, with zero repeatable-filtering value because hand size
exceeded eight. Costs were quoted correctly; raw size was suppressing the benefit
of replacing poor future draws despite a clogged hand. The old separate Psi-plan
estimate was also capped below the investment's opportunity cost. Retain
`pci-probe.mjs`, `pci-probe.json`, `pci-probe-provenance.json` and its complete CPU
profile. Diagnostic overhead is not a timing benchmark.

PCI now shares the existing usable-hand estimate with Servants of Order:
affordable/legal distinct recruits, supported conflicts with ready ability and
supported useful events, preserving the mark-payment exclusions for Servants.
Copies of an unusable card do not masquerade as many useful options. PCI prices
filtering by these options rather than hand length, and uses the same credible
public Psi-inspection estimate for its separate declaration plan. Empty/single
own decks still decline activation; a developed useful hand discourages investing
in filtering when no credible Psi conflict is available. These are bounded
heuristic preferences, not complete card-quality or future-turn forecasts.

The 27-test focused run passed, including two new tests distinguishing a large
clogged hand from several usable recruits. Existing replacement, agenda, mark
payment and Servants tests retain their results after extracting the shared
utility helper. Final full isolated validation passed **32,562 tests
in 482 files**, plus typecheck and four deck-library tests.
Report: `.b5-experiments/inspection-protection-draw-2026-11-03/validation-source/.test-results/2026-11-03T17-53-13-396Z-full-33948/summary.json`. The validated snapshot and owned-file hashes are in
`isolated-validation.json`; both the snapshot and working owned files match the
final frozen source. Concurrent replay/UI changes remain excluded and untouched.

Final measurement: reuse the unchanged six profiled 0.32.0 baseline replays,
then run six matched 0.33.1 games in `contextual-results/` and six fresh validation
games in `contextual-fresh-results/`, on previously untouched seeds 130001/130019
across the same three lineups and rotations 0/2. Seeds 120001/120019 were consumed
during the initial 0.33.0 check and are not described as held out for the follow-up.
Sources/configuration are frozen in `policy-source-contextual/` and
`evaluate-contextual.mjs`. All twelve final games finished, with zero rejected
commands and twelve complete profiles. No profiles are missing or partial. All
31 retained initial/final/diagnostic CPU profiles parse and contain samples;
`all-profile-verification.json` records their hashes.

Final observed actions:

- Matched: Psi Corps Intelligence: {"sponsor": 1, "activate": 1}; Personal Protection: {"sponsor": 1}; Diplomatic Advantage: {"aftermath": 5}.
- Fresh: Psi Corps Intelligence: {}; Personal Protection: {"sponsor": 4}; Diplomatic Advantage: {"aftermath": 8}.

Matched-six resources (baseline 0.32.0 → final 0.33.1):

- Commands 4,247 → 4,512; elapsed 103.09 → 174.31 s;
  CPU 123.62 → 205.66 s.
- Mean/max apply 19.073/142.479 →
  29.972/267.685 ms.
- Peak sampled heap 135.33 → 118.93 MiB;
  RSS 324.75 → 313.21 MiB.

Fresh-six: 6,189 commands, 255.26 s elapsed,
288.33 s CPU; peak sampled heap 157.18 MiB /
RSS 329.04 MiB. Across the twelve final-policy games the peaks were
**157.18 MiB heap /
329.04 MiB RSS**.

These measurements exclude the concurrently developed gzip/SQLite recorder, using
identical recording-free harnesses for both versions. Changed decisions, boards
and Diplomatic Advantage's corrected semantics preclude a pure optimization or
competitive-strength claim. Memory is sampled at start/every 100 commands/end,
not retained heap or an allocation/leak measurement. CPU sampling is 10 ms and
worker heap cap 1536 MiB; all evaluation batches ran sequentially, apart from
validation. Final comparison/provenance: `comparison-contextual.json`,
`profile-verification-contextual.json`, `run-info-contextual.json` and the raw
per-game phase/resource samples and CPU files. Other replacement/control families
and broader future-turn/guardian/aftermath setup planning remain separate work.


## Held-aftermath setup planning and placeholder audit (2026-11-03)

Agent **0.34.0** adds private native planning quotes for a held Diplomatic
Advantage. Quotes require a legal own diplomacy conflict and legal own target,
use current public strength and legal participation, and do not reveal the plan
to other seats. The policy pursues a ten-point margin only when the currently
available roster can reach it; it stops at the threshold, discounts the payoff
below the conflict's own reward and prices optional development/rotation costs.
It declines redundant Bester/duplicate draw replacements, exhausted decks,
concealed board effects, invalid targets and unaffordable or overpriced boosts.
It remains a bounded heuristic: future recruits, opponent responses and hidden
resolution effects are not forecast.

The generic enabled-aftermath audit found three false implementations:
**A Better Place**, **All Alone In the Night**, and **Pundits** all used a
`+1 influence` template absent from their printing. They are now **blocked**;
no default deck contains them. The broad outcome-word and identity-only mapping
fallbacks were removed, and unmapped aftermaths cannot bypass readiness through
identity-only enabling. The catalog now has 1219 enabled, 497 blocked and 13
overlay cards. Implementing their reversal, participant damage and Media/outcome
mechanics remains separate work. Raw text and artwork are preserved.

The first full run exposed one test using Pundits as a generic Lost aftermath.
That Fate Favors policy test now uses an explicit synthetic Lost fixture, keeping
its legality/reversal assertions without claiming Pundits is implemented.
The corrected final full gate passed **32,567 tests / 484 files**, plus typecheck
and all four deck-library tests. Focused acceptance passed 47 tests; the corrected
policy file passed all 46 cases. An initial focused retry hit sandbox TEMP rename
permissions before collecting tests; the workspace-TEMP rerun passed.
Validation: `.b5-experiments\aftermath-setup-audit-2026-11-03\validation-source\.test-results\2026-11-03T18-45-00-583Z-full-2872\summary.json`.

Evaluation ran sequentially after validation, using immutable recorder-free
sources: six reruns of 0.33.1, six matched 0.34.0 cases (5101/5113, three lineups),
and six fresh 0.34.0 cases (140001/140019, three lineups). All 18 finished with
**zero rejected commands**, complete raw CPU profiles, phase timing and memory
samples. Baseline reruns reproduced all six prior command trace hashes. Sources
exclude concurrently edited replay/UI/SQLite-recording code; shared workspace
changes were preserved. This validates the card-policy snapshot, not those
concurrent features.

Matched baseline: 4512 commands, 182.51s elapsed,
141.53 MiB maximum sampled heap,
311.07 MiB maximum sampled RSS.
Matched new policy: 4518 commands, 194.25s elapsed,
149.83 MiB heap, 313.13 MiB RSS.
Fresh new policy: 5207 commands, 212.46s elapsed,
129.74 MiB heap, 314.65 MiB RSS.
Memory values are sampled per-process peaks, not retained-heap/leak measurements.
Changed decisions can change game length; these totals are not a speed or playing
strength claim. Inspect `comparison.json` for per-phase timings and card actions.

Diplomatic Advantage baseline actions: {"aftermath": 5}.
Matched new actions: {"aftermath": 7}.
Fresh actions: {"aftermath": 7}.
The focused native command-path test specifically proves setup participation,
actual ten-point scoring and legal aftermath play; natural match counts alone do
not isolate that causal path.

Evidence directory: `.b5-experiments/aftermath-setup-audit-2026-11-03/`.
Retain audit-before/default-deck audit JSON, owned-file hashes, validation logs,
frozen-run manifest, training/config JSON, raw match JSON and all 18 `.cpuprofile`
files; `profile-verification.json` checks profile samples and SHA-256 hashes.


## Three aftermath implementations (2026-11-03)

Agent **0.35.0** implements and re-enables A Better Place (`owner:2`),
All Alone In the Night (`owner:58`), and Pundits (`owner:1169`) under dedicated,
exact-text guarded behaviors in `published-original-v1`. The false generic income
mapping stays removed. Catalog counts are 1222 enabled / 494 blocked / 13 overlay.
See `docs/card-mechanics.md` for the source-backed worksheet and execution rules.

A Better Place pays a current Limited/Unique Inner Circle participant teep,
removes and bans its personality, reverses direct conflict receipts and preserves
independent aftermath/homeworld gains and the actual win. Irreversible printed
conflict effects (including shuffle/private inspection) prevent partial undo.
Direct conflict discards now use the native reversible-zone-change descriptor.
All Alone uses deduplicated surviving support/opposition roles, each current
controller's Unrest, native damage protection and secondary neutralization.
Pundits accepts printed Media cards of any type, pays native rotations and
influence surcharges, and distinguishes one-to-three rotations from four-plus.
The aftermath-only win/margin context feeds eligibility, targets and effects,
without awarding the failed conflict reward or rewriting win history.

The bot receives private native quotes rather than privileged state. It weighs
actual influence/damage receipts, friendly collateral, sacrificed teep value,
rotation/influence costs and newly legal held followups; one Media can unlock an
ordinary Won aftermath while four can unlock a held ten-point payoff. It declines
unprofitable or unmodeled plans. Hidden future draws/responses remain unmodeled.

The three cards passed their dedicated five-layer matrix and focused regressions.
The first full run identified missing public-state field classifications; the
schema now preserves aftermath outcomes, their reversal receipts and the typed
EffectOp payload. Its new reconstruction round-trip test passes. Final full gate:
**32,674 tests / 486 files**, zero failures,
plus typecheck and the four deck-library tests. This is an isolated card-policy
snapshot, excluding concurrent replay/UI/SQLite-recording edits; those shared
workspace changes were preserved. Validation summary: `.b5-experiments\aftermath-three-2026-11-03\validation-source\.test-results\2026-11-03T19-44-26-802Z-full-2456\summary.json`.

Evaluation ran after validation in sequential batches with profiling enabled:
six 0.34.0 baseline reruns, six matched 0.35.0 games (5101/5113 across three
lineups), six fresh 0.35.0 games (150001/150019), and twelve seeded targeted
card scenarios (four seeds per card). Every normal game finished with zero
rejected commands and a complete raw CPU profile. The baseline reproduced all
six prior command hashes; 1/6 new matched command traces were unchanged.

Matched baseline: 4518 commands, 114.35s,
peak sampled heap 164.88 MiB / RSS 314.34 MiB.
Matched new: 4518 commands, 148.64s,
heap 147.98 MiB / RSS 302.71 MiB.
Fresh new: 4372 commands, 106.56s,
heap 152.40 MiB / RSS 305.82 MiB.
Across the twelve new-policy full games, sampled peaks were
**152.40 MiB heap / 305.82 MiB RSS**. These are sampled process peaks,
not retained-heap or leak measurements; timing is descriptive, not a strength
or universal speed claim.

Default decks do not contain the three new cards. The separate targeted script
therefore creates seeded public board fixtures after native setup and uses real
seat projections, heuristic choices and authoritative commands to play each
card. All twelve scenarios settled the asserted sacrifice/reversal, collateral
or four-Media result, with zero rejects across 116 accepted setup/play
commands and three complete CPU profiles. These are fixed scenarios, not full
matches or a win-rate study. They retain seed, command hash, source/script hashes,
phase timings, slow commands and memory. Normal-game and targeted timings are
kept separate.

The matched batch elapsed total was 30% higher in the new version despite nearly
identical command counts and lower memory peaks; unchanged phases such as
projection and ranking also moved with that increase. A counterbalanced
new/old/old/new profiled replay of training case 2 did **not** reproduce a large
slowdown: mean old 11.825s versus mean new 11.853s
(+0.23%). All four ran 634 commands, zero rejects, and
identical normalized semantic command traces. Raw command hashes can differ
because ledger-generated IDs shift. This diagnostic normalizes instance,
conflict, event and operation references and omits command/version/decision IDs;
it retains full traces and is instrumented, so its timing is kept separate from
the untouched batch. It supports temporal variability in the initial result,
not a general performance-equivalence claim across every game. See
`balanced-results/` and `balanced-comparison.json`. All four CPU profiles and
memory measurements are retained, bringing final complete profiles to **25**.

A diagnostic launch failed before measurement because sandbox TEMP
was not writable; `targeted.log` is retained. The workspace-TEMP rerun produced
the complete final diagnostic profiles.

Retain `.b5-experiments/aftermath-three-2026-11-03/`: validation logs/summaries,
owned-file hashes, intermediate immutable snapshots plus the final validated source, final frozen manifest, match configs/results, all 25 raw
CPU profiles, `comparison.json`, `all-profile-verification.json`, `run-info.json`
and `targeted-results/config.json`. No missing/partial final profiles.


## Investigation of the reported 30% slowdown (2026-11-03)

Committed card implementation: **`93ed3b6`**, *Implement aftermath mechanics and
contextual computer card play*. Concurrent replay/UI/SQLite-recording work was
excluded from this commit and experiment. No engine/policy change was needed
following the investigation; this section records the evidence.

The original all-old-then-all-new six-game batches took 114.355s / 148.642s
(+30.0%). The earlier instrumented single-case replay was insufficient to settle
all six cases. The follow-up used the same immutable 0.34.0 and committed 0.35.0
sources, same dependencies, seeds, lineups and rotations. Each case ran twice per
version in old/new/new/old or new/old/old/new order, alternating the starting
version across cases. Fresh processes used the original recorder-free worker,
2500-command cap, 180-second timeout, 1536 MiB heap cap and profiling at 10 ms.
No diagnostic trace wrapper or tests overlapped these 24 games. System counters
were sampled during the comparison; monitoring was constant for both versions.

All **24 games finished**, with **18,072 accepted commands**, zero rejects and
24 complete raw CPU profiles. Every run reproduced its own version's prior raw
command hash. Turn count, winners and per-card offered/selected/action telemetry
also matched between versions for every case. That signature comparison does not
claim full cross-version state identity; new ledger receipts can shift instance
and decision IDs. The earlier instrumented case additionally retained identical
normalized semantic command sequences.

Twelve old games totalled **185.904s** versus twelve new games
**187.508s** (**+0.86%**).
CPU totals were 226.935s / 229.326s
(+1.05%). Median per-case elapsed ratio
was +1.28%, with case means ranging
-0.86% to +2.65%:

- Case 1 (seed 5101, rotation 0): 22.747s old / 22.552s new (-0.86%).
- Case 2 (seed 5113, rotation 0): 11.406s old / 11.616s new (+1.84%).
- Case 3 (seed 5101, rotation 0): 7.749s old / 7.848s new (+1.27%).
- Case 4 (seed 5101, rotation 2): 26.801s old / 27.143s new (+1.28%).
- Case 5 (seed 5101, rotation 0): 12.911s old / 13.253s new (+2.65%).
- Case 6 (seed 5101, rotation 2): 11.338s old / 11.343s new (+0.04%).

The historical 30% increase **did not reproduce**. In particular, the new
version's approximately 51-second historical case 4 now averaged
27.143s, against
26.801s for the old source. The original
batch has no system-load log, so the exact historical cause cannot be identified.
The controlled results support timing drift/batch ordering as the explanation,
rather than a reproducible 30% regression from the card implementation. They do
not establish zero overhead for every possible card/board or platform.

Sampled process memory increased modestly in this comparison. Old/new maximum
heap: **140.34 / 150.46 MiB**; median per-game peak:
115.11 / 117.78 MiB. Old/new maximum RSS:
**301.59 / 305.31 MiB**; median per-game peak:
252.96 / 257.67 MiB. These start/every-100-
commands/end samples are not retained-heap or allocation/leak measurements.
The system monitor retained 59 samples: median overall CPU
load 16%, range
0–36%, and at least
32.59 GiB available physical memory.
Reported clock counters are nominal OS values, not per-core turbo measurements.
No other processes were stopped or adjusted.

Command application still accounts for 79.0% of measured new-game elapsed time,
and projection 16.3%; telemetry ranking plus decisions are 1.3%. Mean apply time
was 16.256 / 16.387ms;
mean projection 3.321 /
3.356ms. Maximum observed apply time was
137.514 / 129.414ms.
Raw self samples remain concentrated in established engine/derived-value code,
with approximately 9.4% in cloning and 6.4% in named attachment functions in the
new version. New aftermath helpers did not appear as independent sampled
hotspots; inlining and 10 ms sampling mean this is not proof of zero cost.
Per-game p95 values are retained separately; they were not averaged into a
purported pooled percentile.

Fresh committed-source validation after profiling passed **32,674
tests / 486 files**, plus typecheck and all four deck-library
tests. The 23 changed runtime/data files were byte-checked against `93ed3b6`.
Validation ran in the isolated card-code snapshot, excluding the unrelated
uncommitted replay work. Summary: `.b5-experiments\aftermath-three-2026-11-03\validation-source\.test-results\2026-11-03T20-10-05-524Z-full-56688\summary.json`.

Retain `.b5-experiments/aftermath-slowdown-2026-11-03/`: immutable source paths and
manifest hashes, `evaluate.mjs`, run order/configuration, all match JSON and 24
raw `.cpuprofile` files, `comparison.json` (profile hashes, case/phase/memory
metrics and sampled hotspots), system/monitor logs, validation log/proof and
`run-info.json`. No final profiles are missing or partial. No speculative rules
or cloning rewrite was made to chase the historical timing difference.


## Hate Crime and complex replacement scoring — 3 November 2026

Agent **0.36.0** now prices native Hate Crime Babylon 5 losses at five-point
thresholds, supporting-character removal at ten, protection against Babylon loss,
own Babylon-dependent power losses, useful target selection and opposition.
Blanked text and departed targets do not receive fictitious removal rewards.
Complex replacement planning runs native effects on redacted independent worlds,
including optional mark/attachment or aftermath transfers and foreign recipients.
It can drop Doom or harmful aftermaths while retaining useful marks; buying John
Sheridan for an opponent is not treated as stealing control. Planning is bounded
to sixteen candidate transfer plans; human choices remain unrestricted.

Unmodeled entry purges (Coplann and Prime Minister Mollari), Zathras returns/entry
transfers, private searches and concealed board effects remain conservative.
These changes are immediate scoring improvements, not exhaustive subset search,
future-response prediction or evidence of an improved win rate.

Profiling caught a real regression in the first implementation: matched case 4
rose from 28.374s to 41.788s. An instrumented replay found 65 Shai Alyt Neroon and
52 Councilor Na'Far quotes, all failing on an unreviewed reversal-receipt field.
Native receipt writing already included public `uncontrolledGlobal` and
`isaEnhancementRelay`; the model Pick and reviewed reconstruction descriptor now
include them. Unknown fields still fail closed. Private-reference matching now
uses export-local escaped literals with the identical exact/colon-adjacent
redaction policy, rather than scanning every secret for every scalar. Privacy
regressions exercise overlapping references, regex metacharacters, backslashes,
Unicode and indistinguishable private worlds. The last replacement branch consumes
its isolated public base, avoiding one redundant world clone per quote; public
card definitions are read without cloning the whole catalog.

The intermediate two-old/two-new counterbalanced case-4 pilot averaged
28.298s / 29.272s, with 1,066 / 1,082 commands. Both replacements were now chosen
once rather than repeatedly failing. The diagnostic wrapper deliberately performs
duplicate reconstruction and its timings are not treated as a benchmark.

Final evidence is under `.b5-experiments/hate-crime-replacements-2026-11-03/`.
Baseline is the immutable 0.35.0 `policy-source-final-v2` from the preceding
experiment; candidate is `release-source`, based on `93ed3b6` plus this change.
Recording-free frozen harnesses exclude unrelated replay/recording edits.
Windows / Node v26.11.1 / Intel i7-12700KF, 20 logical CPUs; fresh workers, 1,536 MiB
heap limit, 10 ms CPU sampling, 2,500-command and 180-second bounds. Six matched
cases use seeds 5101/5113, three four-player lineups and rotations 0/2. Old/new
order alternates per case. Six additional cases repeat seeds 170001/170019,
introduced during this work, on the final build. No test suite or other evaluation
batch overlaps the final timing runs. Profiles include phase timings, slow
commands, environment and sampled heap/RSS; source manifests, seeds, order,
configuration and raw CPU profiles are retained.

- Six old / six new games: **98.232s / 98.730s** total
  match elapsed (**+0.51%**); CPU **119.296s /
  120.016s** (**+0.60%**). Median paired elapsed change:
  -0.55%. This sample does not establish zero overhead.
- Old / new commands: **4,518 / 4,533**. Four matched cases retain
  identical command trace hashes. Cases 3/4 intentionally change choices; all six
  retain the same winner. Performance is therefore gameplay-inclusive, not a
  strictly identical replay-cost comparison.
- Matched sampled maximum heap: **140.28 / 157.35 MiB**;
  median per-game peak **106.60 / 111.50 MiB**.
  Maximum RSS **305.89 / 303.07 MiB**; median per-game peak
  **249.24 / 251.66 MiB**. Heap high-water usage grew;
  removing a clone does not guarantee a lower sampled peak under V8 collection.
- Six additional new games: **5,454 commands**, 136.346s elapsed,
  161.670s CPU, maximum sampled heap **167.10 MiB** and RSS
  **328.21 MiB**. They have different workloads from the matched baseline.
- All **18 games finished**, **14,505 commands**, **zero rejections**, all 18 CPU
  profiles complete. Nine separately profiled native scenario bundles cover
  **36 scenarios / 344 commands**, zero rejections and nine complete profiles.
  These exercise both Hate Crime thresholds, own-power loss, optional transfers,
  multi-attachment discard-order resumes, foreign gifts/beneficial replacements,
  foreign mark disposal and both entry-purge guards.

Match memory is sampled at start, every 100 commands and finish; targeted fixtures
also sample commands and menu preparation. These are sampled process high-water
values, not retained-heap/leak measurements. Renderer/GPU and user input latency
are outside this offline workload. The final system monitor retained
54 samples: median CPU load 9%, range
0–34%, and at least
33.95 GiB available physical memory. Per-game percentiles
remain in profile JSON and are not averaged into a purported pooled percentile.

Final isolated validation passed **32,704 tests / 489 files**, plus typecheck and
all four deck-library tests. It includes native quote/state comparisons, legality,
hidden-state independence, restart equivalence, bounded choices and public receipt
reconstruction. Summary: `validation-source/.test-results/2026-11-03T21-24-51-796Z-full-22248/summary.json`.
A final focused run also passed after normalizing two changed CRLF lines to LF;
`reviewed-source-proof.json` verifies that final source text is otherwise identical
to the tested and profiled sources. Frozen manifests remain unchanged.

Retain `release-results/`, `release-targeted-results/`, `comparison-release.json`,
`release-run-info.json`, `release-source-proof.json`, `reviewed-source-proof.json`,
`release-system-samples.jsonl`, evaluation/target scripts, source manifests and
validation logs. Final profiles have no missing or partial results. Two earlier
targeted-harness attempts stopped at a public discard-order continuation before
finishing a profile; their missing final profiles are explicitly recorded in the
failure metadata. The harness was fixed, a native continuation regression added,
and all 36 final scenarios completed. Earlier slow/diagnostic/pilot artifacts are
preserved separately. Rollback can be limited to these scoring, reconstruction,
API/schema and regression changes; deck/card data and authoritative card effects
were not altered.


## Entry-purge and Zathras replacement follow-ups — 3 November 2026

Committed the preceding Hate Crime/replacement work as **a50ae10**. Agent
**0.37.0** continues with Coplann's chosen Vorlon purge, Prime Minister Mollari's
faction-wide Shadow treatment and collateral removals, and Zathras paid returns
and optional Destiny transfers. Declaration plans include supported follow-ups;
fresh chooser-only quotes re-evaluate actual continuation windows. Additional
influence costs are measured through native handlers, including temporary
payments. Returned cards benefit their owner, and removed public assets are priced
alongside native power, abilities and marks. Donor and recipient bonuses can make
a Destiny transfer useful or harmful.

The planner operates on independently reconstructed public worlds. It keeps a
synthetic pending boundary to prevent advancing actions/rounds, uses native
continuation handlers and reconciliation, and enumerates at most sixteen outcomes
with eight successive follow-ups and sixty-four reconciliation visits per
follow-up exploration. Quotas divide coverage between alternatives. States are
created on demand and the final branch consumes its isolated base. Human option
counts are unchanged. Speculative engines cannot auto-resolve unsupported forced
choices, inspect unknown decks or read opposing hands. Unsupported branches
receive no positive modeled result; private searches remain outside this planner.
No authoritative card-effect, deck, card-data or native turn-timing change was made.

`heuristic-replacement-followups.test.ts` adds sixteen tests: native purge and
payment outcomes, collateral removal, paid/declined/foreign returns, Family
Zathras discard, unaffordability, temporary payments, beneficial/harmful transfers,
stale returns, donor choice, restart equivalence, hidden-state independence,
chooser-only metadata, speculative capability boundaries and branch limits.
The previous two entry-purge deferral tests now expect native settlement.

Final isolated validation passed **32,720 tests / 490 files**, plus typecheck and
all four deck-library tests. Summary:
`validation-source/.test-results/2026-11-03T21-57-55-906Z-full-55072/summary.json`.
`source-proof.json` verifies exact root/test/profile-source bytes. The isolated
snapshot excludes unrelated replay/recording work. The new continuation work is
left for review after the requested initial commit.

Evidence is under `.b5-experiments/replacement-followups-2026-11-03/`. Baseline is
the immutable preceding 0.36.0 `release-source`; candidate is `policy-source`.
Both preserve frozen manifests and installed runtime dependencies. Windows / Node
v26.11.1 / Intel i7-12700KF, twenty logical CPUs; fresh workers, 1,536 MiB heap
limit, 10 ms CPU sampling, 2,500-command and 180-second bounds. Six matched cases
reuse seeds 5101/5113, three four-player lineups and rotations 0/2; old/new run
order alternates. Six additional candidate games use new seeds 180001/180019.
Timing runs are sequential and do not overlap tests or other evaluation batches.

- Matched old / new elapsed: **171.370s / 167.046s**
  (**-2.52%**); CPU **193.516s /
  189.938s** (**-1.85%**). Median paired elapsed change:
  **-1.09%**. All six retain identical command trace
  hashes, winners and **4,533 commands per build**. These unchanged ordinary
  games check regression cost; they do not demonstrate stronger follow-up play.
- Matched maximum sampled heap **143.78 / 120.32 MiB**;
  median per-game peak **119.65 / 109.83 MiB**.
  Maximum RSS **300.62 / 284.34 MiB**; median per-game peak
  **258.35 / 251.92 MiB**.
- Six additional games: **4,583 commands**, 176.712s elapsed,
  198.875s CPU; maximum sampled heap **120.79 MiB**, RSS
  **283.48 MiB**. These have different workloads from the matched baseline.
- All **18 games finished**, **13,649 commands**, **zero rejections** and
  eighteen complete CPU profiles. Eight profiled fixture bundles add **32
  scenarios / 320 commands**, zero rejections and eight complete profiles.
  Fixture entry actions are forced native replacements to reach the intended
  windows; the bot controls all subsequent choices. Their source/configuration
  labels make this separate from ordinary match evidence.

Absolute times for both builds were slower than in the preceding experiment.
The final monitor records 81 system samples, median CPU load
23%, range 4–56%, with at least
33.46 GiB available physical memory. The interleaved comparison
supports no substantial ordinary-match slowdown in this sample. The small measured
reduction is within observed run/environment variation and is not presented as a
new optimization or a win-rate improvement. Per-game percentiles and slow-command
contexts remain in the profiles; they are not averaged into pooled percentiles.

Memory is sampled at start, every hundred match commands and finish, and at fixture
commands/menu preparation. These are sampled process high-water figures rather
than retained-heap/leak measurements. Renderer/GPU and input latency were not
measured. Fixture bundles reach roughly 124.59 MiB heap / 322.73 MiB RSS in their
shared process; that workload differs from the ordinary match workers.

Retain `match-results/`, `targeted-results/`, `comparison.json`, `run-info.json`,
`source-proof.json`, `system-samples.jsonl`, all CPU profiles, evaluation scripts,
configuration, seeds, source manifests and validation logs. All final profiles
are complete; none are missing or partial. Rollback is limited to this follow-up
scoring/API/regression change, preserving the preceding a50ae10 implementation.


## Group/enhancement and Recalled to Service scoring — 2026-11-04

Agent **0.38.0**, based on **75fc9d3**, adds native public scoring for Commercial
Telepaths, Secret Police, Security Detail, Espers, Covert Allies, Power Posturing
and Recalled to Service. Half-Psi groups use native eligible receivers, ceiling,
exclusivity, sustained benefits, sponsorship payments and lost sponsor readiness.
Snapshot enhancements use native attachment entry calculations, including the
opposite-enhancement exclusion. Espers prices its Drakh aura and non-Drakh Ready
collateral. Security Detail prices both sides' participant Weapons, Irrevocable,
current margins and return-damage exposure; a sponsor cannot remain a prospective
attacker after rotating. Recovery prices current ordinary recruitment eligibility,
actual sponsorship discounts, both costs and adequate held alternatives.

The scoring is deliberately bounded: concealed boards get no positive speculative
support estimate; Weapon exposure does not forecast reactions or full combat;
replacement-only recruits and hypothetical future private searches are declined.
These patterns cover the six identified support cards, not every possible group
or enhancement. Native Ready-damage and participant-Weapon enumeration were
extracted unchanged into shared helpers. Authoritative card rules were not changed.

The isolated scoring snapshot passed **32,746 tests / 492 files**, typechecking
and **4 deck-library tests**. Its 26 new regressions cover positive native actions,
friendly collateral, zero-Psi and duplicate receivers, snapshots/restart, hidden
state independence, personality/Unique/mark restrictions, held alternatives,
combined affordability and actual recovery/recruitment payments. The final gate
is `validation-final.log` and `validation-source/.test-results/2026-11-04T06-15-28-012Z-full-60024/summary.json`.
An initial fixture type error and the interrupted pre-payment-refinement validation
are retained separately and are superseded by that passing final gate.

Evidence: `.b5-experiments/group-recovery-2026-11-03/`. `release-source/` is the
immutable profiled source; `policy-source/` is a superseded pre-payment-refinement
snapshot and was not used for final profiling. The validation copy starts from the
previous isolated checkout and overlays only these runtime changes and tests,
excluding unrelated replay/UI development in the shared checkout. `source-proof.json`
checks the five changed source/test files and the three frozen runtime package
aliases. Runtime manifests, scripts, configurations and hashes are retained.

Workload: Node **v26.11.1**, Intel Core i7-12700KF, 10 ms CPU sampling, fresh match
workers with 1,536 MiB heap limits, 2,500-command/180-second safety limits. Six
interleaved baseline/new pairs retain seeds **5101/5113**, three four-player
lineups and the previous rotations. Six additional games use **190001/190019**.
Timing runs were sequential and began after validation completed.

- Baseline six: **4,533 commands**, **92.176 s** elapsed / **111.841 s** CPU.
- New matched six: **4,643 commands**, **99.791 s** elapsed / **121.421 s** CPU:
  **8.26%** more elapsed time, **8.57%** more CPU and **2.43%** more commands.
  Three traces changed, including two winners; three unchanged traces total
  **41.095 → 41.087 s** (approximately flat). Changed boards and choices mean the
  aggregate difference is not a clean measurement of scoring overhead or strength.
- Matched median sampled peak heap **115.05 → 111.58 MiB**, RSS
  **262.38 → 252.98 MiB**. Maxima increased: heap **126.69 → 149.48 MiB**,
  RSS **277.32 → 299.15 MiB**. The maximum sampled memory increase remains visible
  despite lower medians. These are fresh-process sampled high-water values, not
  retained-heap/leak measurements. Maximum command **144.33 → 136.47 ms**.
- Fresh six: **5,417 commands**, **127.589 s** elapsed / **150.906 s** CPU;
  median/max heap **107.92/129.71 MiB**, RSS **266.86/281.31 MiB**.
- All **18 games finished**, **14,593 commands**, **zero rejections**, with
  eighteen complete CPU profiles. New-policy hand telemetry records zero
  unmodeled offers for these seven cards. Commercial Telepaths was sponsored and
  activated five times, Secret Police sponsored twice/activated once, Espers
  sponsored four times. The other four cards were offered but not selected in
  these games; their useful paths are covered by native scenario evidence.
- The frozen runtime also passed **104 targeted scenarios / 936 commands** across
  seeds **190101/190119/190127/190133**, zero rejections and four complete profiles.
  The harness preserves the two regression suites' assertions, substitutes seeded
  native setup and uses fixed injected public boards and restricted initial
  action-versus-pass menus. This is behavior evidence, not ordinary self-play.
  Fixture helpers, transformation script and hashes are retained. Shared-process
  fixture maxima are **132.33 MiB heap / 327.66 MiB RSS**; their workload differs
  from fresh match workers. Phase intervals can overlap and are not additive.

The system monitor retained 51 samples, median load 8% (range 0–28%) and at least
31.58 GiB free physical memory. Per-game phase distributions, slow-command contexts,
raw profiles and card telemetry remain in the result files. All **22 final CPU
profiles are complete**; none are missing or partial. Preserve `match-results/`,
`targeted-results/`, `comparison.json`, `behavior-summary.json`, source manifests,
`run-info.json`, source proofs, system samples, scripts and validation logs.
Rollback is confined to this scoring/API/regression change; no broader performance
or strategic-strength claim is made from this sample.


## Carpe Diem and Shadow Strike scoring — 2026-11-04

Agent **0.39.0** follows the immutable 0.38.0 group/recovery snapshot. Carpe Diem
quotes supported future event actions after native recovery payment and reuses
ordinary event ranking on a chooser-authorized hypothetical hand. The plan prices
both payments, another action, followup uncertainty and an adequate held duplicate.
Native fixed targetless event quotes now supply influence prices to ordinary
scoring as well. Sixteen distinct public discard definitions are considered at
both windows; explicitly selected duplicates of an allowed definition still get
a quote. Human targets are unrestricted. Recovery loops and unreviewed searches
are excluded before querying future legality, including duplicate checks.

The reviewed future header/operation set supports simple income/power/draw events,
ordinary development/recovery, reversals, Recalled to Service and Shadow Strike
where their headers qualify. Unknown future events, later opponent responses and
private search plans remain conservative; this is not universal event planning.
Shadow Strike uses native target eligibility and payment, current Military and
Shadow influence, native direct neutralization and bounded reconciliation. Quotes
include secondary leader neutralization, faction power and current conflict
margins. No-effect/already-neutralized/unaffordable targets are filtered before
public-world cloning. No card rules, human target counts or real-state budget
limits were changed. Native previews run on read-only overlays or independently
reconstructed redacted public worlds, with no live mutation.

The final isolated source passed **32,770 tests / 493 files**, typechecking and
**4 deck-library tests**. The 24 new regressions cover native recovery plus payoff,
a real Carpe Diem→Shadow Strike sequence and its combined affordability, temporary
payments, held alternatives, duplicate targets, sixteen-definition planning limits,
unsupported search exclusion, current Military, inclusive Shadow influence,
secondary leaders, friendly targets, Growth in Chaos' discount, privacy and restart.
Retain `validation-final.log` and
`validation-source/.test-results/2026-11-04T06-45-00-878Z-full-24588/summary.json`.
The initial missing-local typecheck failure is preserved in `validation.log` and
superseded by the passing final gate.

Evidence: `.b5-experiments/event-recovery-strike-2026-11-04/`. The baseline is
`.b5-experiments/group-recovery-2026-11-03/release-source/` (0.38.0); the final new
runtime is `release-source/` (0.39.0). `policy-source/` is a superseded snapshot
before the last privacy guard/helper-local fix and has no final evaluation runs.
Both builds are based on checkout HEAD **75fc9d3**, with preceding uncommitted
scoring changes distinguished by frozen source manifests. Validation copied the
previous isolated scoring checkout and overlaid only the current runtime/test
files, excluding unrelated replay/UI work in the shared checkout. Source proofs
compare the four current files with validation and the three frozen runtime
package aliases. Original pre-change source files are retained in `before-source/`.

Configuration: Node **v26.11.1**, Intel Core i7-12700KF, 10 ms CPU sampling,
1,536 MiB match heap limits, 2,500-command/180-second safety limits. Six interleaved
baseline/new pairs use seeds **5101/5113** and the previous three four-player
lineups/rotations. Six additional games use **200001/200019**. Fresh match workers
ran sequentially after validation and targeted profiling, without test overlap.

- Baseline six: **4,643 commands**, **99.472 s** elapsed / **120.611 s** CPU.
- New matched six: **4,618 commands**, **99.936 s** elapsed / **122.170 s** CPU:
  **+0.47%** elapsed, **+1.29%** CPU, **−0.54%** commands. Four unchanged traces
  total **+0.89%** elapsed; two changed their command sequences. All six retained
  the same winners. This is descriptive regression evidence, not a strength claim.
- Matched median sampled peak heap **113.94 → 114.52 MiB**, RSS
  **257.25 → 258.43 MiB**. Maxima rose: heap **141.98 → 151.24 MiB**, RSS
  **290.05 → 316.10 MiB**. These are sampled process high-water values, not
  retained-heap/leak measurements. The maxima remain visible despite flat medians.
- Maximum matched command **139.47 → 183.28 ms**. The new maximum is case 1,
  turn 25, command 897, a sponsor-pick continuation. Its approximate 10 ms CPU
  sample window is dominated by existing `personalProtectionPreviews` →
  `calculateAttackTargets`/`attackTargets` through enhancement host preparation,
  with a small garbage-collection sample. New recovery/Shadow Strike functions
  do not appear in that window's sampled stacks. This identifies a remaining
  investigation target, not a proof from a single tail event that no new cost exists.
- Fresh six: **5,207 commands**, **113.695 s** elapsed / **138.078 s** CPU;
  median/max heap **127.55/139.75 MiB**, RSS **270.29/277.98 MiB**. Different
  seeds/workloads prevent direct comparison with preceding fresh-game batches.
- All **18 games finished**, **14,468 commands**, **zero rejections**, eighteen
  complete profiles. Across the twelve new-policy games, Shadow Strike had 41
  hand offers and was played twice. Carpe Diem had 110 hand offers and was not
  selected. Both had zero unmodeled hand offers. Carpe Diem's positive path is
  verified by native scenarios; ordinary non-selection does not establish either
  optimal play or a remaining bug, and unsupported future events remain excluded.
- The frozen runtime passed **96 targeted scenarios / 804 commands** across
  seeds **200101/200119/200127/200133**, zero rejections and four complete profiles.
  The harness preserves the regression assertions while using seeded native
  setup, injected public boards and restricted initial action-versus-pass menus.
  It is synthetic behavior evidence, not ordinary self-play or strength evidence.
  Shared-process fixture maxima: **127.31 MiB heap / 320.16 MiB RSS**. Nested
  ranking and preparation intervals overlap, so their phase totals are not additive.

The system monitor retained 50 samples, median load 8% (range 0–25%) with at least
31.49 GiB free physical memory. Preserve match/fixture results, all **22 complete
CPU profiles**, source manifests and proofs, script/configuration hashes, seeds,
phase distributions, slow-command contexts, card telemetry and system samples.
No final profiles are missing or partial. `comparison.json`, `behavior-summary.json`
and `run-info.json` retain the comparison and scope. Rollback is limited to this
0.39.0 scoring/shared-quote/API/test change, preserving the preceding 0.38.0 work.


## Intrigues Mature, The Eye, Obey and influence timing — 2026-11-04

Agent **0.40.0** adds native public opportunity quotes for **Intrigues Mature** and
**Obey** and native attachment development quotes for **The Eye**. Intrigues
Mature prices every seat's gained support/opposition options. Obey prices the
chosen teep and selected targeted conflict, including rotation fees, remaining
normal injury, neutralization and newly blocked standard victory. Existing
commitments remain intact. Native damage can clear on neutralization; the quote
therefore records remaining damage and neutralization separately. The Eye quotes
native host/sponsor legality, actual payable sponsorship, lost sponsor readiness,
Destiny, rating and power; its influence belongs to the host's controller and
neutralization does not automatically blank the host's benefit.

Tactical previews use independent redacted public worlds and the native effect
handlers/reconciliation boundary. Sixteen target/payment plans are considered per
preview and shared across each staged menu; human target/payer counts remain
unrestricted. The Eye uses an attachment overlay and independent faction copies.
Concealed boards, multiside/undeveloped conflicts and unsupported continuations
receive no positive speculative estimate. Capacity sums describe current legal
opportunities, not jointly executable or guaranteed future actions. Rewards and
finish preferences remain heuristics, not authoritative victory forecasts.

The user's rating-ten preference is controller policy. Ordinary income-development
entries, passive income cards, direct income events, direct-to-play search ranking,
Kiro's Eye retrieval and recovery of deferred income recruits wait for **current
influence rating 10**. Discounted prices, available ordinary influence and temporary
allowances do not replace that rating requirement. Ordinary build remains available
below ten. Ordinary income-development declarations no longer bypass conservation
merely because the submitted deck is income-heavy. Existing immediate-win and
agenda-mark conflict plans, explicitly below-ten engines such as Mother, already
committed mandatory choices and on-board income retain specialized handling.
Human rules and card definitions were not changed.

The final isolated source passed **32,810 tests / 494 files**, typechecking and
**4 deck-library tests**. Forty new cases cover native support/permission use,
rival benefits, redundant permission, controlled-host income, neutralized hosts,
racial/Unique/cost restrictions, host/sponsor readiness, Obey's unchanged existing
commitments, native current-Psi requirements, paid/conflict choices, rotation fees,
Cloud of Doom, plan limits, private-state independence, restart and rating 9/10
boundaries. The existing income-rich declaration test now verifies the new preference
and eligibility at ten; tactical exceptions retain their existing regressions.
The final gate is `validation-complete.log` and
`validation-source/.test-results/2026-11-04T07-50-00-755Z-full-48536/summary.json`.

Retain `.b5-experiments/intrigue-eye-obey-2026-11-04/`. The immutable profiled final
runtime is **`final-source/`** and the 0.39.0 baseline is
`.b5-experiments/event-recovery-strike-2026-11-04/release-source/`. Five current
source/test files match the isolated validation checkout, and three runtime files
match both frozen package locations. The underlying isolated checkout is based on
**75fc9d3** plus the preceding scoring work. Unrelated replay/UI changes in the
shared workspace were excluded. `before-source/` retains the original current-task
files. `policy-source/` and its passing 32,800-test gate predate Doom/timing work;
`release-source/` retains a failed fleet-income classification typecheck;
`verified-source/` and its interrupted gate predate the final recovery preference.
Those attempts are superseded and were not used for final match profiling.

Workload: Node **v26.11.1**, Intel Core i7-12700KF, 10 ms CPU sampling, fresh match
workers, 1,536 MiB heap limits and 2,500-command/180-second safety limits. Six
interleaved old/new pairs retain seeds **5101/5113** and the three four-player
lineups/rotations. Six additional games use **210001/210019**. All profiled work
ran sequentially after validation; no tests overlapped match timing.

- Baseline six: **4,618 commands**, **99.083 s** elapsed / **120.938 s** CPU.
- New matched six: **4,658 commands**, **106.343 s** elapsed / **128.313 s** CPU:
  **+7.33%** elapsed, **+6.10%** CPU, **+0.87%** commands. Two traces changed;
  four unchanged traces total **+4.13%** elapsed. All six retained the same winners.
  The new forecasts add measurable work, so the entire increase cannot be dismissed
  as longer play. This is descriptive cost evidence, not a strength result.
- Matched median sampled peak heap **120.38 → 119.91 MiB**, RSS
  **263.51 → 269.31 MiB**. Maxima decreased: heap **151.27 → 148.57 MiB**, RSS
  **327.57 → 314.95 MiB**. Memory is sampled process high-water usage, not a
  retained-heap/leak test. Maximum command **185.60 → 190.12 ms**.
- The 190.12 ms maximum is case 1, turn 25, command 897, a sponsor-pick continuation.
  Its approximate CPU window is mainly existing `personalProtectionPreviews` →
  `attackTargets`/`calculateAttackTargets`, consistent with the preceding run's tail.
  `spike-analysis.json` retains the context and overlapping inclusive samples.
- `preview-sample-costs.json` records inclusive samples under the new helpers.
  Participation-capacity previews account for approximately **1,590 ms** in matched
  case 5 and **906 ms** in case 6, both unchanged traces. The Eye preview accounts
  for roughly **2,228 ms** in fresh case 210019/lineup 3. These approximate inclusive
  samples identify useful future optimization targets; they are not independent
  controlled overhead measurements or additive phase totals.
- Fresh six: **4,623 commands**, **96.591 s** elapsed / **118.781 s** CPU;
  median/max heap **121.80/163.16 MiB**, RSS **263.83/312.52 MiB**. Different
  seeds and trajectories prevent direct comparison with preceding fresh batches.
- All **18 games finished**, **13,899 commands**, **zero rejections**, eighteen
  complete profiles. Across twelve new-policy games, Intrigues Mature had 68
  hand offers and two plays; The Eye 38 offers and one sponsorship; Obey 85 offers
  and one play. All three have zero unmodeled hand offers in this sample. Each
  improved route was selected in ordinary play; this does not establish optimal
  choices or exhaustive support for unmodeled future plans.
- The frozen runtime also passed **160 targeted scenarios / 1,364 commands** across
  seeds **210101/210119/210127/210133**, zero rejections and four complete profiles.
  The harness preserves the new suite's assertions with seeded native setup,
  injected public boards, restricted initial action-versus-pass menus and explicitly
  forced negative actions where needed to compare real effects. It is synthetic
  behavior evidence, not ordinary self-play strength evidence. Shared-process
  fixture maxima are **139.24 MiB heap / 334.30 MiB RSS**. Their workload differs
  from the fresh match workers.

The system monitor retained 48 samples, median load 7% (range 1–32%) and at least
30.85 GiB free physical memory. Retain result JSON, all **22 complete CPU profiles**,
phase distributions, slow-command contexts, seeds/configuration, source/fixture
hashes, source manifests, proofs, scripts and system samples. No final profiles
are missing or partial. `comparison.json`, `behavior-summary.json`,
`preview-sample-costs.json`, `run-info.json` and the final verification record retain
the scope and measurements. Rollback is confined to this 0.40.0 scoring/quote/API/test
change, preserving the preceding 0.39.0 implementation.


## 2026-11-04: quote read scopes and restricted native attack scans

Agent policy remains **0.40.0**, including the user's rating-ten income-entry
preference. This pass changes evaluation cost, not card rules or scoring:

- Personal Protection shares derived stat indexes across its synchronous threat,
  host and price query. Its attack queries enumerate only the actor's public,
  non-neutralized characters, preserving every native target legality check.
- The shared native attack query rejects invalid zones, readiness/neutralization
  and inactive conflicts before rotation permission checks. Paid-rotation queries
  preserve their readiness exception. Unrestricted human/native callers retain
  the complete target list without an extra filtering allocation.
- Each before/after participation-capacity pass shares indexes across seats.
  Payment, rotation, effects and reconciliation remain outside these read scopes.
- The Eye shares authoritative-board reads and, separately, settled speculative
  power reads. Its isolated rating reconciliation finishes before the speculative
  read scope begins. No cache survives the quote/outer synchronous read scope.

Two added regressions compare scoped/unscoped protection quotes and restricted
native attack queries against the complete native targets, with readiness,
control, stale generations, inactive conflicts and paid rotation. Queries leave
snapshots unchanged. Final isolated validation passed **32,812 tests / 494 files**,
typecheck and **four deck-library tests**. The previous isolated scoring checkout
was overlaid only with the engine and protection regression file; simultaneous
replay/UI work is excluded. Physical dependency entry points forward to canonical
workspace packages because junction creation was unavailable. An initial setup
attempt with independent duplicate package copies failed typecheck and is retained
in the exploratory experiment's `validation.log`; its corrected full gate passed
32,811 tests before the second regression/attack-scan revision was added.

Evidence is retained in:

- `.b5-experiments/preview-read-scopes-2026-11-04/`: exploratory cache-only runtime,
  corrected validation gate and eighteen profiled matches. Six paired elapsed
  totals improved **1.39%**, CPU **1.00%**; all matched decision traces, winners,
  turns and card telemetry are identical. Preparation of the next isolated source
  checkout overlapped this exploratory batch, so treat its small timing change
  cautiously. Initial CIM monitoring was unavailable; the replacement OS-counter
  monitor begins after the first baseline game. Worker memory/profiles cover all
  games. The final controlled comparison below is the primary timing evidence.
- `.b5-experiments/attack-targets-2026-11-04/`: final immutable runtime, full gate,
  eighteen profiled matches, scripts, hashes and verification. Baseline is the
  preceding `.b5-experiments/intrigue-eye-obey-2026-11-04/final-source/` (0.40.0),
  not the older 0.39.0 policy. Frozen baseline and candidate differ only in the
  canonical engine file and its materialized runtime alias. Each manifest has
  218 files; source hashes match the workspace, validation and frozen runtime.

The final comparison used the same six four-player cases/seeds **5101/5113**,
three curated lineups/seat rotations, alternating baseline/candidate order. Six
fresh candidate games use seeds **210001/210019** and the same three lineups.
Each game has a fresh worker, a 1,536 MiB heap limit, 2,500-command/180-second
safety caps and **10 ms CPU sampling**. No explicit warm-up was excluded. The
existing harness's profiled match scope is unchanged; this is headless simulation
evidence, not browser/network latency. Final timing runs followed full validation,
with no test, other evaluation batch or source-copy overlap. Node **v26.11.1**,
Windows 11, Intel Core i7-12700KF.

Final matched results, six games per runtime:

- **4,658 commands each**, zero rejections. Every paired decision trace, winner,
  turn count and card-usage telemetry is identical. The six fresh final traces and
  outcomes also match the exploratory candidate's corresponding fresh runs.
- Elapsed **107.090 -> 105.706 s** (**1.29% lower**); CPU **130.626 -> 128.451 s**
  (**1.67% lower**). Median paired elapsed change is **-1.07%**. Individual elapsed
  changes range from **-3.38% to +1.43%**. This is a modest batch result, not strong
  evidence of a universal whole-match speedup.
- The originally tracked sponsorship command (case 1, seed 5101, turn 25, ordinal
  897, seat 1, `sponsor-pick inst-55`) fell **188.69 -> 90.34 ms**, an observed
  **52.1% reduction** on the identical command/trace. Matched maximum command time
  fell **188.69 -> 147.48 ms**. Individual maxima remain sensitive to scheduling
  and GC; this does not guarantee elimination of all future spikes.
- Per-game apply p95 values (baseline -> candidate, ms) are **49.00 -> 48.66**,
  **39.86 -> 39.49**, **36.90 -> 36.70**, **70.67 -> 68.43**, **55.85 -> 46.97**
  and **47.95 -> 43.52**. These are separate game distributions, not pooled or
  averaged percentiles. `command-tails.json` retains each distribution/context.
- Median sampled peak heap **114.51 -> 109.44 MiB**; maximum **168.98 -> 163.17
  MiB**. Median sampled peak RSS **268.83 -> 275.20 MiB**; maximum **345.36 ->
  335.04 MiB**. Memory is mixed and broadly similar: lower sampled heap/maximum
  RSS, slightly higher median RSS. No retained-memory/leak claim follows from
  fresh workers and sampled peaks.
- Inclusive CPU samples under Personal Protection dropped approximately
  **652.8 -> 359.9 ms**, The Eye **657.0 -> 156.9 ms** and participation-tactic
  previews **3,639.9 -> 3,553.3 ms**. These are approximate stack-inclusive sampled
  times, not independent timers; do not sum overlapping categories or interpret
  the small participation difference as a proven improvement.

The six fresh final games finished **4,623 commands**, zero rejections, **94.269 s**
elapsed / **116.250 s** CPU, sampled maximum **144.23 MiB heap / 305.56 MiB RSS**.
Their maximum command was **172.22 ms**: seed 210001/lineup 1, turn 30, ordinal
995, `activate-target inst-79`. Approximate aligned samples attribute most of this
burst to rebuilding the next action menu, including declaration/Drakh options,
Highest Participation/event-development previews and cloning. This is the next
remaining latency target; no additional optimization is claimed here.

Across both retained experiments: **36 finished matches / 27,878 commands / zero
rejections / 36 complete match CPU profiles**, none missing or partial. Existing
validation diagnostic profiles are excluded from that match-profile count. Final
OS-counter monitoring retained 64 samples: median CPU **10.49%**, range
**7.23-19.45%**, minimum free memory **30.43 GiB**. CIM background-process details
are unavailable; OS CPU deltas/free-memory samples and per-worker measurements
are retained instead.

`comparison.json`, `helper-sample-costs.json`, `command-tails.json`,
`tracked-spike.json`, `spike-analysis.json`, `source-proof.json`, frozen manifests,
`run-info.json` and `final-verification.json` retain the measurements and source
provenance. Rollback only the new quote scopes, optional target-subset parameter,
cheap attack guard ordering and two regression cases, preserving all preceding
0.40.0 scoring and unrelated replay/UI work.


## 2026-11-04: declaration discovery and highest-ability preview allocations

A follow-up to the remaining action-menu hotspot, with agent policy **0.40.0**
unchanged. Evidence: `.b5-experiments/action-menu-2026-11-04/`. Baseline is the
preceding `.b5-experiments/attack-targets-2026-11-04/final-source/`, including its
attack-scan optimizations. Canonical/frozen/validation source hashes agree; the
218-file frozen runtime manifests differ only in the engine and its materialized
runtime alias. The recorder-free harness, card/rules/deck content and controller
are identical. No simultaneous replay/UI changes were included.

Three bounded allocation/query changes:

- Immediate-declaration preparation copies only the payer, including nested
  scheduled temporary grants, and overlays the selected rotation. Native source
  discovery and every candidate validator still execute on independent complete
  deep clones; no command executes on the shared preparation overlay.
- The Taking Credit first-action menu asks for one native subset covering every
  eligible copy in hand. Unrelated sources are discovered but do not receive
  unnecessary per-candidate validation. Returned sources still pass the native
  validator, and ordinary immediate-declaration menus remain unrestricted.
- Highest-ability previews copy only their temporary policy list and read the
  unchanged board. Before/after scopes each share derived indexes across both
  roles and end before policy edits. They never execute commands/effects. No
  persistent match cache is added.

Two added regressions cover native subset equivalence, duplicate eligible copies,
reserved ordinary/temporary influence, nested grant payment isolation, selected
rotation, existing highest permissions across conflicts, readiness and concealed
sources. Focused gate: **155 tests / four files passed**. Final isolated full gate:
**32,814 tests / 494 files passed**, typecheck and **four deck-library checks**.
The prior isolated validation checkout is overlaid only with the engine and two
regression files; dependency entry points forward to its canonical packages.

Primary experiment: six interleaved baseline/candidate pairs using the unchanged
**5101/5113** cases and seat/deck rotations, followed by an additional baseline/
candidate pair for **210001**, first lineup/rotation zero, which produced the
previous 172 ms activation spike. Fresh workers, **1,536 MiB** heap cap,
**2,500-command / 180-second** safety caps, **10 ms CPU profiling**, no excluded
warm-up. Full validation finishes before sequential evaluation; no test or other
evaluation batch overlaps. Node **v26.11.1**, Windows 11, Intel Core i7-12700KF.
This is headless match/command evidence, not browser/network latency.

Primary six-pair results:

- **4,658 commands each**, zero rejections; all decision traces, winners, turn
  counts and card telemetry are identical.
- Elapsed **105.120 -> 106.180 s** (**+1.01%**), CPU **127.189 -> 129.030 s**
  (**+1.45%**). Median paired elapsed change **-0.87%**, range **-2.13% to +8.23%**.
  Four pairs were slightly faster, two slower. **No whole-match speedup is
  established by this batch.**
- Median sampled peak heap **132.40 -> 114.88 MiB** (about **13.2% lower**), maximum
  **168.15 -> 143.02 MiB**. Median sampled peak RSS **270.92 -> 272.18 MiB**,
  maximum **359.36 -> 336.80 MiB**. Heap is lower in this sample; median RSS is
  essentially flat. Fresh-worker sampled peaks do not establish retained-memory
  or leak behavior.
- Per-game apply p95 values (baseline -> candidate, ms): **49.39 -> 48.38**,
  **38.77 -> 37.62**, **36.72 -> 34.93**, **68.24 -> 66.73**, **47.08 -> 52.46**,
  **43.60 -> 46.61**. They are separate distributions, not pooled percentiles.
  Matched maximum commands **145.20 -> 155.43 ms**; there is no uniform tail win.
- Approximate inclusive CPU samples: highest-ability previews **3,007.7 ->
  1,965.2 ms**, immediate declarations **353.7 -> 302.1 ms**, Drakh menus
  **1,770.7 -> 1,381.6 ms**, cloning **8,817.8 -> 8,391.6 ms**. These overlap and
  are coarse sampled attribution, not independent timings or proof of an
  aggregate throughput improvement.

Tracked 210001 pair, **1,112 commands each**, identical trace/outcomes/telemetry:

- The same turn-30 activation command, ordinal **995**, `activate-target inst-79`,
  fell **165.38 -> 118.67 ms** (about **28.2% lower**). This directly checks the
  earlier spike's seed/command rather than comparing unrelated maximum commands.
- Elapsed **22.955 -> 22.731 s**, CPU **28.343 -> 27.906 s**. Sampled heap maxima
  **128.92 -> 118.55 MiB**, RSS **304.64 -> 275.76 MiB**.
- Another command is now the candidate's largest sampled spike: **174.81 ms**,
  turn 31, ordinal **1036**, conflict declaration `decline` transitioning through
  reveal into the next action menu. Approximate aligned samples include
  **Shadow Strike previews (~114 ms inclusive)** and `replacementFeatures` /
  current-ability calculations. These are overlapping stack samples. This is
  the remaining specific hotspot; the tracked command improvement does not
  eliminate all spikes.

The slower primary cases 5/6 were rerun as four additional profiled games in the
opposite order, retained separately in `repeat-results/`. Case 5 elapsed:
**16.211 -> 16.381 s (+1.05%)**; case 6 **14.387 -> 14.218 s (-1.17%)**. Both pairs
retain identical traces/outcomes/telemetry and zero rejections. The original
**+4.98% / +8.23%** slowdowns did not repeat at that size. Keep both measurements;
do not replace the original results with favorable follow-up runs or claim that
all variation is explained.

Across primary and follow-up runs: **18 finished games / 14,360 commands / zero
rejections / 18 complete match CPU profiles**, none missing or partial. Primary
OS-counter monitoring: **54 samples**, median CPU **10.31%**, range **7.43-25.14%**,
minimum free memory **29.93 GiB**. Repeat OS samples are retained separately.
CIM details are unavailable. Both monitors started before their evaluators; an
inherited environment-row label describing a first-game gap is corrected by an
appended metadata note and `run-info.json`. Per-worker memory/profiles cover all
runs.

Retain `comparison.json`, `helper-sample-costs.json`, `command-tails.json`,
`tracked-pair.json`, `repeat-comparison.json`, `spike-analysis.json`, source hashes,
configurations, frozen manifests, validation logs, CPU profiles and
`final-verification.json`. Roll back only this declaration preparation/subset
batch and highest-policy overlay/read scopes plus the two new regressions;
preserve preceding attack optimizations, card scoring and unrelated replay work.


## 2026-11-04: Shadow Strike baseline and replacement-feature reads

Evidence: `.b5-experiments/shadow-strike-2026-11-04/`. Baseline is the previous
`.b5-experiments/action-menu-2026-11-04/final-source/`, with agent policy **0.40.0**
unchanged. The 218-file frozen manifests differ only in the engine and its
materialized runtime alias; workspace, isolated validation and frozen engine
hashes match. Harness, rules/card/deck content and controller are identical.
Unrelated replay/UI work is excluded from the isolated scoring checkout.

Implementation:

- `replacementFeatures` shares derived indexes for one complete synchronous
  faction power/victory restriction, ability and mark measurement. This also
  benefits its existing complex-replacement callers. The scope ends before any
  subsequent native mutation.
- Shadow Strike constructs one redacted pre-effect feature/card/margin baseline
  per call, rather than recomputing it for each target. The planning prompt is
  cleared on that private baseline before cloning, avoiding copies of a prompt
  that each simulation already cleared before execution.
- Each target still gets its own complete mutable native clone, normal payment,
  treatment, leader consequences, discard and bounded public continuations.
  Settled feature and conflict-margin reads share a read scope after native
  mutation completes. No cross-call cache is introduced, and real choices,
  target availability, effects, scoring and rules are unchanged.

Two added regressions compare combined and individually selected target quotes,
including different leader consequences, verify no cross-target contamination,
check snapshot isolation, and refresh measurements after neutralization, marks
and control changes. Focused gate: **90 tests / three files passed**. Final gate:
**32,816 tests / 494 files passed**, typecheck and **four deck-library checks**.
The validation checkout overlays the preceding isolated checkout with only the
engine and Shadow Strike regression file; package entry points forward to its
canonical workspace modules.

The same six **5101/5113** cases and seat/deck rotations ran as interleaved old/new
pairs, followed by an old/new pair for **210001**, first lineup/rotation zero,
covering both tracked activation/reveal commands. Fourteen fresh workers,
**1,536 MiB** heap cap, **2,500-command / 180-second** safety caps, **10 ms CPU
profiling**, no excluded warm-up. Full validation completed before sequential
measurement; no test, other evaluation batch or source-copy overlap. Node
**v26.11.1**, Windows 11, Intel Core i7-12700KF. Scope is headless match execution,
not browser/network latency.

Six-pair matched results:

- **4,658 commands per runtime**, zero rejections, identical paired decision
  traces, winners, turn counts and card telemetry.
- Elapsed **104.320 -> 103.531 s (-0.76%)**, CPU **126.579 -> 125.797 s (-0.62%)**.
  Median paired elapsed change **-0.66%**, range **-1.74% to +0.39%**. This is a
  small batch difference, not evidence of a large/general whole-match speedup.
- Median sampled peak heap **132.73 -> 119.41 MiB**, maximum **150.21 -> 137.17
  MiB**. Median sampled peak RSS **273.94 -> 272.21 MiB**, maximum **332.93 ->
  329.19 MiB**. These favorable matched summaries do not describe every game;
  the separately tracked pair has higher candidate peaks, below.
- Apply p95 by case (baseline -> candidate, ms): **48.37 -> 48.76**,
  **38.05 -> 37.65**, **36.47 -> 35.28**, **66.24 -> 65.97**, **47.62 -> 48.62**,
  **43.51 -> 44.21**. Retain each distribution separately; no pooled/averaged
  percentile is claimed. Matched maximum commands **148.33 -> 151.62 ms**.
- Approximate inclusive samples under Shadow Strike **176.5 -> 112.2 ms** and
  replacement features **153.4 -> 53.6 ms**. These overlap, are coarse stack
  attribution and must not be summed or treated as independent timers.

Tracked 210001 pair, **1,112 commands each**, identical trace/outcomes/telemetry:

- Turn 31, ordinal **1036**, seat 2, declaration `decline` through reveal into
  the next action menu: **189.20 -> 83.71 ms**, an observed **55.8% reduction**
  of the same command. This is the previously identified ~175 ms Shadow Strike
  burst; report the rerun baseline rather than comparing different batches.
- Earlier turn-30 activation, ordinal **995**, `activate-target inst-79`:
  **115.72 -> 115.12 ms**, essentially unchanged. The tracked game's maximum
  command falls **189.20 -> 115.12 ms**.
- Elapsed **23.011 -> 22.374 s**, CPU **28.188 -> 27.891 s**. Apply p95
  **43.18 -> 42.11 ms**.
- Sampled peak heap **120.75 -> 147.17 MiB**, RSS **274.14 -> 298.00 MiB**:
  this pair is a memory counterexample to the lower matched medians. No uniform
  memory improvement or retained-memory/leak conclusion is established by these
  fresh-worker sampled peaks. Overall candidate maxima across all seven games
  are **147.17 MiB heap / 329.19 MiB RSS**; baseline **150.21 / 332.93 MiB**.
- Approximate inclusive samples in this pair: Shadow Strike **426.98 -> 156.59
  ms**, replacement features **365.26 -> 62.18 ms**. They include descendants
  and overlap; direct command timings above are the primary latency evidence.

The remaining largest candidate command is **151.62 ms**, case 5, turn 18,
ordinal **675**, seat 3, `character-conflict-target char-target:inst-159`.
Approximate aligned samples include participation-tactic previews (~86 ms
inclusive), their native participation queries and continuation settlement.
That is the next measured hotspot; this pass makes no further optimization claim.

All **14 games finished / 11,540 commands / zero rejections / 14 complete CPU
profiles**, none missing or partial. OS-counter monitoring retained **53 samples**,
median CPU **9.61%**, range **7.79-18.15%**, minimum free memory **29.49 GiB**.
CIM background-process details remain unavailable; OS counters and per-worker
measurements are preserved. Monitoring starts before the evaluator.

Retain `comparison.json`, `helper-sample-costs.json`, `command-tails.json`,
`tracked-pair.json`, `spike-analysis.json`, frozen manifests/configuration,
`source-proof.json`, full validation logs and `final-verification.json`. Rollback
only the replacement-feature read scope, shared Shadow Strike baseline/settled
read scopes and two new regressions; preserve previous action-menu, attack-scan
and card-scoring changes and unrelated replay work.

### 2026-11-04 — Lords and development aftermaths, policy 0.41.0

Implemented native public planning quotes and policy scoring for Influential
Lords, Exploit Opportunities, Successful Manipulation, Debt of Gratitude and
Approval of the Grey. Lords prices sponsorship, rotation, actual conflict reward
thresholds, competing beneficiaries and disclosed held income plans; speculative
income development waits until rating 10. Aftermath scoring uses native ability,
promotion-cost, completed promotion, payment, power and victory consequences.
Unsafe or concealed plans receive no positive quote. Level the Playing Field's
existing native scoring remains; missing useful quotes now produce supported
declines instead of misleading unmodeled telemetry.

The review also corrected original native rules: the two ability aftermaths are
retained Won Intrigue attachments rather than discarded printed-stat mutations;
Debt requires a participant in the supporting row, including opposition; Approval
is Minbari-only under the later dated ruling and permits nonparticipating,
neutralized own Grey Council targets. Its retained promotion responds to blanking,
discard and control changes without undoing external demotion. Source/host entry
generations, replacement transfer, public reconstruction and restart/restore are
preserved. A weak state-keyed index avoids rescanning the board at every pump.
See `docs/lords-aftermaths-ruling-review.md` for R1/R2 locators, the conflicting
race rulings and unavailable-source limits.

The first full run found 51 fixture failures: qualification/redirection fixtures
played Exploit after Diplomacy and asserted printed-stat mutation; two retained
card probes also forced Diplomacy; the old Approval fixture used Human and
expected discard. Corrected setups and assertions preserve the native redirection
and UI checks while observing the documented rules. Final isolated recorder-free
validation passed type checking, all four deck-library checks and **32,853 tests
across 495 files**, including **37 new regression scenarios**. Unrelated replay
and UI implementation work was preserved outside this validation snapshot.

Evidence: `.b5-experiments/lords-aftermaths-2026-11-04/`. Baseline is the prior
Shadow Strike frozen source, policy 0.40.0; candidate is `final-source-v4`, policy
0.41.0. Runtime/package-alias bytes match the workspace. Validation differs only
in CRLF/LF formatting; normalized SHA-256 equality and both byte hashes are
recorded and verified. Earlier preparation snapshots were not evaluated.

Six interleaved baseline/candidate pairs reuse seeds 5101/5113 and the saved six
lineup/seat cases. Six additional candidate games use fresh seeds 220001/220019
across three lineups. Every worker retained a 10 ms CPU profile, sampled heap/RSS,
1536 MiB heap cap, 2500-command cap and 180-second timeout. Tests and other match
batches did not overlap the comparative evaluation. All **18 games finished,
12,809 commands, zero rejections, 18 complete CPU profiles**, none missing/partial.
All six paired traces changed, as expected from policy and rules corrections;
these are paired configuration comparisons, not identical-command speed tests.

Across the six candidate matched games: Exploit selected **6** times, Successful
Manipulation **5**, Debt **1**, Approval **1**, Level **11**. The six fresh candidate
games added **3, 6, 2, 2, 10** respectively. All six reviewed cards had **zero
unmodeled hand offers** in all 12 candidate games. These are source selections,
not targets or payment picks; they do not establish strategic strength.

Lords remained unplayed in **113** candidate hand offers. A separate profiled
read-only rank diagnostic replayed seed 5101 with the identical candidate trace
(943 commands, zero rejects, complete CPU profile). Its 43 sponsorship offers
had 163 native quotes, influence costs 9–10 plus sponsor rotation, and negative
scores throughout; only one quote concerned an existing conflict. There was no
profitable own-conflict/held-income plan under this conservative model. Native
positive tactical and disclosed future-plan fixtures pass. This closes missing
model coverage, not the longer-horizon calibration question; do not raise the
weight merely to force selections. Diagnostic timing/memory is excluded from
the comparison; its sampled peaks were 95.49 MiB heap / 340.73 MiB RSS, illustrating
GC/sampling variability rather than proving a retained-memory reduction.

Matched elapsed time **103.744 → 98.888 s (-4.68%)**, CPU **126.690 → 120.953 s
(-4.53%)**, commands **4658 → 4367**. Wall cost per command **22.272 → 22.644 ms
(+1.67%)**, CPU **27.198 → 27.697 ms (+1.83%)**: shorter changed games explain the
lower totals. Median per-game sampled peaks: heap **119.59 → 115.83 MiB**, RSS
**272.72 → 267.33 MiB**. Worst matched peaks increased: heap **133.42 → 174.87 MiB**,
RSS **332.27 → 372.45 MiB**. Fresh candidate median peaks were **120.18 MiB heap /
262.78 MiB RSS**, maxima **142.71 / 306.34 MiB**. These are sampled process peaks,
not retained-heap or leak measurements. Worst candidate apply was **153.88 ms**
across matched and fresh games, versus **149.23 ms** in the matched baseline.

Approximate inclusive CPU samples across matched candidate games: Lords quotes
**1162 ms**, aftermath development **766 ms**, ongoing-promotion reconciliation
**52 ms**; native cloning **7785 ms**, participation tactic previews **3732 ms**.
These categories overlap and 10 ms samples are estimates. OS monitoring retained
59 samples: median CPU **9.78%**, range **7.41–20.31%**, minimum free memory
**28.07 GiB**. CIM background-process details remain unavailable.

Retain `comparison.json`, `final-verification.json`, `lords-diagnostic-summary.json`,
`helper-sample-costs.json`, raw profiles, frozen manifests/config, source proofs,
validation logs and `run-info.json`. Further work should evaluate longer-horizon
Lords/deck fit and lower-sample cards rather than claiming the current small
self-play batch proves optimal weights or stronger competitive play.

## 2026-11-04: contextual control benefits, policy 0.43.0

Pain, Drakh Entire, Gestalt and Concentrated Effort now compare native legal
consequences with current costs and alternative uses of readiness. There is no
fixed positive play bonus for these cards. See `docs/contextual-control-scoring.md`
for the forecast bounds and information limits. This pass changes planning and
scoring, not authoritative card effects. Catalog weights are preference
coefficients; they do not establish that playing a card is useful now.

Pain values the actual granted action and legal targets, including payer damage,
readiness, conflict margins and rival collateral. Drakh plans include native
sponsorship generations, boosts, exchanges and mandatory Chaos transfers.
Gestalt compares native normal-damage threats and accounts for damage already
queued during allocation. Concentrated Effort compares additional feasible held
conflicts with disjoint currently available participants, native allowances,
known bans, expiring effects and visible opposition. No future draws, healing,
readiness or guaranteed rewards are invented. Alternative uses of one character,
attack or recruitment opportunity are not all summed as simultaneous gains.

Chooser-only context includes held recruitment references. Public target menus
strip it for other players and spectators. Tests cover this privacy boundary,
hidden-hand/order invariance, concealment, snapshots, restarts, actual payments,
native target eligibility, Chaos transfers, cache invalidation, queued damage,
positive/negative positions, and mandatory menus with more than twelve targets.
Optional previews are bounded; mandatory target menus evaluate every offered
target. Shared redacted reconstructions, baselines and synchronous read-only
stat scopes reduce repeated work without retaining caches across mutations.

Coverage reporting now accepts an explicit modeled/unmodeled annotation and
recognizes legacy unmodeled labels anywhere in the reason. Unsupported generic
events and agenda comparisons are reported as gaps. A modeled unaffordable
replacement is distinguished from an unsupported replacement. Drakh exchanges
are attributed to their source. Baseline and candidate use the same collector;
changed gap counts alone are not evidence of changed play. Older ambiguous
replacement labels cannot retroactively distinguish the two cases.

Validation and provenance:

- Full validation on frozen `final-source-v8`: typecheck, deck-library checks,
  **32,898 tests / 496 files passed**, zero failures/pending.
- The final `v9` differs only by a coverage annotation on an unchanged negative
  replacement score and one corresponding regression. Final typecheck and
  **67 focused tests / 3 files passed**, including 45 contextual-control tests.
  Engine, API and collector bytes are unchanged from the full-suite source.
  `telemetry-only-change.json`, `validated-v8-files`, both source proofs and the
  final verifier establish this distinction; the full suite was not rerun after
  that reporting-only annotation.
- `source-proof-final.json` verifies workspace, validated runtime, frozen v9
  canonical files and package aliases. All 218-file frozen manifests and raw
  CPU profiles were hash-verified. No runtime was changed after freezing v9.

Experiment: `.b5-experiments/context-control-2026-11-04/release-results/`.
There are **19 finished games, 13,215 commands, zero rejections, 19 complete CPU
profiles**: six interleaved old/new pairs, six fresh candidate games and one
tracked slow intermediate replay. Paired seeds/decks/seats are identical;
seeds 5101/5113 use the retained six training specifications and fresh seeds
230003/230017 use lineups 1/3/5. Each fresh worker uses 10 ms CPU sampling,
sampled heap/RSS, a 1536 MiB heap cap, 2500-command limit and 180-second timeout.
Workers run sequentially after tests and typechecks, with no test overlap.
Base commit is `75fc9d3`; the frozen dirty source manifests define the actual
policies. Baseline 0.41.0 manifest SHA-256:
`5cff030884840527c4e030a9dd55f40f3c669142fd7f26660a79caf0eb0c11cb`.
Candidate 0.43.0:
`cb1c8a21c0a16b2ed1e8e19820d1ac3d77343d3477ade33f5b563386b37a89af`.
Intermediate 0.42.0:
`8ee8f4c648a9f8b2bf54a89429ead4e979750edd90a19d8e48ce39f80ed5c4fa`.

The first contextual implementation was expensive. Replaying the same case-5
trace immediately before final candidate measurement took **83.91 s / 2926.29 ms
maximum apply**; the final implementation took **25.09 s / 369.11 ms** with the
same 717 commands, trace hash, winner and turn. That is about 70% less elapsed
time and 87% lower worst apply than the intermediate. Its sampled heap/RSS
peaks changed **141.22/350.21 MiB to 172.62/322.34 MiB**: heap did not improve.
Earlier isolated shared-read/batch/staged pilots and their profiles are retained.
Across all twelve candidate games, staged versus intermediate traces match in
eleven; case 6 differs, retaining the same winner and ending turn. Search bounds
can change choices and are not merely an implementation-neutral speedup.

Against policy 0.41.0, matched totals are **99.24 s to 118.73 s (+19.65%)**,
CPU **122.25 s to 143.22 s (+17.15%)**, elapsed per command **22.72 to 27.18 ms**.
Median paired elapsed change is **+5.69%**; the two Psi/Drakh cases are **+51.99%
and +66.47%**. Four paired traces match; the two Psi/Drakh traces change and all
six winners match. Worst matched apply is **148.81 to 370.74 ms**. Extra native
evaluation therefore still has a material cost, concentrated in control decks.

Matched sampled median peak heap/RSS is **131.56/277.25 MiB baseline versus
164.91/317.83 MiB candidate**; maxima **173.59/374.19 versus 172.62/365.41 MiB**.
Six fresh candidate games total **75.91 s / 3762 commands**, worst apply
**288.28 ms**, median peaks **118.49/274.68 MiB**, maxima **126.47/281.54 MiB**.
These are sampled process peaks, not retained-heap or leak measurements.

Approximate inclusive matched-candidate CPU samples: contextual control
**18,524 ms**, its measurement helper **12,976 ms**, next-conflict forecasting
**1395 ms**, native cloning **8407 ms**, participation previews **3550 ms**.
Categories overlap; these are 10 ms sampling estimates, not independent timers.
OS samples during actual workers: 78 samples, median CPU **10.41%**, range
**6.70–17.36%**, minimum free memory **28.38 GiB**. Samples taken while the
profiling gate awaited final checks are excluded. Background process details
remain unavailable.

In twelve candidate games, Pain is offered from hand **290 times and selected
three times**, versus zero selections in the six paired baseline games. Drakh
Entire has **49** hand offers and Gestalt **57**, neither selected; all these
offers receive modeled evaluation. Concentrated Effort has **178** hand offers,
zero selections, **117** supported forecasts and **61 explicitly unsupported
contexts**. Its bounded forecast does not cover every native continuation.
Positive native fixtures demonstrate useful cases for all four; lack of selection
in these matches does not prove they should receive a larger constant weight.
Instant events do not enter a board zone, so direct-play-entry counts alone do
not count Pain plays; hand selections and play actions do.

Known remaining candidate gaps: War Footing **84/90** hand offers unsupported,
Saboteurs **26/26**, The Long Night **6/6**, Block Progress **97/97** and News of
Galactic Import **86/86**. Vorlons Ascendent and Combat Experience have no offers
in this cohort and cannot be assessed from it. These are not fixed by this pass.
Next work should close the unsupported continuations and these card-specific
benefit models, then reduce contextual measurement cost; it should not reward
cards simply because they were previously unused.

Retain `comparison-release.json`, `final-verification-release.json`,
`helper-sample-costs-release.json`, `v3-v43-trace-comparison.json`, raw profiles,
run config, manifests, source proofs, full/final-focused logs and OS samples.
This small self-play cohort establishes legality, coverage and measured cost;
it does not establish optimal weights or stronger competitive play.

## 2026-11-04: contextual-preview time and memory investigation

Committed the preceding card/rules/scoring work as `c66337a` before this
investigation. Unrelated replay/UI work remains outside that commit and outside
the isolated comparison. Agent policy stays **0.43.0**; its bytes, coefficients,
search bounds and legal target coverage are unchanged by this optimization.

The profiles identified repeated board scans in native participation admission
and sustained attack resistance, redundant faction-wide ability/mark totals in
control quotes, and duplicated stat-index construction between threat legality
and damage measurement. The fixes are:

- Index structural participation-cap and sustained-resistance sources within an
  existing synchronous read-only scope. Native checks still decide applicability;
  no cache crosses mutation, command, catalog scope or speculative world.
- Retain out-of-play sources as resistance candidates where native recorded
  end-turn effects can still apply. Cancellation, generation and legacy/orphaned
  boost handling remain with the original native functions.
- Measure and copy only the power/victory outcome fields actually consumed by
  control scoring. Context-specific conflict, recruitment, payment, readiness,
  damage and neutralization consequences remain. Replacement/aftermath quotes
  retain their broader measurements.
- Reserve packet IDs in a local counter and advance the native world counter
  after the read scope. This lets legality and damage share the same derived
  indexes without mutating inside that scope or changing native packet IDs.

The final frozen source passed typecheck, deck checks and **32,902 tests across
496 files**, zero failed/pending. The focused preflight passed **144 tests / five
files**. Added regressions exercise cap blanking/departure, recorded end-turn
resistance after source departure, orphaned/canceled boosts, reentry and native
packet identities. An initial new fixture incorrectly assumed an orphaned boost
granted resistance; it was corrected to the existing native record requirement,
without changing that rule. Preserve the failed and final preflight logs.

Experiment: `.b5-experiments/context-cost-2026-11-04/`. The source proof verifies
workspace, isolated validation, candidate input, frozen canonical files and
package aliases. The baseline runtime matches commit `c66337a` modulo line endings.
The frozen candidate manifest SHA-256 is
`67ead568cfa8d8262e23bab49c41862c2a8955a19cc6bebb318b7fe1134cc9b8`;
baseline 0.43.0 is
`cb1c8a21c0a16b2ed1e8e19820d1ac3d77343d3477ade33f5b563386b37a89af`.
The older 0.41.0 reference retains manifest
`5cff030884840527c4e030a9dd55f40f3c669142fd7f26660a79caf0eb0c11cb`.
All manifests and raw profiles were hash-verified. No runtime changed after the
final freeze. Whitespace checks use Git's CRLF-aware `cr-at-eol` setting.

The main batch completed **20 games / 13,889 commands / zero rejections / 20
complete CPU profiles**: six interleaved old/new pairs, six fresh candidate games
and two older-policy control-deck references. Seeds/decks/seats match the previous
six-case training configuration and fresh seeds 230003/230017. Fresh workers run
sequentially, after all tests, with 10 ms CPU sampling, sampled heap/RSS, a
1536 MiB heap cap, 2500-command cap and 180-second timeout. All six paired command
traces, card telemetry, command counts, winners and ending turns are identical.
The six fresh candidate traces/telemetry also match the saved 0.43.0 results.

Matched elapsed time improves **228.84 to 206.30 s (-9.85%)**, CPU **260.30 to
236.36 s (-9.20%)**, and elapsed per command **52.38 to 47.22 ms**. Median paired
elapsed improvement is **8.34%**. Worst apply improves **832.58 to 639.76 ms**.
Control-case apply p95 improves **304.96 to 239.06 ms** and **296.77 to
244.86 ms**, reported per game rather than averaged as a pooled percentile.

Matched median sampled peak heap/RSS improves **149.37/311.98 to
144.41/299.14 MiB**. Maximum heap improves **167.45 to 154.49 MiB**, but maximum
RSS rises **356.99 to 362.50 MiB**. The memory improvement is modest and does not
apply to every run or RSS maximum. Six fresh candidate games total **127.46 s /
3762 commands**, worst apply **485.67 ms**, median heap/RSS peaks
**123.90/263.87 MiB**, maxima **134.88/272.62 MiB**. These sampled process peaks
are not allocation counts or retained-heap measurements.

This recovers part of the contextual evaluation cost, not all of it. Under the
current conditions, older-policy control references take **30.36 and 25.29 s**;
optimized contextual runs take **42.11 and 40.38 s** (**+38.72% / +59.69%**).
Absolute timings of unchanged baselines are substantially higher than in the
earlier batch, so the current interleaved comparisons define the measured gain;
do not combine cross-batch times to claim the original overall 20% is eliminated.

Approximate inclusive matched CPU samples: participation text checks
**14,398 to 2040 ms**, dynamic attack resistance **3640 to 440 ms**, control
previews **38,756 to 29,715 ms**, their measurement helper **28,162 to
19,005 ms**, and full replacement-feature measurements **3545 to 519 ms**.
Remaining public reconstruction is **11,120 ms** and native cloning **13,635 ms**
(only **740 ms** of cloning is below control previews). These categories overlap;
10 ms samples are estimates, not independent timers. A useful next investigation
is sharing a redacted reconstruction within one immutable decision, plus broader
clone allocations, while preserving privacy, snapshot isolation and invalidation.

An instrumented baseline diagnostic attributes 442 control measurements and
36,441 participation-text calls in case 5. Its pre/post-collection memory and GC
events are diagnostic, not ordinary timing-comparison results. Two additional
optimized matches in one process retain complete CPU profiles and **1434 legal
commands** with the same case-5 trace. With explicit GC only between these
diagnostic matches, heap is **54.07 then 54.89 MiB**, RSS **267.93 then
272.40 MiB**, versus **41.64 MiB** initial heap. Most ordinary peak heap is
temporary, but this two-game sample neither proves a leak nor rules one out.
Small profile summaries/modules remain live. Normal comparisons do not force GC.
The first diagnostic launcher failed before a match because Windows `--import`
needed a file URL; its error logs are retained and the corrected run completed.

OS samples during main workers: **126**, median CPU **12.36%**, range
**9.37–20.40%**, minimum free memory **28.49 GiB**. No test execution overlapped
match workers. Retain `comparison.json`, `verify.log`, `source-proof.json`,
`helper-sample-costs.json`, `retention.json`, `retention-verification.json`,
raw CPU profiles, frozen manifests/config, validation/preflight logs, the earlier
pilot and OS samples. The optimization changes remain uncommitted after the
requested initial commit.

## 2026-11-04 — remaining-deck knowledge and recruitment/restriction scoring

Policy **0.44.0** adds a recipient-specific deck-knowledge resource and native
contextual forecasts for **Conscription**, **Block Progress** and **News of
Galactic Import**. This is a scoring change; authoritative event effects remain
native. The Conscription eligibility predicate was extracted without changing
its conditions. Mark-search planning also uses known remaining copies.

Own remaining composition subtracts distinct authorized out-of-deck cards from
the submitted list, by ownership. Unknown movements produce uncertainty and
count bounds instead of consulting hidden definitions. Native deck-inspection,
reordering and bottom-placement effects remember the inspector's disclosed
positions. Public top-card reveals can inform all seats. Knowledge survives
snapshots; a top draw shifts known positions, and shuffles/unobserved changes
invalidate positions. Spectators and other players receive no private inspection
resource. This is conservative positional memory, not complete opponent-hand
inference.

Conscription conditions first-eligible probabilities on those positions and the
remaining composition, averages across unknown eligible identities, and chooses
the best native legal placement within each identity. Exhausted/irrelevant pools,
power and winning-position loss, unrest, costs, live participation and held
future income affect the score. No fixed positive play bonus is added. Actual
revealed placement decisions re-evaluate every offered target. Block Progress
prices native transfer rewards and our own foregone rewards; News prices known
next-turn declarations for every player. Native reveal/initial-support processing
and reveal-time blanking apply to forecasts; blanked conflicts grant no imagined
reward. Mutually exclusive alternatives are not summed.

New regressions cover remaining-copy counts, expectation weighting, exhaustive
small-deck permutations with fixed positions/gaps, private inspection, hidden-order
invariance, shuffle/draw/restart behavior, mandatory placement targets, winning
power, and blanked live/future conflicts. Forecasts deliberately withhold optional
quotes for uncertain composition, concealed boards, unsupported continuations or
more than 24 eligible definitions. Speculative placement/declaration bounds and
no invented future draws/readying/healing are documented in
`docs/contextual-control-scoring.md`. These limits mean coverage remains partial.

Experiment root: `.b5-experiments/recruitment-restrictions-2026-11-04/`.
Earlier pilots and `final-source-v2`/`results` are retained as diagnostics. The
first isolated full validation exposed a duplicated package-module identity in
the experiment harness (one sponsorship cache test failed, 96 versus 48 calls).
Restoring its normal dependency-index bridge fixed that harness issue; 56 focused
checks and all 32,933 tests subsequently passed. Final review then found the
forecast blanking issue and added two regressions. Final-source-v3 is the final
candidate; runtime/provenance verification treats the validation-only index bridge
explicitly. Frozen worker aliases remain byte-identical to their native sources.

Final isolated full validation: **32,935/32,935 tests in 498 files**, strict
TypeScript and four deck-library tests passed (`validation-full-v3.log`,
`.test-results/2026-11-04T15-39-41-942Z-full-12300/summary.json`). The 33 new
regressions plus sponsorship-cache and public-reconstruction checks also passed
as a focused 58-test bridge run. No tests overlapped match workers.

Final evaluation (`results-v3/`): **18 finished games, 12,500 commands, zero
rejections and 18 complete 10 ms CPU profiles**. Six baseline/candidate pairs use
the same training configurations/seeds, interleaving baseline/candidate order;
six additional candidate games use seeds **230003 and 230017**, lineup indices
1, 3 and 5. Baseline is the earlier optimized policy-0.43.0
`context-cost-2026-11-04/candidate-source-v2`; candidate is **final-source-v3**.
Workers run sequentially with a 1536 MiB heap limit, 2500-command/180-second
bounds, phase timings and sampled memory. `verify-v3.py` validates every frozen
manifest, CPU profile, source/alias hash and the exact full-suite test count.
All six paired command traces and winners match; this demonstrates reproducible
legal behavior on these seeds, not a win-rate improvement.

Paired elapsed time: **207.43 to 228.30 s (+10.06%)**, CPU **233.94 to
255.61 s (+9.26%)**, with 4369 commands each (47.48 to 52.26 ms/command).
Case changes are +0.97%, -3.33%, +46.14%, +28.03%, +3.16% and +0.75%.
The earlier retained v2 cohort ran faster in absolute terms; both baseline and
candidate slowed in this final cohort, so compare within cohorts. These are
observed timings, not an explanation of system-wide scheduling/clock changes.

Median per-game sampled peak heap: **142.48 to 148.33 MiB**; RSS **299.78 to
314.11 MiB**. Maximum heap **168.48 to 207.29 MiB**, RSS **354.82 to
365.96 MiB**. Additional candidate games have median peak heap/RSS
**124.64/269.09 MiB**, maxima **130.26/281.23 MiB**. These are allocation/peak
measurements, not retained-memory or leak measurements. Worst paired apply call
was **660.30 ms baseline versus 632.58 ms candidate**, while case-3/case-4 apply
p95 increased **77.64 to 126.90 ms** and **116.91 to 180.16 ms** respectively.
The new forecasts have a material cost even though this batch did not select
the three target events.

Paired candidate coverage: Conscription **82/140** hand offers modeled (58
withheld/unmodeled), Block Progress **67/67**, News **8/40** (32 withheld).
Additional seeds: Conscription **123/152**, Block **30/30**, News **19/46**.
None was selected; all baseline offers were unmodeled. Positive play and actual
entry/placement are established by targeted fixtures, not these match outcomes.
Do not force plays or claim these samples demonstrate stronger results.

Inclusive 10 ms profile samples attribute approximately **21,077 ms** to the new
event forecasts, **2830 ms** to their known-declaration helper and **3670 ms** to
known-transfer opportunities, versus **739 ms** to deck-knowledge construction.
Public reconstruction grows **11,322 to 17,030 ms**, all native cloning **14,030
to 17,657 ms**; contextual-control previews remain about **29,725 ms**.
Categories overlap and are sampling estimates. The next optimization target is
repeated hypothetical native planning/reconstruction within one unchanged
observation, preserving private information, native effects and invalidation.
Do not reduce the eligible probability mass or bypass native continuation to
hide the cost.

OS samples: **120**, median CPU **11.03%**, range **8.68-21.68%**, minimum free
memory **31.20 GiB**. Retain `comparison-v3.json`, `verify-v3.log`,
`source-proof-v3.json`, `helper-sample-costs-v3.json`, raw profiles,
`system-samples-v3.jsonl`, frozen manifests/configurations and all validation and
pilot logs. Changes are uncommitted; unrelated replay/UI work is preserved.

## 2026-11-04 — War Footing and Saboteurs contextual opportunities

Committed the preceding deck-knowledge/event forecasts and associated read-scope
optimization as **8194071** (`Add private deck knowledge and contextual event
forecasts`). Unrelated replay/UI changes were excluded. This next pass is policy
**0.45.0**, covering War Footing and Saboteurs; Imperial Telepaths remains next.

War Footing executes native sponsorship in a redacted isolated planning world.
It prices actual incumbent power loss, sponsor readiness and payment, then
compares current reachable war rewards and held legal fleet sponsorship options.
The native war-margin grant loop is extracted unchanged into
`applyWarFootingRewards`, shared by real resolution and forecasts. The ten-point
margin, source blanking and war requirement remain native rules. Fleet-copy
legality uses native sponsorship/identity gates. The estimate uses contextual
fleet utility and the resulting agenda; it does not reuse the character
recruitment bonus. A newly legal second copy is not automatically useful.

Saboteurs executes native sponsorship/activation for legal current targets and
compares supported reward opportunities before/after its unrest-derived
opposition. It prices lost own rewards and sponsor/activation readiness.
Recruitment, sponsor selection, activation and target selection consume the same
chooser-only metadata. No fixed positive sponsorship/activation value is added.
Unsupported target rewards remain unmodeled, rather than receiving imagined
capture/damage/inspection benefits. Concealed boards and unsupported entry or
agenda mechanisms withhold optional forecasts; native legality remains intact.

Fifteen new regressions cover war margins nine/ten, ordinary versus war
conflicts, incumbent power loss, unsupported agenda preservation, Limited-copy
ownership, contextual fleet demand, opposing/own rewards, zero/insufficient
unrest, recruitment/activation/targeting, state/RNG isolation, restart and
hidden-information invariance. Initial focused failures corrected a fixture
which expected a target prompt for a single automatically selected legal target,
and clarified the need for a remaining sponsor after War Footing recruitment.
The Limited-fleet test also exposed and fixed use of the wrong recruitment
utility; its final form changes rival military demand to verify contextual value.
The final focused run passed **94 tests across three files**, including existing
native war/deck rules and the preceding event forecasts (`focused-v4.log`).
The initial typecheck launcher ran before the copied validation environment was
ready and failed on missing tsconfig; the completed environment typecheck passed.

Forecast limits are documented in `docs/contextual-control-scoring.md`: eight
sponsorship choices, eight live conflicts, eight activation targets per sponsor;
current war rewards and currently held legal fleets only. This is partial
strategic coverage, not every future consequence of either card. Incumbent
agendas with unsupported ongoing mechanisms are preserved. No hidden deck order,
opposing private hand or authoritative RNG is consulted.

Experiment root: `.b5-experiments/war-saboteurs-2026-11-04/`. Baseline frozen
source is the preceding `recruitment-restrictions-2026-11-04/final-source-v3`
(policy 0.44.0), candidate `candidate-source`. Source proof includes canonical
workspace/validation/input/frozen runtime hashes and physical package aliases;
the normal validation-only engine index bridge preserves one module identity.

Final isolated validation: **32,950/32,950 tests in 499 files**, strict TypeScript
and four deck-library tests passed (`validation-full.log`,
`.test-results/2026-11-04T16-12-29-212Z-full-29784/summary.json`).
No tests overlapped evaluation workers. Final evaluation completed **16 games,
11,730 commands, zero rejections and 16 complete 10 ms CPU profiles**. Six
baseline/candidate pairs use the prior training configurations/seeds with
interleaved order. Four additional candidate games use seeds **230029 and
230041**, lineup indices 1 and 3. All six paired command traces and winners
match. Heap limits are 1536 MiB, command bounds 2500, timeout bounds 180 seconds.
`verify.py` passed all frozen-manifest/profile hashes, runtime/alias source proofs,
privacy classification and the exact full-suite count. These fixtures/matches
establish tested legal behavior, not stronger win rates.

Paired elapsed **121.771 to 121.820 s (+0.04%)**; CPU **146.171 to 147.546 s
(+0.94%)**, 4369 commands each (27.872 to 27.883 ms/command). Individual elapsed
changes: -0.13%, +1.38%, -0.86%, +0.93%, +1.02% and -2.31%. This sample shows
no clear added elapsed cost. It is a lightly exercised workload for the new
forecasts, not a worst-case performance guarantee. Compare within this cohort;
absolute timing differs materially from the preceding batch for both versions.

Median per-game sampled peak heap **142.46 to 141.70 MiB**, RSS **312.30 to
312.46 MiB**. Maxima: heap **161.12 to 186.85 MiB**, RSS **364.77 to
343.60 MiB**. Additional candidate games: median peak heap/RSS
**125.30/298.40 MiB**, maxima **143.75/306.46 MiB**. Stable medians do not erase
the larger individual heap peak. These are sampled peaks, not retained-memory
measurements or a leak test.

Coverage remains partial: paired War Footing offers **6/90 modeled**, **84/90
unmodeled** due to preserved unsupported planning situations; additional games
**6/55 modeled**, **49/55 unmodeled**. Neither cohort selected War Footing.
Saboteurs and Imperial Telepaths were **not offered** in this cohort. Saboteurs
positive recruitment, actual activation and native target selection are verified
by targeted scenarios, not these full-match outcomes. The batch does not claim
end-to-end Saboteurs exposure or improved coverage of every War Footing agenda
replacement. Imperial Telepaths and unsupported incumbent-agenda comparisons
remain follow-up work.

Approximate inclusive profile samples: new asset-opportunity helper **108 ms**
across paired candidate games; existing event forecasts **11,903 to 11,932 ms**,
public reconstruction **9479 to 9794 ms**, control previews **13,868 to 13,679
ms**, native cloning **11,477 to 10,767 ms**. These overlapping 10 ms sample
estimates are not independent timers. The repeated native hypothetical planning
from the preceding pass remains the larger optimization target.

OS samples: **64**, median CPU **12.13%**, range **8.34-26.70%**, minimum free
memory **30.78 GiB**. Retain `comparison.json`, `verify.log`, `source-proof.json`,
`helper-sample-costs.json`, `results/` profiles/configurations, frozen source,
validation/focused logs and `system-samples.jsonl`. This pass remains uncommitted
after the requested initial commit; unrelated replay/UI work is preserved.

## 2026-11-04 — Imperial Telepaths expected hand filtering

Policy **0.46.0** extends the uncommitted War Footing/Saboteurs pass with native
Imperial Telepaths sponsorship/activation inputs and probability-weighted hand
filtering. Previous commit remains **8194071**; unrelated replay/UI work is
preserved. This pass is not committed automatically.

Native sponsorship and activation execute in a redacted isolated query. A private
query-only boundary records the real requested draw/bottom counts without
crossing an unknown draw pile. It does not alter authoritative draws. Native
prices, identity availability, ordinary-event legality and the extracted unchanged
card-declaration offer predicate qualify hypothetical options. Native current
participation legality/capacity qualify simple character tactical estimates in a
conditional read-only body projection. Prospective recruits are not fully entered
and resolved, so joint hand-dependent costs/entry triggers remain estimates.

`drawPairProbabilities` enumerates two draws without replacement from the seat's
remaining composition, conditioned on all known fixed positions. Known bottom
cards are excluded from the unknown pool; all outcome probability mass remains.
Expected retained-hand utility prices the three bottomed cards, actual costs,
readiness and native direct power/rating consequences. There is no fixed positive
filtering or repeatable-engine bonus. Basic body roles, the existing contextual
fleet estimate and reviewed simple currency/income cards are modeled. Other held
unsupported effects are protected; unsupported future outcomes contribute zero to
the conservative current-option estimate without renormalizing the distribution.
Native identity-blocked cards have no current play-option utility. Marks,
ambassadors and unmodeled Leadership/Military character plans are preserved.

The real continuation carries recipient-private original-hand provenance so
mandatory choices protect the same pre-existing unknown cards, while newly drawn
unknown cards follow the forecast's conservative policy. Marginal duplicate
selection retains a useful copy rather than treating both as independently
redundant. The bottom set returns more useful cards earlier in deck order. Own
known bottom positions survive successive placements and snapshots. Spectators
and other players receive neither forecast nor private selection/provenance.
Failed-draw sacrifice/forfeit risk is avoided; an empty hand cannot gain a retained
option. More than 64 remaining definitions, uncertain composition, concealed
boards or unsupported native continuations withhold the optional quote. Bounds:
eight sponsorship plans, eight current conflicts and 4096 ordered definition
pairs. This is partial current-option scoring, not every card interaction or a
claim of improved strategic strength.

Twenty new regressions cover exhaustive small-deck probability checks with fixed
top/bottom/gaps, expected rather than best-unknown utility, unsupported outcome
mass, current-context sensitivity, native participation exclusions, recruitment
and sponsor readiness, exhaustion, zero retained cards, unknown held cards,
identity blocking, actual draw/all bottom choices/order, snapshots during the
continuation, private observations and hidden-state/RNG invariance.
Initial focused failures exposed using ordinary seat projection inside the
redacted query: it correctly refused opposing hand/deck access. Computing just
the authorized card's public fields through native derived-value routines fixed
that boundary without weakening the guards. Final review added the native
participation counterexample and original-hand continuation provenance.

Superseded candidate v1 passed its full **32,969-test** suite, but its evaluator
was deliberately gated with a retained error before any match worker started.
Final candidate is **candidate-source-v2**, with `source-input-v2`,
`source-proof-v2.json` and `test-proof-v2.json`. Final focused validation passed
**203 tests across seven files**, including native court/bottom-hand rules,
prior event/asset forecasts and the new participation/restart counterexamples.
`focused-final-v2.log` retains this evidence. The full gate and profiled evaluation
for v2 follow; original logs, the gated v1 source and failures remain intact.

Experiment root: `.b5-experiments/imperial-filtering-2026-11-04/`. Baseline is
`war-saboteurs-2026-11-04/candidate-source` (policy 0.45.0). In addition to the
usual six paired training cases, selected historical-exposure cases use seeds
**5321 and 5325** with home-faction lineup/rotation 2; the earlier 300-match run
`card-weight-evidence-2026-11-03` recorded respectively 95 and 59 Imperial
Telepaths offers (`prior-exposure.json`). Those historical counts do not imply
current exposure. Additional candidate seeds are **230053 and 230059** on that
lineup/rotation. All new matches retain 10 ms CPU profiles, memory samples,
phase timings and frozen-source provenance, run sequentially after tests.

Final v2 isolated validation passed **32,970/32,970 tests in 500 files**, strict
TypeScript and four deck-library tests (`validation-full-v2.log`,
`.test-results/2026-11-04T17-15-40-687Z-full-37364/summary.json`). Runtime and test
source hashes match the final workspace/validation/input/frozen candidate;
physical worker aliases match and the validation-only engine index remains its
normal canonical-module bridge. No test worker overlapped match evaluations.

Main completed cohort: **18 finished games, 17,486 commands, zero rejections and
18 complete 10 ms CPU profiles**. All eight paired command traces and winners
match. There was also **one baseline wall-timeout attempt**, retained in
`results-v2/case-7-1-old.json`: seed 5321 reached the 180-second cap, with the last
checkpoint showing 1700 commands/turn 40, zero rejections, partial timing/memory
and a 758 ms slow command. It has **no finalized raw CPU profile**. It is not
counted among completed games and is not silently discarded as a loss. That
baseline, its paired candidate, the second historical-exposure pair and the two
additional candidates were run in fresh `target-results-v2/` with a **600-second
wall cap**, unchanged profiling/1536 MiB heap/2500-command bounds and frozen
sources. Every extended-limit game finished. Seed 5321 completed 1827 commands
at turn 41; its fully profiled baseline takes **262.68 s**, with an apply maximum
**1217.87 ms**. Preserve this concrete slow-game workload for later optimization.

`combined-results-v2/` contains verified copies of the twelve completed standard
runs and six completed extended-limit runs, with references to original cohorts
and the partial attempt. `verify-combined-v2.log` validates manifests, profile
integrity, canonical/alias runtime hashes, test hashes, privacy classification and
the exact full-suite count. OS samples are filtered to completed-worker windows;
raw samples including the failed attempt remain intact.

Imperial Telepaths coverage on matched seeds: **268/268 offers modeled**, versus
**268/268 unmodeled** at baseline. Additional candidates add **31/31 modeled**.
No candidate recruited it in these matches. Positive recruitment, sponsor choice,
actual activation, all bottom decisions and ordering are established by native
fixtures, not full-match plays. These conservative estimates do not establish
stronger win rates or full strategic coverage of complex future cards.

Timing must be read by workload. Original six standard pairs take **169.24 to
185.12 s (+9.39%)**, dominated by case 4 **35.36 to 52.77 s (+49.25%)**. That
case has no Imperial Telepaths exposure. An explicitly retained **opposite-order
repeat** (`repeat-case4-v2/`) takes **33.33 to 32.29 s (-3.11%)**, CPU **38.765
to 38.296 s**, with 948 commands each, identical traces, zero rejections and two
complete profiles. Thus the large initial outlier does not reproduce; do not
present it as a stable forecast regression. The original standard run and the
repeat are both retained, not replaced or selectively averaged.

Historical-exposure pairs: seed 5321 **262.68 to 155.89 s (-40.65%)**;
seed 5325 **86.39 to 96.52 s (+11.73%)**. Paired aggregate across all eight is
**518.30 to 437.54 s (-15.58%)**, CPU **569.47 to 487.70 s (-14.36%)**, but the
contradictory/repeated timings and absence of a controlled attribution experiment
mean this is **not a claimed optimization or universal speedup**. Standard pair
changes are -1.60%, +1.56%, -0.55%, +49.25%, -2.38%, -1.82%. The two additional
candidate games take **73.17 s / 2068 commands**. Tests were separate throughout.

Matched median per-game sampled peak heap **159.05 to 149.02 MiB**, RSS
**336.62 to 330.05 MiB**. Matched maxima: heap **171.82 to 188.59 MiB**, RSS
**375.90 to 380.54 MiB**. The repeat has heap **144.83 to 163.67 MiB**, RSS
**364.32 to 382.03 MiB**. Across all completed candidates the observed maxima are
therefore **188.59 MiB heap / 382.03 MiB RSS**. Additional candidates have median
peak **162.58/339.12 MiB**, maxima **163.30/347.93 MiB**. Lower main medians do
not erase the increased single-run heap peak. These are sampled peaks, not a
retention/leak test.

Approximate inclusive 10 ms samples across the eight matched candidate games
attribute **27,190 ms** to hand-filtering queries. Existing event forecasts are
**175,650 to 122,004 ms**, public reconstruction **49,253 to 40,818 ms**, native
cloning **59,783 to 50,585 ms**, and control previews **15,084 to 14,676 ms**.
These overlapping samples are not independent timers or causal speedup proof.
The slow baseline's self samples prominently include native cloning, attachment
scanning/blanking and derived abilities. Repeated public reconstruction/native
hypothetical planning remains an optimization target; the new query also has a
real cost despite the variable end-to-end timings.

The two diagnostic repeat games bring total completed execution to **20 games,
19,382 commands, zero rejections, 20 complete raw CPU profiles**, plus the
separately reported partial baseline attempt. `repeat-verification-v2.json`
records repeat profile/source integrity and trace equality. Main OS samples in
completed-worker windows: **207**, median CPU **12.91%**, range **8.48-22.06%**,
minimum free memory **29.31 GiB**. Raw repeat OS samples remain separate.
Retain `comparison-v2.json`, `verify-combined-v2.log`, `source-proof-v2.json`,
`test-proof-v2.json`, `helper-sample-costs-v2.json`, `repeat-verification-v2.json`,
all raw profiles/cohort configurations, OS logs, frozen manifests and the
superseded/gated and final validation logs. No source edits followed the final
frozen validation. Changes remain uncommitted.


## 2026-11-04: Counterintelligence, Quadrant 14 and War Footing comparisons

Policy **0.47.0**, baseline **0.46.0 / 3c16ac5**. Implemented chooser-only
native economy/protection plans for Counterintelligence and Quadrant 14, and
expanded War Footing incumbent comparisons to the four home-faction agendas,
A Rising Power and Total War. See `docs/contextual-control-scoring.md` for the
bounds, conditional-opposition assumption and conservative preservation cases.
No printed card effects or authoritative resolution rules changed; the existing
contested predicate and Total War reward block were extracted unchanged so
forecasts share native execution. Native positive/negative fixtures cover costs,
rounding, non-stacking, actual activation/token consumption, current defense,
conditioned remaining-deck probabilities, incumbent member bonuses, current and
held future income, privacy, state/RNG isolation and restart determinism.

Evidence root: `.b5-experiments/counter-construction-agendas-2026-11-04/`.
`source-input/` overlays the scoring runtime onto the prior frozen runtime;
`candidate-source/` is independently frozen and byte-verified. Full validation
uses an isolated copy of the prior validation source plus these runtime/test
changes, preserving unrelated in-progress replay/UI work in the editable tree.
The physical validation dependency's engine index bridges to the canonical engine
package; all other tested runtime aliases match the candidate byte-for-byte.
`source-proof.json` and `test-proof.json` verify source/test identity. Final gate:
strict TypeScript, **4 deck-library tests**, **152 focused tests / 6 files**, then
**32,999 full-suite tests / 501 files**, all passing. No scoring source edits
followed that frozen validation. Changes remain uncommitted.

Main evaluation: **18 finished games, 14,140 commands, zero rejected commands,
18 complete raw CPU profiles**. Six standard paired cases, two historical
Counterintelligence exposure pairs (230053/230059), and fresh candidate seeds
230071/230083. All workers ran sequentially after tests, with 10 ms CPU sampling,
phase/command timings, heap/RSS samples, 1536 MiB heap cap, 2500-command limit and
600-second wall limit. Every game finished within those bounds; no partial profile
or timeout was discarded. `results/config.json` retains seeds, decks, rotations,
source hashes, Node version and execution order. `comparison.json`, `verify.log`
and `helper-sample-costs.json` retain the verified summaries and sample analysis.

Matched telemetry (different play trajectories change offered-decision counts):
War Footing unmodeled **201/215 to 24/210** offers; Counterintelligence unmodeled
**148/170 to 2/134**, with **2 recruitments and 10 total selected card decisions**
in the candidate pair; Quadrant 14 unmodeled **34/39 to 0/34**. The two fresh games
add 16 modeled Quadrant 14 hand offers. Quadrant 14 was not selected in these
candidate matches; its useful native activation is demonstrated by fixtures.
Its estimate prices a first useful purchase, not the full lifetime value of
repeated future construction cycles. War Footing was not selected in the matches;
fixtures prove positive ten-margin/limited-fleet contexts and preservation of
valuable incumbents. Remaining unmodeled cases are retained rather than counted
as fixed, and legality/coverage evidence is not a demonstrated strength gain.

Across eight matched pairs, total elapsed **297.09 to 280.35 s (-5.64%)**, CPU
**342.624 to 324.984 s (-5.15%)**. Three pairs change command traces; all paired
winners match. This is not a speedup claim. Same-trace case 4 grows **34.85 to
45.66 s (+31.01%)**, apply p95 **100.95 to 205.83 ms**; other same-trace pair
changes are +0.45%, +5.78%, +5.66%, -1.62%. Single-game percentiles are retained
individually, not averaged. Candidate matched maximum command apply is **664.32
ms**, baseline **653.32 ms**.

An opposite-order diagnostic repeat (`repeat-case4/`) grows **33.54 to 76.60 s
(+128.42%)**, CPU **39.452 to 83.579 s**, still **948 commands each with identical
trace**, zero rejections and two complete profiles. The overhead reproduces,
although its magnitude varies substantially. It must not be hidden behind the
faster mixed-trajectory aggregate. Inclusive CPU samples attribute about **9.91 s**
of the initial candidate case and **18.66 s** of its repeat to native asset
forecasts (baseline about **0.05 s** each). Across the eight candidate matched
games, asset forecasts consume about **24.29 s**, economy/protection forecasts
**13.38 s**, and planning recruitment queries **8.11 s**. These overlapping sampled
ancestries are not independent exact timers. Repeated native control/recruitment
and successor agenda forecasts are a concrete next optimization target; a bounded
read-only stat scope for recruitment queries is one candidate to measure. No
performance optimization is claimed in this scoring change.

Matched median per-game sampled peak heap **146.15 to 154.41 MiB**, RSS
**313.86 to 318.30 MiB**. Main matched maxima: heap **179.29 to 168.62 MiB**, RSS
**365.25 to 378.43 MiB**. Additional candidate maxima: **169.62 MiB heap / 336.37
MiB RSS**. Diagnostic repeat heap **147.72 to 171.62 MiB**, RSS **365.34 to 363.41
MiB**. Overall completed candidate maxima therefore **171.62 MiB heap / 378.43
MiB RSS**. These are sampled peaks, not a retained-memory/leak test. Main OS
samples: 132 in completed worker windows, median CPU **13.96%**, range
**10.55-25.40%**, minimum free memory **30.01 GiB**. Repeat OS samples remain
separate. CIM was unavailable; OS CPU-counter/free-memory sampling was used.

Total including the diagnostic repeat: **20 finished games, 16,036 commands,
zero rejections, 20 complete CPU profiles**. Retain all original/repeat profiles,
phase/memory checkpoints, validation logs, frozen manifests, configurations,
`repeat-verification.json`, `helper-sample-costs-repeat.json`, OS samples and
source/test proofs. Performance overhead remains a known follow-up; the functional
and information-boundary checks pass.


## 2026-11-04: read-scoped native forecast optimization

Baseline is the preceding **0.47.0** scoring snapshot, not 0.46.0. Policy stays
**0.47.0**: this is a runtime optimization with identical decisions. Runtime hashes
and frozen manifests distinguish builds. Evidence root:
`.b5-experiments/agenda-forecast-optimization-2026-11-04/`.

`planningRecruitments` now shares derived-stat and sponsorship-cost indexes over
one fixed read-only world. Synthetic future-card insertion/removal suspends an
outer cache and gets a fresh scope; no derived results cross a mutation or command.
New agenda/economy callers omit the older control snapshot's unused character
recruitment calculations. Existing control callers retain them. Current conflict
forecasts share native strength/participation indexes across seats, and the Total
War conditional branch reuses its already calculated legal opposition choices.
Native payment, activation, participation and reward execution stays outside read
scopes. Candidate limits, weights, modeled opportunities and legality remain intact.
No persistent forecast cache or extra hidden-state access was introduced.

Four portable regressions cover token changes, suppression/departure, sponsor
rotation, budget changes, removal of hypothetical instances and nested cache
invalidation. Separately, **22 differential scenarios** compare complete private
plan metadata against the frozen pre-optimization engine, including the home
agendas, Total War, A Rising Power, passive fleets, construction and protection;
all match, and authoritative state remains unchanged. The preserved reproduction
is `check-equivalence-final.mjs` with the differential test copied into its original
validation-relative location for execution. `equivalence-final.log` records the
final check. The full gate passes strict TypeScript, **4 deck-library tests**,
**171 focused tests / 7 files**, then **33,003 tests / 501 files**. An initial
strict gate caught a missing seat argument in the new test; that failed attempt,
its proof and logs are retained separately. The corrected test is included in the
successful full gate (`validation-full-final-v2.log`, `test-proof-final-v2.json`).
No runtime edits followed the final frozen validation.

The isolated validation tree extends the preceding validation tree with these
runtime/test changes, preserving unrelated replay/UI edits in the working tree.
`source-proof-final.json`, `test-proof-final-v2.json` and `verify-final.log` verify
workspace/validation/frozen byte identity and package alias identity, including the
canonical validation engine bridge. Frozen input/runtime directories are
`source-input-final/` and `candidate-source-final/`.

Main comparison (`results-final/`): **18 finished games, 14,101 commands, zero
rejections, 18 complete CPU profiles**. Same six standard pairs, historical
exposure seeds 230053/230059 and candidate seeds 230071/230083 as the scoring run.
All eight paired command traces, winners and complete per-card telemetry records
match exactly; both additional candidate traces/telemetry match the preceding
frozen-policy results. Each worker is fresh and sequential after tests, with 10 ms
CPU sampling, per-phase/command timings, heap/RSS samples, 1536 MiB heap cap,
2500-command and 600-second limits. There were no timeouts or partial profiles.

Eight paired games per build, **6398 commands each**: elapsed **238.41 to 233.53 s
(-2.05%)**, CPU **281.796 to 274.596 s (-2.56%)**. Pair changes are -4.35%, +2.89%,
-0.22%, -5.94%, +2.94%, +0.25%, +0.67%, -3.88%; small differences include noise.
The slow agenda replay takes **43.92 to 41.31 s (-5.94%)**, command-apply p95
**202.17 to 184.17 ms**. Matched maximum command apply **518.78 to 428.80 ms**.
These are per-run percentiles/maxima, not averaged or pooled percentiles. The new
forecasts still have a real cost; this does not restore 0.46.0's narrower coverage
or establish a universal speedup. Read-scope reuse removes redundant work while
preserving the broader native comparisons.

Inclusive sampled ancestry across eight matched games: planning recruitment
**7.785 to 3.129 s (about 60% lower)**, asset forecasts **23.352 to 19.238 s
(about 18% lower)**, economy/protection **13.358 to 12.337 s**. Existing event
forecasts remain **29.879 to 29.807 s**, public reconstruction **20.382 to
20.867 s**, cloning **22.031 to 20.995 s**. Categories overlap and include
children; these are approximate 10 ms samples, not independent exact timers.
Native speculative state construction and participation remain larger costs.

Matched median per-game sampled peak heap **163.03 to 148.87 MiB**, RSS
**325.67 to 333.72 MiB**. Matched maxima: heap **198.12 to 163.34 MiB**, RSS
**363.52 to 371.80 MiB**. Additional candidates peak at **164.88 MiB heap /
310.46 MiB RSS**. Thus the final candidate maximum across all ten games is
**164.88 MiB heap / 371.80 MiB RSS**. Heap improved, but the roughly 8 MiB higher
median RSS must be retained in the tradeoff, not presented as an across-the-board
memory reduction. Sampled peaks do not establish retention/leak behavior.
Main OS samples: **104**, median CPU **12.55%**, range **9.42-20.79%**, minimum
free memory **29.44 GiB**. CIM unavailable; OS CPU counters/free memory retained.

The separately preserved **four-game pilot** (`pilot-results-v1/`) uses the same
slow seed in old/new/new/old order: **85.98 / 41.13 / 40.78 / 42.70 s**. All have
948 commands, identical traces/card telemetry, zero rejections and complete
profiles. Baseline variability is substantial: do not derive a stable 52% speedup
from the first outlier. The final candidate adds an explicit enclosing-cache
invalidation guard to the pilot implementation; final claims use the independently
frozen final run. The optimized slow case is consistently about 41 s in the pilot
and final run. Pilot source/profile integrity is in `pilot-verification.json`.
Pilot peak heap/RSS and all four original results remain available separately.

Total current optimization execution including pilot: **22 finished profiled
games, 17,893 commands, zero rejections, 22 complete CPU profiles**. Preserve
original and final source manifests, raw profiles, phase/resource samples, seeds,
configs, OS logs, successful/failed test logs, differential test reproductions,
`comparison-final.json`, `helper-sample-costs-final.json`,
`helper-sample-costs-pilot-v1.json` and all source/test proofs. The scoring and
optimization changes remain uncommitted; unrelated replay/UI work is preserved.


## Narn character activation/sustain scoring — 2026-11-04

Policy **0.48.0** adds native contextual action forecasts for **Narn Agitator**
and **Kha'Mak**. Agitator compares every affected faction's copies, committed
income thresholds, lost readiness, native power and attack/neutralization changes.
Ready-round sustain uses native ability deltas, held conflicts and exact known
remaining composition for role demand, with public rival-role estimates. No
foreign hand or actual future order enters the decision.

Kha'Mak compares legal native purchases before/after banking the coupon, including
payment and sponsor rotation, native entry, opportunity costs, the zero floor,
expiry and the influence-ten investment rule. It considers one useful purchase,
at most four improving held candidates and two low-cost legal sponsors each.
The demonstrated incremental gain calibrates against the actual weighted buy-now
option so the bot can bank the coupon before buying. End-to-end tests execute
both commands. Unsupported continuations and concealed boards retain conservative
fallbacks; general future recruit development is outside this bounded quote.

The menu shares one authorized baseline and clones every mutable branch. Cache
scopes never cross native mutations or commands. Forecasts retain attack checks;
only conflict-margin work already consumed through native income plans is omitted.
Chooser-only forecasts are removed from other recipients' options.

Reproducible source, test proofs and evaluation artifacts live in
`.b5-experiments/narn-character-actions-2026-11-04/`. Earlier pilots and the first
final-source results are preserved as superseded development evidence. The
`*-final-v3` artifacts validate the subsequent decision-sequencing correction;
older measurements must not be attributed to these final runtime bytes.


Final validation: strict TypeScript, **4 deck-library checks**, **199 focused tests
in 8 files**, and **33,031 full-suite tests in 502 files** all passed. The new
fixture file contains 28 tests, including actual activate-then-buy commands,
immediate shared-boost selection, rival copies, native expiry/consumption,
influence-ten gating, sustain, restart, cache/batch isolation and hidden-state
invariance. Validation runs against the physical isolated copy whose runtime and
fixture hashes are proven equal to the authored source; the canonical engine
alias bridge preserves workspace module identity.

Final `results-final-v3/`: **10 finished games, 8,539 commands, zero rejected
commands, 10 complete 10 ms CPU profiles**. Four paired scenarios use optimized
0.47.0 as baseline; two additional seeds use 0.48.0. Workers run sequentially,
after tests, with the same 1,536 MiB heap cap, 2,500-command cap and 600-second
wall limit. Raw profiles, command/phase timings, heap/RSS samples, seeds, config,
frozen source manifests, source/test proofs and OS samples are retained. All
four pairs preserve command traces and winners. Paired Narn Agitator unmodeled
decisions drop **72 to 0** and Kha'Mak **38 to 0**. These games do not select a
new activation; the targeted end-to-end fixtures demonstrate the newly modeled
useful decisions. This is coverage/stability evidence, not a measured strength
or win-rate improvement.

Timing has substantial variation. Individual old/new pairs take **12.55/14.47 s**,
**40.95/49.54 s**, **33.22/37.74 s**, and **103.31/63.49 s**. The first three total
**86.71 to 101.75 s (+17.34%)**, consistent with additional native forecasting
cost. The fourth baseline is broadly slower in unchanged paths: event forecasts
sample about 22.22 versus 13.67 s, asset forecasts 20.71 versus 11.13 s, public
reconstruction 10.75 versus 7.07 s. Its CPU time is also higher; the cause is not
established. Consequently the all-four aggregate **190.02 to 165.24 s (-13.04%)**
**must not be claimed as a speedup**. No baseline or outlier is discarded.
The new character forecast ancestry samples **15.60 s** across matched candidates,
including its shared baseline/context methods. Sample categories overlap and
include descendants. Candidate apply p95 by pair: **123.51 / 197.24 / 130.78 /
218.47 ms**; largest apply command **488.26 ms** versus baseline **722.76 ms**.
Further forecast optimization remains a potential follow-up; this pass adds
contextual coverage rather than establishing a performance improvement.

Matched median per-game sampled peak heap **163.13 to 165.62 MiB**; RSS
**353.55 to 355.19 MiB**. Matched maxima: heap **190.28 to 182.28 MiB**, RSS
**372.66 to 368.58 MiB**. The two additional candidates peak at **165.63 MiB heap /
370.91 MiB RSS**; across all six final candidates the maxima are therefore
**182.28 MiB heap / 370.91 MiB RSS**. These sampled peaks do not establish retained
memory or leak behavior. OS samples: **86**, median CPU **13.82%**, range
**10.14–27.87%**, minimum free memory **28.66 GiB**; CIM remains unavailable.

`verify-final-v3.py` validates all raw CPU profiles, frozen manifests, workspace /
validation / candidate runtime equality, dependency aliases and test proofs;
`comparison-final-v3.json` and `helper-sample-costs-final-v3.json` retain the
combined evidence. Older pilot/final artifacts remain separately labeled and
preserved. Changes are uncommitted; unrelated replay/UI work is preserved.


## Narn forecast slowdown attribution — 2026-11-04

Investigation separates match behavior, native effects and optional-action
forecasting. All four previously paired 0.47.0/0.48.0 scenarios have identical
accepted command hashes, command counts and winners. These measured differences
therefore do not come from longer matches or a different sequence of card plays.
The final-match telemetry contains no selected Narn Agitator/Kha'Mak activation;
the new work evaluates abilities that are ultimately declined in these games.
That does not make every declined forecast unnecessary: deciding whether an
activation helps is the feature's purpose. It does expose opportunities for
cheaper rejection and narrower consequence measurements.

New artifacts: `.b5-experiments/narn-forecast-investigation-2026-11-04/`.
Repeated the 948-command seed **5101**, four-player home decks, rotation **2**, in
**old/new/new/old** order using the same independently frozen runtime sources as
the final card evaluation. Added one separately frozen, instrumented candidate
for call attribution; its runtime engine/scorer are byte-identical to 0.48.0.
Only the diagnostic harness and new diagnostic module differ. All five runs use
10 ms CPU profiling, phase/command timings, sampled heap/RSS, 1,536 MiB heap cap,
2,500-command limit and 600-second wall timeout. Workers run sequentially, with
no overlapping tests. Seeds, configuration, raw profiles, OS samples and source
manifests remain saved. **Five finished games, 4,740 accepted commands, zero
rejections, five complete profiles**, identical traces and winners. Candidate
and diagnostic per-card telemetry also exactly matches the earlier final
candidate. Instrumentation timing/memory is excluded from the version comparison.

Uninstrumented baseline times **44.41 / 41.65 s**; new times **48.45 / 48.11 s**.
Medians **43.03 to 48.28 s**, or **+5.25 s / +12.19%**. Two repetitions of one
scenario establish local overhead, not a universal slowdown estimate. Command-application
p95 is **187.55 / 184.12 ms** for old and **197.61 / 197.45 ms** for new.
The previous 103.31-second baseline remains preserved as a noisy result; it must
not drive a speedup claim. Repeated median sampled peak heap **158.67 to
168.14 MiB**, RSS **344.60 to 363.07 MiB**. Only sampled peaks are measured; no
retained-memory or leak conclusion follows. Instrumented diagnostic peaks are
**178.41 MiB heap / 391.78 MiB RSS**, separately labeled.

Uninstrumented candidate CPU sample ancestry assigns **6.23 / 6.30 s** to the new
character forecast family. Approximate exclusive buckets per game are:

- Broad native control measurement: **3.33 / 3.37 s**. Within that, participation
  options take **2.17 / 2.19 s** inclusive; attack-related work about
  **0.98 / 1.04 s**. These nested figures overlap and must not be added to the
  parent. The control measure rebuilds public conflict strength/capacity and
  native attack consequences for the baseline and every candidate world.
- Authorized state reconstruction: **1.12 / 1.12 s**.
- Income forecasts: **0.56 / 0.67 s**.
- Native activation itself: **0.032 / 0.042 s**. Native sponsorship execution:
  **0.157 / 0.080 s**. Recruitment-price queries: **0.028 / 0.038 s**.
- Cloning across the entire character-forecast ancestry: **0.230 / 0.259 s**
  inclusive, overlapping other categories. Cloning is a secondary target here,
  rather than the main cause.

Sampling includes descendants and is approximate wall-time attribution, not
exact independent CPU timers. It cannot be directly subtracted from elapsed
version differences because allocation/GC, existing work and environmental
variation can also change. It nevertheless locates the substantial added work;
the real effect handlers are small.

Separate instrumentation reports **401 action menus**, **88 menus with character
quotes**, **88 shared baseline constructions**, **97 Agitator forecasts** and
**76 Kha'Mak forecasts**. Total forecast-family wall time is **6.79 s**, including
wrapper overhead. The shared baseline is **2.62 s**, Agitator branches **1.71 s**,
and Kha'Mak branches **2.45 s**. It performs **297 control measurements** and
**2,248 participation-option queries**. Control measurements take **3.64 s**,
including **2.40 s** in participation queries. Native activation executes **173**
times speculatively for **0.069 s** total; **36** speculative purchases take
**0.108 s**. Sponsorship-price scans take only **0.032 s** across **152 calls**.
Timers are nested; inclusive totals overlap.

Kha'Mak has no qualifying improving purchase route in **66 of 76 quotes**.
Only ten quotes produce a route (18 before/18 after purchase outcomes). Sixty
of its quotes have no reviewed current income plan before or after activation;
69 of 97 Agitator quotes likewise have none. Empty income alone is not a safe
rejection rule, since power, threats and other conflict consequences still matter.
Likewise a route can fail because of native entry/affordability constraints, so
not all no-route quotes can be rejected using a printed-card check.

Conclusion: **forecast implementation overhead, not changed match play or slow
card-effect execution**. Some additional cost is expected for contextual lookahead,
but the current implementation applies broad board measurements even when a
cheap eligibility check or unchanged-result reuse could avoid them. Recommended
next targets are (1) cheap native matching-purchase/price eligibility before the
full Kha'Mak purchase forecast, (2) avoid repeated unchanged participation and
attack measurements within one authorized immutable world, including overlap
between baseline income and control measurements, and (3) narrow recalculation
to effects actually changed by each branch with complete dependency invalidation.
Do not skip attack/rule checks or use a global cache across mutations. Any
optimization must differentially preserve complete private descriptors, rankings,
state and hidden-information boundaries and rerun the same profiled seeds.

`analyze.py` and `analysis.json` verify profile completeness, every frozen source
hash, trace/winner equality, candidate telemetry equality, diagnostic-only source
differences, and current production runtime equality to the fully validated
0.48.0 source. No production engine/scorer change was made in this investigation;
the prior **33,031-test** full validation applies to the same runtime bytes.


## Preserve-action readying: Shal Mayan / Hour of the Wolf — 2026-11-04

Policy **0.49.0** adds native contextual ready-action scoring for these two cards.
Native payment, target legality, preserve-action dispositions, participation
history/guards and readiness prohibitions remain authoritative. The optional
forecast prices immediate power/victory eligibility, known current conflict
income for every seat, other participation, attacks, actual source rotation and
newly available held-character recruitment. One best income alternative per
seat is scored; those conflicts are not also credited through capacity deltas.
No static positive readying weight is added. Target choices use the same native
forecast as the root action. Remaining unknown draws and arbitrary subsequent
activated-ability chains are outside this bounded forecast.

Recruitment uses the full native planning query, including identity, controller
requirements and post-payment affordability. This was tightened during review
before final match evaluations: sponsor-only quotes can otherwise assign a
price to an ineligible duplicate. Readying cannot evade the influence-ten
investment policy. Unsupported extra ready-cost choices or mandatory
continuations and concealed boards withhold optional positive quotes. Legal
human target/payment choices remain available.

The shared baseline is local to one source/target menu, with up to eight root
candidates and separate mutable clones; explicit target queries re-evaluate the
chosen target. Private descriptors reuse the established chooser-only control
channel. Restart, authoritative-state isolation, foreign hand/unknown order
invariance and public projection stripping are covered by regressions.

Artifacts: `.b5-experiments/ready-characters-2026-11-04/`. The `*-final-v2`
source/proof/test/profile files contain the final recruitment-legality fix.
Earlier focused/full validation artifacts are preserved as pre-review evidence;
the earlier evaluator was deliberately stopped before spawning matches.

The final evaluation includes unchanged curated decks and a separately labeled
`minbari-ready-exposure` diagnostic deck. That deck copies `minbari-fleets` and
replaces its two Taking Credit cards with two Hour of the Wolf cards, preserving
card count and opening. Both compared policies receive the identical exposure
deck and native deck validation. The production deck library is untouched; do
not present these exposure results as results from the unchanged curated lists.


Final gates: strict TypeScript, **4 deck-library checks**, **277 focused tests
across 9 files**, and **33,066 full-suite tests across 503 files** all pass.
The new fixture has **35 regressions**, including real bot action/target commands,
native income/victory thresholds, no benefit/no affordability, legal versus
identity-blocked recruitment, influence-ten gating, source opportunity cost,
preserved participation in a different conflict and no duplicated contribution
to the previous conflict, neutralization/prohibitions, restart and privacy.
The forecast does not roll out influence-building, healing or arbitrary further
card abilities; those remain conservative strategic gaps, rather than invented
future income. The extra ready-tax continuation remains unmodeled.

Final `results-final-v2/`: **12 finished games, 11,072 accepted commands, zero
rejections, 12 complete 10 ms CPU profiles**. Five paired scenarios (three
unchanged curated-deck cases and two exposure cases) plus two additional
candidate seeds. All workers run sequentially after both development/final test
runs have ended. Retain raw profiles, phase/command timings, sampled heap/RSS,
seeds/config, frozen sources, source/test proofs and OS samples.

The three unchanged curated-deck pairs preserve complete traces and winners:
**26.13/27.55 s**, **12.09/13.13 s**, and **46.70/46.42 s** (old/new). Individual
changes **+5.45%, +8.63%, -0.60%**; combined **84.92 to 87.10 s (+2.57%)**.
Shal is exposed in the first two; the third has neither card. Approximate sampled
ready-forecast ancestry is **1.49 / 0.45 / 0 s** respectively.

Exposure seed **230131**: **932 to 933 commands**, same winner, 28 turns both,
**28.24 to 52.46 s**. Shal now activates once; Hour is offered but not played.
The changed trace means similar command counts do not establish identical board
work. New ready forecasts sample **8.12 s**; existing economy/protection forecasts
also grow **3.15 to 4.76 s**, plus other changed work. The full 24.22-second
increase cannot be assigned solely to the new helper from sampled ancestry.

Exposure seed **230137**: **901 to 1,389 commands**, **23 to 36 turns**, changed
winner, **37.57 to 100.55 s**. Hour is played once. New ready forecasts sample
**4.07 s**, but existing economy/protection grows **0.01 to 14.13 s**, fixed
support **2.05 to 6.29 s**, next-conflict forecasts **0.90 to 2.97 s**, and cloning
**2.88 to 7.11 s**. This case combines materially changed/longer gameplay with
forecast overhead and more expensive board work. Inclusive categories overlap;
these are approximate 10 ms samples, not exact additive CPU accounting. Across
all five matched candidates, ready ancestry samples **14.12 s**. The combined
matched elapsed **150.73 to 240.11 s (+59.29%)** is not a pure implementation
slowdown or a strength estimate. No exposure case/outlier is discarded.

Matched Shal unmodeled decisions fall **12 to 0**; a new activation is selected
once. Hour baseline hand offers are **95, all unmodeled**. Candidate hand offers
are **60, 26 modeled / 34 withheld**, with one actual play. The opportunities and
counts change with the traces; do not treat the 95/60 denominator change as a
coverage percentage improvement on identical decisions. Additional curated seeds
have 29 modeled Shal offers and no Hour exposure. These results establish native
completion and partial contextual coverage, not a demonstrated win-rate gain.

Matched median sampled per-game peak heap **153.38 to 158.23 MiB**, RSS
**353.03 to 351.86 MiB**. Matched maxima **162.77 to 179.00 MiB heap**,
**366.75 to 366.19 MiB RSS**. Additional candidates peak at **161.17 MiB heap /
326.96 MiB RSS**. Sampled peaks do not establish retention/leak behavior. Largest
matched apply command **435.08 to 772.38 ms**; candidate tail is exposure seed
230137, turn 35, ordinal 1336, `support:inst-57:conflict-9035`. Complete phase
and slow-command records remain available for follow-up. OS samples **100**,
median CPU **12.82%**, range **9.60–26.58%**, minimum free memory **28.45 GiB**.

The exposure results leave a material performance target: avoid repeated broad
ready-target forecasts and investigate changed-board economy/protection work
without weakening legality or private knowledge. The three ordinary-deck pairs
show modest local overhead, but the exposure tails must remain explicit.

`verify-final-v2.py`, `comparison-final-v2.json` and
`helper-sample-costs-final-v2.json` verify all raw CPU profiles, frozen source
hashes, dependency aliases, workspace/validation/candidate runtime equality and
test proofs. Exposure snapshot differences from each corresponding policy are
restricted to `tools/default-decks/seed.json`; both policy exposure seeds are
byte-identical. The earlier completed scoring/investigation work was committed
as **0856f8c** before this pass. The new 0.49.0 changes remain uncommitted;
unrelated replay/UI work remains untouched.


## Repeated readying forecasts: baseline/index reuse — 2026-11-04

The preceding readying scoring work was committed as **5fbcc90**. This pass keeps
policy **0.49.0**, all candidate limits/order, native effects, scoring and complete
private descriptor contents unchanged. Action and event/ability target menus
now provide one synchronous actor/state-specific scope. Ready alternatives lazily
share the same authorized planning baseline and native baseline measurements;
every action/target branch still clones independently. Scope lifetime ends in
`finally`, with parent restoration for nested reads. Actor and exact state
identity prevent reuse across factions or temporary Engine probes. No private
baseline survives a menu, command, state replacement or exception.

Settled hypothetical-world control, recruitment and income queries also share
the existing read indexes. The native query order is retained. Control only
reserves damage-packet identities; this counter is not a derived-stat dependency.
Native effects execute before those read scopes, on independent clones. Actual
attack/rules checks and visibility boundaries remain intact. No card or legal
action is removed to reduce cost.

**57 focused readying regressions** include independent/shared complete descriptor
and full-menu comparisons, reordered sources/targets, independent consequence
queries, nested actors/errors, Engine probes, and fresh scopes after damage,
rotation, prohibitions, influence application, removal and generation changes.
Final validation passes strict TypeScript, **4 deck-library checks**, **299 tests
across 9 focused files**, and **33,088 full-suite tests across 503 files**. Frozen
runtime/fixture proofs tie the validation copy and physical dependency aliases
to the actual candidate bytes. No gameplay/scoring version bump is needed;
frozen runtime hashes distinguish the optimization.

Artifacts: `.b5-experiments/ready-forecast-optimization-2026-11-04/`. The main
`results-final/` compares seven identical scenarios old/new, alternating version
order: the previous three curated cases, exposure seeds **230131 / 230137**, and
previous additional seeds **230149 / 230153**, now paired. Baseline is the frozen
pre-optimization **0.49.0** candidate/exposure source from the readying-card pass,
not the earlier 0.48.0 policy. The exposure deck remains separately labeled and
byte-identical between versions. The production deck library is untouched.

Main: **14 finished games, 13,492 accepted commands, zero rejections, 14 complete
10 ms CPU profiles**. All seven pairs have identical full command traces, turns,
winners and complete per-card telemetry. The evaluator stops on any mismatch.
Workers run sequentially after tests, with the same 1,536 MiB heap cap,
2,500-command cap and 600-second wall timeout. CPU profiles, phase/command timing,
heap/RSS samples, seeds/config, source manifests/proofs and OS samples remain
saved. `verify-final.py` validates all profile/source/test data and dependency
identity; `comparison-final.json` preserves the complete pair results.

Main matched elapsed **233.12 to 228.83 s (-1.84%)**; CPU **275.78 to 269.91 s
(-2.13%)**. Sampled inclusive ready-forecast ancestry **10.396 to 9.324 s
(-10.31%)**. The ancestry includes `readyActionControlPreviews`, its new context
and measure helpers; it excludes the scope wrapper around the full action menu,
which would wrongly attribute unrelated forecasts to readying. Categories include
children and overlap; these are approximate 10 ms samples, not exact additive
CPU timers. Six elapsed pairs improve, one is **1.76% slower**. Individual changes
are **-0.29%, -0.13%, -3.69%, -6.00%, -1.15%, +1.76%, -0.88%**. Case 4 has no
readying exposure yet is 3.69% faster, illustrating background/JIT variability;
the small overall gain is descriptive, not a universal speed guarantee.

Main exposure 230131: **29.44 to 27.67 s**, same **933 commands**; ready samples
**4.389 to 3.414 s**. Exposure 230137: **55.35 to 54.72 s**, same **1,389 commands**;
ready samples **2.126 to 2.034 s**. The previous scoring batch had very different
absolute durations, including 52/101-second candidates; do not attribute that
historical variation to this optimization. Claims use the current paired runs.

To check a small gain against that variation, a fresh `repeat-results/` runs
exposure **230131** in **old/new/new/old** order using exactly the same frozen
sources, budgets and profiling. **Four finished games, 3,732 accepted commands,
zero rejections, four complete profiles**. Every repeat matches the main pair's
trace, turns, winner and per-card telemetry. Baseline **28.590 / 28.486 s**;
candidate **28.778 / 27.589 s**. Median **28.538 to 28.184 s (-1.24%)**. One new
run is slightly slower than both baselines, so retain uncertainty. Ready ancestry
across the two runs per version falls **8.347 to 6.786 s (-18.70%)**. This supports
less ready-forecast work while whole-match benefit remains modest. Raw repeats,
OS logs, `verify-repeat.py`, `comparison-repeat.json` and the repeat sample
breakdown are preserved separately; no original result is overwritten.

Main median sampled per-game peak heap **160.77 to 157.17 MiB**, RSS **343.66 to
341.95 MiB**. Main maxima: heap **168.48 to 166.53 MiB**, RSS **391.91 to
384.06 MiB**. Some individual cases increase: exposure 230137 heap **133.15 to
165.26 MiB**. Repeats likewise show allocator/GC variation: baseline heap
**164.96 / 157.13 MiB**, candidate **161.59 / 170.86 MiB**; baseline RSS
**370.88 / 350.52 MiB**, candidate **378.29 / 349.07 MiB**. Across all nine
candidates the highest sampled peaks are therefore **170.86 MiB heap /
384.06 MiB RSS**, versus **168.48 MiB / 391.91 MiB** across baselines. This does
not establish a consistent memory reduction or retained-heap/leak behavior.

Main maximum apply command **492.74 to 435.73 ms**; p95 values are preserved per
pair rather than averaged. The earlier 772 ms peak did not reproduce at that
value in the baseline, so do not claim this change alone eliminated it. Broader
forecasts still dominate: sampled economy/protection **20.95 to 21.09 s**,
cloning **19.15 to 18.05 s**, public reconstruction **17.61 to 16.79 s**, and
fixed support **8.46 to 8.37 s** across the main seven pairs. Categories overlap.
Main OS samples **94**, median CPU **14.44%**, range **11.41–24.04%**, minimum
free memory **28.75 GiB**. These larger paths remain potential future targets;
this pass changes only repeated readying preparation/read work.

Total optimization evidence including repeat: **18 finished profiled games,
17,224 accepted commands, zero rejections and 18 complete CPU profiles**. Keep
source/test/alias verification, all raw profiles and timing/resource records,
main/repeat analysis scripts and configuration. The optimization remains
uncommitted; unrelated replay/UI work is preserved.


## 2026-11-04 — Ambassador offer scoring and single native rotation payment

Committed the preceding readying-forecast reuse as **07e677c**. This subsequent
uncommitted card batch is policy **0.50.0**, covering **owner:1681 What Do You
Want?** and **owner:1686 Who Are You?**. See the ambassador-offer section in
`docs/contextual-control-scoring.md` for scope and conservative fallbacks.

Rules evidence: supplied owner-pool text and `docs/mark-events-batch.md` identify
actual faction ambassadors and the native mark/elder pipeline. R2 local p138
e8/e13 (1999-01-26) supports actual ambassadors; protected-mark reversal is
covered by p82 e6. **owner:1084 Personal Enemies** says the controller must apply
1 influence to rotate the ambassador. R1 v1.3b (2000-03-10), influence application
and rotation, and the shared native rotateCard implement one payment. The local
2006 errata and decision searches contain no named override requiring two.
The earlier R3 worksheet was inaccessible; no unseen ruling is asserted.
The offer resolver's duplicate explicit payment has been removed, retaining
the shared rotation pipeline and exact actual payment delta for reversal.

Forty-eight new regression cases cover both event families, public acceptance
history, all response subsets, noncooperation and kingmaking, actual Sheridan
mark amounts, prohibited marks, power-bearing agendas, Elder Races Triumph,
held/remaining/uncertain/known-top draw demand, foreign hidden-information
invariance, publicly revealed event reuse, quote/live parity, unsupported and
legacy fallback, surcharge payment/temporary influence/reversal, and native
neutralization. Winner-candidate extraction is byte-identical after whitespace
normalization; its SHA-256 proof is retained in the experiment directory.

Final evidence lives in `.b5-experiments/ambassador-offers-2026-11-04/` with
`final-v2` names. The earlier `final` snapshot was superseded before any match
worker; its mixed development validation is not a final gate. V2 freezes source
and dependency aliases before focused/full validation and sequential 10 ms
CPU-profiled matches, retaining phase/command timings, heap/RSS samples, seeds,
source/test hashes, configuration and host resource samples.


Final V2 validation: **329 focused tests / 10 files**, then **33,136 tests /
504 files**, strict TypeScript and four deck checks all pass. Source, physical
dependency aliases, test hashes and frozen manifests verify byte-for-byte.
No tests overlap timing workers. Ten sequential games finish, **7,937 accepted
commands, zero rejected commands, ten complete 10 ms CPU profiles**. Three
baseline/candidate pairs use training cases 1, 2 and 4; four additional candidate
seeds are 230171, 230183, 230189 and 230201. Raw configuration, profiles, phase
and memory samples, `comparison-final-v2.json`, `verify-final-v2.py` and
`helper-sample-costs-final-v2.json` remain under the experiment directory.

The two reviewed events receive **487 modeled hand-offer decisions out of 594**
across seven candidate games; the other 107 retain the conservative unsupported
fallback. Five candidate plays occur (three What Do You Want?, two Who Are You?).
The paired baseline plays the two events eight times; changed decisions are
expected, and a lower play count is not itself a quality metric. Forty-eight
focused native/decision regressions provide the distinguishing correctness
proofs, including actual eventual victory and avoiding rival kingmaking.

Paired elapsed totals **88.685 to 85.150 s (-3.99%)**, CPU **104.513 to
100.531 s (-3.81%)**, but commands change **2,493 to 2,197**. Two traces change;
the no-offer control stays identical at 948 commands, **48.116 to 47.718 s**.
Do not claim a behavior-preserving speedup. Aggregate elapsed per command rises
**35.57 to 38.76 ms (+8.95%)**. In particular, case 2 takes **12.609 to 21.010 s**
with 613 to 604 commands; its sampled new offer-forecast ancestry costs **8.229 s**,
consistent with substantial new evaluation work rather than only a longer game.
Across the three paired candidates that ancestry is **10.989 s**, and across
four additional seeds **23.211 s**. Inclusive 10 ms samples are approximate and
overlap cloning/reconstruction categories. Repeated native response-scenario
preparation is a clear next performance target; no persistent cache is added
in this correctness pass. Maximum paired apply command **472.36 to 491.92 ms**;
additional-seed maximum **430.39 ms**. Preserve per-pair p95 values in the JSON.

Paired median sampled peak heap **137.44 to 162.70 MiB**, RSS **355.51 to
351.42 MiB**. Paired maxima heap **174.49 to 171.81 MiB**, RSS **380.52 to
364.51 MiB**. Additional-seed medians heap **176.61 MiB**, RSS **341.74 MiB**;
maxima heap **186.70 MiB**, RSS **356.07 MiB**. Across all seven candidates the
largest sampled peaks are **186.70 MiB heap / 364.51 MiB RSS**. The higher median
heap is material; these sampled peaks do not establish retained-heap or leak
behavior. Host samples: 56, median CPU **14.13%**, range **11.90–22.63%**, minimum
free memory **28.59 GiB**. New card changes remain uncommitted; unrelated replay
and UI work is preserved.


## 2026-11-05 — Repeated ambassador response preparation

Committed the preceding card/rules fixes as **36e8759**. This subsequent
uncommitted optimization retains policy **0.50.0** and the reviewed scoring.
The measured target is the ambassadorOfferPreviews ancestry from the preceding
run, including repeated authorized-world reconstruction and native outcome
victory clones. Implementation and limits are recorded in the response-scenario
preparation section of `docs/contextual-control-scoring.md`.

Within an action/response menu, exact observer and MatchState identity guard
one lazily prepared authorized baseline. Foreign announcement reuse additionally
requires the same source and event actor. Accept and decline keep separate
scenario loops and failure handling, sharing only initial preparation. No
scenario, validation, payment or effect is omitted. Read-only measurements share
existing derived-stat indexes; native mutations remain outside those scopes.
The final native victory probe consumes the already isolated, fully measured
outcome world, using a fresh Engine wrapper, instead of deep-cloning it again.
The initial baseline still gets its own clone. Worlds never persist across
menus/commands; no public/private decision descriptors are globally cached.

Forty new tests (88 ambassador-offer tests total) compare complete independent
and scoped descriptors, both source families/copies/orderings, full action menus,
foreign response choices, actor and MatchState boundaries, nested/exception
cleanup, output isolation and next-menu freshness. Consumed native winner probes
are compared with independent clones across victory/Shadow War/temporary elder
influence/rotation payment/neutralization/unsupported-return cases. Original
48 native scoring/rules/privacy regressions remain unchanged.

The headless Node experiment is `.b5-experiments/response-preparation-2026-11-05/`.
The baseline is the exact preceding frozen **0.50.0** source at
`ambassador-offers-2026-11-04/candidate-source-final-v2`; final candidate artifacts
use **final-v2** names. Earlier `final` validation was superseded before match
workers solely to restore original mixed line endings on unchanged source lines;
`line-ending-preservation-proof.json` verifies identical normalized code. Its
snapshot/logs remain separate. No original result is overwritten.

The preliminary `results-dev` pair (same scoring, pre-cleanup line endings) is
separate evidence, not part of the final aggregate: seed 5113, **604 commands per
version**, identical trace/winner/turns/full per-card telemetry, zero rejections,
two complete 10 ms profiles. Elapsed **37.903 to 35.769 s (-5.63%)**; sampled offer
ancestry **14.955 to 12.781 s (-14.53%)**. Peak heap **149.23 to 153.47 MiB**, RSS
**353.23 to 355.70 MiB**. These memory readings do not establish a reduction.
Final measurements must compare fresh sequential workers, alternating version
order, with no validation jobs overlapping them; no browser/render/GPU latency
claim is made. Frozen manifests/decks, source and test/alias hashes, Node/device
metadata, configuration, seeds, phase/command timings, CPU profiles, sampled
heap/RSS and host-resource samples are retained. No asset warmup is used in this
headless match workload. Rollback is limited to this engine preparation/read
change and its regressions/docs; retain the committed card/rules fixes and
unrelated replay/UI work.


Final V2 gate: **369 focused tests / 10 files**, then **33,176 tests / 504 files**,
strict TypeScript and four deck checks all pass. Source/test hashes and physical
package aliases match validation and frozen candidate bytes. Frozen input
comparison verifies that **only engine.ts and its dependency alias differ**
from the 36e8759 baseline; all other runtime/card/deck/harness inputs are identical.
`verify-final-v2.py`, `source-proof-final-v2.json`, `test-proof-final-v2.json` and
`frozen-differences-final-v2.json` retain these checks.

Seven exact paired scenarios (the previous three comparison cases plus seeds
230171, 230183, 230189 and 230201) finish in alternating baseline/candidate order:
**14 finished games, 10,888 accepted commands, zero rejections, 14 complete
10 ms CPU profiles**. Each version executes **5,444 commands**. Every pair has
identical trace hash, winners, turns and **complete per-card telemetry**. Across
each version the reviewed cards have 594 hand-offer decisions, 487 modeled and
107 conservative fallbacks, with the same five plays. No prediction coverage or
response subset was removed. All games stay within the original 2,500-command,
600-second and 1,536 MiB heap budgets. Timing workers are sequential and start
only after full validation ends.

Elapsed total **178.989 to 173.150 s (-3.26%)**; CPU **214.687 to 207.937 s
(-3.14%)**. Elapsed per command **32.88 to 31.81 ms**. Every paired whole-match
time improves in this run, ranging **0.91–7.10%**. The main slow seed 5113 falls
**20.513 to 19.057 s (-7.10%)**. The no-offer control's identical trace takes
**47.049 to 46.136 s (-1.94%)**, indicating measurement noise/environment drift;
do not attribute every observed whole-match difference solely to this change.
The separate preliminary seed-5113 pair is directionally consistent but remains
outside this final aggregate.

Approximate inclusive CPU-sample ancestry for ambassador offers falls
**32.772 to 27.802 s (-15.16%)**. Whole-match cloneMatchData ancestry falls
**18.038 to 15.291 s (-15.23%)**; public reconstruction **17.520 to 15.715 s
(-10.31%)**. Categories include descendants and overlap; these are not independent
stopwatch timings. Preserve `helper-sample-costs-final-v2.json` and
`target-cost-comparison-final-v2.json`. Maximum apply command **422.88 to
408.16 ms**. Apply p95 improves in six pairs; seed 230201 rises **56.22 to
58.24 ms**. Retain per-pair p95 values rather than averaging them. Broader native
play/pump/victory queries still account for offer time; this pass does not
change their rules or approximate their effects.

Memory is mixed and the higher sampled heap is material: median per-game
sampled peak heap **142.41 to 157.45 MiB (+10.57%)**, maximum **160.96 to
173.65 MiB**. Median sampled peak RSS **341.54 to 325.66 MiB (-4.65%)**, maximum
**361.73 to 351.85 MiB**. Even the no-offer control varies in heap **123.68 to
150.85 MiB**, so these peaks are sensitive to allocator/GC timing. They do not
establish retained-heap behavior or a leak, and the implementation's reduced
copying is not evidence of an overall memory reduction. Scoped preparation can
keep one baseline alive for the rest of its menu; it is cleared in finally and
never retained across commands. Host samples: **72**, median CPU **12.72%**,
range **10.50–42.38%**, minimum free memory **27.95 GiB**. Machine: Node
**v26.11.1**, Intel **i7-12700KF**, **20 logical CPUs**. This is a measured headless
simulation benefit on one machine, not a browser latency or universal speed claim.

Keep final `results-final-v2/` raw profiles, per-command/phase/memory records,
seeds/configuration, frozen sources, verification and analysis scripts and OS
samples. Including the separately labeled preliminary pair, this optimization
has **16 completed profiled games, 12,096 accepted commands, zero rejections and
16 complete CPU profiles**. The optimization remains uncommitted; unrelated
replay/UI changes are preserved.


## 2026-11-05 — The Long Night and Vorlons Ascendent

Committed the response-preparation optimization as **ca12037**. This subsequent
card-scoring batch is **0.51.0**: **owner:1495 The Long Night** and **owner:1646
Vorlons Ascendent**, both already enabled for published-original-v1. The preceding
seven-game 0.50.0 telemetry showed The Long Night's two hand offers unmodeled;
Vorlons Ascendent had no offers. The older 0.43.0 run likewise identified the
family as a remaining gap. This is a benefit/decision-model change, not a new
native card implementation or enablement.

Supplied owner-pool printing text and the existing native aftermath behaviors
require an own character who supported the won conflict and has the corresponding
mark. Each independently gives the elder **one influence** and the character
**one mark**. Native execution determines actual prevented gains, agenda power,
mark totals, current eligibility and costs. These effects are deliberately not
treated as the ambassador event's elder gain equal to marks actually added.
Existing `phase4-primitives.test.ts`, the owner-card matrix and forty new
`heuristic-elder-aftermaths.test.ts` cases provide native and decision oracles.
No published rule or source interpretation is changed.

The forecast resolves each target through finishAftermathPlay in an authorized
clone. Current power and native end-turn eligibility are compared separately;
permanent elder influence and actual Elder Races Triumph/lock rules are used.
Mark-resource estimates depend on held cards and exact known remaining copies,
including disclosed positions, never actual unknown order or opposing hands.
Resolution forecasts credit only already committed margins for reviewed direct
currency rewards, not new Action Round participation/attacks/agenda activations.
Native Morden cases distinguish a real later committed contribution from an
uncommitted imaginary action. Root quotes consider eight targets; actual target
menus retain every legal option and individually re-evaluate each selected target.
Quotes stay chooser-only and retain the prior consumed-world victory optimization.

Concealed tables, off-table targets, unknown end-turn returns and unsupported
mandatory continuations conservatively withhold forecasts. An existing native
own-supporting-with-mark enumeration can retain a supporter after it leaves the
table; this policy does not exploit that record and does not alter its rules.
Broader future resistance/leadership plans, arbitrary complex conflict rewards
and complete successor-card playability remain outside this bounded estimate.
No positive static mark bonus substitutes for missing evidence.

Final frozen sources, source/test/alias proofs, validation logs, configuration,
CPU profiles, phase/command timings, sampled heap/RSS, seeds and OS resource logs
are under `.b5-experiments/elder-aftermaths-2026-11-05/` with `final-v2` names.
Baseline is the exact optimized 0.50.0 source at
`response-preparation-2026-11-05/candidate-source-final-v2`. Timing comparisons
use fresh sequential workers, alternating paired order, after validation finishes,
with 10 ms CPU sampling and the unchanged 2,500-command/600-second/1,536 MiB
budgets. The three paired seeds/configurations repeat cases 1, 2 and 4; additional
candidate seeds 230219, 230233, 230239 and 230257 rotate the four standard seats.
No deck or card-list changes are made for exposure. These matches measure
completion, observed coverage and cost, not competitive strength.


Final V2 verification: **446 focused tests / 12 files**, then **33,216 tests /
505 files**, strict TypeScript and four deck checks all pass. Source/test/alias
hashes match the validated frozen revision. Frozen baseline/candidate comparison
finds exactly six changes: engine.ts, heuristic-agent.ts and rules-api/index.ts,
and their physical dependency aliases. Every other runtime/card/deck/harness
input remains identical. `verify-final-v2.py`, source/test proofs and
`frozen-differences-final-v2.json` retain those checks. The gate runs in the
established isolated validation snapshot; unrelated in-progress replay/UI work
is preserved rather than incorporated into this scoring experiment.

Ten sequential games finish: **7,745 accepted commands, zero rejections, ten
complete 10 ms CPU profiles**. The three pairs each have identical command counts
and winners; one trace changes (case 1, which plays The Long Night), two remain
identical. Paired command count is **2,197 per version**; four additional candidate
seeds contribute **3,351 commands**. The Long Night has **ten modeled hand offers,
zero unmodeled offers and three aftermath plays** across seven candidate games.
The baseline has two offers, both unmodeled and never selected. Vorlons Ascendent
has **no legal offers in these games**; its scoring/native-command behavior is
proved by focused family tests, not match selection frequency. This
small cohort does not establish competitive strength, optimal coefficients or
coverage of every future tactical plan.

Timing is strongly variable, so make **no speedup claim** from the aggregate.
Paired totals are **129.366 to 100.277 s**, CPU **143.390 to 114.641 s**, but the
identical control trace alone is **95.298 to 65.987 s**. The **exact same frozen
0.50.0 source, seed/configuration, trace, winner, turn count and full per-card
telemetry** took **46.136 s** in the preceding experiment. Cross-run source hashes
and those fields verify this in `timing-variance-final-v2.json`. The batch does
not identify the machine/runtime cause. Case 1 is effectively equal **15.458 to
15.461 s**; case 2 **18.610 to 18.830 s (+1.18%)**. New elder-aftermath ancestry
accounts for only **10.6 ms sampled in paired candidates / 645.6 ms across all
seven candidates**, and none in the slow control. Sampling estimates are coarse,
inclusive and not independent stopwatch measurements. Additional candidate total
**192.359 s / 3,351 commands**. Maximum paired apply command is **957.06 ms baseline
/ 897.12 ms candidate**; additional-seed maximum **554.33 ms**. Every profile is
complete; retain per-pair p95 and top-command records instead of hiding the spikes.

Memory: paired median sampled per-game peak heap **151.88 to 164.45 MiB**, RSS
**327.15 to 347.38 MiB**. Paired maxima heap **164.38 to 166.50 MiB**, RSS
**366.45 to 366.96 MiB**. Additional-seed medians **155.99 MiB heap / 333.12 MiB
RSS**, maxima **174.87 / 352.72 MiB**. Across all seven candidates the largest
sampled peaks are **174.87 MiB heap / 366.96 MiB RSS**. These higher matched
medians are material and do not establish retained-heap/leak behavior or an
allocation cause. No persistent cache is introduced; each quote releases its
isolated native worlds. Host samples: **85**, median CPU **13.52%**, range
**8.19–21.25%**, minimum free memory **26.17 GiB**. Sources/device metadata and
all resource checkpoints remain with the raw results.

Retain `results-final-v2/`, full and focused logs, frozen sources, source/test and
physical-alias verification, comparison/sample scripts and JSON, timing-variance
evidence and OS samples. New card-scoring changes remain uncommitted; unrelated
replay/UI modifications remain untouched.


## 2026-11-05 — Permanent participant-ability aftermaths

Committed the elder-mark aftermath scoring as **e0a49eb**. This subsequent scoring
batch is policy **0.52.0**: **owner:247 Combat Experience**, **owner:785 Learning
Experience** and **owner:1035 Older but Wiser**. All are already enabled for
published-original-v1. In the preceding cohort Combat Experience had one hand
offer, unmodeled; its two companion cards are absent from the standard deck
lists. The three share the existing native participant-ability aftermath family.
No card text, historical ruling, enablement or authoritative targeting rule changes.

Supplied text gives the participant character +1 Leadership / Intrigue / Diplomacy
respectively. The native resolver and current assigned participant are used; this
policy does not invent a choice of a different target. Native prevented gains,
VaKal's secondary Intrigue, fleet leadership, actual costs, current power/rating,
losses and victory eligibility qualify benefit. The previous fallback/static
ability valuation is not used for these three cards. See the participant-ability
section in `docs/contextual-control-scoring.md` for precise limits.

The native public-opportunity query gains a committed-only mode for resolution.
It neither rotates fresh participants nor activates agendas for free; it retains
native supported war rewards and recognizes already successful uncontested wars.
Other callers retain default behavior. Conditional future estimates run native
end-turn expiry/Ready in independent authorized worlds, stopping before ordinary
declarations. Any unresolved Ready choice or Ready hand access withholds them.
Known counts must permit a standard single free draw; exhaustion, forfeiture,
multiple mandatory draws and outstanding draw obligations are excluded. A
hypothetical next-draw definition is inserted before native Ready, never looked
up in the real draw order. Forecast leadership is admitted through native offered
actions only after declaration; extra rotation-payment branches are withheld.

Sixty-five focused cases distinguish positive native consequences from inert
stats and already-sufficient strength. They cover native full commands, committed
leader/fleet and direct-currency margins, held conditional plans, known remaining
copies/inspection/exhaustion/uncertain composition, draw-before-Ready timing,
multiple/forfeited/failed draws, unknown Ready/sustain/payment boundaries, Nowhere
but Down, native first-recipient assignment, VaKal, A Rising Power, uncontested
war accounting, snapshots/privacy and unknown foreign hands/deck-order invariance.
These are bounded consequence estimates, not complete permanent-stat valuation:
unsupported legacy conflict rewards/choices, arbitrary later actions, future
sponsorship improvements and unseen draws/plays remain outside the model.

Final evidence is `.b5-experiments/participant-aftermaths-2026-11-05/` with
**final-v4** names. Earlier final-v2/final-v3 snapshots were superseded
**before match workers** after the future draw/Ready and leadership collateral
reviews. Their source and development validation logs remain separate; neither
is claimed as the final gate. Baseline is the exact 0.51.0 source at
`elder-aftermaths-2026-11-05/candidate-source-final-v2`. Validation/runtime/physical
alias and test hashes are retained with frozen sources. Match timing runs only
after all validation jobs finish, in sequential fresh workers with 10 ms CPU
profiles, phase/command timings, sampled heap/RSS, host samples and original
2,500-command / 600-second / 1,536 MiB budgets. Three pairs repeat seeds/configs
1, 2 and 4; additional seeds 230269, 230281, 230293 and 230303 rotate standard
seats. No default deck is changed for exposure. This assesses legality, observed
coverage and resource cost, not competitive strength or globally optimal weights.

Final validation passed: **33,281 tests across 506 files**, including 65 new
participant-aftermath cases; the focused gate passed 511 tests across 13 files.
Strict TypeScript and all four deck-library checks passed. The final verifier
confirmed frozen source/test provenance and all ten complete CPU profiles.

The ten games completed **7,338 commands with zero rejections**. All three paired
traces and winners were unchanged (2,197 commands per version). Matched elapsed
time was 79.486 s baseline versus 78.721 s candidate (-0.96%); CPU was 93.985 s
versus 93.719 s (-0.28%). Individual elapsed changes were effectively 0%, +1.02%
and -2.10%. These are comparable timings, not evidence of a speed improvement.
Matched maximum apply time was 410.92 ms versus 397.65 ms. Median per-game peak
heap was 166.10 versus 164.29 MiB; median peak RSS was 345.44 versus 361.11 MiB
(+15.67 MiB). Candidate maxima across all seven games were 178.24 MiB heap and
374.34 MiB RSS. These are sampled process peaks, not retained-memory measurements;
this batch does not establish a memory reduction or absence of a leak.

Combat Experience was offered once in the additional games, received the new
contextual quote, and was declined. It was not offered in the matched pairs.
Learning Experience and Older but Wiser are absent from the default decks and
were not offered; their evidence is fixture coverage. Therefore these matches
validate observed operation/resource cost, not improved card use or win rate.
No participant-quote CPU samples occurred in the matched pairs, so those timings
cannot measure the new forecast's active-path cost. Remaining profile samples
continue to concentrate in ambassador offers, public reconstruction, contextual
opportunities and cloning; inclusive categories overlap and must not be summed.
Detailed results are retained in `results-final-v4`, `source-proof-final-v4.json`,
`test-proof-final-v4.json`, validation logs and `system-samples-final-v4.jsonl`.

## 2026-11-05 — Exercises of the Mind and Into Their Own, policy 0.53.0

This batch extends the native participant-ability quote to `owner:468` Exercises
of the Mind (+2 Psi) and `owner:709` Into Their Own (+2 Diplomacy to the native
eligible assistant). It reuses the existing consequence query without adding
static ability value or another forecast layer. The previous 0.52.0 participant
work remains uncommitted; the baseline is its exact frozen
`participant-aftermaths-2026-11-05/candidate-source-final-v4`, based on commit
`e0a49eb`. No commit was requested for this batch.

The two cards use existing enforced native semantics. Source text, target
assignment, effective assistant traits, native prevented gains, committed
resolution strength (including a legitimate revealed Psi substitution) and
conditional known-resource estimates determine benefit. Unsupported inspection
rewards/complex continuations remain outside the consequence estimate; no
competitive strength or complete permanent-ability valuation is claimed.
Twenty-one new regressions accompany the existing 65 participant cases.

Evidence is `.b5-experiments/two-point-aftermaths-2026-11-05/`, final-v1. It freezes
runtime sources, physical aliases, tests and provenance before final validation.
Timing workers start after validation, run sequentially with 10 ms CPU profiling,
phase/command timings, sampled heap/RSS and host CPU/free-memory samples. Budgets
remain 2,500 commands, 600 seconds and 1,536 MiB heap per game. Three pairs repeat
original cases 1, 4 and 5 (standard, home-deck control and Psi Corps lineups).
Four fresh candidate seeds 230317, 230327, 230341 and 230353 rotate the existing
case-5 lineup. Default decks are unchanged: Psi Corps contains Exercises of the
Mind; Into Their Own is absent and requires fixture evidence. Development logs
are separate from the final gate; an early test-launch Temp rename failure was
resolved with a workspace-local Temp directory before tests ran.

Final validation passed **33,302 tests across 507 files**, including all 21 new
cases; the focused gate passed 532 tests across 14 files. Strict TypeScript and
all four deck-library checks passed. The verifier confirms workspace/validation/
frozen-runtime source and test hashes, exactly the expected canonical and
physical-alias engine/scorer changes, and ten complete 10 ms CPU profiles.

All ten games finished: **7,893 commands, zero rejections**. The three matched
pairs preserve exact traces and winners (2,310 commands each version). Total
matched elapsed time was 83.541 s baseline versus 84.790 s candidate (+1.50%);
CPU was 98.686 versus 101.641 s (+2.99%). Per-pair elapsed changes were +2.88%,
+2.48% and -1.36%. Neither card was offered in these pairs, so these timings
measure ordinary menu overhead/noise, not the active new forecast's cost. No
performance improvement or statistically established regression is claimed.

Matched median per-game sampled peak heap was 165.02 versus 156.40 MiB; median
peak RSS was 353.92 versus 351.86 MiB. Across all seven candidate games, maxima
were **184.13 MiB heap / 358.82 MiB RSS**. This is sampled process-peak evidence,
not retained-memory measurement or a leak test; the smaller matched medians do
not establish a memory optimization.

Fresh candidate games offered Exercises of the Mind **42 times**, all with the
contextual quote and zero unmodeled offers; none selected it. Participant-quote
helper ancestry accounts for approximately **1.224 s** of inclusive CPU-profile
samples across those four games (114.040 s total elapsed). These inclusive sample
categories overlap and are approximate; they are not independent per-offer
latencies. Into Their Own had no offers and its card-specific evidence remains
fixtures. Positive native play is covered in both cards' regressions. These games
validate observed legality, completion and resource cost, not improved win rate
or exhaustive useful-card detection. Unsupported complex Psi inspection rewards
remain a deliberate limitation. Raw results, source/test proof, host samples,
comparison JSON and helper sample costs are retained with final-v1 names.

## 2026-11-05 — Direct currency aftermaths, policy 0.54.0

Committed the preceding participant/two-point scoring as **e7f093a**. This batch
models Loss of Face (`owner:831`), What Were You Thinking? (`owner:1682`) and
Twisting the Knife (`owner:1571`) from native influence/power/payment and victory
consequences. The scorer compares actual changes rather than printed amounts,
recognizes floors and self-harm, and preserves an own income card below ten unless
it produces an actual immediate victory. The native legality/reward-history and
zero-support checks remain authoritative. Missing safe quotes are explicitly
unmodeled. There are 29 new command, context, legality and isolation regressions.

Evidence is `.b5-experiments/currency-aftermaths-2026-11-05/`, final-v1. Baseline
is exact policy 0.53.0 `two-point-aftermaths-2026-11-05/candidate-source-final-v1`.
Canonical/physical-alias runtime and test hashes are frozen before final gates.
Default decks remain unchanged. Three normal pairs repeat original cases 1, 2
and 4; four fresh standard-lineup candidate seeds are 230389, 230393, 230399 and
230407. Because all three cards are absent from default decks, two additional
candidate-only **exposure** games (seeds 230449, 230467; rotations 0, 1) use a
separate frozen library with cloned standard decks named `currency-exposure-*`.
Each clone adds three copies of each reviewed card; original openings remain.
Their only frozen-input difference from the candidate is `tools/default-decks/seed.json`.
These are artificial exposure workloads, not default-deck or paired strength
results. Full timing workers run sequentially after validation, with 10 ms CPU
profiles, command/phase timings, sampled heap/RSS and host CPU/free-memory samples;
budgets remain 2,500 commands, 600 seconds and 1,536 MiB per game. All raw sources,
seeds/configurations, profiles and separate development logs are retained.

Final gates passed: **33,331 tests across 508 files**, including all 29 new
regressions; the focused gate passed 561 tests across 15 files. Strict TypeScript
and all four deck-library checks passed. Final verification confirmed frozen
workspace/validation/runtime/test provenance, the six expected canonical and
physical-alias engine/scorer/API changes, the exposure seed as its sole additional
input difference, and **12 complete CPU profiles at 10 ms**.

The twelve games completed **9,051 commands with zero rejections**. All three
normal paired traces and winners were identical (2,197 commands per version).
Matched elapsed time was 79.196 s baseline versus 79.261 s candidate (+0.08%);
CPU was 93.767 versus 94.282 s (+0.55%). Per-pair elapsed changes were -1.66%,
-0.42% and +0.90%. These timings are effectively unchanged in this small sample,
with no measured optimization or statistically established regression. Maximum
apply time was 402.06 ms baseline versus 410.97 ms candidate in the pairs; maximum
across additional standard/exposure games was 496.00 ms.

Matched median per-game sampled peak heap was **157.16 to 164.73 MiB (+7.57)**;
median peak RSS was **356.05 to 352.90 MiB (-3.16)**. Across all nine candidate
games, maxima were **177.55 MiB heap / 365.93 MiB RSS**. The additional cohort
combines four standard and two artificial exposure games; its aggregate is not
a paired default-deck comparison. Exposure peaks individually were 173.05/365.93
and 106.08/246.36 MiB heap/RSS. These are sampled process peaks, not retained-memory
measurements or a leak test; opposing heap/RSS movements do not establish a memory
optimization or persistent growth.

No reviewed card was offered in the unchanged default-deck games. The exposure
games offered **Loss of Face four times, all modeled, with two actual aftermath
plays**. What Were You Thinking? and Twisting the Knife appeared in hands but
had no eligible source offers; their positive-play and context evidence remains
fixtures. Currency-quote ancestry contributes approximately **81.7 ms inclusive
CPU samples** in the second exposure game (8.455 s elapsed), none in the first.
These are approximate sampled costs including descendants, not independent
per-offer latencies. The exposure seed pair completed 1,488 commands. Results
establish observed legality/completion and cost only, not stronger play or win
rate. Raw normal/exposure results, source and test proof, comparison JSON, host
samples and helper sample costs remain under final-v1 names.

## 2026-11-05 — Public negation gaps in Conscription, News and Block Progress

Policy **0.55.0**, based on committed **d0b3949**. The targeted diagnostic rerun of
home-deck case 4 reproduced the old 48 Conscription and 32 News unmodeled offers.
Visibility/exception tracing did not explain them; continuation tracing identified
native `card-play-negation` choices from the public ready Ja'Doc. Diagnostics
retain profiles and resources but are instrumented troubleshooting runs, not
performance comparisons. The final uninstrumented comparison has separate frozen
sources and results under `.b5-experiments/remaining-gaps-2026-11-05/`, final-v1.

The event quote now enumerates all supported public native decline/negate replies
for Conscription, News of Galactic Import and Block Progress, measuring each
native settlement and applying our max/rivals' conservative min at the correct
response-before-unknown-draw boundary. Negated Conscription has no recruit. Actual
native payment and rating/power changes qualify outcome; a lost negator receives
no invented standalone bonus. Unsupported/private confirmations, hidden boards
and over-budget/incomplete trees still withhold the entire quote. There are 31
new regressions and no changes to card rules or default decks.

Final sources/test/runtime aliases are frozen before focused and full validation.
Baseline is exact policy 0.54.0 `currency-aftermaths-2026-11-05/candidate-source-final-v1`.
Three paired cases repeat original 1, 2 and 4. Four fresh candidate seeds 230471,
230477, 230483 and 230497 rotate the original home-deck lineup, with no artificial
card additions. The ten timing workers run sequentially after validation with
10 ms CPU profiling, command/phase timings, sampled heap/RSS, host CPU/free-memory
samples and original 2,500-command / 600-second / 1,536 MiB budgets. Diagnostics,
development validation and final evidence remain separately labeled. This batch
addresses these three cards' observed public-negation continuations; it is not a
claim that every earlier gap in all nine cards has been closed.

Final validation passed **33,362 tests across 509 files**, including all 31 new
cases. The focused gate passed 592 tests across 16 files; strict TypeScript and
all four deck-library checks passed. Source/test/runtime alias provenance and all
ten complete 10 ms CPU profiles were verified against final-v1 snapshots.

All ten games finished **7,410 commands with zero rejections**. Three paired
traces and winners were unchanged (2,197 commands each version). Matched elapsed
time rose from **83.737 to 91.244 s (+8.96%)**, CPU from 98.376 to 106.796 s
(+8.56%). The two controls without these event quotes changed -0.40% and -0.30%;
the active home case rose **47.865 to 55.497 s (+15.95%)**. Its exact same trace
rules out a longer/different game as the cause. The extra work is new native
response/consequence forecasting that the old version withheld, notably the
allowed Conscription recruit branches. This is a measured feature cost, not an
optimization. The newly introduced response preparation/descendant forecasts are
a follow-up optimization target. Inclusive sample categories overlap and cannot
be added together as independent timings.

Matched median per-game sampled peak heap was **139.97 to 165.35 MiB (+25.38)**;
median peak RSS was **346.84 to 352.44 MiB (+5.60)**. All seven candidates peaked
at **168.18 MiB heap / 353.46 MiB RSS**. Heap peaks also rose in the two controls
where event-opportunity ancestry had no samples, so these sparse process peaks
do not isolate retained response-tree memory, establish a leak, or demonstrate
a memory optimization. Maximum apply time was 425.43 to 539.95 ms in the pairs
and 654.87 ms across fresh candidates. The long fresh seed 230497 finished 1,435
commands in 125.884 s with 167.15 MiB heap / 350.76 MiB RSS peaks; its complete
profile and checkpoints are retained, rather than discarding it as an outlier.

Matched Conscription source offers were **93**, unmodeled **48 to 0**; News source
offers **40**, unmodeled **32 to 0**. Four fresh home games add **318 Conscription**
and **155 News** offers, all modeled. Neither card was played in these samples:
public responses are now evaluated, but do not make these positions beneficial.
Block Progress had no source offers; its native response/command evidence is
fixtures. Positive native play is retained in existing regressions. These are
coverage/legality/completion results, not evidence of increased win rate.

The new candidate runs still observe partial gaps in What Do You Want?, Who Are
You?, Concentrated Effort and War Footing. They also expose six unmodeled
Counterintelligence offers in fresh home seeds. Saboteurs and Total War remain
on the earlier observed list though absent from this batch's unmodeled offers.
This does not establish an exhaustive remaining-card count. Unchanged rules,
unsupported/private branches and broader strategic limits remain documented.

## 2026-11-05 — Mark-offer public negation, policy 0.56.0

This continues the uncommitted 0.55.0 public-negation work, based on committed
**d0b3949**. What Do You Want? (`owner:1681`) and Who Are You? (`owner:1686`) now
model native public negation after the ambassador acceptance choices. Each
acceptance case retains its complete bounded native response tree. Negated cases
receive no mark/elder gain, accepted-effect recipients or ambassador rotation
cost; native negator payments, power/rating, own asset losses and victory
eligibility remain measured. The scorer compares our replies by max and rival
replies by conservative min before the existing acceptance grouping.

A shared generic traversal replaces the event-only traversal; existing event
opportunity quotes retain their old shape/behavior. Synchronous ambassador
baseline preparation remains shared; distinct settlements remain isolated.
There is no new persistent cache or claimed optimization from the refactor.
The mark forest shares a 64-node budget, depth eight, eight replies per native
node and four remaining ambassadors. Incomplete/private/unsupported trees are
withheld entirely. Twenty-four additional command and boundary regressions
include all sixteen four-player acceptance subsets and explicit budget failure.
No native card rule, default deck or meaningful live choice changed.

Final evidence is `.b5-experiments/mark-negation-2026-11-05/`, final-v1. Baseline
is exact uncommitted policy 0.55.0
`remaining-gaps-2026-11-05/candidate-source-final-v1`. Workspace/validation/runtime
aliases and tests are frozen before final gates. Three pairs repeat original
cases 1, 2 and 4; four fresh standard-lineup candidate seeds 230501, 230503,
230509 and 230519 rotate seats without added exposure cards. Timing workers run
sequentially after validation, retaining 10 ms CPU profiles, command/phase timings,
sampled heap/RSS, host samples, seeds/configuration and original 2,500-command /
600-second / 1,536 MiB budgets. The prior slow home seed remains represented by
paired case 4. This batch addresses two mark-offer gaps, not every residual
partial case or all remaining cards.

The unoptimized **0.56.0 / final-v1** gate passed 33,386 tests across 510 files,
including 24 new mark cases; focused validation passed 616 tests across 17 files.
All ten profiled games finished 8,527 commands without rejections. All three
paired traces and winners were unchanged. Matched elapsed time was 90.236 to
95.376 s (+5.70%); CPU +5.14%. Active case 1 was 16.154 to 21.714 s (+34.42%),
while case 2 changed -1.39% and home control -0.27%. Case-1 ambassador-quote ancestry
rose from approximately 2.444 to 7.855 s of inclusive CPU samples; cloning ancestry
rose 1.404 to 2.188 s. These categories overlap. This identifies additional native
response evaluation, not longer gameplay, as the added work.

Matched What Do You Want? had 115 offers, unmodeled 26 to 0, and one play in both
versions; Who Are You? had 101 offers, unmodeled 24 to 0, and no matched plays.
Four fresh candidates added 123 and 279 modeled offers respectively, with three
and four plays and no unmodeled offers for either card. Matched median sampled
peak heap was 161.02 to 145.15 MiB; RSS 352.11 to 357.31 MiB. Seven candidates
peaked at 180.38 MiB heap / 369.76 MiB RSS. Sparse process peaks establish neither
retained-memory savings nor absence of a leak. These original sources, profiles,
proof and validation logs remain retained as final-v1.

A follow-up **0.56.1 / final-v2** reuses final native reads for identical canceled
worlds inside a single mark quote. It compares the complete serialized isolated
state, keeps at most four keys/524,288 serialized characters, caches no successful
plays or Engine objects, and expires on return. Native replies still all execute.
There are four additional reuse/payment/freshness regressions (28 mark tests in
total). Final-v2 has separate validation-v2, source/test proofs and frozen input.
It repeats the identical ten game specifications against policy 0.55.0, then adds
a direct 0.56.0 versus 0.56.1 case-1 pair under the same profiling/memory/budget
settings. The direct optimization pair is separate from the three feature pairs
and four fresh games. No optimization is claimed merely from reduced fixture
measurement counts; final rerun results qualify runtime and memory benefit.

**Final retained build is 0.56.1 / final-v2.** Its full gate passed **33,390 tests
across 510 files**, including all 28 mark tests; the focused gate passed 620 tests
across 17 files. TypeScript and all four deck-library checks passed. The verifier
confirmed workspace/validation-v2/frozen runtime and test hashes, the six expected
feature-file/alias differences, the four expected optimization-file/alias
differences, and **12 complete CPU profiles at 10 ms**.

The twelve games finished **9,817 commands with zero rejections**. The three
feature pairs preserve exact traces and winners (2,197 commands per version).
Against 0.55.0, matched elapsed time was **92.872 to 97.646 s (+5.14%)**, CPU
109.297 to 113.595 s (+3.93%). The added feature still has a measurable cost;
it is not removed by the local reuse. Additional known-response evaluation is
the new work, not extra game commands. Four unchanged-spec fresh candidates
finished 4,133 commands in 168.421 s; their unoptimized earlier total was 169.750 s,
a descriptive -0.78% comparison across separate batches, not a randomized pair.

The separately paired optimization comparison (0.56.0 versus 0.56.1, seed 5101
standard lineup/rotation zero) preserved the exact trace and winner over 645
commands: **21.318 to 20.730 s (-2.76%)**, CPU **25.624 to 25.250 s (-1.46%)**.
Apply-phase maximum changed 488.55 to 465.94 ms. This one pair supports only a
modest local runtime benefit, not a broad or statistically established speedup.
The fixtures demonstrate fewer final measurements in equivalent worlds; native
reply execution and adverse-branch coverage remain unchanged.

Matched feature-pair median per-game sampled peak heap was **135.22 to 165.45 MiB**;
median peak RSS **328.21 to 350.59 MiB**. All eight final candidate games, including
the optimization run, peaked at **175.14 MiB heap / 387.86 MiB RSS**. The direct
optimization pair itself sampled 140.27 to 173.11 MiB heap and 378.81 to 320.50 MiB
RSS. These opposing process-peak movements do not isolate retained cache memory
or demonstrate memory savings. Its key retention is structurally bounded to four
entries/524,288 serialized characters (about 1 MiB UTF-16 storage), local to one
quote; no Engine objects or cross-command data are retained. Maximum apply time
was 538.37 to 543.66 ms in the feature pairs, with 713.27 ms across fresh games.

Final source-offer coverage is unchanged from the successful unoptimized batch:
What Do You Want? **115 matched offers, 26 to 0 unmodeled, one play**; Who Are You?
**101 matched offers, 24 to 0 unmodeled, no matched plays**. Fresh core candidates
add **123/279 offers, all modeled, with three/four plays** respectively. These
counts exclude the duplicate direct optimization pair. They establish observed
coverage, legality and completion, not improved win rate. Unsupported hidden,
confirmation and over-budget forests still withhold entire quotes. The earlier
remaining gaps in Concentrated Effort, War Footing, Saboteurs and Total War remain;
additional recent workloads have also exposed Counterintelligence and Coordinated
Fire gaps. No exhaustive total-card coverage is claimed.

## 2026-11-05 — Concentrated Effort and Total War, policy 0.57.0

Continues the uncommitted 0.55/0.56.1 work, based on commit **d0b3949**.
Concentrated Effort's native public-negation continuation is now modeled through
the shared bounded reply tree. Actual paid influence, power/rating and own asset
losses qualify each leaf, including canceled events. Conditional extra-conflict
plans preserve the prior held-card/disjoint-participant/opposition/budget checks.
No unknown future draw or automatic readiness is added. Total War now uses native
military-agenda outcomes instead of a broad establishment/replacement estimate,
including won-contested income, actual target loss/floors, lost incumbent effects,
Diplomacy/Doom consequences, sponsorship/control/recruitment costs and supported
conditional future plans. Unsupported hidden/major/unknown incumbents and council
vote continuations remain withheld. There are 25 new regressions (10 Concentrated
Effort and 15 Total War); native rules and default decks are unchanged.

Final evidence is `.b5-experiments/conflict-agenda-gaps-2026-11-05/`, final-v1.
Baseline is exact policy 0.56.1
`mark-negation-2026-11-05/candidate-source-final-v2`. Frozen runtime, physical aliases
and test/source provenance precede final validation. Paired workloads repeat the
standard seed 5101 rotation zero, the exact saved standard seed **230501** with
Total War source offers, and the original home-deck seed 5101 rotation two. Four
fresh standard-lineup seeds **230531, 230533, 230537, 230539** rotate seats. All ten
workers run sequentially after validation with 10 ms CPU profiles, phase/command
timings, sampled heap/RSS, host CPU/free-memory samples, original 2,500-command /
600-second / 1,536 MiB budgets and unchanged deck specifications. Changed choices
are permitted for this scoring feature; trace changes must be separated from
implementation overhead. This is bounded contextual coverage, not an exhaustive
remaining-card count or evidence of improved competitive win rate.

Final validation passed **33,415 tests across 512 files**, including all 25 new
cases. The focused gate passed 693 tests across 20 files. Strict TypeScript and
all four deck-library checks passed. Source/test/runtime alias hashes, expected
canonical and alias engine/scorer/API changes and ten complete main CPU profiles
were verified. The separate targeted pair also verifies both frozen source
manifests and two complete 10 ms CPU profiles.

The main ten games finished **8,984 commands with zero rejections**. Two scoring
pairs changed their traces (645 to 640 and 1,272 to 1,267 commands), while retaining
the same winners. The home control preserved its exact 948-command trace/winner.
Main paired elapsed time was 146.054 to 157.381 s (+7.75%); CPU +6.47%. Per-case
elapsed changes were +3.30%, +13.62% and +1.51%. These are changed-policy workloads,
not a pure overhead comparison or a speed improvement. The unchanged home control
remained close; extra native agenda evaluation and changed decisions both matter
in the affected games. Maximum main apply time was 782.98 ms baseline versus
670.91 ms candidate; fresh-candidate maximum was 482.67 ms. All raw timing spikes
and profiles remain retained.

Seed attribution correction: **230501** was a saved Total War-offer workload,
but its baseline offers were already marked modeled. The earlier **34 unmodeled**
offers came from **230503 / rotation 1**. A separate sequential, profiled pair in
`targeted-total-war/` reruns that exact specification after the main batch, with
separate config, host samples, profiles and verified-comparison JSON. Both games
finished with zero rejections: baseline 1,144 commands / 42.472 s; candidate 1,136 /
48.204 s. The trace changed and winner stayed the same. Total War changed from
**56 offers, 34 unmodeled, one play** to **89 offers, zero unmodeled, zero plays**.
The added native evaluation now declines replacing an agenda without a sufficient
supported payoff, rather than using an incomplete broad estimate. Positive useful
contested-war sponsorship and actual rewards are covered by the native fixtures.
This pair's maximum apply times were 345.41 / 442.46 ms.

Across all twelve games, **11,264 commands, zero rejections, twelve complete CPU
profiles**. Combined four-pair elapsed time rose approximately **9.05%**; three
pairs changed gameplay, so this is not an implementation-only cost estimate.
Matched median sampled process peaks across all four pairs were **169.79 to
164.75 MiB heap**, **363.03 to 368.27 MiB RSS**. Eight candidate games peaked at
**177.92 MiB heap / 410.38 MiB RSS**. The exact targeted pair sampled 164.04 to
162.96 MiB heap and 376.34 to 378.64 MiB RSS. These are sampled process peaks,
not retained-memory measurements or evidence of memory optimization/leak absence.

Main Concentrated Effort had **two baseline offers, both unmodeled**, versus two
modeled candidate offers; four fresh games add **221 modeled offers**, no plays.
Main Total War had 39 modeled broad-estimate baseline offers/two plays; the
candidate had **148 native modeled offers/no plays**. Fresh candidates add **258
native modeled offers/no plays**. The targeted pair adds the separately reported
89 modeled candidate offers. Neither reviewed card had an unmodeled source offer
in these candidates. This establishes observed contextual coverage, legality and
completion, not globally optimal strategy or increased win rate. Hidden/major/
unsupported incumbent agendas, unsupported future action chains and private or
over-budget responses remain outside the bounded estimates. Earlier War Footing,
Saboteurs, Counterintelligence and Coordinated Fire partial gaps still need work.


## 2026-11-05 — Contextual Coordinated Fire joint attacks (policy 0.58.0)

The computer player now prices Coordinated Fire through native event payment,
public negation, attack registration and damage resolution. It retains both
public defender return-damage choices, ranks a complete legal fleet pair, and
refreshes target/return choices. Native first strike, packet resistance, damage
conversion, neutralization, collateral, power/rating, readiness and committed
conflict consequences replace the unsupported-event fallback. The defender's
public choices use conservative own-max/rival-min evaluation. Generic hidden
state reconstruction is unchanged; only a checked simple return boundary is
rebuilt from public histories/commitments. Hidden boards, opaque/unsupported
continuations and over-budget plans still withhold a forecast. No card rules or
enabled-card inventory changed.

`heuristic-coordinated-fire.test.ts` adds 18 fixtures, including native-command
comparisons, positive/negative contexts, public negation with retained rotation
costs, legal whole-pair selection, target/return decisions, state/RNG isolation,
restart, private projection, hidden-hand/deck substitutions and bounded work.
The frozen card-scoring validation build passed **33,433 tests / 513 files**,
TypeScript and four deck-library checks; focused **711 tests / 21 files** passed.
The isolated recorder-free build excludes unrelated concurrent replay/UI work.

Evidence: `.b5-experiments/remaining-four-2026-11-05/`, including source/test
proofs, frozen builds/manifests, configurations, CPU profiles, system and process
memory samples, comparison and helper/window attribution. All hashes and
complete 10 ms profiles verified. Eight sequential games completed **6,946
commands / zero rejections / eight complete profiles**, with 1,536 MiB heap,
2,500-command and 600-second limits. Three paired workloads plus two fresh games
were run with no overlap with tests or other timing workers.

Saved standard 230501 rotation 0 changed from **16 unmodeled Coordinated Fire
offers/no plays** to **14 modeled offers/one play**; 1,267 to 1,268 commands,
same winner. Home 5101 rotation 2 and control 5101 rotation 0 preserve exact
traces and winners. Paired elapsed **156.884 to 159.312 s (+1.55%)**, CPU
**177.875 to 180.656 s (+1.56%)**. Fresh standard 230541 rotation 1 and control
230543 rotation 2 completed, but did not offer these reviewed cards; they do
not extend card-specific coverage. This is legality/completion/contextual
coverage evidence, not a strength claim.

Median paired sampled peaks: heap **145.63 to 164.18 MiB**, RSS **329.29 to
332.16 MiB**. Candidate maximum **172.71 MiB heap / 371.35 MiB RSS**. These
sparse process peaks do not establish retained growth or leak absence.
Maximum apply **686.84 to 906.33 ms**, while the saved standard p95 was
**309.53 to 306.93 ms**. The new maximum is turn 33, ordinal 1165, after an
opposition command while rebuilding the next menu. Window sampling attributes
approximately **459 ms** to joint-attack previews, including **320 ms** in
control measurements; inclusive totals overlap. Joint-attack forecasts total
approximately **3.24 sampled seconds** in paired candidates. Repeated native
participation measurements are a clear next optimization target, despite the
small aggregate timing change.

The separate saved home diagnostic confirms the seven remaining War Footing
unmodeled offers are the preserved Warriors Council/voting opportunity guard.
A council-vote comparison is still needed. Saboteurs and Counterintelligence
partial contexts remain; these runs did not expose new offers of either card.


## 2026-11-05 — Coordinated Fire participation measurements (policy 0.58.2)

Committed the preceding validated scoring changes as `58e9c51` before this work.
The optimization shares native participation-text eligibility across support and
opposition reads inside one immutable forecast world, and shares each conflict's
native active-commitment list across those checks. Leader/body checks use
separate keys; participant caps and G'Neb restrictions retain the complete
commitment list. A synchronous `try/finally` scope releases all booleans and
references before any native action, later world or command. No serialized
world keys, retained Engines or cross-command cache were introduced. Native
response traversal, outcomes and scoring are unchanged.

The initial diagnostic found **104 measurements / zero identical settled
states** across 31 quotes in the saved game, so whole-world caching was not
used. A broader participation-option/ability memo prototype was also discarded:
its counterbalanced command replay changed the median by **+0.60%**, providing
no useful speedup. Its isolated source/gates, eight full profiles and four
command-replay profiles remain preserved under the first-attempt artifacts.

The retained smaller implementation adds 13 tests to the earlier 18 Coordinated
Fire fixtures: uncached equivalence/call reuse, mutation refresh, exception
cleanup, G'Neb without cap enhancements and Internal Disruptions. Focused gates
passed **724 tests / 21 files**. Full frozen scoring validation passed
**33,446 tests / 513 files**, TypeScript and four deck-library checks. As before,
the coherent isolated build does not claim validation of unrelated concurrent
replay/UI edits.

Evidence root: `.b5-experiments/coordinated-measurements-2026-11-05/`.
Retained source/gates use `candidate-source-final-v2`, `validation-v2`, and
`source-input-final-v2`, with source/test proofs. The saved pre-command snapshot
is from standard seed 230501 rotation 0, turn 33, ordinal 1165, before
`oppose:inst-155:conflict-8468`. Diagnostic instrumentation preserved the original
0.58.0 command trace; its source manifest and profile are separate from timings.

Four fresh command-replay workers ran old/new/new/old, seven repetitions each,
one warmup excluded per worker. All **28 resulting states and all player and
spectator views match**, all four CPU profiles are complete at **10 ms**, and
source/snapshot/script hashes were verified. Across 12 measured timings per
version, median **856.38 to 818.78 ms (-4.39%)**; old worker medians **866.80 /
853.03 ms**, new **825.53 / 815.21 ms**. This is a modest measured improvement at
one saved position, not an equal speedup for all commands or whole games.
Median sampled process peaks in this probe were **123.22 to 113.58 MiB heap**,
**298.76 to 296.85 MiB RSS**. These include construction/serialization and are
not retained-memory measurements. See `spike-benchmark-v2/`,
`benchmark-comparison-v2.json` and `benchmark-verification-v2.log`.


Final match validation retained **10 games / 9,483 commands / zero rejections** and **10 complete 10 ms match profiles**, plus the four command-probe profiles. Three main paired workloads used standard seed 230501 rotation 0, home seed 5101 rotation 2 and control seed 5101 rotation 0. Fresh candidates used standard 230541 rotation 1 and control 230543 rotation 2. A further reversed new/old pair reran the standard 230501 workload. The 2,500-command/600-second limits and 1,536 MiB heap cap remained enabled. Tests and timing workers did not overlap, and timing workers ran sequentially. Source manifests, physical aliases, workspace/test proofs and raw profile integrity were verified. Only engine/scorer files and their aliases differ from 0.58.0 (the scorer change is its policy version). All paired command traces, card telemetry and winners match; both fresh candidates also match their retained 0.58.0 baseline semantics.

**No reliable end-to-end speedup is established.** The main saved standard pair was **83.386 to 153.072 seconds**. Unchanged projection/decision phases also increased about 1.8x; the profile contains no long sampling gap, and GC sampling accounts for only about 2.9 seconds versus 1.1 seconds old. The cause of this timing anomaly is unproven. It did not reproduce in the reversed pair: **83.855 old / 84.524 new seconds (+0.80%)**, CPU **93.453 / 92.312 seconds**. That pair's apply p95 was **307.54 / 315.28 ms**, maximum **947.92 / 882.79 ms**. All observations remain in the artifacts. Including the anomalous run, total paired elapsed time is **242.394 old / 317.209 new seconds (+30.86%)**. This batch aggregate must not be described as faster. The measured **4.39% improvement applies only to the counterbalanced repeated-command probe**.

Across all four paired observations, median sampled peaks were **156.48 to 156.70 MiB heap**, **370.09 to 367.16 MiB RSS**. Six candidate games peaked at **170.23 MiB heap / 385.52 MiB RSS**. These are sparse process peaks, not retained-memory/leak measurements. All forecast read scopes release their references on exit and exceptions. The final frozen scoring build passed **33,446 tests / 513 files**, TypeScript and four deck-library checks; focused validation passed **724 tests / 21 files**. Unrelated concurrent replay/UI work is outside that frozen validation claim.

Final artifacts: `results-final-v2/`, `repeat-targeted-v2/`, `comparison-final-v2.json`, `combined-final-v2.json`, `verification-final-v2.log`, `benchmark-comparison-v2.json`, source/test proofs and system samples. The optimization was subsequently committed as `e074b74` before the council-vote work below. Reverting the read scope and returning the participation-text body to its direct method removes the optimization without a match-state or replay migration.


#### War Footing / Total War native council-vote opportunity comparison — 2026-11-05

Policy 0.59.0 follows R1's Votes section and the existing native home/ISA council eligibility implementation. It values the conditional loss of a useful vacant council ballot during agenda replacement using native before/after ballots, weighted tallies, forced abstention, actual League tie breaks and native reward/income consequences. It assumes neither cooperation nor an expected vote outcome; the score uses a conservative possible lost-leverage bound. Unknown opposing cards/deck order, undeclared conflict chains, ambiguous callers, meaningful controls/cancellation and work-limit overflow retain explicit fallback. No native voting rule was changed. The only native execution adjustment makes the foreign-hand read lazy when the discard amount is zero; genuine discards still enforce the planning hand boundary.

Implementation, limits, regression scope and final profiling/memory evidence are documented in `docs/contextual-control-scoring.md` under policy 0.59.0. Raw frozen-source manifests, test proofs, saved seeds, timing/resource reports and CPU profiles are retained in `.b5-experiments/council-agendas-2026-11-05/`. Prior participation-read optimization was committed as `e074b74` before this work. This council change was committed as `31f7a25` before the following card work.


Final council evidence: **33,483 tests / 514 files**, TypeScript and four deck-library checks passed; expanded focused validation passed **1,031 tests / 27 files**, including 37 new council fixtures. Eight sequential profiled games completed **6,960 commands / zero rejections**, all with complete 10 ms CPU profiles, memory samples and verified frozen-source/test provenance. Paired command traces and winners match; the saved home seed 5101 rotation 2 changed **seven unmodeled War Footing offers to zero**. No play was forced, and fresh home games supplied no additional conditional-vote exposure. Paired elapsed time was **316.946 to 316.616 seconds (-0.10%)**; paired median sampled heap was **175.07 to 169.26 MiB**, RSS **369.26 to 362.79 MiB**. Five final candidates peaked at **173.10 MiB heap / 371.66 MiB RSS**. Sparse peaks are not retained-memory/leak measurements. Command maxima were **1,813.40 to 1,828.27 ms**. An unchanged baseline ran much faster in the earlier pilot, so no cross-batch speed claim is supported. Full limitations, per-pair timings, source/work bounds and artifact names are in the scoring document above.


#### Jeffrey Sinclair / Counterintelligence follow-up — 2026-11-05, policy 0.60.0

Committed the previous council-vote changes as `31f7a25`. Jeffrey now compares native current-turn protection against known declared public war-tension components, including power/rating consequences and lost readiness. With no relevant declared war the agent preserves readiness via a cheap explicit quote; it does not assume hidden opposing cards or claim complete future political forecasting. Counterintelligence now treats a known empty native forecast as no current payoff, preserving the fallback for an absent/unsafe forecast. Saved diagnosis identified 19 Jeffrey unsupported offers at standard seed 5101 and 18 known-empty Counterintelligence offers at home seed 230557 rotation 2.

Required native correction: R1 v1.3b, 10 March 2000, printed p.24 War (`rule_books/1. B5r13.md`, “Whenever a War conflict is resolved”) raises target-to-initiator tension. The engine previously raised the reverse. Native war settlement now uses the correct direction and political faction endpoints for civil war; Jeffrey's forecast uses that same helper. The implementation specification's War section agrees; this changes authoritative gameplay and can change match traces. Six native direction/outcome/endpoint fixtures supplement 20 Jeffrey and three empty/unsafe-protection fixtures. Full source boundaries, conditional-forecast limits and final profiling/memory evidence are documented in `docs/contextual-control-scoring.md` under policy 0.60.0 and retained in `.b5-experiments/sinclair-protection-2026-11-05/`.


Final policy 0.60.0 evidence: **33,513 tests / 516 files**, TypeScript and four deck-library checks passed; focused validation passed **1,146 tests / 31 files**. Thirty new cases cover Jeffrey, empty/unsafe/incomplete protection, native war direction and the opposite Avert Incident direction. The final path retains an absent forecast for unfinished continuations. Ten sequential profiled validation games completed **7,945 commands / zero rejections**, all with complete 10 ms profiles and verified frozen source/test provenance. Jeffrey's unsupported card decisions fell **26 to five**; a separate fully profiled, trace-matching diagnostic confirmed the five remaining cases are generic fleet-leadership actions. The sampled games selected no Jeffrey activation; native fixtures supply positive and negative protection coverage. Counterintelligence fell **18 to zero**, preserving one sponsorship and three useful activations in its saved case. No playing-strength claim follows.

Paired elapsed time including the reversed repeat was **217.402 to 231.051 seconds (+6.28%)**, CPU **243.967 to 256.923 seconds (+5.31%)**. The main home pair's +31% timing gap did not reproduce in reversed order (**36.214 old / 36.120 new seconds**, -0.26%); all phase timings varied in the first pair and the cause remains unproven. All observations are retained; no general speedup or established implementation-regression claim is supported. Paired median sampled heap was **168.07 to 175.68 MiB**, RSS **353.06 to 358.94 MiB**. Six validation candidates peaked at **181.87 MiB heap / 372.52 MiB RSS**; these are not retained-memory/leak measurements. Full per-pair timings, limits, source boundaries and artifact names are in `docs/contextual-control-scoring.md` and `.b5-experiments/sinclair-protection-2026-11-05/`.


#### Fleet leadership, Hedronn and Rathenn — 2026-11-05, policy 0.61.0

After commit `289bec1`, generic fleet leading now compares native current-context military opportunities, readiness, power/rating, threats and actual held-card recruitment prices. Alyt Neroon's leading discount is measured only where native sponsorship is available. Hedronn's native target plans and Rathenn's faction/signed tension plans use the same contextual utility at action and mandatory-choice stages. Unsafe, incomplete, RNG-consuming or oversized plans retain explicit unmodeled fallback. Quotes remain chooser-private; no Engine is retained between menus. Native Hedronn menus now exclude the already-unexecutable cost-then-self-rotation target. An unchanged Growth in Chaos regression caught a missing committed-margin crossing; both actual and potential crossings are now recognized without duplicate native-plan credit.

Final isolated validation passed **33,538 tests / 517 files**, TypeScript and four deck checks; focused validation passed **1,196 tests / 34 files**, including 25 new native/privacy/restart/boundary fixtures. Eight sequential profiled games completed **7,242 commands / zero rejections**, with eight complete 10 ms profiles and verified frozen-source/test provenance, physical aliases, memory samples and OS monitoring. Concurrent replay/UI/Crusade work is excluded from the final scoring-build gate. The mixed-source v3 attempt and a pre-game launcher typo are retained separately.

Saved-pair unsupported counts fell **20 to zero**: Jeffrey five, Alyt four, Rathenn one and Hedronn ten. Rathenn selected an activation in a saved game; Alyt selected a lead in a fresh game. Hedronn's positive activation cases remain fixture coverage; no activation was selected in his saved game. All paired winners stayed the same while play changed. No strength claim follows. Paired elapsed time was **228.875 to 215.258 seconds (-5.95%)**, CPU **247.563 to 242.126 (-2.20%)**, with **2,671 to 2,778 commands**. Two smaller pairs were slower (+6.59%, +20.95%), so the aggregate is not an implementation speedup. Paired median sampled peaks were **169.69 to 173.11 MiB heap**, **327.11 to 339.26 MiB RSS**; all five candidates peaked at **180.09 MiB heap / 386.08 MiB RSS**. These are not leak/retention measurements.

The large candidate spends approximately **41.98 inclusive sampled seconds** in the new menu forecast path, including **30.06 seconds** under native control/capacity/threat measurements. Reusing unchanged native measurements within a menu is the next measured optimization target; cloning did not increase in that pair's samples. Full per-pair timing/latency limits, costs, behavior and artifact provenance are in `docs/contextual-control-scoring.md` under policy 0.61.0 and `.b5-experiments/lead-control-2026-11-05/`.


#### Lead forecast capacity/threat read sharing — 2026-11-05, policy 0.61.0 unchanged

Committed prior leadership/Hedronn/Rathenn scoring as `841c0fb`. Native lead measurements now share participation ability values (card/conflict/role/ability), global opposed-Elder restriction presence, and attacker/ability base damage inside one immutable read scope. Target-specific damage/resistance remains native and separate. State changes and hypothetical worlds get fresh scopes; `finally` cleanup prevents persistent Engine/state retention. No weights, limits, rules, serialized state or hidden-information boundaries changed.

Final isolated gate: **33,561 tests / 518 files**, TypeScript and four deck checks passed; expanded validation: **1,219 tests / 35 files**, including 23 new cached/uncached, state/counter, invalidation and cleanup cases. Eight sequential profiled games completed **7,349 commands / zero rejections**, with complete 10 ms profiles and verified frozen provenance. All reproduce their prior policy-0.61 traces, command counts, turns, winners and full card telemetry. Concurrent card/replay implementation work is excluded from this gate.

The user confirmed competing CPU work. Match timing is therefore provisional: paired elapsed **257.286 to 331.568 seconds**, CPU **283.375 to 366.689 seconds**; individual wall changes were +20.32%, +82.84% and -2.67%. Preserve these results without claiming an established whole-game speedup or regression. Paired median sampled peaks were **190.42 to 178.72 MiB heap**, **343.09 to 336.38 MiB RSS**; optimized maxima were **193.24 MiB heap / 394.30 MiB RSS**. These are sparse process peaks, not leak/retention measurements.

A second benchmark uses warmed old/new frozen kernels in one process, with **72 short interleaved ABBA/BAAB blocks**, three fixed-board modes, separate deterministic call counts and a ninth complete CPU profile. All outputs match and state is preserved after resetting reserved packet serials. Complete lead forecasts reduce ability computations **1,568 to 404**, global scans **594 to two**, and damage-base computations **64 to 16**. All six lead quartets favor the optimization, with **14.99% median paired wall reduction** (8.77–18.69% range). Unpaired block medians are 23.72 to 22.05 ms; different aggregates must be kept distinct. Capacities-plus-threats show -22.10% median paired wall time; threats-only timing and process CPU ratios remain noisy. These results demonstrate less native work and a synthetic fixed-board improvement, not universal whole-match speed. Full limitations, memory, source hashes and retained artifacts are in `docs/contextual-control-scoring.md` and `.b5-experiments/lead-forecast-measurements-2026-11-05/`.


#### Mary Ann Cramer and Lord Valo — 2026-11-05, policy 0.62.0

Mary now compares complete native player/destination/sign tension scenarios; Valo compares target/mark removal, both rotations, native current power/ratings, conflict/readiness/threat consequences and actual held-character/fleet recruitment. No static mark/tension bonus is added. Action and mandatory-choice stages share the contextual model. Whole oversized, concealed, meaningful foreign/private or RNG-consuming forests remain unsupported rather than truncated. Mary supports all 24 outcomes at four-player tables (32 leaves / 96 choice-node cap); Valo and other actions retain 16 leaves / 48 nodes. Forecasts and held-hand metadata remain chooser-private; no Engine is retained across menus.

Native correction: `adjustTensionBetweenFactions` now writes canonical ordinary race keys or distinct same-race faction keys, including before civil war, instead of always using faction IDs that normal readers could ignore. Sources: R1 v1.3b (10 March 2000), p.7 Set Tension Tokens and p.29 Dual Races/Tension and Unrest; spec sections 3/4.3 and clarification C50. Engine-profile dual-race changes are excluded. Valo respects native purge prohibitions, consistent with R2 Lord Valo entries 2000-04-09 and 2000-02-25 (including Ulkesh Kosh). Full source/access notes and scope are recorded in `docs/contextual-control-scoring.md`.

Final isolated validation: **33,597 tests / 519 files**, TypeScript and four deck checks passed; expanded checks **1,255 tests / 36 files**, including 36 new native/context/choice/privacy/restart/boundary cases. Eight sequential profiled games completed **7,603 commands / zero rejections / eight complete 10 ms profiles**, with verified frozen source/aliases/test provenance, phase timings, memory and OS samples. The initial test-only TypeScript failure is separately retained. Concurrent card/replay changes are excluded from this scoring-build gate.

Saved unsupported counts fell **Mary 14 to zero / Valo eight to zero**. Mary selected two activations in the saved home game and two in a fresh home game, while declining activation in the unchanged standard trace. Valo's saved sponsorship/opposition/support remain without forced activation; fixtures demonstrate useful activation. All paired winners match; the home trace changes 1,129 to 1,141 commands. Remaining observed flags are Lennan six and John Sheridan four; the limited sample is not a full-pool or playing-strength audit.

Paired elapsed was **247.385 to 281.364 seconds (+13.74%)**, CPU **276.111 to 311.422 (+12.79%)**. Concurrent load and changed play limit broad attribution, but the identical-trace Mary pair shows real added forecast work: menu samples **3.27 to 9.30 seconds**, mostly native candidate/control measurements, with unchanged shared baseline preparation. The target-free control remains close (135.92 to 133.41 elapsed). Paired median sampled peaks were **166.06 to 165.66 MiB heap**, **361.19 to 360.43 MiB RSS**; all candidates peaked at **179.90 MiB heap / 364.01 MiB RSS**. These are not retention/leak measurements. Full case timings, latency percentiles, scope, cost and artifacts are in the scoring document and `.b5-experiments/mary-valo-2026-11-05/`.


#### Lennan and John Sheridan — 2026-11-05, policy 0.64.0

Lennan compares native repair/discard outcomes with lost current leadership, live military thresholds, effective fleet demand, threats and asset/power losses. Native current Leadership, rotated-source permission, normal-only repair, prohibitions and shared per-turn limits are retained. There is no static repair bonus.

Sheridan compares native immediate declarations and feasible native participation, including the action-chance tax, rotation/support payments, ready support reserved for other conflicts, resolution-only racial diplomacy, paid-support damage and conditional conflict settlement. The reviewed outcomes cover native currency/Babylon rewards and penalties, margin bonuses, directed tension, Trade Pact/Alliance treaty rewards, and Affirmation of Peace's public council vote. Native ballot order/information is preserved with own-max/foreign-min utility. Unknown, private/random, concealed, oversized or unsupported continuations remain unmodeled; no Engine survives a menu. Native rules behavior is unchanged by this scoring addition. See the scoring document for bounds and the greedy allocation / half-rival-opposition assumptions.

The first policy-0.63 pilot passed 33,886 tests / 528 files and completed five sequential profiled games with zero rejected commands and complete 10 ms profiles. Lennan's six grouped flags vanished, but Sheridan retained four. A separate profiled observer diagnostic identified six actual unmodeled activations involving the human deck's four real conflict families; another modeled action on the same card masked two of them in grouped telemetry. The settlement/council extension and nine additional fixtures address those real contexts. Final implementation has 39 new fixtures; expanded focused validation passes 112 tests / three files. Initial pilot results remain separate from final policy-0.64 validation/profiling.

The integrated frozen comparison includes `61c14b5` and preceding uncommitted Mary/Valo scoring on both sides. Validation-copy setup failures (duplicate materialized Engine type, missing database, then missing card-image/rule-text fixtures) are retained separately. The fixture copy was completed and verified before final gates; timing workers run sequentially only after validation. Full scope, measurements and artifacts are recorded in `docs/contextual-control-scoring.md` and `.b5-experiments/lennan-sheridan-2026-11-05/`.


Final policy-0.64 validation passes **33,895 tests / 528 files**, TypeScript and four deck checks; expanded focused checks pass **112 / three files**. Five final sequential profiled games complete **5,177 commands / zero rejections**, with matching saved traces/winners and complete 10 ms profiles. The observed grouped Lennan six / Sheridan four flags become zero; a separate profiled observer replay verifies all six real Sheridan activation gaps are modeled and reproduces the final trace/card telemetry. Positive native use remains fixture-demonstrated rather than forced in saved games. No full-pool or strength claim is made.

All candidates peak at **154.85 MiB sampled heap / 363.93 MiB RSS**. Raw paired wall time is 322.762 to 356.503 s (+10.45%), with substantial unchanged-build drift under concurrent work. A separately profiled 72-block same-process check has identical outputs/native work and essentially unchanged lead timing (0.9961 median paired ratio). Do not interpret the raw game ratio as a proven code regression or the memory samples as a leak test. All seven final profiles are complete.

The remaining measured targets are repeated participation-eligibility / ability / text-blanking reads in unchanged forecast worlds, fallback attachment scans, then clone volume. They are future optimization targets; no savings are claimed here. The scoring document contains per-function sampled times, overlap/noise limits, full provenance and all preserved experiment paths.


#### Participation and ability-check optimization — 2026-11-05

Committed preceding character scoring as `900a433`; policy remains 0.64.0. Native ability permissions and participation choices now share immutable forecast reads by card/conflict identity, role and ability pair; maps allocate lazily and release after each read. Full eligibility, payer checks and native commands remain fresh. The zero-Futility case also skips an unnecessary current-ability calculation. Actual stacked/damaged/removed Futility effects retain native behavior. A full-eligibility caching prototype showed no reuse and was rejected.

The final frozen optimization passes **33,926 tests / 529 files**, TypeScript and four deck checks; **54 focused tests / two files** include 31 new safety/native-cost fixtures. Concurrent conflict-briefing changes are excluded from the frozen full gate, but integrated shared-workspace TypeScript and **215 tests / 10 files** also pass on stable source. Earlier prototype/type/setup failures are preserved separately; concurrent work remains intact.

Five sequential final profiled games complete **5,177 commands / zero rejections**, preserving all saved traces, card telemetry and winners. Paired elapsed improves **7.32%**, process CPU **6.19%**, descriptively under substantial unchanged-build timing drift. A separately profiled 72-block alternating fixed-board check shows **13.22% less lead elapsed / 18.78% less lead CPU**; native lead permission work **1,252 to 420**, choice work **908 to 528**, with identical outputs and preserved previous cache savings. Threat-only elapsed remains noisy/slightly worse; this is not a universal speedup or playing-strength claim.

Paired median sampled heap peaks rise **153.74 to 162.42 MiB**; RSS is nearly unchanged **368.41 to 368.56 MiB**. Final candidates peak at **173.92 MiB heap / 373.96 MiB RSS**. These are GC-sensitive sampled peaks, not retention/leak measurements. All **12 pilot/final CPU profiles** are complete, including both fixed-board runs, with phase timings, memory, system samples, exact seeds/configuration and verified frozen source retained. No profiling was disabled and no final profile is missing/partial. Detailed scope, latency, hot-stack measurements, memory limitations, integration proof and rollback are in `docs/contextual-control-scoring.md` and `.b5-experiments/participation-eligibility-2026-11-05/`. This optimization is recorded separately from concurrent work.


#### Fourteen deck-priority cards — 2026-11-06

Implemented and enabled Security Training, Drop Your Barriers, Dark Legacy, Rule By the Masses, League Spokesbeing, Alyt, Goods and Services, Now He's Ready, United We Stand, Something in the Air, Power Brokers, Reprogramming Team, Presidential Coup and Team Player in published-original-v1. Exact-printing bindings, per-card dated sources, semantics, source gaps and validation evidence are in docs/deck-priority-card-rulings.json. R1 and the dated R2 compilation were reviewed for every card; absent named R2 rulings are explicit. The PBWiki published errata page could not be retrieved (redirect loop), so no new R3 verification is claimed.

Native fixtures cover 71 card-specific cases, public reconstruction and all five matrix layers. Full validation passed 34,340 tests / 541 files, TypeScript and five deck-library checks: .test-results/2026-11-06T10-11-26-532Z-full-67736/summary.json. After concurrent observation/option-parser edits during that run, a fresh TypeScript check and 118 tests / eight affected files passed on unchanged checked source hashes; see .test-results/deck-priority-final-supplemental.json. The live shortlist has zero blocked and fourteen ready-for-deck-review entries; no cards were automatically inserted into decks.

The changed Drakh regression was reproduced in both seat orders with sequential profiling, frozen source, seed 233, timings and memory samples retained in .test-results/drakh-233-profiled-1793957745326. Both complete CPU profiles show a legitimate major-secret-masters victory after 133 decisions, rather than the stale expected decision limit. A failed initial setup attempt is retained and explicitly excluded from match evidence. These runs are regression evidence, not a deck-strength or performance comparison.


#### Deck-priority computer scoring — 2026-11-06, policy 0.65.0

Added bounded native public-state forecasts and contextual scoring for the fourteen deck-priority cards, reusing Security Training's existing guardian policy. Costs, readiness, transfers, development, conflict opportunities, native damage capacity, identity-free draws and forfeited promotion routes are priced through the existing utility model. Team Player's follow-on declaration uses the effective discounted price. Incomplete/concealed/oversized continuations have explicit unmodeled handling; chooser-only quotes remain private. Scope, assumptions and limitations are in docs/deck-priority-computer-scoring.md.

Final stable validation passes **34,371 tests / 542 files**, TypeScript and five deck-library checks (.test-results/2026-11-06T11-02-05-620Z-full-19568/summary.json); focused checks pass **62 / three files**, including 31 new scenarios covering all fourteen cards. The earlier mixed-cache full-run failure is retained separately and described in the scoring document. Final runtime and fixture hashes match the profiled frozen source and stayed unchanged through the gate.

The final sequential profiled evaluation is retained in .test-results/deck-priority-scoring-stable-1793962907897/ with a complete 10 ms CPU profile, 31 phase timings and memory samples, resource usage, fixture seed seven, configuration, exact package aliases and frozen source hashes. Earlier profiles are preserved separately; the first had boundary memory values but no periodic callbacks during synchronous work. No final profile is missing or partial. These are deterministic native card scenarios, not evidence of improved match win rate or a timing comparison.


#### Deck-priority integration — 2026-11-06, seed 11

All fourteen enabled/scored printings are now included in every reviewed target deck: 30 singleton placements, plus two Contact with Shadows for Clark. The 32 substitutions preserve all eleven 60-card totals, ambassadors and openings. Conditional packages, strategy updates and exact before/after substitutions are documented in docs/default-deck-priority-integration.md and tools/default-decks/priority-integration.json. The persisted SQLite library matches the seed and passes integrity/foreign-key checks; the raw card database remains unchanged.

Five construction checks, TypeScript and **173 affected tests / 20 files** pass (.test-results/deck-priority-integration-regressions-final.json). Eleven decks pass native setup. Twenty-two sequential frozen-source profiled smoke runs accept **3,520 commands / zero rejections**, each ending at its 160-decision bound. The smoke/readiness artifacts are in .test-results/deck-priority-integration-run-1793964356989. These runs selected Rule By the Masses and Goods and Services root actions, not every new card; native/scoring fixtures cover the other interactions. No win-rate improvement is claimed.

Seed v11 changes the fleet telemetry fixture. Two seeded normal/traced pairs jointly preserve both seats fleet coverage, scored-option assertions and exact result equivalence; four complete profiles are in .test-results/deck-priority-integration-diagnostics-final-1793964708842. All 27 final profiles are complete, with phase timings, sampled memory peaks/checkpoints, seeds/configuration and frozen-source provenance retained. The first generated-runner setup failed before profiling (no CPU produced), and earlier fixture/probe results are separately preserved and identified in the integration report.
