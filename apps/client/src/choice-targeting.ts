import type { LegalDecisionDescription } from "@b5/rules-api";

/**
 * Map legal options that reference a card instance onto that card's viewRef
 * so the table can highlight and select by tapping the card.
 */
export function optionViewRef(optionId: string): string | null {
  const prefixes = ["sponsor:", "play:", "declare:", "promote:", "heal:", "repair:", "discard:", "attack:", "support:", "oppose:"];
  for (const prefix of prefixes) {
    if (optionId.startsWith(prefix)) return optionId.slice(prefix.length);
  }
  return null;
}

export function cardOptions(decision: LegalDecisionDescription | null | undefined): Array<{ optionId: string; viewRef: string; label: string }> {
  if (!decision) return [];
  return decision.options
    .map((option) => {
      const viewRef = optionViewRef(option.id);
      return viewRef ? { optionId: option.id, viewRef, label: option.label } : null;
    })
    .filter((entry): entry is { optionId: string; viewRef: string; label: string } => Boolean(entry));
}

export function nonCardOptions(decision: LegalDecisionDescription | null | undefined): Array<{ id: string; label: string }> {
  if (!decision) return [];
  return decision.options.filter((option) => !optionViewRef(option.id));
}
