import { Assets } from "pixi.js";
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

/** Collect every texture URL a composed card may need. */
export function cardAssetUrls(card: OwnerCardFace): string[] {
  const urls = [
    `/assets/graphics/${card.frameFile}`,
    "/assets/graphics/quote.png",
    "/assets/graphics/cost.png",
    ...ABILITY_FILES.map((file) => `/assets/graphics/${file}`),
  ];
  if (card.imageFile) urls.push(`/assets/cards/${encodeURIComponent(card.imageFile)}`);
  for (const [mark, file] of Object.entries(MARK_FILES)) {
    if ((card.marks[mark as keyof typeof MARK_FILES] ?? 0) > 0) urls.push(`/assets/graphics/${file}`);
  }
  return urls;
}

/** Warm Pixi asset cache for a result set so later composeCard calls stay mostly sync I/O. */
export async function prefetchCardAssets(cards: readonly OwnerCardFace[]): Promise<void> {
  const unique = [...new Set(cards.flatMap(cardAssetUrls))];
  await Promise.all(
    unique.map(async (url) => {
      try {
        await Assets.load(url);
      } catch {
        /* missing art is fine; compose falls back */
      }
    }),
  );
}

