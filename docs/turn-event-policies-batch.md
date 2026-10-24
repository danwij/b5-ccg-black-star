# Turn event policies batch — complete

Exact five printings under published-original-v1: Behind the Curve (owner:126), Cloud of Doom (owner:238), Mob Violence (owner:931), Precise Targeting (owner:1123), The Opposition Rises (owner:1500). All five complete printed texts are implemented and enabled, with the final validation recorded below. Imported text, identity, cost, artwork and other raw printing fields are unchanged. No commit or push is authorized by this batch.

## Evidence review

Applied the card engineer contract/worksheet, engine counterexamples, adjudication evidence procedure, validation procedure, implementation test rule and card-testing guide. The implementation specification distinguishes sponsor/put/return/replacement, entry generations, effect reversal from undo, and fixed from dynamic quantities. Existing clarifications and decisions were reviewed for this scope. Scoped RE and local R2 subject/related/full-text searches contain no named entry for these five printings. R3 Published Cards Errata was attempted on 2026-10-24 and remained inaccessible; no unseen erratum is claimed. R4 is an index only.

R2:p76:e4 and R2:p98:e11 distinguish replacing a character from sponsorship; a replacement entry therefore does not trigger Behind the Curve.

R1 v1.3b Character Cards (local lines 711–715) says Neutral is not a race. Mob Violence therefore cannot match two Neutral characters merely because their race fields agree. R1 Damage (1081–1096) defines overflow at neutralization as newly generated severe damage and normally excludes a fleet's leaders from that severe damage. Precise Targeting supplies the specific exception. It copies the new attributable amount, not the victim's old severe total. R1 Double, etc. (1852–1856) specifies sequential ability changes and simultaneous multiplier-before-add ordering.

The Opposition Rises establishes an ongoing cost policy for the rest of the turn. Its value is evaluated with the target faction's current unrest at each sponsorship/event payment, rather than rewriting printed costs or freezing an unprinted one-time quantity. R2:p57:e1 (Isolated/Shunned/Censure) confirms that a reference to another changing value need not default to a frozen amount; this is corroborating evidence, not a card-specific ruling for Opposition. Fixtures explicitly distinguish current from original unrest. Completed payments remain completed independent actions when the policy is reversed.

R2:p82:e8 separates printed-cost payments from printed effect text; R2:p83:e8 distinguishes direct normal damage from secondary neutralization. Cloud's mandatory triggered damage is its direct effect and receives provenance in the original event record. A later reversal removes that direct normal damage while retaining the independent rotation/attack, neutralization and severe damage. Mob Violence modifies a later independent attack's damage; reversal removes future permission rather than rewinding that attack. Precise Targeting's already-inflicted severe damage is likewise retained.

## Behavior worksheets

### Behind the Curve — owner:126, cost 1

Untargeted global event. Only character/fleet entries subsequently made by sponsorship receive a reduction. Earlier entries, locations, put into play, return and replacement do not. Snapshot each current ability at the completed sponsorship boundary and reduce it by floor(value / 2), retaining the rounded-up half. Separate events apply sequentially. Later independent additive changes are not halved again.

The event owns serialized reductions bound to recipient id/generation. Control changes preserve the modifier. Re-entry does not inherit it. Source discard/removal does not cancel an established turn effect. Expiry or reversal removes that event's direct reductions without refunding sponsorship or later independent actions.

### Cloud of Doom — owner:238, cost 1

Untargeted global turn rule. Each fresh character rotation causes normal non-attack damage equal to current Doom marks. Native markRotated covers rotation costs for sponsorship, promotion, build, participation and forced rotation; ordinary rotateCard routes through it as well. Already-rotated requests do not create another occurrence. Fleet/location rotations do not qualify. The direct state restoration in reverseReadyAction is bookkeeping, not a new rotation.

Damage uses the existing protection and neutralization pipeline, including serialized optional protection and replay from a command checkpoint. A payer neutralized by the rotation still paid that cost. A lethally damaged attacker cannot then inflict an attack. Normal damage operations carry causalRuleId and are linked to the original event, not adopted by a separate event/conflict that triggered the rotation. Reversal removes only that event's direct normal damage and future trigger; it leaves rotation, independent attack damage and secondary neutralization intact.

