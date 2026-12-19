/** Table looks a player can choose in settings. "Original" is the table as it has always been drawn. */
export const TABLE_THEMES = ["Original", "Printed", "Console", "Living scene", "Holo table", "ISN broadcast", "Quiet table"] as const;
export type TableTheme = (typeof TABLE_THEMES)[number];
export const TABLE_THEME_KEY = "b5.table.theme.v1";

export function loadTableTheme(): TableTheme {
  try {
    const saved = localStorage.getItem(TABLE_THEME_KEY);
    return TABLE_THEMES.find(value => value === saved) ?? "Original";
  } catch { return "Original"; } // Storage may be blocked; keep the default usable.
}

export function saveTableTheme(value: TableTheme): void {
  try { localStorage.setItem(TABLE_THEME_KEY, value); } catch { /* Session preference still works. */ }
}

/** Sections of a themed table the player has folded away ("recap", "conflicts", "news"); remembered like the theme. */
export const TABLE_SECTIONS_KEY = "b5.table.sections.v1";
export function loadCollapsedSections(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(TABLE_SECTIONS_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : []);
  } catch { return new Set(); } // Storage blocked or damaged: everything starts open.
}
export function saveCollapsedSections(sections: ReadonlySet<string>): void {
  try { localStorage.setItem(TABLE_SECTIONS_KEY, JSON.stringify([...sections])); } catch { /* Still folded for this visit. */ }
}

/** Where a theme's panels go; each theme keeps its own. The status panel (tensions, unrest, counters) takes the side the lists do not. */
export interface PanelPlaces { lists: "left" | "right"; news: "bottom" | "top" }
export const TABLE_PANELS_KEY = "b5.table.panels.v1";
function savedPanelPlaces(): Record<string, Partial<PanelPlaces> | undefined> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(TABLE_PANELS_KEY) ?? "{}");
    return saved && typeof saved === "object" ? saved as Record<string, Partial<PanelPlaces> | undefined> : {};
  } catch { return {}; } // Storage blocked or damaged: every theme keeps its usual places.
}
export function loadPanelPlaces(theme: TableTheme): PanelPlaces {
  const saved = savedPanelPlaces()[theme];
  return { lists: saved?.lists === "right" ? "right" : "left", news: saved?.news === "top" ? "top" : "bottom" };
}
export function savePanelPlaces(theme: TableTheme, places: PanelPlaces): void {
  try { localStorage.setItem(TABLE_PANELS_KEY, JSON.stringify({ ...savedPanelPlaces(), [theme]: places })); } catch { /* Session preference still works. */ }
}
/** How settings names a theme's places. The table as it has always been drawn has no lists, only the status panel. */
export const panelPlacesLabel = (theme: TableTheme, places: PanelPlaces): string => {
  const status = places.lists === "left" ? "right" : "left";
  return theme === "Original" ? `status ${status}` : `lists ${places.lists}, status ${status}`;
};
/** Only a theme that runs what changed as a strip has a strip to place. */
export const hasNewsStrip = (theme: TableTheme): boolean => { const spec = tableThemeSpec(theme); return Boolean(spec && spec.recap !== "panel"); };

export const nextTableTheme = (value: TableTheme): TableTheme => TABLE_THEMES[(TABLE_THEMES.indexOf(value) + 1) % TABLE_THEMES.length];

/** Everything a themed table draws with. The new table pieces use these as they are; the game's older panels are re-tinted to match. */
export interface TableThemeSpec {
  font: string; upper: boolean;
  /** Panels the theme adds: fill, text, quieter text, highlight and the text drawn on a highlight. */
  panel: string; panelAlpha: number; ink: string; dim: string; accent: string; onAccent: string;
  edge: string; thickness: number; radius: number;
  /** How the five phases are shown, and where the list of what changed since your last turn goes. */
  phase: "tabs" | "dots"; recap: "panel" | "ticker" | "reel"; recapTitle: string;
  /** Support, opposition and attack lines between cards. The quiet table shows the numbers on the cards instead. */
  lines: boolean;
  ambient: "none" | "seat-light" | "sweep" | "heading";
  /** The colour family the game's existing dark panels are moved into: background, borders, text, highlight. */
  chrome: { bg: string; edge: string; ink: string; accent: string };
}

