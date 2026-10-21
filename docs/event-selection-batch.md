# Public event selections — 21 October 2026

Exactly five previously blocked owner printings are enabled for `published-original-v1`:

- **Attack Formation — owner:106**, `event.attack-formation`, printed cost 2. Choose at least two controlled fleets supporting or opposing the same initiated conflict. Both roles may be represented; leaders and attackers do not substitute. Only selected fleets gain +2 Military until end of turn.
- **Out of the Loop — owner:1052**, `event.out-of-the-loop`, printed cost 0. Choose any number of in-play cards sponsored this turn, including another player's cards; apply 4 influence per selected card and force rotation for no action. An already rotated card gains no further rotation. Sponsorship belongs to the current entry, survives control transfer, and differs from replacement or putting into play.
- **Rally to the Cause — owner:1194**, `event.rally-to-the-cause`, printed cost 0. Choose any affordable whole influence payment, then allocate that many available severe damage tokens among controlled cards. A payment exceeding the available tokens removes all available tokens. Zero is allowed. Normal damage, rotation and neutralization are not removed. This is severe-token removal, not fleet repair.
- **Security Crackdown — owner:1301**, `event.security-crackdown`, printed cost 0. Choose any number of Weapon enhancements; apply the sum of their influence costs and discard them through the existing reversible enhancement-removal pipeline. Printed zero and undefined cost remain distinct. The Weapon trait, not the card name, determines eligibility.
- **Subliminal Influence — owner:1417**, `event.subliminal-influence`, printed cost 9. Independently choose -1, unchanged or +1 for each outgoing racial/faction tension rating and unrest. All changes apply together after the final choice, using existing bounds and prohibitions. Reverse only the actual bounded deltas that have not already been reversed.

## Behavior worksheet and shared authority

All five use the ordinary Action-round event entry, identity, payment, effect recording, event history and response pipeline. `EventBehavior.selection` declares the choice family. Pending `event-selection` continuations contain source generation, candidate generations, selected option IDs and any chosen payment or directed deltas. The chooser is the acting player; no payment or effect occurs while collecting choices. Completion rejects duplicate IDs, stale sources/targets, changed eligibility, wrong cardinality, mixed-conflict fleets and unaffordable aggregate payments atomically. Public labels conceal face-down identities.

`CardInstance.sponsoredAtTurn` is written by `enterPlay` only for sponsorship and reset on other entry methods. It is optional for snapshot compatibility. A legacy snapshot without sponsorship-turn metadata does not fabricate current-turn eligibility from `lastEntryMethod`; normal sponsorship records provenance going forward.

Effects reuse continuous ability modifiers, forced-rotation provenance, severe damage removal and reversible enhancement removal. Completed effects survive event-source departure. Entry generations prevent later replacements from inheriting effects or receiving reversal damage; rotation sequence prevents reversal from erasing a later rotation. Orange-bubble payments remain spent, while printed-text influence applications are refunded by Not Meant to Be. The new `directedChange` operation references the existing tension/unrest change ledger, avoiding duplicate undo after ISN has already reversed a delta. Secondary consequences are not restored by a match snapshot.

The client now collects multi-option decisions locally before submitting one semantic `optionIds` set. Canvas buttons and the accessibility bridge show selection state, permit deselection and explicitly confirm zero targets. Maximum/minimum counts come from the server decision. Version, recipient or decision changes reset uncommitted selection; redraws and pagination retain it. Confirmation is guarded against duplicate submissions, and server rejection permits correction. Single mandatory choices retain their existing immediate path. No additional authoritative calculation is performed by the client.

## Evidence

- Owner text, costs, art, bold traits and printing identity remain unchanged. Exact owner ID and normalized expected-text guards select these behaviors.
- Project implementation specification §§6–8; reviewed C-series and decisions; R1 Psi Corps v1.3b (10 March 2000), p8 directed tension/unrest and 1–5 bounds, Ready/Rotated cards, event and sponsorship rules, severe damage and discard sections. Printed restrictions distinguish supporters/opponents from other participants.
- Local RE (10 November 2006), published-card errata section: no entry for these five. Engine functional changes are excluded from this profile.
- R2 local packet: no exact-subject entries for these five. Not Meant to Be `R2:p82:e8` (30 July 1999) distinguishes orange-bubble and printed-effect influence payments; existing REV01–REV03 policies and removal/rotation ledgers remain in use.
- R3 Published Cards Errata was attempted on 21 October 2026; the tool could not access the page. No successful live errata verification is claimed. R4 remains an index rather than an independent ruling authority. No new disputed ruling is declared resolved.

## Validation

**8,714 five-layer matrix cases + 77 focused event-selection cases + 265 payment/rotation/ready-action/targeted-action/ordered-combat regressions + 48 client/owner-pool checks = 9,104 passing tests across 13 files.** Client checks include all five cards through MatchSession into the engine, local toggles, explicit zero confirmation, rejection recovery, stale contexts and desktop/phone canvas hit areas. These are automated layout and adapter tests; no visual browser or physical-device walkthrough is claimed.

Stratified type probes use actual counterpart printings for fleets/conflicts, Weapon enhancements, and in-play card types. Additional fixtures cover source/target departure, actual paid sponsorship, foreign control, undefined costs, duplicate selections, face-down privacy, independent allocation, complete snapshot/recipient-view replay, actual Not Meant to Be commands and ISN composition.

Triage, owner-pool coverage and blocked inventory: **587 enabled / 1,129 blocked / 13 overlay-linked / 1,729 total**. Global TypeScript retains its 277 baseline diagnostics; changed/new TypeScript is audited separately. No commit, push or deployment is part of this batch.
