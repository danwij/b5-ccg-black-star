# Copying, conditional entry, and foreign fleet actions

Candidate batch: Changeling Net (`owner:226`), Drone Fleet (`owner:414`), Reverse Engineering (`owner:1250`), Shadow of a Shadow (`owner:1340`), We Think Alike (`owner:1675`), and Mutual Defense (`owner:953`). Validation is pending the coordinated native, matrix, mutation and full gates. These are published-original rules; raw card printings are unchanged.

## Sources and boundaries

R1 is Psi Corps v1.3b, 10 March 2000: character text and irrevocable bold/identity rules, enhancement sponsorship, sustained actions, and the Limited/Multiple/Unique glossary. RE is the local 10 November 2006 summary, restricted to its published-card errata section. None of these six cards receives an applicable RE correction. R3 retrieval was attempted on 18 November 2026 but the published errata page was unavailable. R4 is an index, not an independent overriding ruling. Full dated R2 entries and source hashes are retained in the run's `copy-entry-rulings.json`.

The shared `copied-definition.ts` layer composes a generation-bound instance definition without replacing its physical `definitionId`, mutating the catalog, or replaying a donor's stored state. Native engine and statistics consumers read that layer. A copied card's identity restrictions follow its actual copy scope. A departure clears the acquired definition after departure effects have captured the old semantics. A fresh entry receives the physical printing unless that entry explicitly creates a new copy.

## Changeling Net

Native sponsorship costs 10, respects Unique, and selects a non-ambassador character. The enhancement rotates for either ordinary-text replacement or attack-damage prevention. Each new rotation uses one logged deterministic coin flip. Tails removes the host rather than discarding it: Du'Rog's discard effect consequently does not trigger. Ordinary text replaces ordinary text; printed abilities, marks, name, bold traits and irrevocable identity classification remain those of the host. See R2:p17:e10–e12 and p18:e1, dated 6 January 1999 through 16 April 2000.

Named rotation costs remain literal costs. A host copying Sebastian cannot pay “Rotate Sebastian”; Number One's rotation-plus-influence wording receives the same treatment. Passive copied effects remain active. This is the distinction required by R2:p103:e5, 5 February 1999.

The host character owns the performed action; the enhancement pays rotation and owns a separate sustain receipt. Both action records must remain active. Native cancellation of the host action ends copied text and shielding even while the Net remains rotated. Brother Theo permits exactly one otherwise-neutralized host action, consumes the host's grant, and leaves its abilities at zero. Readying, canceling, blanking or removing the granting source also ends its application. The donor is a snapshot and need not remain in play. Sustain preserves the same effect without another coin flip. A Sycophant Ready-control effect acquired through the Net runs after the sustain decision, as R2:p17:e10 requires; the timing of an ordinary Sycophant remains unchanged.

## Drone Fleet

Sponsorship chooses a controlled fleet loyal to the Drakh faction's host race; a Drakh fleet and an undefined printed cost are invalid donors. The chosen printed cost and identity classification determine native admission and payment. After sponsorship, Drone Fleet acquires printed Military, cost and ordinary effect text. Its own name, Drakh race, marks, traits and identity key remain. Donor-only entry requirements and on-sponsor triggers are not replayed when their text is acquired.

R2:p34:e10, 9 May 2000, and p34:e11, 28 April 2000, distinguish donor identity from Drone identity: a Limited donor already in play can be copied. Multiple Drone Fleets may coexist only when every existing Drone Fleet and the incoming choice are Multiple. Source departure does not remove the acquired snapshot.

## Reverse Engineering

The Intrigue conflict has 10 automatic opposition. Its enhancement target and legal destination are chosen during the Conflict Round. The successful conversion creates the copied enhancement through native entry and attachment/faction/global targeting, without paying sponsorship costs a second time. Native conversion and benefit receipts track the resulting enhancement; copied faction enhancements receive the normal faction subtype and Defense Treaty records fresh endpoints. Limited/Unique and duplicate-target restrictions still apply. A copied Shadow-Tech Upgrade does not require a purge during resolution; Destiny Fulfilled evaluates its new recipient's current Destiny marks. See R2:p100:e11 (14 November 2000), p100:e12 (10 April 2000), and p101:e1–e2 (1998).

