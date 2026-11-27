import { describe, expect, it } from "vitest";
import { destinationRow, unionRegion, uploadRegion } from "./gui-partial-upload";

describe("partial GUI texture upload regions", () => {
  it("rounds outward, pads and clamps the invalidated rectangle", () => {
    expect(uploadRegion({ left: 100.4, top: 50.6, width: 20.2, height: 10.1 }, 1280, 676))
      .toEqual({ x: 98, y: 48, width: 25, height: 15 });
    expect(uploadRegion({ left: 1, top: 0, width: 30, height: 30 }, 1280, 676)).toEqual({ x: 0, y: 0, width: 33, height: 32 });
    expect(uploadRegion({ left: 1270, top: 670, width: 50, height: 50 }, 1280, 676)).toEqual({ x: 1268, y: 668, width: 12, height: 8 });
  });

  it("falls back to a full upload when the region is everything, empty or unusable", () => {
    expect(uploadRegion(null, 1280, 676)).toBeNull();
    expect(uploadRegion({ left: 0, top: 0, width: 1280, height: 676 }, 1280, 676)).toBeNull();
    expect(uploadRegion({ left: 1, top: 1, width: 1278, height: 674 }, 1280, 676)).toBeNull();
    expect(uploadRegion({ left: 2000, top: 10, width: 5, height: 5 }, 1280, 676)).toBeNull();
    expect(uploadRegion({ left: Number.NaN, top: 0, width: 5, height: 5 }, 1280, 676)).toBeNull();
    expect(uploadRegion({ left: 0, top: 0, width: 5, height: 5 }, 0, 0)).toBeNull();
  });

  it("merges regions and lets a full redraw win", () => {
    const a = { x: 10, y: 20, width: 30, height: 40 }, b = { x: 100, y: 5, width: 10, height: 10 };
    expect(unionRegion(a, b)).toEqual({ x: 10, y: 5, width: 100, height: 55 });
    expect(unionRegion(a, null)).toBeNull();
    expect(unionRegion(null, b)).toBeNull();
  });

  it("places the region from the bottom of a flipped texture", () => {
    const region = { x: 10, y: 20, width: 30, height: 40 };
    expect(destinationRow(region, 676, false)).toBe(20);
    expect(destinationRow(region, 676, true)).toBe(616);
    expect(destinationRow({ x: 0, y: 0, width: 5, height: 676 }, 676, true)).toBe(0);
  });
});
