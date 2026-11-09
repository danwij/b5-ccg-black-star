import { describe, expect, it } from "vitest";
import type { SeatObservation } from "@b5/rules-api";
import { tensionRaces, tensionTableView } from "./tension-table";
import { influenceColumnSlot } from "./influence-layout";
import { frameCamera, projectNdc } from "./poses";

function observation(): Pick<SeatObservation, "factions" | "tensions"> {
  return {
    factions: [
      { factionId: "earth", race: "Human", displayName: "Earth", unrest: 3 },
      { factionId: "drakh-narn", race: "Narn", displayName: "Drakh-controlled Narn", unrest: 4 },
    ] as SeatObservation["factions"],
    tensions: [{ from: "Human", to: "Narn", value: 5 }, { from: "Narn", to: "Human", value: 1 }],
  };
}

describe("race tension table", () => {
  it("shows only participating races, directed live tensions, and keeps unrest outside the diagonal", () => {
    const view = tensionTableView(observation());
    expect(tensionRaces).toEqual(["Human", "Centauri", "Narn", "Minbari", "Non-Aligned"]);
    expect(view.races).toEqual(["Human", "Narn"]);
    expect(view.cells).toHaveLength(2);
    expect(view.cells.every(row => row.length === 2)).toBe(true);
    expect(view.cells[0][1]).toBe("5");
    expect(view.cells[1][0]).toBe("1");
    expect(view.cells[0][0]).toBe("\u2014");
    expect(view.cells[1][1]).toBe("\u2014");
    expect(view.description).toContain("Drakh-controlled Narn: unrest 4");
  });

  it("uses only the preview's selected races and excludes a separate Drakh axis", () => {
    const view = tensionTableView(undefined, ["Minbari", "Human", "Drakh"]);
    expect(view.cells).toEqual([
      ["\u2014", "3"], ["3", "\u2014"],
    ]);
    expect(view.races).toEqual(["Human", "Minbari"]);
    expect(tensionTableView().races).toEqual([]);
  });

  it("keeps the race grid small and faction values in separate details", () => {
    const input=observation();
    input.factions.push({factionId:"earth-two",race:"Human",displayName:"Other Earth",unrest:2} as SeatObservation["factions"][number]);
    const view=tensionTableView(input);
    expect(view.races).toEqual(["Human","Narn"]);
    expect(view.cells).toEqual([["\u2014","5"],["1","\u2014"]]);
    expect(view.description).toContain("Earth: unrest 3");
    expect(view.description).toContain("Other Earth: unrest 2");
    expect(view.description).toContain("Internal tension: Earth toward Other Earth: 2");
  });

  it("leaves space above the first influence marker for the full tension grid", () => {
    for (const [width, height] of [[1024, 600], [1280, 720], [1920, 1080]]) {
      for (const preset of ["low", "medium", "high"] as const) {
        const camera = frameCamera(preset, width / height, 292 / width);
        const slot = influenceColumnSlot(0, camera, width, height);
        const center = projectNdc(slot.position, camera);
        const top = (1 - center.y - slot.halfHeightNdc) * height / 2;
        expect(top).toBeGreaterThan(208);
      }
    }
  });
  it("centers evenly spaced trackers below charts of every supported size", () => {
    for (let count = 1; count <= 5; count++) {
      const width = 1280, height = 720, tableWidth = 104 + count * 35, tableHeight = 62 + count * 26;
      const camera = frameCamera("medium", width / height, 292 / width);
      const points = [0, 1, 2].map(index => {
        const slot = influenceColumnSlot(index, camera, width, height, tableWidth, tableHeight);
        const point = projectNdc(slot.position, camera);
        expect((point.x + 1) * width / 2).toBeCloseTo(width - 20 - tableWidth / 2);
        expect((1 - point.y - slot.halfHeightNdc) * height / 2).toBeGreaterThan(16 + tableHeight);
        return (1 - point.y) * height / 2;
      });
      expect(points[1] - points[0]).toBeCloseTo(points[2] - points[1]);
    }
  });

  it("keeps the influence markers below a chart listing ten separate faction unrest values", () => {
    const width=1280,height=720,tableHeight=492,camera=frameCamera("medium",width/height);
    const slot=influenceColumnSlot(0,camera,width,height,303,tableHeight);
    const point=projectNdc(slot.position,camera);
    expect((1-point.y-slot.halfHeightNdc)*height/2).toBeGreaterThan(16+tableHeight);
  });
});
