import type { TableGraphics } from "../table-graphics";

/**
 * Full 3D renders at most two device pixels per CSS pixel. A 3x screen would
 * otherwise draw 2.25x the pixels of a 2x one with no readable gain; a 2x
 * screen is unchanged (see docs/performance/table-preview-pixel-ratio.md).
 */
export const FULL_MAX_PIXEL_RATIO = 2;

/** Reduced 3D draws below CSS resolution (its engine ignores device pixel ratio). */
export const REDUCED_HARDWARE_SCALING = 1.5;

/** Babylon hardware scaling level: CSS pixels per rendered pixel. */
export function hardwareScalingFor(quality: TableGraphics, devicePixelRatio: number): number {
  if (quality === "reduced") return REDUCED_HARDWARE_SCALING;
  const ratio = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return 1 / Math.min(FULL_MAX_PIXEL_RATIO, ratio);
}

/** The page's device pixel ratio, or 1 outside a browser. */
export function currentDevicePixelRatio(): number {
  return typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
}

interface ScalableEngine {
  getHardwareScalingLevel(): number;
  setHardwareScalingLevel(level: number): void;
}

/**
 * Babylon's `limitDeviceRatio` holds only at construction: `resize()` then
 * multiplies the level by each later device-pixel-ratio change (monitor moves,
 * browser zoom). Re-assert the intended level after every engine resize.
 * Returns whether the level changed (Babylon resizes the canvas when it does).
 */
export function applyHardwareScaling(engine: ScalableEngine, quality: TableGraphics, devicePixelRatio: number): boolean {
  const level = hardwareScalingFor(quality, devicePixelRatio);
  if (Math.abs(engine.getHardwareScalingLevel() - level) < 1e-9) return false;
  engine.setHardwareScalingLevel(level);
  return true;
}
