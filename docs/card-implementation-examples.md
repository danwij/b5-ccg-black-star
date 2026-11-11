# Worked examples from reviewed card batches

Use these examples when the changed mechanism has the corresponding risk. The selected ruleset is `published-original-v1`. The examples explain previously observed failures and useful assertions; derive the rule from the current printed/effective text and applicable sources, not from a test's present output. They supplement the [card-testing requirements](card-testing.md).

Some linked fixtures call private helpers to isolate a kernel behavior. Such checks remain useful, but do not replace native command coverage for a newly changed command or continuation. The recipes below specify the observable results to exercise through the appropriate supported paths.

## 1. Shared entry, mark, and payment mechanisms

**Failure:** Defend the Races blocked an explicit mark gain but missed printed marks acquired on entry. Forced Evolution used an ordinary sponsorship discount while paying a target's printed cost. Playing Both Sides departure could manufacture a mark while blanked or out of play, or treat retention as a new gain and double Sheridan's mark.

**Work the scenario:**

- With Defend the Races active, attempt both sponsorship and direct entry of a card with a prohibited printed mark. Both must reject at the shared mark/entry boundary; assert the original zone and no paid influence. A departure or blanking case must use the applicable sourced rule, not a blanket ban on all mark acquisition.
- For Forced Evolution, use a printed-cost-4 target while the actor has a banked sponsorship discount of 2. Complete the payment choice after snapshot/restore. Assert 4 influence applied and the discount still banked at 2. With only the discounted amount available, the special payment must reject.
- For Playing Both Sides with the reviewed Ulkesh interaction, distinguish an active grant from a card in hand or a blanked grant. Retaining Sheridan's existing single Vorlon mark must leave exactly one mark; it must not emit a fresh mark-gain operation.

**Implementation decision:** trace each authorized entry route through the common mark policy; give special costs an explicit payment policy; distinguish retaining an existing grant from acquiring a new mark.

Evidence: [cosmic regression cases](../packages/rules-fixtures/src/cosmic-power-regressions.test.ts), [cosmic influence agenda readings](cosmic-power-agendas-four.md).

## 2. A narrow participation exception and a persistent grant

**Failure:** A Call For Help's race/faction waiver bypassed unrelated participation restrictions, while another faction gate still rejected a use it should allow. Racial Command lost its foreign-character permission during a conversion choice. Hidden Pressures could use a rotator that was not in play.

**Work the scenario:**

- Build a legal A Call For Help use that needs the race/faction waiver. Pair it with otherwise similar uses blocked by Internal Disruptions' participant cap or Well of Forever's required traits. The waiver admits the first case and preserves both unrelated prohibitions.
- Direct a foreign supporting character through Racial Command. Use a conflict that requires a conversion choice and, where relevant, a side choice. Snapshot/restore between choices. Assert that the action completes, its actual influence is paid once, and the character's controller stays unchanged.
- Check an ordinary participation query before and after the scoped grant. The temporary permission must neither reuse an incompatible cached answer nor remain in the ordinary query afterward.
- Put a possible Hidden Pressures rotator in hand, deck, discard, or removed. Each is an illegal payer, even if its printed ability is high enough.

**Implementation decision:** serialize the grant's actor/admission semantics and source/target generations into every relevant continuation. Scope temporary permission caches and carry the original receipt owner through delayed completion. Override named gates rather than returning true for all participation checks.

Evidence: [directed participation regressions](../packages/rules-fixtures/src/directed-participation-regressions.test.ts), [card readings](directed-participation-four.md).

## 3. Printed ability permission is broader than the conflict's type

**Failure:** Brakiri Priest considered only the native conflict type and shared participation alternatives. It rejected Trakis's printed Intrigue against Exposed, which permits Intrigue opposition.

**Work the scenario:**

1. Put Trakis in hand with no version in play and make Brakiri Priest ready.
2. Against Exposed, complete the discard, conflict, printed-ability, and side choices as applicable. Assert 2 extra opposition, Trakis in discard, Priest rotated, and no new participant.
3. Against an ordinary Psi conflict with no Intrigue permission, assert rejection with Trakis still in hand and Priest ready.
4. Use a second case with multiple eligible printed abilities, restoring the engine between the ability and side choices.

**Implementation decision:** consult the applicable participation and opposition permissions instead of inventing a short ability list. Keep printed rating selection distinct from current ability calculation.

Evidence: [applied opposition regressions](../packages/rules-fixtures/src/applied-opposition-regressions.test.ts), [card readings](applied-opposition-three.md).

## 4. Character-action cancellation and granting-event reversal

**Failure:** Brakiri Priest and Anti-Psi Training applied strength before creating the acting character's action record. Interference readied the character but left the strength behind. Anti-Psi's custom action also ignored the repeat ban.

**Work the scenarios with legal action and reversal opportunities:**

- Have Brakiri Priest discard a Diplomacy-4 character and apply 4 opposition. Play Interference on the rotated Priest: the ongoing opposition becomes 0 and the discarded payment stays discarded. Reversing Interference restores 4 opposition and the prior rotation, without paying the discard again.
- Have a character use an Anti-Psi Training grant for +2 opposition. Interference cancels that +2 and the same character cannot repeat the canceled action that turn. Another eligible character can still use the grant.
- In a separate event-reversal scenario, apply adjustments through two Anti-Psi Training plays. Reversing one granting event removes only its adjustments and refunds its reversible payment. The other play's adjustments remain, and the separate character rotations are retained.

