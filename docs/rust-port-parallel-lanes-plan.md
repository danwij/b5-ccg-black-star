# Rust port: parallel porting lanes once the Rust engine tests cover the engine

Implementation started 2026-12-03. The shared TypeScript and Rust case suite is in place. Six concurrent
sub-agent slots are verified for the current work. Sections 9 and 10 record the current handoff,
the native case results, and the evidence for each merge.

Goal: several agents port at once, spending as little time as possible rerunning tests, while every
change is still checked against TypeScript.

## 0. The earlier Rust attempt (still in the tree)

- **What:** the board-gated "resident" kernel (2026-11-20 to 23), 34 files
  `crates/b5-kernel/src/resident_*.rs`, about 85,000 lines, beside the 1:1 translation in `engine/`
  (about 94,000 lines). `RUST_PORT_COMPLETION_PLAN.md` section 2 explains why it was replaced: commands
  accepted only on recognized board shapes, untyped JSON state, about 11% of the decision flows.
- **Lanes do not port from it.** Its logic is not a 1:1 translation, so it is not a source for `engine/`
  code. The modules that section 2 lists as reusable (visibility, replay export, command admission,
  match RNG, influence payment, deck validation) are used as they are.
- **Retiring it is one late task** (completion plan, Strategy item 7): once the translated engine passes
  the 46 resident scenarios, delete the board-gated modules, keep the reusable ones, and keep the 46
  scenarios as end-to-end tests. Until then no lane edits `resident_*.rs`.
- Related branches: `rust-port-backup` (a backup of the 2026-11-23 resident commit, nothing newer) and
  `conformance-poc` (2026-11-30 shadow recorder and native replay experiment, likely superseded by the
  ported engine tests).

## 1. The check changes

- **The shared test configs are the check during work.** Each engine test is one config run by both a
  TypeScript and a Rust harness, so a Rust pass means Rust meets the same assertions TypeScript meets. The
  porting loop is `cargo test` only: no Node addon build, no vitest, no shadow.
- **TypeScript runs only when a config changes.** A new or edited config must pass the TypeScript harness
  first; that proves it describes TypeScript's real behavior. Porting agents never edit configs, so they
  never need TypeScript.
- **Run the TypeScript shadow once at the end of the migration.** The Rust fixtures drive the
  porting loop. The final shadow verification compares the complete state, bot sandboxes,
  projections, and commands beyond the fixture assertions.

## 2. Agents cannot weaken the check

- Porting agents edit only `crates/b5-kernel/src`.
- Case files, the harness and expected results are read-only to them. The merge refuses a task diff
  that touches them.
- Untranslated paths stay behind named `unsupported(...)` guards. A guarded case counts as "not yet",
  never as a pass.

## 3. Warm builds: fixed lanes, not new worktrees

Cold builds cost 1,000-1,800 s, and today every milestone starts from a new, empty worktree.

- Keep **one permanent worktree per agent** (`lane-1` ... `lane-N`), like the fixed merge worktree.
  Each task starts with `git switch -C lane-N origin/rust-port` in the same folder, so `target/` stays warm.
- Do **not** share one cargo target folder across worktrees. Tried 2026-12-01: cargo judges freshness by
  file times only, so a checkout can silently load another checkout's build, and the safe variant
  (forced rebuild on each switch) took 1,813 s, slower than a cold build.
- The coordinator runs the shared build and verification under the heavy-run lock. The lanes prepare
  patches concurrently while the coordinator verifies the candidate.

## 4. No duplicate work

- One generated task list: run all cases, group the `unsupported(...)` stops by guard name and file.
- Each lane takes a cluster no other lane touches. A task is about 1-3 hours of work, smaller than
  today's milestones.
- **A claims file** lists the TypeScript methods each lane is translating. Before writing a helper, an
  agent checks the `// ts: Engine.<method>` locators and the claims file. This prevents repeats of the
  duplicated `set_tension` (milestones 35/36) and `rotateMonitoredCost` (41/42).

## 5. Running tests only where needed

After the in-flight activation and discard gates, gather the independently reviewed lane patches
into one integration candidate before compiling. Keep the individual patches identifiable and record each
change’s fixed witnesses. Compile each candidate once. Starting with cycle 5 batch 6, run the complete
39,873-case Rust inventory on every candidate before merging and compare it with the previous batch's
verified full report. Check individual witnesses in that same report. Use focused selectors only to
diagnose a failure or check an uncertain witness. Keep any mutation patches used in those diagnoses.

Starting with cycle 4 batch 7, each of the six agents contributes ten change-sets per batch,
for 60 total. The frontier and review agents also contribute implementation patches. Assign
every patch a reviewer other than its author. Record each change-set's owner, exact base, paths,
archived patch, fixed witness, and review. Count substantive changes with distinct acceptance
witnesses. Keep prerequisites and corrective hunks with their owning change-set. Replace any
deferred item with an independently reviewed change-set from the same owner before assembling
the next candidate. Each numbered batch runs the full inventory once.

Each integration fast-forward gets one progress line with the merge SHA, included changes, full
case counts and deltas, and the overall passing percentage. Per-change evidence comes from the
fixed witness rows in the full report.

| When | What runs | Who |
|---|---|---|
| While translating | prepare the selectors and fixed witnesses for each lane | lane agent |
| Every numbered batch | all native cases once on the optimized candidate build | integrator, under the lock |
| End of the Rust migration | one final TypeScript shadow verification | integrator |

The shared runner sets Cargo's job limit and the case worker count to the process's available logical
CPU count and records both in the run metadata. The current host reports 20. The final shadow
verification executes TypeScript fixtures to obtain the complete command, state, and projection
reference for Rust.

Each lane saves its planted changes as a small patch file. If mutation testing is needed, run the
compatible patches together in one isolated build and restore the clean source afterward. Keep
a separate record of mutations masked by another failed check.

### Continuous batch loop

1. Resume from the last merged commit and full-suite report in section 10. Run
   `node tools/kernel-parity/rust-case-frontier.mjs` on the report to rank first stops. Include a
   high-impact rules gap when a fixed witness reaches it, and group independent small changes
   around it. Give each sub-agent an exact base revision, owned paths, and witness selectors.
2. While the lanes prepare patches, use read-only review to check source semantics, existing Rust
   guards, and the fixture assertions that distinguish the behavior. Use Luna low, Luna medium,
   Sol low, then Sol medium as needed. Keep each reviewed change separately identifiable in the
   fixed integration worktree and combine the selectors before compiling.
3. Use [`run-rust-batch.ps1`](../tools/kernel-parity/run-rust-batch.ps1) with PowerShell 7 from the primary checkout.
   Pass `-Lane`, `-PreviousRun` (the prior candidate directory), a fresh `-Output` under
   `.b5-experiments/rust-port-lanes/`, the read-only `-Bases` fallback directory, `-Batch` from 1 to 10,
   and `-FullBaseline` with the last verified full report. The runner builds the optimized candidate
   and runs the full inventory using all logical processors. It saves the source revision, executable
   and hash, logs, counts, and comparison. The shared lock serializes the runs. For a separate focused
   diagnostic, `-Selector` runs the same selected cases on the previous and candidate builds.
4. Inspect the intended assertions and the candidate comparison before a local fast-forward to
   `rust-port`. Report one merge line with passing, unsupported, failed, delta, and the percentage
   and revision of the latest full result. Update section 10 and retain candidate failures in fresh
   run directories. A case that advances to a later guard is progress toward a pass and should be
   reported separately from newly passing cases. Pick the next claims as soon as the batch merges.
5. Continue until the full Rust inventory passes the in-scope assertions and the acceptance gates
   in [`RUST_PORT_COMPLETION_PLAN.md`](../RUST_PORT_COMPLETION_PLAN.md) hold. Verify the 46 resident
   scenarios on the translated engine before retiring the legacy board-gated modules as specified
   there. Run the single final TypeScript parity verification and record its result before closing
   the migration.

## 6. Who does what

- **Six implementation lanes:** mechanical 1:1
  translation against fixed tests. Reuse an available slot for read-only review or the next batch.
- **Integrator:** task list, claims, merge queue, per-merge checks, gates, `RUST_PORT_COMPLETION_PLAN.md`.
- **Frontier analysis and independent review** run alongside implementation. The assigned reviewer
  compares each patch to the TypeScript method its locator names and checks for differences the
  fixture assertions might miss.
- **Merge** each verified batch as soon as its shared gate passes. Other lanes sync at their next
  task start so conflicts stay small.

### Models (Codex, suggested 2026-12-03)

Current trial order is **Luna low → Luna medium → Sol low → Sol medium**. Start with a bounded
fixture review. Escalate when checking and correcting the output repeatedly outweighs the savings.
Record incorrect claims and corrections against the fixtures. This trial has no per-agent cost
readings, so compare correctness and rework before drawing a cost conclusion.

Luna low identified useful fixture locations in two reviews. Both needed correction. Above-minimum
event targets are eligible and receive a reduction, and the `stats.characterMarkCount` frontier
has 16 first stops across three files. The Rust probe takes a card ID and a mark. The TypeScript
helper takes the state, card, mark, and catalog. Luna medium separated the two contracts, confirmed
the exact frontier count, and prepared the
[case binding handoff](../.b5-experiments/rust-port-lanes/lane-3-evidence/character-mark-count-implementation/).
It also prepared the faction mark and Shadow War threshold adapters. I normalized the patch line
endings before applying them. Batch 3 passed all three intended assertion paths. The subsequent
ability-reader draft had a malformed diff and reversed the Rust ability/definition argument order
in its handoff. The integrator implemented the binding and moved the next review to Sol low.
Sol low verified the native argument order, legacy two-argument path, and the precise Hand and
Kha’Mak assertions against the fixed fixtures. The model trial remains at Sol low for the next
bounded implementation.

The extra limit is on Codex, with GPT-6.1 Luna and GPT-6.2 Sol available. OpenAI positions Sol for
demanding coding and agent work and Luna for focused, high-volume tasks.

| Role | Model | Effort |
|---|---|---|
| Registry and harness owner (expose the 15 methods, helper bindings) | 6.1 Luna | medium |
| Read-only reviewer per merge | 6.1 Luna | medium |
| Engine lanes (1:1 translation of guarded paths) | 6.2 Sol | medium |
| Hard guards (`continuityRuleDecision`, `canNamedReplace`, negation and replay) | 6.2 Sol | high |
| Integrator (merges, full suite, planted errors) | 6.2 Sol, or Claude | medium |

Apply the current trial order to each bounded task. Use the fixed cases and an independent review
to detect drift from TypeScript. Keep the escalation decision with the task and retain the evidence
when reassigning it. Use short briefs with the relevant claim and reuse a lane between tasks.

Not verified: the price gap between the two models on this account, and how Luna copes with this
repository's long Rust files. A one-day trial with two Luna lanes would show both.

## 7. Starting point (the post-merge Rust case run, 2026-12-02 23:14)

From `packages/rules-fixtures/cases/generated/rust-cases.json` in the merge worktree, at `d9525392`:

- **39,873 tests in 827 case files:** 5,382 pass (13%), 34,461 unsupported, **30 fail**. 24,858 of the
  tests are card-matrix cases (3,245 pass); the other 15,015 are the ported engine tests (2,137 pass).
- **The configs assert chosen paths, not the whole state.** A passing test checks a median of 4
  expectations (10% check only 1). So the shadow gate (section 5) stays the check for unasserted state.
- **The 30 failures are resolved (2026-12-03).** Full suite afterwards: 5,403 pass, 34,470
  unsupported, **0 fail**; no test that passed before stopped passing.

  | Cause | Tests | Resolution |
  |---|---|---|
  | Probe answers card IDs where TypeScript returns cards (`attackTargets`, `outsideAttackTargets`, `agendaRoundSources`, `alternatePricingPlans`, ...) | 20 | `cases.rs` maps them back to cards (`CARD_ID_RESULTS`); pass |
  | `outsideAttackTargets` probe ignored `special`, `granted` and the payer (Laurel) | 1 | probe passes them on; pass |
  | Case changed after the run (`clark-home`) | 1 | none needed; pass |
  | Case writes state TypeScript's own types do not allow (missing `faceDown`, `id`, `actor`; invented `unreviewedEffect`) | 4 | harness reports "state outside the typed model" as unsupported |
  | Rust silently skipped Techno-mage's discard (`reconcileMarkBoundCharacters`, second loop) | 2 | translated in `pump.rs`; pass |
  | Rust silently skipped Full Mobilization's rotate prompt (needs `continuityRuleDecision`) | 2 | named guard `agendaRoundAfterInfluenceGain: Full Mobilization`; unsupported |

  The last two were silent engine gaps: Rust behaved differently with no guard. A lane that finds one
  translates it or adds a named guard, never leaves it.
- **Three kinds of unsupported, which become three kinds of task:**

  | Kind | Tests | Largest | Task |
  |---|---|---|---|
  | Harness gaps | 6,789 | `call` of TypeScript helpers `stats.currentAbility` (2,509), `card-behaviors.getBehavior` (950), `stats.powerOf` (310); probe argument contracts (`sponsorCost` 611); discard-ledger injection (825) | bind an existing Rust function to the harness; small, one owner (the harness file), done before the lanes |
  | Method not reachable | 13,067 | `turnOrder` (2,131), `promptAction` (1,906), `moveZone` (1,023), `addConflict` (765), `scoreConflict` (626), `resolveNextConflict` (498), `snapshot`, `hand`, `deck`, `race` | a test calls an engine method directly: expose the translated one, or translate it if it is missing |
  | Engine guards | 14,605 | activation ability fields (1,677) and effect ops (998), `canNamedReplace` (1,294), reward ops (1,206), card targets (601), special conflict participation (284), `finishPlay: a chosen influence` (280) | the lane work proper, one guard cluster per lane |

  822 distinct stop reasons in all; the report has them per test, so the task list is a grouping of it.
- **Harness and reachability first** (checked 2026-12-03). These stops are not "before any engine code":
  they come at step 8-9 on average, after the base and earlier commands ran, and about 30% of those tests
  had already checked some expectations. The reasons to clear them first are different:
  - **They are cheap and broad.** Of the 17 most frequent "no translated method" names, 15 have a
    whole-method Rust translation (`// ts: Engine.<method>` on a function of that name) that is only
    missing from the probe registry; `snapshot` and `characterSearchMatches` have none. Checked
    one by one (2026-12-03):

    | Group | Methods | To expose |
    |---|---|---|
    | Whole, no guards, call fits | `turnOrder`, `hand`, `race`, `psiCorpsCard`, `canBecomeAmbassador` | a registry entry |
    | Whole, result differs in shape | `deck` (Rust IDs, TypeScript cards) | registry entry plus a `CARD_ID_RESULTS` row |
    | Partial, named guards inside | `promptAction` (5), `moveZone` (2), `addConflict` (4), `scoreConflict` (2), `resolveNextConflict` (3), `promptAftermath` (3), `beginDraw` (4), `applyOps` (1, plus its per-op guards) | a registry entry; tests then stop at those guards, so fewer pass than the stop counts suggest |
    | Narrower than TypeScript, now guarded | `replacementInfluenceCost` (charges the target's controller; TypeScript charges the replacement's owner for `replaceForeignNamed`, which now stops at `replacementInfluenceCost: a foreign named replacement`) | a registry entry |

    So one registry entry unblocks up to 2,131 tests (`turnOrder`), but for the partial group it
    mostly reveals the next guard rather than a pass. The helper calls (`stats.currentAbility`, `getBehavior`, `powerOf`)
    need a binding in `cases.rs` to the existing Rust function.
  - **Every stop hides what follows in its test**, engine guards included; but these hide it at the
    lowest cost, so clearing them gives the lanes a much truer guard list for little work.
  - **They collide in two shared files:** registry entries all go into one `match` in
    `engine/probe.rs` (plus its sorted name list), helper bindings into `tests/cases.rs`. One owner
    avoids conflicts there; engine lanes then add a registry entry only for a method they translate.
- **Selecting a lane's tests:** the report lists the stop reason per test, so a lane runs only the files
  whose tests stop on its guards (`B5_CASES_ONLY=<file names>`).

- **Run cost:** the earlier full run took 335 s after a build of a few minutes. The shared runner
  runs the full suite at full width under the heavy-run lock for every batch. A focused diagnostic
  uses the same worker limit for its selected files.
- **`cargo clippy --all-targets --all-features -D warnings` passes** again since `6eb783bb` (the case
  harness had 7 errors after the engine-cases merge), so it can be every lane's lint check.

## 7a. Status before the next run (2026-12-04 evening)

- **Done:** all three lanes are merged into `rust-port`, with a stack-overflow fix, two probe fixes, the
  clippy cleanup and a generated-conflict fix. Full suite at `26f97664`: 19,438 pass, 1 fail (fixed in
  `0d6cbb91`), 20,434 unsupported. Clippy (`--all-features`) and lib tests pass.
- **Shadow gate clean** at `873e0a51`: 2,118 tests pass, gameplay 7,530 / 7,698, 0 command and 0 probe
  divergences, no Rust errors. Planted errors were skipped for the lane merge.
- **Matrix bases committed** (`51aceb1d`): the 3,223 fixture bases the 119 `cases/matrix/` files start
  from, so a fresh checkout runs the Rust case suite without `npm run cases:bases` first.
- **Lanes ready:** lane-1..3 are reset to `rust-port` at `51aceb1d`, each on `codex/rust-port-lane-<n>`
  (old lane-2 tip kept as `backup/rust-port-lane-2-20261204`; its one unmerged commit is already on
  `rust-port` in another form). Deleted `card_images`, `graphics` and `rule_books` files there are from
  the cleanup; leave them. Test builds took 3-5 min per lane; lanes 1-2 also have clippy built.
- **Three lanes, by area (2026-12-05):** lane-1 `activation options`/`activate` guards, lane-2
  `applyOps` reward and card-target guards, lane-3 bare method guards and the `probe.rs` registry.
  Tasks come from `node tools/kernel-parity/rank-guards.mjs <report>`.
- **Test cadence:** lanes and merges use targeted runs only (`B5_CASES_ONLY=<files the guard hits>`,
  compared with the last full report: 0 fail, no lost passes). The full suite runs only at the end of
  a lane round, before a shadow gate, or before a push that closes a stage.
