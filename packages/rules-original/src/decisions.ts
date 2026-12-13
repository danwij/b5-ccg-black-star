import type { RuleDecision } from "@b5/rules-api";
import { PROFILE_ID, PROFILE_VERSION } from "./sources.js";

const ruleset = { id: PROFILE_ID, version: PROFILE_VERSION };

function decision(partial: Omit<RuleDecision, "ruleset" | "templateOnly">): RuleDecision {
  return { ...partial, ruleset };
}

export const DECISIONS: readonly RuleDecision[] = [
  decision({
    decisionId: "D01",
    status: "resolved",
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
        locator:
          "Conflict resolution Step 1 (resolution-only conflict bonuses); glossary Double, etc. (simultaneous multipliers before additives)",
        url: null,
        category: "rulebook",
        sourceHash: null,
      },
      {
        title: "Project clarifications C15 / C13",
        publicationDate: "2000-03-10",
        locator: "Resolution-only doubling does not apply to earlier attacks; contributions stay dynamic through resolution",
        url: null,
        category: "rulings",
        sourceHash: null,
      },
    ],
    affectedCardIds: [],
    interpretations: [
      { id: "universal-formula", summary: "Rejected: one multiply-then-add formula for every card and context." },
      {
        id: "staged-contextual",
        summary:
          "Printed-value changes, then continuous/permanent changes, then ordinary damage, then (at conflict resolution only) doubling of the current contribution when card/conflict text grants a resolution bonus.",
      },
    ],
    selectedInterpretation: "staged-contextual",
    rationale:
      "R1 p. 13 applies conflict doubling only at resolution (not during the Action Round for attacks). R1 glossary Double, etc. applies simultaneous multipliers before additives within one effect (e.g. attack damage). Spec §6.2 requires staged contextual modifiers rather than R2's 1999-01-13 universal multiply-before-add. Engine stages: printedDelta → continuous → damage → contribution×2 when resolutionDouble (or equivalent) and phase is resolution. Identity Unique/Limited/Multiple is not a D01 concern. Cards whose text needs extra hooks (double while participating, double an aftermath Psi bonus, select-who-doubles, Major Victory, etc.) stay blocked under ordinary worksheet/primitive review — not under D01.",
    testIds: ["MOD01", "MOD04", "MOD05"],
    blockedCoverage: [],
    reviewedBy: "r1-p13-glossary-double-c15-staged-contextual",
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
        locator:
          "Unconditional Surrender (p. 25): last remaining player scores Major Victory only when all others have surrendered; Draw Round empty-deck forfeit (p. 14); Victory / Major Agenda (p. 5)",
        url: null,
        category: "rulebook",
        sourceHash: null,
      },
      {
        title: "Project specification §9.8 / §10",
        publicationDate: "2026-10-16",
        locator: "Distinct surrender, deck-exhaustion forfeit, Drakh loss, disconnection; Major Agenda predicates",
        url: null,
        category: "comparison",
        sourceHash: null,
      },
    ],
    affectedCardIds: [],
    interpretations: [
      {
        id: "distinct-elimination-paths",
        summary:
          "Surrender, deck-exhaustion forfeit, Drakh loss, and disconnection keep distinct cleanup. Last-player Major Victory applies only when every other seat left by unconditional surrender.",
      },
      { id: "unify-as-surrender", summary: "Rejected: treat every elimination like surrender (including forfeit/timeout)." },
    ],
    selectedInterpretation: "distinct-elimination-paths",
    rationale:
      "R1 p. 25 awards last-player Major Victory only when all others have surrendered. R1 p. 14 deck-exhaustion forfeit removes the player without that surrender wording — it must not grant last-player Major Victory. Network disconnection is not unconditional surrender. Drakh has its own module cases. R1 p. 5 separately allows Major Victory via Major Agenda card text or the +10 power margin; those are not D05 elimination questions and are not gated by this decision. Engine stores forfeitCause (surrender | deck-exhaustion | disconnection | drakh) and awards method last-survivor-surrender only for the surrender path.",
    testIds: ["END07", "END08", "END09"],
    blockedCoverage: [],
    reviewedBy: "r1-p14-p25-distinct-elimination",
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
  decision({
    decisionId: "D09",
    status: "resolved",
    question: "When a revealed conflict has no legal target at its initiation and is discarded, are the costs paid at its declaration returned?",
    sources: [
      {
        title: "Published rulebook, Psi Corps v1.3b",
        publicationDate: "2000-03-10",
        locator: "p. 12 Conflict Round step 2: the target is declared when the conflict is initiated",
        url: null,
        category: "rulebook",
        sourceHash: null,
      },
      {
        title: "Babylon 5 Rulings (R2)",
        publicationDate: "1998-12-29",
        locator: "R2:p106:e5, e7, e10: with no legal target the conflict does not initiate and is discarded; it is not unsuccessful",
        url: null,
        category: "rulings",
        sourceHash: null,
      },
      {
        title: "Owner ruling (bug 12 question A)",
        publicationDate: "2026-12-12",
        locator: "docs/bug-12-plan.md section 12",
        url: null,
        category: "unofficial",
        sourceHash: null,
      },
    ],
    affectedCardIds: [],
    interpretations: [
      { id: "stay-spent", summary: "Rejected: costs paid at declaration stay spent, as with a discarded duplicate Limited conflict." },
      { id: "refund-paid", summary: "Return exactly what was paid at declaration: the influence actually spent comes back and the characters rotated to declare it are readied." },
    ],
    selectedInterpretation: "refund-paid",
    rationale:
      "No published source settles the costs. The owner ruled on 2026-12-12 that they are returned. The refund is the recorded amount actually paid, not the printed cost. Owner ruling 2026-12-13: the refund includes reveal-time payments for the discarded conflict (Full Mobilization's reveal fee, Shadow of a Shadow's Chaos), recorded as actual deltas when the card is revealed.",
    testIds: ["B12-no-target-refund", "B12-no-target-control"],
    blockedCoverage: [],
    reviewedBy: "owner-ruling-2026-12-12",
  }),
  decision({
    decisionId: "D10",
    status: "resolved",
    question: "Does the ambassador count as one of the Inner Circle for collective healing (R1 p. 22)?",
    sources: [
      {
        title: "Owner ruling",
        publicationDate: "2026-12-12",
        locator: "docs/typescript-rules-bugs.md question A; R1 p. 22 Heal a Character",
        url: null,
        category: "rulings",
        sourceHash: null,
      },
    ],
    affectedCardIds: [],
    interpretations: [
      { id: "others-only", summary: "Rejected: only the other Inner Circle characters count, so a lone ambassador never qualifies." },
      { id: "lone-ambassador-only", summary: "Rejected: keep the others-only rule and add a lone ambassador as a special case." },
      { id: "ambassador-counts", summary: "Every Inner Circle character, the ambassador included, must rotate to heal that turn; a lone ambassador that rotates to heal is fully healed at the end of the Action Round." },
    ],
    selectedInterpretation: "ambassador-counts",
    rationale: "R1 p. 22 heals the ambassador when all of a player's Inner Circle characters rotate to heal, and the ambassador belongs to the Inner Circle. The owner chose the literal reading: other characters rotating while the ambassador does not no longer heals it.",
    testIds: ["rules-rulings-2026-12-12 Ruling A"],
    blockedCoverage: [],
    reviewedBy: "owner-ruling-2026-12-12",
  }),
  decision({
    decisionId: "D11",
    status: "resolved",
    question: "Do Disruption, Removed from Power and Seeds of Anarchy resolve before other conflicts?",
    sources: [
      {
        title: "Owner ruling",
        publicationDate: "2026-12-12",
        locator: "docs/typescript-rules-bugs.md question B",
        url: null,
        category: "rulings",
        sourceHash: null,
      },
    ],
    affectedCardIds: ["owner:384", "owner:1227", "owner:1312"],
    interpretations: [
      { id: "resolve-first", summary: "Rejected: the earlier bindings resolved them first without printed support." },
      { id: "ordinary-order", summary: "They resolve in the ordinary conflict order." },
    ],
    selectedInterpretation: "ordinary-order",
    rationale: "Their printed text does not say they resolve first; the resolve-first setting is removed.",
    testIds: ["rules-rulings-2026-12-12 Ruling B"],
    blockedCoverage: [],
    reviewedBy: "owner-ruling-2026-12-12",
  }),
  decision({
    decisionId: "D12",
    status: "resolved",
    question: "Does the winner of an uncontested war gain influence when the target faction is already at 3 (R1 p. 24)?",
    sources: [
      {
        title: "Owner ruling",
        publicationDate: "2026-12-12",
        locator: "docs/typescript-rules-bugs.md question C; R1 p. 24 war rewards",
        url: null,
        category: "rulings",
        sourceHash: null,
      },
    ],
    affectedCardIds: [],
    interpretations: [
      { id: "transfer", summary: "Rejected: the gain is a transfer and needs a matching loss." },
      { id: "separate", summary: "The loss and the gain are separate; the winner gains 1 even when no target faction can lose." },
    ],
    selectedInterpretation: "separate",
    rationale: "R1 p. 24 lists the loss and the gain separately and does not call them a transfer.",
    testIds: ["rules-rulings-2026-12-12 Ruling C"],
    blockedCoverage: [],
    reviewedBy: "owner-ruling-2026-12-12",
  }),
  decision({
    decisionId: "D13",
    status: "resolved",
    question: "Can an effect that targets a card choose a conflict card on the table, including the conflict itself, or a face-down card?",
    sources: [
      {
        title: "Owner ruling",
        publicationDate: "2026-12-13",
        locator: "docs/typescript-rules-bugs.md Forced Impairment targets; R2:p44:e1; R2:p50:e1-e2",
        url: null,
        category: "rulings",
        sourceHash: null,
      },
    ],
    affectedCardIds: ["owner:543", "owner:1433"],
    interpretations: [
      { id: "any-card-on-table", summary: "Rejected: every card on the table, declared or revealed conflict cards included, is a legal target." },
      { id: "permanents-only", summary: "Only permanents can be targeted; a conflict card is not one until it converts, for example into an enhancement after it passes, and a face-down card (contingency, hidden agenda) is not one until revealed." },
    ],
    selectedInterpretation: "permanents-only",
    rationale: "Owner ruling 2026-12-13: \"'Target a card' means a permanent on the table. Some conflict cards can become enhancements if passed but until then they are not permanents.\" R2:p44:e1 (2001-02-27) agrees that impairing a conflict card has no effect. Owner ruling 2026-12-13 on \"Can Forced Impairment target a face-down contingency?\": \"No, not targetable\"; R2:p50:e1-e2 already rule out targeting a Hidden Agenda with anything that does not refer to one. Neutralized cards stay targetable (R2:p44:e7). The filter covers every user of the any-card list, Surgical Strike (owner:1433, \"non-major agenda\") included, since R2:p50:e1 allows only effects that refer to a Hidden Agenda.",
    testIds: ["rules-rulings-2026-12-13 Ruling E", "rules-rulings-2026-12-13 D13 face-down"],
    blockedCoverage: [],
    reviewedBy: "owner-ruling-2026-12-13",
  }),
];

export function decisionsHashInput(): unknown {
  return DECISIONS.map((d) => ({
    id: d.decisionId,
    status: d.status,
    selected: d.selectedInterpretation,
  }));
}
