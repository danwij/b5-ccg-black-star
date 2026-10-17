import type { SourceReference } from "@b5/rules-api";

/**
 * Source register from the project specification.
 * Prefer in-repo `rule_books/` text when settling wording; remote URLs are mirrors.
 */
export const SOURCES: readonly SourceReference[] = [
  {
    id: "R1",
    title: "Published rulebook, Psi Corps v1.3b",
    publicationDate: "2000-03-10",
    locator: "rule_books/1. B5r13.md (39 pages); includes Severed Dreams and Wheel of Fire",
    url: "rule_books/1. B5r13.md",
    category: "rulebook",
    use: "Core rules and glossary. Primary local text for published-original-v1. Predates Crusade. Mirror: https://obj.vassalengine.org/images/6/60/B5r13.pdf",
  },
  {
    id: "R2",
    title: "Babylon 5 Rulings Update",
    publicationDate: "2001-07-17",
    locator: "141 pages; later dated ruling wins inside the packet",
    url: "https://obj.vassalengine.org/images/b/b1/Rulings.pdf",
    category: "rulings",
    use: "Dated official clarifications. Compilation date is not each entry's date.",
  },
  {
    id: "R3",
    title: "Published Cards Errata, Babylon Quest mirror",
    publicationDate: "2001-02-20",
    locator: "Errata dated 2000-06-09, 2000-06-14, 2000-11-14, 2001-02-20",
    url: "https://b5quest.pbworks.com/w/page/12224393/Published%20Cards%20Errata",
    category: "errata",
    use: "Published card errata. Also check local RE published-card section.",
  },
  {
    id: "RE",
    title: "B5:CCG Engine Rules Summary (local)",
    publicationDate: "2006-11-10",
    locator: "rule_books/2. Enginechanges.md",
    url: "rule_books/2. Enginechanges.md",
    category: "errata",
    use: "Three parts: (1) published-card errata — apply with R3; (2) Anla'shok/Vorlons expansion rules — module-scoped; (3) Engine Rules functional changes — excluded from published-original-v1 unless an Engine profile is selected. Dream-card errata only if the printing is in play.",
  },
  {
    id: "R4",
    title: "Thematically organized official-rulings compilation",
    publicationDate: null,
    locator: "62 pages",
    url: "https://b5quest.pbworks.com/f/rulings.pdf",
    category: "compilation",
    use: "Index only. No blanket precedence over R1-R3/RE.",
  },
  {
    id: "R5",
    title: "Corrected card-image gallery",
    publicationDate: null,
    locator: "Non-Aligned Agent transcription conflict",
    url: "https://b5quest.pbworks.com/w/page/45089015/B5CCG%20errata",
    category: "comparison",
    use: "Cross-check only.",
  },
  {
    id: "R6",
    title: "Historical rulings archive",
    publicationDate: null,
    locator: "battle-axe.org archive",
    url: "https://www.battle-axe.org/Babylon5/B5_ccg/Rulings.html",
    category: "rulings",
    use: "Corroboration. Incomplete as a final corpus.",
  },
  {
    id: "R7",
    title: "Engine Rules v1.2",
    publicationDate: null,
    locator: "Unofficial rewrite",
    url: "https://b5quest.pbworks.com/w/page/12224348/Engine%20Rules%20Full",
    category: "unofficial",
    use: "Excluded from published-original-v1. Prefer local RE for Engine deltas when a profile opts into Engine.",
  },
  {
    id: "R8",
    title: "Public card-text reference",
    publicationDate: null,
    locator: "Saturday Night RPG card list",
    url: "https://saturdaynightrpg.co.uk/index.php?pageName=Cardgames&type=B5CCG&var=B5CCG",
    category: "comparison",
    use: "Secondary comparison. Owner collection is the import authority.",
  },
];

export const PROFILE_ID = "published-original-v1";
export const PROFILE_VERSION = "1.0.0";
