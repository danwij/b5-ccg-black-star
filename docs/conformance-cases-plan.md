# Engine tests as config files: plan

> **2026-12-16:** the TypeScript engine is frozen and Rust is the only reference. Where this document says otherwise, follow [the retirement plan](typescript-engine-retirement-plan.md).

**Goal:** every engine test is a config file: a starting board, a list of steps, and the expected outcomes. A small harness in each language reads the files and runs the steps against that language's engine. The TypeScript engine and the Rust engine both run the same files as their unit tests, and Rust is checked by `cargo test` alone, with no TypeScript involved.

**Scope:** the 568 engine test files (561 in `packages/rules-fixtures/src`, 7 in `packages/engine-kernel/src`). Out of scope, and listed: the 74 planner and agent files, and the 38 files that use spies or mocks. Engine implementation work happens elsewhere; this plan is only the tests. The original TypeScript tests stay.

**Method:** agents translate the tests, file by file, in parallel. Each translation must pass mechanical gates before it lands, so agents never decide on their own that a translation is correct.

## How the tests are set up today

There is no test data. Each test builds its board in code through about 24,000 lines of fixture helpers (`packages/rules-fixtures/src/*-fixtures.ts`, `helpers.ts`). A typical test (`phase4-tension-conflicts.test.ts`) mixes four kinds of setup:

- commands played from a seed (`tensionTable()` plays setup up to an Action Round);
- direct state edits (`setDirected` writes `engine.state.tensions`; `factionOf(engine, seat).unrest = 1`);
- catalog edits (`placeLocation` copies a fixture card definition, renames it and adds it to the catalog);
- snapshot and restore inside one test.

Assertions are `expect(...)` on `engine.state`, on command results, on prompt options, and sometimes on private engine methods (`engine["def"](card)`). 428 of the 568 files edit state or call private methods directly.

The translation turns each of these into a declared primitive from a fixed vocabulary.

## Config format (version 1)

JSON, so that neither harness needs a new dependency. One case file per test file, at `packages/rules-fixtures/cases/<test-file-name>.json`, one entry per `it`:

```json
{
  "schema": "b5.engine-case.v1",
  "source": "packages/rules-fixtures/src/phase4-tension-conflicts.test.ts",
  "tests": [
    {
      "name": "tension conflicts > raises both tensions and discards the outpost, but reaching 5 does not start a war",
      "base": "action-round/human-narn",
      "cards": [
        { "id": "border-outpost", "from": "fixture.human.outpost", "set": { "name": "Border Outpost" } }
      ],
      "edits": [
        { "op": "enableTension" },
        { "op": "setFaction", "seat": "human", "field": "influenceRating", "value": 12 },
        { "op": "setTension", "from": "human", "to": "narn", "value": 4 },
        { "op": "place", "card": "border-outpost", "seat": "narn", "zone": "support", "as": "location" }
      ],
      "steps": [
        { "op": "command", "actor": "human", "kind": "declare", "option": "owner:107", "as": "declared" },
        { "op": "choose", "actor": "human", "option": "loc-target:${location}" },
        { "op": "expect", "tension": ["human", "narn"], "equals": 5 },
        { "op": "expect", "noRelation": "war" },
        { "op": "save", "name": "before-score" },
        { "op": "score", "conflict": "${declared}", "values": [0, 8] },
        { "op": "expect", "zone": "${location}", "equals": "support" },
        { "op": "restore", "name": "before-score" }
      ]
    }
  ]
}
```

- **`base`** names a starting board in `cases/bases/`. A base is a seed, deck lists and setup commands, played through the engine's own `apply`, so both engines build it the same way. A base stored as a state snapshot is allowed only where commands cannot reach the board, and is marked as such.
- **`cards`** derive test card definitions from catalog cards: `from` plus field overrides. The full catalog is never copied.
- **`edits`** change the board before or between steps, only through primitives listed in the vocabulary.
- **`steps`** run in order. `as` binds a name to the instance, conflict or option a step creates, and `${name}` refers to it later.
- Instance IDs come from the engine (`nextSerial`), never from the file, so both engines must allocate them the same way.

## Vocabulary

Three lists, kept in `packages/rules-fixtures/cases/VOCABULARY.md`, each entry with its exact meaning and the fixture helper(s) it replaces:

| List | Examples |
|---|---|
| Board edits | `setField` (path, value), `setFaction`, `setTension`, `place`, `moveZone`, `setMarks`, `addDefinition`, `enableTension`, `overrideBehavior` |
| Steps | `command`, `choose`, `pass`, `score`, `save`, `restore`, `expectRejected` |
| Expectations | `path`/`equals`, `zone`, `options` (IDs, in order), `prompt` (kind, chooser), `damage`, `marks`, `relation`/`noRelation`, `resultError`, `query` (a named read from a small list both engines implement) |

