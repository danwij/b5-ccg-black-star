import type { PublicCard } from "@b5/rules-api";

export interface AttachmentLink { card: PublicCard; relation: "parent" | "attachment"; label: string }
export const inPlay = (card: PublicCard) => !card.hidden && ["support", "innerCircle", "agenda"].includes(card.zone);

/** Read only the recipient's visible, current attachment links. Never infer hidden cards. */
export function cardAttachments(cards: Iterable<PublicCard>, ref: string): AttachmentLink[] {
  const visible = [...cards].filter(inPlay);
  const current = visible.find(card => card.viewRef === ref);
  if (!current) return [];
  const parent = visible.find(card => card.viewRef === current.attachedTo && card.viewRef !== ref);
  return [
    ...(parent ? [{ card: parent, relation: "parent" as const, label: `View parent: ${parent.name ?? "Card"}` }] : []),
    ...visible.filter(card => card.attachedTo === ref && card.viewRef !== ref)
      .map(card => ({ card, relation: "attachment" as const, label: `View attachment: ${card.name ?? "Card"}` })),
  ];
}
