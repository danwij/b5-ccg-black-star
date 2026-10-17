import type { OwnerCardFace } from "@b5/card-catalog/face";

const ABILITY_FILES = ["diplomacy.png", "intrigue.png", "psi.png", "military.png", "leadership.png"] as const;
const MARK_FILES = {
  conspiracy: "conspiracy.png",
  destiny: "destiny.png",
  doom: "doom.png",
  strife: "strife.png",
  shadow: "shadow.png",
  vorlon: "vorlon.png",
} as const;

/** Shared chrome under `/assets/graphics` (safe to reuse widely). */
export function cardChromeUrls(card: OwnerCardFace): string[] {
  const urls = [
    `/assets/graphics/${card.frameFile}`,
    "/assets/graphics/quote.png",
    "/assets/graphics/cost.png",
    ...ABILITY_FILES.map((file) => `/assets/graphics/${file}`),
  ];
  for (const [mark, file] of Object.entries(MARK_FILES)) {
    if ((card.marks[mark as keyof typeof MARK_FILES] ?? 0) > 0) urls.push(`/assets/graphics/${file}`);
  }
  return urls;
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