**Implementation decision:** create the character action first and bind its ongoing strength to that action. Also attach the necessary operations to the granting event. Check bans in both custom option generation and execution; restore any enclosing recording/action scope afterward.

Evidence: [cancellation and independent-grant regressions](../packages/rules-fixtures/src/applied-opposition-regressions.test.ts).

## 5. Repeated Solo Flight returns have distinct lifetimes

**Failure:** Reversing an older Solo Flight play discarded the event from a later return to hand because it checked only the instance, owner, and current zone.

**Work the scenario:**

1. Play Solo Flight for 4 opposition and discard spare card A to return it to hand.
2. Play that same physical event again for 3 opposition and discard spare card B to return it again. Total added opposition is 7.
3. Reverse the first play while it is legally eligible. Assert that only its 4 opposition is removed, A returns to hand, B stays discarded, and Solo Flight remains in hand from its second return.
4. From a separate saved pre-reversal test branch, exercise an eligible reversal of the latest play with its matching return identity: its 3 opposition is removed, B returns, and that matching event return is discarded. The character rotation costs remain paid. A kernel helper bypassing reversal eligibility does not prove a native player can reverse both plays consecutively.
5. Add neighboring cases where the event has a different entry generation or a later hand-return identity. An older receipt cannot discard those entries/returns. Any private receipt key must be omitted from public rule-state reconstruction.

**Implementation decision:** store and validate the specific returned-hand identity as well as entry generation. Restore actual operations rather than inferring lifetime from the card's present zone.

Evidence: [repeated-return and identity regressions](../packages/rules-fixtures/src/applied-opposition-regressions.test.ts).

## 6. Political endpoints and exact civil-war receipts

**Failure:** Punitive Sanctions offered a same-race target and rejected it on submission. Tension gates read old racial values during civil war. Condemn Deportations affected the unsplit race instead of the selected breakaway faction. Attack Outpost subtracted nominal unrest even when the initial increase had been capped.

**Work the scenarios:**

- Give two same-race factions a directed faction tension of 4. Punitive Sanctions must both offer and accept the other faction.
- Split Narn into separate political factions. Give the old Human-to-Narn endpoint a value of 2 and the current Human-to-selected-faction endpoint a value of 4. Attack Outpost must use 4 for admission and increase that current endpoint to 5. Conversely, a sanction must reject a current endpoint below 3 even if the obsolete shared value is 5.
- Resolve Condemn Deportations against a chosen breakaway faction. Raise each active incoming political endpoint once and apply any already-5 influence loss only to that political race. An unsplit target still affects each faction of that shared race once. Missing split values inherit their racial value before the increase; they do not silently restart at 2.
- Start a civil war through Attack Outpost when one faction's unrest is already 5 and another's is 2. The actual unrest deltas are 0 and +1. Discard the empty conflict: unrest must be 5 and 2, not 4 and 2. Reverse that discard: restore 5 and 3 plus the exact original relation identities and civil-war metadata.
- End that original civil war, optionally start a replacement war, then discard the old conflict. Its receipt must not subtract unrest again or remove the later civil war.

**Implementation decision:** share the applicable tension calculation across target lists and submission checks. Use current political endpoints for relevant race-wide recipients. Record actual capped deltas and the exact relations created; restore those receipts without invoking a broad civil-war entry routine again.

Rules basis: R1, Civil War, p.30, and the current implementation specification's politics section. Card-specific readings and executable cases: [tension conflict documentation](tension-conflicts-three.md), [regression fixtures](../packages/rules-fixtures/src/tension-conflicts-regressions.test.ts).

## 7. Target entry checks and full matrix assertions

**Failure:** Attack Outpost accepted a stale saved location choice and could later discard a reentered location or throw when the target had left play. Its sampled-location probe stopped after declaration, so the missing reward-lifetime behavior was not exercised.

**Work the scenario:** save a pending location choice, then separately change the source entry, target entry, controller, zone, tension, or homeworld status. Submission must reject without applying initiation effects. For a legal declaration, let the selected target leave or reenter before resolution. Resolution must finish without discarding the later entry. For each sampled legal location, also resolve an ordinary win and assert that the actual sampled entry is discarded.

The repeated matrix gaps in earlier batches require additional checks:

- Derive whether a sampled Brakiri hand card is legal from reviewed printed race, usable ability permissions, and version-in-play rules. Calling `brakiriCards` and accepting its answer as the oracle only checks agreement with the same bug.
- Injecting an irrelevant counterpart into discard while running the subject's normal scenario elsewhere does not test the counterpart.
- A probe that merely asserts zero participants can pass when no strength was applied. Assert the exact added strength and paid costs too.
- A property probe that snapshots one engine but plays the card on another does not establish replay or invariants for that action.

**Worked sensitivity check:** for the Brakiri/Trakis/Exposed family, first establish the legal +2 case. In an editable workspace, temporarily suppress its strength adjustment. The relevant effect/type assertion must fail on 0 versus 2. Restore it, then temporarily reject that legal activation. The same legal-path probe must fail at command completion rather than accept the rejection. Verify the failures are in the intended probes, retain separate results, restore the candidate source hashes, and rerun the normal checks. These are proposed checks for future probe changes, not a claim that historical mutation runs were performed.

Evidence: [tension type probes](../packages/rules-fixtures/src/tension-conflicts-fixtures.ts), [applied opposition type/property probes](../packages/rules-fixtures/src/applied-opposition-fixtures.ts), [directed participation probes](../packages/rules-fixtures/src/directed-participation-fixtures.ts), [cosmic agenda probes](../packages/rules-fixtures/src/cosmic-power-agendas-fixtures.ts).
