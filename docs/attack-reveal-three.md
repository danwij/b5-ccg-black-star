# Attack reveal contingencies

Ruleset `published-original-v1`. These three printings use the existing attack reveal window. R2:p33:e3 (1999-12-10), indexed as "Double Cross", says the attacker gains the mark after the attack resolves. No R2 subject entry was found for How Dare You? or Judgement. R1 says Neutral is not a race, and a supporting character is a character in the support row. Half damage uses the existing attack reduction and rounds up. Two or more cards discarded together use the existing simultaneous discard order.

| Printing | Behavior | What it does |
| --- | --- | --- |
| owner:657 How Dare You? | `contingency.how-dare-you` | Reveal before damage when the host is attacked. The attacker's controller discards one card for each Destiny Mark on the host, or the whole hand if that is fewer. Zero marks discard nothing. A smaller number is a private selection by that controller. |
| owner:739 Judgement | `contingency.judgement` | Attach only to a character loyal to a race. Reveal before damage when a supporting character of that same race attacks the host; discard the attacker after the exchange resolves. An Inner Circle character does not qualify. |
| owner:399 Double-cross | `contingency.double-cross` | Reveal before damage when the host attacks a character controlled by the conflict's initiator and a character currently controlled by the contingency's player supported that conflict this turn. The attacker takes half of the damage from the attack, rounded up. The revealer chooses Conspiracy, Strife, or Destiny, and that mark is applied after the exchange. |

A blanked or face-up copy is not offered. The trigger is checked again when the card is revealed. Strife chosen for Double-cross does not change the damage of the exchange that revealed it. The public discard summary states the count. The discard pile order is the owner's serialized order when more than one card is discarded.

## Review corrections, 2026-11-11

The review found four correctness gaps and a matrix coverage gap:

- **Judgement timing:** the original post-attack reveal could be too late and did not establish the printed pre-damage trigger. It now reveals before damage and stores a generation-bound discard for the completed exchange. Damage still occurs before the attacker is discarded. A saved accepted effect survives the host leaving during the intervening response window. R1, Contingency Cards, says to reveal when the trigger occurs and then carry out the instructions.
- **Mark policy:** Double-cross wrote a token directly, bypassing mark acquisition prohibitions. Its options now use `markGainAllowed` and `markCompatible`; its deferred grant uses the shared `addMark` operation and retains the original actor/source. Minister Durano cannot choose Strife, a prohibition restored before the actual grant still prevents it, and Sinclair Reborn retains his first-new-mark bonus. R2:p33:e3 fixes the mark after the exchange, so choosing Strife does not modify that exchange.
- **Historical support:** the original check required a live support commitment, losing an otherwise valid support earlier this turn after withdrawal. `noteParticipationHistory` records the public `supported` fact for the participant entry and turn, including readying and changes of side. `doubleCrossLegal` checks that history in the same conflict against a currently controlled in-play character of the same generation. Opposition alone, an earlier turn, and a later entry do not qualify. Live support remains usable for legacy states without the new fact. Public-world export/reconstruction preserves the role fact.
- **Saved attack choices:** the private hand discard and public mark choice now carry the attack history id, conflict, both instance ids and generations. Answers cannot cross into a different attack. Mark choices also revalidate the live attacker and target before proceeding. Private hand-card entry/key checks remain in place, and an invalid command changes only its normal deduplication receipt.

The sampled character is now the actual host or attacker in a completed native reveal. Probes assert hand quantity, post-exchange discard, halved damage and the acquired mark rather than stopping at placement. They retain the sampled printing’s defenses; Double-cross quotes the existing resistance policy for that printing while the unarmored core fixture independently checks `ceil(return damage / 2)`. Property probes change and replay the same engine from a prior snapshot, serialize each required choice including discard ordering, compare both recipient views and check invariants.

Regression file: `packages/rules-fixtures/src/attack-reveal-regressions.test.ts`. The 17 tests cover the fixed boundaries, meaningful illegal neighbors, and fixed positive specimens of all three interaction probes.

