import type { PublicCard } from "@b5/rules-api";

const clauses = (text: string) => text.split(".").map(value => value.trim()).filter(Boolean);
const key = (text: string) => text.replace(/’/g, "'").replace(/\s+/g, " ").toLowerCase();

/** Display the authority's live grants; never infer gameplay effects from card prose. */
export function addedCardText(card: PublicCard, printedBoldText?: string): string {
  if (card.hidden) return "";
  // Preserve the standalone face API used by old recordings and choice previews.
  if (printedBoldText === undefined && card.acquiredTraits?.length) {
    const active = card.acquiredTraits.filter(trait => !card.effectiveTraits || card.effectiveTraits.flatMap(clauses).some(value => key(value) === key(trait)));
    return active.length ? `\nAcquired text: ${active.join(", ")}` : "";
  }
  const current = [...new Set((card.effectiveTraits ?? card.acquiredTraits ?? []).flatMap(clauses))];
  const printed = new Set(clauses(printedBoldText ?? "").map(key));
  const added = current.filter(trait => {
    if (printed.has(key(trait))) return false;
    // These normalized query aliases are not additional text bestowed on the card.
    if (key(trait) === "ambassador's assistant" && current.some(value => /.+ Ambassador['’]s Assistant$/i.test(value))) return false;
    if (key(trait) === "species ambassador") return false;
    return true;
  });
  return added.length ? `\n${printedBoldText === undefined && card.effectiveTraits ? "Current traits" : "Added text"}: ${added.join(". ")}.` : "";
}
