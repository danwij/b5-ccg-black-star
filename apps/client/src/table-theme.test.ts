import { describe, expect, it, vi } from "vitest";
import { CALL_ICON_COLORS } from "./call-icons";
import { TABLE_THEMES, hasNewsStrip, loadCollapsedSections, loadPanelPlaces, loadTableTheme, nextTableTheme, panelPlacesLabel, saveCollapsedSections, savePanelPlaces, tableThemeSpec, tintColor, tintContext } from "./table-theme";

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
    for (const colour of [CALL_ICON_COLORS.on, CALL_ICON_COLORS.off, CALL_ICON_COLORS.leave]) expect(tintColor(colour, chrome)).toBe(colour); // voice call: on, off, hang up
    expect(tintColor("#49F2D5", chrome)).toBe("#49F2D5"); // upper case: the theme's own
    expect(tintColor("rgba(0,0,0,.5)", chrome)).toBe("rgba(0,0,0,.5)");
  });

  it("remembers which sections the player folded away, and opens everything when the saved value is unusable", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) });
    try {
      expect(loadCollapsedSections().size).toBe(0);
      saveCollapsedSections(new Set(["recap", "news"]));
      expect([...loadCollapsedSections()]).toEqual(["recap", "news"]);
      store.set("b5.table.sections.v1", "{not json");
      expect(loadCollapsedSections().size).toBe(0);
    } finally { vi.unstubAllGlobals(); }
  });

  it("keeps each theme's panel places apart, and falls back to the usual places", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) });
    try {
      expect(loadPanelPlaces("Console")).toEqual({ lists: "left", news: "bottom" });
      savePanelPlaces("Console", { lists: "right", news: "bottom" });
      savePanelPlaces("ISN broadcast", { lists: "left", news: "top" });
      expect(loadPanelPlaces("Console")).toEqual({ lists: "right", news: "bottom" });
      expect(loadPanelPlaces("ISN broadcast")).toEqual({ lists: "left", news: "top" });
      expect(loadPanelPlaces("Printed")).toEqual({ lists: "left", news: "bottom" });
      expect(panelPlacesLabel("Console", loadPanelPlaces("Console"))).toBe("lists right, status left");
      expect(panelPlacesLabel("Original", loadPanelPlaces("Original"))).toBe("status right");
      expect(TABLE_THEMES.filter(hasNewsStrip)).toEqual(["Living scene", "ISN broadcast"]);
      for (const damaged of ["{not json", "null", "[1]", '{"Console":{"lists":"up","news":7}}']) {
        store.set("b5.table.panels.v1", damaged);
        expect(loadPanelPlaces("Console")).toEqual({ lists: "left", news: "bottom" });
      }
    } finally { vi.unstubAllGlobals(); }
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
