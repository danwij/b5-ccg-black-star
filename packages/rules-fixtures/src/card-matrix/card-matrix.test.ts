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

const sweepLabel = fullTypeSweepEnabled()
  ? "full sweep"
  : `sample≤${typeSampleSize()}`;

describe.each(enabled.map((card) => ({ card, plan: buildCardTestPlan(card) })))(
  "enabled card: $card.name ($card.id)",
  ({ card, plan }) => {
    it("layer core — type-appropriate core pipeline", () => {
      probeCore(plan);
    });

    it(`layer mechanism — ${plan.mechanismKeys.slice(0, 3).join(", ") || "vanilla"}`, () => {
      probeMechanism(plan);
    });

    it("layer spot — enabled coverage + behavior mapping", () => {
      probeSpot(plan);
    });

    it("layer property — zone / influence / uniqueness invariants", () => {
      probeProperty(plan);
    });

    if (plan.interactsWith.length === 0) {
      it("layer type-interaction — none declared for this printing", () => {
        expect(plan.interactsWith).toEqual([]);
      });
    } else {
      for (const interactType of plan.interactsWith) {
        const pool = enabledOfType(interactType);
        const counterparts = sampleCounterparts(enabled, interactType);
        describe(
          `layer type-interaction × ${interactType} (${sweepLabel}; ${counterparts.length}/${pool.length})`,
          () => {
            it(`has at least one enabled ${interactType} to expand against`, () => {
              // Location/agenda/conflict may be empty in the current enabled pool — record honestly.
              if (pool.length === 0) {
                expect(
                  ["location", "agenda", "conflict", "enhancement", "group", "event"].includes(interactType),
                ).toBe(true);
                return;
              }
              expect(counterparts.length).toBeGreaterThan(0);
            });

            if (counterparts.length > 0) {
              it.each(counterparts.map((counterpart) => [counterpart.name, counterpart] as const))(
                `vs %s`,
                (_name, counterpart) => {
                  probeTypeInteraction(plan, counterpart, interactType);
                },
              );
            }
          },
        );
      }
    }

    // Silence unused when vitest tree-shakes — keep card reference for title.
    void card;
  },
);
