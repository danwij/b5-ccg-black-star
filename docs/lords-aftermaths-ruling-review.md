# Lords and development aftermath review — 2026-11-04

**Corrected 2026-12-07** (rules bugs 8 and 28 in `docs/typescript-rules-bugs.md`): Exploit Opportunities and Successful Manipulation
may be played by any player on the initiator's ambassador. Debt of Gratitude is printed "Won" in the owner's collection, without
Participant, so only the initiator may play it on their own character (R1 p. 19; R2:p122:e11). No source was cited for "Won Participant".

Scope: original rules; computer policy 0.41.0. Printed catalog text is preserved.

## Source trail and decisions

Read the implementation specification's supporting-row and promotion sections,
then `packages/rules-original/src/clarifications.ts` (C30 and D02). The original
rulebook `rule_books/1. B5r13.md`, p.7, distinguishes the supporting row from
supporting a conflict. Resolution step 2, p.13, distinguishes initiator-only Won
aftermaths from Participant aftermaths, limits typed aftermaths to their conflict
type, and retains permanent aftermaths attached to their target, one copy of a
named aftermath per target. `rule_books/2. Enginechanges.md` supplies no applicable
published-card erratum for these cards; Engine-only changes are excluded.

- **Exploit Opportunities / Successful Manipulation:** Won Intrigue, initiator
  only, attach to own ambassador. Their ability increases persist while the
  aftermath's text is active and it remains attached, rather than editing the
  ambassador's printed abilities and discarding the source. Named duplicates on
  one host are illegal.
- **Debt of Gratitude:** Won Participant; the participating target must be in
  its controller's supporting row. Opposing participation is eligible. The
  supporting row is not the conflict's support role. The retained promotion
  discount uses the native cost calculation and zero floor.
- **Approval of the Grey:** a Won aftermath for a Minbari faction, targeting
  its own supporting-row Grey Council character. Participation is unnecessary;
  neutralized characters are expressly eligible. Promotion is retained through
  the attached source and grants neither readiness nor healing.

Approval's specific rulings come from the offline R2 extraction
`packages/card-catalog/data/rulings-r2.json`, source packet *Rulings.pdf*, compiled
2001-07-17, SHA-256
`3e054f5b18a8594b2ecdfb97b94ef3f1752d1bc541fa8ccddbfd107c82197779`:

- R2:p9:e8 (2000-06-13): matching faction race is required. This later ruling
  supersedes p9:e9 (2000-05-14), which allowed any faction.
- R2:p9:e10 (2000-04-09) and p10:e2 (1998-10-27): no participation requirement.
- R2:p10:e1 (1999-02-16): neutralized targets are allowed.
- R2:p9:e11 (1999-08-23): stealing the character does not promote it into the
  thief's Inner Circle.
- R2:p9:e12 (1999-08-23): an independent demotion persists; blanking demotes and
  unblanking restores the promotion.
- R2:p9:e13 (1999-07-22): source discard or blanking demotes the host.

The R3 PBworks mirror was unavailable during this review. No R3 contents or R4
index assertions are used as evidence. These decisions use the supplied R1 text,
printed card text and dated R2 archive, with the conflicting race rulings resolved
explicitly by their dates.

## Implementation and validation

Native attachment passives calculate the two ability bonuses. Approval records
the source and host entry generations and original controller; reconciliation
changes rows on activation edges, preserves independent demotion, and cannot
affect a returning host entry. Snapshot state includes the public grant metadata.
A weak state-keyed source index avoids an extra whole-board scan at every pump
and is rebuilt across restore, rollback and reconstruction boundaries.

`packages/rules-fixtures/src/heuristic-lords-aftermaths.test.ts` covers these
rulings, target/payment choices, native result quotes, blanking/discard, stolen
and returning hosts, restart/restore, and indistinguishable hidden hands. The
policy consumes native public simulations rather than reproducing card effects.
Influential Lords values threshold-crossing support and conservative disclosed
Centauri income plans at rating 10 or higher; payment and rotation risks count
against them. Unsupported or concealed outcomes provide no positive quote.
Level the Playing Field's existing native scoring is retained; empty or unsafe
public plans are now labelled supported declines instead of unmodeled actions.
