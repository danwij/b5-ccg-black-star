import type { PublicCard } from "@b5/rules-api";

const names = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** Sort display positions without changing the observation or the card's identity. */
export function orderedHand(hand: readonly PublicCard[]): PublicCard[] {
  return [...hand].sort((left, right) => {
    const type = names.compare(left.primaryType ?? "", right.primaryType ?? "");
    const leftCost = left.printedCost ?? Infinity;
    const rightCost = right.printedCost ?? Infinity;
    return type || (leftCost === rightCost ? 0 : leftCost < rightCost ? -1 : 1)
      || names.compare(left.name ?? "", right.name ?? "")
      || left.viewRef.localeCompare(right.viewRef, "en");
  });
}
