import type { PublicCard } from "@b5/rules-api";

export function chaosTokenLabel(card: Pick<PublicCard, "hidden" | "chaos"> | undefined): string | null {
  return card && !card.hidden && Number.isSafeInteger(card.chaos) && card.chaos! > 0 ? `◆ Chaos ×${card.chaos}` : null;
}
