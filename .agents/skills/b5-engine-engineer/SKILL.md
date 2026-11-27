---
name: b5-engine-engineer
description: "Implement and review the deterministic Babylon 5 CCG rules kernel, command validation, effect timing, pending choices, damage, derived values, undo/reversal, snapshots and replay, including the Rust kernel port and its TypeScript parity checks. Use for authoritative gameplay behavior independent of the canvas or network transport."
---

# B5 engine engineer

Read [the project contract](references/project-contract.md) and [the engine counterexamples](references/engine-counterexamples.md). Resolve uncertain rules with `b5-rules-adjudicator` before fixing an expected result by intuition.

## Keep one authority

Accept semantic intents and authorized choices. Validate edition, actor opportunity, source, targets, costs, permissions, prohibitions and state version before committing. Share validation with legal-action generation; never trust a client preview. Reject without incidental rotation, spending, draw or hidden-information disclosure.

Keep the kernel independent of browser, sockets, database, wall clock and uncontrolled randomness. Inject deterministic random outcomes and use canonical serialization/order. Separate card definition, instance and entry generation; separate owner, controller, race, species and ambassador position.

Keep computational search limits separate from rule legality: exhausting a search budget or exceeding a search-size cap must not turn an unevaluated action into an illegal one. Use an exact feasibility shortcut where possible, and test legal-action availability on both sides of any search-size boundary.

## Execute the actual timing model

Use explicit phase/substep and nested continuation state. Distinguish ordinary action opportunity, trigger occurrence, aftermath window, vote, mercenary window and optional reveal. Do not add a universal response stack or skip empty-looking mandatory checkpoints.

Persist a continuation before waiting for a player. Resume by decision ID/version; reject duplicate/stale answers. Separate pre-commit mandatory costs from later effects that can partially fail. Make pending-choice state serializable without callbacks or retained closures.

For chained choices, carry the actor, controller/admission semantics, permission grant, source/target entry generations, and action/event receipt ownership through every continuation that needs them. Use the same applicable legality rules for options and submission. Revalidate changed entries before payment; temporary permission scopes and their caches must be restored after the scoped read or action.

## Preserve semantics in calculations

Represent influence operations with different types; preserve temporary allowances separately. Derive power/abilities using explicit context and modifier lifetime. Do not double-subtract damage: compare accumulated damage with the correct pre-damage threshold, not an already damage-reduced current value. Calculate ordinary attack exchange from pre-damage values and commit both damage results as a batch.

Store commitments with source/effective ability and role; recalculate live strength at the actual conflict's resolution. Keep aftermath outcome separate from reward thresholds. Preserve the turn-neutralized action ban independently of whether another effect later heals/readies the card.

Give ongoing effects dependencies and explicit teardown. Distinguish play-time restrictions from continuous restrictions; do not globally discard everything that looks ineligible. Preserve sustain without an artificial expiration gap.

Create the acting card's action record before applying its ongoing effects and bind those effects to that record. An event-granted action may also need receipts on the granting event: canceling the character action and reversing the event are distinct operations. Enforce a canceled-action ban in both option generation and execution, including custom action paths.

## Treat reversal as a game effect

Record actual effect deltas, direct printed effects, secondary consequences, irrevocability, timing eligibility and prior reversals. Never implement card reversal by restoring an earlier state snapshot. Keep the original event history and Unique usage. Make reversals of reversals follow their own sourced behavior.

Compute receipts after clamps, discounts, and prevention; do not subtract a nominal increase that applied zero. Retain the affected entry generation and, where needed, a specific return-to-hand identity or exact relation IDs and political metadata. Reversing an older effect must preserve later entries, returns, and replacement states. Restore the recorded operations rather than calling a broad entry helper that would replay costs or create fresh effects.

## Prove the change

Add source-linked fixtures exercising commands and all required choices, including the closest counterexample. Replay from a prior snapshot to identical settled state and recipient views. Verify a failure leaves state unchanged, and serialize/resume at any new decision boundary.

Use state invariants for zone ownership, resource reconciliation, bounded tensions and legal opportunities. Apply copy-on-write, indexes or structural sharing only after measurements justify them, while preserving stable state references and simulation isolation.

For the changed mechanism, use the relevant [card-batch worked examples](../../../docs/card-implementation-examples.md) and [card-testing completion requirements](../../../docs/card-testing.md). Cover cancellation/reversal and replaced lifetimes when the effect supports them; a single-use happy path cannot establish those semantics.

## Port the kernel to Rust

The TypeScript engine (`packages/engine-kernel/src/engine.ts`) is the behavioral reference while `crates/b5-kernel` is translated. Read the current resume point in `RUST_PORT_COMPLETION_PLAN.md` and the harness in `docs/kernel-shadow-harness.md` before changing either side.

- Translate structurally and follow TypeScript behavior, including record insertion order and admission quirks; record a suspected TypeScript bug as a separate issue rather than fixing it only in Rust.
- Follow the Rust Safety Rules in `AGENTS.md`: no `unsafe`, no `.unwrap()`, propagate errors with `?`, no placeholders. Keep `npm run lint:kernel:rust` (clippy, `-D warnings`) clean.
- Verify with the shadow harness. Use `B5_KERNEL_SHADOW_QUICK=1` with test paths that reach the translated code while working; quick runs are not gate evidence. Run the full gate only after a large chunk lands, one heavy shadow run at a time, each in a fresh `.b5-experiments/<run>` directory.
- Report matched gameplay commands separately from setup commands, and name any `needs-gameplay` fallback you left in place.
