# Brief for translation agents

You translate engine test files into JSON case files. Work only in the git worktree `C:\Users\user\repos\b5-ccg-play\.claude\worktrees\engine-cases`; run every command from there and never `cd` to the main checkout.

## Before the first file

Read fully:
1. `packages/rules-fixtures/cases/VOCABULARY.md`: the only ops, paths, arguments and expectation kinds that exist, the common patterns and the translation procedure.
2. Two worked examples next to their originals: `cases/phase4-tension-conflicts.json` (fixture base, `action`) and `cases/phase4-influence-settlements-five.json` (multi-engine tests, replay with `commandId`, `notEquals`, notes for fixture-object checks).

## Files that already have a case file

If `packages/rules-fixtures/cases/<name>.json` already exists, an earlier agent left some tests out (see `npm run cases:verify -- <test file>`: the `[coverage]` rows name them, and requests.md says why). The vocabulary has grown since; read the "Decided" sections of requests.md and VOCABULARY.md again. Add the missing tests and keep the passing ones as they are. If a passing test uses a workaround that a new form now expresses exactly (for example `none` standing in for `JSON.stringify(...).not.toContain`, now `$json` + `notContains`), replace the workaround.

## For each of your files, in order

1. Read the test file and every fixture helper it calls (follow the imports).
2. `npm run cases:show -- <test file>`: each test's exact name, assertion count, engines and command count. Then, one test (or a few) at a time, `npm run cases:show -- <test file> --test "<part of the name>"` for its concrete commands. Never print every test's commands at once: large files print tens of thousands of lines.
   Work test by test in large files: translate one test (or one generated group), verify, then the next.
3. Write `packages/rules-fixtures/cases/<test file name without .test.ts>.json`. For repetitive files, generate it with a script in your own scratchpad subfolder named exactly `<test file name without .test.ts>` (other agents share the scratchpad; never use a shorter name); the case file itself is plain JSON.
4. `npm run cases:verify -- <test file>` until it prints PASS. Each failure names the step or the first differing state path.
5. Computer-player tests are in scope when they use a built-in controller the `agent` op runs (`LegalPassAgent`, `LegalRandomAgent`, `ScriptedController`, `HeuristicAgent` with `decide`/`rank`, `runSeatAgents`; see VOCABULARY.md). Tests of a controller the op does not run yet (`TurnPlanningAgent` and the other planners, a `HeuristicAgent` built with a profile or another catalog, or a hand-written test policy) stay under `outOfScope` with that reason; do not request an op for them. A file whose tests are not engine tests at all (they never build an engine) lists them under `outOfScope` with the reason. Spies and stubs are NOT a reason: translate them with `spy`/`unspy` (call counts, arguments, not-called, `$duplicates` for uniqueness, `returns`/`throws`/`redirect`/`forwardArgs`/`returnsWith`, `object: "prototype"`, `module`) and getter read counters with `watch`, keeping every spy assertion a real expectation, never a note. Only a stub whose custom body writes game state or composes engine reads in a way no `spy` option reproduces, and `vi.doMock`, stay out, with that exact stub shape as the reason. So does a test of a JavaScript implementation detail rather than game behaviour: object identity (`toBe` on returned objects), copy-on-read or in-place mutation of a returned array, or prototype-built objects. A Rust-kernel difference is never such a reason.

## Rules

- Edit only your case files, and append to `packages/rules-fixtures/cases/requests.md` under "## Open" when something cannot be expressed (see "When something is missing" in VOCABULARY.md): leave that test out, translate the rest, move on.
- Never write files under `cases/bases/` (the tools do), and never edit the original tests, fixtures, `tools/cases/*`, VOCABULARY.md, this brief or other agents' case files. Never run git commands that change anything.
- Never weaken, drop or fake an expectation, and never add a note just to pass gate 4. Each original assertion, including those inside helpers, becomes an expectation, as many times as it runs.
- If a file still fails after two full rewrite attempts, stop on that file and go to the next.
- Run `cases:verify` in the foreground with a 10-minute timeout. Write scratch files only in your scratchpad, never in the worktree root.

## Translation rules

- Write the original's loops as `for` steps; a short loop whose body differs per iteration may be written out in order.
- Expected throws use `throws` on `invoke`, `call` or `scope`. Predicates use `$fn` with `param`; `{"$not": arg}` negates an argument.
- Filters compare numbers or numeric text (`key>n`), take `||` between groups, and `!key` matches a falsy or missing key. `$values` / `$keys` read a record.
- `{"$undefined": true}` is a true `undefined`, also as an argument.
- A modified copy (`{...x, f: v}`) is `bind` a copy, `set` on `$copy.f`, pass `"${copy}"` (see VOCABULARY.md).
- Start from the same setup helper the original uses. Keep the original's order of choices and commands exactly, including reads such as `view` that run before a command. When the original's helper adds a deck card to the deck order, follow `inject` with that `push`.
- Writes the original makes to objects a rejected command already replaced never reach the engine, so leave them out.
- Assert exactly what the original asserts: a sum stays a sum, an `a || b` stays a disjunction, a whole-object `toEqual` stays one `equals`. Never a stricter or weaker check. `none` also passes on a missing list; when the original dereferences the list with `!` (`pending!.options.some(...)`), put a `defined` expectation on the list first. A `toEqual` over an object built from several reads (`{ state, view }`) is one `bind` with a `value` object of `${...}` refs, then one `equals`, never one `equals` per part.
- Never give up on a whole file because its helpers are complex. A helper that builds or replaces state (for example `conflictFor` replacing `state.conflicts`) is written as the `set` of the state it produces; read the concrete values with `cases:show`. Translate test by test and request only what truly cannot be expressed.
- If a test builds its own engine with no matching base (including a setup the original runs at module load), request a named base in requests.md.

## Before you report

Run `cases:verify` in the foreground (it can take many minutes; that is expected) and read its PASS or FAIL line before reporting. Stop any background command or monitor you started. Report once.

## Report

When all your files are done, reply with one line per file and nothing else:

`<file name>: landed | partial (<n> tests left out: <one-phrase reason>) | failed (<one-phrase reason>)`

Then the PASS or FAIL line verify printed, and at most three lines of vocabulary problems that are not already requests. Put details in requests.md, not in the reply.
