import { describe, expect, it } from "vitest";
import { cardChromeUrls, cardImageUrl } from "./card-assets";
import type { OwnerCardFace } from "@b5/card-catalog/face";

function face(partial: Partial<OwnerCardFace> = {}): OwnerCardFace {
  return {
    id: "1",
    name: "Delenn",
    primaryType: "Character",
    subtype: "",
    race: "Minbari",
    edition: "Premier",
    rarity: "Rare",
    printedCost: 5,
    frameFile: "minbari_character.png",
    imageFile: "Delenn.jpg",
    boldText: "",
    rulesText: "",
    flavorText: "",
    abilities: { diplomacy: 5 },
    marks: { vorlon: 1 },
    ...partial,
  } as OwnerCardFace;
}

describe("card assets", () => {
  it("keeps card_images separate from shared chrome", () => {
    const card = face();
    const chrome = cardChromeUrls(card);
    expect(chrome).toContain("/assets/graphics/minbari_character.png");
    expect(chrome).toContain("/assets/graphics/vorlon.png");
    expect(chrome.every((url) => !url.includes("/assets/cards/"))).toBe(true);
    expect(cardImageUrl(card)).toContain("/assets/cards/");
    expect(cardImageUrl(card)).toContain("Delenn");
  });
});
