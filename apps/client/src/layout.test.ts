import { describe, expect, it } from "vitest";
import type { SeatObservation } from "@b5/rules-api";
import { hitTest, layoutScreen } from "./layout";

const observation = {
  status: "playing",
  hand: [{ viewRef: "card-1", name: "Diplomat" }],
  legalActions: [{ id: "pass", label: "Pass", explanation: "Pass" }],
} as SeatObservation;

describe("canvas layout", () => {
  it("hits the transformed hand card and misses the gap", () => {
    const boxes = layoutScreen(1200, 800, observation, "table");
    expect(hitTest(boxes, 40, 700)?.id).toBe("card:card-1");
    expect(hitTest(boxes, 2, 2)).toBeNull();
  });

  it("uses a narrower action column on a phone width", () => {
    const boxes = layoutScreen(390, 700, observation, "table");
    const action = boxes.find((box) => box.kind === "action");
    expect(action && action.w).toBeLessThan(390);
  });
});
