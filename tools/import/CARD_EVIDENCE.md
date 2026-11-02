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