- **Lane hygiene found at the first merge:** commit with explicit paths, never `git add -A` (one lane
  commit swept in the cleanup's 1,817 asset deletions); keep a file's existing line endings (lanes
  rewrote CRLF files as LF). Merge lanes with `-X ignore-cr-at-eol`.
- **Rule that was broken:** lane work went straight onto `rust-port`. Lanes commit on their own
  branches; only the merge worktree merges, runs the checks and pushes.
- Items 2 (guard names) and 3 (method extractor) below are not done yet; `op-drafts.mjs` exists.

**Stage F (2026-12-05, branch `claude/stage-f-resident-17770e`)**

- **Ported and wired into `rust-resident`:** placement preview; public-state capture and
  reconstruction; the monitored public snapshot. Contextual marks, monitored contracts and the
  monitored controller were already in Rust. `apply` now runs the translated engine.
- **Checks:** `rust-placement-parity.test.ts`: 1,768 printings match, 0 divergences, the rest hit
  guards. `tools/kernel-parity/surface-parity.config.ts` over the reconstruction tests: 83 calls
  match; 4 differences come from tests that plant private or stale data (`final-rule-visibility`
  compares nothing, since its planted catalog field is refused).
- **Regression from the switch:** 3 of 9 `rust-match-authority` tests now stop at guards the
  board-gated path covered: `resolveActionNative: build`, `isaMembershipBlocked`,
  `continueReadySustain: a different leadership source`.
- **Also ported:** `public-action-sandbox.ts`, `public-world-state.ts`, `sampled-continuation.ts`
  (`loadRustSandbox`; `rust-resident` routes `exportPlanningState` to it. The healing simulator and
  sampler are called by TypeScript bots and offline tools, which do not call Rust yet).
  `surface-parity.config.ts` over 7 test files: 268 calls match; 3 stop at
  engine guards; 14 differences are tests planting malformed or private fields that the typed model
  refuses outright. `phase4-shared-healing-five` compared nothing.
- **Measured, not ported:** `installLab` with its helpers (139 lines) is the only engine code.
  `tutorial.ts` (332) and `practice-decks.ts` (131) only call `apply` and `project`, so they need
  the gateway to stop refusing them and to select the authority on their engines.
- **Setup stays in TypeScript:** the preview and reconstruction take a fresh state built there.
- **Authority is stricter than TypeScript:** it refuses a mismatched `matchId`, which one gateway
  test (`repeated command id`) sends.
- **Resident bridge (phase 5 item 1):** `node/bridge.rs`. Matches stay open in a handle table with
  one shared catalog; gameplay commands run on the libuv pool, one ordered queue per match; a panic
  poisons only its match, which reopens from the last accepted (saved) state.
  `B5_IDLE_UNLOAD_MINUTES` (default off) persists and unloads matches with no human connected.
  Tests: `rust-resident-bridge.test.ts`.
- **Latency** (200 `setPreference` commands, probe build, P-cores, 9 other Rust processes running,
  2 runs; `.b5-experiments/rust-resident-bridge-latency-20261205` with CPU profiles). Loop delay
  mean: 1 match 6.0-6.5 to 1.8 ms, 4 matches 15.7-17.9 to 2.1-2.2 ms; p99 12.5 to 5.4 and 28 to
  7-8 ms. Per-command median: 1 match 12 to 16-19 ms (**slower**), 4 matches 19-22 to 20 ms.
  4-match total 1.6-1.8 s to 1.1 s. Not measured on gameplay commands or a release build.
- **Lab, tutorial and practice** now run on `rust-resident`. `installLab` is ported: 3,497
  single-placement installs match, 183 stop at guards (`rust-lab-parity.test.ts`; it exposed two
  `entry.rs` bugs, fixed). Guards still block play: `restoreRaceStatPlans` stops the tutorial's
  first card play. Of 94 practice deck pairings 35 open; the other 59 stop at
  `resolveActionNative: build` (21), `civicTargetOptions` (17), `restoreRaceStatPlans` (10),
  `expendableCandidates` (7), `assetOpportunityPreviews` (3) and `eventOpportunityPreview` (1).
- **Authority command IDs:** it refuses an ID without a hyphen (`concede` in `finish-game.test.ts`).
- **Fails at base:** `probe.rs` `every_listed_method_is_dispatched` (`METHODS` unsorted).
- **Still on the main thread:** match setup, recording crash recovery, and parsing the returned
  state, which Rust sends after every command to feed the TypeScript mirror used for saves.
- **Rust is the authority:** in-place edits of `engine.state` are not read back (one gateway test,
  `two humans finish a match`, does this and fails on `rust-resident`).

## 7b. Next steps, in order (2026-12-04)

State: the Codex lanes' latest full run (`.b5-experiments/rust-port-lanes/cycle-05-batch-05-full-compile-retry2-20261204/full`)
has 18,323 pass, 23 fail, 21,527 unsupported: 19,188 behind 913 engine guards (top 50 cover 46%, top
200 76%), about 2,300 harness or method gaps. Lane 1 is 144 commits ahead of `rust-port`, lanes 2-3
about 20; none merged.

1. ~~**Merge lane 1** (then lanes 2-3)~~ done, see 7a. through the merge worktree: full suite, planted errors, one shadow
   gate. Every later commit makes this merge and the other lanes' rebases dearer.
2. **Name what a dispatcher guard is missing** (one owner, about an hour): add the op or field name to
   the dispatcher guards, e.g. `activation options: an untranslated effect op: drawCrusadeCards`.
   Biggest: activation ability fields (1,387 tests), activation effect ops (1,218), `applyOps:
   another reward op` (971), `applyOps: card targets` (459). The report then becomes an exact per-op
   task list, and simple ops go to the cheapest model. Verify with a targeted file run only (message
   text changes, not behavior).
3. **A method extractor** (one owner): `node tools/kernel-parity/show-method.mjs <name>` prints the
   TypeScript method from `engine.ts` (33,000+ lines, many methods on one line), the methods it calls,
   and the Rust functions whose `// ts:` locator names it. Lane tasks start from ~100 relevant lines
   instead of searching huge files: the main input-token saving.
   - Added: `node tools/kernel-parity/show-method.mjs <name> [--depth 2]` (`--self-test`); for one op inside the 214 kB `applyApplicableOps`, use `op-drafts.mjs --op` instead.
   - Op drafts (added, untested in a lane): `node tools/kernel-parity/op-drafts.mjs --list` lists the
     325 `if (op.op === ...)` handlers in `engine.ts` (190 matched in Rust, 135 to do); `--op <name>` prints
     the TypeScript block and a text-rewritten Rust draft for a model to finish. Never merge a draft unread.
4. **Rank tasks by unlocks per effort:** tests unlocked divided by TypeScript lines to translate (from
   item 3). 12,933 of the unsupported tests are card-matrix variants that often share one guard.
   - Added: `node tools/kernel-parity/rank-guards.mjs [report.json] [--top 40] [--json <file>]` (`--self-test`); sizes exclude callees.
5. **Cut compile-retry loops:** about half of cycles 4-5 batches needed a compile or assembly retry.
   Lanes run `cargo check` and clippy before any case run, and take one guard family per batch.
6. **Start stage F in parallel** (completion plan phase 4): point the existing addon and server
   selector (`rust-resident`) at the translated engine. Independent of the guard work; shortens the
   calendar by about two weeks.

Estimates (from lane 1's ~540 passes per 2-2.5 h batch, assuming the rate halves in the tail and each
cleared guard reveals 30-50% more): case suite mostly green in 1.5-2 weeks; shadow burn-down about a
week, overlapping; `rust-resident` switch about 2 weeks (less if item 6 starts now); then retiring
`resident_*` once the 46 resident scenarios pass.

Model notes from use: Codex 6.2 Sol at low effort worked for lanes. Claude: Haiku for registry and
harness wiring; Sonnet (low, medium for typical guards, high for hard guards) for lanes and reviewer;
Haiku for simple guards only after a trial lane passes two merges cleanly.

## 8. Still open

1. The one-day Luna trial (section 6, Models) before committing the limit.

Not verified: the lane and core counts are estimates, not measurements. The
counts above are read from the report only; no test was rerun.

## 9. Progress and handoff

### 2026-12-03 — Registry and harness prerequisites

- Fast-forwarded the primary checkout to `c883d482` (`origin/rust-port`) to start from the
  post-merge case fixes and the foreign named replacement guard.
- This batch owns `Engine.turnOrder`, `Engine.hand`, `Engine.deck`, `Engine.race`,
  `Engine.canBecomeAmbassador`, and `Engine.psiCorpsCard`. The registry lives in
  [crates/b5-kernel/src/engine/probe.rs](../crates/b5-kernel/src/engine/probe.rs).
  Argument and result adapters live in [crates/b5-kernel/tests/cases.rs](../crates/b5-kernel/tests/cases.rs).
- Added the six registry entries and case adapters. The baseline report records 3,061 first
  stops across those methods. Some cases will reach another unsupported path after the probe runs.
  The verified batch landed on `rust-port` in `1cb9120b`.
- The native case binary built in 7m 47s with
  `cargo test --locked --offline --manifest-path crates/b5-kernel/Cargo.toml --profile probe --test cases --no-run`.
  The full suite ran in 276.37 s with that build and 16 case workers.
  **39,873 cases across 827 files: 5,521 passed, 34,352 unsupported, zero failures.**
  All 5,403 baseline passes still pass, and 118 previously unsupported cases now pass.
  Clippy passed with `--all-targets --all-features -- -D warnings`.
- The run directory is [`.b5-experiments/rust-lanes-registry-20261203/`](../.b5-experiments/rust-lanes-registry-20261203/).
  It holds the [baseline report](../.b5-experiments/rust-lanes-registry-20261203/baseline-rust-cases.json),
  [new case report](../.b5-experiments/rust-lanes-registry-20261203/rust-cases.json),
  [comparison by method](../.b5-experiments/rust-lanes-registry-20261203/registry-comparison.json),
  [remaining stops grouped by reason and case file](../.b5-experiments/rust-lanes-registry-20261203/unsupported-by-reason-and-case-file.json),
  and [Cargo log](../.b5-experiments/rust-lanes-registry-20261203/cargo-cases.log).
- The run used the catalog, decks, and base index from the fixed merge worktree. The baseline
  index references 3,627 snapshots absent from the primary checkout. For a rerun in this checkout,
  stage files listed in `staged-base-snapshots.txt` from the run directory's `staged-baseline-bases/`
  into `packages/rules-fixtures/cases/bases/` before invoking Cargo. An interrupted `cases:bases`
  attempt produced 895 other snapshots, archived separately in `regenerated-bases/`.
- The next registry entries to prioritize are `promptAction` (2,329 first stops) and
  `moveZone` (1,150). The largest remaining helper binding is `stats.currentAbility` (2,654).
  Other registry candidates remain `addConflict`, `scoreConflict`, `resolveNextConflict`,
  `promptAftermath`, `beginDraw`, `applyOps`, and
  `replacementInfluenceCost`. Check the `addConflict` result adapter alongside that registry entry.
  Rust returns the new conflict ID while the TypeScript method returns the conflict object.

### 2026-12-03 — Parallel lane setup

- Created three permanent Git worktrees under
  [`.b5-experiments/rust-port-lanes/`](../.b5-experiments/rust-port-lanes/).
  They started at `c883d482` on local branches `codex/rust-port-lane-1` through
  `codex/rust-port-lane-3`. Each uses its own `crates/b5-kernel/target/` and local generated
  case catalog, decks, and base index. The primary checkout is the integration worktree for this batch.
- Sub-agent claims for the prerequisites are **registry** for the nine methods listed above,
  **harness** for the case helper bindings and isolated input/output paths, and **frontier** for
  source comparison, the first engine claim, and the proof cases. The root agent owns integration,
  case runs, and this handoff. Lane 1 has claimed `Engine.racialTreatyTargetLegal` in
  `engine/declare_admission.rs`. Candidate claims for lanes 2 and 3 are
  `Engine.sameRaceAttackBonus` and `Engine.restingAbility`.
- Use [`rust-case-frontier.mjs`](../tools/kernel-parity/rust-case-frontier.mjs) with the full case
  report followed by its baseline report. Redirect stdout to `frontier.json` in the run directory.
  The command groups stops by reason and case file and exits nonzero for failed cases, lost passes,
  or changes to the complete case inventory. It reproduced the previous report's 118 newly passing
  cases and 835 stop groups. The reverse comparison detected all 118 losses and returned exit 1.
  The tool landed on `rust-port` in `d2f897fa`. Land each subsequent verified batch on `rust-port`
  as its own integration finishes. Evidence for the prerequisite batch lives in
  [`.b5-experiments/rust-port-lanes/prerequisites-20261203/`](../.b5-experiments/rust-port-lanes/prerequisites-20261203/).
- The prerequisite candidate exposes the nine additional methods and binds `stats.currentAbility`,
  `stats.powerOf`, and `card-behaviors.getBehavior`. The harness accepts an absolute
  `B5_CASES_BASES_DIR` for fallback snapshots and an absolute `B5_CASES_OUT` for the report and live
  progress file. Use the prior run's `staged-baseline-bases/` as the fallback root. Use a fresh
  output directory for each run. Each lane selects its named case files through `B5_CASES_ONLY`
  with `B5_CASES_THREADS=3` and `CARGO_BUILD_JOBS=3`. The 16-worker integration case runs hold
  the file lock at `.b5-experiments/rust-port-lanes/heavy-run.lock`. The independently verified
  case path support landed on `rust-port` in `57c6adfa` and is available to the lanes now.
  The probe name order correction landed in `e8ada97a`.
- `candidate-1` stopped at an unused qualified type name after importing `EffectOp`. The
  qualification was removed. Clippy then flagged the enum wildcard in the behavior binding.
  The binding now reads string references directly, and all-target, all-feature Clippy passed.
  `candidate-2` retains its source patches, base revision, Cargo output, exit code, and case
  frontier when complete. The case gate compares against the 5,521-pass report from the first
  registry batch.
- Candidate 2 passed all five harness self-tests. The 39,873-case run recorded 7,224 passes,
  32,647 unsupported, and 2 failures. All 5,521 prior passes still pass, and 1,703 previously
  unsupported cases pass. The result remains outside `rust-port` while the agents resolve the
  two newly reached assertions in `phase4-participation-growth-five.json` and
  `public-action-sandbox.json`. See [candidate-2 frontier](../.b5-experiments/rust-port-lanes/prerequisites-20261203/candidate-2/frontier.json).
- Candidate 3 restores the half-Psi attack snapshot used by Renegade and makes the harness omit
  exact undefined sentinels in object equality as the TypeScript harness does. It also preserves
  a supplied `targetFactionSeat` in `addConflict`, found on source review. It runs the two affected
  case files first. The focused run and all-target, all-feature Clippy passed, and the full gate
  passed on the same binary in 335.43 s. The report records **7,225 passed, 32,648 unsupported,
  and zero failures** across all 39,873 cases. All 5,521 prior passes still pass, and 1,704
  previously unsupported cases pass. The Renegade case now passes all eight checks. The
  presidency case passed the corrected snapshot assertion and stopped at the next
  `public-action-sandbox.exportPublicHealing` helper. Use this report as the next integration baseline.
  [Candidate-3 run](../.b5-experiments/rust-port-lanes/prerequisites-20261203/candidate-3/).
  Candidate 3 landed on `rust-port` in `62768c90`.
- The worktrees have identical generated inputs, recorded in `fixture-input-sha256.txt`.
  Their first independent Cargo builds and pre-integration source patches are in the lane evidence
  directories. All three library builds passed. Lane 1 needed a qualified-call correction found by
  its first compile. Each lane is in its focused case run on the verified branch baseline.

#### Active engine claims

- **Lane 1 / frontier** — `Engine.racialTreatyTargetLegal` in
  `crates/b5-kernel/src/engine/declare_admission.rs`. Candidate in `lane-1/`. The paired review
  found the same political-race tension lookup, treaty thresholds, and printed-race relation
  matching as TypeScript. Use `B5_CASES_ONLY=diplomatic-states,human-completion-five`.
  [Lane 1 evidence](../.b5-experiments/rust-port-lanes/lane-1-evidence/).
  To reach all three threshold assertions, expose the existing `setTension` and
  `factionConflictTargetLegal` methods and support the read-only nested
  `behavior(card).conflict.targetFaction` argument. The duplicate-treaty assertion also reaches
  untranslated `createRacialTreaty`, so use Officer Exchange for the third threshold mutation.
  The unapplied [proof binding patch](../.b5-experiments/rust-port-lanes/lane-1-evidence/registry-proof-bindings.patch)
  passes `git apply --check` against candidate 3.
- **Lane 2 / registry** — `Engine.sameRaceAttackBonus` in
  `crates/b5-kernel/src/engine/attack_command.rs`. Candidate in `lane-2/`. The case probe entry
  is in the lane on top of the verified `57c6adfa` baseline.
  Use `B5_CASES_ONLY=turn-event-policies,turn-event-fixtures`.
  [Lane 2 evidence](../.b5-experiments/rust-port-lanes/lane-2-evidence/).
  The independent review found the three fixtures distinguish Neutral, shared loyalty, and
  target-controller unrest. It also checked the attack hunk applies alongside the half-Psi fix.
  The [integration patch](../.b5-experiments/rust-port-lanes/lane-2-evidence/integrate-after-candidate-3.patch)
  accounts for the newer probe registry.
- **Lane 3 / harness** — `Engine.restingAbility` in
  `crates/b5-kernel/src/engine/conflict_rewards.rs` and its aftermath and zone callers. Candidate
  in `lane-3/`. The lane found the calculation already inlined inside `repair_base_military`
  and extracted it for the callers. The lane also registers a direct `restingAbility` probe.
  Use the focused selector in its evidence directory.
  [Lane 3 evidence](../.b5-experiments/rust-port-lanes/lane-3-evidence/).
  The existing zone-exit proof reaches the `participate: a first rotated supporter` guard before
  zone movement. The direct `restingAbility` probe can cover the calculation while that
  participation initializer is queued. See the unapplied
  [initializer patch](../.b5-experiments/rust-port-lanes/lane-3-evidence/first-rotated-supporter.patch)
  and the [integration patch](../.b5-experiments/rust-port-lanes/lane-3-evidence/integrate-after-candidate-3.patch).

- **Next registry candidate** — TypeScript `snapshot()` is a clone of `MatchState`. Its 1,988
  first stops make it the highest-volume missing probe in candidate 2. A read-only
  [snapshot patch](../.b5-experiments/rust-port-lanes/prerequisites-20261203/snapshot-probe.patch)
  passed `git apply --check` and awaits native verification. Start with
  `clone-match-data,command-checkpoint,attack-reveal-regressions,phase4-outside-attacks,phase4-racial-attacks`.

#### First lane gate results

- **Lane 1** — 1 pass, 168 unsupported, zero failures or lost passes in the original focused run.
  The treaty guard cleared, and later checks still needed registry support. The focused
  [proof run](../.b5-experiments/rust-port-lanes/lane-1-evidence/proof-62768c90/) adds only the
  separate integrator proof bindings in this worktree. The
  [engine-only patch](../.b5-experiments/rust-port-lanes/lane-1-evidence/pre-integration.patch)
  remains the lane's merge candidate. The proof run recorded 6 passes, 163 unsupported, and zero
  failures or lost passes against the current baseline. Alliance and Trade Pact passed all three
  threshold assertions. Officer Exchange passed the assertion before stopping at treaty creation.
  Keep the two patches separate when checking merge scope.
- **Lane 2** — 50 passes, 199 unsupported, zero failures or lost passes, and 43 newly passing
  cases in the [original focused run](../.b5-experiments/rust-port-lanes/lane-2-evidence/clean-57c6adfa/).
  The merged source passed Clippy and the
  [full merge gate](../.b5-experiments/rust-port-lanes/lane-2-evidence/integration-62768c90/)
  against `62768c90`. It recorded **7,268 passes, 32,605 unsupported, zero failures**.
  All 7,225 prior passes remain and 43 previously unsupported cases now pass. The
  [aligned planted run](../.b5-experiments/rust-port-lanes/lane-2-evidence/planted-62768c90/)
  reported all three intended witnesses and one additional full-path smoke failure. It restored
  the clean source and checked its SHA-256. The engine-only patch landed on `rust-port` in
  `5590828c`, and the lane worktree fast-forwarded to the same commit.
- **Lane 3** — 66 passes, 1,291 unsupported, zero failures or lost passes, and four newly passing
  cases in the [original focused run](../.b5-experiments/rust-port-lanes/lane-3-evidence/clean-57c6adfa/).
  The [proof run](../.b5-experiments/rust-port-lanes/lane-3-evidence/proof-62768c90/) applies
  the isolated initializer follow-up and recorded 71 passes, 1,286 unsupported, and zero failures
  or lost passes against the current baseline. The departing-supporter case reaches zone
  movement, then stops at `applyConflictCardRewards: an inspection reward` before its assertions.
  The zone mutation still needs a witness. Keep the initializer distinct from the original
  resting ability claim. The [Telepathic Scan handoff](../.b5-experiments/rust-port-lanes/lane-3-evidence/inspection-reward-follow-up.md)
  identifies the first private prompt and existing match shuffle needed to reach the departed-base assertion.

- **Snapshot probe** — The two-line probe patch was checked against `5590828c`. Its
  [targeted and full gates](../.b5-experiments/rust-port-lanes/prerequisites-20261203/snapshot-5590828c/)
  use the 7,268-pass Mob Violence report as the baseline. Clippy passed. The focused run checked
  864 cases across six files with 776 passes, 88 unsupported, zero failures, and 706 new passes.
  The full suite reached 8,169 passes and exposed three failures. The primary checkout
  dropped the trial so the resting-ability merge could proceed on the verified branch.
  Lane 2 owns the retry with the native attack-target contract and canonical array dot-index
  lookup. The [focused retry](../.b5-experiments/rust-port-lanes/lane-2-evidence/snapshot-retry-targeted-5590828c/)
  recorded 33 passes, 18 unsupported, zero failures or lost passes, and six new passes. All three
  previously failing cases passed. The [merge candidate](../.b5-experiments/rust-port-lanes/lane-2-evidence/snapshot-retry-after-treaty/)
  compiled with the resting-ability and treaty changes. Its full gate passed against the
  7,288-pass treaty report with all source fingerprints matching the integration checkout.
  It landed in `4fcaa035`, and the lane 2 worktree fast-forwarded to the merge.
- **Combined lane 1 and lane 3 mutations** — One
  [native build](../.b5-experiments/rust-port-lanes/lane-1-evidence/combined-plants-62768c90/)
  checks the three [treaty thresholds](../.b5-experiments/rust-port-lanes/lane-1-evidence/threshold-mutation-witnesses.md)
  and three [resting ability and aftermath witnesses](../.b5-experiments/rust-port-lanes/lane-3-evidence/planted-resting-and-aftermath.patch).
  The narrowed [lane 3 merge patch](../.b5-experiments/rust-port-lanes/lane-3-evidence/resting-and-aftermath-integration.patch)
  keeps the shared calculation, aftermath eligibility, and direct probe. Its zone and participation
  changes remain separate until fixed cases reach assertions past the inspection reward guard.
  The combined run temporarily applies the narrowed lane 3 patch to lane 1, plants both sets, then
  reverses all three patches and checks the original lane 1 sources by SHA-256.
  All six intended errors were caught, and the lane returned to its original source hashes.
  The narrowed [lane 3 full gate](../.b5-experiments/rust-port-lanes/lane-3-evidence/integration-5590828c/)
  passed on the verified Mob Violence baseline. The narrowed patch landed in `c711ea94`.
  The
  [treaty candidate](../.b5-experiments/rust-port-lanes/lane-1-evidence/integration-with-resting-no-snapshot/)
  compiled with those resting-ability changes and the separate proof bindings. Its targeted
  checks, all-target/all-feature Clippy, and full gate passed. The case bindings landed
  separately from the source-only treaty commit in the same fast-forward to `2b591100`.

- **Shadow gate input** — The historical [54-file list](../.b5-experiments/spine-20261125/spine11-20261126/wide-files.txt)
  contains 54 paths that still exist in the primary checkout. The previous
  [sample runner](../.b5-experiments/spine-20261125/merge31-32-20261129/run.sh) records the
  probe-every-ten configuration. Use the current integration source and a fresh output directory
  when the merge cadence calls for the sample.
- **Periodic shadow checkpoint** — After the treaty merge, the
  [shadow run directory](../.b5-experiments/rust-lanes-shadow-20261203/) records treaty source
  `2b591100`. The workspace helper initially hit a Windows sandbox junction denial. The fresh
  `validation-retry/` workspace was created with the sealed dependency tree. An offline
  `test:batch` for `owner:931` passed all 103 tests. The probe addon built in the fixed lane 1
  worktree and its path and SHA-256 are in the run directory. The
  [54-file runner](../.b5-experiments/rust-lanes-shadow-20261203/run-shadow-gate.ps1) started
  after the snapshot native gate released the heavy-run lock. The sample is against treaty
  checkpoint `2b591100`, which is the recorded addon and TypeScript workspace source.
- The [shadow sample report](../.b5-experiments/rust-lanes-shadow-20261203/shadow/summary.json)
  records 54 passing Vitest files and 2,118 tests. The structural kernel matched all
  9,351 setup commands and 7,489 of 7,698 sampled gameplay commands. The other 209 gameplay
  commands stopped at named unsupported paths. All 54 files produced CPU profiles. The
  query-probe verdict flagged five mocked
  [heuristic rankings](../.b5-experiments/rust-lanes-shadow-20261203/heuristic-rank-triage.md)
  and five monitored authoring projections missing `ballots`.
- A [focused rerun](../.b5-experiments/rust-lanes-shadow-fixes-20261203/) covers public action
  sandbox and three monitored-deal files, including reconstruction to exercise recipient filtering.
  The candidate exposes an empty ballot list only
  inside the existing visible authoring view when there is no open vote. The shadow harness
  compares ranking whenever the TypeScript prototype still has the captured real method.
  The original 54-file artifact and its separate native addon are preserved. The focused run's
  [archived addon](../.b5-experiments/rust-lanes-shadow-fixes-20261203/shadow-candidate-addon.node)
  passed its recorded SHA-256 check. The new validation workspace is sealed and its dependency
  smoke test passed all 103 tests. The [full native gate](../.b5-experiments/rust-lanes-shadow-fixes-20261203/full/frontier.json)
  also passed with 8,193 passes, 31,680 unsupported and zero failures or regressions.
  The [focused shadow summary](../.b5-experiments/rust-lanes-shadow-fixes-20261203/shadow/summary.json)
  records 66 tests passing in all four files, 280 matching seat projections with 35 named
  unsupported paths, and 52 matching rankings with three named unsupported paths. Both probes
  recorded zero divergences and zero errors. All 346 matched structural gameplay commands also
  matched their seat projections, while 11 more gameplay commands reached named unsupported paths.
  The legacy resident summary still lists one command naming a different match, a failure category
  also present in the 54-file sample. The run produced four CPU profiles. These results cover the
  four-file retry of the findings from the historical 54-file sample. The fixes landed in `cc715fdb`.

#### Next claims in progress

- **Named replacement offers** — [Lane 1 claim](../.b5-experiments/rust-port-lanes/lane-1-evidence/named-replacement-next-claim.md).
  Start with ordinary same-seat offers where TypeScript omits the public preview. The full
  `canNamedReplace` group has 1,562 first stops. The narrow claim records two exact menu
  assertions and three defensive predicate mutations. The clean and planted patches are in the
  [lane 1 evidence folder](../.b5-experiments/rust-port-lanes/lane-1-evidence/named-replacement-implementation/).
  Lane commit `578bf365` passed Clippy and the [165-case focused comparison](../.b5-experiments/rust-port-lanes/lane-1-evidence/named-replacement-implementation/clean-71eebad0/frontier.json).
  Of those cases, 28 passed (+7), 137 stopped at unsupported paths, and none failed or regressed.
  Both action-menu witnesses reached the intended assertions. The literal label and relative menu
  order were checked against TypeScript source. The [merged-source gate](../.b5-experiments/rust-port-lanes/lane-1-evidence/named-replacement-implementation/integration-3eb3c8c1/)
  gained 28 full-suite passes and confirmed zero regressions. The change landed in `2cf187fc`.
  The [next quote claim](../.b5-experiments/rust-port-lanes/lane-1-evidence/automatic-replacement-quote-next-claim.md)
  narrows the public preview to the automatic quotes for Alyt Neroon and Prime Minister Refa,
  with fixed chooser-projection witnesses and an
  [unapplied candidate](../.b5-experiments/rust-port-lanes/lane-1-evidence/automatic-replacement-quote-implementation/).
- **Activation target eligibility** — [Lane 2 claim](../.b5-experiments/rust-port-lanes/lane-2-evidence/activation-next-claim.md).
  Start with `requireTeep` and `requireNeutralTeep` for Psi Academy and Underground Railroad,
  within the 2,377-stop ability-field group. The implementation and separate probe bridge are
  staged in the [lane 2 evidence folder](../.b5-experiments/rust-port-lanes/lane-2-evidence/activation-implementation/)
  and applied in lane 2. The focused case binary built and all-target, all-feature Clippy passed.
  The [99-case focused comparison](../.b5-experiments/rust-port-lanes/lane-2-evidence/activation-implementation/focused-clean-71eebad0/comparison.json)
  finished with 18 passing (+6), 81 unsupported, zero failures, and zero regressions. All three
  Railroad legality assertions passed. The separate printed-Psi menu mutation still needs a fixed
  assertion. The clean lane commits are `823fc476` and `27ec1b80`. The composed candidate
  `50dfddc0` on `2cf187fc` passed its
  [merged-source gate](../.b5-experiments/rust-port-lanes/lane-2-evidence/activation-implementation/integration-2cf187fc/full/)
  with 8,909 passing (+30), 30,964 unsupported, zero failures, and zero regressions. Clippy passed
  on the composed source. Both activation commits landed together at `50dfddc0`.
  The [next activation claim](../.b5-experiments/rust-port-lanes/lane-2-evidence/activation-next-claim-require-target-mark.md)
  covers the Star Chamber target mark threshold and has fixed positive and negative witnesses.
  The [candidate and two plants](../.b5-experiments/rust-port-lanes/lane-2-evidence/require-target-mark-implementation/)
  passed apply checks and need runtime verification.
- **Remaining helper signatures** — [Lane 3 claim](../.b5-experiments/rust-port-lanes/lane-3-evidence/harness-contracts-next-claim.md).
  Start with `sponsorCost` (728 first stops) and `factionMarkTotal` (288 first stops).
  The [lane 3 evidence folder](../.b5-experiments/rust-port-lanes/lane-3-evidence/harness-contracts-71eebad0/)
  contains the isolated sponsor and mark reports. The overlapping selections gained 245 and 44
  passes respectively, or 288 distinct new passes, with zero failures or regressions. Clippy passed.
  A standalone probe on an existing fixture observed a quote of 3 for both the legacy shorthand and
  typed call, and 2 when the typed call added one assistant discount. Rebased candidate `3eb3c8c1`
  passed its [merged-source native gate](../.b5-experiments/rust-port-lanes/lane-3-evidence/integration-cc715fdb/).
  The full case comparison finished with 8,851 passing (+658), 31,022 unsupported, zero failures,
  and zero regressions. All three contract mutations were detected. The change landed in `3eb3c8c1`.
  The separate [discard-ledger injection claim](../.b5-experiments/rust-port-lanes/lane-3-evidence/discard-ledger-next-claim.md)
  covers 859 first stops and records the fixed witnesses and unknown-tail proof.
  The [isolated adapter and smoke fixtures](../.b5-experiments/rust-port-lanes/lane-3-evidence/discard-ledger-implementation/)
  preserve other raw state fields. Five foundation files gained six passes with no regressions.
  Across both selectors, 415 cases advanced beyond discard setup. The temporary native smokes
  passed, covering legacy unknown-tail order, raw numeric representation, final overlay binding,
  and typed save/restore. Removing reconciliation triggered the expected rejection. Clippy passed.
  Lane commit `4d031f46` was rebased unchanged to `ab435927`. Its
  [integration gate](../.b5-experiments/rust-port-lanes/lane-3-evidence/discard-ledger-implementation/integration-50dfddc0/)
  finished with 8,947 passing (+38), 30,926 unsupported, zero failures, and zero regressions. Typed
  entry continues to report invalid legacy shapes such as explicit null discard ledgers as
  unsupported. The change landed in `ab435927`.
  The [next harness claim](../.b5-experiments/rust-port-lanes/lane-3-evidence/effective-influence-rating-next-claim.md)
  covers 151 `stats.effectiveInfluenceRating` first stops. The
  [one-file candidate and plant](../.b5-experiments/rust-port-lanes/lane-3-evidence/effective-influence-rating-implementation/)
  passed apply checks and are ready for a focused run after integration.
- The lane 1 and lane 3 planted errors shared [one isolated validation build](../.b5-experiments/rust-port-lanes/lane-1-evidence/named-replacement-implementation/combined-plants-578bf365/).
  Host selection, sponsor selection, faction marks, ambassador eligibility, and Destiny threshold
  each failed the intended assertions. The Shai mark mutation was masked by a separate Ranger
  entry guard and is excluded from the verified witnesses. The mutation worktree was restored to
  its original file hashes before lane 1 was rebased.
- The [second combined mutation build](../.b5-experiments/rust-port-lanes/lane-2-evidence/activation-implementation/combined-railroad-menu-plants-27ec1b80/)
  detected all three Railroad predicate changes. Inverting the named-menu match caused the two
  fixed commands to reject their replacement choice at step 19. The worktree was restored and
  all four mutations have distinct verified causes.
- The [second 54-file checkpoint](../.b5-experiments/rust-lanes-shadow-next-20261203/) used
  the verified named replacement source `2cf187fc`, a fresh sealed validation workspace,
  and a separately archived native addon. Workspace creation passed and the dependency smoke
  passed all 103 tests. The [archived addon](../.b5-experiments/rust-lanes-shadow-next-20261203/shadow-candidate-addon.node)
  passed its recorded SHA-256 check. The [shadow summary](../.b5-experiments/rust-lanes-shadow-next-20261203/shadow/summary.json)
  records 2,118 TypeScript tests passing, 9,351 of 9,351 setup matches, and 7,489 of 7,698 structural
  gameplay matches. All 7,489 matched gameplay states also matched their seat projections. The
  other 209 gameplay commands reached named unsupported paths. Across 8,922,650 query calls the
  run recorded zero divergences and zero Rust errors. The earlier projection and ranking
  discrepancies cleared. The run produced 54 CPU profiles and recorded zero injection failures.
- **Batch 1 of 10** — Automatic Alyt Neroon and Prime Minister Refa quotes, the Star
  Chamber target-mark threshold, and the `stats.effectiveInfluenceRating` case binding. The patches
  came from three separate lanes and are recorded as `11fad145`, `c7988af0`, and `03997020`.
  The [five-file focused gate](../.b5-experiments/rust-port-lanes/focused-batch-01-20261203/)
  compiled the batch once in 5m 21s and ran in 4.07s. Across 219 cases, 85 passed (+7), 134 were
  unsupported (−7), and zero failed or regressed against the discard baseline. Both automatic quote
  cases reached the intended quote assertions and stopped later during replacement resolution.
  Star Chamber reached the marked and unmarked target checks, and the influence-rating binding
  reached the Eye and Popular Tariffs rating assertions. The batch merged at `03997020`.
- **Batch 2 of 10** — Centauri Beta I’s ability threshold, event target readiness, and the
  `stats.cardTextBlanked` case binding. The
  [four-file focused comparison](../.b5-experiments/rust-port-lanes/focused-batch-02-20261203/candidate/frontier.json)
  used the existing batch 1 binary for its exact baseline. The three changes shared one build
  (3m 50s) and one focused run (4.07s). The run caught the intended rotation, neutralization, and
  ability threshold boundaries, confirmed the Beta positive and negative checks, and confirmed
  both blanked and unblanked results. The complete event effects and Beta reentry reached later
  guards. The batch merged at `5e797fbc`.
- **Batch 3 of 10** — Character-mark count, faction-mark count, and Shadow War
  threshold case bindings. The [eight-file baseline](../.b5-experiments/rust-port-lanes/focused-batch-03-20261203/baseline/)
  reused the batch 2 binary. The shared build took 4.65 seconds. Across 254 cases, 80 passed (+16),
  174 were unsupported (−16), and zero failed or regressed. The Eye and both Higher Calling
  cases confirmed mark counts. Growing Conspiracy confirmed the threshold with and without the
  source active. The batch merged at `27ecfbc1`.
- **Batch 4 of 10** — Spendable influence, base ability, and effective printed ability.
  The ability readers preserve the fixture’s supplied definition. The
  [eight-file baseline](../.b5-experiments/rust-port-lanes/focused-batch-04-20261203/baseline/)
  reused the batch 3 binary and measured 73 passing, 213 unsupported, and zero failures. The
  [shared focused build](../.b5-experiments/rust-port-lanes/focused-batch-04-20261203/candidate/)
  took 8m 15s and the focused run took 8.02s. Kha’Mak and Surveillance passed. Hand checked printed
  Leadership before a later agenda removal guard, and the Cyborg cases reached the continuity guard.
  The batch merged at `7340f458`.
- **Batch 5 of 10** — Sol low prepared the
  [trait, loyalty, and pre-damage ability adapters](../.b5-experiments/rust-port-lanes/lane-3-evidence/stat-values-follow-up/).
  The patch passed the strict apply check against `7340f458` and preserves the existing
  `currentAbility` diagnostic. The five-argument pre-damage call is in scope. Extra target-set
  arguments and detached card or catalog inputs still need separate coverage. The
  [five-file comparison](../.b5-experiments/rust-port-lanes/focused-batch-05-20261203/) passed with
  26 passing (+4), 85 unsupported (−4), and zero failures or regressions. The Calenn cases passed.
  The loyalty and trait cases reached their expected assertions and then reached later guards.
  The shared unoptimized build took 2m 50s and the test took 6.33s. The baseline used the unchanged
  optimized batch 4 binary. The batch merged at `4cbd1994`.
- **Batch 6 of 10** — Free Trade and card loyalty reads. The
  [reviewed patch](../.b5-experiments/rust-port-lanes/lane-3-evidence/trade-and-loyalty/) preserves
  the full relation object and the loyalty check’s supplied definition. The
  [four-file focused gate](../.b5-experiments/rust-port-lanes/focused-batch-06-20261203/) passed
  with one warm build in 54.91 seconds and a run in 25.04 seconds. Commerce passed its suspended
  trade assertion. The fleet and loyalty checks reached their expected values and later guards.
  The batch merged at `036cf3ee`.
- **Batch 7 of 10** — Ready Round start, end-of-turn expiry, and effective bold traits.
  Sol low’s [probe patch](../.b5-experiments/rust-port-lanes/lane-3-evidence/turn-and-traits-probes/)
  preserves all underlying engine guards. The
  [focused comparison](../.b5-experiments/rust-port-lanes/focused-batch-07-20261203/candidate/frontier.json)
  took one 34.53-second build and checked 355 cases. Surveillance and the timed turn rule passed.
  The race case reached a regex assertion that the native harness does not support. Lady Daggair
  and Techno-mage confirmed the trait output in a
  [supplemental run on the same build](../.b5-experiments/rust-port-lanes/focused-batch-07-20261203/traits-witnesses/).
  The batch merged at `0153f5d2`.
- **Batch 8 of 10** — Conflict reveal, conflict cleanup, and the Psi Corps instance predicate.
  The [probe handoff](../.b5-experiments/rust-port-lanes/lane-3-evidence/conflict-reachability-probes/)
  preserves native guards and restricts fixture cleanup to a current conflict reference.
  The [seven-file focused gate](../.b5-experiments/rust-port-lanes/focused-batch-08-20261203/)
  passed after a 35.93-second shared build. The cleanup witness passed. Reveal and Psi Corps
  reached their assertions before separate reward and sponsorship guards. The batch merged at
  `87141401`.
- **Batch 9 of 10** — Neutralization, Crusade protection, and played-mark probes. The
  [five-file comparison](../.b5-experiments/rust-port-lanes/focused-batch-09-20261203/)
  confirmed aid-fleet neutralization and both Elder fleet marks. Crusade protection reached its
  assertion before a later conflict-target method. The batch merged at `67a45e8a`.
- **Batch 10 of 10** — The [required-draw and sponsorship-race probes](../.b5-experiments/rust-port-lanes/lane-3-evidence/full-checkpoint-probes/)
  are ready. Keep `applyConflictCardRewards` separate until Vital Interests applies its expected
  rating reduction. Candidate `5741c5f6` is running the
  [checkpoint](../.b5-experiments/rust-port-lanes/focused-batch-10-20261203/) with one optimized
  candidate build, five focused files, and the complete fixed inventory. The 5m 30s Cargo invocation
  produced both the native case executable and the archived Node addon for the
  [periodic shadow sample](../.b5-experiments/rust-lanes-shadow-checkpoint-10-20261203/).
  The archived addon’s SHA-256 matched the record and Node loaded its four exported functions.
  The TypeScript and fixture sources match the current merged branch. The sealed validation
  workspace passed its 103-test dependency smoke. The focused run finished in 4.51 seconds with
  47 passing (+13), 112 unsupported (−13), zero failures, and zero regressions. The full native
  inventory finished in 575.31 seconds on the same executable with 9,613 passing (+666), 30,260
  unsupported (−666), zero failures, and zero regressions. The user moved TypeScript verification
  to the end of the migration. The [interrupted shadow run](../.b5-experiments/rust-lanes-shadow-checkpoint-10-20261203/interrupted.txt)
  is retained as partial evidence. The native gate passed and the batch merged at `5741c5f6`.
- **Cycle 2, batch 1 of 10** — The [first Rust-only gate](../.b5-experiments/rust-port-lanes/cycle-02-batch-01-20261203/)
  combines [Vital Interests reward settlement](../.b5-experiments/rust-port-lanes/lane-3-evidence/full-checkpoint-probes/vital-interests.md),
  promotion pricing, and the [guarded Action-round contribution probe](../.b5-experiments/rust-port-lanes/lane-3-evidence/contribution-probe-implementation/).
  Vital Interests uses the stored defender and independent rating-loss hook. Contribution keeps
  Resolution guarded because the order of its bonus and doubling operations still differs from
  TypeScript. The reused-binary baseline measured 114 passing, 299 unsupported, and zero failures
  across nine files. One shared build took 40.78 seconds. The Rust-only run took 24.28 seconds
  and gained 36 passes with zero failures or regressions. Vital Interests and both Altruism cases
  reached the intended assertions. The passive economy promotion case passed. The batch merged
  at `8fd8580a`.
- **Cycle 2, batch 2 of 10** — The [Rust gate](../.b5-experiments/rust-port-lanes/cycle-02-batch-02-20261203/)
  combines Resolution contribution ordering with probes for marked-play discounts and Shadow
  surcharges. Nine cases became passing and five reached later guards after the economy probes.
  The [supplemental ordering witness](../.b5-experiments/rust-port-lanes/cycle-02-batch-02-20261203/resolution-witness-pinned/)
  used the archived candidate binary and the authored Personal Sacrifice base to assert that the
  Resolution doubling precedes the attached Diplomacy bonus. Its first attempt used a scratch
  filename without a base-index entry. The pinned-base rerun passed all three assertions and the
  fixed inventory was unchanged. Batch 3 candidates are archived separately for
  [conflict-return and Out of My Sky](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-02-next-claim/),
  [Growing Distrust](../.b5-experiments/rust-port-lanes/lane-1-evidence/growing-distrust-next/), and
  [Draw purchase offers](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-02-offer-buy-probe/).
- **Cycle 2, batch 3 of 10** — The [combined Rust gate](../.b5-experiments/rust-port-lanes/cycle-02-batch-03-20261203/)
  confirmed both conflict-return cases, both authored Out of My Sky cases, eleven Growing Distrust
  cases, and four Draw purchase cases. One shared build took 46.44 seconds. The focused case run
  took 22.84 seconds. The batch merged at `50d524f3`.
  To resume, use `cycle-02-batch-03-20261203/candidate` as `-PreviousRun`. Initial batch 4 patches
  and witnesses are in [source discard after scoring](../.b5-experiments/rust-port-lanes/lane-1-evidence/score-discard-live-source-next/)
  and [victory blocking](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-02-victory-check-probe/).
  A [Blockade draft](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-02-next-claim/blockade.patch)
  also passed its strict apply check against the batch 3 source. Batch 4 still needs review and its
  shared Rust gate.
- **Cycle 2, batch 4 of 10** — The [combined Rust gate](../.b5-experiments/rust-port-lanes/cycle-02-batch-04-20261203/)
  confirmed three Blockade cases including expiry, six live/departed challenge-source cases, and
  seven cases reaching the victory check. One shared build took 44.71 seconds and focused fixtures
  ran in 6.37 seconds. The batch merged at `17e4f961`. For batch 5, use the batch 4 `candidate`
  as `-PreviousRun`. Drafts and witnesses are in
  [shadow surcharge payment](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-02-shadow-surcharge-payment-probe/),
  [scoring participant qualification](../.b5-experiments/rust-port-lanes/lane-1-evidence/score-participant-qualifications-next/), and
  [Establish Base fleet attack](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-02-next-claim/establish-base-fleet-attack.md).
- **Cycle 2, batch 5 of 10** — The [combined Rust gate](../.b5-experiments/rust-port-lanes/cycle-02-batch-05-20261203/)
  confirmed the authored Expelled and Illegal Raid losses when their required participants were
  missing, the Establish Base fleet penalty on a loss, and the Shadow surcharge payment. Seventeen
  cases moved to later Council outcome or search-continuation guards. One shared build took 58.32
  seconds and the focused candidate ran in 31.09 seconds. The batch merged at `8e747142`.
  Batch 6 draft patches and witnesses are archived for
  [multi-side scoring](../.b5-experiments/rust-port-lanes/lane-1-evidence/multi-side-scoring-next/),
  [influence transfer](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-02-next-claim/transfer-influence-from-target.patch), and
  [Ready effects](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-02-ready-effects-probe/).
  Use the batch 5 `candidate` directory as `-PreviousRun` when the batch 6 changes are reviewed.
- **Cycle 2, batch 6 of 10** — Seven multi-side scoring cases and eight Ready cases became
  passing. Fourteen other cases moved to later guards. First Contact Protocols checked its win
  and both influence ratings before reaching its later `activeTurnRules` probe guard. Review of
  the [first candidate](../.b5-experiments/rust-port-lanes/cycle-02-batch-06-20261203/) found that
  printed hand-discard and Demonstrative reward dispatch still runs when the declaration is
  blanked. The [guarded rerun](../.b5-experiments/rust-port-lanes/cycle-02-batch-06-guard-20261203/)
  kept those paths unsupported and matched all 410 initial focused outcomes. Its build took
  33.32 seconds and candidate tests took 10.82 seconds. The reviewed batch merged at `b174c6ca`.

  Batch 7 used `cycle-02-batch-06-guard-20261203/candidate` as
  `-PreviousRun`. The initial drafts were
  [internal replacement offer refresh](../.b5-experiments/rust-port-lanes/lane-3-evidence/replacement-internal-offer-refresh/),
  [Expelled council outcome](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-02-next-claim/expelled-council-outcome.md), and
  [Illegal Raid search](../.b5-experiments/rust-port-lanes/lane-1-evidence/illegal-raid-search-next/).
  The replacement draft affects the internal offer refresh. The
  [public quote port](../.b5-experiments/rust-port-lanes/lane-3-evidence/replacement-public-quote-frontier.md)
  remains open. The mutable quote simulation needs the same public field projection,
  redaction, and rehydration as TypeScript. The shallower lead preview cannot supply that state.

- **Cycle 2, batch 7 of 10** — Merged at `531a4890` from handoff `1e5ae88b`. The
  [shared gate](../.b5-experiments/rust-port-lanes/cycle-02-batch-07-20261203/) retained
  the selector union, aggregate patch, executable and SHA-256, source revisions, and logs. It used
  the established `rust-lanes-registry-20261203/staged-baseline-bases` read-only fallback.
  The archived baseline took 42.83 seconds, the shared build took 85 seconds, and candidate tests
  took 47.35 seconds. All 616 selected cases were retained. Fifteen cases became passing,
  37 reached a later fixture step, and 60 replacement cases changed guards within the same
  fixture step. None stopped at an earlier step.

  The [witness comparison](../.b5-experiments/rust-port-lanes/cycle-02-batch-07-20261203/witness-comparison.json)
  records five passing Illegal Raid cases, including deterministic replay and both recipient views.
  Three Expelled cases checked removal from the ISA, conversion and attachment before stopping at
  `isaMembershipBlocked`. The missing-supporter loss remained passing. The focused replacement
  cases preserved the public quote guard and concealed-board omission. The fixed explicit multi-option
  Raid case still stops at `recoveryActions`, so runtime evidence covers the automatic single-option
  continuation. The reviewed constituent patches are
  [offer refresh](../.b5-experiments/rust-port-lanes/lane-3-evidence/replacement-internal-offer-refresh/replacement-internal-offer-refresh.patch),
  [Expelled](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-02-batch-07-expelled-review/),
  and [Illegal Raid](../.b5-experiments/rust-port-lanes/lane-1-evidence/cycle-02-batch-07-raid-review/).
  Six sub-agents ran concurrently. Implementation used GPT-6.2 Sol low, and the fixture frontier and
  independent batch review used GPT-6 Luna low.

  Batch 8 used `cycle-02-batch-07-20261203/candidate` as `-PreviousRun`. Its constituent drafts were
  [ISA membership and blocked Join ISA admission](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-02-batch-08-isa-membership-probe/),
  [Unrest Draw loss](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-02-batch-08-unrest-draw/),
  and [Homeworld conflict income](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-02-batch-08-homeworld-income/).
  Successful Join ISA and accepting a Campaign allowance remain guarded. The
  [conflict turn obligations draft](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-02-conflict-turn-obligations/)
  targets `phase4-obligation-five`.

- **Cycle 2, batch 8 of 10** — Merged at `3eab7095`. The
  [verified gate](../.b5-experiments/rust-port-lanes/cycle-02-batch-08-homeworld-answers-20261203/)
  used the batch 7 executable baseline and the same read-only bases. Its archived baseline,
  shared build, and candidate tests took 9.70, 56.31, and 12.02 seconds respectively. All 187
  cases were retained. Forty-one cases became passing and five reached a later fixture step.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-02-batch-08-homeworld-answers-20261203/witness-comparison.json)

  Thirty Homeworld cases passed, covering payment, decline, blanking, save/resume, changed
  controller or entry generation, and independent bonuses. Three Expelled cases passed,
  including the blocked Join ISA event before payment. Six obligation cases passed,
  including Despair stacking, source departure, and expiry. Unrest's actual Draw transition
  and once-per-turn save/resume passed. Its blanking witness checked the unchanged station
  rating before the separate `generatedDiscardTypes` probe guard. Continued Progress reaches
  the Draw collection guard. Campaign allowance acceptance remains guarded.

  The [first attempt](../.b5-experiments/rust-port-lanes/cycle-02-batch-08-20261203/) retained a
  failed build due to two redundant path qualifiers introduced by the Unrest import. The
  [second attempt](../.b5-experiments/rust-port-lanes/cycle-02-batch-08-qualification-20261203/)
  compiled and passed the numerical gate but exposed the missing Homeworld answer allowlist
  entry. The final candidate includes both corrections and preserves the earlier attempts.

  Batch 9 used `cycle-02-batch-08-homeworld-answers-20261203/candidate` as
  `-PreviousRun`. Its claims are
  [Draw obligations](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-02-batch-09-draw-obligations/),
  [Corwin activation and probes](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-02-batch-09-corwin-activation/),
  [optional identity seat](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-02-batch-09-identity-allows/),
  and [character search matches](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-02-batch-09-character-search-matches/).
  Public replacement planning still requires the reconstruction boundary above.

