---
name: b5-card-engineer
description: "Import, normalize and implement Babylon 5 CCG cards using the supplied text and artwork. Use for errata overlays, personality identity, printed traits/marks, card effects, scripting, interaction coverage and enabling cards in enforced rulesets."
---

# B5 card engineer

Read [the project contract](references/project-contract.md), [the behavior worksheet](references/behavior-worksheet.md) and any applicable source decision. Use the owner's existing text/artwork. Do not replace it with a web scrape unless requested.

## Preserve identity and provenance

Keep raw printing text/assets immutable and build a normalized effective layer. Preserve boldface traits, racial/type restrictions, printed marks, abilities and an absent printed cost distinctly. Map printing identity, gameplay card identity and personality explicitly. Do not deduplicate same-name racial fleets or assume each Zathras shares a personality.

Apply errata idempotently with expected source text/hash checks. Record original and effective wording by edition. Reject ambiguous patches for review rather than modifying the nearest matching text. Do not infer rules from flavor text or a card-image caption.

## Compile behavior, not prose

Decompose the effective card into entry method, timing, costs, requirements, targets, choices, passive/activated/triggered/replacement effects, dynamic versus fixed-at-play quantities, duration, teardown and permitted reversals. Use trusted typed primitives; write reviewed bespoke behavior where necessary. Never eval imported card text.

Before adding bespoke behavior, record the existing engine helpers for the mechanisms this card changes: entry/zone checks, mark acquisition and retention, payment/discount policy, ability permissions, targeting, political tension, or action/reversal receipts. Use those helpers; extend a shared helper with distinguishing tests when it cannot express the sourced rule. Do not substitute a short ability list, a raw race comparison, or an ordinary sponsorship quote for the applicable mechanism.

For a permission exception, name the exact gates it overrides and the restrictions it preserves. Test both the newly legal use and a neighboring prohibition that must still apply. For kernel timing, continuations, or effect lifetime changes, apply `b5-engine-engineer`; resolve uncertain wording with `b5-rules-adjudicator`.

Keep `sponsor`, `put into play`, `return to play`, `replace` and `promote` separate. Do not attach a card to a cardless generated conflict without permission. Do not copy all marks/attachments/tokens on replacement or rerun on-entry triggers when merely transferring an attachment.

Use typed target/permission descriptors. Preserve the distinction between supplying strength and creating a participant, and between being a participant, supporter, attacker and leader. Implement triggered and optional effects at their real boundary, including other players' actions and outside the Action Round.

## Validate interactions

Follow the always-on project rule `.cursor/rules/b5-card-implementation-tests.mdc` and [docs/card-testing.md](../../../docs/card-testing.md). Cover normal use, an illegal use, each applicable erratum, source leaving, target leaving, neutralization/blanking where relevant, and a paired interaction that distinguishes an easy misreading. Reuse mechanism tests rather than testing every possible card pair. Add pairwise cases named by rulings and dependency analysis. Keep [docs/blocked-cards.md](../../../docs/blocked-cards.md) / generated inventory current via `npm run triage:cards`.

Use the applicable [worked card-batch counterexamples](../../../docs/card-implementation-examples.md) when changing entry/payment rules, participation grants, ongoing actions, reversals, political endpoints, or matrix probes. These examples identify failure modes and independent assertions; they do not establish new rules or require unrelated cases for every printing.

Link behavior, edition, source decisions and passing fixtures in the coverage record. Enable only cards whose needed mechanisms and choices work end to end. Imported/normalized/implemented/reviewed/tested/enabled are distinct states. An unsupported effect must fail deck readiness; silently doing nothing is forbidden.

Keep effect descriptions usable by the canvas and bots through the same semantic API. A different rules edition may require a behavior override even for the same image. Report exact cards/printings/rulesets enabled and any narrower unresolved interaction.
