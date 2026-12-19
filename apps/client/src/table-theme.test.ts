import { describe, expect, it } from "vitest";
import { TABLE_THEMES, loadTableTheme, nextTableTheme, tableThemeSpec, tintColor, tintContext } from "./table-theme";

describe("table theme", () => {
  it("defaults to the original table and cycles through every theme", () => {
    expect(loadTableTheme()).toBe("Original");
    expect(tableThemeSpec("Original")).toBeNull();
    let theme = loadTableTheme();
    const seen = TABLE_THEMES.map(() => theme = nextTableTheme(theme));
    expect(new Set(seen).size).toBe(7);
    for (const name of TABLE_THEMES.slice(1)) expect(tableThemeSpec(name)?.font).toBeTruthy();
  });

  it("re-tints panel colours but keeps their lightness, status colours and the theme's own colours", () => {
    const chrome = tableThemeSpec("Holo table")!.chrome;
    const light = (hex: string) => (Math.max(...[1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16))) + Math.min(...[1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)))) / 510;
    for (const colour of ["#0b111a", "#8aa0b4", "#f7f3ea", "#f5cf72"]) {
      const moved = tintColor(colour, chrome);
      expect(moved).not.toBe(colour);
      expect(light(moved)).toBeCloseTo(light(colour), 1);
    }
    expect(tintColor("#102018cc", chrome)).toMatch(/^#[0-9a-f]{6}cc$/);
    expect(tintColor("#ef6767", chrome)).toBe("#ef6767"); // damage red
    expect(tintColor("#57ebbc", chrome)).toBe("#57ebbc"); // legal green
    expect(tintColor("#49F2D5", chrome)).toBe("#49F2D5"); // upper case: the theme's own
    expect(tintColor("rgba(0,0,0,.5)", chrome)).toBe("rgba(0,0,0,.5)");
  });

  it("filters a drawing context only while a theme is set", () => {
    const store: Record<string, unknown> = {};
    const proto = Object.defineProperties({}, Object.fromEntries(["fillStyle", "strokeStyle", "font"].map(key =>
      [key, { get: () => store[key], set: (value: unknown) => { store[key] = value; }, configurable: true }])));
    const context = Object.create(proto) as { fillStyle: unknown; font: string };
    let spec = tableThemeSpec("Console");
    tintContext(context, () => spec);
    context.fillStyle = "#0b111a"; context.font = "bold 14px Georgia";
    expect(store.fillStyle).not.toBe("#0b111a");
    expect(store.font).toBe(`bold 14px ${spec!.font}`);
    spec = null;
    context.fillStyle = "#0b111a"; context.font = "bold 14px Georgia";
    expect(store).toMatchObject({ fillStyle: "#0b111a", font: "bold 14px Georgia" });
  });
});
