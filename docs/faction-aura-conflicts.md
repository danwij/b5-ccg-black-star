# Faction aura conflicts

Ruleset `published-original-v1`. These three conflicts become faction enhancements for the initiator when they succeed. The Military and damage bonuses are read from the enhancement while it is in play. They stop if that text is blanked or suppressed. Local RE has no errata for these printings. No R2 subject entry was found for Establish Base or Technological Espionage.

| Printing | Behavior | What it does |
| --- | --- | --- |
| owner:460 Establish Base | `conflict.establish-base` | Military conflict with no target. If any fleet attack is completed in this conflict, Babylon 5 loses 2 influence whether the conflict is won or lost. On a win it becomes a faction enhancement: each fleet you control gains +1 Military, and another +1 Military while a Military conflict targets you. |
| owner:1637 Vorlon Protection | `conflict.vorlon-protection` | Diplomacy conflict. Initiating requires 5 Vorlon Marks. On a win it becomes a faction enhancement that adds Military to each location you control equal to half the Vorlon's Influence, rounded up. |
| owner:1455 Technological Espionage | `conflict.technological-espionage` | Intrigue conflict. The initiator must name one active faction race, including their own. On a win it becomes a faction enhancement for that race. Cards you control inflict +1 damage when they attack a fleet of that race or are attacked by one. A second copy for the same race in the same faction does not convert; another faction may maintain its own copy. Winning by 10 or more also gains 1 influence. |

## Readings

Establish Base does not name a target, so it does not open the Military war-target prompt. The Babylon 5 loss is checked when the conflict is scored, after a completed attack whose conflict is this one and whose attacker is a fleet. A canceled conflict does not charge it. The charge is recorded once on the conflict card. No fleet attack leaves Babylon 5 unchanged. The extra Military applies only while an initiated Military conflict targets that faction by faction, pair, location, or a controlled card. A conflict targeting your race also counts (R1 v1.3b, page 38–39, “You or Your”). The shared `conflictTargetsSeat` predicate handles faction, race and controlled-card targets; pair targets are included as well. An uncontrolled location does not belong to its bookkeeping faction. Neutralized and face-down fleets do not receive the bonus, and an effect that blocks increases blocks both parts.

Vorlon Protection uses the existing faction-mark total. Half of `vorlonInfluence` rounds up, and the amount is read when Military is calculated. Changing the Vorlon's Influence changes the bonus immediately. The bonus is Military on locations, not damage and not a fleet ability. R2:p134:e5 (2000-05-24) concerns Search For A Home capturing a homeworld that already has a Vorlon Mark while Ulkesh Kosh is in play. This printing does not attach to a homeworld and does not grant a Vorlon Mark, so that capture result stays with the existing mark, Ulkesh, and Search For A Home.

Technological Espionage offers a public mandatory list of the distinct races of active factions. Non-Aligned is one race. The choice is stored on the conflict card and as the conflict's target race, and it is checked again before the conflict is added. The damage bonus is flat attack damage. It is added after half-damage contribution and before an effect that prevents the exchange. It applies to damage dealt by a card you control, in either direction, only when the other party is a fleet of the named race. Attacking a character of that race does not qualify, and the other fleet's controller does not gain the bonus. One enhancement is allowed for each designated race. A different race still converts. The margin-10 influence is the printed extra gain. The conflict's normal influence reward is not also granted by scoring.

These enhancements do not record a new reversal receipt. Snapshot and restore on the same engine is the property check. The designated race is public and is kept with a discarded enhancement so a discard reversal can restore it.

## Tests

`packages/rules-fixtures/src/phase4-faction-aura.test.ts` covers the Babylon 5 loss on a lost conflict, the second Military only while targeted, a second race, damage in both directions, and a live Vorlon Influence change. `apps/client/src/faction-aura-choice.test.ts` chooses the race through MatchSession. The five matrix layers use `packages/rules-fixtures/src/faction-aura-fixtures.ts`.

Focused batch: 70 passed, 0 failed, in 10.6s. Report: `.test-results/2026-11-11T15-00-27-227Z-batch-74504/summary.json`.

