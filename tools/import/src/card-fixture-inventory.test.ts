import { expect, it } from "vitest";
import { resolve } from "node:path";
import { CATALOG } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { buildCardFixtureInventory } from "./card-fixture-inventory";

it("inventories every enabled published/owner printing and rejects behavior-bearing cards with no fixture source reference", () => {
  const inventory = buildCardFixtureInventory(resolve(import.meta.dirname, "../../.."));
  const enabled = CATALOG.filter(c => /^(owner:|published\.)/.test(c.id) && c.coverageByRuleset["published-original-v1"] === "enabled");
  expect(new Set(inventory.cards.map(c => c.id))).toEqual(new Set(enabled.map(c => c.id)));
  expect(inventory.cards.filter(c => c.classification === "needs-fixture-review").map(c => c.id)).toEqual([]);
  for (const card of inventory.cards) if (card.behaviorId) {
    expect(getBehavior(card.behaviorId), card.id).toBeDefined();
    expect(card.ruleFields.length, card.id).toBeGreaterThan(0);
    expect(card.sourceReferences.length, card.id).toBeGreaterThan(0);
  }
});