The rules:

- **Only the vocabulary owner adds a primitive**, in both harnesses at once, with a test in each. Agents never invent one.
- **An agent that needs a missing primitive stops on that test**, writes the request to `cases/requests.md` (the helper or assertion, the file, a proposed shape), and moves on to its next test. Requests are batched and decided centrally, then the waiting tests are queued again.
- A `setField` escape hatch exists for one-off edits, but its use is counted per file. A file that needs it more than a few times means a primitive is missing.
- `query` covers assertions on derived values (current ability, legal targets). Each query name is a small function both engines expose for tests. The list stays short and is decided the same way as primitives.

## Harnesses

- **TypeScript:** `tools/conformance/run-cases.ts` builds the engine from the base, applies the cards and edits, runs the steps and reports each expectation. Vitest picks up the case files through a single `cases.test.ts`, one vitest test per case.
- **Rust:** `crates/b5-kernel/tests/cases.rs`, run by `cargo test`. It does the same on the structural engine. A step that reaches an untranslated path reports `unsupported` per test as coverage, not as a failure. Coverage is written to `cases/coverage.json`.
- The two share nothing but the case files, `VOCABULARY.md` and the base boards.

## Gates for every translated file

A translation lands only when all four pass. One command, `npm run cases:verify -- <test file>`, runs them, and that is what agents run:

1. **It runs.** The TypeScript harness passes every expectation in the case file.
2. **It is the same test.** The original test and the case file are both run with the shadow recorder (`B5_KERNEL_SHADOW_RECORD`, from the step 0 work). The command sequences must be identical, and the after-state of every command must be equal under the shadow comparison rule. A difference fails the gate. Recognized harmless differences are listed centrally, never accepted by the agent.
3. **Every expectation can fail.** Each expected value is changed in turn, and the harness must then fail that expectation. An expectation that passes anyway is rejected.
4. **Nothing was dropped.** Every `expect(...)` in the original test maps to an expectation in the case file, or is listed with a reason in the file's `notes`. Gate 2 already catches dropped setup.

The Rust harness's result is reported alongside, but does not gate a translation: Rust coverage is the engine work's concern.

## Agents

- **Brief:** each agent gets a list of test files, `VOCABULARY.md`, two worked examples, and the gate command. It translates each file, runs the gates, fixes its own failures, and reports per file `landed`, `needs-primitive` (with the request) or `failed after two attempts`.
- **Rules in the brief:** never weaken or drop an expectation to pass a gate; never edit the original test, the harnesses or the vocabulary; never create a primitive; prefer the vocabulary over `setField`.
- **Model:** start with Haiku and measure its landing rate in step 0. A file that fails twice goes to Sonnet; a file that fails on Sonnet goes to the review list.
- **Concurrency:** 10 to 15 agents at a time. Gates are TypeScript-only and take seconds per file, so the CPU limit comes from the agents' own test runs. No shadow gate runs at the same time.
- **Batches:** files are grouped by the fixture helpers they import, so that a missing primitive blocks one group, not every agent. A batch lands as one commit once all its files pass.
- **Progress:** `cases/progress.md`, one row per file: tests, expectations, `setField` count, status, agent, attempts.

## Steps

### Step 0: proof of concept (about 1 week)

1. Vocabulary v0, only what 8 pilot files need. The pilot is the smaller files of the 54-file sample (`psi-corps-completion-opening`, `phase3-match`, `core`, `phase4-tactics-feint`, `deck-knowledge`, `heuristic-caste-trade`, `phase4-presidency-retrieval`, `phase4-tension-conflicts`).
2. Both harnesses, and the four gates as `cases:verify`.
3. Hand-translate 2 files as the worked examples. Agents translate the other 6.
4. Measure: Haiku's landing rate; the primitives needed per file and how fast that count stops growing; `setField` use; gate 2 differences and their causes; Rust harness coverage on the same files.

**Done when:** the 8 files land, and the measurements decide whether to go on, and with which model.

### Step 0 result (2026-11-30): go, with Haiku

Branch `engine-cases` (worktree `.claude/worktrees/engine-cases`, from `rust-port` 3f210118), commits 65b3de71, 6e238037, 3028f3b6. `heuristic-caste-trade` was swapped for `phase4-monitored-event-copy`, because it tests the computer player, not the engine.

