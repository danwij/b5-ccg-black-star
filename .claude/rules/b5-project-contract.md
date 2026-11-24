---
description: Core requirements and specialist routing for the Babylon 5 canvas CCG project.
---

Build a browser Babylon 5 CCG with automatically enforced rules and guided strategic choices. Render all app-owned visible UI in canvas; permit invisible native input/accessibility plumbing. Use the owner's card text and graphics.

Keep the rules kernel deterministic and independent of presentation/transport. Run one server authority; send only each seat's authorized information. Freeze compatible edition, format, module and card-semantics versions per match and preserve saved-game behavior.

Derive costs, legal actions/targets, effects and explanations from the selected rules. Automate mandatory bookkeeping; preserve meaningful sponsor/payment/optional choices. Keep future computer seats on the same authorized observation and decision API, without real secret state.

Read the current project specification and relevant tests. Preserve unresolved source questions as narrow documented issues. Do not mix fan rules into original rules silently or call an imported/no-op card implemented.

Before asking the owner about a rules question, consult in order: `Babylon5_CCG_Canvas_Rules_Implementation_Spec.md` (section for the topic); local R1 [`rule_books/1. B5r13.md`](rule_books/1.%20B5r13.md) (body and glossary); local RE [`rule_books/2. Enginechanges.md`](rule_books/2.%20Enginechanges.md) (published-card errata always; expansion/Engine sections only when that profile/module applies); then dated R2 rulings and R3 mirrors; then project clarifications (`packages/rules-original/src/clarifications.ts`) and decisions (`decisions.ts`). Ask only if that chain still leaves a narrow unresolved conflict. Do not import Engine functional changes into `published-original-v1` silently.

For cross-cutting work, use the `b5-implementation-lead` skill (`.claude/skills/b5-implementation-lead/SKILL.md`) and route to the relevant specialist skill. Load only needed references; do not read all ten skills or the full baseline on every task. Verify actual behavior and measured claims; state unavailable checks honestly.
