import {describe, it, expect} from "vitest";
import {join} from "node:path";
import {loadOwnerCards} from "./owner-collection";
import {buildOwnerPool} from "./owner-pool";
import {copyEntryBindings} from "./copy-entry-bindings";

describe("Reviewed copy and special entry bindings", () => {
  for (const row of copyEntryBindings) it(row.id, () => {
    const face = loadOwnerCards(join(process.cwd(), "data.sqlite"), join(process.cwd(), "card_images"))
      .find(card => card.id === row.id)!;
    expect(buildOwnerPool([face]).definitions[0].behaviorRefsByRuleset["published-original-v1"]).toBe(row.behavior);
    for (const changed of [
      {...face, name: face.name + " II"},
      {...face, rulesText: face.rulesText + " Unreviewed clause."},
      {...face, printedCost: 999},
      {...face, race: "Unreviewed"},
      {...face, boldText: face.boldText + " New Trait."},
      {...face, subtype: face.subtype + " New"},
      {...face, abilities: {...face.abilities, diplomacy: 99}},
      {...face, marks: {...face.marks, destiny: 99}},
    ]) expect(buildOwnerPool([changed]).definitions[0].coverageByRuleset["published-original-v1"]).toBe("blocked");
  });
});
