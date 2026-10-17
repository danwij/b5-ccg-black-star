export interface ClarificationRecord {
  id: string;
  summary: string;
  locator: string;
  enforcement: "enforced" | "blocked";
  note?: string;
}

export const CLARIFICATIONS: readonly ClarificationRecord[] = [
  { id: "C01", summary: "Missing printed cost is undefined, not zero.", locator: "R1 p. 32; R3", enforcement: "enforced" },
  {
    id: "C02",
    summary:
      "Deck construction allows up to three copies of an identity. That is separate from in-play identity class: Limited = one copy in play; Multiple = more than one copy may be in play at once (characters/fleets/locations/groups so marked, or other types by default); Unique = Limited plus once-per-game entry. Blanking does not erase Limited/Multiple/Unique.",
    locator: "R1 glossary Limited/Multiple/Unique; spec §8.1; R2 agendas-as-Multiple / remove-from-game; R4 index",
    enforcement: "enforced",
  },
  { id: "C03", summary: "Build influence is a protected rating change.", locator: "R1 pp. 8, 20", enforcement: "enforced" },
  { id: "C04", summary: "Temporary influence is not rating or power and does not satisfy build-below-ten.", locator: "R1 p. 8", enforcement: "enforced" },
  { id: "C05", summary: "Faction influence floor is three; non-player forces can reach zero.", locator: "R1 p. 8; R2 1999", enforcement: "enforced" },
  { id: "C06", summary: "Influence loss consumes applied influence before available influence.", locator: "R1 p. 8", enforcement: "enforced" },
  { id: "C07", summary: "A legal sustain has no end-of-turn interruption.", locator: "R1 p. 11", enforcement: "enforced" },
  { id: "C08", summary: "One conflict declaration opportunity per player.", locator: "R1 pp. 11-12", enforcement: "enforced" },
  { id: "C09", summary: "A generated conflict survives loss of its agenda unless canceled.", locator: "R2 1999-01-05", enforcement: "enforced" },
  { id: "C10", summary: "Action ends immediately after consecutive passes.", locator: "R2 2000-08-28", enforcement: "enforced" },
  { id: "C11", summary: "Ordinary actions are in the Action Round; reveals can occur elsewhere.", locator: "R1; R2 2001-02-28", enforcement: "enforced" },
  { id: "C12", summary: "Some since-last-action windows span Resolution into the next Action.", locator: "R2 1999-02-09", enforcement: "enforced" },
  { id: "C13", summary: "Conflict contributions stay dynamic through resolution.", locator: "R1 p. 13", enforcement: "enforced" },
  { id: "C14", summary: "Resolve-first conflicts precede ordinary conflicts.", locator: "R2 2000-05-08", enforcement: "enforced" },
  { id: "C15", summary: "Resolution-only doubling does not apply to earlier attacks.", locator: "R1 p. 13", enforcement: "enforced" },
  { id: "C16", summary: "Attack the ability the target committed.", locator: "R1 p. 21; R3 2001-02-20", enforcement: "enforced" },
  {
    id: "C17",
    summary:
      "By default, support/oppose uses the ability matching the conflict type. Card text may permit using a non-standard ability within a conflict (record source and as-ability; attacks use the committed ability per C16). Separate glossary case: an ability used as another for attack purposes acts as if it had the new ability at the old level for the rest of the turn, and is not the same as non-standard participation within a conflict.",
    locator: "R1 glossary Used As (rule_books/1. B5r13.md); R3 2001-02-20; R2 Taralenn II; spec §7.1",
    enforcement: "enforced",
  },
  { id: "C18", summary: "A fleet leader participates but is not an ordinary attack target and did not necessarily support.", locator: "R1 pp. 14, 21", enforcement: "enforced" },
  { id: "C19", summary: "Automatic opposition need not create a participant.", locator: "R2 2000-03-18", enforcement: "enforced" },
  { id: "C20", summary: "Neutralization keeps text and marks and zeroes abilities.", locator: "R1 p. 21", enforcement: "enforced" },
  { id: "C21", summary: "Zero ability without damage does not neutralize.", locator: "R1 p. 21", enforcement: "enforced" },
  { id: "C22", summary: "No further actions the turn a card becomes neutralized.", locator: "R1 p. 21", enforcement: "enforced" },
  { id: "C23", summary: "Removing the last severe damage does not recover face up.", locator: "R1 p. 22", enforcement: "enforced" },
  { id: "C24", summary: "Damage resistance applies to attacks, not arbitrary damage.", locator: "R2 1999", enforcement: "enforced" },
  { id: "C25", summary: "Neutralizing a fleet neutralizes its leader without transferring excess severe damage.", locator: "R1 p. 21", enforcement: "enforced" },
  { id: "C26", summary: "A hidden Major Agenda does not by itself prevent Standard Victory.", locator: "R2 2000-04-03", enforcement: "enforced" },
  { id: "C27", summary: "Hidden agenda requirements are checked at sponsorship and reveal.", locator: "R2 1999/2000", enforcement: "enforced" },
  { id: "C28", summary: "One copy of a contingency per trigger occurrence.", locator: "R1 p. 34", enforcement: "enforced" },
  { id: "C29", summary: "A contingency that needs a Conflict card cannot attach to a cardless generated conflict.", locator: "R2 1998-12-21", enforcement: "enforced" },
  { id: "C30", summary: "Aftermath won/lost ordinarily concerns the initiator.", locator: "R1 pp. 13, 18-19", enforcement: "enforced" },
  { id: "C31", summary: "Duplicate immediate aftermaths on one target wait until cleanup.", locator: "R2 1999-09-17", enforcement: "enforced" },
  { id: "C32", summary: "Participants in a canceled conflict are not ordinary attack targets through it.", locator: "R2 2000-02-20", enforcement: "enforced" },
  { id: "C33", summary: "A canceled or reversed Unique use stays consumed.", locator: "R4; R2", enforcement: "enforced" },
  { id: "C34", summary: "Replacement transfers only authorized attachments.", locator: "R1; R2 2000-06-05", enforcement: "enforced" },
  { id: "C35", summary: "Leaving and re-entering clears modifications.", locator: "R2 1999-08-23", enforcement: "enforced" },
  { id: "C36", summary: "A when-sponsored result can outlive its source.", locator: "R2 1999-04-12", enforcement: "enforced" },
  { id: "C37", summary: "A pictured mark is not a purgable possessed mark.", locator: "R2 1999-03-15", enforcement: "enforced" },
  { id: "C38", summary: "Incompatible mark-source sponsorship and a failed event grant differ.", locator: "R2 1999-04-13", enforcement: "enforced" },
  { id: "C39", summary: "Ordinary deck search reshuffles; discard and Crusade searches do not use that rule.", locator: "R1 p. 34", enforcement: "enforced" },
  { id: "C40", summary: "An empty main deck does not recycle. A failed required draw can forfeit.", locator: "R1 p. 14", enforcement: "enforced" },
  { id: "C41", summary: "Babylon 5 at 20 does not always end the match.", locator: "R1 p. 5; R2 2000-05-03", enforcement: "enforced" },
  { id: "C42", summary: "Victory is mandatory and can have multiple winners.", locator: "R1 pp. 31-32", enforcement: "enforced" },
  { id: "C43", summary: "Threshold reduction can remove the need to be the raw highest-power player.", locator: "R1 pp. 31-32", enforcement: "enforced" },
  { id: "C44", summary: "Shadow War does not end because elder influence falls below 20.", locator: "R2 1999-12-09", enforcement: "enforced" },
  { id: "C45", summary: "Generic deck effects cannot manipulate a Crusade pile.", locator: "R2 2000-11-09", enforcement: "enforced" },
  { id: "C46", summary: "Techno-mage theme does not imply the Legacy boldface trait.", locator: "R2 2000-12-23", enforcement: "enforced" },
  { id: "C47", summary: "Power may be negative.", locator: "R1 p. 31", enforcement: "enforced" },
  { id: "C48", summary: "Rounding fractions up differs from completed groups.", locator: "R2 2000-02-17", enforcement: "enforced" },
  {
    id: "C49",
    summary:
      "Some conflicts select a target when initiated. Per R1 glossary You/Your: a conflict targeting you includes any conflict targeting you (the player), your race, your faction, or any card(s) in your faction — whether you or another player initiated it. Conflicts without target text have no target. Home-defense and similar participation text keys off that recorded target. Enhancement targeting another faction can shift who \"you\" refers to (see glossary exception).",
    locator: "R1 glossary You or Your (rule_books/1. B5r13.md pp. 38-39); spec §3 Conflict target, §5.2, §7.1",
    enforcement: "enforced",
  },
  {
    id: "C50",
    summary:
      "Tension is a directed numeric level (1–5) between factions showing how each regards the other. Unrest is a separate per-faction 1–5 stability value. States such as war are separate objects and are not implied by tension alone.",
    locator: "R1 politics; spec §3 Tension/Unrest, §4.3",
    enforcement: "enforced",
  },
];