- **Cycle 2, batch 9 of 10** — Merged at `00260497`. The
  [verified gate](../.b5-experiments/rust-port-lanes/cycle-02-batch-09-qualification-20261203/)
  used the final batch 8 executable and the established read-only bases. Its archived baseline,
  shared build, and candidate tests took 26.63, 100, and 27.74 seconds respectively. All 729
  cases were retained. The [witness comparison](../.b5-experiments/rust-port-lanes/cycle-02-batch-09-qualification-20261203/witness-comparison.json)
  records 195 new passes, 25 later fixture steps, and seven changed guards within the same
  fixture step. No case stopped at an earlier step.

  Continued Progress and Force the Issue passed six Draw cases, including queue cleanup and
  the influence floor. Eight Corwin cases passed, exercising illegal targets, discounted
  sponsorship, recipient generation, duration, and source departure. Character search passed
  all 176 matrix and five authored filter cases that first stopped at `characterSearchMatches`.
  The separate `duplicateDrakhSearchLegal` flow remains guarded. Seven identity cases cleared
  the optional-seat argument and exposed the existing definition-input contract. The
  [first attempt](../.b5-experiments/rust-port-lanes/cycle-02-batch-09-20261203/)
  retained the failed build caused by redundant qualifications after importing `safe_integer`.

  Batch 10 used `cycle-02-batch-09-qualification-20261203/candidate` as
  `-PreviousRun` and
  `focused-batch-10-20261203/candidate/full/rust-cases.json` as `-FullBaseline`. Batch 10 claims
  [named entry removal](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-02-batch-10-named-entry-removal/),
  [sponsor faction input](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-02-batch-10-can-sponsor-probe/),
  [spectator briefing](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-02-batch-10-spectator-briefing/),
  [contribution phase admission](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-02-batch-10-draw-contribution/),
  and the [identity definition-input follow-up](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-02-batch-10-identity-definition/).

  The historical `resident-finish.ts` command still routes to the board-gated resident path.
  Final acceptance needs a translated-engine mode that fails on any fallback or unsupported
  operation and preserves all 46 scenarios' checks. `structural-apply` can carry commands,
  snapshots and offers, and the structural projection probes can supply views. Decision stamps,
  finished views, reconstruction visibility, seat visibility and replay export still require
  translated support or assembly from translated primitives before this gate can pass.

