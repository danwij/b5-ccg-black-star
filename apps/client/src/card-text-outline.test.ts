import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe("preview card text outline", () => {
  it("cycles all strengths and persists the preview-only preference", async () => {
    const storage = { getItem: vi.fn(() => "off"), setItem: vi.fn() };
    vi.stubGlobal("localStorage", storage);
    const settings = await import("./card-text-outline");
    for (const value of ["subtle", "medium", "strong", "off"]) {
      settings.cycleCardTextOutline();
      expect(settings.getCardTextOutline()).toBe(value);
      expect(storage.setItem).toHaveBeenLastCalledWith("b5.preview.cardTextOutline", value);
    }
  });

  it("restores saved choices and scales only the stroke", async () => {
    vi.stubGlobal("localStorage", { getItem: () => "medium" });
    const settings = await import("./card-text-outline");
    expect(settings.getCardTextOutline()).toBe("medium");
    expect(settings.cardTextOutlineStroke(2, "medium")).toEqual({ color: "#fff4d6", width: 0.7, alpha: 0.55, join: "round" });
    expect(settings.cardTextOutlineStroke(2, "off")).toBeUndefined();
    expect(settings.parseCardTextOutline("invalid")).toBe("off");
  });

  it("still toggles when storage is blocked", async () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw Error(); }, setItem: () => { throw Error(); } });
    const settings = await import("./card-text-outline");
    expect(settings.getCardTextOutline()).toBe("off");
    settings.cycleCardTextOutline();
    expect(settings.getCardTextOutline()).toBe("subtle");
  });
});
