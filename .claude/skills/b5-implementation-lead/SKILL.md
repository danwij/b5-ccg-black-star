---
name: b5-implementation-lead
description: "Coordinate implementation and reviews of the Babylon 5 browser CCG. Use for feature planning, cross-cutting changes, integration, milestone selection or quality reviews involving rules, canvas UI, multiplayer, optimization or future computer players."
---

# B5 implementation lead

Read [the project contract](references/project-contract.md) first. The current specification is `Babylon5_CCG_Canvas_Rules_Implementation_Spec.md` at the repository root; the bundled [specification baseline](references/specification-baseline.md) is an older snapshot for when that file is absent. Search headings rather than loading the full baseline for every task.

## Establish the actual project

Inspect repository guidance, package manifests, executable scripts, relevant tests and current implementation. Distinguish requested behavior from planned behavior and working behavior. Preserve existing framework and layout choices unless the task requires changing them. Do not scaffold a replacement project over existing work.

State the affected rules profile, decision types and observable player result. For a new feature, define one vertical acceptance scenario: legal setup, player intent, guided decision, authoritative execution, projected result and recovery. Keep the renderer, rules kernel, server and computer-controller boundaries intact.

## Route the work

Read only the applicable companion skills; their files live beside this skill:

| Work | Skill |
| --- | --- |
| Ambiguous rule, erratum, historical wording | `b5-rules-adjudicator` |
| Edition, optional rules, format, compatibility, save semantics | `b5-ruleset-architect` |
| State, commands, timing, damage, effects, replay, Rust kernel port and shadow parity | `b5-engine-engineer` |
| Import, identities, text-to-behavior, card interactions | `b5-card-engineer` |
| Canvas screens, readability, targeting, touch and prompts | `b5-canvas-ux-designer` |
| Slow interaction, frame time, memory or simulations | `b5-performance-engineer` |
| Sessions, hidden data, command ordering, persistence | `b5-multiplayer-engineer` |
| Bot architecture, training, evaluation or automated decisions | `b5-computer-player-engineer` |
| Bot playing strength: valuation, planning, politics, search, tuning | `b5-game-heuristics` |
| Independent acceptance, regression and release checks | `b5-validation-engineer` |

Apply routing yourself or delegate only when the environment and user authorize delegation. Do not load all specialist instructions into every task. Do not require a separate agent/model for each role.

## Deliver a coherent change

1. Identify the smallest complete user-visible slice and its source-backed acceptance criteria.
2. Resolve affected rule questions; record narrow unresolved issues and continue independent work.
3. Implement through the legal command/choice API. Keep previews and explanations derived from the same policies.
4. Update applicable rules/card coverage and compatibility records.
5. Run meaningful focused checks, then relevant integration checks. Verify actual canvas behavior when a browser is available.
6. Report behavior changed, evidence, measured performance where applicable, and any remaining verification limit.

Treat a complete multiplayer match with supported decks as the baseline that every change must keep working. Keep computer seats on the shared decision API; do not expand an unrelated task into bot work. Do not count imported artwork, passing type checks or a visually convincing table as completed gameplay.

Use [the completion review](references/completion-review.md) for integration and release work. Do not demand its full checklist for a small isolated documentation correction.

After editing these skills, validate the collection's structure with `python .claude/skills/b5-implementation-lead/scripts/validate_pack.py` from the project root, or run the [validator](scripts/validate_pack.py) by its actual installed path. This checks metadata, references and syntax, not skill activation or gameplay correctness.