- **Cycle 2, batch 10 of 10** — Merged at `9e5bbe5d`. The
  [shared checkpoint](../.b5-experiments/rust-port-lanes/cycle-02-batch-10-20261203/)
  used the last verified batch 9 executable and the established read-only bases. Its focused
  baseline was 227 passing and 959 unsupported across 1,186 cases. The candidate added 97
  passes, advanced 22 cases to a later step, and changed two guards within a step.
  [Focused witnesses](../.b5-experiments/rust-port-lanes/cycle-02-batch-10-20261203/witness-comparison.json)

  The archived baseline took 113.51 seconds, the shared optimized build took 548 seconds,
  and focused tests took 25.60 seconds. The candidate executable had SHA-256
  `EC79839C129020AADCB33BD38E3B9597E3F916303BF80677290D0689C1EDDF97`.
  The same executable ran the full 39,873-case inventory under the shared lock with 20
  workers in 366.46 seconds.
  [Full witnesses](../.b5-experiments/rust-port-lanes/cycle-02-batch-10-20261203/full/witness-comparison.json)

  The two-Lochley case checked both definition-based rejections. General NaTok's standalone
  entry checked the predecessor bans even without a live predecessor. Sponsorship and
  briefing passed their selected authored witnesses. Coplann's normal-entry ban case
  still reaches the Zathras, Juphar and entry-mark prompt guard. Personal Sacrifice cases
  checked contribution before advancing into later probe gaps. The focused run did not
  independently assert a null spectator's exact target label.

  Cycle 3, batch 1 used `cycle-02-batch-10-20261203/candidate` as
  `-PreviousRun`. Its drafted claims are
  [recovery-source readiness](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-03-recovery-action-readiness/),
  [modifier target admission](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-modifier-target/),
  [duplicate Drakh rejection](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-duplicate-drakh-admission/),
  [Telepathic Scan without a review](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-03-telepathic-scan-no-review/),
  and [conditional influence gain](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-03-conditional-influence-gain/).
  Positive Drakh search, applying conflict modifiers, and inspection continuations remain open.
  The separate [46-scenario design](../.b5-experiments/rust-port-lanes/lane-1-evidence/structural-resident-finish-design/README.md)
  has unverified drafts for [replay export](../.b5-experiments/rust-port-lanes/lane-2-evidence/structural-replay-export/)
  and [reconstruction visibility](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-structural-reconstruction-visibility/).
  The [fail-closed transport draft](../.b5-experiments/rust-port-lanes/lane-4-evidence/structural-resident-finish-transport/)
  maps all nine exchange operations. Manual legacy checkpoints still need their full catalogs and
  offers, the structural command endpoint still needs its wrong-match check, and downstream
  commands and assertions have yet to pass on that transport.

