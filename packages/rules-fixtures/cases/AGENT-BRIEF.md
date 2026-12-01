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
3. Write `packages/rules-fixtures/cases/<test file name without .test.ts>.json`. For repetitive files, generate it with a script in your own scratchpad subfolder named after the file (other agents share the scratchpad); the case file itself is plain JSON.
4. `npm run cases:verify -- <test file>` until it prints PASS. Each failure names the step or the first differing state path.
5. A file whose tests are not engine tests at all (they never build an engine, or they test a computer player) lists them under `outOfScope` with the reason. So does a test that replaces or wraps an engine method to observe or change it (`vi.spyOn`, `engine.x = …`, a recording wrapper): its assertions are about the stub, not the engine. So does a test of a JavaScript implementation detail rather than game behaviour: object identity (`toBe` on returned objects), copy-on-read or in-place mutation of a returned array, prototype-built objects, or a property counter installed with a getter. A Rust-kernel difference is never such a reason.

## Rules

- Edit only your case files, and append to `packages/rules-fixtures/cases/requests.md` under "## Open" when something cannot be expressed (see "When something is missing" in VOCABULARY.md): leave that test out, translate the rest, move on.
- Never write files under `cases/bases/` (the tools do), and never edit the original tests, fixtures, `tools/cases/*`, VOCABULARY.md, this brief or other agents' case files. Never run git commands that change anything.
- Never weaken, drop or fake an expectation, and never add a note just to pass gate 4. Each original assertion, including those inside helpers, becomes an expectation, as many times as it runs.
- If a file still fails after two full rewrite attempts, stop on that file and go to the next.

## Before you report

Run `cases:verify` in the foreground (it can take many minutes; that is expected) and read its PASS or FAIL line before reporting. Stop any background command or monitor you started. Report once.

## Report

When all your files are done, reply with one line per file and nothing else:

`<file name>: landed | partial (<n> tests left out: <one-phrase reason>) | failed (<one-phrase reason>)`

Then at most three lines of vocabulary problems that are not already requests. Put details in requests.md, not in the reply.
