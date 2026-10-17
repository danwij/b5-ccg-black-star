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
      "The project specification requires staged contextual modifiers and the R1 resolution procedure for conflict doubling. Remaining incompatible card combinations stay unresolved rather than being forced into one formula. Identity-class wording (Unique / Limited / Multiple) is not a D01 gate — only ability-doubling or multiply language.",
    testIds: ["MOD05", "MOD04"],
    blockedCoverage: ["cards whose modifier text conflicts with the staged procedure"],
    reviewedBy: null,
  }),
  decision({
    decisionId: "D02",
    status: "resolved",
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
    selectedInterpretation: "later-faction-default",
    rationale:
      "The later dated ruling (2000-11-07) supplies a faction default when aftermath text names no target. Explicit targets still override. Cards whose text conflicts with both sources remain case-blocked under D01/manual review.",
    testIds: ["D02-faction-default"],
    blockedCoverage: [],
    reviewedBy: "rulings-2000-11-07-faction-default",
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
    status: "resolved",
    question: "Which zones are counted for the Crusade 20-pile and 70-deck setup check relative to opening cards?",
    sources: [
      {
        title: "Owner printing: A Crusade... (KeyID 5–8)",
        publicationDate: "2000",
        locator: "Play with starting ambassador; not a starting-hand card; after pile extraction ≥20 in pile and ≥70 left in deck",
        url: null,
        category: "errata",
        sourceHash: null,
      },
      {
        title: "Project specification §9.7 / R2 Crusade Piles",
        publicationDate: "2000-11-09",
        locator: "Setup enhancement alongside ambassador; separate pile; generic deck effects excluded",
        url: null,
        category: "rulings",
        sourceHash: null,
      },
    ],
    affectedCardIds: ["published.a-crusade"],
    interpretations: [
      {
        id: "check-after-extraction-excluding-opening",
        summary:
          "Select ambassador + three opening cards (A Crusade does not consume an opening slot). Place ambassador and A Crusade into play. Opening three enter hand. Extract eligible boldface cards from the remaining deck into the Crusade pile. Then require pile ≥ 20 and remaining draw deck ≥ 70. Opening hand, ambassador, and A Crusade are not part of the 70.",
      },
      {
        id: "check-before-opening-hand",
        summary: "Form the pile from the full submitted deck before removing opening cards, so the 70 still includes cards that will enter the opening hand.",
      },
    ],
    selectedInterpretation: "check-after-extraction-excluding-opening",
    rationale:
      "Owner text requires the 20/70 check after using the pile-building effect. A Crusade is played with the ambassador and is not a starting-hand card, so opening selection happens first; the remaining deck is what the 70 counts.",
    testIds: ["CRU01", "CRU02", "CRU03", "CRU04"],
    blockedCoverage: [],
    reviewedBy: "owner-printings-keyid-5-8",
  }),
  decision({
    decisionId: "D05",
    status: "resolved",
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
    interpretations: [
      {
        id: "distinct-elimination-paths",
        summary:
          "Surrender, deck-exhaustion forfeit, Drakh loss, and disconnection keep distinct cleanup. No generic last-player Major Victory for other elimination causes.",
      },
      { id: "unify-as-surrender", summary: "Rejected: treat every elimination like surrender." },
    ],
    selectedInterpretation: "distinct-elimination-paths",
    rationale:
      "Rulebook cases are specific. Cards that grant a generic last-player Major Victory stay blocked; other cards are not gated by D05.",
    testIds: ["END07"],
    blockedCoverage: ["generic last-player major victory"],
    reviewedBy: "rulebook-surrender-drakh-distinct",
  }),
  decision({
    decisionId: "D06",
    status: "resolved",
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
      { id: "skip-on-tie", summary: "Nobody acts; skip the mercenary action and record the tie." },
    ],
    selectedInterpretation: "skip-on-tie",
    rationale: "Without a sourced universal tie-break, a tied bid uses nobody. The mercenary action is skipped and the match records D06.",
    testIds: ["D06-tie"],
    blockedCoverage: [],
    reviewedBy: "engine-mercenary-tie-skip",
  }),
  decision({
    decisionId: "D07",
    status: "resolved",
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
    interpretations: [
      {
        id: "no-tournament-preset",
        summary: "Do not ship a tournament preset; keep original constructed (45) as the default format floor.",
      },
    ],
    selectedInterpretation: "no-tournament-preset",
    rationale:
      "Optional tournament notes are not a complete packet. No lobby preset is labeled tournament; a 60-card format is not substituted for original constructed.",
    testIds: ["SET01"],
    blockedCoverage: ["tournament-format"],
    reviewedBy: "original-constructed-only",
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
