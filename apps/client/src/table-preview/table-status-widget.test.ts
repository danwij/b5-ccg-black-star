import { expect, it } from "vitest";
import { TableStatusWidget } from "./table-status-widget";
import { tensionTableView } from "./tension-table";
import type { PlayerResources } from "../player-resources";

const faction = (seatId: string, unrest: number, seat: PlayerResources["seat"] = "opponent"): PlayerResources => ({
  seatId, name: seatId, race: "Human", seat, unrest, rating: 5, available: 3, applied: 2, temporary: 0,
});

it("shows separate unrest for factions sharing a race and updates existing rows", () => {
  const widget = new TableStatusWidget();
  const tension = tensionTableView(undefined, ["Human", "Narn"]);
  const values = { babylon5Influence: 0, shadowInfluence: 0, vorlonInfluence: 0 };
  try {
    widget.update(tension, values, false, [faction("Earth",0,"player"),faction("Psi Corps",4)]);
    const own=widget.unrestRows.get("Earth")!,other=widget.unrestRows.get("Psi Corps")!;
    expect(widget.unrestHeading.isVisible).toBe(true);
    expect(own.name.text).toContain("You · Human · Earth");
    expect(other.name.text).toBe("Human · Psi Corps");
    expect([own.value.text,other.value.text]).toEqual(["0","4"]);
    expect(own.name.color).not.toBe(other.name.color);
    expect(own.name.topInPixels).toBeGreaterThan(widget.tension.panel.heightInPixels + widget.tension.panel.topInPixels);
    expect(other.name.topInPixels).toBeGreaterThanOrEqual(own.name.topInPixels + own.name.heightInPixels);
    expect(other.value.topInPixels + other.value.heightInPixels).toBeLessThanOrEqual(widget.panel.heightInPixels);
    const height = widget.panel.heightInPixels;
    widget.update(tension, values, false, [faction("Earth",5,"player"),faction("Psi Corps",2)]);
    expect(widget.unrestRows.get("Earth")).toBe(own);
    expect([own.value.text,other.value.text]).toEqual(["5","2"]);
    expect(widget.panel.heightInPixels).toBe(height);
    expect(tension.cells[0][0]).toBe("—");
    widget.update(tension, values, false);
    expect(widget.unrestHeading.isVisible).toBe(false);
    expect(widget.unrestRows.size).toBe(0);
    expect(widget.panel.heightInPixels).toBe(height - 80);
  } finally { widget.panel.dispose(); }
});

it("keeps ten factions in separate rows with unrest values outside shortened names", () => {
  const widget=new TableStatusWidget();
  try {
    const factions=Array.from({length:10},(_,i)=>faction(`Faction ${i} with a very long name`,i%5+1,i===0?"player":"opponent"));
    widget.update(tensionTableView(undefined,["Human"]),{babylon5Influence:0,shadowInfluence:0,vorlonInfluence:0},false,factions);
    expect(widget.unrestRows.size).toBe(10);
    for (const entry of factions) {
      const row=widget.unrestRows.get(entry.seatId)!;
      expect(row.value.text).toBe(String(entry.unrest));
      expect(row.name.leftInPixels+row.name.widthInPixels).toBeLessThan(row.value.leftInPixels);
      expect(row.value.leftInPixels+row.value.widthInPixels).toBeLessThan(widget.panel.widthInPixels);
      expect(row.name.topInPixels+row.name.heightInPixels).toBeLessThan(widget.panel.heightInPixels);
    }
  } finally { widget.panel.dispose(); }
});