| Measure | Result |
|---|---|
| Files landed | **8 of 8**, 31 tests, all four gates passing (124 gate checks, rechecked independently after the agents finished) |
| Haiku landing rate | **6 of 6 files.** 4 landed on the first pass. 2 stopped as `needs-primitive` exactly as briefed (filed a request, faked nothing), and landed once v0.1 added the two forms |
| Agent cost | 1.5–6 minutes and 90k–190k tokens per file; one resume each for the 2 blocked files |
| Vocabulary growth | v0 had 21 ops. The hand translations added `serial`, `$ref`/`$path`/`$set`/`$invoke` arguments, `patchCard` merge and `default`. The agents' requests added matchers (`$includes`, `$matches`), `noKey` and `$engine`/`$catalog`. Agent requests: 2 forms for 6 files |
| Gate checks | Gate 2 fails a translation with one changed setup value (unrest 1 → 2) at the exact path; both harnesses fail a changed expected value |
| `set` use | **275 of about 1,100 steps**, as many as `expect` (279). Fixture helpers write raw state constantly: `score()` is 7 writes and a private `scoreConflict` call, and `presidency-retrieval` needs 100 writes |
| Rust harness | All 31 tests in 2.2 s: **4 pass, 27 unsupported, 0 fail.** Unsupported: untranslated engine paths (9), methods the probe registry lacks (`beginDeckOrderInspection`, `resolveNextConflict`, `validateDeck`; 9), TypeScript-only helper `call`s and seat views (7), `invoke` flags (2) |
| Size | Case files 4–35 KB each (150 KB for 8 files); 10 snapshot bases, 612 KB |

Changes from the plan above, made during step 0:

