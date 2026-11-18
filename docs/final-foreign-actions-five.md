# Final foreign actions: five card worksheet

Ruleset: `published-original-v1`. Reviewed 2026-11-18. Exact card-face guards are in `packages/card-catalog/src/final-foreign-actions-bindings.ts`; owner-pool metadata is not rewritten to make a guard match.

## Evidence and decisions

R1 is the local 2000-03-10 rules booklet (`rule_books/1. B5r13.md`), especially Action Details p12, participation/rotation, race loyalty p20, and the “You or Your” glossary p38–39. The 2006-11-10 Rules Enhancements document is used only for published-card errata. No selected-card erratum was found there. Dated R2 entries are preserved in the batch's `final-foreign-actions-rulings.json`; the packet is dated 2001-07-17. R3 published-errata retrieval was attempted on 2026-11-18 and was inaccessible. R4's online rulings PDF is a finding index, not a replacement for the dated local R2 entry.

* R2 p18:e10 (1999-04-19), p95:e4 and p106:e1 (1998-11-25): Puppeteer does not put its target into the directing player's faction. Chosen of God and Seizing Advantage continue to see physical faction membership.
* R2 p139:e5 (2000-04-06): Puppeteered Edgars attacking a teep in his original faction still affects that original faction's teeps. Action authority is separate from physical faction membership.
* R2 p116:e10 (1999-07-12): Sworn's foreign Inner Circle character can sponsor into the directing player's faction as if it were that player's Inner Circle character.
* R2 p123:e1 (2000-05-09): Messiah affects the enhanced ambassador's faction, including when another player sponsored the enhancement.
* R2 p29:e10 / p78:e12 (1999-02-15): acting as if controlled does not establish actual control for New Priorities or similar conditions.
* R2 p97:e5 (1999-11-30): replacing Draal with the Caretaker does not retain original Draal's Ranger trait. R2 p33:e4 concerns original Draal, not the Caretaker.

Owner adjudication, 2026-11-18: Draal can direct every recognized Zathras spelling and The Family Zathras group. The later owner clarification makes the family semantic across all rules: all nine published characters and the Family group are recognized by one canonical helper. Character-specific wording still excludes the group, including the twelve-character limit, character replacement, character ability bonuses, Not The One and the Caretaker's character sponsorship discount. The director may choose public actions legal for the actual controller, including support, attacks and printed abilities. Foreign-hand sponsorship is excluded: this effect supplies no permission to see another player's hand. There is no private-holder handoff. The actual controller supplies the forced action's ordinary resources; the directing player pays the Caretaker's five-influence fee. The source's physical owner/controller and faction membership remain unchanged.

## Shared action contract

The native action registry records the actual performer at offer construction and at standard native entry points. It covers basic actions, Inner Circle sponsorship/promotion and native printed/attached permissions; a faction or event action is not admitted merely because it appears in an action menu. Every source retains its native role, race, ability, targeting, neutralization, timing, cost and prohibition requirements except for the printed authority/rotation permission being supplied.

A generation-bound foreign frame separates director, action faction, payer, physical controller and granting source. Physical control is never temporarily swapped. Native derived abilities and effects referring to cards in a faction continue to use actual physical membership. Draal's nonrotating “YOU may” five-influence permission is a faction action, not an action performed by Draal: it supplies neither a Messiah character-action category nor a Credit Chip discount on Draal. Borrowing Draal as a character does not borrow that faction permission. The actual Zathras performs and receives credit for the resulting native action. The actual action faction owns sponsorship entries and private zones; Sworn/Puppeteer/Racial acts-as-own use the director's faction, while Draal uses the actual controller's faction.

Forced rotation is paid and performed once. The following native action may consume that same rotation, without a second influence surcharge or a temporary readying of the card. Normal rotation side effects and personal aftermath surcharges remain in the common rotation path. Sponsor, promote, build, healing, participation, attacks and generic source abilities use the actual performer's payment scope, including Credit Chip's aggregate reduction and Corporation's independent willing-player decisions. Source departure or re-entry does not grant a fresh lifetime to an uncommitted action.

`foreignCharacterAction`, `nativeCharacterActions`, and `nativeCharacterRotations` are private MatchState provenance. Payment keys and selected native option IDs remain private. No foreign hand source list is exposed by Draal. Its paired hidden-state regression changes a foreign hand definition while retaining the same public state/count and requires the director's menu and projection to be identical.

## Card clauses

### Draal the Caretaker — owner:402

* Must replace actual Draal. Transfer enhancements and aftermaths without replaying their entry effects; do not retain Draal's intrinsic Ranger trait.
* Cannot be attacked before he has actually attacked in the current turn. The test uses a native attack, not a fabricated attack-history receipt.
* Native rotating source ability supplies exactly five support or opposition to an actual Babylon 4 conflict, without making Draal a participant. The shared Babylon 4 predicate also recognizes printed Babylon 4 conflicts such as Time Jump.
* Sponsoring a Zathras character costs two less, with ordinary Inner Circle eligibility and rotation. This is not the unrelated no-rotation named-sponsorship permission.
* Pay five to direct a legal public action of a Zathras or Family Zathras. Native Family recovery puts publicly discarded cards into their physical owner's hidden hand; it does not reveal the resulting hand to the director.

### Puppeteer — owner:1171

* Require seven Shadow Marks; target a physically opposing Ready non-ambassador character with a defined printed influence cost.
* Apply that printed cost, plus any independent mandatory costs, then physically rotate the target once.
* Perform one legal native character action as if it were the directing player's character. A foreign Inner Circle source can sponsor/promote using that player's cards and resources; this does not make it a card in that faction for other effects.
* Reversal tracks the exact entry, physical rotation and performed action. It cancels live ongoing participation/supplied strength/leadership/continuous dependencies without undoing completed protected building, sponsorship or other permanent results. A later entry or later action disposition cannot be overwritten.

