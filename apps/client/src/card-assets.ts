import type { OwnerCardFace } from "@b5/card-catalog/face";
import { cardMarks } from "./card-marks";

const ABILITY_FILES = ["diplomacy.png", "intrigue.png", "psi.png", "military.png", "leadership.png"] as const;
/** Shared chrome under `/assets/graphics` (safe to reuse widely). */
export function cardChromeUrls(card: OwnerCardFace): string[] {
  return [
    `/assets/graphics/${card.frameFile}`,
    "/assets/graphics/quote.png",
    "/assets/graphics/cost.png",
    ...ABILITY_FILES.map((file) => `/assets/graphics/${file}`),
    ...cardMarks(card.marks).map(({ file }) => `/assets/graphics/${file}`),
  ];
}

/** Portrait URLs under `/assets/cards` — load only when that face is shown. */
export function cardImageUrl(card: OwnerCardFace): string | null {
  if (!card.imageFile) return null;
  return `/assets/cards/${encodeURIComponent(card.imageFile)}`;
}

/** @deprecated Prefer cardChromeUrls / cardImageUrl — kept for older tests. */
export function cardAssetUrls(card: OwnerCardFace): string[] {
  const image = cardImageUrl(card);
  return image ? [...cardChromeUrls(card), image] : cardChromeUrls(card);
}

