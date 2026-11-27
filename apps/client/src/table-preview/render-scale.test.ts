import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core";
import { applyHardwareScaling, FULL_MAX_PIXEL_RATIO, hardwareScalingFor, REDUCED_HARDWARE_SCALING } from "./render-scale";

describe("hardwareScalingFor", () => {
  it.each([
    [1, 1], [1.25, 1 / 1.25], [1.5, 1 / 1.5], [2, 0.5], [2.625, 0.5], [3, 0.5], [4, 0.5],
  ])("full 3D at device ratio %s renders at scaling %s", (dpr, level) => {
    expect(hardwareScalingFor("full", dpr)).toBeCloseTo(level, 12);
  });

  it("keeps browser zoom-out below one device pixel per CSS pixel", () => {
    expect(hardwareScalingFor("full", 0.8)).toBeCloseTo(1.25, 12);
  });

  it("falls back to one device pixel when the ratio is missing or invalid", () => {
    for (const dpr of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(hardwareScalingFor("full", dpr)).toBe(1);
  });

  it("leaves reduced 3D at its fixed below-CSS resolution at every ratio", () => {
    for (const dpr of [1, 2, 3]) expect(hardwareScalingFor("reduced", dpr)).toBe(REDUCED_HARDWARE_SCALING);
  });

  it("caps at two device pixels per CSS pixel", () => {
    expect(FULL_MAX_PIXEL_RATIO).toBe(2);
  });
});

/** NullEngine reports a constant level; expose the real one Babylon's resize() updates. */
class ScalingEngine extends NullEngine {
  override getHardwareScalingLevel(): number { return this._hardwareScalingLevel; }
}

describe("applyHardwareScaling with Babylon's own resize", () => {
  const host = globalThis as { window?: unknown };
  const original = host.window;
  afterEach(() => { if (original === undefined) delete host.window; else host.window = original; });

  it("restores the cap after Babylon rescales on device-pixel-ratio changes", () => {
    const screen = { devicePixelRatio: 3, addEventListener() {}, removeEventListener() {} };
    host.window = screen;
    const engine = new ScalingEngine();
    try {
      engine.adaptToDeviceRatio = true;
      engine.resize(); // record the starting ratio as Babylon does at construction
      expect(applyHardwareScaling(engine, "full", screen.devicePixelRatio)).toBe(true);
      expect(engine.getHardwareScalingLevel()).toBeCloseTo(0.5, 12);

      // Window moves to a 1x monitor: Babylon multiplies by 3/1 and would
      // render at two thirds of CSS resolution.
      screen.devicePixelRatio = 1;
      engine.resize();
      expect(engine.getHardwareScalingLevel()).toBeCloseTo(1.5, 12);
      expect(applyHardwareScaling(engine, "full", screen.devicePixelRatio)).toBe(true);
      expect(engine.getHardwareScalingLevel()).toBeCloseTo(1, 12);

      // Back to 3x: Babylon would render at 3x, past the cap.
      screen.devicePixelRatio = 3;
      engine.resize();
      expect(engine.getHardwareScalingLevel()).toBeCloseTo(1 / 3, 12);
      expect(applyHardwareScaling(engine, "full", screen.devicePixelRatio)).toBe(true);
      expect(engine.getHardwareScalingLevel()).toBeCloseTo(0.5, 12);

      // A resize without a ratio change needs no second canvas resize.
      engine.resize();
      expect(applyHardwareScaling(engine, "full", screen.devicePixelRatio)).toBe(false);
      expect(engine.getHardwareScalingLevel()).toBeCloseTo(0.5, 12);
    } finally {
      engine.dispose();
    }
  });
});
