import { realpathSync as cliRealpath } from "node:fs";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogMap } from "@b5/card-catalog";

interface CardPriority {
  printingId: number;
  name: string;
  priority: number;
  decks: string[];
  fit: string;
  requirements: string[];
  replacementCandidates: number[];
  implementationWork: string[];
  statusAtReview: string;
}

/** Live implementation and actual curated-deck inclusion for the saved shortlist. */
export function auditDeckCardPriorities() {
  const plan = JSON.parse(readFileSync(new URL("./card-priorities.json", import.meta.url), "utf8")) as {
    reviewedOn: string; ruleset: string; cards: CardPriority[];
  };
  const library = JSON.parse(readFileSync(new URL("./seed.json", import.meta.url), "utf8")) as {
    decks: Array<{ id: string; cards: Array<{ printingId: number }> }>;
  };
  const decks = new Set(library.decks.map(deck => deck.id));
  const catalog = catalogMap();
  const cards = plan.cards.map(entry => {
    const cardId = `owner:${entry.printingId}`, direct = catalog.get(cardId);
    if (!direct || direct.name !== entry.name) throw new Error(`Priority printing/name mismatch: ${cardId}`);
    if (entry.decks.some(id => !decks.has(id))) throw new Error(`Unknown affected deck: ${cardId}`);
    if (entry.replacementCandidates.some(id => !catalog.has(`owner:${id}`))) throw new Error(`Unknown slot candidate: ${cardId}`);
    const playable = direct.coverageByRuleset[plan.ruleset] === "enabled" ? direct : [...catalog.values()]
      .find(card => card.id.startsWith("published.") && card.printingIds.includes(cardId) && card.coverageByRuleset[plan.ruleset] === "enabled");
    const includedInDecks = library.decks.filter(deck => deck.cards.some(card => card.printingId === entry.printingId)).map(deck => deck.id);
    return {
      ...entry, cardId,
      currentStatus: playable ? includedInDecks.length ? "included-in-decks" : "ready-for-deck-review" : "blocked",
      currentCoverage: direct.coverageByRuleset[plan.ruleset],
      behaviorId: playable?.behaviorRefsByRuleset[plan.ruleset] ?? null,
      includedInDecks,
    };
  });
  return { reviewedOn: plan.reviewedOn, ruleset: plan.ruleset,
    blocked: cards.filter(card => card.currentStatus === "blocked").length,
    readyForDeckReview: cards.filter(card => card.currentStatus === "ready-for-deck-review").length,
    integrated: cards.filter(card => card.currentStatus === "included-in-decks").length,
    cards, limits: "Priority is a design judgment. Enabled coverage does not automatically add a card or establish match performance." };
}

if (process.argv[1] && cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))) {
  console.log(JSON.stringify(auditDeckCardPriorities(), null, 2));
}
