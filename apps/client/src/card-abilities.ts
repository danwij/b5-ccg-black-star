import type { OwnerCardFace } from "@b5/card-catalog/face";

/** Printed-style stat badges belong only to these card types, and omit zero values. */
export function visibleCardAbilities(primaryType: string, abilities: OwnerCardFace["abilities"]): OwnerCardFace["abilities"] {
  if (!["character", "location", "fleet"].includes(primaryType.toLowerCase())) return {};
  return Object.fromEntries(Object.entries(abilities).filter(([, value]) => value != null && value !== 0));
}
