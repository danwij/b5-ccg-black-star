# Matrix case pilot

The default sampled matrix at engine-cases revision 7be4208f passed all 30,653 originals. The recorder assigned 24,858 engine cases to 3,077 shapes and excluded 5,795 checks with reasons.

## Initial templates

Each initial template came from one representative. The generator filled the remaining bindings from the capture index. Gate 1 passed 1,177 cases and Gate 2 passed 993. The phase 4 Monitored Deal cases supplied the common setup and contract commands. The matrix member-peer branch still needed separate setup.

- Monitored Deal (24e3e6c6d0a1e846). Gates 1–4 passed 10/10, 10/10, 4/4, 4/4.
- Power basis without peer (b4cdf90e97549c80). Gates 1–4 passed 99/99, 4/99, 4/4, 4/4.
- Generic type interaction (4caef86a8918ac7f). Gates 1–4 passed 950/950, 925/950, 4/4, 4/4.
- Vanilla-body mechanism (9c0cc578c14ef821). Gates 1–4 passed 117/117, 53/117, 4/4, 4/4.
- Londo Mollari property (48dbbdd01d5fac39). Gates 1–4 passed 1/1, 1/1, 1/1, 1/1.

State equivalence alone counted 10 mechanism cases that had different assertions. Only 43 of the 117 cases in that group came from the vanilla-body branch. Initial gates and source audit together accepted 983 of 1,177 instances. One sampled case with a state difference still met the assertion-count requirement, so state and assertion checks serve different purposes.

## Routed results

The generator routed 25 generic type interactions to a support-zone template and 95 power interactions to a peer-injection template. It queued the 74 mechanism cases from other behavior branches. The 1,103 generated cases passed both execution and state equivalence. All 25 representative and sampled cases passed mutation and assertion-count checks. The sealed validation batch passed 229 tests.

- Monitored Deal (24e3e6c6d0a1e846). Gates 1–4 passed 10/10, 10/10, 4/4, 4/4.
- Power basis without peer (b4cdf90e97549c80). Gates 1–4 passed 4/4, 4/4, 4/4, 4/4.
- Power basis with peer (b4cdf90e97549c80-peer). Gates 1–4 passed 95/95, 95/95, 4/4, 4/4.
- Generic type interaction (4caef86a8918ac7f). Gates 1–4 passed 925/925, 925/925, 4/4, 4/4.
- Event moves peer to support (4caef86a8918ac7f-support-peer). Gates 1–4 passed 25/25, 25/25, 4/4, 4/4.
- Vanilla-body mechanism (9c0cc578c14ef821). Gates 1–4 passed 43/43, 43/43, 4/4, 4/4.
- Londo Mollari property (48dbbdd01d5fac39). Gates 1–4 passed 1/1, 1/1, 1/1, 1/1.

## Remaining waves

The recorder found 3,077 shapes, including 1,014 singletons. After the five initial shapes and the known splits, at least 3,073 groups remain. At 16 shapes per wave, this is at least 193 waves before further splits. The initial gate timings are available per fixture module.

The original five agent rollouts record cumulative input and output tokens at task completion. The figures below report non-cached input plus output for the initial translation and checks. They exclude later integration and routed retries. The adjacent pilot-usage.json also records total and cached input tokens.

- 4caef86a8918ac7f used 52,028 tokens on this basis, including 5,761 output tokens.
- 24e3e6c6d0a1e846 used 74,581 tokens on this basis, including 8,377 output tokens.
- 48dbbdd01d5fac39 used 39,914 tokens on this basis, including 4,056 output tokens.
- b4cdf90e97549c80 used 46,525 tokens on this basis, including 6,640 output tokens.
- 9c0cc578c14ef821 used 27,268 tokens on this basis, including 4,589 output tokens.

The five shapes used 240,316 tokens on this basis. The median was 46,525 per shape. Applying that median independently to the 3,073 remaining groups gives approximately 143 million tokens before further splits. The waves group related shapes by fixture module so one translation can reuse the setup and source analysis.

Raw reports are in the adjacent matrix-cases-goal-01 experiment under pilot-gates-all and pilot-gates-split. The 74 mechanism cases queued during the pilot were later translated into 31 branch templates. All 117 original mechanism captures, including the 43 vanilla-body cases, had passing required gates by Batch 226. The isolated pilot-mechanism-queue-resolution.json records the route and gate evidence for each case.

## Rust and regeneration

The Rust harness independently loaded and ran all 1,103 generated pilot cases. It passed 993 cases and reported 110 as unsupported. The unsupported steps are 95 calls to the TypeScript behavior registry, ten instances of rotateMonitoredCost, four stats.powerOf calls, and one makeInstance probe. The report is saved beside this validation workspace as pilot-rust-cases.json.

Backlash was recorded with a counterpart sample of three and with the full counterpart sweep. The same template generated all six sampled interactions and all 455 full-sweep interactions. All passed Gates 1–2 and four selected cases per run passed Gates 3–4. The full sweep contained 54 repeated display names. Those case names include the peer printing ID and still point to the exact original capture. Three other Backlash probes in each run needed separate templates at this checkpoint.

The completed template inventory later regenerated all nine engine cases at sample size three and all 458 engine cases in the full sweep. The six sampled and 455 full-sweep interactions retained their expanded steps, capture offsets, and gate assignments. The core, mechanism, and property cases matched the default register’s expanded steps and original command traces after normalizing generated command IDs, so their passing Gates 1–2 evidence also carries forward.

## Rerunning

Run node tools/cases/matrix-record.mjs RUN from a clean engine-cases checkout. B5_MATRIX_TYPE_SAMPLE and B5_MATRIX_FULL_TYPE_SWEEP select the counterpart set. Use a fresh run name for each capture.

Run node tools/cases/matrix-generate.mjs CAPTURE_DIRECTORY MANIFEST_DIRECTORY to fill instances and record uncovered shapes. Run node tools/cases/matrix-verify.mjs MANIFEST_DIRECTORY RESULTS_DIRECTORY to apply execution and equivalence gates to every instance, and the mutation and assertion-count gates to each representative and up to three other cases. Keep the report directories with the captures.

For Rust coverage, run npm run cases:bases first, then cargo test --locked --manifest-path crates/b5-kernel/Cargo.toml --test cases. B5_CASES_MATRIX_ONLY=1 writes a matrix-only report. Tools and cases are staged in the validation workspace pending completion.

For incremental Rust verification on a pinned workspace, set CASES_KEEP_BASES=1 during base preparation to preserve existing fixture snapshots and rebuild the base index. B5_CASES_MATRIX_TARGETS names a JSON file that maps case paths to exact test titles. With B5_CASES_MATRIX_ONLY=1, the selected Rust report contains those cases. Accumulate it with earlier Rust evidence only when the unchanged tests have identical expanded steps.