- **Cycle 3, batch 1 of 10** — Merged at `62c9e800`. The
  [shared gate](../.b5-experiments/rust-port-lanes/cycle-03-batch-01-20261203/) retained
  all 3,470 selected cases. The optimized archived baseline took 11.86 seconds, the shared
  build took 47.32 seconds, and candidate tests took 45.54 seconds. Five cases became passing,
  six reached later fixture steps, and 203 changed guards within a step.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-03-batch-01-20261203/witness-comparison.json)

  Illegal Raid now passes the authored multi-option eligibility check, including the
  Natchok Var exception. Accommodations, Battle Momentum and Right Makes Might reject their
  ineligible targets as authored. Rapid Growth passes the no-award branch. Its below-cutoff
  payout has no direct witness in this run. Airlock Mishap still reaches the untreated
  damage operation. Of the same-step advances, 179 reached `addConflictModifier` and 22
  reached `drakhSponsorshipPlan`. Telepathic Scan without an initiating supporter reached
  the later aftermath-filter guard.

  Cycle 3, batch 2 used `cycle-03-batch-01-20261203/candidate`
  as `-PreviousRun` and the established read-only bases. Drafts include
  [Human Security Fleet non-attack damage](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-03-batch-02-non-attack-activation-damage/)
  and [Disillusioned Garibaldi named replacement admission](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-02-disillusioned-replacement/).
  The remaining changes were
  [attack protection rewards](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-03-batch-02-attack-protection/)
  and [Goods and Services restricted restoration](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-02-restore-services/).

- **Cycle 3, batch 2 of 10** — Merged at `ba304cf2`. The
  [shared gate](../.b5-experiments/rust-port-lanes/cycle-03-batch-02-20261203/)
  retained 783 selected cases and added 35 passes. Twenty-three cases reached later fixture
  steps and another 23 changed guards within a step. The archived baseline took 60.86 seconds,
  the shared build took 47.40 seconds, and candidate tests took 63.75 seconds.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-03-batch-02-20261203/witness-comparison.json)

  Human Security Fleet passed the armor-bypass and illegal/stale-target assertions.
  Its serialized restart still stops at the `restore` probe. Thirty-two attack protection
  cases passed across audit, cost and matrix files. Goods and Services checked the applied
  influence restoration and unchanged ordinary spendable before the development helper;
  spending the restricted balance natively and reversing the grant remain open. Garibaldi
  checked equality and the strict current-Diplomacy threshold before the attachment-action
  options guard.

  Cycle 3, batch 3 used `cycle-03-batch-02-20261203/candidate`
  as `-PreviousRun`. Drafts are
  [sustained attack resistance and optional opponent](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-03-batch-03-sustained-attack-resistance/),
  [ambassador character requirements](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-03-ambassador-requirements/),
  [development spendable](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-03-batch-03-development-spendable/),
  and [host ability-increase restriction](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-03-host-ability-increase-probe/).
  [Apocalypse Box](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-03-apocalypse-ready/README.md)
  remains guarded pending continuity-choice command reentry and deferred Draw purge support.
  Treat the resident transport drafts as unverified until their full scenario
  assertions run exclusively through the translated engine.

- **Cycle 3, batch 3 of 10** — Merged at `49320ed9`. The
  [shared gate](../.b5-experiments/rust-port-lanes/cycle-03-batch-03-20261203/)
  retained 1,279 cases, added 70 passes, and advanced 51 more cases to later fixture
  steps. The archived baseline took 45.65 seconds, the shared build took 50.11 seconds,
  and candidate tests took 47.78 seconds.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-03-batch-03-20261203/witness-comparison.json)

  Vorlon Cruiser checked its resistance in both attack directions before the direct
  non-attack `damage` probe. Sixty cases passed across the affected Babylon Fleet,
  replacement service and succession matrices. Ivanova's authored cases passed effective
  loyalty, species, blanking and neutralization checks. Goods and Services checked a
  development balance of four and reached `stats.applyInfluence`; Personal Sacrifice
  checked the host restriction and reached the separate commitment argument contract.

  Cycle 3, batch 4 used `cycle-03-batch-03-20261203/candidate`
  as `-PreviousRun`. Start with the
  [serialized restore draft](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-04-restore/)
  and the [first rotated supporter record](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-03-batch-04-first-rotated-supporter/).
  The remaining changes were [restricted promotion payments](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-03-batch-04-development-payment/)
  and [generation-bound faction mark treatment](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-04-replacement-treatment/).

- **Cycle 3, batch 4 of 10** — Merged at `ec8ee823`. The
  [shared gate](../.b5-experiments/rust-port-lanes/cycle-03-batch-04-20261203/)
  retained 953 cases, added five passes, advanced 99 cases to later fixture steps,
  and changed four guards within a step. The archived baseline took 45.40 seconds, the
  shared build took 52.04 seconds, and candidate tests took 43.76 seconds.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-03-batch-04-20261203/witness-comparison.json)

  Human Security Fleet passed the serialized target answer, and command checkpoint
  isolation passed. Telepathic Scan passed the foreign-supporter exclusion; 60 cases
  advanced to the private inspection reward guard. Two faction-mark replacement cases
  passed, and 35 cases reached `markGainAllowed`. Goods and Services checked a native
  promotion and the restricted balance falling from eight to six before the stats mutator.
  Its focused runtime witness does not compare the payment receipt fields.

  Cycle 3, batch 5 used `cycle-03-batch-04-20261203/candidate`
  as `-PreviousRun`. Drafts include
  [direct non-attack damage probe](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-03-batch-05-damage-probe/)
  [rotation and neutralization replacement treatment](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-05-rotate-neutralize-replacement/),
  and [direct payment helpers](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-03-batch-05-fixture-payment/).
  The remaining change was the [private Telepathic Scan continuation](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-05-telepathic-scan/).

- **Cycle 3, batch 5 of 10** — Merged at `c8169db1`. The
  [verified gate](../.b5-experiments/rust-port-lanes/cycle-03-batch-05-source-id-20261203/)
  retained 1,135 cases, added 19 passes, advanced 89 cases to later fixture steps,
  and changed four guards within a step. The archived baseline took 54.84 seconds, the
  shared build took 89 seconds, and candidate tests took 56.75 seconds.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-03-batch-05-source-id-20261203/witness-comparison.json)

  Five Telepathic Scan cases became passing, including saved base Psi and both private
  audiences with spectator exclusion. The discard case still reaches the aftermath filter
  while settling the answer. Vorlon Cruiser passed both attack directions, non-attack
  damage, and expiry on Ready. Enlightened G'Kar passed deferred treatment and one-shot
  revival. The broader restart scenario still reaches the generated conflict label path.
  The Goods and Services fixture passed the restricted payment checks before the separate
  `reverseBenefit` probe. The [first candidate](../.b5-experiments/rust-port-lanes/cycle-03-batch-05-20261203/)
  retained the failed build from comparing an optional event source ID with a string.
  Remove the redundant deserialized `reward_kind` field in the next batch; the Scan
  continuation already validates the wire field before deserializing.

  Cycle 3, batch 6 used `cycle-03-batch-05-source-id-20261203/candidate`
  as `-PreviousRun`. Drafts are
  [plain War scoring](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-06-plain-war/),
  [mark admission probes](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-06-mark-probes/),
  [restricted restoration reversal](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-03-batch-06-reverse-restoration/),
  [Quarantine option read](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-03-batch-06-quarantine-options/),
  and [contribution argument normalization](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-03-contribution-probe/).

- **Cycle 3, batch 6 of 10** — Merged at `bf20003b`. The
  [shared gate](../.b5-experiments/rust-port-lanes/cycle-03-batch-06-20261203/)
  retained 1,177 cases, added 44 passes, advanced 18 cases to later fixture steps,
  and changed seven guards within a step. The archived baseline took 68.86 seconds,
  the shared build took 53.95 seconds, and candidate tests took 70.15 seconds.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-03-batch-06-20261203/witness-comparison.json)

  Both native War direction cases passed. Homeworld cases separately confirmed an
  uncontested payout can prompt the bonus and a zero transfer cannot. The direct War
  tension probes remain open. Goods and Services passed the one-point reversal after
  spending three restricted points. Thirty-three replacement matrix cases passed
  after the mark probes. Personal Sacrifice passed the ability-increase restriction
  case, and its other case now reaches `checkNeutralization`. Garibaldi's Quarantine
  option read advanced to the separate participation-enhancement guard.

  Cycle 3, batch 7 used `cycle-03-batch-06-20261203/candidate`
  as `-PreviousRun`. Drafts include
  [the fixture aftermath filter](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-07-aftermath-filter/)
  and [the generated conflict token's spectator label](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-07-generated-token-viewer/).
  The remaining changes were [native fleet repair](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-03-batch-07-fleet-repair/),
  [threshold neutralization probe](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-07-check-neutralization/),
  and [direct War tension probe](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-07-war-tension-probe/).

- **Cycle 3, batch 7 of 10** — Merged at `bfa7d14c`. The
  [shared gate](../.b5-experiments/rust-port-lanes/cycle-03-batch-07-20261203/)
  retained 1,060 cases, added 151 passes, advanced one case to a later step, and changed
  one guard within a step. The archived baseline took 51.82 seconds, the shared build took
  50.12 seconds, and candidate tests took 61.07 seconds. The candidate removed the unused
  lookup remaining from the earlier War guard.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-03-batch-07-20261203/witness-comparison.json)

  Goods and Services paid for a native fleet repair. War Council passed partial
  amount, snapshot, and mark revalidation cases. Both native and four direct War
  tension cases passed. Enlightened G'Kar's full mechanism now passes its restart
  view checks. The independent pawn-generated privacy cases still require native
  Drakh pawn declaration. Telepathic Scan passed the exact one-card discard and
  exposed the separate hand-discard reversal guard. The two Personal Sacrifice cases
  passed their contribution and neutralization checks.

  Cycle 3, batch 8 used `cycle-03-batch-07-20261203/candidate`
  as `-PreviousRun`. Use the combined
  [Galen activation option](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-03-batch-08-galen-options/),
  [Quarantine movement](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-03-batch-08-quarantine-movement/),
  and [Quarantine participation](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-08-quarantine-participation/)
  drafts. The other changes were [Telepathic Scan hand-discard reversal](../.b5-experiments/rust-port-lanes/lane-2-evidence/cycle-03-batch-08-telepathic-discard-reversal/)
  and [bounded faction-mark purge](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-08-faction-mark-purge/).
  [Drakh pawn prerequisites](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-08-generated-conflict-prerequisites/)
  explain why an option-only change cannot reach the generated-token privacy fixtures.

- **Cycle 3, batch 8 of 10** — Merged at `f24cfb18`. The
  [shared gate](../.b5-experiments/rust-port-lanes/cycle-03-batch-08-20261203/)
  retained 433 cases, added 62 passes, advanced 71 cases to later steps,
  and changed 31 guards within a step. The archived baseline took 21.48 seconds,
  the shared build took 54.57 seconds, and candidate tests took 28.27 seconds.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-03-batch-08-20261203/witness-comparison.json)

  Quarantine rejected a newly promoted offered target before spending. The positive
  and restart cases moved from sponsorship to the direct `cannotDeclareAttack` probe.
  Garibaldi's threshold and attachment-transfer case passed. Telepathic Scan reversed
  exactly the recorded discard and preserved unrelated effects. Resist Control passed
  its mark and influence assertions. Attack the Underlings moved to the faction-target
  prompt probe after checking its purge and payout.

  Cycle 3, batch 9 used `cycle-03-batch-08-20261203/candidate`
  as `-PreviousRun`. Available drafts are
  [Night and Ghost Ship reward choices](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-09-neutralization-benefit/)
  and [repair cost probe](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-09-repair-cost-probe/).
  The remaining changes were [Drakh sponsorship planning](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-03-batch-09-drakh-sponsorship-plan/)
  and [the Quarantine attack-legality probe](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-09-cannot-declare-attack/).

- **Cycle 3, batch 9 of 10** — Merged at `860476b3`. The
  [shared gate](../.b5-experiments/rust-port-lanes/cycle-03-batch-09-20261203/)
  retained 603 cases, added 52 passes, advanced 21 cases to later fixture steps,
  and changed ten guards within a step. The archived baseline took 22.99 seconds,
  the shared build took 47.25 seconds, and candidate tests took 26.00 seconds.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-03-batch-09-20261203/witness-comparison.json)

  Thirty-nine cases became passing across the two reward-choice fixture families.
  War Council quote cases now cover price, blanking, departure and the location
  exception. The Emperor Mollari case confirmed an absent Drakh sponsor plan when
  Shadow gain is blocked. Positive Drakh sponsorship still needs the private search
  continuation. Quarantine cases checked the native attack restriction and reached
  the omitted `participationTextAllows` argument contract.

  Cycle 3, batch 10 used `cycle-03-batch-09-20261203/candidate`
  as `-PreviousRun` and `cycle-02-batch-10-20261203/full/rust-cases.json`
  as `-FullBaseline`. Available drafts include
  [direct put-into-play](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-10-enter-play-probe/),
  [faction-target prompt](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-03-batch-10-faction-conflict-prompt/),
  and [Secret Masters Pawn](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-09-secret-masters-pawn/).
  The [omitted participation argument](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-10-participation-text-optional/)
  was included. Telepathic Scan's new-entry
  case still requires `returnToPlay`. The [Emergency Repairs blocker](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-10-emergency-repairs/README.md)
  records the separate variable payment, native repair, and refund requirements.

- **Cycle 3, batch 10 of 10** — Merged at `567bfb98`. The
  [verified checkpoint](../.b5-experiments/rust-port-lanes/cycle-03-batch-10-pawn-source-20261203/)
  retained 633 focused cases, added 19 passes, advanced six cases to later steps,
  and changed one guard within a step. The archived baseline took 25.03 seconds,
  the shared optimized build took 96 seconds, and focused tests took 7.10 seconds.
  The same executable ran all 39,873 fixed cases with 20 workers under the shared lock
  in 671.20 seconds. Its SHA-256 was
  `D95F34BD8E0A0934718008234AAAC72B44CA2336308A9987253C6CFFC3D4159D`.
  [Focused witnesses](../.b5-experiments/rust-port-lanes/cycle-03-batch-10-pawn-source-20261203/witness-comparison.json)
  [Full witnesses](../.b5-experiments/rust-port-lanes/cycle-03-batch-10-pawn-source-20261203/full/witness-comparison.json)

  Three generated-token cases passed, including ordinary Secret Masters activation
  with no physical conflict card and concealment of unrevealed conflicts, private
  provenance and hidden targets. Quarantine passed native movement, restart, the
  fourth-copy rejection and stale-target rejection. General NaTok passed direct entry
  without replacement-style attachment transfer. Attack the Underlings passed its
  purge and post-purge faction-target rejection.

  The [first attempt](../.b5-experiments/rust-port-lanes/cycle-03-batch-10-20261203/)
  retained the failed lint build. The [first full run](../.b5-experiments/rust-port-lanes/cycle-03-batch-10-entry-20261203/)
  found one lost pass in the Vorlon Strike Fleet leadership case and no failed assertions.
  Pawn option enumeration was calling rotation eligibility on other cards before checking
  the Secret Masters behavior. The final candidate selects the source behavior first
  and includes the Vorlon fleet suite in the focused comparison. The leadership case
  passed, and the final full comparison had no regressions.

  Cycle 4, batch 1 used `cycle-03-batch-10-pawn-source-20261203/candidate`
  as `-PreviousRun`. The independently reviewed drafts are
  [The Trap Is Sprung](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-04-condition-aftermath/),
  [ongoing aftermath promotion](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-ongoing-aftermath-promotion/),
  [effect normal repair](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-effect-normal-repair/),
  and [native finishGame](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-structural-finish-game/)
  with its [separate native acceptance check](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-finish-game-acceptance/).
  The extra native check uses the existing Human–Narn base and preserves all fixed
  fixture rows. The [structural checkpoint drafts](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-structural-resident-checkpoints/)
  and [opening checkpoint draft](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-structural-opening-checkpoints/)
  remain unverified against the final 46 scenarios. Compared with the legacy runtime,
  those scenarios still need the fail-closed structural transport, wrong-match check,
  typed loading for remaining checkpoints, and exact downstream command support.

  Implementation and peer reviews used GPT-6.2 Sol low. Frontier analysis and dedicated
  read-only reviews also used GPT-6 Luna low. Six sub-agent slots were available and
  reused for next-batch preparation during the shared gates.

- **Cycle 4, batch 1 of 10** — Merged at `5de61e62`. The
  [verified run](../.b5-experiments/rust-port-lanes/cycle-04-batch-01-storage-20261203/)
  compared 412 fixed cases. It added 17 passes, with zero failures, lost passes, or
  later or earlier fixture steps. One case changed guards within a step.
  The archived baseline took 6.15 seconds, the shared build took 60 seconds, and the
  candidate tests took 28.01 seconds. The candidate executable SHA-256 was
  `C28E833C7ECB5EF8E459CBC47E18CF9F9D3D9536BF31CDE2CBE627B96076B893`.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-04-batch-01-storage-20261203/witness-comparison.json)

  The Trap Is Sprung passed both native and restart cases, both authored return-attack
  cases, and eight matrix cases. Robert Conner passed all five fixed activation cases,
  including the shared repair cap, aftermath disposal, and preservation of severe damage.
  Approval of the Grey now reaches `abilityDevelopmentPreview: a Leadership gain` within
  the same step. Its complete lifecycle assertions remain pending. A separate native
  assertion passed for structural concession, seat authority, the winner and event receipt,
  duplicate commands, and a fresh command on an already finished match.

  The [first build](../.b5-experiments/rust-port-lanes/cycle-04-batch-01-20261203/) retained
  Rust errors for the boxed promotion grant and an immutable lookup that spanned attack
  mutation. The retry fixed both. Cargo also reported an unused local `guard` in
  `card_target_ops.rs`, which can be removed with the next source change.

  Cycle 4, batch 2 used `cycle-04-batch-01-storage-20261203/candidate`
  as `-PreviousRun`. Next candidates include
  [ready-skip receipt reversal](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-ready-skip-reversal/),
  [Emergency Repairs target legality](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-emergency-repair-target/),
  [frontier step comparisons](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-03-batch-10-later-step-frontier/),
  and the bounded [ordinary Council vote](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-04-batch-02-call-vote/)
  and [Imperial Telepaths](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-04-imperial-telepaths/)
  work. The latter two remain in preparation. The 46 resident scenarios still need the
  structural transport and exact expectations for the 28 tampered opening checkpoints.
  Implementation and peer review used GPT-6.2 Sol low. GPT-6 Luna low handled frontier
  and read-only review.