Adding these conflicts changed the conflict sample used by Hidden Pressures. Supporting Resist the Vorlons now finishes its any-ability choice and reads the commitment from the restored conflict. That helper still requires the character to rotate and to support.

Effect-suppression and legal-attack rejection checks were run in `.b5-experiments/faction-aura-probe-mutations-20261111`. Removing the Military aura, removing the race damage, and rejecting a legal fleet attack each failed the corresponding quantity or command assertion. The candidate source was restored before the final gate.

Full gate: typecheck passed in 24.2s. Deck library: 6 passed. Vitest: 36,071 passed, 0 failed, in 502.8s. Wall time 527.6s. Report: `.test-results/2026-11-11T15-17-17-251Z-full-36380/summary.json`.

Triage: 1280 enabled, 436 blocked, 13 overlay-linked, 1729 owner. Generated 2026-11-11T14:54:12.069Z.

## Review regressions (2026-11-11)

The review reproduced six correctness defects before their fixes: Technological Espionage checked designated-race duplicates across all factions; Vorlon Protection increased uncontrolled locations; Establish Base treated a neutral location as its bookkeeping faction and omitted race targets; Technological Espionage increased damage from uncontrolled defenders; Coordinated Fire omitted both outgoing and return race damage. The fixes retain faction ownership, use the shared faction-enhancement recipient resolver for damage, use the common target predicate for Establish Base, and add flat race damage before prevention in both coordinated exchange directions.

The independent targeting oracle is local R1 v1.3b, page 38–39, “You or Your”: a conflict targeting you includes your race, faction and cards in your faction. The printed “for you” and “you may have one … for each race” scope conversion limits to the receiving faction. Printed bonuses apply to your controlled cards, so an uncontrolled global card's bookkeeping seat is not a recipient. The printed damage effect does not exempt Coordinated Fire; two attackers with Military 4 and 3 deal 9 total with the bonus, and a defending Military-6 fleet with its own matching enhancement returns 7 to the chosen attacker.

packages/rules-fixtures/src/faction-aura-regressions.test.ts adds nine tests: the six defect cases plus a full native declaration, participation and resolution scenario for each printing. These include same-faction duplicate rejection, another faction's legal copy, controlled/uncontrolled neighbors, a different race, resolved-conflict expiry, source departure, a serialized race choice and a serialized coordinated return choice. The initial five defect tests failed together; the race-target test separately failed before the common-predicate fix.

The matrix no longer catches failed attacks as equivalent results or substitutes a fixture fleet for the sampled peer. Each sampled fleet must complete both exchanges and take exactly one more damage with Espionage active. Declaration now uses the normal declaration prompt and command, including its actual initiation offer check. Native full-resolution tests supplement isolated scoring probes.

Mutation evidence is retained in .b5-experiments/faction-aura-review-20261111/mutation-results.json: suppressing race damage fails the Nova Dreadnoughts type-interaction quantity assertion (6 instead of 7), and rejecting a known-legal attack fails its command assertion. The engine source was restored byte-for-byte. The initial mutation attempt hit a temporary-directory EPERM before collection; it is retained separately and is not counted as sensitivity evidence. Successful reruns use a workspace-owned temporary directory.

Review validation: 79 focused tests passed. Full gate: typecheck passed; deck library 6 passed; Vitest 36080 passed, 0 failed. Reports: `.b5-experiments/faction-aura-review-20261111/validation/.test-results/2026-11-11T15-58-19-167Z-batch-83720/summary.json` and `.b5-experiments/faction-aura-review-20261111/validation/.test-results/2026-11-11T16-08-19-548Z-full-70564/summary.json`. The first sandboxed full attempt retained 36,071 passes and nine environment failures (local-server EACCES and directory-junction EPERM) in `.test-results/2026-11-11T15-59-05-858Z-full-5000/summary.json` under the same validation workspace; the final gate reran outside that sandbox on identical source. Dependency verification and all source hashes are retained with the validation workspace. This results paragraph is the only documentation addition after the gate.