const sans = "Segoe UI, Arial, Helvetica, sans-serif";
const SPECS: Record<Exclude<TableTheme, "Original">, TableThemeSpec> = {
  "Printed": { font: "Arial, Helvetica, sans-serif", upper: false, panel: "#eadfce", panelAlpha: 1, ink: "#20140a", dim: "#6b5a48", accent: "#0d0d0f", onAccent: "#f0c869",
    edge: "#20140a", thickness: 2, radius: 3, phase: "tabs", recap: "panel", recapTitle: "Since your last turn", lines: true, ambient: "none",
    chrome: { bg: "#12100e", edge: "#d6c6b0", ink: "#f3ead9", accent: "#f0c869" } },
  "Console": { font: sans, upper: true, panel: "#0a121c", panelAlpha: 0.9, ink: "#d7eef5", dim: "#7fa9b8", accent: "#5fe0f0", onAccent: "#06222a",
    edge: "#2f6f86", thickness: 1, radius: 2, phase: "tabs", recap: "panel", recapTitle: "Since your last turn", lines: true, ambient: "none",
    chrome: { bg: "#0a1622", edge: "#2f6f86", ink: "#d7eef5", accent: "#ffc45c" } },
  "Living scene": { font: "Georgia, Times New Roman, serif", upper: false, panel: "#202834", panelAlpha: 0.94, ink: "#e9d49a", dim: "#a99f84", accent: "#f5cf72", onAccent: "#1a212b",
    edge: "#56627a", thickness: 1, radius: 3, phase: "dots", recap: "ticker", recapTitle: "News", lines: true, ambient: "seat-light",
    chrome: { bg: "#1a212b", edge: "#6f7890", ink: "#efe2bd", accent: "#f5cf72" } },
  "Holo table": { font: `Bahnschrift, ${sans}`, upper: true, panel: "#04181c", panelAlpha: 0.84, ink: "#b8fff2", dim: "#5fb5a8", accent: "#49f2d5", onAccent: "#04181c",
    edge: "#1f7f74", thickness: 1, radius: 0, phase: "tabs", recap: "panel", recapTitle: "Sensor log · since your last turn", lines: true, ambient: "sweep",
    chrome: { bg: "#04181c", edge: "#2a9488", ink: "#c8fff5", accent: "#ffc45c" } },
  "ISN broadcast": { font: "Arial, Helvetica, sans-serif", upper: true, panel: "#0b1a3a", panelAlpha: 0.96, ink: "#ffffff", dim: "#a9b8d8", accent: "#c8281e", onAccent: "#ffffff",
    edge: "#c8281e", thickness: 0, radius: 0, phase: "tabs", recap: "reel", recapTitle: "ISN", lines: true, ambient: "none",
    chrome: { bg: "#0b1a3a", edge: "#5a78b8", ink: "#f2f5ff", accent: "#ffd34d" } },
  "Quiet table": { font: `Segoe UI Light, ${sans}`, upper: false, panel: "#0b0e14", panelAlpha: 0.55, ink: "#f1ead9", dim: "#a59c88", accent: "#ffd68a", onAccent: "#15120c",
    edge: "#d9a25c", thickness: 0, radius: 12, phase: "dots", recap: "panel", recapTitle: "Since your last turn", lines: false, ambient: "heading",
    chrome: { bg: "#14161b", edge: "#8d8676", ink: "#f1ead9", accent: "#ffd68a" } },
};
export const tableThemeSpec = (theme: TableTheme): TableThemeSpec | null => theme === "Original" ? null : SPECS[theme];

import { CALL_ICON_COLORS } from "./call-icons";

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/;
// The call buttons are a dull green and red, too dull for the hue test below; they must still read as on, off and hang up.
const KEPT = new Set<string>([CALL_ICON_COLORS.on, CALL_ICON_COLORS.off, CALL_ICON_COLORS.leave]);
function hsl(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
}
function hex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  return `#${[0, 8, 4].map(n => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0"); }).join("")}`;
}
/**
 * Moves one of the game's built-in panel colours into a theme, keeping how light it is so text stays as readable as it was.
 * Red and green keep their meaning. Only lower-case hex colours are moved: a theme's own pieces pass theirs in upper case.
 * shortcut: roles are guessed from lightness and hue, not named per colour; name them where a theme needs an exact colour.
 */
export function tintColor(color: string, chrome: TableThemeSpec["chrome"]): string {
  if (!HEX.test(color) || KEPT.has(color)) return color;
  const [h, s, l] = hsl(color);
  if (s > 0.4 && l > 0.3 && (h < 20 || h > 340 || (h > 85 && h < 175))) return color;
  const [roleHue, roleSaturation] = hsl(l < 0.3 ? chrome.bg : l < 0.66 ? chrome.edge : s > 0.45 && h > 25 && h < 62 ? chrome.accent : chrome.ink);
  return hex(roleHue, roleSaturation, l) + color.slice(7);
}

/** Makes everything painted through a 2D drawing context follow the current theme: colours are re-tinted and text takes the theme's typeface. */
export function tintContext(context: object, theme: () => TableThemeSpec | null): void {
  const seen = new Map<string, string>();
  for (const key of ["fillStyle", "strokeStyle", "font"]) {
    let owner: object | null = context, base: PropertyDescriptor | undefined;
    while (owner && !(base = Object.getOwnPropertyDescriptor(owner, key))) owner = Object.getPrototypeOf(owner);
    const { get, set } = base ?? {};
    if (!get || !set) continue; // not a browser drawing context
    Object.defineProperty(context, key, { configurable: true, get: () => get.call(context), set: (value: unknown) => {
      const spec = theme();
      if (!spec || typeof value !== "string") { set.call(context, value); return; }
      const id = `${spec.font}|${key}|${value}`;
      let mapped = seen.get(id);
      if (mapped === undefined) seen.set(id, mapped = key === "font" ? value.replace(/(\d+(?:\.\d+)?px)\s+.*$/, `$1 ${spec.font}`) : tintColor(value, spec.chrome));
      set.call(context, mapped);
    } });
  }
}
