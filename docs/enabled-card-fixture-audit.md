# Enabled-card fixture audit — 15 November 2026

Profile: `published-original-v1`. The inventory includes all 1,472 enabled published/owner definitions: 1,459 owner printings and 13 published seed definitions. Synthetic `fixture.*` cards are test infrastructure. The 43 definitions without behavior programs contain body statistics, identity, and printed traits.

## Reproducible inventory

`npm run audit:fixtures` writes [the per-printing inventory](generated/enabled-card-fixture-inventory.json). Each entry records effective text, clarification IDs, all behavior field paths, mechanism keys, declared interaction types, and fixture source locations. Source hashes bind the inventory to the rules and fixtures inspected. The inventory test requires every enabled behavior program to resolve and have an explicit reference in a source containing assertions.

**A source reference is a review locator, not proof that every clause is exercised.** Registration, imported printing counts, and the inventory's `fixture-source-linked` classification do not certify native command coverage, every lifetime boundary, or all card pairings. Sampled type interactions remain sampled; the normal full gate runs the existing five-layer matrix without a subject filter.

The initial owner-pool reference audit identified 19 behavior-bearing printings without an explicit card/name/behavior reference outside matrix dispatch. Including published seed definitions additionally identified Non-Aligned Aide and Non-Aligned Captain. Shared mechanisms can cover a printing without naming it; these were therefore reviewed as candidates rather than automatically declared unimplemented.

## Added evidence

`enabled-card-audit.test.ts`, the `audit-*-fixtures.ts` helpers, and matrix dispatch cover 31 owner printings with independent printed-text expectations. Scenarios include native protection grants and attack damage, wrong target types, exact influence payments, incoming and outgoing attack restrictions, ability filters, turn-end expiry, source departure, alternate participation, signed political endpoints, Ready healing, participant marks, conditional fleet strength, location-loss aftermaths, native conflict declaration/results, Stealth Technology, Spin Doctors, and Picket Duty. Picket Duty resumes its reveal window after serialization. Secrets of Success resumes target selection and individual ballots, checks strict-majority/tied votes, and checks hidden-hand projection after success.

`published-seed-audit.test.ts` covers all seed definitions' command replay and adds native legal/illegal scenarios for Aide and Captain. Aide's support is rescored after payment without manufacturing participation; the participation prohibition remains effective. Interference cancels the support while retaining the printed payment and repeat ban. A restored target choice rechecks source blanking before payment. Captain selects the top matching fleet from the owner's explicit discard order, including an order different from instance creation order.

The pool-wide audit families exercise:

- Abilities of every enabled behavior-bearing character/fleet while blanked, in idle/support/opposition contexts.
- A native attack exchange against every blankable enabled behavior-bearing character/fleet, preserving printed characteristics in the reference scenario.
- Live ability and combat contributions from blanked character/fleet attachments. Reference scenarios distinguish host-grant icons from additional placed marks.
- Menu omission and side-effect-free rejection of blanked ordinary activations across enabled definitions.
- Rejection of ordinary activated abilities from hand, deck, discard, and removed zones. Discard-recovery and special entry commands remain distinct.
- Actual same-engine pass/replay for every matrix subject and every published seed, including changed opportunity, state, and both recipient views. Existing mechanism/property fixtures remain registered.

The explicit fixtures supplement the existing shared mechanism, named interaction, rules-package, transport, and client fixtures. The audit does not replace those independent oracles with a behavior-derived expected legality result.

## Defects exposed by the fixtures

The retained failing checkpoints demonstrate these issues before correction:

