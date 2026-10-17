import type { RuleDecision } from "@b5/rules-api";
import { PROFILE_ID, PROFILE_VERSION } from "./sources.js";

const ruleset = { id: PROFILE_ID, version: PROFILE_VERSION };

function decision(partial: Omit<RuleDecision, "ruleset" | "templateOnly">): RuleDecision {
  return { ...partial, ruleset };
}

export const DECISIONS: readonly RuleDecision[] = [
  decision({
    decisionId: "D01",
    status: "partial",
    question: "How do ability modifier layers combine when dated sources disagree?",
    sources: [
      {
        title: "Babylon 5 Rulings Update",
        publicationDate: "1999-01-13",
        locator: "Generic multiply-before-add wording",
        url: null,
        category: "rulings",
        sourceHash: null,
      },
      {
        title: "Published rulebook, Psi Corps v1.3b",
        publicationDate: "2000-03-10",
        locator: "Chronological and simultaneous effects; conflict resolution doubling",
        url: null,
        category: "rulebook",
        sourceHash: null,
      },
    ],
    affectedCardIds: [],
    interpretations: [
      { id: "universal-formula", summary: "One multiply-then-add formula for every card." },
      {
        id: "staged-contextual",
        summary: "Printed changes, then continuous changes, then damage, then resolution-only doubling of the current contribution.",
      },
    ],
    selectedInterpretation: "staged-contextual",
    rationale:
      "The project specification requires staged contextual modifiers and the R1 resolution procedure for conflict doubling. Remaining incompatible card combinations stay unresolved rather than being forced into one formula.",
    testIds: ["MOD05", "MOD04"],
    blockedCoverage: ["cards whose modifier text conflicts with the staged procedure"],
    reviewedBy: null,
  }),
  decision({
    decisionId: "D02",
    status: "unresolved",
    question: "What is the default target of an aftermath that names no target?",
    sources: [
      {
        title: "Published rulebook, Psi Corps v1.3b",
        publicationDate: "2000-03-10",
        locator: "Glossary and global aftermath language",
        url: null,
        category: "rulebook",
        sourceHash: null,
      },
      {
        title: "Babylon 5 Rulings Update",
        publicationDate: "2000-11-07",
        locator: "Default-faction ruling",
        url: null,
        category: "rulings",
        sourceHash: null,
      },
    ],
    affectedCardIds: [],
    interpretations: [
      { id: "glossary-global", summary: "Use the broader glossary default." },
      { id: "later-faction-default", summary: "Apply the later faction default, still honoring explicit targets." },
    ],
    selectedInterpretation: null,
    rationale: "Specific targets are enforced. Aftermaths with no target syntax stay blocked until a reviewed card-level ruling is recorded.",
    testIds: [],
    blockedCoverage: ["aftermaths lacking explicit target syntax"],
    reviewedBy: null,
  }),
  decision({
    decisionId: "D03",
    status: "resolved",
    question: "Does Non-Aligned Agent's corrected payment change Intrigue or Diplomacy?",
    sources: [
      {
        title: "Published rulebook / Published Cards Errata",
        publicationDate: "2000-03-10",
        locator: "R1 p. 32 and R3",
        url: null,
        category: "errata",
        sourceHash: null,
      },
      {
        title: "Corrected card-image gallery",
        publicationDate: null,
        locator: "R5 Diplomacy transcription",
        url: null,
        category: "comparison",
        sourceHash: null,
      },
    ],
    affectedCardIds: ["published.non-aligned-agent"],
    interpretations: [
      { id: "intrigue", summary: "Payment changes printed Intrigue." },
      { id: "diplomacy", summary: "R5 gallery transcription says Diplomacy." },
    ],
    selectedInterpretation: "intrigue",
    rationale: "R1 and R3 agree on Intrigue. R5 is retained as a conflicting transcription and is not used for original rules.",
    testIds: ["D03-intrigue"],
    blockedCoverage: [],
    reviewedBy: "project-specification-16.3",
  }),
  decision({
    decisionId: "D04",
    status: "unresolved",
    question: "Which zones are counted for the Crusade 20-pile and 70-deck setup check relative to opening cards?",
    sources: [
      {
        title: "A Crusade setup cards / R2",
        publicationDate: "2000-11-14",
        locator: "Printed setup comparison; counting sequence still needs the owner printing",
        url: null,
        category: "rulebook",
        sourceHash: null,
      },
    ],
    affectedCardIds: ["published.a-crusade"],
    interpretations: [],
    selectedInterpretation: null,
    rationale: "A Crusade-enabled profile is not releasable until the owner's effective text and a historical setup example fix the count boundary.",
    testIds: ["CRU01", "CRU02", "CRU03"],
    blockedCoverage: ["crusade-expansion"],
    reviewedBy: null,
  }),
  decision({
    decisionId: "D05",
    status: "unresolved",
    question: "Does every elimination cause use the same cleanup and last-player victory as surrender?",
    sources: [
      {
        title: "Published rulebook, Psi Corps v1.3b",
        publicationDate: "2000-03-10",
        locator: "Surrender and Drakh loss are specific cases",
        url: null,
        category: "rulebook",
        sourceHash: null,
      },
    ],
    affectedCardIds: [],
    interpretations: [],
    selectedInterpretation: null,
    rationale:
      "Surrender, deck-exhaustion forfeit, Drakh loss, and disconnection stay distinct. Generic elimination cleanup and a last-player Major Victory for non-surrender causes are not enabled.",
    testIds: ["END07"],
    blockedCoverage: ["generic last-player major victory"],
    reviewedBy: null,
  }),
  decision({
    decisionId: "D06",
    status: "unresolved",
    question: "Who acts when mercenary bids tie?",
    sources: [
      {
        title: "Published rulebook / rulings packet",
        publicationDate: null,
        locator: "Highest bidder is specified; a universal tie procedure was not established",
        url: null,
        category: "rulings",
        sourceHash: null,
      },
    ],
    affectedCardIds: [],
    interpretations: [
      { id: "initiative", summary: "Rejected: do not silently use initiative." },
      { id: "first-bid", summary: "Rejected: do not silently use first bidder." },
    ],
    selectedInterpretation: null,
    rationale: "A tied bid uses nobody. The mercenary action is skipped and the match records D06.",
    testIds: ["D06-tie"],
    blockedCoverage: ["tied mercenary resolution"],
    reviewedBy: null,
  }),
  decision({
    decisionId: "D07",
    status: "unresolved",
    question: "What is the faithful tournament profile?",
    sources: [
      {
        title: "Published rulebook, Psi Corps v1.3b",
        publicationDate: "2000-03-10",
        locator: "Optional tournament precedence is not a complete tournament packet",
        url: null,
        category: "rulebook",
        sourceHash: null,
      },
    ],
    affectedCardIds: [],
    interpretations: [],
    selectedInterpretation: null,
    rationale: "No preset is labeled tournament. A 60-card format is not substituted for the 45-card original constructed minimum.",
    testIds: ["SET01"],
    blockedCoverage: ["tournament-format"],
    reviewedBy: null,
  }),
  decision({
    decisionId: "D08",
    status: "resolved",
    question: "Are proposed errata and unofficial rewrites part of published-original-v1?",
    sources: [
      {
        title: "Project specification section 16.3",
        publicationDate: "2026-10-16",
        locator: "D08",
        url: null,
        category: "comparison",
        sourceHash: null,
      },
    ],
    affectedCardIds: [],
    interpretations: [
      { id: "exclude", summary: "Keep proposed errata and Engine/Nexus out of the original profile." },
    ],
    selectedInterpretation: "exclude",
    rationale: "They may exist only as a separately documented edition, which this release does not ship.",
    testIds: ["PKG-engine-unavailable"],
    blockedCoverage: ["engine-edition", "proposed-errata"],
    reviewedBy: "project-specification-16.3",
  }),
];

export function decisionsHashInput(): unknown {
  return DECISIONS.map((d) => ({
    id: d.decisionId,
    status: d.status,
    selected: d.selectedInterpretation,
  }));
}