### Mob Violence — owner:931, cost 1

Untargeted global turn rule. An initiating character attacking another character of the same actual race receives additional outgoing damage equal to the target controller's current unrest. Both ends must be characters and the race must exist and differ from Neutral. Current effective loyalty/race is used. Fleet attacks and return fire do not receive this bonus. The ordinary attack proposal pipeline then applies protection, redirection, resistance, simultaneous exchange and neutralization.

### Precise Targeting — owner:1123, cost 3

Faction permission fixed to the player who played the event. Severe damage actually inflicted by that player's fleets is additionally applied to current leaders of the neutralized recipient fleet. The hook accepts normal-to-severe overflow at the native neutralization checkpoint and actual new direct severe damage to an already-neutralized fleet. Independent old severe tokens are never copied. Return fire by the player's fleet also qualifies; another player's fleet or a non-fleet source does not.

Attack attribution follows the actual generation-valid redirected recipient and positive committed packet, rather than the declared victim. Prevented damage does not create severity. Leadership uses current generation-checked relationships. Copied severe packets retain their own optional protection, saved continuation and deterministic replay. No damage is sent to departed leaders or unrelated fleets. Expiry/reversal removes future copying while settled severe damage remains.

### The Opposition Rises — owner:1500, cost 1

Select any player, including oneself, through the existing faction chooser. Bind the policy to that faction, not its ambassador entry. For the rest of the turn, sponsoring any card and playing events acquire a surcharge equal to current unrest for each active copy. Promotion, build, healing and activated abilities do not acquire it. Shared authoritative quotes and final payment use the same queries, including the variable Not Meant to Be payment; stale/unaffordable final choices reject without payment or a new rule. Existing explicit free sponsorship retains its published Free semantics.

Persist pending faction choices and policies across snapshots. Removing the discarded source does not end the policy. Expiry/reversal removes future costs without refunding independent actions completed under it.

## Shared hooks and validation

TurnRuleKind adds five typed policies. sponsoredAbilityReductions stores generation-local fixed quantities. applySponsoredAbilityRules runs only on actual sponsorship; shared pre-damage derivation includes active receipts. markRotated performs the mandatory rotation trigger with existing damage-command continuations. sameRaceAttackBonus is the authoritative initiating-attack predicate. checkNeutralization accepts the actual damage source so applyFleetSevereToLeaders can duplicate newly attributable overflow; addSevereDamage handles direct severe packets. unrestPlaySurcharge is shared by sponsorship and event costs, including reversal events. causalRuleId prevents a delayed direct effect from being attributed to the unrelated action that triggered it.

Dedicated tests: phase4-turn-event-foundation.test.ts (13), phase4-turn-event-policies.test.ts (44), turn-event-choice.test.ts (2). These cover normal and illegal play, native sponsorship/attack paths, current values, entry methods, source departure, generation/control changes, same-race versus Neutral, return fire, actual versus historical severe damage, prevention/redirection, optional damage protection, snapshots/replay, expiry and real event reversal. All **59 dedicated tests pass**. The five selected printings passed **248 five-layer matrix cases**; type sampling declares all read/modified card types and uses stratified enabled peers. The existing damage-protection regression's 82 tests also pass.

## Final validation — 2026-10-24

- **17,874 / 17,874 full-suite tests pass**, including **12,467 five-layer matrix cases**.
- **59 dedicated whole-card/client tests pass**; the strengthened selected/neighbor run passes 370 cases, including the five printings' 248 matrix cases and 63 additional existing neighbor cases.
- Type checking retains **260 pre-existing diagnostics**, with none on added lines or new files. `git diff --check` passes.
- Regenerated triage, owner-pool coverage, blocked inventory and backlog: **757 enabled / 959 blocked / 13 overlay-linked / 1,729 total**. Backlog retains 71 packages with 31 assessed blocked printings and 928 unreviewed.
- Exact coverage changes: owner:126, owner:238, owner:931, owner:1123, owner:1500. No raw printing field changed. Previous work is preserved; no commit or push was made.

This exact-five batch is complete. The earlier foundation checkpoint is superseded by the full-card implementations and evidence above.
