import type { SeatObservation } from "@b5/rules-api";
import { Control, Ellipse, Rectangle, TextBlock } from "@babylonjs/gui";

export const tensionRaces = ["Human", "Centauri", "Narn", "Minbari", "Non-Aligned"] as const;
const headings: Record<string, string> = { Human: "Hum", Centauri: "Cen", Narn: "Narn", Minbari: "Min", "Non-Aligned": "N-A" };
export interface TensionTableView { races: readonly string[]; cells: string[][]; description: string }

/** R1 status tracker (pp. 7–8), Non-Aligned unrest (p. 31).
 * Only races represented by a faction appear; live values always win.
 * Drakh use the race of their possessed faction, never a separate axis.
 */
export function tensionTableView(observation?: Pick<SeatObservation, "factions" | "tensions">, previewRaces: readonly string[] = []): TensionTableView {
  if(observation && new Set(observation.factions.map(f=>f.race)).size<observation.factions.length){
    const factions=observation.factions,labels=factions.map((f,i)=>`${i+1} ${headings[f.race]??f.race}`);
    const cells=factions.map(from=>factions.map(to=>{
      if(from===to)return String(from.unrest);
      const keys=[[from.factionId,to.factionId],[from.factionId,to.race],[from.race,to.factionId],[from.race,to.race]];
      for(const [a,b] of keys){const value=(observation.tensions??[]).find(t=>t.from===a&&t.to===b);if(value)return String(value.value);}
      const pair=[from.race,to.race].sort().join("|");
      return String(from.race===to.race?2:pair==="Centauri|Human"?1:pair==="Human|Minbari"?3:pair==="Centauri|Narn"?4:2);
    }));
    return {races:labels,cells,description:["Faction tension: rows toward columns; diagonal is each faction's unrest.",
      ...factions.map((f,i)=>`${labels[i]}: ${f.displayName}`),
      ...factions.flatMap((from,i)=>factions.map((to,j)=>i===j?`${from.displayName}: unrest ${cells[i][j]}`:`${from.displayName} toward ${to.displayName}: ${cells[i][j]}`))].join("\n")};
  }
  const present = new Set(observation ? observation.factions.map(f => f.race) : previewRaces);
  const races = tensionRaces.filter(race => present.has(race));
  const details: string[] = [];
  const cells = races.map(from => races.map(to => {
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
  return { races, cells, description: ["Tension: rows toward columns; diagonal is unrest.",
    ...races.map((race, i) => `${race}: ${races.map((to, j) => `${to} ${cells[i][j]}`).join(", ")}`), ...details].join("\n") };
}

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
  private build(races: readonly string[]): void {
    const panel = this.panel;
    for (const child of [...panel.children]) child.dispose();
    this.values.length = 0;
    const width = 104 + races.length * 35;
    panel.widthInPixels = width; panel.heightInPixels = 62 + races.length * 26;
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
    const title = text("tension-title", "TENSION", 20, 5, width - 40, 24, 14);
    title.fontFamily = "Georgia, serif"; title.fontWeight = "bold"; title.color = "#d6eaf3";
    races.forEach((race, j) => text(`tension-heading-${j}`, headings[race] ?? race.split(" ")[0], 94 + j * 35, 30, 35, 24));
    races.forEach((race, i) => {
      text(`tension-race-${i}`, race, 4, 56 + i * 26, 90, 26);
      this.values.push(races.map((_, j) => {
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
  }
  update(view: TensionTableView): void {
    const key = view.races.join("|");
    if (this.raceKey !== key) { this.raceKey = key; this.build(view.races); }
    this.panel.isVisible = view.races.length > 0;
    this.values.forEach((row, i) => row.forEach((value, j) => { value.text = view.cells[i][j]; }));
  }
}
