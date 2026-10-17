import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadOwnerCards } from "./owner-collection";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

describe("owner card collection", () => {
  const cards = loadOwnerCards(join(root, "data.sqlite"), join(root, "card_images"));

  it("reads every database row and matches the supplied images", () => {
    expect(cards).toHaveLength(1729);
    const missing = cards.filter((card) => card.imageFile === null);
    expect(missing.map((card) => card.name)).toEqual([]);
    expect(cards.every((card) => card.enabled === false && card.coverage === "normalized")).toBe(true);
  });

  it("keeps Delenn's printed race frame, art, ability and pictured mark", () => {
    const delenn = cards.find((card) => card.name === "Delenn" && card.edition === "Severed Dreams");
    expect(delenn).toMatchObject({
      primaryType: "Character",
      race: "Minbari",
      frameFile: "minbari.jpg",
      imageFile: "delenn_(promote).webp",
      printedCost: null,
      abilities: { diplomacy: 5, leadership: 2 },
      marks: { vorlon: 1 },
    });
    expect(delenn?.boldText).toContain("Starting Ambassador");
  });
});
