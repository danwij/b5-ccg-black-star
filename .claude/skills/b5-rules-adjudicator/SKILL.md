---
name: b5-rules-adjudicator
description: "Resolve Babylon 5 CCG rules, card wording, errata and conflicting rulings with dated sources. Use before changing turn timing, costs, abilities, participation, damage, replacement, victory or faction rules, or when a test expectation could be a house interpretation."
---

# B5 rules adjudicator

Read [the project contract](references/project-contract.md), then [the evidence procedure](references/evidence-procedure.md). Locate the selected edition's source index and existing decision records before interpreting a card.

## Establish the exact question

Capture the ruleset/version, format, effective card definitions and printings, complete relevant state, previous actions and the player's current opportunity. Separate costs, play requirements, effects, continuous requirements and consequences. Ask what decision needs a ruling; do not answer a vaguely similar card interaction from memory.

For every rule, run the full evidence stack in [evidence-procedure.md](references/evidence-procedure.md): implementation-spec section → clarifications/decisions → local R1 [`rule_books/1. B5r13.md`](../../../../../rule_books/1.%20B5r13.md) → local RE [`rule_books/2. Enginechanges.md`](../../../../../rule_books/2.%20Enginechanges.md) (scoped by profile) → R2 → R3 → R4 index only. Read the actual source passage, not a search snippet. Prefer in-repo rule_books over external mirrors. Distinguish published-card errata from Engine functional changes. Do not ask the owner until that stack still leaves a narrow unresolved conflict.

## Adjudicate without inventing a game

Use the chosen edition's own precedence. Resolve explicit card errata first and specific applicable exceptions with their scope intact. Preserve explicit prohibitions and protected ambassador rules. Do not assume the most convenient formula or a familiar Magic/other-CCG timing system applies.

Check especially: undefined cost versus zero; ordinary gain versus protected building; current versus printed ability; conversion versus alternate-ability permission; support strength versus participation; neutralization versus blanking; replacement versus discard; main deck versus Crusade pile; initiator victory versus helpers; mandatory versus optional choices.

Record the result with source title, publication date, page/entry locator, exact affected definitions, interpretation, reasoning, confidence and counterexample tests. Keep a short supporting quotation only where needed and lawful. Do not mirror an entire third-party corpus into project documentation by default.

If evidence remains incompatible, mark the narrow interaction unresolved. Disable affected automated coverage or offer an explicitly named reviewed house policy. Continue implementing unrelated verified rules. Do not resolve uncertainty by silently modifying production code or the test oracle.

## Convert a ruling into executable behavior

Describe the policy operation, triggering boundary, chooser, target checks, value evaluation time, duration, teardown and reversibility. Specify what remains unchanged when a target leaves or the source is removed only where relevant to that ruling.

Add a normal case, the nearest illegal case, and a distinguishing counterexample against the rejected interpretation. Put assertions on outcomes and relevant event history, not only helper function outputs. Link them to the decision ID and frozen rules manifest.

Use [the decision template](references/decision-template.json) as a starting schema. Replace example tokens and validate against the repository's actual schema; this template is not an executable game fixture. Do not publish a resolved flag until evidence and behavior agree.
