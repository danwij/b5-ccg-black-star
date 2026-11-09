import { Control, Ellipse, Rectangle, TextBlock } from "@babylonjs/gui";
import type { TensionTableView } from "../politics-model";
export { tensionRaces, tensionTableView, type TensionTableView } from "../politics-model";
const headings: Record<string,string> = { Human:"Hum", Centauri:"Cen", Narn:"Narn", Minbari:"Min", "Non-Aligned":"N-A" };

/** Canvas GUI grid. Read-only decoration never captures a card gesture. */
export class TensionTable {
  readonly panel = new Rectangle("tension-table");
  private readonly values: TextBlock[][] = [];
  private raceKey: string | null = null;
  constructor() {
    const panel = this.panel;
    panel.widthInPixels = 280; panel.heightInPixels = 228;
    panel.background = "#152b39"; panel.color = "#91afbf"; panel.cornerRadius = 5; panel.thickness = 2;
    panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    panel.isHitTestVisible = false; panel.zIndex = 5;
  }
  private build(races: readonly string[], note?:string): void {
    const panel = this.panel;
    for (const child of [...panel.children]) child.dispose();
    this.values.length = 0;
    const width = 104 + races.length * 35;
    panel.widthInPixels = width; panel.heightInPixels = 62 + races.length * 26 + (note?22:0);
    const header = new Rectangle("tension-metal-header");
    header.widthInPixels = width - 8; header.heightInPixels = 27;
    header.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP; header.topInPixels = 4;
    header.background = "#314f61"; header.color = "#7093a5"; header.thickness = 1;
    header.isHitTestVisible = false; panel.addControl(header);
    for (const x of [8, width - 13]) for (const y of [10, panel.heightInPixels - 12]) {
      const bolt = new Ellipse(`tension-fastener-${x}-${y}`);
      bolt.widthInPixels = bolt.heightInPixels = 5; bolt.color = "#9cb6c2"; bolt.background = "#445c6c";
      bolt.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT; bolt.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      bolt.leftInPixels = x; bolt.topInPixels = y; bolt.isHitTestVisible = false; panel.addControl(bolt);
    }
    const text = (name: string, value: string, x: number, y: number, w: number, h: number, size = 12) => {
      const label = new TextBlock(name, value);
      label.fontFamily = "Arial, Helvetica, sans-serif"; label.fontSize = size;
      label.color = "#e5edf3"; label.isHitTestVisible = false;
      label.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT; label.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      label.leftInPixels = x; label.topInPixels = y; label.widthInPixels = w; label.heightInPixels = h;
      panel.addControl(label); return label;
    };
    const title = text("tension-title", "RACE TENSIONS", 20, 5, width - 40, 24, 14);
    title.fontFamily = "Georgia, serif"; title.fontWeight = "bold"; title.color = "#d6eaf3";
    if(note)text("tension-note",note,6,62+races.length*26,width-12,20,11);
    races.forEach((race, j) => text(`tension-heading-${j}`, headings[race] ?? race.split(" ")[0], 94 + j * 35, 30, 35, 24));
    races.forEach((race, i) => {
      text(`tension-race-${i}`, race, 4, 56 + i * 26, 90, 26);
      this.values.push(races.map((_, j) => {
        const cell = new Rectangle(`tension-cell-${i}-${j}`);
        cell.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT; cell.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        cell.leftInPixels = 94 + j * 35; cell.topInPixels = 56 + i * 26;
        cell.widthInPixels = 35; cell.heightInPixels = 26;
        cell.thickness = 1; cell.color = "#34495c"; cell.background = i === j ? "#202b34" : "#152536";
        cell.isHitTestVisible = false; panel.addControl(cell);
        const value = new TextBlock(`tension-value-${i}-${j}`, "");
        value.fontSize = 14; value.color = i === j ? "#8b9aa7" : "#eef5fa";
        value.isHitTestVisible = false; cell.addControl(value); return value;
      }));
    });
  }
  update(view: TensionTableView): void {
    const key = view.races.join("|")+(view.note??"");
    if (this.raceKey !== key) { this.raceKey = key; this.build(view.races,view.note); }
    this.panel.isVisible = view.races.length > 0;
    this.values.forEach((row, i) => row.forEach((value, j) => { value.text = view.cells[i][j]; }));
  }
}