## We Think Alike

The Psi conflict permits Diplomacy opposition. Its target must be an agenda the initiator can legally sponsor or use to replace the current agenda. A Major agenda cannot be replaced by a Minor one. Native agenda replacement and entry hooks, including To the Victor, run on the actual resulting agenda. Success removes the old agenda and creates a fresh as-printed copy, rather than transferring the donor's counters, decisions or future changes. The declaration snapshot permits resolution even if the donor leaves. See R2:p138:e3–e5, dated 12 August and 14 November 1999.

## Shadow of a Shadow

This Drakh faction enhancement waives only a requirement that the Shadow War be in effect. The card being played must still meet and pay every other requirement: marks, printed influence, source rotations, replacement eligibility and identity restrictions. A historical “the Shadow War has begun” condition is distinct from a current-war condition. Existing Killing Us Slowly permission retains its separate broader wording.

Ten Chaos Tokens come from the actual granting enhancement. Sponsorship and replacement consume them at successful commitment; a conflict consumes them on reveal, as R2:p107:e7 (27 April 2000) specifies. The receipt is bound to the entry, actor and turn, so later initiation does not require the already-spent tokens again. A private match history records the actor, physical granting enhancement and physical played card. It survives either card leaving and reentering. This follows the literal “you,” “it” and “that same card” wording; no dated R2 entry adds a special identity interpretation. Another physical copy remains eligible. Inner Circle rotation remains required under R2:p107:e8 (17 April 2000).

## Mutual Defense and shared fleet authority

Native sponsorship requires ISA membership; the resulting global enhancement cannot be blanked. An ISA member can direct another member's leaderless fleet to oppose a conflict targeting an ISA member or a controlled card. It can also direct that fleet to attack a nonmember's fleet when any ISA member is at war with that nonmember. Both paths use the existing participation, rotation, ability, attack, damage and payment machinery.

Foreign fleet authority leaves physical controller, ownership, race and faction modifiers intact. The directing actor pays action costs and chooses continuations. Native participation restrictions remain effective, including Border Raid and Limited Strike: R2:p76:e5, 13 June 2000. Defense Treaty shares the same authority mechanism. It does not confer event-target ownership for New Priorities: R2:p29:e10 and p78:e12, 15 February 1999. Existing attack-history ownership remains the physical fleet controller; the directing actor remains explicit in native attack context and payment receipts.

## State, privacy and verification

Public acquired definitions contain card-definition snapshots and entry/action dependencies. `changelingNet` and the completed `shadowOfShadowAdmission` receipt are public. `droneFleetPlan`, `shadowOfShadowSelectedSource`, match `shadowOfShadowHistory`, and conflict `copyConflictPlan` are private; they may carry hidden planned definitions or raw historical instance identifiers. Public views must omit them. Hand and deck choices retain the existing chooser boundary.

Native cases are in `phase4-copy-entry.test.ts` and `phase4-copy-conflicts.test.ts`; metadata guards are in `copy-entry.test.ts`. The five matrix layers route through `copy-entry-peers.ts`, with the full enabled pool and five actual stratified counterparts per relevant type. Properties mutate and replay the same engine, then compare settled state and recipient projections. Two combined mutation configurations retain one effect-suppression and one known-legal-rejection witness for each changed family. Passing evidence belongs to the run's gate reports; the presence of a fixture or mapping alone is not a completion claim.


## Coordinated validation

Coordinated validation completed on 18 November 2026 against master `1d0a5042` and the patched Vite 6.4.6 dependencies: **49,461 full-suite tests passed**, with zero failed or pending tests. TypeScript, the deck-library checks and sealed-dependency verification passed. The focused gate passed **1,665 tests**. Both combined mutation variants were detected by a mechanism test and an actual sampled counterpart for **all 20 cards**, and the exact original source bytes were restored. Full validation took 24.53 minutes; per-stage timings and source provenance are retained in `.b5-experiments/remaining-twenty-20261118b`.
