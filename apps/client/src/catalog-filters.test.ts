import { describe, expect, it } from "vitest";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { cardMatchesFilters, collectFilterOptions, emptyFilterState, panelIsActive } from "./catalog-filters";
import { applyFilterHit } from "./filter-ui";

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
  it("filters implemented rules in combination with existing filters and clears the selection", () => {
    const cards = [face({ rulesImplemented: true }), face({ rulesImplemented: false }),
      face({ primaryType: "Event", rulesImplemented: true })];
    let state = emptyFilterState();
    expect(cards.filter(card => cardMatchesFilters(card, state))).toHaveLength(3);
    state.types.add("Character");
    state = applyFilterHit(state, "set:rulesImplementation:Implemented");
    expect(panelIsActive(state, "rulesImplementation")).toBe(true);
    expect(cards.filter(card => cardMatchesFilters(card, state))).toEqual([cards[0]]);
    state = applyFilterHit(state, "set:rulesImplementation:Not implemented");
    expect(cards.filter(card => cardMatchesFilters(card, state))).toEqual(cards.slice(0, 2));
    state = applyFilterHit(state, "set:rulesImplementation:Implemented");
    expect(cards.filter(card => cardMatchesFilters(card, state))).toEqual([cards[1]]);
    state = applyFilterHit(state, "clear");
    expect(panelIsActive(state, "rulesImplementation")).toBe(false);
    expect(cards.filter(card => cardMatchesFilters(card, state))).toHaveLength(3);
  });

  it("offers rules implementation only for the admin catalogue", () => {
    expect(collectFilterOptions([]).rulesImplementation).toBeUndefined();
    expect(collectFilterOptions([], undefined, true).rulesImplementation).toEqual(["Implemented", "Not implemented"]);
  });

  it("filters by type, race, mark and text", () => {
    const state = emptyFilterState();
    state.types.add("Character");
    state.races.add("Minbari");
    state.marks.add("Vorlon");
    state.query = "promote";
    expect(cardMatchesFilters(face({}), state)).toBe(true);
    expect(cardMatchesFilters(face({ primaryType: "Event" }), state)).toBe(false);
  });

  it("does not match flavor/quote text", () => {
    const state = emptyFilterState();
    state.query = "memories";
    expect(
      cardMatchesFilters(
        face({ rulesText: "Promote effect.", flavorText: "It brings back a lot of memories." }),
        state,
      ),
    ).toBe(false);
    state.query = "promote";
    expect(
      cardMatchesFilters(
        face({ rulesText: "Promote effect.", flavorText: "It brings back a lot of memories." }),
        state,
      ),
    ).toBe(true);
  });

  it("applies ability and cost ranges", () => {
    const state = emptyFilterState();
    state.diplomacyMin = "4";
    state.diplomacyMax = "6";
    state.costMin = "1";
    expect(cardMatchesFilters(face({}), state)).toBe(false);
    expect(cardMatchesFilters(face({ printedCost: 3, abilities: { diplomacy: 5 } }), state)).toBe(true);
    expect(cardMatchesFilters(face({ printedCost: 3, abilities: { diplomacy: 2 } }), state)).toBe(false);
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
