# Damage protection batch — completed 22 October 2026

Exactly five owner printings are enabled in `published-original-v1`:

- Caliban (`owner:187`, `character.caliban`).
- G'Drog (`owner:561`, `character.gdrog`).
- Lennier (`owner:792`, `character.lennier`).
- Starting Na'Far (`owner:959`, `character.nafar-starting`).
- Supporting Na'Far (`owner:960`, `character.nafar-supporting`).

Owner coverage is 662 enabled / 1,054 blocked / 13 overlay-linked, out of 1,729 printings. Raw text, artwork, printed costs, traits, marks and printing identities are preserved. Councilor Na'Far (`owner:287`) remains blocked; only its normalized shared personality changes.

## Behavior worksheets

### Caliban

Ordinary character sponsorship remains authoritative. Rotate to choose any character, through the existing activated target decision. A typed recipient-generation-bound `suppressStrife` action grant removes the extra outgoing damage from Strife in either direction of an attack without removing marks or changing ability values. New marks are suppressed for the same duration. Explicit sustain extends the effect across the Ready boundary without a gap; decline, cancellation and recipient re-entry stop the corresponding permission. A completed turn-duration effect survives source departure, blanking, neutralization and ordinary readying; those conditions can prevent another sustain.

The independent, live passive resistance reduces attack damage by two for each actual Strife mark on the original opponent while Caliban's text applies. The opponent's Strife marks still count when their outgoing extra damage is suppressed. The compiled Strife audit found no other outgoing Strife multiplier; future such mechanisms must share this suppression query.

### G'Drog

The source may already be rotated from leading. When a Narn fleet is attacked, G'Drog's controller may select a ready, unneutralized fleet actually led by that entry of G'Drog to receive the damage instead. Its race is unrestricted. Recheck leader/fleet entry generations, source text, controller agreement, readiness and rotation affordability at the decision boundary. Rotate the replacement fleet when used. The original Narn fleet remains the attacked combatant and return-damage source. A damage recipient does not become a participant or an attacked card simply through replacement. This protection also applies at the fleet prelude boundary before the ordinary exchange.

### Lennier

Normal Minbari character sponsorship applies. `abilityUseOnlyToOppose` permits his Intrigue only for opposing Intrigue conflicts. Menus, commands, alternate participation, conversions and resumed decisions share the prohibition. Independently legal other abilities remain available. Blanking removes the restriction; ordinary readiness and neutralization rules still apply.

While ready, Lennier's controller may have him receive an attack's damage to Delenn, then rotate him. The explicit owner-catalog versions Delenn, Delenn Transformed, Delenn the Legend and Entil'zha Delenn are recognized; arbitrary names/artwork captions are not. Delenn still deals return damage using her own applicable ability. Replacement uses the actual recipient's attack resistance, without granting an attacked-only benefit or conflict participation to that recipient.

### Na'Far 959 and 960

The starting printing is recognized by its exact `Starting Narn Home Faction Ambassador.` trait and uses the real submitted-deck/opening path. It cannot be ordinarily sponsored as a zero-cost supporting character. Supporting Na'Far retains his printed cost of eight and ordinary sponsorship. Both share `personality.nafar` with the explicitly replacing Councilor version, without merging card identity, text, costs, entry permissions or coverage.

The starting printing may rotate to reduce any normal or severe damage inflicted on a Narn character by three, floored at zero. This includes return damage, non-attack event/effect damage, participation/rotation/Ready triggers and severe damage to an already neutralized Narn character. Converting accumulated normal damage into excess severe damage is not another damage occurrence. Restoring damage when reversing removal likewise does not fabricate a new damage occurrence.

The supporting printing only protects a Narn character who is actually attacked. It does not intercept return damage, an unrelated event's damage, or a new recipient solely because that card receives redirected damage. Its use rotates Na'Far. Both preserve explicit optional decline and recheck source/recipient entry generations, control, text and readiness. Each actual rotation is consumed once; a single ready protector cannot pay for both simultaneous packets.

## Engine and decision boundaries

`DamageProposal` retains source provenance, original target, actual recipient, entry generations, normal/severe kind, amount, ability, attacked/return distinction, reductions and decision history. `attackDamageBatch` freezes outgoing values, collects public protector choices, commits simultaneous damage, and only then performs rotation/neutralization and the original post-attack continuation. First strike persists one packet and resumes the original combatant's remaining strike after recalculating its surviving ability. The fleet prelude has its own explicit continuation and keeps its existing resistance semantics.

