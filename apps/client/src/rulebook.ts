/** Turns the Markdown copy of the printed rulebook into pages. The wording is never changed. */
export type RulebookBlock = { kind: "text" | "heading" | "image"; text: string };
export interface RulebookSection { chapter: string; title: string; blocks: RulebookBlock[] }

// The copy has no heading marks, so the headings are listed here in book order.
const CHAPTERS: readonly (readonly [chapter: string, sections: readonly string[]])[] = [
  ["I. Introduction", ["Prologue", "Game Overview", "Cards and Tokens", "Anatomy of a Card", "Influence", "Victory"]],
  ["II. Preparing to Play", ["Customizing Your Game Deck", "Choosing Your Race", "Your Starting Hand", "Preparing the Playing Field",
    "Set Tension Tokens", "Set Influence Tokens", "Influence Changes", "Beginning Play", "Playing \"Fast and Loose\" and Resolving Timing Disputes"]],
  ["III: Playing the Game", ["Overview", "Narrating the Story", "The Ready Round", "Sustained Actions", "Ready and Rotated Cards",
    "The Conflict Round", "The Action Round", "The Resolution Round", "The Draw Round"]],
  ["IV: Card Details", ["Status Tracker Card", "Character Cards", "Group Cards", "Fleet Cards", "Location Cards", "Enhancement Cards",
    "Agenda Cards", "Event Cards", "Contingency Cards", "Conflict Cards", "Aftermath Cards"]],
  ["V. Action Details", ["ACTION: Sponsor a Supporting Card.", "ACTION: Promote a Character to the Inner Circle", "ACTION: Rotate to Build Influence.",
    "ACTION: Use an Effect which requires rotating a card", "ACTION: Lead a Fleet.", "ACTION: Support or Oppose a Conflict.",
    "ACTION: Attack a Conflict Participant.", "ACTION: Play an Event or Contingency.", "ACTION: Discard, Replace, Reveal or Sponsor an Agenda.",
    "ACTION: Heal a Character.", "ACTION: Repair a Fleet or Location.", "ACTION: Offer Influence to a Mercenary", "ACTION: Pass"]],
  ["VI: Additional Rules", ["A Sample Conflict", "Triggered Effects", "Personalities", "Votes", "States", "War", "Unconditional Surrender",
    "Legal Targets", "Marks", "Discards", "Bonuses and Blanking", "Cumulative Effects", "Rules of Precedence", "The League of Non-Aligned Worlds",
    "Alternate Factions", "Dual Races", "Psi Corps", "Severed Dreams New Rules and Clarifications", "Errata", "Wheel of Fire New Rules and Clarifications",
    "Glossary", "Contacting Us"]],
];
const SUBHEADINGS = new Set(["Credits", "Card Diagram", "Shuffle & Cut", "A Sample Conflict Round", "Participants", "Bringing Characters into Play",
  "Your Starting Ambassador", "Your Ambassador's Assistant", "Type of Conflict", "Participant", "Aftermath Example", "Sponsoring Cards with a Race Type.",
  "Resolving Attacks:", "The Effects of Damage:", "Change from Great War", "Setup for Multiple Non-Aligned Factions",
  "Species’ Ambassador versus Faction Ambassador", "Summary", "Home Faction Leaders", "The Home Factions", "“Ambassador”", "Tension and Unrest",
  "Voting", "Joint Effects", "Civil War", "Captured Locations", "More Factions", "Negative Power", "Reducing Power Needed to Win", "Kha'Ri Characters",
  "Cards With No Printed Cost", "The Drakh", "The Interstellar Alliance", "Additional Rules and Clarifications", "Rules Questions and Support",
  "Prec-Reps Demo-Tourney Program"]);
const STARTS_PARAGRAPH = /^(•|\d+\. |Step \d|Note:|Tip:|Reminder:|Example:|Exception:|For example:|E\.g\.,)/;
/** The printed lines are about 100 characters wide; a clearly shorter line ends its paragraph. */
const FULL_LINE = 80;

export function parseRulebook(markdown: string): RulebookSection[] {
  const lines = markdown.replace(/\r/g, "")
    // Page furniture: rule, page comment, running title and page number.
    .replace(/\n+---\n+<!-- Page \d+ of \d+ -->\n+Babylon 5 CCG[^\n]*\n+\d+\n/g, "\n")
    .replace(/^# [^\n]*\n+<!-- Page 1 of \d+ -->\n+Babylon 5 CCG[^\n]*\n+1\n/, "")
    .split("\n").map(line => line.trim());
  const expected = CHAPTERS.flatMap(([chapter, titles]) => [{ chapter, title: "" }, ...titles.map(title => ({ chapter, title }))]);
  const sections: RulebookSection[] = [{ chapter: "", title: "About this rulebook", blocks: [] }];
  let next = 0, chapter = "", open = false;
  for (const line of lines) {
    const heading = expected[next];
    if (heading && line === (heading.title || heading.chapter)) {
      next++; open = false;
      chapter = heading.chapter;
      if (heading.title) sections.push({ chapter, title: heading.title, blocks: [] });
      continue;
    }
    if (!line) { open = false; continue; }
    // A chapter may open with text of its own, before its first section.
    if (sections[sections.length - 1]!.chapter !== chapter) sections.push({ chapter, title: chapter, blocks: [] });
    const blocks = sections[sections.length - 1]!.blocks, last = blocks[blocks.length - 1];
    const image = /^!\[([^\]]*)\]/.exec(line);
    if (image) { blocks.push({ kind: "image", text: image[1]! }); open = false; continue; }
    if (SUBHEADINGS.has(line) || /^Step \d\./.test(line)) { blocks.push({ kind: "heading", text: line }); open = false; continue; }
    if (open && last && !STARTS_PARAGRAPH.test(line)) last.text += ` ${line}`;
    else blocks.push({ kind: "text", text: line });
    open = line.length >= FULL_LINE;
  }
  if (next < expected.length) throw new Error(`The rulebook has no heading "${expected[next]!.title || expected[next]!.chapter}".`);
  return sections;
}