- Minister Verano's incoming attack prohibition ignored text blanking.
- The five `fleet.militaryWhile` printings retained their conditional Military while blanked. Force Omega also retained resistance from attached enhancements while its own text was blanked.
- Brakiri Cruisers retained intrinsic damage halving while blanked. Genius Loci still damaged joining participants while blanked.
- Body Armor, Modern Refit, Stealth Technology, and Tip-Top Shape retained live protection while the granting attachment was blanked. Protests continued zeroing the host's highest ability while blanked.
- Legacy activation-menu paths advertised blanked abilities. Ordinary activation entry, choice, and completion now apply the shared blanking policy.
- Non-Aligned Aide's support was a transient score mutation erased by rescoring, and its participation requirement was missing. The support now uses the existing action-bound `conflictStrength` receipt path; `requireCanParticipate` uses ordinary participation legality without creating a participant or waiving restrictions.
- Non-Aligned Captain selected by instance insertion order. It now uses the shared top-to-bottom discard ledger.

Rules oracles are the supplied effective printings/errata overlays and the selected profile's existing decisions. Shared blanking and lifetime checks use R1 v1.3b “Bonuses and Blanking”; attack, action, participation, aftermath, payment, and discard boundaries use their corresponding R1 sections. No Engine-edition functional changes are introduced.

## Validation evidence

Work and mutation checks use the editable workspace created with `npm run experiment:workspace` at `.b5-experiments/enabled-card-fixture-audit-20261115-retry/validation`. The initial failed link-creation attempt is retained separately. Shared dependency content remains in `.b5-runtime-store`; no frozen source or dependency tree was edited.

The final gate uses `.b5-experiments/enabled-card-fixture-audit-20261115-final/validation`, created with `--assets` because the unfiltered catalog tests read the supplied artwork mappings. Candidate files are transferred individually with their hashes recorded; prior results are preserved.

Focused JSON reports and the failing pre-fix checkpoints are retained under the validation workspace's `.test-results/`. `tools/testing/card-fixture-mutations.mjs` requires an editable validation workspace, runs sequentially, records exact mutations and candidate hashes, verifies intended assertion failures, restores the original source after every mutation, and reruns the unmodified focused baseline. Run its normal mode for native effect families and `--boundaries` for the pool-wide boundary probes. Its summaries distinguish detected assertion failures from collection/import failures.

The retained mutation index records 37 distinct detected faults: 30 native-family checks and seven boundary checks. Two partial boundary harness runs stopped on newline-anchor matching before the next mutation; their completed checks and source hashes are retained. The remaining cases ran in a fresh results directory. All retained candidate kernel hashes match the restored source, and the completed runs' restored baselines pass.

The unfiltered gate, `npm run test:validate -- --workers 4`, passed TypeScript and all seven deck-library tests. Its Vitest run passed 43,307 of 43,319 checks across 802 files, including all eight matrix shards (25,950 checks) and all 2,162 added checks. The remaining 12 checks failed on sandbox permissions: local HTTP connections returned `EACCES`, and Windows dependency/runtime junction creation returned `EPERM`.

With the candidate source unchanged, all five affected infrastructure files were rerun with local connection and junction access: all 23 checks passed. Thus every check passed across the full run and the targeted permission rerun; the original full-run report remains marked failed and is retained unchanged. This is not represented as a single all-green full-gate invocation.

Final evidence in `.b5-experiments/enabled-card-fixture-audit-20261115-final/validation/.test-results/`:

- `2026-11-15T22-38-45-635Z-full-42332/summary.json` and `vitest.json`: unfiltered gate and original permission failures.
- `permission-rerun-20261115-2253/vitest.json`: passing rerun of all affected files.
- `card-audit-final-validation.json`: reconciled results, unchanged candidate hashes, and the files installed into the main checkout.

After those runs, line endings and terminal blank lines in additions were normalized. `formatting-normalization.json` records before/after hashes and verifies equivalence after removing carriage returns and terminal whitespace. The inventory was regenerated, and TypeScript plus the inventory test passed again (`formatting-verification/vitest.json`). No rule or fixture tokens changed after the full run.

Interactions remain sampled at the normal gate's counterpart level; this audit does not claim exhaustive testing of all card combinations.
