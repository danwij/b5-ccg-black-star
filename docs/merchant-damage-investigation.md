# Brakiri Merchant remaining at one Diplomacy

Investigated 9 November 2026, `published-original-v1`. Reported attacker: Rimush
(1252), current Diplomacy 3; target: Brakiri Merchant (165), current Diplomacy 2.
Counterintelligence belongs to the attacker. The owner identified Aggressive
Action as the conflict, ruled out attachments, Monks, Spin Doctors, Low Level
Conflict and faction enhancements, and then confirmed Safety in Numbers as the
opposing agenda. Its resistance explains the reported result. The remote
match/replay has not been inspected to establish its exact Inner Circle count.

## Confirmed engine defect: unrelated conflict supplied resistance

`monkAttackDamageResist` selected the first initiated **or resolved** conflict in
the entire match instead of the conflict of the current attack. Supplement
Security (1423) grants two points of resistance to its faction's characters when
attacked during an Intrigue conflict. If an unrelated Intrigue conflict appeared
first, it incorrectly reduced a Diplomacy attack as well.

The native reproduction uses actual Rimush and Merchant printings, a converted
Drakh faction, attacker-controlled Counterintelligence targeting a separate
Intrigue conflict, and defender-controlled Supplement Security. Before the fix,
the public Merchant projection is **not neutralized, normal damage 1, Diplomacy 1**.
Reversing the two conflicts' array order changes the outcome. This is a real bug
that matches the reported numbers, but it requires Supplement Security in play.
Before-fix evidence is retained at
`.b5-experiments/granted-text-damage-action-final/validation/.test-results/merchant-before-oTZbHS/vitest.json`.

The calculation now uses the actual attack's conflict ID. A read-only healing
survival forecast passes the conflict it is forecasting explicitly. No unrelated
conflict or resolved history can lend its type to the attack.

The same helper also kept Monks (937) active while its text was blanked, and
applied the controlled-character auras to return damage received by an attacker.
The helper now checks active source text and the attacked/attacking distinction.
Oversight Committee's separate table-wide Senator resistance is preserved.

Native regressions distinguish both conflict orders, an actual protected Intrigue
attack with an unrelated Diplomacy conflict first, source blanking, correct
controller, Monks' legitimate reduction, full return damage, and save/restore.
The old Supplement Security mechanism probe now supplies the conflict ID it means
to examine rather than relying on global array order.

Authority: supplied exact Monks and Supplement Security wording; R1 v1.3b,
“ACTION: Rotate to Attack,” “Damage,” and “Boldface”; specification blanking and
attack-context rules. No named correction appears in local RE or indexed R2.
The previously attempted R3 mirror remains unavailable; no new erratum is claimed.

## A legal explanation without attachments: Safety in Numbers

Safety in Numbers (1269) is present in the shipped Non-Aligned Coalition deck.
It can supply two points of damage resistance to an attacked participant without
any attachment, Monks, Spin Doctors, or Low Level Conflict.

This game's existing **OWNER-2026-11-02-SAFETY** clarification counts the faction's
Non-Aligned Inner Circle characters and rounds up after halving. It is an owner
clarification, not published errata; it is preserved unchanged. See
`requested-conflicts-and-agendas-five.md` and its exact-printing overlay.

The actual-card regression uses Aggressive Action's Diplomacy participation and
proves the whole two-attack pattern with three or four such Inner Circle members:
Rimush's three damage becomes one; a subsequent
Shar'kali (1348) attack with two Diplomacy deals zero. Brakiri Merchant remains
face-up at one Diplomacy after both attacks. The attack history records actual
damage of one and zero respectively. This is legitimate protection under the
configured ruling, not a Counterintelligence faction leak.

An unmodified Merchant has no first strike. Ordinary exchange packets are computed
before either card receives damage, and board/inspection faces are keyed by
instance and their full current face data. No bare Rimush-versus-Merchant
sequencing or texture-cache failure was reproduced.

The owner subsequently confirmed Safety in Numbers and Aggressive Action, and
ruled out faction enhancements. Aggressive Action is an Intrigue conflict that
allows Diplomacy participation; it does not itself grant damage resistance.
The confirmed agenda therefore explains the observed protection; the separate
Supplement Security defect was not responsible for this reported position.

## Validation

The full validation gate passed: 35,343 tests with zero failures or skips,
TypeScript checks, and the deck-library checks. Its preserved summary is
`.b5-experiments/granted-text-damage-action-final/validation/.test-results/2026-11-09T19-54-24-591Z-full-57488/summary.json`.
Afterward, the two Safety in Numbers cases were refined to use the confirmed
Aggressive Action conflict; production code did not change after the full gate.
That focused regression and the four involved cards' matrix coverage also passed:
`.test-results/2026-11-09T20-08-19-806Z-batch-85952/summary.json` in the validation
workspace. The local test server was reloaded with the fixes; no remote server
deployment was performed.
