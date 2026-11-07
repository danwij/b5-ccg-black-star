# Completed leadership and participation permissions — 22 October 2026

Enabled exactly five owner printings: Archaeologist D. Taylor (85), Captain Pierce (197), G'Neb (567), G'Obel (568) and Psi Bodyguard (1150). The preceding fleet-enhancement batch is committed as `09170ef`. This batch remains uncommitted.

## Worksheet and evidence

Printed text, costs, abilities, traits, race and identity remain unchanged. Exact normalized-text guards select typed behaviors. Reviewed sources are the original-profile specification and decisions, R1 sustained actions, leaders, ability conversion and You/Your, the local Enginechanges errata, and dated R2 rulings. No applicable local erratum changes these five printings. The previously unavailable R3 source supplies no newly verified ruling; R4 is an index.

- Taylor conditionally acts as the controller's ambassador's assistant when that ambassador is Corporate. This does not add a printed assistant trait. Active participation in an Explorer conflict grants +2 to existing character abilities; it does not create Psi from zero or Military on a character. Damage and other modifiers remain authoritative.
- Captain Pierce rotates and selects any Human character, including another faction's character. A turn-limited, action-bound grant prevents only neutralization cascading from a led fleet. Direct character damage still applies. Canceling or reversing the source action removes or restores the grant. This is not a sustainable ability bonus under R1.
- G'Neb's admission restriction applies to Narns leading fleets, not ordinary Narn participants in Leadership conflicts (R2:p47:e9, 10 February 1999). Existing participation is not retroactively canceled. Both joining orders, blanking, departure and canceled leading actions are distinguished. A leader commitment counts only while its actual fleet-leading relation remains valid.
- G'Obel may rotate only for a conflict targeting his faction. His accepted action makes Leadership available for opposition, without granting generic support permission. Cancel/reversal and turn expiry govern that permission. His live Diplomacy counts every Inner Circle Member of the Kha'Ri across factions, as printed.
- Psi Bodyguard attaches to an owned character with current Psi above zero. Its live conversion offers half current Psi, rounded up, as Intrigue only to oppose an Intrigue conflict targeting an actual character in the host's faction. Native Intrigue and converted Psi remain meaningful selectable alternatives. The conversion changes neither actual Intrigue nor attack permission. Target generation, controller and source availability are rechecked. Losing Psi after attachment does not remove the enhancement. Underground Telepath/Hidden Hand do not stack an additional conversion benefit (R2:p129:e2, 18 August 1999).

## Implementation and acceptance

Typed hooks are `assistantIfAmbassadorTrait`, `allAbilitiesWhileConflictTrait`, `blockNarnFleetLeaders`, `conflictMustTargetController`, `protectFleetLeader` and `halfPsiOppositionForCharacterTarget`. Action grants use `protectLeader` and `oppositionAbility`; opposition permission is derived from accepted current-turn actions rather than left in an untracked conflict array.

The focused suite has 44 passing tests, plus one passing public MatchSession choice test. It covers legal/illegal targets, both participation orders, all-faction counting, odd rounding and current damage, ability selection, direct versus cascading neutralization, source blank/removal/neutralization, cancellation, scoped reversal, expiry, pending-choice revalidation and new-engine snapshot/replay with player projections.

Five-layer probes exercise production definitions, meaningful mechanism results and illegal neighbors. Expanded sampling also verifies Drigo's actual enhancement discount, staged enhancement host choices and duplicate global-enhancement rejection. No unrelated behavior is weakened to accommodate a sample.

Final validation: all **10,369 five-layer matrix checks** passed; all **45 focused/public checks** passed. Broad regressions passed **4,425 tests**, with the same 18 known baseline failure names and no new failures. TypeScript retains 278 baseline diagnostics, with none in new files or changed lines. The optional exhaustive type-sweep launch was canceled; no exhaustive-sweep result is claimed.

Regenerated triage, coverage, blocked inventory and backlog: **677 enabled / 1,039 blocked / 13 overlay-linked / 1,729 total**; **59 backlog packages / 36 assessed blocked / 1,003 unreviewed**. Against `09170ef`, exactly owners 85, 197, 567, 568 and 1150 changed, and only mapping/coverage/note fields changed. Raw printing fields and every other definition are identical. The lifetime baseline file is absent. No push or deployment occurred.
