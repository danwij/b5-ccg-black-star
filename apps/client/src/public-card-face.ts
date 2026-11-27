import { frameFile, type OwnerCardFace } from "@b5/card-catalog/face";
import type { DamageReadout, DamageProtectionReadout, PublicCard } from "@b5/rules-api";
import { displayedAbilities } from "./card-abilities";
import { addedCardText } from "./added-card-text";

/** Catalog face plus the match damage lesson, when this card is damaged or neutralized. */
export interface MatchCardFace extends OwnerCardFace {
  /** Public Pawn state, used by the portrait overlay rather than printed rules. */
  pawnTokens?: number;
  unityTokens?: number;
  damageReadout?: DamageReadout;
  damageProtection?: DamageProtectionReadout;
  textBlanked?: boolean;
  /** Only this rule block is struck; live notes from other effects stay readable. */
  blankedRulesText?: string;
  /** Conflict rules/status need readable text beyond the miniature printed face. */
  readableText?: string;
}

function titleCase(value: string | undefined): string {
  if (!value) return "";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

// Only named, player-facing card tokens belong on a card face. effectCounters
// also contains once-per-turn and processed-conflict bookkeeping, not tokens.
const CARD_TOKEN_COUNTERS = new Set(["bio-weapon", "dreaming", "empathy", "pawn", "probe", "psi-win", "sanctuary", "unity"]);
function cardTokenText(card: PublicCard): string {
  if (card.hidden) return "";
  return Object.entries(card.effectCounters ?? {}).filter(([name]) => CARD_TOKEN_COUNTERS.has(name))
    .map(([name, count]) => `\n${titleCase(name)} tokens: ${count}`).join("");
}

/** Short face copy only; the original rules and live standing stay in the reader. */
function tokenFaceText(card: PublicCard): string {
  const token = card.conflictToken!;
  const lines = (card.text ?? "").split(/\r?\n/);
  const abilities = (values: readonly string[]) => values.map(titleCase).join(" or ") || "See full rules";
  const pawn = token.type === "Intrigue and Psi" && (token.sourceDefinitionId === "owner:1508" || lines[0] === "Initiated by The Secret Masters.");
  return [
    lines.find(line => line.startsWith("Target: ")),
    `Support: ${abilities(token.participationAbilities)}.`,
    `Oppose: ${abilities(token.oppositionAbilities)}.`,
    pawn ? "Win: place a Pawn on the target." : "See source card for effects.",
  ].filter(Boolean).join("\n");
}

/** Keep effective public text/stats while resolving the exact printed artwork. */
export function matchCardFace(card: PublicCard, catalog: readonly OwnerCardFace[], race: string | null = null): MatchCardFace {
  if (card.hidden) return ownerFaceFromPublic(card, race);
  const sourceId = card.conflictToken?.sourceDefinitionId ?? card.definitionId;
  // Older recordings already name the public source in the token's text.
  const recordedSource = card.conflictToken && !sourceId ? /^Initiated by (.+)\.\r?\n/.exec(card.text ?? "")?.[1] : undefined;
  const source = catalog.find(entry => sourceId ? entry.id === sourceId || entry.definitionIds?.includes(sourceId) : recordedSource && entry.name === recordedSource);
  const face = ownerFaceFromPublic(card, race, source?.boldText, source?.rulesText);
  if (!source) return face;
  return { ...source, ...face,
    subtype: face.primaryType === source.primaryType && !card.conflictToken ? source.subtype : face.subtype,
    boldText: card.conflictToken ? face.boldText : source.boldText,
    flavorText: card.conflictToken ? "" : source.flavorText,
    race: card.conflictToken ? face.race : card.race ?? source.race,
    frameFile: frameFile(face.primaryType, card.conflictToken ? null : card.race ?? source.race),
    edition: source.edition, rarity: source.rarity,
    imageFile: source.imageFile, printingId: source.printingId,
    rulesText: face.rulesText,
  };
}

/**
 * Map an authorized public/hand card into the shared OwnerCardFace shape used by composeCard.
 * Search/catalog and the match table both render through the same face composer.
 */
export function ownerFaceFromPublic(card: PublicCard, raceHint: string | null = null, printedBoldText?: string, printedRulesText = ""): MatchCardFace {
  const primaryType = titleCase(card.primaryType) || "Character";
  const race =
    raceHint ??
    (primaryType === "Character" ? "Neutral" : null);
  return {
    id: card.definitionId ?? card.viewRef,
    printingId: 0,
    name: card.name ?? "Unknown card",
    primaryType,
    ...(!card.hidden && primaryType === "Character" && (card.effectCounters?.pawn ?? 0) > 0 ? { pawnTokens: card.effectCounters!.pawn } : {}),
    ...(!card.hidden && primaryType === "Aftermath" && card.effectCounters?.unity !== undefined ? { unityTokens: card.effectCounters.unity } : {}),
    ...(primaryType === "Conflict" && card.text ? { readableText: card.text } : {}),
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
    ...(!card.hidden && card.damageProtection ? { damageProtection: card.damageProtection } : {}),
    ...(!card.hidden && card.textBlanked ? {textBlanked:true,blankedRulesText:(card.conflictToken?tokenFaceText(card):card.text??printedRulesText).trim()} : {}),
    marks: {
      conspiracy: card.marks.conspiracy,
      destiny: card.marks.destiny,
      doom: card.marks.doom,
      strife: card.marks.strife,
      shadow: card.marks.shadow,
      vorlon: card.marks.vorlon,
    },
    chaosTokens: card.hidden ? undefined : card.chaos,
    boldText: card.conflictToken ? "Temporary conflict token." : "",
    rulesText: (card.conflictToken ? tokenFaceText(card) : card.text ?? printedRulesText) + cardTokenText(card) + addedCardText(card, printedBoldText) + (card.chosenEffectRace ? `\nChosen race: ${card.chosenEffectRace}` : "") + (card.chosenAttackTargetLabel ? `\nStrife when attacking: ${card.chosenAttackTargetLabel}` : "") + (card.protection ? `\nProtects: ${card.protection.targetLabel}` : "") + (card.chaos !== undefined ? `\nChaos tokens: ${card.chaos}` : "") + (card.constructionTokens !== undefined ? `\nConstruction tokens: ${card.constructionTokens}` : ""),
    flavorText: "",
    imageFile: null,
    frameFile: frameFile(primaryType, primaryType === "Character" ? race : null),
    coverage: "normalized",
    enabled: false,
  };
}