- **Cycle 4, batch 2 of 10** — Merged at `6485c4ab`. The
  [verified run](../.b5-experiments/rust-port-lanes/cycle-04-batch-02-20261203/)
  compared 485 fixed cases. It added three passes. Twenty-three cases changed guards within
  a fixture step, and no cases moved to a later or earlier step. There were no assertion failures,
  lost passes, or inventory changes. The baseline took 13.96 seconds, the shared build took 41.90
  seconds, and candidate tests took 14.48 seconds. The candidate executable SHA-256 was
  `45788433A64B1FD3D66EE9E6D19524FDDFE43B4CC33CCF3101E0B6F566D5F288`.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-04-batch-02-20261203/witness-comparison.json)

  Disenchantment now passes its independent-skip and repeated-reversal assertions. Glitch
  followed by Not Meant To Be restores Egyptian God's event protection. Approval of the Grey
  now passes its promotion and attachment assertions after the empty Leadership development quote.
  Emergency Repairs passes the native target predicate and proceeds to its recovery quote or
  amount prompt. The authored payment, shared cap, and reversal cases remain unsupported.
  The frontier tool now reports unsupported step changes separately and retains the prior failure,
  regression, and inventory exit rules. Its counts were checked against archived passing and
  regressing full comparisons.

  Cycle 4, batch 3 used `cycle-04-batch-02-20261203/candidate` as
  `-PreviousRun`. Review the archived
  [ordinary Council vote](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-04-native-council-vote/),
  [Imperial Telepaths operation and answers](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-imperial-telepaths-native-operation/),
  and [Emergency Repairs menu and continuation](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-emergency-repair-amount/).
  Conflict declaration and initiation probes are in preparation. The Council draft excludes
  special ballot policies. Imperial Telepaths still needs chooser planning and sponsor/action
  quotes. Emergency Repairs needs its canonical payment, damage, and refund continuation.
  GPT-6.2 Sol low handled implementations and wider peer checks, and GPT-6 Luna low reviewed the
  compact reversals and repair target.

- **Cycle 4, batch 3 of 10** — Merged at `33729d0b`. The
  [verified run](../.b5-experiments/rust-port-lanes/cycle-04-batch-03-20261203/)
  compared 4,669 fixed cases. It added 85 passes, advanced 107 cases to later steps,
  and changed 95 guards within a step. There were no earlier stops, failed assertions,
  lost passes, or inventory changes. The baseline took 327.15 seconds, the shared
  build took 79 seconds, and candidate tests took 320.90 seconds. The candidate
  executable SHA-256 was
  `9E1326A48FF71FE05888606508B9D22CDD170D712B7B2A43235926247ACCF488`.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-04-batch-03-20261203/witness-comparison.json)

  Ordinary Council passed VOT01 with a neutralized and rotated ambassador and the
  discarded Payoff-host case. The confirmed slice uses ordinary ballots and leaves
  Elder Statesman and special ballot rules guarded. Imperial Telepaths passed 22 authored
  cases and 51 matrix cases, including real sponsorship, exact return order, stale generation,
  key and custody checks, restart, nonchooser privacy, and exhausted-deck sacrifice and forfeiture.
  The planning quotes in `heuristic-imperial-filtering` still stop at the owner-preview path.
  Conflict initiation probes use the existing typed declaration and initiation methods and
  added ten passes across lifecycle, passive participation, targeted, and lasting outcomes.
  The joint gate exercised the existing property replay matrix.

  Cycle 4, batch 4 used `cycle-04-batch-03-20261203/candidate` as
  `-PreviousRun`. The source-reviewed drafts are
  [Emergency Repairs settlement and refund](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-emergency-repair-settlement/),
  [Strange Happenings](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-batch-04-strange-modifier/),
  [Zathras eligibility](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-04-batch-04-zathras-eligibility/),
  [The Mind's Eye private inspection](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-04-batch-04-inspection/),
  and [single-assistant sustain](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-batch-04-assistant-sustain/).
  Subsequent candidate paths include
  [paid Zathras finish](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-04-batch-04-zathras-paid-finish/),
  [Stealing Secrets](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-public-type-reveal/),
  [Blue Narn Ready-end](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-batch-05-blue-narn/),
  and [paid self-recovery](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-self-discard-recovery/).

  The resident acceptance track archived an exact
  [wrong-match transport response](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-structural-wrong-match-transport/),
  an independent [unsupported-action oracle](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-structural-unsupported-action-oracle/),
  and the first exact [tampered-opening oracle](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-structural-corrupt-gambler-oracle/).
  The 46 scenarios remain unverified. Implementation and cross-reviews used GPT-6.2 Sol low,
  and frontier and transport work used GPT-6 Luna low.

- **Cycle 4, batch 4 of 10** — Merged at `e39ea577`. The
  [verified run](../.b5-experiments/rust-port-lanes/cycle-04-batch-04-type-fallback-20261203/)
  compared 1,616 fixed cases. It added 248 passes, advanced 13 cases to later steps,
  and changed 318 guards within a step. There were no earlier stops, failed assertions,
  lost passes, or inventory changes. The baseline took 56.21 seconds, the shared build
  took 53.04 seconds, and candidate tests took 67.29 seconds. The candidate executable
  SHA-256 was `B1312B585951A1C47BFB6EE76DCFE99A17BC62662E4ED237F5441543FDE6A49B`.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-04-batch-04-type-fallback-20261203/witness-comparison.json)

  Emergency Repairs passed 24 cases, including zero and whole amounts, saved generation,
  the shared repair cap, scoped reversal, and both reserved-pool and mixed-payment refunds.
  The Mind's Eye passed 56 cases, including live Psi and ready-payer checks, private inspection,
  stale entries, and restart and source departure. Strange Happenings passed 22 cases,
  including the printed type cycle and multiple occurrences retaining their recorded types.
  Assistant sustain passed 145 cases, including five restart cases and decline teardown.
  The Zathras eligibility case passed controlled-owner rejection. The global-cap case checked
  eligibility and reached two steps later at a separate activation guard.

  The [first build](../.b5-experiments/rust-port-lanes/cycle-04-batch-04-20261203/)
  caught a Rust lifetime mismatch in the Strange Happenings type fallback. The retry kept
  the fallback borrow local to the contribution calculation.

  Cycle 4, batch 5 used `cycle-04-batch-04-type-fallback-20261203/candidate`
  as `-PreviousRun`. The reviewed packages are
  [Stealing Secrets](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-public-type-reveal/),
  [Blue Narn Ready-end](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-batch-05-blue-narn/)
  with its narrow nested-generation fixture adapter, [paid self-recovery](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-self-discard-recovery/),
  [Past Victories](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-04-batch-05-past-victories/),
  and [the rebased paid Zathras finish](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-04-batch-04-zathras-paid-finish/).
  Retain ordinary Action-round Blue Narn and safe-board Zathras return planning as separate
  verification limits. Next archived packages include
  [Heroic Aid](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-heroic-aid/)
  and [Elder Statesman](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-04-batch-06-elder-statesman/).
  Implementation and cross-reviews used GPT-6.2 Sol low. GPT-6 Luna low handled additional
  frontier and resident adapter review. The strict wrong-match resident boundary is being
  separated from the final TypeScript shadow protocol, which must continue to follow `Engine.apply`.

- **Cycle 4, batch 5 of 10** — Merged at `73370931`. The
  [verified run](../.b5-experiments/rust-port-lanes/cycle-04-batch-05-ready-imports-20261203/)
  compared 1,587 fixed cases. It added 130 passes, advanced three cases to later steps,
  and changed two guards within a step. There were no earlier stops, failed assertions,
  lost passes, or inventory changes. The baseline took 78.65 seconds, the shared build took
  65 seconds, and candidate tests took 90.01 seconds. The candidate executable SHA-256 was
  `6A8FD7409DC0CF8B923588A61255C15EF563BA6B704CC6697F120C86B6B6CF83`.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-04-batch-05-ready-imports-20261203/witness-comparison.json)

  Stealing Secrets added 63 passes, including exact public hand disclosure, re-entry concealment,
  and seeded shuffle replay. Two other authored cases completed their effect checks and reached
  the fixture regex matcher guard. You Have No Power Here added 41 passes for paid recovery,
  current top-discard admission and the rating floor. Past Victories added 23 passes, including
  stale source, host and target, and restart. Blue Narn passed the paid Ready-end action-count
  and restart checks. Its decline and insufficient-funds case reached the ordinary Action
  activation guard. Paid Zathras passed recreation of the prior card with cleared temporary
  control and text suppression. Safe-board chooser planning for that return remains separate.

  The [first build](../.b5-experiments/rust-port-lanes/cycle-04-batch-05-20261203/)
  rejected six duplicate path qualifications after combining Ready changes. The retry uses
  the existing imports. Past Victories' menu insertion was rebased around the independent
  discard-recovery option so the two authored actions keep their order.

  Cycle 4, batch 6 used `cycle-04-batch-05-ready-imports-20261203/candidate`
  as `-PreviousRun`. Next candidates are
  [ordinary Blue Narn](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-batch-06-blue-narn-action/),
  [Heroic Aid forward](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-heroic-aid-rebase/),
  [Elder Statesman](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-04-batch-06-elder-statesman/),
  [the native event reversal probe](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-reverse-event-play-probe/),
  and [At Any Cost](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-04-batch-06-at-any-cost/).
  Heroic Aid reversal is archived separately and lacks a dedicated fixed reversal witness.
  The resident track now has [four exact tampered-opening oracle mappings](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-structural-raw-oracle-layered/)
  and an opt-in strict match check that leaves the final shadow route unchanged. The 46
  scenarios and final TypeScript parity remain pending. GPT-6.2 Sol low handled implementations
  and peer reviews, and GPT-6 Luna low handled frontier and resident oracle review.

- **Cycle 4, batch 6 of 10** — Merged at `3460f669`. The
  [verified run](../.b5-experiments/rust-port-lanes/cycle-04-batch-06-20261203/)
  compared 1,733 fixed cases. It added 124 passes, advanced two cases to later steps,
  and changed ten guards within a step. There were no earlier stops, failed assertions,
  lost passes, or inventory changes. The baseline took 74.37 seconds, the shared build took
  95 seconds, and candidate tests took 72.20 seconds. The candidate executable SHA-256 was
  `48BE64780B3D3C443CC48FB9CDC670418FCFDF61B9494F7DFC8AD993B1670109`.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-04-batch-06-20261203/witness-comparison.json)

  Blue Narn's ordinary action and Ready decline path contributed 60 passes across the ordered-discard
  suite. The 18 Elder Statesman passes include a neutralized ambassador, exact stale ballot
  generation, suppressed sources, and independently stacking counters. Heroic Aid added 20
  passes, including exact Leadership admission and save/restart. At Any Cost added 26 passes,
  including direct healing reversal, normal settlement, and stale participant checks.
  The direct reversal probe exposed remaining native operation guards in the assistant and
  participation suites. The authored failed/ISA vote case passed the earlier ordinary-vote
  portion and reached its separate ISA guard nine steps later.

- **Cycle 4, batch 7 of 10** — Merged at `7ae4e3dd`. This first 60-change-set batch used
  ten changes from each of the six agents. The [verified run](../.b5-experiments/rust-port-lanes/cycle-04-batch-07-fixture-retry-20261203/)
  compared 8,019 fixed cases across 95 files. It added 701 passes, advanced 222 cases to later
  steps, and changed 214 guards within a step. There were no earlier stops, failed assertions,
  lost passes, or inventory changes. The baseline took 247.52 seconds, the shared
  rebuild took 4.47 seconds, and candidate tests took 286.15 seconds. The candidate executable
  SHA-256 was `B3B6FC81D865CF06A5F6A9AC7FA768A78AE242922546ADDC651292C0D3D6948B`.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-04-batch-07-fixture-retry-20261203/witness-comparison.json)

  The native cases gained inspection coverage for Things to Come, Buy New Resources,
  Conspiracy!, Reducing Risk, and Portents. Recovery passes include Empire Builder, Mother
  Ship Alpha, and Shai. Conflict modifiers and reversals include Accommodations, Battle
  Momentum, and Holo-Demons. Host and Council work advanced Planetary Defenses, Fifth Column,
  Doomsday Weapon, Growing Conspiracy, and Political Pull. The native reconstruction visibility
  assertion passed. Roam the Stars now reaches the independent conflict resolution text guard
  and Taking Sides reaches `politicsSideOptions` in both restart variants.

  The [assembly archive](../.b5-experiments/rust-port-lanes/cycle-04-batch-07-assembly-20261203/)
  records the exact six ten-set contributions, first compile corrections, and the fixture-runner
  fixes for signed slices and live `addConflict` results. It retains the failing compile and
  assertion attempts in their own result directories. GPT-6.2 Sol low handled four implementation
  lanes and peer review. GPT-6 Luna low handled frontier and structural query implementation,
  with independent review by other owners.

- **Cycle 4, batch 8 of 10** — Merged at `d9150392`. All six agents contributed ten
  change-sets. The [verified run](../.b5-experiments/rust-port-lanes/cycle-04-batch-08-council-retry-20261203/)
  compared 2,763 cases in 46 files. It added 245 passes, advanced 149 cases to later steps,
  and changed 131 guards within a step. There were no earlier stops, failed assertions,
  lost passes, or inventory changes. The baseline took 202.99 seconds, the shared
  rebuild took 46.75 seconds, and candidate tests took 194.27 seconds. The candidate executable
  SHA-256 was `637F899F5892555984668DF24C74161180003967571853455733C48B8DB39096`.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-04-batch-08-council-retry-20261203/witness-comparison.json)

  Council gains include the actual Spirit of Cooperation League ballot and Nay-Sayer count,
  Centauri Festival, Diplomatic Payoff, and Affirmation of Peace. Pushing Limits, Pulling Strings,
  Universal Enemy, Schism, and Guarded Resource reached authored live behaviors. Imperial Telepaths
  gained ten passes for private menus, activation and sponsor forecasts, and bottom order. Restored
  recovery includes Return to Ideals, Triple-cross, and EVA Salvaging. The War Footing reward at
  margins 10 and 11 and Conscription at unrest five both pass. Mercy advanced to the separate
  initiated-conflict construction guard, and the damaged-fleet Ready query now reaches `finishReady`.

  The [assembly archive](../.b5-experiments/rust-port-lanes/cycle-04-batch-08-assembly-20261203/)
  records each of the 60 sets, mixed-source corrections for all 26 compilation diagnostics, and
  the exact linked Spirit event cleanup needed to reach the intended ballot assertion. It preserves
  the failed compile and the earlier focused comparison in their own result directories.
  GPT-6.2 Sol low handled four implementation lanes and peer review. GPT-6 Luna low handled
  frontier and structural query implementation with independent peer review.

- **Cycle 4, batch 9 of 10** — Merged at `93f4408b`. Six agents delivered ten
  change-sets each. The [verified run](../.b5-experiments/rust-port-lanes/cycle-04-batch-09-receipts-retry-20261203/)
  compared 4,281 cases across 57 fixture files. It added 546 passes, advanced 147 cases to
  later steps, and changed 111 guards within a step. There were zero earlier stops, failures,
  lost passes, or inventory changes. The baseline took 240.35 seconds, the shared build took
  39.81 seconds, and candidate tests took 274.04 seconds. The candidate executable SHA-256
  was `1DB240848ABADA5B2430669BA17BA7A0A872466D05488F3F3578CDFB744AA40D`.
  [Witness comparison](../.b5-experiments/rust-port-lanes/cycle-04-batch-09-receipts-retry-20261203/witness-comparison.json)

  Native cases passed Right Contacts decline without a private reveal, State Visit's severe
  damage reversal, Oversight resistance, Bureaucratic Controls threshold changes, and Government
  Aid's request to include blanked sources. The Underutilized Resources mandatory current-hand
  discard passed after its conflict receipts were recorded. Its independent reversal witness
  reached the remaining `reverseBenefit` guard after binding the actual receipt.

  The [assembly archive](../.b5-experiments/rust-port-lanes/cycle-04-batch-09-assembly-20261203/)
  records the sixty scopes and their source patches, two failed builds, and the compiled
  fixture attempt with two failed receipt assertions. Four GPT-6.2 Sol low agents and two
  GPT-6 Luna low agents implemented the changes, with independent review.

- **Cycle 4, batch 10 of 10** — Merged at `433d557d` with 60 change-sets, ten
  from each of the six agents. The optimized candidate ran the full fixed inventory once
  on 20 workers. All 39,873 cases remained in the comparison. **14,737 passed (+3,351),
  25,136 were unsupported (−3,351), with zero failures and zero regressions. Full coverage
  was 36.96%.** Another 1,141 cases reached a later step and 1,209 reached a different guard
  within the same step. The shared build took 4 minutes 3 seconds, and the full run took
  394.88 seconds. The candidate executable SHA-256 was
  `F5BF9A889CF3BFAB7AD1E705344D8596196B0B46B0D3DD00C1A5593F413DE28C`.
  [Full Rust report](../.b5-experiments/rust-port-lanes/cycle-04-batch-10-full-retry-20261203/full/frontier.json)

  The 2,735 cases selected earlier in the batch were recovered directly from the full
  report and compared with the archived B9 result for those cases. **1,022 passed (+338),
  1,713 were unsupported (−338), with zero failures and zero regressions.** Another 128
  reached a later step and 139 reached a different guard within that step.
  [Selected cases from the full report](../.b5-experiments/rust-port-lanes/cycle-04-batch-10-full-retry-20261203/selected-from-full-frontier.json)

  The retained attempts capture the compile corrections, preserving Ready leadership, the
  Brakiri score probe, and the Starkiller fleet-combat exemption. The full retry passed the
  twelve assertions recorded as failures by its predecessor. Right Contacts passed its
  wrong-type reveal and decline witnesses. Direct Link passed its return-damage interception
  without changing the outgoing packet. Shadow War Fleet's authored rotation query still
  needs live-card ID ingress for the new conflict-purpose path.
  [Assembly and retries](../.b5-experiments/rust-port-lanes/cycle-04-batch-10-assembly-20261203/)
  [Rotation probe follow-through](../.b5-experiments/rust-port-lanes/cycle-04-batch-10-ready-retry-20261203/can-rotate-card-live-id-follow-through.patch)

  Future full checkpoints use the full-only mode exercised by this retry. A runner smoke
  check verified one build and one full invocation, clearing an inherited fixture filter.
  It also verified that a focused batch still runs the previous and candidate binaries on
  the same selector with three workers each.
  [Runner smoke evidence](../.b5-experiments/rust-port-lanes/runner-mode-smoke-20261203/)

  Cycle 5, batch 1 used
  `cycle-04-batch-10-full-retry-20261203/candidate` as `-PreviousRun` and ranks the new
  [complete frontier](../.b5-experiments/rust-port-lanes/cycle-04-batch-10-full-retry-20261203/full/frontier.json).
  Refresh the provisional witnesses before drafting for
  [Council and dual-conflict declaration](../.b5-experiments/rust-port-lanes/lane-3-evidence/cycle-05-batch-01-dual-conflict-allocation/),
  [recovery and continuity](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-05-batch-01-recovery-allocation/),
  [activation and Ready](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-05-batch-01-activation-inspection-ready-allocation/),
  [typed effects and probes](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-05-batch-01-ten-set-allocation/),
  and [reviewer-owned fixed contracts](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-05-batch-01-reviewer-allocation/).
  The remaining opening-checkpoint source drafts preserve the malformed decision refusal and
  normal command comparison. The 46 translated resident scenarios and final TypeScript parity
  still require verification.
  [Resident checkpoint draft](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-04-structural-invalid-action-checkpoint/)

