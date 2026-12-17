# Heuristic player diagnosis — 31 October 2026

> **Measuring today's player:** the `smoke:computer`, `diagnose:computer`, `profile:computer` and `benchmark:computer` commands below run the frozen TypeScript player, so they cannot show a change to the Rust player. Use `crates/b5-kernel/src/bin/selfplay.rs` to play games and `tools/measure/player-match.mjs` to play two versions against each other.

Scope: instrumentation and diagnosis only. HeuristicAgent 0.1.0 and gameplay rules are unchanged. Both runs use the existing Human diplomacy deck against the passive synthetic Phase-2 Narn opponent. This is not a competitive benchmark.

Follow-up: the conflict-strength mismatch identified below is addressed in policy 0.2.0. See [implementation and validation](computer-player-foundation.md#heuristic-policy). The evidence below retains the original 0.1.0 baseline; remaining unmodeled economic and ability choices have not been fixed by that change.

## Evidence

- Seed 7: 200 total accepted decisions, of which 93 were Human decisions; turn 19; Human influence/power 12/12; no winner and no rejection.
- Seed 11: 120 total accepted decisions, of which 57 were Human decisions; turn 12; Human influence/power 11/12; no winner and no rejection.
- Both stopped at the requested decision limit. The last turns may be incomplete. The reports distinguish this from a finished match.
- Seed 7 has five sampled turns without a new influence or power high, turns 11–15: influence 10, power 11. These are last pre-decision samples within each observed turn, not settled victory checkpoints.

Full evidence: [seed 7](../tools/import/out/computer-diagnostics/seed-7.json) and [seed 11](../tools/import/out/computer-diagnostics/seed-11.json). Decision indices below are zero-based entries in each file's `decisions` array. Artifacts contain the Human seat's private hand, not the opponent's hidden cards.

## Highest-priority finding: resolution totals are mistaken for live strength

The heuristic compares `conflict.support` with `conflict.opposition` to decide whether to keep committing characters. The engine projects those stored fields, but ordinary conflict scoring fills them at resolution (`resolveNextConflict` calls `scoreConflict`). They are not a live participation forecast during the Action Round.

Seed 7, turn 16, decisions 62–67: the player first activates A Rising Power, then supports Affirmation of Power with Frederick Lantz, Human Aide, Jeffrey Sinclair, Julie Musante and Susan Ivanova. Each support decision still sees the stored totals as 0/0 and gives the same "Secure a lead in our conflict" rationale. The resolved conflict later shows 23 support against 0 opposition. Its ready-character power falls from 11 to 10 during commitment, before the conflict reward.

Turn 19 repeats the pattern: decisions 84–90 activate the agenda and commit six characters to Affirmation of Peace while the stored totals still read 0/0. Visible power falls from 15 to 12. The trace therefore demonstrates a mismatch between what the evaluator assumes and what the observation supplies, not merely an unfortunate strategic preference.

Priority for the next implementation step: expose an explicitly named, seat-safe current-strength forecast from the rules engine, or expose sufficient authorized participation data for the planner. Keep it distinct from final resolved totals and hidden-response uncertainty. Then evaluate the marginal benefit of additional support against lost readiness and actual reward thresholds. Do not simply stop at a one-point lead: some conflicts reward larger margins.

## Useful actions have no strategic scoring

The trace records offered choices that the agent passed over with an "Unmodeled" rationale:

- Seed 7: Susan Ivanova's ability-assistance and sponsorship-discount options were each ignored at 10 pass opportunities; Mars Colony activation at seven. The latter can boost Diplomacy while sustained.
- Seed 7: Diplomatic Corps sponsorship was offered once at a pass opportunity. Its reusable Diplomacy boost is outside the current sponsorship scoring, which has no group branch.
- Debt of Gratitude was offered and declined once in seed 7 and three times in seed 11. Its promotion discount is unmodeled; this is a resource-efficiency candidate, not proof the discount would have produced a win.
- Seed 11: zero-influence Popular Support was offered at nine pass opportunities. It grants temporary Diplomacy, but targeted events fall through the policy's event scoring. Its actual value depends on conflict participation or the agenda's ready-Diplomacy power threshold.

These are verified omissions from the evaluator. Not every offered action is beneficial at every occurrence, and none is independently certified here as a forced winning move.

## Development stalls after the build ceiling

Seed 7 grows to 10 influence by turn 7, then remains there through turn 15. It has 10–13 cards in hand across much of that interval. The policy stops extra purchases when hand size reaches eight, regardless of whether that hand contains usable progression cards. It discards only certain duplicates and has no plan for turning an unproductive hand into a victory route.

This is a plausible secondary bottleneck supported by the trace and the policy's conditions. A counterfactual experiment is needed to determine whether different purchases, discards or recruitment would improve the result. Do not treat a large hand as evidence that buying more is always correct.

## What this does and does not establish

The trace identifies a concrete observation-semantics problem and repeated unmodeled opportunities. It does not establish that an immediate forced victory was available or that the player would lose if allowed to continue. No exhaustive alternative-action search was performed. Normal safe declines also count as fallback decisions, so the raw fallback count is not a mistake rate.

Recommended next change: correct the live-strength assumption first, then add readiness-aware support and scoring for the recurring economic/ability opportunities above. Repeat these exact seeds and add held-out seeds after the tactical changes; compare both outcomes and the recorded reasons.

## Reproduce

`npm run diagnose:computer -- 7 200`

`npm run diagnose:computer -- 11 120`

An optional fourth argument specifies the JSON output path. Each report includes the seed, policy version, rules manifest, Git HEAD, hashes of key runtime files, actual selected options, their scores/reasons, ranked alternatives, accepted/rejected status, visible position samples and a descriptive stall summary. The diagnostic wrapper returns the policy's original command unchanged.

Four diagnostic tests pass, including seeded traced-versus-untraced equivalence, accepted/rejected accounting and turn-based stall detection. TypeScript checking passes. No strategy changes are included in this step.