General damage uses `DamageCommandContinuation`: a private, serializable command checkpoint plus an authenticated ordered decision trace. The engine unwinds immediately at the actual damage boundary. After an answer it deterministically reconstructs the already accepted prefix and advances the unfinished suffix. This accommodates nested effect interpreters, participation/rotation/Ready triggers, paid costs and event-finalization callers without retaining callbacks or running later operations while waiting. Decision nonces, active chooser, RNG, costs, Unique use, versions and deduplicated command receipts are preserved. The checkpoint is never included in either player's observation; a newly constructed engine can resume from the saved server state alone. Preferences cannot change midway through the suspended command.

This continuation is not a card reversal. Printed reversal effects still use actual operation receipts. Damage receipts record the damage that was really inflicted after protection; reversing those receipts does not ready Na'Far, refund the original printed cost, erase Unique history or undo secondary neutralization. Severe damage receipts carry their kind. Secondary rotation damage retains its own source provenance and is not mislabeled as the original event's direct printed damage.

The existing public semantic decision API and MatchSession handle attack protection and general damage protection, including decline. These survival/recipient decisions are not silently consumed by the generic auto-decline preference. No phantom conflicts, fake participation or universal response stack are introduced.

## Evidence

- Current implementation specification, section 7.3: capture applicable pre-damage values, apply protection to the applicable recipient, then commit simultaneous damage before cascading consequences.
- R1, Psi Corps v1.3b (10 March 2000), p21: current-ability attack damage, two extra outgoing damage per Strife mark, damage and neutralization; Ready/Sustained Actions: sustaining explicitly permitted actions; pp23–24: personality/replacement restrictions.
- R2:p62:e6 (19 January 2000): Lennier cannot attack using Intrigue; Level the Playing Field does not override his restriction. Source/effective conversion checks follow that prohibition and the supplied card text; the entry does not individually name every conversion.
- R2:p62:e7 (1 July 1998): Delenn remains the damage source when Lennier takes her damage.
- R2:p30:e3 (7 September 1999): the Delenn printing associated with Lennier can be replaced by Delenn Transformed; artwork is not an identity rule.
- R2:p35:e1 and R2:p35:e10 (16 February 1999): completed duration effects persist independently of source removal/blanking.
- Supplied owner printing text for each protection's recipient, scope, amount, rotation and sustain permission. The local published-card errata/Engine delta was checked under the original profile. No specific G'Drog/Na'Far replacement ruling was found. The published errata webpage remained inaccessible on 22 October; no new remote verification is claimed.

## Validation

The focused card suite, shared mechanism fixtures and public MatchSession suite cover legal use, nearest illegal use, the named historical counterexamples, actual command/menu paths, both directions of damage, first strike, preludes, readiness/text/controller/leader and entry changes, explicit decline, damage floors, source departure, sustain/expiry, normal/severe damage, multi-target effects, nested rotation damage, actual reversals, starting setup, personality restrictions, Unique/cost/draw ordering, deduplication, saved-state/new-engine replay and private projections.

The five-layer matrix dispatches all five through actual shared card probes. Type interactions sample real character/fleet printings; Caliban's damage suppression targets characters, not aftermath cards. Relevant combat, sustain, action-lifetime and damage regressions run with the matrix. Trusted fixture-only effect programs exercise normal/severe damage followed by later operations; no owner printing maps to them. Final run totals and audit are appended below.

Final evidence: **10,503 passing checks in ten files**, including all **9,979 five-layer matrix checks**, **82 dedicated card tests** and **three public MatchSession cases**. The broad repository run (excluding the already-known sponsorship-rounds baseline file) passed 14,254 tests and found 18 failures in nine unrelated files. A read-only HEAD-source comparison reproduced the exact same 18 failing test names, with no new failures. No unrelated test expectations or game rules were weakened to make that run green.

TypeScript retains 278 existing diagnostics; a diff-line/new-file audit found none introduced by this batch. `git diff --check` passes. The owner-data audit found coverage changes for exactly 187/561/792/959/960; only the permitted mapping/coverage notes change for those, plus Na'Far personality metadata for 287/959/960 and the starting flag for 959. All printing text, costs, artwork, traits, marks and identities are otherwise unchanged. Triage, coverage, blocked inventory and backlog were regenerated (55 packages; 35 assessed blocked printings; 1,019 unreviewed). No commit, push, deployment or other-chat message was performed. `.task-lifetime-baseline.json` is absent.
