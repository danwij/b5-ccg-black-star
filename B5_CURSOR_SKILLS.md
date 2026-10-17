# Babylon 5 CCG: Cursor skills package

Version 1.0 - 16 October 2026

This package gives Cursor ten focused implementation/review skills for your browser CCG, a short project rule, the current specification baseline, references, and two small validation utilities. It contains development instructions, not an implemented game or a trained computer opponent.

## Install into your project

1. Extract this archive into a temporary directory.
2. Copy its `.cursor` directory into the root of your Babylon 5 project, merging folders. Show hidden files if your file manager hides `.cursor`.
3. Preserve existing project rules and skills. These files use the `b5-` prefix; review any existing files with exactly the same names before replacing them.
4. Open or reload the project in Cursor. In Agent chat, type `/` and search for a skill name such as `b5-implementation-lead`. Verify the skill appears in your installed Cursor version.

The resulting paths should include `.cursor/skills/b5-implementation-lead/SKILL.md` and `.cursor/rules/b5-project-contract.mdc`. Do not install another duplicate copy in `.agents/skills` or a global directory; one project copy is sufficient.

Cursor discovers project skills from `.cursor/skills`, uses each skill's description to decide relevance, and supports selecting a skill from `/` in Agent chat. The included `.mdc` rule supplies short persistent requirements and routing. Detailed skills/references are read on demand rather than all at once.

## Skills

| Skill | Responsibility |
| --- | --- |
| `b5-implementation-lead` | Coordinate a complete feature across rules, UI, server and tests |
| `b5-rules-adjudicator` | Resolve effective wording, errata and dated rulings; record unresolved issues |
| `b5-ruleset-architect` | Selectable coherent editions/formats, compatibility and old-save semantics |
| `b5-engine-engineer` | Deterministic command/effect execution, timing, damage and continuations |
| `b5-card-engineer` | Supplied-card import, identity, behavior and interaction coverage |
| `b5-canvas-ux-designer` | Polished readable canvas UI, legal targets and guided strategic choices |
| `b5-performance-engineer` | Measured renderer/engine/network/bot optimization and bounded memory |
| `b5-multiplayer-engineer` | Authority, private observations, retries, persistence and reconnect |
| `b5-computer-player-engineer` | Later fair-information opponents, complete decision coverage and evaluation |
| `b5-validation-engineer` | Independent rule oracles, counterexamples, regression and acceptance evidence |

Start with the lead for a cross-cutting feature. Invoke a specialist for a narrow task. These are roles available to one coding agent; they do not require ten simultaneous agents or a particular paid model.

## Suggested first prompt

```text
Use the b5-implementation-lead skill. Inspect this repository and the bundled
specification baseline. Identify what is implemented, which rules decisions remain
unresolved, and the smallest complete playable milestone. Preserve existing work.
Implement that milestone through a deterministic rules engine, guided canvas
interaction and source-linked tests. Keep rulesets modular and future computer
seats on the same private observation/legal-choice API. Do not claim unimplemented
cards are supported, and do not invent unresolved historical rulings.
```

For focused work, use prompts such as:

- `Use b5-rules-adjudicator to establish the rule and counterexample before changing this modifier interaction.`
- `Use b5-canvas-ux-designer to make sponsorship and targeting clear on desktop and phone without manual bookkeeping.`
- `Use b5-performance-engineer to reproduce this late-game slowdown, measure its cause and verify an improvement.`
- `Use b5-computer-player-engineer to implement the seat-controller boundary and scripted smoke player; leave stronger strategy for later.`
- `Use b5-validation-engineer to check the claimed supported card pool and find regressions in this change.`

## Specification and historical sources

The specification snapshot is included at `.cursor/skills/b5-implementation-lead/references/specification-baseline.md`. Prefer a newer project-approved specification when you create one. Keep original rules, tournament formats, fan editions and house policies distinct.

The skills deliberately retain the specification's narrow unresolved items until actual evidence resolves them. The package does not distribute the full third-party PDF rulebooks/rulings or your artwork collection; references point to the sources.

## Utilities

Python 3.10 or newer is recommended; no third-party Python packages are required for these utilities. From the project root:

```bash
python3 .cursor/skills/b5-implementation-lead/scripts/validate_pack.py
python3 .cursor/skills/b5-computer-player-engineer/scripts/summarize_results.py results.jsonl
```

On Windows, use `py -3` instead of `python3` if that is how Python is installed.

The first utility checks this collection's names, metadata, syntax and local references. It does not verify Cursor activation or rules correctness. The second validates per-game/seat benchmark records and reports descriptive results while keeping timeouts/aborts separate. Read its module docstring and the evaluation reference for the input schema. It does not test bot fairness or certify strength.

The `agents/openai.yaml` files provide additional metadata for compatible agent tools; Cursor's core skill instructions are the `SKILL.md` files. No hooks, network scripts, credentials or automatic game-code modifications are installed.

## Working standard

Skills guide development; they are not an enforcement boundary. Rules fidelity depends on actual sourced decisions, server validation and executable tests. UI claims require real interaction checks; optimization claims require measurements. Bot legality, completion, hidden-information fairness and playing strength are separate properties.

See `B5_SKILLS_VALIDATION.md` for checks actually performed on this package and their limits. `B5_SKILLS_MANIFEST.json` records the included file hashes and source commit.

Official Cursor references, checked 16 October 2026:

- [Agent Skills](https://cursor.com/docs/skills)
- [Project Rules](https://cursor.com/docs/rules)
