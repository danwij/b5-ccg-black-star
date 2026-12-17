# Babylon 5 project contract

Read only the repository specification sections needed for the task. Prefer the current project specification over this package's baseline, while preserving explicit user requirements. A project specification is an implementation plan, not proof a disputed historical ruling is official.

## Product requirements

- Build the original Babylon 5 CCG as an automatically adjudicated browser game, with separately selectable future rulesets.
- Render every app-owned visible screen in canvas. Permit minimal invisible browser input/accessibility bridges; keep browser-owned dialogs native.
- Make player interaction easy: legal actions/targets, transparent cost previews and readable effective card text. Automate mandatory consequences and bookkeeping; preserve meaningful choices and optional effects.
- Use the supplied card text and graphics. Separate raw printing, effective text, identities and executable behavior.
- Keep the deterministic rules kernel separate from rendering, transport and persistence. Run one server authority and reveal only each seat's authorized information.
- Freeze a coherent edition/format/modules/card-pool manifest per match. Reject incompatible composition; retain save/replay behavior.
- Run computer-controlled seats through the same seat observation and legal decision API as humans. Never grant them actual secret hands/deck order for convenience.

## Locate the current project

- Specification: `Babylon5_CCG_Canvas_Rules_Implementation_Spec.md` at the repository root. The bundled `b5-implementation-lead/references/specification-baseline.md` is an older snapshot; use it only if the root file is missing.
- Layout: an npm-workspaces monorepo (`apps/*`, `packages/*`, `tools/*`) plus Rust crates: the rules engine `crates/b5-kernel`, the computer player `crates/b5-player` and the server `crates/b5-server`. Read `package.json` scripts, `AGENTS.md`, `.claude/rules/` and the topic's `docs/*.md` before inventing a command.
- Rust port status and verification: `RUST_PORT_COMPLETION_PLAN.md`, `docs/rust-kernel-migration-plan.md`, `docs/kernel-shadow-harness.md`.

Useful specification sections: 2 sources/authority; 4-10 rules; 11 modularity; 12 engine; 13 canvas; 14 multiplayer; 15 card coverage; 16 clarifications; 17 tests; 18 guided interaction/bots; 19 milestones. Search headings rather than loading the whole file.

## Evidence and status

For each rule, check the implementation-spec section, clarifications/decisions (`packages/rules-original/src/clarifications.ts`, `decisions.ts`), local `rule_books/1. B5r13.md` (R1) and `rule_books/2. Enginechanges.md` (RE, profile-scoped), then R2/R3 mirrors. Keep Engine functional changes, Nexus, proposed errata and house policies distinct from `published-original-v1`. Compilation date is not the date of every included ruling. Decisions D01-D08 carry their current status in `decisions.ts`; follow that record and reopen one only on new evidence.

Imported is not implemented; implemented is not reviewed/tested/enabled. Disable only the affected unsupported card/mechanism in enforced pools and disclose it. Never silently implement an unsupported effect as a no-op.

## Working practice

Make bounded changes, use existing package versions/conventions, and run behavior-relevant checks. Follow `AGENTS.md` for Rust safety, match-evaluation profiling and experiment storage. Do not invent absent commands, benchmark numbers, browser tests or source citations. Explain verification limits. These skills guide the agent; enforcement comes from executable validation, tests and server boundaries.
