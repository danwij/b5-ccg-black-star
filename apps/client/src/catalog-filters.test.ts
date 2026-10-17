import { describe, expect, it } from "vitest";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { cardMatchesFilters, collectFilterOptions, emptyFilterState, panelIsActive } from "./catalog-filters";

function face(partial: Partial<OwnerCardFace>): OwnerCardFace {
  return {
    id: "owner:1",
    printingId: 1,
    name: "Delenn",
    primaryType: "Character",
    subtype: "",
    race: "Minbari",
    edition: "Premiere",
    rarity: "Rare",
    printedCost: null,
    abilities: { diplomacy: 5, leadership: 2 },
    marks: { vorlon: 1 },
    boldText: "Starting Ambassador.",
    rulesText: "Promote effect.",
    flavorText: "Quote.",
    imageFile: null,
    frameFile: "minbari.jpg",
    coverage: "normalized",
    enabled: false,
    ...partial,
  };
}

describe("catalog filters", () => {
  it("filters by type, race, mark and text", () => {
    const state = emptyFilterState();
    state.types.add("Character");
    state.races.add("Minbari");
    state.marks.add("Vorlon");
    state.query = "promote";
    expect(cardMatchesFilters(face({}), state, new Set(), new Set())).toBe(true);
    expect(cardMatchesFilters(face({ primaryType: "Event" }), state, new Set(), new Set())).toBe(false);
  });

  it("does not match flavor/quote text", () => {
    const state = emptyFilterState();
    state.query = "memories";
    expect(
      cardMatchesFilters(
        face({ rulesText: "Promote effect.", flavorText: "It brings back a lot of memories." }),
        state,
        new Set(),
        new Set(),
      ),
    ).toBe(false);
    state.query = "promote";
    expect(
      cardMatchesFilters(
        face({ rulesText: "Promote effect.", flavorText: "It brings back a lot of memories." }),
        state,
        new Set(),
        new Set(),
      ),
    ).toBe(true);
  });

  it("applies ability and cost ranges", () => {
    const state = emptyFilterState();
    state.diplomacyMin = "4";
    state.diplomacyMax = "6";
    state.costMin = "1";
    expect(cardMatchesFilters(face({}), state, new Set(), new Set())).toBe(false);
    expect(cardMatchesFilters(face({ printedCost: 3, abilities: { diplomacy: 5 } }), state, new Set(), new Set())).toBe(true);
    expect(cardMatchesFilters(face({ printedCost: 3, abilities: { diplomacy: 2 } }), state, new Set(), new Set())).toBe(false);
  });

  it("applies owned and wishlisted tri-state filters", () => {
    const state = emptyFilterState();
    state.owned = "yes";
    state.wishlisted = "no";
    const card = face({ id: "owner:9" });
    expect(cardMatchesFilters(card, state, new Set(["owner:9"]), new Set())).toBe(true);
    expect(cardMatchesFilters(card, state, new Set(["owner:9"]), new Set(["owner:9"]))).toBe(false);
  });

  it("collects option lists from the catalog", () => {
    const options = collectFilterOptions(
      [face({}), face({ primaryType: "Fleet", race: null, subtype: "Won" })],
      {
        cost: { min: 0, max: 10 },
        diplomacy: { min: 0, max: 8 },
        intrigue: { min: 0, max: 8 },
        psi: { min: 0, max: 8 },
        leadership: { min: 0, max: 8 },
        military: { min: 0, max: 12 },
      },
    );
    expect(options.types).toEqual(["Character", "Fleet"]);
    expect(options.races).toContain("(None)");
    expect(options.marks[0]).toBe("Conspiracy");
    expect(options.abilityRanges.diplomacy).toEqual({ min: 0, max: 8 });
  });

  it("marks panels active when they constrain results", () => {
    const state = emptyFilterState();
    expect(panelIsActive(state, "types")).toBe(false);
    state.types.add("Character");
    expect(panelIsActive(state, "types")).toBe(true);
  });
});
