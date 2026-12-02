# Rust port: parallel porting lanes once the Rust engine tests cover the engine

Status: proposal (2026-12-02), not started. Assumes the TypeScript engine tests have been ported to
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

## 7. Open before starting

1. How long the full Rust case suite takes on a warm build. Under about 5 minutes: agents run everything
   before handing in. Otherwise: filtered cases for agents, everything at merge.
2. How much state the configs assert, which sets how often the shadow gate must run.
3. Which model the extra limit is on, for the lane sessions.

Not verified: the speed of the Rust harness and how much state the configs assert; the lane and core counts are
estimates, not measurements.
