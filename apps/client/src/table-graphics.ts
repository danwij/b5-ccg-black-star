export type TableGraphics = "full" | "reduced" | "2d";
export const TABLE_GRAPHICS_KEY = "b5.table.graphics.v1";
export const graphicsLabel = (quality: TableGraphics): string =>
  quality === "full" ? "Full 3D" : quality === "reduced" ? "Reduced 3D" : "Lightweight 2D";

export function loadTableGraphics(): TableGraphics {
  try {
    const value = localStorage.getItem(TABLE_GRAPHICS_KEY);
    if (value === "reduced" || value === "2d") return value;
  } catch { /* Storage may be blocked; keep the default usable. */ }
  return "full";
}

export function saveTableGraphics(value: TableGraphics): void {
  try { localStorage.setItem(TABLE_GRAPHICS_KEY, value); } catch { /* Session preference still works. */ }
}

export function nextTableGraphics(value: TableGraphics): TableGraphics {
  return value === "full" ? "reduced" : value === "reduced" ? "2d" : "full";
}
