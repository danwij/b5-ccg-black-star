# Rust port: parallel porting lanes once the Rust engine tests cover the engine

Status: proposal (2026-12-02, starting point added 2026-12-03), not started. Assumes the TypeScript engine tests have been ported to
Rust as shared test configs run by both a TypeScript and a Rust harness (the approved "engine tests as
config" plan).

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
- **The shadow becomes the occasional full check**, not a per-task check. A config asserts only what its
  test asserts; a Rust difference in an unasserted field passes both harnesses. Only the shadow compares
  the whole state, plus bot sandboxes, projections and commands no test reaches.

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
- About **4-5 lanes** on the 16 performance cores, each with `CARGO_BUILD_JOBS=3`, so lanes don't slow
  each other's builds. The heavy-run lock is then needed only for shadow gates.

## 4. No duplicate work

- One generated task list: run all cases, group the `unsupported(...)` stops by guard name and file.
- Each lane takes a cluster no other lane touches. A task is about 1-3 hours of work, smaller than
  today's milestones.
- **A claims file** lists the TypeScript methods each lane is translating. Before writing a helper, an
  agent checks the `// ts: Engine.<method>` locators and the claims file. This prevents repeats of the
  duplicated `set_tension` (milestones 35/36) and `rotateMonitoredCost` (41/42).

## 5. Running tests only where needed

| When | What runs | Who |
|---|---|---|
| While translating | only the cases that hit the lane's guards (selector filter) | lane agent |
| Before handing in | all cases, once (fast if native) | lane agent |
| Each merge | all cases on the merged code, plus one build with all lanes' planted errors | integrator |
| Every 3-5 merges | the 54-file shadow gate, every 10th state probed | integrator, under the lock |
| Weekly / phase end | full shadow and footprint refresh | integrator |

Planted errors move to the merge: each lane writes its 3-5 planted lines as a small patch file. The
integrator applies them all in one build and checks that each is reported. That one build replaces
about 2-3 builds per lane.

## 6. Who does what

- **Porting lanes (the extra model limit, 4-5 sessions):** mechanical 1:1 translation against fixed tests.
- **Integrator:** task list, claims, merge queue, per-merge checks, gates, `RUST_PORT_COMPLETION_PLAN.md`.
- **A read-only reviewer per merge** (cheaper model, no builds): compares each diff to the TypeScript
  method its locator names. Catches translations that drift from TypeScript and that the tests miss.
- **Merge** as each lane finishes, not in pairs. Other lanes rebase at their next task start, so
  conflicts stay small.

### Models (Codex, suggested 2026-12-03)

The extra limit is on Codex, with GPT-6.1 Luna and GPT-6.2 Sol available. OpenAI positions Sol for
demanding coding and agent work and Luna for focused, high-volume tasks.

| Role | Model | Effort |
|---|---|---|
| Registry and harness owner (expose the 15 methods, helper bindings) | 6.1 Luna | medium |
| Read-only reviewer per merge | 6.1 Luna | medium |
| Engine lanes (1:1 translation of guarded paths) | 6.2 Sol | medium |
| Hard guards (`continuityRuleDecision`, `canNamedReplace`, negation and replay) | 6.2 Sol | high |
| Integrator (merges, full suite, planted errors) | 6.2 Sol, or Claude | medium |

To stretch the limit:
- Start a lane on Luna; move a task to Sol only after it fails its target files twice. Escalate the
  task, not the lane. A larger tier (Astra) only for a hard guard that Sol at high fails twice.
- Sol at medium by default; high only for the hard-guard list. Effort costs about as much as the model.
- Luna lanes are safe because of the reviewer: its job is catching drift from the TypeScript method,
  the likeliest mistake of a cheaper model.
- Short briefs that point at this file plus one task line; keep lane sessions running between tasks
  so they do not relearn the harness and the `// ts:` conventions.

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

- **Run cost:** a build of a few minutes, and the full suite in 335 s using every core
  (`B5_CASES_THREADS` defaults to the cores, at most 16). So:
  - a lane runs only its own files (`B5_CASES_ONLY`) with `B5_CASES_THREADS=3`, so 4-5 lanes share the
    cores;
  - the full suite runs at each merge, at full width, under the heavy-run lock;
  - this replaces "all cases before handing in" in section 5 while lanes run in parallel.
- **`cargo clippy --all-targets --all-features -D warnings` passes** again since `6eb783bb` (the case
  harness had 7 errors after the engine-cases merge), so it can be every lane's lint check.

## 7b. Next steps, in order (2026-12-04)

State: the Codex lanes' latest full run (`.b5-experiments/rust-port-lanes/cycle-05-batch-05-full-compile-retry2-20261204/full`)
has 18,323 pass, 23 fail, 21,527 unsupported: 19,188 behind 913 engine guards (top 50 cover 46%, top
200 76%), about 2,300 harness or method gaps. Lane 1 is 144 commits ahead of `rust-port`, lanes 2-3
about 20; none merged.

1. **Merge lane 1** (then lanes 2-3) through the merge worktree: full suite, planted errors, one shadow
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
   - Op drafts (added, untested in a lane): `node tools/kernel-parity/op-drafts.mjs --list` lists the
     325 `if (op.op === ...)` handlers in `engine.ts` (190 matched in Rust, 135 to do); `--op <name>` prints
     the TypeScript block and a text-rewritten Rust draft for a model to finish. Never merge a draft unread.
4. **Rank tasks by unlocks per effort:** tests unlocked divided by TypeScript lines to translate (from
   item 3). 12,933 of the unsupported tests are card-matrix variants that often share one guard.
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
