---
description: Required tests and honesty gates when implementing or enabling card mechanics.
---

# Card implementation tests

**Since the TypeScript engine was frozen (2026-12-16):** implement in `crates/b5-kernel` only. For a new or changed card, "matrix" and "fixture" below mean hand-written case files that Rust runs, modelled on the existing ones in `packages/rules-fixtures/cases` (`matrix/` for the five layers). The requirements on what they must prove are unchanged; the TypeScript matrix and probes are not extended. See "Rules engine" in `AGENTS.md`.

When implementing or enabling any card mechanic:

1. **Do not enable** a card whose text is only partly implemented (no silent no-ops).
2. **Derive behavior from R1 / reviewed decisions**, not from convenient house rules. Prefer plugging into existing attack, damage, participation, and economy pipelines.
3. **Every enabled owner card must pass the five-layer matrix** in `packages/rules-fixtures/src/card-matrix/` (core, mechanism, spot, type-interaction, property). See `docs/card-testing.md`.
4. **Type interactions sample:** if the behavior targets or modifies another card type, `interactionTypesFor` must list that type so the matrix runs the subject against a **stratified sample** of enabled printings of that type (default 5; full sweep only via `B5_MATRIX_FULL_TYPE_SWEEP=1`). Extend `probeMechanism` / `probeTypeInteraction` when adding a new EffectOp family.
5. **Add discriminating fixtures before calling coverage `enabled`:**
   - Normal legal use (command/choice path, not only helper unit asserts).
   - Nearest illegal use (wrong target, timing, or cost).
   - Named pairwise / composition cases in combat fixtures when a ruling or pipeline stack needs a sharper oracle than the type sample (Strife, leadership, armor, aftermath participation, etc.).
6. Prefer shared mechanism hooks over per-card bespoke logic. Tag tests with card id / behavior id / rule locator where practical. Assert outcomes (damage, zones, legality options, marks), not only that a function was called.
7. After triage/enablement changes, regenerate the owner pool **and** the blocked-card inventory (`npm run triage:cards`). Keep `docs/blocked-cards.md` / `docs/generated/blocked-cards.md` accurate.
8. Update `docs/card-mechanics.md` when you add a new shared combat or economy hook.

For affected mechanisms, also apply the completion requirements in `docs/card-testing.md`: identify shared engine paths and narrowly scoped exceptions; preserve grants and entry generations across choices; bind ongoing effects to their actions and granting events; record actual deltas and specific lifetimes for reversal. Matrix probes must use independent expectations, exercise the actual sampled peer, complete legal paths with final effect/cost assertions, and mutate/replay the same engine for property evidence. Validate new or substantially rewritten probe families with focused effect-suppression and known-legal-rejection mutations in an editable workspace, restoring the source before the final gate. Worked cases are in `docs/card-implementation-examples.md`.

Validation intent matches the `b5-card-engineer` and `b5-validation-engineer` skills (`.claude/skills/`): discriminating tests, source-backed oracles, no weakening asserts to green a fixture.
