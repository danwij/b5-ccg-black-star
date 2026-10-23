# Contextual Strife batch — in progress

Selected exact five blocked owner printings under `published-original-v1`:

- owner:1519 Thenta Makur — source-bestowed Strife on initial and subsequent Narn character entry.
- owner:1104 Play for Keeps — all characters participating in the selected conflict.
- owner:1362 Silent Majority — optional Nightwatch rotation and controlled Multiple Nightwatch recipient, until turn end.
- owner:150 Blood Oath — participant character plus an eligible opposing player's choice; outgoing attacks against that player's characters.
- owner:1617 Vendetta — prior attack neutralization of a supporting character, then a controlled character's attacks against the attacker.

All five remain blocked. This batch must be finished before selecting another.

## Implemented foundation

`packages/engine-kernel/src/contextual-marks.ts` provides serialized recipient-generation receipts, optional source-generation dependency, participation/turn/outgoing-attack predicates, idempotent issuance and per-receipt purge depletion. No runtime card-name tests or imported text execution are involved. The kernel's possessed-mark, character/faction stat and visible-applied-mark queries share the total. Native entry clears previous receipts. The ordinary purge operation records exact receipt deltas; reversal checks recipient generation and receipt identity.

An inactive grant cannot consume a purge. A later independent grant does not inherit an earlier grant's depletion. Re-running an entry hook cannot refresh a purged receipt. A source returning with a new generation cannot reactivate its former receipts. All new state is plain serializable data; old snapshots omit the optional field safely.

## Evidence and limits

R2:p124:e2 (2000-05-26) explicitly says a purged Thenta Makur mark does not return and specifies initial/subsequent character entry. R2:p124:e3 (2000-02-07) excludes fleets and locations. R2:p124:e4 (1999-11-08), also p47:e3, requires the transferred marks plus a fresh grant on G'Kar Forsaken replacement. The receipt foundation supports depletion and generation checks; it does **not** yet implement that replacement transfer policy.

The other four scopes above describe owner printing text and implementation work, not completed adjudications. Complete the source stack and behavior worksheets before mapping those printings. In particular, the generic exact-entry attack predicate does not itself settle Vendetta's attacker identity after replacement/re-entry. No new card ruling is marked resolved by this foundation.

## Remaining implementation

1. Native grant issuance, symbolic source marks and sourced replacement transfer for Thenta Makur.
2. Conflict-scoped grant issuance and event reversal for Play for Keeps.
3. Real rotation/target choices, costs, generation rechecks and turn grants for Silent Majority.
4. Eligible opposing-player choice, host/source lifecycle and attack predicates for Blood Oath.
5. Neutralization provenance, aftermath legality, controlled recipient selection and attacker identity for Vendetta.
6. Legal/illegal command tests, distinguishing combat interactions, choice snapshot/client tests, exact text guards, all five matrix layers and regenerated coverage/inventory. Enable only complete printings.

## Foundation validation

The focused foundation and existing mark-event, source-economy, attachment-combat and discard-recovery suites passed: 225 tests across five files. These are infrastructure/regression tests, not five-card completion evidence. The full suite passed 17,323 tests, including 12,047 five-layer matrix cases and the then-current 19 foundation cases. The final dedicated foundation run passed all 20 cases, including the subsequently added real attack damage comparison. Typechecking retains 260 pre-existing diagnostics; no diagnostics intersect added lines or new files. Triage, owner-pool coverage, blocked inventory and backlog were regenerated; coverage remains 742 enabled / 974 blocked / 13 overlay-linked. No cards were enabled and no commit was made.