### Racial Ties — owner:1188

* Entry target is a supporting character loyal to the receiving character's faction race. Neutral is not a race and is not loyal to a race (R1 p20).
* A player of that same current race may apply five, rotate the target and cause one legal native action as if it were that player's character.
* The fee, rotation surcharge and native action costs belong to one aggregate host action. The prepaid rotation is consumed once. Entry restrictions do not silently become new continuous discard conditions after promotion.

### Sworn to Shadows — owner:1438

* Entry target is a non-ambassador with at least one Shadow Mark. The enhancement supplies one additional printed Shadow Mark and two Intrigue to its host, without counting its icon twice.
* Admission compares the directing faction's Shadow total strictly against the character's actual faction total. A tie fails; the player need not also be the global leader in Shadow Marks.
* Source text/attachment and current faction totals must still support an uncommitted grant. Physical owner/controller remain unchanged. The dated foreign Inner Circle sponsorship ruling uses native sponsorship, not a special reduced action list.

### The Messiah Effect — owner:1497

* Irrevocable. Entry requires an ambassador with at least five marks of one type, including Doom where otherwise legal.
* Supporting characters in that ambassador's actual faction cannot rotate until the target has physically rotated that turn. A sustained prior-turn rotation is not a new rotation occurrence.
* Supporting characters can perform only the target's native action category that turn. Support and opposition are one R1 action category; participation must use the same conflict. This restriction does not grant an otherwise unavailable action.
* Actual action/rotation occurrence and exact entry are tracked independently of whether a card later readies. Canceled ongoing actions do not supply an active matching action.
* The receiving player may discard it by purging non-Doom marks from the ambassador equal to twice current unrest. Mixed types are allowed; Doom is never a payment choice. Native Fate purge replacement and mark prohibitions apply. Zero unrest needs zero marks.

## Native and matrix acceptance

`phase4-final-foreign-actions.test.ts` covers both ordinary and serialized-restart paths, including stale-source rejection with its required append-only failed-command receipt. `phase4-final-draal.test.ts` independently covers native replacement/attachment transfer, the printed discount, real attacks opening protection, and Babylon 4 strength.

All five matrix subjects use native mechanism/role fixtures, same-engine restore/replay properties, and the actual default five sampled enabled characters: Non-Aligned Fanatic, Number One, Ranger Initiate, Underground Leader and Administrator Drake. Puppeteer exercises their actual printed attack bonus, supplied strength/cost/ready skip, Multiple participation, nonparticipant opposition and Psi Corps discount respectively. Racial Ties uses actual loyalty rejection plus a genuine positive witness in the same engine where a Neutral sample is ineligible. Sworn and Messiah use actual native hosts/followers with their printed abilities retained. A Ranger sample cannot receive a fabricated Shadow Mark: it is rejected under the real faction prohibition, then is neutralized through native combat and discarded at ordinary Draw cleanup before the same-game legal Sworn witness.

Draal additionally samples actual conflicts and groups: public native declarations distinguish Time Jump's printed Babylon 4 trait from ineligible conflicts, with an actual Babylon 4 positive witness in the same game; non-Family groups are rejected with native Family recovery as the positive witness. No unrelated card-type channels are invented solely to multiply test coverage.

The batch retains two combined mutation variants. Each subject has an effect suppression mutation that keeps the native legal route, and an independent mutation rejecting a known legal route. Both require the subject's native/mechanism and actual sampled-peer witnesses to fail. Exact edits are in `final-foreign-actions-canaries.json`; generated metadata and guards are retained.

## Canonical Zathras family audit

The owner's further 2026-11-18 clarification applies semantic family recognition to every rule concerning these cards. `packages/engine-kernel/src/zathras-family.ts` recognizes the nine exact published character names (with typographic apostrophe normalization) and The Family Zathras group for wording about Zathras cards. It does not add an invented printed/acquired trait. Near-names and a group merely named Zathras are excluded.

All production consumers were reviewed: engine lab/entry/identity cap, replacements/return eligibility, Not The One, Draal targeting/discount, Family sponsorship/recovery, Z'athras targets, Major Krantz targeting/continuous discard, and stats Family ability recipient/count. Krantz's character target uses the character predicate; its “discard any Zathras cards” includes Family. Family's ability bonus and contributor count both require actual characters. Catalog guarded text mappings, coverage references and import backlog documentation do not perform additional semantic membership checks and retain raw printing data.

`phase4-final-zathras-family.test.ts` includes all nine published character positives, curly-apostrophe equivalence, near-name/wrong-type negatives, native Krantz return/discard with restart, and the character-only Family aura. The Personal Enemies regression natively plays the real Lost aftermath, then verifies its surcharge on ordinary sponsorship and leadership in subsequent native Action rounds.

The exact nine character names are **Zathras**, **Z'athras**, **Za'thras**, **Zat'hras**, **Zath'ras**, **Zathr'as**, **Zathra's**, **Zathras'**, and **Zathras Who Was**. **The Family Zathras** is the additional group in the card-family domain.

Printing identity and current type are separate. A converted enhancement keeps its Zathras family identity for card/printing rules; it is not a current character for Family aura counts, Not The One character costs/rotation, character-only targeting/sponsorship or character replacement. The conversion counterexample changes only the existing instance conversion receipt, with unmodified published printing metadata; native Hive tests independently prove that receipt. It does not fabricate a Gaim Zathras or an unreachable native conversion history.
