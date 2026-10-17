# Babylon 5 project contract

Read only the repository specification sections needed for the task. Prefer a newer project-approved specification over this package's baseline, while preserving explicit user requirements. A project specification is an implementation plan, not proof a disputed historical ruling is official.

## Product requirements

- Build the original Babylon 5 CCG as an automatically adjudicated browser game, with separately selectable future rulesets.
- Render every app-owned visible screen in canvas. Permit minimal invisible browser input/accessibility bridges; keep browser-owned dialogs native.
- Make player interaction easy: legal actions/targets, transparent cost previews and readable effective card text. Automate mandatory consequences and bookkeeping; preserve meaningful choices and optional effects.
- Use the supplied card text and graphics. Separate raw printing, effective text, identities and executable behavior.
- Keep the deterministic rules kernel separate from rendering, transport and persistence. Run one server authority and reveal only each seat's authorized information.
- Freeze a coherent edition/format/modules/card-pool manifest per match. Reject incompatible composition; retain save/replay behavior.
- Make computer-controlled players a later feature through the same seat observation and legal decision API. Never grant them actual secret hands/deck order for convenience.

## Locate the current specification

Search repository Markdown titles/filenames for `Babylon 5`, `Canvas Browser Game Specification`, `ruleset`, `DecisionAgent`, and `D01`. The distributed baseline is `b5-implementation-lead/references/specification-baseline.md`; a project-level copy may live under `docs/b5/`. Do not assume a monorepo structure already exists. Read current source/tests before changing it.

Useful baseline sections: 2 sources/authority; 4-10 rules; 11 modularity; 12 engine; 13 canvas; 14 multiplayer; 15 card coverage; 16 clarifications; 17 tests; 18 guided interaction/bots; 19 milestones.

## Evidence and status

For each rule, check the implementation-spec section, clarifications/decisions, local `rule_books/1. B5r13.md` (R1) and `rule_books/2. Enginechanges.md` (RE, profile-scoped), then R2/R3 mirrors. Keep Engine functional changes, Nexus, proposed errata and house policies distinct from `published-original-v1`. Compilation date is not the date of every included ruling. Preserve unresolved decisions D01-D08 from the baseline until the repository records actual evidence resolving them; do not assume they are permanently unresolved either.

Imported is not implemented; implemented is not reviewed/tested/enabled. Disable only the affected unsupported card/mechanism in enforced pools and disclose it. Never silently implement an unsupported effect as a no-op.

## Working practice

Make bounded changes, use existing package versions/conventions, and run behavior-relevant checks. Do not invent absent commands, benchmark numbers, browser tests or source citations. Explain verification limits. These skills guide the agent; enforcement comes from executable validation, tests and server boundaries.
