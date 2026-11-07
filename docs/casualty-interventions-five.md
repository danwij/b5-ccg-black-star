# Casualty interventions five

The batch implements exactly owner:477 Expendable, owner:1081 Permanent Wound, owner:1419 Subversion, owner:1422 Suicide Run and owner:1521 They Are Not For You. Starting owner coverage was 1067 enabled / 649 blocked / 13 overlay-linked; generated coverage is 1072 / 644 / 13. Status: COMPLETE. All implementation, validation, documentation and generated audits are complete. No additional batch or commit is authorized by this completion.

## Sources and reviewed decisions

R1, original rules v1.3b (2000-03-10), governs supporting rows, Limited/Unique identity, original-owner discards, protected ambassadors, damage, neutralization, healing and Participant aftermaths. The historical rules and current reviewed clarification/decision registries contain no named override for these five. RE's published-card section has no named correction; Engine functional changes are excluded from the original profile.

The retained R2 compilation (2001-07-17; SHA256 3e054f5b18a8594b2ecdfb97b94ef3f1752d1bc541fa8ccddbfd107c82197779) supplies these dated decisions:

- p39:e8 (1999-08-10): Expendable does not erase the action ban after neutralization this turn.
- p115:e12 (2000-01-11): Suicide Run counts characters, not their combined costs.
- p115:e13 (1999-11-02): supporting means the supporting row, independently of conflict support/opposition.
- p39:e12 (Exploration) and p82:e8 (1999-07-30, Not Meant to Be): printed-text discard requirements are reversible direct text; orange-bubble influence costs remain paid. Discarded characters and the Subversion hand payment therefore have scoped receipts.
- p134:e10 (2000-05-22): Vorlon Rescue discards Permanent Wound; damage removal without healing can remove its damage, but a surviving Wound reimposes one normal damage. Vorlon Rescue's typed removal is explicitly non-healing; ordinary healing retains the floor.

The R3 published-card errata mirror at https://b5quest.pbworks.com/w/page/12224393/Published%20Cards%20Errata was inaccessible during review. This is a source-access limitation, not a claimed fresh remote audit. R4 is an index, not an independent ruling. Bloodied but Unbowed remains outside this batch pending separate base/current Military review.

## Behavior worksheet

All events use typed authoritative `casualtyTreatment` operations. Normal event influence payment, protection, targeting and reversal admission remain authoritative. Selections bind source, target and payer entry generations; hand selections also bind the private hand key. Snapshot restoration resumes the same decision. Illegal, foreign, duplicate, stale or changed entries cannot spend or apply effects. Other seats receive no private hand menu. Simultaneous discards retain owner-selected ordering and immediate discard responses.

### owner:477 Expendable

Cost 1. Select a neutralized Inner Circle character with current Conspiracy marks, including another faction's character. Choose an own supporting-row character loyal to the acting race, or explicitly decline the optional sacrifice. Neutralize and discard that payer, heal the recipient's normal and severe damage, unneutralize and ready it. Persistent healing restrictions still apply. Already neutralized supporting payers are legal unless intrinsically protected from discard. The recipient's historical same-turn neutralization remains recorded, so readying never authorizes a forbidden further action. Declining still pays the event's orange cost.

### owner:1081 Permanent Wound

Participant aftermath, cost 0. Admit an actual participant character or participant leader damaged this turn, including a healed participant; old-turn damage is insufficient. Severe as well as normal damage records occurrence. Attach the aftermath and derive a fixed minimum of one normal damage, not an additive bonus. Ordinary healing removes only damage above that floor and creates receipts for the amount actually removed. Locked-only damage does not offer a useless Heal action. Blank/departed sources stop enforcing the floor without automatically healing existing damage. Non-healing removal bypasses it, followed by boundary reimposition if the source survives. Reimposition records actual damage occurrence and can neutralize, but is not attributed as a resolved-conflict recovery casualty. Low-ability supporting recipients may subsequently be discarded under normal neutralization rules; matrix probes preserve that legal outcome.

