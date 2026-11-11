# Cosmic locations

Ruleset `published-original-v1`. Sources: the owner printed text; R2:p84:e7 (an Observation Post that is opposing can be attacked); R2 neutral-location notes for Sigma 957 and Sleeping Z'ha'dum; R2 purge and Playing Both Sides notes for Vorlon Space; R2 presence-as-requirement for Z'ha'dum Awakened. No Engine expansion text is imported.

| Printing | Behavior | Clauses |
| --- | --- | --- |
| owner:1030 Observation Post | `location.observation-post` | Military automatically opposes a conflict targeting it and can be attacked. Any player with 2 Vorlon Marks sponsors at cost 7. It joins no faction and is discarded when captured. Each Vorlon fleet in play has +1 Strife while it remains. |
| owner:1360 Sigma 957 | `location.sigma-957` | Military automatically opposes a conflict targeting it. Any player sponsors at cost 8. It joins no faction and is discarded when captured. Both sides need 5 more influence to begin the Shadow War. |
| owner:1641 Vorlon Space | `location.vorlon-space` | No effect can target it. Any player with 3 Vorlon Marks sponsors at cost 6. It joins no faction. Rotating it gives the Vorlons +1 influence for a card that provides or requires Vorlon Marks, including that play. |
| owner:1732 Z'ha'dum Awakened | `location.zhadum-awakened` | No effect can target it. A player who has Sleeping Z'ha'dum discards that hand and Sleeping Z'ha'dum, which cannot reenter. Any player sponsors at cost 10 when 2 Shadow Marks are in play. It joins no faction. The Shadows gain +1 influence each Ready round. Any player may purge a Shadow Mark to return one Shadow Ship from that player's discard. |
| owner:1367 Sleeping Z'ha'dum | `location.sleeping-zhadum` | Military opposes only a conflict targeting it, which is the ordinary location rule. The sponsor's ambassador gains a Doom Mark. Any player may rotate it so a card that provides or requires Shadow Marks gives the Shadows +1 influence. |

A card provides a mark when its printed or granted marks include it. A card requires a mark when its behavior gate, purge-to-play cost, or agenda mark does. Reaching a locked Shadow War does not add influence. The strife, threshold, and ready influence last only while the source is in play and not blanked or neutralized. Techno-mage damage and Contact-style ready increases still use requires only. A rotate offer waits behind another pending choice. A new match stores an empty `observedMarkedPlays` list, so a snapshot taken before that observation still runs it after restart. A legacy save that omits the list keeps its plays settled.

## Review corrections, 2026-11-11

The updated card-engineering and validation worksheets exposed six correctness gaps:

- Target immunity was present in location/event menus but missing from generic in-play targets, activated target validation, enhancement attachment validation, and asset-targeting conflicts. The shared legality checks now reject immune locations in those paths while their own untargeted abilities remain usable. Regression examples use Salvage Yard and Surgical Strike.
- A saved Vorlon Space rotation offer accepted a later entry of the same physical card. Offers now retain and validate each eligible location's entry generation.
- A saved Shadow Ship return accepted a departed, blanked, or neutralized source and later entries of the holder or ship. The continuation rechecks source availability, all three generations, current ownership/zones, and the available Shadow Mark before payment. A restored valid choice still spends exactly one mark and returns the owner's ship.
- An uncontrolled Observation Post retained a sponsor bookkeeping seat, which prevented that sponsor's fleets attacking its opposing commitment. Attack selection now recognizes uncontrolled targets. Native Attack Outpost declarations and a semantic attack command exercise the rule.
- Observation Post's Strife was added only in the engine's combat mark total. Public views and faction totals omitted it, and purging left the extra mark available. The source bonus now uses shared attached-mark accounting and its existing purge debt.
- Awakened discarded a whole hand as separate single-card discards, bypassing the owner's simultaneous-discard order. The hand now enters the shared discard batch; its owner selects the order through a serialized command and that choice survives snapshot restoration. R1 p26 and the existing discard-order service supply this rule. Sleeping Z'ha'dum is discarded afterward as the next printed instruction.

`cosmic-locations-regressions.test.ts` covers these boundaries, valid neighboring paths, and positive matrix specimens. The first review batch reproduced 13 failures while the supplied tests and matrix passed; a later whole-hand-discard regression reproduced the sixth gap separately. The client and original choice tests now decline real contingency responses through semantic commands instead of deleting pending state.

Matrix conflict probes use the sampled conflict's real behavior and target category; faction-only conflicts no longer acquire an invented location target. Character probes make the sampled character the ambassador receiving Doom and resolve the actual sponsor choice. Property probes compare both players' views after restoration and repeat the same sponsorship on the same engine from the initial snapshot.

Focused mutation evidence is retained under `.b5-experiments/cosmic-location-review-20261111/validation/.test-results/cosmic-review-mutations-1794390890093`. Suppressing Strife, automatic opposition, immunity, and ambassador Doom makes the corresponding four **interaction** specimens fail at their effect assertions. Separately rejecting legal location sponsorship makes all four fail on that legal path. The record includes mutant files, test reports, source hashes, and exact byte restoration. These are focused sensitivity checks; mutations are absent from the final candidate.

## Review validation

Focused batch: **141 passed, 0 failed**, including 21 new regressions, the original card/client tests, shared discard integration, and the five-card matrix. Report: `.b5-experiments/cosmic-location-review-20261111/validation/.test-results/2026-11-11T09-54-14-583Z-batch-52260/summary.json`.

Final full gate: typecheck passed; deck-library **6 passed**; Vitest **35895 passed, 6 failed, 35901 total**. Report: `.b5-experiments/cosmic-location-review-20261111/validation/.test-results/2026-11-11T09-55-26-211Z-full-63420/summary.json`. Every card-matrix shard and cosmic-location regression passed. The six failures match the earlier full baseline by file, exact test name, and first error line: one preview-status-isolation failure and five table-touch failures. These UI sources were unchanged. **The full gate remains red because of those existing failures.**

Triage and backlog were regenerated in the editable workspace: 1273 enabled, 443 blocked, 13 overlay-linked, 1729 owner. The four checked-in inventory JSON files are semantically identical to regenerated outputs apart from generation timestamps; existing artifacts are preserved. `validation-workspace.json`, `candidate-files.json`, `baseline-failures.json`, `generated-equivalence.json`, and `integrated-files.json` retain dependency/source provenance and integration evidence.

## Earlier implementation validation

Focused batch before the interaction corrections: 101 passed, 0 failed, 15141 ms. `.test-results/2026-11-11T08-44-45-400Z-batch-34172`.

After those corrections, the five-card prompts plus Attack Outpost, Techno-mage, and Bureaucratic Controls passed 163 tests. Mother's sponsorship snapshot then passed once a new match kept an empty observation list.

Full `npm run test:validate -- --workers 4`: typecheck passed (24133 ms) and deck-library passed (544 ms). Vitest passed 35874 of 35880 tests in 457075 ms. Report: `.test-results/2026-11-11T09-20-06-342Z-full-49992/summary.json`. The 6 failures are the existing table-preview suite (`preview-status-isolation` and five `table-touch` tests, including `freezeWorldMatrix is not a function`). This batch did not edit those files. The gate is not green.

Owner pool after triage: 1273 enabled, 443 blocked, 13 overlay-linked, 1729 owner. Generated 2026-11-11T08:44:15.654Z.
