import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { DamageReadout } from "@b5/rules-api";

/** Printed-style stat badges belong only to these card types, and omit zero values. */
export function visibleCardAbilities(primaryType: string, abilities: OwnerCardFace["abilities"]): OwnerCardFace["abilities"] {
  if (!["character", "location", "fleet"].includes(primaryType.toLowerCase())) return {};
  return Object.fromEntries(Object.entries(abilities).filter(([, value]) => value != null && value !== 0));
}

/**
 * Ability badges for a card in play. A stat reduced to 0 stays visible so the loss can be read.
 * Undamaged cards still omit printed zeros.
 */
export function displayedAbilities(
  primaryType: string,
  abilities: OwnerCardFace["abilities"],
  readout?: DamageReadout,
): OwnerCardFace["abilities"] {
  const visible = visibleCardAbilities(primaryType, abilities);
  if (!readout || !["character", "location", "fleet"].includes(primaryType.toLowerCase())) return visible;
  const next = { ...visible };
  for (const line of readout.abilities) {
    if (line.beforeDamage > 0 || line.current > 0) next[line.ability] = line.current;
  }
  return next;
}
