---
name: b5-engine-engineer
description: "Implement and review the deterministic Babylon 5 CCG rules kernel, command validation, effect timing, pending choices, damage, derived values, undo/reversal, snapshots and replay. Use for authoritative gameplay behavior independent of the canvas or network transport."
---

# B5 engine engineer

Read [the project contract](references/project-contract.md) and [the engine counterexamples](references/engine-counterexamples.md). Resolve uncertain rules with `b5-rules-adjudicator` before fixing an expected result by intuition.

## Keep one authority

Accept semantic intents and authorized choices. Validate edition, actor opportunity, source, targets, costs, permissions, prohibitions and state version before committing. Share validation with legal-action generation; never trust a client preview. Reject without incidental rotation, spending, draw or hidden-information disclosure.

Keep computational search limits separate from rule legality: exhausting a search budget or exceeding a search-size cap must not turn an unevaluated action into an illegal one. Use an exact feasibility shortcut where possible, and test legal-action availability on both sides of any search-size boundary.

Keep the kernel independent of browser, sockets, database, wall clock and uncontrolled randomness. Inject deterministic random outcomes and use canonical serialization/order. Separate card definition, instance and entry generation; separate owner, controller, race, species and ambassador position.

## Execute the actual timing model

Use explicit phase/substep and nested continuation state. Distinguish ordinary action opportunity, trigger occurrence, aftermath window, vote, mercenary window and optional reveal. Do not add a universal response stack or skip empty-looking mandatory checkpoints.

Persist a continuation before waiting for a player. Resume by decision ID/version; reject duplicate/stale answers. Separate pre-commit mandatory costs from later effects that can partially fail. Make pending-choice state serializable without callbacks or retained closures.

## Preserve semantics in calculations

Represent influence operations with different types; preserve temporary allowances separately. Derive power/abilities using explicit context and modifier lifetime. Do not double-subtract damage: compare accumulated damage with the correct pre-damage threshold, not an already damage-reduced current value. Calculate ordinary attack exchange from pre-damage values and commit both damage results as a batch.

Store commitments with source/effective ability and role; recalculate live strength at the actual conflict's resolution. Keep aftermath outcome separate from reward thresholds. Preserve the turn-neutralized action ban independently of whether another effect later heals/readies the card.

Give ongoing effects dependencies and explicit teardown. Distinguish play-time restrictions from continuous restrictions; do not globally discard everything that looks ineligible. Preserve sustain without an artificial expiration gap.

## Treat reversal as a game effect

Record actual effect deltas, direct printed effects, secondary consequences, irrevocability, timing eligibility and prior reversals. Never implement card reversal by restoring an earlier state snapshot. Keep the original event history and Unique usage. Make reversals of reversals follow their own sourced behavior.

## Prove the change

Add source-linked fixtures exercising commands and all required choices, including the closest counterexample. Replay from a prior snapshot to identical settled state and recipient views. Verify a failure leaves state unchanged, and serialize/resume at any new decision boundary.

Use state invariants for zone ownership, resource reconciliation, bounded tensions and legal opportunities. Apply copy-on-write, indexes or structural sharing only after measurements justify them, while preserving stable state references and simulation isolation.
