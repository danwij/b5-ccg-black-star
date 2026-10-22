# Dynamic attack resistance — completed 22 October 2026

Ruleset: `published-original-v1`. Five enabled owner printings: Dangerous Game (`owner:310`), Elite Black Omega (`owner:437`), General Na’Tok (`owner:584`), Lady Na’Toth (`owner:773`), Time Stabilizer (`owner:1538`). Raw printing text/artwork remains immutable.

## Evidence and worksheet

The project implementation specification §7, C16–C18/C24/C49, and R1 *Psi Corps v1.3b* (10 March 2000) supply source/effective ability, direct opposition versus leadership participation, attack-only resistance, simultaneous exchange and enhancement “You/Your”. R1 pp21–24 define damage, participants, fully healed Teep status and personality exclusivity. The glossary on pp38–39 shifts “your faction” to the target’s faction when an enhancement targets another faction’s card.

R2 `p76:e10` (11 April 2000) explicitly identifies Na’Kal and General Na’Tok as one personality. R1 Personalities and the explicit named replacement identify the Na’Toth printings and Lady version as one personality. Normalization now shares personality keys for 584/962 and 773/964/965; distinct printing/card identity and raw fields remain intact.

R2 `p2:e3` (17 April 1999) bars further versions of a removed Limited card while leaving other copies in the deck. `p76:e3` (23 November 1999) says a replacement discarded later cannot ordinarily re-enter after the previous version was removed; an explicit return exception is required. Immediate replacement entry remains legal before that ban affects subsequent entry. The implementation retains the existing personality-removal ledger rather than treating incoming versions as permanently exempt.

General Na’Tok’s standalone “Remove Na’Kal” clause also applies on ordinary entry. The identical template in Coplann/Hedronn is clarified by R2 `p25:e8` (14 April 2000): predecessor removal/re-entry prohibition applies even when the predecessor was not in play and survives source blanking. Applying that template to General Na’Tok is an inference from the matching printed clause, distinct from the direct Na’Kal personality ruling. The hook removes an in-play predecessor and records identity/personality bans; it does not reveal or physically remove unseen deck/hand copies. Put-into-play removal does not gain replacement-only attachment/mark transfer.

Local RE published-card corrections contain no matching correction for these five; Engine functional changes are excluded. The R2 corpus was checked by subject and cross-reference. R3 Published Cards Errata remained inaccessible in this session; no remote verification is claimed. R4 is an index rather than overriding authority.

## Complete behaviors

- Dangerous Game: apply four influence and choose an active conflict. Direct opposers receive additional opposition and defender-only attack resistance equal to current initiator unrest minus one, floored at zero. Evaluate live per eligible opposing participant; supporters, attackers and mere leaders do not acquire an opposition role. Reversible event policy persists independently of the discarded event source, expires at end of turn, and is removed by Not Meant to Be while retaining the printed cost.
- Elite Black Omega: actual Psi Corps fleet admission; only a fully healed Teep may lead it. Positive current Psi is not required merely to retain Teep status after normal damage. Military may be committed directly in Psi and Intrigue conflicts, preserving source/effective Military. Resistance equals its current leader’s Conspiracy marks. Blanking removes its special text; illegal leadership cannot be sustained and is reconciled when fully healed Psi is lost or the fleet’s restriction resumes. Ending leadership removes current leadership effects without erasing prior participation history.
- General Na’Tok: ordinary sponsorship or optional Na’Kal replacement. Replacement transfers all attached cards, including hidden contingencies, plus placed marks. Old identity is removed/banned and the personality-removal ledger governs later entry. Ordinary entry also enforces the standalone predecessor-removal clause. Any actually led fleet gets one attack resistance per current Strife mark on General Na’Tok; source blanking, loss of leadership and departure remove that benefit.
- Lady Na’Toth: must replace a Na’Toth version, transferring all attached cards and placed marks. “Lady” is an effective trait in addition to her printed traits. Attack resistance uses the highest current tension toward Narn among races still being played, independent of the controller’s race. Do not use outgoing Narn tension or a sum across players.
- Time Stabilizer: target any character or fleet; ordinary per-host uniqueness remains. While that host participates in a Babylon 4 conflict, it gains one attack resistance per Time Stabilizer targeting a card in the host’s current faction, including its own copy. Leaders qualify as participants. Count printing identity even when another counted copy is blanked; blanking the granting copy removes its own effect. Source control does not override R1’s cross-faction “You/Your”. Removal reversal restores the live query without a new stored counter.

## Shared mechanisms and lifetime

`dynamicAttackResistance` uses live directional tension, actual leader marks, reversible conflict policy and active attachment/faction membership. `dangerousGameBonus` supplies the same amount to contribution and defense. Flat resistance enters the existing attack pipeline after rounded half damage, with Strife included in outgoing damage first; arbitrary non-attack damage bypasses it.

`fleetLeaderAllowed` is shared by menus, final command validation, sustain and post-effect reconciliation. `requireHostTypes` supplies a bounded typed character/fleet attachment filter through the existing any-in-play target interface.

`transferAllReplacementAttachments` and `transferReplacementMarks` explicitly expand named replacement without changing defaults for other cards. Host generation metadata is updated using the existing attachment transfer machinery; hidden state and attachment control are preserved. `removeNamedOnEntry` is a separate mandatory entry consequence, not a sponsorship discount, replacement transfer, or control-transfer trigger.

The matrix declares character/fleet/conflict/enhancement interaction samples where applicable, exercises actual entry/attack/participation commands, and covers negative target/type/leadership neighbors. Focused fixtures include event and enhancement-removal reversal, actual replacement menu, hidden-attachment/mark replay, the future-entry ban, source/target leaving and blanking, count-versus-text distinctions, half damage × Strife × resistance, and public MatchSession target choice.

Na’Far 959/960, G’Drog and Lennier remain blocked pending serialized optional damage protection; the any-damage Na’Far printing cannot use an attack-only shortcut. Caliban remains blocked pending sustainable Strife-damage suppression. New backlog packages record both groups without granting coverage.

## Validation

Final run: **10,394 passing tests in 11 files**, including **9,929 five-layer matrix checks**, **70 focused fixtures** and the public MatchSession choice test. Relevant regressions covered special attacks, combat/ordered combat, participation upgrades, targeted actions, continuous sources, sponsorship authority and owner-pool coverage. No matrix layer or declared type sample was skipped.

Triage, owner-pool coverage, blocked inventory and backlog regenerated: **657 enabled / 1,059 blocked / 13 overlay-linked of 1,729**. The backlog has 56 packages, 40 assessed blocked printings and 1,019 unreviewed blocked printings.

A definition-field audit confirms exactly the five coverage/behavior changes above, the five intended normalized personality-key corrections (584/962 and 773/964/965), and no changes to any raw printing field. `git diff --check` passed. TypeScript retains the known 278 baseline diagnostics; none occur on changed lines or in the new files. `.task-lifetime-baseline.json` remains absent. No commit, push, deployment or other-chat message was performed.