- **Cycle 5, batch 1 of 10** — Merged at `086010469bd9d1a465bd1846b222a0f7049b0c9a`
  with 60 change-sets, ten each from Activation, Council, Recovery, Typed effects, Frontier,
  and Reviewer. The separate Shadow War Fleet rotation follow-through closed the B10
  probe-ingress gap. Four GPT-6.2 Sol low and two GPT-6 Luna low agents prepared the work.
  [Ownership, witnesses, and patch hashes](../.b5-experiments/rust-port-lanes/cycle-05-batch-01-assembly-20261203/)

  The 80 focused file selectors ran the same 5,720 cases on the verified adjacent executables.
  **2,544 passed (+544), 3,176 were unsupported (−544), zero failed, and zero regressed.**
  Another 176 cases reached a later step and 38 reached a different guard at the same step.
  Zero cases stopped earlier and zero cases entered or left the inventory. The candidate build
  took 52.77 seconds and the three-worker candidate run took 308.73 seconds. Its executable
  SHA-256 was `76D6CDA51ABFEC8453C2F5B04CEB49D43CC8B87C329BEDBFCCAB800896E42F92`.
  [Verified comparison](../.b5-experiments/rust-port-lanes/cycle-05-batch-01-verified-retry-20261203/candidate/frontier.json)
  [Exact selector union](../.b5-experiments/rust-port-lanes/cycle-05-batch-01-assembly-20261203/selectors.txt)

  The initial build found four compile errors in the new upkeep route. The next candidate
  compiled and found four fixture failures. The final candidate passes all four cases, including
  the Isolationism restart and stale-choice cases, and the Isolationism and Fulcrum promotion
  pricing cases. The native sponsorship also restores the existing command backup when a
  qualifying foreign-sponsorship unrest policy starts and the command hits an unsupported path.
  [First build attempt](../.b5-experiments/rust-port-lanes/cycle-05-batch-01-20261203/)
  [First fixture attempt](../.b5-experiments/rust-port-lanes/cycle-05-batch-01-retry-20261203/)

  The separate resident archives cover native transport and replay, later opening checkpoints,
  war surrender and asylum, and early Build commands. Their runtime acceptance remains
  unverified. Keep all 46 authored scenarios and finish the remaining translated checkpoints
  before retiring the legacy board-gated modules.
  [Transport and replay](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-05-resident-acceptance-archive/)
  [Later opening oracles](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-05-resident-later-opening-oracles/)
  [War surrender](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-05-resident-war-surrender/)
  [Short-match checkpoints](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-05-resident-short-match/)

- **Cycle 5, batch 2 of 10** — Merged at `5ab5c8a0bd7f1ee4983865ccb19b9a7375bae8bd`
  with 60 change-sets, ten each from Activation, Council, Recovery, Typed effects, Frontier,
  and Reviewer. Initial integration was `066e450a2b7e8b4af2169a507bd013402c641842`.
  The first baseline passed and the candidate build reported 15 compiler errors. The retry
  fixed those errors within the original scopes and reused the same 120 selectors and the
  verified C5B1 executable at `086010469bd9d1a465bd1846b222a0f7049b0c9a`.
  [Ownership, witnesses, and patch hashes](../.b5-experiments/rust-port-lanes/cycle-05-batch-02-assembly-20261203/)
  [First attempt](../.b5-experiments/rust-port-lanes/cycle-05-batch-02-20261204/)

  Across the same 10,466 native cases, **5,825 passed (+960), 4,641 were unsupported (−960),
  zero failed, and zero regressed.** Another 519 reached a later step and 25 changed guard
  at the same step. Zero stopped earlier and zero cases entered or left the inventory.
  The three-worker baseline took 470.60 seconds, the shared build took 1 minute 29 seconds,
  and the three-worker candidate run took 520.92 seconds. The candidate executable SHA-256
  was `483DD875164B587255204AADD6499DC25D6D643FF50FC0AC6F4157F210500C6F`.
  [Verified comparison](../.b5-experiments/rust-port-lanes/cycle-05-batch-02-retry-20261204/candidate/frontier.json)
  [Exact selector union](../.b5-experiments/rust-port-lanes/cycle-05-batch-02-assembly-20261203/selectors.txt)

  The resident scenario inventory maps every historical function and invocation without
  changing the authored runner. The latest source drafts preserve ordered failure receipts
  and the first successful setup acknowledgment and preference operations. Structural
  resident runtime acceptance remains open.
  [Resident inventory and rejected receipts](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-05-resident-failure-receipt-order/)
  [Successful setup ordering](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-05-resident-setup-order/)

- **Cycle 5, batch 3 of 10** — Merged at `f5fa0c68dbf3f2a30b12ca5d3c9c0e83ac4a37c9`
  with 60 planned change-sets. A post-merge audit found that the Frontier bundle contained
  only line-ending changes and omitted all ten of its planned probe registrations. The case
  results below describe the exact merged executable. Cycle 5, batch 5 is restoring the
  omitted Frontier behavior under the normal shared gate.
  [Owner content audit](../.b5-experiments/rust-port-lanes/cycle-05-batch-03-assembly-20261204/postmerge-owner-content-audit.json)
  [Registration audit](../.b5-experiments/rust-port-lanes/cycle-05-batch-05-assembly-20261204/frontier-registration-audit.json)
  Initial integration was `b0164a6613291ce5ca8b5df84dbc245e6bd02348`.
  The 84-file baseline ran the verified C5B2 executable. It exposed 20 failures in the
  newly included resolution reaction file. The retry kept that complete 7,546-case report,
  verified its hash and exact selector union, and ran the corrected candidate against it.
  The correction preserves stale and blanked rejections, executes the translated Dire
  Consequences route, and reports the other unported live reactions as unsupported. The
  first shared build exposed five compiler diagnostics, fixed before the successful build.
  [Ownership, witnesses, and patch hashes](../.b5-experiments/rust-port-lanes/cycle-05-batch-03-assembly-20261204/)
  [Original baseline](../.b5-experiments/rust-port-lanes/cycle-05-batch-03-20261204/baseline/)
  [First shared build](../.b5-experiments/rust-port-lanes/cycle-05-batch-03-response-retry-20261204/candidate/)

  **4,564 passed (+537), 2,982 were unsupported (−517), zero failed, and zero regressed.**
  Of the 20 baseline failures, four passed and 16 now report unsupported. Another 533
  moved from unsupported to passing. Among the cases that remained unsupported, 156
  reached a later step and 131 changed guard at the same step. Zero stopped earlier and zero
  entered or left the inventory. The three-worker baseline took 379.76 seconds, the shared
  build took 1 minute 5 seconds, and the three-worker candidate run took 398.48 seconds.
  Candidate executable SHA-256 was
  `A5A74251F84487CF7D6CB769D441C59FE7C81872E51333548619AD0DEA85964D`.
  [Verified comparison](../.b5-experiments/rust-port-lanes/cycle-05-batch-03-compile-retry-20261204/candidate/frontier.json)
  [Exact selector union](../.b5-experiments/rust-port-lanes/cycle-05-batch-03-assembly-20261204/selectors.txt)

  The independent resident chain now covers source ordering for native deck submission and
  the ordinary nonfinal opening. The complete chain strictly replays on the accepted C5B2
  base. Final opening and resident runtime acceptance remain open.
  [Resident chain and source verification](../.b5-experiments/rust-port-lanes/lane-4-evidence/cycle-05-resident-opening-order/)

- **Cycle 5, batch 4 of 10** — Merged at `53b99f0ae95ae4f8df49e720388876387a0fb7e2`
  with 60 change-sets, ten each from Activation, Council, Recovery, Typed effects, Frontier,
  and Reviewer. Initial integration was `2b96a0aa9ca3069d55012a7f8ae2ea07b4c28a2f`.
  The 74-file baseline ran the verified C5B3 executable. The shared build found five
  compiler errors. The retry kept the exact 6,941-case baseline with SHA-256
  `4D652FB3C25A245BF046F819E6DE5B72BDAE4200AC6CE6A22501316D646885D7` and ran the same
  selector union on the corrected candidate.
  [Ownership, witnesses, and patch hashes](../.b5-experiments/rust-port-lanes/cycle-05-batch-04-assembly-20261204/)
  [Original build attempt](../.b5-experiments/rust-port-lanes/cycle-05-batch-04-20261204/)

  **4,895 passed (+548), 2,046 were unsupported (−548), zero failed, and zero regressed.**
  Another 105 reached a later step and 97 changed the guard at the same step. Zero stopped
  earlier and zero entered or left the inventory. The baseline took 424.16 seconds, the shared
  build took 2 minutes 2 seconds, and the candidate took 483.15 seconds. The candidate
  executable SHA-256 was `B7979F3C6687F804E0C08D5E2E72A9EF385CDE2DC54BAA31FE751C55BDF636C5`.
  [Verified comparison](../.b5-experiments/rust-port-lanes/cycle-05-batch-04-compile-retry-20261204/candidate/frontier.json)
  [Exact selector union](../.b5-experiments/rust-port-lanes/cycle-05-batch-04-assembly-20261204/selectors.txt)

- **Cycle 5, batch 5 of 10** — Merged at `337fdd223c4fee9beddd126e0b516e1211af1370` with 60
  change-sets, ten each from Activation, Council, Recovery, Typed effects, Frontier, and Reviewer.
  The Frontier stack restores the ten methods previously omitted from C5B3. The final candidate
  also preserves Nightwatch rollback, Treachery tension attribution, and shared participation
  ability ordering. The ownership archive records the corrective hunks and exact fixed witnesses.
  [Source and ownership archive](../.b5-experiments/rust-port-lanes/cycle-05-batch-05-assembly-20261204/)

  **18,345 passed (+3,608), 21,528 were unsupported (−3,608), and zero failed or regressed.
  Overall coverage is 46.01% across all 39,873 cases.** Another 1,332 reached a later step and 555
  changed their guard at the same step. Zero stopped earlier or entered or left the inventory.
  The supplemental comparison preserved all 17,433 distinct passes from the previous full checkpoint
  and the four accepted interim focused comparisons. The full report also supplied 575 witness rows
  for the 60 change-sets. The build took 5m 19s and the full run 987.13 seconds. The runner recorded
  20 build jobs and 20 case workers. The executable SHA-256 was
  `EBABDB81948CA8A1270F0489DA4B3DB0B760BE270B515CAC155D7128AAC6B17C` and the full report SHA-256 was
  `4B49D0E7C593176246BDBD85E968A5771B5FEF11BD6256B25CAF4F9E7254F559`.
  [Full comparison](../.b5-experiments/rust-port-lanes/cycle-05-batch-05-full-behavior-retry-20261204/full/frontier.json)
  [Interim pass comparison](../.b5-experiments/rust-port-lanes/cycle-05-batch-05-full-behavior-retry-20261204/full/interim-accepted-passes.json)
  [Fixed witness audit](../.b5-experiments/rust-port-lanes/cycle-05-batch-05-full-behavior-retry-20261204/full/witness-audit.json)

  The initial two builds exposed compiler errors, and the first complete run at `1484ced9`
  found 23 failures across Treachery, Ivory Towers, and outside-combat Military permission.
  Treachery now preserves live commitment identity and the independent reversible receipt. The
  rotation probe returns `undefined`, and outside attacks ignore only the Cease-Fire restriction.
  The accepted retry passed 22 previously failing cases. The final one passed the earlier Treachery
  assertion and reached the separate special-conflict scoring guard at step 53. Fixtures and expected
  assertions remained fixed.
  [Preserved compiler attempts and failed case evidence](../.b5-experiments/rust-port-lanes/cycle-05-batch-05-assembly-20261204/README.md)
  [Comparison of the 23 previous failures](../.b5-experiments/rust-port-lanes/cycle-05-batch-05-full-behavior-retry-20261204/full/repaired-cases.json)

- **Cycle 5, batch 6 of 10** — Merged at `979dcdab93a1b67041b90c4ee13d4540605db2d3` with 60
  change-sets, ten each from Activation, Council, Recovery, Typed effects, Frontier, and Reviewer.
  **19,041 passed (+696), 20,832 were unsupported (−696), and zero failed or regressed.
  Overall coverage is 47.75% across all 39,873 fixed cases.** Another 576 reached a later step
  and 208 changed their guard at the same step. Zero stopped earlier or entered or left the inventory.
  The 612 exact witness memberships included 291 new passes, 275 later steps, 41 changed guards,
  and five unchanged guards. Of 54 indexed assertions, 46 were reached. Call Their Bluff now
  reaches reversible enhancement discard within its resolution step. The discard guard still
  blocks the authored outcome assertion.
  [Full comparison](../.b5-experiments/rust-port-lanes/cycle-05-batch-06-full-compile-retry3-20261204/full/frontier.json)
  [Fixed witness audit](../.b5-experiments/rust-port-lanes/cycle-05-batch-06-full-compile-retry3-20261204/full/witness-audit.json)

  The accepted shared build took 14.10 seconds with cached dependencies and the full run took
  876.58 seconds, with 20 jobs and 20 case workers. Three prior builds stopped at compilation.
  The accepted build emitted one unreachable-pattern warning for the older `getBehavior` harness
  branch. The executable SHA-256 was `D948D8EBA236347E4C34B2E7D8EA572C09C1772586F0B34A3A45840C4FC9321E`
  and the full report SHA-256 was `E9C8228E1EE05622895DCEAC0E8C040F7323EAD59957107F88F05BD52050F0EF`.
  [Source, compilation attempts, and artifact paths](../.b5-experiments/rust-port-lanes/cycle-05-batch-06-assembly-20261204/RESTART.md)

  **Restart here.** Cycle 5, batch 7 uses `cycle-05-batch-06-full-compile-retry3-20261204/candidate`
  as `-PreviousRun` and its `full/rust-cases.json` as `-FullBaseline`. The coordinator stages the next
  60 reviewed changes in `lane-1`, runs the full inventory with 20 build jobs and case workers, and
  merges after the gate. The first 40 draft changes passed strict source replay together on the
  accepted revision. All six agents are refreshing their exact first-stop witnesses against the
  Batch 6 report and finishing the Frontier and Reviewer bundles.
  [Batch 7 source and witness handoff](../.b5-experiments/rust-port-lanes/cycle-05-batch-07-assembly-20261204/)
  [40-change source rehearsal](../.b5-experiments/rust-port-lanes/cycle-05-batch-07-preselection-20261204/forty-council-typed-final-on-979dcdab/provisional-40-scopes-979dcdab.json)

  The verified engine revision also anchors a fresh editable resident validation workspace. The
  rebased resident chain retains all strict fixture assertions and accounts for chooser-only
  declaration-decline events in final opening. All 22 source files match the archived replay.
  Dependency validation passed. The strict resident runner completed 16 scenarios and 649 matching
  operations, then stopped at the first Draw snapshot in fixture 101. The next quiet Draw ordering
  correction is staged in the editable resident workspace. Keep the legacy resident modules until
  all 46 scenarios pass on the translated engine.
  [Resident runtime evidence](../.b5-experiments/rust-resident-on-cycle-05-batch-05-20261204/)

## 10. Merge coverage ledger

Coverage is passing cases divided by the fixed **39,873-case** inventory. Percentage-point changes
use that same denominator and compare against the previous verified baseline. Append each verified
merge with its full-suite report and keep failed candidate runs separate.

At the previous complete checkpoint (`ab435927`), the 30,926 unsupported cases grouped into 1,047
distinct first-stop reasons. The 45 reasons that each blocked at least 100 cases accounted for
14,795 first stops, about 48% of the unsupported total. The ten largest accounted for 9,353.
Use those groups to prioritize work. One change may clear several reasons, and a cleared
reason may expose further stops in the same case. The ledger measures test coverage and shows
the newest full-suite checkpoint separately from the focused results.

Batch 10’s [full inventory comparison](../.b5-experiments/rust-port-lanes/focused-batch-10-20261203/candidate/full/frontier.json)
found 24.11% passing and 1,052 first-stop reasons across 30,260 unsupported cases. The 40 reasons
that each block at least 100 cases account for 14,191 first stops (46.9%). Of the cases that remain
unsupported, 738 reached a later step and zero stopped earlier. The run exposed 30 newly observed
reasons and retired 25. These counts describe the next known frontier.

Cycle 2 batch 10's [full inventory comparison](../.b5-experiments/rust-port-lanes/cycle-02-batch-10-20261203/full/frontier.json)
measured 26.72% passing and 1,047 first-stop reasons across 29,217 unsupported cases. The 38
reasons with at least 100 cases each account for 13,395 stops (45.8%). Of the unsupported
cases, 580 reached a later step and 610 changed guards within a step. Zero stopped earlier.

Cycle 3 batch 10's [full inventory comparison](../.b5-experiments/rust-port-lanes/cycle-03-batch-10-pawn-source-20261203/full/frontier.json)
measured 28.56% passing and 1,069 first-stop reasons across 28,487 unsupported cases. The 37
reasons with at least 100 cases each account for 12,699 stops (44.6%). Of the unsupported
cases, 585 reached a later step and 592 changed guards within a step. Zero stopped earlier.

### Verified coverage

- **`c883d482` baseline** — 5,403 passed, 34,470 unsupported, zero failures. Coverage **13.55%**.
  [Full case report](../.b5-experiments/rust-lanes-registry-20261203/baseline-rust-cases.json)
- **`1cb9120b` first six case probes** — 5,521 passed, 34,352 unsupported, zero failures.
  **+118 passes, −118 unsupported, +0.30 percentage points, 13.85% coverage**.
  [Full case report](../.b5-experiments/rust-lanes-registry-20261203/rust-cases.json)
- **`62768c90` registry and helper prerequisites** — 7,225 passed, 32,648 unsupported,
  zero failures. **+1,704 passes, −1,704 unsupported, +4.27 percentage points, 18.12% coverage**.
  [Full case report](../.b5-experiments/rust-port-lanes/prerequisites-20261203/candidate-3/rust-cases.json)
- **`5590828c` Mob Violence same-race attack damage** — 7,268 passed, 32,605 unsupported,
  zero failures. **+43 passes, −43 unsupported, +0.11 percentage points, 18.23% coverage**.
  [Full case report](../.b5-experiments/rust-port-lanes/lane-2-evidence/integration-62768c90/rust-cases.json)
