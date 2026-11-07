import { afterEach, describe, expect, it, vi } from "vitest";
import { loadTableGraphics, saveTableGraphics, TABLE_GRAPHICS_KEY } from "./table-graphics";

afterEach(() => vi.unstubAllGlobals());
describe("table graphics preference", () => {
  it("defaults to full 3D and remembers a reduced or 2D choice", () => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
    expect(loadTableGraphics()).toBe("full");
    saveTableGraphics("reduced"); expect(loadTableGraphics()).toBe("reduced");
    saveTableGraphics("2d"); expect(loadTableGraphics()).toBe("2d");
    values.set(TABLE_GRAPHICS_KEY, "corrupt"); expect(loadTableGraphics()).toBe("full");
  });
  it("keeps the application usable when storage is blocked", () => {
    vi.stubGlobal("localStorage", { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } });
    expect(loadTableGraphics()).toBe("full");
    expect(() => saveTableGraphics("2d")).not.toThrow();
  });
});
