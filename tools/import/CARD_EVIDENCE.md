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