### owner:1419 Subversion

Cost 7. Privately discard a Limited (including Unique) character of the acting faction's race from hand. Match exact printing identity, not every version of a personality. Discard matching supporting copies across factions, then demote matching Inner Circle copies. Protected ambassadors are excluded by R1; event protection and supporting-copy irrevocability are respected. Matching cards need not exist. The hand payment and direct discarded/demoted copies have ordinary scoped reversal receipts.

### owner:1422 Suicide Run

Cost 0. Select a supporting-row character with a defined printed cost. Discard exactly ceiling(printed cost / 2) own supporting-row characters, then discard the target. This is a count, not a sum of payer costs; a zero-cost target needs zero victims. Neutralized payers remain eligible subject to native discard restrictions. A target among the acting player's selected victims is discarded once. Inner Circle characters merely supporting a conflict are not legal targets. Explicit multi-selection confirmation is exercised through the real client interaction.

### owner:1521 They Are Not For You

Cost 8. Select a non-Ambassador Inner Circle character with current Shadow marks. Capture that mark count, neutralize, and apply that much severe damage through the native damage/protection pipeline. Blank its effect text for that exact entry and neutralization sequence until it becomes unneutralized. The flag persists across turns and event departure; healing followed by a later new neutralization cannot reactivate the old flag. Reversal removes only its own blanking, direct damage and newly imposed neutralization, preserving pre-existing neutralization.

## Shared hooks, lifetimes and reversal

`casualty-selection` is a serialized authoritative decision; `casualtySelection` is temporary trusted source payload and is removed after application. `lastDamageTurn` tracks real normal/severe damage and resets on new entry. `neutralizationBlanking` binds an entry generation and neutralization sequence; derived text queries observe it. `hostNormalDamageFloor` derives the maximum active attached floor, with reconciliation at command boundaries. The `withoutHealing` damage-removal flag distinguishes Vorlon Rescue's sourced exception.

`casualtyDiscard` restores only the same still-discarded entry; it does not restore an entire match snapshot, discarded attachments or indirect reactions. `casualtyReady` reverses only an unchanged same-turn rotation history. The native hand-discard and demotion receipts handle Subversion. A Civil Servants recovery of Suicide Run victims is an indirect consequence and remains intact when the event is reversed; its payments are not refunded. Aftermath-origin floor neutralization is excluded from conflict-recovery attribution without inventing foreign conflict identifiers.

## Validation

- 53 native legal, illegal, distinguishing interaction, history, snapshot and applicable event-reversal tests.
- Five public client interaction tests through MatchSession, including genuine multi-select confirmation.
- All 49 existing revival tests, including Vorlon Rescue composition, pass. The former assertion that Permanent Wound was blocked is updated to its fully implemented status.
- All 50 exact-printing cases across the five card-matrix layers pass, including actual sampled participant bodies and their legal low-ability casualty outcomes.
- TypeScript no-emit check passes.
- Both default-deck tests pass. Coverage, triage, blocked inventory and backlog regenerate successfully. An exact comparison against the prebatch 1729-printing pool finds only the five intended behavior, coverage and coverage-note changes; raw printing data is unchanged.
- Full suite: **27,430 tests / 322 files passed**, including **18,725 five-layer matrix cases**, with zero failed or skipped tests (1068.10 seconds). Commands: `npx vitest run --maxWorkers=2 --minWorkers=1 --reporter=default --reporter=json`, `npm run typecheck`, `npm run test:decks`, `npm run coverage:cards`, `npm run triage:cards`, `npm run inventory:blocked`, `npm run backlog:cards`.
- `git diff --check` passes for this batch's tracked files. Independent card-text-outline/client rendering changes appeared during finalization and were left untouched; their CRLF whitespace warnings are outside this batch. The full-suite result above applies to the tested batch snapshot, before those independent changes. No unfinished implementation or validation remains in this batch. Existing work is preserved; no commit, push or deployment was performed.
