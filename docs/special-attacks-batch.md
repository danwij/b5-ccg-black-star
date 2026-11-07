# Special character attacks — 21 October 2026

Ruleset: `published-original-v1`. Exactly five owner printings: Bloodhound (`owner:151`), Gyor (`owner:614`), Laurel Takashima (`owner:779`), Lovell (`owner:836`), Tu’Pari (`owner:1568`). Raw printings and artwork remain unchanged. Coverage maps each exact printing/text to a typed behavior.

## Worksheet and evidence

The implementation specification §7.2–7.3 separates special permission from ordinary participant attacks and requires positive current abilities, pre-damage exchange and real response boundaries. R1 *Psi Corps v1.3b*, 10 March 2000, p21, supplies those attack/damage rules, the own-faction and neutralized-target prohibitions, Strife and simultaneous return damage. C16–C18 preserve effective/source abilities and leader distinctions; C24 scopes resistance to attacks.

R2 `p127:e6` (5 January 2000) restricts retaliation against Tu’Pari to the original attack ability. `p127:e7` (29 April 1999) assigns highest-ability ties to the target and forbids spending influence if the selected ability cannot be used. `p127:e8` (8 December 1998) and `e9` (22 January 1999) require a positive current attack ability. `p66:e10` (11 November 1998) permits Lovell’s ordinary participant attack without his special discard. `p74:e4` (21 December 1998) preserves Minister Verano’s attack prohibition against special attacks too.

The local published corrections in `rule_books/2. Enginechanges.md` contain no matching correction to these five. Engine functional changes are excluded. R3 Published Cards Errata was inaccessible through the web tool on 21 October 2026; no remote verification is claimed. R4 is an index, not an overriding ruling. Owner text supplies the individual predicates and costs below.

- Bloodhound: Multiple identity retained; Human or Neutral teep target; apply five influence and rotate; Psi exchange; Psi Corps characters remain prohibited for ordinary and special attacks. A completed special declaration grants characters of the target’s faction Psi retaliation against this Bloodhound entry.
- Gyor: two attack damage resistance; rotate for Diplomacy attack against a character with Doom; completed declaration grants any opposing character Diplomacy retaliation against this entry.
- Tu’Pari: apply eight influence and rotate; use the victim’s highest current ability. Defender selects all tied highest abilities, including one the attacker cannot use. That unsuccessful selection restores the attacker’s opportunity without payment/rotation. Successful declarations grant original-target-faction retaliation using the selected effective ability.
- Lovell: separate ordinary participant and special Human-target Intrigue declarations. Only the special attack discards Lovell after the exchange; return damage still resolves.
- Laurel Takashima: rotate and choose any non-ambassador character. The recipient gets a separate optional special attack using its victim’s highest current ability, and is discarded after making it. This completed grant survives source removal/blanking and recipient blanking, expires at end of turn, and never follows recipient re-entry. Laurel’s printed Psi Corps affiliation, marks and normal admission requirements remain intact.

## Shared authority and lifecycle

`SpecialAttackSpec` describes fixed/highest ability, optional influence cost, race/teep/mark filters, retaliation scope and attacker discard. `:special` declarations remain distinct from `:outside` racial/retaliation attacks and ordinary conflict IDs. A recipient that already has a printed special attack gets an additional `:granted` choice for Laurel’s permission, Players can choose an ordinary attack without accidentally paying a special cost or discarding Lovell.

`special-attack-ability` is a public serialized defender decision with both entry generations. Validation/payment happens through the authoritative command path; nested source-ability conversion retains the selected effective ability. Insufficient influence, illegal targets and stale entries cannot rotate or spend. Printed and granted permissions feed legal menus and final validation.

`specialRetaliations` stores completed declarations against the source entry, the selected ability and (where applicable) the original target faction. It grants an ordinary action opportunity when a ready eligible opposing character acts, never an immediate extra action or a conflict commitment. No printed expiry is invented for these retaliation permissions; re-entry invalidates old generation grants. Multiple legal retaliation abilities remain selectable. Existing own-faction/neutralization/blanking restrictions continue to apply independently.

`grantedSpecialAttack` stores recipient generation, explicit turn expiry and typed permission. The new activated target filter excludes actual ambassadors. Granting permission is not itself an attack. Ordinary attack choices do not consume the grant or force the special discard.

Exchange uses existing damage, Strife, resistance, neutralization, ability conversion and pre/post-attack contingency machinery. Saved attack context retains mandatory special discard across responses. These character actions are not event plays: Not Meant to Be does not reverse them, and no event reversal/no-op receipt is fabricated. Breaching Pod remains blocked until event-paid leader targeting and event-effect reversal are fully represented.

## Validation

Focused command fixtures cover legal entry, actual menus, illegal neighbors, payment, current ability, source/target departure, source and recipient blanking, source/target generations, full snapshot/projection replay, source conversion, resistance, Strife, faction-scoped retaliation, end-of-turn expiry, ordinary Lovell attacks and Danger Sense. A real MatchSession fixture exercises attacker and defender ownership of the public choices. All five enter the five-layer matrix with character type sampling; illegal fleet targeting has dedicated tests.

The focused suite has 83 passing tests and the MatchSession suite has one. TypeScript reports the existing 278 diagnostics; a diff-mapped audit found none on changed lines or in the new files. The final run passed all 10,238 tests in 10 files, including 9,837 five-layer matrix checks, the 83 focused tests, the client choice test, and racial/outside attacks, combat, ordered combat, targeted actions, ability conversions and client targeting regressions. No matrix layer or declared type sample was skipped. `git diff --check` passed.

A definition-field audit confirms exactly these five coverage/behavior changes and no changes to the other 1,724 definitions or to any raw printing field. Triage, owner-pool coverage, blocked inventory and the 53-package backlog were regenerated: 652 enabled / 1,064 blocked / 13 overlay-linked of 1,729. The backlog now assesses 35 remaining blocked printings with 1,029 unreviewed. The stale Kha’Mak planning note now reflects its completed direct-rating accounting. No commit, push or deployment was performed. `.task-lifetime-baseline.json` remains absent.
