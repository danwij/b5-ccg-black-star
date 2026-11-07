# Nightwatch batch — completed

Ruleset: published-original-v1. Exact owner printings: Xenophobia (1709), Newton's Third Law (994), Malcontent (859), Nightwatch Collaborators (999), Sniper (1371). Starting coverage: 777 enabled / 939 blocked / 13 overlay-linked. No raw printing data was modified. Prior foundation work is preserved; no commit, push, deployment or cross-chat message was performed.

## Reviewed sources

R1 Psi Corps v1.3b (10 March 2000), character bold ranks/text and marks, Action and Ready requirements, racial loyalty, attacks and glossary Boldface (local rule_books/1. B5r13.md line 1824: boldface text cannot be blanked). Reviewed local RE published errata scope, C-series and current decisions. R2, the dated entries in the 17 July 2001 compilation, distinguishes printed Nightwatch from becoming Nightwatch:

- R2:p79:e11 (25 April 2000): already printed Nightwatch does not trigger Collaborators; gaining the designation through Our Own People First, Xenophobia or Newton's Third Law can do so.
- R2:p79:e12 (6 April 2000): replacement preserves transferred marks but the replacement must separately become Nightwatch to receive a new benefit.
- R2:p80:e1 (14 February 2000): an already Nightwatch replacement does not qualify simply by replacement.
- R2:p80:e2 (17 December 1999): losing Nightwatch does not remove the earned benefit; reacquiring it can earn another.
- R2:p80:e3 (8 November 1999): Our Own People First causes the ambassador to become Nightwatch.
- R2:p85:e10 (27 January 2000): adding Nightwatch to a character already possessing it fizzles and supplies no Collaborators trigger.

The local packet and raw printings remain the sources. R3 was inaccessible when retried earlier on 24 October; no additional erratum is claimed. The separate Thug replacement/temporary-mark ruling is outside this selected batch and must not be silently generalized.

## Shared foundation and audit

The typed grantTrait operation stores unique, source-attributed acquired bold text on the recipient entry. Central effectiveTraits/hasCharacterTrait queries consume it; raw catalog data remains unchanged. A trait survives granting-source departure, control changes of the same recipient entry, neutralization and text blanking (R1 Boldface). Leaving play/new entry removes it. Semantic duplicate checks handle actual catalog strings such as "Nightwatch. Media."; duplicate/printed designations do not produce acquired receipts. Event reversal removes only the exact acquired grant, without touching an unrelated grant or later entry. Optional fields keep older snapshots loadable.

Authorized projections expose current acquired names without internal grant/source ids; hidden opposing cards omit them. Shared card-face data appends an acquired-text line without replacing the printing. Native client choices test the acquired line with Xenophobia and the real cards. Semantic tests are not a claim of visual browser inspection.

Audited existing Nightwatch consumers. Mister Welles' population counts and the generic Inner Circle trait counts now use possessed traits and retain bold traits on blanked members. Trait-requiring aftermath targets now use effective traits. Alien Scum rotation, Silent Majority targeting/rotation, Nest of Vipers promotion and Deep Agent already use the central query; Pierce Macabee's named condition refers to the conflict's trait rather than a character's newly acquired designation. The wider existing regression suite remains part of validation.

## Complete card worksheets

### Xenophobia — owner:1709

Action Round event, printed cost three. Human factions, including Human Psi Corps factions, cannot play it. Target only an in-play controlled character currently loyal to the actor's race; a controlled Neutral or foreign-loyal character is ineligible. Shared legality, target menus and final execution all recheck loyalty, control and entry. Grant permanent Nightwatch to that entry. Permanent is not Irrevocable: native Not Meant to Be can remove the grant while preserving the printed payment and a separately earned Collaborators benefit.

### Newton's Third Law — owner:994

Native face-down contingency placement requires a controlled character currently loyal to the placing faction's race. That is a placement condition, not a continuous discard rule. Reveal is optional in the existing postAttack window, only when that host actually attacked a character with a different racial loyalty. Leading, participating, being attacked and attacking a fleet do not qualify. Neutral is not a race and is loyal to no race (R1 lines 713–714), so a Neutral victim does not satisfy the foreign-race requirement.

Attack context retains the actual attacker entry, both racial loyalties and defender type through exchange and post-attack removal. A defender discarded after the exchange cannot retrospectively change this predicate by resetting its acquired loyalty. A departed/returned attacker cannot answer an old attack. Reveal uses native once-per-occurrence identity, discards the contingency, grants Nightwatch through the common operation and preserves attack cleanup around any Collaborators choice. No fabricated conflict or participant is created.

### Malcontent — owner:859