## Earlier implementation validation

Focused batch: 53 passed, 0 failed, in 11.0s. Report: `.test-results/2026-11-11T12-30-41-298Z-batch-70924/summary.json`. That run includes the native tests, the MatchSession mark choice, and the five matrix layers for these three printings.

Full gate: typecheck passed in 27.4s. Deck library: 6 passed. Vitest: 35,986 passed, 6 failed, 35,992 total, in 509.7s. Wall time 537.7s. Report: `.test-results/2026-11-11T12-31-15-949Z-full-62128/summary.json`. The six failures are the existing table-preview suite: preview-status isolation and five table-touch tests, including `freezeWorldMatrix is not a function` in `showChoiceSubmission`. The attack-reveal files passed in that same run. The full gate is not green.

Triage after enablement: 1277 enabled, 439 blocked, 13 overlay-linked, 1729 owner. Generated 2026-11-11T12:30:20.080Z.

## Review validation

Focused gate: **94 passed, 0 failed**, including the 17 new regressions, existing card/client tests, shared discard and participation tests, and all five matrix layers for these printings. Report: `.b5-experiments/attack-reveal-review-20261111/validation/.test-results/2026-11-11T13-18-41-959Z-batch-60100/summary.json`.

Focused mutations: `.b5-experiments/attack-reveal-review-20261111/validation/.test-results/attack-reveal-mutations-1794403318864/summary.json`. Suppressing each subject effect makes its actual type-interaction specimen fail on the final hand count, discard or damage. Rejecting a known-legal reveal makes all three fail on the native command. A separate late-Judgement mutation fails the pre-damage assertion. Mutant source, reports and hashes are retained, and exact original source restoration was verified before the final gate.

Final full snapshot gate: typecheck passed; deck-library **6 passed**; Vitest **36003 passed, 6 failed, 36009 total**. Every card-matrix shard and all new regressions passed. Report: `.b5-experiments/attack-reveal-review-20261111/validation/.test-results/2026-11-11T13-28-28-013Z-full-88728/summary.json`.

The six failures match the earlier full baseline by file, exact test name, and first error line: one preview-status-isolation test and five table-touch tests. **This full snapshot gate remains red because of those baseline UI failures.** Unrelated replay UI edits arrived in the working tree after workspace creation; they were preserved and are outside this full run's source snapshot. The separate combined-source integration result is recorded below.

Triage and backlog were regenerated: 1277 enabled, 439 blocked, 13 overlay-linked, 1729 owner. Existing inventory JSON files match regenerated data apart from timestamps. `validation-workspace.json`, `candidate-files.json`, `root-source-audit.json`, `generated-equivalence.json`, `baseline-failures.json`, and `integrated-files.json` retain dependency/source provenance and integration evidence. The API file's original line endings were restored with normalized source equality checked against the tested candidate.

## Combined-source integration

A fresh editable workspace captured the concurrent replay UI and rulings-test edits plus the reviewed card source. Typecheck passed. The focused combined run passed **154 of 155 tests**; its only failure was a missing local Engine rulebook input in that workspace. After adding the required R1/RE Markdown inputs with hashes verified against the original review manifest, the isolated rulings rerun passed **1 of 1**. All **155 selected checks** are therefore passing across the retained run and rerun; no code or assertion was changed to repair the input omission. All six UI cases from the initial full snapshot passed with the concurrent UI edits.

Combined report: `.b5-experiments/attack-reveal-integration-20261111/validation/.test-results/2026-11-11T13-47-42-563Z-batch-19584/summary.json`. Rulings rerun and input hashes: `.b5-experiments/attack-reveal-integration-20261111/validation/.test-results/rulings-input-rerun-1794405055687/summary.json`. `integration-source-overrides.json` records the exact source overlay; `integration-validation.json` records the commands and outcomes. This is focused integration evidence, not a second unfiltered full-suite run. Concurrent edits were preserved and were not authored by this card review.
