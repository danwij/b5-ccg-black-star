import { describe, expect, it } from "vitest";
import { ownerPoolEnabled } from "@b5/card-catalog";
import type { CardDefinition, CardType } from "@b5/rules-api";
import { fullTypeSweepEnabled, sampleCounterparts, typeSampleSize } from "./counterparts";
import { buildCardTestPlan } from "./plan";
import { probeCore, probeMechanism, probeProperty, probeSpot, probeTypeInteraction } from "./probes";

import { matrixSubjects } from "./shards";

const RULESET = "published-original-v1";
const enabled = ownerPoolEnabled().filter((card) => card.coverageByRuleset[RULESET] === "enabled");
function enabledOfType(type: CardType): CardDefinition[] {
  return enabled.filter((card) => card.primaryType === type);
}

export function registerMatrixShard(index: number): void {
  const subjects = matrixSubjects(enabled, index);
  if (subjects.length === 0) {
    it(`matrix shard ${index + 1} has no selected subjects`, () => { expect(subjects).toEqual([]); });
  }
  const sweepLabel = fullTypeSweepEnabled()
    ? "full sweep"
    : `sample≤${typeSampleSize()}`;

  describe.each(subjects.map((card) => ({ card, plan: buildCardTestPlan(card) })))(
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
}