Multiple. Only native sponsorship changes loyalty to the sponsor's race; put/return/replacement do not repeat that trigger. While Nightwatch and text-active, gain +1 Diplomacy and +1 Intrigue. During attacks, add three outgoing damage against a target not loyal to the controller's race. This is evaluated from current controller/target loyalty, rather than the attacker's own acquired loyalty. No bonus to return damage. Native attack modifiers, Strife and resistance/damage pipelines handle the actual exchange. Blanking suppresses these conditional benefits while retaining bold Nightwatch itself.

### Nightwatch Collaborators — owner:999

Multiple, with a typed maximum of one controlled copy per faction; sponsorship, entry and transfer use the shared custody admission gate. A real acquired-trait transition on a controlled character creates one serialized benefit occurrence. Printed Nightwatch, ordinary entry of an already Nightwatch character and duplicate trait grants create none. A blanked source does not observe new transitions.

The occurrence captures its chooser, source and recipient entry. A distinct public choice grants +2 Diplomacy, +1 Intrigue or a Conspiracy mark through native permanent-modifier/mark operations. The earned consequence is independent of later Nightwatch loss, source departure or the event's printed-text reversal; reacquiring after an actual loss can create a new occurrence (R2:p80:e2). A departed recipient entry receives nothing. An already-created trigger is not lost merely because its source later leaves. The serialized suspended pending decision is restored after the benefit, retaining event/action/response ownership and attack context. The native continuation does not introduce an extra action opportunity or generic response stack.

The earlier Our Own People First/John Sheridan/Mister Allan printings remain separately blocked for their own full behaviors; this batch does not claim to enable them. Their R2 distinctions are represented by the shared acquisition/printed-versus-gained rules and existing replacement/mark transfer authority, rather than partial owner mappings.

### Sniper — owner:1371

Multiple; sponsored loyalty only. While Nightwatch and text-active, gain +1 Intrigue and one possessed Strife mark. The mark is a live conditional grant in the shared attached/conditional-mark accounting, not a permanent token. It is visible to faction and character queries, damage calculation and native purge/reconciliation; loss of the condition or blanking removes it.

While Nightwatch, rotate and apply four to deal one non-attack damage to a target character. Reduce cost by one when the target is not loyal to the controller's race (including Neutral), and one when that race is at war with the target's race. Current racial war state uses the native relation query. Pricing is evaluated again at commitment; available actions consider actual affordable targets below the four-point base. Target choices show their actual costs. Source/target generations, source trait, normal rotation requirements, affordability, current loyalty and war state are rechecked before payment/effect. Damage uses the ordinary authoritative damage pipeline; the Strife mark does not add damage to this non-attack effect.

## Implementation hooks

EventBehavior adds actor-race and own-loyal-character gates. ContingencyBehavior adds loyal placement and an actual foreign-character post-attack trigger. Self-trait ability arrays, conditional self marks and trait/racial attack modifiers share existing calculations. ActivatedBehavior.targetRaceDiscount uses one pricing helper for legality, choices and payment. Behavior.maxControlledCopies gates actual custody independently of sponsoring-player quotas.

MatchState.traitBenefits and traitBenefitResume are optional serialized continuations. Source observation occurs at acquisition; earned effects resolve independently and are not incorrectly folded into the granting event's reversal ledger. ContinuousAbility explicitly permits the already supported permanent modifier duration. Existing core source/recipient lifetimes, modifier prohibitions and mark compatibility remain authoritative.

## Validation

Passing focused checks: 47 full-card tests, 19 acquired-trait foundation tests, three native semantic-choice tests, two shared card-face tests, and 80 selected-printing matrix cases across all five layers. Covered legal/illegal Human and loyalty requirements; acquisition/duplicate/printed/lost/regained states; actual source/recipient entries; source blanking/departure; every benefit choice; serialized event and post-attack continuations; native Not Meant to Be; sponsored versus returned loyalty; controller-versus-character race; conditional Strife/purges; current target prices, cheap legal targets, cost previews, stale source conditions and shared mark-count agreement.

Full regression passes 18,620 / 18,620 tests, including 12,969 enabled-card matrix cases. All 80 matrix cases rooted in the five selected printings pass. Type checking retains 260 pre-existing diagnostics with none on changed lines or in new files. The final audit against the turn-start owner pool confirms exactly owners 1709, 994, 859, 999 and 1371 changed, solely in behavior mapping, coverage state and coverage note; all raw printing fields are unchanged. Triage, owner-pool coverage, blocked inventory and backlog were regenerated: 782 enabled / 934 blocked / 13 overlay-linked / 1,729 total; 77 work packages, 32 assessed blocked and 902 unreviewed. git diff --check passes. Existing foundation work is preserved; changes remain uncommitted.
