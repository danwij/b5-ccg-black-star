import { afterEach, describe, expect, it, vi } from "vitest";
import { softenFramePixels } from "./card-text-texture";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

const WIDTH = 356;
const HEIGHT = 510;
function frame(): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.set([40, 80, 120, 192], i);
  return pixels;
}
function pixel(pixels: Uint8ClampedArray, x: number, y: number) {
  return [...pixels.slice((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 4)];
}

describe("preview text texture", () => {
  it("preserves every pixel in Original mode", () => {
    const pixels = frame();
    const before = pixels.slice();
    softenFramePixels(pixels, WIDTH, HEIGHT, "Original");
    expect(pixels).toEqual(before);
  });

  it("changes the text area while preserving portraits, borders, and alpha", () => {
    const pixels = frame();
    softenFramePixels(pixels, WIDTH, HEIGHT, "Muted");
    expect(pixel(pixels, 100, 350)).toEqual([171, 181, 191, 192]);
    for (const [x, y] of [[100, 100], [5, 350], [350, 350], [100, 280], [100, 480]]) {
      expect(pixel(pixels, x, y)).toEqual([40, 80, 120, 192]);
    }
    expect(pixel(pixels, 13, 350)[0]).toBeLessThan(pixel(pixels, 24, 350)[0]);
    expect(pixel(pixels, 13, 350)[0]).toBeGreaterThan(40);
  });

  it("reduces light/dark differences more strongly in Muted mode", () => {
    const soft = frame(), muted = frame();
    const bright = (350 * WIDTH + 101) * 4;
    soft.set([220, 220, 220, 192], bright);
    muted.set([220, 220, 220, 192], bright);
    softenFramePixels(soft, WIDTH, HEIGHT, "Soft");
    softenFramePixels(muted, WIDTH, HEIGHT, "Muted");
    const difference = (data: Uint8ClampedArray) => pixel(data, 101, 350)[0] - pixel(data, 100, 350)[0];
    expect(difference(soft)).toBe(99);
    expect(difference(muted)).toBe(45);
  });

  it("persists the preview-only choice and cycles back to Original", async () => {
    const storage = { getItem: () => "Soft", setItem: vi.fn() };
    vi.stubGlobal("localStorage", storage);
    const settings = await import("./card-text-texture");
    expect(settings.getCardTextTexture()).toBe("Soft");
    settings.cycleCardTextTexture();
    expect(settings.getCardTextTexture()).toBe("Muted");
    expect(storage.setItem).toHaveBeenCalledWith("b5.preview.cardTextTexture", "Muted");
    settings.cycleCardTextTexture();
    expect(settings.getCardTextTexture()).toBe("Original");
  });
});
