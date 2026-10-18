# Validation procedure

## Establish an independent expected result

Read the actual applicable rule or reviewed decision, then write a small state/command sequence that distinguishes it from a plausible wrong implementation. Do not copy a helper's current output into an expected snapshot and call it rule verification.

For a fixed bug, demonstrate the fixture fails on the old implementation where feasible. If historical evidence is ambiguous, record the uncertainty instead of mutating the source profile to fit a test.

## Layer the evidence

| Layer | Evidence |
| --- | --- |
| Rule kernel | Deterministic commands, outcomes, paid costs, event history |
| Continuations | Serialize/restart before and after required choices |
| Content | Effective wording/identity, mechanism dependencies and per-card coverage |
| Rules packages | Distinguishing behavior, composition rejection, old-save semantics |
| Transport | Authorization, version/idempotency, private projection and reconnect |
| Canvas | Real hit/focus/target/choice flow and visual inspection |
| Performance | Repeated comparable workloads, tails/memory and semantic equivalence |
| Bot | Complete decision coverage, allowed observations, budgets, outcome distribution |

## Randomized testing

Generate only legal sequences through the same decision API. Check invariants and replay after every prefix. Shrink failures and retain exact private random outcomes. Include unusual source departure, modifier expiry, interrupted windows and ruleset overrides. Passing random games with a narrow pool does not imply every imported card works.

## Finding format

State severity, concrete trigger, selected ruleset/card IDs, expected versus actual, source/decision locator, minimal reproduction and practical impact. Mark browser/device limits and inspected-only claims explicitly. Keep unrelated style suggestions separate from correctness defects.
