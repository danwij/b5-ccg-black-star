import { describe, expect, it } from "vitest";
import { cardAssetUrls } from "./card-assets";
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
  it("lists frame, art, shared chrome, and used mark icons", () => {
    const urls = cardAssetUrls(face());
    expect(urls).toContain("/assets/graphics/minbari_character.png");
    expect(urls.some((url) => url.includes("Delenn"))).toBe(true);
    expect(urls).toContain("/assets/graphics/cost.png");
    expect(urls).toContain("/assets/graphics/vorlon.png");
    expect(urls).not.toContain("/assets/graphics/shadow.png");
  });
});
