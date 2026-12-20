# Retiring the TypeScript engine

Status: approved 2026-12-15. Step 1 is done: the TypeScript engine is frozen since 2026-12-16, and `caaed307` is the last commit where both engines were kept in step. Replaces the 2026-11-30 decision to keep both engines.

**Goal:** `crates/b5-kernel` becomes the only rules engine. `packages/engine-kernel` is deleted, and the live
server, the client and the rule tests keep working at every step.

**Why:** every rules change is made twice today. Computer player work now happens in Rust, so the
TypeScript player would fall behind or need the same work again. The engines agreeing also doesn't show that a rule is
right: the Drakh Chaos freeze was in both.

## What stays

TypeScript itself stays. Only the engine goes.

- The client, and `packages/card-catalog`, `card-behaviors`, `rules-api`, `rules-original`, `rules-variants`,
  `formats` and `protocol`. None of them import the engine.
- The shared case files in `packages/rules-fixtures/cases`, which become Rust's own rule tests.
- The card data export (`tools/server-data/export.ts`), without its engine parts.

## What uses the engine today

Counted on 2026-12-15 by following imports, leaving out type-only ones.

| Area | Files that reach the engine | What happens to them |
|---|---|---|
| Live server build | 4 in `tools/server-data` | Step 2, done |
| Client tests | 184 of 295 | Step 3 |
| Rule tests in `packages/rules-fixtures` | 559 of 562 | Already shared as case files, apart from the gaps in step 4 |
| Self-play setups and old computer player tools in `tools/import/src` | 12 tools and 12 tests | Step 5 |
| Case recorder and engine comparison (`tools/cases`, `tools/kernel-parity`) | 8 tools and 8 tests | Step 6 |

No client code outside the tests uses the engine.

## Steps

Each step ends with a working product and can be the last one for a while. Steps 2 to 5 don't depend on each other.

### 1. Last comparison, then freeze

1. Finish the work that is already in both engines (the Drakh Chaos fix).
2. Run one full comparison: all shared cases on both engines, `tools/kernel-parity`, and full games.
3. Record the commit and results here. That commit is where to find the TypeScript engine later.
4. From then on, rules and computer player changes go into Rust only.

After the freeze:

- A new rule test is a shared case file run by Rust. It starts from one of the 5,327 saved boards and changes it
  with `defineCard`, `inject` and `set`, so no board builder is needed in Rust.
- The expected result comes from the rules, not from running an engine.
- The TypeScript engine tests stop being a gate. They would fail on the first Rust-only change.

**Done when:** the comparison has no unexplained difference, and `AGENTS.md`, `.claude/rules`,
`docs/card-testing.md` and the engine skills say that Rust is the reference.

#### Results, 2026-12-15

Run on commit `0ce07feb` plus the Drakh Chaos fix. The game replays and the second run of the Rust cases also had the
three fixes below. All of it is in `caaed307`, the freeze commit.

| Check | Result |
|---|---|
| Shared cases, TypeScript | 40,254 pass |
| Shared cases, Rust | 40,135 pass, 0 fail, 119 unsupported (step 4); the same with the fixes |
| TypeScript test suite | 50,573 pass, 32 skipped, 1 over its 5-second limit under load (passed 3 of 3 alone) |
| `tools/kernel-parity` | 48 pass |
| 47 full games, each decision's state and views compared | 27 the same throughout; 20 differed |
| Those 20 games, with the fixes | All play to the end (11,325 decisions); only the explained differences below remain |

Rust was wrong, fixed in `caaed307`:

- **Hidden references.** Rebuilding the board from a player's view failed when a required card reference was hidden,
  for example a conflict participant that an aftermath remembers and that went back to a hand. A legal move could fail.
- **Quadrant 14.** Its hint included attack threats.
- **Leading or repairing a led fleet.** The hint left out threats that the move creates.

TypeScript is wrong, not fixed:

- It drops the next-conflict hint, a lead hint and a Team Player hint, because its forecast reads a hidden hand or deck
  that it doesn't need and its own guard stops it.
- The Shadow Strike hint writes `eventApplicationActual` on the real card.

Harmless: an empty `destinationFactionSeat`, `null` instead of a missing `choiceId` or `targetGeneration`, and the number
in a forecast conflict's ID.

The 27 matching games were not replayed with the fixes. Four earlier self-play games were: the frozen Drakh game now
finishes, and the three that stopped at a hidden reference get past that move.

One Rust unit test failed, before and after the fixes: `every_listed_method_is_dispatched`, because the test probe listed
`highestBid` without running it. Fixed 2026-12-16.

Evidence: `.b5-experiments/final-engine-comparison`, `hint-fixes` (`fix.patch`) and `fix-replays`.

