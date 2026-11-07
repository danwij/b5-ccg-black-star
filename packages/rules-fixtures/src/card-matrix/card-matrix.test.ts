import { describe, expect, it } from "vitest";
import { ownerPoolEnabled } from "@b5/card-catalog";
import type { CardDefinition, CardType } from "@b5/rules-api";
import { fullTypeSweepEnabled, sampleCounterparts, typeSampleSize } from "./counterparts";
import { CARD_TEST_LAYERS, LAYER_PURPOSE } from "./layers";
import { buildCardTestPlan } from "./plan";
import { probeCore, probeMechanism, probeProperty, probeSpot, probeTypeInteraction } from "./probes";

const RULESET = "published-original-v1";

const enabled = ownerPoolEnabled().filter((card) => card.coverageByRuleset[RULESET] === "enabled");

function enabledOfType(type: CardType): CardDefinition[] {
  return enabled.filter((card) => card.primaryType === type);
}

describe("Card test matrix (five layers per enabled card)", () => {
  it("registers the five layers with documented purpose", () => {
    expect(CARD_TEST_LAYERS).toEqual(["core", "mechanism", "spot", "type-interaction", "property"]);
    for (const layer of CARD_TEST_LAYERS) {
      expect(LAYER_PURPOSE[layer].length).toBeGreaterThan(10);
    }
  });

  it("builds a plan for every enabled owner card", () => {
    expect(enabled.length).toBeGreaterThan(0);
    for (const card of enabled) {
      const plan = buildCardTestPlan(card);
      expect(plan.layers).toEqual(CARD_TEST_LAYERS);
      expect(plan.card.id).toBe(card.id);
    }
  });

  it("samples type-interaction counterparts unless full sweep is requested", () => {
    const fleets = enabledOfType("fleet");
    if (fleets.length <= typeSampleSize()) return;
    const sampled = sampleCounterparts(enabled, "fleet");
    if (fullTypeSweepEnabled()) {
      expect(sampled.length).toBe(fleets.length);
    } else {
      expect(sampled.length).toBeLessThanOrEqual(typeSampleSize());
      expect(sampled.length).toBeGreaterThan(0);
      expect(sampled.length).toBeLessThan(fleets.length);
    }
  });
});
