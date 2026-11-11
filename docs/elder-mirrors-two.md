# We Have Always Been Here

Rules profile: `published-original-v1`. Owner printing `owner:1673`, faction enhancement, cost 4, multiple. No local clarification changes the sentence. R2 page 137 entry 11 (2000-05-02) says it does not change actual Vorlon influence and cannot start the Shadow War through Over the Brink. Entry 12 (2000-03-08) says the substituted value may be higher or lower than the actual pool, and it does not turn Vorlon influence into Vorlon marks.

Shadow War Fleet `owner:1339` is not in this batch. Its printed support sentence conflicts with R2 page 108 entry 6 (1999-08-26), which says the fleet cannot support a conflict. Entries 4 and 5 address attacks, not that support sentence. It stays blocked.

## Engine path

`enhancement.we-have-always-been-here` sets `targetFaction`, `targetSelfFaction`, and `vorlonLegacy`. Sponsorship targets the acting faction at the printed cost of 4.

The prompt reuses the Dark Legacy flow `dark-legacy` and the option ids `global` and `marks`. `resume.side` is `vorlon`. A resume without `side` remains Shadow, so existing Dark Legacy choices are unchanged. The chosen value is stored on `CardInstance.vorlonPlay` for that entry generation and turn. Mark substitutions also retain the granting enhancement id and entry generation, which are revalidated across later choices and numeric reads. New prompts retain that grant explicitly; legacy Dark Legacy saves without the extra fields remain readable. It is cleared when `shadowPlay` is cleared, and native entry carries it into that play before the normal opportunity cleanup clears it.

The substitution applies to a non-agenda card with an applicable Vorlon influence read and an active, face-up enhancement targeting the acting faction. Stasis uses its typed sponsorship minimum because its printing says the Vorlons must have at least 10 influence. Before selection, maximum checks use the higher available value and upper-bound checks use the lower; after selection, both use the chosen value. Combined Shadow and Vorlon quantities use both scoped play functions. Gaining, losing, or locking the actual pools still uses actual values, including Over the Brink.

Early Warning is the proving card. With 8 faction Vorlon marks and a global pool of 2, choosing marks applies 8 opposition and the printed +1 leaves the pool at 3. Choosing global applies 2 and the same +1 leaves the pool at 3. With 2 faction Vorlon marks and a global pool of 5, choosing marks applies 2 and the +1 leaves the pool at 6. The choice itself does not change the pool or the marks. Goods and Services does not prompt. Blanking the enhancement makes Early Warning use the global pool. Defend the Races is an agenda and does not substitute.

## Review corrections, 2026-11-11

The updated skills exposed four correctness gaps:

- Stasis was omitted by the text pattern and its sponsorship minimum read only the actual pool. With 10 faction Vorlon marks and actual influence 2, mark substitution now permits sponsorship at the printed cost of 7 and rotates a real sponsor. Choosing a mark value below 10 fails before payment even if the actual pool is 12; choosing the actual pool remains legal.
- Their Own Destiny offered substitution but its conditional play bans used actual influence. The conditional now uses the scoped Shadow/Vorlon values while the actual pools remain unchanged.
- Saved substitution choices admitted a new entry of the granting enhancement. The prompt binds that grant, and a chosen mark substitution retains its grant identity through chained choices. Replacement, blanking, face-down state, and departure fail validation before further effects. A stable restored dual choice still succeeds. Failed commands retain only their normal deduplication receipt; gameplay state is unchanged.
- The reveal pipeline replaced calculated automatic opposition with the template default zero. Dynamic influence opposition now resolves through the shared scoped readers at reveal; target-faction mark opposition preserves the quote already produced by the native target continuation. Beyond the Rim, Shadow Assault (with and without Dark Legacy), and Shadow Symbiont distinguish this from a prompt-only implementation. R1 p12, Reveal and Initiate Conflicts, and R2:p28:e7 (2000-05-24) establish that reveal determines conflict effects.

The matrix now declares enhancement interactions as well as event and conflict interactions. Positive specimens execute the actual sampled Early Warning, Stasis, Their Own Destiny, Beyond the Rim, Shining Beacon in Space, We Say It’s Over, The Greater Good, and Who Do You Serve? through semantic commands and assert their printed outcomes, quantities or actual costs. Non-reading samples explicitly verify that substitution is unavailable; they do not claim a complete play of an unrelated card. Property coverage restores a pending choice and replays the same engine from its prior snapshot, compares both recipient views, and checks invariants. The first focused review batch reproduced all four new boundary test failures while the supplied tests passed; later native conflict probes reproduced the opposition loss.

Review regressions are in `packages/rules-fixtures/src/vorlon-legacy-regressions.test.ts`.

## Earlier implementation validation

Focused checks: the Vorlon command file passed 5 tests, the client choice passed, and the matrix shard for owner:1673 passed 16 tests. Dark Legacy, Early Warning, and the elder-fleet file passed in the same session.

Full gate `.test-results/2026-11-11T11-03-35-072Z-full-59128`: typecheck passed in 24057 ms, deck-library passed in 541 ms, vitest 35917 passed and 6 failed of 35923. The 6 failures are the existing table-preview suite (`preview-status-isolation` and five `table-touch` tests). Wall time 496771 ms. Owner pool 1274 enabled, 442 blocked, 13 overlay-linked.

## Review validation

Focused gate: **105 passed, 0 failed**, including 21 new regressions, the existing client choice and Dark Legacy regressions, and the expanded subject matrix. Report: `.b5-experiments/vorlon-legacy-review-20261111/validation/.test-results/2026-11-11T11-29-26-869Z-batch-23360/summary.json`.

Focused mutation evidence: `.b5-experiments/vorlon-legacy-review-20261111/validation/.test-results/vorlon-legacy-mutations-1794396678625/summary.json`. Four actual type-interaction specimens (Early Warning, Stasis, Their Own Destiny, Beyond the Rim) fail when the relevant substitution/effect reads are suppressed; they also all fail when their known-legal native paths are explicitly rejected. Mutant source, reports and hashes are retained. Exact candidate source restoration was verified before the final gate.

Final full gate: typecheck passed; deck-library **6 passed**; Vitest **35944 passed, 6 failed, 35950 total**. Every card-matrix shard and all new regressions passed. Report: `.b5-experiments/vorlon-legacy-review-20261111/validation/.test-results/2026-11-11T11-33-06-007Z-full-91588/summary.json`.

The six failures match the earlier full baseline by file, exact test name, and first error line: one preview-status-isolation test and five table-touch tests. Those UI sources are unchanged. **The full gate remains red because of the existing UI failures.** No assertions or enabled cards were weakened to hide them.

Triage and backlog were regenerated in the editable workspace: 1274 enabled, 442 blocked, 13 overlay-linked, 1729 owner. Existing inventory JSON files are semantically identical to regenerated output apart from timestamps and are preserved. `validation-workspace.json`, `candidate-files.json`, `root-source-audit.json`, `generated-equivalence.json`, `baseline-failures.json`, and `integrated-files.json` retain dependency/source provenance and integration evidence.
