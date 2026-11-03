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