### 2. Take the engine out of the live build

The export uses the engine for three things:

| Use | Change |
|---|---|
| Computer player names and ids (`computer-players.ts`) | Move the constants next to the export |
| Checking that each bundled deck can be set up (`practiceDeckSummaries`) | Use the server's own setup check (`practice_engine` in `gateway.rs`), at startup or in a Rust test |
| A fresh match state for a Rust test (`fresh-check.json`) | Save the current file as test data and stop exporting it |

Also remove the `engine` and `engine-parity` stages from the `Dockerfile`.

**Done when:** every other exported file is byte-identical to before, and a deck that can't be set up is still reported.

**Done 2026-12-16.** The six files the server reads are byte-identical, also when exported in the Linux image. The server sets
up every bundled deck at startup and reports one that fails as unavailable (`check_bundled_decks`); a test cuts a deck to
one card to prove it. `fresh-check.json` is now `crates/b5-server/test-data/fresh-match.json`. The old Node server's deck
library (`deck-library.ts`) had no users left and is deleted. Seven client test files and three comparison tests still
use the engine through `practice-decks.ts` and `tutorial.ts` (steps 3 and 6).

### 3. Client tests

This is the largest step. The 184 files hold about 500 written tests. Most set up a board in the TypeScript engine,
click through `MatchSession`, and check the resulting game state.

Proposed: record each of them once from the frozen TypeScript engine. A recording holds what the client was shown, what was
clicked and which command it sent. One replay test then checks that the client still sends the same commands.

- The client half of each test is kept.
- The rules half is dropped here. Before dropping it, check that a shared case covers the same card or choice.
- Try it on 10 files first. If recordings turn out brittle, stop and choose again.

Recordings can't be remade once the engine is gone. A later change to what the server sends means editing them, or
recording new ones from the Rust server.

**Done when:** no client test reaches the engine, and a deliberately broken client choice makes the replay test fail.

**Trial, 2026-12-16** (`.b5-experiments/client-replay`). A recorder logs what an unmodified test gives the client and what
the client answers or sends; the replay needs no engine.

- The 10 trial files: 47 of 47 tests replay. Of 55 deliberate client errors, the originals caught 18 and the recordings
  the same 18 plus 10 more.
- All 184 files record; 632 of 698 tests replay without further work. The rest draw screens or simulate connections.
- 152 files use only `MatchSession` (501 tests, 22 MB, about 1 MB compressed). 496 replay, and the same 496 pass on every
  sampled client version back to 2026-11-26. `monitored-deal-authority` (5 tests) needs separate work.
- Recordings of layout and tutorial output break on ordinary design changes.

**Replacements written, 2026-12-16.** Nothing new imports the engine.

- `apps/client/recordings/<original name>.json`: the moves the client sends, from 171 of the 184 files (560 tests), replayed by
  `apps/client/src/recordings/replay.test.ts`. When the client should behave differently, edit the recording.
- `apps/client/src/*-boards.test.ts`: the checks on card text, prompts, targets, layout and the Conflict Round panel, on boards
  in `apps/client/saved-boards`.
- Ten originals kept under their own name, with only their setup changed.
- 59 new deliberate client errors: the replacements caught 27. The originals (the 33 other files and 20 of the simple ones)
  caught none of the other 32.
- Rules half: the originals give 1,155 different answers to rules questions. Shared cases gave 1,060 of them for the same
  card, 34 for the same card and question with another answer, and 1 with no card involved. 60 had no such case. This
  compares the answers given, not the results checked afterwards.

**The missing rule cases, 2026-12-16.** 85 hand-written cases in `packages/rules-fixtures/cases/client-choices-*.json`,
with expected results from the card texts and R1. They name their boards directly and need no TypeScript.

- The 60 without a case: all covered. Conceding a game already had a Rust test.
- The 34 with another answer: 16 were answers no case gave (mostly declining, or supporting where only opposing was
  tested) and now have one. The other 18 are the same answer for another card or conflict, or ordinary sponsoring and
  supporting.
- Found while writing them, and fixed in Rust: **race enhancements could be used by the wrong race.** R1 "Enhancement
  Cards" and "Sponsoring Cards with a Race Type" require a sponsor and a target of the listed race, but `raceRestricted`
  was not set for enhancements. It is now set for all 28, which turns on the sponsor and host checks Rust already had.
  New in Rust: a race's faction enhancement goes on that race's faction only, also when Valarius turns a fleet
  enhancement into a faction enhancement (no ruling names that combination; it follows from R1).
  - Cases: `race-enhancements.json` (28). Without a case there: 783 and 1562, which have older cases. The Corps is Father
    (1481) may also be played free without rotating a sponsor; no character sponsors it then, so no sponsor race is asked. R1 "Free" keeps "any other restrictions",
    so whether a Human character must still be present is open; the game does not ask for one.
  - 24 older case files sponsored these cards with the wrong race. Only their setup changed: the sponsor, host or
    sampled fleet now has the right race, and answers with one legal option are dropped, as the game gives them itself.
    The two Valarius tests with Energy Mines and Stealth Technology now also check that a Centauri faction is refused.

