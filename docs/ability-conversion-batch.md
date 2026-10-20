# Pending five-printing batch: ability conversion

Status: evidence and dependency review started on 20 October 2026. **None of these printings is enabled by this worksheet.** Finish this batch before selecting another. Starting coverage is 561 enabled, 1155 blocked and 13 overlay-linked printings.

## Exact scope

- `owner:141`, Black Ops Consultant: rotate to grant a chosen character Leadership used as Intrigue through end of turn.
- `owner:900`, Michael Garibaldi: Intrigue used as Diplomacy; double Intrigue while opposing an Intrigue conflict or while attacked.
- `owner:803`, Lieutenant Tewart: on sponsorship, become loyal to the sponsoring faction's race; a fleet he leads can participate in Diplomacy conflicts using Military.
- `owner:977`, Navigator Robertson: corresponding sponsorship loyalty and led-fleet permission for Leadership conflicts.
- `owner:1459`, Telepath Hunter: optional Intrigue used as Psi when attacking or being attacked by a teep. This does not grant ordinary Psi-conflict participation.

Raw owner text, costs, racial fields, marks and artwork must remain immutable. These are proposed implementation semantics, subject to the remaining evidence review and executable counterexamples.

## Evidence inspected

- Card engineer skill, project contract, behavior worksheet and `.cursor/rules/b5-card-implementation-tests.mdc`.
- Rules adjudicator skill and evidence procedure; engine engineer skill and engine counterexamples.
- R1, glossary **Used As**, in `rule_books/1. B5r13.md`: a true ability conversion permits attacks using the effective ability; permission to use a non-standard ability within a conflict is a different mechanism.
- Reviewed clarifications C16 and C17 in `packages/rules-original/src/clarifications.ts`: preserve both source and effective abilities, and attack the ability the participant committed.
- R1 racial loyalty and sponsorship sections; the Drakh prohibition on changing racial loyalty also needs an explicit counterexample when adding a generic loyalty operation.
- R2 `R2:p73:e1`, 29 November 1998: Garibaldi chooses Diplomacy or Intrigue used as Diplomacy; a Diplomacy bonus does not add to converted Intrigue.
- R2 `R2:p73:e2`, 1 July 1998: all Intrigue modifiers are included in Garibaldi's doubling.
- R2 `R2:p73:e3` and `R2:p73:e4`, 1 July 1998: attacking Garibaldi's converted Diplomacy uses Diplomacy, while his defensive value derives from doubled Intrigue.
- R2 `R2:p131:e6`, 20 February 2001: conversion applies to participation, attacks and, when converting to Leadership, leading fleets. Destination-ability bonuses do not augment the source rating.
- No named R2 entries were found for Black Ops Consultant, Tewart, Robertson or Telepath Hunter in the local packet.

Remaining evidence work: read relevant specification and modifier-order decision passages, check the local published-card errata section for the selected printings, and attempt R3 verification. Do not describe this worksheet as a completed adjudication.

## Dependencies found in the current engine

1. `participationAbility` handles conflict-wide alternate participation and half-ability character permissions. It has no general full character conversion descriptor or corresponding persisted optional choice. A client argument alone is insufficient: advertise legal alternatives through semantic choices, revalidate them and persist the selection across restart.
2. `beginAttackDamage` records the attacker's source and effective abilities as identical. `resolveAttackDamage` obtains a defender's outgoing rating from `targetCommitment.asAbility`. True conversions require keeping the committed source rating separate from the effective ability used to choose a legal attacker. Do not change ordinary alternate participation into conversion.
3. Tewart and Robertson need instance-level racial loyalty. The current model has no such field; many rules inspect `printedRace` directly. Changing only sponsorship pricing would be a partial implementation. Audit promotion, racial targeting, marks/traits, race-based modifiers, projections, replacement, transfer and departure/reset behavior before enabling either printing.
4. A led fleet's alternate participation permission must be derived from its current eligible leader, respecting blanking, neutralization and leader departure. This permission does not make the leader a supporter or ordinary attack target.
5. Telepath Hunter needs an optional combat-only conversion, validated against a fully healed teep test, including acquired Psi. Preserve simultaneous damage and distinguish the opponent's teep status from the ability used for the attack.
6. Garibaldi's doubling needs a contextual, source-backed modifier stage and cannot be approximated by adding a flat bonus or doubling only printed Intrigue. Verify damage ordering against D01 and the specific rulings before coding the oracle.

## Required acceptance cases

- Each printing: legal command path, closest illegal command, pending-choice snapshot/restart, settled replay and recipient observations; sponsorship/activation is not a reversible event.
- Black Ops: own or foreign character; self target if legal; meaningful native-versus-converted choice; source departure after grant; target departure/re-entry; source blanking before activation; grant expires at end of turn without becoming permanent Psi or Intrigue.
- Garibaldi: native Diplomacy versus converted Intrigue with distinct bonuses; Intrigue opposition versus support; attacked while supporting a Diplomacy conflict using Intrigue; no doubling merely because another participant is attacked; damage and continuous modifiers; blanking and neutralization.
- Tewart/Robertson: loyalty is captured on sponsorship, not put into play or promotion; subsequent faction race/control changes; promotion cost and racial targets use effective loyalty while raw printing stays unchanged; leader on/off/blanked/neutralized; correct conflict type only; leader role is not support.
- Hunter: teep versus mundane, fully healed Psi versus current zero Psi, acquired Psi, attacker and defender choices, native Psi alternative, no ordinary Psi participation from this permission, blanking and simultaneous damage.
- Extend matrix mechanism/type probes for character conversions, opposing characters, led fleets and relevant conflicts. Run all five layers and appropriate combat, sponsorship, source-economy and snapshot regressions.
- Only after all printed behavior passes: add exact-text triage mappings, regenerate owner pool and blocked inventory, confirm exactly these five blocked-to-enabled transitions and no raw-field changes, and document implemented hooks in `docs/card-mechanics.md`.

## Implementation progress — first conversion foundation

Implemented the typed `AbilityConversion` descriptor, `grantAbilityConversion` operation, and temporary instance grants. Black Ops Consultant's behavior is registered, but has no owner-pool triage mapping yet. Tests install its behavior explicitly; the printing remains blocked.

Characters can choose native or converted ratings for participation and ordinary attacks using persisted semantic list choices. Choices revalidate card entry, controller, current rating and permission. Participation and attack commitments preserve source/effective abilities separately. Return damage now uses the participant's source rating (including rounded half-source conversions), with Strife added afterwards; ordinary alternate participation remains distinct. Grants survive the grantor leaving/blanking, expire by turn, and clear on target departure/re-entry. Repeated grants do not stack ratings.

Validation: 23 focused tests in `packages/rules-fixtures/src/phase4-ability-conversions.test.ts`. The initial combined run passed 8,152 checks across nine files, including all 7,859 existing five-layer matrix checks and combat/modifier/source-economy regressions. Three additional counterexamples and a controller check were then validated with the focused suite and the 24 combat tests (47 passing). Global typechecking remains red on existing repository diagnostics; new fixture readonly assignments found during the audit were corrected. Do not infer five-card enablement or a successful global typecheck from these results.

Remaining work: finish evidence review; implement Garibaldi, combat-only Hunter choices, sponsorship loyalty and led-fleet permissions; extend dedicated matrix probes for the newly enabled printings; run final batch validation and regenerate coverage. General conversion to Leadership for fleet-leading is not implemented by this first Intrigue-focused grant.
