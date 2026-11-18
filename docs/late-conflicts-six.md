# Dual conflicts and later council effects

Reviewed on 2026-11-18 for `published-original-v1`. The exact owner printing ID, name, printed cost and original normalized printed text guard each binding. Printed text and artwork remain unchanged. Tyranny Enthroned has a separate effective-text correction: “no other ISA member can rotate your fleets.”

## Cards

- **Acknowledge Legitimacy (29)** targets a council race that currently lacks a Babylon 5 vote. Only characters of that race double their Diplomacy at Resolution. A successful conversion grants a separate race ballot to the target character's current controller. An existing prohibition on that controller voting, including Citizen G'Kar, still applies. If that ballot is an initiator benefit, To the Victor transfers the actual ballot right; reversal restores the original controller rule. A foreign host grants the initiator no ballot benefit to steal. Successful race usage persists for the game even if the aftermath later leaves. Target entry references and the current controller are checked independently.
- **Errand of Mercy (458)** requires an ISA member and a represented race that initiated a Military conflict last turn. All five abilities are available. Its result raises incoming tensions once per other race and raises each affected faction's unrest. The resulting unrest schedules that faction's Military sponsorship and initiation prohibition through the corresponding future turn. Printed Military of zero still counts as having Military. Each schedule has a reversible result receipt and persists independently of the conflict card leaving play.
- **Raid Shipping (1191)** creates separate Military and Intrigue conflicts targeting a race toward which the initiator has tension of at least three. Its one Babylon 5 influence loss is a real, protected, clamped initiation effect with a native negation receipt. Military victory costs each target-race faction one influence. Intrigue failure raises other races' tensions toward the initiator's race.
- **Sleeper Personality (1366)** creates separate Intrigue and Psi conflicts targeting the same current Inner Circle non-ambassador. Both victories are required to demote that entry. A Psi margin of at least ten additionally acquires the character as supporting. Native demotion/control receipts preserve the character's condition, cards, marks and text; a neutralized acquired character is discarded.
- **The Great Machine (1487)** creates distinct Diplomacy and Military conflicts with independent faction sides. The same uniquely leading faction in both receives three influence; otherwise Babylon 5 receives three. The first player to discard a ready Inner Circle non-ambassador supplies five Diplomacy to their own side. Participation, first-payment ownership, cancellation and the single combined reward are independently tracked. Grey Council Fleet restrictions apply to initiation.
- **Tyranny Enthroned (1572)** can be initiated only in the Conflict round by the ISA President's controller. Diplomacy, Intrigue and Military participate. Its converted Global Aftermath locks the current President entry onto the controller's ambassador, delegates each separate ISA ballot, prevents other ISA members rotating the controller's fleets, increases existing nonzero character/fleet abilities, and grants power per ISA member. The successful Global Aftermath conversion still occurs if the President left before Resolution; only that unavailable reattachment is skipped. Suppression suspends these effects. President removal and re-entry while suppressed cannot reconnect a new entry to the old lock. Converted aftermath and President transfer receipts keep To the Victor transfers coherent.

## Timing and continuity

Each dual card has one physical source and two actual native conflict records. Each record has its own commitments, totals, initiation receipts, cancellation and aftermath window. Targets are copied before sibling finalization. Canceling one does not cancel its sibling. Source cleanup waits for the remaining conflict. Joint results wait for both outcomes and are applied once, including when the final outstanding outcome is cancellation. Late cancellation also cleans up a retained physical source when its own aftermath window has already finished. Further Gains cannot target these dual conflicts; Taking Credit cannot target The Great Machine.

New state contains public conflict/source references, entry generations, race usage, sanction dates and result receipts. It adds no private card identities or hidden target state.

## Adjudication evidence

R1: local Psi Corps rulebook v1.3b (2000-03-10), project clarifications and decisions. RE: published-card errata only; no matching correction in the retained 2006-11-10 text. R2: compiled rulings retained under `packages/card-catalog/data/rulings-r2.json`, SHA-256 `3e054f5b18a8594b2ecdfb97b94ef3f1752d1bc541fa8ccddbfd107c82197779`. R3 Published Cards Errata access was attempted on 2026-11-18 and was inaccessible. R4 was used only as an index.

- R2:p21:e11 (1999-01-12): separate dual conflicts, independent cancellation and aftermaths.
- R2:p45:e11 (1999-10-05): Further Gains excludes dual conflicts.
- R2:p110:e11 (2000-05-14), p110:e12 (1999-10-05), p9:e11 (1999-08-23): Sleeper condition/attachment continuity, neutralized acquisition discard and no Approval of the Grey promotion.
- R2:p121:e8 (2000-08-02): Grey Council Fleet bars The Great Machine initiation.
- R2:p121:e9 and p70:e7 (1999-12-22), p10:e5 (1999-04-12): both Machine types count for Master of All and As It Was Meant To Be.
- R2:p118:e1 (1999-03-30): Taking Credit excludes the combined Machine reward.
- R2:p127:e13 (2001-02-20), p128:e1 (2000-05-11): Tyranny's “other ISA member” correction and separate member ballots.

## Validation scope

`phase4-late-conflict-six.test.ts` contains native declaration, participation, resolution and result assertions, with saved-state restarts; independent cancellation, second-conflict losses and two actual aftermath play histories; exact President entry continuity; sanction receipt reversal; and native To the Victor transfers. Four card-matrix routes use the same native flow. Type interaction uses each actual sampled enabled character and fleet from the full pool, preserving printed abilities and marks and making an actual participation attempt. Property coverage restores the same engine, repeats the flow, compares authoritative and both recipient projections, then restarts the snapshot.

Both combined mutation variants detected all six families. Native, restart, sampled-peer and full-suite checks passed; see [final batch validation](final-forty-checkpoint-20261118.md#final-validation) for results and retained evidence.