- **`c711ea94` resting ability and aftermath eligibility** — 7,275 passed, 32,598 unsupported,
  zero failures. **+7 passes, −7 unsupported, +0.02 percentage points, 18.25% coverage**.
  [Full case report](../.b5-experiments/rust-port-lanes/lane-3-evidence/integration-5590828c/rust-cases.json)
- **`2b591100` racial treaty admission** — 7,288 passed, 32,585 unsupported, zero failures.
  **+13 passes, −13 unsupported, +0.03 percentage points, 18.28% coverage**.
  [Full case report](../.b5-experiments/rust-port-lanes/lane-1-evidence/integration-with-resting-no-snapshot/full/rust-cases.json)
- **`4fcaa035` snapshots and attack-target probe filters** — 8,193 passed, 31,680 unsupported,
  zero failures. **+905 passes, −905 unsupported, +2.27 percentage points, 20.55% coverage**.
  [Full case report](../.b5-experiments/rust-port-lanes/lane-2-evidence/snapshot-retry-after-treaty/full/rust-cases.json)
- **`cc715fdb` monitored authoring and shadow reference parity** — 8,193 passed, 31,680 unsupported,
  zero failures. **No case-count change, 20.55% coverage**.
  [Full case report](../.b5-experiments/rust-lanes-shadow-fixes-20261203/full/rust-cases.json) and
  [focused shadow summary](../.b5-experiments/rust-lanes-shadow-fixes-20261203/shadow/summary.json)
- **`3eb3c8c1` sponsorship cost and faction mark probe bindings** — 8,851 passed, 31,022 unsupported,
  zero failures. **+658 passes, −658 unsupported, +1.65 percentage points, 22.20% coverage**.
  [Full case report](../.b5-experiments/rust-port-lanes/lane-3-evidence/integration-cc715fdb/rust-cases.json)
- **`2cf187fc` ordinary same-seat named replacement offers** — 8,879 passed, 30,994 unsupported,
  zero failures. **+28 passes, −28 unsupported, +0.07 percentage points, 22.27% coverage**.
  [Full case report](../.b5-experiments/rust-port-lanes/lane-1-evidence/named-replacement-implementation/integration-3eb3c8c1/rust-cases.json)
- **`50dfddc0` Psi Academy and Underground Railroad eligibility** — 8,909 passed, 30,964 unsupported,
  zero failures. **+30 passes, −30 unsupported, +0.08 percentage points, 22.34% coverage**.
  [Full case report](../.b5-experiments/rust-port-lanes/lane-2-evidence/activation-implementation/integration-2cf187fc/full/rust-cases.json)
- **`ab435927` discard-ledger fixtures** — 8,947 passed, 30,926 unsupported, zero failures.
  **+38 passes, −38 unsupported, +0.10 percentage points, 22.44% coverage**. This is the full-suite
  baseline entering the ten-batch cadence.
  [Full case report](../.b5-experiments/rust-port-lanes/lane-3-evidence/discard-ledger-implementation/integration-50dfddc0/rust-cases.json)
- **`5741c5f6`, batch 10 of 10** — 9,613 passed, 30,260 unsupported, zero failures.
  **+666 passes, −666 unsupported, +1.67 percentage points, 24.11% coverage** since `ab435927`.
  The first full baseline `c883d482` had 5,403 passing cases. The new checkpoint has 4,210 more.
  [Full case report](../.b5-experiments/rust-port-lanes/focused-batch-10-20261203/candidate/full/rust-cases.json)
- **`9e5bbe5d`, cycle 2 batch 10 of 10** — 10,656 passed, 29,217 unsupported, zero failures.
  **+1,043 passes, −1,043 unsupported, +2.62 percentage points, 26.72% coverage** since `5741c5f6`.
  [Full case report](../.b5-experiments/rust-port-lanes/cycle-02-batch-10-20261203/full/rust-cases.json)
- **`567bfb98`, cycle 3 batch 10 of 10** — 11,386 passed, 28,487 unsupported, zero failures.
  **+730 passes, −730 unsupported, +1.83 percentage points, 28.56% coverage** since `9e5bbe5d`.
  [Full case report](../.b5-experiments/rust-port-lanes/cycle-03-batch-10-pawn-source-20261203/full/rust-cases.json)

### Focused batch ledger

- **`03997020`, batch 1 of 10** — Five files, 219 cases. **85 passing (+7), 134 unsupported (−7),
  zero failures or regressions**. Last full-suite coverage **22.44%** at `ab435927`.
  [Focused report](../.b5-experiments/rust-port-lanes/focused-batch-01-20261203/rust-cases-only.json)
- **`5e797fbc`, batch 2 of 10** — Four files, 186 cases. **85 passing (+30), 101 unsupported (−30),
  zero failures or regressions**. Last full-suite coverage **22.44%** at `ab435927`.
  [Focused report](../.b5-experiments/rust-port-lanes/focused-batch-02-20261203/candidate/rust-cases-only.json)
- **`27ecfbc1`, batch 3 of 10** — Eight files, 254 cases. **80 passing (+16), 174 unsupported (−16),
  zero failures or regressions**. Last full-suite coverage **22.44%** at `ab435927`.
  [Focused report](../.b5-experiments/rust-port-lanes/focused-batch-03-20261203/candidate/rust-cases-only.json)
- **`7340f458`, batch 4 of 10** — Eight files, 286 cases. **75 passing (+2), 211 unsupported (−2),
  zero failures or regressions**. Last full-suite coverage **22.44%** at `ab435927`.
  [Focused report](../.b5-experiments/rust-port-lanes/focused-batch-04-20261203/candidate/rust-cases-only.json)
- **`4cbd1994`, batch 5 of 10** — Five files, 111 cases. **26 passing (+4), 85 unsupported (−4),
  zero failures or regressions**. Last full-suite coverage **22.44%** at `ab435927`.
  [Focused report](../.b5-experiments/rust-port-lanes/focused-batch-05-20261203/candidate/rust-cases-only.json)
- **`036cf3ee`, batch 6 of 10** — Four files, 142 cases. **50 passing (+7), 92 unsupported (−7),
  zero failures or regressions**. Last full-suite coverage **22.44%** at `ab435927`.
  [Focused report](../.b5-experiments/rust-port-lanes/focused-batch-06-20261203/candidate/rust-cases-only.json)
- **`0153f5d2`, batch 7 of 10** — Seven files, 355 cases. **165 passing (+7), 190 unsupported (−7),
  zero failures or regressions**. Last full-suite coverage **22.44%** at `ab435927`.
  [Focused report](../.b5-experiments/rust-port-lanes/focused-batch-07-20261203/candidate/rust-cases-only.json)
- **`87141401`, batch 8 of 10** — Seven files, 276 cases. **102 passing (+42), 174 unsupported (−42),
  zero failures or regressions**. Last full-suite coverage **22.44%** at `ab435927`.
  [Focused report](../.b5-experiments/rust-port-lanes/focused-batch-08-20261203/candidate/rust-cases-only.json)
- **`67a45e8a`, batch 9 of 10** — Five files, 244 cases. **135 passing (+47), 109 unsupported (−47),
  zero failures or regressions**. Last full-suite coverage **22.44%** at `ab435927`.
  [Focused report](../.b5-experiments/rust-port-lanes/focused-batch-09-20261203/candidate/rust-cases-only.json)
- **`5741c5f6`, batch 10 of 10** — Five files, 159 cases. **47 passing (+13), 112 unsupported (−13),
  zero failures or regressions**. The full checkpoint above measured **24.11%**.
  [Focused report](../.b5-experiments/rust-port-lanes/focused-batch-10-20261203/candidate/focused/rust-cases-only.json)
- **`8fd8580a`, cycle 2 batch 1 of 10** — Nine files, 413 cases. **150 passing (+36), 263 unsupported (−36),
  zero failures or regressions**. Last full-suite coverage **24.11%** at `5741c5f6`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-02-batch-01-20261203/candidate/rust-cases-only.json)
- **`f1c084df`, cycle 2 batch 2 of 10** — Five files, 274 cases. **128 passing (+9), 146 unsupported (−9),
  zero failures or regressions**. Last full-suite coverage **24.11%** at `5741c5f6`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-02-batch-02-20261203/candidate/frontier.json)
- **`50d524f3`, cycle 2 batch 3 of 10** — 260 cases. **60 passing (+19), 200 unsupported (−19), zero
  failures or regressions**. Last full-suite coverage **24.11%** at `5741c5f6`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-02-batch-03-20261203/candidate/frontier.json)
- **`17e4f961`, cycle 2 batch 4 of 10** — 182 cases. **66 passing (+16), 116 unsupported (−16), zero
  failures or regressions**. Last full-suite coverage **24.11%** at `5741c5f6`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-02-batch-04-20261203/candidate/frontier.json)
- **`8e747142`, cycle 2 batch 5 of 10** — 598 cases. **45 passing (+4), 553 unsupported (−4), zero
  failures or regressions**. Last full-suite coverage **24.11%** at `5741c5f6`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-02-batch-05-20261203/candidate/frontier.json)
- **`b174c6ca`, cycle 2 batch 6 of 10** — 410 cases. **156 passing (+15), 254 unsupported (−15), zero
  failures or regressions**. Last full-suite coverage **24.11%** at `5741c5f6`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-02-batch-06-guard-20261203/candidate/frontier.json)
- **`531a4890`, cycle 2 batch 7 of 10** — 616 cases. **43 passing (+15), 573 unsupported (−15), zero
  failures or regressions**. Last full-suite coverage **24.11%** at `5741c5f6`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-02-batch-07-20261203/candidate/frontier.json)
- **`3eab7095`, cycle 2 batch 8 of 10** — 187 cases. **94 passing (+41), 93 unsupported (−41), zero
  failures or regressions**. Last full-suite coverage **24.11%** at `5741c5f6`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-02-batch-08-homeworld-answers-20261203/candidate/frontier.json)
- **`00260497`, cycle 2 batch 9 of 10** — 729 cases. **285 passing (+195), 444 unsupported (−195),
  zero failures or regressions**. Last full-suite coverage **24.11%** at `5741c5f6`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-02-batch-09-qualification-20261203/candidate/frontier.json)
- **`9e5bbe5d`, cycle 2 batch 10 of 10** — 1,186 cases. **324 passing (+97), 862 unsupported (−97),
  zero failures or regressions**. The full checkpoint above measured **26.72%**.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-02-batch-10-20261203/candidate/frontier.json)
- **`62c9e800`, cycle 3 batch 1 of 10** — 3,470 cases. **2,680 passing (+5), 790 unsupported (−5),
  zero failures or regressions**. Last full-suite coverage **26.72%** at `9e5bbe5d`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-03-batch-01-20261203/candidate/frontier.json)
- **`ba304cf2`, cycle 3 batch 2 of 10** — 783 cases. **232 passing (+35), 551 unsupported (−35),
  zero failures or regressions**. Last full-suite coverage **26.72%** at `9e5bbe5d`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-03-batch-02-20261203/candidate/frontier.json)
- **`49320ed9`, cycle 3 batch 3 of 10** — 1,279 cases. **366 passing (+70), 913 unsupported (−70),
  zero failures or regressions**. Last full-suite coverage **26.72%** at `9e5bbe5d`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-03-batch-03-20261203/candidate/frontier.json)
- **`ec8ee823`, cycle 3 batch 4 of 10** — 953 cases. **92 passing (+5), 861 unsupported (−5),
  zero failures or regressions**. Last full-suite coverage **26.72%** at `9e5bbe5d`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-03-batch-04-20261203/candidate/frontier.json)
- **`c8169db1`, cycle 3 batch 5 of 10** — 1,135 cases. **243 passing (+19), 892 unsupported (−19),
  zero failures or regressions**. Last full-suite coverage **26.72%** at `9e5bbe5d`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-03-batch-05-source-id-20261203/candidate/frontier.json)
- **`bf20003b`, cycle 3 batch 6 of 10** — 1,177 cases. **247 passing (+44), 930 unsupported (−44),
  zero failures or regressions**. Last full-suite coverage **26.72%** at `9e5bbe5d`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-03-batch-06-20261203/candidate/frontier.json)
- **`bfa7d14c`, cycle 3 batch 7 of 10** — 1,060 cases. **280 passing (+151), 780 unsupported (−151),
  zero failures or regressions**. Last full-suite coverage **26.72%** at `9e5bbe5d`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-03-batch-07-20261203/candidate/frontier.json)
- **`f24cfb18`, cycle 3 batch 8 of 10** — 433 cases. **118 passing (+62), 315 unsupported (−62),
  zero failures or regressions**. Last full-suite coverage **26.72%** at `9e5bbe5d`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-03-batch-08-20261203/candidate/frontier.json)
- **`860476b3`, cycle 3 batch 9 of 10** — 603 cases. **297 passing (+52), 306 unsupported (−52),
  zero failures or regressions**. Last full-suite coverage **26.72%** at `9e5bbe5d`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-03-batch-09-20261203/candidate/frontier.json)
- **`567bfb98`, cycle 3 batch 10 of 10** — 633 cases. **362 passing (+19), 271 unsupported (−19),
  zero failures or regressions**. The full checkpoint above measured **28.56%**.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-03-batch-10-pawn-source-20261203/candidate/frontier.json)
- **`5de61e62`, cycle 4 batch 1 of 10** — 412 cases. **105 passing (+17), 307 unsupported (−17),
  zero failures or regressions**. Last full-suite coverage **28.56%** at `567bfb98`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-04-batch-01-storage-20261203/candidate/frontier.json)
- **`6485c4ab`, cycle 4 batch 2 of 10** — 485 cases. **191 passing (+3), 294 unsupported (−3),
  zero failures or regressions**. Last full-suite coverage **28.56%** at `567bfb98`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-04-batch-02-20261203/step-frontier.json)
- **`33729d0b`, cycle 4 batch 3 of 10** — 4,669 cases. **3,342 passing (+85), 1,327 unsupported
  (−85), zero failures or regressions**. Last full-suite coverage **28.56%** at `567bfb98`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-04-batch-03-20261203/candidate/frontier.json)
- **`e39ea577`, cycle 4 batch 4 of 10** — 1,616 cases. **444 passing (+248), 1,172 unsupported
  (−248), zero failures or regressions**. Last full-suite coverage **28.56%** at `567bfb98`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-04-batch-04-type-fallback-20261203/candidate/frontier.json)
- **`73370931`, cycle 4 batch 5 of 10** — 1,587 cases. **477 passing (+130), 1,110 unsupported
  (−130), zero failures or regressions**. Last full-suite coverage **28.56%** at `567bfb98`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-04-batch-05-ready-imports-20261203/candidate/frontier.json)
- **`3460f669`, cycle 4 batch 6 of 10** — 1,733 cases. **587 passing (+124), 1,146 unsupported
  (−124), zero failures or regressions**. Last full-suite coverage **28.56%** at `567bfb98`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-04-batch-06-20261203/candidate/frontier.json)

- **`7ae4e3dd`, cycle 4 batch 7 of 10** — 8,019 cases. **4,286 passing (+701), 3,733 unsupported
  (−701), zero failures or regressions**.
  Last full-suite coverage **28.56%** at `567bfb98`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-04-batch-07-fixture-retry-20261203/candidate/frontier.json)

- **`d9150392`, cycle 4 batch 8 of 10** — 2,763 cases. **1,149 passing (+245), 1,614 unsupported
  (−245), zero failures or regressions**.
  Last full-suite coverage **28.56%** at `567bfb98`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-04-batch-08-council-retry-20261203/candidate/frontier.json)

- **`93f4408b`, cycle 4 batch 9 of 10** — 4,281 cases. **1,605 passing (+546), 2,676 unsupported
  (−546), zero failures or regressions**. Last full-suite coverage **28.56%** at `567bfb98`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-04-batch-09-receipts-retry-20261203/candidate/frontier.json)

- **`433d557d`, cycle 4 batch 10 of 10** — Full 39,873 cases. **14,737 passing (+3,351),
  25,136 unsupported (−3,351), zero failures or regressions, 36.96% coverage**.
  The selected subset comparison had 1,022 passing (+338) and 1,713 unsupported (−338).
  [Full Rust report](../.b5-experiments/rust-port-lanes/cycle-04-batch-10-full-retry-20261203/full/frontier.json)

- **`08601046`, cycle 5 batch 1 of 10** — 5,720 cases. **2,544 passing (+544), 3,176 unsupported
  (−544), zero failures or regressions**. Last full-suite coverage **36.96%** at `433d557d`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-05-batch-01-verified-retry-20261203/candidate/frontier.json)

- **`5ab5c8a0`, cycle 5 batch 2 of 10** — 10,466 cases. **5,825 passing (+960), 4,641 unsupported
  (−960), zero failures or regressions**. Last full-suite coverage **36.96%** at `433d557d`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-05-batch-02-retry-20261204/candidate/frontier.json)

- **`f5fa0c68`, cycle 5 batch 3 of 10** — 7,546 cases. **4,564 passing (+537), 2,982 unsupported
  (−517), zero failures (−20), and zero regressions**. Last full-suite coverage **36.96%** at `433d557d`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-05-batch-03-compile-retry-20261204/candidate/frontier.json)

- **`53b99f0a`, cycle 5 batch 4 of 10** — 6,941 cases. **4,895 passing (+548), 2,046 unsupported
  (−548), zero failures and zero regressions**. Last full-suite coverage **36.96%** at `433d557d`.
  [Rust-only focused report](../.b5-experiments/rust-port-lanes/cycle-05-batch-04-compile-retry-20261204/candidate/frontier.json)

- **`337fdd22`, cycle 5 batch 5 of 10** — Full 39,873 cases. **18,345 passing (+3,608),
  21,528 unsupported (−3,608), zero failures or regressions, 46.01% overall coverage**.
  [Full Rust report](../.b5-experiments/rust-port-lanes/cycle-05-batch-05-full-behavior-retry-20261204/full/frontier.json)

- **`979dcdab`, cycle 5 batch 6 of 10** — Full 39,873 cases. **19,041 passing (+696),
  20,832 unsupported (−696), zero failures or regressions, 47.75% overall coverage**.
  [Full Rust report](../.b5-experiments/rust-port-lanes/cycle-05-batch-06-full-compile-retry3-20261204/full/frontier.json)

The frontier tooling, case path isolation, registry order, and documentation commits contributed
zero change to the case counts.

### Earlier candidate

- **First snapshot trial on `5590828c`** — 8,169 passed, 31,701 unsupported, and three failures in the
  full run. **+901 passes, −904 unsupported, +3 failures, +2.26 percentage points, 20.49%
  candidate coverage**. The baseline for this trial was 18.23%.
  [Full case report](../.b5-experiments/rust-port-lanes/prerequisites-20261203/snapshot-5590828c/rust-cases.json)
