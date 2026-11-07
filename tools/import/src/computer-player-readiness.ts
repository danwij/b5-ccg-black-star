import { realpathSync as cliRealpath } from "node:fs";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { catalogMap } from "@b5/card-catalog";
import { createComputerSmokeMatch, playablePrinting } from "./computer-player-smoke";
import { CARD_BACKLOG_PLAN } from "./card-backlog-plan";

/** Coverage alone is not readiness: validate both contextual alternatives and the selected setup too. */
export function auditComputerDecks() {
  const catalog = catalogMap();
  const library = JSON.parse(readFileSync(new URL("../../default-decks/seed.json", import.meta.url), "utf8")) as {
    decks: Array<{id: string; cards: Array<{printingId: number}>; ambassador: number; secondaryAmbassador?: number; opening: number[]; contextualCards?: Array<{ fallbackPrintingId: number }>}>;
  };
  const decks = library.decks.map(deck => {
    const ids = [...new Set([...deck.cards.map(card => card.printingId), ...(deck.contextualCards ?? []).map(rule => rule.fallbackPrintingId), deck.ambassador, ...deck.opening, ...(deck.secondaryAmbassador ? [deck.secondaryAmbassador] : [])])];
    const missing = ids.filter(id => { try { playablePrinting(`owner:${id}`); return false; } catch { return true; } })
      .map(id => ({ id: `owner:${id}`, name: catalog.get(`owner:${id}`)?.name ?? "Unknown printing",
        sourceGaps: CARD_BACKLOG_PLAN.filter(plan => plan.category === "rules-clarification-needed" && plan.cards.some(cardId => cardId === id)).map(plan => plan.gap) }));
    let setupError: string | undefined;
    if (!missing.length) {
      try { createComputerSmokeMatch(7, { opponentDeckId: deck.id }); }
      catch (error) { setupError = error instanceof Error ? error.message : String(error); }
    }
    return { deckId: deck.id, status: missing.length ? "blocked-cards" : setupError ? "blocked-setup" : "ready", missing, ...(setupError ? { setupError } : {}) };
  });
  const candidates = new Map<string, {cardId: string; name: string; decks: string[]; sourceGaps: string[]}>();
  for (const deck of decks.filter(deck => deck.missing.length === 1)) {
    const card = deck.missing[0], candidate = candidates.get(card.id) ?? { cardId: card.id, name: card.name, decks: [], sourceGaps: card.sourceGaps };
    candidate.decks.push(deck.deckId);
    candidates.set(card.id, candidate);
  }
  return { decks, singleCardCandidates: [...candidates.values()].sort((a, b) => b.decks.length - a.decks.length || a.cardId.localeCompare(b.cardId)),
    limits: "Candidates identify coverage gaps, not permission to assume unresolved rules. Coverage checks include contextual alternatives. Setup checks use Human opposition and normal engine commands. Candidate decks still need setup validation after implementation." };
}

if (process.argv[1] && cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))) console.log(JSON.stringify(auditComputerDecks(), null, 2));
