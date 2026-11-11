---
name: b5-validation-engineer
description: "Independently validate Babylon 5 CCG rules, card interactions, modular editions, canvas usability, fairness and multiplayer recovery. Use for regression design, acceptance reviews, replay/property tests, performance evidence and checking implementation claims before release."
---

# B5 validation engineer

Read [the project contract](references/project-contract.md) and [the validation procedure](references/validation-procedure.md). Inspect the actual changed behavior and the selected rules sources. Do not accept implementation-derived expected values as an independent rule oracle.

## Build discriminating tests

For each material rule change, write the intended scenario and a nearby scenario that would fail under a plausible wrong interpretation. Run through semantic commands/choices rather than only internal helpers. Assert outcomes, actual paid costs, trigger/opportunity history, persistent continuations and recipient views where relevant.

Use source-backed examples from the specification's acceptance section as starting points, not proof they were implemented. Tag tests by rule/decision/card ID, profile and source version. If a source is unresolved, do not manufacture a passing oracle; track that coverage as blocked.

For a new or changed mechanism, require a legal use through authoritative commands and all applicable choices; internal helper tests supplement that evidence. Do not disable protection, permissions, or continuations in the only test claiming to cover that path.

Matrix expectations must come from the reviewed rule and printing, not the subject's legality helper. A sampled peer must be the actual target, host, participant, payer, or affected source. A legal-path failure is a test failure; assert the final cost, quantity, zone, and participation outcome as applicable. Property tests must change and replay the same engine they snapshot.

When adding or substantially rewriting a probe family, use focused mutation checks to show that the affected probes fail if the subject effect is suppressed or a known-legal path rejects. Do this in an editable validation workspace, retain the evidence, and verify the original source is restored before the final gate. Do not multiply this check across unchanged printings or rerun the whole suite per mutation. See [card-testing.md](../../../docs/card-testing.md) and the [worked examples](../../../docs/card-implementation-examples.md).

## Exercise boundaries

Check simultaneous damage, dynamic conflict totals, nonparticipant opposition, undefined costs, entry/replacement identities, aftermath roles, severe healing, sustain gaps, reversal history, hidden agendas and simultaneous victory. Test each new choice with serialization/restart before it is called complete.

Use property tests for zone ownership, resource reconciliation, bounded values, valid opportunities, immutable rules manifests and replay equivalence. Use paired hidden states to test projection and bot observation noninterference. Keep private seeds and logs in internal test output, not public bug reports.

For modularity, test each supported preset plus rejected combinations. Prove saved original-edition behavior persists after new package installation. Do not merely assert a configuration field changed.

For bots, exercise every supported choice kind and all legal fallback paths; separate legality, completion, fairness and playing strength. Do not score timeout failures as normal losses without reporting them.

## Verify canvas behavior and performance claims

Exercise input under zoom, device-pixel ratio, rotation, touch cancellation, mobile keyboard, modal focus and reconnect. Inspect real content at desktop and phone sizes. A screenshot proves neither hit testing nor hidden-data filtering; a headless rule test proves neither readability nor usable prompts.

Require reproducible before/after scenarios for optimizations, including distributions, environment and semantic equivalence. Do not broaden an isolated low-risk change into unnecessary exhaustive testing; select checks based on changed behavior and real failure risks.

## Report actionable evidence

Present defects by severity, concrete trigger, expected versus actual result, source locator, minimal reproduction and affected files/areas. Distinguish tested success, inspected-only evidence, unavailable environment and blocked rulings. Do not claim full-card coverage from a count of imported definitions or simulated games using the same few decks.

Use [the release review](references/release-review.md) for milestone acceptance. Fix or explicitly scope remaining failures; never hide a failing check by weakening assertions, disabling cards silently or redefining the selected ruleset.
