import type { SeatObservation } from "@b5/rules-api";
import { Control, Rectangle, TextBlock } from "@babylonjs/gui";

export const tensionRaces = ["Human", "Centauri", "Narn", "Minbari", "Non-Aligned"] as const;
const headings = ["Hum", "Cen", "Narn", "Min", "N-A"];
export interface TensionTableView { cells: string[][]; description: string }

/** R1 status tracker (pp. 7–8), Non-Aligned unrest (p. 31).
 * Missing races retain their printed starting values; live values always win.
 * Drakh use the race of their possessed faction, never a separate axis.
 */
export function tensionTableView(observation?: Pick<SeatObservation, "factions" | "tensions">): TensionTableView {
  const details: string[] = [];
  const cells = tensionRaces.map(from => tensionRaces.map(to => {
    if (from === to) {
      const factions = (observation?.factions ?? []).filter(f => f.race === from);
      const values = factions.map(f => f.unrest).filter(Number.isFinite);
      for (const f of factions) details.push(`${f.displayName}: unrest ${f.unrest}`);
      return values.length ? values.join("/") : String(from === "Non-Aligned" ? 2 : 1);
    }
    const live = observation?.tensions?.filter(t => {
      const race = (id: string) => observation.factions.find(f => f.factionId === id)?.race ?? id;
      return race(t.from) === from && race(t.to) === to;
    }) ?? [];
    if (live.length) {
      for (const t of live) details.push(`${t.from} toward ${t.to}: ${t.value}`);
      return [...new Set(live.map(t => t.value))].join("/");
    }
    const pair = [from, to].sort().join("|");
    return String(pair === "Centauri|Human" ? 1 : pair === "Human|Minbari" ? 3 : pair === "Centauri|Narn" ? 4 : 2);
  }));
  return { cells, description: ["Tension: rows toward columns; diagonal is unrest. Inactive races show starting values.",
    ...tensionRaces.map((race, i) => `${race}: ${tensionRaces.map((to, j) => `${to} ${cells[i][j]}`).join(", ")}`), ...details].join("\n") };
}

/** Canvas GUI grid. Read-only decoration never captures a card gesture. */
export class TensionTable {
  readonly panel = new Rectangle("tension-table");
  private readonly values: TextBlock[][] = [];
  constructor() {
    const panel = this.panel;
    panel.widthInPixels = 280; panel.heightInPixels = 228;
    panel.background = "#101c29"; panel.color = "#718a9e"; panel.cornerRadius = 6;
    panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    panel.isHitTestVisible = false; panel.zIndex = 5;
    const text = (name: string, value: string, x: number, y: number, w: number, h: number, size = 12) => {
      const label = new TextBlock(name, value);
      label.fontFamily = "Arial, Helvetica, sans-serif"; label.fontSize = size;
      label.color = "#e5edf3"; label.isHitTestVisible = false;
      label.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT; label.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      label.leftInPixels = x; label.topInPixels = y; label.widthInPixels = w; label.heightInPixels = h;
      panel.addControl(label); return label;
    };
    text("tension-title", "TENSION · row → column", 6, 4, 268, 24, 14);
    headings.forEach((h, j) => text(`tension-heading-${j}`, h, 94 + j * 35, 30, 35, 24));
    tensionRaces.forEach((race, i) => {
      text(`tension-race-${i}`, race, 4, 56 + i * 26, 90, 26);
      this.values.push(tensionRaces.map((_, j) => {
        const cell = new Rectangle(`tension-cell-${i}-${j}`);
        cell.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT; cell.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        cell.leftInPixels = 94 + j * 35; cell.topInPixels = 56 + i * 26;
        cell.widthInPixels = 35; cell.heightInPixels = 26;
        cell.thickness = 1; cell.color = "#34495c"; cell.background = i === j ? "#40371f" : "#152536";
        cell.isHitTestVisible = false; panel.addControl(cell);
        const value = new TextBlock(`tension-value-${i}-${j}`, "");
        value.fontSize = 14; value.color = i === j ? "#f5d488" : "#eef5fa";
        value.isHitTestVisible = false; cell.addControl(value); return value;
      }));
    });
    text("tension-key", "Gold diagonal: unrest · /: multiple factions", 4, 188, 272, 18, 11);
    text("tension-defaults", "Inactive races show starting values", 4, 206, 272, 18, 11);
  }
  update(view: TensionTableView): void {
    this.values.forEach((row, i) => row.forEach((value, j) => { value.text = view.cells[i][j]; }));
  }
}
