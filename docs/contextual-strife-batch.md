# Contextual Strife batch — complete

Exact five owner printings under `published-original-v1`: owner:1519 Thenta Makur, owner:1104 Play for Keeps, owner:1362 Silent Majority, owner:150 Blood Oath, owner:1617 Vendetta. All printed clauses are implemented and enabled; final full-suite validation is recorded below. Raw printing text, artwork, type, race and marks remain immutable.

## Source review

The project specification sections on participation, marks and entry generation were checked with the existing clarification/decision records, local R1 v1.3b and RE. R1 character entry distinguishes Supporting Characters from Inner Circle characters; this is a zone distinction, not a conflict-support role. R1 Resolution/Aftermath rules make Lost refer to the initiator's failure. Explicit target instructions on these two Lost aftermaths determine their recipient. Strife adds two outgoing damage per possessed mark; neutralization does not blank text or remove marks.

R2:p124:e2 (2000-05-26) specifies Thenta Makur's initial/subsequent entry grants and says purged grants do not return. R2:p124:e3 (2000-02-07) excludes fleets and locations. R2:p124:e4 (1999-11-08), also p47:e3, requires the transferred two Strife marks plus a new third mark when G'Kar Forsaken replaces G'Kar. R2:p59:e10 (1999-07-30) identifies the source's printed symbol as a reference, not a directly possessed/purgeable mark. No named R2 entry was found for the other four cards. Their complete owner text and R1 govern their behavior.

No matching published-card change was found in local RE; optional Engine functional changes are not applied. R3 Published Cards Errata was retried on 2026-10-24 and remained inaccessible through the web tool. No unseen erratum is claimed. R4 is an index only. Attacker/recipient entry generation follows the existing project specification's new-incarnation policy; Vendetta does not silently bind to a replacement or a later return of its attacker.

## Behavior worksheets

### Thenta Makur — owner:1519

Sponsoring pays its printed group cost and follows normal racial group entry. Any native entry of the group grants one Strife to each current Narn character; subsequent native character entries receive a separate source/recipient generation receipt. Loyalties are evaluated at entry, not continuously. It does not grant marks to fleets, locations or itself. The printed symbol is reference-only. Purges deplete a specific grant permanently for that entry. Blanking suspends the source dependency without refreshing depleted grants. Source departure/new generation invalidates prior grants. Neutralization alone does not blank it.

Explicit replacement permission to transfer marks carries the old recipient's unpurged native and source-bestowed marks while preserving source/depletion provenance. The new Narn entry separately receives its fresh grant. The named G'Kar/Forsaken fixture isolates this transfer rule using an existing free-replacement permission; it does not enable Forsaken's unrelated capture and G'Quan text. Transferred attachments retain their attack-mark receipts without re-running their entry effect.

### Play for Keeps — owner:1104

An Action event costing one influence targets a current conflict. A serialized conflict grant supplies one Strife to every character while actually participating, including characters entering later and leaders with actual commitments. Merely supplying numeric strength does not create participation. The grant is independent of the discarded event's zone. Fleets receive no mark. Cancellation/end of the conflict stops it. Purges remain depleted for the same recipient entry. Event reversal removes the exact conflict grant and its transferred descendants, preserving other marks and the printed payment.

### Silent Majority — owner:1362

Normal enhancement sponsorship costs six. Its optional action does not rotate the enhancement. The controller chooses a controlled Multiple Nightwatch character, then a ready controlled Nightwatch character to rotate as payment; the target itself can pay if otherwise eligible. This may be used repeatedly with available rotation payments. Target/source/cost entry generations and current legality are rechecked before rotation. The recipient receives one temporary Strife until turn end. It remains a paid effect if the enhancement later leaves. Standard rotation costs and restrictions apply. Existing temporary-mark purge and expiry bookkeeping are reused.

### Blood Oath — owner:150

Lost aftermath; choose a participant character, then a player whose character opposed that conflict. Historical opposition qualifies independently of current strength. A serialized public choice preserves both entry checks and the selected player. The aftermath attaches to the chosen participant and grants one Strife only during that character's outgoing attacks against characters currently controlled by that player. It supplies no mark when retaliating and none against fleets. It remains conditional on the attached source's live entry/text, and purging cannot refresh it. A transfer of the aftermath preserves the chosen-player predicate and depletion. Its printed Strife symbol supplies no extra unconditional mark.

### Vendetta — owner:1617

Lost aftermath; the actor must have a historical supporting-row character neutralized by another player's attack in that conflict. Attack-damage checkpoints record victim/controller and attacker/controller/entry provenance. An Inner Circle conflict supporter, neutralization from an event, and the actor's own attacker do not qualify. Later healing does not erase the occurrence. Choose a controlled character and, if several qualifying attacks exist, the attacker entry against which its Strife applies. This uses the same public serializable choice flow as Blood Oath, with distinct tokens for different incarnations of one physical attacker. Only outgoing attacks on that attacker entry activate the mark. Unlike Blood Oath, Vendetta does not impose an additional character-only restriction if a legal special attack involves a fleet attacker. Source teardown, purge and replacement/return boundaries are preserved.

## Shared hooks and accounting

`contextual-marks.ts` stores plain serialized recipient/source generation receipts, optional turn/participation/outgoing-attack predicates, idempotent issuance and per-receipt depletion. Engine, character/faction stats and visible applied marks share the total. `symbolicMarks` excludes reference symbols from possession and generic attachment grants. Native entry clears old recipient receipts. `contextualMarkPurge` restores only its identified receipt on the original entry.

`conflictParticipationMark` records a reversible conflict grant. `contextualAttackMark` serializes the selected attack predicate into the aftermath effect ledger. `contextualMarkGrant` supports reversal and non-influence-benefit transfer; Spotlight replays the serialized effect with the actual source. Replacement preserves root grant provenance, so reversing a conflict grant also removes transferred descendants. `rotateNamedCost` additionally supports typed trait predicates, and its choice retains target as well as payment entry generation.

## Validation

Dedicated tests: `phase4-contextual-strife.test.ts`, `phase4-contextual-mark-foundation.test.ts`, `contextual-strife-choice.test.ts`. Coverage includes command legality/costs, real attack neutralization, supporting row versus conflict support, character-only outgoing attacks, exact replacement count, purge non-regrowth, source/recipient departure, redirected attack packets, persistent inspector labels with hidden-view protection, event reversal and payment retention, benefit-ledger reversal, stale choices, pending/settled snapshots, expiry and canvas semantic choices.

The selected five-printing matrix passed all 110 cases across core, mechanism, spot, type-interaction and property. Character interactions use sampled actual enabled printings; Play for Keeps also samples conflict types and Vendetta samples fleet attackers. The final full regression run passed all **17,470 tests**, including **12,157 five-layer matrix cases**, **34 whole-card tests**, **20 foundation tests** and **2 semantic client tests**. Typechecking retains the existing 260 diagnostics with none on added lines or new files. Whitespace checks pass. The exact-five coverage and raw-field audit confirms no imported text, metadata or artwork changed. The first full run also passed all 17,463 tests before the final packet-provenance and inspector checks. Regenerated coverage: 747 enabled / 969 blocked / 13 overlay-linked out of 1729. No commit, push or deployment is authorized by this continuation.
