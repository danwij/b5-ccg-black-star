import { describe, expect, it } from "vitest";
import { clampScroll, normalizeWheelDelta, scrollFromThumbY, scrollbarMetrics, virtualWindow } from "./catalog-scroll";

describe("catalog scroll", () => {
  it("clamps scroll to the content range", () => {
    expect(clampScroll(-10, 100)).toBe(0);
    expect(clampScroll(50, 100)).toBe(50);
    expect(clampScroll(200, 100)).toBe(100);
    expect(clampScroll(20, 0)).toBe(0);
  });

  it("uses real wheel deltas instead of ±1 steps", () => {
    const fine = normalizeWheelDelta({ deltaY: 12, deltaMode: 0 } as WheelEvent);
    const chunky = normalizeWheelDelta({ deltaY: 100, deltaMode: 0 } as WheelEvent);
    expect(fine).toBe(12);
    expect(chunky).toBe(100);
    expect(Math.abs(chunky)).toBeGreaterThan(Math.abs(fine));
  });

  it("scales line-mode wheel deltas into pixels", () => {
    expect(normalizeWheelDelta({ deltaY: 3, deltaMode: 1 } as WheelEvent, 40)).toBe(120);
  });

  it("maps thumb position back into scroll offset", () => {
    const metrics = scrollbarMetrics(0, 0, 8, 200, 0, 400, 1000, 200);
    expect(metrics.thumbH).toBeGreaterThanOrEqual(28);
    expect(scrollFromThumbY(metrics, metrics.trackY + metrics.thumbH / 2)).toBeCloseTo(0, 0);
    expect(scrollFromThumbY(metrics, metrics.trackY + metrics.trackH)).toBeCloseTo(400, 0);
  });

  it("computes a virtual card window with overscan", () => {
    const window = virtualWindow(410, 400, 800, 3, 90, 1);
    expect(window.startIndex).toBeLessThanOrEqual(3);
    expect(window.endIndex).toBeGreaterThan(window.startIndex);
    expect(window.endIndex).toBeLessThanOrEqual(90);
  });
});
