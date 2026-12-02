import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadOwnerCards } from "./owner-collection";
import printedCostReview from "../data/printed-cost-corrections.json";
import { OWNER_POOL } from "./owner-pool-catalog";
import { PUBLISHED_SEED } from "./published-seed";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

describe("owner card collection", () => {
  const cards = loadOwnerCards(join(root, "data.sqlite"), join(root, "card_images"));

  it("reads every database row and matches the supplied images", () => {
    expect(cards).toHaveLength(1729);
    const missing = cards.filter((card) => card.imageFile === null);
    expect(missing.map((card) => card.name)).toEqual([]);
    expect(cards.every((card) => card.enabled === false && card.coverage === "normalized")).toBe(true);
  });

  it("carries database token names and location templates into faces and generated definitions", () => {
    const named = cards.filter(card => card.conflictTokenName);
    expect(named).toHaveLength(26);
    const custom: Record<string, string> = {"Babylon 5 Unrest": "Settle Babylon 5 Unrest", "Commerce Raiding": "Stop Commerce Raiding", "King Arthur": "Quest for a Card", "Independence": "Subjugate {location name}"};
    for (const card of named) {
      expect(card.conflictTokenName).toBe(custom[card.name] ?? card.name);
      expect(OWNER_POOL.find(definition => definition.id === card.id)?.conflictTokenName).toBe(card.conflictTokenName);
    }
  });

  it("keeps every approved scan cost in both imported faces and generated definitions", () => {
    expect(printedCostReview.corrections).toHaveLength(456);
    expect(printedCostReview.corrections.filter(entry => entry.printedCost === null)).toHaveLength(454);
    for (const entry of printedCostReview.corrections) {
      const id = `owner:${entry.printingId}`;
      expect(cards.find(card => card.id === id), id).toMatchObject({
        name: entry.expectedName, primaryType: entry.expectedType, printedCost: entry.printedCost,
      });
      expect(OWNER_POOL.find(card => card.id === id)?.printedCost, id).toBe(entry.printedCost);
    }
    expect(PUBLISHED_SEED.find(card => card.id === "published.not-meant-to-be")?.printedCost).toBeNull();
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

  it("loads cited published errata separately from printed text", () => {
    for (const name of ["Elizabeth Trent", "Full Mobilization", "Eyes and Ears"]) {
      const printings = cards.filter((card) => card.name === name);
      expect(printings.length).toBeGreaterThan(0);
      for (const card of printings) {
        const errata = card.rulings!.filter((ruling) => ruling.id.startsWith("RE:published:"));
        expect(errata).toHaveLength(1);
        expect(errata[0]).toMatchObject({
          kind: "errata", ruleset: "published-original-v1", rulingDate: null,
          sourceUrl: "/sources/published-card-errata.pdf#page=1",
        });
        expect(errata[0]!.locator).toContain(name);
        expect(card.rulesText.length).toBeGreaterThan(0);
      }
    }
  });

  it("maps dated packet entries to the correct printing variant with page citations", () => {
    const promoter = cards.find((card) => card.printingId === 343)!;
    const ruling = promoter.rulings!.find((entry) => entry.id === "R2:p30:e6");
    expect(ruling).toMatchObject({
      rulingDate: "2000-02-19", sourceUrl: "https://obj.vassalengine.org/images/b/b1/Rulings.pdf#page=30",
    });
    expect(ruling!.text).toContain("round both halves");
    for (const card of cards.filter((card) => card.name === "Delenn" && card.printingId !== 343)) {
      expect(card.rulings!.some((entry) => entry.id === "R2:p30:e6")).toBe(false);
    }
    for (const name of ["Non-Aligned Aide", "Non-Aligned Agent", "Non-Aligned Captain"]) {
      expect(cards.find((card) => card.name === name)!.rulings!.some((entry) => entry.id === "R2:p81:e3")).toBe(true);
    }
  });

  it("lists the general replacement-cost ruling on applicable card faces", () => {
    const replacementRuling = (printingId: number) => cards.find((card) => card.printingId === printingId)!
      .rulings!.filter((ruling) => ruling.id === "R2:p99:e1");

    // Alfred Bester, both Captain Lochley printings, Prime Minister Mollari, and Barren Worlds.
    for (const printingId of [54, 195, 196, 1133, 121]) {
      expect(replacementRuling(printingId)).toEqual([expect.objectContaining({
        rulingDate: "1999-08-16",
        sourceUrl: "https://obj.vassalengine.org/images/b/b1/Rulings.pdf#page=99",
        text: expect.stringContaining("Replacement is free unless the card specifically says otherwise"),
      })]);
    }
    // Hidden Knowledge puts cards back in a deck. Return to Ideals replaces an agenda.
    for (const printingId of [636, 1246]) {
      expect(replacementRuling(printingId)).toEqual([]);
    }
  });
});
