# Engine counterexamples

Use these to design tests against common plausible mistakes. Resolve expected results against the current selected rules package and source decisions.

| Tempting shortcut | Counterexample |
| --- | --- |
| One influence integer | Applying three influence does not reduce Influence Rating/power; temporary allowance is not transferable rating |
| Compare damage to current ability | Greatest pre-damage ability six with three damage has current ability three but is not neutralized merely for equality there |
| Sequential attack exchange | The second combatant inflicts pre-damage return strength, not strength reduced by the first half of the same simultaneous attack |
| Freeze conflict totals after Action | An earlier aftermath changes a later unresolved participant's strength |
| All added strength creates participants | Automatic opposition can leave a won war conflict uncontested |
| Every participant is attackable | A leader participates without becoming an ordinary attack target solely by leading |
| Every participant supported | A leader or attacker may fail an aftermath's specific supporter requirement |
| A printed missing cost is zero | A cost-inspecting effect cannot apply an undefined amount |
| Neutralization equals blanking | A neutralized character can retain text/marks while contributing zero ordinary abilities |
| Healing removes same-turn restriction | A neutralized-this-turn card still cannot take another ordinary action after unusual healing/readying |
| Removal equals discard | Replacing a Limited personality creates future-entry restrictions a discard may not |
| State snapshot is card reversal | Reversing printed damage does not necessarily reverse secondary neutralization or Unique use |
| Expire all effects before Ready | A legal sustained bonus must not create a gap that neutralizes a fleet |
| Empty-looking phases can be skipped | A trigger may care about a mandatory step even when there are no ordinary conflicts |
| Global winner chosen in initiative | Alternate conditions can produce simultaneous winners |

## Continuation fixtures

The [worked card-batch examples](../../../../docs/card-implementation-examples.md) connect these traps to existing regression fixtures:

- A participation exception bypasses a race gate but must preserve participant caps and required traits.
- A foreign-character grant must survive conversion and side choices without changing the controller or leaking into ordinary legality caches.
- An event can grant a character action whose ongoing strength depends on both the action and the granting event.
- A return to hand needs its own lifetime identity when the same event can be played again.
- A capped unrest increase can apply zero; restoring a canceled civil-war declaration must preserve exact relation identities and a later replacement war.
- Printed race and the current political endpoint differ during civil war; target lists, submitted choices, and effect recipients must agree.

Snapshot/restart before optional reveal, after paid cost but before nested target choice, during chair-selected voting, between two aftermath opportunities, before mercenary action, and before a source-removal cascade. Check parent/child frame IDs, decision ownership, previous choices and remaining eligible handlers.

## Optimization equivalence

Compare live versus replay with caches enabled/disabled and cloned simulation versus original isolation. Include source generation, effect teardown, mutation of an attachment and a rules/card-semantics override in cache invalidation cases.
