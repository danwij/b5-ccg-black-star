import { frameFile, type OwnerCardFace } from "@b5/card-catalog/face";
import type { DamageReadout, PublicCard } from "@b5/rules-api";
import { displayedAbilities } from "./card-abilities";

/** Catalog face plus the match damage lesson, when this card is damaged or neutralized. */
export interface MatchCardFace extends OwnerCardFace {
  damageReadout?: DamageReadout;
}

function titleCase(value: string | undefined): string {
  if (!value) return "";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** Keep effective public text/stats while resolving the exact printed artwork. */
export function matchCardFace(card: PublicCard, catalog: readonly OwnerCardFace[], race: string | null = null): MatchCardFace {
  const face = ownerFaceFromPublic(card, race);
  if (card.hidden) return face;
  const source = catalog.find(entry => entry.id === card.definitionId || (card.definitionId && entry.definitionIds?.includes(card.definitionId)));
  if (!source) return face;
  return { ...source, ...face,
    subtype: source.subtype, boldText: source.boldText, flavorText: source.flavorText,
    race: card.race ?? source.race, frameFile: frameFile(face.primaryType, card.race ?? source.race),
    edition: source.edition, rarity: source.rarity,
    imageFile: source.imageFile, printingId: source.printingId,
    rulesText: card.text === undefined ? source.rulesText : face.rulesText,
  };
}

/**
 * Map an authorized public/hand card into the shared OwnerCardFace shape used by composeCard.
 * Search/catalog and the match table both render through the same face composer.
 */
export function ownerFaceFromPublic(card: PublicCard, raceHint: string | null = null): MatchCardFace {
  const primaryType = titleCase(card.primaryType) || "Character";
  const race =
    raceHint ??
    (primaryType === "Character" ? "Neutral" : null);
  return {
    id: card.definitionId ?? card.viewRef,
    printingId: 0,
    name: card.name ?? "Unknown card",
    primaryType,
    subtype: card.conflictToken?.type ?? card.conflictToken?.participationAbilities.map(titleCase).join(" and ") ?? "",
    race: primaryType === "Character" ? race : null,
    edition: "",
    rarity: "",
    printedCost: card.printedCost ?? null,
    abilities: displayedAbilities(primaryType, {
      diplomacy: card.abilities?.diplomacy,
      intrigue: card.abilities?.intrigue,
      psi: card.abilities?.psi,
      military: card.abilities?.military,
      leadership: card.abilities?.leadership,
    }, card.damageReadout),
    ...(card.damageReadout ? { damageReadout: card.damageReadout } : {}),
    marks: {
      conspiracy: card.marks.conspiracy,
      destiny: card.marks.destiny,
      doom: card.marks.doom,
      strife: card.marks.strife,
      shadow: card.marks.shadow,
      vorlon: card.marks.vorlon,
    },
    boldText: card.conflictToken ? "Temporary conflict token." : "",
    rulesText: (card.text ?? "") + (card.effectCounters ? Object.entries(card.effectCounters).map(([name,count])=>`\n${titleCase(name)} tokens: ${count}`).join("") : "") + (card.acquiredTraits?.length ? `\nAcquired text: ${card.acquiredTraits.join(", ")}` : "") + (card.chosenEffectRace ? `\nChosen race: ${card.chosenEffectRace}` : "") + (card.chosenAttackTargetLabel ? `\nStrife when attacking: ${card.chosenAttackTargetLabel}` : "") + (card.protection ? `\nProtects: ${card.protection.targetLabel}` : "") + (card.chaos !== undefined ? `\nChaos tokens: ${card.chaos}` : "") + (card.constructionTokens !== undefined ? `\nConstruction tokens: ${card.constructionTokens}` : ""),
    flavorText: "",
    imageFile: null,
    frameFile: frameFile(primaryType, primaryType === "Character" ? race : null),
    coverage: "normalized",
    enabled: false,
  };
}