- **Bases are snapshots.** Fixture setups (`serviceSetup`, `monitoredSetup(paymentsCopySetup(…))`) mix commands with state surgery, so each base is the setup's state, its catalog changes and its bindings (`tools/cases/bases.ts`, `npm run cases:bases`). Gate 2 skips the setup's own commands. The setup path itself stays covered by the original tests, not by case files.
- **Agents translate from the capture.** `npm run cases:show` prints each original test's commands, so helper loops (`settle`, `answerUntil`) become the concrete commands they produced.
- **Gate 4 counts runtime assertions** (vitest's `assertionCalls`), so loops and assertions inside helpers count correctly.

What step 0 shows for the next steps:

1. **The case files are coupled to the state format.** With `set` as common as `expect`, a state format change means migrating case files. A migration tool, or ops for the most common writes, belongs in step 1.
2. **Candidate ops for v1**, each seen in 3 or more of the 8 files: a fabricated Action prompt (`serial` + `set pending` + `choose`, in 4 files), an ability read (now read through the seat view's `abilities`), a cloned faction (`presidency-retrieval`), `starterDeck(race)` as a named deck.
3. **Rust needs more than a translated engine to run these tests.** About a third of its unsupported tests are missing probe-registry entries, seat views (`project`), or the TypeScript helpers that `call` reaches. These are harness and API work, not engine translation.
4. **The estimate drops.** Step 0 took one session, not a week. At 1.5–6 minutes per small file with 10–15 agents in parallel, translation is bounded by review of primitive requests, not by agent time.

### Step 1: vocabulary v1 (about 1 week)

Survey the imports and `expect` patterns of all 568 files, and group the helpers by what they do to the board. Define the primitives that cover the most files, and implement them in both harnesses with tests. Define the base boards the most common setup helpers reach (`startAction`, `tensionTable` and similar).

### Step 1 result (2026-11-30): vocabulary v1, and the suite is mostly one generated matrix

Commits bb512ac4, c9aa701f, 5fa5a54a on `engine-cases`.

**Survey** (`node tools/cases/survey.mjs`, text patterns over the 568 files):

| Pattern | Calls | Files |
|---|---|---|
| Private engine method `engine["x"](…)` | 8,008 | 415, over **650 distinct methods** |
| `injectCard` / `put` | 3,472 | 408 |
| Direct state writes | 3,183 | 377 |
| `chooseAction` (fabricated Action prompt) | 2,191 | 269 |
| `currentAbility` | 378 | 90 |
| Planners or spies (likely out of scope) | — | 78 |

**Runtime tests** (`vitest list`): **48,499** in the 568 files, median 22 per file. The 8 `card-matrix-0N` shards hold **30,653 (63%)**: generated per card and layer from the card data. The other 560 files hold about 17,850.

**Vocabulary v1** (`VOCABULARY.md`): bases from any fixture setup and its arguments (`{"op": "base", "fixture": "<module>#<function>", "args": [...]}`, written by the tools, so agents need no central base work); `action` (the fixtures' `chooseAction`, with `phase` / `opportunitySeat`); `<module>.<function>` calls into engine-kernel sources; `$card`, `$deck`, `$catalogValues`, `$jsonCopy` values; `$sum` paths; `notEquals`; `commandId`; `throws: true`.

**Agent batch 2** (8 files, one per setup family, Haiku):

| Measure | Result |
|---|---|
| Landed | **8 of 8 files, 328 tests**, all four gates, rechecked independently (with the pilot: 16 files, 359 tests, 2,289 expectations, 6 notes) |
| First pass | 2 files landed outright; 6 stopped as `needs-primitive` on 6 to 12 tests each and landed after one resume (one needed two) |
| Requests | 10 forms decided in one review round. 4 of the 6 blocked files waited on the same `notEquals` (the card-matrix property layer's replay test) |
| Tool bugs found by agents | Gate 2 command naming broke when a fixture reused command IDs across engines and through restarts; fixed with per-engine names and restart lineage |
| Agent cost | 8–16 minutes and 270k–330k tokens per file (35–59 tests each), about 7k tokens per test |
| `set` steps | 3,007 of 9,782 steps (31%) |
| Rust harness | 359 tests in 96 s: 19 pass, 340 unsupported, **0 fail**. Unsupported: 237 untranslated engine paths, 76 methods missing from the probe registry, 21 harness gaps (TypeScript-only `call`, seat views, flags), 6 probe argument mismatches |

What step 1 changes:

1. **Treat the card matrix separately.** Its 30,653 tests come from `card-matrix/probes.ts` (3,743 lines, 298 imports), which dispatches each card and layer to one of about 333 probe functions in the fixture modules (`probeTensionCore`, `probeTensionMechanism`, …), often with a sampled peer card. Translating each generated test by agent would cost roughly 210M tokens and produce near-identical files. The better unit is the probe function: translate each of the ~333 once into a case template with the card (and peer) as parameters, and generate the per-card cases from the matrix plan by program. That needs a template form in the vocabulary (parameters and an instance list). This is its own step (step 2b), about the size of 333 more small files.
2. **The rest is tractable by agents.** About 17,850 tests in 560 files, at about 7k tokens and 25 tests per agent-hour: roughly 125M Haiku tokens and 700 agent-hours, which is about 4–6 days of wall-clock time at 12–15 agents if requests keep converging.
3. **The probe registry is the Rust contract.** 82 of the 340 unsupported Rust tests stop on a missing or differently shaped probe (`resolveNextConflict`, `snapshot`, `activatedTargetLegal`'s arguments). The engine discussion should treat the methods case files `invoke` as an API to match, starting from the counts in `generated/rust-cases.json`.

### Step 2: translation waves (about 4–6 days wall-clock for the 560 non-matrix files)

Agents in batches. Primitive requests are reviewed and decided at least daily, and blocked files are queued again. Hard files go to the review list, not into a weaker translation.

### Step 2b: the card matrix (to be sized)

Add parameters to the case format (a test template with `params`, instantiated from the matrix plan in `card-matrix/plan.ts`). Agents translate the ~333 probe functions once each; a generator writes the per-card instances; the four gates run on a sample of each template, and the TypeScript harness runs every instance.

### Step 3: upkeep

- New engine tests are written as case files first. A test that needs a new primitive gets one through the same review.
- When the TypeScript engine changes behavior on purpose, the case files' expectations change in the same commit, and both engines must pass them.
- The Rust coverage table is the engine work's checklist.

## Estimates

| Step | Effort |
|---|---|
| 0. Proof of concept | done (one session) |
| 1. Vocabulary v1 and base boards | done (one session) |
| 2. Translation waves, 560 non-matrix files (~17,850 tests) | 4–6 days wall-clock, about 125M Haiku tokens |
| 2b. Card matrix (30,653 generated tests) | ~333 probe templates by agent plus a generator: about 1 week, to be confirmed by a small template pilot |
| **Total** | **about 2–2.5 weeks**, if requests keep converging as in batch 2 |

## Risks

- **The vocabulary keeps growing.** If each batch needs new primitives, translation stalls on review. Step 0 measures the growth. Grouping batches by helper limits how many agents one gap blocks.
- **Tests that lean on private methods.** Assertions on `engine["def"]` and similar become `query` entries. If too many are needed, the query list becomes a second engine API to keep in step across both engines.
- **ID and order sensitivity.** Gate 2 compares states exactly. Edits that the original made in a different order can shift IDs or record order. The harness must apply edits as the helper did, or the difference goes on the central list.
- **Rule-pack edits in place.** A few tests modify shared behaviors (`getBehavior(id).conflict.targetFaction = …`). These need an `overrideBehavior` edit that both engines apply to their own copy.

## Background: the recorded-replay POC (2026-11-29)

An earlier version of this plan recorded every command's full before- and after-state from the TypeScript run and replayed them in Rust (`.b5-experiments/conformance-poc-20261129`, branch `conformance-poc`, commit `efd6fc8e`). On 11 files and 1,254 commands, the Rust replay gave the same verdict as the live shadow on 1,211 of 1,211 comparable commands, and took 59 s against the live shadow's 276 s. Corrupted recordings were detected in every column.

Recordings are opaque, though. They need TypeScript to make, and they total 211 MB of states plus 1.2 GB of near-identical catalogs for those 11 files. This plan keeps the recorder only for gate 2, and the comparison rule ported in `crates/b5-kernel/tests/conformance.rs` is reused by the Rust harness.