**Done 2026-12-16.** The 184 originals are deleted (ten of them replaced under the same name) and can be read in git at
`1fcfedd9`. No client file reaches the engine. The client tests pass, and 553 fail when the client drops an answer.

### 4. Close the gaps in the Rust tests

Last full Rust run, 2026-12-15: 40,135 cases passed, none failed, 119 unsupported. The list in
`docs/rust-unsupported-cases.md` is from 2026-12-12, when there were 158. Another 267 tests have no case file at all.

| Group | Tests | Action |
|---|---|---|
| Turn planner and other computer player tests (`turn-planning-*`, `planning-deadline`, `public-action-sandbox`, part of `heuristic-*`) | 49, plus some `heuristic-*` | Write Rust tests for the behaviour that still matters. This is the most important gap, because the player is about to change |
| Monitored Deal rules and public state (`monitored-*`) | 61 | Check which are covered by full cases, and write Rust tests for the rest |
| Small rule functions (conflict order, power, influence payment, private references) | about 27 | Write Rust tests |
| Card catalog and deck checks that build no engine | about 30 | Keep in TypeScript and move them next to `card-catalog` |
| How the TypeScript code is built (copies, caches, spies) | the rest | Delete with the engine |
| Unsupported in Rust, 23 still open | 23 | Finish or explain each one |

The counts by group come from file names and the recorded reasons. Sorting each test is part of this step.

**Done when:** every one of the 267 and 119 tests is listed as covered, moved or not needed, with a reason.

**Turn planner, 2026-12-20.** The case runner has a `turn-planning` controller (`agent` in `VOCABULARY.md`). It plans
from the engine as the server does, can be inspected, and can be seated in a `run`. The planner tests that were out of
scope only because no case could run the planner are now cases:

| File | Now cases | Still out of scope, and why |
|---|---|---|
| `turn-planning-agent` | 20 of 25 | 5: a clock moved in the middle of a search (1), cancelling a TypeScript engine call (1), object aliasing in JavaScript (1), a timer firing during an asynchronous decision (1), the TypeScript player registry (1) |
| `turn-planning-progression` | 14 of 16 | 2: a clock moved in the middle of a search (1), a spy on a TypeScript engine method; its result is another case (1) |
| `turn-planning-bound-input` | 0 of 1 | Not needed: the planned declaration is in `turn-planning-agent`, and the board and rule keys in `keys_written_directly_equal_the_json_built_ones` (`planner.rs`) |
| `planning-deadline` | 0 of 3 | Not needed: TypeScript's deadline scopes and cloning. The Rust planner checks its deadline between steps |
| `public-action-sandbox` | 45 already | 4 not needed: `NativePlanningAgent` (2), which Rust doesn't have and the server doesn't use, and two tests that only work with a stubbed ranking |

- The progression cases start from the five-seat council board (`council/table-5`) instead of five starter decks.
- Where the original stubbed the clock to run out, the case gives a budget of 0 ms. Where it stubbed the ranking, the
  case changes the board so the planner's own ranking makes the same choice. Each such change has a note in the case.
- Taking out the planner makes 17 of the 20 and all 14 fail. The other 3 expect the pass answer. Counting every complete
  plan as a win makes the three victory-rule cases fail.

**Heuristic player, 2026-12-20.** All 46 `heuristic-*` test files already had case files, which Rust runs. 41 tests
were left out of them. Three are now covered: the two tests of `planAbilityPayment` are Rust unit tests in
`crates/b5-player/src/agent/heuristic/helpers.rs`, and the three-fleet Coordinated Fire test is a case. The other 38:

| Why it is still out | Tests | Files |
|---|---|---|
| Not needed: JavaScript details (object identity of a preview scope, copy-on-read, `Object.create` probes, catalog mutation) | 15 | `heuristic-agent` 1, `heuristic-ambassador-offers` 6, `heuristic-ready-characters` 8 |
| Not needed: a spy rebuilds `readyActionMeasures` to compare it with the TypeScript read cache, which Rust doesn't have | 10 | `heuristic-ready-characters` |
| Not reachable without a stub: an action forecast must refuse an action that uses random numbers or leaves an unknown choice. The test makes `afterAction` do that, because no real card does. Rust has the same checks (`random_state` and `random_log` in `opportunity.rs`) | 8 | `heuristic-lead-control` 2, `heuristic-lennan-sheridan` 2, `heuristic-mary-valo` 4 |
| The case format can't express them yet | 5 | `heuristic-complex-replacements` 1 (finding a plan by its selection in any order), `heuristic-deck-v4` 1 (a controller answer replaced by a command that was not offered), `heuristic-participant-aftermaths` 3 (deck-list counts and a spy on `beginReady`) |

Left in this group: the 5 tests the case format can't express yet.

**Monitored Deal, 2026-12-20.** The 61 are the tests in three TypeScript files that build no engine. All the other
`monitored-*` tests were already cases. The 61 are now Rust unit tests, except one that has nothing to test in Rust:

| TypeScript file | Rust tests | Notes |
|---|---|---|
| `monitored-contracts` (39) | 39 in `crates/b5-kernel/src/engine/monitored_contracts_tests.rs` | The TypeScript reducer let mandatory and reversal actions through itself. Rust does that in `Engine::monitored_check`, so those few checks are not in the unit tests, and no Rust test covers that check yet |
| `monitored-public-state` (15) | 14, as 6 tests in `monitored_public_state_tests.rs` | Not ported: a named property on the contracts array, which JSON can't hold |
| `monitored-controller` (7) | 7 in `crates/b5-player/src/agent/mod.rs` | The two driver tests use a real board (`monitored/owner-1128`) instead of a fake engine, and check the game state instead of recorded commands |

Breaking each part makes its tests fail: no penalty on a confirmed breach (1 test), unknown fields allowed in a public
snapshot (2), the computer accepting a deal that binds it (2).

**Small rule functions, 2026-12-20.** All 27 are now Rust unit tests in `crates/b5-kernel/src/engine`:

| TypeScript tests | Rust | How |
|---|---|---|
| Conflict order, `phase4-conflict-order-foundation` (16) | `conflict_order_tests.rs` | The engine's own ordering, on a saved board with the conflicts set |
| Power, `phase4-power-basis-foundation` (6) | `power_basis_tests.rs` | Rust has no separate function, so the tests read `power_of` with real cards: Power Supreme for agenda power, Guerillas for the penalty, an influence-only binding for the restriction |
| Private references, `private-reference-matcher` (3) | `private_reference_matcher_tests.rs` | `Secrets::match_text` |
| Influence payment, `influence-payment` (2) | `payments_influence_tests.rs` | `apply_influence`; the error texts match word for word |

Breaking each part makes its tests fail: ignoring resolve-first (1 of 13), ignoring the influence-only restriction
(3 of 6), dropping exact matches of a private reference (3 of 3), paying from the wrong influence pool (2 of 2).

### 5. Self-play setups and old tools

1. Let the Rust self-play program create its own starting positions with the server's setup code. Today a TypeScript
   test writes them.
2. Check that a set of seeds gives the same starting positions as before.
3. Delete the TypeScript match tools and their `package.json` scripts (`benchmark:computer*`, `smoke:computer*`,
   `tune:computer`, `evaluate:planner` and similar). Saved results stay.

**Done when:** a self-play match runs from start to finish without Node.

### 6. Delete

1. Make the generated files that the Rust cases read available without the engine: write the card list and starter
   decks from `card-catalog`, and commit the board index.
2. Delete `packages/engine-kernel`, the TypeScript tests and fixtures in `packages/rules-fixtures/src` (about 77,000
   lines), `tools/kernel-parity`, and the recorder in `tools/cases`.
3. Update the workspace, scripts, `Dockerfile`, skills, rules and docs that name them.

The card matrix needs a decision before this: `.claude/rules/b5-card-implementation-tests.md` requires the TypeScript
matrix for every enabled card. Its tests already run in Rust from templates, but the tool that creates them for a
*new* card records them from TypeScript. All printed cards are enabled, so this only matters for new or changed cards.
Proposed: write the cases for such a card by hand from the existing templates.

**Done when:** nothing in the repository imports the engine, the Rust cases and lint pass from a clean checkout, the
image builds, and a practice game, the tutorial and a deck edit work on it.

## What we lose

- A second engine to compare full games against.
- Quick experiments with rules in TypeScript.
- Automatic recording of new test boards.

## Going back

Until step 6, going back means resuming the double work from the freeze commit. After step 6, the engine is still in git
history, but every later Rust change would have to be ported to it.

## Decisions for the owner

1. **When to freeze.** Decided: frozen 2026-12-16 at `caaed307`.
2. **Client tests.** Proposed: recordings. The alternative is to delete those that only repeat a rule test, which is
   faster but leaves the client's choice handling less tested.
3. **New cards.** Proposed: hand-written cases from the existing templates.
